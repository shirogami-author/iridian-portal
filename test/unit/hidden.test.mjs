// Hidden records (docs/specs/hidden-records.md): words, keys, and encryption
// (src/lib/hidden.mjs), the content model's side, the rulings, and the keys
// file (scripts/lib/hidden-pages.mjs).
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { accessSource, accessUnruled, slugFor } from '../../scripts/lib/generator.mjs';
import { KEYS_FILE, buildKeys, formatKeys, hiddenCounts, hiddenLine, hiddenRulings, parseKeys, readKeys, writeKeys } from '../../scripts/lib/hidden-pages.mjs';
import { isAccessLine, parsePolicy, policyForGenerator, publicLines, rulingsFor, stateLines, wordsRepeated } from '../../scripts/lib/policy.mjs';
import * as hidden from '../../src/lib/hidden.mjs';
import { SOURCE_FIELDS, expectedFolder, expectedSlug, isHiddenSlug, tokenOf } from '../../src/lib/model.mjs';
import { checkCompiledPage } from '../../src/lib/page-rules.mjs';
import { treeDirective } from '../../src/lib/skill-tree.mjs';
import { source } from '../helpers.mjs';

const TOKEN_A = 'k3v9q2m7x8p4t6wa';
const TOKEN_B = 'x8f2c5n1r7d3h9qe';
// Few iterations, to keep the tests quick; the known answer uses the real count.
const FAST = { salt: hidden.toBase64url(new TextEncoder().encode('fixture-salt-001')), iterations: 1000 };

