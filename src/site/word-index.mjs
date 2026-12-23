// What /words.json holds (src/pages/words.json.js), from the staged keys file
// and the hidden pages in this build. It's apart from the endpoint so that it
// can be tested without Astro (test/unit/words.test.mjs).

import { NO_KEYS, keysProblems, wordIndex } from '../lib/hidden.mjs';

/**
 * The public word index. `text` is the keys file's, or undefined when there's
 * none: a site with nothing hidden. `slugs` are the hidden pages in this
 * build. A key whose page isn't among them is left out: that's a page taken
 * down by deleting it, which must still deploy, and its word must lead nowhere.
 *
 * An unsound file throws an error that says nothing but a code, since the
 * build log is public.
 */
export async function publicWordIndex(text, slugs) {
	let keys = text === undefined ? NO_KEYS : null;
	try {
		keys ??= JSON.parse(text);
	} catch {
		// Reported below, without the parser's message, which quotes the file.
	}
	const problems = keysProblems(keys);
	if (problems.length > 0) throw new Error(`words.json: the keys file is not sound (${problems.join(', ')})`);
	const built = new Set(slugs);
	return wordIndex({ ...keys, pages: keys.pages.filter((p) => built.has(p.page)) });
}
