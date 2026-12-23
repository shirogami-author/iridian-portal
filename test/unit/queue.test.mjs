import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_BUDGET, DEFAULT_ESTIMATE, MIN_ESTIMATE, Meter, estimate, parseBudget, planBudget, recordUsage } from '../../scripts/lib/budget.mjs';
import { isUsageLimit } from '../../scripts/lib/claude.mjs';
import { applyRenames, batchItems, buildQueue, findHandDeletions, parseRequeue, policyChanges } from '../../scripts/lib/queue.mjs';
import { daysUntil, expiryWarning, markAwaitingPolicy, renderReport, splitReport } from '../../scripts/lib/report.mjs';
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

test('a carried-over pending source is kept unless its note changed or a ruling names it', () => {
	const notes = [note('Ada', 'character'), note('Bram', 'character')];
	const pending = { Ada: { sanitized_hash: 'h-Ada' }, Bram: { sanitized_hash: 'stale' } };
	const { items, discardPending } = buildQueue({ notes, manifest: {}, pending, deterministic: new Set() });
	assert.deepEqual(items.map((i) => i.note), ['Bram']);
	assert.deepEqual(discardPending, ['Bram']);
	// A ruling discards it: what may be published has changed.
	const ruled = buildQueue({ notes, manifest: {}, pending: { Ada: { sanitized_hash: 'h-Ada' } }, deterministic: new Set(), policyNotes: new Set(['Ada']) });
	assert.deepEqual(ruled.discardPending, ['Ada']);
	// A new recap link keeps it, and the item waits until it has been audited.
	const linked = buildQueue({ notes, manifest: {}, pending: { Ada: { sanitized_hash: 'h-Ada' } }, deterministic: new Set(), recapLinks: new Set(['Ada']) });
	assert.deepEqual(linked.discardPending, []);
	assert.deepEqual(linked.items.find((i) => i.note === 'Ada'), { note: 'Ada', reasons: ['recap-link'], priority: 2, citations: 0, kind: 'character', waitsOnPending: true });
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

test('a raw-text rename wins over a sanitized-text fallback', () => {
	const manifest = {
		Old1: { status: 'excluded', sanitized_hash: 's1', raw_hash: 'x' },
		Old2: { status: 'published', slug: 'people/n', sanitized_hash: 's9', raw_hash: 'r1' },
	};
	const result = applyRenames({ manifest, notes: [{ title: 'N', rawHash: 'r1', hash: 's1' }], previousRaw: {}, published: { Old2: 'src' }, pending: {}, queue: {}, held: [] });
	assert.deepEqual(result.renamed, [['Old2', 'N']]);
	assert.deepEqual(result.removed, ['Old1']);
	assert.equal(manifest.N.status, 'published');
});

test('renames use last run’s raw hashes when the manifest’s are older, then the sanitized text', () => {
	const manifest = { A: { status: 'published', slug: 'items/a', raw_hash: 'decided' } };
	const result = applyRenames({ manifest, notes: [{ title: 'B', rawHash: 'latest' }], previousRaw: { A: 'latest' }, published: {}, pending: {}, queue: {}, held: [] });
	assert.deepEqual(result.renamed, [['A', 'B']]);
	// Raw hashes stale (a DM-only edit on a night the gate closed): the sanitized text still matches.
	const m2 = { A: { status: 'published', slug: 'items/a', raw_hash: 'old', sanitized_hash: 's1' } };
	const r2 = applyRenames({ manifest: m2, notes: [{ title: 'B', rawHash: 'new', hash: 's1' }], previousRaw: { A: 'older' }, published: {}, pending: {}, queue: {}, held: [] });
	assert.deepEqual(r2.renamed, [['A', 'B']]);
});

test('a note renamed twice: a new note that takes the title in between leaves the first one’s pointer alone', () => {
	const manifest = {
		First: { status: 'renamed', renamed_to: 'Second' },
		Second: { status: 'renamed', renamed_to: 'Third' },
		Third: { status: 'published', slug: 'items/x', raw_hash: 'r3' },
		// A loop, which nothing should make, ends.
		Loop: { status: 'renamed', renamed_to: 'Pool' },
		Pool: { status: 'renamed', renamed_to: 'Loop' },
	};
	const notes = [{ title: 'Third', rawHash: 'r3' }, { title: 'Second', rawHash: 'new' }];
	applyRenames({ manifest, notes, published: {}, pending: {}, queue: {}, held: [] });
	assert.deepEqual(manifest.First, { status: 'renamed', renamed_to: 'Third' });
	assert.equal(manifest.Second, undefined);
});

test('hand deletions: pages that were live at the last run, deleted outside the sync', () => {
	const manifest = {
		A: { status: 'published', slug: 'people/a' },
		B: { status: 'published', slug: 'people/b' },
		C: { status: 'published', slug: 'people/c' },
		D: { status: 'deterministic', slug: 'sessions/act-1/d' },
		E: { status: 'excluded' },
		Home: { status: 'published', slug: 'index' },
	};
	const baseline = new Set(['people/a', 'people/b', 'sessions/act-1/d', 'index']);
	const bySync = (s) => s === 'people/b';
	// C was never live (a page whose push failed, or a PR not yet merged).
	assert.deepEqual(findHandDeletions({ manifest, live: new Set(), baseline, deletedBySync: bySync }), ['A', 'D']);
	assert.deepEqual(findHandDeletions({ manifest, live: new Set(['people/a', 'sessions/act-1/d']), baseline, deletedBySync: bySync }), []);
	// No baseline (history rewritten): every missing page counts, to fail closed.
	assert.deepEqual(findHandDeletions({ manifest, live: new Set(), baseline: null, deletedBySync: bySync }), ['A', 'B', 'C', 'D']);
});

test('a page taken down by hand stays off the queue until a ruling names it', () => {
	const notes = [note('Ada', 'character', '', 'new-hash')];
	const manifest = { Ada: { status: 'excluded', hand_deleted: true, sanitized_hash: 'old' } };
	const base = { notes, manifest, deterministic: new Set(), recapLinks: new Set(['Ada']), persisted: { Ada: { reasons: ['recap-link'] } } };
	assert.deepEqual(buildQueue(base).items, []);
	assert.deepEqual(buildQueue({ ...base, requeue: parseRequeue('all') }).items, []);
	assert.deepEqual(buildQueue({ ...base, policyNotes: new Set(['Ada']) }).items.map((i) => i.reasons), [['changed', 'policy']]);
	// A ruling seen by a run that stopped before the item is kept.
	assert.deepEqual(buildQueue({ ...base, persisted: { Ada: { reasons: ['policy', 'recap-link'] } } }).items.map((i) => i.reasons), [['changed', 'policy']]);
});

test('a held version of a published note isn’t queued again', () => {
	const manifest = { Ada: { status: 'published', slug: 'people/ada', sanitized_hash: 'v1', held_hash: 'v2' } };
	assert.deepEqual(buildQueue({ notes: [note('Ada', 'character', '', 'v2')], manifest, deterministic: new Set() }).items, []);
	assert.deepEqual(buildQueue({ notes: [note('Ada', 'character', '', 'v3')], manifest, deterministic: new Set() }).items.map((i) => i.note), ['Ada']);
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
	assert.equal(parseBudget('0'), 0);
	assert.deepEqual(planBudget({ budget: 0 }), { generator: 0, auditor: 0 });
	assert.deepEqual(planBudget({ budget: 100_000 }), { generator: 60_000, auditor: 40_000 });
	const usage = { measured: { auditor: { items: 2, tokens: 30_000 } } };
	assert.deepEqual(planBudget({ budget: 100_000, carryOvers: 4, usage }), { generator: 40_000, auditor: 60_000 });
	assert.deepEqual(planBudget({ budget: 100_000, carryOvers: 10, usage }), { generator: 0, auditor: 100_000 });
	let t = 0;
	const meter = new Meter(10, 100, () => t);
	assert.ok(meter.canAfford(10));
	meter.charge(6);
	assert.ok(!meter.canAfford(5));
	t = 100;
	assert.ok(!meter.canAfford(1));
	assert.deepEqual(recordUsage({}, 'auditor', meter), { measured: { auditor: { items: 1, tokens: 6 } } });
	// An M4 stub's made-up counts at the top level are ignored, and dropped on the next record.
	assert.equal(estimate({ generator: { items: 1, tokens: 1000 } }, 'generator'), DEFAULT_ESTIMATE.generator);
	assert.equal(estimate({ measured: { generator: { items: 1, tokens: 1000 } } }, 'generator'), MIN_ESTIMATE);
	assert.deepEqual(recordUsage({ generator: { items: 1, tokens: 1000 } }, 'generator', null), { measured: {} });
});

test('usage-limit detection reads only structured fields and stderr of a failed call', () => {
	assert.ok(isUsageLimit({ is_error: true, result: 'Claude AI usage limit reached|1767225600' }));
	assert.ok(isUsageLimit({ is_error: true, api_error_status: 429, result: 'x' }));
	assert.ok(isUsageLimit(null, 'Error: 429 Too Many Requests', 1));
	assert.ok(!isUsageLimit({ is_error: false, result: 'In the year 429 a rate limit…' }, 'some warning'));
	assert.ok(!isUsageLimit({ is_error: true, subtype: 'error_max_turns', result: 'Hit the rate limit of the mill.' }));
	assert.ok(!isUsageLimit({ is_error: true, result: 'Some other error' }));
});

test('formatting failures revert; anything that may be a leak drops', () => {
	assert.ok(revertible([{ code: 'schema:category' }, { code: 'links:broken' }, { code: 'structure:code' }]));
	for (const code of ['links:bare-hidden', 'callout:secret', 'structure:secret', 'structure:dm-marker', 'structure:html', 'structure:wikilink', 'registry:title', 'structure:vault-path', 'structure:tag']) {
		assert.ok(!revertible([{ code: 'schema:category' }, { code }]), code);
	}
	assert.ok(!revertible([]));
});

test('the report marks questions on notes waiting to be regenerated after a Policy change', () => {
	const held = [
		{ note: 'Ada', source: 'generator', partial: true, question: 'Is the lantern known?', proposed_ruling: '- [[Ada]]: the lantern is known' },
		{ note: 'Ada', source: 'generator', partial: true, question: 'Is the ship known?', proposed_ruling: null },
		{ note: 'Bo', source: 'generator', partial: true, question: 'Is the hat known?', proposed_ruling: null },
		{ note: 'Cy', source: 'generator', question: 'Hold the page?', proposed_ruling: null },
	];
	const queue = { Ada: { reasons: ['new', 'policy'] }, Bo: { reasons: ['changed'] }, Cy: { reasons: ['policy'] } };
	const marked = markAwaitingPolicy(held, queue);
	assert.deepEqual(marked.map((h) => Boolean(h.awaitingPolicy)), [true, true, false, true]);
	assert.ok(held.every((h) => !('awaitingPolicy' in h)), 'the stored items are untouched');
	assert.deepEqual(markAwaitingPolicy(held, {}).map((h) => Boolean(h.awaitingPolicy)), [false, false, false, false]);

	const text = renderReport({ date: '2026-12-01', mode: 'direct', runId: 'r1', outcome: 'finished', held: marked, queue: { actionable: 2, waiting: 0 } });
	const open = text.slice(text.indexOf('### Open questions'));
	assert.match(open, /2 of these \(marked ⏳\) are on notes waiting to be regenerated after a Policy change/);
	assert.match(open, /\*\*Ada\*\* \(generator\): Is the lantern known\?\n {2}- ⏳ \*\*Waiting to be regenerated after a Policy change\.\*\*.*\n {2}- Proposed ruling:/);
	assert.match(open, /\*\*Bo\*\* \(generator\): Is the hat known\?(?!\n {2}- ⏳)/);
	const blocking = text.slice(text.indexOf('### Held items'), text.indexOf('### Open questions'));
	assert.match(blocking, /1 of these \(marked ⏳\)/);
	assert.match(blocking, /\*\*Cy\*\*.*\n {2}- ⏳/);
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
	assert.doesNotMatch(text, /⏳/);
	const parts = splitReport(`${'line\n'.repeat(50)}`, 60);
	assert.ok(parts.length > 1 && parts.every((p) => p.length < 120));
	assert.match(parts.at(-1), /Part \d+ of \d+/);
});

test('the report counts the hidden pages, and says what to do about each ruling that did nothing', () => {
	const codes = ['access:form', 'access:unknown-note', 'access:ineligible', 'words:listed', 'words:short', 'words:long', 'words:duplicate', 'words:repeated', 'access:changed', 'access:listed-again'];
	const base = { date: '2026-12-01', mode: 'direct', runId: 'r1', outcome: 'finished' };
	const text = renderReport({ ...base, hiddenPages: { pages: 2, sealed: 1, words: 3, keysChanged: true }, hiddenWarnings: codes.map((code) => ({ code, note: 'Grey [Bell]' })) });
	assert.match(text, /- Hidden pages: 2 hidden pages \(1 sealed\), 3 words\. Their keys file changed\./);
	for (const code of codes) assert.match(text, new RegExp(`^- \\*\\*Grey \\\\\\[Bell\\\\\\]\\*\\* \\(${code}\\): \\S.{40,}\\.$`, 'm'));
	assert.doesNotMatch(text, /this ruling did nothing/);
	assert.match(text, /access:form.*the writer isn't shown it either.*say it again without “word”/);
	assert.match(text, /access:unknown-note.*its page may now be listed/);
	const none = renderReport({ ...base, hiddenPages: { pages: 0, sealed: 0, words: 0, keysChanged: false } });
	assert.match(none, /- Hidden pages: 0 hidden pages \(0 sealed\), 0 words\.$/m);
	assert.doesNotMatch(none, /Hidden-page rulings/);
	assert.doesNotMatch(renderReport(base), /Hidden/);
});
