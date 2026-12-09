// Collapsed asides (SPEC §5.2).
//
// A folded Obsidian callout (`> [!warning]- Content notes`) compiles to an
// aside marked collapsed, `:::caution[Content notes]{collapsed}` (SPEC
// §5.6). It renders as a native disclosure, closed until the reader opens
// it, with no JavaScript:
//
//   <details class="starlight-aside starlight-aside--caution portal-aside--collapsed">
//     <summary class="starlight-aside__title">Content notes</summary>
//     <div class="starlight-aside__content">…</div>
//   </details>
//
// Starlight turns directives into asides and drops attributes it doesn't
// know, so this Sätteri mdast plugin claims a collapsed directive first and
// builds the `details` itself, with Starlight's aside classes so it looks
// like one. Starlight's aside icons aren't exported, so the summary has a
// chevron (src/styles/portal.css) instead of an icon. The text is unchanged,
// so search and screen readers read the whole aside. check-site allows
// `details`, `summary`, and `portal-aside--collapsed`.

export const COLLAPSED_CLASS = 'portal-aside--collapsed';
const VARIANTS = new Set(['note', 'tip', 'caution', 'danger']);
const DEFAULT_TITLE = { note: 'Note', tip: 'Tip', caution: 'Caution', danger: 'Danger' };

const element = (tagName, className, children) => ({ type: 'paragraph', data: { hName: tagName, hProperties: { className } }, children });

/**
 * The replacement for a container directive (mdast), or undefined to leave
 * it alone: only aside variants with a `collapsed` attribute.
 */
export function collapseDirective(node) {
	if (!VARIANTS.has(node.name) || !node.attributes || !Object.hasOwn(node.attributes, 'collapsed')) return undefined;
	const children = [...(node.children ?? [])];
	let title = [{ type: 'text', value: DEFAULT_TITLE[node.name] }];
	if (children[0]?.type === 'paragraph' && children[0].data?.directiveLabel && children[0].children?.length > 0) title = children.shift().children;
	return element('details', ['starlight-aside', `starlight-aside--${node.name}`, COLLAPSED_CLASS], [
		element('summary', ['starlight-aside__title'], title),
		element('div', ['starlight-aside__content'], children),
	]);
}

/** The Sätteri mdast plugin. */
export const collapsiblePlugin = {
	name: 'portal-collapsible',
	containerDirective(node) {
		return collapseDirective(node);
	},
};

/**
 * The Astro integration. It registers before Starlight's own plugins (the
 * integration is listed first), so it sees the directive first. Like the
 * other marks, it must be Sätteri.
 */
export default function collapsible() {
	return {
		name: 'portal-collapsible',
		hooks: {
			'astro:config:setup': ({ config }) => {
				const plugins = config.markdown?.processor?.options?.mdastPlugins;
				if (!Array.isArray(plugins)) throw new Error('portal-collapsible: the Markdown processor is not Sätteri');
				plugins.push(collapsiblePlugin);
			},
		},
	};
}
