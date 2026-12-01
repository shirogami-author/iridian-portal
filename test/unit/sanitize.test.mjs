import assert from 'node:assert/strict';
import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { parsePage } from '../../src/lib/frontmatter.mjs';
import { parsePolicy, rulingsFor } from '../../scripts/lib/policy.mjs';
import { NOTE_RULINGS_HEADING, noteRulings, readVault, sha256 } from '../../scripts/lib/vault.mjs';
import { SanitizeError, sanitizeBody, sanitizeVault, selfCheck } from '../../scripts/sanitize.mjs';
import { fakeVault, fixtureVault } from '../helpers.mjs';

/** Sanitize one body; returns `{ body, counts, hints, corpus }`. */
function clean(body, options) {
	const counts = {};
	const corpus = [];
	const ctx = {
		hints: { legacy: false, encounter: null },
		remove(code, text) {
			counts[code] = (counts[code] ?? 0) + 1;
			corpus.push(text);
		},
	};
	return { body: sanitizeBody(body, ctx, options), counts, hints: ctx.hints, corpus };
}

const throwsCode = (fn, code) => assert.throws(fn, (err) => err instanceof SanitizeError && err.code === code);

// Strings that appear only in DM-only material in the fixture vault.
const HIDDEN = [
	'Lark Ashdown',
	'lost relic',
	'smuggles',
	'Lazily continued',
	'reported the company',
	'lazy continuation line',
	'Gilded Hand agent',
	'never spoken',
	'born in the Drowned Chapel',
	'More hidden detail',
	'setext DM Notes heading',
	'main target',
	'will betray',
	'sinks into the sea',
	"Tide Mother's shrine",
	'second arc',
	'buy the lighthouse',
	'Stray detail',
	'informant',
	'forged',
	'will discover',
	'Secret Reason Name',
	'Casey Invented',
	'Morgan Madeup',
	'Rowan Example',
	'Jordan Sample',
	'Hidden Thread',
	'Browse',
	'invented-drive',
	'Never handed out',
	'Unsent Note',
	'Lark Ashdown',
	'A handout.',
	'Slipped under the door',
	'Characters/The Lantern Company',
	'known-folder',
	'never mentioned',
	'#hero',
	'adventuring_party',
	'Session Prep',
];

test('the fixture vault: what is kept, what is removed, and the counts', async () => {
	const { notes, counts, corpus } = sanitizeVault(await readVault(await fixtureVault()));
	assert.deepEqual(
		notes.map((n) => n.title),
		[
			'Drowned Chapel', 'Harbor Letter', 'Harrowgate', 'Home', 'Maelis Corrow', 'Minor NPCs', 'Orla Venn', 'Portal Policy',
			'Prison Break 01', 'Prison Break 02', 'Session 02', 'Session 03', 'Session 04', 'Session 05', 'Session Index',
			'Silas Grimmond', 'Sunstone Amulet', 'Tamsin Reed', 'The Brass Lantern', 'The Gilded Hand', 'The Lantern Company',
			'The Saltglass Compact', 'The Siege of Harrowgate', 'Wren Ashdown',
		],
	);
	assert.equal(counts['files:dm-notes'], 2);
	assert.equal(counts['files:pending-session'], 2);
	assert.equal(counts['files:claude-md'], 1);
	assert.equal(counts['files:dot'], 2);
	assert.equal(counts['files:non-markdown'], 1);
	assert.equal(counts['lines:player'], 2);
	const all = notes.map((n) => n.text).join('\n');
	for (const hidden of HIDDEN) assert.ok(!all.includes(hidden), `"${hidden}" survived`);
	for (const note of notes) {
		assert.equal(selfCheck(note.text), null);
		assert.equal(note.sanitizedHash, sha256(note.text));
		assert.match(note.rawHash, /^sha256:[0-9a-f]{64}$/);
	}
	// The hidden corpus holds what was removed.
	const removed = corpus.join('\n');
	for (const hidden of ['Lark Ashdown', 'smuggles', 'Secret Reason Name', 'invented-drive', 'Never handed out', 'will discover']) assert.ok(removed.includes(hidden), hidden);
});

