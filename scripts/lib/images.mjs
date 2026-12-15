// Images (SPEC §5.6, from M7). An image reaches the site only when a
// published page embeds it (`![[file.png]]`) and nothing holds it:
//
// - the vault's image files are indexed with a content hash. The index is
//   private (it holds vault paths): it lives in the work folder, never in a
//   repo;
// - images in a `DM Notes` folder or a dot folder are never published. An
//   embed that could mean one of them is ambiguous, and fails closed;
// - battle maps (any path word that is or ends in "map", or "battle",
//   "combat", "encounter", "grid", or "tactical") are held unless an
//   `image <file>: publish` ruling says otherwise. Any other `image` ruling
//   holds the image, and a hold beats a publish for the same file;
// - a page may embed only an image its own note embeds in the sanitized
//   view (its main body), so an embed copied from a DM-only callout or from
//   another note holds the page (`images:not-in-note`);
// - a published image is written to the content repo as
//   `assets/images/<hash>.<ext>`, resized and re-encoded, which drops its
//   metadata. So no original file name, folder, or EXIF field reaches the
//   public. Astro optimizes it again at build time.
//
// The same index holds downloadable files (PDF and EPUB; scripts/lib/
// files.mjs), which a page links rather than embeds. They're held unless a
// `file <name>: publish` ruling names them, and are copied as they are.
//
// It also holds skill trees (scripts/lib/skill-trees.mjs, docs/specs/
// skill-trees.md): JSON exports a page embeds (`![[Tree.json]]`). Like a
// file, a tree is held unless a `tree <name>: publish` ruling names it. It's
// read, checked, and normalized here; its text goes through the name checks
// with the page that embeds it, and it's written to the content repo as
// `assets/trees/<hash>/` (the normalized `tree.json` and its icons).
//
// Nothing here names campaign content. Codes and counts are safe to log;
// vault paths are not.

import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { DOWNLOAD_FILE, MAX_FILE_BYTES, downloadsIn, isDownloadFile, readableText } from './files.mjs';
import { MAX_TREE_BYTES, TreeError, isTreeFile, looksLikeTree, parseJson, readTree } from './skill-trees.mjs';
import { TREE_HASH, TREE_ICON, treesIn } from '../../src/lib/skill-tree.mjs';

/** Image files the portal publishes, by extension (lowercase). */
export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif'];
/** The format each kind of source image is written in. */
const OUTPUT_EXTENSION = { png: 'png', gif: 'png', jpg: 'jpg', jpeg: 'jpg', webp: 'webp' };
/** A compiled image reference's asset path: `images/<32 hex>.<ext>`. */
export const ASSET_PATTERN = /^images\/[0-9a-f]{32}\.(?:png|jpg|webp)$/;
/** An asset file's name in `assets/images/`. */
export const ASSET_FILE = /^[0-9a-f]{32}\.(?:png|jpg|webp)$/;
/** The longest side of a published image, in pixels. */
export const MAX_DIMENSION = 1600;
/**
 * Part of every asset's hash. Bump it when `encode` changes, so every asset
 * is written again under a new name. On the first run after a bump, a page
 * kept at its last version (reverted for some other reason) still refers to
 * an old name, so it's dropped (`images:missing`) until it compiles again:
 * bump it when no page is held.
 */
export const ENCODER_VERSION = 'v1';
/** Source images with more pixels than this aren't decoded (`unreadable`). */
const MAX_PIXELS = 100_000_000;
/** Source images larger than this aren't published (`images:too-large`). */
export const MAX_BYTES = 25 * 1024 * 1024;

const extOf = (rel) => /\.([^./]+)$/.exec(rel)?.[1]?.toLowerCase() ?? '';
export const isImageFile = (rel) => IMAGE_EXTENSIONS.includes(extOf(rel));

/** True for a path inside a folder that is never published. */
function isHiddenPath(rel) {
	return rel
		.split('/')
		.slice(0, -1)
		.some((part) => part.startsWith('.') || part.toLowerCase() === 'dm notes');
}

