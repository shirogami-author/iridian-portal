import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { effectLinksCss } from '../../src/lib/effect-links.mjs';
import { root } from '../helpers.mjs';

const page = (main) =>
	`<!doctype html><html><head><meta name="robots" content="noindex, nofollow"></head><body><main><div class="sl-markdown-content">${main}</div></main></body></html>`;

/** Run check-site on one page: the content area's HTML, or `{ html }` for a whole page. */
const run = (main) => runSite({ 'index.html': typeof main === 'string' ? page(main) : main.html, 'link-previews.json': '{}' });

/**
 * Run check-site on a built site: `{ 'path/in/dist': content }`. The effect
 * stylesheet is empty, as on a site with no such page, unless the files give one.
 */
async function runSite(given) {
	const files = { 'effects.css': '', ...given };
	const dir = await mkdtemp(path.join(tmpdir(), 'check-site-'));
	for (const [rel, content] of Object.entries(files)) {
		if (content === null) continue;
		await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
		await writeFile(path.join(dir, rel), content);
	}
	try {
		execFileSync(process.execPath, [path.join(root, 'scripts', 'check-site.mjs'), dir], { stdio: 'pipe' });
		return 'pass';
	} catch (err) {
		return String(err.stderr);
	} finally {
		await rm(dir, { recursive: true });
	}
}

const HASH = '0123456789abcdef'.repeat(2);

test('rendered content passes when clean', async () => {
	assert.equal(await run('<p>A <a href="/iridian-portal/people/a/">link</a> and <a href="#x">anchor</a>.</p>'), 'pass');
	assert.equal(await run('<p><code dir="auto">x</code></p><ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" disabled checked> done</li></ul>'), 'pass');
	assert.equal(await run('<div class="sl-heading-wrapper level-h2"><h2 id="early-life">Early Life</h2><a class="sl-anchor-link" href="#early-life"><span aria-hidden="true" class="sl-anchor-icon"><svg width="16" height="16" viewBox="0 0 24 24"><path fill="currentcolor" d="M1 1"/></svg></span><span class="sr-only">Section titled “Early Life”</span></a></div>'), 'pass');
	assert.equal(await run('<table><tr><td style="text-align:center">x</td></tr></table><span style="--0:#d6deeb;--1:#403f53">c</span>'), 'pass');
	// A session citation mark and its reference (src/integrations/citations.mjs).
	assert.equal(
		await run(
			'<p>Text<sup id="cite-ref-1-1" class="portal-cite" data-pagefind-ignore=""><a href="#cite-note-1" title="Session 3">[1]</a></sup>.</p><h2 data-pagefind-ignore="" id="references">References</h2><ol class="portal-references" data-pagefind-ignore=""><li id="cite-note-1"><span class="portal-ref-back"><a href="#cite-ref-1-1" aria-label="Back to the text">↑</a></span> <a href="/iridian-portal/sessions/act-1/session-3/">Session 3</a></li></ol>',
		),
		'pass',
	);
	assert.equal(await run('<link rel="stylesheet" href="/iridian-portal/_astro/ec.w36nc.css"><script type="module" src="/iridian-portal/_astro/ec.0vx5m.js"></script><figure>code</figure>'), 'pass');
	// An optimized image, as Astro writes it for a compiled Markdown image.
	assert.equal(
		await run(
			`<p><img alt="Harrowgate" loading="lazy" decoding="async" sizes="(min-width: 800px) 800px, 100vw" data-astro-image="constrained" data-astro-image-pos="center" width="800" height="500" src="/iridian-portal/_astro/${HASH}.urng1XiC_1aWjiL.webp" srcset="/iridian-portal/_astro/${HASH}.urng1XiC_Z1yvPi9.webp 640w, /iridian-portal/_astro/${HASH}.urng1XiC_1aWjiL.webp 800w"></p>`,
		),
		'pass',
	);
});

