// Git helpers for the sync (SPEC §5.12, §5.13). Every call runs `git -C
// <repo>` with output captured, never printed: commands and their output can
// name pages.

import { execFileSync } from 'node:child_process';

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
		throw new GitError(`git-${args.find((a) => !a.startsWith('-')) ?? 'command'}`);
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
 * Commit changes on the current branch as the sync, with the run trailer.
 * With `paths`, only those paths are staged and committed. `asSync: false`
 * keeps the user's own git identity (local mode). Returns true if a commit
 * was made.
 */
export function commitAll(repo, message, { runId = null, paths = null, asSync = true } = {}) {
	git(repo, ['add', '--all', '--', ...(paths ?? ['.'])]);
	if (git(repo, ['diff', '--cached', '--quiet'], { allowFail: true }) !== null) return false;
	const body = runId ? `${message}\n\n${SYNC_TRAILER}: ${runId}` : message;
	git(repo, [...(asSync ? IDENTITY : []), 'commit', '--quiet', '--no-verify', '-m', body]);
	return true;
}

/** Push HEAD to `branch` on origin. Never forces. Returns true on success. */
export function push(repo, branch = 'main') {
	return git(repo, ['push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`], { allowFail: true }) !== null;
}

/**
 * Who deleted a file most recently on the current branch: `'sync'` if the
 * commit carries the sync trailer, `'other'` if it doesn't, or null if the
 * file was never deleted (it never existed on this branch).
 */
export function deletedBy(repo, file) {
	const out = git(repo, ['log', '-1', '--diff-filter=D', `--format=%H%x1f%(trailers:key=${SYNC_TRAILER},valueonly,separator=%x2c)`, 'HEAD', '--', file]);
	if (!out.trim()) return null;
	const [, trailer = ''] = out.split('\x1f');
	return trailer.trim() ? 'sync' : 'other';
}
