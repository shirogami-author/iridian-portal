// The build-time guard (SPEC §5.2). Before Astro builds, it checks every
// staged page in src/content/docs/ and fails the build if any page:
//
// - isn't Markdown (`.mdx` is refused outright: MDX can import modules and
//   run code at build time, in the job that holds the content key);
// - has frontmatter outside the portal schema, or sits in the wrong folder
//   for its category;
// - contains an unresolved `[[`, a `[!secret]`, another DM-only marker, a
//   leftover callout, raw HTML outside a small allowlist, or an external link.
//
// It also refuses anything in src/content/assets/ but hash-named images
// (`images/<hash>.<ext>`), and an image a page refers to that isn't there;
// and anything in public/downloads/ but published files
// (`<hash>/<page>.<pdf|epub>`), and a download a page links that isn't there.
//
// Skill trees (docs/specs/skill-trees.md): it refuses anything in
// src/content/trees/ but `<hash>.json` trees that match the tree schema,
// anything in public/trees/ but `<hash>/<n>.webp` icons that their tree
// names, a tree whose icons aren't all there, a tree or icon no page shows,
// and a page that shows a tree that isn't staged. The page rules refuse a
// tree directive that isn't alone in its paragraph, any other leaf
// directive, and a tree on a session page or the landing page.
//
// Hidden pages (docs/specs/hidden-records.md): it refuses a staged keys file
// (src/content/hidden.json) that isn't sound, a page in docs/hidden/ with no
// entry in it, and an entry whose `sealed` isn't what the page's `access`
// says. With no keys file, any hidden page is refused. An entry with no page
// is only counted: that's a page taken down by deleting it from the content
// repo, which must still deploy. The page rules refuse `access` outside
// docs/hidden/, a page there without it, and an image, a download, or a tree
// in a sealed record.
//
// The rules are shared with the deterministic checks (src/lib/page-rules.mjs).
// The guard reports counts only, because the deploy log is public. Set
// PORTAL_GUARD_VERBOSE=1 locally to list the failing files.

import { lstat, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'astro/zod';
import { NO_KEYS, keysProblems } from '../lib/hidden.mjs';
import { HIDDEN_FOLDER } from '../lib/model.mjs';
import { checkCompiledPage, stripCode } from '../lib/page-rules.mjs';
import { TREE_HASH, TREE_ICON, treeSchema, treesIn } from '../lib/skill-tree.mjs';

const ASSET_FILE = /^[0-9a-f]{32}\.(?:png|jpg|webp)$/;
const IMAGE_REF = /!\[[^[\]\\\n]*\]\((?:\.\.\/)+assets\/(images\/[0-9a-f]{32}\.(?:png|jpg|webp))\)/g;
// The same forms as scripts/lib/files.mjs, which the site build doesn't import.
const DOWNLOAD_FILE = /^[0-9a-f]{32}\/[a-z0-9]+(?:-[a-z0-9]+)*\.(?:pdf|epub)$/;
const DOWNLOAD_REF = /\]\(\s*<?\/[^/)\s>]+\/downloads\/([^)\s>]*)/g;

/** Check the staged downloads folder. Returns `{ files: Set<rel>, problems }`. */
export async function guardDownloads(downloadsDir) {
	const problems = [];
	const files = new Set();
	if (!downloadsDir) return { files, problems };
	const walk = async (dir, rel) => {
		let entries;
		try {
			entries = await readdir(dir, { withFileTypes: true });
		} catch (err) {
			if (err.code === 'ENOENT' && dir === downloadsDir) return;
			throw err;
		}
		for (const entry of entries) {
			const childRel = rel ? `${rel}/${entry.name}` : entry.name;
			if (entry.isSymbolicLink()) problems.push({ code: 'structure:symlink', file: `downloads/${childRel}` });
			else if (entry.isDirectory() && rel === '' && /^[0-9a-f]{32}$/.test(entry.name)) await walk(path.join(dir, entry.name), childRel);
			else if (entry.isFile() && DOWNLOAD_FILE.test(childRel)) files.add(childRel);
			else problems.push({ code: 'structure:download', file: `downloads/${childRel}` });
		}
	};
	await walk(downloadsDir, '');
	return { files, problems };
}

/**
 * Check the staged skill trees: their data (`src/content/trees/<hash>.json`)
 * and icons (`public/trees/<hash>/<n>.webp`). Returns `{ trees: Set<hash>,
 * problems }`.
 */
