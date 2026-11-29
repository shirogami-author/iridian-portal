#!/usr/bin/env node
// Post-build privacy check on the built site (SPEC §5.2):
//
// - every HTML page carries exactly one robots meta tag, and it is
//   <meta name="robots" content="noindex, nofollow">;
// - no page links to a sitemap, and no sitemap file was generated;
// - no robots.txt was generated (the site doesn't control the host root).
//
//   node scripts/check-site.mjs [dist-dir]
//
// Prints counts only. Failing file paths are printed only with --verbose, for
// local debugging.

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const verbose = args.includes('--verbose');
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.resolve(args.find((a) => !a.startsWith('--')) ?? path.join(repoRoot, 'dist'));

// Errors from the file system carry absolute paths, which contain page names.
// Report only the error code, so nothing but counts reaches public logs.
for (const event of ['uncaughtException', 'unhandledRejection']) {
	process.on(event, (err) => {
		console.error(`check-site: file system error (${err?.code ?? 'unknown'})`);
		process.exit(1);
	});
}

async function walk(dir) {
	const files = [];
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) files.push(...(await walk(full)));
		else files.push(full);
	}
	return files;
}

const files = await walk(dist).catch(() => {
	console.error('check-site: no build output found; run the build first');
	process.exit(1);
});

// Exactly one robots meta tag per page, and it must be the noindex one, so a
// second, conflicting tag can't slip through.
const robotsMetaAny = /<meta\b[^>]*\bname\s*=\s*["']?robots\b[^>]*>/gi;
const robotsMetaNoindex = /^<meta\s+name="robots"\s+content="noindex, nofollow"\s*\/?>$/i;
const sitemapLink = /<link[^>]+rel="sitemap"/i;
const problems = [];
let pages = 0;

for (const file of files) {
	const rel = path.relative(dist, file);
	const base = path.basename(file).toLowerCase();
	if (base.startsWith('sitemap') && base.endsWith('.xml')) problems.push(['sitemap file', rel]);
	if (base === 'robots.txt') problems.push(['robots.txt', rel]);
	if (!file.endsWith('.html')) continue;
	pages += 1;
	const html = await readFile(file, 'utf8');
	const robots = html.match(robotsMetaAny) ?? [];
	if (robots.length === 0) problems.push(['missing noindex', rel]);
	else if (robots.length > 1) problems.push(['multiple robots tags', rel]);
	else if (!robotsMetaNoindex.test(robots[0])) problems.push(['wrong robots tag', rel]);
	if (sitemapLink.test(html)) problems.push(['sitemap link', rel]);
}

if (pages === 0) problems.push(['no HTML pages', '.']);

if (problems.length > 0) {
	const counts = {};
	for (const [kind] of problems) counts[kind] = (counts[kind] ?? 0) + 1;
	console.error(
		`check-site: FAIL (${Object.entries(counts)
			.map(([kind, n]) => `${kind}: ${n}`)
			.join(', ')})`,
	);
	if (verbose) for (const [kind, rel] of problems) console.error(`  ${kind}: ${rel}`);
	process.exit(1);
}

console.log(`check-site: pass (${pages} page(s), all noindex, no sitemap)`);
