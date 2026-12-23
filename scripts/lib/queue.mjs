// The work queue and the deterministic manifest upkeep (SPEC §5.7):
// which notes go to the generator and in what order, renamed and removed
// notes, and pages deleted from content main by hand.
//
// All of it is deterministic and needs no Claude. Inputs and outputs name
// vault notes, so none of it is printed.

import { parsePage } from '../../src/lib/frontmatter.mjs';
import { CATEGORIES, INDEX_SLUG, PARTY_CATEGORIES } from '../../src/lib/model.mjs';
import { COMPILED_STATUSES } from '../compile.mjs';
import { ENTITY_KINDS, HOME } from './vault.mjs';
import { WIKILINK, parseWikilink } from './wikilinks.mjs';

/** Priorities, highest first (SPEC §5.7). */
export const PRIORITY = { policy: 1, recap: 2, party: 3, cited: 4, other: 5 };

/** Sanitized kinds (SPEC §5.3), for `requeue: kind:<kind>`. */
export const KINDS = ['character', 'location', 'organization', 'item', 'event', 'lore', 'session', 'index', 'handout', 'policy'];

/** Categories that mark a hero or party page, for priority 3. */

/**
 * Parse the `requeue` input: `none`, `all`, `sessions`, a category, or
 * `kind:<kind>`. Returns `{ type, value }`, or throws on anything else.
 */
export function parseRequeue(input) {
	const value = String(input ?? 'none').trim().toLowerCase();
	if (value === '' || value === 'none') return { type: 'none' };
	if (value === 'all') return { type: 'all' };
	if (value === 'sessions' || value === 'session') return { type: 'sessions' };
	if (value.startsWith('kind:') && KINDS.includes(value.slice(5))) return { type: 'kind', value: value.slice(5) };
	if (CATEGORIES.includes(value)) return { type: 'category', value };
	throw Object.assign(new Error('bad requeue'), { code: 'bad-requeue' });
}

/**
 * Can this sanitized note become a generated page? Entity notes, handouts,
 * the home note (the landing page), and sessions the session publisher
 * couldn't publish verbatim. Index and Policy notes aren't pages.
 */
export function isEligible(note, deterministic) {
	const kind = note.data.kind;
	if (ENTITY_KINDS.has(kind) || kind === 'handout') return true;
	if (kind === 'index') return note.title === HOME;
	if (kind === 'session') return !deterministic.has(note.title);
	return false;
}

/** Wikilink targets in a text (not embeds). */
export function linkTargets(text) {
	const targets = [];
	for (const match of String(text).matchAll(WIKILINK)) {
		if (match[1]) continue;
		const { target } = parseWikilink(match[2]);
		if (target) targets.push(target);
	}
	return targets;
}

/** Category of a page source, from its frontmatter text, or null. */
export function sourceCategory(text) {
	if (typeof text !== 'string') return null;
	try {
		const { category } = parsePage(text).data;
		return typeof category === 'string' ? category : null;
	} catch {
		return null;
	}
}

/**
 * Build the generator's queue.
 *
 * @param {object} o
 * @param {{ title, data, body, hash }[]} o.notes  the sanitized view
 * @param {object} o.manifest
 * @param {Record<string, { reasons: string[] }>} o.persisted  last run's queue
 * @param {Record<string, { sanitized_hash }>} o.pending  pending sources
 * @param {Set<string>} o.deterministic  session notes the publisher handles
 * @param {Set<string>} o.recapLinks  notes linked from recaps published this run
 * @param {Set<string>} o.policyNotes  notes named by new or changed rulings
 * @param {{ type, value? }} o.requeue
 * @param {Record<string, string>} o.published  published sources (for categories)
 * @param {Set<string>} o.heroes  notes the raw vault marks as heroes or the party
 * @param {Set<string>} [o.excluded]  notes an `exclude` ruling keeps off the site
 * @returns {{ queue: Record<string, { reasons: string[] }>, items: object[], discardPending: string[] }}
 *   `items` sorted by priority; `discardPending` lists pending sources a
 *   new reason makes stale.
 */
