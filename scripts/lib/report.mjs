// The sync report (SPEC §5.11): a Markdown comment on the private vault
// repo's pinned "Portal sync report" issue. It names pages and vault notes,
// which is fine because the issue is private. It is never printed to a log.

import { INDEX_SLUG } from '../../src/lib/model.mjs';
import { hiddenLine } from './hidden-pages.mjs';
import { hygieneMarkdown } from './hygiene.mjs';

export const SITE_URL = 'https://shirogami-author.github.io/iridian-portal';
export const REPORT_TITLE = 'Portal sync report';
export const CONTENT_PULLS = 'https://github.com/shirogami-author/iridian-portal-content/pulls';
/** The reserved report comment, in the work folder: `{ id, url }` (scripts/post-report.mjs --reserve). */
export const REPORT_COMMENT_FILE = 'report-comment.json';
/** The content commit's trailer that links the PR to the run's report comment (SPEC §5.12). */
export const REPORT_TRAILER = 'Portal-Sync-Report';
const REPORT_COMMENT_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+#issuecomment-\d+$/;

/** The reserved comment's URL from `report-comment.json`'s text, or null if it isn't one. */
export function reportCommentUrl(text) {
	try {
		const url = JSON.parse(text ?? 'null')?.url;
		return typeof url === 'string' && REPORT_COMMENT_URL.test(url) ? url : null;
	} catch {
		return null;
	}
}
/** Hygiene notes shown in a report; the full list is in local mode's private output. */
export const HYGIENE_LIMIT = 150;
/** GitHub's comment limit is 65,536 characters; stay well under it. */
export const COMMENT_LIMIT = 60_000;
/** Warn this many days before `tokens_expire_on`. */
export const EXPIRY_WARNING_DAYS = 30;

export const pageUrl = (slug) => (slug === INDEX_SLUG ? `${SITE_URL}/` : `${SITE_URL}/${slug}/`);

/** Days from `today` to `date` (both YYYY-MM-DD), or null. */
export function daysUntil(date, today) {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date ?? '')) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return null;
	return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

/** The token-expiry warning line, or null. */
export function expiryWarning(tokensExpireOn, today) {
	const days = daysUntil(tokensExpireOn, today);
	if (tokensExpireOn && days === null) return '`tokens_expire_on` is not a YYYY-MM-DD date.';
	if (days === null || days > EXPIRY_WARNING_DAYS) return null;
	if (days < 0) return `Tokens expired on ${tokensExpireOn} (${-days} day(s) ago). Rotate them (SPEC §7).`;
	return `Tokens expire on ${tokensExpireOn}, in ${days} day(s). Rotate them (SPEC §7).`;
}

/**
 * Mark the held items whose note is still queued for a Policy change
 * (`awaitingPolicy`). They haven't been asked again since the change, so a
 * ruling may already answer them. Returns copies; the stored items are untouched.
 */
export function markAwaitingPolicy(held, queue) {
	return (held ?? []).map((h) => (queue?.[h.note]?.reasons?.includes('policy') ? { ...h, awaitingPolicy: true } : h));
}

