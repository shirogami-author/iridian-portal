import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { guardContent, summarize } from '../../src/integrations/content-guard.mjs';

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
	assert.deepEqual(await guardContent(dir), { pages: 2, problems: [] });
	await rm(dir, { recursive: true });
});

test('page effects: allowed on a page, refused with an unknown value or on a session', async () => {
	const dir = await tree({
		'people/a-god.md': page('title: "A God"\ncategory: "deity"\neffect: "corrupted"', 'A ███ name and ~~a struck phrase~~.'),
		'people/unknown-effect.md': page('title: "Unknown Effect"\ncategory: "ally"\neffect: "glitch"'),
		'sessions/act-1/session-1-x.md': page('title: "Session 1: X"\ncategory: "session"\nsession: 1\ncampaign: "main"\nact: "Act 1"\neffect: "corrupted"'),
	});
	const { problems } = await guardContent(dir);
	assert.equal(summarize(problems), 'schema:effect: 1, schema:rule: 1');
	await rm(dir, { recursive: true });
});

test('a missing docs folder is not an error', async () => {
	assert.deepEqual(await guardContent(path.join(tmpdir(), 'does-not-exist-guard')), { pages: 0, problems: [] });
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