/**
 * True if any word of the path is, or ends in, "map" or "maps", or is
 * "battle". Words split at punctuation, spaces, digits, and camelCase, so
 * `Harbor Map.png`, `harbor_map_2.jpg`, `HarborMap.png`, and
 * `citymaps/inn.png` all count. Errs toward holding.
 */
export function isBattleMap(rel) {
	const words = rel
		.replace(/\.[^./]+$/, '')
		.replace(/([a-z])([A-Z])/g, '$1 $2')
		.toLowerCase()
		.split(/[^a-z]+/)
		.filter(Boolean);
	return words.some((w) => BATTLE_WORDS.has(w) || /maps?$/.test(w));
}
const BATTLE_WORDS = new Set(['battle', 'combat', 'encounter', 'grid', 'tactical']);

/**
 * The status an image ruling gives: `publish` only for exactly "publish",
 * optionally followed by a parenthetical that cites a note ("publish (shown
 * in [[Session 04]])"). Anything else holds the image: a hedge such as
 * "publish? not yet" or "publish (not yet)" included.
 */
const rulingStatus = (text) => (/^publish[ \t]*(?:\((?=[^)]*\[\[)[^)]*\))?[ \t]*\.?$/i.test(String(text).trim()) ? 'publish' : 'held');

/**
 * The file a ruling or an embed names, normalized for matching: wikilink
 * brackets and an embed's `!`, a `|size` or `#heading`, and leading slashes
 * removed, lowercased.
 */
export function normalizeTarget(text) {
	let t = String(text).trim().replace(/^!?\[\[/, '').replace(/\]\]$/, '');
	t = embedTarget(t);
	return t.toLowerCase();
}

/** True if a normalized ruling or embed target names the file at `rel` (an image, or a download with `isKind = isDownloadFile`). */
function names(target, rel, isKind = isImageFile) {
	const r = rel.toLowerCase();
	if (r === target || r.endsWith(`/${target}`)) return true;
	// A target without an extension names the file by its base name.
	return !isKind(target) && r.replace(/\.[^./]+$/, '').split('/').at(-1) === target.split('/').at(-1);
}

/**
 * Parsed rulings, and a function giving the ruling status for a file:
 * `held` if any ruling holds it, `publish` if one publishes it (and names
 * no other file), else null.
 */
function rulingsFor(rulings, relList, isKind) {
	const parsed = rulings.map(({ file, text }) => ({ target: normalizeTarget(file), status: rulingStatus(text), used: false })).filter((r) => r.target);
	// A publish ruling that names several files publishes none of them; it's reported.
	for (const r of parsed) r.ambiguous = r.status === 'publish' && relList.filter((rel) => names(r.target, rel, isKind)).length > 1;
	const statusOf = (rel) => {
		const matching = parsed.filter((r) => names(r.target, rel, isKind));
		for (const r of matching) r.used = true;
		if (matching.some((r) => r.status === 'held')) return 'held';
		return matching.some((r) => !r.ambiguous) ? 'publish' : null;
	};
	return { statusOf, unmatched: () => parsed.filter((r) => !r.used || r.ambiguous).length };
}

/**
 * Build the private image index from a raw vault's file list.
 *
 * @param {object} o
 * @param {string} o.root  the raw vault
 * @param {{ rel: string }[]} o.files  every file in it (`readVault().files`)
 * @param {{ file: string, text: string }[]} [o.rulings]  the Policy's `image` rulings
 * @param {{ file: string, text: string }[]} [o.fileRulings]  the Policy's `file` rulings
 * @param {{ file: string, text: string }[]} [o.treeRulings]  the Policy's `tree` rulings
 * @returns {Promise<{ version: 1, images: object[], files: object[], trees: object[] }>} each
 *   image: `{ rel, status, reason, asset }`. `status` is `publish`, `held`,
 *   `hidden`, `too-large`, or `unreadable`; `asset` is set for every image
 *   that can be read. Each downloadable file is the same, plus `text`, what
 *   the name checks can read of it (scripts/lib/files.mjs). Each JSON file
 *   is a tree entry, plus `tree`, the normalized tree when it can be read;
 *   its `asset` is `trees/<hash>`, and its status may also be `unsupported`
 *   or `icon` (scripts/lib/skill-trees.mjs). JSON that isn't a tree export is
 *   `unreadable` (`not-a-tree`).
 */
