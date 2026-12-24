import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPages, checkSources } from '../../scripts/check.mjs';
import { EFFECTS, slugify } from '../../src/lib/model.mjs';
import { loadBad, loadWorld, registryOf } from '../helpers.mjs';

const today = '2026-11-28';
const codesOf = (results, note) => (results.get(note) ?? []).map((i) => i.code);

/** A compiled page, written by hand. */
function compiled(slug, fields, body = 'Text.', note = slug) {
	const fm = Object.entries(fields).map(([k, v]) => `${k}: ${v instanceof Date ? v.toISOString().slice(0, 10) : JSON.stringify(v)}`);
	return { note, slug, text: `---\n${fm.join('\n')}\n---\n\n${body}\n` };
}
const ally = (slug, title, body, extra = {}) => compiled(slug, { title, category: 'ally', ...extra }, body);
const check = (pages, options = {}) =>
	checkPages({ pages, manifest: options.manifest ?? {}, registry: options.registry ?? registryOf([]), vaultNames: [], vaultFolders: [], ...options });

test('the fixture world passes every check', async () => {
	const world = await loadWorld();
	const { results } = checkSources({ ...world, today });
	const held = [...results].filter(([, issues]) => issues.length > 0);
	assert.deepEqual(held, []);
	assert.equal(results.size, world.sources.length);
});

test('each failing fixture is held, alone, with the expected code', async () => {
	const world = await loadWorld();
	const bad = await loadBad();
	assert.ok(bad.length >= 3);
	for (const { note, text, entry, expect } of bad) {
		const { results } = checkSources({
			...world,
			sources: [...world.sources, { note, text }],
			manifest: { ...world.manifest, [note]: entry },
			today,
		});
		assert.ok(codesOf(results, note).includes(expect), `${note}: expected ${expect}, got ${codesOf(results, note).join(', ')}`);
		const others = [...results].filter(([n, issues]) => n !== note && issues.length > 0);
		assert.deepEqual(others, [], `${note} affected other pages`);
	}
});

test('schema: categories, fields, folders, and slugs', () => {
	const results = check([
		ally('people/good', 'Good'),
		compiled('people/bad-category', { title: 'Bad Category', category: 'villain' }),
		compiled('people/missing-category', { title: 'Missing Category' }),
		ally('people/extra-field', 'Extra Field', 'x', { tags: 'npc' }),
		ally('places/wrong-folder', 'Wrong Folder'),
		ally('people/wrong-slug', 'Right Title'),
		compiled('people/region', { title: 'Region', category: 'ally', region: 'coast' }),
		compiled('places/coast/a-place', { title: 'A Place', category: 'place', region: 'coast' }),
		compiled('sessions/act-1/session-1-x', { title: 'Session 1: X', category: 'session', session: 1, campaign: 'main', act: 'Act 1' }),
		compiled('sessions/act-2/session-2-y', { title: 'Session 2: Y', category: 'session', session: 2, campaign: 'main' }),
		compiled('sessions/prison-break/session-3-z', { title: 'Session 3: Z', category: 'session', session: 3, campaign: 'prison-break', act: 'Act 1' }),
		compiled('people/sessiony', { title: 'Sessiony', category: 'ally', session: 4 }),
		compiled('index', { title: 'Landing', description: 'The story so far.' }, 'Text.', 'Home'),
		compiled('people/index', { title: 'Index', category: 'ally' }),
		compiled('people/multi', { title: 'Two\nLines', category: 'ally' }),
	]);
	assert.deepEqual(codesOf(results, 'people/good'), []);
	assert.deepEqual(codesOf(results, 'people/bad-category'), ['schema:category']);
	assert.deepEqual(codesOf(results, 'people/missing-category'), ['schema:rule']);
	assert.deepEqual(codesOf(results, 'people/extra-field'), ['schema:unknown-field']);
	assert.deepEqual(codesOf(results, 'places/wrong-folder'), ['schema:slug']);
	assert.deepEqual(codesOf(results, 'people/wrong-slug'), ['schema:slug']);
	assert.deepEqual(codesOf(results, 'people/region'), ['schema:rule']);
	assert.deepEqual(codesOf(results, 'places/coast/a-place'), []);
	assert.deepEqual(codesOf(results, 'sessions/act-1/session-1-x'), []);
	assert.deepEqual(codesOf(results, 'sessions/act-2/session-2-y'), ['schema:rule']);
	assert.deepEqual(codesOf(results, 'sessions/prison-break/session-3-z'), ['schema:rule']);
	assert.deepEqual(codesOf(results, 'people/sessiony'), ['schema:rule']);
	assert.deepEqual(codesOf(results, 'Home'), []);
	assert.ok(codesOf(results, 'people/index').includes('structure:index-page'));
	assert.ok(codesOf(results, 'people/multi').length > 0);
});

