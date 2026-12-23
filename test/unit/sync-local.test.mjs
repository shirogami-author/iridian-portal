import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { parsePage } from '../../src/lib/frontmatter.mjs';
import { readCompiled } from '../../scripts/compile.mjs';
import { canonicalPath, checkIsolation, syncLocal } from '../../scripts/sync-local.mjs';
import { SyncError } from '../../scripts/sync.mjs';
import { fixtureVault, root } from '../helpers.mjs';

const WELCOME = '---\ntitle: "Welcome"\ndescription: "A landing page."\n---\n\nHello.\n';

/** Fresh state and content folders, with a hand-written landing page. */
async function setup() {
	const dir = await mkdtemp(path.join(os.tmpdir(), 'portal-local-'));
	const state = path.join(dir, 'state');
	const content = path.join(dir, 'content');
	await mkdir(path.join(state, 'sources', 'published'), { recursive: true });
	await mkdir(path.join(content, 'docs'), { recursive: true });
	await writeFile(path.join(state, 'sources', 'published', 'Home.md'), WELCOME);
	await writeFile(path.join(state, 'manifest.json'), JSON.stringify({ Home: { status: 'published', slug: 'index' } }));
	await writeFile(path.join(content, 'docs', 'index.md'), WELCOME);
	return { dir, state, content, out: (name) => path.join(dir, name) };
}

const run = async (s, outName, today = '2026-11-29') => syncLocal({ vault: await fixtureVault(), content: s.content, state: s.state, out: s.out(outName), today, vaultSha: 'f'.repeat(40) });

