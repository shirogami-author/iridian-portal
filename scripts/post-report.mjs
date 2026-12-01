#!/usr/bin/env node
// Post the sync report (SPEC §5.11, step 11) as comments on the pinned
// "Portal sync report" issue in the private vault repo, creating and pinning
// the issue if it doesn't exist.
//
//   node scripts/post-report.mjs --work <dir> --repo <owner/vault> --reserve
//   node scripts/post-report.mjs --work <dir> --repo <owner/vault> [--wait-deploy]
//
// `--reserve` runs before step 10, once the gate has opened: it posts a
// placeholder comment and writes its id and URL to
// `<work>/report-comment.json`. The sync puts that URL in its content commit
// (a `Portal-Sync-Report` trailer), so the PR can link straight to the run's
// report (SPEC §5.12).
//
// Without it, the script reads `<work>/report.md`, or, if a phase failed
// before writing it, `<work>/error.json`, and posts it: into the reserved
// comment if there is one (further parts as new comments). Posts nothing
// when neither exists and nothing was reserved (the gate closed).
// With `--wait-deploy`, and if the run pushed content, it first waits up to
// 10 minutes for the portal deploy that push started and adds its result;
// a green dispatch only means the deploy was queued.
//
// Needs GITHUB_TOKEN with `issues: write` on the vault repo. Prints counts
// and the issue number only.

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { REPORT_COMMENT_FILE, REPORT_TITLE, splitReport } from './lib/report.mjs';

const API = 'https://api.github.com';
const PORTAL = 'shirogami-author/iridian-portal';
const DEPLOY_WAIT_MS = 10 * 60_000;
const POLL_MS = 20_000;

