// The portal's content model (SPEC §5.1): categories, campaigns, acts, the
// frontmatter fields a compiled page may carry, and where each kind of page
// lives in the content tree.
//
// This module is shared by the site (astro.config.mjs, content.config.mjs,
// the route middleware, the session index pages) and by the sync tooling
// (scripts/compile.mjs, scripts/check.mjs). It must stay free of campaign
// content: everything here is structure.

/** The site's base path. Compiled links are absolute and include it. */
export const BASE = '/iridian-portal';

/** The site's name. Starlight ends every page's `<title>` with ` | ` and this. */
export const SITE_TITLE = 'The Iridian Portal';

/** The fixed list of portal categories (SPEC §5.1). */
export const CATEGORIES = [
	'hero',
	'party',
	'ally',
	'acquaintance',
	'foe',
	'deity',
	'place',
	'organization',
	'item',
	'event',
	'lore',
	'handout',
	'session',
];

/**
 * The top-level content folder for each category. Hero and party pages go
 * in their campaign's `partyFolder` instead (see `expectedFolder`).
 */
export const CATEGORY_FOLDER = {
	hero: 'party',
	party: 'party',
	ally: 'people',
	acquaintance: 'people',
	foe: 'people',
	deity: 'people',
	place: 'places',
	organization: 'organizations',
	item: 'items',
	event: 'history',
	lore: 'lore',
	handout: 'handouts',
	session: 'sessions',
};

/**
 * Both campaigns share the portal (SPEC §2, "Audience"). Each has its own
 * heroes, listed under the campaign in the sidebar: `partyFolder` holds its
 * hero and party pages, which the Portal Policy's `party` rules assign.
 */
export const CAMPAIGNS = [
	{ id: 'main', label: 'The Dueling Fates', partyFolder: 'party/main', partyLabel: 'The Party' },
	{ id: 'prison-break', label: 'Prison Break', folder: 'sessions/prison-break', partyFolder: 'party/prison-break', partyLabel: 'The Heroes' },
];

/** Categories whose pages belong to a campaign's party (and carry `campaign`). */
export const PARTY_CATEGORIES = new Set(['hero', 'party']);

/** Main-campaign acts, in play order, and the folder for each. */
export const ACTS = [
	{ label: 'Act 1', folder: 'sessions/act-1' },
	{ label: 'Act 1.5', folder: 'sessions/act-1-5' },
	{ label: 'Act 2', folder: 'sessions/act-2' },
];

/**
 * Frontmatter fields a compiled page may carry. Anything else fails the
 * build-time guard and the schema check. `lastUpdated` is written by the
 * compiler; every other field comes from the page source.
 */
export const PAGE_FIELDS = [
	'title',
	'description',
	'aliases',
	'category',
	'region',
	'session',
	'campaign',
	'act',
	'summary',
	'effect',
	'access',
	'lastUpdated',
];

/**
 * How a hidden page is reached (docs/specs/hidden-records.md). An `unlisted`
 * page is published at an unguessable address and listed nowhere; a `sealed`
 * one is also encrypted in what's deployed, until its word opens it. The
 * tooling sets the field from the DM's rulings (`accessSource`); a writer
 * never does. Session, hero, and party pages and the landing page can't be
 * hidden.
 */
export const ACCESS = ['unlisted', 'sealed'];

/** The folder of every hidden page: `hidden/<token>`. */
export const HIDDEN_FOLDER = 'hidden';

/** A hidden page's token: 16 random characters, about 80 bits. */
export const TOKEN_LENGTH = 16;
export const TOKEN = /^[a-z0-9]{16}$/;

/** The token of a hidden page's slug, or null for any other slug. */
export function tokenOf(slug) {
	const [folder, token, ...rest] = String(slug ?? '').split('/');
	return folder === HIDDEN_FOLDER && rest.length === 0 && TOKEN.test(token ?? '') ? token : null;
}

/** True for a hidden page's slug: `hidden/` and a well-formed token. */
export const isHiddenSlug = (slug) => tokenOf(slug) !== null;

/**
 * Page effects (SPEC §5.2): a page may opt in to one visual effect, which
 * the site applies by CSS alone. Each has a cause in the world:
 *
 * - `corrupted`: the record is decaying;
 * - `shifting`: the page's own name won't hold still;
 * - `scorched`: the record came through a fire;
 * - `waterlogged`: the record has been soaked.
 *
 * Session pages and the landing page never carry one.
 */
export const EFFECTS = ['corrupted', 'shifting', 'scorched', 'waterlogged'];

/**
 * The effects that spread to links (docs/specs/effects-that-spread.md): every
 * link to a page that carries one takes on a trace of it, anywhere on the
 * site, and so does the page's browser tab (src/scripts/tab-decay.js). Each
 * has a block in src/styles/effect-links.css. `scorched` and `waterlogged`
 * don't spread: their damage is to the record, not to the name.
 */
export const LINK_EFFECTS = ['corrupted', 'shifting'];

/** Fields a page source may carry: the page fields minus `lastUpdated`. */
export const SOURCE_FIELDS = PAGE_FIELDS.filter((f) => f !== 'lastUpdated');

/** A region is one or more slug segments: `coast` or `coast/old-town`. */
export const REGION_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/;