export async function buildImageIndex({ root, files, rulings = [], fileRulings = [], treeRulings = [] }) {
	const imageFiles = files.map((f) => f.rel).filter(isImageFile);
	// Every ruling that names a file counts, and a hold beats a publish.
	const imageRulings = rulingsFor(rulings, imageFiles, isImageFile);
	const rulingFor = imageRulings.statusOf;
	const hashOf = (bytes) => createHash('sha256').update(`${ENCODER_VERSION}\u0000`).update(bytes).digest('hex').slice(0, 32);

	const images = [];
	for (const rel of imageFiles) {
		const ruled = rulingFor(rel);
		const full = path.join(root, ...rel.split('/'));
		const { size } = await stat(full);
		if (size > MAX_BYTES) {
			images.push({ rel, status: isHiddenPath(rel) ? 'hidden' : 'too-large', reason: isHiddenPath(rel) ? 'dm-or-dot-folder' : 'too-large', asset: null });
			continue;
		}
		const bytes = await readFile(full);
		const asset = `images/${hashOf(bytes)}.${OUTPUT_EXTENSION[extOf(rel)]}`;
		// A hidden image's hash is kept, so a byte-identical copy elsewhere is held too.
		if (isHiddenPath(rel)) {
			images.push({ rel, status: 'hidden', reason: 'dm-or-dot-folder', asset });
			continue;
		}
		try {
			// Decode it all, so a truncated file or a pixel bomb is found
			// here, and holds only its pages, rather than failing the run.
			await sharp(bytes, { limitInputPixels: MAX_PIXELS }).stats();
		} catch {
			images.push({ rel, status: 'unreadable', reason: 'unreadable', asset });
			continue;
		}
		if (ruled) images.push({ rel, status: ruled, reason: 'ruling', asset });
		else if (isBattleMap(rel)) images.push({ rel, status: 'held', reason: 'battle-map', asset });
		else images.push({ rel, status: 'publish', reason: 'embedded', asset });
	}
	images.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));

	// Downloadable files: held unless a ruling publishes them.
	const downloadFiles = files.map((f) => f.rel).filter(isDownloadFile);
	const fileRulingsParsed = rulingsFor(fileRulings, downloadFiles, isDownloadFile);
	const downloads = [];
	for (const rel of downloadFiles) {
		const ruled = fileRulingsParsed.statusOf(rel);
		const full = path.join(root, ...rel.split('/'));
		const { size } = await stat(full);
		const hidden = isHiddenPath(rel);
		if (size > MAX_FILE_BYTES) {
			downloads.push({ rel, status: hidden ? 'hidden' : 'too-large', reason: hidden ? 'dm-or-dot-folder' : 'too-large', asset: null, text: null });
			continue;
		}
		const bytes = await readFile(full);
		const asset = `files/${hashOf(bytes)}.${extOf(rel)}`;
		if (hidden) {
			downloads.push({ rel, status: 'hidden', reason: 'dm-or-dot-folder', asset, text: null });
			continue;
		}
		const text = readableText(bytes, extOf(rel));
		if (text === null) downloads.push({ rel, status: 'unreadable', reason: 'unreadable', asset, text: null });
		else if (ruled) downloads.push({ rel, status: ruled, reason: 'ruling', asset, text });
		else downloads.push({ rel, status: 'held', reason: 'needs-ruling', asset, text });
	}
	downloads.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));

	// Skill trees: held unless a ruling publishes them, and only when the
	// portal can draw them.
	const treeFiles = files.map((f) => f.rel).filter(isTreeFile);
	const treeRulingsParsed = rulingsFor(treeRulings, treeFiles, isTreeFile);
	const trees = [];
	for (const rel of treeFiles) {
		const ruled = treeRulingsParsed.statusOf(rel);
		const full = path.join(root, ...rel.split('/'));
		const { size } = await stat(full);
		// A hidden file isn't read at all: the `.obsidian` folder is full of JSON.
		if (isHiddenPath(rel)) {
			trees.push({ rel, status: 'hidden', reason: 'dm-or-dot-folder', asset: null, tree: null });
			continue;
		}
		if (size > MAX_TREE_BYTES) {
			trees.push({ rel, status: 'too-large', reason: 'too-large', asset: null, tree: null });
			continue;
		}
		const bytes = await readFile(full);
		if (!looksLikeTree(parseJson(bytes))) {
			trees.push({ rel, status: 'unreadable', reason: 'not-a-tree', asset: null, tree: null });
			continue;
		}
		let read;
		try {
			read = await readTree(bytes);
		} catch (err) {
			if (!(err instanceof TreeError)) throw err;
			trees.push({ rel, status: err.code, reason: err.detail, asset: null, tree: null });
			continue;
		}
		const entry = { asset: `trees/${read.hash}`, tree: read.tree };
		if (ruled) trees.push({ rel, status: ruled, reason: 'ruling', ...entry });
		else trees.push({ rel, status: 'held', reason: 'needs-ruling', ...entry });
	}
	trees.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
	// Rulings that name no image, file, or tree (a typo, or a removed file)
	// are reported, since an ignored hold would publish.
	return { version: 1, images, files: downloads, trees, unmatchedRulings: imageRulings.unmatched() + fileRulingsParsed.unmatched() + treeRulingsParsed.unmatched() };
}

