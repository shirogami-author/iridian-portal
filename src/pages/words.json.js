// The word index (docs/specs/hidden-records.md), built once at build time
// from the staged keys file (src/content/hidden.json, private and
// git-ignored): one entry per word of power, holding its page's address
// encrypted under the key that word derives. Without the word an entry is
// noise, and nothing says which page it leads to, or that two lead to one.
//
// The file is always written, even with no entries. What goes in it, and what
// happens without a sound keys file, is in src/site/word-index.mjs.

import { getCollection } from 'astro:content';
import { isHidden } from '../site/catalog.mjs';
import { publicWordIndex } from '../site/word-index.mjs';

/** The keys file's text, if there is one. Never imported from anything the browser gets. */
const [text] = Object.values(import.meta.glob('/src/content/hidden.json', { eager: true, query: '?raw', import: 'default' }));

export async function GET() {
	const hidden = await getCollection('docs', isHidden);
	const index = await publicWordIndex(text, hidden.map((entry) => entry.id));
	return new Response(JSON.stringify(index), { headers: { 'Content-Type': 'application/json' } });
}
