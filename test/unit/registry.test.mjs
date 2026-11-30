import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePage } from '../../src/lib/frontmatter.mjs';
import { parsePolicy } from '../../scripts/lib/policy.mjs';
import { readVault } from '../../scripts/lib/vault.mjs';
import { buildRegistry, citedClauses, finalizeRegistry, findNames, linksToProse, nameWords, reviewMarkdown } from '../../scripts/registry.mjs';
import { sanitizeVault } from '../../scripts/sanitize.mjs';
import { fakeVault, fixtureVault } from '../helpers.mjs';

const entry = (name, note = name) => ({ name, note, words: nameWords(name) });
const found = (text, names) => findNames(text, names.map((n) => (typeof n === 'string' ? entry(n) : n))).map((m) => m.name);

async function sanitized(vault) {
	const { notes } = sanitizeVault(vault);
	const parsed = notes.map((n) => ({ title: n.title, ...parsePage(n.text) }));
	const policy = parsed.find((n) => n.data.kind === 'policy');
	return { notes: parsed, policy: policy ? parsePolicy(policy.body) : null };
}

test('findNames normalizes case, a leading "The", apostrophes, diacritics, and plurals', () => {
	assert.deepEqual(found('They went down into the Gloamwell.', ['The Gloamwell']), ['The Gloamwell']);
	assert.deepEqual(found('They drank at Kael’s Rest all night.', ["Kael's Rest"]), ["Kael's Rest"]);
	assert.deepEqual(found('A song of Lumiere rang out.', ['Lumière']), ['Lumière']);
	assert.deepEqual(found('We fought two Glass Foxes there.', ['Glass Fox']), ['Glass Fox']);
	assert.deepEqual(found('It was Orla’s boat.', ['Orla']), ['Orla']);
	assert.deepEqual(found('The Tidewater Steps of the Moon opened.', ['Tidewater Steps of the Moon']), ['Tidewater Steps of the Moon']);
	assert.deepEqual(found('Across the line:\nSunstone\nAmulet glowed.', ['Sunstone Amulet']), ['Sunstone Amulet']);
});

test('findNames registers only names capitalized as names', () => {
	// Lowercase is an ordinary word, not the name.
	assert.deepEqual(found('A hooded stranger watched.', ['The Hooded Stranger']), []);
	assert.deepEqual(found('the shadow fell', ['Shadow']), []);
	// A capitalized single word at the start of a sentence could be any word.
	assert.deepEqual(found('Shadow fell. Gull cries rose. "Shadow!" he said', ['Shadow', 'The Gull']), []);
	assert.deepEqual(found('We met Shadow at noon.', ['Shadow']), ['Shadow']);
	// After a leading "The", the capital means a name, even at a sentence start.
	assert.deepEqual(found('The Gull laughed.', ['The Gull']), ['The Gull']);
	// Each word capitalized in the title must be capitalized in the text.
	assert.deepEqual(found('Captain Orla venn waved.', ['Orla Venn']), []);
	// Names don't run across punctuation or a link break.
	assert.deepEqual(found('In Harrowgate, Lighthouse keepers', ['Harrowgate Lighthouse', 'Harrowgate']), ['Harrowgate']);
	assert.deepEqual(found(linksToProse('Saw [[Orla Venn]] Venn today', 'labels'), ['Orla Venn']), []);
	// A name inside a longer word doesn't match.
	assert.deepEqual(found('The Orlandos sailed.', ['Orla']), []);
	// Every matching name of the same note counts, longer and shorter alike.
	const orla = ['Captain Orla Venn', 'Orla Venn', 'Orla'].map((n) => entry(n, 'Orla Venn'));
	assert.deepEqual(found('We met Captain Orla Venn.', orla).sort(), ['Captain Orla Venn', 'Orla', 'Orla Venn']);
	// Across notes, a longer name hides a shorter one inside it...
	assert.deepEqual(found('We climbed Harrowgate Lighthouse.', ['Harrowgate Lighthouse', 'Harrowgate']), ['Harrowgate Lighthouse']);
	// ...and an exact match beats one found only by folding a plural.
	assert.deepEqual(found('We met the Wardens.', ['The Wardens', 'Warden']), ['The Wardens']);
	assert.deepEqual(found('We met the Warden.', ['The Wardens', 'Warden']), ['Warden']);
	// Words from a link count only toward the note the link points to.
	const notes = { 'bryn calloway': 'Bryn Calloway', 'wren ashdown': 'Wren Ashdown', other: 'Other' };
	const resolve = (t) => notes[t.toLowerCase()] ?? null;
	const people = [entry('Bryn Calloway'), entry('Wren', 'Wren Ashdown'), entry('Wren Ashdown'), entry('Quickhand'), entry('Captain Bryn', 'Bryn Calloway')];
	const heard = (text) => found(linksToProse(text, 'display', resolve), people).sort();
	assert.deepEqual(heard('There we met [[Bryn Calloway|Bryn]] Calloway.'), ['Bryn Calloway']);
	assert.deepEqual(heard('We met Captain [[Bryn Calloway|Bryn]].'), ['Captain Bryn']);
	assert.deepEqual(heard('[[Wren Ashdown]] laughed.'), ['Wren', 'Wren Ashdown']);
	assert.deepEqual(heard('They called [[Other|Quickhand]] a thief.'), []);
	assert.deepEqual(heard('They called [[Missing Note|Quickhand]] a thief.'), []);
	// Two notes with the same name: the text can't say which, so neither.
	assert.deepEqual(found('We met Shade.', [entry('Shade', 'A'), entry('Shade', 'B')]), []);
});

