#!/usr/bin/env node
// The sanitizer (SPEC §5.3). Reads the raw vault and writes the sanitized
// view: a flat folder of `<Note Title>.md` files with DM-only material
// removed and a small generated frontmatter block. It is deterministic.
//
//   node scripts/sanitize.mjs --vault <raw-vault> --out <dir> [--corpus <file>]
//
// `--out` must be missing or empty. `--corpus` also writes the hidden corpus
// (everything removed), which only the private steps after the generator may
// use (SPEC §4.2, step 5). Prints counts only.
//
// What it removes:
//
// - files: `DM Notes/` (apart from the Portal Policy and the handouts it
//   allowlists with `publish verbatim`), dot folders,
//   `CLAUDE.md`, non-Markdown files, notes in unknown top-level folders, and
//   pending session notes (no frontmatter, or a `Not yet played` banner);
// - comments: `%% … %%` and `<!-- … -->`;
// - callouts, at any nesting depth, with their lazy continuation lines:
//   every `[!secret]`; `[!quote]` "Original vault note"; `[!warning]`
//   "DM Only" and "Spoilers" banners; `[!note]` or `[!warning]` "Not yet …"
//   status notes; any callout whose title says "DM only" or "DM Notes"; and
//   any callout of a type the portal doesn't render (removed whatever its
//   fold state, which is stricter than SPEC §5.3 asks);
// - headings that say "DM Notes" or "DM only", at any level, with their
//   sections;
// - tag-only lines (the inline tag line under the frontmatter);
// - index notes: in `Home`, everything but `Where Things Stand`; in the
//   `Session Index`, everything but the tables; any other root note is
//   emptied.
//
// An allowlisted handout keeps only its text: whatever follows the first
// thematic break (`---`) after its header block, minus leading italic
// provenance lines and any callouts. A handout without such a break isn't
// published (SPEC §5.11: never its banner, provenance, or status notes).
//
// It fails closed: an unclosed comment, a malformed callout header, a
// symlink, a duplicate title, or unreadable frontmatter aborts the run, and so
// does any DM-only marker that survives (the self-check).

import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { formatPage } from '../src/lib/frontmatter.mjs';
import { slugify } from '../src/lib/model.mjs';
import {
	atxHeading,
	bareLine,
	fenceCloses,
	fenceOpen,
	headingLines,
	interruptsParagraph,
	leavesParagraph,
	looseQuote,
	plainInline,
	sectionEnd,
	setextHeadings,
	setextLevel,
} from './lib/markdown.mjs';
import { tableCells } from './lib/sessions.mjs';
import { parsePolicy, policyForGenerator } from './lib/policy.mjs';
import { THEMATIC_BREAK } from './lib/markdown.mjs';
import { HOME, SESSION_INDEX, VaultError, readVault, sha256, stringList } from './lib/vault.mjs';

/** A sanitizer failure that aborts the run. `code` is safe to log. */
export class SanitizeError extends Error {
	constructor(code, detail = '') {
		super(detail ? `${code}: ${detail}` : code);
		this.code = code;
		this.detail = detail;
	}
}

/** Fields of the generated frontmatter, in order (SPEC §5.3). */
export const SANITIZED_FIELDS = ['kind', 'region_hint', 'aliases', 'session', 'act', 'campaign', 'legacy', 'encounter'];

/** Callout types the portal renders (scripts/compile.mjs), plus quotes. */
const KEPT_TYPES = new Set(['note', 'tip', 'warning', 'caution', 'danger', 'quote']);

const CALLOUT_HEAD = /^\[!([^\]\n]*)\]([-+]?)(.*)$/;
const DM_MARKER = /\bDM[\s_-]*(?:only|notes?)\b/i;
// Format characters (zero-width, bidi marks, soft hyphen, …) and other
// invisible fillers, which could split a marker such as "DM Notes".
const INVISIBLE = /[\p{Cf}\u034F\uFE00-\uFE0F\u115F\u1160\u3164\u180E]/gu;
const visible = (s) => String(s).replace(INVISIBLE, '');
const TAG_LINE = /^[ \t]*#[\p{L}\p{N}_][\p{L}\p{N}_/-]*(?:[ \t]+#[\p{L}\p{N}_][\p{L}\p{N}_/-]*)*[ \t]*$/u;

