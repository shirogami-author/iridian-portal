import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { suite, test as nodeTest } from 'node:test';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { sealSite } from '../../scripts/seal.mjs';
import { effectLinksCss } from '../../src/lib/effect-links.mjs';
import { NO_KEYS, deriveKey, sealRecord, wordIndex } from '../../src/lib/hidden.mjs';
import { root } from '../helpers.mjs';

// Every case runs check-site in a process of its own, on a site in a folder of
// its own, so the tests run side by side: the suite at the end of the file.
const cases = [];
const test = (name, fn) => cases.push([name, fn]);
const exec = promisify(execFile);

const page = (main) =>
	`<!doctype html><html><head><meta name="robots" content="noindex, nofollow"></head><body><main><div class="sl-markdown-content">${main}</div></main></body></html>`;

/** Run check-site on one page: the content area's HTML, or `{ html }` for a whole page. */
const run = (main) => runSite({ 'index.html': typeof main === 'string' ? page(main) : main.html, 'link-previews.json': '{}' });

const NO_WORDS = JSON.stringify(await wordIndex(NO_KEYS));

/**
 * Run check-site on a built site: `{ 'path/in/dist': content }`. The effect
 * stylesheet and the word index are empty, as on a site with no such page,
 * unless the files give them. `keys` is the staged keys file (an object, or
 * its text), none unless given; `seal` runs the seal step first; `args` are
 * more arguments.
 */
