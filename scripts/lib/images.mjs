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
// Nothing here names campaign content. Codes and counts are safe to log;
// vault paths are not.

import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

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

/** True if a normalized ruling or embed target names the image at `rel`. */
function names(target, rel) {
	const r = rel.toLowerCase();
	if (r === target || r.endsWith(`/${target}`)) return true;
	// A target without an extension names the file by its base name.
	return !isImageFile(target) && r.replace(/\.[^./]+$/, '').split('/').at(-1) === target.split('/').at(-1);
}

/**
 * Build the private image index from a raw vault's file list.
 *
 * @param {object} o
 * @param {string} o.root  the raw vault
 * @param {{ rel: string }[]} o.files  every file in it (`readVault().files`)
 * @param {{ file: string, text: string }[]} [o.rulings]  the Policy's `image` rulings
 * @returns {Promise<{ version: 1, images: object[] }>} each image:
 *   `{ rel, status, reason, asset }`. `status` is `publish`, `held`,
 *   `hidden`, `too-large`, or `unreadable`; `asset` is set for every image
 *   that can be read.
 */
export async function buildImageIndex({ root, files, rulings = [] }) {
	const parsed = rulings.map(({ file, text }) => ({ target: normalizeTarget(file), status: rulingStatus(text), used: false })).filter((r) => r.target);
	const imageFiles = files.map((f) => f.rel).filter(isImageFile);
	// A publish ruling that names several files (`image Portrait.png:
	// publish`, with two portraits of that name) publishes none of them;
	// it's reported.
	for (const r of parsed) r.ambiguous = r.status === 'publish' && imageFiles.filter((rel) => names(r.target, rel)).length > 1;
	// Every ruling that names a file counts, and a hold beats a publish.
	const rulingFor = (rel) => {
		const matching = parsed.filter((r) => names(r.target, rel));
		for (const r of matching) r.used = true;
		if (matching.some((r) => r.status === 'held')) return 'held';
		return matching.some((r) => !r.ambiguous) ? 'publish' : null;
	};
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
	// Rulings that name no image (a typo, or a removed file) are reported,
	// since an ignored hold would publish.
	return { version: 1, images, unmatchedRulings: parsed.filter((r) => !r.used || r.ambiguous).length };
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
	const images = Array.isArray(index?.images) ? index.images : [];
	const published = new Map();
	const heldAssets = new Set(images.filter((i) => i.status !== 'publish' && i.asset).map((i) => i.asset));
	for (const image of images) {
		if (image.status === 'publish' && image.asset && !heldAssets.has(image.asset) && !published.has(image.asset)) published.set(image.asset, image.rel);
	}
	return {
		resolve(target) {
			const t = normalizeTarget(target);
			if (!t || !isImageFile(t)) return { status: 'not-image', asset: null, reason: null };
			const matches = images.filter((i) => {
				const rel = i.rel.toLowerCase();
				return rel === t || rel.endsWith(`/${t}`);
			});
			if (matches.length === 0) return { status: 'missing', asset: null, reason: 'missing' };
			if (matches.length > 1) return { status: 'ambiguous', asset: null, reason: 'ambiguous' };
			const [image] = matches;
			if (image.status === 'publish' && heldAssets.has(image.asset)) return { status: 'held', asset: null, reason: 'copy-of-held', rel: image.rel };
			return { status: image.status, asset: image.status === 'publish' ? image.asset : null, reason: image.reason, rel: image.rel };
		},
		published: (asset) => published.has(asset),
		sourceOf: (asset) => published.get(asset) ?? null,
		counts() {
			const counts = {};
			for (const image of images) counts[image.status] = (counts[image.status] ?? 0) + 1;
			return counts;
		},
	};
}

/** The image files a note's text embeds, normalized (see `normalizeTarget`). */
export function embedsIn(text) {
	const found = new Set();
	for (const match of String(text).matchAll(/!\[\[([^[\]\n]*)\]\]/g)) {
		const t = normalizeTarget(match[1]);
		if (isImageFile(t)) found.add(t);
	}
	return found;
}

/**
 * True if an embed in a page source resolves to the same image file as one
 * of its note's own embeds. A note embed that is missing or ambiguous counts
 * for nothing.
 */
export function embeddedByNote(target, noteEmbeds, images) {
	const page = images.resolve(target).rel;
	if (!page) return false;
	for (const e of noteEmbeds) if (images.resolve(e).rel === page) return true;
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
