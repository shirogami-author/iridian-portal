// Reading a raw Obsidian vault (SPEC §5.3, §5.5): every file, classified by
// where it sits, with each note's frontmatter parsed.
//
// The vault's own conventions decide what each note is. The top-level folder
// gives its kind; `DM Notes/` is DM-only apart from the Portal Policy;
// `Home.md` and `Sessions/Session Index.md` are index notes. Nothing here
// names campaign content.
//
// It fails closed. A symlink, an unreadable frontmatter block, or two notes
// with the same title (case-insensitively, as Obsidian resolves links) stops
// the run with a VaultError, whose code is safe to log.

import { createHash } from 'node:crypto';
import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { FrontmatterError, parseFrontmatterText, splitFrontmatter } from '../../src/lib/frontmatter.mjs';

/** A vault problem that stops the run. `code` is safe to log. */
export class VaultError extends Error {
	constructor(code, detail = '') {
		super(detail ? `${code}: ${detail}` : code);
		this.code = code;
		this.detail = detail;
	}
}

/** The sanitized `kind` for each top-level folder (SPEC §5.3). */
export const KIND_FOR_FOLDER = {
	Characters: 'character',
	Locations: 'location',
	Organizations: 'organization',
	Items: 'item',
	Events: 'event',
	Lore: 'lore',
	Sessions: 'session',
};

/** Kinds of entity note: the notes that can become portal pages by name. */
export const ENTITY_KINDS = new Set(['character', 'location', 'organization', 'item', 'event', 'lore']);

export const DM_FOLDER = 'DM Notes';
export const POLICY_PATH = 'DM Notes/Portal Policy.md';
export const SESSION_INDEX = 'Session Index';
export const HOME = 'Home';

export const sha256 = (text) => `sha256:${createHash('sha256').update(text).digest('hex')}`;

/**
 * Where a vault file belongs, from its path alone:
 *
 * - `dot`: anything under a dot folder (`.obsidian/`, `.claude/`, `.trash/`)
 *   or a dot file;
 * - `non-markdown`: attachments and other files;
 * - `claude-md`: a `CLAUDE.md` anywhere;
 * - `policy`: `DM Notes/Portal Policy.md`;
 * - `dm-notes`: everything else in a `DM Notes` folder, at any depth and in
 *   any case (`Characters/dm notes/…` too), to fail closed;
 * - `index`: a note at the vault root, or the Session Index;
 * - an entity or session kind, from the top-level folder;
 * - `unknown-folder`: a note in a top-level folder the conventions don't name.
 */
export function classify(rel) {
	const parts = rel.split('/');
	const name = parts.at(-1);
	if (parts.some((p) => p.startsWith('.'))) return 'dot';
	if (!name.toLowerCase().endsWith('.md')) return 'non-markdown';
	if (name === 'CLAUDE.md') return 'claude-md';
	if (rel === POLICY_PATH) return 'policy';
	if (parts.slice(0, -1).some((p) => p.toLowerCase() === DM_FOLDER.toLowerCase())) return 'dm-notes';
	if (parts.length === 1) return 'index';
	if (parts[0] === 'Sessions' && parts.length === 2 && name.slice(0, -3) === SESSION_INDEX) return 'index';
	return KIND_FOR_FOLDER[parts[0]] ?? 'unknown-folder';
}

/** Parse a note's text: `{ frontmatter, body }`. frontmatter is null if absent. */
export function parseNote(text) {
	const normalized = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
	if (!normalized.startsWith('---\n')) {
		// Something that looks like a frontmatter fence but isn't one would put
		// the YAML (a `player:` line, say) into the body. Refuse it.
		if (/^\s*-{3,}[ \t]*(?:\n|$)/.test(normalized)) throw new VaultError('frontmatter-unreadable', 'fence');
		return { frontmatter: null, body: normalized };
	}
	// Only a FrontmatterError's `code` goes into the VaultError: its `detail`
	// and `message` can hold vault values, and CLI failure lines are logged.
	let split;
	try {
		split = splitFrontmatter(normalized);
	} catch (err) {
		if (err instanceof FrontmatterError) throw new VaultError('frontmatter-unreadable', err.code);
		throw err;
	}
	try {
		return { frontmatter: parseFrontmatterText(split.frontmatter), body: split.body };
	} catch (err) {
		if (err instanceof FrontmatterError) throw new VaultError('frontmatter-unreadable', err.code);
		throw err;
	}
}

/** A frontmatter value as a list of non-empty strings. */
export function stringList(value) {
	const items = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
	return items.filter((v) => typeof v === 'string' || typeof v === 'number').map((v) => String(v).trim()).filter(Boolean);
}

/**
 * Frontmatter keys that hold a note's own Portal Policy rulings (SPEC
 * §5.11). Both are lists of strings (one string works too):
 *
 * - `portal_known`: names the party knows for this note. The note's title
 *   gives `- [[Note]]: known name`; any other name gives
 *   `- [[Note|Name]]: known name`.
 * - `portal`: rulings about this note. `"#Section: ruling"` gives
 *   `- [[Note]]#Section: ruling`; anything else gives `- [[Note]]: ruling`
 *   (`exclude`, `publish verbatim (given in [[Session 03]])`, …). An
 *   `"image <file>: ruling"` entry gives the Policy's own image line,
 *   `- image <file>: ruling`, and a `"file <file>: ruling"` or
 *   `"tree <file>: ruling"` entry its file or tree line.
 *
 * The sanitizer keeps only its own frontmatter fields, so neither reaches a
 * sanitized note; they reach the generator as Policy lines, like any other.
 */
