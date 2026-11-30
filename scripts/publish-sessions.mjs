#!/usr/bin/env node
// The session publisher (SPEC §5.4). Deterministic, with no Claude. For each
// processed session note in the sanitized view, from both campaigns, it
// writes a page source: the H1 title, the `## Recap` section verbatim
// (including its italic provenance line), and the summary from the Session
// Index row.
//
//   node scripts/publish-sessions.mjs --sanitized <dir> --sources <dir> \
//     --manifest <file> [--vault-sha <sha>]
//
// `--sources` is the state repo's `sources/published/`. Sources of sessions
// that no longer publish (a recap removed, a session made pending again) are
// deleted, and so are their manifest entries; the compiler then removes
// their pages. A session whose recap is missing, empty, or unusual isn't
// verbatim, so it's skipped (it goes to the generator's queue from M5).
// Sessions the manifest marks `excluded` or `held` are left alone.
//
// Prints counts only.

import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { formatPage, parsePage } from '../src/lib/frontmatter.mjs';
import { ACTS, SOURCE_FIELDS, expectedSlug } from '../src/lib/model.mjs';
import { extractRecap, h1Title, parseSessionIndex } from './lib/sessions.mjs';
import { SESSION_INDEX, sha256 } from './lib/vault.mjs';

/** Manifest statuses a session publisher run must not overwrite. */
const KEEP_STATUSES = new Set(['excluded', 'held']);

/** Read the sanitized view: `[{ title, data, body, hash }]`. */
export async function readSanitized(dir) {
	const notes = [];
	for (const name of (await readdir(dir)).sort()) {
		if (!name.endsWith('.md')) continue;
		const text = await readFile(path.join(dir, name), 'utf8');
		const { data, body } = parsePage(text);
		notes.push({ title: name.slice(0, -3), data, body, hash: sha256(text) });
	}
	return notes;
}

/**
 * Build session page sources from the sanitized view.
 *
 * @param {{ title: string, data: object, body: string }[]} notes
 * @returns {{ pages: { note, slug, text, data }[], skipped: { note, reason }[] }}
 */
export function publishSessions(notes) {
	const index = notes.find((n) => n.data.kind === 'index' && n.title === SESSION_INDEX);
	const summaries = index ? parseSessionIndex(index.body) : new Map();
	const pages = [];
	const skipped = [];
	for (const note of notes) {
		if (note.data.kind !== 'session') continue;
		const skip = (reason) => skipped.push({ note: note.title, reason });
		const { session, campaign, act } = note.data;
		// Pending sessions are already gone; this is a second guard.
		if (note.data.encounter === 'not-yet-played') {
			skip('encounter-hint');
			continue;
		}
		if (!Number.isInteger(session)) {
			skip('no-number');
			continue;
		}
		const title = h1Title(note.body);
		if (!title) {
			skip('no-title');
			continue;
		}
		const recap = extractRecap(note.body);
		if (recap.status !== 'ok') {
			skip(`recap-${recap.status}`);
			continue;
		}
		if (campaign === 'main' && !ACTS.some((a) => a.label === act)) {
			skip('unknown-act');
			continue;
		}
		const data = {
			title,
			category: 'session',
			session,
			campaign,
			...(campaign === 'main' ? { act } : {}),
			...(summaries.has(note.title) ? { summary: summaries.get(note.title) } : {}),
		};
		const slug = expectedSlug(data);
		if (!slug) {
			skip('no-slug');
			continue;
		}
		pages.push({ note: note.title, slug, data, text: formatPage(data, recap.lines.join('\n'), SOURCE_FIELDS), hash: note.hash });
	}
	// Two notes for the same session can't both be its page.
	const byNumber = new Map();
	for (const page of pages) {
		const key = `${page.data.campaign}:${page.data.session}`;
		byNumber.set(key, (byNumber.get(key) ?? 0) + 1);
	}
	const unique = pages.filter((p) => {
		if (byNumber.get(`${p.data.campaign}:${p.data.session}`) === 1) return true;
		skipped.push({ note: p.note, reason: 'duplicate-number' });
		return false;
	});
	return { pages: unique, skipped };
}