async function api(method, url, body) {
	const res = await fetch(url.startsWith('http') ? url : `${API}${url}`, {
		method,
		headers: {
			accept: 'application/vnd.github+json',
			authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
			'x-github-api-version': '2022-11-28',
			'user-agent': 'iridian-portal-sync',
			...(body ? { 'content-type': 'application/json' } : {}),
		},
		body: body ? JSON.stringify(body) : undefined,
	});
	if (!res.ok) throw Object.assign(new Error('api'), { code: `api-${method.toLowerCase()}-${res.status}` });
	return res.status === 204 ? null : res.json();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The first portal deploy created at or after `since` (the one the content
 * push started), once it finishes. Null if none finished in time.
 */
export async function waitForDeploy(since, { wait = DEPLOY_WAIT_MS, poll = POLL_MS } = {}) {
	const deadline = Date.now() + wait;
	for (;;) {
		const runs = await api('GET', `/repos/${PORTAL}/actions/workflows/deploy.yml/runs?per_page=20&event=workflow_dispatch&created=${encodeURIComponent(`>=${since}`)}`);
		// A newer dispatch can replace a pending deploy, which then ends
		// cancelled; the one after it carries the content.
		const sorted = (runs.workflow_runs ?? []).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
		const first = sorted.find((r) => !(r.status === 'completed' && r.conclusion === 'cancelled'));
		if (first?.status === 'completed') return first;
		if (Date.now() >= deadline) return first ? null : (sorted.at(-1) ?? null);
		await sleep(poll);
	}
}

async function reportIssue(repo) {
	for (let page = 1; page <= 10; page += 1) {
		const issues = await api('GET', `/repos/${repo}/issues?state=open&per_page=100&page=${page}`);
		const found = issues.find((i) => !i.pull_request && i.title === REPORT_TITLE);
		if (found) return found;
		if (issues.length < 100) break;
	}
	const created = await api('POST', `/repos/${repo}/issues`, {
		title: REPORT_TITLE,
		body: 'The nightly portal sync comments here after every run that did anything (SPEC §5.11). Private: comments name vault notes.',
	});
	try {
		await api('POST', '/graphql', { query: 'mutation($id: ID!) { pinIssue(input: { issueId: $id }) { issue { number } } }', variables: { id: created.node_id } });
	} catch {
		console.log('report: created the issue, but could not pin it; pin it by hand');
	}
	return created;
}

async function main() {
	process.on('unhandledRejection', (err) => {
		console.error(`post-report: FAIL (${err?.code ?? err?.name ?? 'unknown'})`);
		process.exit(1);
	});
	const { values } = parseArgs({ options: { work: { type: 'string' }, repo: { type: 'string' }, 'wait-deploy': { type: 'boolean', default: false }, reserve: { type: 'boolean', default: false } } });
	if (!values.work || !values.repo || !process.env.GITHUB_TOKEN) {
		console.error('usage: GITHUB_TOKEN=… post-report.mjs --work <dir> --repo <owner/name> [--reserve | --wait-deploy]');
		process.exit(1);
	}
	const read = (name) => readFile(path.join(values.work, name), 'utf8').catch(() => null);
	const run = JSON.parse((await read('run.json')) ?? '{}');
	if (values.reserve) {
		const issue = await reportIssue(values.repo);
		const comment = await api('POST', `/repos/${values.repo}/issues/${issue.number}/comments`, {
			body: `## Portal sync, ${run.date ?? 'running'}\n\nRun ${run.url ? `[${run.id}](${run.url})` : (run.id ?? '')} is still running. Its report replaces this comment when it finishes.`,
		});
		await writeFile(path.join(values.work, REPORT_COMMENT_FILE), `${JSON.stringify({ id: comment.id, url: comment.html_url })}\n`);
		console.log(`report: reserved a comment on issue #${issue.number}`);
		return;
	}
	const reserved = JSON.parse((await read(REPORT_COMMENT_FILE)) ?? 'null');
	let report = await read('report.md');
	if (!report) {
		const error = JSON.parse((await read('error.json')) ?? 'null');
		if (error) {
			report = `## Portal sync failed\n\nThe \`${error.phase}\` phase failed with \`${error.code}\`.${run.url ? ` See [the run](${run.url}).` : ''} Nothing after that phase ran. Pending sources already pushed are kept.\n`;
		} else if (reserved) {
			report = `## Portal sync stopped\n\nThe run stopped before it wrote a report.${run.url ? ` See [the run](${run.url}).` : ''}\n`;
		} else {
			console.log('report: nothing to post');
			return;
		}
	}
	if (values['wait-deploy']) {
		if (run.pushed?.content && run.pushedAt) {
			// The report is posted even if the deploy can't be looked up.
			try {
				const deploy = await waitForDeploy(run.pushedAt);
				report += deploy ? `\n- Portal deploy: **${deploy.conclusion}** ([run](${deploy.html_url})).\n` : '\n- Portal deploy: not finished after 10 minutes; check the portal repo’s Actions tab.\n';
				console.log(`deploy: ${deploy ? deploy.conclusion : 'not finished in time'}`);
			} catch (err) {
				report += `\n- Portal deploy: couldn’t be looked up (\`${err?.code ?? 'unknown'}\`); check the portal repo’s Actions tab.\n`;
				console.log(`deploy: lookup failed (${err?.code ?? 'unknown'})`);
			}
		}
	}
	const issue = await reportIssue(values.repo);
	const parts = splitReport(report);
	let rest = parts;
	if (reserved?.id) {
		try {
			await api('PATCH', `/repos/${values.repo}/issues/comments/${reserved.id}`, { body: parts[0] });
			rest = parts.slice(1);
		} catch (err) {
			// The placeholder was deleted, say: post the whole report afresh.
			console.log(`report: could not fill the reserved comment (${err?.code ?? 'unknown'}); posting it new`);
		}
	}
	for (const part of rest) await api('POST', `/repos/${values.repo}/issues/${issue.number}/comments`, { body: part });
	console.log(`report: posted ${parts.length} comment(s) to issue #${issue.number}${rest.length < parts.length ? ', the first into the reserved one' : ''}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
