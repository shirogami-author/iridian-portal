// Git helpers for the sync (SPEC §5.12, §5.13). Every call runs `git -C
// <repo>` with output captured, never printed: commands and their output can
// name pages.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

/** The trailer that marks a commit as the sync's own. */
export const SYNC_TRAILER = 'Portal-Sync-Run';

/** The identity the sync commits as. */
const IDENTITY = ['-c', 'user.name=Iridian Portal sync', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com'];

/** A git failure. `code` is safe to print; git's own message is not. */
export class GitError extends Error {
	constructor(code) {
		super(code);
		this.code = code;
	}
}

export function git(repo, args, { allowFail = false } = {}) {
	try {
		return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).replace(/\n$/, '');
	} catch (err) {
		if (allowFail) return null;
		// The subcommand, skipping `-c key=value` and `-C dir` pairs.
		let i = 0;
		while (i < args.length && args[i].startsWith('-')) i += args[i] === '-c' || args[i] === '-C' ? 2 : 1;
		throw new GitError(`git-${args[i] ?? 'command'}`);
	}
}

export const hasRef = (repo, ref) => git(repo, ['rev-parse', '--verify', '--quiet', ref], { allowFail: true }) !== null;

export const head = (repo) => git(repo, ['rev-parse', 'HEAD']);

export const isRepo = (dir) => git(dir, ['rev-parse', '--git-dir'], { allowFail: true }) !== null;

/** True if the working tree has changes (tracked or untracked) under `paths`. */
export function dirty(repo, paths = []) {
	return git(repo, ['status', '--porcelain', '--', ...paths]) !== '';
}

/**
 * Commit changes on the current branch as the sync, with the run trailer
 * (and any `trailers`, as `[key, value]` pairs, after it).
 * With `paths`, only those paths are staged and committed. `asSync: false`
 * keeps the user's own git identity (local mode). Returns true if a commit
 * was made.
 */
export function commitAll(repo, message, { runId = null, paths = null, asSync = true, trailers = [] } = {}) {
	// A path that is neither on disk nor tracked (a content repo with no
	// `assets/` yet) would make `git add` fail, and there's nothing to add.
	const present = (paths ?? ['.']).filter((p) => existsSync(path.join(repo, p)) || git(repo, ['ls-files', '--', p]) !== '');
	if (present.length === 0) return false;
	git(repo, ['add', '--all', '--', ...present]);
	if (git(repo, ['diff', '--cached', '--quiet'], { allowFail: true }) !== null) return false;
	const lines = [...(runId ? [[SYNC_TRAILER, runId]] : []), ...trailers].map(([key, value]) => `${key}: ${value}`);
	const body = lines.length > 0 ? `${message}\n\n${lines.join('\n')}` : message;
	git(repo, [...(asSync ? IDENTITY : []), 'commit', '--quiet', '--no-verify', '-m', body]);
	return true;
}

/** Push HEAD to `branch` on origin. Never forces. Returns true on success. */
export function push(repo, branch = 'main') {
	return git(repo, ['push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`], { allowFail: true }) !== null;
}

/** True if `ancestor` is an ancestor of (or equal to) HEAD. */
export function isAncestor(repo, ancestor) {
	if (!ancestor || !/^[0-9a-f]{40}$/.test(ancestor)) return false;
	return git(repo, ['merge-base', '--is-ancestor', ancestor, 'HEAD'], { allowFail: true }) !== null;
}

/** The `docs/` Markdown files at a commit, as slugs. */
export function slugsAt(repo, sha) {
	const out = git(repo, ['ls-tree', '-r', '--name-only', sha, '--', 'docs']);
	return new Set(out.split('\n').filter((f) => f.endsWith('.md')).map((f) => f.slice('docs/'.length, -'.md'.length)));
}

/**
 * True if the newest commit in `since..HEAD` that deleted `file` carries the
 * sync trailer. Merge commits are split (`-m`), and a merge's own entry is
 * newer than the commit that made the deletion, so ordinary (one-parent)
 * commits are read first; a merge counts only when no ordinary commit
 * deleted the file. Only the newest deletion counts: a page the sync
 * removed, re-created, and the DM then deleted is the DM's.
 */
export function deletedBySync(repo, since, file) {
	const out = git(repo, ['log', '-m', '--diff-filter=D', `--format=%x1e%P%x1f%(trailers:key=${SYNC_TRAILER},valueonly,separator=%x2c)`, `${since}..HEAD`, '--', file]);
	const entries = out
		.split('\x1e')
		.slice(1)
		.map((record) => {
			const [parents = '', trailer = ''] = record.split('\x1f');
			return { merge: parents.trim().split(/\s+/).length > 1, sync: trailer.trim() !== '' };
		});
	const newest = entries.find((e) => !e.merge) ?? entries[0];
	return Boolean(newest?.sync);
}

/** The `docs/` pages at a ref: Map(slug → text). */
export function pagesAt(repo, ref) {
	const pages = new Map();
	for (const slug of slugsAt(repo, ref)) pages.set(slug, git(repo, ['show', `${ref}:docs/${slug}.md`]) + '\n');
	return pages;
}

/** The tree hash of a ref, or null if the ref doesn't exist. */
export const treeOf = (repo, ref) => git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{tree}`], { allowFail: true });

/**
 * Force-push HEAD to a rolling branch on origin (PR mode's `sync/pending`,
 * SPEC §5.12). Only ever used for that branch, never for main.
 */
export function forcePushBranch(repo, branch) {
	if (branch === 'main' || !/^sync\/[\w.-]+$/.test(branch)) throw new GitError('git-bad-branch');
	return git(repo, ['push', '--quiet', '--force', 'origin', `HEAD:refs/heads/${branch}`], { allowFail: true }) !== null;
}

/** Delete a rolling branch on origin. Returns true on success. */
export function deleteRemoteBranch(repo, branch) {
	if (branch === 'main' || !/^sync\/[\w.-]+$/.test(branch)) throw new GitError('git-bad-branch');
	return git(repo, ['push', '--quiet', 'origin', '--delete', branch], { allowFail: true }) !== null;
}
