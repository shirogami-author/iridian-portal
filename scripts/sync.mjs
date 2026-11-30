#!/usr/bin/env node
// The sync orchestrator (SPEC §4.2, §5.7). It runs in three phases, so the
// workflow can delete the raw vault before the generator runs and check it
// out again after:
//
//   node scripts/sync.mjs prepare  --raw <vault> --state <state> --content <content> --work <dir> \
//        --portal-ref <sha> --mode direct|off [--sanitized <dir>] [--requeue <value>] \
//        [--budget <tokens>] [--simulate <value>] [--tokens-expire-on YYYY-MM-DD] \
//        [--run-id <id>] [--run-url <url>]
//   node scripts/sync.mjs generate --work <dir> --state <state> --raw <vault> --mode direct|off
//   node scripts/sync.mjs finish   --raw <vault> --state <state> --content <content> --work <dir> \
//        --mode direct|off [--preflight]
//   node scripts/sync.mjs spike    --work <dir> [--model sonnet]
//
// - prepare (steps 1–3): sanitize the raw vault into `<work>/sanitized`;
//   reconcile the state with the vault (renamed and removed notes) and with
//   content main (pages deleted by hand); run the session publisher; build
//   the registry and the queue; and decide the gate. Writes `<work>/run.json`
//   and, on GitHub, `continue=true|false` to $GITHUB_OUTPUT. It writes
//   nothing to the state or content checkouts.
// - generate (step 4): the generator, in batches, to its share of the
//   budget. In M4 it's a stub (scripts/lib/claude.mjs). Each finished batch's
//   pending sources are pushed to the state repo straight away (direct mode).
//   It refuses to run while the raw vault is on disk (`--raw` must not exist).
//   `generate` and `finish` take `--mode` again and refuse a run.json that
//   disagrees.
// - finish (steps 5–11, without the M6 sweep): finalize the registry against
//   the raw vault; check the pending sources; audit them (carried-over ones
//   first; a stub in M4); compile and check every published source, reverting
//   or dropping held pages; optionally run the preflight build; write and push
//   content, then state; and write `<work>/report.md`.
//
// Modes: `direct` pushes content and state to main; `off` writes and pushes
// nothing (the compiled preview goes to `<work>/preview`); `local` (used by
// scripts/sync-local.mjs) writes the checkouts but never commits or pushes.
//
// Prints counts and pass/fail lines only. Everything that names a page or a
// vault note stays in `<work>`, which must be private.

import { execFileSync } from 'node:child_process';
import { cp, lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parsePage } from '../src/lib/frontmatter.mjs';
import { INDEX_SLUG, expectedSlug } from '../src/lib/model.mjs';
import { checkPages, countIssues } from './check.mjs';
import { COMPILED_STATUSES, REVERTIBLE, compileSources, readCompiled, todayUtc, writeContent } from './compile.mjs';
import { AUDITOR_MINUTES, Meter, TIME_CAP_MINUTES, estimate, parseBudget, planBudget, recordUsage } from './lib/budget.mjs';
import { SIMULATE, UsageLimitError, authSpike, stubAuditor, stubGenerator } from './lib/claude.mjs';
import { commitAll, deletedBySync, head, isAncestor, isRepo, push, slugsAt } from './lib/git.mjs';
import { loadRegistry } from './lib/names.mjs';
import { parsePolicy } from './lib/policy.mjs';
import { applyRenames, batchItems, buildQueue, findHandDeletions, isEligible, linkTargets, parseRequeue, policyChanges } from './lib/queue.mjs';
import { expiryWarning, renderReport } from './lib/report.mjs';
import { PENDING_PATHS, RUN_HISTORY, loadStateRepo, writePending, writeStateRepo } from './lib/state.mjs';
import { HOME, VaultError, readVault, sha256, stringList } from './lib/vault.mjs';
import { applySessions, publishSessions } from './publish-sessions.mjs';
import { buildRegistry, finalizeRegistry, reviewMarkdown } from './registry.mjs';
import { SanitizeError, sanitizeVault, writeSanitized } from './sanitize.mjs';

const portalRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const MODES = ['direct', 'off', 'local'];
export const RUN_VERSION = 1;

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

/** The slug a source should publish at, or null if its frontmatter can't say. */
export function slugFor(note, text, entry) {
	if (note === HOME || entry?.slug === INDEX_SLUG) return INDEX_SLUG;
	try {
		return expectedSlug(parsePage(text).data);
	} catch {
		return null;
	}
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
export async function prepare({ raw, state: stateDir, content, work, sanitized: sanitizedDir = path.join(work, 'sanitized'), toolingSha, mode = 'direct', requeue = 'none', budget, simulate = 'none', today = todayUtc(), vaultSha = null, runId = null, runUrl = null, tokensExpireOn = null, force = false, now = Date.now() }) {
	if (!MODES.includes(mode)) throw new SyncError('bad-mode');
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
	const persisted = { ...state.queue };
	const sanitizedHash = sha256(notes.map((n) => `${n.title}\u0000${n.hash}`).join('\n'));
	const policyRaw = vault.notes.find((n) => n.cls === 'policy');
	const policy = policyRaw ? parsePolicy(policyRaw.text) : { lines: [] };
	const policyHash = sha256(policy.lines.join('\n'));
	const policyLines = policy.lines.filter((l) => !/^[-*+][ \t]+real-names[ \t]*:/i.test(l));

	// Content main as it is now, not as the last state push says.
	const previous = await readCompiled(content);
	const contentSha = isRepo(content) ? head(content) : null;

	// Renamed and removed notes, then pages deleted from content main by hand.
	const { renamed, removed } = applyRenames({ manifest, notes, previousRaw: state.raw_hashes, published, pending, queue: persisted, held });
	const hashOf = new Map(notes.map((n) => [n.title, n]));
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
			const keep = held.filter((h) => !(h.note === note.title && h.source !== 'check'));
			held.splice(0, held.length, ...keep);
			// A 'changed' left by a run that stopped early is moot too.
			if (persisted[note.title]?.reasons.every((r) => r === 'new' || r === 'changed')) delete persisted[note.title];
		}
	}

	// The queue.
	const recapLinks = new Set(sessionsWritten.flatMap((note) => linkTargets(published[note])).map(resolveTitle).filter(Boolean));
	const policyDiff = policyChanges(state.policy_lines, policyLines);
	const policyNotes = new Set([...policyDiff.targets].map(resolveTitle).filter(Boolean));
	const heroes = new Set(vault.notes.filter((n) => isHero(n.frontmatter)).map((n) => n.title));
	const { queue, items, discardPending } = buildQueue({ notes, manifest, persisted, pending, deterministic, recapLinks, policyNotes, requeue: requeueSpec, published, heroes });
	for (const note of discardPending) delete pending[note];
	const generator = stubGenerator({ published });
	const actionable = items.filter((i) => !i.waitsOnPending && generator.accepts(i));

	// 2. The gate.
	const reasons = [];
	if (state.sanitized_hash !== sanitizedHash) reasons.push('sanitized');
	if (state.policy_hash !== policyHash) reasons.push('policy');
	if (state.tooling_sha !== toolingSha) reasons.push('tooling');
	if (requeueSpec.type !== 'none') reasons.push('requeue');
	if (actionable.length > 0) reasons.push('queue');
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
		generator: 'stub',
		auditor: 'stub',
		tokensExpireOn,
		toolingSha,
		vaultSha,
		contentSha,
		gate: { proceed, reasons },
		hashes: { sanitized: sanitizedHash, policy: policyHash },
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
		noteInfo: Object.fromEntries(notes.map((n) => [n.title, { hash: n.hash, rawHash: n.rawHash }])),
		registryBuilt: buildRegistry({ notes, policy: parsePolicy(notes.find((n) => n.data.kind === 'policy')?.body ?? '') }),
		sanitizeCounts: sanitized.counts,
		sessions: { pages: sessions.pages.length, skipped: sessions.skipped, written: sessionsWritten.length, removed: changes.remove.length, kept: changes.kept },
		notes: { renamed, removed, handDeleted, excluded: [] },
		generated: [],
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

