// Hidden records (docs/specs/hidden-records.md): words of power, the keys
// they derive, and what those keys encrypt.
//
// One module, shared by the sync (which writes the private keys file), the
// site's build (the public word index, and the sealed records), and the
// browser (the search box and the seal). So it uses Web Crypto and nothing
// else: no Node module, no dependency.
//
// What each file holds:
//
//   assets/hidden.json   the keys file, in the private content repo: each
//                        hidden page's address and the keys of its words.
//                        Never a word
//   /words.json          the word index, public: one entry per word, the
//                        page's address encrypted under that word's key
//   /sealed/<token>.json a sealed record's HTML, encrypted under its one
//                        word's key
//
// A key is passed around as base64url text, as the keys file and the
// browser's sessionStorage hold it. Nothing here prints, and no error carries
// a word or a key.

import { BASE, HIDDEN_FOLDER, TOKEN_LENGTH, slugToHref, tokenOf } from './model.mjs';

/**
 * PBKDF2's iteration count: what one guess at a word costs. About a quarter
 * of a second on a mid-range phone. Both files carry the count they were
 * made with, so it can change here without breaking what's deployed.
 */
export const ITERATIONS = 200_000;
/** Counts a file may carry. The upper end keeps a bad file from hanging a browser. */
const MIN_ITERATIONS = 1_000;
const MAX_ITERATIONS = 5_000_000;

const SALT_BYTES = 16;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** How many letters and digits a word may have, normalized. */
export const MIN_WORD = 5;
export const MAX_WORD = 80;

export const WORDS_HREF = `${BASE}/words.json`;
export const sealedHref = (token) => `${BASE}/sealed/${token}.json`;
export const hiddenHref = (token) => slugToHref(`${HIDDEN_FOLDER}/${token}`);
/** The sessionStorage item that keeps a page's key until the tab closes. */
export const keyItem = (token) => `portal-key:${token}`;

// ---------------------------------------------------------------------------
// base64url

export function toBase64url(bytes) {
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The bytes of base64url text, or null if it isn't exactly what `toBase64url` writes. */
export function fromBase64url(text) {
	if (typeof text !== 'string' || !/^[\w-]*$/.test(text) || text.length % 4 === 1) return null;
	const bytes = Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
	return toBase64url(bytes) === text ? bytes : null;
}

const hasBytes = (text, length) => fromBase64url(text)?.length === length;
export const isKey = (text) => hasBytes(text, KEY_BYTES);
const isSalt = (text) => hasBytes(text, SALT_BYTES);
const isCount = (n) => Number.isInteger(n) && n >= MIN_ITERATIONS && n <= MAX_ITERATIONS;

// ---------------------------------------------------------------------------
// Words and tokens

/**
 * A word as it's compared: its letters and digits, in lowercase, without
 * accents. Capitals, punctuation, and spaces don't matter, so "The tide—keeps
 * its own ledger!" and "the tide keeps its own ledger" are the same word, and
 * so are "harbor-master" and "harbor master". Normalizing twice changes
 * nothing.
 */
export function normalizeWord(text) {
	return String(text)
		.normalize('NFKD')
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]/gu, '')
		.normalize('NFKC');
}

/** Why a word can't be one: `short`, `long`, or null when it can. */
export function wordProblem(text) {
	const count = [...normalizeWord(text)].length;
	return count < MIN_WORD ? 'short' : count > MAX_WORD ? 'long' : null;
}

const randomBytes = (length) => crypto.getRandomValues(new Uint8Array(length));

export const newSalt = () => toBase64url(randomBytes(SALT_BYTES));

/** A new hidden page's token. Bytes past the last whole run of 36 are skipped, so every character is equally likely. */
export function newToken() {
	const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
	let token = '';
	while (token.length < TOKEN_LENGTH) {
		for (const byte of randomBytes(TOKEN_LENGTH)) if (byte < 252 && token.length < TOKEN_LENGTH) token += alphabet[byte % 36];
	}
	return token;
}

// ---------------------------------------------------------------------------
// Keys and encryption

const utf8 = (text) => new TextEncoder().encode(text);

/** A word's key: PBKDF2-SHA-256 of the normalized word, 32 bytes. Slow on purpose. */
export async function deriveKey(word, { salt, iterations }) {
	const material = await crypto.subtle.importKey('raw', utf8(normalizeWord(word)), 'PBKDF2', false, ['deriveBits']);
	const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromBase64url(salt), iterations }, material, KEY_BYTES * 8);
	return toBase64url(new Uint8Array(bits));
}

/**
 * Encrypt text under a key: AES-256-GCM, as base64url of the IV and the
 * ciphertext. The IV comes from the text and the key (HMAC-SHA-256), so the
 * same text gives the same result in every build, and no IV repeats under
 * one key for two different texts.
 */
