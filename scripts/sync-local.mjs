#!/usr/bin/env node
// Local mode (SPEC §5.13): the sync pipeline on the DM's machine, the same
// phases as the nightly workflow (scripts/sync.mjs), in one process, with
// the DM's own Claude login for the generator. The auditor is still the
// stub until M6; the DM's review of the `sync/local` branches is the audit.
//
//   node scripts/sync-local.mjs --vault <vault> --content <content> \
//     --state <state> [--out <private-dir>] [--date YYYY-MM-DD] \
//     [--requeue <value>] [--budget <tokens>] [--generator claude|stub] \
//     [--model sonnet] [--preflight] [--branch sync/local] [--no-git]
//
// - The vault is read, never written. It is sanitized into `<out>/sanitized`.
// - The generator (`--generator claude`, the default) runs with the same
//   lockdown as in CI (scripts/lib/generator.mjs). It may read the portal
//   checkout, `<out>/sanitized`, and its scratch folder in `<out>/work`,
//   and nothing else: the vault, content, and state checkouts are denied
//   by name as well. `--generator stub` runs without Claude.
// - The state repo gets the manifest, state, held items, and page sources;
//   the content repo gets the compiled pages, their images and files, and the
//   hidden pages' keys file (`assets/hidden.json`).
// - Both are written on a local branch (`sync/local` by default), created
//   fresh from `main` and committed, never on `main` itself. Review the result
//   with `git diff main..sync/local`, then merge and push by hand.
// - `<out>` (a new temporary folder unless given) holds two folders, as
//   in CI: `sanitized/` (the sanitized view, which the generator may read)
//   and `work/` (which it may not, apart from its scratch folders): the
//   registry, the hidden-name, real-name, and candidate lists, the hidden
//   corpus, `review.md` for the DM, `hygiene.md` (the vault hygiene list and
//   a draft backstory table for the Policy), `report.md` (the sync report),
//   and `run.json`.
// - `--preflight` also runs the private preflight build. It stages the
//   compiled pages into this checkout's git-ignored `src/content/docs/`.
//
// Isolation: the four checkouts (portal, vault, content, state) and `<out>`
// must be separate, none inside another, so nothing private can land in this
// public repo and no vault `CLAUDE.md` sits above the portal checkout.
// `--no-git` skips the branch and commit steps. The vault's /portal-page helper
// runs it that way and commits itself (SPEC §5.14), so keep it working.
//
// Prints counts only. The private outputs name vault notes; keep them out of
// every public place.

