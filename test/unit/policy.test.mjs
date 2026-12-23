import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPartyLine, parsePolicy, policyForGenerator, publicLines, rulingsFor } from '../../scripts/lib/policy.mjs';

const POLICY = `---
tags:
  - dm_notes
---

# Portal Policy

Free text that is dropped.

## Global rules

- common: The public lore of the coast is common knowledge.
- real-names: Casey Invented, Morgan Madeup; Alex Placeholder
- REAL-NAMES:   Dana Fictional
- known-folder: Characters/Invented Deities/
- known-names: [[Tamsin Reed|Tam]], Grey Fleet, [[Orla Venn]], [[Broken
- known-folder:

## Rulings

- [[Orla Venn]]: known name
- [[Orla Venn|Captain Venn]]: known
* [[The Brass Lantern]]: Known Name.
- [[Drowned Chapel]]: exclude
- [[Orla Venn#Backstory]]: known name
- [[Wren Ashdown]]: backstory known as of [[Session 03]]
- [[Wren Ashdown]]#Backstory: publish
- [[Harrowgate#Old Town]]: publish the market, not the tunnels
- [[Orla Venn|Orla]]: exclude
- image Harbor_Map.png: publish
- Orla Venn: known name
  - [[Nested Note]]: known name
-[[No Space]]: known name

## Handouts

- [[Harbor Letter]]: publish verbatim (given in [[Session 03]])

\`\`\`
- [[In A Fence]]: known name
\`\`\`

> - [[In A Quote]]: known name
> - real-names: Quoted Name

## Sweep allowlist

- sweep-allow: Lantern
- sweep-allow:   Grey  Fleet
`;

test('parses every ruling type, and nothing else', () => {
	const policy = parsePolicy(POLICY);
	assert.deepEqual(policy.known, [
		{ name: 'Tam', target: 'Tamsin Reed' },
		{ name: 'Grey Fleet', target: null },
		{ name: 'Orla Venn', target: 'Orla Venn' },
		{ name: 'Orla Venn', target: 'Orla Venn' },
		{ name: 'Captain Venn', target: 'Orla Venn' },
		{ name: 'The Brass Lantern', target: 'The Brass Lantern' },
		{ name: 'Orla Venn', target: 'Orla Venn' },
	]);
	assert.deepEqual(policy.realNames, ['Casey Invented', 'Morgan Madeup', 'Alex Placeholder', 'Dana Fictional']);
	assert.deepEqual(policy.sweepAllow, ['Lantern', 'Grey  Fleet']);
	assert.deepEqual(policy.common, ['The public lore of the coast is common knowledge.']);
	assert.deepEqual(policy.knownFolders, ['Characters/Invented Deities']);
	assert.deepEqual(policy.exclude, ['Drowned Chapel']);
	assert.deepEqual(policy.handouts, [{ target: 'Harbor Letter', text: 'publish verbatim (given in [[Session 03]])' }]);
	assert.deepEqual(policy.images, [{ file: 'Harbor_Map.png', text: 'publish' }]);
	assert.deepEqual(
		policy.rulings.map(({ target, heading, text }) => ({ target, heading, text })),
		[
			{ target: 'Wren Ashdown', heading: null, text: 'backstory known as of [[Session 03]]' },
			{ target: 'Wren Ashdown', heading: 'Backstory', text: 'publish' },
			{ target: 'Harrowgate', heading: 'Old Town', text: 'publish the market, not the tunnels' },
		],
	);
	// A labeled link means something only in a known ruling; a link-less
	// ruling and an empty folder rule are counted, not read. Nested and
	// quoted lines aren't top-level bullets, so they aren't even counted.
	assert.equal(policy.counts.other, 3);
	assert.equal(policy.lines.length, policy.types.length);
});

