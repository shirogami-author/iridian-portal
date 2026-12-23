// The generator wrapper (scripts/lib/generator.mjs) and its check command
// (scripts/generator-check.mjs), with a fake Claude CLI.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { generatorCheck } from '../../scripts/generator-check.mjs';
import { ClaudeError, UsageLimitError } from '../../scripts/lib/claude.mjs';
import { CHECK_COMMAND, claudeGenerator, handoutSource, partySource, readOutputs, reducedManifest, slugFor, withHandouts } from '../../scripts/lib/generator.mjs';
import { fakeClaudeBin, fixtures, root } from '../helpers.mjs';

const temp = async (name) => mkdtemp(path.join(os.tmpdir(), `portal-gen-${name}-`));
const cleanup = [];
after(async () => {
	for (const dir of cleanup) await rm(dir, { recursive: true, force: true });
	delete process.env.FAKE_CLAUDE;
});

async function setup() {
	const work = await temp('work');
	const sanitized = await temp('sanitized');
	cleanup.push(work, sanitized);
	await writeFile(path.join(sanitized, 'Orla Venn.md'), '---\nkind: "character"\n---\n\nA captain.\n');
	const context = () => ({
		published: { 'Orla Venn': '---\ntitle: "Orla Venn"\ncategory: "ally"\n---\n\nOld.\n' },
		pending: {},
		manifest: { 'Orla Venn': { status: 'published', slug: 'people/orla-venn', reason: 'a private reason', held_hash: 'sha256:x' } },
		registry: { names: [{ name: 'Orla Venn', note: 'Orla Venn' }], structural: [] },
		sanitizedNames: [{ name: 'Orla Venn', note: 'Orla Venn' }],
		rulings: new Map([['Orla Venn', ['- [[Orla Venn]]: known name']]]),
		links: new Map([['Orla Venn', ['Session 03']]]),
	});
	return { work, sanitized, context, bin: await fakeClaudeBin() };
}
const batch = (...notes) => notes.map((note) => ({ note, reasons: ['changed'], kind: 'character' }));

test('a batch runs locked down: dontAsk, the granted folders, writes to out/ only, and one command', async () => {
	const s = await setup();
	process.env.FAKE_CLAUDE = JSON.stringify({ decisions: { 'Orla Venn': { decision: 'publish', reason: 'cited', held: [{ question: 'Her past?', proposed_ruling: '- [[Orla Venn]]#Backstory: publish' }] } } });
	const gen = claudeGenerator({ work: s.work, sanitizedDir: s.sanitized, context: s.context, bin: s.bin, model: 'sonnet' });
	const { results, usage } = await gen.generate(batch('Orla Venn'));
	assert.equal(results.length, 1);
	assert.equal(results[0].decision, 'publish');
	assert.match(results[0].text, /A page about Orla Venn/);
	assert.deepEqual(results[0].questions, [{ question: 'Her past?', proposed_ruling: '- [[Orla Venn]]#Backstory: publish' }]);
	assert.deepEqual(usage, { tokens: 3500, cacheRead: 9000, output: 500, turns: 4, costUsd: 0.12 });

	const scratch = path.join(await (await import('node:fs/promises')).realpath(s.work), 'scratch-gen-1');
	const call = JSON.parse(await readFile(path.join(scratch, 'fake-call.json'), 'utf8'));
	const args = call.args;
	const after = (flag) => args[args.indexOf(flag) + 1];
	assert.equal(call.cwd, root);
	assert.equal(call.env.PORTAL_GENERATOR_SCRATCH, scratch);
	assert.equal(call.env.ANTHROPIC_API_KEY, null);
	assert.equal(after('--permission-mode'), 'dontAsk');
	assert.equal(after('--setting-sources'), 'project');
	assert.ok(args.includes('--strict-mcp-config') && args.includes('--no-session-persistence'));
	assert.equal(after('--tools'), 'Read,Glob,Grep,Write,Edit,Bash');
	assert.equal(after('--settings'), path.join(root, '.claude', 'sync-settings.json'));
	assert.deepEqual(args.slice(args.indexOf('--allowedTools') + 1, args.indexOf('--allowedTools') + 4), [`Write(/${scratch}/out/**)`, `Edit(/${scratch}/out/**)`, `Bash(${CHECK_COMMAND})`]);
	// The prompt comes right after a non-variadic flag, so it isn't read as a directory.
	assert.equal(args.at(-3), '--max-turns');
	assert.equal(args.at(-1), `/sync-portal ${scratch}`);

	// The inputs: no private manifest fields, the previous source, the rulings.
	const manifest = JSON.parse(await readFile(path.join(scratch, 'check', 'manifest.json'), 'utf8'));
	assert.deepEqual(manifest, { 'Orla Venn': { status: 'published', slug: 'people/orla-venn' } });
	assert.match(await readFile(path.join(scratch, 'previous', 'Orla Venn.md'), 'utf8'), /Old\./);
	const batchMd = await readFile(path.join(scratch, 'batch.md'), 'utf8');
	assert.match(batchMd, /- \[\[Orla Venn\]\]: known name/);
	assert.match(batchMd, /Session 03\.md/);
	assert.doesNotMatch(batchMd, /private reason/);
	assert.deepEqual(JSON.parse(await readFile(path.join(scratch, 'check', 'access.json'), 'utf8')), {});
});

