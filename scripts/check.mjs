#!/usr/bin/env node
// Deterministic checks on compiled pages (SPEC §5.9). Any failure holds the
// page.
//
//   node scripts/check.mjs --sources <dir> --manifest <file> \
//     --registry <file> --vault-names <file> --vault-folders <file> \
//     [--mode generator|full] [--hidden-names <file> --real-names <file>] \
//     [--images <file>] [--report <file>] [--verbose]
//
// The sources are compiled in memory (scripts/compile.mjs), then checked:
//
// | Check        | Fails when |
// | ------------ | ---------- |
// | schema       | frontmatter doesn't match; unknown category; page in the wrong folder or slug; two pages share a title or alias |
// | structure    | a DM-only marker, raw `[[`, callout, tag, vault path, or disallowed HTML survives |
// | links        | a bare link targets a non-registry name; an internal link or anchor doesn't resolve; an external link |
// | registry     | a title contains a hidden vault name and isn't registered for its note; an alias isn't registered for its note |
// | hidden names | (full mode) a hidden-name entry appears as whole words on a non-recap page |
// | real names   | (full mode) a real-name entry appears as whole, capitalized words on any page |
// | images       | an image is held, missing, or ambiguous, or a page refers to an asset the image index doesn't publish |
// | files        | a download link isn't to a file the index publishes, or isn't named after its page; (full mode) a linked file's readable text has a hidden or real name |
// | trees        | a skill tree isn't one the index publishes; a skill's text has a wikilink, a URL, HTML, or a DM-only marker; (full mode) a hidden or real name |
// | hidden pages | a sealed record has an image, download, or tree, or doesn't have exactly one word; a page isn't hidden as its ruling says; a link shows a sealed record's heading |
//
// Warnings don't hold a page. They go to the report (and, from M6, the
// auditor's evidence): capitalized proper-noun phrases on generated pages
// that are neither registry names nor in a cited clause
// (`warning:proper-noun`), and hidden names that are also registered for
// another note (`warning:shared-name`).
//
// Generator mode (the mode the generator may run, SPEC §5.8) runs schema,
// structure, links, and registry only. Full mode adds the hidden-name and
// real-name checks; it runs only after the generator has exited, since those
// lists would show it the hidden names (SPEC §5.9). Deterministic pages
// (verbatim recaps) are exempt from the registry and hidden-name checks, but
// not from the real-name check.
//
// `--vault-names` is a JSON list of vault note titles and aliases (strings,
// or `{ name, note }`); in generator mode it must come from the sanitized
// view only. `--vault-folders` is a JSON list of vault folder paths, for the
// vault-path check (empty in generator mode). Both are required (an empty
// list is allowed), so neither check is skipped silently. Full mode also
// requires `--hidden-names` (`{ names: [{ name, note }] }`) and
// `--real-names` (`{ names: [...] }`). `--images` is the private image index
// (scripts/lib/images.mjs); without it, image embeds are stripped.
//
// Prints counts only, unless run with --verbose. The generator's check
// (scripts/generator-check.mjs) prints details for its own pages; that
// output stays private.

import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { BASE, INDEX_SLUG } from '../src/lib/model.mjs';
import { checkCompiledPage, stripCode } from '../src/lib/page-rules.mjs';
import { collectHeadings, compileSources, quietErrors, readJson, readSources, todayUtc } from './compile.mjs';
import { downloadsIn } from './lib/files.mjs';
import { assetsIn, imageResolver } from './lib/images.mjs';
import { loadRegistry, normalizeName } from './lib/names.mjs';
import { skillTexts } from './lib/skill-trees.mjs';
import { treesIn } from '../src/lib/skill-tree.mjs';

export const MODES = ['generator', 'full'];
export const CHECKS = { generator: ['schema', 'structure', 'links', 'registry'], full: ['schema', 'structure', 'links', 'registry', 'hidden-names', 'real-names'] };

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The page with the value of its frontmatter `region` field blanked (only in the frontmatter). */
const withoutRegion = (text) => text.replace(/^---\n[\s\S]*?\n---(?=\n|$)/, (fm) => fm.replace(/^region:.*$/m, 'region:'));
const words = (name) => normalizeName(name).split(' ').filter(Boolean);
// Hyphens split words, on both sides: "Vex-sworn" holds the name "Vex", and a
// hyphenated name matches its words written apart.
const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}'’ʼ]*/gu;
const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', shy: '', zwj: '', zwnj: '' };

