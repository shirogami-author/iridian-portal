// Words of power (docs/specs/hidden-records.md): a word typed into the search
// box can lead to a hidden page. Half a second after the reader stops typing,
// the term derives a key, and the key is tried on every entry of the word
// index (/words.json). If one opens, a line and a link appear above
// Pagefind's results.
//
// - Nothing is sent anywhere: the term is worked on in the browser. The
//   index is fetched once, on the first typing.
// - Pagefind's interface is never changed. It loads late and redraws its
//   results, so the answer sits beside them, in the form that holds the
//   search box, which Pagefind draws once. Between the box and the results,
//   it's also the next thing Tab reaches after the box and its clear button.
// - With no index, no entries, or no `crypto.subtle`, search works exactly
//   as it would without this script.
//
// Loaded from src/components/Search.astro, on every page.

import { WORDS_HREF, deriveKey, findPage, hiddenHref, isWordIndex, normalizeWord, wordProblem } from '../lib/hidden.mjs';
import { HIDDEN_TEXT } from '../site/hidden-text.mjs';
import { el } from './card.js';
import { getJson, remember } from './keyring.js';

/** How long the reader must stop typing for, in ms. */
const PAUSE = 500;

/**
 * Listen to a search box. Returns `hear(term)`, to call whenever the term
 * may have changed. `answer` is called with `{ token, key }` when a term
 * leads to a page, and with null when the term is no longer that one.
 *
 * Only the latest term is ever answered: a slow derivation for an older one
 * is kept, in case it's typed again, but not shown.
 */
export function listen({ load, answer, derive = deriveKey, find = findPage, pause = PAUSE }) {
	const sought = new Map(); // a word → what it leads to, as a promise
	let index = null; // the fetch, started once
	let word = '';
	let turn = 0;
	let timer = 0;

	async function seek(text) {
		try {
			const words = await index;
			if (!words || words.entries.length === 0) return null;
			const key = await derive(text, words);
			const token = await find(words, key);
			return token ? { token, key } : null;
		} catch {
			return null;
		}
	}

	return function hear(term) {
		const next = normalizeWord(term);
		if (next === word) return;
		word = next;
		turn += 1;
		clearTimeout(timer);
		answer(null);
		if (next === '') return;
		index ??= load();
		if (wordProblem(next)) return;
		const mine = turn;
		timer = setTimeout(async () => {
			if (!sought.has(next)) sought.set(next, seek(next));
			const found = await sought.get(next);
			if (found && mine === turn) answer(found);
		}, pause);
	};
}

/** The answer: a line of text and one link. Following it hands the page its key. */
export function answerCard({ token, key }) {
	const card = el('div', 'portal-answer__card');
	const line = el('p', 'portal-answer__line');
	line.textContent = HIDDEN_TEXT.answer;
	const link = el('a', 'portal-answer__link');
	link.href = hiddenHref(token);
	link.textContent = HIDDEN_TEXT.follow;
	link.addEventListener('click', () => remember(token, key));
	card.append(line, link);
	return card;
}

/** Listen to the page's search dialog. */
export function watchSearch(doc) {
	const dialog = doc.querySelector('site-search dialog');
	if (!dialog || !globalThis.crypto?.subtle) return;
	const box = () => dialog.querySelector('.pagefind-ui__search-input');

	// The answer's place: always there once the reader has typed, and empty
	// until there's an answer, so a screen reader announces what appears in it.
	const place = el('div', 'portal-answer');
	place.setAttribute('role', 'status');
	const settle = () => {
		const results = dialog.querySelector('.pagefind-ui__drawer');
		if (results && results.previousElementSibling !== place) results.before(place);
	};

	const hear = listen({
		load: () => getJson(WORDS_HREF, isWordIndex),
		answer: (found) => {
			settle();
			place.replaceChildren(...(found ? [answerCard(found)] : []));
		},
	});
	const check = () => hear(box()?.value ?? '');
	// Escape and the clear button empty the box with no input event, a moment
	// after the key or the click.
	const checkSoon = () => setTimeout(check);
	dialog.addEventListener('input', check);
	dialog.addEventListener('click', checkSoon);
	dialog.addEventListener('keydown', checkSoon);
	dialog.addEventListener('close', checkSoon);
}
