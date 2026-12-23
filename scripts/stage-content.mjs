#!/usr/bin/env node
// Stage compiled pages from a checkout of the private content repo into
// src/content/docs/, where Starlight's docs loader reads them (SPEC §5.2),
// its images into src/content/assets/, where the pages' relative image
// paths point (SPEC §5.6), and its downloadable files into public/downloads/,
// which Astro copies to the site as they are. Astro optimizes the images at
// build time. Skill trees (docs/specs/skill-trees.md) are split: each
// `assets/trees/<hash>/tree.json` goes to src/content/trees/<hash>.json, for
// the Markdown plugin to draw at build time (it isn't served: the page shows
// all of it), and its icons to public/trees/<hash>/.
//
//   node scripts/stage-content.mjs <path-to-content-checkout>
//
// The target is replaced wholesale, so pages removed from the content repo
// disappear from the build. Files are copied, never symlinked, and symlinks in
// the source are refused, and so is any asset that isn't a hash-named image
// (`assets/images/<hash>.<ext>`), a published file
// (`assets/files/<hash>/<page>.<pdf|epub>`), or a tree
// (`assets/trees/<hash>/tree.json` and `<n>.webp`), or the hidden pages' keys
// file (`assets/hidden.json`, docs/specs/hidden-records.md), which goes to
// src/content/hidden.json for the build to read and is never served. Only counts are printed,
// never file names.

import { copyFile, cp, lstat, mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(repoRoot, 'src', 'content', 'docs');
const assetsTarget = path.join(repoRoot, 'src', 'content', 'assets');
const downloadsTarget = path.join(repoRoot, 'public', 'downloads');
const treesDataTarget = path.join(repoRoot, 'src', 'content', 'trees');
const treesTarget = path.join(repoRoot, 'public', 'trees');
const keysTarget = path.join(repoRoot, 'src', 'content', 'hidden.json');
const ASSET_FILE = /^[0-9a-f]{32}\.(?:png|jpg|webp)$/;
const HASH_DIR = /^[0-9a-f]{32}$/;
const DOWNLOAD_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*\.(?:pdf|epub)$/;
const TREE_FILE = /^(?:tree\.json|[1-9]\d{0,2}\.webp)$/;

function fail(message) {
	console.error(`stage-content: ${message}`);
	process.exit(1);
}

const [contentArg] = process.argv.slice(2);
if (!contentArg) fail('usage: node scripts/stage-content.mjs <path-to-content-checkout>');

const source = path.join(path.resolve(contentArg), 'docs');
const sourceStat = await lstat(source).catch(() => null);
if (!sourceStat?.isDirectory()) fail('the content checkout has no docs/ directory');

// Errors from the file system carry absolute paths, which contain page names.
// Report only the error code, so nothing but counts reaches public logs.
process.on('uncaughtException', (err) => fail(`file system error (${err?.code ?? 'unknown'})`));
process.on('unhandledRejection', (err) => fail(`file system error (${err?.code ?? 'unknown'})`));

let pages = 0;
async function scan(dir) {
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isSymbolicLink()) fail('symlinks are not allowed in the content tree');
		if (entry.isDirectory()) await scan(full);
		else if (/\.mdx?$/i.test(entry.name)) pages += 1;
	}
}
await scan(source);
if (pages === 0) fail('the content checkout has no pages');

// Images: only `assets/images/<hash>.<ext>`; files: only
// `assets/files/<hash>/<page>.<pdf|epub>`; plus `.gitkeep` placeholders.
const assetsSource = path.join(path.resolve(contentArg), 'assets');
let images = 0;
let files = 0;
const trees = [];
let keys = false;
async function scanAssets(dir, rel) {
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isSymbolicLink()) fail('symlinks are not allowed in the content tree');
		if (entry.name === '.gitkeep' && entry.isFile()) continue;
		if (entry.isFile() && rel === '' && entry.name === 'hidden.json') keys = true;
		else if (entry.isDirectory() && rel === '' && ['images', 'files', 'trees'].includes(entry.name)) await scanAssets(full, entry.name);
		else if (entry.isFile() && rel === 'images' && ASSET_FILE.test(entry.name)) images += 1;
		else if (entry.isDirectory() && rel === 'files' && HASH_DIR.test(entry.name)) await scanAssets(full, 'files/hash');
		else if (entry.isFile() && rel === 'files/hash' && DOWNLOAD_NAME.test(entry.name)) files += 1;
		else if (entry.isDirectory() && rel === 'trees' && HASH_DIR.test(entry.name)) {
			trees.push(entry.name);
			await scanAssets(full, 'trees/hash');
		} else if (entry.isFile() && rel === 'trees/hash' && TREE_FILE.test(entry.name)) continue;
		else fail('the content checkout has an asset that is not a hash-named image, a published file, or a tree (nor the keys file)');
	}
}
const isDir = async (p) => (await lstat(p).catch(() => null))?.isDirectory() ?? false;
if (await isDir(assetsSource)) await scanAssets(assetsSource, '');

await rm(target, { recursive: true, force: true });
await rm(assetsTarget, { recursive: true, force: true });
await rm(downloadsTarget, { recursive: true, force: true });
await rm(treesDataTarget, { recursive: true, force: true });
await rm(treesTarget, { recursive: true, force: true });
await rm(keysTarget, { force: true });
await mkdir(path.dirname(target), { recursive: true });
await cp(source, target, { recursive: true, verbatimSymlinks: true });
if (await isDir(path.join(assetsSource, 'images'))) await cp(path.join(assetsSource, 'images'), path.join(assetsTarget, 'images'), { recursive: true, verbatimSymlinks: true });
if (await isDir(path.join(assetsSource, 'files'))) await cp(path.join(assetsSource, 'files'), downloadsTarget, { recursive: true, verbatimSymlinks: true });
if (keys) await copyFile(path.join(assetsSource, 'hidden.json'), keysTarget);
for (const hash of trees) {
	const from = path.join(assetsSource, 'trees', hash);
	await mkdir(treesDataTarget, { recursive: true });
	await mkdir(path.join(treesTarget, hash), { recursive: true });
	for (const name of await readdir(from)) {
		if (name === 'tree.json') await copyFile(path.join(from, name), path.join(treesDataTarget, `${hash}.json`));
		else await copyFile(path.join(from, name), path.join(treesTarget, hash, name));
	}
}

console.log(`stage-content: staged ${pages} page(s), ${images} image(s), ${files} file(s), ${trees.length} tree(s), ${keys ? 'a' : 'no'} keys file`);
