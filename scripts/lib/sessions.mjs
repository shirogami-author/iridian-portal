// Reading session notes and the Session Index in the sanitized view
// (SPEC §5.4, §5.5). Shared by the session publisher and the registry, so
// both agree on exactly what counts as verbatim recap text.

import { atxHeading, fenceOpen, headingLines, quoteDepth, sectionEnd } from './markdown.mjs';
import { WIKILINK, parseWikilink } from './wikilinks.mjs';

const RECAP_MISSING = /^ {0,3}>[ \t]?\[!warning\][-+]?[ \t]*recap missing/im;

/** The text of the first H1 heading, or null. */
export function h1Title(body) {
	const heading = headingLines(String(body).split('\n')).find((h) => h.level === 1);
	return heading?.text || null;
}

/**
 * A session note's recap: the `## Recap` section, verbatim, including its
 * italic provenance line. Returns `{ status, lines }`:
 *
 * - `ok`: `lines` is the recap;
 * - `missing`: a `Recap missing` banner, or no `## Recap` section;
 * - `empty`: the section holds nothing but its provenance line;
 * - `unexpected`: the section holds something a read-aloud recap shouldn't
 *   (a callout or quote, a heading, a table, HTML, code, an embed, or a
 *   rule). Deterministic pages skip the name checks, so anything unusual is
 *   left for a person to look at rather than published.
 */
export function extractRecap(body) {
	const lines = String(body).split('\n');
	if (RECAP_MISSING.test(body)) return { status: 'missing', lines: [] };
	const headings = headingLines(lines);
	const k = headings.findIndex((h) => h.level === 2 && /^recap$/i.test(h.text));
	if (k === -1) return { status: 'missing', lines: [] };
	const recap = lines.slice(headings[k].index + 1, sectionEnd(headings, k, lines.length));
	while (recap.length > 0 && recap[0].trim() === '') recap.shift();
	while (recap.length > 0 && recap.at(-1).trim() === '') recap.pop();
	for (const line of recap) {
		if (line.trim() === '') continue;
		if (
			quoteDepth(line).depth > 0 ||
			atxHeading(line) ||
			fenceOpen(line) ||
			/^ {4,}\S/.test(line) ||
			/^[ \t]*[|<]/.test(line) ||
			/!\[\[|!\[[^\]\n]*\]\(/.test(line) ||
			/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line) ||
			/^ {0,3}(?:=+|-+)[ \t]*$/.test(line)
		) {
			return { status: 'unexpected', lines: [] };
		}
	}
	const prose = recap.filter((l) => l.trim() !== '' && !/^[ \t]*([*_])[^*_].*\1[ \t]*$/.test(l));
	if (prose.length === 0) return { status: 'empty', lines: [] };
	return { status: 'ok', lines: recap };
}

/** Split a table row into cells, keeping `\|` (a wikilink separator) inside cells. */
export function tableCells(line) {
	const trimmed = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
	return trimmed.split(/(?<!\\)\|/).map((cell) => cell.trim());
}

/**
 * The Session Index's rows: Map(session note title → summary). A row's first
 * cell links the session (`[[Session 12]]`, optionally followed by a title);
 * its second cell is the summary.
 */
export function parseSessionIndex(body) {
	const rows = new Map();
	for (const line of String(body).split('\n')) {
		if (!/^[ \t]*\|/.test(line)) continue;
		const cells = tableCells(line);
		if (cells.length < 2) continue;
		const first = [...cells[0].matchAll(WIKILINK)].find((m) => !m[1]);
		if (!first) continue;
		const { target } = parseWikilink(first[2]);
		const summary = cells[1].replace(/\\\|/g, '|').trim();
		if (target && summary && !rows.has(target)) rows.set(target, summary);
	}
	return rows;
}
