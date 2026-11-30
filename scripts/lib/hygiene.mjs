// The vault hygiene list (SPEC §5.11): a deterministic scan of the sanitized
// view for main-body text the pipeline already treats as unverified. It is
// advisory: the DM may move such text into callouts in the vault, which
// makes everything downstream simpler and safer.
//
// It flags:
//
// - `uncited`: a section of a character note with no session citation;
// - `planning-section`: a section whose heading reads as planning (quests,
//   goals, weaknesses, raw notes, plans, current situation, hooks, secrets);
// - `provenance`: an italic-only line that points at a non-play source
//   (planning, off-screen notes, a player's backstory, other documents).
//
// It also lists the backstory sections (Backstory, History, Background) of
// character notes, for the Policy's backstory table (SPEC §5.11).
//
// Its output names vault notes, so it goes only to the private report.

import { fenceCloses, fenceOpen } from './markdown.mjs';
import { linkTargets } from './queue.mjs';

const PLANNING = /\b(?:quests?|goals?|weakness(?:es)?|raw notes|plans?|planning|current situation|hooks?|secrets?|motivations?|agenda)\b/i;
const PROVENANCE = /\b(?:planning|planned|off-?screen|backstory|background document|compiled from|according to|player'?s|draft|campaign documents?|google drive|\.docx)\b/i;
const BACKSTORY = /\b(?:backstory|history|background)\b/i;
const ITALIC_LINE = /^[ \t]*([*_])(?!\1)\S(?:.*\S)?\1[ \t]*$/;

/** Sections of a body: `[{ heading, level, lines }]`, ATX headings outside fences. */
function sections(body) {
	const out = [{ heading: null, level: 0, lines: [] }];
	let fence = null;
	for (const line of String(body).split('\n')) {
		if (fence) {
			if (fenceCloses(line, fence)) fence = null;
			out.at(-1).lines.push(line);
			continue;
		}
		const open = fenceOpen(line);
		if (open) fence = open;
		const heading = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t#]*$/.exec(line);
		if (heading && !open) out.push({ heading: heading[2].trim(), level: heading[1].length, lines: [] });
		else out.at(-1).lines.push(line);
	}
	return out.filter((s) => s.heading !== null || s.lines.some((l) => l.trim()));
}

/**
 * Scan the sanitized notes (`{ title, data, body }`). Returns
 * `{ items: [{ note, section, reason }], backstory: [{ note, section }] }`,
 * sorted.
 */
export function hygieneScan(notes) {
	const sessions = new Set(notes.filter((n) => n.data.kind === 'session').map((n) => n.title.toLowerCase()));
	const cites = (text) => linkTargets(text).some((t) => sessions.has(t.toLowerCase()));
	const items = [];
	const backstory = [];
	for (const note of notes) {
		const kind = note.data.kind;
		if (!['character', 'location', 'organization', 'item', 'event', 'lore'].includes(kind)) continue;
		for (const section of sections(note.body)) {
			const name = section.heading ?? '(top of note)';
			const text = section.lines.join('\n');
			if (!text.trim()) continue;
			if (section.heading && PLANNING.test(section.heading)) items.push({ note: note.title, section: name, reason: 'planning-section' });
			else if (kind === 'character' && !cites(text)) items.push({ note: note.title, section: name, reason: 'uncited' });
			for (const line of section.lines) {
				if (ITALIC_LINE.test(line) && PROVENANCE.test(line)) {
					items.push({ note: note.title, section: name, reason: 'provenance' });
					break;
				}
			}
			if (kind === 'character' && section.heading && BACKSTORY.test(section.heading)) backstory.push({ note: note.title, section: name });
		}
	}
	const key = (x) => `${x.note}\u0000${x.section}\u0000${x.reason ?? ''}`;
	const order = (a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
	return { items: items.sort(order), backstory: backstory.sort(order) };
}

/** The hygiene list alone (what the report shows). */
export const hygieneList = (notes) => hygieneScan(notes).items;

const REASONS = {
	'planning-section': 'reads as planning',
	uncited: 'no session citation',
	provenance: 'a provenance line points at a non-play source',
};

/** Markdown for the DM: the hygiene list, grouped by note. Private. */
export function hygieneMarkdown(items, { limit = Infinity } = {}) {
	const byNote = new Map();
	for (const item of items) {
		if (!byNote.has(item.note)) byNote.set(item.note, []);
		byNote.get(item.note).push(`${item.section} (${REASONS[item.reason] ?? item.reason})`);
	}
	const lines = [];
	for (const [note, list] of byNote) {
		if (lines.length >= limit) {
			lines.push(`- …and ${byNote.size - limit} more note(s).`);
			break;
		}
		lines.push(`- ${note}: ${list.join('; ')}`);
	}
	return lines;
}

/**
 * A draft of the Policy's backstory table (SPEC §5.11): one ruling line per
 * character note with a Backstory, History, or Background section, for the
 * DM to complete. Private.
 */
export function backstorySeed(backstory) {
	const notes = [...new Set(backstory.map((b) => b.note))];
	return notes.map((note) => {
		const heads = backstory.filter((b) => b.note === note).map((b) => b.section);
		return `- [[${note}]]: backstory not revealed in play (sections: ${heads.join(', ')})`;
	});
}
