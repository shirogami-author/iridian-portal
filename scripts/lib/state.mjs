// The private state repo (SPEC §5.7): reading and writing its files.
//
//   manifest.json        one entry per sanitized vault note
//   state.json           last synced SHAs, the work queue, run history, usage
//   held.json            open held items
//   pending.json         metadata for sources/pending/ (hash at generation)
//   sources/published/   last audited source per page
//   sources/pending/     generated but not yet audited
//
// Everything here names vault notes. It's read and written by the sync
// only, and never printed.

import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const STATE_VERSION = 1;
/** How many runs `state.json` remembers. */
export const RUN_HISTORY = 60;

export function emptyState() {
	return {
		version: STATE_VERSION,
		vault_sha: null,
		tooling_sha: null,
		sanitized_hash: null,
		policy_hash: null,
		policy_lines: [],
		content_sha: null,
		content_stale: false,
		raw_hashes: {},
		queue: {},
		runs: [],
		usage: {},
	};
}

async function readJsonOr(file, fallback) {
	try {
		return JSON.parse(await readFile(file, 'utf8'));
	} catch (err) {
		if (err.code === 'ENOENT') return fallback;
		throw Object.assign(new Error('state file unreadable'), { code: 'ESTATEFILE' });
	}
}

/** Read a flat folder of `<note>.md` sources into a Map. Missing folder: empty. */
async function readSourceDir(dir) {
	const sources = new Map();
	let entries;
	try {
		entries = await readdir(dir, { withFileTypes: true });
	} catch (err) {
		if (err.code === 'ENOENT') return sources;
		throw err;
	}
	for (const entry of entries) {
		if (entry.name.startsWith('.')) continue;
		if (!entry.isFile() || !entry.name.endsWith('.md')) throw Object.assign(new Error('bad source entry'), { code: 'EBADSOURCE' });
		sources.set(entry.name.slice(0, -3), await readFile(path.join(dir, entry.name), 'utf8'));
	}
	return sources;
}

/**
 * Read the state repo. Pending sources without metadata, and metadata
 * without a source, are dropped: neither can be audited.
 */
export async function loadStateRepo(dir) {
	const manifest = await readJsonOr(path.join(dir, 'manifest.json'), {});
	const state = { ...emptyState(), ...(await readJsonOr(path.join(dir, 'state.json'), {})) };
	const held = await readJsonOr(path.join(dir, 'held.json'), { items: [] });
	const pendingMeta = await readJsonOr(path.join(dir, 'pending.json'), {});
	const published = await readSourceDir(path.join(dir, 'sources', 'published'));
	const pendingSources = await readSourceDir(path.join(dir, 'sources', 'pending'));
	const pending = {};
	for (const [note, meta] of Object.entries(pendingMeta)) {
		if (pendingSources.has(note)) pending[note] = { ...meta, text: pendingSources.get(note) };
	}
	return { manifest, state, held: Array.isArray(held.items) ? held.items : [], pending, published: Object.fromEntries(published) };
}

const sortedObject = (obj) => Object.fromEntries(Object.keys(obj).sort().map((k) => [k, obj[k]]));
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** Make a flat source folder hold exactly `sources` ({ note: text }). */
async function syncSourceDir(dir, sources) {
	await mkdir(dir, { recursive: true });
	const want = new Map(Object.entries(sources));
	for (const name of await readdir(dir)) {
		if (name.startsWith('.') || !name.endsWith('.md')) continue;
		const note = name.slice(0, -3);
		if (!want.has(note)) await rm(path.join(dir, name));
	}
	for (const [note, text] of want) {
		const file = path.join(dir, `${note}.md`);
		const before = await readFile(file, 'utf8').catch(() => null);
		if (before !== text) await writeFile(file, text);
	}
}

/** Write the pending sources and their metadata (the mid-run push). */
export async function writePending(dir, pending) {
	const meta = {};
	const texts = {};
	for (const [note, { text, ...rest }] of Object.entries(pending)) {
		meta[note] = rest;
		texts[note] = text;
	}
	await writeFile(path.join(dir, 'pending.json'), json(sortedObject(meta)));
	await syncSourceDir(path.join(dir, 'sources', 'pending'), texts);
}

/** Write the whole state repo. */
export async function writeStateRepo(dir, { manifest, state, held, pending, published }) {
	await writeFile(path.join(dir, 'manifest.json'), json(sortedObject(manifest)));
	await writeFile(path.join(dir, 'state.json'), json({ ...state, queue: sortedObject(state.queue), raw_hashes: sortedObject(state.raw_hashes) }));
	await writeFile(path.join(dir, 'held.json'), json({ items: held }));
	await writePending(dir, pending);
	await syncSourceDir(path.join(dir, 'sources', 'published'), published);
}

/** Paths the mid-run pending push may touch. */
export const PENDING_PATHS = ['pending.json', 'sources/pending'];
