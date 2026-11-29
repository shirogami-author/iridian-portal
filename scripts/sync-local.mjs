#!/usr/bin/env node
// Local mode (SPEC §5.13): the sync pipeline on the DM's machine. In M3 it
// runs the deterministic steps only: sanitize, registry, session pages,
// compile, and check. Claude joins in M5.
//
//   node scripts/sync-local.mjs --vault <vault> --content <content> \
//     --state <state> [--out <private-dir>] [--date YYYY-MM-DD] \
//     [--branch sync/local] [--no-git]
//
// - The vault is read, never written. It is sanitized into `<out>/sanitized`.
// - The state repo gets the manifest and the page sources
//   (`sources/published/`); the content repo gets the compiled pages.
// - Both are written on a local branch (`sync/local` by default), created
//   fresh from `main` and committed, never on `main` itself. Review the result
//   with `git diff main..sync/local`, then merge and push by hand.
// - `<out>` (a new temporary folder unless given) receives the private
//   outputs: the sanitized view, the registry, the hidden-name, real-name,
//   and candidate lists, the hidden corpus, `review.md` for the DM, and
//   `report.json` with every held or skipped page and why.
//
// Isolation: the four checkouts (portal, vault, content, state) and `<out>`
// must be separate, none inside another, so nothing private can land in this
// public repo and no vault `CLAUDE.md` sits above the portal checkout.
// `--no-git` skips the branch and commit steps (for tests).
//
// Prints counts only. The private outputs name vault notes; keep them out of
// every public place.

import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { INDEX_SLUG } from '../src/lib/model.mjs';
import { checkPages, countIssues } from './check.mjs';
import { compileSources, readCompiled, readSources, todayUtc, writeContent } from './compile.mjs';
import { loadRegistry } from './lib/names.mjs';
import { parsePolicy } from './lib/policy.mjs';
import { VaultError, readVault } from './lib/vault.mjs';
import { applySessions, countReasons, publishSessions, readSanitized, updateSources } from './publish-sessions.mjs';
import { buildRegistry, finalizeRegistry, reviewMarkdown } from './registry.mjs';
import { SanitizeError, formatCounts, sanitizeVault, writeSanitized } from './sanitize.mjs';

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

const git = (repo, args, options = {}) =>
	execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options }).trim();

const hasRef = (repo, ref) => {
	try {
		git(repo, ['rev-parse', '--verify', '--quiet', ref]);
		return true;
	} catch {
		return false;
	}
};

/**
 * Check that a repo can take a fresh local branch from main: it is clean, has
 * a main branch, and any earlier run's branch has been merged (or deleted),
 * so its work isn't thrown away.
 */
function checkRepo(repo, branch, label) {
	if (git(repo, ['status', '--porcelain']) !== '') throw new LocalError(`${label} has uncommitted changes`);
	if (!hasRef(repo, 'refs/heads/main')) throw new LocalError(`${label} has no main branch`);
	if (hasRef(repo, `refs/heads/${branch}`)) {
		try {
			git(repo, ['merge-base', '--is-ancestor', `refs/heads/${branch}`, 'refs/heads/main']);
		} catch {
			throw new LocalError(`${label}: ${branch} has commits that aren't on main; merge or delete it first`);
		}
	}
}

/** Commit everything on the current branch; returns true if anything changed. */
function commitAll(repo, message) {
	git(repo, ['add', '--all']);
	if (git(repo, ['status', '--porcelain']) === '') return false;
	git(repo, ['commit', '--quiet', '-m', message]);
	return true;
}

/**
 * Run the deterministic pipeline. Returns the counts that are printed, and
 * writes everything private to `out`.
 */
