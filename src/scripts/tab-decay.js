// The browser tab of a page with the `corrupted` effect
// (docs/specs/effects-that-spread.md): while the reader is on another tab,
// about a third of the letters in the page's title are blanked out, a
// different third each time. The title is whole again when they come back.
//
// Loaded from src/components/MarkdownContent.astro as a bundled module, only
// on such a page. It runs whatever the motion setting: nothing on screen
// moves, and the tab's text changes only while the reader is elsewhere.

import { SITE_TITLE } from '../lib/model.mjs';

const SUFFIX = ` | ${SITE_TITLE}`;
const BLANK = '█';

/**
 * A title with about a third of its letters blanked (at least one, if it has
 * any). The site's name at the end is never touched.
 */
export function decay(title, random = Math.random) {
	const end = title.endsWith(SUFFIX) ? title.length - SUFFIX.length : title.length;
	const letters = [...title.slice(0, end).matchAll(/\p{L}\p{M}*/gu)];
	const lost = new Set();
	const count = Math.min(letters.length, Math.max(1, Math.round(letters.length / 3)));
	while (lost.size < count) lost.add(letters.splice(Math.floor(random() * letters.length), 1)[0].index);
	return title.slice(0, end).replace(/\p{L}\p{M}*/gu, (letter, at) => (lost.has(at) ? BLANK : letter)) + title.slice(end);
}

/** Decay the document's title while it's hidden. */
export function watchTab(doc, win) {
	const title = doc.title;
	// Following a link hides the page too, just after `pagehide`. The reader is
	// leaving, not looking away, so the title they'd see in their history stays.
	let leaving = false;
	win.addEventListener('pagehide', () => {
		leaving = true;
	});
	win.addEventListener('pageshow', () => {
		leaving = false;
	});
	doc.addEventListener('visibilitychange', () => {
		if (!doc.hidden) doc.title = title;
		else if (!leaving) doc.title = decay(title);
	});
}