test('a hidden page: the rulings reach the check, and the writer is not shown the field', async () => {
	const s = await setup();
	process.env.FAKE_CLAUDE = '{}';
	const page = '---\ntitle: "Orla Venn"\ncategory: "ally"\naccess: "sealed"\n---\n\nOld.\n';
	const context = () => ({ ...s.context(), published: { 'Orla Venn': page }, access: { 'Orla Venn': 'sealed' } });
	await claudeGenerator({ work: s.work, sanitizedDir: s.sanitized, context, bin: s.bin }).generate(batch('Orla Venn'));
	const read = (...p) => readFile(path.join(s.work, 'scratch-gen-1', ...p), 'utf8');
	assert.deepEqual(JSON.parse(await read('check', 'access.json')), { 'Orla Venn': 'sealed' });
	assert.equal(await read('previous', 'Orla Venn.md'), page.replace('access: "sealed"\n', ''));
	assert.equal(await read('check', 'published', 'Orla Venn.md'), page);
});

test('the generator check applies the rulings that hide pages, and warns about an access they do not give', async () => {
	const scratch = await temp('access');
	cleanup.push(scratch);
	for (const dir of ['check/published', 'out']) await mkdir(path.join(scratch, dir), { recursive: true });
	const write = (rel, data) => writeFile(path.join(scratch, rel), typeof data === 'string' ? data : JSON.stringify(data));
	const page = (title, access, body = 'Text.') => `---\ntitle: "${title}"\ncategory: "place"\n${access ? `access: "${access}"\n` : ''}---\n\n${body}\n`;
	await write('check/manifest.json', { Quay: { status: 'published', slug: 'places/quay' } });
	await write('check/vault-names.json', { names: [] });
	await write('check/access.json', { Cellar: 'unlisted', Letter: 'sealed', Quay: 'sealed' });
	await write('registry.json', { names: [], structural: [] });
	await write('check/published/Quay.md', page('Quay'));
	await write('out/Cellar.md', page('The Cellar', 'sealed'));
	await write('out/Letter.md', page('A Letter', undefined, '![A Letter](../../assets/images/x.png)'));
	await write('out/Listed.md', page('Listed', 'unlisted', '[[Cellar|below]]'));
	await write('out/Quay.md', page('Quay', 'sealed'));
	const { results, unruled } = await generatorCheck(scratch);
	assert.deepEqual(unruled, ['Cellar', 'Listed']);
	assert.deepEqual(results.filter(([, issues]) => issues.length > 0).map(([note]) => note), ['Letter']);
	await rm(path.join(scratch, 'out', 'Letter.md'));
	const out = execFileSync(process.execPath, [path.join(root, 'scripts', 'generator-check.mjs')], { encoding: 'utf8', env: { ...process.env, PORTAL_GENERATOR_SCRATCH: scratch } });
	assert.match(out, /PASS Cellar[\s\S]*WARN Cellar: access:unruled[\s\S]*WARN Listed: access:unruled[\s\S]*3 page\(s\), 0 failing/);
	// A batch folder from before the rulings had their own file still works.
	await rm(path.join(scratch, 'check', 'access.json'));
	assert.deepEqual((await generatorCheck(scratch)).unruled, ['Cellar', 'Listed', 'Quay']);
});