test('citedClauses: a citation covers only its own clause, and provenance lines mark their section', () => {
	const isSession = (t) => /^session \d+$/i.test(t);
	const body = [
		'# Overview',
		'',
		'Plain prose with Some Name.',
		'',
		'- First clause; Cited Name was here ([[Session 3]]), and Later Name too ([[Session 4]]).',
		'- Not cited (a parenthetical).',
		'',
		'> Quoted Name ([[Session 5]])',
		'',
		'# Backstory',
		'',
		'*From the player-written backstory.*',
		'',
		'Provenance Name ([[Session 6]]).',
		'',
		'## Deeper',
		'',
		'Still Marked ([[Session 7]]).',
		'',
		'# Events',
		'',
		'Free Again ([[Session 8]]).',
	].join('\n');
	assert.deepEqual(citedClauses(body, isSession), [' Cited Name was here ', ', and Later Name too ', 'Free Again ']);
});

test('the fixture vault: registered names, by source', async () => {
	const { names, structural, candidates, counts } = buildRegistry(await sanitized(await readVault(await fixtureVault())));
	assert.deepEqual(
		names.map((n) => [n.name, n.note, n.source]),
		[
			['Captain Orla Venn', 'Orla Venn', 'recap'],
			['Compact', 'The Saltglass Compact', 'recap'],
			['Gilded Hand', 'The Gilded Hand', 'recap'],
			['Grey Fleet', null, 'policy'],
			['Harbor Letter', 'Harbor Letter', 'handout'],
			['Harrowgate', 'Harrowgate', 'recap'],
			['Mistress of the Grey Fleet', 'Orla Venn', 'policy'],
			['Orla', 'Orla Venn', 'recap'],
			['Orla Venn', 'Orla Venn', 'recap'],
			['Sunstone Amulet', 'Sunstone Amulet', 'recap'],
			['Tam', 'Tamsin Reed', 'policy'],
			['Tamsin', 'Tamsin Reed', 'recap'],
			['The Brass Lantern', 'The Brass Lantern', 'recap'],
			['The Lantern Company', 'The Lantern Company', 'recap'],
			['The Siege of Harrowgate', 'The Siege of Harrowgate', 'policy'],
			['Wren', 'Wren Ashdown', 'recap'],
			['Wren Ashdown', 'Wren Ashdown', 'recap'],
		],
	);
	assert.deepEqual(structural, ['Home', 'Prison Break 01', 'Prison Break 02', 'Session 02', 'Session 03', 'Session 04', 'Session 05', 'Session Index']);
	assert.deepEqual(
		candidates.map((c) => [c.name, c.note, c.status]),
		[
			['The Hooded Stranger', 'Maelis Corrow', 'auditor-confirm'],
			['Tamsin Reed', 'Tamsin Reed', 'hidden'],
			['The Gull', 'Wren Ashdown', 'auditor-confirm'],
		],
	);
	assert.equal(counts.recaps, 5);
});