test('schema: an effect is one of the known values, and never on a session or the landing page', () => {
	const results = check([
		ally('people/corrupted', 'Corrupted', 'Text.', { effect: 'corrupted' }),
		compiled('lore/a-legend', { title: 'A Legend', category: 'lore', effect: 'corrupted' }),
		ally('people/unknown-effect', 'Unknown Effect', 'Text.', { effect: 'glitched' }),
		ally('people/listed-effect', 'Listed Effect', 'Text.', { effect: ['corrupted'] }),
		compiled('sessions/act-1/session-1-x', { title: 'Session 1: X', category: 'session', session: 1, campaign: 'main', act: 'Act 1', effect: 'corrupted' }),
		compiled('index', { title: 'Landing', effect: 'corrupted' }, 'Text.', 'Home'),
	]);
	assert.deepEqual(codesOf(results, 'people/corrupted'), []);
	assert.deepEqual(codesOf(results, 'lore/a-legend'), []);
	assert.deepEqual(codesOf(results, 'people/unknown-effect'), ['schema:effect']);
	assert.deepEqual(codesOf(results, 'people/listed-effect'), ['schema:effect']);
	assert.deepEqual(codesOf(results, 'sessions/act-1/session-1-x'), ['schema:rule']);
	assert.deepEqual(codesOf(results, 'Home'), ['schema:rule']);
	// Every effect there is follows the same rules.
	assert.deepEqual(EFFECTS, ['corrupted', 'shifting', 'scorched', 'waterlogged']);
	for (const effect of EFFECTS) {
		const each = check([
			ally(`people/${effect}`, effect[0].toUpperCase() + effect.slice(1), 'Text.', { effect }),
			compiled('sessions/act-1/session-1-x', { title: 'Session 1: X', category: 'session', session: 1, campaign: 'main', act: 'Act 1', effect }),
			compiled('index', { title: 'Landing', effect }, 'Text.', 'Home'),
		]);
		assert.deepEqual([`people/${effect}`, 'sessions/act-1/session-1-x', 'Home'].map((page) => codesOf(each, page)), [[], ['schema:rule'], ['schema:rule']], effect);
	}
});

test('sources: an effect is carried through, and an unknown one is held', async () => {
	const world = await loadWorld();
	const note = 'Sunstone Amulet';
	const withEffect = (effect) =>
		checkSources({
			...world,
			sources: world.sources.map((s) => (s.note === note ? { note, text: s.text.replace('category: "item"\n', `category: "item"\neffect: ${JSON.stringify(effect)}\n`) } : s)),
			today,
		});
	const good = withEffect('corrupted');
	assert.deepEqual(codesOf(good.results, note), []);
	assert.match(good.pages.find((p) => p.note === note).text, /^effect: "corrupted"$/m);
	for (const effect of EFFECTS) assert.match(withEffect(effect).pages.find((p) => p.note === note).text, new RegExp(`^effect: "${effect}"$`, 'm'));
	assert.deepEqual(codesOf(withEffect('melting').results, note), ['schema:effect']);
});