test('page effects: the wrapper sits outside the content area, and only the redaction class is inside', async () => {
	// The wrapper (src/components/MarkdownContent.astro) and the redaction
	// marks (src/integrations/redactions.mjs), as the site renders them.
	const content = '<div class="sl-markdown-content"><p>A <span class="portal-redacted">███</span> name and <del>a struck phrase</del>.</p></div>';
	const effect = (inner) => `<!doctype html><html><head><meta name="robots" content="noindex, nofollow"></head><body><main><div class="portal-effect portal-effect--corrupted">${inner}</div></main></body></html>`;
	assert.equal(await runSite({ 'index.html': page('<p>x</p>'), 'items/ledger/index.html': effect(content), 'link-previews.json': '{}', 'effects.css': effectLinksCss('/*! effect: corrupted */ :is(EFFECT-LINKS) {}', [{ slug: 'items/ledger', effect: 'corrupted' }]) }), 'pass');
	assert.equal(await run('<p>Plain <span class="portal-redacted">█</span>.</p>'), 'pass');
	assert.equal(await run('<p><del><span class="portal-melt-char">a</span> <span class="portal-melt-char">b</span></del></p>'), 'pass');
	// The effect's classes, or an inline style, inside the content area fail.
	assert.match(await run('<div class="portal-effect portal-effect--corrupted"><p>x</p></div>'), /content class/);
	assert.match(await run('<p><span class="portal-redacted portal-glitch">█</span></p>'), /content class/);
	assert.match(await run('<p><del style="filter:blur(1px)">x</del></p>'), /content style/);
});

test('rendered content fails on comments, scripts, handlers, outside links, and leftovers', async () => {
	for (const [main, kind] of [
		['<!-- hidden -->', 'raw markup'],
		['<script>alert(1)</script>', 'unsafe tag'],
		['<script type="module" src="/iridian-portal/_astro/ec.js">alert(1)</script>', 'unsafe tag'],
		['<script type="module" src="https://example.com/x.js"></script>', 'unsafe tag'],
		['<link rel="stylesheet" href="https://example.com/x.css">', 'unsafe tag'],
		['<span onclick="x">a</span>', 'event handler'],
		['<a href="https://example.com/">x</a>', 'outside link'],
		['<a href="javascript:alert(1)">x</a>', 'outside link'],
		['<p>&#91;&#91;Hidden Name]]</p>', 'raw wikilink'],
		['<p>[!SECRET] x</p>', 'secret marker'],
		['<img/onerror=alert(1) src=/iridian-portal/x>', 'event handler'],
		['<img alt=">" onerror=alert(7) src=/iridian-portal/x>', 'event handler'],
		['<span style="display:none">X</span>', 'content style'],
		['<span hidden>X</span>', 'content attribute'],
		['<a href="/iridian-portal/" ping="https://example.com/p">X</a>', 'outside link'],
		['<svg><use xlink:href="https://example.com/s.svg#a"/></svg>', 'outside link'],
		['<p>Para <?X hidden?> end.</p>', 'raw markup'],
		['<p>Para <!X hidden> end.</p>', 'raw markup'],
		['<p>Text <![CDATA[X]]> end.</p>', 'raw markup'],
		['<p><a href="/iridian-portal/a/" title="tip">x</a></p>', 'content attribute'],
		['<p><sup><a href="#n" title="tip">1</a></sup></p>', 'content attribute'],
		['<p><sup class="portal-cite" title="tip"><a href="#n">1</a></sup></p>', 'content attribute'],
		['<p><sup class="portal-cite"><a href="#n">1</a></sup><a href="/iridian-portal/a/" title="tip">x</a></p>', 'content attribute'],
		['<img src="/iridian-portal/x.png">', 'image source'],
		[`<img src="/iridian-portal/_astro/${HASH}.Ab_Cd.webp">`, 'image without alt'],
		['<img alt="" src="/iridian-portal/_astro/harbor-map.Ab_Cd.webp">', 'image source'],
		[`<img alt="" src="/iridian-portal/_astro/${HASH}.Ab_Cd.webp" srcset="/iridian-portal/_astro/${HASH}.Ab_Cd.webp 1x, /iridian-portal/_astro/harbor-map.Ab_Ef.webp 2x">`, 'image source'],
		[`<img alt="" src="/iridian-portal/_astro/${HASH}.Ab_Cd.webp" loading="later">`, 'content attribute'],
		['<source srcset="/iridian-portal/_astro/harbor-map.Ab_Cd.webp 1x">', 'image source'],
		['<table><tr><td><span class="sr-only">X</span></td></tr></table>', 'content class'],
		['<span class="sl-hidden">X</span>', 'content class'],
		['<input type="text" disabled>', 'content attribute'],
		['<input type="checkbox">', 'content attribute'],
		['<code dir="x">c</code>', 'content attribute'],
		['<h2 id="starlight__sidebar">x</h2>', 'content attribute'],
	]) {
		const out = await run(main);
		assert.match(out, new RegExp(`FAIL \\(.*${kind}: 1`), `${kind}: ${out}`);
		assert.doesNotMatch(out, /index\.html/, 'no file names without --verbose');
	}
});