export async function syncLocal({ vault: vaultDir, content, state, out, today = todayUtc(), vaultSha = null }) {
	const sanitizedDir = path.join(out, 'sanitized');
	const writeJson = (name, value) => writeFile(path.join(out, name), `${JSON.stringify(value, null, 2)}\n`);

	// 1. Sanitize.
	const vault = await readVault(vaultDir);
	const sanitized = sanitizeVault(vault);
	await writeSanitized(sanitizedDir, sanitized.notes);

	// 3. Registry and deterministic session pages, from the sanitized view.
	const notes = await readSanitized(sanitizedDir);
	const policyNote = notes.find((n) => n.data.kind === 'policy');
	const built = buildRegistry({ notes, policy: policyNote ? parsePolicy(policyNote.body) : null });
	const sessions = publishSessions(notes);
	const manifestFile = path.join(state, 'manifest.json');
	const manifest = JSON.parse(await readFile(manifestFile, 'utf8').catch(() => '{}'));
	const rawHashes = new Map(sanitized.notes.map((n) => [n.title, n.rawHash]));
	const changes = applySessions(manifest, sessions, { vaultSha: vaultSha ?? undefined, rawHashes });
	const publishedDir = path.join(state, 'sources', 'published');
	await mkdir(publishedDir, { recursive: true });
	const sourceChanges = await updateSources(publishedDir, changes);
	await writeFile(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);

	// 5. The raw vault again: finalize the registry, build the private lists.
	const done = finalizeRegistry({ registry: built, vault });
	await writeJson('registry.json', done.registry);
	await writeJson('candidates.json', built.candidates);
	await writeJson('hidden-names.json', { names: done.hidden });
	await writeJson('real-names.json', { names: done.realNames });
	await writeJson('vault-names.json', { names: done.vaultNames });
	await writeJson('vault-folders.json', { folders: done.vaultFolders });
	await writeJson('corpus.json', sanitized.corpus);
	await writeFile(path.join(out, 'review.md'), reviewMarkdown({ hidden: done.hidden, candidates: built.candidates, counts: done.counts }));

	// 6–7. Compile every published source, then check the compiled pages. A
	// page that fails is dropped (M4 adds reverting and held items).
	const registry = loadRegistry(done.registry);
	const previous = await readCompiled(content);
	const compiled = compileSources({ sources: await readSources(publishedDir), manifest, registry, previous, today });
	const results = checkPages({
		pages: compiled.pages,
		manifest,
		registry,
		vaultNames: done.vaultNames,
		vaultFolders: done.vaultFolders,
		mode: 'full',
	});
	const passing = compiled.pages.filter((p) => results.get(p.note).length === 0);
	const checkFailures = [...results].filter(([, issues]) => issues.length > 0).map(([note, issues]) => ({ note, issues }));
	if (previous.has(INDEX_SLUG) && !passing.some((p) => p.slug === INDEX_SLUG)) throw new LocalError('the landing page would be removed');
	const written = await writeContent(content, passing, previous);

	await writeJson('report.json', {
		sanitize: sanitized.counts,
		registry: { ...built.counts, ...done.counts },
		sessions: { pages: sessions.pages.length, skipped: sessions.skipped },
		compile: { failures: compiled.failures, stats: compiled.stats },
		check: { failures: checkFailures, counts: countIssues(results) },
	});
	return {
		sanitize: { notes: sanitized.notes.length, counts: sanitized.counts },
		registry: { names: done.counts.names, hidden: done.counts.hidden, candidates: built.candidates.length, realNames: done.counts.realNames },
		sessions: { pages: sessions.pages.length, skipped: sessions.skipped, ...sourceChanges, kept: changes.kept },
		compile: { pages: compiled.pages.length, held: compiled.failures.length, reverted: compiled.stats.reverted },
		check: { passed: passing.length, held: checkFailures.length, counts: countIssues(results) },
		content: written,
	};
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
	if (!values['no-git']) {
		vaultSha = git(paths.vault, ['rev-parse', 'HEAD']);
		vaultDirty = git(paths.vault, ['status', '--porcelain']) !== '';
		// Check both repos before switching either.
		checkRepo(paths.content, values.branch, 'content repo');
		checkRepo(paths.state, values.branch, 'state repo');
		for (const repo of [paths.content, paths.state]) git(repo, ['switch', '--quiet', '-C', values.branch, 'main']);
	}
	const result = await syncLocal({ vault: paths.vault, content: paths.content, state: paths.state, out, today: values.date ?? todayUtc(), vaultSha });

	const s = result.sessions;
	console.log(`sanitize: ${result.sanitize.notes} note(s); self-check passed; removed (${formatCounts(result.sanitize.counts)})`);
	console.log(`registry: ${result.registry.names} name(s), ${result.registry.hidden} hidden, ${result.registry.candidates} candidate(s), ${result.registry.realNames} real name(s)`);
	console.log(`sessions: ${s.pages} page(s), ${s.written} source(s) written, ${s.removed} removed, ${s.kept} left as ruled, ${s.skipped.length} skipped${s.skipped.length ? ` (${countReasons(s.skipped)})` : ''}`);
	console.log(`compile: ${result.compile.pages} page(s), ${result.compile.held} held, ${result.compile.reverted} kept at their last version`);
	const checkCounts = Object.entries(result.check.counts).map(([c, n]) => `${c}: ${n}`).join(', ');
	console.log(`check (full mode): ${result.check.passed} passed, ${result.check.held} held${checkCounts ? ` (${checkCounts})` : ''}`);
	console.log(`content: ${result.content.written} page(s) written, ${result.content.removed} removed`);
	if (vaultDirty) console.log('note: the vault has uncommitted changes; they were included');

	if (!values['no-git']) {
		const message = `sync-local: ${s.pages} session page(s)`;
		const contentChanged = commitAll(paths.content, message);
		const stateChanged = commitAll(paths.state, `${message}\n\nVault ${vaultSha}${vaultDirty ? ' (with uncommitted changes)' : ''}.`);
		console.log(`git: content ${contentChanged ? 'committed' : 'unchanged'}, state ${stateChanged ? 'committed' : 'unchanged'}, on ${values.branch}`);
		console.log(`review: git -C <repo> diff main..${values.branch}`);
	}
	console.log(`private outputs: ${out}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