export function buildQueue({ notes, manifest, persisted = {}, pending = {}, deterministic, recapLinks = new Set(), policyNotes = new Set(), requeue = { type: 'none' }, published = {}, heroes = new Set(), excluded = new Set() }) {
	const sessionTitles = new Set(notes.filter((n) => n.data.kind === 'session').map((n) => n.title.toLowerCase()));
	const queue = {};
	const items = [];
	const discardPending = [];
	for (const note of notes) {
		if (!isEligible(note, deterministic)) continue;
		const title = note.title;
		// An `exclude` ruling wins over every other reason.
		if (excluded.has(title)) continue;
		const entry = Object.hasOwn(manifest, title) ? manifest[title] : undefined;
		// A page taken down by hand stays down until a ruling names the note
		// (SPEC §7), whatever else changes.
		// A ruling seen on an earlier run that stopped before the item is kept.
		const persistedReasons = persisted[title]?.reasons ?? [];
		if (entry?.hand_deleted && !policyNotes.has(title) && !persistedReasons.includes('policy')) continue;
		const reasons = new Set(entry?.hand_deleted ? persistedReasons.filter((r) => r === 'policy') : persistedReasons);
		if (!entry || entry.status === 'renamed') reasons.add('new');
		// A held version of the note waits for a change or a ruling.
		else if (entry.sanitized_hash !== note.hash && entry.held_hash !== note.hash) reasons.add('changed');
		if (recapLinks.has(title) && !entry?.hand_deleted) reasons.add('recap-link');
		if (policyNotes.has(title)) reasons.add('policy');
		const category = sourceCategory(published[title]);
		const requeued =
			requeue.type === 'all' ||
			(requeue.type === 'sessions' && note.data.kind === 'session') ||
			(requeue.type === 'kind' && note.data.kind === requeue.value) ||
			(requeue.type === 'category' && (category === requeue.value || (requeue.value === 'session' && note.data.kind === 'session')));
		if (requeued && !entry?.hand_deleted) reasons.add('requeue');

		// A carried-over pending source covers 'new' and 'changed' while the
		// note is unchanged, and is discarded only if the note changed or a
		// ruling names it (paid work isn't thrown away). Other reasons stay on
		// the queue, and wait until the pending source has been audited.
		const carried = pending[title];
		let waitsOnPending = false;
		if (carried) {
			if (carried.sanitized_hash !== note.hash) {
				discardPending.push(title);
				reasons.add('changed');
			} else if (reasons.has('policy')) {
				discardPending.push(title);
			} else {
				reasons.delete('new');
				reasons.delete('changed');
				if (reasons.size === 0) continue;
				waitsOnPending = true;
			}
		}
		// An excluded or held note waits for a change or a ruling.
		if (reasons.size === 0) continue;

		const citations = linkTargets(note.body).filter((t) => sessionTitles.has(t.toLowerCase())).length;
		const party = heroes.has(title) || PARTY_CATEGORIES.has(category);
		const priority = reasons.has('policy') ? PRIORITY.policy : reasons.has('recap-link') ? PRIORITY.recap : party ? PRIORITY.party : citations > 0 ? PRIORITY.cited : PRIORITY.other;
		const sorted = [...reasons].sort();
		// Failed generator attempts carry over, so a note that keeps failing is held.
		const attempts = persisted[title]?.attempts;
		queue[title] = { reasons: sorted, ...(attempts ? { attempts } : {}) };
		items.push({ note: title, reasons: sorted, priority, citations, kind: note.data.kind, ...(waitsOnPending ? { waitsOnPending } : {}) });
	}
	items.sort((a, b) => a.priority - b.priority || b.citations - a.citations || (a.note < b.note ? -1 : a.note > b.note ? 1 : 0));
	return { queue, items, discardPending };
}

/**
 * Handle renamed and removed notes (SPEC §5.6, §5.7). A manifest entry whose
 * note left the sanitized view is a rename when exactly one new note has the
 * same raw text as the old one had, and exactly one old note matches it (or,
 * failing that, the same sanitized text, matched the same way). Otherwise
 * it's a removal. Renames keep the page, its slug, and its
 * sources, and leave a `renamed` entry so links to the old title follow. A
 * title renamed more than once leads straight to the note's last title, so a
 * new note that takes a title in between doesn't cut the earlier ones off.
 * Removals drop the entry and its sources, so the compiler removes the page.
 *
 * Mutates the bookkeeping passed in. Returns `{ renamed: [[from, to]], removed: [note] }`.
 *
 * @param {object} o
 * @param {{ title, rawHash }[]} o.notes  this run's sanitized notes, with raw hashes
 * @param {Record<string, string>} o.previousRaw  last run's raw hashes by title
 */