/** Apply one generator result to the run. */
function applyDecision(run, result) {
	const info = run.noteInfo[result.note] ?? {};
	delete run.queue[result.note];
	if (result.decision === 'publish' && typeof result.text === 'string') {
		run.pending[result.note] = { text: result.text, sanitized_hash: info.hash, raw_hash: info.rawHash, generated_run: run.id, generated_at: run.date, reason: result.reason ?? '' };
		run.generated.push(result.note);
	} else if (result.decision === 'exclude') {
		if (!run.manifest[result.note]) run.notes.excluded.push(result.note);
		run.manifest[result.note] = { sanitized_hash: info.hash, raw_hash: info.rawHash, status: 'excluded', reason: result.reason ?? '', ...(run.vaultSha ? { decided_at: run.vaultSha } : {}) };
		delete run.published[result.note];
		delete run.pending[result.note];
	} else {
		hold(run, result.note, 'generator', { question: result.question ?? 'The generator held this note.', proposed_ruling: result.proposed_ruling ?? null });
	}
}

/** Record a held item. A note with no published page gets the `held` status. */
function hold(run, note, source, { question, proposed_ruling = null, codes = [] }) {
	run.held = run.held.filter((h) => !(h.note === note && h.source === source));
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
	if (mode !== 'direct') return async () => {};
	return async (run) => {
		await writePending(stateDir, run.pending);
		if (!commitAll(stateDir, 'sync: pending sources', { runId: run.id, paths: PENDING_PATHS })) return;
		if (push(stateDir)) run.pendingPushes += 1;
		else run.warnings.push('A mid-run push of pending sources failed. The final state push retried it.');
	};
}

/**
 * @param {object} run  from prepare
 * @param {{ generator?: object, persist?: (run) => Promise<void>, now?: () => number }} [o]
 */
export async function generate(run, { generator = stubGenerator({ published: run.published, simulate: run.simulate }), persist = async () => {}, now = () => Date.now() } = {}) {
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
				result = await generator.generate(batch);
			} catch (err) {
				if (!(err instanceof UsageLimitError)) throw err;
				run.usageLimit = 'generator';
				run.stopped = 'usage limit (generator)';
				break;
			}
			meter.charge(result.usage?.tokens ?? 0, batch.length);
			for (const r of result.results) applyDecision(run, r);
			await persist(run);
		}
	} else if (items.length > 0) {
		run.stopped = 'carried-over pending sources take the whole budget';
	}
	run.usage.generator = meter.spent;
	run.usageMeter = { ...run.usageMeter, generator: { items: meter.items, spent: meter.spent } };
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
export function compileAndCheck({ published, manifest, registry, previous, today, vaultNames, vaultFolders }) {
	const exclude = new Set();
	const drop = new Set();
	const heldIssues = new Map();
	const sources = Object.entries(published).map(([note, text]) => ({ note, text })).sort((a, b) => (a.note < b.note ? -1 : 1));
	for (let round = 0; round < 50; round += 1) {
		const view = { ...manifest };
		for (const note of drop) view[note] = { ...view[note], status: 'held' };
		const compiled = compileSources({ sources: sources.filter((s) => !drop.has(s.note)), manifest: view, registry, previous, today, exclude });
		for (const failure of compiled.failures) heldIssues.set(failure.note, failure.issues);
		const results = checkPages({ pages: compiled.pages, manifest: view, registry, vaultNames, vaultFolders, mode: 'full' });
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
			return { pages: compiled.pages, failures, stats: compiled.stats, counts: countIssues(new Map(failures.map((f) => [f.note, f.issues]))) };
		}
	}
	throw new SyncError('compile-not-stable');
}

