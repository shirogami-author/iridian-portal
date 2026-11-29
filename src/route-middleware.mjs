import { defineRouteMiddleware } from '@astrojs/starlight/route-data';

/**
 * Privacy guard for every Starlight page (SPEC §5.2).
 *
 * - Drops the `<link rel="sitemap">` tag Starlight adds whenever `site` is
 *   set, since the portal publishes no sitemap.
 * - Makes sure the robots meta tag is `noindex, nofollow`, even if a page's
 *   own frontmatter tries to override it.
 */
export const onRequest = defineRouteMiddleware((context) => {
	const route = context.locals.starlightRoute;
	route.head = route.head.filter(
		({ tag, attrs }) =>
			!(tag === 'link' && attrs?.rel === 'sitemap') &&
			!(tag === 'meta' && String(attrs?.name ?? '').toLowerCase() === 'robots'),
	);
	route.head.push({
		tag: 'meta',
		attrs: { name: 'robots', content: 'noindex, nofollow' },
		content: '',
	});
});
