import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import contentGuard, { guardContent, summarize } from '../../src/integrations/content-guard.mjs';

async function tree(files) {
	const dir = await mkdtemp(path.join(tmpdir(), 'guard-'));
	for (const [rel, text] of Object.entries(files)) {
		await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
		await writeFile(path.join(dir, rel), text);
	}
	return dir;
}
const page = (fm, body = 'Text.') => `---\n${fm}\n---\n\n${body}\n`;

test('a clean tree passes', async () => {
	const dir = await tree({
		'index.md': page('title: "Home"'),
		'people/.gitkeep': '',
		'people/a-friend.md': page('title: "A Friend"\ncategory: "ally"\nlastUpdated: 2026-11-28'),
	});
	assert.deepEqual(await guardContent(dir), { pages: 2, unusedKeys: 0, problems: [] });
	await rm(dir, { recursive: true });
});

test('page effects: allowed on a page, refused with an unknown value or on a session', async () => {
	const dir = await tree({
		'people/a-god.md': page('title: "A God"\ncategory: "deity"\neffect: "corrupted"', 'A ███ name and ~~a struck phrase~~.'),
		'people/a-saint.md': page('title: "A Saint"\ncategory: "deity"\neffect: "shifting"', 'A saint.'),
		'handouts/a-letter.md': page('title: "A Letter"\ncategory: "handout"\neffect: "scorched"', 'A ███ name and ~~a struck phrase~~.'),
		'items/a-logbook.md': page('title: "A Logbook"\ncategory: "item"\neffect: "waterlogged"', 'A ███ name and ~~a struck phrase~~.'),
		'people/unknown-effect.md': page('title: "Unknown Effect"\ncategory: "ally"\neffect: "glitch"'),
		'sessions/act-1/session-1-x.md': page('title: "Session 1: X"\ncategory: "session"\nsession: 1\ncampaign: "main"\nact: "Act 1"\neffect: "corrupted"'),
	});
	const { problems } = await guardContent(dir);
	assert.equal(summarize(problems), 'schema:effect: 1, schema:rule: 1');
	await rm(dir, { recursive: true });
});

test('a missing docs folder is not an error', async () => {
	assert.deepEqual(await guardContent(path.join(tmpdir(), 'does-not-exist-guard')), { pages: 0, unusedKeys: 0, problems: [] });
});

test('MDX, other files, symlinks, bad frontmatter, and leaks fail', async () => {
	const dir = await tree({
		'index.mdx': "---\ntitle: Home\n---\n\nimport X from 'y';\n",
		'people/notes.txt': 'x',
		'people/unknown-field.md': page('title: "Unknown Field"\ncategory: "ally"\nhead: []'),
		'people/hero-folder.md': page('title: "Hero Folder"\ncategory: "hero"\ncampaign: "main"'),
		'people/wikilink.md': page('title: "Wikilink"\ncategory: "ally"', '[[Somebody]]'),
		'people/secret.md': page('title: "Secret"\ncategory: "ally"', '> [!secret] x'),
		'people/nested.md': page('title: "Nested"\ncategory: "ally"\nhero:\n  tagline: x'),
	});
	await symlink(path.join(dir, 'people', 'secret.md'), path.join(dir, 'people', 'link.md'));
	const { problems } = await guardContent(dir);
	const byFile = Object.groupBy(problems, (p) => p.file);
	const codes = (file) => (byFile[file] ?? []).map((p) => p.code);
	assert.deepEqual(codes('index.mdx'), ['structure:not-markdown']);
	assert.deepEqual(codes('people/notes.txt'), ['structure:not-markdown']);
	assert.deepEqual(codes('people/link.md'), ['structure:symlink']);
	assert.deepEqual(codes('people/unknown-field.md'), ['schema:unknown-field']);
	assert.deepEqual(codes('people/hero-folder.md'), ['schema:slug']);
	assert.ok(codes('people/wikilink.md').includes('structure:wikilink'));
	assert.ok(codes('people/secret.md').includes('structure:secret'));
	assert.deepEqual(codes('people/nested.md'), ['frontmatter:unsupported-value']);
	assert.doesNotMatch(summarize(problems), /people|index|Somebody/);
	await rm(dir, { recursive: true });
});

// Hidden pages (docs/specs/hidden-records.md).
const CELLAR = 'hidden/k3v9q2m7x8p4t6wa';
const LETTER = 'hidden/x8f2c5n1r7d3h9qe';
const key = (n) => Buffer.alloc(32, n).toString('base64url');
const cellarEntry = { page: CELLAR, sealed: false, keys: [] };
const letterEntry = { page: LETTER, sealed: true, keys: [key(1)] };
const keysFile = (pages) => ({ version: 1, salt: 'Zml4dHVyZS1zYWx0LTAwMQ', iterations: 1000, pages });
const cellar = page('title: "The Tide Cellar"\ncategory: "place"\naccess: "unlisted"');
const letter = (body) => page('title: "A Letter"\ncategory: "handout"\naccess: "sealed"', body);
const hidden = { [`${CELLAR}.md`]: cellar, [`${LETTER}.md`]: letter() };