test('schema: two pages may not share a title or alias', () => {
	const results = check([
		ally('people/the-twin', 'The Twin'),
		compiled('places/twin', { title: 'Twin', category: 'place' }),
		ally('people/other', 'Other', 'x', { aliases: ['Twins'] }),
		ally('people/alone', 'Alone'),
	], { registry: registryOf([{ name: 'Twins', note: 'people/other' }]) });
	for (const note of ['people/the-twin', 'places/twin', 'people/other']) assert.deepEqual(codesOf(results, note), ['schema:duplicate-name']);
	assert.deepEqual(codesOf(results, 'people/alone'), []);
});

test('structure: DM-only markers, raw wikilinks, callouts, tags, paths, and HTML', () => {
	const cases = {
		'[!secret]': ['structure:secret', 'Text [!SECRET] here.'],
		'DM Notes': ['structure:dm-marker', '## DM notes\n\nx'],
		'DM only': ['structure:dm-marker', 'A section (DM only).'],
		planning: ['structure:planning-marker', '## Planning\n\nx'],
		'(planning)': ['structure:planning-marker', 'x (planning) y'],
		wikilink: ['structure:wikilink', 'Left [[Over'],
		embed: ['structure:embed', 'Left ![[over.png]]'],
		callout: ['structure:callout', '> > [!note] Nested in a quote'],
		comment: ['structure:comment', 'Text %% hidden %%'],
		tag: ['structure:tag', 'Line with #npc tag'],
		'vault path': ['structure:vault-path', 'See Some Note.md for more'],
		html: ['structure:html', 'A <span class="x">span</span>'],
		script: ['structure:html', '<script>alert(1)</script>'],
		'html comment': ['structure:html', '<!-- hidden -->'],
		directive: ['structure:directive', ':::details\nx\n:::'],
		image: ['images:markdown', '![map](/iridian-portal/map.png)'],
		external: ['links:external', 'See [notes](https://example.com).'],
		'bare url': ['links:external', 'See https://example.com today.'],
		relative: ['links:external', 'See [a page](../other/).'],
		reference: ['links:reference-definition', '[x]: /somewhere'],
	};
	const pages = Object.entries(cases).map(([name, [, body]], i) => ally(`people/case-${i}`, `Case ${i}`, body, {}));
	const results = check(pages);
	Object.entries(cases).forEach(([name, [code]], i) => {
		assert.ok(codesOf(results, `people/case-${i}`).includes(code), `${name}: expected ${code}, got ${codesOf(results, `people/case-${i}`)}`);
	});
});

test('structure: ordinary prose and allowed forms pass', () => {
	const body = [
		'They were planning an escape, and the plan was poor.',
		'Heading to [the docs](/iridian-portal/people/fine/#a-heading) is fine, and so is [this](#a-heading).',
		'Line one<br>line two, and x<sup>2</sup>.',
		'Issue #42 is a number, not a tag.',
		'',
		'## A heading',
		'',
		':::note[Aside]',
		'Text.',
		':::',
		'',
		'```',
		'<script> and #tag and https://example.com inside code',
		'```',
		'Inline `<b>code</b>` too.',
	].join('\n');
	const results = check([ally('people/fine', 'Fine', body)]);
	assert.deepEqual(codesOf(results, 'people/fine'), []);
});

test('structure: vault folder paths, but not site URLs', () => {
	const results = check(
		[
			ally('people/a', 'A', 'Filed under characters/heroes once.'),
			ally('people/b', 'B', 'Linked [here](/iridian-portal/people/a/).'),
		],
		{ vaultFolders: ['Characters/Heroes', 'People'] },
	);
	assert.deepEqual(codesOf(results, 'people/a'), ['structure:vault-path']);
	assert.deepEqual(codesOf(results, 'people/b'), []);
});

