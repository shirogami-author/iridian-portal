import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { root } from '../helpers.mjs';

const page = (main) =>
	`<!doctype html><html><head><meta name="robots" content="noindex, nofollow"></head><body><main><div class="sl-markdown-content">${main}</div></main></body></html>`;

/** Run check-site on one page: the content area's HTML, or `{ html }` for a whole page. */
async function run(main) {
	const dir = await mkdtemp(path.join(tmpdir(), 'check-site-'));
	await writeFile(path.join(dir, 'index.html'), typeof main === 'string' ? page(main) : main.html);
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
	const effect = (inner) => ({
		html: `<!doctype html><html><head><meta name="robots" content="noindex, nofollow"></head><body><main><div class="portal-effect portal-effect--corrupted">${inner}</div></main></body></html>`,
	});
	assert.equal(await run(effect(content)), 'pass');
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