test('sync-local publishes every verbatim recap, and nothing hidden', async () => {
	const s = await setup();
	const result = await run(s, 'out1');
	assert.equal(result.sessions.pages, 5);
	assert.deepEqual(result.sessions.skipped, [{ note: 'Session 05', reason: 'recap-missing' }]);
	assert.deepEqual(result.checkFailures, []);

	const pages = await readCompiled(s.content);
	assert.deepEqual([...pages.keys()].sort(), [
		'handouts/harbor-letter',
		'index',
		'sessions/act-1-5/session-04',
		'sessions/act-1/session-02',
		'sessions/act-1/session-03-a-couriers-coat',
		'sessions/prison-break/prison-break-01',
		'sessions/prison-break/prison-break-02',
	]);
	const all = [...pages.values()].join('\n');
	// Links to pages that don't exist yet are plain labels.
	assert.doesNotMatch(all, /\]\(|\[\[/);
	assert.match(pages.get('sessions/act-1/session-02'), /share a table with Tamsin\./);
	for (const hidden of ['informant', 'forged', 'Silas', 'Drowned Chapel', 'will discover', 'Session Prep', 'Tamsin Reed', 'The Saltglass Compact']) {
		assert.ok(!all.includes(hidden), `"${hidden}" reached the content`);
	}
	assert.equal(parsePage(pages.get('index')).data.title, 'Welcome');

	// The manifest records the deterministic pages; the private outputs exist.
	const manifest = JSON.parse(await readFile(path.join(s.state, 'manifest.json'), 'utf8'));
	assert.equal(manifest['Session 02'].status, 'deterministic');
	assert.equal(manifest['Session 02'].decided_at, 'f'.repeat(40));
	assert.match(manifest['Session 02'].raw_hash, /^sha256:/);
	assert.equal(manifest['Session 05'], undefined);
	// As in CI, the sanitized view (which the generator may read) sits next
	// to the work folder (which it may not), not inside it.
	assert.deepEqual((await readdir(s.out('out1'))).sort(), ['sanitized', 'work']);
	const outputs = (await readdir(path.join(s.out('out1'), 'work'))).sort();
	assert.deepEqual(outputs, [
		'candidates.json', 'corpus.json', 'hidden-names.json', 'hygiene.md',
		'images.json', 'real-names.json', 'registry.json', 'report.md', 'review.md',
		'run.json', 'vault-folders.json', 'vault-names.json',
	]);
	const hygiene = await readFile(path.join(s.out('out1'), 'work', 'hygiene.md'), 'utf8');
	assert.match(hygiene, /- \[\[Wren Ashdown\]\]: backstory not revealed in play \(sections: Backstory\)/);
	// The rest of the Policy seed: recap-missing sessions, handout candidates, global rules.
	assert.match(hygiene, /^- \[\[Session 05\]\]: publish the summary$/m);
	assert.match(hygiene, /^- \[\[Unsent Note\]\]: publish verbatim/m);
	assert.doesNotMatch(hygiene, /\[\[Harbor Letter\]\]: publish verbatim/);
	assert.match(hygiene, /^- common: Where Things Stand/m);
});

test('a second run changes nothing, and keeps lastUpdated', async () => {
	const s = await setup();
	await run(s, 'out1', '2026-11-29');
	const before = await readCompiled(s.content);
	const again = await run(s, 'out2', '2026-12-05');
	assert.deepEqual(again.content, { added: [], updated: [], removed: [] });
	assert.equal(again.sessions.written, 0);
	assert.deepEqual(await readCompiled(s.content), before);
	assert.equal(parsePage(before.get('sessions/act-1/session-02')).data.lastUpdated.toISOString().slice(0, 10), '2026-11-29');
});

test('a session that stops being verbatim is removed from the site', async () => {
	const s = await setup();
	await run(s, 'out1');
	// Pretend a previous run published a session that no longer has a recap.
	const manifestFile = path.join(s.state, 'manifest.json');
	const manifest = JSON.parse(await readFile(manifestFile, 'utf8'));
	manifest['Session 05'] = { status: 'deterministic', slug: 'sessions/act-2/session-05' };
	await writeFile(manifestFile, JSON.stringify(manifest));
	await writeFile(path.join(s.state, 'sources', 'published', 'Session 05.md'), '---\ntitle: "Session 05"\n---\n\nOld.\n');
	await mkdir(path.join(s.content, 'docs', 'sessions', 'act-2'), { recursive: true });
	await writeFile(path.join(s.content, 'docs', 'sessions', 'act-2', 'session-05.md'), 'old page');
	const result = await run(s, 'out2');
	assert.equal(result.sessions.removed, 1);
	assert.ok(!(await readCompiled(s.content)).has('sessions/act-2/session-05'));
	assert.ok(!(await readdir(path.join(s.state, 'sources', 'published'))).includes('Session 05.md'));
});

test('the landing page is never removed by accident', async () => {
	const s = await setup();
	// A landing page source that now fails a leak check would be dropped.
	await writeFile(path.join(s.state, 'sources', 'published', 'Home.md'), `${WELCOME}\n> [!secret] Planted\n> x\n`);
	await assert.rejects(run(s, 'out1'), (err) => err instanceof SyncError && err.code === 'landing-page-removed');
});

test('isolation sees through symlinks and case', async () => {
	const dir = await mkdtemp(path.join(os.tmpdir(), 'portal-iso-'));
	const { symlink } = await import('node:fs/promises');
	await symlink(root, path.join(dir, 'portal-link'));
	const viaLink = await canonicalPath(path.join(dir, 'portal-link', 'not-yet', 'out'));
	const portal = await canonicalPath(root);
	assert.throws(() => checkIsolation({ portal, out: viaLink }), /out is inside portal/);
	if (process.platform === 'darwin') {
		const upper = await canonicalPath(path.join(root.toUpperCase(), 'out'));
		assert.throws(() => checkIsolation({ portal, out: upper }), /out is inside portal/);
	}
});

test('isolation: no checkout or output may sit inside another', () => {
	const base = { portal: root, vault: '/w/vault', content: '/w/content', state: '/w/state', out: '/tmp/out' };
	checkIsolation(base);
	assert.throws(() => checkIsolation({ ...base, out: path.join(root, 'private') }), /out is inside portal/);
	assert.throws(() => checkIsolation({ ...base, portal: '/w/vault/portal' }), /portal is inside vault/);
	assert.throws(() => checkIsolation({ ...base, out: '/w/state/out' }), /out is inside state/);
	assert.throws(() => checkIsolation({ ...base, content: '/w/vault' }), /isolation/);
});

test('hidden pages: local mode writes the keys file as CI does, keeps its salt, and prints counts only', async () => {
	const { cp } = await import('node:fs/promises');
	const { execFileSync } = await import('node:child_process');
	const s = await setup();
	const vault = path.join(s.dir, 'vault');
	await cp(await fixtureVault(), vault, { recursive: true });
	const policy = path.join(vault, 'DM Notes', 'Portal Policy.md');
	const rule = async (from, to) => writeFile(policy, (await readFile(policy, 'utf8')).replace(from, to));
	await rule('## Handouts', '- [[Harbor Letter]]: sealed\n- [[Harbor Letter]]: word Grey sails at midnight\n\n## Handouts');
	// The vault's helper runs it this way: `--no-git`, on its own checkouts.
	const sync = (out) => execFileSync(process.execPath, [path.join(root, 'scripts', 'sync-local.mjs'), '--vault', vault, '--content', s.content, '--state', s.state, '--out', s.out(out), '--no-git', '--generator', 'stub', '--date', '2026-12-01'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
	const keysFile = path.join(s.content, 'assets', 'hidden.json');

	const printed = sync('out1');
	assert.match(printed, /^hidden: 1 hidden page \(1 sealed\), 1 word$/m);
	assert.doesNotMatch(printed, /grey sails|Harbor Letter|hidden\//i);
	const first = await readFile(keysFile, 'utf8');
	const [slug] = [...(await readCompiled(s.content)).keys()].filter((k) => k.startsWith('hidden/'));
	assert.deepEqual(JSON.parse(first).pages.map((p) => [p.page, p.sealed, p.keys.length]), [[slug, true, 1]]);
	sync('out2');
	assert.equal(await readFile(keysFile, 'utf8'), first);
	for (const dir of [s.content, s.state, s.out('out1'), s.out('out2')]) {
		for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) {
			if (e.isFile()) assert.doesNotMatch(await readFile(path.join(e.parentPath, e.name), 'utf8'), /grey ?sails ?at ?midnight/i, e.name);
		}
	}

	await rule('Grey sails at midnight', 'Grey sails at noon');
	sync('out3');
	const [before, after] = [JSON.parse(first), JSON.parse(await readFile(keysFile, 'utf8'))];
	assert.deepEqual([after.salt, after.pages[0].page], [before.salt, slug]);
	assert.notEqual(after.pages[0].keys[0], before.pages[0].keys[0]);
	// The word leads to the page, from the file alone.
	const { deriveKey, findPage, wordIndex } = await import('../../src/lib/hidden.mjs');
	assert.equal(`hidden/${await findPage(await wordIndex(after), await deriveKey('grey sails at NOON!', after))}`, slug);
});
