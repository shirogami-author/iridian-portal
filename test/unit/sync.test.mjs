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
import { policyChanges } from '../../scripts/lib/queue.mjs';
import { finish, generate, pendingPersister, prepare } from '../../scripts/sync.mjs';
import { fakeClaudeBin, fixtureVault, fixtures } from '../helpers.mjs';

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
		async run({ mode = 'direct', requeue = 'none', simulate = 'none', today = '2026-12-01', tooling = SHA, budget, generator, claude, reportComment } = {}) {
			n += 1;
			const work = path.join(dir, `work-${n}`);
			// `claude`: the real generator wrapper, with the fake CLI steered by `claude.fake`.
			if (claude) process.env.FAKE_CLAUDE = JSON.stringify(claude.fake ?? {});
			const run = await prepare({ raw: vault, state: w.state, content: w.content, work, toolingSha: tooling, mode, requeue, simulate, today, budget, runId: `run-${n}`, ...(claude ? { generator: 'claude' } : {}) });
			if (!run.gate.proceed) return run;
			// What `post-report.mjs --reserve` writes before step 10.
			if (reportComment) await writeFile(path.join(work, 'report-comment.json'), JSON.stringify(reportComment));
			if (generator) run.actionable = run.items.filter((i) => !i.waitsOnPending && generator.accepts(i)).map((i) => i.note);
			await generate(run, { work, persist: pendingPersister({ stateDir: w.state, mode }), ...(generator ? { generator } : {}), ...(claude ? { bin: await fakeClaudeBin() } : {}) });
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
	assert.deepEqual(run.pushed, { content: true, state: true, pr: null });
	// Five sessions, and the allowlisted handout, published verbatim without Claude.
	assert.equal(run.content.added.length, 6);
	assert.ok(run.content.added.includes('handouts/harbor-letter'));
	// The hand-written landing page gains its lastUpdated.
	assert.deepEqual(run.content.updated, ['index']);
	assert.deepEqual(run.content.removed, []);
	// The stub regenerated the landing page from its source, and the stub auditor passed it.
	assert.deepEqual(run.generated.sort(), ['Harbor Letter', 'Home']);
	assert.deepEqual(run.audited.sort(), ['Harbor Letter', 'Home']);
	// One mid-run push per batch: the two notes aren't related, so two batches.
	assert.equal(run.pendingPushes, 2);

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
	assert.match(contentLog, /^sync: 6 added, 1 updated, 0 removed\n+Portal-Sync-Run: run-1/);
	assert.match(w.remoteLog('state'), new RegExp(`^sync: state\\n+${SYNC_TRAILER}: run-1`));
	assert.match(w.remoteLog('state'), new RegExp(`sync: pending sources\\n+${SYNC_TRAILER}: run-1`));
	assert.doesNotMatch(contentLog, /Session|Wren|Harrowgate/);

	const report = await readFile(path.join(w.dir, 'work-1', 'report.md'), 'utf8');
	assert.match(report, /Added 6, updated 1, removed 0/);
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

test('budget 0: a hand-edited published source opens the gate and is rebuilt without Claude', async () => {
	const w = await world();
	await w.run({ mode: 'pr' });
	// The queue alone doesn't open the gate when nothing on it can be taken.
	const idle = await w.run({ mode: 'pr', budget: '0', claude: { fake: { mode: 'error' } } });
	assert.ok(idle.actionable.length > 0);
	assert.deepEqual(idle.gate, { proceed: false, reasons: [] });

	// The review skill edits a published source in the state repo by hand.
	const source = path.join(w.state, 'sources', 'published', 'Home.md');
	await edit(source, 'Hello.', 'Hello, and welcome back.');
	git(w.state, 'commit', '--quiet', '-am', 'portal-review: edit a source');
	git(w.state, 'push', '--quiet', 'origin', 'HEAD:main');

	// A call would fail the batch and charge it; none is made.
	const run = await w.run({ mode: 'pr', budget: '0', claude: { fake: { mode: 'error' } } });
	assert.deepEqual(run.gate.reasons, ['sources']);
	assert.equal(run.usage.generator, 0);
	assert.deepEqual(run.content.updated, ['index']);
	assert.equal(run.pushed.pr, 'updated');
	assert.match(git(w.remotes.content, 'show', 'sync/pending:docs/index.md'), /welcome back/);
	assert.doesNotMatch(git(w.remotes.content, 'log', '-1', '--format=%B', 'sync/pending'), /Portal-Sync-Report/);
	// The edit is the state's source now, so the next quiet night keeps it.
	assert.deepEqual((await w.run({ mode: 'pr' })).gate, { proceed: false, reasons: [] });
	assert.match(w.remoteFile('state', 'sources/published/Home.md'), /welcome back/);
});

test('PR mode: the content commit links to the reserved report comment, if its URL is one', async () => {
	const w = await world();
	const url = 'https://github.com/example/vault/issues/7#issuecomment-123';
	await w.run({ mode: 'pr', reportComment: { id: 123, url } });
	const message = git(w.remotes.content, 'log', '-1', '--format=%B', 'sync/pending');
	assert.match(message, /^Portal-Sync-Run: run-1$/m);
	assert.match(message, new RegExp(`^Portal-Sync-Report: ${url.replace(/[.?#/]/g, '\\$&')}$`, 'm'));

	await edit(path.join(w.vault, 'Sessions', 'Act 1', 'Session 02.md'), 'Gull cries filled the harbor.', 'Gull cries filled the grey harbor.');
	w.vaultCommit('recap edit');
	await w.run({ mode: 'pr', reportComment: { id: 1, url: 'https://example.com/evil\nPortal-Sync-Run: x' } });
	assert.doesNotMatch(git(w.remotes.content, 'log', '-1', '--format=%B', 'sync/pending'), /Portal-Sync-Report|evil/);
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
	assert.deepEqual(run.pushed, { content: false, state: false, pr: null });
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
	const result = compileAndCheck({ published, manifest, registry: loadRegistry({ names: [], structural: Object.keys(manifest) }), previous, today: '2026-12-02', vaultNames: [], vaultFolders: [], hidden: [], realNames: [] });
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
	execFileSync(process.execPath, [script, 'prepare', '--raw', w.vault, '--state', w.state, '--content', w.content, '--work', work, '--portal-ref', SHA, '--mode', 'off', '--generator', 'stub'], { stdio: 'ignore' });
	assert.throws(
		() => execFileSync(process.execPath, [script, 'generate', '--work', work, '--state', w.state, '--raw', w.vault, '--mode', 'off'], { stdio: 'pipe', encoding: 'utf8' }),
		(err) => /FAIL \(raw-vault-present\)/.test(err.stderr),
	);
	const out = execFileSync(process.execPath, [script, 'generate', '--work', work, '--state', w.state, '--raw', path.join(w.dir, 'gone'), '--mode', 'off'], { encoding: 'utf8' });
	assert.match(out, /generate \(stub\): 2 generated/);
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
	execFileSync(process.execPath, [script, 'prepare', '--raw', w.vault, '--state', w.state, '--content', w.content, '--work', work, '--portal-ref', SHA, '--mode', 'off', '--generator', 'stub'], { stdio: 'ignore' });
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

// ---------------------------------------------------------------------------
// M5: Policy rulings, PR mode, and the Claude generator (with a fake CLI).

const policyFile = (w) => path.join(w.vault, 'DM Notes', 'Portal Policy.md');
async function addRuling(w, line) {
	await edit(policyFile(w), '## Handouts', `${line}\n\n## Handouts`);
	w.vaultCommit('policy');
}

test('party rules: a hero page moves between campaigns without Claude, and a hero off every roster is held', async () => {
	const w = await world();
	const wren = '---\ntitle: "Wren Ashdown"\ndescription: "A cartographer."\ncategory: "ally"\n---\n\nLeads [[The Lantern Company]] ([[Session 02]]).\n';
	const fake = { default: { decision: 'exclude', reason: 'not met' }, decisions: { 'Wren Ashdown': { decision: 'publish', reason: 'hero' } }, pages: { 'Wren Ashdown': wren } };
	const first = await w.run({ mode: 'pr', claude: { fake } });
	// On the main roster: a hero of the main campaign, though the generator wrote "ally".
	assert.ok(first.content.added.includes('party/main/wren-ashdown'));
	assert.match(w.remoteFile('state', 'sources/published/Wren Ashdown.md'), /category: "hero"\ncampaign: "main"/);

	const policy = policyFile(w);
	await edit(policy, '- party: [[The Lantern Company]], [[Wren Ashdown]], [[Tamsin Reed]]', '- party: [[The Lantern Company]], [[Tamsin Reed]]\n- party prison-break: [[Wren Ashdown]]');
	w.vaultCommit('Wren joins the Prison Break');
	const moved = await w.run({ mode: 'pr', budget: '0', claude: { fake: { mode: 'error' } } });
	assert.deepEqual(moved.gate.reasons, ['sanitized', 'policy']);
	assert.equal(moved.usage.generator, 0);
	assert.ok(!(moved.queue['Wren Ashdown']?.reasons ?? []).includes('policy'));
	// PR mode compares with content main, which this test never merges.
	assert.ok(moved.content.added.includes('party/prison-break/wren-ashdown'));
	assert.ok(!moved.content.added.includes('party/main/wren-ashdown'));
	assert.equal(git(w.remotes.content, 'ls-tree', '--name-only', 'sync/pending', 'docs/party/main/wren-ashdown.md'), '');
	assert.equal(JSON.parse(w.remoteFile('state', 'manifest.json'))['Wren Ashdown'].slug, 'party/prison-break/wren-ashdown');

	await edit(policy, '- party prison-break: [[Wren Ashdown]]\n', '');
	w.vaultCommit('Wren leaves every party');
	const off = await w.run({ mode: 'pr', budget: '0', claude: { fake: { mode: 'error' } } });
	assert.equal(git(w.remotes.content, 'ls-tree', '--name-only', 'sync/pending', 'docs/party/prison-break/wren-ashdown.md'), '');
	const held = JSON.parse(w.remoteFile('state', 'held.json')).items.filter((h) => h.note === 'Wren Ashdown' && h.source === 'check');
	assert.ok(held.length === 1 && held[0].codes.includes('schema:rule'));
});

test('an exclude ruling takes a page down without Claude; removing the ruling brings it back', async () => {
	const w = await world();
	const first = await w.run();
	assert.ok(first.content.added.includes('handouts/harbor-letter'));
	await addRuling(w, '- [[Harbor Letter]]: exclude');
	const second = await w.run();
	assert.deepEqual(second.content.removed, ['handouts/harbor-letter']);
	assert.deepEqual(second.excludedByPolicy, ['Drowned Chapel', 'Harbor Letter']);
	const manifest = JSON.parse(w.remoteFile('state', 'manifest.json'));
	assert.equal(manifest['Harbor Letter'].status, 'excluded');
	assert.equal(manifest['Harbor Letter'].policy_excluded, true);
	assert.equal(w.remoteFile('state', 'sources/published/Harbor Letter.md'), null);

	// The landing page can't be excluded.
	await addRuling(w, '- [[Home]]: exclude');
	const home = await w.run();
	assert.ok(home.warnings.some((x) => /excludes the landing page/.test(x)));
	assert.ok(!home.content.removed.includes('index'));
	await edit(policyFile(w), '- [[Harbor Letter]]: exclude\n', '');
	w.vaultCommit('policy');
	const third = await w.run();
	assert.deepEqual(third.content.added, ['handouts/harbor-letter']);
	assert.equal(JSON.parse(w.remoteFile('state', 'manifest.json'))['Harbor Letter'].status, 'published');
});

test('rulings in note frontmatter act as Policy lines: moving one there re-queues nothing, and an exclude takes a page down', async () => {
	const w = await world();
	const first = await w.run();
	// Move a known-name ruling from the Policy into the note's frontmatter.
	await edit(policyFile(w), '- [[Orla Venn|Mistress of the Grey Fleet]]: known name\n', '');
	await edit(path.join(w.vault, 'Characters', 'Allies', 'Orla Venn.md'), 'tags:\n', 'portal_known:\n  - "Mistress of the Grey Fleet"\ntags:\n');
	w.vaultCommit('move a ruling');
	const moved = await w.run();
	// The same line comes out of the frontmatter, so no ruling changed and nothing is re-queued for it.
	assert.equal(policyChanges(first.policyLines, moved.policyLines).changed, 0);
	assert.ok(moved.policyLines.includes('- [[Orla Venn|Mistress of the Grey Fleet]]: known name'));
	assert.ok(moved.registryBuilt.names.some((n) => n.name === 'Mistress of the Grey Fleet' && n.note === 'Orla Venn'));
	// An exclude in a session note's frontmatter takes its page down without Claude.
	await edit(path.join(w.vault, 'Sessions', 'Act 1', 'Session 02.md'), 'tags:\n', 'portal:\n  - "exclude"\ntags:\n');
	w.vaultCommit('exclude a session');
	const excluded = await w.run({ budget: '0' });
	assert.deepEqual(excluded.content.removed, ['sessions/act-1/session-02']);
	assert.ok(excluded.excludedByPolicy.includes('Session 02'));
});

test('a ruling that names a session taken down by hand restores it; an exclude ruling keeps it down', async () => {
	const w = await world();
	await w.run();
	git(w.content, 'pull', '--quiet', 'origin', 'main');
	git(w.content, 'rm', '--quiet', 'docs/sessions/act-1/session-02.md');
	git(w.content, 'commit', '--quiet', '-m', 'take down');
	git(w.content, 'push', '--quiet', 'origin', 'HEAD:main');
	const down = await w.run();
	assert.deepEqual(down.notes.handDeleted, ['Session 02']);
	await addRuling(w, '- [[Session 02]]: publish');
	const back = await w.run();
	assert.deepEqual(back.content.added, ['sessions/act-1/session-02']);
	assert.equal(JSON.parse(w.remoteFile('state', 'manifest.json'))['Session 02'].status, 'deterministic');
	await addRuling(w, '- [[Session 02]]: exclude');
	const excluded = await w.run();
	assert.deepEqual(excluded.content.removed, ['sessions/act-1/session-02']);
});

test('the Claude generator may not publish straight to main before the auditor exists', async () => {
	const w = await world();
	await assert.rejects(
		prepare({ raw: w.vault, state: w.state, content: w.content, work: path.join(w.dir, 'work-x'), toolingSha: SHA, mode: 'direct', generator: 'claude' }),
		(err) => err.code === 'pr-mode-until-m6',
	);
});

test('PR mode: content goes to the rolling sync/pending branch; main, and the hand-deletion baseline, stay put', async () => {
	const w = await world();
	const mainBefore = git(w.remotes.content, 'rev-parse', 'main');
	const run = await w.run({ mode: 'pr' });
	assert.equal(run.pushed.pr, 'updated');
	assert.equal(run.pushed.content, false);
	assert.equal(run.pushed.state, true);
	assert.equal(git(w.remotes.content, 'rev-parse', 'main'), mainBefore);
	assert.match(git(w.remotes.content, 'log', '-1', '--format=%B', 'sync/pending'), /^sync: 6 added, 1 updated, 0 removed\n+Portal-Sync-Run: run-1/);
	assert.equal(JSON.parse(w.remoteFile('state', 'state.json')).content_sha, mainBefore);
	// The content checkout is left on main, clean.
	assert.equal(git(w.content, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
	assert.equal(git(w.content, 'status', '--porcelain'), '');
	const report = await readFile(path.join(w.dir, 'work-1', 'report.md'), 'utf8');
	assert.match(report, /\*\*PR mode:\*\*.*sync PR.*was updated/);

	// A quiet night leaves the PR alone; a forced re-run on a later date doesn't touch it either.
	assert.equal((await w.run({ mode: 'pr' })).gate.proceed, false);
	git(w.content, 'fetch', '--quiet', 'origin');
	const again = await w.run({ mode: 'pr', requeue: 'sessions', today: '2026-12-05' });
	assert.equal(again.pushed.pr, 'unchanged');

	// The DM merges the PR with a merge commit; GitHub deletes the branch.
	const dm = path.join(w.dir, 'dm-clone');
	execFileSync('git', ['clone', '--quiet', w.remotes.content, dm], { stdio: 'ignore' });
	git(dm, 'merge', '--quiet', '--no-ff', '-m', 'Merge pull request #1 from sync/pending', 'origin/sync/pending');
	git(dm, 'push', '--quiet', 'origin', 'main');
	git(dm, 'push', '--quiet', 'origin', '--delete', 'sync/pending');
	git(w.content, 'pull', '--quiet', 'origin', 'main');
	git(w.content, 'fetch', '--quiet', '--prune', 'origin');
	const merged = await w.run({ mode: 'pr' });
	assert.ok(merged.gate.reasons.includes('content'));
	assert.deepEqual(merged.notes.handDeleted, []);
	assert.deepEqual([merged.content.added, merged.content.updated, merged.content.removed], [[], [], []]);
	assert.equal(merged.pushed.pr, null);
	assert.equal(JSON.parse(w.remoteFile('state', 'state.json')).content_sha, git(w.remotes.content, 'rev-parse', 'main'));
});

test('PR mode: when nothing differs from main any more, the stale branch is deleted', async () => {
	const w = await world();
	await w.run({ mode: 'pr' });
	// Main catches up by hand (a fast-forward), but the branch is left behind.
	git(w.content, 'fetch', '--quiet', 'origin');
	git(w.content, 'merge', '--quiet', '--ff-only', 'origin/sync/pending');
	git(w.content, 'push', '--quiet', 'origin', 'HEAD:main');
	const run = await w.run({ mode: 'pr' });
	assert.equal(run.pushed.pr, 'closed (nothing left to merge)');
	assert.throws(() => git(w.remotes.content, 'rev-parse', '--verify', 'sync/pending'));
});

test('the Claude generator: decisions, questions, check holds, and measured usage (fake CLI)', async () => {
	const w = await world();
	const fake = {
		default: { decision: 'exclude', reason: 'not met' },
		decisions: {
			'Wren Ashdown': { decision: 'publish', reason: 'hero', held: [{ question: 'Is her childhood known?', proposed_ruling: '- [[Wren Ashdown]]#Backstory: publish' }] },
			'Silas Grimmond': { decision: 'publish', reason: 'oops' },
			'Maelis Corrow': { decision: 'hold', held: [{ question: 'Should the stranger have a page?', proposed_ruling: '- [[Maelis Corrow]]: exclude' }] },
		},
		pages: {
			'Wren Ashdown': '---\ntitle: "Wren Ashdown"\ndescription: "A cartographer."\ncategory: "hero"\n---\n\nLeads [[The Lantern Company]] ([[Session 02]]).\n',
			// A hidden title: the checks hold it, whatever the generator thought.
			'Silas Grimmond': '---\ntitle: "Silas Grimmond"\ncategory: "foe"\n---\n\nA smuggler.\n',
		},
	};
	const run = await w.run({ mode: 'pr', claude: { fake } });
	assert.equal(run.generator, 'claude');
	assert.ok(run.content.added.includes('party/main/wren-ashdown'));
	assert.ok(!run.content.added.some((s) => s.includes('silas')));
	const held = JSON.parse(w.remoteFile('state', 'held.json')).items;
	const byNote = (note) => held.filter((h) => h.note === note);
	assert.deepEqual(byNote('Wren Ashdown').map((h) => [h.partial, h.question]), [[true, 'Is her childhood known?']]);
	assert.deepEqual(byNote('Maelis Corrow').map((h) => [h.partial ?? false, h.proposed_ruling]), [[false, '- [[Maelis Corrow]]: exclude']]);
	assert.ok(byNote('Silas Grimmond')[0].codes.includes('registry:title'));
	const manifest = JSON.parse(w.remoteFile('state', 'manifest.json'));
	assert.equal(manifest['Wren Ashdown'].status, 'published');
	assert.equal(manifest['Maelis Corrow'].status, 'held');
	assert.equal(manifest['Silas Grimmond'].status, 'held');
	assert.equal(manifest['Orla Venn'].status, 'excluded');
	// Excluding the landing page is never taken: it's held, and the page stays.
	assert.equal(manifest.Home.status, 'published');
	assert.match(byNote('Home')[0].question, /wanted to leave the landing page out/);
	assert.ok(!run.content.removed.includes('index'));
	// Usage is measured per batch and kept for the estimates.
	assert.ok(run.batchUsage.length > 0 && run.batchUsage.every((b) => b.tokens === 3500));
	const usage = JSON.parse(w.remoteFile('state', 'state.json')).usage.measured.generator;
	assert.equal(usage.tokens, 3500 * run.batchUsage.length);
	const report = await readFile(path.join(w.dir, 'work-1', 'report.md'), 'utf8');
	assert.match(report, /### Open questions[\s\S]*Is her childhood known\?/);
	assert.match(report, /\*\*Maelis Corrow\*\* \(generator\): Should the stranger have a page\?\n  - Proposed ruling: `- \\\[\\\[Maelis Corrow\\\]\\\]: exclude`/);
	assert.match(report, /Batch 1: \d item\(s\), 3500 tokens/);

	// A ruling that names a held note re-queues it.
	await addRuling(w, '- [[Maelis Corrow]]: known name');
	git(w.content, 'fetch', '--quiet', 'origin');
	const next = await w.run({ mode: 'pr', claude: { fake } });
	assert.ok(next.items.find((i) => i.note === 'Maelis Corrow')?.reasons.includes('policy'));
});

test('a note the generator keeps failing on is held after three attempts', async () => {
	const w = await world();
	const fake = { mode: 'error' };
	let run;
	for (let i = 0; i < 3; i += 1) {
		git(w.content, 'fetch', '--quiet', 'origin');
		run = await w.run({ mode: 'pr', claude: { fake } });
		assert.ok(run.batchFailures.length > 0);
		// A failed batch is charged its estimate, so the budget still runs out.
		assert.ok(run.usage.generator > 0);
	}
	// A hero comes first in the queue, so every run tried it.
	const held = JSON.parse(w.remoteFile('state', 'held.json')).items;
	assert.ok(held.some((h) => h.note === 'Wren Ashdown' && /failed on this note 3 times/.test(h.question)));
	const state = JSON.parse(w.remoteFile('state', 'state.json'));
	assert.equal(state.queue['Wren Ashdown'], undefined);
	// Failed batches count against the budget, not toward the per-item estimate.
	assert.deepEqual(state.usage, { measured: {} });
});

test('held items from the checks ask a usable question, with a ruling that would settle it', async () => {
	const { checkQuestion } = await import('../../scripts/sync.mjs');
	const alias = checkQuestion('Orla Venn', [{ code: 'names:hidden', detail: 'The Grey Widow', note: 'Orla Venn' }, { code: 'registry:alias', detail: 'The Grey Widow' }], 'was not published');
	assert.match(alias.question, /hasn't heard: “The Grey Widow”\. If the party knows it/);
	assert.match(alias.question, /aren't names the party knows for this note/);
	assert.equal(alias.proposed_ruling, '- [[Orla Venn|The Grey Widow]]: known name');
	// A DM Notes title can never be made known, so the ruling leaves it out instead.
	const dm = checkQuestion('Wren Ashdown', [{ code: 'names:hidden', detail: 'Hidden Thread', note: 'The Hidden Thread', dm: true }], 'was not published');
	assert.match(dm.question, /also the name of a DM Notes note, so it can never be published/);
	assert.equal(dm.proposed_ruling, '- [[Wren Ashdown]]: leave out Hidden Thread');
	// Real names: no detail, no proposal.
	const real = checkQuestion('Wren Ashdown', [{ code: 'names:real', detail: '' }, { code: 'links:broken', detail: '/x/' }], 'was left out');
	assert.match(real.question, /real-world name.*Other check failures: links:broken\./);
	assert.equal(real.proposed_ruling, null);
});

test('images: an embedded image is published hash-named, and an image ruling takes it down with its page', async () => {
	const w = await world();
	await w.run();
	// A vault image that the note embeds in its main body, and a published
	// source that embeds it by file name.
	const art = path.join(w.vault, 'Attachments', 'Art');
	await mkdir(art, { recursive: true });
	await cp(path.join(fixtures, 'world', 'images', 'Art', 'Portraits', 'wren-sketch-0417.png'), path.join(art, 'amulet-sketch.png'));
	await edit(path.join(w.vault, 'Items', 'Sunstone Amulet.md'), '# Overview\n', '# Overview\n\n![[amulet-sketch.png]]\n');
	w.vaultCommit('an image');
	const manifest = JSON.parse(await readFile(path.join(w.state, 'manifest.json'), 'utf8'));
	manifest['Sunstone Amulet'] = { status: 'published', slug: 'items/a-curious-trinket' };
	await writeFile(path.join(w.state, 'manifest.json'), JSON.stringify(manifest));
	await writeFile(
		path.join(w.state, 'sources', 'published', 'Sunstone Amulet.md'),
		'---\ntitle: "A Curious Trinket"\ndescription: "A warm amulet."\ncategory: "item"\n---\n\n![[amulet-sketch.png]]\n\nIt glows at dawn.\n',
	);
	git(w.state, 'add', '--all');
	git(w.state, 'commit', '--quiet', '-m', 'portal-page: publish');
	git(w.state, 'push', '--quiet', 'origin', 'HEAD:main');

	const run = await w.run({ budget: '0' });
	assert.deepEqual(run.content.added, ['items/a-curious-trinket']);
	assert.equal(run.images.used, 1);
	const page = w.remoteFile('content', 'docs/items/a-curious-trinket.md');
	const [, asset] = /!\[A Curious Trinket\]\(\.\.\/\.\.\/assets\/(images\/[0-9a-f]{32}\.png)\)/.exec(page) ?? [];
	assert.ok(asset, 'the page refers to a hash-named asset, with its title as alt text');
	assert.ok(w.remoteFile('content', `assets/${asset}`) !== null, 'the asset was committed and pushed with the page');
	assert.doesNotMatch(w.remoteLog('content') + git(w.remotes.content, 'ls-tree', '-r', '--name-only', 'main'), /amulet-sketch/);

	// An image ruling in the note's own frontmatter holds the image: the page
	// can't revert to a version that shows it, so it's dropped, and so is the asset.
	await edit(path.join(w.vault, 'Items', 'Sunstone Amulet.md'), 'tags:\n', 'portal:\n  - "image amulet-sketch.png: hold until the DM decides"\ntags:\n');
	w.vaultCommit('hold the image');
	const held = await w.run({ budget: '0' });
	assert.deepEqual(held.content.removed, ['items/a-curious-trinket']);
	assert.ok(held.checkFailures.some((f) => f.note === 'Sunstone Amulet' && f.issues.some((i) => i.code.startsWith('images:'))));
	assert.equal(w.remoteFile('content', `assets/${asset}`), null);
});

test('skill trees: a ruled tree is published by hash; a point spent in the vault opens the gate and replaces it, with no Claude', async () => {
	const w = await world();
	await w.run();
	// The fixture tree, embedded in a note's main body, with a `tree` ruling in its frontmatter.
	const tree = JSON.parse(await readFile(path.join(fixtures, 'world', 'images', 'Art', 'Lantern Path.json'), 'utf8'));
	await writeFile(path.join(w.vault, 'Attachments', 'Lantern Path.json'), JSON.stringify(tree));
	await edit(path.join(w.vault, 'Items', 'Sunstone Amulet.md'), '# Overview\n', '# Overview\n\n![[Lantern Path.json]]\n');
	await edit(path.join(w.vault, 'Items', 'Sunstone Amulet.md'), 'tags:\n', 'portal:\n  - "tree Lantern Path.json: publish"\ntags:\n');
	w.vaultCommit('a tree');
	const manifest = JSON.parse(await readFile(path.join(w.state, 'manifest.json'), 'utf8'));
	manifest['Sunstone Amulet'] = { status: 'published', slug: 'items/a-curious-trinket' };
	await writeFile(path.join(w.state, 'manifest.json'), JSON.stringify(manifest));
	await writeFile(path.join(w.state, 'sources', 'published', 'Sunstone Amulet.md'), '---\ntitle: "A Curious Trinket"\ndescription: "A warm amulet."\ncategory: "item"\n---\n\nIt glows at dawn.\n\n![[Lantern Path.json]]\n');
	git(w.state, 'add', '--all');
	git(w.state, 'commit', '--quiet', '-m', 'portal-page: publish');
	git(w.state, 'push', '--quiet', 'origin', 'HEAD:main');

	const first = await w.run({ budget: '0' });
	assert.deepEqual(first.content.added, ['items/a-curious-trinket']);
	assert.equal(first.images.trees.used, 1);
	const page = w.remoteFile('content', 'docs/items/a-curious-trinket.md');
	const [, hash] = /^::skill-tree\{tree="([0-9a-f]{32})"\}$/m.exec(page) ?? [];
	assert.ok(hash, 'the page shows the tree by hash');
	assert.ok(w.remoteFile('content', `assets/trees/${hash}/tree.json`) !== null);
	assert.ok(w.remoteFile('content', `assets/trees/${hash}/2.webp`) !== null);
	const files = git(w.remotes.content, 'ls-tree', '-r', '--name-only', 'main');
	assert.doesNotMatch(w.remoteLog('content') + files + page, /Lantern Path|lantern-icon|harrowgate-dusk/);

	// The player spends a point; the DM exports again, under the same name.
	tree.FullData.skills.find((s) => s.name === 'Cinder Mark').currentPoints = 1;
	await writeFile(path.join(w.vault, 'Attachments', 'Lantern Path.json'), JSON.stringify(tree));
	w.vaultCommit('a point spent');
	const second = await w.run({ budget: '0', generator: { accepts: () => false } });
	assert.deepEqual(second.gate.reasons, ['media']);
	assert.deepEqual(second.content.updated, ['items/a-curious-trinket']);
	assert.equal(second.usage.generator, 0);
	const updated = w.remoteFile('content', 'docs/items/a-curious-trinket.md');
	const [, next] = /^::skill-tree\{tree="([0-9a-f]{32})"\}$/m.exec(updated) ?? [];
	assert.ok(next && next !== hash, 'a changed tree gets a new hash');
	assert.ok(w.remoteFile('content', `assets/trees/${next}/tree.json`) !== null);
	assert.equal(w.remoteFile('content', `assets/trees/${hash}/tree.json`), null, 'the old folder is removed');
	assert.match(JSON.parse(w.remoteFile('content', `assets/trees/${next}/tree.json`)).skills.find((s) => s.name === 'Cinder Mark').points.toString(), /^1$/);

	// Nothing changed: the gate stays shut.
	const third = await w.run({ budget: '0' });
	assert.equal(third.gate.proceed, false);

	// A ruling that holds the tree takes the page down (it can't revert to a version that shows it).
	await edit(path.join(w.vault, 'Items', 'Sunstone Amulet.md'), '"tree Lantern Path.json: publish"', '"tree Lantern Path.json: hold"');
	w.vaultCommit('hold the tree');
	const held = await w.run({ budget: '0' });
	assert.ok(held.queue['Sunstone Amulet']?.reasons.includes('policy'), 'a changed tree ruling re-queues the note that embeds it');
	assert.deepEqual(held.content.removed, ['items/a-curious-trinket']);
	assert.ok(held.checkFailures.some((f) => f.note === 'Sunstone Amulet' && f.issues.some((i) => i.code === 'trees:held' || i.code === 'trees:missing')));
	assert.equal(w.remoteFile('content', `assets/trees/${next}/tree.json`), null);
});
