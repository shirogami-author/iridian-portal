// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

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

export default defineConfig({
	site: 'https://shirogami-author.github.io',
	base: '/iridian-portal',
	trailingSlash: 'ignore',
	integrations: [
		noSitemap,
		starlight({
			title: 'The Iridian Portal',
			description: 'What the party knows of Iridia: the player-facing companion to The Dueling Fates.',
			head: [
				{
					tag: 'meta',
					attrs: { name: 'robots', content: 'noindex, nofollow' },
				},
			],
			routeMiddleware: './src/route-middleware.mjs',
		}),
	],
});