/**
 * Text as a reader sees it, for name matching (SPEC §5.9): entities
 * decoded, the allowed inline tags and backslash escapes removed (a tag is
 * a word break), and emphasis markers dropped, so `Mae*lis*`, `Mael&#105;s`, and
 * `Maelis<br>Corrow` all read as the name.
 */
export function readerText(text) {
	return String(text)
		.replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
		.replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(Number(d)))
		.replace(/&([a-z]+);/gi, (m, n) => ENTITY[n.toLowerCase()] ?? m)
		// Only the guard's allowed tags (no attributes) can render; anything
		// else in angle brackets is visible text (an escaped `\<…>`, code).
		.replace(/<\/?(?:br|hr|sup|sub|kbd|mark)\s*\/?>/gi, ' ')
		.replace(/[<>]/g, ' ')
		.replace(/[\p{Cf}\u034F]/gu, '\u0000')
		.replace(/[*_~\\`]/g, '\u0000');
}

/**
 * The words of a text in the two ways a reader may see them: with markup
 * characters and invisible characters dropped (`Mae*lis*` is "Maelis"), and
 * with them as spaces (`Maelis_Corrow` shows both words). The name checks
 * count a hit in either.
 *
 * With `capitalizedOnly`, a word that starts with a lowercase letter is
 * replaced by a marker that matches no name, so only capitalized words can
 * match (the real-name check: a real name that is also an ordinary word).
 */
export function readerWordLists(text, { capitalizedOnly = false } = {}) {
	const marked = readerText(text);
	const word = (w) => (capitalizedOnly && /^\p{Ll}/u.test(w) ? LOWERCASE_WORD : normWord(w));
	const words = (t) => [...t.matchAll(WORD)].map((m) => word(m[0])).filter(Boolean);
	const joined = words(marked.replace(/\u0000/g, ''));
	const apart = words(marked.replace(/\u0000/g, ' '));
	return joined.join(' ') === apart.join(' ') ? [joined] : [joined, apart];
}

/** Stands in for a lowercase word when only capitalized words may match. */
const LOWERCASE_WORD = '\u0001';

/** One word as names are matched: normalized, with a possessive `'s` or `'` dropped. */
const normWord = (w) => normalizeName(w.replace(/['’ʼ](?:s)?$/i, ''));

/** The words of a text, normalized for name matching (markup dropped). */
export function textWords(text) {
	return readerWordLists(text)[0];
}

/**
 * A name's words as `textWords` would see them, without a leading "The".
 * With `capitalizedOnly`, the name's own lowercase words ("of") become the
 * lowercase marker, so it matches text read the same way; a name with no
 * capitalized word keeps its plain key, which fails closed.
 */
const nameKey = (name, { capitalizedOnly = false } = {}) => {
	let key = capitalizedOnly ? readerWordLists(name, { capitalizedOnly: true })[0] : textWords(name);
	if (capitalizedOnly && key.every((w) => w === LOWERCASE_WORD)) key = textWords(name);
	return key[0] === 'the' && key.length > 1 ? key.slice(1) : key;
};

/**
 * Index name entries by their first word, so a page is scanned once.
 * `entries` are `{ name, ...rest }`; returns a matcher that yields every
 * occurrence `{ entry, start, end }` of an entry's words, in order and
 * whole, in a word list. With `capitalizedOnly`, match it against word
 * lists read with `capitalizedOnly` too.
 */
export function nameMatcher(entries, { capitalizedOnly = false } = {}) {
	const byFirst = new Map();
	for (const entry of entries) {
		const key = nameKey(entry.name, { capitalizedOnly });
		if (key.length === 0) continue;
		if (!byFirst.has(key[0])) byFirst.set(key[0], []);
		byFirst.get(key[0]).push({ entry, key });
	}
	return (list) => {
		const hits = [];
		for (let i = 0; i < list.length; i += 1) {
			for (const { entry, key } of byFirst.get(list[i]) ?? []) {
				if (i + key.length <= list.length && key.every((w, k) => list[i + k] === w)) hits.push({ entry, start: i, end: i + key.length });
			}
		}
		return hits;
	};
}

/** A compiled page's text for name matching: frontmatter values and body, without link destinations. */
function pageText(text) {
	// An image reads as nothing where it stands, like the embed it was, so it
	// can't split a name (`Mae![x](…)lis` is still "Maelis"). Its alt text
	// is checked too, on a line of its own at the end.
	const alts = [];
	return (
		String(text)
			.replace(/!\[([^\]\n]*)\]\([^)\n]*\)/g, (_, alt) => {
				alts.push(alt);
				return '\u0000';
			})
			.concat(`\n\n${alts.join('\n\n')}\n`)
			.replace(/\]\([^)\n]*\)/g, '] ')
			.replace(/^lastUpdated:.*$/m, '')
			// A region is slug-shaped (`saltglass-coast/old-town`); hyphens
			// split words anyway, and so do slashes.
			.replace(/^region:.*$/m, (line) => line.replace(/\//g, ' '))
	);
}

// Capitalized words that start sentences or aren't names.
const NOT_NAMES = new Set([
	'i', "i'm", "i'd", "i've", "i'll", 'a', 'an', 'the', 'and', 'but', 'or', 'so', 'if', 'in', 'on', 'at', 'to', 'of', 'for', 'by', 'with', 'from', 'as',
	'after', 'before', 'when', 'while', 'then', 'there', 'their', 'they', 'he', 'she', 'it', 'his', 'her', 'its', 'we', 'our', 'you', 'this', 'that',
	'these', 'those', 'one', 'some', 'no', 'not', 'yes', 'within', 'during', 'inside', 'outside', 'beyond', 'under', 'over', 'through', 'across',
	'against', 'among', 'since', 'until', 'where', 'later', 'soon', 'now', 'once', 'here', 'eventually', 'finally', 'meanwhile', 'together', 'both',
	'each', 'every', 'all', 'many', 'most', 'few', 'several', 'despite', 'although', 'though', 'because', 'unlike', 'like', 'upon', 'into', 'onto',
	'about', 'around', 'near', 'between', 'behind', 'without', 'also', 'still', 'only', 'even', 'just', 'what', 'who', 'whose', 'which', 'how', 'why',
]);
const CONNECTORS = new Set(['of', 'the', 'de', 'du', 'von', 'van', 'and']);
const MAX_PROPER_NOUN_WARNINGS = 20;

/**
 * Proper-noun warnings for a generated page (SPEC §5.9): capitalized phrases
 * in the body that are neither registry names nor in a cited clause (a
 * sentence or list item that links to a session page). Headings, code, and
 * a single capitalized word at the start of a sentence are skipped.
 */
export function properNouns(body, registry) {
	const found = new Set();
	const prose = stripCodeSpans(body);
	for (const rawLine of prose.split('\n')) {
		if (/^\s*(?:#{1,6}\s|:{3,}|\|?\s*:?-{3,})/.test(rawLine)) continue;
		const line = rawLine.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').replace(/^\s*>\s?/, '');
		for (const unit of line.split(/(?<=[.!?;:])\s+/)) {
			if (new RegExp(`\\]\\(${escapeRegExp(BASE)}/sessions/`).test(unit)) continue;
			const text = unit.replace(/\]\([^)\n]*\)/g, ']').replace(/[[\]*_`]/g, '');
			const tokens = [...text.matchAll(WORD)].map((m) => ({ word: m[0], index: m.index }));
			for (let i = 0; i < tokens.length; i += 1) {
				if (!/^\p{Lu}/u.test(tokens[i].word)) continue;
				let j = i + 1;
				while (j < tokens.length && (/^\p{Lu}/u.test(tokens[j].word) || (CONNECTORS.has(tokens[j].word.toLowerCase()) && j + 1 < tokens.length && /^\p{Lu}/u.test(tokens[j + 1].word)))) j += 1;
				let run = tokens.slice(i, j).map((t) => t.word);
				while (run.length > 0 && NOT_NAMES.has(run[0].toLowerCase())) run = run.slice(1);
				const atStart = i === 0 || /[.!?]\s*$/.test(text.slice(0, tokens[i].index).trimEnd().slice(-1));
				i = j - 1;
				if (run.length === 0 || (run.length === 1 && atStart)) continue;
				const phrase = run.join(' ').replace(/['’ʼ]s$/i, '');
				if (registry.has(phrase) || registry.isStructural(phrase)) continue;
				found.add(phrase);
				if (found.size >= MAX_PROPER_NOUN_WARNINGS) return [...found];
			}
		}
	}
	return [...found];
}

