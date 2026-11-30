// Running the Claude Code CLI headless (SPEC §4.4), and the stub generator
// and auditor. The stub generator stands in for Claude in tests; the stub
// auditor stands in until M6, while the DM's PR review is the audit.
//
// Claude's JSON output and stderr go to files in a scratch folder, never to
// stdout. Callers print counts only.

import { spawn } from 'node:child_process';
import { mkdir, open, readFile } from 'node:fs/promises';
import path from 'node:path';

/** The CLI reported that the subscription's usage limit was reached. */
export class UsageLimitError extends Error {
	constructor(role) {
		super('usage-limit');
		this.code = 'usage-limit';
		this.role = role;
	}
}

/**
 * A CLI failure. `code` is safe to print. `tokens` is what the failed call
 * used, when the CLI reported it (null when it didn't: killed, or no JSON).
 */
export class ClaudeError extends Error {
	constructor(code, tokens = null) {
		super(code);
		this.code = code;
		this.tokens = tokens;
	}
}

const USAGE_LIMIT = /usage limit|rate limit|limit reached|too many requests/i;

/**
 * True if a failed CLI call reports a usage limit. Only the structured
 * fields and stderr count, never the model's own reply text, and only when
 * the call failed.
 */
export function isUsageLimit(result, stderr = '', exitCode = 0) {
	const failed = Boolean(result?.is_error) || (exitCode !== 0 && exitCode !== null);
	if (!failed) return false;
	if (result?.api_error_status === 429) return true;
	if (USAGE_LIMIT.test(String(result?.subtype ?? ''))) return true;
	if (USAGE_LIMIT.test(stderr)) return true;
	// The CLI reports a subscription limit as an error result whose text
	// starts with the limit message.
	return Boolean(result?.is_error) && /^\s*Claude AI usage limit reached/i.test(String(result?.result ?? ''));
}

/** Tokens a result used: input, output, and cache creation (cache reads are cheap). */
export function tokensUsed(result) {
	const u = result?.usage ?? {};
	return (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
}

/**
 * Run `claude -p` once. Returns the parsed JSON result. Output goes to
 * `<scratch>/<name>.json` and `<scratch>/<name>.stderr`.
 *
 * The environment drops ANTHROPIC_API_KEY, so the CLI authenticates with
 * CLAUDE_CODE_OAUTH_TOKEN (the subscription), and turns off the updater.
 */
export async function runClaude({ prompt, cwd, scratch, name, args = [], role = 'generator', timeoutMs = 15 * 60_000, bin = 'claude', env: extraEnv = {} }) {
	await mkdir(scratch, { recursive: true });
	const outFile = path.join(scratch, `${name}.json`);
	const errFile = path.join(scratch, `${name}.stderr`);
	const out = await open(outFile, 'w');
	const err = await open(errFile, 'w');
	const env = { ...process.env, ...extraEnv, DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1' };
	delete env.ANTHROPIC_API_KEY;
	const full = ['-p', '--output-format', 'json', '--setting-sources', 'project', '--strict-mcp-config', '--no-session-persistence', ...args, prompt];
	const code = await new Promise((resolve) => {
		const child = spawn(bin, full, { cwd, env, stdio: ['ignore', out.fd, err.fd] });
		let kill;
		const timer = setTimeout(() => {
			child.kill('SIGTERM');
			kill = setTimeout(() => child.kill('SIGKILL'), 10_000);
		}, timeoutMs);
		child.on('error', () => resolve('spawn'));
		child.on('exit', (status) => {
			clearTimeout(timer);
			clearTimeout(kill);
			resolve(status ?? 'killed');
		});
	});
	await out.close();
	await err.close();
	const stderr = await readFile(errFile, 'utf8').catch(() => '');
	let result = null;
	try {
		result = JSON.parse(await readFile(outFile, 'utf8'));
	} catch {
		result = null;
	}
	if (isUsageLimit(result, stderr, code === 'spawn' ? 0 : code)) throw new UsageLimitError(role);
	if (code === 'spawn') throw new ClaudeError('claude-not-found');
	if (!result) throw new ClaudeError(`claude-no-json (exit ${code})`);
	if (result.is_error || code !== 0) throw new ClaudeError(`claude-error (${String(result.subtype ?? 'unknown').replace(/[^\w-]/g, '')})`, tokensUsed(result));
	return result;
}

/**
 * The CLI auth spike (SPEC §6 M4): a no-op call with no tools, from the
 * portal checkout, with only this repo's settings. Returns counts only.
 */
export async function authSpike({ cwd, scratch, model = 'sonnet', bin }) {
	const result = await runClaude({
		prompt: 'Reply with exactly the word OK and nothing else.',
		cwd,
		scratch,
		name: 'auth-spike',
		args: ['--model', model, '--tools', '', '--max-turns', '1'],
		bin,
		timeoutMs: 5 * 60_000,
	});
	return { ok: String(result.result ?? '').trim() === 'OK', tokens: tokensUsed(result), turns: result.num_turns ?? null };
}

// ---------------------------------------------------------------------------
// Stubs (M4). They exercise the queue, budget, carry-over, and resumability
// framework without Claude, and never write new content.

/** Tokens the stubs charge per item, so budgets can be exercised. */
export const STUB_COST = 1000;

/**
 * The stub generator. It accepts only notes that already have a published
 * source, and "regenerates" each one as that same source. Everything else
 * waits on the queue for the real generator (M5).
 *
 * `simulate: 'usage-limit-generator'` makes its first call hit the usage
 * limit.
 */
export function stubGenerator({ published, simulate = 'none', cost = STUB_COST }) {
	return {
		name: 'stub',
		accepts: (item) => typeof published[item.note] === 'string',
		async generate(batch) {
			if (simulate === 'usage-limit-generator') throw new UsageLimitError('generator');
			return {
				results: batch.map((item) => ({ note: item.note, decision: 'publish', text: published[item.note], reason: 'stub: previous source' })),
				usage: { tokens: cost * batch.length },
			};
		},
	};
}

/**
 * The stub auditor: passes everything. `simulate: 'usage-limit-auditor'`
 * makes its first call hit the usage limit.
 */
export function stubAuditor({ simulate = 'none', cost = STUB_COST } = {}) {
	return {
		name: 'stub',
		async audit(batch) {
			if (simulate === 'usage-limit-auditor') throw new UsageLimitError('auditor');
			return { verdicts: batch.map((item) => ({ note: item.note, verdict: 'pass', findings: [] })), usage: { tokens: cost * batch.length } };
		},
	};
}

/** Values of the `simulate` input. */
export const SIMULATE = ['none', 'usage-limit-generator', 'usage-limit-auditor'];
