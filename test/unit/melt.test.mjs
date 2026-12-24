// Letter marks for struck text (src/integrations/melt.mjs).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markdownToHtml } from 'satteri';
import { MELT_CLASS, meltPlugin, splitLetters } from '../../src/integrations/melt.mjs';
import { REDACTED_CLASS, redactionsPlugin } from '../../src/integrations/redactions.mjs';

const render = async (markdown, frontmatter) =>
	(await markdownToHtml(markdown, { hastPlugins: [redactionsPlugin, meltPlugin], features: { gfm: true }, data: { astro: { frontmatter } } })).html;
const letters = (html) => [...html.matchAll(new RegExp(`<span class="${MELT_CLASS}">([^<]*)</span>`, 'g'))].map((m) => m[1]);

test('splitLetters: one span per visible character, whitespace kept as text', () => {
	assert.equal(splitLetters('  '), null);
	const parts = splitLetters('a café  b');
	assert.deepEqual(
		parts.map((p) => (p.type === 'text' ? `(${p.value})` : p.children[0].value)),
		['a', '( )', 'c', 'a', 'f', 'é', '(  )', 'b'],
	);
	assert.deepEqual(parts[0].properties, { className: [MELT_CLASS] });
	// A combining accent stays with its letter.
	assert.deepEqual(splitLetters('é').map((p) => p.children[0].value), ['é']);
});

test('on a corrupted page, struck text is split into letters; blanks, code, and other text are not', async () => {
	const html = await render('Plain text, ~~a h█le~~ and ~~*em* `co de`~~.\n\n~~~\n~~not struck~~\n~~~', { effect: 'corrupted' });
	assert.deepEqual(letters(html), ['a', 'h', 'l', 'e', 'e', 'm']);
	assert.match(html, new RegExp(`<span class="${MELT_CLASS}">h</span><span class="${REDACTED_CLASS}">█</span><span class="${MELT_CLASS}">l</span>`));
	assert.match(html, /<code>co de<\/code>/);
	assert.match(html, /<pre><code>~~not struck~~/);
	assert.match(html, /^<p>Plain text, <del>/);
	// The text itself is unchanged.
	assert.match(html.replace(/<[^>]+>/g, ''), /Plain text, a h█le and em co de\./);
});

test('scorched and waterlogged pages split struck text the same way', async () => {
	const corrupted = await render('Plain, ~~a h█le~~ and `~~co~~`.', { effect: 'corrupted' });
	for (const effect of ['scorched', 'waterlogged']) assert.equal(await render('Plain, ~~a h█le~~ and `~~co~~`.', { effect }), corrupted, effect);
	assert.deepEqual(letters(corrupted), ['a', 'h', 'l', 'e']);
});

test('pages without such an effect are untouched', async () => {
	for (const frontmatter of [{}, { effect: 'other' }, { effect: 'shifting', title: 'Struck Out' }, undefined]) {
		assert.doesNotMatch(await render('~~struck~~', frontmatter), new RegExp(MELT_CLASS));
	}
});
