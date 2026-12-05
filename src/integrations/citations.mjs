// Session citations as reference marks (SPEC §5.2).
//
// Pages cite sessions in parentheses after the claim they support:
// "…held the door ([Session 2](…))." That keeps the evidence next to the claim
// in the source, where the checks and the DM's review need it, but it makes
// the rendered prose hard to read. This Markdown plugin rewrites them at
// build time, the way a wiki does:
//
//   …held the door[3].
//
//   References
//   3. ↑ a b  Session 2
//
// - A citation is a parenthesis holding nothing but links to session pages,
//   separated by commas, semicolons, or "and" (one mark each), or by a dash
//   (a range, one mark): "([Session 1](…), [Session 2](…))",
//   "([Session 1](…) – [Session 4](…))". Anything else in the parenthesis,
//   or a link that isn't to a session page, leaves it as written.
// - Marks are numbered by first appearance. The same session (or range)
//   cited again reuses its number, and its reference lists a back link for
//   each use.
// - Each mark links to its reference and carries the session's name as a
//   tooltip. The reference links to the session page, with the label the
//   source used.
// - Headings and links are left alone, so marks never reach the table of
//   contents or nest inside another link.
//
// The source Markdown is unchanged, so the compiler, the checks, and
// "Mentioned in" (which reads the compiled links) see exactly what they did.
// check-site allows the classes and the tooltip this adds.
//
// The plugin runs on Astro's Markdown processor, Sätteri, as an mdast plugin.
// `planCitations` is plain mdast in, plain mdast out, so it's tested without
// the processor (test/unit/citations.test.mjs).

