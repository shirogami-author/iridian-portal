#!/usr/bin/env node
// Stage compiled pages from a checkout of the private content repo into
// src/content/docs/, where Starlight's docs loader reads them (SPEC §5.2).
//
//   node scripts/stage-content.mjs <path-to-content-checkout>
//
// The target is replaced wholesale, so pages removed from the content repo
// disappear from the build. Files are copied, never symlinked, and symlinks in
// the source are refused. Only counts are printed, never file names.

import { cp, lstat, mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(repoRoot, 'src', 'content', 'docs');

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

await rm(target, { recursive: true, force: true });
await mkdir(path.dirname(target), { recursive: true });
await cp(source, target, { recursive: true, verbatimSymlinks: true });

console.log(`stage-content: staged ${pages} page(s)`);
