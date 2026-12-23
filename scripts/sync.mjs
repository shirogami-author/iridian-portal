#!/usr/bin/env node
// The sync orchestrator (SPEC §4.2, §5.7). It runs in three phases, so the
// workflow can delete the raw vault before the generator runs and check it
// out again after:
//
//   node scripts/sync.mjs prepare  --raw <vault> --state <state> --content <content> --work <dir> \
//        --portal-ref <sha> --mode pr|direct|off [--sanitized <dir>] [--requeue <value>] \
//        [--budget <tokens>] [--simulate <value>] [--tokens-expire-on YYYY-MM-DD] \
//        [--generator claude|stub] [--model sonnet] [--run-id <id>] [--run-url <url>]
//   node scripts/sync.mjs generate --work <dir> --state <state> --raw <vault> --mode pr|direct|off
//   node scripts/sync.mjs finish   --raw <vault> --state <state> --content <content> --work <dir> \
//        --mode pr|direct|off [--preflight]
//   node scripts/sync.mjs spike    --work <dir> [--model sonnet]
//
// - prepare (steps 1–3): sanitize the raw vault into `<work>/sanitized`;
//   reconcile the state with the vault (renamed and removed notes) and with
//   content main (pages deleted by hand); run the session publisher; build
//   the registry and the queue; and decide the gate. Writes `<work>/run.json`
//   and, on GitHub, `continue=true|false` to $GITHUB_OUTPUT. It writes
//   nothing to the state or content checkouts.
// - generate (step 4): the generator, in batches, to its share of the
//   budget: Claude (scripts/lib/generator.mjs, the /sync-portal skill), with
//   handouts published deterministically. `--generator stub` is for tests.
//   Each finished batch's pending sources are pushed to the state repo
//   straight away (pr and direct modes). It refuses to run while the raw
//   vault is on disk (`--raw` must not exist).
//   `generate` and `finish` take `--mode` again and refuse a run.json that
//   disagrees.
// - finish (steps 5–11, without the M6 sweep): finalize the registry against
//   the raw vault; check the pending sources in full mode (hidden and real
//   names too); audit them (carried-over ones first; a stub until M6);
//   compile and check every published source, reverting or dropping held
//   pages; optionally run the preflight build; write and push content, then
//   state; and write `<work>/report.md`.
//
// Hidden pages (docs/specs/hidden-records.md): the `unlisted` and `sealed`
// rulings are applied to the sources in finish, without Claude, as the party
// rules are, and the hidden pages' keys file (`assets/hidden.json`) is written
// with the pages. Words of power are read from the raw vault, in finish, for
// that file alone. They're in no other output: not the run, the state, the
// report, or a log. The one exception is `<work>/corpus.json`, the text the
// sanitizer removed: a `DM Notes/` note kept there whole may hold one.
//
// Modes: `pr` pushes content to the rolling `sync/pending` branch, for the
// DM to merge, and state to main; `direct` pushes both to main (refused with
// the Claude generator until the auditor arrives in M6); `off` writes and
// pushes nothing (the compiled preview goes to `<work>/preview`); `local`
// (used by scripts/sync-local.mjs) writes the checkouts but never commits or
// pushes.
//
// Prints counts and pass/fail lines only. Everything that names a page or a
// vault note stays in `<work>`, which must be private.

