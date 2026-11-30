import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_BUDGET, Meter, parseBudget, planBudget, recordUsage } from '../../scripts/lib/budget.mjs';
import { isUsageLimit } from '../../scripts/lib/claude.mjs';
import { applyRenames, batchItems, buildQueue, findHandDeletions, parseRequeue, policyChanges } from '../../scripts/lib/queue.mjs';
import { daysUntil, expiryWarning, renderReport, splitReport } from '../../scripts/lib/report.mjs';
import { revertible } from '../../scripts/sync.mjs';

const note = (title, kind, body = '', hash = `h-${title}`) => ({ title, data: { kind }, body, hash });

test('requeue values', () => {
	assert.deepEqual(parseRequeue('none'), { type: 'none' });
	assert.deepEqual(parseRequeue(''), { type: 'none' });
	assert.deepEqual(parseRequeue('all'), { type: 'all' });
	assert.deepEqual(parseRequeue('sessions'), { type: 'sessions' });
	assert.deepEqual(parseRequeue('ally'), { type: 'category', value: 'ally' });
	assert.deepEqual(parseRequeue('kind:location'), { type: 'kind', value: 'location' });
	for (const bad of ['kind:nope', 'friends', 'all,ally']) assert.throws(() => parseRequeue(bad), { code: 'bad-requeue' });
});

test('the queue: eligibility, reasons, and priority order', () => {
	const notes = [
		note('Home', 'index'),
		note('Session Index', 'index'),
		note('Portal Policy', 'policy'),
		note('Session 01', 'session'),
		note('Session 02', 'session'),
		note('Ada', 'character', 'Met her ([[Session 01]]) and again ([[Session 02]]).'),
		note('Bram', 'character', 'Seen once ([[Session 01]]).'),
		note('Cove', 'location'),
		note('Dell', 'location'),
		note('Hero', 'character'),
		note('Unchanged', 'item'),
		note('Ruled Out', 'item'),
	];
	const manifest = {
		Unchanged: { status: 'published', sanitized_hash: 'h-Unchanged', slug: 'items/unchanged' },
		'Ruled Out': { status: 'excluded', sanitized_hash: 'h-Ruled Out' },
		Cove: { status: 'published', sanitized_hash: 'old', slug: 'places/cove' },
	};
	const { items, queue } = buildQueue({
		notes,
		manifest,
		deterministic: new Set(['Session 01']),
		recapLinks: new Set(['Dell']),
		policyNotes: new Set(['Unchanged']),
		heroes: new Set(['Hero']),
	});
	assert.deepEqual(
		items.map((i) => [i.note, i.priority]),
		[
			['Unchanged', 1],
			['Dell', 2],
			['Hero', 3],
			['Ada', 4],
			['Bram', 4],
			['Cove', 5],
			['Home', 5],
			['Session 02', 5],
		],
	);
	assert.deepEqual(queue.Cove.reasons, ['changed']);
	assert.deepEqual(queue.Unchanged.reasons, ['policy']);
	assert.ok(!('Ruled Out' in queue) && !('Session Index' in queue) && !('Portal Policy' in queue) && !('Session 01' in queue));
});

test('the queue keeps last run’s reasons, and requeues by category or kind', () => {
	const notes = [note('Ada', 'character'), note('Cove', 'location')];
	const manifest = {
		Ada: { status: 'published', sanitized_hash: 'h-Ada', slug: 'people/ada' },
		Cove: { status: 'published', sanitized_hash: 'h-Cove', slug: 'places/cove' },
	};
	const published = { Ada: '---\ntitle: "Ada"\ncategory: "ally"\n---\n\nHi.\n', Cove: '---\ntitle: "Cove"\ncategory: "place"\n---\n\nHi.\n' };
	const base = { notes, manifest, deterministic: new Set(), published };
	assert.deepEqual(buildQueue(base).items, []);
	assert.deepEqual(buildQueue({ ...base, persisted: { Cove: { reasons: ['recap-link'] } } }).items.map((i) => [i.note, i.priority]), [['Cove', 2]]);
	assert.deepEqual(buildQueue({ ...base, requeue: parseRequeue('ally') }).items.map((i) => i.note), ['Ada']);
	assert.deepEqual(buildQueue({ ...base, requeue: parseRequeue('kind:location') }).items.map((i) => i.note), ['Cove']);
	assert.deepEqual(buildQueue({ ...base, requeue: parseRequeue('all') }).items.map((i) => i.note), ['Ada', 'Cove']);
});

