// Images (SPEC §5.6, from M7). An image reaches the site only when a
// published page embeds it (`![[file.png]]`) and nothing holds it:
//
// - the vault's image files are indexed with a content hash. The index is
//   private (it holds vault paths): it lives in the work folder, never in a
//   repo;
// - images in a `DM Notes` folder or a dot folder are never published. An
//   embed that could mean one of them is ambiguous, and fails closed;
// - battle maps (any path word that is or ends in "map", or "battle") are
//   held unless an `image <file>: publish` ruling says otherwise. Any other
//   `image` ruling holds the image;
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
	return words.some((w) => w === 'battle' || /maps?$/.test(w));
}

/** The status an image ruling gives: `publish` if its first word says so, else `held`. */
const rulingStatus = (text) => (/^publish\b/i.test(String(text).trim()) ? 'publish' : 'held');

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
	const byRuling = new Map();
	for (const { file, text } of rulings) {
		const key = String(file).trim().toLowerCase();
		// The first ruling for a file wins, as with party rules.
		if (key && !byRuling.has(key)) byRuling.set(key, rulingStatus(text));
	}
	const rulingFor = (rel) => byRuling.get(rel.toLowerCase()) ?? byRuling.get(rel.split('/').at(-1).toLowerCase());

	const images = [];
	for (const { rel } of files) {
		if (!isImageFile(rel)) continue;
		if (isHiddenPath(rel)) {
			images.push({ rel, status: 'hidden', reason: 'dm-or-dot-folder', asset: null });
			continue;
		}
		const full = path.join(root, ...rel.split('/'));
		const { size } = await stat(full);
		if (size > MAX_BYTES) {
			images.push({ rel, status: 'too-large', reason: 'too-large', asset: null });
			continue;
		}
		const bytes = await readFile(full);
		try {
			await sharp(bytes).metadata();
		} catch {
			images.push({ rel, status: 'unreadable', reason: 'unreadable', asset: null });
			continue;
		}
		const asset = `images/${createHash('sha256').update(bytes).digest('hex').slice(0, 32)}.${OUTPUT_EXTENSION[extOf(rel)]}`;
		const ruled = rulingFor(rel);
		if (ruled) images.push({ rel, status: ruled, reason: 'ruling', asset });
		else if (isBattleMap(rel)) images.push({ rel, status: 'held', reason: 'battle-map', asset });
		else images.push({ rel, status: 'publish', reason: 'embedded', asset });
	}
	images.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
	return { version: 1, images };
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
 * - `published(asset)`: true if some publishable image has that asset path.
 * - `sourceOf(asset)`: the vault path of a publishable image with that asset.
 */
export function imageResolver(index) {
	const images = Array.isArray(index?.images) ? index.images : [];
	const published = new Map();
	for (const image of images) if (image.status === 'publish' && image.asset && !published.has(image.asset)) published.set(image.asset, image.rel);
	return {
		resolve(target) {
			const t = String(target).trim().replace(/^\/+/, '').toLowerCase();
			if (!t || !isImageFile(t)) return { status: 'not-image', asset: null, reason: null };
			const matches = images.filter((i) => {
				const rel = i.rel.toLowerCase();
				return rel === t || rel.endsWith(`/${t}`);
			});
			if (matches.length === 0) return { status: 'missing', asset: null, reason: 'missing' };
			if (matches.length > 1) return { status: 'ambiguous', asset: null, reason: 'ambiguous' };
			const [image] = matches;
			return { status: image.status, asset: image.status === 'publish' ? image.asset : null, reason: image.reason };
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

/** The relative path from a compiled page (`docs/<slug>.md`) to the content root. */
export const toContentRoot = (slug) => '../'.repeat(String(slug).split('/').length);

/** A compiled Markdown image reference: `![alt](../../assets/images/<hash>.<ext>)`. */
const IMAGE_REF = /!\[[^\]\n]*\]\(((?:\.\.\/)+)assets\/(images\/[0-9a-f]{32}\.(?:png|jpg|webp))\)/g;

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
