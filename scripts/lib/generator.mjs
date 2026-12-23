// The generator (SPEC §5.8): Claude, in batches of 1–3 related queue items,
// writing page sources from the sanitized view. Also the deterministic
// handout publisher (SPEC §5.11), which needs no Claude.
//
// Each batch gets its own scratch folder under the private work folder:
//
//   scratch-gen-<n>/
//     batch.md          the items, why they were queued, their rulings, and
//                       where to read (written by the orchestrator)
//     registry.json     the known-names registry (names and structural titles)
//     previous/         the generator's own last source for each item
//     check/            inputs for scripts/generator-check.mjs: every
//                       published source, a reduced manifest, the
//                       sanitized view's names, the party rules
//                       (`party.json`, note → campaign), and the rulings
//                       that hide pages (`access.json`, note → access;
//                       never a word)
//     out/              the only folder Claude may write: one `<Note>.md`
//                       source per published item, and decisions.json
//
// Claude runs from the portal checkout with `/sync-portal <scratch>`, in
// `dontAsk` permission mode: it may read the portal checkout, the sanitized
// view, and its scratch folder; write only `out/`; and run only
// `node scripts/generator-check.mjs`. Everything else is denied. It never
// sees the work folder itself, the state repo, or the raw vault (deleted in
// CI; denied in local mode).
//
// Nothing here prints. Results name vault notes.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readlinkSync } from 'node:fs';
import { mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatPage, parsePage } from '../../src/lib/frontmatter.mjs';
import { newToken } from '../../src/lib/hidden.mjs';
import { HIDDEN_FOLDER, INDEX_SLUG, PARTY_CATEGORIES, SOURCE_FIELDS, expectedSlug, isHiddenSlug } from '../../src/lib/model.mjs';
import { ClaudeError, runClaude, tokensUsed } from './claude.mjs';
import { HOME } from './vault.mjs';

export const portalRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Settings every Claude session of the sync loads (SPEC §4.4). */
export const SYNC_SETTINGS = path.join('.claude', 'sync-settings.json');
/** The one command the generator may run. */
export const CHECK_COMMAND = 'node scripts/generator-check.mjs';
/** Turns per batch, and the per-call time limit. */
export const MAX_TURNS = 80;
export const CALL_MINUTES = 20;
/** A batch whose notes failed this many times is held for the DM. */
export const MAX_ATTEMPTS = 3;

const DECISIONS = new Set(['publish', 'exclude', 'hold']);
const MAX_SOURCE = 200_000;
const MAX_TEXT = 2_000;

/**
 * The slug a source should publish at, or null if its frontmatter can't say.
 *
 * A hidden page's is `hidden/<token>` (docs/specs/hidden-records.md): the one
 * its manifest entry has, so a retitle doesn't move it, or else a new random
 * one. So the caller must record what this returns: asked again without that
 * entry, it makes another.
 */
export function slugFor(note, text, entry) {
	if (note === HOME || entry?.slug === INDEX_SLUG) return INDEX_SLUG;
	try {
		const { access, ...data } = parsePage(text).data;
		const listed = expectedSlug(data);
		if (access === undefined || listed === null) return listed;
		return isHiddenSlug(entry?.slug) ? entry.slug : `${HIDDEN_FOLDER}/${newToken()}`;
	} catch {
		return null;
	}
}

/**
 * A page source with the DM's `unlisted` or `sealed` ruling applied
 * (docs/specs/hidden-records.md). The ruling is the field's only source: a
 * page no ruling names loses `access`, whoever wrote it. A source whose
 * frontmatter doesn't parse comes back unchanged.
 *
 * @param {string} text
 * @param {string | undefined} access  `unlisted`, `sealed`, or none
 */
export function accessSource(text, access) {
	let page;
	try {
		page = parsePage(text);
	} catch {
		return text;
	}
	const { data, body } = page;
	if (!data || data.access === access) return text;
	const { access: _, ...next } = data;
	return formatPage(access === undefined ? next : { ...next, access }, body, SOURCE_FIELDS);
}

/**
 * True when a source sets an `access` the rulings don't, which `accessSource`
 * will change: the checks a writer sees warn about it (`access:unruled`).
 */
export function accessUnruled(text, access) {
	try {
		const { data } = parsePage(text);
		return data.access !== undefined && data.access !== access;
	} catch {
		return false;
	}
}

