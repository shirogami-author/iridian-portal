// The link preview index (docs/specs/link-previews.md), built once at build
// time: one entry per listed page except the landing page, keyed by its
// slug, with the fields `previewOf` gives (title, first badge, one-line
// description) and, for a page with a portrait, a small thumbnail.
//
// The catalog has no hidden page (docs/specs/hidden-records.md), so none is
// here: the file would give its address away, and a door would get a card.
//
// Nothing else goes in: every field is something the target page already
// shows, so the cards show on one page only what another page publishes.
// check-site checks the file (scripts/check-site.mjs).

import { getImage } from 'astro:assets';
import { INDEX_SLUG } from '../lib/model.mjs';
import { catalog, portraitOf, previewOf } from '../site/catalog.mjs';

/** The thumbnail: twice the size the card shows it at, cropped like the landing page's portraits. */
const THUMB = { width: 96, height: 120, fit: 'cover', position: 'top', format: 'webp' };

export async function GET() {
	const { entries } = await catalog();
	const index = {};
	for (const entry of [...entries].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
		if (entry.id === INDEX_SLUG) continue;
		const preview = previewOf(entry);
		const portrait = portraitOf(entry);
		if (portrait) preview.p = (await getImage({ src: portrait, ...THUMB })).src;
		index[entry.id] = preview;
	}
	return new Response(JSON.stringify(index), { headers: { 'Content-Type': 'application/json' } });
}