test('a carried-over pending source covers its note until the note changes', () => {
	const notes = [note('Ada', 'character'), note('Bram', 'character')];
	const pending = { Ada: { sanitized_hash: 'h-Ada' }, Bram: { sanitized_hash: 'stale' } };
	const { items, discardPending } = buildQueue({ notes, manifest: {}, pending, deterministic: new Set() });
	assert.deepEqual(items.map((i) => i.note), ['Bram']);
	assert.deepEqual(discardPending, ['Bram']);
	// A new reason (a policy change) makes the carried source stale too.
	const again = buildQueue({ notes, manifest: {}, pending: { Ada: { sanitized_hash: 'h-Ada' } }, deterministic: new Set(), policyNotes: new Set(['Ada']) });
	assert.deepEqual(again.discardPending, ['Ada']);
});

test('renames keep the page; removals drop it; ambiguous matches are removals', () => {
	const manifest = {
		'Old Name': { status: 'published', slug: 'people/old', raw_hash: 'r1' },
		Gone: { status: 'published', slug: 'people/gone', raw_hash: 'r2' },
		'Twin A': { status: 'published', slug: 'items/a', raw_hash: 'r3' },
		'Twin B': { status: 'published', slug: 'items/b', raw_hash: 'r3' },
		Earlier: { status: 'renamed', renamed_to: 'Old Name' },
	};
	const published = { 'Old Name': 'src', Gone: 'src2', 'Twin A': 'a', 'Twin B': 'b' };
	const pending = { 'Old Name': { text: 'p' } };
	const queue = { Gone: { reasons: ['changed'] } };
	const held = [{ note: 'Old Name', source: 'auditor' }, { note: 'Gone', source: 'auditor' }];
	const notes = [
		{ title: 'New Name', rawHash: 'r1' },
		{ title: 'Twin C', rawHash: 'r3' },
		{ title: 'Earlier', rawHash: 'r9' },
	];
	const result = applyRenames({ manifest, notes, previousRaw: {}, published, pending, queue, held });
	assert.deepEqual(result.renamed, [['Old Name', 'New Name']]);
	assert.deepEqual(result.removed.sort(), ['Gone', 'Twin A', 'Twin B']);
	assert.deepEqual(manifest['Old Name'], { status: 'renamed', renamed_to: 'New Name' });
	assert.equal(manifest['New Name'].slug, 'people/old');
	assert.equal(published['New Name'], 'src');
	assert.equal(pending['New Name'].text, 'p');
	assert.deepEqual(held, [{ note: 'New Name', source: 'auditor' }]);
	assert.deepEqual(Object.keys(queue), []);
	// A title renamed away that is back as a note of its own loses its pointer.
	assert.equal(manifest.Earlier, undefined);
});

test('renames use last run’s raw hashes when the manifest’s are older', () => {
	const manifest = { A: { status: 'published', slug: 'items/a', raw_hash: 'decided' } };
	const result = applyRenames({ manifest, notes: [{ title: 'B', rawHash: 'latest' }], previousRaw: { A: 'latest' }, published: {}, pending: {}, queue: {}, held: [] });
	assert.deepEqual(result.renamed, [['A', 'B']]);
});

test('hand deletions: only pages the manifest publishes, deleted outside the sync', () => {
	const manifest = {
		A: { status: 'published', slug: 'people/a' },
		B: { status: 'published', slug: 'people/b' },
		C: { status: 'published', slug: 'people/c' },
		D: { status: 'deterministic', slug: 'sessions/act-1/d' },
		E: { status: 'excluded' },
		Home: { status: 'published', slug: 'index' },
	};
	const who = { 'people/a': 'other', 'people/b': 'sync', 'people/c': null, 'sessions/act-1/d': 'other', index: 'other' };
	assert.deepEqual(findHandDeletions({ manifest, live: new Set(), deletedBy: (s) => who[s] }), ['A', 'D']);
	assert.deepEqual(findHandDeletions({ manifest, live: new Set(['people/a', 'sessions/act-1/d']), deletedBy: (s) => who[s] }), []);
});