export async function guardTrees(dataDir, iconsDir) {
	const problems = [];
	const trees = new Map(); // hash → the icons its tree names
	const list = async (dir) => {
		try {
			return await readdir(dir, { withFileTypes: true });
		} catch (err) {
			if (err.code === 'ENOENT') return [];
			throw err;
		}
	};
	const schema = treeSchema(z);
	for (const entry of dataDir ? await list(dataDir) : []) {
		const hash = entry.name.slice(0, -'.json'.length);
		if (entry.isSymbolicLink()) problems.push({ code: 'structure:symlink', file: `trees/${entry.name}` });
		else if (!entry.isFile() || !entry.name.endsWith('.json') || !TREE_HASH.test(hash)) problems.push({ code: 'structure:tree', file: `trees/${entry.name}` });
		else {
			let data = null;
			try {
				data = JSON.parse(await readFile(path.join(dataDir, entry.name), 'utf8'));
			} catch {
				// Unreadable: fails the schema below.
			}
			const result = schema.safeParse(data);
			if (!result.success) problems.push({ code: 'trees:schema', file: `trees/${entry.name}` });
			else trees.set(hash, new Set(result.data.skills.map((s) => s.icon).filter(Boolean)));
		}
	}
	const seenIcons = new Map([...trees.keys()].map((h) => [h, new Set()]));
	for (const entry of iconsDir ? await list(iconsDir) : []) {
		const rel = `public/trees/${entry.name}`;
		if (entry.isSymbolicLink()) problems.push({ code: 'structure:symlink', file: rel });
		else if (!entry.isDirectory() || !TREE_HASH.test(entry.name)) problems.push({ code: 'structure:tree', file: rel });
		else {
			for (const icon of await list(path.join(iconsDir, entry.name))) {
				const iconRel = `${rel}/${icon.name}`;
				if (icon.isSymbolicLink()) problems.push({ code: 'structure:symlink', file: iconRel });
				else if (!icon.isFile() || !TREE_ICON.test(icon.name)) problems.push({ code: 'structure:tree', file: iconRel });
				else if (!trees.get(entry.name)?.has(icon.name)) problems.push({ code: 'trees:stray-icon', file: iconRel });
				else seenIcons.get(entry.name).add(icon.name);
			}
		}
	}
	for (const [hash, icons] of trees) {
		for (const icon of icons) if (!seenIcons.get(hash).has(icon)) problems.push({ code: 'trees:missing-icon', file: `public/trees/${hash}/${icon}` });
	}
	return { trees: new Set(trees.keys()), problems };
}

/** Check the staged assets folder. Returns `{ images: Set<asset>, problems }`. */
export async function guardAssets(assetsDir) {
	const problems = [];
	const images = new Set();
	const walk = async (dir, rel) => {
		let entries;
		try {
			entries = await readdir(dir, { withFileTypes: true });
		} catch (err) {
			if (err.code === 'ENOENT' && dir === assetsDir) return;
			throw err;
		}
		for (const entry of entries) {
			const childRel = rel ? `${rel}/${entry.name}` : entry.name;
			if (entry.isSymbolicLink()) problems.push({ code: 'structure:symlink', file: `assets/${childRel}` });
			else if (entry.name === '.gitkeep' && entry.isFile()) continue;
			else if (entry.isDirectory() && childRel === 'images') await walk(path.join(dir, entry.name), childRel);
			else if (entry.isFile() && rel === 'images' && ASSET_FILE.test(entry.name)) images.add(childRel);
			else problems.push({ code: 'structure:asset', file: `assets/${childRel}` });
		}
	};
	await walk(assetsDir, '');
	return { images, problems };
}

/**
 * Check the staged keys file. Returns `{ keys, problems }`: `keys` is an empty
 * file's when there is none, and null when it isn't sound.
 */
export async function guardKeys(keysFile) {
	const stat = await lstat(keysFile).catch((err) => {
		if (err.code === 'ENOENT') return null;
		throw err;
	});
	if (!stat) return { keys: NO_KEYS, problems: [] };
	const file = path.basename(keysFile);
	if (stat.isSymbolicLink()) return { keys: null, problems: [{ code: 'structure:symlink', file }] };
	let data = null;
	try {
		data = JSON.parse(await readFile(keysFile, 'utf8'));
	} catch (err) {
		if (!(err instanceof SyntaxError)) throw err;
		// Unreadable: not the file's shape, below.
	}
	const problems = keysProblems(data).map((code) => ({ code, file }));
	return { keys: problems.length === 0 ? data : null, problems };
}

/**
 * Check a docs directory, the assets folder beside it, the staged
 * downloads (`null`: none, so any download link fails), the staged
 * trees (`{ data, icons }` folders; `null`: none, so any tree fails), and the
 * hidden pages' keys file beside the docs directory.
 * Returns `{ pages, unusedKeys, problems: [{ code, file }] }`; `unusedKeys` is
 * how many key entries have no page.
 */
