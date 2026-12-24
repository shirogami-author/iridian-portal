// Name marks (SPEC §5.2, page effects).
//
// On a page whose frontmatter sets `effect: "shifting"`, the page's own name
// won't hold still. The name is its title and its aliases, wherever the
// page's text says them. CSS can't select words or letters, so this HTML
// plugin wraps each one in
//
//   <span class="portal-name"><span class="portal-shift-char">a</span>…</span>
//
// and the effect's CSS (src/styles/portal.css) swaps letters for other glyphs
// now and then. The glyphs are generated content: the text is unchanged, so
// search, copying, and screen readers get the real name. Spaces stay plain
// text and the letters stay inline, so a name still wraps at its spaces.
//
// - A name is found whole, in any case, and the longest one wins. The title
//   counts without a leading "The" as well.
// - Code and blanks (`span.portal-redacted`, from redactions.mjs, which runs
//   first) are left alone, and so is any letter that melt.mjs has marked.
// - A name split by other markup (half in a link, say) isn't found.
// - In a callout's title or a link, the text stays one box: see `isBox`.
// - Pages without the effect are untouched.
//
// The page's `<h1>` isn't Markdown: src/components/PageTitle.astro gives it
// the same marks, through `nameLetters`.
//
// The plugin runs on Astro's Markdown processor, Sätteri, as a hast plugin.
// `namePattern` and `splitNames` are plain text in, plain hast out, so
// they're tested without the processor (test/unit/shift.test.mjs).
// check-site allows both classes.

import { MELT_CLASS, splitLetters } from './melt.mjs';
import { REDACTED_CLASS } from './redactions.mjs';

export const NAME_CLASS = 'portal-name';
export const SHIFT_CLASS = 'portal-shift-char';
/** The effect that moves the page's name. */
export const SHIFTING = 'shifting';
/** Elements whose text is never marked. */
const skippedTags = new Set(['code', 'pre', 'script', 'style']);
/** Marks whose text is never marked again. */
const skippedClasses = [REDACTED_CLASS, MELT_CLASS, NAME_CLASS];

/** What a page's text may have where its title has something else: Markdown curls quotes and joins dots and dashes. */
const PUNCTUATION = [
	[/^['‘’]$/, "['‘’]"],
	[/^["“”]$/, '["“”]'],
	[/^(?:\.\.\.|…)$/, '(?:\\.\\.\\.|…)'],
	[/^(?:---|—)$/, '(?:---|—)'],
	[/^(?:--|–)$/, '(?:--|–)'],
	[/^\s+$/, '\\s+'], // a source wraps its lines
];

/** A name as a pattern. */
const nameSource = (name) =>
	name.replace(/\s+|['‘’"“”…—–]|\.\.\.|---?|[\\^$.*+?()[\]{}|/]/g, (found) => PUNCTUATION.find(([form]) => form.test(found))?.[1] ?? `\\${found}`);

/** A pattern for every way a page's text may say its name, longest first, or null for a page with none. */
export function namePattern({ title, aliases } = {}) {
	const names = [title, String(title ?? '').replace(/^the\s+/i, ''), ...(Array.isArray(aliases) ? aliases : [])]
		.filter((name) => typeof name === 'string')
		.map((name) => name.trim())
		.filter(Boolean)
		.sort((a, b) => b.length - a.length);
	if (names.length === 0) return null;
	const word = '[\\p{L}\\p{M}\\p{N}_]';
	// An accent may be part of its letter, or a mark after it: they look the same.
	const forms = names.flatMap((name) => [name, name.normalize('NFC'), name.normalize('NFD')]);
	return new RegExp(`(?<!${word})(?:${[...new Set(forms)].map(nameSource).join('|')})(?!${word})`, 'giu');
}

/** A name's letters: hast spans, with its spaces as plain text between them. */
export const nameLetters = (name) => splitLetters(name, SHIFT_CLASS) ?? [{ type: 'text', value: name }];

/**
 * Split a text value into hast text nodes and names, in order, or return
 * null when it holds no name.
 */
export function splitNames(value, pattern) {
	const out = [];
	let last = 0;
	for (const match of value.matchAll(pattern)) {
		if (match.index > last) out.push({ type: 'text', value: value.slice(last, match.index) });
		out.push({ type: 'element', tagName: 'span', properties: { className: [NAME_CLASS] }, children: nameLetters(match[0]) });
		last = match.index + match[0].length;
	}
	if (out.length === 0) return null;
	if (last < value.length) out.push({ type: 'text', value: value.slice(last) });
	return out;
}

/** Whether a node sits inside code, a blank, or a mark that's already there. */
function isSkipped(node, ctx) {
	for (let parent = ctx.parent(node); parent; parent = ctx.parent(parent)) {
		if (parent.type !== 'element') continue;
		if (skippedTags.has(parent.tagName)) return true;
		const classes = parent.properties?.className;
		if (Array.isArray(classes) && skippedClasses.some((name) => classes.includes(name))) return true;
	}
	return false;
}

/**
 * Whether a node's text must stay one box. A callout's title and a download's
 * link are flex containers, so each piece of their text would be a column of
 * its own, with a gap around the name. (Any link counts: it does no harm.)
 */
function isBox(node) {
	const classes = node?.properties?.className ?? node?.properties?.class ?? [];
	return node?.tagName === 'a' || (Array.isArray(classes) ? classes : String(classes).split(/\s+/)).includes('starlight-aside__title');
}

/** The Sätteri hast plugin. */
export const shiftPlugin = {
	name: 'portal-shift',
	text(node, ctx) {
		const frontmatter = ctx.data?.astro?.frontmatter;
		if (frontmatter?.effect !== SHIFTING) return;
		const pattern = namePattern(frontmatter);
		const parts = pattern && splitNames(node.value, pattern);
		if (!parts || isSkipped(node, ctx)) return;
		ctx.replaceNode(node, parts.length > 1 && isBox(ctx.parent(node)) ? { type: 'element', tagName: 'span', properties: {}, children: parts } : parts);
	},
};

/**
 * The Astro integration: adds the plugin to the Markdown processor, after the
 * redaction and letter marks. Like them, it must be Sätteri; anything else
 * fails the build.
 */
export default function shift() {
	return {
		name: 'portal-shift',
		hooks: {
			'astro:config:setup': ({ config }) => {
				const plugins = config.markdown?.processor?.options?.hastPlugins;
				if (!Array.isArray(plugins)) throw new Error('portal-shift: the Markdown processor is not Sätteri');
				plugins.push(shiftPlugin);
			},
		},
	};
}
