#!/usr/bin/env node
// Seal the sealed records in a built site (docs/specs/hidden-records.md).
// Astro builds a sealed record in plain text; this step runs after
// check-site and before anything is uploaded:
//
//   node scripts/seal.mjs [dist-dir] [--keys <file>]
//
// For each sealed record in the staged keys file (src/content/hidden.json,
// or `--keys`), it cuts the record's HTML out of its content area, encrypts
// it under the record's key, and writes it to `<dist>/sealed/<token>.json`.
// The page keeps its title, badges, description, and seal, and an empty
// content area. `check-site --sealed` then checks the result.
//
// It fails, and changes nothing, on a hidden page with no key entry, a
// sealed page (one with a seal, `data-seal`) with no key, a record that shows
// no seal, one whose content area can't be found, or one that's empty
// (already sealed). A key entry with no page is only counted: that's a page
// taken down by deleting it from the content repo, which must still deploy.
// It prints counts only: the deploy log is public.

import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { NO_KEYS, sealRecord } from '../src/lib/hidden.mjs';
import { HIDDEN_FOLDER, tokenOf } from '../src/lib/model.mjs';
import { contentArea } from './lib/content-area.mjs';
import { parseKeys } from './lib/hidden-pages.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEAL = /<div\b[^>]*\bdata-seal="([^"]*)"/g;

/**
 * Seal a built site. Returns `{ sealed, unused, problems }`; `unused` is how
 * many key entries have no page. With any problem, nothing was written.
 * Problems are codes, with no page or key.
 */
export async function sealSite(dist, keys) {
	const problems = [];
	const pages = new Map(); // token → its built HTML
	for (const entry of await readdir(path.join(dist, HIDDEN_FOLDER), { withFileTypes: true }).catch((err) => {
		if (err.code === 'ENOENT') return [];
		throw err;
	})) {
		if (entry.name.startsWith('.')) continue; // macOS's .DS_Store
		const token = tokenOf(`${HIDDEN_FOLDER}/${entry.name}`);
		if (token) pages.set(token, await readFile(path.join(dist, HIDDEN_FOLDER, entry.name, 'index.html'), 'utf8'));
		else problems.push('not a hidden page');
	}
	const listed = new Map(keys.pages.map((p) => [tokenOf(p.page), p]));
	const unused = [...listed.keys()].filter((token) => !pages.has(token)).length;

	const writes = [];
	for (const [token, html] of pages) {
		const seals = [...html.matchAll(SEAL)].map((m) => m[1]);
		const key = listed.get(token);
		if (!key) problems.push('page with no key');
		else if (!key.sealed && seals.length > 0) problems.push('sealed page with no key');
		if (!key?.sealed) continue;
		if (seals.length !== 1 || seals[0] !== token) {
			problems.push('sealed page with no seal');
			continue;
		}
		const area = contentArea(html);
		const inner = area ? html.slice(area.start, area.end) : '';
		if (inner.trim() === '') {
			problems.push(area ? 'nothing to seal' : 'no content area');
			continue;
		}
		writes.push({ token, html: `${html.slice(0, area.start)}${html.slice(area.end)}`, record: await sealRecord(inner, key.keys[0]) });
	}
	if (problems.length > 0) return { sealed: 0, unused, problems };

	if (writes.length > 0) await mkdir(path.join(dist, 'sealed'), { recursive: true });
	for (const { token, html, record } of writes) {
		await writeFile(path.join(dist, 'sealed', `${token}.json`), JSON.stringify(record));
		await writeFile(path.join(dist, HIDDEN_FOLDER, token, 'index.html'), html);
	}
	return { sealed: writes.length, unused, problems };
}

async function main() {
	const fail = (message) => {
		console.error(`seal: ${message}`);
		process.exit(1);
	};
	// Errors from the file system carry paths, which hold page addresses.
	for (const event of ['uncaughtException', 'unhandledRejection']) process.on(event, (err) => fail(`error (${err?.code ?? err?.name ?? 'unknown'})`));
	const { values, positionals } = parseArgs({ allowPositionals: true, options: { keys: { type: 'string' } } });
	const dist = path.resolve(positionals[0] ?? path.join(repoRoot, 'dist'));
	const keysFile = path.resolve(values.keys ?? path.join(repoRoot, 'src', 'content', 'hidden.json'));
	// A content repo with nothing hidden has no keys file.
	const text = await readFile(keysFile, 'utf8').catch((err) => {
		if (err.code === 'ENOENT') return null;
		throw err;
	});
	const keys = text === null ? NO_KEYS : parseKeys(text);
	if (!keys) fail('FAIL (the keys file is not sound)');
	const { sealed, unused, problems } = await sealSite(dist, keys);
	if (problems.length > 0) {
		const counts = {};
		for (const p of problems) counts[p] = (counts[p] ?? 0) + 1;
		fail(`FAIL (${Object.entries(counts).map(([p, n]) => `${p}: ${n}`).join(', ')})`);
	}
	console.log(`seal: sealed ${sealed} record(s)${unused > 0 ? `; ${unused} key entry(s) with no page` : ''}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
