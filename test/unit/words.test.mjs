// The word index, the search box's listener, the seal, and which links get a
// preview, without a browser (src/site/word-index.mjs; src/scripts/words.js,
// sealed.js, keyring.js, and preview-slug.js; docs/specs/hidden-records.md).

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { deriveKey, findPage, isWordIndex, newSalt, sealRecord, wordIndex } from '../../src/lib/hidden.mjs';
import { forget, getJson, keep, recall, remember } from '../../src/scripts/keyring.js';
import { previewSlug } from '../../src/scripts/preview-slug.js';
import { AWAY, HOLDS, takeWords, tryHeld, tryKey, tryWord } from '../../src/scripts/sealed.js';
import { answerCard, listen } from '../../src/scripts/words.js';
import { publicWordIndex } from '../../src/site/word-index.mjs';

const TOKEN = 'k3v9q2m7x8p4t6wa';
const salted = { salt: newSalt(), iterations: 1_000 };
const key = await deriveKey('a lantern under the water', salted);
const index = await wordIndex({ ...salted, pages: [{ page: `hidden/${TOKEN}`, sealed: false, keys: [key] }] });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Wait for something to happen, however slow the machine: a derivation takes as long as it takes. */
async function until(happened) {
	for (const start = Date.now(); !happened(); await sleep(5)) assert.ok(Date.now() - start < 10_000, 'it never happened');
}

test('the public index: only the words of pages in this build, and an error that quotes nothing', async () => {
	const gone = 'a1b2c3d4e5f6g7h8';
	const goneKey = await deriveKey('a page taken down', salted);
	const keys = { version: 1, ...salted, pages: [{ page: `hidden/${TOKEN}`, sealed: false, keys: [key] }, { page: `hidden/${gone}`, sealed: true, keys: [goneKey] }] };
	const both = await publicWordIndex(JSON.stringify(keys), [`hidden/${TOKEN}`, `hidden/${gone}`]);
	assert.equal(await findPage(both, goneKey), gone);
	const one = await publicWordIndex(JSON.stringify(keys), [`hidden/${TOKEN}`]);
	assert.equal(one.entries.length, 1);
	assert.equal(await findPage(one, key), TOKEN);
	assert.equal(await findPage(one, goneKey), null);
	// With no keys file there's still an index, with nothing in it.
	const none = await publicWordIndex(undefined, []);
	assert.ok(isWordIndex(none));
	assert.deepEqual(none.entries, []);
	for (const text of ['', '{"salt":"quoted"', '{"salt":"quoted"}', 'null']) await assert.rejects(publicWordIndex(text, []), { message: 'words.json: the keys file is not sound (keys:schema)' });
});

test('previews: a page of the site has one; a door, a download, and the page itself have none', () => {
	const here = 'https://example.test/iridian-portal/places/harrowgate/#overview';
	const slug = (href) => previewSlug(href, here);
	assert.equal(slug('/iridian-portal/people/orla-venn/'), 'people/orla-venn');
	assert.equal(slug('/iridian-portal/people/orla-venn/#early-life'), 'people/orla-venn');
	for (const door of [`/iridian-portal/hidden/${TOKEN}/`, `/iridian-portal/hidden/${TOKEN}`, `/iridian-portal/hidden/${TOKEN}/#overview`]) assert.equal(slug(door), null, door);
	for (const href of ['', '#overview', '/iridian-portal/', '/iridian-portal/places/harrowgate/#history', '/iridian-portal/downloads/a/b.pdf', '/elsewhere/', 'https://example.org/iridian-portal/people/orla-venn/', '/iridian-portal/%E0%A4%A/']) assert.equal(slug(href), null, href);
});

/** A listener with short pauses, and everything it answered. */
function listener(options = {}) {
	const answers = [];
	const calls = { load: 0, derive: [] };
	const hear = listen({
		load: async () => {
			calls.load += 1;
			return index;
		},
		answer: (found) => answers.push(found),
		pause: 10,
		derive: (word, data) => {
			calls.derive.push(word);
			return deriveKey(word, data);
		},
		...options,
	});
	return { hear, answers, calls };
}

