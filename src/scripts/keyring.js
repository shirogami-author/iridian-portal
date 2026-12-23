// What the search box (src/scripts/words.js) and the seal
// (src/scripts/sealed.js) share (docs/specs/hidden-records.md): fetching the
// public files, and keeping a page's key in this tab until it closes.
//
// Nothing here throws, or writes to the console: with a file missing or
// storage turned off, the page works as if this feature weren't there.

import { isKey, keyItem } from '../lib/hidden.mjs';

/**
 * A JSON file from this site, or null when it can't be had: a network error,
 * a missing file, or one `isSound` refuses. Always checked with the server,
 * so a word that changed works as soon as the site is deployed.
 */
export async function getJson(url, isSound) {
	try {
		const response = await fetch(url, { credentials: 'same-origin', cache: 'no-cache' });
		const data = response.ok ? await response.json() : null;
		return isSound(data) ? data : null;
	} catch {
		return null;
	}
}

/** A loader that keeps what it got, and tries again next time if it got nothing. */
export function keep(load) {
	let kept = null;
	return () => {
		kept ??= load().then((data) => {
			if (data === null) kept = null;
			return data;
		});
		return kept;
	};
}

/** sessionStorage, or null where the browser refuses it (reading the property can throw). */
function storage() {
	try {
		return globalThis.sessionStorage ?? null;
	} catch {
		return null;
	}
}

// Beside a page's key: that its seal has been broken in this tab, so it
// isn't seen to break again on every visit.
const brokenItem = (token) => `${keyItem(token)}:broken`;

/** What this tab knows of a page: `{ key, broken }`. The key is null when it has none. */
export function recall(token) {
	try {
		const key = storage()?.getItem(keyItem(token)) ?? null;
		return { key: isKey(key) ? key : null, broken: storage()?.getItem(brokenItem(token)) === '1' };
	} catch {
		return { key: null, broken: false };
	}
}

/** Keep a page's key until the tab closes. Without storage, the word is asked for again. */
export function remember(token, key, { broken = false } = {}) {
	try {
		storage()?.setItem(keyItem(token), key);
		if (broken) storage()?.setItem(brokenItem(token), '1');
	} catch {
		// Full, or refused.
	}
}

/** Forget a page's key: its word has changed. */
export function forget(token) {
	try {
		storage()?.removeItem(keyItem(token));
		storage()?.removeItem(brokenItem(token));
	} catch {
		// Nothing was kept.
	}
}
