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
//   citation, redaction, struck-letter, and name marks
//   (src/integrations/citations.mjs, redactions.mjs, melt.mjs, shift.mjs) and
//   collapsed asides (collapsible.mjs) produce;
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
//   prefix could reach another page's links), except a hidden page, which is
//   never in it; it loads nothing; and it counts toward the CSS budget;
// - skill trees (docs/specs/skill-trees.md): inside a `figure.portal-tree`,
//   only the markup src/integrations/skill-trees.mjs writes (its elements,
//   `portal-tree*` classes, its attributes with well-formed values, ids of
//   the form `portal-tree-<hash8>-<n>`, and one inline style,
//   `--portal-tree-min:<n>px`, on the tree's `svg`); each icon is
//   `<base>/trees/<hash>/<n>.webp`, exists, and is within the icon budget,
//   with each tree's icons within their own; every skill names an item in
//   its tree's list; and no tree folder is left that no page shows;
// - hidden pages (docs/specs/hidden-records.md): nothing gives one's address
//   but a link in a compiled page's Markdown content (a door), and never on
//   the landing page. Every file but images and downloads is read for that:
//   pages, the search index (decompressed), the link preview index, scripts,
//   and styles. No hidden page is in the search index or shows "Mentioned
//   in"; the word index (`words.json`) exists, is well-formed, is within its
//   limit, and holds exactly the words of the built pages; and a sealed
//   record shows its seal and no "On this page", nothing left on it links to
//   a heading in it, and no run of 30 letters from it is anywhere else on its
//   page or in a file that isn't a page. See "Hidden pages" below for why no
//   record can be deployed in plain text.
//
// This backs up the build-time guard, which reads Markdown source and can
// only guess what the parser will treat as code or raw HTML (SPEC §5.2).
//
//   node scripts/check-site.mjs [dist-dir] [--sealed] [--keys <file>] [--verbose]
//
// It runs twice before a deploy: once on what Astro built, and once with
// `--sealed`, after scripts/seal.mjs. That final run also makes sure that
// every sealed record's content area is empty, and that its encrypted file
// exists, is well-formed, is within the HTML budget, and opens with the
// record's key to HTML that passes the content rules. `--keys` is the staged
// keys file, src/content/hidden.json unless given.
//
// Prints counts only. Failing file paths are printed only with --verbose, for
// local debugging.

import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { linkSelectors } from '../src/lib/effect-links.mjs';
import { NO_KEYS, isSealedRecord, isWordIndex, openRecord, wordIndex } from '../src/lib/hidden.mjs';
import { ACTS, BASE, CAMPAIGNS, CATEGORY_FOLDER, HIDDEN_FOLDER, LINK_EFFECTS, isHiddenSlug, tokenOf } from '../src/lib/model.mjs';
import { contentArea } from './lib/content-area.mjs';
import { parseKeys } from './lib/hidden-pages.mjs';

// Errors from the file system carry absolute paths, which contain page names.
// Report only the error code, so nothing but counts reaches public logs.
for (const event of ['uncaughtException', 'unhandledRejection']) {
	process.on(event, (err) => {
		const usage = err?.code?.startsWith('ERR_PARSE_ARGS');
		console.error(`check-site: ${usage ? 'usage' : 'file system'} error (${err?.code ?? 'unknown'})`);
		process.exit(1);
	});
}

// An unknown flag fails: a mistyped `--sealed` must not pass as the first run.
const { values: options, positionals } = parseArgs({
	allowPositionals: true,
	options: { sealed: { type: 'boolean' }, verbose: { type: 'boolean' }, keys: { type: 'string' } },
});
const { verbose, sealed: finalRun } = options;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.resolve(positionals[0] ?? path.join(repoRoot, 'dist'));
const keysFile = path.resolve(options.keys ?? path.join(repoRoot, 'src', 'content', 'hidden.json'));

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
	'portal-cite', 'portal-references', 'portal-ref-back', 'portal-redacted', 'portal-melt-char', 'portal-name', 'portal-shift-char',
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
// The link preview index holds one short entry per page. The word index holds
// about 110 bytes per word, and the search box tries every entry.
// A skill tree's icons are small (twice their drawn size, at most 220 px).
const BUDGET = { html: 250_000, image: 300_000, css: 150_000, js: 200_000, preview: 150_000, words: 50_000, download: 10 * 1024 * 1024, treeIcon: 40_000, tree: 1_000_000 };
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