test('the raw vault is denied by name in local mode', async () => {
	const s = await setup();
	const vault = await temp('vault');
	cleanup.push(vault);
	process.env.FAKE_CLAUDE = '{}';
	await claudeGenerator({ work: s.work, sanitizedDir: s.sanitized, context: s.context, bin: s.bin, deny: [vault] }).generate(batch('Orla Venn'));
	const { realpath } = await import('node:fs/promises');
	const call = JSON.parse(await readFile(path.join(await realpath(s.work), 'scratch-gen-1', 'fake-call.json'), 'utf8'));
	const real = await realpath(vault);
	for (const tool of ['Read', 'Grep', 'Glob']) assert.ok(call.args.includes(`${tool}(/${real}/**)`), tool);
});

test('usage limits, failed calls, and changes to the portal checkout', async () => {
	const s = await setup();
	const gen = (extra = {}) => claudeGenerator({ work: s.work, sanitizedDir: s.sanitized, context: s.context, bin: s.bin, ...extra });
	process.env.FAKE_CLAUDE = JSON.stringify({ mode: 'usage-limit' });
	await assert.rejects(gen().generate(batch('Orla Venn')), UsageLimitError);
	process.env.FAKE_CLAUDE = JSON.stringify({ mode: 'error' });
	// A failed call still reports what it used, so the budget is charged for it.
	await assert.rejects(gen().generate(batch('Orla Venn')), (err) => err instanceof ClaudeError && /error_max_turns/.test(err.code) && err.tokens === 3500);
	// A portal checkout that changes during the call stops the run.
	const portal = await temp('portal');
	cleanup.push(portal);
	execFileSync('git', ['init', '--quiet', portal]);
	await mkdir(path.join(portal, '.claude'), { recursive: true });
	await writeFile(path.join(portal, '.claude', 'sync-settings.json'), '{}');
	process.env.FAKE_CLAUDE = JSON.stringify({ mode: 'touch-portal' });
	await assert.rejects(gen({ portal }).generate(batch('Orla Venn')), (err) => err instanceof ClaudeError && err.code === 'portal-modified');
	// Without a git checkout to compare, the batch doesn't run at all.
	const bare = await temp('bare');
	cleanup.push(bare);
	await assert.rejects(gen({ portal: bare }).generate(batch('Orla Venn')), (err) => err.code === 'portal-not-a-checkout');
	// A silent call leaves the notes undecided: they stay on the queue.
	process.env.FAKE_CLAUDE = JSON.stringify({ mode: 'silent' });
	const { results } = await gen().generate(batch('Orla Venn'));
	assert.deepEqual(results.map((r) => r.decision), ['none']);
});

test('outputs are validated: unknown decisions, missing sources, and holds', async () => {
	const out = await temp('out');
	cleanup.push(out);
	await writeFile(path.join(out, 'decisions.json'), JSON.stringify([
		{ note: 'A', decision: 'publish', reason: 'r' },
		{ note: 'B', decision: 'maybe' },
		{ note: 'C', decision: 'hold', reason: 'unsure', held: [{ question: 'Should C exist?', proposed_ruling: '- [[C]]: exclude' }, { question: 'And its name?' }] },
		{ note: 'D', decision: 'exclude', reason: 'not met', held: [{ question: '' }] },
		{ note: 'Not In Batch', decision: 'publish' },
	]));
	await writeFile(path.join(out, 'B.md'), 'x');
	const results = await readOutputs(out, ['A', 'B', 'C', 'D', 'E'].map((note) => ({ note })));
	assert.deepEqual(results.map((r) => [r.note, r.decision]), [['A', 'none'], ['B', 'none'], ['C', 'hold'], ['D', 'exclude'], ['E', 'none']]);
	assert.equal(results[2].question, 'Should C exist?');
	assert.equal(results[2].proposed_ruling, '- [[C]]: exclude');
	assert.deepEqual(results[2].questions, [{ question: 'And its name?', proposed_ruling: null }]);
	assert.deepEqual(results[3].questions, []);
});

test('handouts are published verbatim without Claude, and cost nothing', async () => {
	const inner = { name: 'x', accepts: () => false, generate: async () => assert.fail('Claude was called') };
	const source = handoutSource({ title: 'Harbor Letter', body: 'Meet me.\n' });
	assert.equal(source, '---\ntitle: "Harbor Letter"\ncategory: "handout"\n---\n\nMeet me.\n');
	assert.equal(slugFor('Harbor Letter', source), 'handouts/harbor-letter');
	const gen = withHandouts(inner, (note) => (note === 'Harbor Letter' ? source : null));
	assert.ok(gen.accepts({ note: 'Harbor Letter', kind: 'handout' }));
	assert.ok(!gen.accepts({ note: 'Orla', kind: 'character' }));
	const { results, usage } = await gen.generate([{ note: 'Harbor Letter', kind: 'handout' }]);
	assert.deepEqual(usage, { tokens: 0, items: 0 });
	assert.equal(results[0].text, source);
	assert.deepEqual(reducedManifest({ A: { status: 'held', reason: 'secret', held_hash: 'x' } }), { A: { status: 'held' } });
});