import { execFileSync } from 'node:child_process';
import { cp, lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { parsePage } from '../src/lib/frontmatter.mjs';
import { INDEX_SLUG, isHiddenSlug } from '../src/lib/model.mjs';
import { checkPages, countIssues } from './check.mjs';
import { COMPILED_STATUSES, REVERTIBLE, compileSources, readCompiled, todayUtc, writeContent } from './compile.mjs';
import { AUDITOR_MINUTES, Meter, TIME_CAP_MINUTES, estimate, parseBudget, planBudget, recordUsage } from './lib/budget.mjs';
import { ClaudeError, SIMULATE, UsageLimitError, authSpike, stubAuditor, stubGenerator } from './lib/claude.mjs';
import { MAX_ATTEMPTS, accessSource, claudeGenerator, handoutSource, partySource, slugFor, withHandouts } from './lib/generator.mjs';
import { commitAll, deleteRemoteBranch, deletedBySync, forcePushBranch, git, hasRef, head, isAncestor, isRepo, pagesAt, push, slugsAt, treeOf } from './lib/git.mjs';
import { KEYS_FILE, buildKeys, hiddenCounts, hiddenLine, hiddenRulings, parseKeys, readKeys, writeKeys } from './lib/hidden-pages.mjs';
import { buildImageIndex, embedsIn, imageResolver, mediaHash, notesEmbeddingRuledTrees, writeAssets, writeFileAssets, writeTreeAssets } from './lib/images.mjs';
import { backstorySeed, hygieneList, hygieneMarkdown, hygieneScan } from './lib/hygiene.mjs';
import { loadRegistry } from './lib/names.mjs';
import { isAccessLine, isPartyLine, parsePolicy, rulingsFor, stateLines } from './lib/policy.mjs';
import { applyRenames, batchItems, buildQueue, findHandDeletions, isEligible, linkTargets, parseRequeue, policyChanges } from './lib/queue.mjs';
import { REPORT_COMMENT_FILE, REPORT_TRAILER, expiryWarning, markAwaitingPolicy, renderReport, reportCommentUrl } from './lib/report.mjs';
import { PENDING_PATHS, RUN_HISTORY, loadStateRepo, writePending, writeStateRepo } from './lib/state.mjs';
import { ENTITY_KINDS, HOME, VaultError, readVault, sha256, stringList } from './lib/vault.mjs';
import { applySessions, publishSessions, readSanitized as readSanitizedNotes } from './publish-sessions.mjs';
import { buildRegistry, finalizeRegistry, reviewMarkdown } from './registry.mjs';
import { SanitizeError, sanitizeVault, writeSanitized } from './sanitize.mjs';

const portalRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const MODES = ['direct', 'pr', 'off', 'local'];
export const GENERATORS = ['claude', 'stub'];
export const RUN_VERSION = 2;
/** PR mode's rolling content branch (SPEC §5.12). */
export const PR_BRANCH = 'sync/pending';
/** What the sync writes in the content repo: compiled pages, their images, and the hidden pages' keys file. */
export const CONTENT_DIRS = ['docs', 'assets'];

/** A hash of the published sources ({ note: text }), to notice hand edits between runs. */
export const sourcesHash = (published) => sha256(Object.keys(published).sort().map((note) => `${note}\u0000${published[note]}`).join('\u0001'));

const policyHashOf = (policy) => sha256(policy.lines.join('\n'));

/** A sync failure. `code` is safe to print. */
export class SyncError extends Error {
	constructor(code) {
		super(code);
		this.code = code;
	}
}

export const revertible = (issues) => issues.length > 0 && issues.every((i) => REVERTIBLE.test(i.code));

/** Raw frontmatter that marks a hero or party note (priority 3). */
function isHero(frontmatter) {
	if (!frontmatter) return false;
	if (Object.keys(frontmatter).some((k) => k.toLowerCase() === 'player')) return true;
	return stringList(frontmatter.tags).some((t) => ['hero', 'party', 'disguise'].includes(t.toLowerCase()));
}

export { partySource, slugFor };

/** The registry minus `DM Notes/` titles and aliases (allowlisted handouts keep their titles). */
function withoutDmNames(built, vault, handouts) {
	const { registry } = finalizeRegistry({ registry: built, vault, handouts });
	return { ...built, names: registry.names };
}

/**
 * Finds the note a hidden-page ruling names. A ruling written before the note
 * was renamed still counts: without this, renaming the note alone would put a
 * sealed page in the open. Only the `renamed` entries are read, never the
 * note's own, which may be missing: lifting an `exclude` deletes it.
 */
function hiddenTarget(titles, manifest) {
	const byLower = new Map(titles.map((t) => [t.toLowerCase(), t]));
	const renamedTo = new Map(Object.entries(manifest).filter(([, e]) => e?.status === 'renamed').map(([from, e]) => [from.toLowerCase(), String(e.renamed_to ?? '').toLowerCase()]));
	return (target) => {
		const seen = new Set();
		for (let key = String(target).toLowerCase(); key !== undefined && !seen.has(key); key = renamedTo.get(key)) {
			if (byLower.has(key)) return byLower.get(key);
			seen.add(key);
		}
		return null;
	};
}

/** What the run keeps of `hiddenRulings`: how many words each hidden note has, never the words. */
const hiddenPlan = ({ access, unsealable, words }) => ({ access, unsealable, words: Object.fromEntries(Object.keys(access).map((note) => [note, words.get(note)?.length ?? 0])) });

/**
 * The rulings to apply in finish: the raw vault's, read again for their words.
 * With the same Policy they must come to what prepare planned, so anything else
 * is a fault, and the run stops before it writes. In local mode the DM may edit
 * the vault while the run is under way: then no note gets less than was
 * planned for it, and the next run settles it.
 *
 * @returns {{ hidden: object, words: Map<string, string[]> }} `hidden` for the
 *   run, and the words, for `buildKeys` alone
 */
function rulingsAgain(run, policy) {
	const hideable = new Set(run.hideable);
	const rulings = hiddenRulings(policy, {
		resolveTitle: hiddenTarget(Object.keys(run.noteInfo), run.manifest),
		excluded: new Set(run.excludedByPolicy),
		cannotHide: (note) => !hideable.has(note),
	});
	const { warnings: _, ...planned } = run.hidden;
	if (policyHashOf(policy) === run.hashes.policy && !isDeepStrictEqual(hiddenPlan(rulings), planned)) throw new SyncError('hidden-rulings-differ');
	for (const [note, access] of Object.entries(planned.access)) {
		const now = Object.hasOwn(rulings.access, note) ? rulings.access[note] : undefined;
		if (now === access || now === 'sealed') continue;
		rulings.access[note] = access;
		rulings.warnings.push({ code: 'access:changed', note });
		const count = rulings.words.get(note)?.length ?? 0;
		if (access === 'sealed' && count !== 1) rulings.unsealable[note] = count;
	}
	return { hidden: { ...hiddenPlan(rulings), warnings: rulings.warnings }, words: rulings.words };
}

const writeJson = (file, value) => writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
const exists = async (p) => Boolean(await lstat(p).catch(() => null));

// ---------------------------------------------------------------------------
// Phase 1: prepare (steps 1–3).

/**
 * @param {object} o
 * @param {string} o.raw  the raw vault
 * @param {string} o.state  the state checkout
 * @param {string} o.content  the content checkout
 * @param {string} o.work  a private, empty-or-missing folder
 * @param {string} [o.sanitized]  where the sanitized view goes (default
 *   `<work>/sanitized`). In CI it is a sibling of `work`, because the
 *   generator is granted the sanitized view and must not see `work`.
 * @returns {Promise<object>} the run, also written to `<work>/run.json`
 */
export async function prepare({ raw, state: stateDir, content, work, sanitized: sanitizedDir = path.join(work, 'sanitized'), toolingSha, mode = 'direct', generator: generatorName = 'stub', model = 'sonnet', requeue = 'none', budget, simulate = 'none', today = todayUtc(), vaultSha = null, runId = null, runUrl = null, tokensExpireOn = null, force = false, now = Date.now() }) {
	if (!MODES.includes(mode)) throw new SyncError('bad-mode');
	if (!GENERATORS.includes(generatorName)) throw new SyncError('bad-generator');
	// Until the auditor arrives (M6), the DM's review of the PR is the audit,
	// so a run with Claude may not publish straight to main (SPEC §6, M5).
	if (mode === 'direct' && generatorName === 'claude') throw new SyncError('pr-mode-until-m6');
	if (!SIMULATE.includes(simulate)) throw new SyncError('bad-simulate');
	const requeueSpec = parseRequeue(requeue);
	const budgetTokens = parseBudget(budget);
	await mkdir(work, { recursive: true });

	// 1. Sanitize.
	const vault = await readVault(raw);
	const sanitized = sanitizeVault(vault);
	await writeSanitized(sanitizedDir, sanitized.notes);
	const notes = sanitized.notes.map((n) => {
		const { data, body } = parsePage(n.text);
		return { title: n.title, data, body, hash: n.sanitizedHash, rawHash: n.rawHash };
	});
	const byLower = new Map(notes.map((n) => [n.title.toLowerCase(), n.title]));
	const resolveTitle = (target) => byLower.get(String(target).toLowerCase()) ?? null;
	vaultSha ??= isRepo(raw) ? head(raw) : null;

	const { manifest, state, held, pending, published } = await loadStateRepo(stateDir);
	// Taken before anything below changes the sources: a hand edit to a
	// published source (the review skill) opens the gate.
	const publishedHash = sourcesHash(published);
	const persisted = { ...state.queue };
	const sanitizedHash = sha256(notes.map((n) => `${n.title}\u0000${n.hash}`).join('\n'));
	const policyRaw = vault.notes.find((n) => n.cls === 'policy');
	const policy = parsePolicy(policyRaw ? policyRaw.text : '');
	const policyHash = policyHashOf(policy);
	// Real names and words of power stay out of the state; everything else is
	// diffed run to run. `policyHash` covers every line, so a changed word
	// alone still opens the gate.
	const policyLines = stateLines(policy);
	// The generator's copy of the Policy, as the sanitized view carries it.
	const sanitizedPolicy = parsePolicy(notes.find((n) => n.data.kind === 'policy')?.body ?? '');

	// Content main as it is now, not as the last state push says.
	const previous = await readCompiled(content);
	const contentSha = isRepo(content) ? head(content) : null;

	// Renamed and removed notes, then pages deleted from content main by hand.
	const { renamed, removed } = applyRenames({ manifest, notes, previousRaw: state.raw_hashes, published, pending, queue: persisted, held });
	const hashOf = new Map(notes.map((n) => [n.title, n]));
	// A page generated but not yet audited, whose note was renamed or removed
	// before it had a manifest entry: the rulings name the new title, so the old
	// source would go out without them. The note, if it's still there, is new.
	for (const note of Object.keys(pending)) if (!hashOf.has(note)) delete pending[note];
	held.splice(0, held.length, ...held.filter((h) => hashOf.has(h.note)));
	// Pages deleted by hand since the last run's content commit. On a first
	// run there is nothing to compare with. If that commit is gone (content
	// main was force-pushed), every missing page counts, to fail closed.
	const live = new Set(previous.keys());
	const prepWarnings = [];
	let baseline = live;
	if (contentSha && state.content_sha) {
		if (isAncestor(content, state.content_sha)) baseline = slugsAt(content, state.content_sha);
		else if (mode === 'local') throw new SyncError('content-behind-last-run');
		else baseline = null;
	}
	const handDeleted = findHandDeletions({
		manifest,
		live,
		baseline,
		deletedBySync: (slug) => deletedBySync(content, state.content_sha, `docs/${slug}.md`),
	});
	if (baseline === null && handDeleted.length > 0) {
		prepWarnings.push(`Content main’s history was rewritten since the last run, so the ${handDeleted.length} page(s) missing from it were treated as taken down by hand.`);
	}
	for (const note of handDeleted) {
		manifest[note] = {
			...manifest[note],
			...(hashOf.has(note) ? { sanitized_hash: hashOf.get(note).hash } : {}),
			status: 'excluded',
			reason: 'removed from content main by hand',
			hand_deleted: true,
			decided_at: vaultSha ?? undefined,
		};
		delete manifest[note].slug;
		delete published[note];
		delete pending[note];
		delete persisted[note];
	}

	// Policy rulings: `exclude` (SPEC §5.11, §7). An excluded note has no
	// page and never reaches the generator; when its ruling goes, it's
	// decided again from scratch.
	// Party rules are applied to the sources without Claude (`partySource`),
	// so they re-queue nothing. Nor do the rulings that hide pages
	// (`accessSource`), or a line that turned private because one was added.
	// (When the page is listed again, such a line is new to the generator, so
	// it does re-queue its note.)
	const wordLines = new Set(policy.lines.filter((_, i) => policy.types[i] === 'word'));
	const forClaude = (line) => !isPartyLine(line) && !isAccessLine(line) && !wordLines.has(line);
	const policyDiff = policyChanges((state.policy_lines ?? []).filter(forClaude), policyLines.filter(forClaude));
	const policyNotes = new Set([...policyDiff.targets].map(resolveTitle).filter(Boolean));
	// A changed `known-folder` rule re-queues the notes in the folder.
	const inFolder = (folder) => {
		const f = folder.toLowerCase();
		return vault.notes.filter((n) => ENTITY_KINDS.has(n.cls) && (n.folder.toLowerCase() === f || n.folder.toLowerCase().startsWith(`${f}/`)));
	};
	for (const line of policyDiff.lines) for (const folder of parsePolicy(line).knownFolders) for (const n of inFolder(folder)) policyNotes.add(n.title);
	// A changed `tree` ruling re-queues the notes that embed the tree
	// (docs/specs/skill-trees.md), so their pages can show it or leave it out.
	const treeRulingChanges = policyDiff.lines.flatMap((line) => parsePolicy(line).trees);
	for (const title of notesEmbeddingRuledTrees(treeRulingChanges, notes, vault.files.map((f) => f.rel))) policyNotes.add(title);
	const excluded = new Set(policy.exclude.map(resolveTitle).filter(Boolean));
	// An exclude ruling that names no note (a typo) fails open, so it's reported.
	const unresolved = policy.exclude.filter((t) => !resolveTitle(t));
	if (unresolved.length > 0) prepWarnings.push(`The Portal Policy excludes ${unresolved.length} note(s) that aren't in the vault (a typo, or a DM note?): ${unresolved.map((t) => `[[${t}]]`).join(', ')}. Nothing was excluded for them.`);
	// Each campaign's party (the Policy's `party` rules), by vault title.
	const party = {};
	for (const { target, campaign } of policy.party) {
		const note = resolveTitle(target);
		if (note && note !== HOME) party[note] ??= campaign;
	}
	const unlisted = policy.party.filter((p) => !resolveTitle(p.target));
	if (unlisted.length > 0) prepWarnings.push(`The Portal Policy's party rules name ${unlisted.length} note(s) that aren't in the vault (a typo, or a DM note?): ${unlisted.map((p) => `[[${p.target}]]`).join(', ')}.`);
	// The landing page always exists (SPEC §5.12): a ruling can't exclude it.
	if (excluded.delete(HOME)) prepWarnings.push('The Portal Policy excludes the landing page, which always exists; the ruling was ignored.');
	// The pages the DM's rulings hide. The words stay here: finish reads them
	// again from the raw vault. Only ordinary pages can be hidden, so a ruling
	// on any other is ignored, with a warning.
	const cannotHide = (title) => {
		const note = hashOf.get(title);
		return title === HOME || note.data.kind === 'session' || !isEligible(note, new Set()) || Object.hasOwn(party, title);
	};
	const rulings = hiddenRulings(policy, { resolveTitle: hiddenTarget(notes.map((n) => n.title), manifest), excluded, cannotHide });
	for (const [note, entry] of Object.entries(manifest)) {
		if (entry?.policy_excluded && !excluded.has(note)) delete manifest[note];
	}
	for (const note of excluded) {
		const info = hashOf.get(note);
		const before = manifest[note];
		const same = before?.policy_excluded && before.sanitized_hash === info?.hash;
		manifest[note] = {
			...(info ? { sanitized_hash: info.hash, raw_hash: info.rawHash } : {}),
			status: 'excluded',
			reason: 'Portal Policy: exclude',
			policy_excluded: true,
			...(same && before.decided_at ? { decided_at: before.decided_at } : vaultSha ? { decided_at: vaultSha } : {}),
		};
		delete published[note];
		delete pending[note];
		delete persisted[note];
	}
	held.splice(0, held.length, ...held.filter((h) => !excluded.has(h.note)));
	// A session page taken down by hand comes back when a ruling names it.
	for (const note of policyNotes) {
		const entry = manifest[note];
		if (entry?.hand_deleted && !excluded.has(note) && hashOf.get(note)?.data.kind === 'session') delete manifest[note];
	}

	// 3. Deterministic session pages.
	const sessions = publishSessions(notes);
	const changes = applySessions(manifest, sessions, { vaultSha: vaultSha ?? undefined, rawHashes: new Map(notes.map((n) => [n.title, n.rawHash])) });
	const sessionsWritten = [];
	for (const { note, text } of changes.write) {
		if (published[note] !== text) sessionsWritten.push(note);
		published[note] = text;
	}
	for (const note of changes.remove) delete published[note];
	const deterministic = new Set(sessions.pages.map((p) => p.note));

	// Notes that aren't pages (index notes, the Policy) get a manifest status.
	for (const note of notes) {
		if (note.data.kind === 'session' || isEligible(note, deterministic)) continue;
		const entry = manifest[note.title];
		if (!entry || entry.reason === 'not a page') {
			manifest[note.title] = { sanitized_hash: note.hash, raw_hash: note.rawHash, status: 'excluded', reason: 'not a page', ...(vaultSha ? { decided_at: vaultSha } : {}) };
		}
	}

	// A held note put back to its published version: the hold is moot.
	for (const note of notes) {
		const entry = manifest[note.title];
		if (entry?.held_hash && COMPILED_STATUSES.has(entry.status) && entry.sanitized_hash === note.hash) {
			delete entry.held_hash;
			const keep = held.filter((h) => !(h.note === note.title && h.source !== 'check' && !h.partial));
			held.splice(0, held.length, ...keep);
			// A 'changed' left by a run that stopped early is moot too.
			if (persisted[note.title]?.reasons.every((r) => r === 'new' || r === 'changed')) delete persisted[note.title];
		}
	}

	// The queue.
	const recapLinks = new Set(sessionsWritten.flatMap((note) => linkTargets(published[note])).map(resolveTitle).filter(Boolean));
	const heroes = new Set(vault.notes.filter((n) => isHero(n.frontmatter)).map((n) => n.title));
	const { queue, items, discardPending } = buildQueue({ notes, manifest, persisted, pending, deterministic, recapLinks, policyNotes, requeue: requeueSpec, published, heroes, excluded });
	for (const note of discardPending) delete pending[note];
	// The stub (tests) takes only notes it can "regenerate"; handouts need no Claude.
	const accepts = generatorName === 'claude' ? () => true : (item) => item.kind === 'handout' || typeof published[item.note] === 'string';
	const actionable = items.filter((i) => !i.waitsOnPending && accepts(i));
	const handoutSources = Object.fromEntries(notes.filter((n) => n.data.kind === 'handout').map((n) => [n.title, handoutSource(n)]));

	// Registry source 5: `known-folder` rules, expanded from the raw tree
	// here, so folder names never reach the generator.
	const folderKnown = policy.knownFolders.flatMap((folder) => inFolder(folder).flatMap((n) => [...new Set([n.title, ...n.aliases])].map((name) => ({ name, note: n.title }))));
	const hygiene = hygieneList(notes);
	const hygieneHash = sha256(JSON.stringify(hygiene));

	// 2. The gate.
	const reasons = [];
	if (state.sanitized_hash !== sanitizedHash) reasons.push('sanitized');
	if (state.policy_hash !== policyHash) reasons.push('policy');
	if (state.tooling_sha !== toolingSha) reasons.push('tooling');
	if (requeueSpec.type !== 'none') reasons.push('requeue');
	if (state.published_hash != null && state.published_hash !== publishedHash) reasons.push('sources');
	// An image, file, or tree changed in the vault, with no note changed.
	const media = await mediaHash(raw, vault.files);
	if (state.media_hash != null && state.media_hash !== media) reasons.push('media');
	// With a budget of 0 nothing on the queue can be taken.
	if (actionable.length > 0 && budgetTokens > 0) reasons.push('queue');
	if (Object.keys(pending).length > 0) reasons.push('pending');
	if (state.content_sha !== contentSha || state.content_stale) reasons.push('content');
	if (simulate !== 'none') reasons.push('simulate');
	const proceed = force || reasons.length > 0;

	const run = {
		version: RUN_VERSION,
		id: runId ?? `local-${now}`,
		url: runUrl,
		date: today,
		startedAt: now,
		mode,
		requeue: requeueSpec,
		budget: budgetTokens,
		simulate,
		generator: generatorName,
		model,
		auditor: 'stub',
		sanitizedDir: path.resolve(sanitizedDir),
		tokensExpireOn,
		toolingSha,
		vaultSha,
		contentSha,
		gate: { proceed, reasons },
		hashes: { sanitized: sanitizedHash, policy: policyHash, media },
		policyLines,
		manifest,
		state,
		held,
		pending,
		published,
		queue,
		items,
		actionable: actionable.map((i) => i.note),
		links: Object.fromEntries(items.map((i) => [i.note, linkTargets(hashOf.get(i.note)?.body ?? '').map((t) => t.toLowerCase())])),
		// For the generator: the notes each item links to, and its rulings.
		linkNotes: Object.fromEntries(items.map((i) => [i.note, [...new Set(linkTargets(hashOf.get(i.note)?.body ?? '').map(resolveTitle).filter((t) => t && t !== i.note))]])),
		rulings: Object.fromEntries(items.map((i) => [i.note, rulingsFor(sanitizedPolicy, i.note)])),
		handoutSources,
		handouts: Object.keys(handoutSources),
		party,
		hidden: { ...hiddenPlan(rulings), warnings: rulings.warnings },
		hideable: notes.map((n) => n.title).filter((title) => !cannotHide(title)),
		sanitizedNames: notes.flatMap((n) => [...new Set([n.title, ...stringList(n.data.aliases)])].map((name) => ({ name, note: n.title }))),
		noteInfo: Object.fromEntries(notes.map((n) => [n.title, { hash: n.hash, rawHash: n.rawHash }])),
		// `DM Notes/` names are dropped here as well as at finalize, so the
		// generator never treats one as known. (It only sees them missing.)
		registryBuilt: withoutDmNames(buildRegistry({ notes, policy: sanitizedPolicy, extraKnown: folderKnown }), vault, Object.keys(handoutSources)),
		hygiene: { items: hygiene, hash: hygieneHash, changed: state.hygiene_hash !== hygieneHash },
		excludedByPolicy: [...excluded].sort(),
		sanitizeCounts: sanitized.counts,
		sessions: { pages: sessions.pages.length, skipped: sessions.skipped, written: sessionsWritten.length, removed: changes.remove.length, kept: changes.kept },
		notes: { renamed, removed, handDeleted, excluded: [] },
		generated: [],
		batchFailures: [],
		batchUsage: [],
		audited: [],
		auditedCarried: 0,
		usage: { generator: 0, auditor: 0 },
		stopped: null,
		usageLimit: null,
		warnings: prepWarnings,
		problems: [],
		pendingPushes: 0,
	};
	await writeJson(path.join(work, 'run.json'), run);
	return run;
}

// ---------------------------------------------------------------------------
// Phase 2: generate (step 4).

/**
 * The DM's question for a page the checks held, with a proposed ruling
 * where one would settle it (SPEC §5.11: held items with usable questions).
 * Issue details reach only the private report; real names never have one.
 * `update`: this is a new version of a page whose last one stays up.
 */
export function checkQuestion(note, issues, outcome, { update = false } = {}) {
	const dmNames = new Set(issues.filter((i) => i.code === 'names:hidden' && i.dm).map((i) => i.detail));
	const hidden = [...new Map(issues.filter((i) => i.code === 'names:hidden' && i.detail && !dmNames.has(i.detail)).map((i) => [i.detail, i.note ?? null])).entries()];
	const parts = [];
	let proposed = null;
	if (dmNames.size > 0) {
		const list = [...dmNames].map((n) => `“${n}”`).join(', ');
		parts.push(`It uses ${list}, which ${dmNames.size === 1 ? 'is' : 'are'} also the name of a DM Notes note, so ${dmNames.size === 1 ? 'it' : 'they'} can never be published. Add a ruling that names [[${note}]] (for example “leave out ${[...dmNames][0]}”), or rename the DM note.`);
		proposed = `- [[${note}]]: leave out ${[...dmNames][0]}`;
	}
	if (hidden.length > 0) {
		parts.push(`It uses ${hidden.length === 1 ? 'a name' : 'names'} the party hasn't heard: ${hidden.map(([name]) => `“${name}”`).join(', ')}. If the party knows ${hidden.length === 1 ? 'it' : 'them'}, add the proposed ruling; if not, add any ruling that names [[${note}]] (for example “leave out ${hidden[0][0]}”) and the next run rewrites the page.`);
		const [name, owner] = hidden[0];
		proposed ??= owner && owner !== name ? `- [[${owner}|${name}]]: known name` : `- [[${owner ?? name}]]: known name`;
	}
	if (issues.some((i) => i.code === 'names:real')) parts.push('It contains a real-world name from the real-name list. Fix the vault note, or add a ruling for the note.');
	// A skill tree's text (docs/specs/skill-trees.md) is the DM's export: the fix is in the tool.
	const treeHidden = [...new Map(issues.filter((i) => i.code === 'trees:hidden-name' && i.detail).map((i) => [i.detail, i.skill])).entries()];
	if (treeHidden.length > 0) parts.push(`Its skill tree uses ${treeHidden.length === 1 ? 'a name' : 'names'} the party hasn't heard: ${treeHidden.map(([name, skill]) => `“${name}”${skill ? ` (skill “${skill}”)` : ''}`).join(', ')}. Change the skill in the tree and export it again, or add a known-name ruling if the party knows ${treeHidden.length === 1 ? 'it' : 'them'}.`);
	if (issues.some((i) => i.code === 'trees:real-name')) parts.push(`Its skill tree contains a real-world name from the real-name list (skill ${[...new Set(issues.filter((i) => i.code === 'trees:real-name').map((i) => i.skill))].join(', ')}, counting from the top). Change it in the tree and export it again.`);
	const treeText = issues.filter((i) => i.code === 'trees:text');
	if (treeText.length > 0) parts.push(`Its skill tree has text the portal won't show (a link, a URL, markup, or a DM-only marker) in ${treeText.map((i) => `“${i.skill}” (${i.detail})`).join(', ')}.`);
	const titles = issues.filter((i) => i.code === 'registry:title' || i.code === 'registry:alias').map((i) => `“${i.detail}”`);
	if (titles.length > 0) parts.push(`Its title or aliases (${titles.join(', ')}) aren't names the party knows for this note.`);
	// Hidden pages (docs/specs/hidden-records.md). Never quote a word: this
	// text goes in the state and the report.
	const wordCount = issues.find((i) => i.code === 'access:sealed-word')?.detail;
	if (wordCount === '0') parts.push(`It's a sealed record, so it needs one word of power, and it has none that works. Add a ruling for [[${note}]] that says “word”, then a phrase of three or four words. A word that's too short, too long, or already another note's doesn't count.`);
	else if (wordCount !== undefined) parts.push(`It's a sealed record, so it needs exactly one word of power, and it has ${wordCount}. Remove all but one of its “word” rulings.`);
	const sealedMedia = [...new Set(issues.filter((i) => i.code === 'sealed:media').map((i) => i.detail))];
	if (sealedMedia.length > 0) parts.push(`It's a sealed record, and it shows ${sealedMedia.map((m) => (/^[aeiou]/.test(m) ? `an ${m}` : `a ${m}`)).join(' and ')}. That's a public file of its own, so sealing the page wouldn't hide it. Take it out of [[${note}]], or change its “sealed” ruling to “unlisted”.${update ? ` Its last good version stays up until then. Changing the ruling won't bring this update in by itself: also change the note, or add any other ruling that names it.` : ''}`);
	if (issues.some((i) => i.code === 'links:sealed-heading')) parts.push('Its last version links to a heading inside a record that is now sealed, so it can’t be kept. Fix its other problems and it comes back.');
	if (issues.some((i) => i.code === 'access:mismatch')) parts.push('It isn’t hidden the way its ruling says. That’s a fault in the sync, not in the note, and the page stays down until it’s fixed.');
	const other = [...new Set(issues.map((i) => i.code).filter((c) => !/^names:|^registry:(?:title|alias)$|^trees:(?:hidden-name|real-name|text)$|^access:|^sealed:|^links:sealed-heading$/.test(c)))];
	if (other.length > 0) parts.push(`Other check failures: ${other.join(', ')}.`);
	return { question: `The page failed the deterministic checks and ${outcome}. ${parts.join(' ')}`.trim(), proposed_ruling: proposed };
}

/** Count a failed attempt at a note; after MAX_ATTEMPTS it's held for the DM. */
function failedAttempt(run, note, why) {
	const entry = run.queue[note];
	if (!entry) return;
	entry.attempts = (entry.attempts ?? 0) + 1;
	if (entry.attempts >= MAX_ATTEMPTS) {
		delete run.queue[note];
		hold(run, note, 'generator', { question: `The generator failed on this note ${entry.attempts} times (${why}). Check the private run log, or rule on the note.` });
	}
}

/** Apply one generator result to the run. */
function applyDecision(run, result) {
	const info = run.noteInfo[result.note] ?? {};
	// The landing page always exists (SPEC §5.12): excluding it is a question
	// for the DM, and the current page stays.
	if (result.note === HOME && result.decision === 'exclude') {
		result = { ...result, decision: 'hold', question: `The generator wanted to leave the landing page out (${result.reason || 'no reason given'}). The current page stays.`, proposed_ruling: null };
	}
	if (result.decision === 'none') {
		failedAttempt(run, result.note, result.reason || 'no decision');
		return;
	}
	delete run.queue[result.note];
	// A new decision replaces the generator's earlier questions about the note.
	run.held = run.held.filter((h) => !(h.note === result.note && h.source === 'generator'));
	// Questions about claims left out of a page that is still published
	// (SPEC §3.6): open held items that don't hold the page itself.
	const questions = (result.questions ?? []).map((q) => ({ note: result.note, source: 'generator', partial: true, question: q.question, proposed_ruling: q.proposed_ruling ?? null, since: run.date, run: run.id }));
	if (result.decision === 'publish' && typeof result.text === 'string') {
		run.pending[result.note] = { text: result.text, sanitized_hash: info.hash, raw_hash: info.rawHash, generated_run: run.id, generated_at: run.date, reason: result.reason ?? '' };
		run.generated.push(result.note);
		run.held.push(...questions);
	} else if (result.decision === 'exclude') {
		if (!run.manifest[result.note]) run.notes.excluded.push(result.note);
		run.manifest[result.note] = { sanitized_hash: info.hash, raw_hash: info.rawHash, status: 'excluded', reason: result.reason ?? '', ...(run.vaultSha ? { decided_at: run.vaultSha } : {}) };
		delete run.published[result.note];
		delete run.pending[result.note];
		run.held.push(...questions);
	} else {
		hold(run, result.note, 'generator', { question: result.question ?? 'The generator held this note.', proposed_ruling: result.proposed_ruling ?? null });
		run.held.push(...questions);
	}
}

/** Record a held item. A note with no published page gets the `held` status. */
function hold(run, note, source, { question, proposed_ruling = null, codes = [] }) {
	run.held = run.held.filter((h) => !(h.note === note && h.source === source && !h.partial));
	run.held.push({ note, source, ...(codes.length ? { codes } : {}), question, proposed_ruling, since: run.date, run: run.id });
	delete run.pending[note];
	const info = run.noteInfo[note] ?? {};
	if (!COMPILED_STATUSES.has(run.manifest[note]?.status)) {
		run.manifest[note] = { sanitized_hash: info.hash, raw_hash: info.rawHash, status: 'held', reason: source, ...(run.vaultSha ? { decided_at: run.vaultSha } : {}) };
	} else if (source !== 'check' && info.hash) {
		// The page stays at its last published version. Remember which
		// version of the note was held, so it isn't queued again every night.
		run.manifest[note] = { ...run.manifest[note], held_hash: info.hash };
	}
}

/**
 * A persister for pending sources: after each batch, write them to the state
 * checkout, commit only the pending paths, and push (direct mode only).
 */
export function pendingPersister({ stateDir, mode }) {
	if (mode !== 'direct' && mode !== 'pr') return async () => {};
	return async (run) => {
		await writePending(stateDir, run.pending);
		if (!commitAll(stateDir, 'sync: pending sources', { runId: run.id, paths: PENDING_PATHS })) return;
		if (push(stateDir)) run.pendingPushes += 1;
		else run.warnings.push('A mid-run push of pending sources failed. The final state push retried it.');
	};
}

/**
 * The generator a run asked for, with handouts published deterministically.
 * `work` is where its scratch folders go; `deny` lists paths Claude may not
 * read (the raw vault, in local mode).
 */
export function generatorFor(run, { work, bin, deny = [] } = {}) {
	let inner;
	if (run.generator === 'claude') {
		inner = claudeGenerator({
			work,
			sanitizedDir: run.sanitizedDir,
			model: run.model,
			bin,
			deny,
			context: () => ({
				published: run.published,
				pending: run.pending,
				manifest: run.manifest,
				registry: { names: run.registryBuilt.names, structural: run.registryBuilt.structural },
				sanitizedNames: run.sanitizedNames,
				rulings: new Map(Object.entries(run.rulings ?? {})),
				links: new Map(Object.entries(run.linkNotes ?? {})),
				party: run.party ?? {},
				access: run.hidden?.access ?? {},
			}),
		});
		if (run.simulate === 'usage-limit-generator') {
			const real = inner;
			inner = { ...real, async generate() { throw new UsageLimitError('generator'); } };
		}
	} else {
		inner = stubGenerator({ published: run.published, simulate: run.simulate });
	}
	return withHandouts(inner, (note) => run.handoutSources?.[note] ?? null);
}

/**
 * @param {object} run  from prepare
 * @param {{ generator?: object, persist?: (run) => Promise<void>, now?: () => number, work?: string, bin?: string, deny?: string[] }} [o]
 */
export async function generate(run, { generator, work, bin, deny, persist = async () => {}, now = () => Date.now() } = {}) {
	generator ??= generatorFor(run, { work, bin, deny });
	const items = run.items.filter((i) => run.actionable.includes(i.note) && Object.hasOwn(run.queue, i.note));
	const plan = planBudget({ budget: run.budget, carryOvers: Object.keys(run.pending).length, usage: run.state.usage });
	run.budgetPlan = plan;
	const meter = new Meter(plan.generator, run.startedAt + (TIME_CAP_MINUTES - AUDITOR_MINUTES) * 60_000, now);
	const cost = estimate(run.state.usage, 'generator');
	// A run with only carry-overs to process skips the generator (SPEC §5.7).
	if (items.length > 0 && plan.generator > 0) {
		const links = new Map(Object.entries(run.links).map(([k, v]) => [k, new Set(v)]));
		for (const batch of batchItems(items, (note) => links.get(note) ?? new Set())) {
			if (!meter.canAfford(cost * batch.length)) {
				run.stopped = now() >= meter.deadline ? 'time cap (generator)' : 'generator budget spent';
				break;
			}
			let result;
			try {
				result = await generator.generate(batch, { deadline: meter.deadline, now });
			} catch (err) {
				if (err instanceof UsageLimitError) {
					run.usageLimit = 'generator';
					run.stopped = 'usage limit (generator)';
					break;
				}
				// A failed batch (an error result, too many turns, a timeout)
				// costs its estimate and leaves its notes on the queue. A missing
				// CLI or a change to the portal checkout stops the run.
				if (!(err instanceof ClaudeError) || ['portal-modified', 'portal-not-a-checkout', 'claude-not-found'].includes(err.code)) throw err;
				run.batchFailures.push(err.code);
				// What the call used if the CLI said, at least the estimate, and
				// three times it when the call was killed or said nothing. Kept
				// out of the measurements that set later estimates.
				meter.charge(Math.max(err.tokens ?? 3 * cost * batch.length, cost * batch.length), batch.length, { measured: false });
				for (const item of batch) failedAttempt(run, item.note, err.code);
				await persist(run);
				continue;
			}
			meter.charge(result.usage?.tokens ?? 0, result.usage?.items ?? batch.length);
			if (run.generator !== 'stub' && (result.usage?.items ?? batch.length) > 0) run.batchUsage.push({ items: batch.length, ...result.usage });
			for (const r of result.results) applyDecision(run, r);
			await persist(run);
		}
	} else if (items.length > 0) {
		run.stopped = run.budget === 0 ? 'budget 0: no Claude this run' : 'carried-over pending sources take the whole budget';
	}
	run.usage.generator = meter.spent;
	run.usageMeter = { ...run.usageMeter, generator: { items: meter.items, spent: meter.spent, measured: meter.measured } };
	return run;
}

// ---------------------------------------------------------------------------
// Phase 3: finish (steps 5–11).

/**
 * Compile and check sources until stable (SPEC §5.9). A page held for a
 * formatting problem reverts to its last compiled version; a page held for
 * anything else, or a reverted page that fails again, is dropped and stops
 * being a link target.
 */
export function compileAndCheck({ published, manifest, registry, previous, today, vaultNames, vaultFolders, hidden, realNames, noteTitles = [], datesFrom = new Map(), images = null, noteEmbeds = null, access = null, unsealable = null }) {
	const exclude = new Set();
	const drop = new Set();
	const heldIssues = new Map();
	let warnings = new Map();
	const sources = Object.entries(published).map(([note, text]) => ({ note, text })).sort((a, b) => (a.note < b.note ? -1 : 1));
	for (let round = 0; round < 50; round += 1) {
		const view = { ...manifest };
		for (const note of drop) view[note] = { ...view[note], status: 'held' };
		const compiled = compileSources({ sources: sources.filter((s) => !drop.has(s.note)), manifest: view, registry, previous, today, exclude, noteTitles, datesFrom, images, noteEmbeds, access });
		for (const failure of compiled.failures) heldIssues.set(failure.note, failure.issues);
		warnings = new Map();
		const results = checkPages({ pages: compiled.pages, manifest: view, registry, vaultNames, vaultFolders, mode: 'full', hidden, realNames, warnings, images, access, unsealable });
		let changed = false;
		for (const page of compiled.pages) {
			const issues = results.get(page.note);
			if (issues.length === 0) continue;
			heldIssues.set(page.note, [...(heldIssues.get(page.note) ?? []), ...issues]);
			if (page.reverted || !revertible(issues)) drop.add(page.note);
			else exclude.add(page.note);
			changed = true;
		}
		if (!changed) {
			const kept = new Set(compiled.pages.map((p) => p.note));
			const failures = [...heldIssues].map(([note, issues]) => ({ note, issues, outcome: kept.has(note) ? 'kept at its last version' : 'left out' }));
			return { pages: compiled.pages, failures, warnings, stats: compiled.stats, counts: countIssues(new Map(failures.map((f) => [f.note, f.issues]))) };
		}
	}
	throw new SyncError('compile-not-stable');
}

/**
 * Apply the party rules to every published and pending source, and move a
 * published page whose folder changed (its manifest slug follows).
 */
export function applyParty(run) {
	const party = run.party ?? {};
	for (const [note, text] of Object.entries(run.published)) {
		const next = partySource(text, Object.hasOwn(party, note) ? party[note] : undefined);
		if (next === text) continue;
		run.published[note] = next;
		const entry = run.manifest[note];
		if (entry?.status === 'published') entry.slug = slugFor(note, next, entry) ?? entry.slug;
	}
	for (const [note, p] of Object.entries(run.pending)) p.text = partySource(p.text, Object.hasOwn(party, note) ? party[note] : undefined);
}

/**
 * Apply the `unlisted` and `sealed` rulings to every published and pending
 * source, and move a published page that's hidden, or listed again, to its new
 * address. A hidden page's token is made here once and kept in its manifest
 * entry until the page is listed (docs/specs/hidden-records.md).
 */
export function applyAccess(run) {
	const access = run.hidden?.access ?? {};
	const ruled = (note) => (Object.hasOwn(access, note) ? access[note] : undefined);
	for (const [note, text] of Object.entries(run.published)) {
		const next = accessSource(text, ruled(note));
		run.published[note] = next;
		const entry = run.manifest[note];
		if (entry?.status !== 'published') continue;
		// The slug is looked at even when the source already had the field: a
		// source edited by hand in the state repo may not have moved.
		if (next !== text || isHiddenSlug(entry.slug) !== (ruled(note) !== undefined)) entry.slug = slugFor(note, next, entry) ?? entry.slug;
	}
	for (const [note, p] of Object.entries(run.pending)) p.text = accessSource(p.text, ruled(note));
}

/**
 * Problems that a hidden-page ruling can settle. Those rulings re-queue
 * nothing, so a page isn't thrown away for them when none is up: it's recorded,
 * and the final check keeps it down, with its question, until the ruling
 * changes. When a good version is up, the new one is held, as for any problem.
 */
const SETTLED_BY_RULING = new Set(['access:sealed-word', 'sealed:media']);

/** The preflight's steps: stage, build, check, seal, and check again, as the deploy does. */
export function preflightSteps({ portal = portalRoot, content }) {
	return [
		['stage', process.execPath, [path.join(portal, 'scripts', 'stage-content.mjs'), content]],
		['build', process.execPath, [path.join(portal, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build', '--silent']],
		['check-site', process.execPath, [path.join(portal, 'scripts', 'check-site.mjs'), 'dist']],
		['seal', process.execPath, [path.join(portal, 'scripts', 'seal.mjs'), 'dist']],
		['check-site --sealed', process.execPath, [path.join(portal, 'scripts', 'check-site.mjs'), 'dist', '--sealed']],
	];
}

/** Run the private preflight build on a content tree. Output goes to a log file. */
export function preflightBuild({ portal = portalRoot, content }) {
	const output = [];
	for (const [name, bin, args] of preflightSteps({ portal, content })) {
		try {
			output.push(execFileSync(bin, args, { cwd: portal, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' } }));
		} catch (err) {
			output.push(String(err.stdout ?? ''), String(err.stderr ?? ''));
			return { ok: false, step: name, output: output.join('\n') };
		}
	}
	return { ok: true, step: null, output: output.join('\n') };
}

/**
 * @param {object} run  from prepare, after generate
 * @param {object} o
 * @param {string} o.raw  the raw vault, checked out again
 * @param {boolean} [o.preflight]  run the private preflight build
 * @param {boolean} [o.privateOutputs]  write the registry lists and review.md to work (local mode)
 */
export async function finish(run, { raw, state: stateDir, content, work, auditor = stubAuditor({ simulate: run.simulate }), preflight = false, privateOutputs = false, portal = portalRoot, now = () => Date.now() }) {
	// 5. The raw vault again, at the same commit.
	const vault = await readVault(raw);
	if (run.vaultSha && isRepo(raw) && head(raw) !== run.vaultSha) throw new SyncError('vault-sha-mismatch');
	const done = finalizeRegistry({ registry: run.registryBuilt, vault, handouts: run.handouts ?? [] });
	const registry = loadRegistry(done.registry);
	// Images, downloadable files (SPEC §5.6), and skill trees
	// (docs/specs/skill-trees.md): indexed from the raw vault, with the
	// Policy's `image`, `file`, and `tree` rulings (note frontmatter
	// included, merged by readVault).
	const mediaPolicy = parsePolicy(vault.notes.find((n) => n.cls === 'policy')?.text ?? '');
	const imageIndex = await buildImageIndex({ root: raw, files: vault.files, rulings: mediaPolicy.images, fileRulings: mediaPolicy.files, treeRulings: mediaPolicy.trees });
	const images = imageResolver(imageIndex);
	// A page may show only the images its own note embeds in its main body,
	// and link only the files it links there.
	const noteEmbeds = new Map((await readSanitizedNotes(run.sanitizedDir)).map((n) => [n.title, embedsIn(n.body)]));
	const previous = await readCompiled(content);
	// PR mode: pages already waiting in the open PR keep their dates there.
	const datesFrom = run.mode === 'pr' && isRepo(content) && hasRef(content, `refs/remotes/origin/${PR_BRANCH}`) ? pagesAt(content, `refs/remotes/origin/${PR_BRANCH}`) : new Map();
	const noteTitles = Object.keys(run.noteInfo);
	// Which pages are hidden, and their words, from the raw vault again. The
	// words go to `buildKeys` below, and nowhere else.
	const { hidden, words } = rulingsAgain(run, mediaPolicy);
	run.hidden = hidden;
	const { access, unsealable } = hidden;
	const wasHidden = Object.keys(run.manifest).filter((note) => isHiddenSlug(run.manifest[note]?.slug));
	applyAccess(run);
	applyParty(run);
	const common = { registry, previous, today: run.date, vaultNames: done.vaultEntries, vaultFolders: done.vaultFolders, hidden: done.hidden, realNames: done.realNames, noteTitles, images, noteEmbeds, access, unsealable };

	// 6–7 for pending sources: a pending page that fails the checks is held,
	// and never reaches the auditor.
	const pendingNotes = Object.keys(run.pending);
	// The address each was checked at: a new hidden page's is random, so it's
	// made once here and recorded below.
	const pendingSlugs = new Map();
	if (pendingNotes.length > 0) {
		const view = { ...run.manifest };
		const candidates = { ...run.published };
		for (const note of pendingNotes) {
			const slug = slugFor(note, run.pending[note].text, view[note]);
			if (!slug) {
				hold(run, note, 'generator', { question: 'The generated page has no valid category or title, so it has no slug.', codes: ['schema:slug'] });
				continue;
			}
			pendingSlugs.set(note, slug);
			view[note] = { ...(view[note] ?? {}), status: 'published', slug };
			candidates[note] = run.pending[note].text;
		}
		const sources = Object.entries(candidates).map(([note, text]) => ({ note, text }));
		const compiled = compileSources({ sources, manifest: view, registry, previous, today: run.date, noteTitles, images, noteEmbeds, access });
		const results = checkPages({ pages: compiled.pages, manifest: view, registry, vaultNames: done.vaultEntries, vaultFolders: done.vaultFolders, mode: 'full', hidden: done.hidden, realNames: done.realNames, images, access, unsealable });
		for (const failure of compiled.failures) results.set(failure.note, [...(results.get(failure.note) ?? []), ...failure.issues]);
		let up = null;
		const isUp = (note) => {
			up ??= new Set(compileAndCheck({ published: run.published, manifest: run.manifest, ...common }).pages.map((p) => p.note));
			return up.has(note);
		};
		for (const note of Object.keys(run.pending)) {
			const issues = results.get(note) ?? [];
			if (issues.length === 0) continue;
			const update = isUp(note);
			if (update || issues.some((i) => !SETTLED_BY_RULING.has(i.code))) hold(run, note, 'generator', { ...checkQuestion(note, issues, 'was not published', { update }), codes: [...new Set(issues.map((i) => i.code))] });
		}
	}

	// 8–9. Audit, carried-over sources first, then apply the verdicts.
	const order = Object.keys(run.pending).sort((a, b) => {
		const carried = (n) => (run.pending[n].generated_run === run.id ? 1 : 0);
		return carried(a) - carried(b) || (a < b ? -1 : 1);
	});
	const auditLimit = Math.max(0, run.budget - run.usage.generator);
	const meter = new Meter(auditLimit, run.startedAt + TIME_CAP_MINUTES * 60_000, now);
	const cost = estimate(run.state.usage, 'auditor');
	if (run.usageLimit === 'generator') {
		// The auditor uses the same subscription, so it would fail too.
	} else {
		for (let i = 0; i < order.length; i += 3) {
			const batch = order.slice(i, i + 3).map((note) => ({ note, text: run.pending[note].text }));
			if (!meter.canAfford(cost * batch.length)) {
				run.stopped ??= now() >= meter.deadline ? 'time cap (auditor)' : 'auditor budget spent';
				break;
			}
			let result;
			try {
				result = await auditor.audit(batch);
			} catch (err) {
				if (!(err instanceof UsageLimitError)) throw err;
				run.usageLimit = 'auditor';
				run.stopped = 'usage limit (auditor)';
				break;
			}
			meter.charge(result.usage?.tokens ?? 0, batch.length);
			for (const verdict of result.verdicts) {
				const p = run.pending[verdict.note];
				if (!p) continue;
				run.audited.push(verdict.note);
				if (p.generated_run !== run.id) run.auditedCarried += 1;
				if (verdict.verdict === 'pass') {
					const entry = run.manifest[verdict.note];
					run.published[verdict.note] = p.text;
					run.manifest[verdict.note] = {
						sanitized_hash: p.sanitized_hash,
						raw_hash: p.raw_hash,
						status: 'published',
						slug: pendingSlugs.get(verdict.note),
						...(run.vaultSha ? { decided_at: run.vaultSha } : {}),
						...(entry?.reason || p.reason ? { reason: entry?.reason || p.reason } : {}),
					};
					delete run.pending[verdict.note];
					// A pass clears the note's holds, not the open questions about claims left out.
				run.held = run.held.filter((h) => !(h.note === verdict.note && h.source !== 'check' && !h.partial));
				} else {
					hold(run, verdict.note, 'auditor', { question: verdict.question ?? 'The auditor held this page.', proposed_ruling: verdict.proposed_ruling ?? null });
				}
			}
		}
	}
	run.usage.auditor = meter.spent;
	run.usageMeter = { ...run.usageMeter, auditor: { items: meter.items, spent: meter.spent, measured: meter.measured } };

	// A page no ruling hides any more has moved to a listed address. The DM is
	// told, in case the ruling was mistyped or now names another note.
	for (const note of wasHidden) {
		const { slug } = run.manifest[note];
		if (slug && !isHiddenSlug(slug)) run.hidden.warnings.push({ code: 'access:listed-again', note });
	}

	// 6–7. Compile every published source and check it.
	const final = compileAndCheck({ published: run.published, manifest: run.manifest, ...common, datesFrom });
	if (previous.has(INDEX_SLUG) && !final.pages.some((p) => p.slug === INDEX_SLUG)) throw new SyncError('landing-page-removed');
	run.held = run.held.filter((h) => h.source !== 'check');
	for (const f of final.failures) {
		run.held.push({ note: f.note, source: 'check', codes: [...new Set(f.issues.map((i) => i.code))], ...checkQuestion(f.note, f.issues, `was ${f.outcome}`), since: run.date, run: run.id });
	}
	const slugs = new Set(final.pages.map((p) => p.slug));
	run.content = {
		added: final.pages.filter((p) => !previous.has(p.slug)).map((p) => p.slug).sort(),
		updated: final.pages.filter((p) => previous.has(p.slug) && previous.get(p.slug) !== p.text).map((p) => p.slug).sort(),
		removed: [...previous.keys()].filter((s) => !slugs.has(s)).sort(),
	};
	run.checkFailures = final.failures;
	run.checkCounts = final.counts;
	run.compiledPages = final.pages.length;
	// Warnings for the DM (and, from M6, the auditor): pages changed this run only.
	const changedNotes = new Set(final.pages.filter((p) => run.content.added.includes(p.slug) || run.content.updated.includes(p.slug)).map((p) => p.note));
	run.checkWarnings = [...final.warnings].filter(([note, list]) => changedNotes.has(note) && list.length > 0).map(([note, list]) => ({ note, warnings: list })).sort((a, b) => (a.note < b.note ? -1 : 1));

	// The hidden pages' keys file. Its salt is content main's. In PR mode main
	// may have no file yet, and then the open PR's salt is used: a new one every
	// night would change every key in the PR. Made before anything is written, so a
	// failure here leaves the content as it was.
	const hasKeysFile = await exists(path.join(content, KEYS_FILE));
	const mainKeys = await readKeys(content);
	const prKeys = run.mode === 'pr' && isRepo(content) ? parseKeys(git(content, ['show', `refs/remotes/origin/${PR_BRANCH}:${KEYS_FILE.split(path.sep).join('/')}`], { allowFail: true })) : null;
	const anyHidden = final.pages.some((p) => p.data.access !== undefined);
	const keys = await buildKeys({ pages: final.pages, words, previous: anyHidden || hasKeysFile ? (mainKeys ?? prKeys) : null });

	// Write the compiled tree: into the content checkout, or a private preview in off mode.
	let tree = content;
	if (run.mode === 'off') {
		tree = path.join(work, 'preview');
		await mkdir(path.join(tree, 'docs'), { recursive: true });
		for (const dir of CONTENT_DIRS) if (await exists(path.join(content, dir))) await cp(path.join(content, dir), path.join(tree, dir), { recursive: true });
	}
	await writeContent(tree, final.pages, previous);
	run.hiddenPages = { ...hiddenCounts(keys), keysChanged: await writeKeys(tree, keys) };
	const assets = await writeAssets(tree, final.pages, { images, root: raw });
	const fileAssets = await writeFileAssets(tree, final.pages, { images, root: raw });
	const treeAssets = await writeTreeAssets(tree, final.pages, { images, root: raw });
	run.images = { ...assets, index: images.counts(), unmatchedRulings: imageIndex.unmatchedRulings, files: { ...fileAssets, index: images.fileCounts() }, trees: { ...treeAssets, index: images.treeCounts() } };

	let preflightOk = true;
	if (preflight) {
		const result = preflightBuild({ portal, content: tree });
		await writeFile(path.join(work, 'preflight.log'), result.output);
		preflightOk = result.ok;
		run.preflight = result.ok ? 'passed' : `failed at ${result.step} (see the private log)`;
	}

	// 5 (private outputs): the hidden corpus and the registry lists.
	await writeJson(path.join(work, 'corpus.json'), sanitizeVault(vault).corpus);
	if (privateOutputs) {
		await writeJson(path.join(work, 'registry.json'), done.registry);
		await writeJson(path.join(work, 'candidates.json'), run.registryBuilt.candidates);
		await writeJson(path.join(work, 'hidden-names.json'), { names: done.hidden });
		await writeJson(path.join(work, 'real-names.json'), { names: done.realNames });
		await writeJson(path.join(work, 'vault-names.json'), { names: done.vaultNames });
		await writeJson(path.join(work, 'vault-folders.json'), { folders: done.vaultFolders });
		await writeJson(path.join(work, 'images.json'), imageIndex);
		await writeFile(path.join(work, 'review.md'), reviewMarkdown({ hidden: done.hidden, candidates: run.registryBuilt.candidates, counts: done.counts }));
		await writeFile(path.join(work, 'hygiene.md'), hygieneFile(await readSanitizedNotes(run.sanitizedDir), { vault, run }));
	}
	run.registryCounts = { names: done.counts.names, hidden: done.counts.hidden, candidates: run.registryBuilt.candidates.length, realNames: done.counts.realNames };

	// 10. Push content, then state.
	run.pushed = { content: false, state: false, pr: null };
	// Taken before the push, so the report can find the deploy it starts.
	run.pushedAt = new Date(now()).toISOString();
	const state = run.state;
	let contentOk = true;
	const c = run.content;
	const message = `sync: ${c.added.length} added, ${c.updated.length} updated, ${c.removed.length} removed`;
	if ((run.mode === 'direct' || run.mode === 'pr') && !preflightOk) {
		contentOk = false;
		run.problems.push('The preflight build failed, so content was not pushed.');
		execFileSync('git', ['-C', content, 'checkout', '--quiet', '--', '.'], { stdio: 'ignore' });
		execFileSync('git', ['-C', content, 'clean', '--quiet', '-fd', '--', ...CONTENT_DIRS], { stdio: 'ignore' });
	} else if (run.mode === 'direct') {
		if (commitAll(content, message, { runId: run.id, paths: CONTENT_DIRS })) {
			run.pushed.content = push(content);
			if (!run.pushed.content) {
				contentOk = false;
				run.problems.push('The content push failed (content main moved during the run?). The next run retries.');
			}
		}
	} else if (run.mode === 'pr') {
		// PR mode (SPEC §5.12): the whole tree, as one commit on main, on the
		// rolling branch. The DM merges the PR (with a merge commit, so the
		// trailer survives), and the merge deploys. Content main isn't touched.
		const remote = `refs/remotes/origin/${PR_BRANCH}`;
		// The run's report comment, reserved before this step, so the PR can
		// link to it (open-sync-pr.yml reads the trailer).
		const reportUrl = reportCommentUrl(await readFile(path.join(work, REPORT_COMMENT_FILE), 'utf8').catch(() => null));
		const trailers = reportUrl ? [[REPORT_TRAILER, reportUrl]] : [];
		git(content, ['switch', '--quiet', '-C', PR_BRANCH]);
		try {
			if (!commitAll(content, message, { runId: run.id, paths: CONTENT_DIRS, trailers })) {
				// Nothing differs from main: the PR, if any, has nothing left to merge.
				if (hasRef(content, remote)) {
					run.pushed.pr = deleteRemoteBranch(content, PR_BRANCH) ? 'closed (nothing left to merge)' : 'stale (could not delete the branch)';
				}
			} else if (hasRef(content, remote) && treeOf(content, 'HEAD') === treeOf(content, remote)) {
				run.pushed.pr = 'unchanged';
			} else if (forcePushBranch(content, PR_BRANCH)) {
				run.pushed.pr = 'updated';
			} else {
				contentOk = false;
				run.problems.push('The push of the sync PR branch failed. The next run retries.');
			}
		} finally {
			git(content, ['switch', '--quiet', 'main']);
		}
	}

	// The stubs' token counts are made up; recording them would skew the
	// real generator's and auditor's estimates. Only real runs are measured,
	// in `usage.measured`; anything else (an M4 stub's counts) is dropped.
	let usage = { measured: state.usage?.measured ?? {} };
	if (run.generator !== 'stub') usage = recordUsage(usage, 'generator', run.usageMeter?.generator);
	if (run.auditor !== 'stub') usage = recordUsage(usage, 'auditor', run.usageMeter?.auditor);
	const nextState = {
		...state,
		vault_sha: run.vaultSha,
		tooling_sha: run.toolingSha,
		sanitized_hash: run.hashes.sanitized,
		policy_hash: run.hashes.policy,
		policy_lines: run.policyLines,
		// Always content main's commit (in PR mode too): the baseline for
		// telling the DM's deletions from the sync's (SPEC §5.12).
		content_sha: contentOk && isRepo(content) ? git(content, ['rev-parse', 'refs/heads/main']) : state.content_sha,
		hygiene_hash: run.hygiene?.hash ?? state.hygiene_hash ?? null,
		published_hash: sourcesHash(run.published),
		media_hash: run.hashes.media ?? state.media_hash ?? null,
		content_stale: !contentOk,
		raw_hashes: Object.fromEntries(Object.entries(run.noteInfo).map(([k, v]) => [k, v.rawHash])),
		queue: run.queue,
		usage,
		runs: [...(state.runs ?? []), summaryLine(run)].slice(-RUN_HISTORY),
	};
	if (run.mode !== 'off') {
		await writeStateRepo(stateDir, { manifest: run.manifest, state: nextState, held: run.held, pending: run.pending, published: run.published });
	}
	if (run.mode === 'direct' || run.mode === 'pr') {
		if (commitAll(stateDir, 'sync: state', { runId: run.id })) {
			run.pushed.state = push(stateDir);
			if (!run.pushed.state) run.problems.push('The state push failed. The next run redoes this run’s work.');
		}
	}

	// 11. The report.
	run.outcome = outcomeOf(run);
	await writeFile(path.join(work, 'report.md'), renderReport(reportData(run)));
	await writeJson(path.join(work, 'run.json'), run);
	return run;
}

/**
 * Local mode's private hygiene file (SPEC §5.11): the hygiene list, and a
 * draft of the Policy seed: the backstory table, rulings for recap-missing
 * sessions, handout candidates, and the seeded global rules.
 */
function hygieneFile(notes, { vault, run }) {
	const { items, backstory } = hygieneScan(notes);
	const recapMissing = (run.sessions?.skipped ?? []).filter((s) => s.reason === 'recap-missing').map((s) => `- [[${s.note}]]: publish the summary`);
	const allowlisted = new Set(run.handouts ?? []);
	const handouts = vault.notes
		.filter((n) => n.cls === 'dm-notes' && /(^|\/)handouts(\/|$)/i.test(n.folder) && !allowlisted.has(n.title))
		.map((n) => `- [[${n.title}]]: publish verbatim (given in [[Session ?]])`);
	return [
		'# Vault hygiene (private)',
		'',
		'> Private: this file names vault notes. Never commit it to the portal repo or share it.',
		'',
		`## Hygiene list (${items.length})`,
		'',
		'Main-body text the pipeline treats as unverified (SPEC §5.11). Advisory.',
		'',
		...hygieneMarkdown(items),
		'',
		`## Draft backstory table (${new Set(backstory.map((b) => b.note)).size})`,
		'',
		'One line per character note with a Backstory, History, or Background section. Edit each to say how much play has revealed, then add it to the note\'s `portal` frontmatter list (or paste it into the Portal Policy).',
		'',
		...backstorySeed(backstory),
		'',
		`## Draft rulings for recap-missing sessions (${recapMissing.length})`,
		'',
		'Each publishes the DM-written summary as the session page. Keep only those you want.',
		'',
		...recapMissing,
		'',
		`## Handout candidates (${handouts.length})`,
		'',
		'Notes in a Handouts folder that the Policy does not allowlist yet. Each publishes the text after its header block\'s `---` line.',
		'',
		...handouts,
		'',
		'## Seeded global rules',
		'',
		'- common: The heroes\' appearance is known.',
		'- common: Where Things Stand, in the home note, is party-known.',
		'',
	].join('\n');
}

function summaryLine(run) {
	return {
		id: run.id,
		date: run.date,
		mode: run.mode,
		vault_sha: run.vaultSha,
		tooling_sha: run.toolingSha,
		gate: run.gate.reasons,
		generated: run.generated.length,
		audited: run.audited.length,
		added: run.content?.added.length ?? 0,
		updated: run.content?.updated.length ?? 0,
		removed: run.content?.removed.length ?? 0,
		held: run.held.length,
		stopped: run.stopped,
		usage: run.usage,
	};
}

function outcomeOf(run) {
	if (run.problems.length > 0) return 'finished with problems (see the warnings)';
	if (run.usageLimit) return `stopped at the usage limit (${run.usageLimit}); pending sources are carried over`;
	return 'finished';
}

/** The data the report renders. */
export function reportData(run) {
	const warnings = [...run.problems, ...run.warnings];
	const expiry = expiryWarning(run.tokensExpireOn, run.date);
	if (expiry) warnings.push(expiry);
	return {
		date: run.date,
		mode: run.mode,
		runId: run.id,
		runUrl: run.url,
		vaultSha: run.vaultSha,
		toolingSha: run.toolingSha,
		outcome: run.outcome ?? 'unknown',
		error: run.error ?? null,
		warnings,
		content: run.content,
		images: run.images ?? null,
		hiddenPages: run.hiddenPages ?? null,
		hiddenWarnings: run.hidden?.warnings ?? [],
		pushed: run.pushed,
		notes: run.notes,
		held: markAwaitingPolicy(run.held, run.queue),
		checkFailures: run.checkFailures ?? [],
		checkWarnings: run.checkWarnings ?? [],
		excludedByPolicy: run.excludedByPolicy ?? [],
		hygiene: run.hygiene?.changed ? run.hygiene.items : null,
		batchFailures: run.batchFailures ?? [],
		batchUsage: run.batchUsage ?? [],
		queue: { actionable: Object.keys(run.queue).filter((n) => run.actionable.includes(n)).length, waiting: Object.keys(run.queue).filter((n) => !run.actionable.includes(n)).length },
		generator: run.generator,
		generated: run.generated.length,
		audited: run.audited.length,
		auditedCarried: run.auditedCarried,
		pendingLeft: Object.keys(run.pending).length,
		budget: run.budgetPlan ? { total: run.budget, generator: run.budgetPlan.generator, auditor: run.budget - run.usage.generator, generatorSpent: run.usage.generator, auditorSpent: run.usage.auditor } : null,
		stopped: run.stopped,
		preflight: run.preflight ?? null,
		deploy: null,
	};
}

/** Warnings counted by code: `words:short: 1, access:form: 2`. */
const countCodes = (warnings) => Object.entries(countIssues(new Map([['', warnings]]))).map(([code, n]) => `${code}: ${n}`).join(', ');

/** Counts for the log: never names. */
export function countsLine(run) {
	const c = run.content ?? { added: [], updated: [], removed: [] };
	return [
		`pages: ${run.compiledPages ?? 0} compiled, ${c.added.length} added, ${c.updated.length} updated, ${c.removed.length} removed`,
		run.images ? `images: ${run.images.used} on pages, ${run.images.written} written, ${run.images.removed} removed${run.images.unmatchedRulings ? `; ${run.images.unmatchedRulings} image or file ruling(s) name no file` : ''}` : null,
		run.images?.files ? `files: ${run.images.files.used} linked, ${run.images.files.written} written, ${run.images.files.removed} removed` : null,
		run.images?.trees ? `trees: ${run.images.trees.used} shown, ${run.images.trees.written} written, ${run.images.trees.removed} removed` : null,
		run.hiddenPages ? `hidden: ${hiddenLine(run.hiddenPages)}${run.hidden.warnings.length > 0 ? `; ${run.hidden.warnings.length} ruling warning(s) (${countCodes(run.hidden.warnings)})` : ''}` : null,
		`held: ${run.held.length} open (${run.checkFailures?.length ?? 0} from checks)`,
		`queue: ${Object.keys(run.queue).length} (${run.actionable.filter((n) => Object.hasOwn(run.queue, n)).length} for the generator)`,
		`generated ${run.generated.length}, audited ${run.audited.length} (${run.auditedCarried} carried over), pending ${Object.keys(run.pending).length}`,
		run.stopped ? `stopped: ${run.stopped}` : null,
		`pushed: content ${run.pushed?.content ? 'yes' : 'no'}${run.pushed?.pr ? ` (PR branch ${run.pushed.pr})` : ''}, state ${run.pushed?.state ? 'yes' : 'no'}${run.pendingPushes ? ` (+${run.pendingPushes} pending push(es))` : ''}`,
	].filter(Boolean);
}

// ---------------------------------------------------------------------------
// CLI

const loadRun = async (work) => {
	const run = JSON.parse(await readFile(path.join(work, 'run.json'), 'utf8'));
	if (run.version !== RUN_VERSION) throw new SyncError('run-version');
	return run;
};

async function githubOutput(pairs) {
	if (!process.env.GITHUB_OUTPUT) return;
	const { appendFile } = await import('node:fs/promises');
	await appendFile(process.env.GITHUB_OUTPUT, Object.entries(pairs).map(([k, v]) => `${k}=${v}\n`).join(''));
}

async function main() {
	const [command, ...rest] = process.argv.slice(2);
	let work = null;
	const fail = async (err) => {
		// Sanitizer and vault errors carry a marker name as detail, never content.
		const code = err instanceof SanitizeError || err instanceof VaultError ? err.message : (err?.code ?? err?.name ?? 'unknown');
		console.error(`sync ${command ?? ''}: FAIL (${code})`);
		if (work) await writeJson(path.join(work, 'error.json'), { phase: command, code }).catch(() => {});
		process.exit(1);
	};
	process.on('uncaughtException', fail);
	process.on('unhandledRejection', fail);
	const { values } = parseArgs({
		args: rest,
		options: {
			raw: { type: 'string' },
			sanitized: { type: 'string' },
			state: { type: 'string' },
			content: { type: 'string' },
			work: { type: 'string' },
			'portal-ref': { type: 'string' },
			mode: { type: 'string' },
			requeue: { type: 'string', default: 'none' },
			budget: { type: 'string' },
			simulate: { type: 'string', default: 'none' },
			'tokens-expire-on': { type: 'string' },
			'run-id': { type: 'string' },
			'run-url': { type: 'string' },
			preflight: { type: 'boolean', default: false },
			model: { type: 'string', default: 'sonnet' },
			generator: { type: 'string', default: 'claude' },
		},
	});
	const need = (...keys) => {
		for (const k of keys) {
			if (!values[k]) {
				console.error(`usage: sync.mjs ${command} needs --${k} (see the header of scripts/sync.mjs)`);
				process.exit(1);
			}
		}
	};
	work = values.work ? path.resolve(values.work) : null;

	if (command === 'prepare') {
		need('raw', 'state', 'content', 'work', 'portal-ref', 'mode');
		if (values.mode === 'local') throw new SyncError('bad-mode');
		if (!/^[\w.-]+$/.test(values.model)) throw new SyncError('bad-model');
		const run = await prepare({
			generator: values.generator,
			model: values.model,
			raw: values.raw,
			state: values.state,
			content: values.content,
			work,
			...(values.sanitized ? { sanitized: path.resolve(values.sanitized) } : {}),
			toolingSha: values['portal-ref'],
			mode: values.mode,
			requeue: values.requeue,
			budget: values.budget,
			simulate: values.simulate,
			tokensExpireOn: values['tokens-expire-on'] || null,
			runId: values['run-id'] || null,
			runUrl: values['run-url'] || null,
		});
		console.log(`sanitize: ${Object.keys(run.noteInfo).length} note(s); self-check passed`);
		console.log(`sessions: ${run.sessions.pages} page(s), ${run.sessions.written} source(s) changed, ${run.sessions.removed} removed, ${run.sessions.skipped.length} skipped`);
		console.log(`notes: ${run.notes.renamed.length} renamed, ${run.notes.removed.length} removed, ${run.notes.handDeleted.length} deleted from content by hand`);
		console.log(`queue: ${run.items.length} item(s), ${run.actionable.length} for the ${run.generator} generator; ${Object.keys(run.pending).length} pending source(s) carried over`);
		console.log(`gate: ${run.gate.proceed ? `continue (${run.gate.reasons.join(', ')})` : 'nothing to do; exiting'}`);
		await githubOutput({ continue: String(run.gate.proceed) });
	} else if (command === 'generate') {
		need('work', 'state', 'raw', 'mode');
		if (await exists(values.raw)) throw new SyncError('raw-vault-present');
		const run = await loadRun(work);
		// run.json lives in a private folder, but the mode that decides
		// whether anything is pushed comes from the workflow, not from it.
		if (run.mode !== values.mode) throw new SyncError('mode-mismatch');
		// The state checkout is outside the granted folders anyway; it's named too.
		await generate(run, { work, deny: [values.state], persist: pendingPersister({ stateDir: values.state, mode: run.mode }) });
		await writeJson(path.join(work, 'run.json'), run);
		console.log(`generate (${run.generator}): ${run.generated.length} generated, ${run.batchFailures.length} failed batch(es), ${run.pendingPushes} pending push(es)${run.stopped ? `; stopped: ${run.stopped}` : ''}`);
	} else if (command === 'finish') {
		need('raw', 'state', 'content', 'work', 'mode');
		const run = await loadRun(work);
		if (run.mode !== values.mode) throw new SyncError('mode-mismatch');
		await finish(run, { raw: values.raw, state: values.state, content: values.content, work, preflight: values.preflight });
		for (const line of countsLine(run)) console.log(line);
		if (run.preflight) console.log(`preflight build: ${run.preflight.replace(/ \(.*\)$/, '')}`);
		console.log(`outcome: ${run.outcome}`);
		await githubOutput({ pushed_content: String(run.pushed.content), pushed_at: run.pushedAt });
		if (run.problems.length > 0) process.exitCode = 1;
	} else if (command === 'spike') {
		need('work');
		const result = await authSpike({ cwd: portalRoot, scratch: path.join(work, 'scratch-spike'), model: values.model });
		console.log(`CLI auth spike: ${result.ok ? 'passed' : 'FAILED (unexpected reply)'} (${result.tokens} token(s), ${result.turns} turn(s))`);
		if (!result.ok) process.exitCode = 1;
	} else {
		console.error('usage: sync.mjs prepare|generate|finish|spike … (see the header of scripts/sync.mjs)');
		process.exit(1);
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();

