import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileSources } from '../../scripts/compile.mjs';
import { loadWorld, registryOf, source } from '../helpers.mjs';

const today = '2026-11-28';
const ally = (body, extra = {}) => source({ title: 'Test Page', category: 'ally', ...extra }, body);

/** Compile one page `Test` next to a published `Target` page. */
function compileOne(body, { registry = registryOf([{ name: 'Target Name', note: 'Target Name' }, 'Known']), manifest = {}, status = 'published', previous, extra } = {}) {
	const result = compileSources({
		sources: [
			{ note: 'Test', text: ally(body, extra) },
			{ note: 'Target Name', text: source({ title: 'Target Name', category: 'ally' }, '## Early Life\n\nText.\n\n## Early Life\n\nAgain.') },
		],
		manifest: {
			Test: { status, slug: 'people/test-page' },
			'Target Name': { status: 'published', slug: 'people/target-name' },
			'Hidden Note': { status: 'excluded' },
			'Held Note': { status: 'held' },
			'Old Name': { status: 'renamed', renamed_to: 'Target Name' },
			...manifest,
		},
		registry,
		previous,
		today,
	});
	const page = result.pages.find((p) => p.note === 'Test');
	const failure = result.failures.find((f) => f.note === 'Test');
	return { page, failure, codes: failure?.issues.map((i) => i.code) ?? [], result };
}

test('labeled links resolve to published pages, or fall back to the label', () => {
	const { page } = compileOne('See [[Target Name|the friend]], [[Hidden Note|a stranger]], and [[Held Note|someone]].');
	assert.match(page.body, /See \[the friend\]\(\/iridian-portal\/people\/target-name\/\), a stranger, and someone\./);
	assert.doesNotMatch(page.text, /Hidden Note|Held Note/);
});

test('links resolve case-insensitively and through renames', () => {
	const { page } = compileOne('[[target name|one]] and [[Old Name|two]] and [[Folder/Target Name.md|three]]');
	assert.equal((page.body.match(/\(\/iridian-portal\/people\/target-name\/\)/g) ?? []).length, 3);
	assert.doesNotMatch(page.text, /Old Name/);
});

test('bare links: registry names resolve, hidden names hold the page', () => {
	const ok = compileOne('[[Target Name]] and [[Known]].');
	assert.match(ok.page.body, /\[Target Name\]\(\/iridian-portal\/people\/target-name\/\) and Known\./);

	const bad = compileOne('Secretly [[Hidden Note]].');
	assert.equal(bad.page, undefined);
	assert.deepEqual(bad.codes, ['links:bare-hidden']);
});

test('bare links to structural titles (session citations) are allowed', () => {
	const { page, codes } = compileOne('Cited ([[Session 9]]).', { registry: registryOf(['Target Name'], ['Session 9']) });
	assert.deepEqual(codes, []);
	assert.match(page.body, /Cited \(Session 9\)\./);
});

test('deterministic pages are exempt from the bare-link rule', () => {
	const { page, codes } = compileOne('A recap names [[Hidden Note]].', { status: 'deterministic' });
	assert.deepEqual(codes, []);
	assert.match(page.body, /names Hidden Note\./);
});

