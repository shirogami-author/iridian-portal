// Name marks (src/integrations/shift.mjs).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markdownToHtml } from 'satteri';
import { MELT_CLASS, meltPlugin, splitLetters } from '../../src/integrations/melt.mjs';
import { REDACTED_CLASS, redactionsPlugin } from '../../src/integrations/redactions.mjs';
import { NAME_CLASS, SHIFT_CLASS, nameLetters, namePattern, shiftPlugin, splitNames } from '../../src/integrations/shift.mjs';

const SAINT = { effect: 'shifting', title: 'Ysmeine', aliases: ['the Low Saint'] };
/** As the site renders a page: smart punctuation, and the three plugins that mark text, in their order. */
const render = async (markdown, frontmatter) =>
	(await markdownToHtml(markdown, { hastPlugins: [redactionsPlugin, meltPlugin, shiftPlugin], features: { gfm: true, smartPunctuation: true }, data: { astro: { frontmatter } } })).html;
const text = (html) => html.replace(/<[^>]+>/g, '');
/** The names marked in some HTML, in order, as text. */
const names = (html) => [...html.matchAll(new RegExp(`<span class="${NAME_CLASS}">((?:<span class="${SHIFT_CLASS}">[^<]*</span>|[^<]*)*)</span>`, 'g'))].map((m) => text(m[1]));
const namesIn = async (markdown, frontmatter = SAINT) => names(await render(markdown, frontmatter));

test('on a shifting page, the title and each alias are marked, letter by letter, and spaces stay plain text', async () => {
	assert.equal(await render('Ask *the Low Saint*.', SAINT).then((h) => h.trim()), `<p>Ask <em><span class="${NAME_CLASS}">${[...'the Low Saint'].map((c) => (c === ' ' ? ' ' : `<span class="${SHIFT_CLASS}">${c}</span>`)).join('')}</span></em>.</p>`);
	const source = 'Ysmeine is a saint, and the Low Saint is Ysmeine.';
	const html = await render(source, SAINT);
	assert.deepEqual(names(html), ['Ysmeine', 'the Low Saint', 'Ysmeine']);
	assert.equal(text(html).trim(), source, 'the text is unchanged');
});

test('a name is found whole and in any case, and never inside a longer word', async () => {
	assert.deepEqual(await namesIn('YSMEINE, ysmeine; (Ysmeine) Ysmeine’s “Ysmeine”—Ysmeine-born'), ['YSMEINE', 'ysmeine', 'Ysmeine', 'Ysmeine', 'Ysmeine', 'Ysmeine']);
	assert.deepEqual(await namesIn('Ysmeines, Ysmeine2, Ysmeine_, Ysmeineé, oYsmeine, and a Low Saint'), []);
	// Accented names, whole.
	assert.deepEqual(await namesIn('Élan met Élane.', { effect: 'shifting', title: 'Élan' }), ['Élan']);
});

test('the longest name wins, and the title counts without its "The"', async () => {
	const page = { effect: 'shifting', title: 'The Low Saint', aliases: ['Low', 'the Low Saint of the Reeds'] };
	assert.deepEqual(await namesIn('The Low Saint, a Low Saint, a low tide, and the Low Saint of the Reeds.', page), ['The Low Saint', 'Low Saint', 'low', 'the Low Saint of the Reeds']);
	// Only the title: an alias is what it says. And only a leading word.
	assert.deepEqual(await namesIn('A Low Saint of theirs.', SAINT), []);
	assert.deepEqual(await namesIn('A odora vine, and Theodora.', { effect: 'shifting', title: 'Theodora' }), ['Theodora']);
});

test('a name is found across a wrapped line, and with a curled apostrophe', async () => {
	const html = await render('Leave it for the Low\nSaint.', SAINT);
	assert.deepEqual(names(html), ['the Low\nSaint']);
	assert.deepEqual(await namesIn("The Gull's Logbook, or Gull's Logbook.", { effect: 'shifting', title: "The Gull's Logbook" }), ['The Gull’s Logbook', 'Gull’s Logbook']);
});