/** The slug of the landing page (`docs/index.md`). */
export const INDEX_SLUG = 'index';

/**
 * Portal fields for the content collection schema. Every field is optional
 * here, so Astro accepts the landing page; `pageSchema` below adds the
 * per-category rules, and the build-time guard applies it before the build.
 *
 * @param {typeof import('astro/zod').z} z
 */
export function portalFields(z) {
	return {
		aliases: z.array(z.string().min(1)).optional(),
		category: z.enum(CATEGORIES).optional(),
		region: z.string().regex(REGION_PATTERN).optional(),
		session: z.number().int().positive().optional(),
		campaign: z.enum(CAMPAIGNS.map((c) => c.id)).optional(),
		act: z.enum(ACTS.map((a) => a.label)).optional(),
		summary: z.string().min(1).optional(),
		effect: z.enum(EFFECTS).optional(),
		access: z.enum(ACCESS).optional(),
	};
}

/**
 * The strict schema for one compiled page: no fields beyond PAGE_FIELDS,
 * plus the rules that tie fields to categories. Used by the build-time guard
 * and the schema check.
 *
 * @param {typeof import('astro/zod').z} z
 * @param {{ index?: boolean }} [options] `index: true` for the landing page,
 *   which has no category.
 */
export function pageSchema(z, { index = false } = {}) {
	const singleLine = z
		.string()
		.min(1)
		.refine((s) => !/[\r\n\u0085\u2028\u2029]/.test(s), 'must be a single line');
	return z
		.strictObject({
			...portalFields(z),
			title: singleLine,
			description: singleLine.optional(),
			aliases: z.array(singleLine).optional(),
			summary: singleLine.optional(),
			lastUpdated: z.date().optional(),
		})
		.superRefine((data, ctx) => {
			const issue = (message) => ctx.addIssue({ code: 'custom', message });
			if (index) {
				for (const key of ['category', 'aliases', 'region', 'session', 'campaign', 'act', 'summary', 'effect', 'access']) {
					if (data[key] !== undefined) issue(`the landing page can't have ${key}`);
				}
				return;
			}
			if (data.category === undefined) issue('category is required');
			const isSession = data.category === 'session';
			if (data.access !== undefined && (isSession || PARTY_CATEGORIES.has(data.category))) issue("session, hero, and party pages can't be hidden");
			if (isSession) {
				// Recaps are published verbatim, so they never carry an effect.
				if (data.effect !== undefined) issue("session pages can't have an effect");
				if (data.session === undefined) issue('session pages need a session number');
				if (data.campaign === undefined) issue('session pages need a campaign');
				if (data.campaign === 'main' && data.act === undefined) issue('main-campaign sessions need an act');
				if (data.campaign !== 'main' && data.act !== undefined) issue('only main-campaign sessions have an act');
			} else {
				// Hero and party pages belong to a campaign's party: the sync sets
				// `campaign` from the Policy's `party` rules, and removes it from
				// any page they don't list, which then fails here.
				if (PARTY_CATEGORIES.has(data.category)) {
					if (data.campaign === undefined) issue('hero and party pages need a campaign (a Portal Policy party rule)');
				} else if (data.campaign !== undefined) issue('only session, hero, and party pages have campaign');
				for (const key of ['session', 'act', 'summary']) {
					if (data[key] !== undefined) issue(`only session pages have ${key}`);
				}
			}
			if (data.region !== undefined && data.category !== 'place') issue('only places have a region');
		});
}

/**
 * The folder a page must live in, from its frontmatter, or null when the
 * frontmatter doesn't determine one (it failed the schema).
 */
export function expectedFolder(data) {
	const { category } = data;
	if (data.access !== undefined) return HIDDEN_FOLDER;
	if (category === 'session') {
		if (data.campaign === 'main') return ACTS.find((a) => a.label === data.act)?.folder ?? null;
		return CAMPAIGNS.find((c) => c.id === data.campaign)?.folder ?? null;
	}
	if (PARTY_CATEGORIES.has(category)) return CAMPAIGNS.find((c) => c.id === data.campaign)?.partyFolder ?? null;
	if (category === 'place' && data.region) return `places/${data.region}`;
	return CATEGORY_FOLDER[category] ?? null;
}

/**
 * Turn a published title into a URL slug segment (SPEC §3.4: slugs come from
 * the published title, never from the vault file name). Lowercase ASCII
 * letters, digits, and single hyphens.
 */
export function slugify(title) {
	return String(title)
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/['’‘`]/g, '')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
}

/**
 * The expected slug for a page: its folder plus its slugified title. A hidden
 * page's frontmatter doesn't determine its slug, which ends in a random token
 * (kept in the manifest), so it has none here: see `slugFor` in
 * scripts/lib/generator.mjs, and the `schema:slug` rule in page-rules.mjs.
 */
export function expectedSlug(data, { index = false } = {}) {
	if (index) return INDEX_SLUG;
	if (data.access !== undefined) return null;
	const folder = expectedFolder(data);
	const leaf = slugify(data.title ?? '');
	return folder && leaf ? `${folder}/${leaf}` : null;
}

/** The site URL for a slug, with the base path and a trailing slash. */
export function slugToHref(slug) {
	return slug === INDEX_SLUG ? `${BASE}/` : `${BASE}/${slug}/`;
}