// Link previews (docs/specs/link-previews.md): a small built site with a
// landing page, a person with a portrait thumbnail, a session, and the
// session index that shows its summary.
const titled = (title, description, main = '<p>x</p>', badges = []) =>
	`<!doctype html><html><head><meta name="robots" content="noindex, nofollow"><meta name="description" content="${description}"></head><body><main><h1 id="_top" data-astro-cid-x>${title}</h1>${
		badges.length ? `<div class="portal-title-meta"><ul class="portal-badges" aria-label="About this page">${badges.map(([tone, text]) => `<li class="portal-badge portal-badge--${tone}">${text}</li>`).join('')}</ul></div>` : ''
	}<div class="sl-markdown-content">${main}</div></main></body></html>`;
const THUMB = `/iridian-portal/_astro/${HASH}.Ab_Cd.webp`;
const goodIndex = {
	'people/orla-venn': { t: 'Orla Venn', c: 'Ally', tone: 'green', d: 'A sea captain who lent the company a boat.', p: THUMB },
	'sessions/act-1/session-3': { t: "Session 3: Gull's Wager", c: 'The Dueling Fates', tone: 'accent', d: 'A riot and a ketch.' },
};
const site = (index) => ({
	'index.html': titled('Home', 'The site.'),
	'people/orla-venn/index.html': titled('Orla Venn', 'A sea captain who lent the company a boat.', '<p>Not a riot and a ketch.</p>', [['green', 'Ally']]),
	'sessions/act-1/session-3/index.html': titled('Session 3: Gull&#39;s Wager', 'The site.', '<p>x</p>', [['accent', 'The Dueling Fates'], ['neutral', 'Act 1']]),
	'sessions/main/index.html': titled('The Dueling Fates', 'The site.', '<ol class="session-index"><li value="3"><a href="/iridian-portal/sessions/act-1/session-3/">Session 3</a><p>A riot and a ketch.</p></li><li value="4"><a href="/iridian-portal/sessions/act-1/session-4/">Session 4</a><p>Secretly owns the harbor.</p></li></ol>'),
	[`_astro/${HASH}.Ab_Cd.webp`]: 'webp',
	...(index === undefined ? {} : { 'link-previews.json': typeof index === 'string' ? index : JSON.stringify(index) }),
});

test('link previews: a good index passes', async () => {
	assert.equal(await runSite(site(goodIndex)), 'pass');
	assert.equal(await runSite(site({})), 'pass');
	// Fields with no value are left out; only the title is required.
	assert.equal(await runSite(site({ 'people/orla-venn': { t: 'Orla Venn' } })), 'pass');
});