test('a word that leads somewhere is answered, once the reader stops typing', async () => {
	const { hear, answers, calls } = listener();
	hear('A lantern');
	hear('A lantern under the Water!');
	assert.deepEqual(answers, [null, null]);
	await until(() => answers.length > 2);
	assert.deepEqual(answers, [null, null, { token: TOKEN, key }]);
	// Only the settled term was derived, and the index was fetched once.
	assert.deepEqual(calls, { load: 1, derive: ['alanternunderthewater'] });
	// The same word, spelled another way, changes nothing.
	hear('a lantern  under the water ');
	await sleep(40);
	assert.equal(answers.length, 3);
	// Another term takes the answer away; the first again needs no new derivation.
	hear('a lantern under the waters');
	assert.equal(answers.at(-1), null);
	await until(() => calls.derive.length === 2);
	hear('a lantern under the water');
	await until(() => answers.at(-1) !== null);
	assert.deepEqual(answers.at(-1), { token: TOKEN, key });
	assert.equal(calls.derive.length, 2);
});

test('a slow derivation for an old term is never shown for a newer one', async () => {
	const { hear, answers } = listener({
		derive: async (word, data) => {
			if (word.startsWith('alantern')) await sleep(80);
			return deriveKey(word, data);
		},
	});
	hear('a lantern under the water');
	await sleep(30);
	hear('something else');
	await sleep(120);
	assert.ok(answers.every((a) => a === null));
	// Cleared while it's still at work, too.
	hear('a lantern under the water');
	hear('');
	await sleep(120);
	assert.ok(answers.every((a) => a === null));
});

test('no index, no entries, a broken derivation, and a term of the wrong length: no answer, and no error', async () => {
	for (const options of [{ load: async () => null }, { load: async () => ({ ...index, entries: [] }) }, { derive: () => Promise.reject(new Error('no crypto')) }]) {
		const { hear, answers } = listener(options);
		hear('a lantern under the water');
		await sleep(40);
		assert.deepEqual(answers, [null]);
	}
	const { hear, calls } = listener();
	hear('');
	hear('!!');
	assert.equal(calls.load, 0, 'nothing is fetched until there is a term');
	hear('lamp');
	hear('x'.repeat(81));
	await sleep(40);
	assert.deepEqual(calls.derive, []);
});

test('the seal: the right word opens it, a wrong one leaves it, and a missing file says so', async () => {
	const files = { index: async () => index, record: async () => sealRecord('<p>What it says.</p>', key) };
	assert.deepEqual(await tryWord('A Lantern, under the water', files), { html: '<p>What it says.</p>', key });
	assert.equal(await tryWord('a lantern under the sea', files), HOLDS);
	assert.equal(await tryKey(await deriveKey('another word', salted), files), HOLDS);
	assert.equal(await tryWord('a lantern under the water', { ...files, index: async () => null }), AWAY);
	assert.equal(await tryWord('a lantern under the water', { ...files, record: async () => null }), AWAY);
	// Too short to be a word: refused without a fetch.
	assert.equal(await tryWord('lamp', { index: () => assert.fail('fetched') }), HOLDS);
});

test('the seal: only the latest word is answered, and an empty one is nothing to try', async () => {
	const told = [];
	const tried = [];
	const slow = { first: 40, second: 5, third: 1 };
	const submit = takeWords({
		attempt: async (word) => {
			tried.push(word);
			await sleep(slow[word]);
			if (word === 'third') throw new Error('no crypto');
			return word;
		},
		tell: (result) => told.push(result),
	});
	await Promise.all([submit('first'), submit('second')]);
	assert.deepEqual(told, ['second']);
	await submit(' !');
	assert.deepEqual(tried, ['first', 'second']);
	// A word that couldn't be tried isn't called wrong.
	await submit('third');
	assert.deepEqual(told, ['second', AWAY]);
});