import { mkdtemp, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { todayUtc } from './compile.mjs';
import { commitAll, dirty, git, hasRef } from './lib/git.mjs';
import { VaultError } from './lib/vault.mjs';
import { SanitizeError, formatCounts } from './sanitize.mjs';
import { countsLine, finish, generate, prepare } from './sync.mjs';

const portalRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** A local-mode failure. `code` is safe to print. */
export class LocalError extends Error {
	constructor(code) {
		super(code);
		this.code = code;
	}
}

const inside = (child, parent) => {
	const rel = path.relative(parent, child);
	return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

/**
 * A path as the file system sees it: symlinks resolved (through its nearest
 * existing parent, for a path that doesn't exist yet), and case-folded on
 * macOS and Windows, whose disks usually ignore case.
 */
export async function canonicalPath(p) {
	let existing = path.resolve(p);
	const rest = [];
	for (;;) {
		try {
			existing = await realpath(existing);
			break;
		} catch {
			const parent = path.dirname(existing);
			if (parent === existing) break;
			rest.unshift(path.basename(existing));
			existing = parent;
		}
	}
	const full = path.join(existing, ...rest);
	return process.platform === 'darwin' || process.platform === 'win32' ? full.toLowerCase() : full;
}

/** Refuse layouts where one checkout (or the output) sits inside another. Pass canonical paths. */
export function checkIsolation(paths) {
	const entries = Object.entries(paths);
	for (const [a, pa] of entries) {
		for (const [b, pb] of entries) {
			if (a !== b && inside(pa, pb)) throw new LocalError(`isolation (${a} is inside ${b})`);
		}
	}
}

/**
 * Check that a repo can take a fresh local branch from main: it is clean, has
 * a main branch, and any earlier run's branch has been merged (or deleted),
 * so its work isn't thrown away.
 */
function checkRepo(repo, branch, label) {
	if (dirty(repo)) throw new LocalError(`${label} has uncommitted changes`);
	if (!hasRef(repo, 'refs/heads/main')) throw new LocalError(`${label} has no main branch`);
	// A stale clone would look like pages deleted by hand. Compare with origin.
	if (git(repo, ['remote', 'get-url', 'origin'], { allowFail: true }) !== null) {
		if (git(repo, ['fetch', '--quiet', 'origin', 'main'], { allowFail: true }) === null) throw new LocalError(`${label}: can't fetch origin main`);
		if (git(repo, ['rev-parse', 'refs/heads/main']) !== git(repo, ['rev-parse', 'FETCH_HEAD'])) {
			throw new LocalError(`${label}: main isn't the same as origin/main; pull (or push) first`);
		}
	}
	if (hasRef(repo, `refs/heads/${branch}`)) {
		if (git(repo, ['merge-base', '--is-ancestor', `refs/heads/${branch}`, 'refs/heads/main'], { allowFail: true }) === null) {
			throw new LocalError(`${label}: ${branch} has commits that aren't on main; merge or delete it first`);
		}
	}
}

/**
 * Run the pipeline: prepare, generate, and finish, in local mode. Returns
 * the run (see scripts/sync.mjs). Everything private goes to `out`.
 */
export async function syncLocal({ vault, content, state, out, today = todayUtc(), vaultSha = null, requeue = 'none', budget, preflight = false, generator = 'stub', model = 'sonnet', bin }) {
	const work = path.join(out, 'work');
	const sanitized = path.join(out, 'sanitized');
	const run = await prepare({ raw: vault, state, content, work, sanitized, toolingSha: 'local', mode: 'local', requeue, budget, today, vaultSha, generator, model, force: true });
	await generate(run, { work, bin, deny: [vault, content, state] });
	await finish(run, { raw: vault, state, content, work, preflight, privateOutputs: true });
	return run;
}

async function main() {
	const fail = (err) => {
		// Sanitizer and vault errors carry a marker name as detail, never content.
		const code = err instanceof SanitizeError || err instanceof VaultError ? err.message : (err?.code ?? err?.name ?? 'unknown');
		console.error(`sync-local: FAIL (${code})`);
		process.exit(1);
	};
	process.on('uncaughtException', fail);
	process.on('unhandledRejection', fail);
	const { values } = parseArgs({
		options: {
			vault: { type: 'string' },
			content: { type: 'string' },
			state: { type: 'string' },
			out: { type: 'string' },
			date: { type: 'string' },
			branch: { type: 'string', default: 'sync/local' },
			'no-git': { type: 'boolean', default: false },
			requeue: { type: 'string', default: 'none' },
			budget: { type: 'string' },
			generator: { type: 'string', default: 'claude' },
			model: { type: 'string', default: 'sonnet' },
			preflight: { type: 'boolean', default: false },
		},
	});
	if (!values.vault || !values.content || !values.state) {
		console.error('usage: sync-local.mjs --vault <vault> --content <content> --state <state> [--out <dir>] [--date YYYY-MM-DD] [--branch sync/local] [--no-git]');
		process.exit(1);
	}
	if (values.date && !/^\d{4}-\d{2}-\d{2}$/.test(values.date)) throw new LocalError('--date must be YYYY-MM-DD');
	if (values.branch === 'main' || !/^[\w./-]+$/.test(values.branch)) throw new LocalError('bad --branch');
	const paths = {
		portal: portalRoot,
		vault: path.resolve(values.vault),
		content: path.resolve(values.content),
		state: path.resolve(values.state),
	};
	const out = values.out ? path.resolve(values.out) : await mkdtemp(path.join(os.tmpdir(), 'iridian-sync-'));
	const canonical = {};
	for (const [name, p] of Object.entries({ ...paths, out })) canonical[name] = await canonicalPath(p);
	checkIsolation(canonical);

	let vaultSha = null;
	let vaultDirty = false;
	// Claude runs from this checkout, and the checks that follow too: it must
	// be exactly a commit, so nothing uncommitted steers either.
	if (values.generator === 'claude' && git(paths.portal, ['status', '--porcelain'], { allowFail: true }) !== '') {
		throw new LocalError('the portal checkout has uncommitted changes; commit or stash them first (or use --generator stub)');
	}
	if (!values['no-git']) {
		vaultSha = git(paths.vault, ['rev-parse', 'HEAD']);
		vaultDirty = git(paths.vault, ['status', '--porcelain']) !== '';
		// Check both repos before switching either.
		checkRepo(paths.content, values.branch, 'content repo');
		checkRepo(paths.state, values.branch, 'state repo');
		for (const repo of [paths.content, paths.state]) git(repo, ['switch', '--quiet', '-C', values.branch, 'main']);
	}
	const run = await syncLocal({
		vault: paths.vault,
		content: paths.content,
		state: paths.state,
		out,
		today: values.date ?? todayUtc(),
		vaultSha,
		requeue: values.requeue,
		budget: values.budget,
		generator: values.generator,
		model: values.model,
		preflight: values.preflight,
	});

	const s = run.sessions;
	console.log(`sanitize: ${Object.keys(run.noteInfo).length} note(s); self-check passed; removed (${formatCounts(run.sanitizeCounts)})`);
	console.log(`registry: ${run.registryCounts.names} name(s), ${run.registryCounts.hidden} hidden, ${run.registryCounts.candidates} candidate(s), ${run.registryCounts.realNames} real name(s)`);
	console.log(`sessions: ${s.pages} page(s), ${s.written} source(s) changed, ${s.removed} removed, ${s.kept} left as ruled, ${s.skipped.length} skipped`);
	for (const line of countsLine(run).filter((l) => !l.startsWith('pushed:'))) console.log(line);
	if (run.batchUsage.length) console.log(`generator usage: ${run.batchUsage.map((b) => `${b.items} item(s) ${b.tokens} tokens`).join('; ')}`);
	if (run.preflight) console.log(`preflight build: ${run.preflight}`);
	if (vaultDirty) console.log('note: the vault has uncommitted changes; they were included');

	if (!values['no-git']) {
		const message = `sync-local: ${s.pages} session page(s), ${run.generated.length} generated`;
		const contentChanged = commitAll(paths.content, message, { runId: run.id, asSync: false });
		const stateChanged = commitAll(paths.state, `${message}\n\nVault ${vaultSha}${vaultDirty ? ' (with uncommitted changes)' : ''}.`, { runId: run.id, asSync: false });
		console.log(`git: content ${contentChanged ? 'committed' : 'unchanged'}, state ${stateChanged ? 'committed' : 'unchanged'}, on ${values.branch}`);
		console.log(`review: git -C <repo> diff main..${values.branch}`);
	}
	console.log(`private outputs: ${out}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