import { BASE } from '../lib/model.mjs';

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A session page: `<base>/sessions/<folder>/<slug>/`, not a session index. */
const sessionUrl = new RegExp(`^${escapeRegExp(BASE)}/sessions/[^/#?]+/[^/#?]+/?(?:#[^/]*)?$`);
const opener = /\s*\($/;
const listSeparator = /^\s*(?:,|;|,?\s+and)\s+$/;
const rangeSeparator = /^\s*[-–—]\s*$/;
/** Node types whose children are never rewritten or searched. */
const skipped = new Set(['heading', 'link', 'linkReference', 'code', 'inlineCode', 'html', 'image', 'imageReference', 'definition', 'yaml', 'toml']);

export const REFERENCES_HEADING = 'References';
export const noteId = (n) => `cite-note-${n}`;
export const refId = (n, use) => `cite-ref-${n}-${use}`;
/** Back-link letters, as a wiki does: a, b, … z, aa, ab, … */
const letter = (k) => (k < 26 ? String.fromCharCode(97 + k) : letter(Math.floor(k / 26) - 1) + letter(k % 26));

const textOf = (node) => (node.type === 'text' ? node.value : (node.children ?? []).map(textOf).join(''));

function isSessionLink(node) {
	return node?.type === 'link' && sessionUrl.test(node.url) && textOf(node).trim() !== '';
}

/**
 * Parse a citation that starts after the text node at `children[i]` (which
 * ends with "("). Returns the groups of links (each group is one mark) and
 * the index of the text node holding the closing ")", or null.
 */
function parseCitation(children, i) {
	const groups = [];
	let current = [];
	let j = i + 1;
	for (;;) {
		const link = children[j];
		if (!isSessionLink(link)) return null;
		current.push(link);
		const sep = children[j + 1];
		if (sep?.type !== 'text') return null;
		if (sep.value.startsWith(')')) {
			groups.push(current);
			return { groups, close: j + 1 };
		}
		if (rangeSeparator.test(sep.value)) {
			if (current.length > 1) return null; // "A – B – C" isn't a range
		} else if (listSeparator.test(sep.value)) {
			groups.push(current);
			current = [];
		} else {
			return null;
		}
		j += 2;
	}
}

const text = (value) => ({ type: 'text', value });
const link = (url, children, extra = {}) => ({ type: 'link', url, title: null, children, ...extra });
/** An inline element: mdast emphasis, rendered as `tagName`. */
const inline = (tagName, properties, children) => ({ type: 'emphasis', data: { hName: tagName, hProperties: properties }, children });

/**
 * Find the citations in an mdast tree. Returns the parents whose children
 * change, each with its new children (existing nodes and new ones mixed), in
 * document order, and the nodes to append for the References section (empty
 * when there are no citations). The tree itself isn't modified.
 */
export function planCitations(root) {
	/** key -> { n, links, uses } */
	const refs = new Map();
	const edits = [];

	function mark(group) {
		const key = group.map((l) => l.url).join(' – ');
		let ref = refs.get(key);
		if (!ref) {
			ref = { n: refs.size + 1, links: group, uses: 0 };
			refs.set(key, ref);
		}
		ref.uses += 1;
		const label = group.map((l) => textOf(l).trim()).join(' – ');
		return inline('sup', { id: refId(ref.n, ref.uses), className: ['portal-cite'], dataPagefindIgnore: '' }, [
			link(`#${noteId(ref.n)}`, [text(`[${ref.n}]`)], { title: label }),
		]);
	}

	function walk(node) {
		if (!Array.isArray(node.children) || skipped.has(node.type)) return;
		const out = [];
		let changed = false;
		let pending = null; // text carried over from a citation's closing ")"
		const children = node.children;
		for (let i = 0; i < children.length; i += 1) {
			const child = pending ?? children[i];
			pending = null;
			const parsed = child.type === 'text' && opener.test(child.value) ? parseCitation(children, i) : null;
			if (!parsed) {
				if (child !== children[i]) out.push(child);
				else {
					walk(child);
					out.push(child);
				}
				continue;
			}
			changed = true;
			const before = child.value.replace(opener, '');
			if (before) out.push(text(before));
			out.push(...parsed.groups.map(mark));
			const after = children[parsed.close].value.slice(1);
			i = parsed.close;
			// The text after the ")" may open another citation.
			if (after) {
				pending = text(after);
				i -= 1;
			}
		}
		if (changed) edits.push({ parent: node, children: out });
	}

	walk(root);
	if (refs.size === 0) return { edits, references: [] };

	const items = [...refs.values()].map((ref) => {
		const back =
			ref.uses === 1
				? [link(`#${refId(ref.n, 1)}`, [text('↑')], { data: { hProperties: { ariaLabel: 'Back to the text' } } })]
				: [
						text('↑ '),
						...Array.from({ length: ref.uses }, (_, k) => [
							...(k > 0 ? [text(' ')] : []),
							link(`#${refId(ref.n, k + 1)}`, [text(letter(k))], { data: { hProperties: { ariaLabel: `Back to the text (${k + 1})` } } }),
						]).flat(),
					];
		const sources = ref.links.flatMap((l, k) => [...(k > 0 ? [text(' – ')] : []), link(l.url, l.children)]);
		return {
			type: 'listItem',
			spread: false,
			data: { hProperties: { id: noteId(ref.n) } },
			children: [{ type: 'paragraph', children: [inline('span', { className: ['portal-ref-back'] }, back), text(' '), ...sources] }],
		};
	});

	return {
		edits,
		references: [
			{ type: 'heading', depth: 2, data: { hProperties: { dataPagefindIgnore: '' } }, children: [text(REFERENCES_HEADING)] },
			{ type: 'list', ordered: true, start: 1, spread: false, data: { hProperties: { className: ['portal-references'], dataPagefindIgnore: '' } }, children: items },
		],
	};
}

/** The Sätteri mdast plugin. */
export const citationsPlugin = {
	name: 'portal-citations',
	before(root, ctx) {
		const { edits, references } = planCitations(root);
		for (const { parent, children } of edits) ctx.setProperty(parent, 'children', children);
		if (references.length > 0) ctx.appendChild(root, references);
	},
};

/**
 * The Astro integration: adds the plugin to the Markdown processor. It must
 * be Sätteri (Astro's default); anything else fails the build rather than
 * quietly publishing pages without their marks.
 */
export default function citations() {
	return {
		name: 'portal-citations',
		hooks: {
			'astro:config:setup': ({ config }) => {
				const plugins = config.markdown?.processor?.options?.mdastPlugins;
				if (!Array.isArray(plugins)) throw new Error('portal-citations: the Markdown processor is not Sätteri');
				plugins.push(citationsPlugin);
			},
		},
	};
}