test('the generated frontmatter: kind, region, aliases, session fields, and hints', async () => {
	const { notes } = sanitizeVault(await readVault(await fixtureVault()));
	const data = Object.fromEntries(notes.map((n) => [n.title, parsePage(n.text).data]));
	assert.deepEqual(data['The Brass Lantern'], { kind: 'location', region_hint: 'Saltglass Coast/Harrowgate' });
	assert.deepEqual(data.Harrowgate, { kind: 'location', region_hint: 'Saltglass Coast', legacy: true });
	assert.deepEqual(data['Drowned Chapel'], { kind: 'location', region_hint: 'Saltglass Coast', encounter: 'not-yet-visited' });
	assert.deepEqual(data['Silas Grimmond'], { kind: 'character', encounter: 'not-yet-encountered' });
	assert.deepEqual(data['The Saltglass Compact'], { kind: 'lore', aliases: ['Compact'], legacy: true });
	assert.deepEqual(data['Wren Ashdown'], { kind: 'character', aliases: ['Wren', 'The Gull'] });
	assert.deepEqual(data['Session 03'], { kind: 'session', session: 3, act: 'Act 1', campaign: 'main' });
	assert.deepEqual(data['Prison Break 01'], { kind: 'session', session: 1, campaign: 'prison-break' });
	assert.deepEqual(data.Home, { kind: 'index' });
	assert.deepEqual(data['Portal Policy'], { kind: 'policy' });
	assert.deepEqual(data['Harbor Letter'], { kind: 'handout' });
});