// Hidden pages. Can a sealed record be deployed in plain text? Its page
// says it's sealed in three places: `access` in its frontmatter, `sealed` in
// the staged keys file, and the seal in its built HTML (`data-seal`).
//
// - The build guard fails unless `access` and the keys file agree, for every
//   page in docs/hidden/, and a page with `access` can't be anywhere else. So
//   from here on, the keys file says which records are sealed.
// - This check reads the same keys file, and fails unless it and the seals
//   agree, for every built page in hidden/, and on a seal anywhere else. So a
//   record whose seal didn't render fails, before the seal step and after it,
//   as does a hidden page with no entry.
// - With `--sealed`, a record that either of them calls sealed must have an
//   empty content area, and an encrypted file that its key opens. So a seal
//   step that was left out, or stopped, or missed a record, fails here.
//   (The seal step stops on the same disagreements, but nothing relies on it.)
// - A record's text outside its content area would survive the seal step. As a
//   backstop, a run of 30 letters from it, whatever markup is in between,
//   fails anywhere else on its page, or in a script, a style, or a data file.
//   What the site already shows is no leak, and must not stop a deploy: the
//   record's own title, badges, and description, and what an open page shows
//   as text (a title in the sidebar, a recap that quotes a letter), but not
//   what's in its scripts, its attributes, or the rest of its frame, or a leak
//   on every page would excuse itself. Other pages, open or hidden, aren't
//   searched at all, nor the search and link preview files made from them, and
//   a record with fewer than 30 letters can't be.
//
// What's left is a workflow without the final run, which
// test/unit/check-site.test.mjs checks for, and a ruling that never reached
// `access`, which is the sync's to catch.
const DOOR_FOLDERS = [HIDDEN_FOLDER, ...[...ACTS, ...CAMPAIGNS].map((c) => c.folder).filter(Boolean), ...Object.values(CATEGORY_FOLDER).filter((folder) => folder !== CATEGORY_FOLDER.session)];
/** True for a page whose content is compiled Markdown, where a door may be: not the landing page, a browse page, a session index, or the 404 page. */
const mayHaveDoor = (slug) => slug !== null && DOOR_FOLDERS.some((folder) => slug.startsWith(`${folder}/`));
// The seal, as scripts/seal.mjs finds it.
const SEAL = /<div\b[^>]*\bdata-seal="([^"]*)"/g;
const ON_THIS_PAGE = /<(?:mobile-)?starlight-toc\b|\bid="starlight__(?:on-this-page|mobile-toc)/;
const SCRIPTS = /<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi;
const HIDDEN_HREF = `${BASE}/${HIDDEN_FOLDER}/`;
const BINARY = /\.(?:webp|avif|png|jpe?g|gif|pdf|epub)$/i;
const WORDS_FILE = 'words.json';
const posixPath = (file) => path.relative(dist, file).split(path.sep).join('/');
/** The token in a built hidden page's path, or null. */
const builtToken = (posix) => (posix.endsWith('/index.html') ? tokenOf(posix.slice(0, -'/index.html'.length)) : null);
const hiddenTokens = new Set(files.map((file) => builtToken(posixPath(file))).filter(Boolean));
// A hidden address: any token after `hidden/`, or a built page's token alone.
const hiddenName = new RegExp([`${HIDDEN_FOLDER}/[a-z0-9]{16}(?![a-z0-9])`, ...hiddenTokens].join('|'));
const sealedPages = new Map(); // token → { rel, record: its HTML, or '' once sealed; around: the rest of its page's HTML }
const sealedFiles = new Map(); // token → { rel, text }
const headingDoors = []; // links to a heading on a hidden page: [token, rel]
const otherTexts = []; // the site's other text files, to look for a record's text in: [text, rel]
const openPages = []; // the pages that aren't hidden, without the 404 page or a stray file: [file, slug]
let wordsText = null; // the word index's text, if there is one

const keysText = await readFile(keysFile, 'utf8').catch((err) => {
	if (err.code === 'ENOENT') return null; // nothing is hidden yet
	throw err;
});
const parsedKeys = keysText === null ? NO_KEYS : parseKeys(keysText);
const keys = parsedKeys ?? NO_KEYS;
const keyed = new Map(keys.pages.map((p) => [tokenOf(p.page), p]));

