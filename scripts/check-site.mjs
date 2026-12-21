#!/usr/bin/env node
// Post-build privacy check on the built site (SPEC §5.2):
//
// - every HTML page carries exactly one robots meta tag, and it is
//   <meta name="robots" content="noindex, nofollow">;
// - no page links to a sitemap, and no sitemap file was generated;
// - no robots.txt was generated (the site doesn't control the host root);
// - each page's <main>, as rendered, has no comment or other raw markup, no
//   script, style, frame, or form tag (Expressive Code's own assets aside),
//   no event-handler attribute, no URL outside the site, and no raw `[[` or
//   `[!secret` in its text;
// - inside the Markdown content area, only the tags, attributes, and inline
//   styles that Markdown, Starlight, Expressive Code, and the portal's
//   citation, redaction, and melting-letter marks
//   (src/integrations/citations.mjs, redactions.mjs, melt.mjs) and collapsed
//   asides (collapsible.mjs) produce;
// - every image in <main> has alt text, and loads only from the site's
//   `_astro/` folder under a hash-named file (`<32 hex>.<astro hash>.webp`),
//   so no original image file name reaches the site (SPEC §5.6);
// - the performance budget (M7): each HTML page, each optimized image, and
//   the site's CSS and JavaScript in total stay under the limits below;
// - downloads (SPEC §5.6): every file under `downloads/` is a published
//   file (`<hash>/<page>.<pdf|epub>`) within the file limit, and every link
//   into `downloads/` reaches one;
// - the link preview index (`link-previews.json`, docs/specs/link-previews.md)
//   parses, within its own limit; every key is a built page other than the
//   landing page; every entry has only the allowed fields; each title matches
//   that page's title, and each badge its first badge; each description is
//   the page's own, or exactly a paragraph in a list item that links to the
//   page (a session's summary, on its index); and each thumbnail is a hash-named
//   image in `_astro/` that exists;
// - the effect stylesheet (`effects.css`, docs/specs/effects-that-spread.md)
//   exists; every address in it is a built page that shows the effect its
//   block is for; every built page with an effect that spreads is in that
//   effect's block, in every form a link takes, and no other form (a bare
//   prefix could reach another page's links); it loads nothing; and it
//   counts toward the CSS budget;
// - skill trees (docs/specs/skill-trees.md): inside a `figure.portal-tree`,
//   only the markup src/integrations/skill-trees.mjs writes (its elements,
//   `portal-tree*` classes, its attributes with well-formed values, ids of
//   the form `portal-tree-<hash8>-<n>`, and one inline style,
//   `--portal-tree-min:<n>px`, on the tree's `svg`); each icon is
//   `<base>/trees/<hash>/<n>.webp`, exists, and is within the icon budget,
//   with each tree's icons within their own; every skill names an item in
//   its tree's list; and no tree folder is left that no page shows.
//
// This backs up the build-time guard, which reads Markdown source and can
// only guess what the parser will treat as code or raw HTML (SPEC §5.2).
//
//   node scripts/check-site.mjs [dist-dir]
//
// Prints counts only. Failing file paths are printed only with --verbose, for
// local debugging.

import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { linkSelectors } from '../src/lib/effect-links.mjs';
import { BASE, LINK_EFFECTS } from '../src/lib/model.mjs';

const args = process.argv.slice(2);
const verbose = args.includes('--verbose');
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.resolve(args.find((a) => !a.startsWith('--')) ?? path.join(repoRoot, 'dist'));

// Errors from the file system carry absolute paths, which contain page names.
// Report only the error code, so nothing but counts reaches public logs.
for (const event of ['uncaughtException', 'unhandledRejection']) {
	process.on(event, (err) => {
		console.error(`check-site: file system error (${err?.code ?? 'unknown'})`);
		process.exit(1);
	});
}

async function walk(dir) {
	const files = [];
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) files.push(...(await walk(full)));
		else files.push(full);
	}
	return files;
}

