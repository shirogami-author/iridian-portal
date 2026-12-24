// Tidying the sidebar (src/site/sidebar.mjs). The fixture site has a page in
// every group, so what happens to an empty one is tested here.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tidy } from '../../src/site/sidebar.mjs';

const link = (label, directory) => ({ type: 'link', label, ...(directory ? { autogenerate: { directory } } : {}) });
const group = (label, entries, directory) => ({ type: 'group', label, entries, ...(directory ? { autogenerate: { directory } } : {}) });
const shape = (entries) => entries.map((e) => (e.type === 'group' ? [e.label, shape(e.entries)] : e.label));

test('a group with no pages is dropped, and so is one left with only empty groups', () => {
	const sidebar = [link('Home'), group('Handouts', []), group('Places', [group('coast', [], 'places/coast')]), group('Items', [link('A Coin', 'items')])];
	assert.deepEqual(shape(tidy(sidebar)), ['Home', ['Items', ['A Coin']]]);
});

test('region folders get readable names, and pages sort by title without "The"; sessions keep their order', () => {
	const places = group('Places', [link('The Mole', 'places'), group('gulf-of-glass', [link('Zeal', 'places/gulf-of-glass'), link('The Arch', 'places/gulf-of-glass')], 'places/gulf-of-glass'), link('Anchorage', 'places')]);
	const sessions = group('Act 1', [link('Session 2: B', 'sessions/act-1'), link('Session 1: A', 'sessions/act-1')]);
	assert.deepEqual(shape(tidy([places, sessions])), [
		['Places', ['Anchorage', ['Gulf of Glass', ['The Arch', 'Zeal']], 'The Mole']],
		['Act 1', ['Session 2: B', 'Session 1: A']],
	]);
});