/** The `encounter` hint for a "not yet …" phrase (SPEC §5.3). */
function encounterHint(text) {
	const match = /\bnot[ \t]+yet[ \t]+(\w+)/i.exec(text);
	if (!match) return null;
	const word = match[1].toLowerCase();
	if (word === 'visited') return 'not-yet-visited';
	if (word === 'played') return 'not-yet-played';
	return 'not-yet-encountered';
}

/** Remove `%% … %%` and `<!-- … -->` comments, in document order. */
function stripComments(text, ctx) {
	let out = '';
	let i = 0;
	for (;;) {
		const obsidian = text.indexOf('%%', i);
		const html = text.indexOf('<!--', i);
		if (obsidian === -1 && html === -1) return out + text.slice(i);
		const isObsidian = html === -1 || (obsidian !== -1 && obsidian < html);
		const start = isObsidian ? obsidian : html;
		const close = isObsidian ? '%%' : '-->';
		const end = text.indexOf(close, start + (isObsidian ? 2 : 4));
		if (end === -1) throw new SanitizeError('unclosed-comment');
		out += text.slice(i, start);
		ctx.remove('blocks:comment', text.slice(start, end + close.length));
		i = end + close.length;
	}
}

/** Why a callout is removed, or null to keep it. */
function calloutVerdict(type, title) {
	if (type === 'secret') return 'blocks:secret-callout';
	if (type === 'quote' && /^original vault note\b/i.test(title)) return 'blocks:original-vault-note';
	if (type === 'warning' && /^dm[\s_-]*only\b/i.test(title)) return 'blocks:dm-only-banner';
	if (/\bspoilers?\b/i.test(title)) return 'blocks:spoilers-banner';
	if (/\bnot[ \t]+yet\b/i.test(title)) return 'blocks:not-yet-status';
	if (DM_MARKER.test(title)) return 'blocks:dm-callout';
	if (!KEPT_TYPES.has(type)) return 'blocks:unknown-callout';
	return null;
}

/**
 * A callout header on this line: `{ depth, type, title, verdict }`, or null.
 * Quotes are found after indentation and list markers too (`looseQuote`).
 * Throws on a header that doesn't parse.
 */
function calloutHeader(line) {
	const { depth, content } = looseQuote(line);
	const start = content.trimStart();
	if (depth === 0 || !start.startsWith('[!')) return null;
	const head = CALLOUT_HEAD.exec(start);
	if (!head) throw new SanitizeError('unbalanced-callout');
	const type = head[1].trim().toLowerCase();
	const title = plainInline(head[3]);
	return { depth, type, title, verdict: calloutVerdict(type, title) };
}

