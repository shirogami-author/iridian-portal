// Obsidian wikilink parsing, and GitHub-style heading slugs (the algorithm
// Astro's Markdown pipeline uses for heading ids, via github-slugger).

/** Matches `[[…]]` and `![[…]]` on one line. */
export const WIKILINK = /(!?)\[\[([^[\]\n]+?)\]\]/g;

/**
 * Parse the inside of a wikilink: `Folder/Note#Heading^block|label`. In
 * tables, Obsidian writes the separator as `\|`.
 *
 * Returns `{ target, heading, label }`. `target` is the note name (basename,
 * no `.md`), or '' for a same-page link (`[[#Heading]]`). `label` is null for
 * a bare link.
 */
export function parseWikilink(inner) {
	let pipe = inner.indexOf('|');
	let linkPart = inner;
	let label = null;
	if (pipe !== -1) {
		linkPart = inner.slice(0, pipe);
		label = inner.slice(pipe + 1).trim();
		if (linkPart.endsWith('\\')) linkPart = linkPart.slice(0, -1);
	}
	let heading = null;
	const hash = linkPart.indexOf('#');
	let path = linkPart;
	if (hash !== -1) {
		path = linkPart.slice(0, hash);
		const headings = linkPart
			.slice(hash + 1)
			.split('#')
			.map((h) => h.trim())
			.filter(Boolean);
		heading = headings.at(-1) ?? null;
	}
	if (heading?.startsWith('^')) heading = null;
	const caret = path.indexOf('^');
	if (caret !== -1) path = path.slice(0, caret);
	const target = path
		.trim()
		.split('/')
		.at(-1)
		.replace(/\.md$/i, '')
		.trim();
	return { target, heading, label: label === '' ? null : label };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

/**
 * The text a heading renders as, for slugging: wikilinks become their display
 * text, Markdown links their label, and inline formatting is dropped.
 */
export function headingText(raw, displayFor) {
	return raw
		.replace(WIKILINK, (_, bang, inner) => (bang ? '' : displayFor(parseWikilink(inner))))
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/<[^>]+>/g, '')
		.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (whole, dec, hex, name) => {
			if (dec) return String.fromCodePoint(Number(dec));
			if (hex) return String.fromCodePoint(parseInt(hex, 16));
			return ENTITIES[name.toLowerCase()] ?? whole;
		})
		.replace(/(\*\*|__|\*|~~|`)/g, '')
		.replace(/(^|\s)_(\S)/g, '$1$2')
		.replace(/(\S)_(\s|$)/g, '$1$2')
		.trim();
}

/**
 * github-slugger's slug: lowercase, drop everything that isn't a letter,
 * mark, number, connector, space, or hyphen, then spaces become hyphens.
 */
export function githubSlug(text) {
	return text
		.toLowerCase()
		.replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
		.replace(/ /g, '-');
}

/** A per-page slugger that de-duplicates like github-slugger. */
export function createSlugger() {
	const seen = new Map();
	return (text) => {
		const base = githubSlug(text);
		let slug = base;
		while (seen.has(slug)) {
			const n = seen.get(base) + 1;
			seen.set(base, n);
			slug = `${base}-${n}`;
		}
		seen.set(slug, 0);
		return slug;
	};
}
