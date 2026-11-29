import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePage } from '../../src/lib/frontmatter.mjs';
import { extractRecap, h1Title, parseSessionIndex } from '../../scripts/lib/sessions.mjs';
import { readVault } from '../../scripts/lib/vault.mjs';
import { applySessions, publishSessions } from '../../scripts/publish-sessions.mjs';
import { sanitizeVault } from '../../scripts/sanitize.mjs';
import { fixtureVault } from '../helpers.mjs';

const recapOf = (section) => extractRecap(`# Session 09\n\nNav line.\n\n## Recap\n\n${section}\n\n## Later\n\nNot recap.\n`);

/** The fixture vault, sanitized and parsed as `readSanitized` would. */
async function sanitizedFixture() {
	const { notes } = sanitizeVault(await readVault(await fixtureVault()));
	return notes.map((n) => ({ title: n.title, ...parsePage(n.text), hash: n.sanitizedHash }));
}

test('extractRecap takes the Recap section verbatim, up to the next H1 or H2', () => {
	const ok = recapOf('*As read aloud.*\n\nYou did a thing.\n\n### Not allowed');
	assert.equal(ok.status, 'unexpected');
	const good = recapOf('*As read aloud.*\n\nYou did a thing.\n\n- A list is fine.\n- So is **bold**.');
	assert.deepEqual(good, { status: 'ok', lines: ['*As read aloud.*', '', 'You did a thing.', '', '- A list is fine.', '- So is **bold**.'] });
	assert.equal(recapOf('*As read aloud.*').status, 'empty');
	assert.equal(extractRecap('# Session 09\n\nNo recap here.\n').status, 'missing');
	assert.equal(extractRecap('# Session 09\n\n> [!warning] Recap missing\n> Sorry.\n\n## Recap\n\nText.\n').status, 'missing');
	assert.equal(extractRecap('# S\n\n### Recap\n\nWrong level.\n').status, 'missing');
});

test('extractRecap refuses anything a read-aloud recap should not hold', () => {
	for (const block of [
		'> [!note] A callout',
		'> A plain quote',
		'| a | b |',
		'<div>html</div>',
		'```\ncode\n```',
		'    indented code',
		'![[map.png]]',
		'Text ![alt](x.png)',
		'---',
		'***',
		'Setext\n===',
		'#### A heading',
	]) {
		assert.equal(recapOf(`You did a thing.\n\n${block}`).status, 'unexpected', block);
	}
});

test('h1Title and parseSessionIndex', () => {
	assert.equal(h1Title('Nav\n\n# Session 32: The Title\n\n## Recap\n'), 'Session 32: The Title');
	assert.equal(h1Title('## Only H2\n'), null);
	const rows = parseSessionIndex(
		[
			'| Session | Summary |',
			'| --- | --- |',
			'| [[Session 02]] | First summary. |',
			'| [[Session 03]] — *Titled* | Summary with a [[Note\\|label]] link. |',
			'| [[Session 03]] | A duplicate row is ignored. |',
			'| No link | Ignored. |',
			'| [[Session 04]] |  |',
		].join('\n'),
	);
	assert.deepEqual([...rows], [
		['Session 02', 'First summary.'],
		['Session 03', 'Summary with a [[Note|label]] link.'],
	]);
});

test('publishSessions: one source per verbatim recap, from both campaigns', async () => {
	const { pages, skipped } = publishSessions(await sanitizedFixture());
	assert.deepEqual(
		pages.map((p) => [p.note, p.slug]),
		[
			['Prison Break 01', 'sessions/prison-break/prison-break-01'],
			['Prison Break 02', 'sessions/prison-break/prison-break-02'],
			['Session 02', 'sessions/act-1/session-02'],
			['Session 03', 'sessions/act-1/session-03-a-couriers-coat'],
			['Session 04', 'sessions/act-1-5/session-04'],
		],
	);
	assert.deepEqual(skipped, [{ note: 'Session 05', reason: 'recap-missing' }]);

	const s3 = parsePage(pages.find((p) => p.note === 'Session 03').text);
	assert.deepEqual(s3.data, {
		title: "Session 03: A Courier's Coat",
		category: 'session',
		session: 3,
		campaign: 'main',
		act: 'Act 1',
		summary: 'The company guarded a shipment for the [[The Gilded Hand|Gilded Hand]].',
	});
	assert.match(s3.body, /^\*As read aloud at the start of the following session\.\*\n\nYou guarded/);
	assert.match(s3.body, /- The letter was blank\.\n$/);
	const pb = parsePage(pages.find((p) => p.note === 'Prison Break 01').text);
	assert.equal(pb.data.campaign, 'prison-break');
	assert.equal(pb.data.act, undefined);
	assert.match(pb.body, /^\*From the Prison Break Recap Logs\.\*/);
	assert.doesNotMatch(pb.body, /side campaign/, 'text before ## Recap is not recap');
	const s2 = parsePage(pages.find((p) => p.note === 'Session 02').text);
	assert.doesNotMatch(s2.body, /informant|Clarified|←/);
});