/**
 * A page source with the Policy's party rules applied (SPEC §5.1): a note on
 * a campaign's party is a `hero` page (or keeps `party`, for the party's own
 * note) with that `campaign`; a hero or party page whose note isn't on any
 * party loses `campaign`, so the schema check holds it. Other pages, and
 * sources whose frontmatter doesn't parse, come back unchanged.
 *
 * @param {string} text
 * @param {string | undefined} campaign  the note's campaign, if it's on a party
 */
export function partySource(text, campaign) {
	let page;
	try {
		page = parsePage(text);
	} catch {
		return text;
	}
	const { data, body } = page;
	if (!data || data.category === undefined || data.category === 'session') return text;
	const next = { ...data };
	if (campaign) {
		if (!PARTY_CATEGORIES.has(next.category)) next.category = 'hero';
		next.campaign = campaign;
	} else if (PARTY_CATEGORIES.has(next.category)) delete next.campaign;
	else return text;
	if (next.category === data.category && next.campaign === data.campaign) return text;
	return formatPage(next, body, SOURCE_FIELDS);
}

/**
 * A handout's page source (SPEC §5.11): its title, the `handout` category,
 * and its text verbatim. The sanitizer has already cut the text down to the
 * handout itself.
 */
export function handoutSource(note) {
	return formatPage({ title: note.title, category: 'handout' }, note.body, SOURCE_FIELDS);
}

/** A manifest with only what the checks need: no reasons, holds, or hashes. */
export function reducedManifest(manifest) {
	const out = {};
	for (const [note, entry] of Object.entries(manifest)) {
		out[note] = { status: entry.status, ...(entry.slug ? { slug: entry.slug } : {}), ...(entry.renamed_to ? { renamed_to: entry.renamed_to } : {}) };
	}
	return out;
}

const clip = (value, max = MAX_TEXT) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const fileName = (note) => `${note}.md`;

/**
 * Read and validate a batch's `out/` folder. Returns one result per batch
 * item: `{ note, decision, text?, reason, questions, question?, proposed_ruling? }`,
 * with `decision: 'none'` when Claude left the item undecided (it stays on
 * the queue).
 */
export async function readOutputs(outDir, batch) {
	let decisions = [];
	try {
		decisions = JSON.parse(await readFile(path.join(outDir, 'decisions.json'), 'utf8'));
	} catch {
		decisions = [];
	}
	if (!Array.isArray(decisions)) decisions = Array.isArray(decisions?.decisions) ? decisions.decisions : [];
	const byNote = new Map();
	for (const d of decisions) {
		if (d && typeof d.note === 'string' && !byNote.has(d.note)) byNote.set(d.note, d);
	}
	const results = [];
	for (const { note } of batch) {
		const d = byNote.get(note);
		if (!d || !DECISIONS.has(d.decision)) {
			results.push({ note, decision: 'none', reason: 'no decision', questions: [] });
			continue;
		}
		const questions = (Array.isArray(d.held) ? d.held : [])
			.filter((h) => h && typeof h.question === 'string' && h.question.trim())
			.slice(0, 10)
			.map((h) => ({ question: clip(h.question), proposed_ruling: clip(h.proposed_ruling, 500) || null }));
		const result = { note, decision: d.decision, reason: clip(d.reason, 500), questions };
		if (d.decision === 'publish') {
			const text = await readFile(path.join(outDir, fileName(note)), 'utf8').catch(() => null);
			if (typeof text !== 'string' || text.length === 0 || text.length > MAX_SOURCE) {
				results.push({ note, decision: 'none', reason: 'no source written', questions: [] });
				continue;
			}
			result.text = text.endsWith('\n') ? text : `${text}\n`;
		}
		if (d.decision === 'hold') {
			result.question = questions[0]?.question || clip(d.question) || 'The generator held this note without a question.';
			result.proposed_ruling = questions[0]?.proposed_ruling ?? (clip(d.proposed_ruling, 500) || null);
			result.questions = questions.slice(1);
		}
		results.push(result);
	}
	return results;
}

/**
 * A fingerprint of the portal checkout, to spot any change Claude made to
 * it: `git status`, plus a hash of the working tree's diff, so a further
 * edit to a file that was already modified shows too. (Git-ignored files,
 * such as node_modules/, aren't covered; writes there are denied anyway.)
 */