test('the generator copy drops real names, folder rules, and rulings about hidden DM notes', () => {
	const parsed = parsePolicy(`${POLICY}\n- [[Secret Plan]]: never publish\n- [[secret plan]]: known name\n- [[Wren Ashdown]]: as told in [[Characters/Secret Plan.md]]\n- [[Wren Ashdown]]: see [the plan](DM%20Notes/Secret%20Plan.md)\n- image DM Notes/Secret Maps/lair.png: hold\n- [[Characters/Allies/Orla Venn]]: publish\n`);
	const text = policyForGenerator(parsed, { hiddenTargets: new Set(['secret plan']) });
	assert.match(text, /^# Portal Policy\n\n- common: The public lore/);
	assert.match(text, /- \[\[Drowned Chapel\]\]: exclude/);
	assert.match(text, /- \[\[Harbor Letter\]\]: publish verbatim/);
	assert.match(text, /- known-names: \[\[Tamsin Reed\|Tam\]\]/);
	assert.doesNotMatch(text, /Casey|Morgan|Alex|Dana|Free text|Invented Deities|known-folder|Secret Plan|secret plan|Nested|In A|DM Notes|Secret Maps|Characters\//);
	assert.match(text, /^- image lair\.png: hold$/m);
	assert.match(text, /^- \[\[Orla Venn\]\]: publish$/m);
	assert.equal(policyForGenerator(parsePolicy('# Empty\n')), '# Portal Policy\n\n');
	// The state's ruling diff keeps folder rules (they re-queue notes), not real names.
	assert.ok(publicLines(parsed).every((l) => !/real-names|known-folder/i.test(l)));
});

test('rulings for one note: its own lines, and known-names lists that name it', () => {
	const parsed = parsePolicy(POLICY);
	assert.deepEqual(rulingsFor(parsed, 'wren ashdown'), ['- [[Wren Ashdown]]: backstory known as of [[Session 03]]', '- [[Wren Ashdown]]#Backstory: publish']);
	assert.deepEqual(rulingsFor(parsed, 'Tamsin Reed'), ['- known-names: [[Tamsin Reed|Tam]], Grey Fleet, [[Orla Venn]], [[Broken']);
	assert.ok(rulingsFor(parsed, 'Orla Venn').length >= 4);
	assert.deepEqual(rulingsFor(parsed, 'Session 03'), []);
	assert.deepEqual(rulingsFor(parsed, 'Casey Invented'), []);
});

test("party rules: a campaign's roster of linked notes; the first rule that lists a note wins", () => {
	const policy = parsePolicy(
		[
			'- party: [[Wren Ashdown]], [[Characters/Tamsin Reed]]; [[The Lantern Company]]',
			'- party prison-break: [[Kestrel Vane]], [[Wren Ashdown]]',
			'- party nowhere: [[Orla Venn]]',
			'- party: [[Orla Venn|Captain]]',
			'- party: Orla Venn',
			'- party:',
		].join('\n'),
	);
	assert.deepEqual(policy.party, [
		{ target: 'Wren Ashdown', campaign: 'main' },
		{ target: 'Tamsin Reed', campaign: 'main' },
		{ target: 'The Lantern Company', campaign: 'main' },
		{ target: 'Kestrel Vane', campaign: 'prison-break' },
	]);
	assert.equal(policy.counts.party, 2);
	assert.equal(policy.counts.other, 4);
	// The generator sees the rules, and each named note's batch lists them.
	assert.match(policyForGenerator(policy), /^- party prison-break: \[\[Kestrel Vane\]\], \[\[Wren Ashdown\]\]$/m);
	assert.deepEqual(rulingsFor(policy, 'Kestrel Vane'), ['- party prison-break: [[Kestrel Vane]], [[Wren Ashdown]]']);
	assert.ok(isPartyLine('- party prison-break: [[Kestrel Vane]]'));
	assert.ok(!isPartyLine('- [[Kestrel Vane]]: known name'));
});

test('hidden-page rulings in a note’s frontmatter read as the Policy’s do, and its words stay in the raw vault', async () => {
	const { hiddenRulings } = await import('../../scripts/lib/hidden-pages.mjs');
	const { stateLines } = await import('../../scripts/lib/policy.mjs');
	const { sanitizeVault } = await import('../../scripts/sanitize.mjs');
	const { fakeVault } = await import('../helpers.mjs');
	const note = (portal) => `---\nportal:\n${portal.map((r) => `  - "${r}"\n`).join('')}tags:\n  - item\n---\n\n# Overview\n\nA thing.\n`;
	const vault = await fakeVault({
		'DM Notes/Portal Policy.md': '# Portal Policy\n\n- [[Grey Bell]]: word under the harbor stair\n- [[Old Chart]]: known name\n',
		'Items/Grey Bell.md': note(['unlisted', 'word Grey sails at midnight']),
		'Items/Old Chart.md': note(['Sealed.', 'word nine bells and a lamp', 'word: the salt remembers us']),
		'Items/Plain Cup.md': note(['unlistd']),
	});
	const policy = parsePolicy(vault.notes.find((n) => n.cls === 'policy').text);
	const titles = vault.notes.map((n) => n.title);
	const { access, words, unsealable, warnings } = hiddenRulings(policy, { resolveTitle: (t) => titles.find((x) => x === t) ?? null });
	assert.deepEqual(access, { 'Grey Bell': 'unlisted', 'Old Chart': 'sealed' });
	assert.deepEqual([...words], [['Grey Bell', ['undertheharborstair', 'greysailsatmidnight']], ['Old Chart', ['ninebellsandalamp']]]);
	assert.deepEqual([unsealable, warnings], [{}, [{ code: 'access:form', note: 'Old Chart' }]]);
	const { notes, corpus } = sanitizeVault(vault);
	for (const text of [...notes.map((n) => n.text), ...corpus, stateLines(policy).join('\n')]) assert.doesNotMatch(text, /grey sails|harbor stair|nine bells|salt remembers/i);
	assert.match(notes.find((n) => n.kind === 'policy').text, /- \[\[Grey Bell\]\]: unlisted\n/);
});