export async function encrypt(text, key) {
	const raw = fromBase64url(key);
	const plain = utf8(text);
	const mac = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const iv = new Uint8Array(await crypto.subtle.sign('HMAC', mac, plain)).slice(0, IV_BYTES);
	const aes = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
	const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, plain));
	const out = new Uint8Array(IV_BYTES + cipher.length);
	out.set(iv);
	out.set(cipher, IV_BYTES);
	return toBase64url(out);
}

/** The text `encrypt` was given, or null when the key is wrong or the data was changed. */
export async function decrypt(data, key) {
	const bytes = fromBase64url(data);
	const raw = fromBase64url(key);
	if (!bytes || bytes.length < IV_BYTES + TAG_BYTES || raw?.length !== KEY_BYTES) return null;
	const aes = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
	try {
		const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, IV_BYTES) }, aes, bytes.slice(IV_BYTES));
		return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(plain);
	} catch {
		return null;
	}
}

const plainObject = (data) => data !== null && typeof data === 'object' && !Array.isArray(data);
const onlyFields = (data, fields) => plainObject(data) && Object.keys(data).length === fields.length && fields.every((f) => Object.hasOwn(data, f));

// ---------------------------------------------------------------------------
// The keys file (private)

/**
 * What's wrong with a keys file, as codes (`[]` when it's sound):
 *
 * - `keys:schema`: not the file's shape;
 * - `keys:sealed`: a sealed record without exactly one key;
 * - `keys:duplicate`: a page listed twice, or a key given twice.
 */
export function keysProblems(data) {
	if (!onlyFields(data, ['version', 'salt', 'iterations', 'pages']) || data.version !== 1 || !isSalt(data.salt) || !isCount(data.iterations) || !Array.isArray(data.pages)) return ['keys:schema'];
	const shaped = data.pages.every((p) => onlyFields(p, ['page', 'sealed', 'keys']) && tokenOf(p.page) && typeof p.sealed === 'boolean' && Array.isArray(p.keys) && p.keys.every(isKey));
	if (!shaped) return ['keys:schema'];
	const problems = [];
	if (data.pages.some((p) => p.sealed && p.keys.length !== 1)) problems.push('keys:sealed');
	const keys = data.pages.flatMap((p) => p.keys);
	if (new Set(keys).size < keys.length || new Set(data.pages.map((p) => p.page)).size < data.pages.length) problems.push('keys:duplicate');
	return problems;
}

/** The keys file of a site with nothing hidden, for a content repo that has none yet. */
export const NO_KEYS = Object.freeze({ version: 1, salt: toBase64url(new Uint8Array(SALT_BYTES)), iterations: ITERATIONS, pages: Object.freeze([]) });

// ---------------------------------------------------------------------------
// The word index (public)

const entryText = (token) => JSON.stringify({ go: hiddenHref(token) });
/** Every entry is this long, so its length says nothing about its page. */
const ENTRY_BYTES = IV_BYTES + utf8(entryText('0'.repeat(TOKEN_LENGTH))).length + TAG_BYTES;

/** `/words.json`, from the keys file: one entry per word, sorted, so the order says nothing. */
export async function wordIndex({ salt, iterations, pages }) {
	const entries = await Promise.all(pages.flatMap(({ page, keys }) => keys.map((key) => encrypt(entryText(tokenOf(page)), key))));
	return { v: 1, salt, iterations, entries: entries.sort() };
}

/** True for a well-formed word index. */
export function isWordIndex(data) {
	return onlyFields(data, ['v', 'salt', 'iterations', 'entries']) && data.v === 1 && isSalt(data.salt) && isCount(data.iterations) && Array.isArray(data.entries) && data.entries.every((e) => hasBytes(e, ENTRY_BYTES));
}

/** The token of the page a key leads to, or null. A destination that isn't a hidden page is ignored. */
export async function findPage(index, key) {
	for (const entry of index.entries) {
		const text = await decrypt(entry, key);
		if (text === null) continue;
		try {
			const { go } = JSON.parse(text);
			const token = tokenOf(String(go).slice(BASE.length + 1, -1));
			if (token && go === hiddenHref(token)) return token;
		} catch {
			// Not an entry of ours.
		}
	}
	return null;
}

// ---------------------------------------------------------------------------
// Sealed records (public, encrypted)

/** `/sealed/<token>.json`: a record's HTML under its key. */
export const sealRecord = async (html, key) => ({ v: 1, data: await encrypt(html, key) });

/** True for a well-formed sealed file. */
export function isSealedRecord(data) {
	return onlyFields(data, ['v', 'data']) && data.v === 1 && (fromBase64url(data.data)?.length ?? 0) > IV_BYTES + TAG_BYTES;
}

/** The record's HTML, or null when the key is wrong. */
export const openRecord = async (data, key) => (isSealedRecord(data) ? decrypt(data.data, key) : null);