test('publishSessions skips unusual sessions', () => {
	const note = (title, data, body) => ({ title, data: { kind: 'session', ...data }, body });
	const recap = '# T\n\n## Recap\n\nYou did a thing.\n';
	const { pages, skipped } = publishSessions([
		note('No Number', { campaign: 'main', act: 'Act 1' }, recap),
		note('No Title', { session: 2, campaign: 'main', act: 'Act 1' }, '## Recap\n\nText.\n'),
		note('Bad Act', { session: 3, campaign: 'main', act: 'Act 9' }, recap),
		note('Bad Campaign', { session: 4, campaign: 'elsewhere' }, recap),
		note('Twin A', { session: 5, campaign: 'main', act: 'Act 1' }, '# Twin A\n\n## Recap\n\nOne.\n'),
		note('Twin B', { session: 5, campaign: 'main', act: 'Act 1' }, '# Twin B\n\n## Recap\n\nTwo.\n'),
		note('Fine', { session: 5, campaign: 'prison-break' }, '# Fine\n\n## Recap\n\nThree.\n'),
	]);
	assert.deepEqual(pages.map((p) => p.note), ['Fine']);
	assert.deepEqual(skipped, [
		{ note: 'No Number', reason: 'no-number' },
		{ note: 'No Title', reason: 'no-title' },
		{ note: 'Bad Act', reason: 'unknown-act' },
		{ note: 'Bad Campaign', reason: 'no-slug' },
		{ note: 'Twin A', reason: 'duplicate-number' },
		{ note: 'Twin B', reason: 'duplicate-number' },
	]);
});

test('applySessions writes deterministic entries, removes stale ones, and leaves rulings alone', () => {
	const page = (note, slug) => ({ note, slug, text: `text of ${note}`, hash: `sha256:${note}` });
	const manifest = {
		'Session 02': { status: 'deterministic', slug: 'sessions/act-1/session-02', sanitized_hash: 'old' },
		'Session 03': { status: 'excluded', reason: 'taken down' },
		'Session 05': { status: 'deterministic', slug: 'sessions/act-2/session-05' },
		'Some Note': { status: 'published', slug: 'people/some-note' },
	};
	const changes = applySessions(
		manifest,
		{ pages: [page('Session 02', 'sessions/act-1/session-02'), page('Session 03', 'sessions/act-1/session-03'), page('Session 04', 'sessions/act-1-5/session-04')] },
		{ vaultSha: 'abc123', rawHashes: new Map([['Session 02', 'sha256:raw']]) },
	);
	assert.deepEqual(changes.write.map((w) => w.note), ['Session 02', 'Session 04']);
	assert.deepEqual(changes.remove, ['Session 05']);
	assert.equal(changes.kept, 1);
	assert.deepEqual(manifest, {
		'Session 02': { sanitized_hash: 'sha256:Session 02', raw_hash: 'sha256:raw', status: 'deterministic', slug: 'sessions/act-1/session-02', decided_at: 'abc123' },
		'Session 03': { status: 'excluded', reason: 'taken down' },
		'Some Note': { status: 'published', slug: 'people/some-note' },
		'Session 04': { sanitized_hash: 'sha256:Session 04', status: 'deterministic', slug: 'sessions/act-1-5/session-04', decided_at: 'abc123' },
	});
});

test('publishSessions refuses a not-yet-played session, but not other hints', () => {
	const session = (title, encounter) => ({ title, data: { kind: 'session', session: Number(title.slice(-2)), campaign: 'main', act: 'Act 1', encounter }, body: `# ${title}\n\n## Recap\n\nText.\n` });
	const { pages, skipped } = publishSessions([session('Session 09', 'not-yet-played'), session('Session 10', 'not-yet-encountered')]);
	assert.deepEqual(pages.map((p) => p.note), ['Session 10']);
	assert.deepEqual(skipped, [{ note: 'Session 09', reason: 'encounter-hint' }]);
});