test('structure: a place region is not a vault path, but the rest of the frontmatter is checked', () => {
	const place = (slug, title, extra) => compiled(slug, { title, category: 'place', ...extra });
	const results = check(
		[
			place('places/coast/old-town/the-quay', 'The Quay', { region: 'coast/old-town' }),
			place('places/coast/old-town/the-mill', 'The Mill', { region: 'coast/old-town', description: 'A mill filed under Coast/Old Town.' }),
			compiled('people/c', { title: 'C', category: 'ally' }, 'region: coast/old-town'),
		],
		{ vaultFolders: ['Places/Coast/Old Town'] },
	);
	assert.deepEqual(codesOf(results, 'places/coast/old-town/the-quay'), []);
	assert.deepEqual(codesOf(results, 'places/coast/old-town/the-mill'), ['structure:vault-path']);
	assert.deepEqual(codesOf(results, 'people/c'), ['structure:vault-path']);
});

test('links: internal links and anchors must resolve', () => {
	const results = check([
		ally('people/a', 'A', '## Known Heading\n\n[b](/iridian-portal/people/b/) [b2](/iridian-portal/people/b/#their-heading) [self](#known-heading)'),
		ally('people/b', 'B', '## Their Heading\n\n[gone](/iridian-portal/people/gone/) [bad](/iridian-portal/people/a/#missing) [home](/iridian-portal/)'),
		compiled('index', { title: 'Home' }, 'x', 'Home'),
	]);
	assert.deepEqual(codesOf(results, 'people/a'), []);
	assert.deepEqual(codesOf(results, 'people/b'), ['links:broken', 'links:anchor']);
});

test('registry: titles may not contain hidden names; aliases must be registry names', () => {
	const registry = registryOf(['Orla', { name: 'Known Alias', note: 'people/the-hooded-stranger' }, 'Harbor'], ['Session 9']);
	const vaultNames = ['Orla Venn', 'Maelis Corrow', 'Harbor', 'Session 9'];
	const manifest = { recap: { status: 'deterministic' } };
	const results = check(
		[
			ally('people/orla', 'Orla'),
			ally('people/orla-venn', 'Orla Venn'),
			ally('people/the-hooded-stranger', 'The Hooded Stranger', 'x', { aliases: ['Known Alias'] }),
			ally('people/friend-of-maelis-corrow', 'Friend of Maelis Corrow'),
			ally('people/x', 'X', 'x', { aliases: ['Unknown Alias'] }),
			ally('people/session-9-notes', 'Session 9 Notes'),
			{ ...compiled('sessions/act-1/session-9-orla-venn', { title: 'Session 9: Orla Venn', category: 'session', session: 9, campaign: 'main', act: 'Act 1' }), note: 'recap' },
		],
		{ registry, vaultNames, manifest },
	);
	assert.deepEqual(codesOf(results, 'people/orla'), []);
	assert.deepEqual(codesOf(results, 'people/orla-venn'), ['registry:title']);
	assert.deepEqual(codesOf(results, 'people/the-hooded-stranger'), []);
	assert.deepEqual(codesOf(results, 'people/friend-of-maelis-corrow'), ['registry:title']);
	assert.deepEqual(codesOf(results, 'people/x'), ['registry:alias']);
	assert.deepEqual(codesOf(results, 'people/session-9-notes'), []);
	assert.deepEqual(codesOf(results, 'recap'), [], 'deterministic pages are exempt');
});

test('generator mode and full mode run; full mode needs both name lists; unknown modes are refused', () => {
	const pages = [ally('people/a', 'A')];
	assert.deepEqual(codesOf(check(pages, { mode: 'generator' }), 'people/a'), []);
	assert.deepEqual(codesOf(check(pages, { mode: 'full', hidden: [], realNames: [] }), 'people/a'), []);
	assert.throws(() => check(pages, { mode: 'full' }), /hidden-name and real-name/);
	assert.throws(() => check(pages, { mode: 'full', hidden: [] }), /hidden-name and real-name/);
	assert.throws(() => check(pages, { mode: 'oracle' }));
});