test('recaps that are missing or unusual register nothing', async () => {
	const vault = await fakeVault({
		'Characters/Hidden Person.md': '# Hidden Person\n',
		'Sessions/Act 1/Session 02.md': '---\nsession: 2\nact: "Act 1"\n---\n\n# Session 02\n\n> [!warning] Recap missing\n> x\n\nWe met Hidden Person.\n',
		'Sessions/Act 1/Session 03.md': '---\nsession: 3\nact: "Act 1"\n---\n\n# Session 03\n\n## Recap\n\nWe met [[Hidden Person]].\n\n| a | b |\n',
	});
	const { names } = buildRegistry(await sanitized(vault));
	assert.deepEqual(names, []);
});

test('labels register only when capitalized; bare links only when they name an entity note', async () => {
	const vault = await fakeVault({
		'Characters/Real Name.md': '# Real Name\n',
		'Characters/Other Person.md': '---\naliases:\n  - Shade\n---\n\n# Other\n',
		'Sessions/Act 1/Session 02.md':
			'---\nsession: 2\nact: "Act 1"\n---\n\n# Session 02\n\n## Recap\n\nWe met [[Real Name|her sister]], then [[Real Name|the Masked One]], then [[Real Name|Masky’s]] friend. [[Session Index]] and [[Missing Note]].\n',
	});
	const { names } = buildRegistry(await sanitized(vault));
	assert.deepEqual(names.map((n) => [n.name, n.note]), [['Masky', 'Real Name'], ['Masky’s', 'Real Name'], ['the Masked One', 'Real Name']]);
});

test('finalize drops DM Notes names, lists hidden and real names, and the review round-trips', async () => {
	const vault = await readVault(await fixtureVault());
	const built = buildRegistry(await sanitized(vault));
	// A recap label that happens to be a DM Notes title is never registered.
	built.names.push({ name: 'Hidden Thread', note: null, source: 'recap' });
	const done = finalizeRegistry({ registry: built, vault, handouts: ['Harbor Letter'] });
	assert.ok(!done.registry.names.some((n) => n.name === 'Hidden Thread'));
	// An allowlisted handout keeps its title; without the allowlist it's dropped like any DM note.
	assert.ok(done.registry.names.some((n) => n.name === 'Harbor Letter' && n.note === 'Harbor Letter'));
	assert.ok(!finalizeRegistry({ registry: built, vault }).registry.names.some((n) => n.name === 'Harbor Letter'));
	assert.equal(done.counts.dropped, 1);
	// "Lantern Company" is the same name as the registered "The Lantern Company".
	assert.ok(!done.hidden.some((h) => h.name === 'Lantern Company'));
	assert.ok(done.registry.structural.includes('Session 06') && done.registry.structural.includes('Session 07'));
	assert.deepEqual(
		done.hidden.map((h) => `${h.name}${h.dm ? '*' : ''}`),
		[
			'Drowned Chapel', 'Maelis Corrow', 'The Hooded Stranger', 'Minor NPCs', 'Portal Policy*', 'Silas Grimmond',
			'Tamsin Reed', 'Hidden Thread*', 'The Hidden Thread*', 'The Saltglass Compact', 'Unsent Note*', 'The Gull',
		],
	);
	assert.deepEqual(done.realNames, ['Casey Invented', 'Jordan Sample', 'Morgan Madeup', 'Rowan Example']);
	assert.ok(done.vaultNames.includes('Silas Grimmond') && done.vaultNames.includes('The Hidden Thread'));
	assert.ok(done.vaultFolders.includes('Locations/Saltglass Coast/Harrowgate'));
	assert.ok(!done.vaultFolders.some((f) => f.startsWith('.')));

	// Every suggested line in the review parses as a known ruling.
	const review = reviewMarkdown({ hidden: done.hidden, candidates: built.candidates, counts: done.counts });
	const parsed = parsePolicy(review);
	const expected = built.candidates.length + done.hidden.filter((h) => !h.dm).length;
	assert.equal(parsed.known.length, expected);
	assert.ok(parsed.known.some((k) => k.name === 'The Hooded Stranger' && k.target === 'Maelis Corrow'));
	assert.ok(!review.includes('Unsent Note') && !review.includes('Hidden Thread'));
});

