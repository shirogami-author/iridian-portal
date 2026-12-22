// Effects that spread (docs/specs/effects-that-spread.md): the stylesheet
// built from its template, and the tab title's decay.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { effectLinksCss, linkSelectors } from '../../src/lib/effect-links.mjs';
import { decay, watchTab } from '../../src/scripts/tab-decay.js';
import { root } from '../helpers.mjs';

const template = readFileSync(path.join(root, 'src', 'styles', 'effect-links.css'), 'utf8');
const ledger = { slug: 'items/the-harbor-ledger', effect: 'corrupted' };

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

test('a preview card’s title first glitches 1 to 2 seconds after the card opens', () => {
	const css = effectLinksCss(template, [ledger]);
	const cycle = Number(css.match(/animation: portal-link-glitch ([\d.]+)s/)[1]);
	const delay = Number(css.match(/\.portal-card\.portal-preview \.portal-preview-title \{\s*animation-delay: (-[\d.]+)s;/)[1]);
	const keyframes = readFileSync(path.join(root, 'src', 'styles', 'portal.css'), 'utf8').split('@keyframes portal-link-glitch')[1];
	const damaged = Number(keyframes.match(/([\d.]+)% \{\s*left: 1px/)[1]) / 100;
	const first = cycle * damaged + delay;
	assert.ok(first >= 1 && first <= 2, `${first}s`);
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

test('the tab title decays while the page is hidden, and comes back exactly', () => {
	const doc = Object.assign(new EventTarget(), { title: 'The Harbor Ledger | The Iridian Portal', hidden: false });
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
});