export function portalStatus(portal = portalRoot) {
	try {
		const run = (args) => execFileSync('git', ['-C', portal, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 });
		const status = run(['status', '--porcelain', '--untracked-files=all']);
		// No commit yet: the index and working tree are all there is.
		let diff;
		try {
			diff = run(['diff', 'HEAD', '--binary']);
		} catch {
			diff = run(['diff', '--binary']) + run(['diff', '--cached', '--binary']);
		}
		diff = createHash('sha256').update(diff).digest('hex');
		const untracked = run(['ls-files', '-z', '--others', '--exclude-standard']).split('\0').filter(Boolean);
		const hash = createHash('sha256');
		for (const file of untracked) {
			hash.update(`${file}\0`);
			const full = path.join(portal, file);
			if (lstatSync(full).isFile()) hash.update(readFileSync(full));
			else hash.update(`link:${readlinkSync(full)}`);
		}
		return `${status}\n${diff}\n${hash.digest('hex')}`;
	} catch {
		return null;
	}
}

/** The batch description Claude reads first. Names vault notes: private. */
function batchMarkdown({ batch, scratch, sanitizedDir, rulings, previous, links }) {
	const out = [
		'# Generator batch',
		'',
		`- Sanitized view: \`${sanitizedDir}\``,
		`- This batch's folder: \`${scratch}\``,
		`- Write sources and \`decisions.json\` to: \`${path.join(scratch, 'out')}\``,
		`- Registry: \`${path.join(scratch, 'registry.json')}\``,
		`- Check command: \`${CHECK_COMMAND}\``,
		'',
	];
	for (const item of batch) {
		out.push(`## ${item.note}`, '');
		out.push(`- Note: \`${path.join(sanitizedDir, fileName(item.note))}\` (kind: ${item.kind})`);
		out.push(`- Queued because: ${item.reasons.join(', ')}`);
		out.push(`- Output file: \`${path.join(scratch, 'out', fileName(item.note))}\``);
		if (previous.has(item.note)) out.push(`- Your previous source: \`${path.join(scratch, 'previous', fileName(item.note))}\``);
		const cited = (links.get(item.note) ?? []).map((t) => `\`${path.join(sanitizedDir, fileName(t))}\``);
		if (cited.length > 0) out.push(`- Notes it links to (read for evidence, especially sessions): ${cited.join(', ')}`);
		const lines = rulings.get(item.note) ?? [];
		out.push('- Portal Policy rulings for this note:', ...(lines.length ? lines.map((l) => `  ${l}`) : ['  (none)']));
		out.push('');
	}
	return out.join('\n');
}

/**
 * The Claude generator.
 *
 * @param {object} o
 * @param {string} o.work  the private work folder (scratch folders go inside it)
 * @param {string} o.sanitizedDir  the sanitized view (granted to Claude)
 * @param {() => object} o.context  current run data: `{ published, pending,
 *   manifest, registry, sanitizedNames, rulings: Map, links: Map, party, access }`
 * @param {string} [o.model]
 * @param {string[]} [o.deny]  extra paths Claude may not read (the raw vault in local mode)
 * @param {string} [o.bin]  the CLI (tests pass a fake)
 */