test('policy changes name the notes in new and removed rulings', () => {
	const { changed, targets } = policyChanges(['- [[A]]: known name', '- [[B|Bee]]: known'], ['- [[A]]: known name', '- [[C]]: known']);
	assert.equal(changed, 2);
	assert.deepEqual([...targets].sort(), ['B', 'C']);
});

test('batches group related items, up to three', () => {
	const items = ['A', 'B', 'C', 'D', 'E'].map((note) => ({ note }));
	const links = { A: new Set(['c', 'd', 'e']), B: new Set(), C: new Set(), D: new Set(), E: new Set() };
	assert.deepEqual(batchItems(items, (n) => links[n]).map((b) => b.map((i) => i.note)), [['A', 'C', 'D'], ['B'], ['E']]);
});

test('budget: the auditor’s share grows to cover carry-overs', () => {
	assert.equal(parseBudget(''), DEFAULT_BUDGET);
	assert.equal(parseBudget('200_000'), 200000);
	assert.throws(() => parseBudget('-5'), { code: 'bad-budget' });
	assert.deepEqual(planBudget({ budget: 100_000 }), { generator: 60_000, auditor: 40_000 });
	const usage = { auditor: { items: 2, tokens: 30_000 } };
	assert.deepEqual(planBudget({ budget: 100_000, carryOvers: 4, usage }), { generator: 40_000, auditor: 60_000 });
	assert.deepEqual(planBudget({ budget: 100_000, carryOvers: 10, usage }), { generator: 0, auditor: 100_000 });
	let t = 0;
	const meter = new Meter(10, 100, () => t);
	assert.ok(meter.canAfford(10));
	meter.charge(6);
	assert.ok(!meter.canAfford(5));
	t = 100;
	assert.ok(!meter.canAfford(1));
	assert.deepEqual(recordUsage({}, 'auditor', meter), { auditor: { items: 1, tokens: 6 } });
});

test('usage-limit detection', () => {
	assert.ok(isUsageLimit({ is_error: true, result: 'Claude AI usage limit reached|1767225600' }));
	assert.ok(isUsageLimit(null, 'Error: 429 Too Many Requests'));
	assert.ok(!isUsageLimit({ is_error: false, result: 'The usage limit of the river is…' }));
	assert.ok(!isUsageLimit({ is_error: true, result: 'Some other error' }));
});

test('formatting failures revert; anything that may be a leak drops', () => {
	assert.ok(revertible([{ code: 'schema:category' }, { code: 'links:broken' }, { code: 'structure:code' }]));
	for (const code of ['links:bare-hidden', 'callout:secret', 'structure:secret', 'structure:dm-marker', 'structure:html', 'structure:wikilink', 'registry:title', 'structure:vault-path', 'structure:tag']) {
		assert.ok(!revertible([{ code: 'schema:category' }, { code }]), code);
	}
	assert.ok(!revertible([]));
});

test('the report: expiry warnings, rendering, and splitting', () => {
	assert.equal(daysUntil('2026-12-31', '2026-12-01'), 30);
	assert.equal(expiryWarning('2027-06-01', '2026-12-01'), null);
	assert.match(expiryWarning('2026-12-20', '2026-12-01'), /in 19 day/);
	assert.match(expiryWarning('2026-11-20', '2026-12-01'), /expired/);
	const text = renderReport({
		date: '2026-12-01',
		mode: 'direct',
		runId: 'r1',
		outcome: 'finished',
		content: { added: ['people/ada'], updated: ['index'], removed: ['people/gone'] },
		held: [{ note: 'Ada | the *bold*', source: 'check', codes: ['schema:slug'], question: 'Why?', proposed_ruling: null }],
		queue: { actionable: 1, waiting: 2 },
		warnings: ['Tokens expire soon.'],
	});
	assert.match(text, /\[people\/ada\]\(https:\/\/shirogami-author\.github\.io\/iridian-portal\/people\/ada\/\)/);
	assert.match(text, /\(https:\/\/shirogami-author\.github\.io\/iridian-portal\/\)/);
	assert.match(text, /Ada the \\\*bold\\\*/);
	assert.match(text, /Tokens expire soon/);
	const parts = splitReport(`${'line\n'.repeat(50)}`, 60);
	assert.ok(parts.length > 1 && parts.every((p) => p.length < 120));
	assert.match(parts.at(-1), /Part \d+ of \d+/);
});
