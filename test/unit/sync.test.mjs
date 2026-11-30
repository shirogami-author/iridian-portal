// The nightly pipeline end to end (SPEC §6 M4), on the invented fixture
// vault, with local bare repos standing in for the content and state remotes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { before, test } from 'node:test';
import { parsePage } from '../../src/lib/frontmatter.mjs';
import { readCompiled } from '../../scripts/compile.mjs';
import { SYNC_TRAILER, commitAll, deletedBySync } from '../../scripts/lib/git.mjs';
import { finish, generate, pendingPersister, prepare } from '../../scripts/sync.mjs';
import { fixtureVault } from '../helpers.mjs';

const WELCOME = '---\ntitle: "Welcome"\ndescription: "A landing page."\n---\n\nHello.\n';
const SHA = 'a'.repeat(40);

before(async () => {
	// Isolate git from the machine's own config (signing, hooks, identity).
	const dir = await mkdtemp(path.join(os.tmpdir(), 'portal-gitconfig-'));
	const file = path.join(dir, 'gitconfig');
	await writeFile(file, '[user]\n\tname = Test\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n');
	process.env.GIT_CONFIG_GLOBAL = file;
	process.env.GIT_CONFIG_NOSYSTEM = '1';
});

const git = (repo, ...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

async function seed(dir, name, files) {
	const remote = path.join(dir, 'remotes', `${name}.git`);
	await mkdir(remote, { recursive: true });
	git(remote, 'init', '--quiet', '--bare', '--initial-branch=main');
	const clone = path.join(dir, name);
	execFileSync('git', ['clone', '--quiet', remote, clone], { stdio: 'ignore' });
	for (const [rel, text] of Object.entries(files)) {
		await mkdir(path.dirname(path.join(clone, rel)), { recursive: true });
		await writeFile(path.join(clone, rel), text);
	}
	git(clone, 'add', '--all');
	git(clone, 'commit', '--quiet', '-m', 'seed');
	git(clone, 'push', '--quiet', 'origin', 'HEAD:main');
	return { clone, remote };
}

/** A vault (a git repo), and content and state clones with bare remotes. */
async function world() {
	const dir = await mkdtemp(path.join(os.tmpdir(), 'portal-sync-'));
	const vault = path.join(dir, 'vault');
	await cp(await fixtureVault(), vault, { recursive: true });
	git(vault, 'init', '--quiet');
	git(vault, 'add', '--all');
	git(vault, 'commit', '--quiet', '-m', 'vault');
	const content = await seed(dir, 'content', { 'docs/index.md': WELCOME, 'README.md': 'content\n' });
	const state = await seed(dir, 'state', {
		'manifest.json': JSON.stringify({ Home: { status: 'published', slug: 'index', reason: 'hand-written' } }),
		'sources/published/Home.md': WELCOME,
	});
	let n = 0;
	const w = {
		dir,
		vault,
		content: content.clone,
		state: state.clone,
		remotes: { content: content.remote, state: state.remote },
		async run({ mode = 'direct', requeue = 'none', simulate = 'none', today = '2026-12-01', tooling = SHA, generator } = {}) {
			n += 1;
			const work = path.join(dir, `work-${n}`);
			const run = await prepare({ raw: vault, state: w.state, content: w.content, work, toolingSha: tooling, mode, requeue, simulate, today, runId: `run-${n}` });
			if (!run.gate.proceed) return run;
			if (generator) run.actionable = run.items.filter((i) => !i.waitsOnPending && generator.accepts(i)).map((i) => i.note);
			await generate(run, { persist: pendingPersister({ stateDir: w.state, mode }), ...(generator ? { generator } : {}) });
			await finish(run, { raw: vault, state: w.state, content: w.content, work });
			return run;
		},
		vaultCommit(message) {
			git(vault, 'add', '--all');
			git(vault, 'commit', '--quiet', '-m', message);
		},
		remoteLog: (name) => git(w.remotes[name], 'log', '--format=%s%n%b%x00', 'main'),
		remoteFile: (name, file) => {
			try {
				return git(w.remotes[name], 'show', `main:${file}`);
			} catch {
				return null;
			}
		},
	};
	return w;
}

const edit = async (file, from, to) => {
	const text = await readFile(file, 'utf8');
	assert.ok(text.includes(from), `fixture text not found: ${from}`);
	await writeFile(file, text.replace(from, to));
};

test('a first run publishes the sessions and pushes content, then state', async () => {
	const w = await world();
	const run = await w.run();
	assert.ok(run.gate.proceed);
	assert.deepEqual(run.pushed, { content: true, state: true });
	assert.equal(run.content.added.length, 5);
	// The hand-written landing page gains its lastUpdated.
	assert.deepEqual(run.content.updated, ['index']);
	assert.deepEqual(run.content.removed, []);
	// The stub regenerated the landing page from its source, and the stub auditor passed it.
	assert.deepEqual(run.generated, ['Home']);
	assert.deepEqual(run.audited, ['Home']);
	assert.equal(run.pendingPushes, 1);

	const manifest = JSON.parse(w.remoteFile('state', 'manifest.json'));
	assert.equal(manifest.Home.status, 'published');
	assert.match(manifest.Home.sanitized_hash, /^sha256:/);
	assert.equal(manifest['Session 02'].status, 'deterministic');
	assert.equal(manifest['Session Index'].reason, 'not a page');
	assert.equal(manifest['Portal Policy'].status, 'excluded');
	const state = JSON.parse(w.remoteFile('state', 'state.json'));
	assert.equal(state.tooling_sha, SHA);
	assert.equal(state.content_sha, git(w.remotes.content, 'rev-parse', 'main'));
	assert.equal(state.runs.length, 1);
	// Entity notes wait on the queue: the stub generator can't write them.
	assert.ok(Object.keys(state.queue).length > 5);
	assert.ok(!('Home' in state.queue));
	assert.deepEqual(JSON.parse(w.remoteFile('state', 'pending.json')), {});
	assert.equal(JSON.parse(w.remoteFile('state', 'held.json')).items.length, 0);

	// Every sync commit carries the trailer; the content commit names counts only.
	const contentLog = w.remoteLog('content');
	assert.match(contentLog, /^sync: 5 added, 1 updated, 0 removed\n+Portal-Sync-Run: run-1/);
	assert.match(w.remoteLog('state'), new RegExp(`^sync: state\\n+${SYNC_TRAILER}: run-1`));
	assert.match(w.remoteLog('state'), new RegExp(`sync: pending sources\\n+${SYNC_TRAILER}: run-1`));
	assert.doesNotMatch(contentLog, /Session|Wren|Harrowgate/);

	const report = await readFile(path.join(w.dir, 'work-1', 'report.md'), 'utf8');
	assert.match(report, /Added 5, updated 1, removed 0/);
	assert.match(report, /\*\*Outcome:\*\* finished/);
});

test('the gate: a quiet night, and a night with only DM-only edits, exit early', async () => {
	const w = await world();
	await w.run();
	const before = w.remoteLog('state');
	assert.deepEqual((await w.run()).gate, { proceed: false, reasons: [] });

	await edit(path.join(w.vault, 'Sessions', 'Act 1', 'Session 02.md'), 'is an informant for', 'is a paid informant for');
	w.vaultCommit('secret-only edit');
	const quiet = await w.run();
	assert.equal(quiet.gate.proceed, false);
	assert.equal(w.remoteLog('state'), before);

	// A new tooling SHA opens the gate, but changes no page.
	const tooling = await w.run({ tooling: 'b'.repeat(40) });
	assert.deepEqual(tooling.gate.reasons, ['tooling']);
	assert.equal(tooling.pushed.content, false);
});

test('a recap edit reaches the site, and so does its revert', async () => {
	const w = await world();
	await w.run({ today: '2026-12-01' });
	const file = path.join(w.vault, 'Sessions', 'Act 1', 'Session 02.md');
	await edit(file, 'Gull cries filled the harbor.', 'Gull cries filled the grey harbor.');
	w.vaultCommit('recap edit');
	const changed = await w.run({ today: '2026-12-02' });
	assert.deepEqual(changed.gate.reasons, ['sanitized']);
	assert.deepEqual(changed.content.updated, ['sessions/act-1/session-02']);
	assert.match(w.remoteFile('content', 'docs/sessions/act-1/session-02.md'), /grey harbor/);
	assert.match(w.remoteFile('content', 'docs/sessions/act-1/session-02.md'), /lastUpdated: 2026-12-02/);

	await edit(file, 'the grey harbor', 'the harbor');
	w.vaultCommit('revert');
	const reverted = await w.run({ today: '2026-12-03' });
	assert.deepEqual(reverted.content.updated, ['sessions/act-1/session-02']);
	assert.doesNotMatch(w.remoteFile('content', 'docs/sessions/act-1/session-02.md'), /grey/);
});

test('requeue: sessions republishes every session without changing lastUpdated', async () => {
	const w = await world();
	await w.run({ today: '2026-12-01' });
	const before = await readCompiled(w.content);
	const run = await w.run({ requeue: 'sessions', today: '2026-12-09' });
	assert.deepEqual(run.gate.reasons, ['requeue']);
	assert.deepEqual(run.content, { added: [], updated: [], removed: [] });
	assert.equal(run.pushed.content, false);
	assert.deepEqual(await readCompiled(w.content), before);
	assert.equal(parsePage(before.get('sessions/act-1/session-02')).data.lastUpdated.toISOString().slice(0, 10), '2026-12-01');
	// The recap-missing session went on the generator's queue.
	assert.ok(run.queue['Session 05'].reasons.includes('requeue'));
});

test('a page deleted from content main by hand is marked excluded, not re-created', async () => {
	const w = await world();
	await w.run();
	git(w.content, 'rm', '--quiet', 'docs/sessions/act-1/session-02.md');
	git(w.content, 'commit', '--quiet', '-m', 'Take a page down');
	git(w.content, 'push', '--quiet', 'origin', 'HEAD:main');
	const run = await w.run();
	assert.deepEqual(run.gate.reasons, ['content']);
	assert.deepEqual(run.notes.handDeleted, ['Session 02']);
	assert.equal(w.remoteFile('content', 'docs/sessions/act-1/session-02.md'), null);
	const manifest = JSON.parse(w.remoteFile('state', 'manifest.json'));
	assert.equal(manifest['Session 02'].status, 'excluded');
	assert.equal(manifest['Session 02'].hand_deleted, true);
	assert.equal(w.remoteFile('state', 'sources/published/Session 02.md'), null);
	assert.match(await readFile(path.join(w.dir, 'work-2', 'report.md'), 'utf8'), /by hand, now excluded: Session 02/);
	// And it stays down.
	await w.run({ requeue: 'sessions' });
	assert.equal(w.remoteFile('content', 'docs/sessions/act-1/session-02.md'), null);
});

test('a page the sync itself removed is not mistaken for a hand deletion', async () => {
	const w = await world();
	await w.run();
	// The recap goes away, so the sync removes the page.
	const file = path.join(w.vault, 'Sessions', 'Act 1', 'Session 02.md');
	await edit(file, '## Recap', '## Notes');
	w.vaultCommit('no recap');
	const removed = await w.run();
	assert.deepEqual(removed.content.removed, ['sessions/act-1/session-02']);
	// The recap comes back: the page is re-created.
	await edit(file, '## Notes', '## Recap');
	w.vaultCommit('recap back');
	const back = await w.run();
	assert.deepEqual(back.notes.handDeleted, []);
	assert.deepEqual(back.content.added, ['sessions/act-1/session-02']);
});

test('a renamed session note keeps its page and slug', async () => {
	const w = await world();
	await w.run();
	// As Obsidian does: rename the file, and update every link to it.
	await rename(path.join(w.vault, 'Sessions', 'Act 1', 'Session 02.md'), path.join(w.vault, 'Sessions', 'Act 1', 'Session 2.md'));
	for (const rel of git(w.vault, 'ls-files').split('\n').filter((f) => f.endsWith('.md'))) {
		const file = path.join(w.vault, rel);
		const text = await readFile(file, 'utf8').catch(() => null);
		if (text?.includes('[[Session 02')) await writeFile(file, text.replaceAll('[[Session 02', '[[Session 2'));
	}
	w.vaultCommit('rename');
	const run = await w.run();
	assert.deepEqual(run.notes.renamed, [['Session 02', 'Session 2']]);
	assert.deepEqual(run.content, { added: [], updated: [], removed: [] });
	const manifest = JSON.parse(w.remoteFile('state', 'manifest.json'));
	assert.deepEqual(manifest['Session 02'], { status: 'renamed', renamed_to: 'Session 2' });
	assert.equal(manifest['Session 2'].slug, 'sessions/act-1/session-02');
});

test('a usage-limit stop carries pending sources over, and the next run audits them first', async () => {
	const w = await world();
	await w.run();
	const stopped = await w.run({ requeue: 'kind:index', simulate: 'usage-limit-auditor' });
	assert.equal(stopped.usageLimit, 'auditor');
	assert.deepEqual(stopped.generated, ['Home']);
	assert.deepEqual(stopped.audited, []);
	assert.match(stopped.outcome, /usage limit/);
	// The pending source was pushed mid-run, and kept by the final push.
	assert.ok(w.remoteFile('state', 'sources/pending/Home.md'));
	assert.equal(JSON.parse(w.remoteFile('state', 'pending.json')).Home.generated_run, 'run-2');
	// The landing page is still live at its last published version.
	assert.ok(w.remoteFile('content', 'docs/index.md'));

	const next = await w.run();
	assert.ok(next.gate.reasons.includes('pending'));
	assert.deepEqual(next.generated, []);
	assert.deepEqual(next.audited, ['Home']);
	assert.equal(next.auditedCarried, 1);
	assert.equal(w.remoteFile('state', 'sources/pending/Home.md'), null);
	assert.equal(JSON.parse(w.remoteFile('state', 'manifest.json')).Home.status, 'published');
});

test('a usage-limit stop in the generator skips the auditor', async () => {
	const w = await world();
	await w.run();
	const run = await w.run({ requeue: 'kind:index', simulate: 'usage-limit-generator' });
	assert.equal(run.usageLimit, 'generator');
	assert.equal(run.stopped, 'usage limit (generator)');
	assert.deepEqual(run.generated, []);
	assert.deepEqual(run.audited, []);
	// The item stays on the queue for the next run.
	assert.ok('Home' in JSON.parse(w.remoteFile('state', 'state.json')).queue);
});

test('off mode writes nothing, anywhere', async () => {
	const w = await world();
	await w.run();
	const logs = [w.remoteLog('content'), w.remoteLog('state')];
	await edit(path.join(w.vault, 'Sessions', 'Act 1', 'Session 02.md'), 'Gull cries', 'Gulls cried');
	w.vaultCommit('edit');
	const run = await w.run({ mode: 'off', requeue: 'kind:index' });
	assert.ok(run.gate.proceed);
	assert.deepEqual(run.content.updated, ['sessions/act-1/session-02']);
	assert.deepEqual(run.pushed, { content: false, state: false });
	assert.equal(run.pendingPushes, 0);
	assert.deepEqual([w.remoteLog('content'), w.remoteLog('state')], logs);
	assert.equal(git(w.content, 'status', '--porcelain'), '');
	assert.equal(git(w.state, 'status', '--porcelain'), '');
	// The would-be pages are in the private preview.
	const preview = await readFile(path.join(w.dir, 'work-2', 'preview', 'docs', 'sessions', 'act-1', 'session-02.md'), 'utf8');
	assert.match(preview, /Gulls cried/);
});

test('a page held for a formatting problem keeps its last version; a leak drops it', async () => {
	const w = await world();
	await w.run();
	const sources = path.join(w.state, 'sources', 'published');
	// Hand-edit the state (as a broken generator might have): an unknown
	// category is a formatting failure; a secret callout may be a leak.
	const home = await readFile(path.join(sources, 'Home.md'), 'utf8');
	assert.equal(home, WELCOME);
	const s02 = path.join(sources, 'Session 02.md');
	await writeFile(s02, (await readFile(s02, 'utf8')).replace('category: "session"', 'category: "nonsense"'));
	const s03 = (await readdir(sources)).find((f) => f.startsWith('Session 03'));
	await writeFile(path.join(sources, s03), `${await readFile(path.join(sources, s03), 'utf8')}\n> [!secret] planted\n> x\n`);
	git(w.state, 'commit', '--quiet', '-am', 'hand edit');
	git(w.state, 'push', '--quiet', 'origin', 'HEAD:main');
	// Sessions are rewritten from the vault every run, so check the compile step directly.
	const { compileAndCheck } = await import('../../scripts/sync.mjs');
	const { loadRegistry } = await import('../../scripts/lib/names.mjs');
	const published = {};
	for (const f of await readdir(sources)) published[f.slice(0, -3)] = await readFile(path.join(sources, f), 'utf8');
	const manifest = JSON.parse(await readFile(path.join(w.state, 'manifest.json'), 'utf8'));
	const previous = await readCompiled(w.content);
	const result = compileAndCheck({ published, manifest, registry: loadRegistry({ names: [], structural: Object.keys(manifest) }), previous, today: '2026-12-02', vaultNames: [], vaultFolders: [] });
	const outcome = Object.fromEntries(result.failures.map((f) => [f.note, f.outcome]));
	assert.equal(outcome['Session 02'], 'kept at its last version');
	assert.equal(outcome[s03.slice(0, -3)], 'left out');
	const slugs = result.pages.map((p) => p.slug);
	assert.ok(slugs.includes('sessions/act-1/session-02'));
	assert.ok(!slugs.some((s) => s.startsWith('sessions/act-1/session-03')));
	assert.equal(result.pages.find((p) => p.slug === 'sessions/act-1/session-02').text, previous.get('sessions/act-1/session-02'));
});

test('generate refuses to run while the raw vault is on disk (CLI)', async () => {
	const w = await world();
	const work = path.join(w.dir, 'work-cli');
	const script = path.resolve('scripts', 'sync.mjs');
	execFileSync(process.execPath, [script, 'prepare', '--raw', w.vault, '--state', w.state, '--content', w.content, '--work', work, '--portal-ref', SHA, '--mode', 'off'], { stdio: 'ignore' });
	assert.throws(
		() => execFileSync(process.execPath, [script, 'generate', '--work', work, '--state', w.state, '--raw', w.vault, '--mode', 'off'], { stdio: 'pipe', encoding: 'utf8' }),
		(err) => /FAIL \(raw-vault-present\)/.test(err.stderr),
	);
	const out = execFileSync(process.execPath, [script, 'generate', '--work', work, '--state', w.state, '--raw', path.join(w.dir, 'gone'), '--mode', 'off'], { encoding: 'utf8' });
	assert.match(out, /generate \(stub\): 1 generated/);
	await rm(work, { recursive: true });
});

/** A test generator that writes a fixed page for the notes it accepts. */
const pagesGenerator = (pages) => ({
	name: 'test',
	accepts: (item) => Object.hasOwn(pages, item.note),
	async generate(batch) {
		return { results: batch.map((i) => ({ note: i.note, decision: 'publish', text: pages[i.note], reason: 'test' })), usage: { tokens: 0 } };
	},
});
const WREN = '---\ntitle: "Wren Ashdown"\ndescription: "A sailor."\ncategory: "hero"\n---\n\nA sailor of the coast.\n';

test('a generated page taken down by hand stays down, even when its note changes', async () => {
	const w = await world();
	const generator = pagesGenerator({ 'Wren Ashdown': WREN });
	const first = await w.run({ generator });
	const slug = JSON.parse(w.remoteFile('state', 'manifest.json'))['Wren Ashdown'].slug;
	assert.ok(first.content.added.includes(slug));
	git(w.content, 'pull', '--quiet', 'origin', 'main');
	git(w.content, 'rm', '--quiet', `docs/${slug}.md`);
	git(w.content, 'commit', '--quiet', '-m', 'Take a page down');
	git(w.content, 'push', '--quiet', 'origin', 'HEAD:main');
	const second = await w.run({ generator });
	assert.deepEqual(second.notes.handDeleted, ['Wren Ashdown']);
	// The note changes, and a requeue of everything is dispatched: it stays down.
	await edit(path.join(w.vault, 'Characters', 'The Lantern Company', 'Wren Ashdown.md'), '# ', '# Added line\n\n# ');
	w.vaultCommit('edit');
	const third = await w.run({ generator, requeue: 'all' });
	assert.ok(!third.generated.includes('Wren Ashdown'));
	assert.equal(w.remoteFile('content', `docs/${slug}.md`), null);
});

test('a takedown by force-push (no deletion commit) fails closed', async () => {
	const w = await world();
	await w.run();
	// Rewrite content main so the deletion never appears as a commit.
	git(w.content, 'rm', '--quiet', 'docs/sessions/act-1/session-02.md');
	git(w.content, 'commit', '--quiet', '--amend', '--no-edit');
	git(w.content, 'push', '--quiet', '--force', 'origin', 'HEAD:main');
	const run = await w.run();
	assert.deepEqual(run.notes.handDeleted, ['Session 02']);
	assert.match(run.warnings.join(' '), /history was rewritten/);
	assert.equal(w.remoteFile('content', 'docs/sessions/act-1/session-02.md'), null);
});

test('generate and finish refuse a run.json whose mode disagrees with the workflow', async () => {
	const w = await world();
	const work = path.join(w.dir, 'work-mode');
	const script = path.resolve('scripts', 'sync.mjs');
	execFileSync(process.execPath, [script, 'prepare', '--raw', w.vault, '--state', w.state, '--content', w.content, '--work', work, '--portal-ref', SHA, '--mode', 'off'], { stdio: 'ignore' });
	assert.throws(
		() => execFileSync(process.execPath, [script, 'generate', '--work', work, '--state', w.state, '--raw', path.join(w.dir, 'gone'), '--mode', 'direct'], { stdio: 'pipe', encoding: 'utf8' }),
		(err) => /FAIL \(mode-mismatch\)/.test(err.stderr),
	);
	assert.throws(
		() => execFileSync(process.execPath, [script, 'finish', '--raw', w.vault, '--state', w.state, '--content', w.content, '--work', work, '--mode', 'direct'], { stdio: 'pipe', encoding: 'utf8' }),
		(err) => /FAIL \(mode-mismatch\)/.test(err.stderr),
	);
});

test('only the newest deletion of a file decides who deleted it', async () => {
	const dir = await mkdtemp(path.join(os.tmpdir(), 'portal-git-'));
	git(dir, 'init', '--quiet');
	await mkdir(path.join(dir, 'docs'), { recursive: true });
	const file = path.join(dir, 'docs', 'x.md');
	await writeFile(file, 'a\n');
	git(dir, 'add', '--all');
	git(dir, 'commit', '--quiet', '-m', 'seed');
	const since = git(dir, 'rev-parse', 'HEAD');
	await rm(file);
	commitAll(dir, 'sync: removed', { runId: 'r1' });
	assert.equal(deletedBySync(dir, since, 'docs/x.md'), true);
	await writeFile(file, 'b\n');
	commitAll(dir, 'sync: added', { runId: 'r2' });
	git(dir, 'rm', '--quiet', 'docs/x.md');
	git(dir, 'commit', '--quiet', '-m', 'Take it down');
	assert.equal(deletedBySync(dir, since, 'docs/x.md'), false);

	// A sync deletion that reaches main through a merge commit is still the sync's.
	await mkdir(path.dirname(file), { recursive: true });
	await writeFile(file, 'c\n');
	git(dir, 'add', '--all');
	git(dir, 'commit', '--quiet', '-m', 'back');
	const base = git(dir, 'rev-parse', 'HEAD');
	git(dir, 'switch', '--quiet', '-c', 'sync/local');
	await rm(file);
	commitAll(dir, 'sync: removed', { runId: 'r3' });
	git(dir, 'switch', '--quiet', 'main');
	await writeFile(path.join(dir, 'other.md'), 'x\n');
	git(dir, 'add', '--all');
	git(dir, 'commit', '--quiet', '-m', 'main moved');
	git(dir, 'merge', '--quiet', '--no-ff', '--no-edit', 'sync/local');
	assert.equal(deletedBySync(dir, base, 'docs/x.md'), true);
});
