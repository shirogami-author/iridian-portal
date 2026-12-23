// Which links can have a preview card, from their addresses alone
// (docs/specs/link-previews.md). Apart from link-previews.js, which needs a
// page to run in, so that it can be tested without one.

import { BASE, isHiddenSlug } from '../lib/model.mjs';

/**
 * The slug of the page a link would preview, or null when it's never
 * previewed: a link off the site, to a heading, to a download, to the page
 * the reader is on, or to a hidden page. `href` is the attribute as written,
 * and `here` the page's own address.
 */
export function previewSlug(href, here) {
	if (!href.startsWith(`${BASE}/`)) return null;
	let url;
	let current;
	try {
		current = new URL(here);
		url = new URL(href, current);
	} catch {
		return null;
	}
	if (url.origin !== current.origin) return null;
	const page = (pathname) => pathname.replace(/\/+$/, '');
	if (page(url.pathname) === page(current.pathname)) return null;
	const rest = url.pathname.slice(BASE.length + 1);
	if (rest === 'downloads' || rest.startsWith('downloads/')) return null;
	let slug;
	try {
		slug = decodeURIComponent(page(rest));
	} catch {
		return null;
	}
	// A door (docs/specs/hidden-records.md) must not show itself. The index has
	// no hidden page anyway; leaving here means a door doesn't even fetch it,
	// and a tap on one isn't held while it loads.
	return slug && !isHiddenSlug(slug) ? slug : null;
}
