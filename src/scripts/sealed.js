// A sealed record (docs/specs/hidden-records.md): its seal, the prompt for
// its word, and opening it. The page arrives with its title, badges,
// description, and seal, and an empty content area; the record itself is
// /sealed/<token>.json, encrypted under the key its word derives.
//
// - A key this tab already holds (from the search box, or an earlier visit)
//   is tried first. If it no longer fits, it's forgotten.
// - Otherwise the reader is asked for the word. There's no lockout and no
//   counting: a wrong word only leaves the seal as it was.
// - The opened record is set with `innerHTML`, the one place the portal does
//   so. It's this site's own build output, which check-site checked before it
//   was sealed, and AES-GCM refuses anything changed since.
//
// The prompt is built here, not in the page: it does nothing without
// JavaScript. Loaded from src/components/MarkdownContent.astro as a bundled
// module, only on a sealed record. Styles are in src/styles/portal.css.

import { WORDS_HREF, deriveKey, isSealedRecord, isWordIndex, normalizeWord, openRecord, sealedHref, wordProblem } from '../lib/hidden.mjs';
import { HIDDEN_TEXT } from '../site/hidden-text.mjs';
import { el } from './card.js';
import { forget, getJson, keep, recall, remember } from './keyring.js';

/** What came of trying a word or a key, when the record didn't open. */
export const HOLDS = 'holds';
export const AWAY = 'away';

/** Try a key on a record. Gives `{ html, key }`, HOLDS, or AWAY when the record can't be had. */
export async function tryKey(key, { record }) {
	const data = await record();
	if (!data) return AWAY;
	const html = await openRecord(data, key);
	return html === null ? HOLDS : { html, key };
}

/** Try a word, the same way. One that can't be a word of power is refused without asking for anything. */
export async function tryWord(word, { index, record, derive = deriveKey }) {
	if (wordProblem(word)) return HOLDS;
	const words = await index();
	return words ? tryKey(await derive(word, words), { record }) : AWAY;
}

// There's nothing to do about an error in the browser's own crypto but say
// the record can't be had.
const settle = (attempt) => attempt.catch(() => AWAY);

/** Try the key this tab holds. One that no longer fits is forgotten: the record's word has changed. */
export async function tryHeld(token, key, files) {
	const result = await settle(tryKey(key, files));
	if (result === HOLDS) forget(token);
	return result;
}

/**
 * Take the reader's words. Returns `submit(word)`; `tell` gets what came of
 * the latest one. A word given while an older one is still being tried takes
 * its place. An empty word is nothing to try.
 */
export function takeWords({ attempt, tell }) {
	let turn = 0;
	return async function submit(word) {
		if (normalizeWord(word) === '') return;
		turn += 1;
		const mine = turn;
		const result = await settle(attempt(word));
		if (mine === turn) tell(result);
	};
}

/** ms a message is gone for before it's given again, so that it's announced again. */
const BREATH = 150;

/** The prompt: a labelled box, a button, and a line for what comes of it. */
function buildPrompt() {
	const form = el('form', 'portal-seal__prompt');
	const label = el('label', 'portal-seal__label');
	label.textContent = HIDDEN_TEXT.speak;
	label.htmlFor = 'portal-seal-word';
	const input = el('input', 'portal-seal__word');
	input.id = 'portal-seal-word';
	input.type = 'text';
	input.autocomplete = 'off';
	input.autocapitalize = 'none';
	input.spellcheck = false;
	input.enterKeyHint = 'go';
	const button = el('button', 'portal-seal__break');
	button.type = 'submit';
	button.textContent = HIDDEN_TEXT.breakSeal;
	const said = el('p', 'portal-seal__said');
	said.setAttribute('role', 'status');
	form.append(label, input, button, said);
	return { form, input, said };
}

/** Move focus to a record's first block, so a keyboard or a screen reader goes on from there. */
function focusStart(area) {
	const first = area.firstElementChild;
	// Starlight wraps a heading with its anchor link: the heading is the start.
	const start = first?.classList.contains('sl-heading-wrapper') ? first.firstElementChild : first;
	if (!start) return;
	start.tabIndex = -1;
	start.addEventListener('blur', () => start.removeAttribute('tabindex'), { once: true });
	start.focus();
}

/** Scroll to the heading the address names: it wasn't there when the page loaded. */
function followHash(doc) {
	try {
		if (location.hash) doc.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
	} catch {
		// Not a well-formed address.
	}
}

/** Watch over the page's seal. */
export async function watchSeal(doc) {
	const seal = doc.querySelector('.portal-seal[data-seal]');
	const area = doc.querySelector('.sl-markdown-content');
	const token = seal?.dataset.seal;
	// A build that hasn't been sealed (`npm run dev`) still has its text.
	if (!token || !area || area.childElementCount > 0 || !globalThis.crypto?.subtle) return;
	const files = {
		index: keep(() => getJson(WORDS_HREF, isWordIndex)),
		record: keep(() => getJson(sealedHref(token), isSealedRecord)),
	};

	function open({ html, key }, { broken = false, focus = false } = {}) {
		area.innerHTML = html;
		area.classList.add('portal-record');
		remember(token, key, { broken: true });
		// A reader who has just spoken the word starts at the record's start, even
		// when the address names a heading: a link into a sealed record never
		// carries one, so it's left over from an earlier visit. On a reload, or on
		// arriving with the key, there's no focus to move, and the heading is where
		// they were.
		if (focus) focusStart(area);
		if (broken) seal.remove();
		if (!focus) followHash(doc);
		if (broken) return;
		// The seal breaks, then goes. With reduced motion nothing is animated,
		// so it goes at once.
		seal.replaceChildren(seal.querySelector('.portal-seal__wax'));
		seal.classList.add('portal-seal--broken');
		Promise.allSettled(seal.getAnimations({ subtree: true }).map((a) => a.finished)).then(() => seal.remove());
	}

	const held = recall(token);
	let first = null;
	if (held.key) {
		// A seal already broken in this tab isn't shown whole while the record loads.
		seal.hidden = held.broken;
		first = await tryHeld(token, held.key, files);
		if (first.html !== undefined) return open(first, { broken: held.broken });
		seal.hidden = false;
	}

	const { form, input, said } = buildPrompt();
	let timer = 0;
	const say = (text) => {
		clearTimeout(timer);
		said.textContent = '';
		timer = setTimeout(() => {
			said.textContent = text;
		}, BREATH);
	};
	const submit = takeWords({
		attempt: (word) => tryWord(word, files),
		tell: (result) => (result.html !== undefined ? open(result, { focus: true }) : say(HIDDEN_TEXT[result])),
	});
	form.addEventListener('submit', (event) => {
		event.preventDefault();
		input.focus({ preventScroll: true });
		submit(input.value);
	});
	seal.append(form);
	if (first === AWAY) say(HIDDEN_TEXT.away);
}
