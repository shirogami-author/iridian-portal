// Effects that spread (docs/specs/effects-that-spread.md): the stylesheet
// built from its template, and the tab title's decay.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { effectLinksCss, linkSelectors } from '../../src/lib/effect-links.mjs';
import { GLYPHS, decay, slip, watchTab } from '../../src/scripts/tab-decay.js';
import { root } from '../helpers.mjs';

const template = readFileSync(path.join(root, 'src', 'styles', 'effect-links.css'), 'utf8');
const portalCss = readFileSync(path.join(root, 'src', 'styles', 'portal.css'), 'utf8');
const ledger = { slug: 'items/the-harbor-ledger', effect: 'corrupted' };
const saint = { slug: 'people/ysmeine', effect: 'shifting' };

test('the stylesheet lists each page with the effect, in every form a link takes', () => {
	assert.deepEqual(linkSelectors(ledger.slug), [
		'a[href="/iridian-portal/items/the-harbor-ledger/"]',
		'a[href="/iridian-portal/items/the-harbor-ledger"]',
		'a[href^="/iridian-portal/items/the-harbor-ledger/#"]',
		'a[href^="/iridian-portal/items/the-harbor-ledger#"]',
		'.portal-preview[data-href="/iridian-portal/items/the-harbor-ledger/"] .portal-preview-title',
	]);
	const css = effectLinksCss(template, [{ slug: 'items/sunstone-amulet' }, ledger]);
	assert.ok(css.startsWith('/*! effect: corrupted */\n:is(a[href='));
	assert.ok(css.includes(`:is(${linkSelectors(ledger.slug).join(', ')})`));
	assert.doesNotMatch(css, /sunstone|EFFECT-LINKS/);
	assert.equal(css.match(/\/\*/g).length, 1, 'only the marker comment is kept');
	// Anything that moves waits for readers who allow it.
	const still = css.slice(0, css.indexOf('@media (prefers-reduced-motion: no-preference)'));
	assert.match(still, /text-shadow/);
	assert.doesNotMatch(still, /animation|position/);
});