export function claudeGenerator({ work, sanitizedDir, context, model = 'sonnet', deny = [], bin = 'claude', portal = portalRoot, maxTurns = MAX_TURNS, callMinutes = CALL_MINUTES }) {
	let count = 0;
	return {
		name: 'claude',
		accepts: () => true,
		async generate(batch, { deadline = Infinity, now = () => Date.now() } = {}) {
			count += 1;
			const ctx = context();
			const scratch = path.join(await realpath(work), `scratch-gen-${count}`);
			const sanitized = await realpath(sanitizedDir);
			await rm(scratch, { recursive: true, force: true });
			for (const dir of ['out', 'previous', 'check/published']) await mkdir(path.join(scratch, dir), { recursive: true });
			const previous = new Map();
			for (const { note } of batch) {
				const text = ctx.pending[note]?.text ?? ctx.published[note];
				if (typeof text === 'string') {
					// Without `access`: the tooling sets it, and a writer never does.
					const own = accessSource(text, undefined);
					previous.set(note, own);
					await writeFile(path.join(scratch, 'previous', fileName(note)), own);
				}
			}
			for (const [note, text] of Object.entries(ctx.published)) await writeFile(path.join(scratch, 'check', 'published', fileName(note)), text);
			await writeFile(path.join(scratch, 'check', 'manifest.json'), `${JSON.stringify(reducedManifest(ctx.manifest), null, 2)}\n`);
			await writeFile(path.join(scratch, 'check', 'vault-names.json'), `${JSON.stringify({ names: ctx.sanitizedNames }, null, 2)}\n`);
			await writeFile(path.join(scratch, 'check', 'party.json'), `${JSON.stringify(ctx.party ?? {}, null, 2)}\n`);
			await writeFile(path.join(scratch, 'check', 'access.json'), `${JSON.stringify(ctx.access ?? {}, null, 2)}\n`);
			await writeFile(path.join(scratch, 'registry.json'), `${JSON.stringify(ctx.registry, null, 2)}\n`);
			await writeFile(path.join(scratch, 'batch.md'), batchMarkdown({ batch, scratch, sanitizedDir: sanitized, rulings: ctx.rulings, previous, links: ctx.links }));

			const denyPaths = await Promise.all(deny.map((p) => realpath(p).catch(() => path.resolve(p))));
			const args = [
				'--model', model,
				'--permission-mode', 'dontAsk',
				'--settings', path.join(portal, SYNC_SETTINGS),
				'--tools', 'Read,Glob,Grep,Write,Edit,Bash',
				'--add-dir', sanitized, scratch,
				'--allowedTools', `Write(/${scratch}/out/**)`, `Edit(/${scratch}/out/**)`, `Bash(${CHECK_COMMAND})`,
				...(denyPaths.length ? ['--disallowedTools', ...denyPaths.flatMap((p) => [`Read(/${p}/**)`, `Grep(/${p}/**)`, `Glob(/${p}/**)`])] : []),
				// Last, and not variadic, so the prompt isn't read as a directory.
				'--max-turns', String(maxTurns),
			];
			const before = portalStatus(portal);
			// The guard below needs a git checkout to compare; without one, fail closed.
			if (before === null) throw new ClaudeError('portal-not-a-checkout');
			const timeoutMs = Math.max(60_000, Math.min(callMinutes * 60_000, deadline - now()));
			let result;
			try {
				result = await runClaude({ prompt: `/sync-portal ${scratch}`, cwd: portal, scratch, name: 'claude', args, role: 'generator', timeoutMs, bin, env: { PORTAL_GENERATOR_SCRATCH: scratch } });
			} finally {
				// Claude may write nowhere but out/. A change to the portal
				// checkout could alter the checks that run next, so it stops the run.
				const after = portalStatus(portal);
				if (after === null || after !== before) throw new ClaudeError('portal-modified');
			}
			const results = await readOutputs(path.join(scratch, 'out'), batch);
			const usage = result.usage ?? {};
			return {
				results,
				usage: { tokens: tokensUsed(result), cacheRead: usage.cache_read_input_tokens ?? 0, output: usage.output_tokens ?? 0, turns: result.num_turns ?? 0, costUsd: result.total_cost_usd ?? 0 },
			};
		},
	};
}

/**
 * Wrap a generator so handout items are published deterministically
 * (SPEC §5.11) and never reach Claude. `sourceOf(title)` returns the
 * handout's page source (`handoutSource`), or null.
 */
export function withHandouts(inner, sourceOf) {
	return {
		name: inner.name,
		accepts: (item) => item.kind === 'handout' || inner.accepts(item),
		async generate(batch, options) {
			const handouts = batch.filter((i) => i.kind === 'handout');
			const rest = batch.filter((i) => i.kind !== 'handout');
			const results = handouts.map((item) => {
				const text = sourceOf(item.note);
				return text ? { note: item.note, decision: 'publish', text, reason: 'handout, published verbatim', questions: [] } : { note: item.note, decision: 'none', reason: 'handout missing', questions: [] };
			});
			// Handouts cost nothing, and don't count toward the per-item estimate.
			if (rest.length === 0) return { results, usage: { tokens: 0, items: 0 } };
			const out = await inner.generate(rest, options);
			return { ...out, results: [...results, ...out.results], usage: { ...out.usage, items: rest.length } };
		},
	};
}

/** List a folder's Markdown files as note titles (for tests and the check wrapper). */
export async function notesIn(dir) {
	return (await readdir(dir).catch(() => [])).filter((f) => f.endsWith('.md') && !f.startsWith('.')).map((f) => f.slice(0, -3));
}