async function runSite(given, { keys = null, seal = false, args = [] } = {}) {
	const files = { 'effects.css': '', 'words.json': NO_WORDS, ...given };
	const work = await mkdtemp(path.join(tmpdir(), 'check-site-'));
	const dir = path.join(work, 'dist');
	const keysFile = path.join(work, 'hidden.json');
	if (keys !== null) await writeFile(keysFile, typeof keys === 'string' ? keys : JSON.stringify(keys));
	for (const [rel, content] of Object.entries(files)) {
		if (content === null) continue;
		await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
		await writeFile(path.join(dir, rel), content);
	}
	try {
		if (seal) assert.deepEqual((await sealSite(dir, keys)).problems, []);
		await exec(process.execPath, [path.join(root, 'scripts', 'check-site.mjs'), dir, '--keys', keysFile, ...args]);
		return 'pass';
	} catch (err) {
		if (err.stderr === undefined) throw err;
		return String(err.stderr);
	} finally {
		await rm(work, { recursive: true });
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
	assert.equal(await runSite({ 'index.html': page('<p>x</p>'), 'items/ledger/index.html': effect(content), 'link-previews.json': '{}', 'effects.css': effectLinksCss(template, [{ slug: 'items/ledger', effect: 'corrupted' }]) }), 'pass');
	assert.equal(await run('<p>Plain <span class="portal-redacted">█</span>.</p>'), 'pass');
	assert.equal(await run('<p><del><span class="portal-melt-char">a</span> <span class="portal-melt-char">b</span></del></p>'), 'pass');
	// The effect's classes, or an inline style, inside the content area fail.
	assert.match(await run('<div class="portal-effect portal-effect--corrupted"><p>x</p></div>'), /content class/);
	assert.match(await run('<p><span class="portal-redacted portal-glitch">█</span></p>'), /content class/);
	// The name marks (src/integrations/shift.mjs) pass, and nothing like them.
	const marked = '<span class="portal-name"><span class="portal-shift-char">Y</span><span class="portal-shift-char">s</span></span>';
	assert.equal(await run(`<h2 id="ys">${marked}’s shrines</h2><p>${marked}</p>`), 'pass');
	assert.match(await run('<p><span class="portal-name portal-shifting-title">Ys</span></p>'), /content class/);
	assert.match(await run('<p><span class="portal-shift-glyph">Y</span></p>'), /content class/);
	assert.match(await run('<p><span class="portal-name" aria-hidden="true" data-name="Ys">Y</span></p>'), /content attribute/);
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

test('link previews: a shifting title, marked letter by letter, is read as its words', async () => {
	// As src/components/PageTitle.astro writes it.
	const marked = `<span class="portal-name">${[...'The Low Saint'].map((c) => (c === ' ' ? ' ' : `<span class="portal-shift-char">${c}</span>`)).join('')}</span>`;
	const shifting = (t, h1 = marked) =>
		runSite({
			...site({ 'people/the-low-saint': { t } }),
			'people/the-low-saint/index.html': titled(h1, 'The site.').replace('<h1 id="_top" data-astro-cid-x>', '<h1 id="_top" class="portal-shifting-title">'),
		});
	assert.equal(await shifting('The Low Saint'), 'pass');
	for (const wrong of ['T h e L o w S a i n t', 'TheLowSaint', 'The Low Sain']) assert.match(await shifting(wrong), /link previews: title: 1/, wrong);
	// Only the marks join letters: any other tag still parts them.
	assert.match(await shifting('The Low Saint', marked.replaceAll('portal-shift-char', 'portal-other')), /link previews: title: 1/);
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
const template = '/*! effect: corrupted */\n:is(EFFECT-LINKS) { text-shadow: 1px 0 red; }\n/*! effect: shifting */\n:is(EFFECT-LINKS) { text-shadow: 2px 0 blue; }';
const goodCss = effectLinksCss(template, [{ slug: 'items/ledger', effect: 'corrupted' }, { slug: 'items/amulet' }]);
const effectSite = (css, extra = {}) =>
	runSite({ 'index.html': page('<p>x</p>'), 'items/ledger/index.html': effectPage('corrupted'), 'items/amulet/index.html': page(`<p><a href="${LEDGER}">x</a></p>`), 'link-previews.json': '{}', 'effects.css': css, ...extra });

test('effect links: a good stylesheet passes', async () => {
	assert.equal(await effectSite(goodCss), 'pass');
});

test('effect links: a shifting page is listed in its own block; a scorched or waterlogged one in none', async () => {
	const pages = { 'people/saint/index.html': effectPage('shifting'), 'handouts/letter/index.html': effectPage('scorched'), 'items/log/index.html': effectPage('waterlogged') };
	const listed = (saint) => effectLinksCss(template, [{ slug: 'items/ledger', effect: 'corrupted' }, { slug: 'people/saint', effect: saint }, { slug: 'handouts/letter', effect: 'scorched' }, { slug: 'items/log', effect: 'waterlogged' }]);
	assert.equal(await effectSite(listed('shifting'), pages), 'pass');
	assert.match(await effectSite(goodCss, pages), /FAIL \(effect links: page not listed: 1\)/);
	assert.match(await effectSite(listed('corrupted'), pages), /effect links: page without the effect/);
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

// Hidden pages (docs/specs/hidden-records.md): a tavern with a door to an
// unlisted cellar, and a ledger with a door to a sealed letter, as the site
// builds them once every list leaves them out.
const CELLAR = 'k3v9q2m7x8p4t6wa';
const LETTER = 'x8f2c5n1r7d3h9qe';
const KDF = { salt: 'Zml4dHVyZS1zYWx0LTAwMQ', iterations: 1000 };
const cellarKey = await deriveKey('below the brass lantern', KDF);
const letterKey = await deriveKey('the tide keeps its own ledger', KDF);
const KEYS = { version: 1, ...KDF, pages: [{ page: `hidden/${CELLAR}`, sealed: false, keys: [cellarKey] }, { page: `hidden/${LETTER}`, sealed: true, keys: [letterKey] }] };
const WORDS = JSON.stringify(await wordIndex(KEYS));
const href = (token) => `/iridian-portal/hidden/${token}/`;
const door = (token, text = 'the cellar stairs') => `<a href="${href(token)}">${text}</a>`;
const LINE = 'Count the ships by their bells, not by their names.';
const RECORD = `<p>To whoever keeps the lamp,\nask at <a href="#if-the-lamp-goes-out">the end</a>.</p><h2 id="if-the-lamp-goes-out">If the Lamp Goes Out</h2><p>${LINE}</p>`;
const seal = (token) => `<div class="portal-seal" data-seal="${token}"><p>This record is sealed.</p></div>`;
const LETTER_TITLE = 'A Letter Closed with the Grey Wax of the Harbor';
/** A hidden page as Starlight writes it: its own address is in its head. */
const hiddenPage = (token, main, { before = '', after = '', title = LETTER_TITLE } = {}) =>
	`<!doctype html><html><head><title>${title}</title><link rel="canonical" href="https://example.github.io${href(token)}"/><meta property="og:url" content="https://example.github.io${href(token)}"/><meta name="description" content="A page out of the way."/><meta name="robots" content="noindex, nofollow"/></head><body><a href="#_top">Skip</a><main><h1 id="_top">${title}</h1>${before}<div class="sl-markdown-content">${main}</div>${after}</main></body></html>`;
const TAVERN = 'places/the-brass-lantern/index.html';
const LEDGER_PAGE = 'items/ledger/index.html';
const CELLAR_PAGE = `hidden/${CELLAR}/index.html`;
const LETTER_PAGE = `hidden/${LETTER}/index.html`;
const fragment = (url, content = 'Text.') => gzipSync(`pagefind_dcd${JSON.stringify({ url, content })}`);
const hiddenSite = (more = {}) => ({
	'index.html': page('<p>x</p>'),
	'404.html': page(''),
	[TAVERN]: page(`<p>A draught by ${door(CELLAR)}.</p>`),
	[LEDGER_PAGE]: page(`<p>One word: ${door(LETTER, '<span class="portal-redacted">██████</span>')}</p>`),
	[CELLAR_PAGE]: hiddenPage(CELLAR, `<p>A cellar, and ${door(LETTER, 'a letter')}.</p>`, { title: 'The Tide Cellar' }),
	[LETTER_PAGE]: hiddenPage(LETTER, RECORD, { before: seal(LETTER) }),
	'browse/items/index.html': page('<ul class="portal-entries"><li><a href="/iridian-portal/items/ledger/">x</a></li></ul>'),
	'sessions/main/index.html': page('<ol class="session-index"></ol>'),
	// The site's scripts and styles name the folder, never a page.
	'_astro/words.Ab_Cd.js': 'const to = (t) => `/iridian-portal/hidden/${t}/`; const at = /^[a-z0-9]{16}$/;',
	'_astro/site.Ab_Cd.css': "a[href^='/iridian-portal/hidden/'] { color: inherit }",
	'pagefind/fragment/en_1.pf_fragment': fragment('/places/the-brass-lantern/', 'A draught by the cellar stairs.'),
	'pagefind/index/en_1.pf_index': gzipSync('pagefind_dcd draught'),
	'link-previews.json': '{}',
	'words.json': WORDS,
	...more,
});
const FINAL = { keys: KEYS, seal: true, args: ['--sealed'] };
/** Each case fails with exactly these kinds, and names nothing. */
async function fails(more, kinds, options = { keys: KEYS }) {
	const out = await runSite(hiddenSite(more), options);
	if (kinds instanceof RegExp) return assert.match(out, kinds);
	assert.equal(out, `check-site: FAIL (${kinds})\n`);
}
const swap = (rel, from, to) => {
	const before = hiddenSite()[rel];
	assert.ok(before.includes(from), from);
	return { [rel]: before.replace(from, to) };
};

test('hidden pages: a good site passes before the seal step, after it, and in the final run', async () => {
	assert.equal(await runSite(hiddenSite(), { keys: KEYS }), 'pass');
	assert.equal(await runSite(hiddenSite(), FINAL), 'pass');
	assert.equal(await runSite(hiddenSite(), { keys: KEYS, seal: true }), 'pass');
	// Nothing hidden, with no keys file and with an empty one.
	const plain = { 'index.html': page('<p>x</p>'), 'link-previews.json': '{}' };
	assert.equal(await runSite(plain, { args: ['--sealed'] }), 'pass');
	assert.equal(await runSite(plain, { keys: { ...KEYS, pages: [] }, seal: true, args: ['--sealed'] }), 'pass');
});

test('hidden pages: a page taken down leaves its key, its door, and no word', async () => {
	const down = hiddenSite({ [LETTER_PAGE]: null, 'words.json': JSON.stringify(await wordIndex({ ...KEYS, pages: KEYS.pages.slice(0, 1) })) });
	assert.equal(await runSite(down, FINAL), 'pass');
	await fails({ [LETTER_PAGE]: null }, "words: not the keys file's: 1");
});

test('hidden link: a link to a hidden page fails anywhere but a compiled page’s content', async () => {
	const nav = (html) => html.replace('<main>', `<nav><a href="${href(CELLAR)}">x</a></nav><main>`);
	const site = hiddenSite();
	// The sidebar, on every kind of page: the landing page, a compiled page, a
	// hidden page (even its own address), and pages that aren't in a folder.
	for (const rel of ['index.html', '404.html', TAVERN, CELLAR_PAGE, 'browse/items/index.html', 'sessions/main/index.html']) await fails({ [rel]: nav(site[rel]) }, 'hidden link: 1');
	// After the content, as "Mentioned in" is.
	await fails(swap(TAVERN, '</main>', `<section><a href="${href(LETTER)}">x</a></section></main>`), 'hidden link: 1');
	// In the content of a page that isn't compiled Markdown, and of the landing page.
	for (const rel of ['index.html', '404.html', 'browse/items/index.html', 'sessions/main/index.html', 'sessions/prison-break/index.html']) await fails({ [rel]: page(`<p>${door(CELLAR)}</p>`) }, 'hidden link: 1');
	// A session page's content may have one.
	assert.equal(await runSite(hiddenSite({ 'sessions/act-1/session-1/index.html': page(`<p>${door(CELLAR)}</p>`), 'sessions/prison-break/session-1/index.html': page(`<p>${door(CELLAR)}</p>`) }), { keys: KEYS }), 'pass');
	// Its address anywhere outside, however it's written; a page that isn't built; a malformed one.
	await fails(swap(TAVERN, '</head>', `<link rel="prefetch" href="../../hidden/${CELLAR}/"></head>`), 'hidden link: 1');
	await fails(swap(TAVERN, '</head>', `<script>go("${CELLAR}")</script></head>`), 'hidden link: 1');
	await fails(swap(TAVERN, '<main>', '<a href="/iridian-portal/hidden/a7a7a7a7a7a7a7a7/">x</a><main>'), 'hidden link: 1');
	await fails(swap(TAVERN, '<main>', '<a href="/iridian-portal&#x2F;hidden/the-cellar/">x</a><main>'), 'hidden link: 1');
	// An inline script may name the folder.
	assert.equal(await runSite(hiddenSite(swap(TAVERN, '</head>', '<script>const f = "/iridian-portal/hidden/";</script></head>')), { keys: KEYS }), 'pass');
});

test('hidden link: a page’s own address is allowed in its own head alone', async () => {
	const canonical = (token) => `<link rel="canonical" href="https://example.github.io${href(token)}"/>`;
	await fails(swap(TAVERN, '</head>', `${canonical(CELLAR)}</head>`), 'hidden link: 1');
	await fails(swap(CELLAR_PAGE, '</head>', `${canonical(LETTER)}</head>`), 'hidden link: 1');
	await fails(swap(CELLAR_PAGE, '<main>', `${canonical(CELLAR)}<main>`), 'hidden link: 1');
	await fails(swap(CELLAR_PAGE, '</head>', `<link rel="alternate" href="https://example.github.io${href(CELLAR)}"/></head>`), 'hidden link: 1');
});

test('hidden pages: none is in the search index, the link previews, or the effect stylesheet', async () => {
	await fails(swap(CELLAR_PAGE, '<main>', '<main data-pagefind-body>'), 'hidden page: in search: 1');
	await fails({ 'pagefind/fragment/en_2.pf_fragment': fragment(`/hidden/${CELLAR}/`) }, 'search: hidden page: 1');
	await fails({ 'pagefind/fragment/en_2.pf_fragment': fragment('/hidden/a7a7a7a7a7a7a7a7/') }, 'search: hidden page: 1');
	// Pagefind's other files, compressed or not.
	await fails({ 'pagefind/pagefind.en_1.pf_meta': gzipSync(`pagefind_dcd ${CELLAR}`), 'pagefind/pagefind-entry.json': `{"x":"${LETTER}"}` }, 'search: hidden page: 2');
	// Fragments this check can't read would hide anything.
	await fails({ 'pagefind/fragment/en_2.pf_fragment': Buffer.from([0x1f, 0x8b, 1, 2, 3]) }, 'unreadable file: 1');
	await fails({ 'pagefind/fragment/en_2.pf_fragment': gzipSync('another format') }, 'unreadable file: 1');
	await fails({ 'link-previews.json': JSON.stringify({ [`hidden/${CELLAR}`]: { t: 'The Tide Cellar' } }) }, 'link previews: hidden page: 1');
	await fails({ 'link-previews.json': JSON.stringify({ 'items/ledger': { t: 'x', d: href(CELLAR) } }) }, 'link previews: hidden page: 1');
	assert.match(await runSite(hiddenSite({ 'effects.css': `/*! effect: corrupted */ a[href="${href(CELLAR)}"] {}` }), { keys: KEYS }), /effect links: hidden page: 1/);
	await fails(swap(CELLAR_PAGE, '</main>', '<section class="portal-backlinks"><h2>Mentioned in</h2></section></main>'), 'hidden page: mentioned in: 1');
});

test('hidden address: no other file names a hidden page', async () => {
	await fails({ '_astro/x.js': `const a = "${CELLAR}";`, '_astro/x.css': `a[href*="${LETTER}"] {}`, 'feed.xml': `<link>${href(CELLAR)}</link>`, 'data.json': '{"p":"hidden/a7a7a7a7a7a7a7a7"}', 'icon.svg': `<svg id="${CELLAR}"/>` }, 'hidden address: 5');
	await fails({ [`og/${CELLAR}.png`]: 'x' }, 'hidden address: 1');
	await fails({ 'hidden/index.html': page('<p>x</p>'), [`hidden/${CELLAR}.md`]: 'x', 'hidden/.DS_Store': 'x' }, 'hidden page: stray file: 2');
	// A download on an unlisted page is named after its token.
	assert.equal(await runSite(hiddenSite({ [`downloads/${HASH}/${CELLAR}.pdf`]: 'x' }), { keys: KEYS }), 'pass');
});

test('words: the word index exists, is sound, is within its limit, and is the keys file’s', async () => {
	const index = JSON.parse(WORDS);
	await fails({ 'words.json': null }, 'words: missing: 1');
	for (const text of ['{"v":1', '{}', JSON.stringify({ ...index, word: 'x' }), JSON.stringify({ ...index, salt: 'x' }), JSON.stringify({ ...index, iterations: 1 }), JSON.stringify({ ...index, entries: ['x'] })]) await fails({ 'words.json': text }, 'words: unreadable: 1');
	await fails({ 'words.json': WORDS + ' '.repeat(50_000) }, 'budget: words: 1');
	// A missing word, an order that says something, and another salt or count.
	for (const wrong of [{ ...index, entries: index.entries.slice(1) }, { ...index, entries: index.entries.toReversed() }, { ...index, salt: NO_KEYS.salt }, { ...index, iterations: 2000 }]) await fails({ 'words.json': JSON.stringify(wrong) }, "words: not the keys file's: 1");
});

test('hidden pages: the site must agree with the keys file, in both runs', async () => {
	const only = (n) => ({ ...KEYS, pages: [KEYS.pages[n]] });
	const words = async (keys) => ({ 'words.json': JSON.stringify(await wordIndex(keys)) });
	for (const args of [[], ['--sealed']]) {
		const plain = args.length > 0 ? ', sealed page: not sealed: 1' : '';
		const noFile = args.length > 0 ? ', sealed page: no file: 1' : '';
		// No keys file at all, and one without the page.
		await fails({ 'words.json': NO_WORDS }, `hidden page: no key entry: 2${plain}${noFile}`, { args });
		await fails(await words(only(1)), `hidden page: no key entry: 1${plain}${noFile}`, { keys: only(1), args });
		await fails({ 'words.json': NO_WORDS }, `hidden page: no key entry: 2${plain}, keys file: not sound: 1${noFile}`, { keys: '{}', args });
		// The record's seal didn't render, or is another page's; the keys file calls it unlisted.
		const unlisted = { ...KEYS, pages: KEYS.pages.map((p) => ({ ...p, sealed: false })) };
		await fails(swap(LETTER_PAGE, seal(LETTER), ''), `sealed page: no seal: 1${plain}${noFile}`, { keys: KEYS, args });
		await fails({ [LETTER_PAGE]: hiddenPage(LETTER, RECORD, { before: seal('a7a7a7a7a7a7a7a7') }) }, `sealed page: no seal: 1${plain}${noFile}`, { keys: KEYS, args });
		await fails({}, `sealed page: no key: 1${plain}${noFile}`, { keys: unlisted, args });
		await fails({ [LETTER_PAGE]: hiddenPage(LETTER, RECORD, { before: seal(LETTER), after: '<div data-seal="x"></div>' }) }, `sealed page: no seal: 1${plain}${noFile}`, { keys: KEYS, args });
	}
	// A seal on a page that isn't hidden.
	await fails(swap(TAVERN, '<main>', '<main><div class="portal-seal" data-seal="x"></div>'), 'seal on an open page: 1');
});

test('sealed records: nothing on the page gives the record away', async () => {
	const desktop = '<starlight-toc><nav><h2 id="starlight__on-this-page">On this page</h2></nav></starlight-toc>';
	const mobile = '<mobile-starlight-toc><details id="starlight__mobile-toc"></details></mobile-starlight-toc>';
	const heading = '<a href="#if-the-lamp-goes-out">x</a>';
	for (const options of [{ keys: KEYS }, FINAL]) {
		// Either one, by its element or by its ids alone.
		for (const toc of [desktop, mobile, '<starlight-toc></starlight-toc>', '<mobile-starlight-toc></mobile-starlight-toc>', '<h2 id="starlight__on-this-page">x</h2>', '<details id="starlight__mobile-toc"></details>']) await fails(swap(LETTER_PAGE, '<main>', `${toc}<main>`), 'sealed page: on this page: 1', options);
		await fails(swap(LETTER_PAGE, '<main>', `${heading}<main>`), 'sealed page: heading link: 1', options);
		// A door that names the record's heading.
		await fails(swap(LEDGER_PAGE, `${LETTER}/"`, `${LETTER}/#if-the-lamp-goes-out"`), 'sealed page: heading link: 1', options);
		// Its text: elsewhere on its page, and in a file, escaped or not.
		await fails(swap(LETTER_PAGE, '</main>', `<p>${LINE}</p></main>`), 'sealed text outside its record: 1', options);
		await fails({ 'data.json': JSON.stringify({ body: RECORD }), '_astro/x.js': `const t = "${LINE}";` }, 'sealed text outside its record: 2', options);
		await fails({ 'effects.css': `/* ${LINE} */` }, /sealed text outside its record: 1/, options);
		// Another page may quote it, and the title and description may be lines of it.
		assert.equal(await runSite(hiddenSite({ [TAVERN]: page(`<p>${LINE}</p>`) }), options), 'pass');
		assert.equal(await runSite(hiddenSite({ [LETTER_PAGE]: hiddenPage(LETTER, `<p>${LETTER_TITLE}</p>${RECORD}`, { before: seal(LETTER) }) }), options), 'pass');
	}
	// An unlisted page keeps its "On this page".
	assert.equal(await runSite(hiddenSite(swap(CELLAR_PAGE, '<main>', `${desktop}<main>`)), FINAL), 'pass');
	await fails(swap(LETTER_PAGE, 'sl-markdown-content', 'other'), 'sealed page: no content area: 1, sealed page: no file: 1');
});

test('sealed records: a leak is found through markup, short lines, and escapes', async () => {
	const kind = (n) => `sealed text outside its record: ${n}`;
	const letterPage = (record, after = '') => ({ [LETTER_PAGE]: hiddenPage(LETTER, record, { before: seal(LETTER), after }) });
	const poem = '<p>Low bell,<br>\nslow bell,<br>\nthe tide is in.<br>\nGrey wax,<br>\ngrey ships,<br>\nlet it begin.</p>';
	const marked = '<p>Ask <em>nobody</em> at <strong>the door</strong> who <a href="/iridian-portal/items/ledger/">pays</a> for <em>the last</em> of <strong>the ships</strong>.</p>';
	const accented = '<p>Le café fermé, où la mariée espère été après été.</p>';
	const escaped = (text) => text.replace(/[^\0-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
	for (const options of [{ keys: KEYS }, FINAL]) {
		for (const record of [poem, marked]) {
			const text = record.replace(/<[^>]*>/g, '');
			await fails(letterPage(record, `<section>${record}</section>`), kind(1), options);
			await fails(letterPage(record, `<div data-text="${text}"></div>`), kind(1), options);
			await fails({ ...letterPage(record), '_astro/x.js': `const t = ${JSON.stringify(record)};`, 'letter.md': text }, kind(2), options);
		}
		await fails({ ...letterPage(accented), '_astro/x.js': `const t = "${escaped(accented)}";`, '_astro/y.js': `const t = "${accented}";`, '_astro/z.js': `const t = "${accented.replaceAll('é', '\\xe9').replaceAll('è', '\\u{00e8}').replaceAll('ù', '\\xF9')}";` }, kind(3), options);
		// 30 letters in a row are a leak, and 29 aren't. A shorter record isn't compared.
		const run = 'abcdefghijklmnopqrstuvwxyz0123';
		await fails({ ...letterPage(`<p>${run}</p>`), 'x.txt': run }, kind(1), options);
		assert.equal(await runSite(hiddenSite({ ...letterPage(`<p>${run}</p>`), 'x.txt': `${run.slice(0, 29)}.` }), options), 'pass');
		assert.equal(await runSite(hiddenSite({ ...letterPage('<p>Burn this.</p>'), 'x.txt': 'Burn this.' }), options), 'pass');
	}
});

test('sealed records: what the site shows anyway is no leak', async () => {
	const LONG = 'The Drowned Observatory of Saint Corvane the Younger';
	const SLUG = 'places/the-drowned-observatory-of-saint-corvane-the-younger';
	const REGION = 'The Free Marches of Upper Saint Corvane';
	const link = `<a href="/iridian-portal/${SLUG}/">${LONG}</a>`;
	// The sidebar lists every page's title, on every page.
	const nav = (html) => html.replace('<main>', `<nav class="sidebar print:hidden"><span>${REGION}</span><ul><li>${link}</li><li><a href="/iridian-portal/items/ledger/">Below</a></li><li>${link}</li></ul><script>const scroller = 1;</script></nav><p>The end.</p><main>`);
	const withRecord = (record, options) => {
		const files = { ...hiddenSite(), [`${SLUG}/index.html`]: page('<p>A tower under water.</p>'), [LETTER_PAGE]: hiddenPage(LETTER, record, { before: seal(LETTER) }) };
		return runSite(Object.fromEntries(Object.entries(files).map(([rel, content]) => [rel, rel.endsWith('.html') ? nav(content) : content])), options);
	};
	for (const options of [{ keys: KEYS }, FINAL]) {
		for (const record of [
			`<p>Go to ${link}. Bring rope.</p>`, // the next letter is also the sidebar's next
			`<p>Go to the <em>${LONG}</em>, in ${REGION}.</p>`,
			'<p>We saw the drowned observatory of saint corvane the younger at dawn.</p>', // as its address reads
			// Its own title and description, and the words after them.
			`<h2 id="t">${LETTER_TITLE}</h2><p>The Iridian coast is cold.</p>`,
			`<p>${LETTER_TITLE}. A page out of the way. No index, no follow.</p>`,
			// The words after a title are the letters after the sidebar's last one.
			`<p>We saw ${LONG} come up, and ${LONG} there.</p>`,
			`<p>${LONG} constantly, and ${LONG} The end.</p>`,
		]) assert.equal(await withRecord(record, options), 'pass', record);
	}
	// An address in a stylesheet reads like the title, and what's next to it is no word of the record.
	assert.equal(await runSite(hiddenSite({ [LETTER_PAGE]: hiddenPage(LETTER, '<p>We saw the drowned observatory of saint corvane the younger at dawn.</p>', { before: seal(LETTER) }), '_astro/x.css': `a[href="/iridian-portal/${SLUG}/"], a[href="/iridian-portal/"] {}` }), { keys: KEYS }), 'pass');
	// Its own badges, for a region no open page is in.
	const badges = `<ul class="portal-badges" aria-label="About this page"><li class="portal-badge portal-badge--blue">${REGION}</li></ul>`;
	assert.equal(await runSite(hiddenSite({ [LETTER_PAGE]: hiddenPage(LETTER, `<p>Lost in ${REGION}.</p>`, { before: badges + seal(LETTER) }) }), { keys: KEYS }), 'pass');
	// Its title may be part of its description.
	const inTitle = hiddenPage(LETTER, `<p>${LETTER_TITLE}, and nobody at all has dared to open it in years.</p>`, { before: seal(LETTER) }).replace('A page out of the way.', `${LETTER_TITLE}, and nobody at all has dared to open it in years.`);
	assert.equal(await runSite(hiddenSite({ [LETTER_PAGE]: inTitle }), { keys: KEYS }), 'pass');
	// An open page's quote excuses only what it quotes.
	assert.equal(await runSite(hiddenSite({ [TAVERN]: page(`<p>${LINE}</p>`), 'x.txt': LINE }), { keys: KEYS }), 'pass');
	await fails({ [TAVERN]: page(`<p>${LINE}</p>`), 'x.txt': RECORD }, 'sealed text outside its record: 1');
});

test('sealed records: a leak on every page doesn’t excuse itself', async () => {
	const everywhere = (change, more = {}) => Object.fromEntries(Object.entries({ ...hiddenSite(), ...more }).map(([rel, content]) => [rel, rel.endsWith('.html') ? change(content) : content]));
	const kind = (n) => `sealed text outside its record: ${n}`;
	const inline = `<script type="application/json">${JSON.stringify({ body: RECORD })}</script>`;
	for (const options of [{ keys: KEYS }, FINAL]) {
		// A shared component that inlines it, before or in the sidebar; in an attribute; in the frame.
		await fails(everywhere((html) => html.replace('</body>', `${inline}</body>`)), kind(1), options);
		await fails(everywhere((html) => html.replace('</body>', `${inline}</body>`), { 'x.js': JSON.stringify(RECORD) }), kind(2), options);
		await fails(everywhere((html) => html.replace('<main>', `<nav class="sidebar"><ul><li>x</li></ul><script>const t = "${LINE}";</script></nav><main>`)), kind(1), options);
		await fails(everywhere((html) => html.replace('<body>', `<body data-x="${LINE}">`)), kind(1), options);
		await fails(everywhere((html) => html.replace('</body>', `<footer>${LINE}</footer></body>`)), kind(1), options);
		// The 404 page and a stray file show nothing that excuses it.
		await fails({ '404.html': page(RECORD), 'x.js': JSON.stringify(RECORD) }, kind(1), options);
		await fails({ 'raw.html': page(RECORD), ...swap(LETTER_PAGE, '</main>', `<p>${LINE}</p></main>`) }, kind(1), options);
	}
});

test('--sealed: a record left in plain text, or a file that is missing, stray, or unsound, fails', async () => {
	const args = ['--sealed'];
	const file = `sealed/${LETTER}.json`;
	const sealedPage = { [LETTER_PAGE]: hiddenPage(LETTER, '', { before: seal(LETTER) }) };
	const good = JSON.stringify(await sealRecord(RECORD, letterKey));
	const final = (more, kinds) => fails(more, kinds, { keys: KEYS, args });
	assert.equal(await runSite(hiddenSite({ ...sealedPage, [file]: good }), { keys: KEYS, args }), 'pass');
	await final({}, 'sealed page: not sealed: 1, sealed page: no file: 1');
	await final({ [file]: good }, 'sealed page: not sealed: 1');
	await final(sealedPage, 'sealed page: no file: 1');
	await fails(sealedPage, 'sealed page: no file: 1'); // an empty record, before the seal step too
	for (const bad of ['{', '{}', JSON.stringify({ v: 1, data: 'x' }), JSON.stringify({ ...JSON.parse(good), key: 'x' })]) await final({ ...sealedPage, [file]: bad }, 'sealed file: unreadable: 1');
	await final({ ...sealedPage, [file]: JSON.stringify(await sealRecord(RECORD, cellarKey)) }, 'sealed file: wrong key: 1');
	await final({ ...sealedPage, [file]: JSON.stringify(await sealRecord('<p onclick="x">x</p>', letterKey)) }, 'event handler: 1, content attribute: 1');
	await final({ ...sealedPage, [file]: JSON.stringify(await sealRecord('<p>x</p>'.repeat(25_000), letterKey)) }, 'budget: sealed record: 1');
	// Files that belong to no sealed record: a page that isn't built, an unlisted one, and another name.
	await final({ ...sealedPage, [file]: good, 'sealed/a7a7a7a7a7a7a7a7.json': good, [`sealed/${CELLAR}.json`]: good, 'sealed/notes.txt': 'x' }, 'sealed file: stray: 3');
});

test('a mistyped flag fails', async () => {
	assert.match(await runSite(hiddenSite(), { keys: KEYS, args: ['--seal'] }), /^check-site: usage error \(ERR_PARSE_ARGS_UNKNOWN_OPTION\)\n$/);
});

test('the workflows check, seal, and check again before anything is uploaded or tested', async () => {
	for (const [file, steps] of [
		['deploy.yml', ['node scripts/check-site.mjs dist', 'node scripts/seal.mjs dist', 'node scripts/check-site.mjs dist --sealed', 'actions/upload-pages-artifact']],
		['ci.yml', ['npm run check:site', 'npm run seal', 'npm run check:site -- --sealed', 'npm run test:site']],
	]) {
		const text = await readFile(path.join(root, '.github', 'workflows', file), 'utf8');
		// The two new steps have a name and a command, and nothing that could skip them or let them fail.
		for (const [name, command] of [['Seal records', steps[1]], ['Check sealed records', steps[2]]]) assert.ok(text.includes(`\n      - name: ${name}\n        run: ${command}\n\n`), `${file}: ${name}`);
		const runs = [...text.matchAll(/^\s+(?:run|uses): ([^@\n]+)/gm)].map((m) => m[1].trim());
		assert.deepEqual(runs.slice(runs.indexOf(steps[0])).slice(0, steps.length), steps, file);
	}
});

suite('check-site', { concurrency: 8 }, () => {
	for (const [name, fn] of cases) nodeTest(name, fn);
});