const esc = (text) => String(text).replace(/\s*[|\r\n]+\s*/g, ' ').replace(/([\\`*_[\]<>])/g, '\\$1');
const list = (items, render, empty = 'None.') => (items.length === 0 ? [empty] : items.map(render));
const codes = (issues) => [...new Set(issues.map((i) => i.code))].join(', ');

/**
 * What to do about each hidden-page warning. `hiddenRulings` in
 * ./hidden-pages.mjs gives most of the codes, and finish in ../sync.mjs gives
 * `access:changed` and `access:listed-again`. They say which note, never the word.
 */
const HIDDEN_ADVICE = {
	'access:form': "a ruling seems to be about hiding this page, but it isn't in a form the sync reads, so it does nothing. Give each its own line: “unlisted”, “sealed”, or “word” and then the phrase, with nothing after it. If it's an ordinary ruling, the writer isn't shown it either, in case it holds a word of power: say it again without “word”, “password”, or “phrase”.",
	'words:repeated': "a ruling on this note repeats a word of power, so the writer isn't shown it, and it does nothing. Say it again without the word.",
	'access:changed': 'its ruling changed while the run was under way. This run kept the page as hidden as it was before. The next run applies the change.',
	'access:listed-again': "this page was hidden, and no ruling hides it now, so it's listed at an ordinary address where every reader can find it. That's expected if you removed its ruling. If you didn't, check that the ruling is spelled right and still names this note: a new note may have taken the title it used.",
	'access:unknown-note': "a ruling hides this page or gives it a word, but no such note can have a page (a typo, or a DM note?). It does nothing. If the note was renamed, its page may now be listed. Fix the name in the ruling.",
	'access:ineligible': "this page can't be hidden: sessions, heroes, the party, the landing page, and index notes never are. Remove the ruling.",
	'words:listed': "it has a word of power, but the page isn't hidden, so the word does nothing. Add an “unlisted” or “sealed” ruling, or remove the word.",
	'words:short': 'a word of power has fewer than 5 letters and digits, so it was dropped. Use a phrase of three or four words.',
	'words:long': 'a word of power has more than 80 letters and digits, so it was dropped. Use a phrase of three or four words.',
	'words:duplicate': 'a word of power is already another note’s, so it was dropped here. Give this page a different one.',
};

/**
 * Render a run's report as Markdown.
 *
 * @param {object} r  the run summary built by scripts/sync.mjs
 */
export function renderReport(r) {
	const out = [];
	const short = (sha) => (sha ? String(sha).slice(0, 7) : 'n/a');
	out.push(`## Portal sync, ${r.date} (${r.mode})`, '');
	out.push(`Run ${r.runUrl ? `[${r.runId}](${r.runUrl})` : r.runId}. Vault \`${short(r.vaultSha)}\`, tooling \`${short(r.toolingSha)}\`.`);
	if (r.mode === 'off') out.push('', '**Off mode:** nothing was pushed and no state was written.');
	if (r.mode === 'pr') {
		const pr = r.pushed?.pr;
		const what = pr === 'updated' ? `The [sync PR](${CONTENT_PULLS}) was updated. Review it, then merge it with a merge commit (not squash).` : pr ? `Sync PR branch: ${pr}.` : 'Nothing new to review.';
		out.push('', `**PR mode:** content goes to the \`sync/pending\` branch for review. ${what}`);
	}
	out.push('', `**Outcome:** ${r.outcome}`);
	if (r.error) out.push('', `**Error:** \`${r.error}\``);
	for (const warning of r.warnings ?? []) out.push('', `> [!warning]\n> ${warning}`);

	const c = r.content ?? { added: [], updated: [], removed: [] };
	out.push('', '### Pages', '');
	out.push(`Added ${c.added.length}, updated ${c.updated.length}, removed ${c.removed.length}.${r.pushed?.content ? ' Content pushed.' : ''}`, '');
	for (const [label, slugs] of [['Added', c.added], ['Updated', c.updated]]) {
		if (slugs.length) out.push(`- ${label}: ${slugs.map((s) => `[${esc(s)}](${pageUrl(s)})`).join(', ')}`);
	}
	if (c.removed.length) out.push(`- Removed: ${c.removed.map((s) => `\`${esc(s)}\``).join(', ')}`);
	if (r.images) {
		const held = (r.images.index?.held ?? 0) + (r.images.index?.['too-large'] ?? 0) + (r.images.index?.unreadable ?? 0);
		out.push(`- Images on pages: ${r.images.used} (${r.images.written} written, ${r.images.removed} removed). In the vault: ${r.images.index?.publish ?? 0} publishable if embedded, ${held} held (battle maps, \`image\` rulings, or unreadable).`);
		if (r.images.files) out.push(`- Downloadable files linked: ${r.images.files.used} (${r.images.files.written} written, ${r.images.files.removed} removed). In the vault: ${r.images.files.index?.publish ?? 0} published by a \`file\` ruling, ${r.images.files.index?.held ?? 0} held (no ruling yet).`);
		if (r.images.trees) {
			const idx = r.images.trees.index ?? {};
			const cant = (idx.unreadable ?? 0) + (idx.unsupported ?? 0) + (idx.icon ?? 0) + (idx['too-large'] ?? 0);
			out.push(`- Skill trees shown: ${r.images.trees.used} (${r.images.trees.written} written, ${r.images.trees.removed} removed). In the vault: ${idx.publish ?? 0} published by a \`tree\` ruling, ${idx.held ?? 0} held (no ruling yet), ${cant} that can't be drawn (not a tree, unsupported, or a bad icon).`);
		}
		if (r.images.unmatchedRulings) out.push(`- **${r.images.unmatchedRulings} \`image\`, \`file\`, or \`tree\` ruling(s) name no file in the vault, or name several by a shared file name** (a typo, a removed file, or a publish that needs more of the file's path). A hold that names nothing holds nothing.`);
	}

	if (r.hiddenPages) out.push(`- Hidden pages: ${hiddenLine(r.hiddenPages)}.${r.hiddenPages.keysChanged ? ' Their keys file changed.' : ''}`);
	if ((r.hiddenWarnings ?? []).length) {
		out.push('', '### Hidden-page rulings', '');
		out.push('Rulings that did nothing, or not all they say, and pages that are no longer hidden.', '');
		out.push(...r.hiddenWarnings.map((w) => `- **${esc(w.note)}** (${w.code}): ${HIDDEN_ADVICE[w.code] ?? 'this ruling did nothing.'}`));
	}

	const notes = r.notes ?? {};
	const moved = [
		...(notes.renamed ?? []).map(([a, b]) => `- Renamed: ${esc(a)} → ${esc(b)}`),
		...(notes.removed ?? []).map((n) => `- Removed from the vault: ${esc(n)}`),
		...(notes.handDeleted ?? []).map((n) => `- Deleted from content \`main\` by hand, now excluded: ${esc(n)}. Add an \`exclude\` ruling to keep it down.`),
		...(notes.excluded ?? []).map((n) => `- Excluded on first sight: ${esc(n)}`),
	];
	if (moved.length) out.push('', '### Notes', '', ...moved);

	if ((r.excludedByPolicy ?? []).length) out.push('', `Excluded by Policy rulings: ${r.excludedByPolicy.length}.`);

	const awaiting = '  - ⏳ **Waiting to be regenerated after a Policy change.** Not asked again since the change, so a ruling may already answer it.';
	const item = (h) => `- **${esc(h.note)}** (${h.source}${h.codes?.length ? `: ${h.codes.join(', ')}` : ''}): ${esc(h.question)}${h.awaitingPolicy ? `\n${awaiting}` : ''}${h.proposed_ruling ? `\n  - Proposed ruling: \`${esc(h.proposed_ruling)}\`` : ''}`;
	const awaitingNote = (items) => {
		const n = items.filter((h) => h.awaitingPolicy).length;
		return n ? [`${n} of these (marked ⏳) are on notes waiting to be regenerated after a Policy change. The next run with a budget asks them again.`, ''] : [];
	};
	const blocking = (r.held ?? []).filter((h) => !h.partial);
	const partial = (r.held ?? []).filter((h) => h.partial);
	out.push('', '### Held items', '');
	if (blocking.length) out.push('Each needs a ruling: in the note\'s frontmatter (`portal_known`, `portal`), or in `DM Notes/Portal Policy.md`. The next run picks it up.', '', ...awaitingNote(blocking));
	out.push(...list(blocking, item));
	if (partial.length) {
		out.push('', '### Open questions', '');
		out.push('Claims left out of pages that were published without them. A ruling brings them back.', '', ...awaitingNote(partial));
		out.push(...partial.map(item));
	}

	if ((r.checkFailures ?? []).length) {
		out.push('', '### Check failures', '');
		out.push(...r.checkFailures.map((f) => `- ${esc(f.note)}: ${codes(f.issues)}; ${f.outcome}`));
	}

	if ((r.checkWarnings ?? []).length) {
		out.push('', '### Check warnings', '');
		out.push('Not held. Proper nouns that are neither registry names nor in a cited clause, and hidden names the party knows for another note. Check each one in the PR.', '');
		const kind = { 'warning:proper-noun': 'proper noun', 'warning:shared-name': 'shared name' };
		out.push(...r.checkWarnings.map((w) => `- ${esc(w.note)}: ${w.warnings.map((x) => `${kind[x.code] ?? x.code} “${esc(x.detail)}”`).join(', ')}`));
	}

	if (r.hygiene) {
		out.push('', `### Vault hygiene (${r.hygiene.length} item(s), changed since the last report)`, '');
		out.push('Main-body text the pipeline treats as unverified. Moving it into callouts in the vault makes the portal simpler and safer. Advisory only.', '');
		out.push('<details><summary>The list</summary>', '');
		out.push(...hygieneMarkdown(r.hygiene, { limit: HYGIENE_LIMIT }).map((line) => line.replace(/</g, '\\<')));
		out.push('', '</details>');
	}

	const q = r.queue ?? {};
	out.push('', '### Queue and budget', '');
	const waiting = r.generator === 'stub' ? " (the stub generator can't take them)" : ' (behind a pending source)';
	out.push(`- Queue: ${q.actionable ?? 0} for the generator, ${q.waiting ?? 0} waiting${waiting}.`);
	out.push(`- Generated ${r.generated ?? 0}, audited ${r.audited ?? 0} (${r.auditedCarried ?? 0} carried over), pending ${r.pendingLeft ?? 0}.`);
	if (r.budget) out.push(`- Budget: ${r.budget.total} tokens; generator ${r.budget.generatorSpent}/${r.budget.generator}, auditor ${r.budget.auditorSpent}/${r.budget.auditor}.`);
	if (r.stopped) out.push(`- Stopped early: ${r.stopped}.`);
	if ((r.batchFailures ?? []).length) out.push(`- Failed generator batches: ${r.batchFailures.length} (${[...new Set(r.batchFailures)].join(', ')}). Their notes stay on the queue.`);
	for (const [i, b] of (r.batchUsage ?? []).entries()) {
		const cost = b.costUsd ? `, about $${Number(b.costUsd).toFixed(2)} at API prices` : '';
		out.push(`- Batch ${i + 1}: ${b.items} item(s), ${b.tokens ?? 0} tokens (+${b.cacheRead ?? 0} cache reads), ${b.turns ?? 0} turn(s)${cost}.`);
	}
	if (r.preflight) out.push(`- Preflight build: ${r.preflight}.`);
	if (r.deploy) out.push(`- Portal deploy: ${r.deploy}.`);
	out.push('');
	return out.join('\n');
}

/** Split a report into comments under the limit, at line boundaries. */
export function splitReport(text, limit = COMMENT_LIMIT) {
	const parts = [];
	let current = '';
	for (const line of text.split('\n')) {
		const piece = line.length > limit ? `${line.slice(0, limit - 20)} …(truncated)` : line;
		if (current.length + piece.length + 1 > limit) {
			parts.push(current);
			current = '';
		}
		current += `${piece}\n`;
	}
	if (current.trim()) parts.push(current);
	return parts.map((p, i) => (parts.length > 1 ? `${p}\n*Part ${i + 1} of ${parts.length}.*\n` : p));
}
