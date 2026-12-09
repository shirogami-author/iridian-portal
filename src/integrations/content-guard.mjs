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
// The rules are shared with the deterministic checks (src/lib/page-rules.mjs).
// The guard reports counts only, because the deploy log is public. Set
// PORTAL_GUARD_VERBOSE=1 locally to list the failing files.

import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkCompiledPage } from '../lib/page-rules.mjs';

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
 * Check a docs directory, the assets folder beside it, and the staged
 * downloads (`null`: none, so any download link fails). Returns
 * `{ pages, problems: [{ code, file }] }`.
 */
export async function guardContent(docsDir, assetsDir = path.join(path.dirname(docsDir), 'assets'), downloadsDir = null) {
	const { images, problems } = await guardAssets(assetsDir);
	const downloads = await guardDownloads(downloadsDir);
	problems.push(...downloads.problems);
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
				const { issues } = checkCompiledPage(rel, text);
				for (const { code } of issues) problems.push({ code, file: rel });
				for (const match of text.matchAll(IMAGE_REF)) if (!images.has(match[1])) problems.push({ code: 'images:missing', file: rel });
				for (const match of text.matchAll(DOWNLOAD_REF)) if (!downloads.files.has(match[1])) problems.push({ code: 'files:missing', file: rel });
			}
		}
	};
	await walk(docsDir);
	return { pages, problems };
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
				let result;
				try {
					result = await guardContent(docs, undefined, downloads);
				} catch (err) {
					throw new Error(`content guard: file system error (${err?.code ?? 'unknown'})`);
				}
				const { pages, problems } = result;
				if (problems.length > 0) {
					if (process.env.PORTAL_GUARD_VERBOSE === '1') {
						for (const { code, file } of problems) logger.error(`${code}: ${file}`);
					}
					throw new Error(`content guard: FAIL (${summarize(problems)})`);
				}
				logger.info(`content guard: pass (${pages} page(s))`);
			},
		},
	};
}