export const RULING_KEYS = { known: 'portal_known', rulings: 'portal' };

/** The heading the merged rulings go under, at the end of the Policy. */
export const NOTE_RULINGS_HEADING = '## Rulings from note frontmatter';

/**
 * A note's frontmatter rulings as Policy lines. Entries that can't make a
 * well-formed line (a line break, a bracket or pipe in a name, a section
 * with no ruling) are dropped, as the Policy drops lines outside its
 * grammar.
 */
export function noteRulings(note) {
	const fm = note.frontmatter;
	if (!fm || /[[\]|#\n]/.test(note.title)) return [];
	const lines = [];
	for (const name of stringList(fm[RULING_KEYS.known])) {
		if (/[[\]|\n]/.test(name)) continue;
		lines.push(name.toLowerCase() === note.title.toLowerCase() ? `- [[${note.title}]]: known name` : `- [[${note.title}|${name}]]: known name`);
	}
	for (const ruling of stringList(fm[RULING_KEYS.rulings])) {
		if (/\n/.test(ruling)) continue;
		// An image, file, or tree ruling is about that file, not the note, so
		// it becomes the Policy's own `- image <file>: <ruling>` (or
		// `- file …`, `- tree …`) line (SPEC §5.11).
		if (/^(?:image|file|tree)[ \t]/i.test(ruling)) {
			lines.push(`- ${ruling}`);
			continue;
		}
		if (ruling.startsWith('#')) {
			const m = /^#([^\n]+?):[ \t]+(\S.*)$/.exec(ruling);
			if (m && !/[[\]|]/.test(m[1])) lines.push(`- [[${note.title}]]#${m[1].trim()}: ${m[2]}`);
			continue;
		}
		lines.push(`- [[${note.title}]]: ${ruling}`);
	}
	return lines;
}

/**
 * Fold every note's frontmatter rulings into the Policy note, under one
 * heading at its end, so everything downstream reads a single Policy. Notes
 * are taken in path order, so the result is stable. Rulings with no Policy
 * note to hold them stop the run (an ignored `exclude` would fail open).
 * Mutates and returns `notes`.
 */
export function mergeNoteRulings(notes) {
	const lines = notes.filter((n) => n.cls !== 'policy').flatMap(noteRulings);
	if (lines.length === 0) return notes;
	const policy = notes.find((n) => n.cls === 'policy');
	if (!policy) throw new VaultError('note-rulings-without-policy');
	const block = `\n\n${NOTE_RULINGS_HEADING}\n\n${lines.join('\n')}\n`;
	policy.text = `${policy.text.replace(/\s*$/, '')}${block}`;
	policy.body = `${policy.body.replace(/\s*$/, '')}${block}`;
	policy.hash = sha256(policy.text);
	return notes;
}

/**
 * Read a vault. Returns:
 *
 * - `files`: every file, `{ rel, cls }`, with `.git/` left out entirely;
 * - `notes`: every Markdown note outside dot folders and `CLAUDE.md`,
 *   `{ rel, title, cls, folder, text, frontmatter, body, aliases, hash }`;
 * - `folders`: every folder path outside dot folders.
 *
 * Dot folders, `CLAUDE.md`, and non-Markdown files are listed but not read.
 * The Policy note's `text` and `body` include every note's frontmatter
 * rulings (`mergeNoteRulings`).
 */
export async function readVault(root) {
	const files = [];
	const folders = [];
	const walk = async (dir, rel) => {
		const entries = await readdir(dir, { withFileTypes: true });
		entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
		for (const entry of entries) {
			if (rel === '' && entry.name === '.git') continue;
			const childRel = rel ? `${rel}/${entry.name}` : entry.name;
			const full = path.join(dir, entry.name);
			if (entry.isSymbolicLink()) throw new VaultError('symlink');
			if (entry.isDirectory()) {
				if (!childRel.split('/').some((p) => p.startsWith('.'))) folders.push(childRel);
				await walk(full, childRel);
			} else if (entry.isFile()) {
				files.push({ rel: childRel, cls: classify(childRel) });
			} else {
				throw new VaultError('special-file');
			}
		}
	};
	if (!(await lstat(root).catch(() => null))?.isDirectory()) throw new VaultError('no-vault');
	await walk(root, '');

	const notes = [];
	const titles = new Map();
	for (const file of files) {
		if (['dot', 'non-markdown', 'claude-md'].includes(file.cls)) continue;
		const text = await readFile(path.join(root, ...file.rel.split('/')), 'utf8');
		const { frontmatter, body } = parseNote(text);
		const title = file.rel.split('/').at(-1).slice(0, -3);
		const key = title.toLowerCase();
		if (titles.has(key)) throw new VaultError('duplicate-title');
		titles.set(key, file.rel);
		notes.push({
			rel: file.rel,
			title,
			cls: file.cls,
			folder: file.rel.split('/').slice(0, -1).join('/'),
			text,
			frontmatter,
			body,
			aliases: stringList(frontmatter?.aliases),
			hash: sha256(text),
		});
	}
	mergeNoteRulings(notes);
	return { files, notes, folders };
}