/** Body text without fenced code and code spans. */
function stripCodeSpans(body) {
	return String(body)
		.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, '')
		.replace(/`+[^`\n]*`+/g, '');
}

/** True if the word sequence `needle` appears in `haystack`. */
function containsWords(haystack, needle) {
	if (needle.length === 0 || needle.length > haystack.length) return false;
	for (let i = 0; i + needle.length <= haystack.length; i += 1) {
		if (needle.every((w, k) => haystack[i + k] === w)) return true;
	}
	return false;
}

/**
 * Why a skill's text can't be shown, or null (docs/specs/skill-trees.md).
 * The text is plain and rendered escaped, so this is about what it says: a
 * wikilink or Markdown link, a URL, markup, or a DM-only marker means it
 * came from somewhere it shouldn't have.
 */
export function treeTextProblem(text) {
	if (/\[\[|\]\]|!\[|\]\(/.test(text)) return 'link';
	if (/\b(?:https?|ftp|file):\/\//i.test(text) || /\b(?:javascript|vbscript|data|mailto):\S/i.test(text) || /\bwww\.\w/i.test(text)) return 'url';
	if (/<[A-Za-z!?/]|&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i.test(text)) return 'html';
	if (/\[!\s*secret|\bDM[\s_-]+(?:only|notes?)\b|%%/i.test(text)) return 'dm-marker';
	return null;
}

/** Heading ids on a compiled page, as rendered (github-slugger). */
const headingIds = (body) => new Set(collectHeadings(body.split('\n')).values());

/**
 * Check compiled pages.
 *
 * @param {object} options
 * @param {{ note: string, slug: string, text: string }[]} options.pages
 * @param {Record<string, object>} options.manifest
 * @param {ReturnType<typeof loadRegistry>} options.registry
 * @param {(string | { name: string, note: string })[]} options.vaultNames
 *   vault note titles and aliases, with their notes where known (required:
 *   an empty list must be passed explicitly, so the registry check can't be
 *   skipped by accident)
 * @param {string[]} options.vaultFolders  vault folder paths (required, likewise)
 * @param {'generator' | 'full'} [options.mode]
 * @param {{ name: string, note: string }[]} [options.hidden]  the hidden-name
 *   list (required in full mode)
 * @param {string[]} [options.realNames]  the real-name list (required in full mode)
 * @param {Map<string, object[]>} [options.warnings]  filled with warnings per note
 * @param {ReturnType<typeof imageResolver>} [options.images]  the image index;
 *   without it, any image on a page fails (`images:unverified`)
 * @param {Record<string, 'unlisted' | 'sealed'> | null} [options.access]  the
 *   rulings that hide pages, by note (`run.hidden.access`). When given, a page
 *   whose `access` isn't its ruling's fails (`access:mismatch`), so apply
 *   `accessSource` to the sources first
 * @param {Record<string, number> | null} [options.unsealable]  the sealed notes
 *   without exactly one word, and how many each has (`run.hidden.unsealable`):
 *   their pages fail (`access:sealed-word`)
 * @returns {Map<string, { code: string, detail: string }[]>} note → issues (every page has an entry)
 */
export function checkPages({ pages, manifest, registry, vaultNames, vaultFolders, mode = 'generator', hidden, realNames, warnings = new Map(), images = null, access = null, unsealable = null }) {
	if (!MODES.includes(mode)) throw new Error(`unknown mode: ${mode}`);
	if (!Array.isArray(vaultNames) || !Array.isArray(vaultFolders)) throw new Error('vaultNames and vaultFolders are required');
	if (mode === 'full' && (!Array.isArray(hidden) || !Array.isArray(realNames))) throw new Error('full mode needs the hidden-name and real-name lists');
	const results = new Map(pages.map((p) => [p.note, []]));
	const warn = (note, code, detail) => {
		if (!warnings.has(note)) warnings.set(note, []);
		if (!warnings.get(note).some((w) => w.code === code && w.detail === detail)) warnings.get(note).push({ code, detail });
	};
	const parsed = new Map();

	for (const page of pages) {
		const { issues, data, body } = checkCompiledPage(`${page.slug}.md`, page.text);
		results.get(page.note).push(...issues);
		parsed.set(page.note, { data, body, ids: headingIds(body) });
	}

	// Hidden pages (docs/specs/hidden-records.md). None of these codes is
	// revertible: a page that should be hidden or sealed is never kept at an
	// older copy that isn't.
	for (const page of pages) {
		const { data } = parsed.get(page.note);
		if (access && data && data.access !== (Object.hasOwn(access, page.note) ? access[page.note] : undefined)) results.get(page.note).push({ code: 'access:mismatch', detail: '' });
		if (unsealable && Object.hasOwn(unsealable, page.note)) results.get(page.note).push({ code: 'access:sealed-word', detail: String(unsealable[page.note]) });
	}

	// Schema: two pages may not share a title or alias.
	const owners = new Map();
	for (const page of pages) {
		const { data } = parsed.get(page.note);
		if (!data) continue;
		const names = new Set([data.title, ...(Array.isArray(data.aliases) ? data.aliases : [])].filter((n) => typeof n === 'string').map(normalizeName));
		for (const name of names) {
			if (!owners.has(name)) owners.set(name, new Set());
			owners.get(name).add(page.note);
		}
	}
	for (const [, notes] of owners) {
		if (notes.size < 2) continue;
		for (const note of notes) results.get(note).push({ code: 'schema:duplicate-name', detail: [...notes].join(', ') });
	}

	// Skill trees (docs/specs/skill-trees.md): every tree a page shows is
	// one the index publishes now, so a tree held or changed since the page
	// was last compiled (a reverted page) takes the page down with it. Its
	// text is part of the page's.
	const treesOf = new Map(pages.map((p) => [p.note, []]));
	for (const page of pages) {
		for (const hash of new Set(treesIn(parsed.get(page.note).body ?? ''))) {
			if (!images) results.get(page.note).push({ code: 'trees:unverified', detail: hash });
			else if (!images.publishedTree(hash)) results.get(page.note).push({ code: 'trees:missing', detail: hash });
			else treesOf.get(page.note).push(images.treeData(hash));
		}
		for (const tree of treesOf.get(page.note)) {
			for (const skill of skillTexts(tree)) {
				const problem = treeTextProblem(skill.text);
				if (problem) results.get(page.note).push({ code: 'trees:text', detail: problem, skill: skill.name });
			}
		}
	}
	const treeText = (note) => treesOf.get(note).flatMap((tree) => skillTexts(tree).map((s) => s.text)).join('\n\n');

	// Structure: vault folder paths.
	const folderNames = new Set();
	for (const folder of vaultFolders) {
		for (const segment of String(folder).split('/')) if (segment.trim()) folderNames.add(segment.trim());
	}
	const folderPatterns = [...folderNames].map((f) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(f)}/`, 'iu'));
	for (const page of pages) {
		// Site URLs share words with folder names (`/places/`), so link
		// destinations are left out. So is a place's `region`: it comes from
		// the vault folder by design, and the schema check already limits it
		// to slug segments. The rest of the frontmatter is still checked.
		const text = `${withoutRegion(page.text).replace(/\]\([^)\n]*\)/g, ']()')}\n\n${treeText(page.note)}`;
		if (folderPatterns.some((re) => re.test(text))) results.get(page.note).push({ code: 'structure:vault-path', detail: '' });
	}

	// Links: internal links and anchors resolve.
	const bySlug = new Map(pages.map((p) => [p.slug, p.note]));
	for (const page of pages) {
		const { body, ids } = parsed.get(page.note);
		for (const match of body.matchAll(/\]\(\s*<?([^)\s>]*)/g)) {
			const href = match[1];
			let targetNote = page.note;
			let anchor = '';
			if (href.startsWith('#')) anchor = href.slice(1);
			else if (href.startsWith(`${BASE}/downloads/`)) continue; // checked with the files, below
			else if (href.startsWith(`${BASE}/`)) {
				const [pathPart, hash = ''] = href.slice(BASE.length + 1).split('#');
				const slug = pathPart.replace(/\/$/, '') || INDEX_SLUG;
				targetNote = bySlug.get(slug);
				anchor = hash;
				if (!targetNote) {
					results.get(page.note).push({ code: 'links:broken', detail: href });
					continue;
				}
			} else continue; // external links are a structure failure already
			// The compiler never writes this one. A page kept at its last version
			// may have it, from before the other page was sealed.
			if (anchor && targetNote !== page.note && parsed.get(targetNote).data?.access === 'sealed') results.get(page.note).push({ code: 'links:sealed-heading', detail: '' });
			else if (anchor && !parsed.get(targetNote).ids.has(anchor)) results.get(page.note).push({ code: 'links:anchor', detail: href });
		}
	}

	// Images: every asset a page refers to is one the image index publishes,
	// so an image held since the page was last compiled (a reverted page)
	// takes the page down with it.
	for (const page of pages) {
		for (const asset of new Set(assetsIn(page.text))) {
			if (!images) results.get(page.note).push({ code: 'images:unverified', detail: asset });
			else if (!images.published(asset)) results.get(page.note).push({ code: 'images:missing', detail: asset });
		}
		// Alt text is the page title, as the compiler writes it.
		const title = String(parsed.get(page.note).data?.title ?? '').replace(/[[\]\\]/g, '');
		for (const match of stripCode(parsed.get(page.note).body).prose.matchAll(/!\[([^\]\n]*)\]\(/g)) {
			if (match[1] !== title) results.get(page.note).push({ code: 'images:alt', detail: '' });
		}
	}

	// Downloadable files: every download link is to a file the index
	// publishes, named after its page, as the compiler writes it.
	for (const page of pages) {
		for (const d of downloadsIn(page.text)) {
			if (!d.asset) results.get(page.note).push({ code: 'files:link', detail: '' });
			else if (!images) results.get(page.note).push({ code: 'files:unverified', detail: d.asset });
			else if (!images.publishedFile(d.asset)) results.get(page.note).push({ code: 'files:missing', detail: d.asset });
			else if (d.name !== String(page.slug).split('/').at(-1)) results.get(page.note).push({ code: 'files:name', detail: '' });
		}
	}

	// Registry: titles and aliases (SPEC §3.4), note by note. A name the
	// party knows for one note doesn't make it known for another, so a title
	// passes if it's registered for this page's note, or contains no hidden
	// vault name. Plain-string vault names (no note) count by name alone.
	const entries = vaultNames.filter((v) => (typeof v === 'string' ? v.trim() : v?.name?.trim())).map((v) => (typeof v === 'string' ? { name: v, note: null } : v));
	const hiddenish = entries
		.filter((e) => !registry.isStructural(e.name) && !(e.note ? registry.knownFor(e.name, e.note) : registry.has(e.name)))
		.map((e) => words(e.name));
	const registeredFor = (name, note) => registry.knownFor(name, note);
	for (const page of pages) {
		if (manifest[page.note]?.status === 'deterministic') continue;
		const { data } = parsed.get(page.note);
		if (!data) continue;
		if (typeof data.title === 'string' && !registeredFor(data.title, page.note)) {
			const titleWords = words(data.title);
			if (hiddenish.some((h) => containsWords(titleWords, h))) results.get(page.note).push({ code: 'registry:title', detail: data.title });
		}
		for (const alias of Array.isArray(data.aliases) ? data.aliases : []) {
			if (typeof alias === 'string' && !registeredFor(alias, page.note)) results.get(page.note).push({ code: 'registry:alias', detail: alias });
		}
	}

	if (mode === 'full') {
		// Hidden names (SPEC §5.9): any hidden entry, as whole words, on a
		// non-recap page. A hidden name that the party knows for another note
		// is only a warning on other notes' pages: the words are known, and
		// which note they mean is for the auditor. On the hidden note's own
		// page it always holds.
		// A hidden name inside a registered name of the same note (the first
		// name inside a known full name) is that registered name, not a hit.
		const hiddenMatch = nameMatcher(hidden.filter((h) => typeof h?.name === 'string'));
		const registeredMatch = nameMatcher(registry.entries.filter((e) => typeof e.name === 'string' && e.note));
		// A linked file's text is read as a book is: a hidden name counts only
		// where it's written as a name, every capitalized word of it
		// capitalized, as the real-name check reads every page. A long text is
		// full of ordinary words that fold to a hidden name ("berries"); the
		// start of a sentence still counts, which fails closed.
		const hiddenNameMatch = nameMatcher(hidden.filter((h) => typeof h?.name === 'string'), { capitalizedOnly: true });
		const registeredNameMatch = nameMatcher(registry.entries.filter((e) => typeof e.name === 'string' && e.note), { capitalizedOnly: true });
		const realMatch = nameMatcher(realNames.filter((n) => typeof n === 'string').map((name) => ({ name })));
		// Real names (SPEC §5.9): written as a name, every word capitalized,
		// so a real name that is also an ordinary word ("a tense rush")
		// passes. The start of a sentence still counts, which fails closed.
		// The detail stays empty: issue details reach the report and the
		// logs' counts.
		const hasRealName = (text) => readerWordLists(text, { capitalizedOnly: true }).some((list) => realMatch(list).length > 0);
		// Hidden names: a hit on a name the party knows for another note is a
		// warning; any other holds the page.
		const hiddenHits = (text, page, code, { capitalizedOnly = false, extra = {} } = {}) => {
			const [hidden_, registered_] = capitalizedOnly ? [hiddenNameMatch, registeredNameMatch] : [hiddenMatch, registeredMatch];
			const hits = readerWordLists(text, { capitalizedOnly }).flatMap((list) => {
				const registered = registered_(list);
				return hidden_(list).filter((hit) => !registered.some((r) => r.entry.note === hit.entry.note && r.start <= hit.start && r.end >= hit.end));
			});
			const flagged = new Set();
			for (const hit of hits) {
				const { entry } = hit;
				if (flagged.has(entry)) continue;
				flagged.add(entry);
				if (registry.has(entry.name) && entry.note !== page.note) {
					if (!registry.notesFor(entry.name).has(page.note)) warn(page.note, 'warning:shared-name', entry.name);
				} else results.get(page.note).push({ code, detail: entry.name, note: entry.note, ...extra, ...(hidden.some((h) => h.dm && normalizeName(h.name) === normalizeName(entry.name)) ? { dm: true } : {}) });
			}
		};
		for (const page of pages) {
			// Any page, recaps included.
			if (hasRealName(pageText(page.text))) results.get(page.note).push({ code: 'names:real', detail: '' });
			// The files a page links are published with it, so what the checks
			// can read of them meets the same rules (scripts/lib/files.mjs).
			const fileTexts = images ? [...new Set(downloadsIn(page.text).map((d) => d.asset).filter(Boolean))].map((a) => images.fileText(a)).filter((t) => typeof t === 'string') : [];
			for (const text of fileTexts) if (hasRealName(text)) results.get(page.note).push({ code: 'files:real-name', detail: '' });
			// A tree's text is read as the page's own (docs/specs/skill-trees.md).
			// A real name's skill is given by position only: its name may be the hit.
			const skills = treesOf.get(page.note).flatMap(skillTexts);
			for (const skill of skills) if (hasRealName(skill.text)) results.get(page.note).push({ code: 'trees:real-name', detail: '', skill: skill.position });
			if (manifest[page.note]?.status === 'deterministic') continue;
			hiddenHits(pageText(page.text), page, 'names:hidden');
			for (const text of fileTexts) hiddenHits(text, page, 'files:hidden-name', { capitalizedOnly: true });
			for (const skill of skills) hiddenHits(skill.text, page, 'trees:hidden-name', { extra: { skill: skill.name } });
			for (const phrase of properNouns(parsed.get(page.note).body ?? '', registry)) warn(page.note, 'warning:proper-noun', phrase);
		}
	}

	return results;
}