/** Mark removed callouts in `drop`, at any depth. */
function removeCallouts(lines, drop, ctx) {
	for (let i = 0; i < lines.length; i += 1) {
		if (drop[i]) continue;
		const header = calloutHeader(lines[i]);
		if (!header?.verdict) continue;
		const { depth, title, verdict } = header;

		// The callout runs while lines are quoted at least as deep, plus lazy
		// continuation lines: a plain line straight after a paragraph line
		// continues it, at any depth (CommonMark).
		let j = i + 1;
		let paragraph = true;
		let fence = null;
		while (j < lines.length) {
			const next = looseQuote(lines[j]);
			if (next.depth >= depth) {
				const inner = next.content;
				if (fence) {
					if (fenceCloses(inner, fence)) fence = null;
					paragraph = false;
				} else {
					fence = fenceOpen(inner);
					paragraph = !fence && leavesParagraph(inner);
				}
			} else if (!(paragraph && !fence && !interruptsParagraph(next.content))) break;
			j += 1;
		}
		for (let k = i; k < j; k += 1) drop[k] = true;
		ctx.remove(verdict, lines.slice(i, j).join('\n'));
		if (verdict === 'blocks:original-vault-note') ctx.hints.legacy = true;
		// In a session note, any callout that says "not yet played" marks it pending.
		if (/\bnot[ \t]+yet[ \t]+played\b/i.test(title)) ctx.hints.pending = true;
		const hint = verdict === 'blocks:not-yet-status' ? encounterHint(title) : /\(\s*not[ \t]+yet\b/i.test(title) ? encounterHint(title) : null;
		if (hint && !ctx.hints.encounter) ctx.hints.encounter = hint;
		i = j - 1;
	}
}

/** Mark sections under "DM Notes" and "DM only" headings in `drop`. */
function removeDmSections(lines, drop, ctx) {
	const setext = setextHeadings(lines);
	let fence = null;
	for (let i = 0; i < lines.length; i += 1) {
		if (drop[i]) continue;
		const line = lines[i];
		if (fence) {
			if (fenceCloses(line, fence)) fence = null;
			continue;
		}
		const open = fenceOpen(line);
		if (open) {
			fence = open;
			continue;
		}
		// A setext heading starts a section too. (Only ATX headings end one,
		// so a section runs on rather than stopping short.)
		const heading = atxHeading(line) ?? setext.get(i);
		if (!heading || !DM_MARKER.test(plainInline(heading.text))) continue;
		let end = i + 1;
		let innerFence = null;
		for (; end < lines.length; end += 1) {
			const next = lines[end];
			if (innerFence) {
				if (fenceCloses(next, innerFence)) innerFence = null;
				continue;
			}
			const nextOpen = fenceOpen(next);
			if (nextOpen) {
				innerFence = nextOpen;
				continue;
			}
			const nextHeading = atxHeading(next);
			if (nextHeading && nextHeading.level <= heading.level) break;
		}
		for (let k = i; k < end; k += 1) drop[k] = true;
		ctx.remove('blocks:dm-section', lines.slice(i, end).join('\n'));
		i = end - 1;
	}
}

/** Keep only the `Where Things Stand` section of the home note. */
function trimHome(lines, ctx) {
	const headings = headingLines(lines);
	// A kept section must stop short rather than run on, so a setext heading
	// ends it too.
	const setextStarts = [...setextHeadings(lines).keys()];
	const keep = new Array(lines.length).fill(false);
	headings.forEach((h, k) => {
		if (!/^where things stand\b/i.test(plainInline(h.text))) return;
		const end = Math.min(sectionEnd(headings, k, lines.length), ...setextStarts.filter((n) => n > h.index));
		for (let n = h.index; n < end; n += 1) keep[n] = true;
	});
	const removed = lines.filter((_, n) => !keep[n]);
	if (removed.some((l) => l.trim())) ctx.remove('index:trimmed', removed.join('\n'));
	return lines.filter((_, n) => keep[n]);
}

/** Keep only the tables of the Session Index, and only their first two columns. */
function trimSessionIndex(lines, ctx) {
	const out = [];
	const removed = [];
	for (const line of lines) {
		if (/^[ \t]*\|/.test(line)) {
			const cells = tableCells(line);
			if (cells.length > 2) removed.push(cells.slice(2).join(' | '));
			out.push(`| ${[...cells, '', ''].slice(0, 2).join(' | ')} |`);
		} else {
			if (out.length > 0 && out.at(-1) !== '') out.push('');
			if (line.trim()) removed.push(line);
		}
	}
	if (removed.length > 0) ctx.remove('index:trimmed', removed.join('\n'));
	return out;
}

/**
 * Sanitize one note body. `ctx` collects counts (`ctx.remove(code, text)`)
 * and hints (`ctx.hints`). `index` is 'home', 'session-index', 'other', or
 * null for a non-index note.
 */
export function sanitizeBody(body, ctx, { index = null } = {}) {
	// Invisible characters could split a marker ("DM\u200bNotes"), so they go first.
	const text = stripComments(String(body).replace(/\r\n?/g, '\n').replace(INVISIBLE, ''), ctx);
	let lines = text.split('\n');
	const drop = new Array(lines.length).fill(false);
	removeCallouts(lines, drop, ctx);
	removeDmSections(lines, drop, ctx);
	lines = lines.filter((_, n) => !drop[n]);

	// Tag-only lines: the inline tag line under the frontmatter, or any other.
	lines = lines.filter((line) => {
		if (!TAG_LINE.test(line)) return true;
		ctx.remove('lines:tags', line);
		return false;
	});
	if (lines.some((l) => /^ {0,3}#{1,6}[ \t]+raw notes\b/i.test(l))) ctx.hints.legacy = true;

	if (index === 'home') lines = trimHome(lines, ctx);
	else if (index === 'session-index') lines = trimSessionIndex(lines, ctx);
	else if (index === 'other') {
		if (lines.some((l) => l.trim())) ctx.remove('index:emptied', lines.join('\n'));
		lines = [];
	}
	return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

/**
 * A handout's text (SPEC §5.11): what follows the first thematic break that
 * stands on its own (after a blank line, outside fences and quotes), without
 * leading italic-only lines (provenance, such as a source path) and without
 * callouts (status notes). Null if there's no such break or no text after it.
 */
export function handoutText(body, ctx) {
	const lines = String(body).split('\n');
	let fence = null;
	let start = -1;
	for (let n = 0; n < lines.length; n += 1) {
		const line = lines[n];
		if (fence) {
			if (fenceCloses(line, fence)) fence = null;
			continue;
		}
		const open = fenceOpen(line);
		if (open) {
			fence = open;
			continue;
		}
		if (THEMATIC_BREAK.test(line) && (n === 0 || lines[n - 1].trim() === '')) {
			start = n + 1;
			break;
		}
	}
	if (start === -1) return null;
	ctx.remove('handout:header', lines.slice(0, start).join('\n'));
	let rest = lines.slice(start);
	const drop = new Array(rest.length).fill(false);
	// Callouts go whatever their type: a handout's own text is never one.
	for (let n = 0; n < rest.length; n += 1) {
		if (!/^[ \t]*>[ \t]*\[!/.test(rest[n])) continue;
		// The callout runs while lines start with `>`, plus lazy continuation
		// lines (a plain line after a quoted paragraph line).
		let end = n + 1;
		for (; end < rest.length; end += 1) {
			if (/^[ \t]*>/.test(rest[end])) continue;
			const previous = rest[end - 1].replace(/^[ \t]*(?:>[ \t]?)*/, '');
			if (rest[end].trim() !== '' && leavesParagraph(previous) && !interruptsParagraph(rest[end])) continue;
			break;
		}
		for (let k = n; k < end; k += 1) drop[k] = true;
		ctx.remove('handout:callout', rest.slice(n, end).join('\n'));
		n = end - 1;
	}
	rest = rest.filter((_, n) => !drop[n]);
	// Provenance: italic-only lines at the start or the end, and any line
	// that starts with a "Source:", "Status:", or "Provenance:" label, plain,
	// bold, or italic, in a list or a quote too.
	const ITALIC_LINE = /^[ \t]*([*_])(?!\1)\S(?:.*\S)?\1[ \t]*$/;
	const SOURCE_LINE = /^[ \t]*(?:(?:[-*+]|\d+[.)]|>)[ \t]*)*[*_]{0,2}[ \t]*(?:source|status|provenance)[ \t]*[*_]{0,2}[ \t]*:/i;
	rest = rest.filter((line) => {
		if (!SOURCE_LINE.test(line)) return true;
		ctx.remove('handout:provenance', line);
		return false;
	});
	const strip = (pick, drop) => {
		while (rest.length > 0 && (pick().trim() === '' || ITALIC_LINE.test(pick()))) {
			if (pick().trim()) ctx.remove('handout:provenance', pick());
			drop();
		}
	};
	strip(() => rest[0], () => rest.shift());
	strip(() => rest.at(-1), () => rest.pop());
	const text = rest.join('\n').replace(/\n{3,}/g, '\n\n').trim();
	return text ? `${text}\n` : null;
}

/**
 * The self-check (SPEC §5.3): the DM-only marker that survives in a
 * sanitized note, or null.
 */
export function selfCheck(text) {
	if (/\[!\s*secret/i.test(text)) return 'secret';
	if (/\(\s*DM[\s_-]*only\s*\)/i.test(text)) return 'dm-only';
	if (/%%|<!--/.test(text)) return 'comment';
	if (/^[ \t>]*player[ \t]*:/m.test(text)) return 'player-field';
	if (/<h[1-6]\b[^>]*>[^<]*\bDM[\s_-]*(?:only|notes?)\b/i.test(text)) return 'dm-heading';
	if (new RegExp(INVISIBLE.source, 'u').test(text)) return 'invisible';
	const lines = text.split('\n');
	// Wherever it sits (a list item, an indented quote), a callout the
	// sanitizer would remove must not survive, and neither may a heading that
	// says "DM Notes" or "DM only".
	const bare = lines.map(bareLine);
	for (let n = 0; n < lines.length; n += 1) {
		if (bare[n].startsWith('[!')) {
			let header = null;
			try {
				header = calloutHeader(`> ${bare[n]}`);
			} catch {
				return 'callout';
			}
			if (header?.verdict) return 'callout';
		}
		const heading = /^#{1,6}(?:[ \t]+(.*))?$/.exec(bare[n]);
		if (heading && DM_MARKER.test(heading[1] ?? '')) return 'dm-heading';
		if (setextLevel(bare[n]) && n > 0) {
			let start = n - 1;
			const para = [];
			while (start >= 0 && bare[start].trim() !== '' && !setextLevel(bare[start])) para.unshift(bare[start--]);
			if (DM_MARKER.test(para.join(' '))) return 'dm-heading';
		}
	}
	return null;
}

/**
 * Sanitize a vault read by `readVault`. Returns:
 *
 * - `notes`: `[{ title, kind, text, rawHash, sanitizedHash }]`, sorted by
 *   title;
 * - `counts`: what was removed, by kind (the only thing that is logged);
 * - `corpus`: the removed text, for the hidden corpus.
 */
export function sanitizeVault(vault) {
	const counts = {};
	const corpus = [];
	const count = (code, n = 1) => {
		counts[code] = (counts[code] ?? 0) + n;
	};
	for (const file of vault.files) {
		if (['dot', 'non-markdown', 'claude-md'].includes(file.cls)) count(`files:${file.cls}`);
	}

	// The Policy first: it says which `DM Notes/` notes are handouts.
	const policyNote = vault.notes.find((n) => n.cls === 'policy');
	const policy = policyNote ? parsePolicy(sanitizeBody(policyNote.body, { hints: {}, remove() {} })) : null;
	const handoutTitles = new Set((policy?.handouts ?? []).map((h) => h.target.toLowerCase()));
	const isHandout = (note) => note.cls === 'dm-notes' && handoutTitles.has(note.title.toLowerCase());
	// Rulings that name any other `DM Notes/` note would show the generator a
	// hidden title, so its copy of the Policy leaves them out.
	const hiddenTargets = new Set(vault.notes.filter((n) => n.cls === 'dm-notes' && !isHandout(n)).map((n) => n.title.toLowerCase()));

	const notes = [];
	for (const note of vault.notes) {
		if ((note.cls === 'dm-notes' && !isHandout(note)) || note.cls === 'unknown-folder') {
			count(`files:${note.cls}`);
			corpus.push(note.text);
			continue;
		}
		const kind = note.cls === 'dm-notes' ? 'handout' : note.cls;
		const ctx = {
			hints: { legacy: false, encounter: null, pending: false },
			remove(code, text) {
				count(code);
				if (text && text.trim()) corpus.push(text);
			},
		};
		if (Object.keys(note.frontmatter ?? {}).some((k) => k.toLowerCase() === 'player')) count('lines:player');
		let index = null;
		if (kind === 'index') index = note.title === HOME ? 'home' : note.title === SESSION_INDEX ? 'session-index' : 'other';
		let body = sanitizeBody(note.body, ctx, { index });
		// A pending session: no frontmatter, or a "Not yet played" banner.
		if (kind === 'session' && (!note.frontmatter || ctx.hints.pending)) {
			count('files:pending-session');
			corpus.push(note.text);
			continue;
		}
		if (kind === 'policy') body = policyForGenerator(parsePolicy(body), { hiddenTargets });
		if (kind === 'handout') {
			const text = handoutText(body, ctx);
			if (text === null) {
				count('files:handout-unsplit');
				corpus.push(note.text);
				continue;
			}
			body = text;
		}

		const fm = note.frontmatter ?? {};
		const data = { kind };
		if (kind === 'location') {
			const region = note.folder.split('/').slice(1).join('/');
			if (region) data.region_hint = region;
		}
		// `DM Notes/` aliases are hidden names, so a handout carries none.
		const aliases = note.aliases.map(visible).filter((a) => a.trim());
		if (aliases.length > 0 && kind !== 'policy' && kind !== 'handout') data.aliases = aliases;
		if (kind === 'session') {
			if (Number.isInteger(fm.session) && fm.session > 0) data.session = fm.session;
			const campaign = stringList(fm.campaign).map(visible)[0];
			data.campaign = campaign ? slugify(campaign) : 'main';
			const act = stringList(fm.act).map(visible)[0];
			if (act) data.act = act;
		}
		if (ctx.hints.legacy) data.legacy = true;
		if (ctx.hints.encounter) data.encounter = ctx.hints.encounter;

		const text = formatPage(data, body, SANITIZED_FIELDS);
		const marker = selfCheck(text);
		if (marker) throw new SanitizeError('self-check', marker);
		notes.push({ title: note.title, kind, text, rawHash: note.hash, sanitizedHash: sha256(text) });
	}
	notes.sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));
	return { notes, counts, corpus };
}

/** Write the sanitized view: one `<Note Title>.md` per note. */
export async function writeSanitized(dir, notes) {
	await mkdir(dir, { recursive: true });
	if ((await readdir(dir)).length > 0) throw new SanitizeError('out-not-empty');
	for (const note of notes) await writeFile(path.join(dir, `${note.title}.md`), note.text);
}

/** One-line summary of the counts, for logs. */
export function formatCounts(counts) {
	return Object.entries(counts)
		.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
		.map(([code, n]) => `${code}: ${n}`)
		.join(', ');
}

async function main() {
	const fail = (err) => {
		// Codes and details of these errors are marker names, never content.
		const code = err instanceof SanitizeError || err instanceof VaultError ? err.message : (err?.code ?? err?.name ?? 'unknown');
		console.error(`sanitize: FAIL (${code})`);
		process.exit(1);
	};
	process.on('uncaughtException', fail);
	process.on('unhandledRejection', fail);
	const { values } = parseArgs({ options: { vault: { type: 'string' }, out: { type: 'string' }, corpus: { type: 'string' } } });
	if (!values.vault || !values.out) {
		console.error('usage: sanitize.mjs --vault <raw-vault> --out <dir> [--corpus <file>]');
		process.exit(1);
	}
	const { notes, counts, corpus } = sanitizeVault(await readVault(values.vault));
	await writeSanitized(values.out, notes);
	if (values.corpus) await writeFile(values.corpus, `${JSON.stringify(corpus)}\n`);
	console.log(`sanitize: ${notes.length} note(s) written; self-check passed; removed (${formatCounts(counts)})`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