test('structure: code the parser might not treat as code is still checked', () => {
	const cases = {
		'escaped backtick': ['structure:code', 'Escaped \\`<!-- X -->` end.'],
		'one-line fence': ['structure:html', '```js```\n<!-- X -->'],
		'indented fence': ['structure:html', '    ```\n<script>x</script>'],
		'fence in a list': ['structure:html', '- item\n\n  ```\n  code\n<script>x</script>'],
		'directive in a fence': ['structure:code', ':::note\n```\n:::\n<script>x</script>\n```'],
		'unclosed fence': ['structure:code', '```\n<script>x</script>'],
		'unequal backtick runs': ['structure:html', '``<!-- x -->```'],
		'escaped wikilink': ['structure:wikilink', '\\[\\[Hidden Name]]'],
		'entity wikilink': ['structure:wikilink', '&#91;&#91;Hidden Name]]'],
		'html block opened by hr': ['structure:html', '<hr>\n`<img/onerror=alert(1) src=/iridian-portal/x>`'],
		'html block opened by br in a quote': ['structure:html', '> <br>\n> `<span hidden>X</span>`'],
		'processing instruction': ['structure:html', 'Para <?X hidden?> end.'],
		declaration: ['structure:html', 'Para <!X hidden> end.'],
		cdata: ['structure:html', 'Text <![CDATA[X]]> end.'],
		'code span across table cells': ['structure:html', '| a`b | <span class="x">X</span> | c`d |'],
		'link title': ['links:title', 'A [link](/iridian-portal/people/a/ "hover text").'],
		'escaped backslash, then a real tag': ['structure:html', 'Text \\\\<span class="x">X</span> end.'],
		'four backslashes, then a real tag': ['structure:html', 'Text \\\\\\\\<img src=x onerror=alert(1)> end.'],
		'escaped and unescaped on one line': ['structure:html', 'A \\<note> and <span hidden>X</span>.'],
		'escaped line start opening an html block': ['structure:html', '<hr>\n\\<img src=x onerror=alert(1)>'],
	};
	const pages = Object.values(cases).map(([, body], i) => ally(`people/code-${i}`, `Code ${i}`, body));
	const results = check(pages);
	Object.entries(cases).forEach(([name, [code]], i) => {
		assert.ok(codesOf(results, `people/code-${i}`).includes(code), `${name}: expected ${code}, got ${codesOf(results, `people/code-${i}`)}`);
	});
});

test('structure: a backslash-escaped < is literal text, not HTML', () => {
	const bodies = ['Find it here \\<pass them the printed item> now.', '\\<Eventually> next.', 'Three: \\\\\\<b>bold?</b>'.replace('</b>', ''), 'Escaped comment \\<!-- shown -->.'];
	const pages = bodies.map((body, i) => ally(`people/esc-${i}`, `Esc ${i}`, body));
	const results = check(pages);
	bodies.forEach((body, i) => assert.deepEqual(codesOf(results, `people/esc-${i}`), [], body));
});

test('the vault lists are required, so no check is skipped silently', () => {
	assert.throws(() => checkPages({ pages: [], manifest: {}, registry: registryOf([]) }), /required/);
});

// ---------------------------------------------------------------------------
// M5: the full-mode name checks, warnings, and note-aware titles.

const NAMES = registryOf(
	[
		{ name: 'Orla Venn', note: 'Orla Venn' },
		{ name: 'Orla', note: 'Orla Venn' },
		{ name: 'Mara', note: 'Mara the Baker' },
		{ name: 'Harrowgate', note: 'Harrowgate' },
		{ name: 'the Hooded Stranger', note: 'Maelis Corrow' },
	],
	['Session 3'],
);
const HIDDEN = [
	{ name: 'Maelis Corrow', note: 'Maelis Corrow' },
	{ name: 'Captain Orla Venn', note: 'Orla Venn' },
	{ name: 'Mara', note: 'Maelis Corrow' },
	{ name: 'Saltglass Coast', note: 'Saltglass Coast' },
	{ name: 'Gilded Hands', note: 'The Gilded Hands' },
	{ name: 'Vex', note: 'Vex' },
	{ name: 'Saint-Clair Isle', note: 'Saint-Clair Isle' },
];
const full = (pages, extra = {}) => {
	const warnings = new Map();
	const results = check(pages, { mode: 'full', registry: NAMES, hidden: HIDDEN, realNames: ['Casey Invented'], warnings, ...extra });
	return { results, warnings };
};
const warningsOf = (warnings, note) => (warnings.get(note) ?? []).map((w) => `${w.code}:${w.detail}`);

