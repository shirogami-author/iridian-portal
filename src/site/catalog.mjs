// Site-only views of the compiled pages (SPEC §5.2, M7): labels and badges,
// the browse groups, backlinks ("Mentioned in"), recently updated pages,
// the latest sessions, and each hero's portrait.
//
// Everything here is computed from the compiled pages, which are already
// public, so nothing here can reveal more than the pages do. It uses
// `astro:content`, so it lives here rather than in src/lib/ (which the sync
// scripts share, and which must not depend on Astro beyond `astro/zod`).
//
// A hidden page (docs/specs/hidden-records.md) is in none of it. The catalog
// drops hidden pages before it builds anything, so a view added later can't
// list one by accident, and a hidden page is never named as mentioning
// another.

import { getCollection } from 'astro:content';
import { BASE, CAMPAIGNS, HIDDEN_FOLDER, INDEX_SLUG, slugToHref } from '../lib/model.mjs';

const SMALL_WORDS = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to']);
export const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
/** Sort key for titles: a leading "The" doesn't count. */
export const sortKey = (label) => String(label).replace(/^the\s+/i, '');
export const byTitle = (a, b) => collator.compare(sortKey(a.data.title), sortKey(b.data.title));

/** A readable label for a slug segment: `old-town` becomes "Old Town". */
export function labelFromDir(dir) {
	return String(dir)
		.split('-')
		.map((word, i) => (i > 0 && SMALL_WORDS.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)))
		.join(' ');
}

/** A region slug as labels: `saltglass-coast/harrowgate` → ["Saltglass Coast", "Harrowgate"]. */
export const regionLabels = (region) => (region ? String(region).split('/').map(labelFromDir) : []);

/** Display names for each category, and the badge tone each uses. */
export const CATEGORY = {
	hero: { label: 'Hero', plural: 'Heroes', tone: 'accent' },
	party: { label: 'The Party', plural: 'The Party', tone: 'accent' },
	ally: { label: 'Ally', plural: 'Allies', tone: 'green' },
	acquaintance: { label: 'Acquaintance', plural: 'Acquaintances', tone: 'neutral' },
	foe: { label: 'Foe', plural: 'Foes', tone: 'red' },
	deity: { label: 'Deity', plural: 'Deities', tone: 'gold' },
	place: { label: 'Place', plural: 'Places', tone: 'blue' },
	organization: { label: 'Organization', plural: 'Organizations', tone: 'purple' },
	item: { label: 'Item', plural: 'Items', tone: 'gold' },
	event: { label: 'Event', plural: 'Events', tone: 'neutral' },
	lore: { label: 'Lore', plural: 'Lore', tone: 'purple' },
	handout: { label: 'Handout', plural: 'Handouts', tone: 'neutral' },
	session: { label: 'Session', plural: 'Sessions', tone: 'accent' },
};

const campaignOf = (id) => CAMPAIGNS.find((c) => c.id === id);

/**
 * The badges under a page's title: `[{ text, tone }]`. Only frontmatter the
 * page already shows (its category, region, campaign, act, and session).
 */
export function badgesFor(data) {
	const badges = [];
	const category = CATEGORY[data.category];
	if (!category) return badges;
	if (data.category === 'session') {
		const campaign = campaignOf(data.campaign);
		if (campaign) badges.push({ text: campaign.label, tone: 'accent' });
		if (data.act) badges.push({ text: data.act, tone: 'neutral' });
		return badges;
	}
	badges.push({ text: category.label, tone: category.tone });
	if (data.category === 'hero' || data.category === 'party') {
		const campaign = campaignOf(data.campaign);
		if (campaign) badges.push({ text: campaign.label, tone: 'neutral' });
	}
	if (data.category === 'place' && data.region) badges.push({ text: regionLabels(data.region).join(' › '), tone: 'blue', region: true });
	return badges;
}

/**
 * The browse groups: one page each at /browse/<id>/, listing every page in
 * its folder. People are split by category, places by top-level region.
 */
export const GROUPS = [
	{ id: 'people', label: 'People', folder: 'people', blurb: 'Allies, acquaintances, foes, and gods.' },
	{ id: 'places', label: 'Places', folder: 'places', blurb: 'Where the party has been, and what it has heard of.' },
	{ id: 'organizations', label: 'Organizations', folder: 'organizations', blurb: 'Guilds, orders, crews, and courts.' },
	{ id: 'items', label: 'Items', folder: 'items', blurb: 'Relics, treasures, and curiosities.' },
	{ id: 'history', label: 'History', folder: 'history', blurb: 'Events that shaped Iridia.' },
	{ id: 'lore', label: 'Lore', folder: 'lore', blurb: 'What the party has learned of the world.' },
	{ id: 'handouts', label: 'Handouts', folder: 'handouts', blurb: 'Documents the party was given, as written.' },
];

const inFolder = (entry, folder) => entry.id.startsWith(`${folder}/`);

/** The sections of one browse group: `[{ heading, entries }]`, in reading order. */
export function groupSections(group, entries) {
	const members = entries.filter((e) => inFolder(e, group.folder)).sort(byTitle);
	if (group.id === 'people') {
		return ['ally', 'acquaintance', 'foe', 'deity']
			.map((category) => ({ heading: CATEGORY[category].plural, entries: members.filter((e) => e.data.category === category) }))
			.filter((s) => s.entries.length > 0);
	}
	if (group.id === 'places') {
		const regions = new Map();
		for (const entry of members) {
			const top = String(entry.data.region ?? '').split('/')[0];
			if (!regions.has(top)) regions.set(top, []);
			regions.get(top).push(entry);
		}
		return [...regions]
			.map(([region, list]) => ({ heading: region ? labelFromDir(region) : 'Elsewhere', entries: list }))
			.sort((a, b) => collator.compare(sortKey(a.heading), sortKey(b.heading)));
	}
	return members.length > 0 ? [{ heading: null, entries: members }] : [];
}