const files = await walk(dist).catch(() => {
	console.error('check-site: no build output found; run the build first');
	process.exit(1);
});

// Exactly one robots meta tag per page, and it must be the noindex one, so a
// second, conflicting tag can't slip through.
const robotsMetaAny = /<meta\b[^>]*\bname\s*=\s*["']?robots\b[^>]*>/gi;
const robotsMetaNoindex = /^<meta\s+name="robots"\s+content="noindex, nofollow"\s*\/?>$/i;
const sitemapLink = /<link[^>]+rel="sitemap"/i;

/** Decode the entities a page's text may use. */
function decodeEntities(text) {
	return text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (whole, dec, hex, name) => {
		if (dec) return String.fromCodePoint(Number(dec));
		if (hex) return String.fromCodePoint(parseInt(hex, 16));
		const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", lsqb: '[', lbrack: '[', rsqb: ']', rbrack: ']', nbsp: ' ' };
		return named[name.toLowerCase()] ?? whole;
	});
}

/**
 * Split HTML into tags and text, respecting quoted attribute values. A `<`
 * that doesn't start a tag (comments, `<?…?>`, `<!…>`, CDATA) comes back as
 * `{ type: 'markup' }`.
 */
function tokenize(html) {
	const tokens = [];
	const tag = /<(\/?)([A-Za-z][^\s/>]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/y;
	let i = 0;
	let text = '';
	while (i < html.length) {
		if (html[i] !== '<') {
			text += html[i];
			i += 1;
			continue;
		}
		tag.lastIndex = i;
		const match = tag.exec(html);
		if (text) tokens.push({ type: 'text', text });
		text = '';
		if (!match) {
			tokens.push({ type: 'markup' });
			i += 1;
			continue;
		}
		const attrs = [];
		for (const a of match[3].matchAll(/([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
			attrs.push([a[1].toLowerCase(), decodeEntities(a[2] ?? a[3] ?? a[4] ?? '')]);
		}
		tokens.push({ type: match[1] ? 'close' : 'open', name: match[2].toLowerCase(), attrs, raw: match[0] });
		i = tag.lastIndex;
	}
	if (text) tokens.push({ type: 'text', text });
	return tokens;
}

// Expressive Code adds its own stylesheet and module script, loaded from the
// site's _astro/ folder, next to the first code block. Those exact forms are
// allowed; any other script, style, or link tag is not.
const ownAsset = new RegExp(`^(?:<link rel="stylesheet" href="${BASE}/_astro/[\\w.-]+\\.css">|<script type="module" src="${BASE}/_astro/[\\w.-]+\\.js">)$`);
const unsafeTags = new Set(['script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'form', 'link', 'meta', 'base', 'template', 'noscript']);
const urlAttrs = new Set(['href', 'src', 'srcset', 'xlink:href', 'ping', 'action', 'formaction', 'poster', 'data', 'background', 'cite', 'longdesc', 'usemap', 'manifest']);

// Inside the Markdown content area, only what Markdown, Starlight asides and
// heading links, and Expressive Code produce is allowed.
const contentTags = new Set([
	'div', 'p', 'a', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'span', 'em', 'strong', 'del', 's', 'code', 'pre', 'blockquote',
	'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr', 'br', 'sup', 'sub', 'kbd', 'mark',
	'aside', 'svg', 'path', 'figure', 'figcaption', 'button', 'link', 'script', 'input', 'img', 'details', 'summary',
]);
const contentAttrs = new Set([
	'class', 'id', 'href', 'value', 'd', 'fill', 'fill-rule', 'clip-rule', 'viewbox', 'width', 'height', 'style',
	'data-pagefind-ignore', 'data-language', 'data-code', 'data-copied', 'rel', 'src', 'type', 'dir', 'checked', 'disabled',
	'alt', 'loading', 'decoding', 'sizes', 'srcset', 'data-astro-image', 'data-astro-image-pos', 'data-astro-image-fit',
]);
// Classes Markdown, Starlight, and Expressive Code use. Anything else, such
// as `sl-hidden`, fails; `sr-only` is allowed only inside a heading anchor.
const contentClasses = new Set([
	'sl-markdown-content', 'sl-heading-wrapper', 'level-h1', 'level-h2', 'level-h3', 'level-h4', 'level-h5', 'level-h6',
	'sl-anchor-link', 'sl-anchor-icon', 'starlight-aside', 'starlight-aside--note', 'starlight-aside--tip',
	'starlight-aside--caution', 'starlight-aside--danger', 'starlight-aside__title', 'starlight-aside__icon',
 'starlight-aside__content', 'portal-aside--collapsed', 'contains-task-list', 'task-list-item', 'session-index', 'portal-entries', 'portal-entry-where',
	'portal-cite', 'portal-references', 'portal-ref-back', 'portal-redacted', 'portal-melt-char',
	'expressive-code', 'frame', 'not-content', 'is-terminal', 'has-title', 'header', 'title', 'copy', 'feedback',
	'code', 'ec-line', 'gutter', 'ln', 'indent', 'highlight', 'mark', 'ins', 'del', 'tm',
]);
const voidTags = new Set(['br', 'hr', 'input', 'img', 'link', 'meta', 'path', 'wbr', 'col', 'area', 'source']);
// Ids in content are heading slugs; Starlight's own ids are off limits.
const contentId = /^(?!starlight__|_)[\p{Ll}\p{Lo}\p{Lm}\p{M}\p{N}_-]+$/u;
// Inline styles: Expressive Code's colour variables, Starlight's icon size,
// and table alignment. Nothing else (no `display`, no `url()`).
// Images: Astro's optimized output only, named from the compiler's hashed
// asset (SPEC §5.6). Attribute values Astro writes for responsive images.
const imageUrl = new RegExp(`^${BASE}/_astro/[0-9a-f]{32}\\.[A-Za-z0-9_-]+\\.(?:webp|avif|png|jpe?g)$`);
const imageAttrValues = {
	loading: /^(?:lazy|eager)$/,
	decoding: /^(?:async|sync|auto)$/,
	'data-astro-image': /^(?:constrained|full-width|fixed)$/,
	'data-astro-image-pos': /^[a-z -]+$/,
	'data-astro-image-fit': /^(?:cover|contain|fill|none|scale-down)$/,
	sizes: /^[\w\s(),:.-]+$/,
	width: /^\d+$/,
	height: /^\d+$/,
};

/** Problems with one <img> (or a <picture>'s <source>), wherever it is in <main>. */
function imageProblems(attrs, { isSource = false } = {}) {
	const found = [];
	const get = (name) => attrs.find(([n]) => n === name)?.[1];
	if (!isSource && get('alt') === undefined) found.push('image without alt');
	const urls = [...(isSource && get('src') === undefined ? [] : [get('src') ?? '']), ...(get('srcset') ?? '').split(',').map((part) => part.trim().split(/\s+/)[0]).filter(Boolean)];
	if (!urls.every((url) => imageUrl.test(url))) found.push('image source');
	for (const [name, value] of attrs) {
		if (imageAttrValues[name] && !imageAttrValues[name].test(value)) found.push('content attribute');
	}
	return found;
}

const allowedStyle = /^(?:(?:--\d+:#[0-9a-f]{3}(?:[0-9a-f]{3})?|--sl-icon-size:\s*[\d.]+em|text-align:\s*(?:left|right|center))\s*(?:;\s*|$))+$/i;

// Skill trees: exactly what src/integrations/skill-trees.mjs writes.
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const NUM = /^-?\d+(?:\.\d+)?$/;
const TREE_ICON_URL = new RegExp(`^${escapeRegExp(BASE)}/trees/([0-9a-f]{32})/[1-9]\\d{0,2}\\.webp$`);
const TREE_ID = /^portal-tree-[0-9a-f]{8}-[1-9]\d{0,2}$/;
const TREE_CLASS = /^portal-tree(?:__[a-z]+(?:--[a-z]+)?)?$/;
const treeAttrs = {
	figure: { class: null },
	p: { class: null },
	div: { class: null, role: /^group$/, 'aria-label': /^[^<>]+$/, tabindex: /^0$/, 'data-pagefind-ignore': /^$/ },
	svg: { class: null, viewbox: /^0 0 \d+ \d+$/, width: /^\d+$/, height: /^\d+$/, style: /^--portal-tree-min:\d+px$/ },
	path: { class: null, d: /^[MLQZ0-9 .-]+$/ },
	g: { class: null, tabindex: /^0$/, role: /^img$/, 'aria-label': /^[^<>]+$/, 'data-skill': TREE_ID },
	circle: { class: null, cx: NUM, cy: NUM, r: NUM },
	image: { class: null, href: TREE_ICON_URL, x: NUM, y: NUM, width: NUM, height: NUM },
	text: { class: null, x: NUM, y: NUM, dy: /^0\.35em$/, 'font-size': NUM, 'aria-hidden': /^true$/ },
	details: { class: null },
	summary: {},
	ul: {},
	li: { id: TREE_ID },
	strong: {},
	span: { class: null },
};
const treeIconRefs = new Set(); // every tree icon a page shows

/** Problems with one tag inside a skill tree. */
function treeTagProblems(token) {
	const found = [];
	const allowed = treeAttrs[token.name];
	if (!allowed) return ['tree markup'];
	for (const [name, value] of token.attrs) {
		if (!Object.hasOwn(allowed, name)) found.push('tree markup');
		else if (name === 'class') {
			if (!value.split(/\s+/).filter(Boolean).every((c) => TREE_CLASS.test(c))) found.push('tree markup');
		} else if (allowed[name] && !allowed[name].test(value)) found.push('tree markup');
		if (name === 'href' && token.name === 'image') treeIconRefs.add(value);
	}
	return found;
}

/** Problems in a page's rendered <main> content. */
function contentProblems(html) {
	const start = html.indexOf('<main');
	const end = html.lastIndexOf('</main>');
	if (start === -1 || end === -1) return ['no main content'];
	const found = new Set();
	let depth = 0; // depth inside the Markdown content area, 0 when outside
	let text = '';
	let ownScriptOpen = false; // an allowed script must close straight away, empty
	const stack = []; // open elements inside the content area: { name, classes, tree }
	const treeIds = new Set(); // list items in this page's trees
	const treeSkills = []; // the items its skills name
	for (const token of tokenize(html.slice(start, end))) {
		if (ownScriptOpen && !(token.type === 'close' && token.name === 'script')) found.add('unsafe tag');
		ownScriptOpen = false;
		if (token.type === 'markup') {
			found.add('raw markup');
			continue;
		}
		if (token.type === 'text') {
			text += decodeEntities(token.text);
			continue;
		}
		const inContent = depth > 0;
		if (token.name === 'div' && token.type === 'open' && (inContent || token.attrs.some(([n, v]) => n === 'class' && v.split(/\s+/).includes('sl-markdown-content')))) depth += 1;
		else if (token.name === 'div' && token.type === 'close' && depth > 0) depth -= 1;
		if (token.type === 'close') {
			const at = stack.findLastIndex((e) => e.name === token.name);
			if (at !== -1) stack.length = at;
			continue;
		}
		if (token.name === 'img' || token.name === 'source') for (const problem of imageProblems(token.attrs, { isSource: token.name === 'source' })) found.add(problem);
		const isOwnAsset = ownAsset.test(token.raw);
		if (isOwnAsset && token.name === 'script') ownScriptOpen = true;
		if (unsafeTags.has(token.name) && !isOwnAsset) found.add('unsafe tag');
		for (const [name, value] of token.attrs) {
			if (name.startsWith('on')) found.add('event handler');
			if (urlAttrs.has(name) && !(value.trim().startsWith(`${BASE}/`) || value.trim().startsWith('#'))) found.add('outside link');
			if (/url\s*\(|expression\s*\(|@import/i.test(value)) found.add('outside link');
		}
		if (inContent || depth > 0) {
			const classes = (token.attrs.find(([n]) => n === 'class')?.[1] ?? '').split(/\s+/).filter(Boolean);
			// A skill tree's markup has its own, stricter allowlist.
			const startsTree = token.name === 'figure' && classes.includes('portal-tree');
			if (startsTree || stack.some((e) => e.tree)) {
				if (startsTree && stack.some((e) => e.tree)) found.add('tree markup');
				for (const problem of treeTagProblems(token)) found.add(problem);
				const get = (name) => token.attrs.find(([n]) => n === name)?.[1];
				if (token.name === 'li' && get('id')) treeIds.add(get('id'));
				if (token.name === 'g' && get('data-skill')) treeSkills.push(get('data-skill'));
				if (!voidTags.has(token.name) && !token.raw.endsWith('/>')) stack.push({ name: token.name, classes, tree: startsTree });
				continue;
			}
			if (!contentTags.has(token.name)) found.add('content tag');
			const inAnchor = stack.some((e) => e.name === 'a' && e.classes.includes('sl-anchor-link'));
			for (const c of classes) {
				if (!(contentClasses.has(c) || (c === 'sr-only' && inAnchor))) found.add('content class');
			}
			if (token.name === 'input') {
				const ok = token.attrs.every(([n, v]) => (n === 'type' && v === 'checkbox') || n === 'checked' || n === 'disabled');
				if (!ok || !token.attrs.some(([n]) => n === 'disabled')) found.add('content attribute');
			}
			if (!voidTags.has(token.name) && !token.raw.endsWith('/>')) stack.push({ name: token.name, classes });
			// A citation mark's link carries the session's name as a tooltip.
			const citeLink = token.name === 'a' && stack.some((e) => e.name === 'sup' && e.classes.includes('portal-cite'));
			for (const [name, value] of token.attrs) {
				if (name === 'dir' && !['auto', 'ltr', 'rtl'].includes(value)) found.add('content attribute');
				if (name === 'id' && !contentId.test(value)) found.add('content attribute');
				if (name === 'type' && token.name === 'input' && value !== 'checkbox') found.add('content attribute');
				if (name.startsWith('aria-') && name !== 'aria-hidden' && name !== 'aria-label' && name !== 'aria-live') found.add('content attribute');
				else if (!name.startsWith('aria-') && !contentAttrs.has(name) && !(name === 'title' && (token.name === 'button' || citeLink))) found.add('content attribute');
				else if (name === 'style' && !allowedStyle.test(value.trim())) found.add('content style');
			}
		}
	}
	if (text.includes('[[')) found.add('raw wikilink');
	if (/\[!\s*secret/i.test(text)) found.add('secret marker');
	if (!treeSkills.every((id) => treeIds.has(id)) || treeSkills.length !== new Set(treeSkills).size) found.add('tree markup');
	return [...found];
}

// The performance budget (SPEC §6, M7), in bytes, uncompressed. At M7 the
// real site's largest page was 90 KB, with 100 KB of CSS and 120 KB of
// JavaScript (most of it Pagefind's search UI, loaded on demand). The
// sidebar grows with every page, so the HTML limit leaves room for it.
// The link preview index holds one short entry per page.
// A skill tree's icons are small (twice their drawn size, at most 220 px).
const BUDGET = { html: 250_000, image: 300_000, css: 150_000, js: 200_000, preview: 150_000, download: 10 * 1024 * 1024, treeIcon: 40_000, tree: 1_000_000 };
const TREE_FILE = /^trees\/([0-9a-f]{32})\/[1-9]\d{0,2}\.webp$/;
const treeSizes = new Map(); // tree hash → its icons' total size
const DOWNLOAD_FILE = /^[0-9a-f]{32}\/[a-z0-9]+(?:-[a-z0-9]+)*\.(?:pdf|epub)$/;
const downloadLinks = new Set();
const downloadFiles = new Set();

// Link previews: the index, and what each built page shows, to check it against.
const PREVIEW_FILE = 'link-previews.json';
const PREVIEW_FIELDS = new Set(['t', 'c', 'tone', 'd', 'p']);
const PREVIEW_TONES = new Set(['accent', 'green', 'red', 'gold', 'blue', 'purple', 'neutral']);
const pageTitles = new Map(); // page slug → its <h1> text
const pageDescriptions = new Map(); // page slug → its meta description
const pageBadges = new Map(); // page slug → its first title badge: { text, tone }
const linkedItems = new Map(); // page slug → the paragraphs of each list item, on any page, that links to it
const builtFiles = new Set(); // every file, as `${BASE}/<path>`
let previewIndex = null; // the index file's text, if there is one

// The effect stylesheet, and the effect each built page shows, to check it against.
const EFFECTS_FILE = 'effects.css';
const pageEffects = new Map(); // page slug → its effect, or null
let effectsCss = null; // the stylesheet's text, if there is one

/** The visible text of an HTML fragment, decoded, with whitespace collapsed. */
const visibleText = (fragment) => decodeEntities(fragment.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

const problems = [];
let pages = 0;
const totals = { css: 0, js: 0 };

for (const file of files) {
	const rel = path.relative(dist, file);
	const base = path.basename(file).toLowerCase();
	if (base.startsWith('sitemap') && base.endsWith('.xml')) problems.push(['sitemap file', rel]);
	if (base === 'robots.txt') problems.push(['robots.txt', rel]);
	const size = (await stat(file)).size;
	const posix = rel.split(path.sep).join('/');
	builtFiles.add(`${BASE}/${posix}`);
	if (posix === PREVIEW_FILE) {
		if (size > BUDGET.preview) problems.push(['budget: link previews', rel]);
		previewIndex = await readFile(file, 'utf8');
		continue;
	}
	if (posix === EFFECTS_FILE) {
		totals.css += size;
		effectsCss = await readFile(file, 'utf8');
		continue;
	}
	if (posix.startsWith('trees/')) {
		const match = TREE_FILE.exec(posix);
		if (!match) problems.push(['tree file', rel]);
		else {
			if (size > BUDGET.treeIcon) problems.push(['budget: tree icon', rel]);
			treeSizes.set(match[1], (treeSizes.get(match[1]) ?? 0) + size);
		}
		continue;
	}
	if (posix.startsWith('downloads/')) {
		if (!DOWNLOAD_FILE.test(posix.slice('downloads/'.length))) problems.push(['download file', rel]);
		else if (size > BUDGET.download) problems.push(['budget: download', rel]);
		downloadFiles.add(`${BASE}/${posix}`);
		continue;
	}
	if (/\.(?:webp|avif|png|jpe?g|gif)$/i.test(base) && size > BUDGET.image) problems.push(['budget: image', rel]);
	if (rel.startsWith(`_astro${path.sep}`) && base.endsWith('.css')) totals.css += size;
	if (rel.startsWith(`_astro${path.sep}`) && base.endsWith('.js')) totals.js += size;
	if (!file.endsWith('.html')) continue;
	if (size > BUDGET.html) problems.push(['budget: html', rel]);
	pages += 1;
	const html = await readFile(file, 'utf8');
	const robots = html.match(robotsMetaAny) ?? [];
	if (robots.length === 0) problems.push(['missing noindex', rel]);
	else if (robots.length > 1) problems.push(['multiple robots tags', rel]);
	else if (!robotsMetaNoindex.test(robots[0])) problems.push(['wrong robots tag', rel]);
	if (sitemapLink.test(html)) problems.push(['sitemap link', rel]);
	for (const m of html.matchAll(new RegExp(`href="(${BASE}/downloads/[^"#?]*)"`, 'g'))) downloadLinks.add(m[1]);
	for (const kind of contentProblems(html)) problems.push([kind, rel]);
	const slug = posix === 'index.html' ? '' : posix.endsWith('/index.html') ? posix.slice(0, -'/index.html'.length) : null;
	if (slug !== null) {
		const title = html.match(/<h1\b[^>]*\bid="_top"[^>]*>([\s\S]*?)<\/h1>/)?.[1];
		if (title !== undefined) pageTitles.set(slug, visibleText(title));
		const description = html.match(/<meta\s+name="description"\s+content="([^"]*)"/)?.[1];
		if (description !== undefined) pageDescriptions.set(slug, decodeEntities(description));
	}
	if (slug !== null) pageEffects.set(slug, html.match(/<div class="portal-effect portal-effect--([a-z]+)"/)?.[1] ?? null);
	if (slug !== null) {
		const badge = html.match(/<ul class="portal-badges"[^>]*>\s*<li class="portal-badge portal-badge--([a-z]+)"[^>]*>([\s\S]*?)<\/li>/);
		if (badge) pageBadges.set(slug, { tone: badge[1], text: visibleText(badge[2]) });
	}
	const start = html.indexOf('<main');
	const end = html.lastIndexOf('</main>');
	if (start !== -1 && end > start) {
		// Up to the first </li>: an item holding a nested list is read only up
		// to it, which can fail a description but never pass a wrong one.
		for (const [, item] of html.slice(start, end).matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)) {
			for (const [, href] of item.matchAll(new RegExp(`href="${BASE}/([^"#?]*?)/?"`, 'g'))) {
				if (!linkedItems.has(href)) linkedItems.set(href, []);
				for (const [, para] of item.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)) linkedItems.get(href).push(visibleText(para));
			}
		}
	}
}

/** Problems with the link preview index: `[kind, key]`. */
function previewProblems(text) {
	if (text === null) return [['link previews: missing', PREVIEW_FILE]];
	let index;
	try {
		index = JSON.parse(text);
	} catch {
		return [['link previews: unreadable', PREVIEW_FILE]];
	}
	if (!index || typeof index !== 'object' || Array.isArray(index)) return [['link previews: unreadable', PREVIEW_FILE]];
	const found = [];
	const singleLine = (value) => typeof value === 'string' && value.trim() !== '' && !/[\r\n\u0085\u2028\u2029]/.test(value);
	for (const [slug, entry] of Object.entries(index)) {
		if (slug === '' || !pageTitles.has(slug)) {
			found.push(['link previews: unknown page', slug]);
			continue;
		}
		if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
			found.push(['link previews: field', slug]);
			continue;
		}
		const fields = Object.keys(entry);
		if (!fields.every((f) => PREVIEW_FIELDS.has(f)) || !fields.every((f) => singleLine(entry[f]))) found.push(['link previews: field', slug]);
		else if ('tone' in entry !== 'c' in entry || ('tone' in entry && !PREVIEW_TONES.has(entry.tone))) found.push(['link previews: field', slug]);
		if (entry.t !== pageTitles.get(slug)) found.push(['link previews: title', slug]);
		const badge = pageBadges.get(slug);
		if ('c' in entry && !(badge && entry.c === badge.text && entry.tone === badge.tone)) found.push(['link previews: badge', slug]);
		const d = typeof entry.d === 'string' ? entry.d.replace(/\s+/g, ' ').trim() : null;
		if ('d' in entry && entry.d !== pageDescriptions.get(slug) && !(linkedItems.get(slug) ?? []).includes(d)) {
			found.push(['link previews: description', slug]);
		}
		if ('p' in entry && !(typeof entry.p === 'string' && imageUrl.test(entry.p) && builtFiles.has(entry.p))) found.push(['link previews: thumbnail', slug]);
	}
	return found;
}

/** Problems with the effect stylesheet: `[kind, detail]`. */
function effectLinkProblems(css) {
	if (css === null) return [['effect links: missing', EFFECTS_FILE]];
	const found = [];
	// It loads nothing. A backslash could spell any of these another way, and
	// nothing in the file needs one.
	if (/url\s*\(|@import|expression\s*\(|\\/i.test(css)) found.push(['effect links: unsafe', EFFECTS_FILE]);
	// Each effect's rules follow its comment; there's nothing before the first.
	const [before, ...parts] = css.split(/\/\*! effect: ([a-z]+) \*\//);
	if (before.trim() !== '') found.push(['effect links: block', EFFECTS_FILE]);
	const blocks = new Map();
	for (let i = 0; i < parts.length; i += 2) {
		if (!LINK_EFFECTS.includes(parts[i]) || blocks.has(parts[i])) found.push(['effect links: block', parts[i]]);
		blocks.set(parts[i], parts[i + 1]);
	}
	for (const [effect, block] of blocks) {
		// Every string in the file is the address of a page.
		const slugs = new Set([...block.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => (m[1] ?? m[2]).replace(/\/?#?$/, '')));
		for (const href of slugs) {
			const slug = href.startsWith(`${BASE}/`) ? href.slice(BASE.length + 1) : null;
			if (slug === null || !pageEffects.has(slug)) found.push(['effect links: unknown page', href]);
			else if (pageEffects.get(slug) !== effect) found.push(['effect links: page without the effect', href]);
		}
		// Every attribute selector is one of the forms for such a page, in full.
		const known = new Set([...pageEffects].filter(([, e]) => e === effect).flatMap(([slug]) => linkSelectors(slug)).map((selector) => selector.split(' ')[0]));
		if (![...block.matchAll(/[^\s(,]*\[[^\]]*\]/g)].every(([selector]) => known.has(selector))) found.push(['effect links: selector', effect]);
	}
	for (const [slug, effect] of pageEffects) {
		if (LINK_EFFECTS.includes(effect) && !linkSelectors(slug).every((selector) => blocks.get(effect)?.includes(selector))) found.push(['effect links: page not listed', slug]);
	}
	return found;
}

if (pages === 0) problems.push(['no HTML pages', '.']);
problems.push(...previewProblems(previewIndex));
problems.push(...effectLinkProblems(effectsCss));
for (const href of downloadLinks) if (!downloadFiles.has(href)) problems.push(['broken download link', href]);
// Skill trees: every icon a page shows exists, every tree folder is shown, and each tree's icons fit its budget.
const treesShown = new Set();
for (const href of treeIconRefs) {
	treesShown.add(TREE_ICON_URL.exec(href)?.[1]);
	if (!builtFiles.has(href)) problems.push(['broken tree icon', href]);
}
for (const [hash, size] of treeSizes) {
	if (!treesShown.has(hash)) problems.push(['tree unused', `trees/${hash}`]);
	if (size > BUDGET.tree) problems.push(['budget: tree', `trees/${hash}`]);
}
if (totals.css > BUDGET.css) problems.push(['budget: css', '_astro']);
if (totals.js > BUDGET.js) problems.push(['budget: js', '_astro']);

if (problems.length > 0) {
	const counts = {};
	for (const [kind] of problems) counts[kind] = (counts[kind] ?? 0) + 1;
	console.error(
		`check-site: FAIL (${Object.entries(counts)
			.map(([kind, n]) => `${kind}: ${n}`)
			.join(', ')})`,
	);
	if (verbose) for (const [kind, rel] of problems) console.error(`  ${kind}: ${rel}`);
	process.exit(1);
}

console.log(`check-site: pass (${pages} page(s), all noindex, no sitemap, content clean, link previews and effect links checked, within the performance budget)`);
