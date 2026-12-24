// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import contentGuard from './src/integrations/content-guard.mjs';
import citations from './src/integrations/citations.mjs';
import redactions from './src/integrations/redactions.mjs';
import melt from './src/integrations/melt.mjs';
import shift from './src/integrations/shift.mjs';
import collapsible from './src/integrations/collapsible.mjs';
import skillTrees from './src/integrations/skill-trees.mjs';
import { ACTS, BASE, CAMPAIGNS, SITE_TITLE } from './src/lib/model.mjs';

/**
 * Starlight adds `@astrojs/sitemap` unless an integration with that name is
 * already present. The portal must not publish a sitemap (SPEC §5.2), so this
 * no-op integration takes the name and nothing is generated. The matching
 * `<link rel="sitemap">` tag is removed in `src/route-middleware.mjs`.
 */
const noSitemap = {
	name: '@astrojs/sitemap',
	hooks: {},
};

const folderGroup = (label, directory) => ({ label, collapsed: true, items: [{ autogenerate: { directory, collapsed: true } }] });
const [main, prisonBreak] = CAMPAIGNS;

/** A campaign's heroes (its `partyFolder`), listed first under the campaign. */
const partyGroup = (campaign) => ({ label: campaign.partyLabel, items: [{ autogenerate: { directory: campaign.partyFolder } }] });

/**
 * The sidebar follows the content folders (SPEC §5.1). Empty groups are
 * removed per page by the route middleware, so a folder can stay empty until
 * the party learns of something that belongs in it. Each campaign lists its
 * own heroes, then its sessions.
 */
const sidebar = [
	{ label: 'Home', link: '/' },
	folderGroup('People', 'people'),
	folderGroup('Places', 'places'),
	folderGroup('Organizations', 'organizations'),
	folderGroup('Items', 'items'),
	folderGroup('History', 'history'),
	folderGroup('Lore', 'lore'),
	folderGroup('Handouts', 'handouts'),
	{
		label: main.label,
		items: [
			partyGroup(main),
			{ label: 'All sessions', link: `/sessions/${main.id}/` },
			...ACTS.map((act) => ({ label: act.label, collapsed: true, items: [{ autogenerate: { directory: act.folder } }] })),
		],
	},
	{
		label: prisonBreak.label,
		items: [
			partyGroup(prisonBreak),
			{ label: 'All sessions', link: `/sessions/${prisonBreak.id}/` },
			{ label: 'Sessions', collapsed: true, items: [{ autogenerate: { directory: prisonBreak.folder } }] },
		],
	},
];

export default defineConfig({
	site: 'https://shirogami-author.github.io',
	base: BASE,
	trailingSlash: 'ignore',
	// Images (SPEC §5.6): Astro re-encodes each one as WebP at several widths,
	// under a hashed name in _astro/, and pages get a srcset.
	image: { layout: 'constrained', responsiveStyles: true },
	// Every bundled script stays a file in _astro/, however small: check-site
	// refuses an inline one in a page's <main> (SPEC §5.2).
	vite: { build: { assetsInlineLimit: 0 } },
	integrations: [
		contentGuard(),
		// Session citations render as numbered reference marks, with a
		// References list at the end of the page (SPEC §5.2).
		citations(),
		// Runs of █ are wrapped in a span, for the page effects to style
		// (SPEC §5.2).
		redactions(),
		// On a page whose effect animates struck text, it's wrapped letter by
		// letter, so each letter can melt, catch, or run on its own clock
		// (SPEC §5.2).
		melt(),
		// On a page with the shifting effect, the page's own name is wrapped
		// letter by letter, wherever its text says it (SPEC §5.2).
		shift(),
		// A folded callout's aside renders collapsed, as a native disclosure
		// (SPEC §5.2).
		collapsible(),
		// A skill tree's directive becomes its drawing, its totals, and its
		// list (docs/specs/skill-trees.md).
		skillTrees(),
		noSitemap,
		starlight({
			title: SITE_TITLE,
			description: 'What the party knows of Iridia: the player-facing companion to The Dueling Fates.',
			head: [
				{
					tag: 'meta',
					attrs: { name: 'robots', content: 'noindex, nofollow' },
				},
				// A page's effect spreads to every link to it
				// (docs/specs/effects-that-spread.md; src/pages/effects.css.js).
				{
					tag: 'link',
					attrs: { rel: 'stylesheet', href: `${BASE}/effects.css` },
				},
			],
			sidebar,
			pagination: false,
			routeMiddleware: './src/route-middleware.mjs',
			// The Iridia look (SPEC §6, M7).
			customCss: ['./src/styles/theme.css', './src/styles/portal.css'],
			components: {
				SiteTitle: './src/components/SiteTitle.astro',
				PageTitle: './src/components/PageTitle.astro',
				MarkdownContent: './src/components/MarkdownContent.astro',
				Search: './src/components/Search.astro',
			},
		}),
	],
});