const cleanup = [];
after(async () => {
	for (const dir of cleanup) await rm(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Words, keys, encryption

test('a word is compared by its letters and digits alone', () => {
	const same = ['the tide keeps its own ledger', 'The Tide keeps its own ledger!', '  the\ttide  keeps its\nown ledger ', '“The tide keeps its own ledger.”', 'ｔｈｅ tide keeps its own ledger', 'the tide—keeps its own ledger', 'the tide keeps… its own-ledger', 'thé tïde keeps its own ledger', 'the\u00A0tide\u200Bkeeps its own ledger'];
	for (const text of same) assert.equal(hidden.normalizeWord(text), 'thetidekeepsitsownledger', text);
	assert.equal(hidden.normalizeWord('Orla’s'), hidden.normalizeWord("orla's"));
	assert.equal(hidden.normalizeWord('Zoë'), hidden.normalizeWord('Zoe\u0308'));
	assert.equal(hidden.normalizeWord('... —'), '');
	assert.notEqual(hidden.normalizeWord('the tide keeps its own ledgers'), hidden.normalizeWord(same[0]));
	for (const text of ['ÀÉ İstanbul ß', '\u1100-\u1161', '가나', 'ﬁve—ﬁsh', '①②③', 'a_b', 'ΑΣ', 'ǅ']) {
		const once = hidden.normalizeWord(text);
		assert.equal(hidden.normalizeWord(once), once);
	}
});

test('a word has 5 to 80 letters and digits; spaces do not count', () => {
	assert.equal(hidden.wordProblem('t i d e!'), 'short');
	assert.equal(hidden.wordProblem('tides'), null);
	assert.equal(hidden.wordProblem('a '.repeat(80)), null);
	assert.equal(hidden.wordProblem('a'.repeat(81)), 'long');
});

test('a key is a known answer: PBKDF2-SHA-256 of the normalized word', async () => {
	const { pbkdf2Sync } = await import('node:crypto');
	const expected = pbkdf2Sync('thetidekeepsitsownledger', 'fixture-salt-001', 200_000, 32, 'sha256').toString('base64url');
	assert.equal(hidden.ITERATIONS, 200_000);
	assert.equal(await hidden.deriveKey('The Tide keeps its own ledger!', { salt: FAST.salt, iterations: hidden.ITERATIONS }), expected);
	assert.equal(expected, 'qfBrbjzVf2Dqy-VsHQDmjmfjdr3vyjvPXQW2T8_Qhkk');
	assert.notEqual(await hidden.deriveKey('the tide keeps its own ledgers', { salt: FAST.salt, iterations: hidden.ITERATIONS }), expected);
});

test('encrypting is repeatable, and only the same key decrypts', async () => {
	const key = await hidden.deriveKey('below the brass lantern', FAST);
	const other = await hidden.deriveKey('below the brass lanterns', FAST);
	const text = '<p>“The lamp” — \u{1F56F}</p>\n';
	const data = await hidden.encrypt(text, key);
	assert.match(data, /^[\w-]+$/);
	assert.equal(await hidden.encrypt(text, key), data);
	assert.notEqual((await hidden.encrypt(`${text} `, key)).slice(0, 16), data.slice(0, 16), 'another text has another IV');
	// The IV is keyed: a plain hash of the text would let anyone match an entry to a known address.
	const { createHmac } = await import('node:crypto');
	const iv = createHmac('sha256', Buffer.from(key, 'base64url')).update(text).digest().subarray(0, 12);
	assert.deepEqual(Buffer.from(data, 'base64url').subarray(0, 12), iv);
	assert.equal(await hidden.decrypt(data, key), text);
	assert.equal(await hidden.decrypt(data, other), null);
	const flipped = `${data.slice(0, 30)}${data[30] === 'A' ? 'B' : 'A'}${data.slice(31)}`;
	for (const bad of [flipped, '', 'A', 'AAAA', '***', null, undefined, data.slice(0, 20)]) assert.equal(await hidden.decrypt(bad, key), null);
	for (const bad of ['', 'AAAA', null, undefined]) assert.equal(await hidden.decrypt(data, bad), null);
});

test('base64url round-trips, and only its own form is read', () => {
	for (const length of [0, 1, 2, 3, 16, 32]) {
		const bytes = Uint8Array.from({ length }, (_, i) => (i * 37 + 250) % 256);
		assert.deepEqual(hidden.fromBase64url(hidden.toBase64url(bytes)), bytes);
	}
	for (const bad of ['A', 'AB', 'ab+/', 'AA==', 'A A', 7, null]) assert.equal(hidden.fromBase64url(bad), null);
});

test('tokens and salts are random and well formed', () => {
	const tokens = new Set(Array.from({ length: 200 }, () => hidden.newToken()));
	assert.equal(tokens.size, 200);
	for (const token of tokens) assert.equal(tokenOf(`hidden/${token}`), token);
	assert.equal(new Set([...tokens].join('')).size, 36, 'the whole alphabet is used');
	assert.notEqual(hidden.newSalt(), hidden.newSalt());
	assert.equal(hidden.fromBase64url(hidden.newSalt()).length, 16);
});

test('the word index leads each word to its page, and says nothing without one', async () => {
	const [one, two, three] = await Promise.all(['below the brass lantern', 'the tide keeps its own ledger', 'under the harbor'].map((w) => hidden.deriveKey(w, FAST)));
	const keys = { version: 1, ...FAST, pages: [{ page: `hidden/${TOKEN_A}`, sealed: false, keys: [one, three] }, { page: `hidden/${TOKEN_B}`, sealed: true, keys: [two] }] };
	assert.deepEqual(hidden.keysProblems(keys), []);
	const index = await hidden.wordIndex(keys);
	assert.ok(hidden.isWordIndex(index));
	assert.deepEqual(index.entries, [...index.entries].sort());
	assert.equal(new Set(index.entries.map((e) => e.length)).size, 1);
	assert.deepEqual(await hidden.wordIndex(keys), index);
	assert.equal(await hidden.findPage(index, one), TOKEN_A);
	assert.equal(await hidden.findPage(index, three), TOKEN_A);
	assert.equal(await hidden.findPage(index, two), TOKEN_B);
	assert.equal(await hidden.findPage(index, await hidden.deriveKey('below the brass', FAST)), null);
	assert.doesNotMatch(JSON.stringify(index), new RegExp(`hidden|${TOKEN_A}|${TOKEN_B}`));

	const empty = await hidden.wordIndex(hidden.NO_KEYS);
	assert.ok(hidden.isWordIndex(empty));
	assert.deepEqual(empty.entries, []);
	assert.deepEqual(hidden.keysProblems(hidden.NO_KEYS), []);
});

test('an entry that leads anywhere but a hidden page is ignored', async () => {
	const key = await hidden.deriveKey('below the brass lantern', FAST);
	for (const go of ['https://example.com/hidden/k3v9q2m7x8p4t6wa/', '/iridian-portal/', '/iridian-portal/people/orla/', `/iridian-portal/hidden/${TOKEN_A}/../../x/`, `/other-portals/hidden/${TOKEN_A}/`, `/iridian-portal/hidden/${TOKEN_A}`, null, 7]) {
		assert.equal(await hidden.findPage({ entries: [await hidden.encrypt(JSON.stringify({ go }), key)] }, key), null);
	}
	for (const text of ['', 'null', 'not json', '[]']) assert.equal(await hidden.findPage({ entries: [await hidden.encrypt(text, key)] }, key), null);
});

test('a malformed index, keys file, or sealed file is refused', async () => {
	const key = await hidden.deriveKey('below the brass lantern', FAST);
	const page = { page: `hidden/${TOKEN_A}`, sealed: true, keys: [key] };
	const file = (over = {}) => ({ version: 1, ...FAST, pages: [page], ...over });
	const code = (data) => hidden.keysProblems(data).join();
	assert.equal(code(file()), '');
	for (const bad of [null, [], 'x', file({ version: 2 }), file({ salt: 'AAAA' }), file({ iterations: 1 }), file({ iterations: 1e9 }), file({ pages: {} }), file({ extra: 1 }), file({ pages: [{ ...page, word: 'x' }] }), file({ pages: [{ ...page, page: 'people/orla' }] }), file({ pages: [{ ...page, keys: ['the tide'] }] }), file({ pages: [null] })]) assert.equal(code(bad), 'keys:schema');
	assert.equal(code(file({ pages: [{ ...page, keys: [] }] })), 'keys:sealed');
	assert.equal(code(file({ pages: [page, { ...page, page: `hidden/${TOKEN_B}` }] })), 'keys:duplicate');
	assert.equal(code(file({ pages: [{ ...page, sealed: false, keys: [] }, { ...page, sealed: false, keys: [] }] })), 'keys:duplicate');

	const index = await hidden.wordIndex(file());
	for (const bad of [null, { ...index, v: 2 }, { ...index, pages: [] }, { ...index, entries: ['AAAA'] }, { ...index, salt: '' }, { ...index, iterations: 0 }, { v: 1, salt: index.salt, iterations: 1000 }]) assert.equal(hidden.isWordIndex(bad), false);

	const blob = await hidden.sealRecord('<p>Hello</p>', key);
	assert.ok(hidden.isSealedRecord(blob));
	assert.equal(await hidden.openRecord(blob, key), '<p>Hello</p>');
	for (const bad of [null, {}, { ...blob, v: 2 }, { ...blob, html: 'x' }, { v: 1, data: 'AAAA' }]) {
		assert.equal(hidden.isSealedRecord(bad), false);
		assert.equal(await hidden.openRecord(bad, key), null);
	}
});

// ---------------------------------------------------------------------------
// The content model and the page rules

const page = (fields, body = 'Text.') => source({ title: 'The Tide Cellar', category: 'place', ...fields }, body);
const codes = (rel, text) => [...new Set(checkCompiledPage(rel, text).issues.map((i) => i.code))];

test('a hidden page lives at hidden/ and a token, and nothing else does', () => {
	assert.ok(SOURCE_FIELDS.includes('access'));
	assert.equal(expectedFolder({ category: 'place', access: 'unlisted' }), 'hidden');
	assert.equal(expectedSlug({ title: 'The Tide Cellar', category: 'place', access: 'sealed' }), null);
	for (const slug of ['hidden', 'hidden/', 'hidden/short', `hidden/${TOKEN_A}/x`, `hidden/${TOKEN_A.toUpperCase()}`, `places/${TOKEN_A}`, null]) assert.equal(isHiddenSlug(slug), false);
	for (const access of ['unlisted', 'sealed']) {
		assert.deepEqual(codes(`hidden/${TOKEN_A}.md`, page({ access })), []);
		assert.deepEqual(codes('places/the-tide-cellar.md', page({ access })), ['schema:slug']);
		assert.deepEqual(codes('hidden/the-tide-cellar.md', page({ access })), ['schema:slug']);
	}
	assert.deepEqual(codes(`hidden/${TOKEN_A}.md`, page({})), ['schema:slug']);
	assert.deepEqual(codes('places/the-tide-cellar.md', page({})), []);
	assert.deepEqual(codes(`hidden/${TOKEN_A}.md`, page({ access: 'secret' })), ['schema:access']);
});

test('session, hero, and party pages and the landing page cannot be hidden', () => {
	const at = `hidden/${TOKEN_A}.md`;
	assert.deepEqual(codes(at, source({ title: 'Session 1', category: 'session', session: 1, campaign: 'main', act: 'Act 1', access: 'unlisted' }, 'Text.')), ['schema:rule']);
	for (const category of ['hero', 'party']) assert.deepEqual(codes(at, source({ title: 'Wren', category, campaign: 'main', access: 'sealed' }, 'Text.')), ['schema:rule']);
	assert.deepEqual(codes('index.md', source({ title: 'Home', access: 'unlisted' }, 'Text.')), ['schema:rule']);
});

test('a sealed record holds no image, download, or skill tree; an unlisted page may', () => {
	const hash = 'a'.repeat(32);
	const image = `![The Tide Cellar](../../assets/images/${hash}.webp)`;
	const file = `[The map](/iridian-portal/downloads/${hash}/${TOKEN_A}.pdf)`;
	const tree = treeDirective(hash);
	const at = `hidden/${TOKEN_A}.md`;
	for (const media of [image, file]) {
		assert.deepEqual(codes(at, page({ access: 'sealed' }, media)), ['sealed:media']);
		assert.deepEqual(codes(at, page({ access: 'unlisted' }, media)), []);
	}
	assert.ok(codes(at, page({ access: 'sealed' }, `Text.\n\n${tree}\n\nMore.`)).includes('sealed:media'));
	assert.deepEqual(codes(at, page({ access: 'sealed' }, '`![code](x)` and a footnote.')), []);
});

// ---------------------------------------------------------------------------
// The source's field, and the slug

test('the ruling is the only source of access', () => {
	const plain = page({});
	const unlisted = accessSource(plain, 'unlisted');
	assert.match(unlisted, /^access: "unlisted"$/m);
	assert.equal(accessSource(unlisted, 'unlisted'), unlisted);
	assert.match(accessSource(unlisted, 'sealed'), /^access: "sealed"$/m);
	assert.equal(accessSource(unlisted, undefined), plain);
	assert.equal(accessSource(plain, undefined), plain);
	assert.equal(accessSource(page({ access: 'anything' }), undefined), plain);
	assert.equal(accessSource('no frontmatter', 'sealed'), 'no frontmatter');
});

test('a writer hears about an access the rulings do not set', () => {
	assert.equal(accessUnruled(page({}), undefined), false);
	assert.equal(accessUnruled(page({}), 'sealed'), false, 'the tooling adds it');
	assert.equal(accessUnruled(page({ access: 'sealed' }), 'sealed'), false);
	assert.equal(accessUnruled(page({ access: 'sealed' }), undefined), true);
	assert.equal(accessUnruled(page({ access: 'unlisted' }), 'sealed'), true);
	assert.equal(accessUnruled('no frontmatter', undefined), false);
});

test('a hidden page keeps its token until it is listed again', () => {
	const note = 'The Tide Cellar';
	const first = slugFor(note, page({ access: 'unlisted' }), undefined);
	assert.ok(isHiddenSlug(first));
	const entry = { status: 'published', slug: first };
	assert.equal(slugFor(note, page({ access: 'unlisted' }), entry), first);
	assert.equal(slugFor(note, page({ access: 'sealed', title: 'A Cellar' }), entry), first, 'a retitle, or sealing it, keeps the address');
	const listed = slugFor(note, page({}), entry);
	assert.equal(listed, 'places/the-tide-cellar');
	const again = slugFor(note, page({ access: 'unlisted' }), { status: 'published', slug: listed });
	assert.ok(isHiddenSlug(again));
	assert.notEqual(again, first);
	assert.equal(slugFor('Home', page({ access: 'unlisted' }), entry), 'index');
	assert.equal(slugFor(note, source({ title: 'X', category: 'nonsense', access: 'unlisted' }, 'Text.'), entry), null);
	assert.equal(slugFor(note, 'no frontmatter', entry), null);
});

// ---------------------------------------------------------------------------
// The rulings

const POLICY = `
- [[The Tide Cellar]]: Unlisted.
- [[Places/The Tide Cellar]]: word below the brass lantern
- [[The Tide Cellar]]: word "Under the Harbor"
- [[Orla's Last Letter]]: sealed
- [[Orla's Last Letter]]: word the tide keeps its own ledger
- [[Orla's Last Letter]]: a letter the party was given
`;
const titles = ['The Tide Cellar', "Orla's Last Letter", 'Harrowgate', 'Wren Ashdown', 'Home', 'The Grey Fleet'];
const resolveTitle = (t) => titles.find((x) => x.toLowerCase() === t.toLowerCase()) ?? null;
const rule = (text, o = {}) => hiddenRulings(parsePolicy(text), { resolveTitle, ...o });
const warned = (r) => r.warnings.map((w) => `${w.code} ${w.note}`).sort();

test('the three rulings are read, and give each hidden page its access and words', () => {
	const policy = parsePolicy(POLICY);
	assert.deepEqual(policy.counts.access, 2);
	assert.deepEqual(policy.counts.word, 3);
	assert.deepEqual(policy.rulings.map((r) => r.text), ['a letter the party was given']);
	const r = rule(POLICY);
	assert.deepEqual(r.access, { 'The Tide Cellar': 'unlisted', "Orla's Last Letter": 'sealed' });
	assert.deepEqual([...r.words], [['The Tide Cellar', ['belowthebrasslantern', 'undertheharbor']], ["Orla's Last Letter", ['thetidekeepsitsownledger']]]);
	assert.deepEqual(r.unsealable, {});
	assert.deepEqual(r.warnings, []);
});

test('sealed beats unlisted in either order, and exclude beats both', () => {
	assert.deepEqual(rule('- [[Harrowgate]]: sealed\n- [[Harrowgate]]: unlisted').access, { Harrowgate: 'sealed' });
	assert.deepEqual(rule('- [[Harrowgate]]: unlisted\n- [[Harrowgate]]: sealed').access, { Harrowgate: 'sealed' });
	const r = rule('- [[Harrowgate]]: sealed\n- [[Harrowgate]]: word the old north gate', { excluded: new Set(['Harrowgate']) });
	assert.deepEqual([r.access, [...r.words], r.unsealable, r.warnings], [{}, [], {}, []]);
});

test('a word that cannot be used is dropped, with a warning', () => {
	assert.deepEqual(warned(rule('- [[Harrowgate]]: unlisted\n- [[Harrowgate]]: word tide')), ['words:short Harrowgate']);
	assert.deepEqual(warned(rule(`- [[Harrowgate]]: unlisted\n- [[Harrowgate]]: word ${'tide '.repeat(30)}`)), ['words:long Harrowgate']);
	assert.deepEqual(warned(rule('- [[Harrowgate]]: word the old north gate')), ['words:listed Harrowgate']);
	assert.deepEqual(warned(rule('- [[Nowhere]]: unlisted\n- [[Nowhere]]: word the old north gate')), ['access:unknown-note Nowhere']);
	const shared = rule('- [[The Tide Cellar]]: unlisted\n- [[The Tide Cellar]]: word the old north gate\n- [[Harrowgate]]: sealed\n- [[Harrowgate]]: word The Old North Gate!');
	assert.deepEqual(warned(shared), ['words:duplicate Harrowgate']);
	assert.deepEqual([...shared.words.keys()], ['The Tide Cellar']);
	assert.deepEqual(shared.unsealable, { Harrowgate: 0 });
	const twice = rule('- [[Harrowgate]]: sealed\n- [[Harrowgate]]: word the old north gate\n- [[Harrowgate]]: word The Old, North Gate');
	assert.deepEqual([twice.unsealable, twice.warnings], [{}, []], 'the same word twice on one note is one word');
});

test('a sealed record needs exactly one word', () => {
	assert.deepEqual(rule('- [[Harrowgate]]: sealed').unsealable, { Harrowgate: 0 });
	assert.deepEqual(rule('- [[Harrowgate]]: sealed\n- [[Harrowgate]]: word the old north gate\n- [[Harrowgate]]: word the old south gate').unsealable, { Harrowgate: 2 });
	assert.deepEqual(rule('- [[Harrowgate]]: unlisted').unsealable, {});
});

test('a ruling on a page that cannot be hidden is ignored, with a warning', () => {
	const r = rule('- [[Home]]: sealed\n- [[Wren Ashdown]]: unlisted\n- [[Harrowgate]]: unlisted', { cannotHide: (n) => ['Home', 'Wren Ashdown'].includes(n) });
	assert.deepEqual(r.access, { Harrowgate: 'unlisted' });
	assert.deepEqual(warned(r), ['access:ineligible Home', 'access:ineligible Wren Ashdown']);
	assert.deepEqual(r.unsealable, {});
});

const PHRASE = 'grey sails at midnight';
// Near misses on any note.
const nearMisses = [
	`word: ${PHRASE}`,
	`word = ${PHRASE}`,
	`Words ${PHRASE}, other sails at noon`,
	`word of power ${PHRASE}`,
	`password ${PHRASE}`,
	`pass-phrase: ${PHRASE}`,
	`codeword ${PHRASE}`,
	`**word** ${PHRASE}`,
	`"word ${PHRASE}"`,
	`sealed, word ${PHRASE}`,
	`unlisted (word ${PHRASE})`,
	`seald, word ${PHRASE}`,
	`hidden; word ${PHRASE}`,
	`publish, sealed, word ${PHRASE}`,
	`known name, word ${PHRASE}`,
	`exclude, word ${PHRASE}`,
	`publish verbatim (given in [[Session 3]]), sealed, word ${PHRASE}`,
	`[[Harrowgate]]: word ${PHRASE}`,
	`- [[Harrowgate]]: word ${PHRASE}`,
	`word ${PHRASE} (given in [[Session 3]])`,
	`word ${PHRASE} %% found at the docks %%`,
].map((text) => `[[Harrowgate]]: ${text}`).concat(`[[Harrowgate]]#Old Town: word ${PHRASE}`, `[[Harrowgate]]#word: ${PHRASE}`, `[[Harrowgate#Word]]: ${PHRASE}`, `[[Harrowgate|The Gate]]: word ${PHRASE}`);
// Near misses only because the note is a hidden page's.
const looseMentions = [`the words are ${PHRASE}`, `magic words: ${PHRASE}`, `secret phrases = ${PHRASE}`, `the watchword is ${PHRASE}`, `the word is ${PHRASE}`, `secret word ${PHRASE}`, `its phrase is ${PHRASE}`, `publish verbatim (the word is ${PHRASE})`].map((text) => `[[Harrowgate]]: ${text}`);

const viewsOf = (policy) => [policyForGenerator(policy), publicLines(policy).join('\n'), stateLines(policy).join('\n'), rulingsFor(policy, 'Harrowgate').join('\n'), JSON.stringify([policy.rulings, policy.handouts, policy.known])];

test('words never reach the generator, the state, or any public view, however they are written', () => {
	for (const line of [`[[Harrowgate]]: word ${PHRASE}`, ...nearMisses, ...looseMentions]) {
		const text = `- [[Harrowgate]]: unlisted\n- ${line}\n- [[Harrowgate]]: the market is known`;
		const policy = parsePolicy(text);
		for (const view of [...viewsOf(policy), JSON.stringify(rule(text).warnings)]) assert.ok(!view.includes('grey sails'), line);
		assert.match(policyForGenerator(policy), /: unlisted\n.*: the market is known/);
		assert.equal(policy.lines.length, policy.types.length);
		assert.equal(Object.entries(policy.counts).reduce((n, [k, v]) => (k === 'other' ? n : n + v), 0), policy.lines.length);
	}
	for (const line of [...nearMisses, ...looseMentions]) assert.deepEqual(warned(rule(`- [[Harrowgate]]: unlisted\n- ${line}`)), ['access:form Harrowgate'], line);
	// On any other note too, for the clearer forms.
	for (const line of nearMisses) for (const view of viewsOf(parsePolicy(`- ${line}`))) assert.ok(!view.includes('grey sails'), line);
});

test('a page meant to be sealed is never quietly published in the open', () => {
	for (const text of ['publish verbatim (given in [[Session 3]]), sealed', 'publish verbatim (sealed)', 'publish verbatim, sealed (given in [[Session 3]])', 'publish verbatim, sealed, given in [[Session 3]]', 'publish verbatim, unlisted (given in [[Session 3]])', 'publish verbatim and sealed', 'publish verbatim (given in [[Session 3]]) and sealed', 'publish verbatim and sealed with a phrase', 'publish, unlisted', 'sealed until [[Session 9]]', 'unlisted for now', 'access: sealed', 'access = unlisted', 'hidden', 'Hidden.']) {
		const policy = parsePolicy(`- [[Harrowgate]]: ${text}`);
		assert.deepEqual([policy.hiddenForm, policy.handouts, policy.rulings], [[{ target: 'Harrowgate' }], [], []], text);
	}
});

test('an ordinary ruling that only mentions a word or a seal stays an ordinary ruling', () => {
	for (const text of ['the sealed door is known', 'the gate, sealed since [[Session 2]], is known', 'wordless, as the party knows', 'the inscription’s words are known', 'phrase it as a rumor', 'backstory known as of [[Session 3]]', 'her last words to Wren are party-known', 'publish the toast, word for word', 'publish the song, words and all', 'word for word, as Wren read it out', 'the inscription (words only) is known', 'the vault, sealed, is known', 'the tomb is known: sealed', 'the hidden stair is known', 'the passwords are known']) {
		// On a hidden page's note as well.
		assert.deepEqual(parsePolicy(`- [[Harrowgate]]: ${text}`).rulings.map((r) => r.text), [text], text);
		assert.deepEqual(parsePolicy(`- [[Harrowgate]]: unlisted\n- [[Harrowgate]]: ${text}`).rulings.map((r) => r.text), [text], text);
	}
	for (const text of ['publish verbatim, word for word (given in [[Session 3]])', 'publish verbatim (the sealed letter from [[Session 3]])']) {
		assert.deepEqual(parsePolicy(`- [[Harbor Letter]]: ${text}`).handouts, [{ target: 'Harbor Letter', text }]);
	}
	// On a hidden page's note too, unless it could be giving the word.
	const plain = 'physical description: his parting words, and the phrases carved on the gate, are known';
	assert.deepEqual(parsePolicy(`- [[Harrowgate]]: sealed\n- [[Harrowgate]]: word ${PHRASE}\n- [[Harrowgate]]: ${plain}`).rulings.map((r) => r.text), [plain]);
	const verbatim = 'publish verbatim (given in [[Session 3]])';
	assert.deepEqual(parsePolicy(`- [[Harbor Letter]]: ${verbatim}\n- [[Harbor Letter]]: sealed\n- [[Harbor Letter]]: word ${PHRASE}`).handouts, [{ target: 'Harbor Letter', text: verbatim }]);
});

test('a ruling that repeats a word of power is private too, whichever note it is on', () => {
	const words = '- [[The Tide Cellar]]: unlisted\n- [[The Tide Cellar]]: word grey sails at midnight\n- [[Harrowgate]]: unlisted\n- [[Harrowgate]]: word lantern\n';
	for (const [line, note] of [
		['[[The Brass Lantern]]: a door to [[The Tide Cellar]]; Grey-Sails at midnight opens it', 'The Brass Lantern'],
		['[[The Tide Cellar]]: opens with GREY SAILS, at midnight', 'The Tide Cellar'],
		['[[Harrowgate]]: opens with lantern', 'Harrowgate'],
	]) {
		const text = `${words}- ${line}`;
		assert.deepEqual(warned(rule(text)), [`words:repeated ${note}`], line);
		for (const view of viewsOf(parsePolicy(text))) assert.ok(!/grey.?sails|opens with/i.test(view), line);
	}
	// As whole words only: "the ronin" doesn't hold "heron".
	assert.equal(parsePolicy('- [[Harrowgate]]: unlisted\n- [[Harrowgate]]: word heron\n- [[Harrowgate]]: the ronin she met is known').rulings.length, 1);
	const { words: all } = parsePolicy(`${words}- [[Orla Venn]]: word abc`);
	assert.deepEqual(wordsRepeated(all, 'The Brass Lantern', 'Opens with grey\nsails at midnight; a lantern; abc'), ['The Tide Cellar']);
	assert.deepEqual(wordsRepeated(all, 'harrowgate', 'A lantern, and *grey* sails'), ['Harrowgate']);
	// A short word is an ordinary word on any other note, and a note's own name is no ruling's text.
	const door = 'a secret door to [[The Tide Cellar]] on “the lantern stairs”';
	assert.deepEqual(parsePolicy(`${words}- [[The Brass Lantern]]: ${door}`).rulings.map((r) => r.text), [door]);
	assert.equal(parsePolicy('- [[The Brass Lantern]]: sealed\n- [[The Brass Lantern]]: word the brass lantern\n- [[The Brass Lantern]]: the sign is known').rulings.length, 1);
});

test('an access line is told apart, so it can re-queue nothing', () => {
	for (const line of ['- [[Harrowgate]]: unlisted', '* [[Places/Harrowgate]]: Sealed.']) assert.ok(isAccessLine(line));
	for (const line of ['- [[Harrowgate]]: exclude', '- party: [[Wren]]', '- [[Harrowgate]]: the market is known', 'unlisted', '']) assert.ok(!isAccessLine(line));
});

// ---------------------------------------------------------------------------
// The keys file

test('the keys file holds keys, never words, and unchanged rulings leave it as it is', async () => {
	const { words } = rule(POLICY);
	const pages = [
		{ note: "Orla's Last Letter", slug: `hidden/${TOKEN_B}`, data: { access: 'sealed' } },
		{ note: 'Harrowgate', slug: 'places/harrowgate', data: {} },
		{ note: 'The Tide Cellar', slug: `hidden/${TOKEN_A}`, data: { access: 'unlisted' } },
	];
	const keys = await buildKeys({ pages, words, iterations: 1000 });
	assert.deepEqual(hidden.keysProblems(keys), []);
	assert.deepEqual(keys.pages.map((p) => [p.page, p.sealed, p.keys.length]), [[`hidden/${TOKEN_A}`, false, 2], [`hidden/${TOKEN_B}`, true, 1]]);
	assert.doesNotMatch(formatKeys(keys), /tide|lantern|harbor/i);
	assert.equal(await hidden.findPage(await hidden.wordIndex(keys), await hidden.deriveKey('Under the harbor', keys)), TOKEN_A);

	const dir = await mkdtemp(path.join(os.tmpdir(), 'portal-keys-'));
	cleanup.push(dir);
	assert.equal(await readKeys(dir), null);
	assert.equal(await writeKeys(dir, keys), true);
	const previous = await readKeys(dir);
	assert.deepEqual(previous, keys);
	const before = await readFile(path.join(dir, KEYS_FILE), 'utf8');
	assert.equal(await writeKeys(dir, await buildKeys({ pages: [...pages].reverse(), words, previous, iterations: 1000 })), false);
	assert.equal(await readFile(path.join(dir, KEYS_FILE), 'utf8'), before);
	assert.equal(hiddenLine(hiddenCounts(keys)), '2 hidden pages (1 sealed), 3 words');
	assert.equal(hiddenLine(hiddenCounts(null)), '0 hidden pages (0 sealed), 0 words');
});

test('there is no keys file until something is hidden, and it keeps its salt after', async () => {
	const dir = await mkdtemp(path.join(os.tmpdir(), 'portal-keys-'));
	cleanup.push(dir);
	assert.equal(await buildKeys({ pages: [], words: new Map() }), null);
	assert.equal(await writeKeys(dir, null), false);
	await assert.rejects(stat(path.join(dir, KEYS_FILE)), { code: 'ENOENT' });
	const none = await buildKeys({ pages: [], words: new Map(), previous: { ...FAST } });
	assert.deepEqual([none.salt, none.pages], [FAST.salt, []]);
	for (const bad of ['', '{', '{}', null]) assert.equal(parseKeys(bad), null);
	// A broken file would fail the build, so it's replaced even with nothing hidden.
	await mkdir(path.join(dir, 'assets'));
	await writeFile(path.join(dir, KEYS_FILE), '{');
	assert.equal(await writeKeys(dir, null), true);
	assert.deepEqual((await readKeys(dir)).pages, []);
	assert.equal(await writeKeys(dir, null), false);
});

test('a sealed page with no word cannot reach the keys file', async () => {
	await assert.rejects(buildKeys({ pages: [{ note: 'X', slug: `hidden/${TOKEN_A}`, data: { access: 'sealed' } }], words: new Map(), iterations: 1000 }), { code: 'keys:sealed' });
});
