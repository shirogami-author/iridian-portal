// The effect stylesheet (docs/specs/effects-that-spread.md), built once at
// build time: a page's effect spreads to every link to it, on every page, and
// to its link preview card. Each rule's selectors list the pages that carry
// the effect, in each form a link to them takes.
//
// A hidden page (docs/specs/hidden-records.md) is left out: the file would
// give its address away, and a door that glitched would show itself.
//
// Nothing here is new: each address is a built page that already shows its
// effect. With no such page the file is empty, so the link in every page's
// head (astro.config.mjs) never breaks. check-site checks the file.

import { effectLinksCss } from '../lib/effect-links.mjs';
import { isHiddenSlug } from '../lib/model.mjs';
import { catalog } from '../site/catalog.mjs';
import template from '../styles/effect-links.css?raw';

export async function GET() {
	const { entries } = await catalog();
	const css = effectLinksCss(template, entries.filter((entry) => !isHiddenSlug(entry.id)).map((entry) => ({ slug: entry.id, effect: entry.data.effect })));
	return new Response(css, { headers: { 'Content-Type': 'text/css' } });
}