test('a name is found however Markdown sets its punctuation, or its accents are written', async () => {
	const find = (title, source) => namesIn(source, { effect: 'shifting', title });
	assert.deepEqual(await find('Ys "the Low" Saint', 'Ask Ys "the Low" Saint.'), ['Ys “the Low” Saint']);
	assert.deepEqual(await find('Wait... What', 'Wait... What is it?'), ['Wait… What']);
	assert.deepEqual(await find('Salt--Smoke---Ash', 'Salt--Smoke---Ash.'), ['Salt–Smoke—Ash']);
	// A title may be typed the way the page shows it.
	assert.deepEqual(await find('Ys “the Low” Saint—Again…', 'Ys "the Low" Saint---Again...'), ['Ys “the Low” Saint—Again…']);
	// One hyphen or full stop is only itself.
	assert.deepEqual(await find('Salt-Smoke v.2', 'Salt–Smoke v.2, Salt-Smoke v,2, Salt-Smoke v.2'), ['Salt-Smoke v.2']);
	const [composed, apart] = ['Ysmé'.normalize('NFC'), 'Ysmé'.normalize('NFD')];
	assert.notEqual(composed, apart);
	for (const title of [composed, apart]) assert.deepEqual((await find(title, `${composed} ${apart}`)).map((n) => n.normalize('NFC')), [composed, composed]);
});

test('in a link, the text around a name stays in one box with it', async () => {
	// A download's link is a flex container (src/styles/portal.css).
	const link = async (label) => (await render(`[${label}](/x/)`, SAINT)).match(/<a href="\/x\/">(.*)<\/a>/)[1];
	assert.match(await link('Download Ysmeine now'), new RegExp(`^<span>Download <span class="${NAME_CLASS}">.*</span> now</span>$`));
	// A name alone is one box already.
	assert.match(await link('Ysmeine'), new RegExp(`^<span class="${NAME_CLASS}">`));
});

test('code, blanks, and letters already marked are left alone', async () => {
	const html = await render('`Ysmeine` ██ Ysmeine ~~Ysmeine~~\n\n~~~\nYsmeine\n~~~', SAINT);
	assert.deepEqual(names(html), ['Ysmeine', 'Ysmeine']);
	assert.match(html, /<code>Ysmeine<\/code>/);
	assert.match(html, /<pre><code>Ysmeine/);
	assert.match(html, new RegExp(`<span class="${REDACTED_CLASS}">██</span>`));
	// A page that's named by a blank doesn't mark its blanks twice.
	assert.deepEqual(await namesIn('It reads ███.', { effect: 'shifting', title: '███' }), []);
	// Letters marked by melt.mjs: no effect has both, but if one ever did, a letter would be marked once.
	const letters = { name: 'letters', text: (node, ctx) => (node.value === 'I' && ctx.parent(node)?.tagName === 'del' ? ctx.replaceNode(node, splitLetters('I')) : undefined) };
	const struck = (await markdownToHtml('~~I~~ I', { hastPlugins: [letters, shiftPlugin], features: { gfm: true }, data: { astro: { frontmatter: { effect: 'shifting', title: 'I' } } } })).html;
	assert.equal(struck.trim(), `<p><del><span class="${MELT_CLASS}">I</span></del> <span class="${NAME_CLASS}"><span class="${SHIFT_CLASS}">I</span></span></p>`);
});

test('pages without the effect are untouched', async () => {
	for (const frontmatter of [{ title: 'Ysmeine' }, { ...SAINT, effect: 'corrupted' }, { ...SAINT, effect: 'scorched' }, undefined]) {
		assert.doesNotMatch(await render('Ysmeine and the Low Saint', frontmatter), new RegExp(NAME_CLASS));
	}
});

test('a name with marks of its own is matched as it is written, and a page with no name has no pattern', () => {
	assert.deepEqual(splitNames('Who? (Ys*) Whos', namePattern({ title: 'Who?', aliases: ['(Ys*)'] })).filter((n) => n.type === 'element').length, 2);
	for (const none of [undefined, {}, { title: '  ' }, { title: 'The', aliases: 'Ysmeine' }]) {
		const pattern = namePattern(none);
		assert.equal(pattern && splitNames('Ysmeine', pattern), null);
	}
	assert.equal(splitNames('Nobody by that name.', namePattern(SAINT)), null);
	// The title's marks, as PageTitle.astro reads them.
	assert.deepEqual(nameLetters('A é').map((n) => (n.type === 'text' ? n.value : [n.properties.className, n.children[0].value])), [[[SHIFT_CLASS], 'A'], ' ', [[SHIFT_CLASS], 'é']]);
});