/**
 * A hash of every image, downloadable file, and tree the vault could
 * publish (not those in `DM Notes` or dot folders: Obsidian rewrites its own
 * JSON constantly), by path and content. The sync's gate opens when it
 * changes, so a new icon, a replaced PDF, or a point spent in a tree reaches
 * the site with no note changed (docs/specs/skill-trees.md).
 */
export async function mediaHash(root, files) {
	const h = createHash('sha256');
	const rels = files.map((f) => f.rel).filter((rel) => (isImageFile(rel) || isDownloadFile(rel) || isTreeFile(rel)) && !isHiddenPath(rel));
	for (const rel of rels.sort()) {
		const bytes = await readFile(path.join(root, ...rel.split('/')));
		h.update(`${rel}\u0000`).update(createHash('sha256').update(bytes).digest()).update('\u0000');
	}
	return h.digest('hex');
}

/** The target of an embed's inside (`folder/file.png|300`): the path, without size or heading. */
export function embedTarget(inner) {
	let target = String(inner);
	const pipe = target.indexOf('|');
	if (pipe !== -1) target = target.slice(0, pipe).replace(/\\$/, '');
	const hash = target.indexOf('#');
	if (hash !== -1) target = target.slice(0, hash);
	return target.trim().replace(/^\/+/, '');
}

/**
 * A resolver over an image index (from `buildImageIndex`, or its JSON).
 *
 * - `resolve(target)`: `{ status, asset, reason }` for an embed's target.
 *   Obsidian finds an embed by its path or its file name, case-insensitively.
 *   If several images could be meant, or a hidden one could, the status is
 *   `ambiguous`; if none, `missing`.
 * - `published(asset)`: true if a publishable image has that asset path, and
 *   no held image does (a byte-identical copy can't get around a hold).
 * - `sourceOf(asset)`: the vault path of a publishable image with that asset.
 */