/** An ally page whose slug follows its title; `note` defaults to the title. */
const pg = (title, body = 'Text.', { note = title, ...extra } = {}) => ({ ...ally(`people/${slugify(title)}`, title, body, extra), note });

test('hidden names: whole words, any case, possessives and plurals, anywhere on the page', () => {
	const bodies = {
		A: 'They saw maelis corrow at dawn.',
		B: "Maelis Corrow's ship sailed.",
		C: 'Two Maelis Corrows argued.',
		D: 'The gilded hand was there.',
		E: 'Text.',
		F: 'Maelis\nCorrow split over a line.',
		G: 'A Maelis-Corrow pact: hyphens split words.',
		I: 'Maelis <mark>Corrow</mark> and <sup>more</sup>.',
		J: 'Maelis<br>Corrow.',
		K: 'Maelis&nbsp;Corrow and Mael&#105;s.',
		L: 'Mae*lis* Corrow.',
		M: 'An escaped stage direction: \\<Maelis Corrow enters>.',
		N: 'Maelis Corrowmancer is a different word.',
		O: 'Maelis_Corrow and Maelis~Corrow.',
		P: 'Maelis\\Corrow.',
		Q: 'Maelis&#x200B;Corrow.',
		H: 'See [the friend](/iridian-portal/people/a/).',
	};
	const pages = Object.entries(bodies).map(([k, body]) => pg(k, body));
	pages.push(pg('Friend of Maelis Corrow'), pg('Desc', 'Text.', { description: 'Kin of Maelis Corrow.' }));
	const { results } = full(pages);
	for (const k of ['A', 'B', 'C', 'D', 'F', 'G', 'I', 'J', 'K', 'L', 'M', 'O', 'P', 'Q', 'Friend of Maelis Corrow', 'Desc']) assert.ok(codesOf(results, k).includes('names:hidden'), k);
	for (const k of ['E', 'H', 'N']) assert.deepEqual(codesOf(results, k), [], k);
});

test('hidden names: a registered variant of the same note is not a hit; a longer hidden form is', () => {
	const { results } = full([pg('Orla Venn', 'Orla Venn and Orla sailed.'), pg('P', 'Captain Orla Venn sailed.')]);
	assert.deepEqual(codesOf(results, 'Orla Venn'), []);
	assert.deepEqual(codesOf(results, 'P'), ['names:hidden']);
});

test('hidden names: a name the party knows for another note is a warning elsewhere, and holds on its own page', () => {
	const { results, warnings } = full([
		pg('Other', 'Mara baked bread.'),
		pg('Mara', 'Mara baked bread.', { note: 'Mara the Baker' }),
		pg('The Hooded Stranger', 'Some call her Mara.', { note: 'Maelis Corrow' }),
	]);
	assert.deepEqual(codesOf(results, 'Other'), []);
	assert.deepEqual(warningsOf(warnings, 'Other'), ['warning:shared-name:Mara']);
	assert.deepEqual(codesOf(results, 'Mara the Baker'), []);
	assert.deepEqual(warningsOf(warnings, 'Mara the Baker'), [], 'no warning on the page of the note it is known for');
	assert.deepEqual(codesOf(results, 'Maelis Corrow'), ['names:hidden']);
});

