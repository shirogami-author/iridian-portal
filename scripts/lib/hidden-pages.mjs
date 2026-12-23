// Hidden pages, on the sync's side (docs/specs/hidden-records.md): which
// notes the DM's rulings hide, which words lead to them, and the private keys
// file those words derive (`assets/hidden.json` in the content repo). What a
// word and a key are is in src/lib/hidden.mjs, which the site shares.
//
// Words never leave the vault. `hiddenRulings` returns them apart from
// everything else, for `buildKeys` alone: never put them in the run, the
// state, the report, or a log. Warnings name notes, for the private report;
// logs give their number.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ITERATIONS, NO_KEYS, deriveKey, keysProblems, newSalt, normalizeWord, wordProblem } from '../../src/lib/hidden.mjs';

/** The keys file's path in the content repo. */
export const KEYS_FILE = path.join('assets', 'hidden.json');

/**
 * What the Policy's `unlisted`, `sealed`, and `word` rulings come to.
 *
 * @param {ReturnType<typeof import('./policy.mjs').parsePolicy>} policy
 *   the raw vault's Policy: the sanitized one has no words
 * @param {object} o
 * @param {(target: string) => string | null} o.resolveTitle  a ruling's
 *   target as the note's title, or null when no such note can be a page
 * @param {Set<string>} [o.excluded]  notes the Policy excludes, which beats
 *   everything here
 * @param {(note: string) => boolean} [o.cannotHide]  true for session, hero,
 *   and party notes and the landing page: a ruling on one is ignored, with a
 *   warning, so a mistake can't take the page down
 * @returns {{
 *   access: Record<string, 'unlisted' | 'sealed'>,
 *   words: Map<string, string[]>,
 *   unsealable: Record<string, number>,
 *   warnings: { code: string, note: string }[],
 * }}
 *   `access` by note; `words` by note, normalized (private); `unsealable`,
 *   the sealed notes without exactly one word, whose pages are held
 *   (`access:sealed-word`), with how many each has; and the warnings:
 *
 *   - `access:form`: a ruling that looks meant for a hidden page but doesn't
 *     fit the form. It does nothing, and the generator isn't shown it;
 *   - `words:repeated`: another ruling has a word of power in its text. The
 *     generator isn't shown that one either;
 *   - `access:unknown-note`: it names no note that can be a page;
 *   - `access:ineligible`: the page can't be hidden (`cannotHide`);
 *   - `words:listed`: a word for a page that isn't hidden;
 *   - `words:short`, `words:long`: too few letters and digits, or too many;
 *   - `words:duplicate`: another note has the word already.
 */
export function hiddenRulings(policy, { resolveTitle, excluded = new Set(), cannotHide = () => false }) {
	const access = {};
	const words = new Map();
	const warnings = [];
	const warn = (code, note) => {
		if (!warnings.some((w) => w.code === code && w.note === note)) warnings.push({ code, note });
	};
	/** The note a ruling is about, or null when the ruling does nothing. */
	const subject = (target) => {
		const note = resolveTitle(target);
		if (!note) warn('access:unknown-note', target);
		return note && !excluded.has(note) ? note : null;
	};

	for (const { target, repeats } of policy.hiddenForm) warn(repeats ? 'words:repeated' : 'access:form', resolveTitle(target) ?? target);
	for (const { target, access: value } of policy.access) {
		const note = subject(target);
		if (!note) continue;
		if (cannotHide(note)) warn('access:ineligible', note);
		else if (access[note] !== 'sealed') access[note] = value;
	}
	const owner = new Map();
	for (const { target, phrase } of policy.words) {
		const note = subject(target);
		if (!note) continue;
		const word = normalizeWord(phrase);
		const problem = wordProblem(word);
		if (!Object.hasOwn(access, note)) warn('words:listed', note);
		else if (problem) warn(`words:${problem}`, note);
		else if (!owner.has(word)) {
			owner.set(word, note);
			words.set(note, [...(words.get(note) ?? []), word]);
		} else if (owner.get(word) !== note) warn('words:duplicate', note);
	}
	const unsealable = {};
	for (const [note, value] of Object.entries(access)) {
		const count = words.get(note)?.length ?? 0;
		if (value === 'sealed' && count !== 1) unsealable[note] = count;
	}
	return { access, words, unsealable, warnings };
}

/**
 * The keys file for the pages that compiled. The salt is the previous file's,
 * so unchanged rulings give the same bytes. Returns null when nothing is
 * hidden and there was no file: the content repo gets one only when it needs
 * one.
 *
 * @param {object} o
 * @param {{ note: string, slug: string, data: object }[]} o.pages
 * @param {Map<string, string[]>} o.words  from `hiddenRulings`
 * @param {object | null} [o.previous]  the content repo's keys file
 */
export async function buildKeys({ pages, words, previous = null, iterations = ITERATIONS }) {
	const hidden = pages.filter((p) => p.data.access !== undefined).sort((a, b) => (a.slug < b.slug ? -1 : 1));
	if (hidden.length === 0 && !previous) return null;
	const salt = previous?.salt ?? newSalt();
	const entries = [];
	for (const { note, slug, data } of hidden) {
		const keys = await Promise.all((words.get(note) ?? []).map((word) => deriveKey(word, { salt, iterations })));
		entries.push({ page: slug, sealed: data.access === 'sealed', keys: keys.sort() });
	}
	const file = { version: 1, salt, iterations, pages: entries };
	const [problem] = keysProblems(file);
	// The checks hold a sealed record without its one word, so this is a bug.
	if (problem) throw Object.assign(new Error('the keys file is not sound'), { code: problem });
	return file;
}

/** A keys file's text, or null for one that can't be read or isn't sound (a new one replaces it). */
export function parseKeys(text) {
	try {
		const data = JSON.parse(text);
		return keysProblems(data).length === 0 ? data : null;
	} catch {
		return null;
	}
}

export const formatKeys = (keys) => `${JSON.stringify(keys, null, 2)}\n`;

/** The content tree's keys file, or null. */
export async function readKeys(contentDir) {
	return parseKeys(await readFile(path.join(contentDir, KEYS_FILE), 'utf8').catch(() => null));
}

/**
 * Write the keys file into a content tree, if it changed. Returns whether it
 * did. With nothing to write, a file that can't be read is replaced by an
 * empty one, since the build would refuse it.
 */
export async function writeKeys(contentDir, keys) {
	const file = path.join(contentDir, KEYS_FILE);
	const before = await readFile(file, 'utf8').catch(() => null);
	if (!keys && (before === null || parseKeys(before))) return false;
	const text = formatKeys(keys ?? { ...NO_KEYS, salt: newSalt() });
	if (before === text) return false;
	await mkdir(path.dirname(file), { recursive: true });
	await writeFile(file, text);
	return true;
}

/** Counts for a log line: never names, addresses, or words. */
export const hiddenCounts = (keys) => ({
	pages: keys?.pages.length ?? 0,
	sealed: keys?.pages.filter((p) => p.sealed).length ?? 0,
	words: keys?.pages.reduce((n, p) => n + p.keys.length, 0) ?? 0,
});
const s = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
export const hiddenLine = ({ pages, sealed, words }) => `${s(pages, 'hidden page')} (${sealed} sealed), ${s(words, 'word')}`;