/**
 * Apply a run's session pages to the manifest and the published sources.
 * Mutates `manifest`; returns `{ write: [{ note, text }], remove: [note], kept }`.
 *
 * @param {object} manifest
 * @param {{ pages: object[] }} result  from publishSessions
 * @param {{ vaultSha?: string, rawHashes?: Map<string, string> }} [options]
 */
export function applySessions(manifest, { pages }, { vaultSha, rawHashes = new Map() } = {}) {
	const write = [];
	const remove = [];
	let kept = 0;
	const produced = new Set();
	for (const page of pages) {
		const existing = manifest[page.note];
		if (existing && KEEP_STATUSES.has(existing.status)) {
			kept += 1;
			continue;
		}
		produced.add(page.note);
		const entry = {
			sanitized_hash: page.hash,
			...(rawHashes.has(page.note) ? { raw_hash: rawHashes.get(page.note) } : {}),
			status: 'deterministic',
			slug: page.slug,
		};
		// `decided_at` moves only when the decision's inputs change.
		const same = existing && ['sanitized_hash', 'raw_hash', 'status', 'slug'].every((k) => existing[k] === entry[k]);
		const decidedAt = same && existing.decided_at ? existing.decided_at : vaultSha;
		manifest[page.note] = { ...entry, ...(decidedAt ? { decided_at: decidedAt } : {}) };
		write.push({ note: page.note, text: page.text });
	}
	for (const [note, entry] of Object.entries(manifest)) {
		if (entry?.status === 'deterministic' && !produced.has(note)) {
			delete manifest[note];
			remove.push(note);
		}
	}
	return { write, remove, kept };
}

/** Write and remove page sources in a flat sources folder. */
export async function updateSources(dir, { write, remove }) {
	let written = 0;
	for (const { note, text } of write) {
		const file = path.join(dir, `${note}.md`);
		const before = await readFile(file, 'utf8').catch(() => null);
		if (before === text) continue;
		await writeFile(file, text);
		written += 1;
	}
	for (const note of remove) await rm(path.join(dir, `${note}.md`), { force: true });
	return { written, removed: remove.length };
}

/** Count skipped sessions by reason. */
export function countReasons(skipped) {
	const counts = {};
	for (const { reason } of skipped) counts[reason] = (counts[reason] ?? 0) + 1;
	return Object.entries(counts).map(([r, n]) => `${r}: ${n}`).join(', ');
}

async function main() {
	const fail = (err) => {
		console.error(`publish-sessions: FAIL (${err?.code ?? err?.name ?? 'unknown'})`);
		process.exit(1);
	};
	process.on('uncaughtException', fail);
	process.on('unhandledRejection', fail);
	const { values } = parseArgs({
		options: { sanitized: { type: 'string' }, sources: { type: 'string' }, manifest: { type: 'string' }, 'vault-sha': { type: 'string' } },
	});
	if (!values.sanitized || !values.sources || !values.manifest) {
		console.error('usage: publish-sessions.mjs --sanitized <dir> --sources <dir> --manifest <file> [--vault-sha <sha>]');
		process.exit(1);
	}
	const manifest = JSON.parse(await readFile(values.manifest, 'utf8').catch(() => '{}'));
	const result = publishSessions(await readSanitized(values.sanitized));
	const changes = applySessions(manifest, result, { vaultSha: values['vault-sha'] });
	const { written, removed } = await updateSources(values.sources, changes);
	await writeFile(values.manifest, `${JSON.stringify(manifest, null, 2)}\n`);
	const reasons = countReasons(result.skipped);
	console.log(
		`publish-sessions: ${result.pages.length} session page(s), ${written} written, ${removed} removed, ${changes.kept} left as ruled, ` +
			`${result.skipped.length} skipped${reasons ? ` (${reasons})` : ''}`,
	);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