test('hidden names: hyphenated words and names match either way', () => {
	const place = compiled('places/saint-clair-isle/harbor', { title: 'Harbor', category: 'place', region: 'saint-clair-isle' });
	const { results } = full([pg('Knight', 'A Vex-sworn knight.'), pg('Isle', 'They sailed to Saint Clair Isle.'), place]);
	assert.deepEqual(codesOf(results, 'Knight'), ['names:hidden']);
	assert.deepEqual(codesOf(results, 'Isle'), ['names:hidden']);
	assert.deepEqual(codesOf(results, 'places/saint-clair-isle/harbor'), ['names:hidden']);
});

test('hidden names: a region is matched as words; recaps are exempt; generator mode never runs it', () => {
	const place = compiled('places/saltglass-coast/harbor', { title: 'Harbor', category: 'place', region: 'saltglass-coast' });
	const recap = compiled('sessions/act-1/session-3', { title: 'Session 3', category: 'session', session: 3, campaign: 'main', act: 'Act 1' }, 'We met Maelis Corrow.');
	const { results } = full([place, recap], { manifest: { 'sessions/act-1/session-3': { status: 'deterministic' } } });
	assert.deepEqual(codesOf(results, 'places/saltglass-coast/harbor'), ['names:hidden']);
	assert.deepEqual(codesOf(results, 'sessions/act-1/session-3'), []);
	assert.deepEqual(codesOf(check([ally('people/a', 'A', 'Maelis Corrow.')], { registry: NAMES }), 'people/a'), []);
});

test('real names: any page, recaps included, with no detail in the issue', () => {
	const recap = compiled('sessions/act-1/session-3', { title: 'Session 3', category: 'session', session: 3, campaign: 'main', act: 'Act 1' }, "Casey Invented's character fell asleep.");
	const { results } = full([recap, pg('A', 'Written by Casey Invented.'), pg('B', 'Casey went home.')], {
		manifest: { 'sessions/act-1/session-3': { status: 'deterministic' } },
	});
	assert.deepEqual(results.get('sessions/act-1/session-3'), [{ code: 'names:real', detail: '' }]);
	assert.deepEqual(codesOf(results, 'A'), ['names:real']);
	assert.deepEqual(codesOf(results, 'B'), []);
});

test('real names: only capitalized words match, so a name that is an ordinary word passes', () => {
	const pages = [
		pg('Lower', 'A tense rush through the docks, then a long rush home.'),
		pg('Mixed', 'Written by Casey invented, mostly.'),
		pg('Name', 'Thanks to Rush for the snacks.'),
		pg('Start', 'Rush hour came early.'),
		pg('Caps', 'THE PARTY THANKS RUSH.'),
		pg('Markup', 'Thanks to R*ush* for the snacks.'),
		pg('Possessive', "Rush's character slept."),
	];
	const { results } = full(pages, { realNames: ['Rush', 'Casey Invented'] });
	for (const note of ['Lower', 'Mixed']) assert.deepEqual(codesOf(results, note), [], note);
	// A sentence-initial word can't be told from a name, so it fails closed.
	for (const note of ['Name', 'Start', 'Caps', 'Markup', 'Possessive']) assert.deepEqual(codesOf(results, note), ['names:real'], note);
});

test('proper-noun warnings: capitalized phrases that are not registry names, outside cited clauses', () => {
	const body = [
		'## Important Past Events',
		'',
		'- Sailed with the Grey Fleet to Harrowgate.',
		'- Met the Order of the Silver Lamp ([Session 3](/iridian-portal/sessions/act-1/session-3/)).',
		'- Orla Venn drinks at the Salt Cellar. Afterwards she left.',
		'',
		'`Code Name` and I stay quiet.',
	].join('\n');
	const { warnings } = full([pg('A', body)]);
	assert.deepEqual(warningsOf(warnings, 'A').sort(), ['warning:proper-noun:Grey Fleet', 'warning:proper-noun:Salt Cellar']);
});