/** Check docs and a keys file (an object, its text, or null for none), as they're staged. */
async function guardHidden(docs, keys) {
	const dir = await tree({ 'docs/index.md': page('title: "Home"'), ...Object.fromEntries(Object.entries(docs).map(([rel, text]) => [`docs/${rel}`, text])) });
	if (keys !== null) await writeFile(path.join(dir, 'hidden.json'), typeof keys === 'string' ? keys : JSON.stringify(keys));
	const { problems, unusedKeys } = await guardContent(path.join(dir, 'docs'));
	await rm(dir, { recursive: true });
	return { problems: summarize(problems), unusedKeys };
}

test('hidden pages: they pass with a keys file that agrees, and nothing hidden needs none', async () => {
	assert.deepEqual(await guardHidden(hidden, keysFile([cellarEntry, letterEntry])), { problems: '', unusedKeys: 0 });
	assert.deepEqual(await guardHidden({}, null), { problems: '', unusedKeys: 0 });
	assert.deepEqual(await guardHidden({}, keysFile([])), { problems: '', unusedKeys: 0 });
	// A page taken down leaves its entry, which is only counted.
	assert.deepEqual(await guardHidden({ [`${CELLAR}.md`]: cellar }, keysFile([cellarEntry, letterEntry])), { problems: '', unusedKeys: 1 });
});

test('hidden pages: a keys file that is missing, unsound, or disagrees fails', async () => {
	const failing = async (docs, keys, problems) => assert.equal((await guardHidden(docs, keys)).problems, problems);
	await failing(hidden, null, 'keys:missing: 2');
	await failing(hidden, keysFile([letterEntry]), 'keys:missing: 1');
	await failing(hidden, keysFile([cellarEntry, { ...letterEntry, sealed: false }]), 'keys:access: 1');
	await failing(hidden, keysFile([{ ...cellarEntry, sealed: true, keys: [key(2)] }, letterEntry]), 'keys:access: 1');
	for (const bad of ['{"version":1', 'null', '{}', { ...keysFile([]), words: [] }]) await failing({}, bad, 'keys:schema: 1');
	await failing(hidden, keysFile([cellarEntry, { ...letterEntry, keys: [] }]), 'keys:sealed: 1');
	await failing(hidden, keysFile([cellarEntry, { ...letterEntry, keys: [key(1), key(2)] }]), 'keys:sealed: 1');
	await failing(hidden, keysFile([cellarEntry, cellarEntry, letterEntry]), 'keys:duplicate: 1');
	const dir = await tree({ 'docs/index.md': page('title: "Home"'), 'keys.json': JSON.stringify(keysFile([])) });
	await symlink(path.join(dir, 'keys.json'), path.join(dir, 'hidden.json'));
	assert.equal(summarize((await guardContent(path.join(dir, 'docs'))).problems), 'structure:symlink: 1');
	await rm(dir, { recursive: true });
});

test('hidden pages: access only in hidden/, only there, and no media in a sealed record', async () => {
	const keys = keysFile([cellarEntry, letterEntry]);
	const failing = async (docs, problems) => assert.equal((await guardHidden(docs, keys)).problems, problems);
	await failing({ 'places/the-tide-cellar.md': cellar }, 'schema:slug: 1');
	await failing({ 'hidden/the-tide-cellar.md': cellar }, 'schema:slug: 1, keys:missing: 1');
	await failing({ [`${CELLAR}.md`]: page('title: "The Tide Cellar"\ncategory: "place"') }, 'schema:slug: 1');
	const hash = 'ab12cd34'.repeat(4);
	await failing({ [`${LETTER}.md`]: letter(`![A letter](../../assets/images/${hash}.png)`) }, 'sealed:media: 1, images:missing: 1');
	await failing({ [`${LETTER}.md`]: letter(`[Download](/iridian-portal/downloads/${hash}/a-letter.pdf)`) }, 'sealed:media: 1, files:missing: 1');
	await failing({ [`${LETTER}.md`]: letter(`::skill-tree{tree="${hash}"}`) }, 'sealed:media: 1, trees:missing: 1');
});

test('the integration reads the staged keys file, and logs counts only', async () => {
	const dir = await tree({ 'src/content/docs/index.md': page('title: "Home"'), [`src/content/docs/${CELLAR}.md`]: cellar, 'src/content/hidden.json': JSON.stringify(keysFile([cellarEntry, letterEntry])) });
	const lines = [];
	const url = (rel) => pathToFileURL(`${path.join(dir, rel)}/`);
	const build = () => contentGuard().hooks['astro:config:setup']({ config: { srcDir: url('src'), publicDir: url('public') }, command: 'build', logger: { info: (l) => lines.push(l), error: (l) => lines.push(l) } });
	await build();
	assert.deepEqual(lines, ['content guard: pass (2 page(s); 1 key entry(s) with no page)']);
	await rm(path.join(dir, 'src', 'content', 'hidden.json'));
	await assert.rejects(build(), { message: 'content guard: FAIL (keys:missing: 1)' });
	await rm(dir, { recursive: true });
});