export function imageResolver(index) {
	const kind = (list, isKind, notKind) => {
		const published = new Map();
		const heldAssets = new Set(list.filter((i) => i.status !== 'publish' && i.asset).map((i) => i.asset));
		for (const item of list) {
			if (item.status === 'publish' && item.asset && !heldAssets.has(item.asset) && !published.has(item.asset)) published.set(item.asset, item);
		}
		return {
			resolve(target) {
				const t = normalizeTarget(target);
				if (!t || !isKind(t)) return { status: notKind, asset: null, reason: null };
				const matches = list.filter((i) => {
					const rel = i.rel.toLowerCase();
					return rel === t || rel.endsWith(`/${t}`);
				});
				if (matches.length === 0) return { status: 'missing', asset: null, reason: 'missing' };
				if (matches.length > 1) return { status: 'ambiguous', asset: null, reason: 'ambiguous' };
				const [item] = matches;
				if (item.status === 'publish' && heldAssets.has(item.asset)) return { status: 'held', asset: null, reason: 'copy-of-held', rel: item.rel };
				return { status: item.status, asset: item.status === 'publish' ? item.asset : null, reason: item.reason, rel: item.rel };
			},
			published,
			counts() {
				const counts = {};
				for (const item of list) counts[item.status] = (counts[item.status] ?? 0) + 1;
				return counts;
			},
		};
	};
	const images = kind(Array.isArray(index?.images) ? index.images : [], isImageFile, 'not-image');
	const files = kind(Array.isArray(index?.files) ? index.files : [], isDownloadFile, 'not-file');
	const trees = kind(Array.isArray(index?.trees) ? index.trees : [], isTreeFile, 'not-tree');
	const treeAsset = (hash) => `trees/${hash}`;
	return {
		resolve: images.resolve,
		published: (asset) => images.published.has(asset),
		sourceOf: (asset) => images.published.get(asset)?.rel ?? null,
		counts: images.counts,
		/** Like `resolve`, for a downloadable file (`not-file` for anything else). */
		resolveFile: files.resolve,
		publishedFile: (asset) => files.published.has(asset),
		fileSourceOf: (asset) => files.published.get(asset)?.rel ?? null,
		/** What the name checks can read of a published file, or null. */
		fileText: (asset) => files.published.get(asset)?.text ?? null,
		fileCounts: files.counts,
		/** Like `resolve`, for a skill tree (`not-tree` for anything else); a published tree's `asset` is `trees/<hash>`. */
		resolveTree: trees.resolve,
		/** True if a publishable tree has this hash, and no held tree does. */
		publishedTree: (hash) => trees.published.has(treeAsset(hash)),
		treeSourceOf: (hash) => trees.published.get(treeAsset(hash))?.rel ?? null,
		/** The normalized tree a published hash names, or null. */
		treeData: (hash) => trees.published.get(treeAsset(hash))?.tree ?? null,
		treeCounts: trees.counts,
	};
}

/**
 * The image files and skill trees a note's text embeds, and the
 * downloadable files it links or embeds, normalized (see `normalizeTarget`).
 */
export function embedsIn(text) {
	const found = new Set();
	for (const match of String(text).matchAll(/(!?)\[\[([^[\]\n]*)\]\]/g)) {
		const t = normalizeTarget(match[2]);
		if ((match[1] && (isImageFile(t) || isTreeFile(t))) || isDownloadFile(t)) found.add(t);
	}
	return found;
}

/**
 * The notes whose text embeds a tree that one of these `tree` rulings
 * names: a changed tree ruling re-queues them (docs/specs/skill-trees.md).
 *
 * @param {{ file: string }[]} rulings  tree rulings (from `parsePolicy`)
 * @param {{ title: string, body: string }[]} notes  the sanitized notes
 * @param {string[]} rels  every file in the vault
 */
export function notesEmbeddingRuledTrees(rulings, notes, rels) {
	const treeRels = rels.filter(isTreeFile).map((r) => r.toLowerCase());
	const named = new Set(rulings.flatMap(({ file }) => treeRels.filter((rel) => names(normalizeTarget(file), rel, isTreeFile))));
	if (named.size === 0) return [];
	const embedded = (t) => treeRels.some((rel) => named.has(rel) && (rel === t || rel.endsWith(`/${t}`)));
	return notes.filter((n) => [...embedsIn(n.body)].some((t) => isTreeFile(t) && embedded(t))).map((n) => n.title);
}