test('link previews: a bad index fails, by kind, with no slugs in the output', async () => {
	const orla = goodIndex['people/orla-venn'];
	for (const [index, kind] of [
		[undefined, 'link previews: missing'],
		['{"people/orla-venn":', 'link previews: unreadable'],
		['[]', 'link previews: unreadable'],
		[{ ...goodIndex, 'people/orla-venn': { ...orla, secret: 'x' } }, 'link previews: field'],
		[{ 'people/orla-venn': { ...orla, d: 'Two\nlines' } }, 'link previews: field'],
		[{ 'people/orla-venn': { ...orla, tone: 'magenta' } }, 'link previews: field'],
		[{ 'people/orla-venn': { ...orla, d: 7 } }, 'link previews: field'],
		[{ 'people/orla-venn': 'Orla Venn' }, 'link previews: field'],
		[{ ...goodIndex, 'people/maelis-corrow': { t: 'Maelis Corrow' } }, 'link previews: unknown page'],
		[{ '': { t: 'Home' } }, 'link previews: unknown page'],
		[{ index: { t: 'Home' } }, 'link previews: unknown page'],
		[{ 'people/orla-venn': { ...orla, t: 'Orla Corrow' } }, 'link previews: title'],
		// A description must be the page's own, or in a list item linking to that page.
		[{ 'people/orla-venn': { ...orla, d: 'Secretly owns the harbor.' } }, 'link previews: description'],
		[{ 'people/orla-venn': { ...orla, d: 'A riot and a ketch.' } }, 'link previews: description'],
		[{ 'sessions/act-1/session-3': { ...goodIndex['sessions/act-1/session-3'], d: 'Secretly owns the harbor.' } }, 'link previews: description'],
		[{ 'sessions/act-1/session-3': { ...goodIndex['sessions/act-1/session-3'], d: 'a' } }, 'link previews: description'],
		// The badge must be the page's first badge, text and tone.
		[{ 'people/orla-venn': { ...orla, c: 'Foe', tone: 'red' } }, 'link previews: badge'],
		[{ 'people/orla-venn': { ...orla, tone: 'red' } }, 'link previews: badge'],
		[{ 'sessions/act-1/session-3': { ...goodIndex['sessions/act-1/session-3'], c: 'Act 1', tone: 'neutral' } }, 'link previews: badge'],
		[{ 'people/orla-venn': { ...orla, p: `/iridian-portal/_astro/${'f'.repeat(32)}.Ab_Cd.webp` } }, 'link previews: thumbnail'],
		[{ 'people/orla-venn': { ...orla, p: '/iridian-portal/_astro/orla-portrait.Ab_Cd.webp' } }, 'link previews: thumbnail'],
		[{ 'people/orla-venn': { ...orla, p: 'https://example.com/orla.webp' } }, 'link previews: thumbnail'],
	]) {
		const out = await runSite(site(index));
		assert.match(out, new RegExp(`FAIL \\(.*${kind}: 1`), `${kind}: ${out}`);
		assert.doesNotMatch(out, /orla|maelis|session-3/i, 'no slugs without --verbose');
	}
});