export function applyRenames({ manifest, notes, previousRaw = {}, published, pending, queue, held }) {
	const titles = new Set(notes.map((n) => n.title));
	const isRenamed = (title) => Object.hasOwn(manifest, title) && manifest[title]?.status === 'renamed';
	for (const from of Object.keys(manifest).filter(isRenamed)) {
		const seen = new Set([from]);
		let to = manifest[from].renamed_to;
		while (isRenamed(to) && !seen.has(to)) {
			seen.add(to);
			to = manifest[to].renamed_to;
		}
		manifest[from].renamed_to = to;
	}
	// A title that was renamed away and is back as a note of its own.
	for (const title of titles) if (manifest[title]?.status === 'renamed') delete manifest[title];

	const gone = Object.keys(manifest).filter((k) => !titles.has(k) && manifest[k]?.status !== 'renamed');
	const fresh = notes.filter((n) => !Object.hasOwn(manifest, n.title));
	const group = (list, hashOf) => {
		const map = new Map();
		for (const item of list) {
			const hash = hashOf(item);
			if (!hash) continue;
			if (!map.has(hash)) map.set(hash, []);
			map.get(hash).push(item);
		}
		return map;
	};
	const goneByHash = group(gone, (k) => previousRaw[k] ?? manifest[k]?.raw_hash);
	const freshByHash = group(fresh, (n) => n.rawHash);
	// Fallback: the same sanitized text, for when the raw hashes are stale (a
	// run whose gate closed after a DM-only edit doesn't record them).
	const goneBySanitized = group(gone, (k) => manifest[k]?.sanitized_hash);
	const freshBySanitized = group(fresh, (n) => n.hash);
	const taken = new Set();

	const move = (obj, from, to) => {
		if (obj && Object.hasOwn(obj, from)) {
			obj[to] = obj[from];
			delete obj[from];
		}
	};
	const renamed = [];
	const removed = [];
	const unique = (byOld, byNew, hash) => {
		const olds = byOld.get(hash) ?? [];
		const news = byNew.get(hash) ?? [];
		return hash && olds.length === 1 && news.length === 1 && !taken.has(news[0].title) ? news[0].title : null;
	};
	// Two passes: every raw-text match first, then the sanitized fallback for
	// what's left, so a fallback never takes a note that matches by raw text.
	const targets = new Map();
	for (const old of gone) {
		const to = unique(goneByHash, freshByHash, previousRaw[old] ?? manifest[old]?.raw_hash);
		if (to) {
			targets.set(old, to);
			taken.add(to);
		}
	}
	for (const old of gone) {
		if (targets.has(old)) continue;
		const to = unique(goneBySanitized, freshBySanitized, manifest[old]?.sanitized_hash);
		if (to) {
			targets.set(old, to);
			taken.add(to);
		}
	}
	for (const old of gone) {
		const to = targets.get(old);
		if (to) {
			manifest[to] = { ...manifest[old] };
			manifest[old] = { status: 'renamed', renamed_to: to };
			move(published, old, to);
			move(pending, old, to);
			move(queue, old, to);
			for (const item of held) if (item.note === old) item.note = to;
			renamed.push([old, to]);
		} else {
			delete manifest[old];
			delete published[old];
			delete pending[old];
			delete queue[old];
			removed.push(old);
		}
	}
	const keep = held.filter((item) => !removed.includes(item.note));
	held.splice(0, held.length, ...keep);
	return { renamed, removed };
}

/**
 * Pages deleted from content main by hand (SPEC §5.12, §7): a page the
 * manifest still publishes, missing from content main now, that was there
 * when the last run finished (`baseline`), and that no sync commit since
 * then deleted. With no baseline (the last run's content commit is gone,
 * because content main's history was rewritten), every missing page counts:
 * the check fails closed and keeps pages down. The landing page is never
 * treated as a takedown: the sync re-creates it.
 *
 * @param {object} o
 * @param {object} o.manifest
 * @param {Set<string>} o.live  slugs on content main now
 * @param {Set<string> | null} o.baseline  slugs at the last run's content commit, or null
 * @param {(slug: string) => boolean} o.deletedBySync
 * @returns {string[]} notes
 */
export function findHandDeletions({ manifest, live, baseline, deletedBySync }) {
	const notes = [];
	for (const [note, entry] of Object.entries(manifest)) {
		if (!COMPILED_STATUSES.has(entry?.status) || typeof entry.slug !== 'string' || entry.slug === INDEX_SLUG) continue;
		if (live.has(entry.slug)) continue;
		if (baseline && (!baseline.has(entry.slug) || deletedBySync(entry.slug))) continue;
		notes.push(note);
	}
	return notes.sort();
}

/**
 * Policy rulings that are new or gone since the last run. Returns the
 * notes they name (wikilink targets).
 */
export function policyChanges(before = [], after = []) {
	const a = new Set(before);
	const b = new Set(after);
	const changed = [...after.filter((l) => !a.has(l)), ...before.filter((l) => !b.has(l))];
	return { changed: changed.length, lines: changed, targets: new Set(changed.flatMap(linkTargets)) };
}

/**
 * Group queue items into batches of up to `size` (SPEC §5.8: 1–3 related
 * items). An item joins the current batch when it links to, or is linked
 * from, an item already in it.
 *
 * @param {{ note }[]} items  in priority order
 * @param {(note: string) => Set<string>} linksOf  lowercased link targets of a note
 */
export function batchItems(items, linksOf, size = 3) {
	const batches = [];
	const used = new Set();
	for (let i = 0; i < items.length; i += 1) {
		if (used.has(i)) continue;
		const batch = [items[i]];
		used.add(i);
		for (let j = i + 1; j < items.length && batch.length < size; j += 1) {
			if (used.has(j)) continue;
			const related = batch.some((b) => linksOf(b.note).has(items[j].note.toLowerCase()) || linksOf(items[j].note).has(b.note.toLowerCase()));
			if (related) {
				batch.push(items[j]);
				used.add(j);
			}
		}
		batches.push(batch);
	}
	return batches;
}
