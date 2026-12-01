#!/usr/bin/env node
// The known-names registry (SPEC §5.5). Deterministic.
//
//   node scripts/registry.mjs build --sanitized <dir> --out <registry.json> \
//     [--candidates <file>]
//   node scripts/registry.mjs finalize --vault <raw-vault> --registry <file> \
//     --out <registry.json> --hidden <file> --real-names <file> \
//     --vault-names <file> --vault-folders <file> \
//     [--candidates <file> --review <file>]
//
// `build` (step 3 of SPEC §4.2) reads the sanitized view only. It registers
// the names the party has heard:
//
// 1. recap text, from both campaigns: labels of labeled links, targets of
//    bare links, and vault titles and aliases that appear in the prose,
//    capitalized as names;
// 2. Session Index summaries, the same way;
// 4. `known` rulings in the Portal Policy;
// 5. Policy global rules: `known-names` lists, and `known-folder` rules,
//    which the sync expands from the raw tree at step 1 (`extraKnown`;
//    the CLI's `build` reads the sanitized view only, so it can't).
//
// Allowlisted handouts are registered under their titles.
//
// It also lists source-3 **candidates**: titles and aliases that appear as
// prose words in clauses carrying a session citation, outside sections that
// a provenance line marks. Candidates aren't registered; the DM approves them
// with `known` rulings.
//
// `finalize` (step 5, after the generator has exited) reads the raw vault.
// It drops any registered name that is a `DM Notes/` title or alias, adds
// every session and index title to the structural list, and writes the
// private lists: hidden names (every vault title and alias, minus the
// registry and the structural titles), real names (`player:` values and the
// Policy's `real-names`), and the vault's names and folders for the checks.
// `--review` writes a Markdown file for the DM: the hidden-name list and the
// candidates, as Policy lines ready to paste.
//
// Both print counts only. Their outputs name vault notes, so they stay in
// private storage.

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { atxHeading, fenceCloses, fenceOpen, headingLines, quoteDepth, sectionEnd } from './lib/markdown.mjs';
import { loadRegistry, normalizeName } from './lib/names.mjs';
import { parsePolicy } from './lib/policy.mjs';
import { extractRecap, parseSessionIndex, tableCells } from './lib/sessions.mjs';
import { ENTITY_KINDS, SESSION_INDEX, readVault, stringList } from './lib/vault.mjs';
import { WIKILINK, parseWikilink } from './lib/wikilinks.mjs';
import { readSanitized } from './publish-sessions.mjs';

const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}'’ʼ-]*/gu;
const BREAK = ' ¦ ';
const ARTICLE = /^(?:the|a|an)$/i;
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// ---------------------------------------------------------------------------
// Finding names in prose.