export async function guardContent(
	docsDir,
	assetsDir = path.join(path.dirname(docsDir), 'assets'),
	downloadsDir = null,
	treesDirs = null,
	keysFile = path.join(path.dirname(docsDir), 'hidden.json'),
) {
	const { images, problems } = await guardAssets(assetsDir);
	const downloads = await guardDownloads(downloadsDir);
	problems.push(...downloads.problems);
	const trees = await guardTrees(treesDirs?.data ?? null, treesDirs?.icons ?? null);
	problems.push(...trees.problems);
	const treesUsed = new Set();
	const { keys, problems: keyProblems } = await guardKeys(keysFile);
	problems.push(...keyProblems);
	const keyed = new Map(keys?.pages.map((p) => [p.page, p]));
	let pages = 0;
	const walk = async (dir) => {
		let entries;
		try {
			entries = await readdir(dir, { withFileTypes: true });
		} catch (err) {
			if (err.code === 'ENOENT' && dir === docsDir) return;
			throw err;
		}
		for (const entry of entries) {
			const full = path.join(dir, entry.name);
			const rel = path.relative(docsDir, full).split(path.sep).join('/');
			if (entry.isSymbolicLink()) problems.push({ code: 'structure:symlink', file: rel });
			else if (entry.isDirectory()) await walk(full);
			else if (entry.name === '.gitkeep') continue;
			else if (!entry.name.endsWith('.md') || entry.name.startsWith('.')) problems.push({ code: 'structure:not-markdown', file: rel });
			else {
				pages += 1;
				const text = await readFile(full, 'utf8');
				const { issues, data, body } = checkCompiledPage(rel, text);
				for (const { code } of issues) problems.push({ code, file: rel });
				if (keys && rel.startsWith(`${HIDDEN_FOLDER}/`)) {
					const slug = rel.slice(0, -'.md'.length);
					const entry = keyed.get(slug);
					if (!entry) problems.push({ code: 'keys:missing', file: rel });
					else if (entry.sealed !== (data?.access === 'sealed')) problems.push({ code: 'keys:access', file: rel });
					keyed.delete(slug);
				}
				for (const hash of treesIn(stripCode(body).prose)) {
					if (!trees.trees.has(hash)) problems.push({ code: 'trees:missing', file: rel });
					treesUsed.add(hash);
				}
				for (const match of text.matchAll(IMAGE_REF)) if (!images.has(match[1])) problems.push({ code: 'images:missing', file: rel });
				for (const match of text.matchAll(DOWNLOAD_REF)) if (!downloads.files.has(match[1])) problems.push({ code: 'files:missing', file: rel });
			}
		}
	};
	await walk(docsDir);
	for (const hash of trees.trees) if (!treesUsed.has(hash)) problems.push({ code: 'trees:unused', file: `trees/${hash}.json` });
	return { pages, unusedKeys: keyed.size, problems };
}

/** Summarize problems as `code: count` pairs, with no file names. */
export function summarize(problems) {
	const counts = {};
	for (const { code } of problems) counts[code] = (counts[code] ?? 0) + 1;
	return Object.entries(counts)
		.map(([code, n]) => `${code}: ${n}`)
		.join(', ');
}

/** The Astro integration. */
export default function contentGuard() {
	return {
		name: 'iridian-portal:content-guard',
		hooks: {
			'astro:config:setup': async ({ config, command, logger }) => {
				if (command !== 'build' && command !== 'dev') return;
				const docs = fileURLToPath(new URL('./content/docs/', config.srcDir));
				const downloads = fileURLToPath(new URL('./downloads/', config.publicDir));
				const trees = { data: fileURLToPath(new URL('./content/trees/', config.srcDir)), icons: fileURLToPath(new URL('./trees/', config.publicDir)) };
				const keys = fileURLToPath(new URL('./content/hidden.json', config.srcDir));
				let result;
				try {
					result = await guardContent(docs, undefined, downloads, trees, keys);
				} catch (err) {
					throw new Error(`content guard: file system error (${err?.code ?? 'unknown'})`);
				}
				const { pages, unusedKeys, problems } = result;
				if (problems.length > 0) {
					if (process.env.PORTAL_GUARD_VERBOSE === '1') {
						for (const { code, file } of problems) logger.error(`${code}: ${file}`);
					}
					throw new Error(`content guard: FAIL (${summarize(problems)})`);
				}
				logger.info(`content guard: pass (${pages} page(s)${unusedKeys > 0 ? `; ${unusedKeys} key entry(s) with no page` : ''})`);
			},
		},
	};
}