test('a loader keeps what it got, and tries again after getting nothing', async () => {
	const results = [null, { v: 1 }, { v: 2 }];
	const load = keep(async () => results.shift());
	assert.equal(await load(), null);
	assert.deepEqual(await load(), { v: 1 });
	assert.deepEqual(await load(), { v: 1 });
});

const { fetch } = globalThis;
const stored = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
const use = (value) => Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, ...value });
/** A sessionStorage that works. Returns what it holds. */
function store() {
	const items = new Map();
	use({ value: { getItem: (k) => items.get(k) ?? null, setItem: (k, v) => items.set(k, v), removeItem: (k) => items.delete(k) } });
	return items;
}
afterEach(() => {
	globalThis.fetch = fetch;
	if (stored) Object.defineProperty(globalThis, 'sessionStorage', stored);
	else delete globalThis.sessionStorage;
	delete globalThis.document;
});

test('getJson gives null for anything but a sound file', async () => {
	const answer = (body, status = 200) => {
		globalThis.fetch = async () => new Response(body, { status });
		return getJson('/words.json', (data) => data?.v === 1);
	};
	assert.deepEqual(await answer('{"v":1}'), { v: 1 });
	assert.equal(await answer('{"v":1}', 404), null);
	assert.equal(await answer('{'), null);
	assert.equal(await answer('{"v":2}'), null);
	globalThis.fetch = () => Promise.reject(new TypeError('offline'));
	assert.equal(await getJson('/words.json', () => true), null);
});

test('a key is kept for the tab, and forgotten; storage that throws changes nothing', () => {
	const items = store();
	assert.deepEqual(recall(TOKEN), { key: null, broken: false });
	remember(TOKEN, key);
	assert.deepEqual(recall(TOKEN), { key, broken: false });
	remember(TOKEN, key, { broken: true });
	remember(TOKEN, key);
	assert.deepEqual(recall(TOKEN), { key, broken: true }, 'a broken seal stays broken');
	forget(TOKEN);
	assert.equal(items.size, 0);
	items.set(`portal-key:${TOKEN}`, 'not a key');
	assert.equal(recall(TOKEN).key, null);

	const refuse = () => {
		throw new Error('refused');
	};
	for (const broken of [{ get: refuse }, { value: { getItem: refuse, setItem: refuse, removeItem: refuse } }]) {
		use(broken);
		remember(TOKEN, key, { broken: true });
		forget(TOKEN);
		assert.deepEqual(recall(TOKEN), { key: null, broken: false });
	}
});

test('a held key that no longer fits is forgotten; one that could not be tried is kept', async () => {
	const items = store();
	const record = async () => sealRecord('<p>What it says.</p>', key);
	remember(TOKEN, key, { broken: true });
	assert.deepEqual(await tryHeld(TOKEN, key, { record }), { html: '<p>What it says.</p>', key });
	assert.equal(await tryHeld(TOKEN, key, { record: async () => null }), AWAY);
	assert.deepEqual(recall(TOKEN), { key, broken: true });
	const stale = await deriveKey('the word it had before', salted);
	remember(TOKEN, stale);
	assert.equal(await tryHeld(TOKEN, stale, { record }), HOLDS);
	assert.equal(items.size, 0);
});

test('the answer: one link to the page, and following it keeps the key for the tab', () => {
	const items = store();
	// As much of an element as the answer uses.
	const element = (tag) => ({ tag, children: [], on: {}, append(...nodes) { this.children.push(...nodes); }, addEventListener(type, run) { this.on[type] = run; } });
	globalThis.document = { createElement: element };
	const [line, link] = answerCard({ token: TOKEN, key }).children;
	assert.equal(line.textContent, 'Something answers.');
	assert.deepEqual([link.tag, link.href, link.textContent], ['a', `/iridian-portal/hidden/${TOKEN}/`, 'Follow it']);
	assert.equal(items.size, 0, 'nothing is kept until it is followed');
	link.on.click();
	assert.equal(recall(TOKEN).key, key);
});