test('registry: a title or alias known only for another note fails; a plain description passes', () => {
	const vaultNames = [{ name: 'Mara', note: 'Maelis Corrow' }, { name: 'Maelis Corrow', note: 'Maelis Corrow' }, { name: 'Mara', note: 'Mara the Baker' }];
	const results = check(
		[pg('Mara of the Coast', 'x', { note: 'Maelis Corrow' }), pg('Baker', 'x', { note: 'Mara the Baker', aliases: ['Mara'] }), pg('The Hooded Stranger', 'x', { note: 'Some Note', aliases: ['Orla'] })],
		{ registry: NAMES, vaultNames },
	);
	assert.deepEqual(codesOf(results, 'Maelis Corrow'), ['registry:title']);
	assert.deepEqual(codesOf(results, 'Mara the Baker'), []);
	assert.deepEqual(codesOf(results, 'Some Note'), ['registry:alias']);
});

test('structure: named entities other than the plain ones are refused', () => {
	const results = check([pg('Ent', '&Eacute;lan and Maelis&ZeroWidthSpace;Corrow.'), pg('Plain', 'Salt &amp; smoke, &lt;3, and a&nbsp;space.')]);
	assert.deepEqual(codesOf(results, 'Ent'), ['structure:entity', 'structure:entity']);
	assert.deepEqual(codesOf(results, 'Plain'), []);
});

// Hidden pages (docs/specs/hidden-records.md).
test('hidden pages: the fixture world passes with its rulings, and fails without its word', async () => {
	const { readFile } = await import('node:fs/promises');
	const path = await import('node:path');
	const { hiddenRulings } = await import('../../scripts/lib/hidden-pages.mjs');
	const { parsePolicy } = await import('../../scripts/lib/policy.mjs');
	const { fixtures } = await import('../helpers.mjs');
	const world = await loadWorld();
	const text = await readFile(path.join(fixtures, 'world', 'policy.md'), 'utf8');
	const rule = (policy) => hiddenRulings(parsePolicy(policy), { resolveTitle: (t) => (Object.hasOwn(world.manifest, t) ? t : null) });
	const { access, unsealable } = rule(text);
	const failing = (o) => [...checkSources({ ...world, today, ...o }).results].filter(([, issues]) => issues.length > 0).map(([note, issues]) => [note, issues.map((i) => `${i.code} ${i.detail}`)]);
	assert.deepEqual(failing({ access, unsealable }), []);
	const wordless = rule(text.replace(/^.*Letter\]\]: word .*$/m, ''));
	assert.deepEqual(failing(wordless), [["Orla's Last Letter", ['access:sealed-word 0']]]);
	// A page that isn't hidden as its ruling says fails, either way round.
	assert.deepEqual(failing({ access: { ...access, 'The Tide Cellar': 'sealed' }, unsealable }), [['The Tide Cellar', ['access:mismatch ']]]);
	assert.deepEqual(failing({ access: { ...access, Harrowgate: 'unlisted' }, unsealable }), [['Harrowgate', ['access:mismatch ']]]);
	assert.deepEqual(failing({ access: { "Orla's Last Letter": 'sealed' } }), [['The Tide Cellar', ['access:mismatch ']]]);
});

test('hidden pages: a link that shows a sealed record’s heading fails, and none of the hidden-page codes can be reverted', async () => {
	const { REVERTIBLE } = await import('../../scripts/compile.mjs');
	const token = 'hidden/k3v9q2m7x8p4t6wa';
	const letter = (access) => compiled(token, { title: 'A Letter', category: 'item', access }, '## The End\n\nSee [above](#the-end).', 'Letter');
	const door = ally('people/friend', 'Friend', `[a](/iridian-portal/${token}/#the-end)`);
	assert.deepEqual(codesOf(check([letter('sealed'), door]), 'people/friend'), ['links:sealed-heading']);
	assert.deepEqual(codesOf(check([letter('sealed'), door]), 'Letter'), []);
	assert.deepEqual(codesOf(check([letter('unlisted'), door]), 'people/friend'), []);
	for (const code of ['access:sealed-word', 'access:mismatch', 'sealed:media', 'links:sealed-heading']) assert.ok(!REVERTIBLE.test(code), code);
});
