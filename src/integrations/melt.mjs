// Letter marks for struck text (SPEC §5.2, page effects).
//
// Some effects animate struck text letter by letter: on a `corrupted` page
// the letters melt, on a `scorched` one they blacken as if catching, and on a
// `waterlogged` one they run. CSS can't select letters, so on those pages
// this HTML plugin wraps each one inside `del` and `s` in
//
//   <span class="portal-melt-char">a</span>
//
// (the class is named for the first of them) and each effect's CSS
// (src/styles/portal.css) gives the letters different speeds and delays from
// overlapping `nth-child` cycles. Spaces stay plain text, and the letters
// stay inline, so the words, line breaks, search, and screen readers are
// unchanged. Blanks (`span.portal-redacted`, from redactions.mjs, which runs
// first) and code are left whole. Other pages are untouched: `shifting`
// leaves struck text as it is on any page.
//
// The plugin runs on Astro's Markdown processor, Sätteri, as a hast plugin.
// `splitLetters` is plain text in, plain hast out, so it's tested without
// the processor (test/unit/melt.test.mjs). check-site allows the class.

import { REDACTED_CLASS } from './redactions.mjs';

export const MELT_CLASS = 'portal-melt-char';
/** Effects that animate struck text, letter by letter. */
const MELTING = new Set(['corrupted', 'scorched', 'waterlogged']);
const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
/** Elements whose text is never split. */
const skipped = new Set(['code', 'pre', 'script', 'style']);

/**
 * Split a text value into hast nodes: each visible character (a grapheme, so
 * accented letters stay whole) in its own span, and each run of whitespace as
 * plain text. Returns null for text with nothing to wrap. The name marks
 * (shift.mjs) split a name the same way, under their own class.
 */
export function splitLetters(value, className = MELT_CLASS) {
	if (!/\S/u.test(value)) return null;
	const out = [];
	let space = '';
	for (const { segment } of segmenter.segment(value)) {
		if (/^\s+$/u.test(segment)) {
			space += segment;
			continue;
		}
		if (space) out.push({ type: 'text', value: space });
		space = '';
		out.push({ type: 'element', tagName: 'span', properties: { className: [className] }, children: [{ type: 'text', value: segment }] });
	}
	if (space) out.push({ type: 'text', value: space });
	return out;
}

const hasClass = (node, name) => Array.isArray(node.properties?.className) && node.properties.className.includes(name);

/** Whether a text node is struck text to split: inside `del` or `s`, not in code, a blank, or a letter already. */
function isStruck(node, ctx) {
	let struck = false;
	for (let parent = ctx.parent(node); parent; parent = ctx.parent(parent)) {
		if (parent.type !== 'element') continue;
		if (skipped.has(parent.tagName) || hasClass(parent, REDACTED_CLASS) || hasClass(parent, MELT_CLASS)) return false;
		if (parent.tagName === 'del' || parent.tagName === 's') struck = true;
	}
	return struck;
}

/** The Sätteri hast plugin. */
export const meltPlugin = {
	name: 'portal-melt',
	text(node, ctx) {
		if (!MELTING.has(ctx.data?.astro?.frontmatter?.effect)) return;
		const parts = splitLetters(node.value);
		if (parts && isStruck(node, ctx)) ctx.replaceNode(node, parts);
	},
};

/**
 * The Astro integration: adds the plugin to the Markdown processor, after the
 * redaction marks. Like them, it must be Sätteri; anything else fails the
 * build.
 */
export default function melt() {
	return {
		name: 'portal-melt',
		hooks: {
			'astro:config:setup': ({ config }) => {
				const plugins = config.markdown?.processor?.options?.hastPlugins;
				if (!Array.isArray(plugins)) throw new Error('portal-melt: the Markdown processor is not Sätteri');
				plugins.push(meltPlugin);
			},
		},
	};
}
