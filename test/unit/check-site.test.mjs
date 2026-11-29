import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { root } from '../helpers.mjs';

const page = (main) =>
	`<!doctype html><html><head><meta name="robots" content="noindex, nofollow"></head><body><main><div class="sl-markdown-content">${main}</div></main></body></html>`;

async function run(main) {
	const dir = await mkdtemp(path.join(tmpdir(), 'check-site-'));
	await writeFile(path.join(dir, 'index.html'), page(main));
	try {
		execFileSync(process.execPath, [path.join(root, 'scripts', 'check-site.mjs'), dir], { stdio: 'pipe' });
		return 'pass';
	} catch (err) {
		return String(err.stderr);
	} finally {
		await rm(dir, { recursive: true });
	}
}

test('rendered content passes when clean', async () => {
	assert.equal(await run('<p>A <a href="/iridian-portal/people/a/">link</a> and <a href="#x">anchor</a>.</p>'), 'pass');
	assert.equal(await run('<p><code dir="auto">x</code></p><ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" disabled checked> done</li></ul>'), 'pass');
	assert.equal(await run('<div class="sl-heading-wrapper level-h2"><h2 id="early-life">Early Life</h2><a class="sl-anchor-link" href="#early-life"><span aria-hidden="true" class="sl-anchor-icon"><svg width="16" height="16" viewBox="0 0 24 24"><path fill="currentcolor" d="M1 1"/></svg></span><span class="sr-only">Section titled “Early Life”</span></a></div>'), 'pass');
	assert.equal(await run('<table><tr><td style="text-align:center">x</td></tr></table><span style="--0:#d6deeb;--1:#403f53">c</span>'), 'pass');
	assert.equal(await run('<link rel="stylesheet" href="/iridian-portal/_astro/ec.w36nc.css"><script type="module" src="/iridian-portal/_astro/ec.0vx5m.js"></script><figure>code</figure>'), 'pass');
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
		['<img src="/iridian-portal/x.png">', 'content tag'],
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