test('link previews: an index over its budget fails', async () => {
	const big = JSON.stringify(goodIndex).replace('{', `{${' '.repeat(150_001)}`);
	assert.match(await runSite(site(big)), /FAIL \(.*budget: link previews: 1/);
});

// The effect stylesheet (docs/specs/effects-that-spread.md): a corrupted
// ledger, and a plain amulet that links to it.
const effectPage = (effect) => page('<p>x</p>').replace('<div class="sl-markdown-content">', `<div class="portal-effect portal-effect--${effect}"><div class="sl-markdown-content">`).replace('</main>', '</div></main>');
const LEDGER = '/iridian-portal/items/ledger/';
const template = '/*! effect: corrupted */\n:is(EFFECT-LINKS) { text-shadow: 1px 0 red; }';
const goodCss = effectLinksCss(template, [{ slug: 'items/ledger', effect: 'corrupted' }, { slug: 'items/amulet' }]);
const effectSite = (css, extra = {}) =>
	runSite({ 'index.html': page('<p>x</p>'), 'items/ledger/index.html': effectPage('corrupted'), 'items/amulet/index.html': page(`<p><a href="${LEDGER}">x</a></p>`), 'link-previews.json': '{}', 'effects.css': css, ...extra });

test('effect links: a good stylesheet passes', async () => {
	assert.equal(await effectSite(goodCss), 'pass');
});

test('effect links: a bad stylesheet fails, by kind, with no slugs in the output', async () => {
	for (const [css, kind] of [
		[null, 'effect links: missing'],
		// A page that isn't built, and one without the effect.
		[goodCss.replace(':is(', ':is(a[href="/iridian-portal/items/tide-almanac/"], '), 'effect links: unknown page'],
		[goodCss.replace(':is(', ":is(a[href='https://example.com/'], "), 'effect links: unknown page'],
		[goodCss.replace(':is(', ':is(a[href="/iridian-portal/items/amulet/#top"], '), 'effect links: unknown page'],
		[goodCss.replace(':is(', ':is(a[href="/iridian-portal/items/amulet/"], '), 'effect links: page without the effect'],
		// A selector that isn't a form a link to the page takes: every link, a
		// prefix that reaches other pages, or an unquoted one.
		[goodCss.replace(':is(', ':is(a[href], '), 'effect links: selector'],
		[goodCss.replace(':is(', `:is(a[href^="${LEDGER.slice(0, -1)}"], `), 'effect links: selector'],
		[goodCss.replace(':is(', ':is(a[href*=amulet], '), 'effect links: selector'],
		// A corrupted page that's missing, or missing a form.
		['', 'effect links: page not listed'],
		[goodCss.replace(`a[href^="${LEDGER}#"], `, ''), 'effect links: page not listed'],
		// Anything that loads, however it's spelled.
		[`${goodCss}a { background: url(/iridian-portal/x.png); }`, 'effect links: unsafe'],
		[`${goodCss}a { background: u\\72l(/iridian-portal/x.png); }`, 'effect links: unsafe'],
		[`${goodCss}@import "${LEDGER}";`, 'effect links: unsafe'],
		[`${goodCss}a { width: expression(1); }`, 'effect links: unsafe'],
		// Rules outside a block, an effect with no link look, and a block twice.
		[`a { color: red; }\n${goodCss}`, 'effect links: block'],
		[`${goodCss}/*! effect: scorched */ a { color: red; }`, 'effect links: block'],
		[`${goodCss}${goodCss}`, 'effect links: block'],
	]) {
		const out = await effectSite(css);
		// A page that shouldn't be listed is also a selector that shouldn't be there.
		const also = /page without|unknown page/.test(kind) ? ', effect links: selector: 1' : '';
		assert.match(out, new RegExp(`FAIL \\(${kind}: 1${also}\\)`), `${kind}: ${out}`);
		assert.doesNotMatch(out, /ledger|amulet|almanac/i, 'no slugs without --verbose');
	}
});

test('effect links: the stylesheet counts toward the CSS budget', async () => {
	const astro = { [`_astro/site.Ab_Cd.css`]: ' '.repeat(149_000) };
	assert.equal(await effectSite(goodCss, astro), 'pass');
	assert.match(await effectSite(goodCss + ' '.repeat(1_000), astro), /FAIL \(budget: css: 1\)/);
});

// Skill trees (docs/specs/skill-trees.md): the markup the plugin writes.
const TREE = 'ab12cd34'.repeat(4);
const treeHtml = ({ icon = `/iridian-portal/trees/${TREE}/1.webp`, extraClass = '', style = '--portal-tree-min:326px', skill = `portal-tree-${TREE.slice(0, 8)}-1` } = {}) =>
	`<figure class="portal-tree"><p class="portal-tree__totals">Ember 1 · 1 of 1 skill taken</p><div class="portal-tree__frame" role="group" aria-label="Skill tree" tabindex="0" data-pagefind-ignore=""><svg class="portal-tree__svg${extraClass}" viewBox="0 0 408 758" width="408" height="758" style="${style}"><path class="portal-tree__link portal-tree__link--lit" d="M109.5 132.7L71.5 215.8"/><path class="portal-tree__arrow portal-tree__arrow--lit" d="M68.1 223.1L67.4 213.9L75.6 217.7Z"/><g class="portal-tree__skill portal-tree__skill--taken" tabindex="0" role="img" aria-label="Kindle, taken" data-skill="${skill}"><circle class="portal-tree__focus" cx="79" cy="79" r="62"/><circle class="portal-tree__glow" cx="79" cy="79" r="57"/><image class="portal-tree__icon" href="${icon}" x="24" y="24" width="110" height="110"/><circle class="portal-tree__ring" cx="79" cy="79" r="55"/></g><g class="portal-tree__skill portal-tree__skill--available" tabindex="0" role="img" aria-label="Spark, available" data-skill="portal-tree-${TREE.slice(0, 8)}-2"><circle class="portal-tree__face" cx="200" cy="79" r="30"/><text class="portal-tree__monogram" x="200" y="79" dy="0.35em" font-size="21.6">S</text><circle class="portal-tree__ring" cx="200" cy="79" r="30"/></g></svg></div><details class="portal-tree__list"><summary>Every skill, as a list</summary><ul><li id="portal-tree-${TREE.slice(0, 8)}-1"><strong>Kindle</strong> <span class="portal-tree__state">Taken</span> <span class="portal-tree__values">Ember 1</span><p>A lantern.</p></li><li id="portal-tree-${TREE.slice(0, 8)}-2"><strong>Spark</strong> <span class="portal-tree__state">Available</span></li></ul></details></figure>`;
const treeSite = (main, files = { [`trees/${TREE}/1.webp`]: 'x' }) => runSite({ 'index.html': page(main), 'link-previews.json': '{}', ...files });

test('skill trees: the plugin’s markup passes, with its icons', async () => {
	assert.equal(await treeSite(treeHtml()), 'pass');
});

test('skill trees: markup outside the allowlist, a broken or stray icon, and icons over budget fail', async () => {
	assert.match(await treeSite(treeHtml({ extraClass: ' sl-hidden' })), /tree markup/);
	assert.match(await treeSite(treeHtml({ style: 'display:none' })), /tree markup/);
	assert.match(await treeSite(treeHtml({ skill: `portal-tree-${TREE.slice(0, 8)}-9` })), /tree markup/);
	assert.match(await treeSite(treeHtml().replace('<p>A lantern.</p>', '<p onclick="x">A lantern.</p>')), /event handler/);
	assert.match(await treeSite(treeHtml().replace('<strong>Kindle</strong>', '<a href="/iridian-portal/x/">Kindle</a>')), /tree markup/);
	assert.match(await treeSite(treeHtml().replace('<p>A lantern.</p>', '<img alt="" src="/iridian-portal/_astro/x.webp">')), /tree markup/);
	assert.match(await treeSite(treeHtml({ icon: '/iridian-portal/_astro/Original Name.png' })), /tree markup/);
	assert.match(await treeSite(treeHtml({ icon: 'https://example.com/1.webp' })), /outside link/);
	assert.match(await treeSite(treeHtml(), {}), /broken tree icon/);
	assert.match(await treeSite(treeHtml(), { [`trees/${TREE}/1.webp`]: 'x', [`trees/${'f'.repeat(32)}/1.webp`]: 'x' }), /tree unused/);
	assert.match(await treeSite(treeHtml(), { [`trees/${TREE}/1.webp`]: 'x', [`trees/${TREE}/Original.png`]: 'x' }), /tree file/);
	assert.match(await treeSite(treeHtml(), { [`trees/${TREE}/1.webp`]: 'x'.repeat(40_001) }), /budget: tree icon/);
	const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`trees/${TREE}/${i + 1}.webp`, 'x'.repeat(39_000)]));
	assert.match(await treeSite(treeHtml(), many), /budget: tree[^ ]/);
	// The tree's style is allowed only inside a tree.
	assert.match(await run('<p><span style="--portal-tree-min:326px">x</span></p>'), /content style/);
});