// A shifting page's title is marked letter by letter, inside its words
// (src/components/PageTitle.astro).
const LETTER_MARK = /<span class="portal-shift-char">([^<]*)<\/span>/g;
/** The visible text of an HTML fragment, decoded, with whitespace collapsed. A tag is a space, unless it marks a letter. */
const visibleText = (fragment) => decodeEntities(fragment.replace(LETTER_MARK, '$1').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

/** The kinds of problem a page has with hidden pages. Collects what the checks after the loop need. */
function hiddenProblems(html, slug, rel) {
	const found = [];
	const token = tokenOf(slug);
	const area = contentArea(html);
	const outside = area ? html.slice(0, area.start) + html.slice(area.end) : html;

	// Links to hidden pages. A page's own address is in its <head>, and its token in its seal.
	let rest = mayHaveDoor(slug) ? outside : html;
	if (token) {
		const headEnd = Math.max(0, rest.indexOf('</head>'));
		const own = `"https://[^/"]+${HIDDEN_HREF}${token}/"`;
		const head = rest.slice(0, headEnd).replace(new RegExp(`<link rel="canonical" href=${own}|<meta property="og:url" content=${own}`, 'g'), '');
		rest = head + rest.slice(headEnd).replace(`data-seal="${token}"`, '');
	}
	// The site's own scripts and styles may name the folder, but never a page.
	const markup = rest.replace(SCRIPTS, '');
	if (hiddenName.test(decodeEntities(rest)) || decodeEntities(markup).includes(HIDDEN_HREF)) found.push('hidden link');
	for (const [, to] of html.matchAll(new RegExp(`${HIDDEN_HREF}([a-z0-9]{16})/?#[^"'\\s]`, 'g'))) headingDoors.push([to, rel]);

	const seals = [...html.matchAll(SEAL)].map((m) => m[1]);
	if (!token) {
		if (seals.length > 0) found.push('seal on an open page');
		return found;
	}
	if (html.includes('data-pagefind-body')) found.push('hidden page: in search');
	if (/class="[^"]*\bportal-backlinks\b/.test(html)) found.push('hidden page: mentioned in');
	const entry = keyed.get(token);
	if (!entry) found.push('hidden page: no key entry');
	else if (!entry.sealed && seals.length > 0) found.push('sealed page: no key');
	if (!entry?.sealed && seals.length === 0) return found;

	// A sealed record.
	if (seals.length !== 1 || seals[0] !== token) found.push('sealed page: no seal');
	if (!area) found.push('sealed page: no content area');
	if (ON_THIS_PAGE.test(html)) found.push('sealed page: on this page');
	// A link outside the content area to an id that isn't there names a heading in the record.
	const ids = new Set([...outside.matchAll(/\sid="([^"]*)"/g)].map((m) => decodeEntities(m[1])));
	if (![...outside.matchAll(/\shref="#([^"]+)"/g)].every(([, id]) => ids.has(decodeEntities(id)))) found.push('sealed page: heading link');
	const record = area ? html.slice(area.start, area.end) : '';
	if (finalRun && record.trim() !== '') found.push('sealed page: not sealed');
	// Its badges are shown anyway: a place's region may be on no open page.
	sealedPages.set(token, { rel, record: record.trim(), around: outside.replace(/<ul class="portal-badges"[^>]*>[\s\S]*?<\/ul>/, '') });
	return found;
}

/**
 * Problems with a file that isn't a page, an image, or a download. Pagefind's
 * files are gzip: its fragments hold each page's address and text.
 */
async function otherFileProblems(file, posix) {
	const data = await readFile(file);
	const inSearch = posix.startsWith('pagefind/');
	let text;
	if (data[0] === 0x1f && data[1] === 0x8b) {
		try {
			text = gunzipSync(data).toString('latin1');
		} catch {
			return ['unreadable file'];
		}
	} else text = data.toString('utf8');
	// If a new Pagefind writes fragments another way, this check would see nothing.
	if (posix.endsWith('.pf_fragment') && !/^pagefind_dcd\{"url":"[^"]+"/.test(text)) return ['unreadable file'];
	if (!inSearch) otherTexts.push([text, posix]);
	return hiddenName.test(text) ? [inSearch ? 'search: hidden page' : 'hidden address'] : [];
}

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
	if (posix.startsWith(`${HIDDEN_FOLDER}/`) && !base.startsWith('.') && !builtToken(posix)) problems.push(['hidden page: stray file', rel]);
	// A download is named after its page, whose token it may be.
	if (hiddenName.test(posix) && !/^(?:hidden|sealed|downloads)\//.test(posix)) problems.push(['hidden address', rel]);
	if (posix.startsWith('sealed/') && !base.startsWith('.')) {
		const token = /^sealed\/([^/]+)\.json$/.exec(posix)?.[1];
		if (size > BUDGET.html) problems.push(['budget: sealed record', rel]);
		if (token) sealedFiles.set(token, { rel, text: await readFile(file, 'utf8') });
		else problems.push(['sealed file: stray', rel]);
		continue;
	}
	if (posix === WORDS_FILE) {
		if (size > BUDGET.words) problems.push(['budget: words', rel]);
		wordsText = await readFile(file, 'utf8');
		continue;
	}
	if (posix === PREVIEW_FILE) {
		if (size > BUDGET.preview) problems.push(['budget: link previews', rel]);
		previewIndex = await readFile(file, 'utf8');
		continue;
	}
	if (posix === EFFECTS_FILE) {
		totals.css += size;
		effectsCss = await readFile(file, 'utf8');
		otherTexts.push([effectsCss, rel]);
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
	if (!file.endsWith('.html')) {
		if (!BINARY.test(base)) for (const kind of await otherFileProblems(file, posix)) problems.push([kind, rel]);
		continue;
	}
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
	for (const kind of hiddenProblems(html, slug, rel)) problems.push([kind, rel]);
	if (slug !== null && !isHiddenSlug(slug)) openPages.push([file, slug]);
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
		if (isHiddenSlug(slug) || hiddenName.test(JSON.stringify(entry))) {
			found.push(['link previews: hidden page', slug]);
			continue;
		}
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
		// A hidden page's address must not be in the file at all.
		if (isHiddenSlug(slug)) {
			if (css.includes(slug)) found.push(['effect links: hidden page', slug]);
			continue;
		}
		if (LINK_EFFECTS.includes(effect) && !linkSelectors(slug).every((selector) => blocks.get(effect)?.includes(selector))) found.push(['effect links: page not listed', slug]);
	}
	return found;
}

/**
 * Problems with the word index: `[kind, file]`. Encrypting gives the same
 * bytes every time, so the right index can be built again from the keys file:
 * one entry per word of a built page, in order, and none for a page taken down.
 */
async function wordProblems(text) {
	if (text === null) return [['words: missing', WORDS_FILE]];
	let index = null;
	try {
		index = JSON.parse(text);
	} catch {
		// Not a word index, below.
	}
	if (!isWordIndex(index)) return [['words: unreadable', WORDS_FILE]];
	const expected = await wordIndex({ ...keys, pages: keys.pages.filter((p) => hiddenTokens.has(tokenOf(p.page))) });
	const same = index.entries.join() === expected.entries.join() && (index.entries.length === 0 || (index.salt === expected.salt && index.iterations === expected.iterations));
	return same ? [] : [["words: not the keys file's", WORDS_FILE]];
}

const RUN = 30;
const SITE_ADDRESS = new RegExp(`${BASE}/[^"'\`\\s<>)]*`, 'g');
const withoutTags = (text) => text.replace(/<[^>]*>/g, '');
/** Text as its letters and digits alone, so spacing and punctuation don't matter. */
const squash = (text) => decodeEntities(text).replace(/[^\p{L}\p{N}]/gu, '');
/** Text with a script's or a data file's escapes read: `\u00e9` and `\xe9` as é, `\n` as a space, `\"` as a quote. */
const unescaped = (text) =>
	text.replace(/\\(?:u([0-9a-f]{4})|u\{([0-9a-f]{1,6})\}|x([0-9a-f]{2})|(.))/gi, (_, u, braced, x, other) =>
		other === undefined ? String.fromCodePoint(Math.min(parseInt(u ?? braced ?? x, 16), 0x10ffff)) : /[a-z0-9]/i.test(other) ? ' ' : other,
	);
/** The letters of a page's text. Its parts are kept apart, so no run crosses from the sidebar into what's after it. */
const textLetters = (html) =>
	html
		.split(/<\/?(?:nav|header|main|footer|script|style)\b[^>]*>/i)
		.map((part) => squash(withoutTags(part)))
		.join('|');
/** All the letters in a file: its text, then each piece of its markup, for attributes. A page's address can read like its title, so addresses are left out. */
function lettersIn(text) {
	const plain = unescaped(text).replace(SITE_ADDRESS, ' ');
	return `${textLetters(plain)}|${plain.split(/[<>"]/).map(squash).join('|')}`;
}
/** The letters an open page shows as text: its title, badges, description, content area, and sidebar. */
function shownLetters(html, slug) {
	const area = contentArea(html);
	const badges = /<ul class="portal-badges"[^>]*>([\s\S]*?)<\/ul>/.exec(html)?.[1] ?? '';
	const sidebar = /<nav class="sidebar\b[^>]*>([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? '';
	const content = area ? html.slice(area.start, area.end) : '';
	return [squash(pageTitles.get(slug) ?? ''), squash(pageDescriptions.get(slug) ?? ''), ...[badges, content, sidebar].map((part) => textLetters(part.replace(SCRIPTS, '<$1>')))].join('|');
}
/** Every run of `RUN` letters in `letters`, or only those also in `among`. */
function runsIn(letters, among = null) {
	const runs = new Set();
	for (let i = 0; i + RUN <= letters.length; i += 1) {
		const run = letters.slice(i, i + RUN);
		if (!among || among.has(run)) runs.add(run);
	}
	return runs;
}

/**
 * Where a sealed record's text is outside its content area: the rest of its
 * page (`around`), and the site's other files. `others` is `[letters, file]`.
 */
async function leaksOf(token, { rel, record, around }, others) {
	const slug = `${HIDDEN_FOLDER}/${token}`;
	// Cut out of both sides, so that no run crosses from one into what's next to it.
	const shown = [pageTitles.get(slug), pageDescriptions.get(slug)].map((text) => squash(text ?? '')).filter(Boolean).sort((a, b) => b.length - a.length);
	const cut = (letters) => shown.reduce((rest, text) => rest.replaceAll(text, ''), letters);
	const runs = runsIn(cut(squash(withoutTags(record))));
	const found = [[lettersIn(around), rel], ...others].map(([letters, where]) => ({ where, shared: runsIn(cut(letters), runs) })).filter(({ shared }) => shared.size > 0);
	// Rarely needed: is it only what an open page shows too?
	for (const [file, openSlug] of found.length > 0 ? openPages : []) {
		const open = runsIn(cut(shownLetters(await readFile(file, 'utf8'), openSlug)), runs);
		for (const { shared } of found) for (const run of open) shared.delete(run);
	}
	return found.filter(({ shared }) => shared.size > 0).map(({ where }) => where);
}

/** Problems with the sealed records and their files: `[kind, file]`. */
async function sealedProblems() {
	const found = [];
	for (const [token, { rel, text }] of sealedFiles) {
		if (!sealedPages.has(token)) found.push(['sealed file: stray', rel]);
		let data = null;
		try {
			data = JSON.parse(text);
		} catch {
			// Not a sealed file, below.
		}
		if (!isSealedRecord(data)) found.push(['sealed file: unreadable', rel]);
		else if (keyed.get(token)?.sealed && sealedPages.has(token)) {
			const record = await openRecord(data, keyed.get(token).keys[0]);
			if (record === null) found.push(['sealed file: wrong key', rel]);
			else {
				sealedPages.get(token).record ||= record;
				for (const kind of contentProblems(`<main><div class="sl-markdown-content">${record}</div></main>`)) found.push([kind, rel]);
			}
		}
	}
	const others = sealedPages.size > 0 ? otherTexts.map(([text, rel]) => [lettersIn(text), rel]) : [];
	for (const [token, page] of sealedPages) {
		if (!sealedFiles.has(token) && (finalRun || page.record === '')) found.push(['sealed page: no file', page.rel]);
		for (const where of await leaksOf(token, page, others)) found.push(['sealed text outside its record', where]);
	}
	for (const [token, rel] of headingDoors) if (sealedPages.has(token)) found.push(['sealed page: heading link', rel]);
	return found;
}

if (pages === 0) problems.push(['no HTML pages', '.']);
problems.push(...previewProblems(previewIndex));
problems.push(...effectLinkProblems(effectsCss));
if (!parsedKeys) problems.push(['keys file: not sound', path.basename(keysFile)]);
problems.push(...(await wordProblems(wordsText)));
problems.push(...(await sealedProblems()));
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

console.log(`check-site: pass (${pages} page(s), all noindex, no sitemap, content clean, link previews and effect links checked, ${hiddenTokens.size} hidden page(s) out of view, ${sealedPages.size} sealed record(s)${finalRun ? ' sealed' : ''}, within the performance budget)`);