test('a shifting page has a block of its own, still for readers who ask; a scorched or waterlogged page has none', () => {
	const css = effectLinksCss(template, [ledger, saint, { slug: 'handouts/a-letter', effect: 'scorched' }, { slug: 'items/a-log', effect: 'waterlogged' }]);
	assert.doesNotMatch(css, /a-letter|a-log/);
	const [corrupted, shifting] = css.split('/*! effect: ').slice(1);
	assert.ok(corrupted.startsWith('corrupted */') && shifting.startsWith('shifting */'));
	assert.ok(corrupted.includes('the-harbor-ledger') && !corrupted.includes('ysmeine'));
	assert.ok(shifting.includes(`:is(${linkSelectors(saint.slug).join(', ')})`) && !shifting.includes('the-harbor-ledger'));
	const still = shifting.slice(0, shifting.indexOf('@media (prefers-reduced-motion: no-preference)'));
	assert.match(still, /text-shadow: var\(--portal-shift-ghost\)/);
	assert.doesNotMatch(still, /animation|position/);
	// It can be the only block, so it carries the rule for search results itself.
	assert.match(effectLinksCss(template, [saint]), /#starlight__search \.pagefind-ui__result-link \{\s*position: static;/);
});

test('the shifting glyphs are the same in the page and in the tab', () => {
	const inCss = [...portalCss.matchAll(/\.portal-shift-char:nth-child\(7n \+ (\d)\) \{ --portal-shift-a: \1; --portal-shift-glyph: '(.)'; \}/g)];
	assert.deepEqual(inCss.map((m) => Number(m[1])), [1, 2, 3, 4, 5, 6, 7], 'one for each place');
	assert.deepEqual(inCss.map((m) => m[2]), GLYPHS);
	assert.match(portalCss, /\.portal-shift-char::after \{\s*content: var\(--portal-shift-glyph\) \/ '';/, 'with empty alternative text');
});

test('a preview card’s title first glitches 1 to 2 seconds after the card opens', () => {
	const css = effectLinksCss(template, [ledger]);
	const cycle = Number(css.match(/animation: portal-link-glitch ([\d.]+)s/)[1]);
	const delay = Number(css.match(/\.portal-card\.portal-preview \.portal-preview-title \{\s*animation-delay: (-[\d.]+)s;/)[1]);
	const keyframes = portalCss.split('@keyframes portal-link-glitch')[1];
	const damaged = Number(keyframes.match(/([\d.]+)% \{\s*left: 1px/)[1]) / 100;
	const first = cycle * damaged + delay;
	assert.ok(first >= 1 && first <= 2, `${first}s`);

	// A shifting page's card, the same way.
	const shifting = effectLinksCss(template, [saint]);
	const shiver = Number(shifting.match(/animation: portal-link-shiver ([\d.]+)s/)[1]);
	const head = Number(shifting.match(/:is\(\.portal-preview-title\) \{\s*animation-delay: (-[\d.]+)s;/)[1]);
	const starts = Number(portalCss.split('@keyframes portal-link-shiver')[1].match(/([\d.]+)%,\s*[\d.]+% \{\s*left: 0\.6px/)[1]) / 100;
	const shivers = shiver * starts + head;
	assert.ok(shivers >= 1 && shivers <= 2, `${shivers}s`);
});

test('the stylesheet is empty when no page has an effect, and a broken template or slug fails the build', () => {
	assert.equal(effectLinksCss(template, [{ slug: 'items/sunstone-amulet' }]), '');
	assert.throws(() => effectLinksCss(':is(EFFECT-LINKS) {}', [ledger]), /template/);
	assert.throws(() => effectLinksCss('/*! effect: corrupted */ a {}', [ledger]), /template/);
	assert.throws(() => effectLinksCss(template, [{ slug: 'items/"] , a[x="', effect: 'corrupted' }]), /address/);
});

test('the tab title loses about a third of its letters, and never the site’s name', () => {
	const title = 'The Harbor Ledger | The Iridian Portal';
	for (let i = 0; i < 50; i += 1) {
		const out = decay(title);
		assert.ok(out.endsWith(' | The Iridian Portal'));
		assert.equal(out.length, title.length);
		assert.equal(out.match(/█/g).length, 5, '15 letters, so 5 blanks');
		assert.ok([...out].every((c, at) => c === '█' || c === title[at]), 'only letters change');
		assert.equal(out[3] + out[10], '  ', 'spaces stay');
	}
	// Without the suffix, any of it may go; a bar in a title isn't the suffix.
	assert.equal(decay('Tide', () => 0), '█ide');
	assert.equal(decay('A | B', () => 0.99), 'A | █');
	// A letter and its combining accent go together.
	assert.equal(decay('e\u0301', () => 0), '█');
	// Nothing to lose.
	for (const plain of ['1312 | The Iridian Portal', ' | The Iridian Portal', '???', '']) assert.equal(decay(plain), plain);
});

test('a shifting title swaps a few letters for glyphs, and nothing else', () => {
	for (const [title, swapped] of [['Ysmeine | The Iridian Portal', 2], ['The Low Saint of the Seventh Marsh | The Iridian Portal', 4], ['Ys', 1]]) {
		const seen = new Set();
		for (let i = 0; i < 50; i += 1) {
			const out = slip(title);
			const changed = [...out].filter((c, at) => c !== title[at]);
			assert.equal(out.length, title.length);
			assert.equal(changed.length, swapped);
			assert.ok(changed.every((c) => GLYPHS.includes(c)));
			if (title.includes('|')) assert.ok(out.endsWith(' | The Iridian Portal'));
			seen.add(out);
		}
		assert.ok(seen.size > 1, 'a different few each time');
	}
	assert.equal(slip('1312 | The Iridian Portal'), '1312 | The Iridian Portal');
});

test('the tab title decays while the page is hidden, and comes back exactly', () => {
	const doc = Object.assign(new EventTarget(), { title: 'The Harbor Ledger | The Iridian Portal', hidden: false, querySelector: () => null });
	const win = new EventTarget();
	const original = doc.title;
	const turn = (hidden) => {
		doc.hidden = hidden;
		doc.dispatchEvent(new Event('visibilitychange'));
	};
	watchTab(doc, win);
	assert.equal(doc.title, original);
	const seen = new Set();
	for (let i = 0; i < 20; i += 1) {
		turn(true);
		assert.equal(doc.title.match(/█/g).length, 5, 'always from the whole title');
		seen.add(doc.title);
		turn(false);
		assert.equal(doc.title, original);
	}
	assert.ok(seen.size > 1, 'a different third each time');
	// Leaving by a link hides the page after `pagehide`; coming back restores the watch.
	win.dispatchEvent(new Event('pagehide'));
	turn(true);
	assert.equal(doc.title, original);
	win.dispatchEvent(new Event('pageshow'));
	turn(false);
	turn(true);
	assert.notEqual(doc.title, original);

	// A shifting page's slips instead.
	const other = Object.assign(new EventTarget(), { title: 'Ysmeine | The Iridian Portal', hidden: false, querySelector: (selector) => (selector === '.portal-effect--shifting' ? {} : null) });
	watchTab(other, new EventTarget());
	other.hidden = true;
	other.dispatchEvent(new Event('visibilitychange'));
	assert.doesNotMatch(other.title, /█|^Ysmeine/);
	other.hidden = false;
	other.dispatchEvent(new Event('visibilitychange'));
	assert.equal(other.title, 'Ysmeine | The Iridian Portal');
});