test('summaries count only for sessions in the sanitized view; hidden names are per note', async () => {
	const vault = await fakeVault({
		'Characters/Planned Person.md': '# Planned Person\n',
		'Characters/Shade Keeper.md': '---\naliases:\n  - Shade\n---\n\n# Shade Keeper\n',
		'Characters/Other Shade.md': '---\naliases:\n  - Shade\n---\n\n# Other Shade\n',
		'Sessions/Session Index.md': '| S | Summary |\n| --- | --- |\n| [[Session 02]] | We met [[Shade Keeper\\|Shade]]; a broken [[Planned Person|Pal]] cell. |\n| [[Session 03]] | We will meet Planned Person. |\n',
		'Sessions/Act 1/Session 02.md': '---\nsession: 2\nact: "Act 1"\n---\n\n# Session 02\n\n## Recap\n\nA quiet night.\n',
		'Sessions/Act 1/Session 03.md': '# Session 03\n\nPending, with no frontmatter.\n',
	});
	const built = buildRegistry(await sanitized(vault));
	assert.deepEqual(built.names.map((n) => [n.name, n.note]), [['Shade', 'Shade Keeper']]);
	const { hidden } = finalizeRegistry({ registry: built, vault });
	// "Shade" is known for Shade Keeper, but Other Shade's "Shade" stays on the list.
	assert.deepEqual(hidden.map((h) => [h.name, h.note]), [
		['Other Shade', 'Other Shade'],
		['Shade', 'Other Shade'],
		['Planned Person', 'Planned Person'],
		['Shade Keeper', 'Shade Keeper'],
	]);
});

test('a plain known-names name belongs to the one note that has it, or to none when several share it', async () => {
	const shared = await fakeVault({
		'Characters/Mara the Baker.md': '---\naliases:\n  - Mara\n---\n\n# Mara the Baker\n',
		'Characters/Maelis Corrow.md': '---\naliases:\n  - Mara\n---\n\n# Maelis Corrow\n',
		'DM Notes/Portal Policy.md': '- known-names: Mara\n',
	});
	const sharedBuilt = buildRegistry(await sanitized(shared));
	assert.deepEqual(sharedBuilt.names.map((n) => [n.name, n.note]), [['Mara', null]]);
	// Known for neither note: both aliases stay hidden, and the checks hold them.
	const { hidden } = finalizeRegistry({ registry: sharedBuilt, vault: shared });
	assert.deepEqual(hidden.filter((h) => h.name === 'Mara').map((h) => h.note).sort(), ['Maelis Corrow', 'Mara the Baker']);
});

test('a plain known-names entry makes the note with that title known too', async () => {
	const vault = await fakeVault({
		'Organizations/Grey Fleet.md': '# Grey Fleet\n',
		'DM Notes/Portal Policy.md': '- known-names: Grey Fleet\n',
	});
	const built = buildRegistry(await sanitized(vault));
	// The one note with that name gets it.
	assert.deepEqual(built.names.map((n) => [n.name, n.note]), [['Grey Fleet', 'Grey Fleet']]);
	const { hidden } = finalizeRegistry({ registry: built, vault });
	assert.ok(!hidden.some((h) => h.name === 'Grey Fleet'));
});
