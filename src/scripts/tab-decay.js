// The browser tab of a page whose effect spreads
// (docs/specs/effects-that-spread.md), while the reader is on another tab:
//
// - `corrupted`: about a third of the letters in the page's title are blanked
//   out, a different third each time;
// - `shifting`: a few of them swap for other glyphs.
//
// The title is whole again when they come back.
//
// Loaded from src/components/MarkdownContent.astro as a bundled module, only
// on such a page. It runs whatever the motion setting: nothing on screen
// moves, and the tab's text changes only while the reader is elsewhere.

import { SITE_TITLE } from '../lib/model.mjs';

const SUFFIX = ` | ${SITE_TITLE}`;
const BLANK = '█';
/**
 * What a shifting name's letters swap for, here and in src/styles/portal.css
 * (test/unit/effect-links.test.mjs keeps them the same). All are letters of
 * modern Greek, which iOS, macOS, Android, and Windows each have an interface
 * in, so their own fonts have every one.
 */
export const GLYPHS = [...'ξψλφζθδ'];

/**
 * A title with `count(letters)` of its letters, picked at random, replaced by
 * `put()`: at least one, if it has any. The site's name at the end is never
 * touched.
 */
function replaceLetters(title, count, put, random) {
	const end = title.endsWith(SUFFIX) ? title.length - SUFFIX.length : title.length;
	const letters = [...title.slice(0, end).matchAll(/\p{L}\p{M}*/gu)];
	const lost = new Set();
	const wanted = Math.min(letters.length, Math.max(1, Math.round(count(letters.length))));
	while (lost.size < wanted) lost.add(letters.splice(Math.floor(random() * letters.length), 1)[0].index);
	return title.slice(0, end).replace(/\p{L}\p{M}*/gu, (letter, at) => (lost.has(at) ? put() : letter)) + title.slice(end);
}

/** A title with about a third of its letters blanked. */
export const decay = (title, random = Math.random) => replaceLetters(title, (n) => n / 3, () => BLANK, random);

/** A title with a few of its letters swapped: about a quarter, and never more than four. */
export const slip = (title, random = Math.random) => replaceLetters(title, (n) => Math.min(4, n / 4), () => GLYPHS[Math.floor(random() * GLYPHS.length)], random);

/** Change the document's title while it's hidden, as the page's effect does. */
export function watchTab(doc, win) {
	const change = doc.querySelector('.portal-effect--shifting') ? slip : decay;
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
		else if (!leaving) doc.title = change(title);
	});
}