test('heading links get an anchor only when the heading exists', () => {
	const { page } = compileOne('[[Target Name#Early Life|a]] [[Target Name#Secret Past|b]] [[#Mine|c]] [[#Nope|d]]\n\n## Mine');
	assert.match(page.body, /\[a\]\(\/iridian-portal\/people\/target-name\/#early-life\)/);
	assert.match(page.body, /\[b\]\(\/iridian-portal\/people\/target-name\/\)/);
	assert.match(page.body, /\[c\]\(#mine\) d/);
	assert.doesNotMatch(page.text, /secret-past|Secret Past/i);
});

test('aside titles are escaped; bracketed link labels are left for the checks', () => {
	const { page } = compileOne('> [!note] A [bracketed] title\n> x\n\n[[Target Name|the [bracketed] one]]');
	assert.match(page.body, /:::note\[A \\\[bracketed\\\] title\]/);
	// Not a wikilink the compiler recognizes, so the raw `[[` survives and the
	// structure check holds the page.
	assert.match(page.body, /\[\[Target Name\|the \[bracketed\] one\]\]/);
});

test('callouts become asides, nested, with titles and fold markers', () => {
	const body = [
		'Intro.',
		'> [!tip]- Folded [[Target Name|friend]] tip',
		'> Tip body.',
		'',
		'> [!WARNING]',
		'> Outer.',
		'>',
		'> > [!note] Inner',
		'> > Inner body.',
		'',
		'> A plain quote stays a quote.',
	].join('\n');
	const { page, codes } = compileOne(body);
	assert.deepEqual(codes, []);
	// A folded callout renders collapsed (SPEC §5.2).
	assert.match(page.body, /Intro\.\n\n:::tip\[Folded friend tip\]\{collapsed\}\nTip body\.\n:::/);
	assert.match(page.body, /::::caution\[Warning\]\nOuter\.\n\n:::note\[Inner\]\nInner body\.\n:::\n::::/);
	assert.match(page.body, /> A plain quote stays a quote\./);
});

test('secret and unknown callouts hold the page', () => {
	assert.deepEqual(compileOne('> [!secret] Truth\n> Hidden.').codes, ['callout:secret']);
	assert.deepEqual(compileOne('> [!SECRET]-\n> Hidden.').codes, ['callout:secret']);
	assert.deepEqual(compileOne('> [!quote] Original vault note\n> x').codes, ['callout:unknown-type']);
});

test('hidden names in aside titles and descriptions follow the bare-link rule', () => {
	assert.deepEqual(compileOne('> [!note] About [[Hidden Note]]\n> x').codes, ['links:bare-hidden']);
	assert.deepEqual(compileOne('x', { extra: { description: 'Knows [[Hidden Note]].' } }).codes, ['links:bare-hidden']);
	const { page } = compileOne('x', { extra: { description: 'Friend of [[Hidden Note|a stranger]].' } });
	assert.equal(page.data.description, 'Friend of a stranger.');
});

test('embeds are stripped; code is left alone', () => {
	const { page, result } = compileOne('![[portrait.png]]\nText ![[Target Name]] here.\n\n```\n[[Target Name|code]]\n> [!secret]\n```');
	assert.equal(result.stats.embedsStripped, 2);
	assert.match(page.body, /^Text {2}here\./m);
	assert.match(page.body, /```\n\[\[Target Name\|code\]\]\n> \[!secret\]\n```/);
});

test('source problems hold the page', () => {
	assert.deepEqual(compileOne('x', { extra: { tags: 'npc' } }).codes, ['source:unknown-field']);
	assert.deepEqual(compileOne('x', { extra: { title: 'A [[Link]]' } }).codes, ['source:link-in-title']);
	const missing = compileSources({ sources: [{ note: 'Nope', text: ally('x') }], manifest: {}, registry: registryOf([]), today });
	assert.deepEqual(missing.failures[0].issues.map((i) => i.code), ['manifest:missing']);
	const excluded = compileSources({ sources: [{ note: 'Nope', text: ally('x') }], manifest: { Nope: { status: 'excluded', slug: 'people/x' } }, registry: registryOf([]), today });
	assert.deepEqual(excluded.failures[0].issues.map((i) => i.code), ['manifest:status']);
	const unparsable = compileSources({ sources: [{ note: 'Nope', text: 'no frontmatter' }], manifest: { Nope: { status: 'published', slug: 'people/x' } }, registry: registryOf([]), today });
	assert.deepEqual(unparsable.failures[0].issues.map((i) => i.code), ['source:frontmatter:missing']);
});

test('an effect is copied from the source to the compiled page', () => {
	const { page, codes } = compileOne('A ██████ name and ~~a struck phrase~~.', { extra: { effect: 'corrupted' } });
	assert.deepEqual(codes, []);
	assert.match(page.text, /^effect: "corrupted"\nlastUpdated: 2026-11-28\n---$/m);
	assert.match(page.text, /A ██████ name and ~~a struck phrase~~\./);
	// The compiler only copies the field; the schema check holds an unknown value.
	assert.match(compileOne('x', { extra: { effect: 'melting' } }).page.text, /^effect: "melting"$/m);
	assert.doesNotMatch(compileOne('x').page.text, /effect/);
});

test('pages that share a slug are both held', () => {
	const { failures } = compileSources({
		sources: [{ note: 'A', text: ally('x') }, { note: 'B', text: ally('y') }],
		manifest: { A: { status: 'published', slug: 'people/test-page' }, B: { status: 'published', slug: 'people/test-page' } },
		registry: registryOf([]),
		today,
	});
	assert.deepEqual(failures.map((f) => f.issues[0].code), ['manifest:duplicate-slug', 'manifest:duplicate-slug']);
});

test('a held or excluded page is not linked to', () => {
	const { result } = compileOne('x');
	const linking = compileSources({
		sources: [
			{ note: 'Test', text: ally('[[Target Name|friend]]') },
			{ note: 'Target Name', text: source({ title: 'Target Name', category: 'ally' }, '[[Hidden Note]]') },
		],
		manifest: { Test: { status: 'published', slug: 'people/test-page' }, 'Target Name': { status: 'published', slug: 'people/target-name' } },
		registry: registryOf([]),
		today,
	});
	assert.ok(result.pages.length === 2);
	assert.equal(linking.pages.length, 1);
	assert.match(linking.pages[0].body, /^friend$/m);
	const excluded = compileSources({
		sources: [{ note: 'Test', text: ally('[[Target Name|friend]]') }, { note: 'Target Name', text: source({ title: 'Target Name', category: 'ally' }, 'x') }],
		manifest: { Test: { status: 'published', slug: 'people/test-page' }, 'Target Name': { status: 'published', slug: 'people/target-name' } },
		registry: registryOf([]),
		today,
		exclude: new Set(['Target Name']),
	});
	assert.match(excluded.pages[0].body, /^friend$/m);
});

test('lastUpdated changes only when the compiled page changes', () => {
	const first = compileOne('Same text.').page;
	assert.match(first.text, /lastUpdated: 2026-11-28/);
	const older = first.text.replace('lastUpdated: 2026-11-28', 'lastUpdated: 2026-01-05');
	const previous = new Map([['people/test-page', older]]);
	const same = compileOne('Same text.', { previous }).page;
	assert.equal(same.text, older);
	assert.equal(same.changed, false);
	const changed = compileOne('New text.', { previous }).page;
	assert.match(changed.text, /lastUpdated: 2026-11-28/);
	assert.equal(changed.changed, true);
});

test('the fixture world compiles with no failures and no hidden names', async () => {
	const world = await loadWorld();
	const { pages, failures } = compileSources({ ...world, today });
	assert.deepEqual(failures, []);
	assert.equal(pages.length, world.sources.length);
	for (const page of pages) {
		for (const name of world.hiddenNames) {
			assert.ok(!page.text.toLowerCase().includes(name.toLowerCase()), `${page.slug} contains a hidden name`);
		}
		assert.doesNotMatch(page.text, /\[\[|\[!/);
	}
});

test('a bare same-page heading link must name a heading on the page', () => {
	assert.deepEqual(compileOne('See [[#Vault Only Heading]] here.').codes, ['links:bare-hidden']);
	assert.deepEqual(compileOne('x', { extra: { description: 'See [[#Vault Only Heading]].' } }).codes, ['links:bare-hidden']);
	const { page, codes } = compileOne('See [[#Mine]].\n\n## Mine');
	assert.deepEqual(codes, []);
	assert.match(page.body, /See \[Mine\]\(#mine\)\./);
});

test('a held page keeps its last compiled version and stays a link target', () => {
	const old = compileOne('Old text.\n\n## Old Heading').page.text;
	const previous = new Map([['people/test-page', old]]);
	const result = compileSources({
		sources: [
			{ note: 'Test', text: ally('> [!example]\n> An unknown callout type.') },
			{ note: 'Other', text: source({ title: 'Other', category: 'ally' }, '[[Test|it]] and [[Test#Old Heading|there]]') },
		],
		manifest: { Test: { status: 'published', slug: 'people/test-page' }, Other: { status: 'published', slug: 'people/other' } },
		registry: registryOf([]),
		previous,
		today,
	});
	assert.deepEqual(result.failures.map((f) => f.note), ['Test']);
	const kept = result.pages.find((p) => p.note === 'Test');
	assert.equal(kept.text, old);
	assert.equal(kept.reverted, true);
	assert.equal(result.stats.reverted, 1);
	assert.match(result.pages.find((p) => p.note === 'Other').body, /\[it\]\(\/iridian-portal\/people\/test-page\/\) and \[there\]\(\/iridian-portal\/people\/test-page\/#old-heading\)/);

	const fresh = compileSources({ sources: [{ note: 'Test', text: ally('[[Hidden Note]]') }], manifest: { Test: { status: 'published', slug: 'people/test-page' } }, registry: registryOf([]), today });
	assert.deepEqual(fresh.pages, [], 'a new held page is dropped');
	const excluded = compileSources({ sources: [], manifest: { Test: { status: 'published', slug: 'people/test-page' } }, registry: registryOf([]), previous, today, exclude: new Set(['Test']) });
	assert.equal(excluded.pages[0]?.text, old, 'an excluded page reverts too');
});

test('lazy continuation lines stay inside the callout', () => {
	const { page } = compileOne('> [!warning]\n> First line\nlazy line\n\nAfter.\n\n> [!note]\n> Text\n## Heading after');
	assert.match(page.body, /:::caution\[Warning\]\nFirst line\nlazy line\n:::\n\nAfter\./);
	assert.match(page.body, /:::note\nText\n:::\n\n## Heading after/);
});

test('a page held for a possible leak, or taken down in the manifest, is dropped, not reverted', () => {
	const old = compileOne('Old text.').page.text;
	const previous = new Map([['people/test-page', old]]);
	const run = (text, entry, exclude) =>
		compileSources({ sources: text ? [{ note: 'Test', text: ally(text) }] : [], manifest: { Test: entry }, registry: registryOf([]), previous, today, exclude }).pages;
	assert.deepEqual(run('Names [[Hidden Note]].', { status: 'published', slug: 'people/test-page' }), []);
	assert.deepEqual(run('> [!secret]\n> x', { status: 'published', slug: 'people/test-page' }), []);
	for (const status of ['excluded', 'held', 'renamed']) {
		assert.deepEqual(run('Old text.', { status, slug: 'people/test-page' }), [], status);
		assert.deepEqual(run(null, { status, slug: 'people/test-page' }, new Set(['Test'])), [], `${status}, excluded`);
	}
});

test('bare links are note-aware: a name known for one note is not known for another', () => {
	const registry = registryOf([{ name: 'Mara', note: 'Mara the Baker' }, { name: 'Target Name', note: 'Target Name' }, 'Plain Known']);
	// "Mara" is a vault note's title too (the villain's), and known only for the baker.
	const sources = (body) => [{ note: 'Test', text: ally(body) }];
	const compile = (body, noteTitles = ['Mara', 'Mara the Baker', 'Target Name']) =>
		compileSources({ sources: sources(body), manifest: { Test: { status: 'published', slug: 'people/test-page' } }, registry, today, noteTitles });
	assert.deepEqual(compile('Met [[Mara]].').failures.map((f) => f.issues.map((i) => i.code)), [['links:bare-hidden']]);
	assert.deepEqual(compile('Met [[Target Name]] and [[Plain Known]].').failures, []);
	// Without knowing that "Mara" is a note title, the name alone decides (it's registered).
	assert.deepEqual(compile('Met [[Mara]].', []).failures, []);
});

// Hidden pages (docs/specs/hidden-records.md).
const TOKEN = 'hidden/k3v9q2m7x8p4t6wa';
/** Compile a hidden page and a page at `slug` that links to it. */
function withDoor(body, { access = 'unlisted', slug = 'people/test-page', fields = { category: 'ally' }, status = 'published', ...options } = {}) {
	return compileSources({
		sources: [
			{ note: 'Cellar', text: source({ title: 'The Cellar', category: 'place', access }, 'Text.\n\n## Below\n\nSee [[#Below|below]].') },
			{ note: 'Test', text: source({ title: 'Test Page', ...fields }, body) },
		],
		manifest: { Cellar: { status: 'published', slug: TOKEN }, Test: { status, slug } },
		registry: registryOf([{ name: 'Cellar', note: 'Cellar' }]),
		today,
		...options,
	});
}
const bodyOf = (result, note = 'Test') => result.pages.find((p) => p.note === note)?.body;

test('a link to a hidden page compiles to its address, and a door can be a blank', () => {
	const result = withDoor('[[Cellar]], [[Cellar|the stairs]], [[Cellar#Below|██████]].');
	assert.equal(bodyOf(result), `[Cellar](/iridian-portal/${TOKEN}/), [the stairs](/iridian-portal/${TOKEN}/), [██████](/iridian-portal/${TOKEN}/#below).\n`);
	assert.match(result.pages.find((p) => p.note === 'Cellar').text, /^access: "unlisted"$/m);
	// A recap is published as written, so it can have a door too.
	assert.match(bodyOf(withDoor('[[Cellar]].', { status: 'deterministic' })), /hidden\//);
});

test('a link into a sealed record loses its heading; its own links keep theirs', () => {
	const result = withDoor('[[Cellar#Below]] and [[Cellar#Below|the stairs]].', { access: 'sealed' });
	assert.equal(bodyOf(result), `[Cellar](/iridian-portal/${TOKEN}/) and [the stairs](/iridian-portal/${TOKEN}/).\n`);
	assert.match(bodyOf(result, 'Cellar'), /\[below\]\(#below\)/);
	// The same when the record is kept at its last version.
	const previous = new Map([[TOKEN, result.pages.find((p) => p.note === 'Cellar').text]]);
	const kept = withDoor('[[Cellar#Below]].', { access: 'sealed', previous, exclude: new Set(['Cellar']) });
	assert.equal(bodyOf(kept), `[Cellar](/iridian-portal/${TOKEN}/).\n`);
});

test('the landing page never has a door: the link is plain text', () => {
	for (const access of ['unlisted', 'sealed']) {
		assert.equal(bodyOf(withDoor('Below [[Cellar|the inn]], and [[Cellar]].', { access, slug: 'index', fields: { description: 'Home.' } })), 'Below the inn, and Cellar.\n');
	}
});

test('a held page never reverts to a copy made under another access ruling', () => {
	const copy = (access) => new Map([[TOKEN, `---\ntitle: "The Cellar"\ncategory: "place"\n${access ? `access: "${access}"\n` : ''}lastUpdated: 2026-01-01\n---\n\nOld.\n`]]);
	const run = (was, rulings) => compileSources({
		sources: [{ note: 'Cellar', text: 'unreadable' }],
		manifest: { Cellar: { status: 'published', slug: TOKEN } },
		registry: registryOf([]),
		previous: copy(was),
		today,
		...(rulings === undefined ? {} : { access: rulings }),
	}).pages.length;
	for (const was of ['unlisted', 'sealed', undefined]) {
		for (const now of ['unlisted', 'sealed', undefined]) assert.equal(run(was, now ? { Cellar: now } : {}), was === now ? 1 : 0, `${was} to ${now}`);
		// Without the rulings, as before.
		assert.equal(run(was), 1);
	}
	assert.equal(run('unlisted', JSON.parse('{"constructor":"unlisted"}')), 0);
});
