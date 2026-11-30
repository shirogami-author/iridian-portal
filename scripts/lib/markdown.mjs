// Line-level Markdown helpers for the sync scripts that read vault notes:
// the sanitizer (SPEC §5.3), the session publisher (§5.4), the registry
// (§5.5), and the Policy parser (§5.11).
//
// These read Obsidian Markdown line by line. Where a guess is needed, the
// sanitizer's needs come first: a guess must make it remove more, never
// less, so callouts extend through anything that could be a lazy
// continuation, and only ATX headings outside fences end a section.

/** An opening code fence: returns the fence string, or null. */
export function fenceOpen(line) {
	const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
	if (!match) return null;
	if (match[1][0] === '`' && match[2].includes('`')) return null;
	return match[1];
}

/** True if `line` closes the fence opened by `fence`. */
export function fenceCloses(line, fence) {
	const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
	return Boolean(match && match[1][0] === fence[0] && match[1].length >= fence.length);
}

/** An ATX heading (`## Text`): `{ level, text }`, or null. */
export function atxHeading(line) {
	const match = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(line);
	return match ? { level: match[1].length, text: (match[2] ?? '').trim() } : null;
}

/** A setext underline (`===` or `---`): the heading level, or 0. */
export function setextLevel(line) {
	if (/^ {0,3}=+[ \t]*$/.test(line)) return 1;
	if (/^ {0,3}-+[ \t]*$/.test(line)) return 2;
	return 0;
}

/**
 * The blockquote markers at the start of a line: `{ depth, content }`.
 * `> > text` has depth 2 and content `text`.
 */
export function quoteDepth(line) {
	let rest = line;
	let depth = 0;
	for (;;) {
		const match = /^ {0,3}>[ \t]?/.exec(rest);
		if (!match) break;
		depth += 1;
		rest = rest.slice(match[0].length);
	}
	return { depth, content: rest };
}

/**
 * Quote markers after any indentation or list markers: `{ depth, content }`.
 * Looser than CommonMark on purpose, so the sanitizer also finds callouts
 * inside list items (`- > [!secret]`) and in indented quotes.
 */
export function looseQuote(line) {
	let rest = line;
	let depth = 0;
	for (;;) {
		const match = /^[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*>[ \t]?/.exec(rest);
		if (!match) break;
		depth += 1;
		rest = rest.slice(match[0].length);
	}
	return { depth, content: rest };
}

/** A line with every leading space, tab, quote marker, and list marker removed. */
export function bareLine(line) {
	return line.replace(/^(?:[ \t]|>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]))*/, '');
}

/**
 * Setext headings: a paragraph (one or more lines) underlined with `===` or
 * `---`. Returns Map(start line → { level, text, underline }). Lines inside
 * quotes are left out; fences are not tracked, so a guess inside a fence errs
 * toward finding a heading.
 */
export function setextHeadings(lines) {
	const found = new Map();
	for (let n = 1; n < lines.length; n += 1) {
		const level = setextLevel(lines[n]);
		if (!level) continue;
		const isText = (line) => line.trim() !== '' && quoteDepth(line).depth === 0 && !atxHeading(line) && !fenceOpen(line);
		if (!isText(lines[n - 1]) || interruptsParagraph(lines[n - 1])) continue;
		let start = n - 1;
		while (start > 0 && isText(lines[start - 1]) && !interruptsParagraph(lines[start - 1]) && !setextLevel(lines[start - 1])) start -= 1;
		found.set(start, { level, text: lines.slice(start, n).map((l) => l.trim()).join(' '), underline: n });
	}
	return found;
}

/** A thematic break (`---`, `***`, `___`). */
export const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

/**
 * True if `content` (a line with its quote markers removed) starts a block
 * that interrupts a paragraph, so it can't be a lazy continuation line. Only
 * blocks that certainly interrupt are listed; anything else is treated as a
 * possible continuation, which makes callouts extend further.
 */
export function interruptsParagraph(content) {
	if (content.trim() === '') return true;
	if (atxHeading(content) || fenceOpen(content) || THEMATIC_BREAK.test(content)) return true;
	if (/^ {0,3}[-+*][ \t]+\S/.test(content)) return true;
	if (/^ {0,3}1[.)][ \t]+\S/.test(content)) return true;
	return false;
}

/**
 * True if a line with this content leaves an open paragraph, so the next
 * plain line could continue it lazily. Errs toward true.
 */
export function leavesParagraph(content) {
	return content.trim() !== '' && !atxHeading(content) && !fenceOpen(content);
}

/** Plain text of inline Markdown: wikilinks become their display text. */
export function plainInline(text) {
	return String(text)
		.replace(/!\[\[[^[\]\n]*\]\]/g, '')
		.replace(/\[\[([^[\]\n]+?)\]\]/g, (_, inner) => {
			const pipe = inner.indexOf('|');
			const display = pipe === -1 ? inner.split('#')[0] : inner.slice(pipe + 1);
			return display.trim();
		})
		.replace(/[*_`~]/g, '')
		.trim();
}

/**
 * The ATX headings of a body that are outside fences (headings inside
 * blockquotes don't match, since their lines start with `>`).
 *
 * Returns `[{ level, text, index }]`, where `index` is the line index. Use
 * `sectionEnd` for where each heading's section ends.
 */
export function headingLines(lines) {
	const headings = [];
	let fence = null;
	for (let i = 0; i < lines.length; i += 1) {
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
		const heading = atxHeading(line);
		if (heading) headings.push({ ...heading, index: i });
	}
	return headings;
}

/** The end (exclusive) of the section whose heading is at `headings[k]`. */
export function sectionEnd(headings, k, lineCount) {
	const { level } = headings[k];
	for (let m = k + 1; m < headings.length; m += 1) {
		if (headings[m].level <= level) return headings[m].index;
	}
	return lineCount;
}