test('index notes: Home keeps Where Things Stand, the Session Index keeps its tables', async () => {
	const { notes } = sanitizeVault(await readVault(await fixtureVault()));
	const body = (title) => parsePage(notes.find((n) => n.title === title).text).body;
	assert.match(body('Home'), /^## Where Things Stand \(as of \[\[Session 04\]\]\)\n/);
	assert.match(body('Home'), /### Open Questions/);
	assert.doesNotMatch(body('Home'), /The Party|Browse|DM Notes|The home note/);
	assert.ok(body('Session Index').split('\n').every((l) => l === '' || l.startsWith('|')));
	assert.match(body('Session Index'), /\[\[Prison Break 02\]\]/);

	const other = sanitizeVault(await fakeVault({ 'Index of Things.md': '# Everything\n\n- [[Secret Place]]\n' }));
	assert.equal(parsePage(other.notes[0].text).body, '');
	assert.equal(other.counts['index:emptied'], 1);
});

test('the Policy keeps only ruling lines, and never real names', async () => {
	const { notes } = sanitizeVault(await readVault(await fixtureVault()));
	const { body } = parsePage(notes.find((n) => n.title === 'Portal Policy').text);
	assert.equal(
		body,
		[
			'# Portal Policy',
			'',
			'- common: The public lore of the coast is common knowledge.',
			'- known-names: [[Tamsin Reed|Tam]], Grey Fleet',
			'- party: [[The Lantern Company]], [[Wren Ashdown]], [[Tamsin Reed]]',
			'- [[Orla Venn|Mistress of the Grey Fleet]]: known name',
			'- [[The Siege of Harrowgate]]: known',
			'- [[Drowned Chapel]]: exclude',
			'- [[Wren Ashdown]]: backstory known as of [[Session 03]]',
			'- [[Wren Ashdown]]#Backstory: publish the childhood next to Maelis Corrow',
			'- image harbor-map.png: publish',
			'- [[Harbor Letter]]: publish verbatim (given in [[Session 03]])',
			'- sweep-allow: Lantern',
			'',
		].join('\n'),
	);
});

test('an allowlisted handout keeps only its text; other DM notes, and handouts without a break, are removed', async () => {
	const { notes, counts } = sanitizeVault(await readVault(await fixtureVault()));
	const { body } = parsePage(notes.find((n) => n.title === 'Harbor Letter').text);
	assert.equal(body, 'To the company at the Brass Lantern,\n\nMeet me at the lighthouse at the turn of the tide. Come alone, or don\'t come.\n\n— A friend\n');
	assert.ok(!notes.some((n) => n.title === 'Unsent Note' || n.title === 'The Hidden Thread'));
	assert.equal(counts['files:dm-notes'], 2);

	const policy = '- [[Letter]]: publish verbatim\n- [[Plain]]: publish verbatim\n';
	const vault = await fakeVault({
		'DM Notes/Portal Policy.md': policy,
		'DM Notes/Letter.md': '# Letter\n\n> [!note] Status\n\n---\n\n*From the drive.*\n**Source:** invented-drive/x.docx\n\nText.\n\n> [!tip] An aside\n> inside\nlazy\n\nMore.\n- Source: drive/x.docx\n> **Status:** handed out in Session 03.\n\n*Handed out in Session 03; written by the villain.*\n',
		'DM Notes/Plain.md': '# Plain\n\nNo break, so no way to tell the banner from the text.\n',
	});
	const out = sanitizeVault(vault);
	assert.equal(parsePage(out.notes.find((n) => n.title === 'Letter').text).body, 'Text.\n\nMore.\n');
	assert.ok(!out.notes.some((n) => n.title === 'Plain'));
	assert.equal(out.counts['files:handout-unsplit'], 1);
});

test('callouts: secret of any case and fold, nested at any depth, with lazy continuation', () => {
	for (const head of ['> [!secret]- Secrets (DM only)', '> [!SECRET]+ Anything', '>[!secret]', '> [!Secret] Planning (not yet played)']) {
		const { body } = clean(`Before.\n\n${head}\n> hidden one\nhidden lazy\n\nAfter.`);
		assert.equal(body, 'Before.\n\nAfter.\n', head);
	}
	const nested = clean(
		[
			'> [!note] Kept',
			'> kept line',
			'> > [!secret]- Inner',
			'> > hidden inner',
			'> hidden: lazy at the outer depth',
			'hidden: lazy at depth zero',
			'>',
			'> kept again',
			'',
			'Plain.',
		].join('\n'),
	);
	assert.equal(nested.body, '> [!note] Kept\n> kept line\n>\n> kept again\n\nPlain.\n');

	// A block that interrupts a paragraph ends the callout.
	const ended = clean('> [!secret] S\n> hidden\n# Heading\n- item\n');
	assert.equal(ended.body, '# Heading\n- item\n');
	// A blank quoted line ends the paragraph; a plain line after it is not lazy.
	const unlazy = clean('> [!secret] S\n> hidden\n>\n\nkept\n');
	assert.equal(unlazy.body, 'kept\n');
	// A lazy line can follow a quoted list item too.
	const list = clean('> [!secret] S\n> - hidden item\nhidden lazy\n\nkept\n');
	assert.equal(list.body, 'kept\n');
});

test('callouts: banners, status notes, original vault notes, and unknown types', () => {
	const cases = [
		['> [!warning] DM Only\n> Banner text.', 'blocks:dm-only-banner'],
		['> [!warning] Spoilers\n> Banner text.', 'blocks:spoilers-banner'],
		['> [!quote]- Original vault note (early campaign)\n> Old text.', 'blocks:original-vault-note'],
		['> [!note] Not yet encountered\n> Planned text.', 'blocks:not-yet-status'],
		['> [!note] Reasons (DM only)\n> Text.', 'blocks:dm-callout'],
		['> [!todo]- Collapsed list\n> Text.', 'blocks:unknown-callout'],
		['> [!info] Not collapsed\n> Text.', 'blocks:unknown-callout'],
		['> [!planning] Plans\n> Text.', 'blocks:unknown-callout'],
	];
	for (const [callout, code] of cases) {
		const { body, counts } = clean(`${callout}\n\nKept.`);
		assert.equal(body, 'Kept.\n', callout);
		assert.equal(counts[code], 1, callout);
	}
	assert.equal(clean('> [!quote] A real quote\n> "Words."').body, '> [!quote] A real quote\n> "Words."\n');
	assert.equal(clean('> [!note] Played in [[Session 2]]').body, '> [!note] Played in [[Session 2]]\n');
	assert.equal(clean('> [!tip] A tip\n> Text.').body, '> [!tip] A tip\n> Text.\n');

	assert.equal(clean('> [!note] Not yet visited').hints.encounter, 'not-yet-visited');
	assert.equal(clean('> [!secret]- Planning (not yet played)\n> x').hints.encounter, 'not-yet-played');
	assert.equal(clean('> [!secret]- Planning (not yet met)\n> x').hints.encounter, 'not-yet-encountered');
	assert.equal(clean('> [!secret]- Planning\n> x').hints.encounter, null);
	assert.equal(clean('> [!quote]- Original vault note\n> x').hints.legacy, true);
});

test('headings: "DM Notes" and "DM only" sections end at the next heading of the same or a higher level', () => {
	const h2 = clean('# A\n\nkept\n\n## DM Notes\n\nhidden\n\n### Sub\n\nhidden too\n\n## B\n\nkept b\n');
	assert.equal(h2.body, '# A\n\nkept\n\n## B\n\nkept b\n');
	const h1 = clean('# DM Notes\n\nhidden\n\n## Sub\n\nhidden\n\n# Related\n\nkept\n');
	assert.equal(h1.body, '# Related\n\nkept\n');
	const dmOnly = clean('## Session Prep (DM only)\n\nhidden\n\n## Recap\n\nkept\n');
	assert.equal(dmOnly.body, '## Recap\n\nkept\n');
	const toEnd = clean('kept\n\n### dm notes\n\nhidden\n\n#### Deeper\n\nhidden\n');
	assert.equal(toEnd.body, 'kept\n');
	// A heading inside a fence doesn't end the section.
	const fenced = clean('# DM Notes\n\n```\n# Not a heading\n```\n\nstill hidden\n\n# After\n');
	assert.equal(fenced.body, '# After\n');
	// A setext heading starts a section too.
	const setext = clean('kept\n\nDM Notes\n--------\n\nhidden\n\n# After\n');
	assert.equal(setext.body, 'kept\n\n# After\n');
	// Wikilinks and emphasis in the heading don't hide it.
	const linked = clean('## *[[DM Notes]]* about this\n\nhidden\n\n## Next\n');
	assert.equal(linked.body, '## Next\n');
	// "Planning" headings are left to the checks and the generator.
	assert.equal(clean('## Planning\n\ntext\n').body, '## Planning\n\ntext\n');
});

test('comments are removed; an unclosed comment aborts', () => {
	assert.equal(clean('a %%hidden%% b\n%%\nhidden\nlines\n%%\nc').body, 'a  b\n\nc\n');
	assert.equal(clean('a <!-- hidden\nmore --> b').body, 'a  b\n');
	assert.equal(clean('a <!-- has %% inside --> b %% and <!-- %% c').body, 'a  b  c\n');
	throwsCode(() => clean('a %% never closed'), 'unclosed-comment');
	throwsCode(() => clean('a <!-- never closed'), 'unclosed-comment');
});

test('a malformed callout header aborts', () => {
	throwsCode(() => clean('> [!secret- Secrets\n> hidden'), 'unbalanced-callout');
	throwsCode(() => clean('> > [!secret\n'), 'unbalanced-callout');
});

test('tag-only lines are removed; tags in prose are left to the checks', () => {
	const { body, counts } = clean('#npc #ally #some_faction\n\n# Overview\n\nText with a #tag inside.\n');
	assert.equal(body, '# Overview\n\nText with a #tag inside.\n');
	assert.equal(counts['lines:tags'], 1);
});

test('the self-check aborts on any DM-only marker that survives', async () => {
	assert.equal(selfCheck('---\nkind: "lore"\n---\n\nPlain text.\n'), null);
	assert.equal(selfCheck('- > [!secret] in a list'), 'secret');
	assert.equal(selfCheck('Text (DM only) here'), 'dm-only');
	assert.equal(selfCheck('> ## DM Notes'), 'dm-heading');
	assert.equal(selfCheck('- ## DM Notes\n  hidden'), 'dm-heading');
	assert.equal(selfCheck('> DM Notes\n> ---\n> hidden'), 'dm-heading');
	// A prose pointer is fine: it names no secret.
	assert.equal(selfCheck('Her plans are kept in the DM Notes below.\n- DM Notes: a pointer'), null);
	assert.equal(selfCheck('- > [!quote] Original vault note'), 'callout');
	assert.equal(selfCheck('>  [!plan]- Prep'), 'callout');
	assert.equal(selfCheck('> [!danger] Major spoilers'), 'callout');
	assert.equal(selfCheck('- [!note] Not yet played'), 'callout');
	assert.equal(selfCheck('> [!note] Fine\n> [!quote] Also fine'), null);
	assert.equal(selfCheck('- item\n\t## DM Notes\n\thidden'), 'dm-heading');
	assert.equal(selfCheck('    ## DM only'), 'dm-heading');
	assert.equal(selfCheck('DM Notes\nhidden\n---'), 'dm-heading');
	assert.equal(selfCheck('Body\nplayer: Someone'), 'player-field');
	assert.equal(selfCheck('Player: a word in prose'), null);
	assert.equal(selfCheck('<h2>DM Notes</h2>\nhidden'), 'dm-heading');
	for (const ch of ['\u200b', '\u2062', '\u200e', '\u202d', '\u2066', '\u034f', '\ufe0f', '\u3164', '\u00ad']) {
		assert.equal(clean(`## DM${ch}Notes\n\nhidden\n\n## Next\n`).body, '## Next\n', `U+${ch.codePointAt(0).toString(16)}`);
	}
	assert.equal(clean('> [!quote] Original\u200e vault note\n> hidden\n\nKept.').body, 'Kept.\n');
	const heading = await fakeVault({ 'Lore/Leaky.md': '> [!note] Kept\n> ## DM Notes\n> hidden\n' });
	assert.throws(() => sanitizeVault(heading), (err) => err.code === 'self-check');
});

test('callouts inside list items, or after extra spaces, are found and removed', () => {
	for (const text of [
		'- > [!quote] Original vault note\n  > hidden',
		'>  [!quote] Original vault note\n>  hidden',
		'>  [!plan]- x\n> hidden',
		'1. > [!secret] x\n   > hidden',
		'- item\n  - > [!secret]- deeper\n    > hidden',
		'> [!danger] Spoilers\n> hidden',
		'> [!warning] Major spoilers ahead\n> hidden',
	]) {
		assert.equal(clean(`${text}\n\nKept.`).body, text.startsWith('- item') ? '- item\n\nKept.\n' : 'Kept.\n', text);
	}
});

test('setext headings: a multi-line DM heading is removed; Home keeps nothing past one', async () => {
	assert.equal(clean('kept\n\nDM Notes\nhidden\n---\n\nhidden too\n\n# After\n').body, 'kept\n\n# After\n');
	const { notes } = sanitizeVault(await fakeVault({ 'Home.md': '## Where Things Stand\n\nKept.\n\nBrowse\n======\n\n- [[Secret]]\n' }));
	assert.equal(parsePage(notes[0].text).body, '## Where Things Stand\n\nKept.\n');
});

test('the Session Index keeps two columns only', async () => {
	const { notes } = sanitizeVault(await fakeVault({ 'Sessions/Session Index.md': '# Session Index\n\n| S | Summary | DM Notes |\n| --- | --- | --- |\n| [[Session 02]] | Shown. | hidden |\n' }));
	assert.equal(parsePage(notes[0].text).body, '| S | Summary |\n| --- | --- |\n| [[Session 02]] | Shown. |\n');
});

test('a DM Notes folder at any depth, in any case, is DM-only', async () => {
	const { notes, counts } = sanitizeVault(await fakeVault({ 'Characters/DM Notes/Plot.md': '# Plot\n', 'Lore/dm notes/Plan.md': '# Plan\n', 'Lore/Kept.md': '# Kept\n' }));
	assert.deepEqual(notes.map((n) => n.title), ['Kept']);
	assert.equal(counts['files:dm-notes'], 2);
});

test('invisible characters in aliases are stripped; a capitalized Player key is still a real name', async () => {
	const vault = await fakeVault({ 'Characters/Someone.md': '---\naliases:\n  - "Zero\u200bWidth"\nPlayer: Pat Invented\n---\n\n# Someone\n' });
	const { notes, counts } = sanitizeVault(vault);
	assert.deepEqual(parsePage(notes[0].text).data, { kind: 'character', aliases: ['ZeroWidth'] });
	assert.equal(counts['lines:player'], 1);
	const { finalizeRegistry } = await import('../../scripts/registry.mjs');
	assert.deepEqual(finalizeRegistry({ registry: { names: [], structural: [] }, vault }).realNames, ['Pat Invented']);
});

test('pending sessions: no frontmatter, or a "Not yet played" banner; notes outside Sessions/ keep going', async () => {
	const vault = await fakeVault({
		'Sessions/Act 1/Session 08.md': '# Session 08\n\nRaw notes.\n',
		'Sessions/Act 1/Session 09.md': '---\nsession: 9\nact: "Act 1"\n---\n\n# Session 09\n\n> [!warning] Not yet played\n> Prep.\n',
		'Sessions/Act 1/Session 10.md': '---\nsession: 10\nact: "Act 1"\n---\n\n# Session 10\n\n## Recap\n\nPlayed.\n',
		'Sessions/Act 1/Session 11.md': '---\nsession: 11\nact: "Act 1"\n---\n\n# Session 11\n\n>  [!warning] **Not yet played**\n> Prep.\n\n## Recap\n\nPrepared.\n',
		'Sessions/Act 1/Session 12.md': '---\nsession: 12\nact: "Act 1"\n---\n\n# Session 12\n\n- > [!note] Not yet played\n\n## Recap\n\nPrepared.\n',
		'Sessions/Act 1/Session 13.md': '---\nsession: 13\nact: "Act 1"\n---\n\n# Session 13\n\n> [!note] Status: not yet played\n\n## Recap\n\nPrepared.\n',
		'Sessions/Act 1/Session 14.md': '---\nsession: 14\nact: "Act 1"\n---\n\n# Session 14\n\n## Recap\n\nPlayed.\n\n> [!secret]- Truth (not yet revealed)\n> x\n',
		'Locations/No Frontmatter.md': '# No Frontmatter\n\nA place.\n',
	});
	const { notes, counts } = sanitizeVault(vault);
	assert.deepEqual(notes.map((n) => n.title), ['No Frontmatter', 'Session 10', 'Session 14']);
	assert.equal(counts['files:pending-session'], 5);
	assert.deepEqual(parsePage(notes[0].text).data, { kind: 'location' });
});

test('unknown top-level folders and stray DM notes are removed and counted', async () => {
	const { notes, counts } = sanitizeVault(
		await fakeVault({
			'Factions/New Folder Note.md': '# New\n',
			'DM Notes/Planning/Plan.md': '# Plan\n',
			'Lore/Kept.md': '# Kept\n',
		}),
	);
	assert.deepEqual(notes.map((n) => n.title), ['Kept']);
	assert.equal(counts['files:unknown-folder'], 1);
	assert.equal(counts['files:dm-notes'], 1);
});

test('the vault reader refuses symlinks, duplicate titles, and unreadable frontmatter', async () => {
	const make = async (files) => {
		const dir = await mkdtemp(path.join(os.tmpdir(), 'portal-vault-'));
		for (const [rel, text] of Object.entries(files)) {
			await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
			await writeFile(path.join(dir, rel), text);
		}
		return dir;
	};
	const dup = await make({ 'Lore/Same.md': '# A\n', 'Items/same.md': '# B\n' });
	await assert.rejects(readVault(dup), (err) => err.code === 'duplicate-title');
	const bad = await make({ 'Lore/Bad.md': '---\naliases: [unclosed\n---\n' });
	await assert.rejects(readVault(bad), (err) => err.code === 'frontmatter-unreadable');
	const fence = await make({ 'Lore/Fence.md': '--- \nplayer: Someone\n---\n\n# Fence\n' });
	await assert.rejects(readVault(fence), (err) => err.code === 'frontmatter-unreadable');
	const link = await make({ 'Lore/Real.md': '# Real\n' });
	await symlink(path.join(link, 'Lore', 'Real.md'), path.join(link, 'Lore', 'Link.md'));
	await assert.rejects(readVault(link), (err) => err.code === 'symlink');
	// .git is skipped entirely, and other dot folders are listed, not read.
	const dotted = await make({ '.git/HEAD': 'ref', '.trash/Old.md': '---\nbroken: [\n---\n', 'Lore/Fine.md': '# Fine\n' });
	const vault = await readVault(dotted);
	assert.deepEqual(vault.notes.map((n) => n.title), ['Fine']);
	assert.deepEqual(vault.files.map((f) => [f.rel, f.cls]), [['.trash/Old.md', 'dot'], ['Lore/Fine.md', 'lore']]);
});

test('frontmatter rulings: each entry becomes the Policy line it stands for, and malformed ones are dropped', () => {
	const note = (frontmatter, title = 'Orla Venn') => ({ title, frontmatter });
	assert.deepEqual(
		noteRulings(
			note({
				portal_known: ['Orla Venn', 'Mistress of the Grey Fleet', 'Bad [[Name', 'Bad|Name'],
				portal: ['exclude', '#Backstory: publish', '# Two Words :  known as of [[Session 03]]', '#No ruling', 'race and class are known'],
			}),
		),
		[
			'- [[Orla Venn]]: known name',
			'- [[Orla Venn|Mistress of the Grey Fleet]]: known name',
			'- [[Orla Venn]]: exclude',
			'- [[Orla Venn]]#Backstory: publish',
			'- [[Orla Venn]]#Two Words: known as of [[Session 03]]',
			'- [[Orla Venn]]: race and class are known',
		],
	);
	// One string works as well as a list; no frontmatter, or no keys, gives nothing.
	assert.deepEqual(noteRulings(note({ portal: 'exclude', portal_known: 'orla venn' })), ['- [[Orla Venn]]: known name', '- [[Orla Venn]]: exclude']);
	assert.deepEqual(noteRulings(note(null)), []);
	assert.deepEqual(noteRulings(note({ aliases: ['Orla'] })), []);
});

test('the vault reader folds frontmatter rulings into the Policy, and the sanitizer keeps them out of the notes', async () => {
	const make = async (files) => {
		const dir = await mkdtemp(path.join(os.tmpdir(), 'portal-vault-'));
		for (const [rel, text] of Object.entries(files)) {
			await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
			await writeFile(path.join(dir, rel), text);
		}
		return dir;
	};
	const policyText = '# Portal Policy\n\n- common: The coast is common knowledge.\n\n> [!secret]- Reasons (DM only)\n> Why.\n';
	const orla = '---\naliases:\n  - Mistress of the Grey Fleet\nportal_known:\n  - "Orla Venn"\n  - "Mistress of the Grey Fleet"\nportal:\n  - "#Backstory: publish"\n---\n\n# Overview\n\nA captain.\n';
	const letter = '---\ntags:\n  - dm_notes\nportal:\n  - "publish verbatim (given in [[Session 03]])"\n---\n\n# Letter\n\n---\n\nMeet me at the lighthouse.\n';
	const chapel = '---\nportal: exclude\n---\n\n# Overview\n\nA ruin.\n';
	const dir = await make({ 'DM Notes/Portal Policy.md': policyText, 'DM Notes/Handouts/Letter.md': letter, 'Characters/Orla Venn.md': orla, 'Locations/Drowned Chapel.md': chapel });
	const vault = await readVault(dir);
	const policy = vault.notes.find((n) => n.cls === 'policy');
	assert.ok(policy.text.startsWith(policyText.trimEnd()));
	// Path order: Characters/, then DM Notes/, then Locations/.
	assert.ok(policy.text.endsWith(`\n\n${NOTE_RULINGS_HEADING}\n\n- [[Orla Venn]]: known name\n- [[Orla Venn|Mistress of the Grey Fleet]]: known name\n- [[Orla Venn]]#Backstory: publish\n- [[Letter]]: publish verbatim (given in [[Session 03]])\n- [[Drowned Chapel]]: exclude\n`));
	assert.equal(policy.hash, sha256(policy.text));
	const parsed = parsePolicy(policy.text);
	assert.deepEqual(parsed.exclude, ['Drowned Chapel']);
	assert.deepEqual(rulingsFor(parsed, 'Orla Venn'), ['- [[Orla Venn]]: known name', '- [[Orla Venn|Mistress of the Grey Fleet]]: known name', '- [[Orla Venn]]#Backstory: publish']);
	// The secret callout before the merged block still goes; the rulings stay.
	const { notes } = sanitizeVault(vault);
	const sanitizedPolicy = notes.find((n) => n.title === 'Portal Policy').text;
	assert.ok(!sanitizedPolicy.includes('Why.'));
	assert.match(sanitizedPolicy, /- \[\[Orla Venn\]\]#Backstory: publish/);
	assert.match(sanitizedPolicy, /- common: The coast is common knowledge\./);
	// The handout ruling in the DM note's own frontmatter publishes it.
	assert.equal(parsePage(notes.find((n) => n.title === 'Letter').text).body, 'Meet me at the lighthouse.\n');
	// No sanitized note keeps the ruling fields.
	assert.ok(notes.every((n) => !/portal/.test(n.text.split('\n---\n')[0])));
	// Rulings with no Policy note to hold them stop the run.
	await assert.rejects(readVault(await make({ 'Locations/Drowned Chapel.md': chapel })), (err) => err.code === 'note-rulings-without-policy');
	// Without any, the Policy is read as written.
	const plain = await readVault(await make({ 'DM Notes/Portal Policy.md': policyText, 'Lore/Fine.md': '# Fine\n' }));
	assert.equal(plain.notes.find((n) => n.cls === 'policy').text, policyText);
});
