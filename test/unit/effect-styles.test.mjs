// The page effects' styles (src/styles/portal.css, theme.css): what a build
// can't tell is broken. A lost guard, a misnamed keyframe, or a colour with no
// value in one theme all build without a word.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { EFFECTS } from '../../src/lib/model.mjs';
import { root } from '../helpers.mjs';

const read = (name) => readFileSync(path.join(root, 'src', 'styles', name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const portal = read('portal.css');
const theme = read('theme.css');
const links = read('effect-links.css');

/** Every rule: its selector (or keyframes), the at-rules around it, and its declarations as `[property, value]`. */
function rulesOf(css) {
	const rules = [];
	const open = [];
	let text = '';
	let quote = '';
	for (const c of css) {
		if (quote || c === '"' || c === "'") quote = quote === c ? '' : quote || c;
		if (!quote && c === '{') {
			open.push(text.trim().replace(/\s+/g, ' '));
			text = '';
		} else if (!quote && c === '}') {
			const selector = open.pop();
			const declarations = text.split(';').map((d) => d.trim()).filter(Boolean).map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim().replace(/\s+/g, ' ')]);
			if (declarations.length > 0) rules.push({ selector, within: [...open], declarations });
			text = '';
		} else text += c;
	}
	return rules;
}
const portalRules = rulesOf(portal);
const linkRules = rulesOf(links);
const allRules = [...portalRules, ...linkRules];
const keyframes = new Set([...portal.matchAll(/@keyframes ([\w-]+)/g)].map((m) => m[1]));
/** Rules for the page effects: their wrappers, their marks, and links to their pages. */
const isEffect = ({ selector, within }) => !within.some((w) => w.startsWith('@keyframes')) && /portal-(?:effect|name|shift|melt|redacted)|EFFECT-LINKS/.test(selector);
const moves = ([property, value]) => /^animation(?:-name)?$/.test(property) && value !== 'none';

test('nothing in an effect moves unless the reader allows it', () => {
	const moving = allRules.filter((rule) => isEffect(rule) && rule.declarations.some(moves));
	assert.ok(moving.length > 15);
	for (const { selector, within } of moving) assert.ok(within.some((w) => w.includes('prefers-reduced-motion: no-preference')), selector);
	assert.ok(!allRules.some((rule) => isEffect(rule) && rule.declarations.some(([p]) => p.startsWith('transition'))));
	// A name whose letters can't go clear, or whose glyphs can't be silent, holds still.
	const shifting = portalRules.filter((rule) => /portal-shift-char/.test(rule.selector));
	assert.ok(shifting.length > 0);
	for (const { selector, within } of shifting) assert.ok(within.includes("@supports (content: 'x' / '')") && within.some((w) => w.includes('forced-colors: none')), selector);
});

test('every animation has its keyframes, and every effect’s keyframes are used', () => {
	const used = new Set(allRules.flatMap((rule) => rule.declarations.filter(moves).flatMap(([, value]) => value.match(/portal-[\w-]+/g) ?? [])));
	for (const name of used) assert.ok(keyframes.has(name), name);
	for (const name of keyframes) assert.ok(used.has(name), name);
	// A property that's animated is read by something, under the same name.
	for (const { within, declarations } of portalRules) {
		if (!within.some((w) => w.startsWith('@keyframes'))) continue;
		for (const [property] of declarations) if (property.startsWith('--')) assert.match(portal, new RegExp(`var\\(${property}[,)]`), property);
	}
});

test('every colour and measure an effect uses is defined, and each theme has its own colours', () => {
	const defined = new Set([...`${portal}\n${theme}`.matchAll(/(--portal-[\w-]+):/g)].map((m) => m[1]));
	defined.add('--portal-tree-min'); // a skill tree's own page sets it
	for (const css of [portal, links]) for (const [, name] of css.matchAll(/var\((--portal-[\w-]+)\)/g)) assert.ok(defined.has(name), name);
	const [dark, light] = [':root', ":root[data-theme='light']"].map((selector) => new Set(rulesOf(theme).filter((rule) => rule.selector === selector).flatMap((rule) => rule.declarations.map(([p]) => p)).filter((p) => p.startsWith('--portal-'))));
	dark.delete('--portal-serif'); // the one that isn't a colour
	assert.deepEqual([...dark].sort(), [...light].sort());
	for (const name of ['--portal-char', '--portal-ember', '--portal-tide', '--portal-ink-wash']) assert.ok(dark.has(name), name);
});

test('each effect that marks damage draws struck text, blanks, and the warning callout; no style is for an effect there isn’t', () => {
	const still = portalRules.filter((rule) => rule.within.length === 0).map((rule) => rule.selector);
	for (const effect of ['corrupted', 'scorched', 'waterlogged']) {
		for (const target of [':is(del, s)', '.starlight-aside--caution']) assert.ok(still.some((s) => s.startsWith(`.portal-effect--${effect} `) && s.includes(target)), `${effect}: ${target}`);
	}
	for (const effect of ['scorched', 'waterlogged']) assert.ok(still.includes(`.portal-effect--${effect} .portal-redacted`), effect);
	assert.ok(still.includes('.portal-name'), 'a name that holds still has its double image');
	for (const [, effect] of portal.matchAll(/\.portal-effect--([\w-]+)/g)) assert.ok(EFFECTS.includes(effect), effect);
});

test('what keeps an effect from doing harm', () => {
	const rule = (selector) => Object.fromEntries(portalRules.filter((r) => r.selector === selector).flatMap((r) => r.declarations));
	// A sealed record's page has the wrapper and nothing in it.
	assert.equal(rule('.portal-effect:has(> .sl-markdown-content:empty)').display, 'none');
	// Without both of these, Chromium breaks a line in the middle of a name.
	assert.equal(rule('.portal-shift-char')['white-space'], 'nowrap');
	assert.equal(rule('.portal-shift-char::before').content, "'\\2060' / ''");
	// Struck text can be read: its letters stop under the pointer, or on focus.
	for (const effect of ['corrupted', 'scorched', 'waterlogged']) {
		const stops = portalRules.filter((r) => r.within.length === 0 && r.selector.includes(`.portal-effect--${effect}`) && r.selector.endsWith(':is(:hover, :focus-within) .portal-melt-char'));
		assert.deepEqual(stops.map((r) => r.declarations), [[['animation', 'none']]], effect);
	}
	// What's drawn over the page's own box is behind its text, and never in a click's way.
	for (const effect of ['scorched', 'waterlogged']) {
		const drawn = portalRules.filter((r) => new RegExp(`^\\.portal-effect--${effect}::before(?:,|$)`).test(r.selector) && r.declarations.some(([p]) => p === 'content')).map((r) => Object.fromEntries(r.declarations));
		assert.equal(drawn.length, 1, effect);
		assert.equal(drawn[0]['z-index'], '-1', effect);
		assert.equal(drawn[0]['pointer-events'], 'none', effect);
	}
	// Embers don't leave the page.
	assert.equal(rule('.portal-effect--scorched, .portal-effect--scorched .starlight-aside--caution').overflow, 'clip');
});