test('the generator check: the batch pages against every published page, in generator mode', async () => {
	const scratch = await temp('check');
	cleanup.push(scratch);
	const { cp } = await import('node:fs/promises');
	await mkdir(path.join(scratch, 'check'), { recursive: true });
	await cp(path.join(fixtures, 'world', 'sources'), path.join(scratch, 'check', 'published'), { recursive: true });
	await cp(path.join(fixtures, 'world', 'manifest.json'), path.join(scratch, 'check', 'manifest.json'));
	await cp(path.join(fixtures, 'world', 'registry.json'), path.join(scratch, 'registry.json'));
	await writeFile(path.join(scratch, 'check', 'vault-names.json'), JSON.stringify({ names: [{ name: 'Maelis Corrow', note: 'Maelis Corrow' }] }));
	await mkdir(path.join(scratch, 'out'));
	await writeFile(path.join(scratch, 'out', 'Good Friend.md'), '---\ntitle: "Good Friend"\ncategory: "ally"\n---\n\nFriend of [[Wren Ashdown]] ([[Session 1]]).\n');
	await writeFile(path.join(scratch, 'out', 'decisions.json'), '[]');
	await writeFile(path.join(scratch, 'out', 'Bad Friend.md'), '---\ntitle: "Bad Friend"\ncategory: "ally"\n---\n\nFriend of [[Maelis Corrow]].\n');
	const { results, checked } = await generatorCheck(scratch);
	assert.equal(checked, 2);
	const byNote = Object.fromEntries(results.map(([note, issues]) => [note, issues.map((i) => i.code)]));
	assert.deepEqual(byNote, { 'Bad Friend': ['links:bare-hidden'], 'Good Friend': [] });

	// The command as Claude runs it: no arguments, the folder from the environment.
	const script = path.join(root, 'scripts', 'generator-check.mjs');
	assert.throws(() => execFileSync(process.execPath, [script], { stdio: 'pipe', env: { ...process.env, PORTAL_GENERATOR_SCRATCH: '' } }));
	let output = '';
	try {
		execFileSync(process.execPath, [script], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PORTAL_GENERATOR_SCRATCH: scratch } });
	} catch (err) {
		output = err.stdout;
		assert.equal(err.status, 1);
	}
	assert.match(output, /FAIL Bad Friend: links:bare-hidden \(Maelis Corrow\)/);
	assert.match(output, /PASS Good Friend/);
});

test("partySource: the Policy's party rules decide hero pages and their campaign", () => {
	const page = (category, extra = '') => `---\ntitle: "Kestrel Vane"\ndescription: "A lockpick."\ncategory: "${category}"\n${extra}---\n\nA lockpick.\n`;
	// On a roster: a hero of that campaign, whatever the generator called her.
	assert.equal(partySource(page('ally'), 'prison-break'), page('hero', 'campaign: "prison-break"\n'));
	assert.equal(partySource(page('hero'), 'main'), page('hero', 'campaign: "main"\n'));
	assert.equal(partySource(page('party'), 'main'), page('party', 'campaign: "main"\n'));
	assert.equal(slugFor('Kestrel Vane', partySource(page('ally'), 'prison-break')), 'party/prison-break/kestrel-vane');
	// Already right: the text comes back as it was.
	const done = page('hero', 'campaign: "main"\n');
	assert.equal(partySource(done, 'main'), done);
	// Not on a roster: a hero page loses its campaign (the schema check holds it); others are left alone.
	assert.equal(partySource(done, undefined), page('hero'));
	assert.equal(partySource(page('ally'), undefined), page('ally'));
	const session = '---\ntitle: "Session 1"\ncategory: "session"\nsession: 1\ncampaign: "main"\nact: "Act 1"\n---\n\nRecap.\n';
	assert.equal(partySource(session, 'prison-break'), session);
	assert.equal(partySource('no frontmatter', 'main'), 'no frontmatter');
});