/**
 * True if an embed (or a file link) in a page source resolves to the same
 * file as one of its note's own. A note embed that is missing or ambiguous
 * counts for nothing.
 */
export function embeddedByNote(target, noteEmbeds, images) {
	const t = normalizeTarget(target);
	const resolve = isDownloadFile(t) ? images.resolveFile : isTreeFile(t) ? images.resolveTree : images.resolve;
	const page = resolve(target).rel;
	if (!page) return false;
	for (const e of noteEmbeds) if (resolve(e).rel === page) return true;
	return false;
}

/** The relative path from a compiled page (`docs/<slug>.md`) to the content root. */
export const toContentRoot = (slug) => '../'.repeat(String(slug).split('/').length);

/** A compiled Markdown image reference: `![alt](../../assets/images/<hash>.<ext>)`. */
const IMAGE_REF = /!\[[^[\]\\\n]*\]\(((?:\.\.\/)+)assets\/(images\/[0-9a-f]{32}\.(?:png|jpg|webp))\)/g;

/** The asset paths a compiled page's text refers to. */
export function assetsIn(text) {
	return [...String(text).matchAll(IMAGE_REF)].map((m) => m[2]);
}

/**
 * Write the assets that the compiled pages refer to under
 * `<content>/assets/`, and remove asset files no page refers to any more.
 * An asset that's already there is kept as it is (its name is the hash of
 * the source image, so it can't be stale). Files in `assets/images/` that
 * aren't asset-shaped (`.gitkeep`) are left alone.
 *
 * @param {string} contentDir
 * @param {{ text: string }[]} pages  the final compiled pages
 * @param {object} o
 * @param {ReturnType<typeof imageResolver>} o.images
 * @param {string} o.root  the raw vault
 */
export async function writeAssets(contentDir, pages, { images, root }) {
	const dir = path.join(contentDir, 'assets', 'images');
	const used = new Set(pages.flatMap((p) => assetsIn(p.text)));
	const existing = new Set((await readdir(dir).catch(() => [])).filter((name) => ASSET_FILE.test(name)));
	let written = 0;
	for (const asset of [...used].sort()) {
		const name = asset.slice('images/'.length);
		if (existing.has(name)) continue;
		const rel = images.sourceOf(asset);
		if (!rel) throw Object.assign(new Error('an asset a page refers to has no source image'), { code: 'EASSETSOURCE' });
		const bytes = await readFile(path.join(root, ...rel.split('/')));
		await mkdir(dir, { recursive: true });
		await writeFile(path.join(dir, name), await encode(bytes, extOf(name)));
		written += 1;
	}
	let removed = 0;
	for (const name of existing) {
		if (used.has(`images/${name}`)) continue;
		await rm(path.join(dir, name));
		removed += 1;
	}
	return { used: used.size, written, removed };
}

/** Resize (never enlarge) and re-encode an image. sharp drops all metadata by default. */
export async function encode(bytes, ext) {
	const image = sharp(bytes).rotate().resize({ width: MAX_DIMENSION, height: MAX_DIMENSION, fit: 'inside', withoutEnlargement: true });
	if (ext === 'jpg') return image.jpeg({ quality: 82, mozjpeg: true }).toBuffer();
	if (ext === 'webp') return image.webp({ quality: 82 }).toBuffer();
	return image.png({ compressionLevel: 9, palette: false }).toBuffer();
}

/**
 * Write the downloadable files that the compiled pages link under
 * `<content>/assets/files/<hash>/<name>.<ext>`, copied as they are, and
 * remove files no page links any more (and hash folders left empty).
 *
 * @param {string} contentDir
 * @param {{ text: string }[]} pages  the final compiled pages
 * @param {object} o
 * @param {ReturnType<typeof imageResolver>} o.images  the index
 * @param {string} o.root  the raw vault
 */
