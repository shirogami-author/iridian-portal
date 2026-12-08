// Redaction marks (SPEC §5.2, page effects).
//
// Pages blank out words with runs of `█` (U+2588), in plain Markdown. CSS
// can't select characters, so this HTML plugin wraps each run in
//
//   <span class="portal-redacted">██████</span>
//
// for the page effects to style (src/styles/portal.css). It runs on every
// page: without an effect the span changes nothing. The text is unchanged,
// so search and screen readers read exactly what the page says. Code (`code`
// and `pre`) is left alone.
//
// The plugin runs on Astro's Markdown processor, Sätteri, as a hast plugin.
// `splitRedactions` is plain text in, plain hast out, so it's tested without
// the processor (test/unit/redactions.test.mjs). check-site allows the class.

export const REDACTED_CLASS = 'portal-redacted';
const RUN = /█+/g;
/** Elements whose text is never wrapped. */
const skipped = new Set(['code', 'pre', 'script', 'style']);

/**
 * Split a text value into hast text nodes and redaction spans, in order, or
 * return null when it holds no `█`.
 */
export function splitRedactions(value) {
	if (!value.includes('█')) return null;
	const out = [];
	let last = 0;
	for (const match of value.matchAll(RUN)) {
		if (match.index > last) out.push({ type: 'text', value: value.slice(last, match.index) });
		out.push({ type: 'element', tagName: 'span', properties: { className: [REDACTED_CLASS] }, children: [{ type: 'text', value: match[0] }] });
		last = match.index + match[0].length;
	}
	if (last < value.length) out.push({ type: 'text', value: value.slice(last) });
	return out;
}

/** Whether a node sits inside code, or inside a span this plugin made. */
function isSkipped(node, ctx) {
	for (let parent = ctx.parent(node); parent; parent = ctx.parent(parent)) {
		if (parent.type !== 'element') continue;
		if (skipped.has(parent.tagName)) return true;
		const classes = parent.properties?.className;
		if (Array.isArray(classes) && classes.includes(REDACTED_CLASS)) return true;
	}
	return false;
}

/** The Sätteri hast plugin. */
export const redactionsPlugin = {
	name: 'portal-redactions',
	text(node, ctx) {
		const parts = splitRedactions(node.value);
		if (parts && !isSkipped(node, ctx)) ctx.replaceNode(node, parts);
	},
};

/**
 * The Astro integration: adds the plugin to the Markdown processor. Like the
 * citation marks, it must be Sätteri; anything else fails the build.
 */
export default function redactions() {
	return {
		name: 'portal-redactions',
		hooks: {
			'astro:config:setup': ({ config }) => {
				const plugins = config.markdown?.processor?.options?.hastPlugins;
				if (!Array.isArray(plugins)) throw new Error('portal-redactions: the Markdown processor is not Sätteri');
				plugins.push(redactionsPlugin);
			},
		},
	};
}