/**
 * Compile sources in memory and check them. Returns every source's issues,
 * compile failures included: `{ results: Map(note → issues), pages }`.
 */
export function checkSources({ sources, manifest, registry, vaultNames, vaultFolders, mode = 'generator', hidden, realNames, warnings, today = todayUtc(), images = null, noteEmbeds = null, access = null, unsealable = null }) {
	const noteTitles = vaultNames.filter((v) => v && typeof v === 'object' && v.name === v.note).map((v) => v.note);
	const { pages, failures } = compileSources({ sources, manifest, registry, today, noteTitles, images, noteEmbeds, access });
	const results = checkPages({ pages, manifest, registry, vaultNames, vaultFolders, mode, hidden, realNames, warnings, images, access, unsealable });
	for (const failure of failures) results.set(failure.note, [...(results.get(failure.note) ?? []), ...failure.issues]);
	return { results, pages };
}

/** Count issues by code. */
export function countIssues(results) {
	const counts = {};
	for (const issues of results.values()) for (const { code } of issues) counts[code] = (counts[code] ?? 0) + 1;
	return counts;
}

async function main() {
	quietErrors('check');
	const { values } = parseArgs({
		options: {
			sources: { type: 'string' },
			manifest: { type: 'string' },
			registry: { type: 'string' },
			'vault-names': { type: 'string' },
			'vault-folders': { type: 'string' },
			mode: { type: 'string', default: 'generator' },
			'hidden-names': { type: 'string' },
			'real-names': { type: 'string' },
			images: { type: 'string' },
			report: { type: 'string' },
			verbose: { type: 'boolean', default: false },
		},
	});
	const required = ['sources', 'manifest', 'registry', 'vault-names', 'vault-folders', ...(values.mode === 'full' ? ['hidden-names', 'real-names'] : [])];
	if (required.some((k) => !values[k]) || !MODES.includes(values.mode)) {
		console.error('usage: check.mjs --sources <dir> --manifest <file> --registry <file> --vault-names <file> --vault-folders <file> [--mode generator|full] [--hidden-names <file> --real-names <file>] [--images <file>] [--report <file>] [--verbose]');
		process.exit(1);
	}
	const list = async (file) => {
		const json = await readJson(file);
		const items = Array.isArray(json) ? json : (json.names ?? json.folders);
		if (!Array.isArray(items)) throw Object.assign(new Error('not a list'), { code: 'EBADLIST' });
		return items;
	};
	const { results } = checkSources({
		sources: await readSources(values.sources),
		manifest: await readJson(values.manifest),
		registry: loadRegistry(await readJson(values.registry)),
		vaultNames: await list(values['vault-names']),
		vaultFolders: await list(values['vault-folders']),
		mode: values.mode,
		...(values.mode === 'full' ? { hidden: await list(values['hidden-names']), realNames: await list(values['real-names']) } : {}),
		images: values.images ? imageResolver(await readJson(values.images)) : null,
	});
	const held = [...results].filter(([, issues]) => issues.length > 0);
	if (values.report) {
		await writeFile(values.report, `${JSON.stringify({ mode: values.mode, checks: CHECKS[values.mode], held: Object.fromEntries(held) }, null, 2)}\n`);
	}
	const counts = countIssues(results);
	const summary = Object.entries(counts).map(([c, n]) => `${c}: ${n}`).join(', ');
	console.log(`check (${values.mode} mode): ${results.size} page(s), ${results.size - held.length} passed, ${held.length} held${summary ? ` (${summary})` : ''}`);
	if (values.verbose) {
		for (const [note, issues] of held) console.log(`  ${note}: ${issues.map((i) => (i.detail ? `${i.code} (${i.detail})` : i.code)).join('; ')}`);
	}
	if (held.length > 0) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