export async function writeFileAssets(contentDir, pages, { images, root }) {
	const dir = path.join(contentDir, 'assets', 'files');
	const used = new Map();
	for (const page of pages) for (const d of downloadsIn(page.text)) if (d.asset) used.set(d.rel, d.asset);
	const existing = new Set();
	for (const hash of await readdir(dir).catch(() => [])) {
		for (const name of await readdir(path.join(dir, hash)).catch(() => [])) {
			if (DOWNLOAD_FILE.test(`${hash}/${name}`)) existing.add(`${hash}/${name}`);
		}
	}
	let written = 0;
	for (const [rel, asset] of [...used].sort()) {
		if (existing.has(rel)) continue;
		const source = images.fileSourceOf(asset);
		if (!source) throw Object.assign(new Error('a file a page links has no source file'), { code: 'EASSETSOURCE' });
		await mkdir(path.join(dir, rel.split('/')[0]), { recursive: true });
		await copyFile(path.join(root, ...source.split('/')), path.join(dir, ...rel.split('/')));
		written += 1;
	}
	let removed = 0;
	for (const rel of existing) {
		if (used.has(rel)) continue;
		await rm(path.join(dir, ...rel.split('/')));
		await rmdir(path.join(dir, rel.split('/')[0])).catch(() => {});
		removed += 1;
	}
	return { used: used.size, written, removed };
}

/** True for a tree folder that holds what `writeTreeAssets` writes: `tree.json` and its icons. */
async function treeFolderComplete(dir) {
	const names = await readdir(dir).catch(() => null);
	if (!names?.includes('tree.json')) return false;
	const tree = parseJson(await readFile(path.join(dir, 'tree.json')));
	const icons = Array.isArray(tree?.skills) ? tree.skills.map((s) => s?.icon).filter(Boolean) : null;
	if (!icons) return false;
	const expected = new Set(['tree.json', ...icons]);
	return names.length === expected.size && names.every((n) => expected.has(n));
}

/**
 * Write the skill trees that the compiled pages show under
 * `<content>/assets/trees/<hash>/` (`tree.json`, the normalized tree, and its
 * icons, `<n>.webp`), and remove tree folders no page shows any more. A
 * folder that's already there and complete is kept (its name is the tree's
 * hash). Entries that aren't hash-shaped (`.gitkeep`) are left alone.
 *
 * @param {string} contentDir
 * @param {{ text: string }[]} pages  the final compiled pages
 * @param {object} o
 * @param {ReturnType<typeof imageResolver>} o.images  the index
 * @param {string} o.root  the raw vault
 */
export async function writeTreeAssets(contentDir, pages, { images, root }) {
	const dir = path.join(contentDir, 'assets', 'trees');
	const used = new Set(pages.flatMap((p) => treesIn(p.text)));
	const existing = new Set((await readdir(dir).catch(() => [])).filter((name) => TREE_HASH.test(name)));
	let written = 0;
	for (const hash of [...used].sort()) {
		const folder = path.join(dir, hash);
		if (existing.has(hash) && (await treeFolderComplete(folder))) continue;
		const rel = images.treeSourceOf(hash);
		if (!rel) throw Object.assign(new Error('a tree a page shows has no source file'), { code: 'EASSETSOURCE' });
		const read = await readTree(await readFile(path.join(root, ...rel.split('/'))));
		// The vault file changed since the index was built: fail, rather than
		// write a tree under another tree's name.
		if (read.hash !== hash) throw Object.assign(new Error('a tree changed during the run'), { code: 'ETREECHANGED' });
		await rm(folder, { recursive: true, force: true });
		await mkdir(folder, { recursive: true });
		await writeFile(path.join(folder, 'tree.json'), `${JSON.stringify(read.tree)}\n`);
		for (const icon of read.icons) {
			if (!TREE_ICON.test(icon.name)) throw Object.assign(new Error('a bad icon name'), { code: 'ETREEICON' });
			await writeFile(path.join(folder, icon.name), icon.bytes);
		}
		written += 1;
	}
	let removed = 0;
	for (const hash of existing) {
		if (used.has(hash)) continue;
		await rm(path.join(dir, hash), { recursive: true, force: true });
		removed += 1;
	}
	return { used: used.size, written, removed };
}