/** One word of a name or of prose, normalized. */
function word(orig) {
	const trimmed = orig.replace(/['’ʼ-]+$/, '');
	const fold = (s) => s.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[’ʼ]/g, "'").toLowerCase();
	return {
		orig: trimmed,
		fold: fold(trimmed),
		foldBare: fold(trimmed.replace(/['’ʼ]s$/i, '')),
		norm: normalizeName(trimmed),
		bare: normalizeName(trimmed.replace(/['’ʼ]s$/i, '')),
		cap: /^\p{Lu}/u.test(trimmed),
	};
}

/** A name's words, with a leading article dropped. */
export function nameWords(name) {
	const words = [...String(name).matchAll(WORD)].map((m) => word(m[0])).filter((w) => w.orig);
	if (words.length > 1 && /^the$/i.test(words[0].orig)) words.shift();
	return words;
}

/** True if a name or label has a capitalized word besides a leading article. */
export function hasCapitalWord(text) {
	const words = [...String(text).matchAll(WORD)].map((m) => m[0]);
	while (words.length > 1 && ARTICLE.test(words[0])) words.shift();
	return words.some((w) => /^\p{Lu}/u.test(w));
}

/**
 * Split text into blocks: paragraphs, list items, headings, and table cells.
 * A sentence never runs from one block into the next.
 */
export function blocksOf(text) {
	const blocks = [];
	let current = [];
	const flush = () => {
		if (current.length > 0) blocks.push(current.join('\n'));
		current = [];
	};
	for (const raw of String(text).split('\n')) {
		const line = quoteDepth(raw).content;
		if (line.trim() === '') {
			flush();
			continue;
		}
		if (/^[ \t]*\|/.test(line)) {
			flush();
			blocks.push(...tableCells(line));
			continue;
		}
		const heading = atxHeading(line);
		if (heading) {
			flush();
			blocks.push(heading.text);
			continue;
		}
		const item = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+(.*)$/.exec(line);
		if (item) {
			flush();
			current.push(item[1]);
			continue;
		}
		current.push(line);
	}
	flush();
	return blocks;
}

// Words that came from a link's text carry an invisible mark naming the
// link: U+E000, then one private-use character holding the link's index.
const LINK_MARK = '\uE000';
const MARK_BASE = 0xe100;
const MAX_LINKS = 0xf7ff - MARK_BASE;
const MARKS = /\uE000[\uE100-\uF7FF]/g;

/**
 * Prose words with their surroundings. A word is sentence-initial when it
 * opens its block, or follows sentence punctuation or an opening quote.
 * `link` is the index of the link the word came from, if any.
 */
function tokens(block) {
	const out = [];
	let last = 0;
	for (const match of block.matchAll(WORD)) {
		const w = word(match[0]);
		if (!w.orig) continue;
		const raw = block.slice(last, match.index);
		const mark = /\uE000([\uE100-\uF7FF])$/.exec(raw);
		const gap = raw.replace(MARKS, '');
		out.push({ ...w, gap, initial: out.length === 0 || /[.!?:…"“‘]/.test(gap), link: mark ? mark[1].charCodeAt(0) - MARK_BASE : undefined });
		last = match.index + match[0].length;
	}
	return out;
}

/**
 * Turn wikilinks into prose. Returns `{ text, links }`.
 *
 * - `display` (recaps and summaries): each link becomes its display text, and
 *   each of its words is marked with the link, so a name can only use a
 *   link's words if it belongs to the note the link points to. `links[i]` is
 *   that note (or null). `resolve` maps a link target to its note.
 * - `labels` (cited clauses): labels stay as prose, and a bare link becomes a
 *   break, since a link target is not a prose word (SPEC §5.5).
 */
export function linksToProse(text, mode, resolve = () => null) {
	const links = [];
	const out = String(text)
		.replace(/!\[\[[^[\]\n]*\]\]/g, BREAK)
		.replace(WIKILINK, (_, bang, inner) => {
			if (bang) return BREAK;
			const link = parseWikilink(inner);
			if (mode === 'labels') return link.label ?? BREAK;
			if (links.length >= MAX_LINKS) return BREAK;
			const id = links.length;
			links.push(link.target ? resolve(link.target) : null);
			const display = link.label ?? (link.target || link.heading || '');
			return display.replace(WORD, (w) => `${LINK_MARK}${String.fromCharCode(MARK_BASE + id)}${w}`);
		})
		// A broken link (a table cell split at an unescaped `|`, say) is not
		// prose: its target must not be read as a heard name.
		.replace(/!?\[\[[^\n]*?(?:\]\]|$)/gm, BREAK)
		.replace(/[^\s]*\]\]/g, BREAK)
		.replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1');
	return { text: out, links };
}

/**
 * Find vault names in prose (SPEC §5.5). A name matches when its words
 * appear in sequence (normalized, so case, a leading "The", apostrophes,
 * diacritics, and plurals don't matter), separated only by spaces or
 * emphasis. To register, the name must be capitalized as a name: every word
 * capitalized in the vault title is capitalized in the text, and at least one
 * of those words isn't sentence-initial, where any word is capitalized.
 *
 * Words from a link's text count only toward names of the note the link
 * points to, and for those they always count as capitalized on purpose.
 *
 * @param {string | { text: string, links: (string | null)[] }} prose  from linksToProse
 * @param {{ name: string, note: string, words: object[] }[]} names
 * @returns {{ name: string, note: string }[]}
 */
export function findNames(prose, names) {
	const { text, links = [] } = typeof prose === 'string' ? { text: prose } : prose;
	const byFirst = new Map();
	for (const entry of names) {
		const first = entry.words[0];
		if (!first || !entry.words.some((w) => w.cap)) continue;
		for (const key of new Set([first.norm, first.bare])) {
			if (!byFirst.has(key)) byFirst.set(key, []);
			byFirst.get(key).push(entry);
		}
	}
	const found = [];
	for (const block of blocksOf(text)) {
		const toks = tokens(block);
		const matches = [];
		for (let i = 0; i < toks.length; i += 1) {
			const candidates = new Set([...(byFirst.get(toks[i].norm) ?? []), ...(byFirst.get(toks[i].bare) ?? [])]);
			for (const entry of candidates) {
				const exact = matchAt(toks, i, entry, links);
				if (exact !== null) matches.push({ entry, start: i, end: i + entry.words.length, exact });
			}
		}
		// Where names of different notes overlap, only the best match counts:
		// a longer name hides a shorter one inside it ("Harrowgate Lighthouse"
		// doesn't register "Harrowgate"), and on the same words an exact match
		// beats one found only by folding plurals or a leading "The" ("the
		// Wardens" registers "The Wardens", not "Warden").
		const beats = (a, b) =>
			a.entry.note !== b.entry.note &&
			a.start <= b.start &&
			a.end >= b.end &&
			(a.end - a.start > b.end - b.start || (a.start === b.start && a.end === b.end && a.exact && !b.exact));
		const best = matches.filter((m) => !matches.some((other) => beats(other, m)));
		// If different notes still tie on the same words, the text can't say
		// which one it means, so neither counts.
		for (const m of best) {
			const tie = best.some((o) => o.entry.note !== m.entry.note && o.start === m.start && o.end === m.end);
			if (!tie) found.push({ name: m.entry.name, note: m.entry.note });
		}
	}
	return found;
}

/**
 * Match an entry's words at token `i`. Returns null for no match, else
 * whether the match is exact (no plural folding) as a boolean.
 */
function matchAt(toks, i, entry, links) {
	const { words } = entry;
	if (i + words.length > toks.length) return null;
	let strong = 0;
	let exact = true;
	for (let k = 0; k < words.length; k += 1) {
		const t = toks[i + k];
		const w = words[k];
		if (k > 0 && !/^[\s*_]*$/.test(t.gap)) return null;
		const last = k === words.length - 1;
		if (!(t.norm === w.norm || (last && t.bare === w.norm))) return null;
		if (!(t.fold === w.fold || (last && t.foldBare === w.fold))) exact = false;
		if (t.link !== undefined && links[t.link] !== entry.note) return null;
		if (w.cap) {
			if (!t.cap) return null;
			if (!t.initial || t.link !== undefined) strong += 1;
		}
	}
	return strong > 0 ? exact : null;
}

// ---------------------------------------------------------------------------
// Cited clauses (source 3).

/** Lines of a body that can't hold cited prose: quotes, code, provenance-marked sections. */
function unverifiedLines(lines) {
	const skip = new Array(lines.length).fill(false);
	let fence = null;
	const headings = headingLines(lines);
	for (let i = 0; i < lines.length; i += 1) {
		const line = lines[i];
		if (fence) {
			skip[i] = true;
			if (fenceCloses(line, fence)) fence = null;
			continue;
		}
		const open = fenceOpen(line);
		if (open) {
			fence = open;
			skip[i] = true;
			continue;
		}
		if (quoteDepth(line).depth > 0) skip[i] = true;
		// An italic line on its own is a provenance line (SPEC §3.1). It marks
		// the rest of its section, whatever source it names.
		if (/^[ \t]*([*_])(?!\1).*[^*_\s]\1[ \t]*$/.test(line)) {
			const k = headings.findLastIndex((h) => h.index < i);
			const end = k === -1 ? lines.length : sectionEnd(headings, k, lines.length);
			for (let n = i; n < end; n += 1) skip[n] = true;
		}
	}
	return skip;
}

/** The clauses of a body that carry a session citation, as text. */
export function citedClauses(body, isSession) {
	const lines = String(body).split('\n');
	const skip = unverifiedLines(lines);
	const text = lines.map((l, n) => (skip[n] ? '' : l)).join('\n');
	const clauses = [];
	for (const block of blocksOf(text)) {
		let from = 0;
		for (const match of block.matchAll(/\(([^()]*)\)/g)) {
			const cites = [...match[1].matchAll(WIKILINK)].some((m) => !m[1] && isSession(parseWikilink(m[2]).target));
			if (!cites) continue;
			const before = block.slice(from, match.index);
			const boundary = Math.max(...['.', ';', '!', '?'].map((p) => before.lastIndexOf(p)));
			clauses.push(before.slice(boundary + 1));
			from = match.index + match[0].length;
		}
	}
	return clauses;
}

// ---------------------------------------------------------------------------
// Building the registry.

/**
 * Build the registry from the sanitized view (step 3).
 *
 * @param {{ notes: { title, data, body }[], policy: ReturnType<typeof parsePolicy> }} options
 * @returns {{ names: object[], structural: string[], candidates: object[], counts: object }}
 */
export function buildRegistry({ notes, policy, extraKnown = [] }) {
	const entities = notes.filter((n) => ENTITY_KINDS.has(n.data.kind));
	const resolver = new Map();
	const entries = [];
	for (const note of entities) {
		for (const name of [note.title, ...stringList(note.data.aliases)]) {
			if (!resolver.has(name.toLowerCase())) resolver.set(name.toLowerCase(), note.title);
			entries.push({ name, note: note.title, words: nameWords(name) });
		}
	}
	const resolve = (target) => resolver.get(String(target).toLowerCase()) ?? null;
	const structuralNotes = notes.filter((n) => n.data.kind === 'session' || n.data.kind === 'index');
	const structural = [...new Set(structuralNotes.flatMap((n) => [n.title, ...stringList(n.data.aliases)]))].sort(byText);
	const sessionTitles = new Set(notes.filter((n) => n.data.kind === 'session').map((n) => n.title.toLowerCase()));
	// Pending sessions are gone from the sanitized view; a not-yet-played hint is a second guard.
	const played = new Set(notes.filter((n) => n.data.kind === 'session' && n.data.encounter !== 'not-yet-played').map((n) => n.title.toLowerCase()));

	const registered = new Map();
	const add = (name, note, source) => {
		const clean = String(name).trim();
		if (!clean || nameWords(clean).length === 0) return;
		const key = `${normalizeName(clean)}\u0000${note ?? ''}`;
		if (!registered.has(key)) registered.set(key, { name: clean, note, source });
	};
	const heard = (text, source) => {
		for (const match of String(text).matchAll(WIKILINK)) {
			if (match[1]) continue;
			const link = parseWikilink(match[2]);
			const note = link.target ? resolve(link.target) : null;
			if (link.label) {
				if (!hasCapitalWord(link.label)) continue;
				add(link.label, note, source);
				const bare = link.label.replace(/['’ʼ]s$/i, '');
				if (bare !== link.label) add(bare, note, source);
			} else if (note) {
				add(link.target, note, source);
			}
		}
		for (const { name, note } of findNames(linksToProse(text, 'display', resolve), entries)) add(name, note, source);
	};

	// Source 1: recap text.
	let recaps = 0;
	for (const note of notes) {
		if (note.data.kind !== 'session' || !played.has(note.title.toLowerCase())) continue;
		const recap = extractRecap(note.body);
		if (recap.status !== 'ok') continue;
		recaps += 1;
		heard(recap.lines.join('\n'), 'recap');
	}
	// Source 2: Session Index summaries.
	const index = notes.find((n) => n.data.kind === 'index' && n.title === SESSION_INDEX);
	// Rows for sessions that aren't in the sanitized view (pending ones) don't count.
	const summaries = index ? [...parseSessionIndex(index.body)].filter(([target]) => played.has(target.toLowerCase())).map(([, s]) => s) : [];
	for (const summary of summaries) heard(summary, 'index');
	// Source 4: known rulings. A plain name in a `known-names` list belongs to
	// the one note with that title or alias; if several share it, to none, so
	// it makes none of them known.
	const owners = new Map();
	for (const e of entries) {
		const key = normalizeName(e.name);
		if (!owners.has(key)) owners.set(key, new Set());
		owners.get(key).add(e.note);
	}
	const soleOwner = (name) => {
		const set = owners.get(normalizeName(name));
		return set?.size === 1 ? [...set][0] : null;
	};
	for (const { name, target } of policy?.known ?? []) add(name, target ? resolve(target) : soleOwner(name), 'policy');
	// Source 5: Policy global rules, expanded from the raw tree at step 1
	// (`known-folder`), so folder names never reach this file.
	for (const { name, note } of extraKnown) add(name, note, 'policy');
	// Allowlisted handouts are published under their titles (SPEC §5.5).
	for (const note of notes) if (note.data.kind === 'handout') add(note.title, note.title, 'handout');

	const names = [...registered.values()].sort((a, b) => byText(a.name, b.name) || byText(a.note ?? '', b.note ?? ''));
	const reg = loadRegistry({ names });

	// Source 3: candidates from cited clauses.
	const heardForms = new Map();
	for (const entry of names) {
		if (entry.source === 'policy' || !entry.note) continue;
		if (!heardForms.has(entry.note)) heardForms.set(entry.note, []);
		heardForms.get(entry.note).push(new Set(nameWords(entry.name).map((w) => w.norm)));
	}
	const found = new Map();
	for (const note of entities) {
		for (const clause of citedClauses(note.body, (t) => sessionTitles.has(t.toLowerCase()))) {
			for (const match of findNames(linksToProse(clause, 'labels'), entries)) {
				if (reg.has(match.name)) continue;
				const key = `${normalizeName(match.name)}\u0000${match.note}`;
				if (!found.has(key)) found.set(key, { name: match.name, note: match.note, clauses: 0 });
				found.get(key).clauses += 1;
			}
		}
	}
	const candidates = [...found.values()]
		.map((c) => {
			const words = nameWords(c.name).map((w) => w.norm);
			const shorter = (heardForms.get(c.note) ?? []).some((form) => form.size < words.length && [...form].every((w) => words.includes(w)));
			return { ...c, status: shorter ? 'hidden' : 'auditor-confirm' };
		})
		.sort((a, b) => byText(a.note, b.note) || byText(a.name, b.name));

	const bySource = {};
	for (const entry of names) bySource[entry.source] = (bySource[entry.source] ?? 0) + 1;
	return {
		names,
		structural,
		candidates,
		counts: { recaps, summaries: summaries.length, names: names.length, ...bySource, structural: structural.length, candidates: candidates.length },
	};
}

/**
 * Finalize the registry against the raw vault (step 5), and build the
 * private lists.
 *
 * @param {{ registry: { names: object[], structural: string[] }, vault: Awaited<ReturnType<typeof readVault>> }} options
 */
export function finalizeRegistry({ registry, vault, handouts = [] }) {
	const namesOf = (note) => [note.title, ...note.aliases];
	const dmNotes = vault.notes.filter((n) => n.cls === 'dm-notes' || n.cls === 'policy');
	// An allowlisted handout's title is published, so it stays registered
	// for that note; its aliases stay hidden.
	const handoutTitles = new Set(handouts);
	const dmNames = new Set(dmNotes.flatMap((n) => (handoutTitles.has(n.title) ? n.aliases : namesOf(n))).map(normalizeName));
	const names = registry.names.filter((e) => !dmNames.has(normalizeName(e.name)));
	const structuralRaw = vault.notes.filter((n) => n.cls === 'session' || n.cls === 'index').flatMap(namesOf);
	const structural = [...new Set([...registry.structural, ...structuralRaw])].sort(byText);
	const reg = loadRegistry({ names, structural });

	// A name is hidden unless it is registered for this very note: a name
	// registered for another note (or for no note) doesn't make it known.
	const hidden = [];
	for (const note of vault.notes) {
		for (const name of new Set(namesOf(note))) {
			if (reg.knownFor(name, note.title) || reg.isStructural(name)) continue;
			hidden.push({ name, note: note.title, ...(note.cls === 'dm-notes' || note.cls === 'policy' ? { dm: true } : {}) });
		}
	}
	hidden.sort((a, b) => byText(a.note, b.note) || byText(a.name, b.name));

	const policyNote = vault.notes.find((n) => n.cls === 'policy');
	const policy = policyNote ? parsePolicy(policyNote.text) : null;
	const players = vault.notes.flatMap((n) =>
		Object.entries(n.frontmatter ?? {})
			.filter(([key]) => key.toLowerCase() === 'player')
			.flatMap(([, value]) => stringList(value)),
	);
	const realNames = [...new Set([...players, ...(policy?.realNames ?? [])])].sort(byText);

	const vaultNames = [...new Set(vault.notes.flatMap(namesOf))].sort(byText);
	// The same names with their notes, for the note-aware title check.
	const vaultEntries = vault.notes.flatMap((n) => [...new Set(namesOf(n))].map((name) => ({ name, note: n.title })));
	return {
		registry: { names, structural },
		hidden,
		realNames,
		vaultNames,
		vaultEntries,
		vaultFolders: [...vault.folders].sort(byText),
		counts: { names: names.length, dropped: registry.names.length - names.length, structural: structural.length, hidden: hidden.length, realNames: realNames.length },
	};
}

/** The DM's review file: hidden names and candidates, as Policy lines. */
export function reviewMarkdown({ hidden, candidates, counts }) {
	const line = (name, note) => (name === note ? `- [[${note}]]: known name` : `- [[${note}|${name}]]: known name`);
	const out = [
		'# Portal names review (private)',
		'',
		'> Private: this file names vault notes. Never commit it to the portal repo or share it.',
		'',
		`Registered names: ${counts.names}. Hidden names: ${hidden.length}. Candidates: ${candidates.length}.`,
		'',
		'To make a name known, add it to its note\'s `portal_known` frontmatter list (or copy its line into `DM Notes/Portal Policy.md`).',
		'',
	];
	const section = (title, intro, items) => {
		out.push(`## ${title} (${items.length})`, '', intro, '');
		if (items.length === 0) out.push('None.', '');
		else out.push(...items, '');
	};
	const byStatus = (status) => candidates.filter((c) => c.status === status).flatMap((c) => [line(c.name, c.note), `  - in ${c.clauses} cited clause(s)`]);
	section(
		'Candidates: hidden until approved',
		'Names in cited clauses whose shorter form the party already knows. The checks treat them as hidden until approved.',
		byStatus('hidden'),
	);
	section(
		'Candidates: auditor to confirm',
		'Names in cited clauses. They pass the deterministic checks, but the auditor must confirm each use in context.',
		byStatus('auditor-confirm'),
	);
	const entity = hidden.filter((h) => !h.dm);
	section('Hidden names', 'Vault titles and aliases that no recap, summary, or ruling has made known.', entity.map((h) => line(h.name, h.note)));
	out.push(`DM Notes titles and aliases are always hidden and can't be approved: ${hidden.length - entity.length}.`, '');
	return out.join('\n');
}

// ---------------------------------------------------------------------------
// CLI

const writeJson = (file, value) => writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
const summary = (counts) => Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(', ');

async function main() {
	const fail = (err) => {
		console.error(`registry: FAIL (${err?.code ?? err?.name ?? 'unknown'})`);
		process.exit(1);
	};
	process.on('uncaughtException', fail);
	process.on('unhandledRejection', fail);
	const [command, ...rest] = process.argv.slice(2);
	const { values } = parseArgs({
		args: rest,
		options: Object.fromEntries(
			['sanitized', 'out', 'candidates', 'vault', 'registry', 'hidden', 'real-names', 'vault-names', 'vault-folders', 'review'].map((k) => [k, { type: 'string' }]),
		),
	});
	const usage = () => {
		console.error('usage: registry.mjs build --sanitized <dir> --out <file> [--candidates <file>]');
		console.error('       registry.mjs finalize --vault <dir> --registry <file> --out <file> --hidden <file> --real-names <file> --vault-names <file> --vault-folders <file> [--candidates <file> --review <file>]');
		process.exit(1);
	};
	if (command === 'build') {
		if (!values.sanitized || !values.out) usage();
		const notes = await readSanitized(values.sanitized);
		const policyNote = notes.find((n) => n.data.kind === 'policy');
		const built = buildRegistry({ notes, policy: policyNote ? parsePolicy(policyNote.body) : null });
		await writeJson(values.out, { names: built.names, structural: built.structural });
		if (values.candidates) await writeJson(values.candidates, built.candidates);
		console.log(`registry build: ${summary(built.counts)}`);
	} else if (command === 'finalize') {
		const required = ['vault', 'registry', 'out', 'hidden', 'real-names', 'vault-names', 'vault-folders'];
		if (required.some((k) => !values[k])) usage();
		const registry = JSON.parse(await readFile(values.registry, 'utf8'));
		const done = finalizeRegistry({ registry, vault: await readVault(values.vault) });
		await writeJson(values.out, done.registry);
		await writeJson(values.hidden, { names: done.hidden });
		await writeJson(values['real-names'], { names: done.realNames });
		await writeJson(values['vault-names'], { names: done.vaultNames });
		await writeJson(values['vault-folders'], { folders: done.vaultFolders });
		if (values.review) {
			const candidates = values.candidates ? JSON.parse(await readFile(values.candidates, 'utf8')) : [];
			await writeFile(values.review, reviewMarkdown({ hidden: done.hidden, candidates, counts: done.counts }));
		}
		console.log(`registry finalize: ${summary(done.counts)}`);
	} else usage();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
