// Name normalization for the known-names registry (SPEC §5.5), and loading
// the registry file.
//
// Every name is normalized before it is stored or matched: case-folded, a
// leading "The" removed, apostrophes unified, diacritics folded, and plurals
// folded to the singular. The plural fold is a simple suffix rule applied the
// same way to both sides of a comparison, so it only has to be consistent,
// not linguistically right.

const APOSTROPHES = /[’‘ʼ`´]/g;

function singular(word) {
	if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
	if (word.length > 4 && /(?:s|x|z|ch|sh)es$/.test(word)) return word.slice(0, -2);
	if (word.length > 3 && word.endsWith('s') && !/(?:ss|us|is|'s)$/.test(word)) return word.slice(0, -1);
	return word;
}

/** Normalize a name for storage and matching. */
export function normalizeName(name) {
	const folded = String(name)
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.replace(APOSTROPHES, "'")
		.toLowerCase()
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/^the /, '');
	return folded
		.split(' ')
		.map((word) => word.split('-').map(singular).join('-'))
		.join(' ');
}

/**
 * Load a registry. The file is
 * `{ "names": [{ "name": "…", "note": "…" }], "structural": ["…"] }`.
 *
 * - `note` is the vault note a name belongs to (SPEC §5.5: a match against a
 *   registered variant of the same note is never a hidden-name hit). Plain
 *   strings are accepted too.
 * - `structural` lists vault plumbing titles: index notes and session notes.
 *   They are never hidden names (SPEC §5.5), so bare links to them (a
 *   session citation such as `([[Session 4]])`) are allowed.
 */
export function loadRegistry(json) {
	const entries = (json?.names ?? []).map((e) => (typeof e === 'string' ? { name: e, note: null } : e));
	const names = new Set();
	const notesByName = new Map();
	for (const { name, note } of entries) {
		if (typeof name !== 'string' || name.trim() === '') continue;
		const key = normalizeName(name);
		names.add(key);
		if (note) {
			if (!notesByName.has(key)) notesByName.set(key, new Set());
			notesByName.get(key).add(note);
		}
	}
	const structural = new Set((json?.structural ?? []).filter((n) => typeof n === 'string').map(normalizeName));
	return {
		entries,
		/** True if `name` is a structural title (an index or session note). */
		isStructural: (name) => structural.has(normalizeName(name)),
		/** True if `name` is a registry name. */
		has: (name) => names.has(normalizeName(name)),
		notesFor: (name) => notesByName.get(normalizeName(name)) ?? new Set(),
		/**
		 * True if `name` is known for `note` (SPEC §5.5): registered for that
		 * very note. A name registered for other notes, or with no note at
		 * all, doesn't count: the registry build gives a plain name its note
		 * when exactly one note has it.
		 */
		knownFor(name, note) {
			return notesByName.get(normalizeName(name))?.has(note) ?? false;
		},
		size: names.size,
	};
}