/** True for a hidden page, by its field or by where it is: either is enough to keep it out. */
export const isHidden = (entry) => entry.data.access !== undefined || inFolder(entry, HIDDEN_FOLDER);

let cache;
/** Every listed page (hidden pages are left out), and the views built from them. Built once per build. */
export function catalog() {
	if (import.meta.env.DEV) cache = undefined;
	cache ??= getCollection('docs', (entry) => !isHidden(entry)).then(build);
	return cache;
}

const LINK = new RegExp(`\\]\\(${BASE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/([^)\\s#]*)(?:#[^)\\s]*)?\\)`, 'g');
const PORTRAIT = /^\s*!\[[^[\]\\\n]*\]\((?:\.\.\/)+assets\/(images\/[0-9a-f]{32}\.(?:png|jpg|webp))\)/;

/** The staged images, for portraits outside the Markdown (the landing page). */
const ASSETS = import.meta.glob('/src/content/assets/images/*.{png,jpg,webp}', { eager: true, import: 'default' });

function build(entries) {
	const byId = new Map(entries.map((e) => [e.id, e]));

	// Backlinks: which pages link to which, from the compiled links.
	const mentions = new Map();
	for (const entry of entries) {
		for (const match of String(entry.body ?? '').matchAll(LINK)) {
			const target = match[1].replace(/\/+$/, '') || INDEX_SLUG;
			if (target === entry.id || !byId.has(target)) continue;
			if (!mentions.has(target)) mentions.set(target, new Set());
			mentions.get(target).add(entry.id);
		}
	}

	const sessions = entries.filter((e) => e.data.category === 'session');
	const sessionOrder = (a, b) =>
		CAMPAIGNS.findIndex((c) => c.id === a.data.campaign) - CAMPAIGNS.findIndex((c) => c.id === b.data.campaign) || a.data.session - b.data.session || collator.compare(a.id, b.id);

	return {
		entries,
		byId,
		/** Pages that link to `id`: `{ sessions, pages }`, each in reading order. */
		mentionsOf(id) {
			const from = [...(mentions.get(id) ?? [])].map((s) => byId.get(s));
			return {
				sessions: from.filter((e) => e.data.category === 'session').sort(sessionOrder),
				pages: from.filter((e) => e.data.category !== 'session').sort(byTitle),
			};
		},
		/** The newest session of each campaign that has any. */
		latestSessions() {
			return CAMPAIGNS.map((campaign) => {
				const list = sessions.filter((s) => s.data.campaign === campaign.id).sort(sessionOrder);
				return list.length > 0 ? { campaign, entry: list.at(-1), count: list.length } : null;
			}).filter(Boolean);
		},
		/** Each campaign's party page and heroes, for the landing page. */
		parties() {
			return CAMPAIGNS.map((campaign) => {
				const members = entries.filter((e) => e.data.campaign === campaign.id && (e.data.category === 'hero' || e.data.category === 'party'));
				return {
					campaign,
					party: members.find((e) => e.data.category === 'party') ?? null,
					heroes: members.filter((e) => e.data.category === 'hero').sort(byTitle),
				};
			}).filter((p) => p.party || p.heroes.length > 0);
		},
		/** The most recently updated pages (not the landing page), newest first. */
		recentlyUpdated(limit = 8) {
			return entries
				.filter((e) => e.id !== INDEX_SLUG && e.data.lastUpdated instanceof Date)
				.sort((a, b) => b.data.lastUpdated - a.data.lastUpdated || byTitle(a, b))
				.slice(0, limit);
		},
		/** The browse groups with pages, with counts. */
		groups() {
			return GROUPS.map((group) => ({ ...group, count: entries.filter((e) => inFolder(e, group.folder)).length })).filter((g) => g.count > 0);
		},
		sessionCount: (campaignId) => sessions.filter((s) => s.data.campaign === campaignId).length,
	};
}

/** A page's portrait: the image its body opens with, if any (SPEC §5.6). */
export function portraitOf(entry) {
	const match = PORTRAIT.exec(String(entry?.body ?? ''));
	return match ? (ASSETS[`/src/content/assets/${match[1]}`] ?? null) : null;
}

export const hrefOf = (entry) => slugToHref(entry.id);

/**
 * A page's link preview (docs/specs/link-previews.md): its title, its first
 * badge (for a session, its campaign), and its one-line description (for a
 * session, its summary). Every field is one the page itself already shows.
 * A field with no value is left out; the endpoint adds the portrait (`p`).
 */
export function previewOf(entry) {
	const { data } = entry;
	const [badge] = badgesFor(data);
	const line = data.category === 'session' ? (data.summary ?? data.description) : data.description;
	return {
		t: data.title,
		...(badge ? { c: badge.text, tone: badge.tone } : {}),
		...(line ? { d: line } : {}),
	};
}

/** A date as the site shows it: "Nov 1, 2026", in UTC (the compiler writes UTC dates). */
export const formatDate = (date) => new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(date);