/** Run the private preflight build on a content tree. Output goes to a log file. */
export function preflightBuild({ portal = portalRoot, content }) {
	const steps = [
		['stage', process.execPath, [path.join(portal, 'scripts', 'stage-content.mjs'), content]],
		['build', process.execPath, [path.join(portal, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build', '--silent']],
		['check-site', process.execPath, [path.join(portal, 'scripts', 'check-site.mjs'), 'dist']],
	];
	const output = [];
	for (const [name, bin, args] of steps) {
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
	const done = finalizeRegistry({ registry: run.registryBuilt, vault });
	const registry = loadRegistry(done.registry);
	const previous = await readCompiled(content);
	const common = { registry, previous, today: run.date, vaultNames: done.vaultNames, vaultFolders: done.vaultFolders };

	// 6–7 for pending sources: a pending page that fails the checks is held,
	// and never reaches the auditor.
	const pendingNotes = Object.keys(run.pending);
	if (pendingNotes.length > 0) {
		const view = { ...run.manifest };
		const candidates = { ...run.published };
		for (const note of pendingNotes) {
			const slug = slugFor(note, run.pending[note].text, view[note]);
			if (!slug) {
				hold(run, note, 'generator', { question: 'The generated page has no valid category or title, so it has no slug.', codes: ['schema:slug'] });
				continue;
			}
			view[note] = { ...(view[note] ?? {}), status: 'published', slug };
			candidates[note] = run.pending[note].text;
		}
		const sources = Object.entries(candidates).map(([note, text]) => ({ note, text }));
		const compiled = compileSources({ sources, manifest: view, registry, previous, today: run.date });
		const results = checkPages({ pages: compiled.pages, manifest: view, registry, vaultNames: done.vaultNames, vaultFolders: done.vaultFolders, mode: 'full' });
		for (const failure of compiled.failures) results.set(failure.note, [...(results.get(failure.note) ?? []), ...failure.issues]);
		for (const note of Object.keys(run.pending)) {
			const issues = results.get(note) ?? [];
			if (issues.length > 0) hold(run, note, 'generator', { question: 'The generated page failed the deterministic checks, so it was not published.', codes: [...new Set(issues.map((i) => i.code))] });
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
						slug: slugFor(verdict.note, p.text, entry),
						...(run.vaultSha ? { decided_at: run.vaultSha } : {}),
						...(entry?.reason || p.reason ? { reason: entry?.reason || p.reason } : {}),
					};
					delete run.pending[verdict.note];
					run.held = run.held.filter((h) => !(h.note === verdict.note && h.source !== 'check'));
				} else {
					hold(run, verdict.note, 'auditor', { question: verdict.question ?? 'The auditor held this page.', proposed_ruling: verdict.proposed_ruling ?? null });
				}
			}
		}
	}
	run.usage.auditor = meter.spent;
	run.usageMeter = { ...run.usageMeter, auditor: { items: meter.items, spent: meter.spent } };

	// 6–7. Compile every published source and check it.
	const final = compileAndCheck({ published: run.published, manifest: run.manifest, ...common });
	if (previous.has(INDEX_SLUG) && !final.pages.some((p) => p.slug === INDEX_SLUG)) throw new SyncError('landing-page-removed');
	run.held = run.held.filter((h) => h.source !== 'check');
	for (const f of final.failures) {
		run.held.push({ note: f.note, source: 'check', codes: [...new Set(f.issues.map((i) => i.code))], question: `The page failed the deterministic checks and was ${f.outcome}. Fix the vault note or the tooling.`, proposed_ruling: null, since: run.date, run: run.id });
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

	// Write the compiled tree: into the content checkout, or a private preview in off mode.
	let tree = content;
	if (run.mode === 'off') {
		tree = path.join(work, 'preview');
		await mkdir(path.join(tree, 'docs'), { recursive: true });
		if (await exists(path.join(content, 'docs'))) await cp(path.join(content, 'docs'), path.join(tree, 'docs'), { recursive: true });
	}
	await writeContent(tree, final.pages, previous);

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
		await writeFile(path.join(work, 'review.md'), reviewMarkdown({ hidden: done.hidden, candidates: run.registryBuilt.candidates, counts: done.counts }));
	}
	run.registryCounts = { names: done.counts.names, hidden: done.counts.hidden, candidates: run.registryBuilt.candidates.length, realNames: done.counts.realNames };

	// 10. Push content, then state.
	run.pushed = { content: false, state: false };
	// Taken before the push, so the report can find the deploy it starts.
	run.pushedAt = new Date(now()).toISOString();
	const state = run.state;
	let contentOk = true;
	if (run.mode === 'direct') {
		if (!preflightOk) {
			contentOk = false;
			run.problems.push('The preflight build failed, so content was not pushed.');
			execFileSync('git', ['-C', content, 'checkout', '--quiet', '--', '.'], { stdio: 'ignore' });
			execFileSync('git', ['-C', content, 'clean', '--quiet', '-fd', '--', 'docs'], { stdio: 'ignore' });
		} else {
			const c = run.content;
			if (commitAll(content, `sync: ${c.added.length} added, ${c.updated.length} updated, ${c.removed.length} removed`, { runId: run.id, paths: ['docs'] })) {
				run.pushed.content = push(content);
				if (!run.pushed.content) {
					contentOk = false;
					run.problems.push('The content push failed (content main moved during the run?). The next run retries.');
				}
			}
		}
	}

	// The stubs' token counts are made up; recording them would skew the
	// real generator's and auditor's estimates (M5).
	let usage = state.usage;
	if (run.generator !== 'stub') usage = recordUsage(usage, 'generator', run.usageMeter?.generator);
	if (run.auditor !== 'stub') usage = recordUsage(usage, 'auditor', run.usageMeter?.auditor);
	const nextState = {
		...state,
		vault_sha: run.vaultSha,
		tooling_sha: run.toolingSha,
		sanitized_hash: run.hashes.sanitized,
		policy_hash: run.hashes.policy,
		policy_lines: run.policyLines,
		content_sha: contentOk && isRepo(content) ? head(content) : state.content_sha,
		content_stale: !contentOk,
		raw_hashes: Object.fromEntries(Object.entries(run.noteInfo).map(([k, v]) => [k, v.rawHash])),
		queue: run.queue,
		usage,
		runs: [...(state.runs ?? []), summaryLine(run)].slice(-RUN_HISTORY),
	};
	if (run.mode !== 'off') {
		await writeStateRepo(stateDir, { manifest: run.manifest, state: nextState, held: run.held, pending: run.pending, published: run.published });
	}
	if (run.mode === 'direct') {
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
		pushed: run.pushed,
		notes: run.notes,
		held: run.held,
		checkFailures: run.checkFailures ?? [],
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

/** Counts for the log: never names. */
export function countsLine(run) {
	const c = run.content ?? { added: [], updated: [], removed: [] };
	return [
		`pages: ${run.compiledPages ?? 0} compiled, ${c.added.length} added, ${c.updated.length} updated, ${c.removed.length} removed`,
		`held: ${run.held.length} open (${run.checkFailures?.length ?? 0} from checks)`,
		`queue: ${Object.keys(run.queue).length} (${run.actionable.filter((n) => Object.hasOwn(run.queue, n)).length} for the generator)`,
		`generated ${run.generated.length}, audited ${run.audited.length} (${run.auditedCarried} carried over), pending ${Object.keys(run.pending).length}`,
		run.stopped ? `stopped: ${run.stopped}` : null,
		`pushed: content ${run.pushed?.content ? 'yes' : 'no'}, state ${run.pushed?.state ? 'yes' : 'no'}${run.pendingPushes ? ` (+${run.pendingPushes} pending push(es))` : ''}`,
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
		if (values.mode === 'pr') throw new SyncError('pr-mode-arrives-in-m5');
		const run = await prepare({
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
		await generate(run, { persist: pendingPersister({ stateDir: values.state, mode: run.mode }) });
		await writeJson(path.join(work, 'run.json'), run);
		console.log(`generate (${run.generator}): ${run.generated.length} generated, ${run.pendingPushes} pending push(es)${run.stopped ? `; stopped: ${run.stopped}` : ''}`);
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

