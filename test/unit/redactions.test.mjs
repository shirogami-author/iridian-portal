// Redaction marks (src/integrations/redactions.mjs).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markdownToHtml } from 'satteri';
import { REDACTED_CLASS, redactionsPlugin, splitRedactions } from '../../src/integrations/redactions.mjs';

const render = async (markdown) => (await markdownToHtml(markdown, { hastPlugins: [redactionsPlugin], features: { gfm: true } })).html;
const mark = (run) => `<span class="${REDACTED_CLASS}">${run}</span>`;

test('splitRedactions: each run of █ becomes one span, text around it is kept', () => {
	assert.equal(splitRedactions('no blanks here'), null);
	const flat = (parts) => parts.map((p) => (p.type === 'text' ? p.value : `[${p.children[0].value}]`)).join('');
	assert.equal(flat(splitRedactions('██████')), '[██████]');
	assert.equal(flat(splitRedactions('the t█de turned at the n█rth ███')), 'the t[█]de turned at the n[█]rth [███]');
	// Other block characters aren't redactions.
	assert.equal(splitRedactions('▓▒░'), null);
	const span = splitRedactions('a █ b')[1];
	assert.deepEqual(span.properties, { className: [REDACTED_CLASS] });
});

test('runs are wrapped in prose, headings, quotes, links, and struck text', async () => {
	const html = await render('A ██████ name, n█rth, **b██d**, [li█k](/x), ~~st█uck~~.\n\n## Head ███\n\n> quote ███\n\n- item ██');
	assert.equal(html.split(REDACTED_CLASS).length - 1, 8);
	assert.match(html, new RegExp(`A ${mark('██████')} name, n${mark('█')}rth`));
	assert.match(html, new RegExp(`<del>st${mark('█')}uck</del>`));
	assert.match(html, new RegExp(`<h2>Head ${mark('███')}</h2>`));
	// The text itself is unchanged.
	assert.match(html.replace(/<[^>]+>/g, ''), /A ██████ name, n█rth, b██d, li█k, st█uck\./);
});

test('code is left alone', async () => {
	const html = await render('Inline `co██de` here.\n\n```\npre ███\n```\n\n    indented ███');
	assert.doesNotMatch(html, new RegExp(REDACTED_CLASS));
	assert.match(html, /<code>co██de<\/code>/);
});
