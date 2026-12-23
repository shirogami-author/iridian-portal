// Per-page rules for compiled pages, shared by the build-time guard
// (src/integrations/content-guard.mjs, SPEC §5.2) and the schema and
// structure checks (scripts/check.mjs, SPEC §5.9).
//
// Every rule returns issue codes such as `schema:category`. Codes are safe to
// print in public logs; details (which may quote content) are kept separate.

import { z } from 'astro/zod';
import { FrontmatterError, parsePage } from './frontmatter.mjs';
import { BASE, HIDDEN_FOLDER, INDEX_SLUG, expectedSlug, isHiddenSlug, pageSchema } from './model.mjs';
import { leafDirectives } from './skill-tree.mjs';

/** Aside types Starlight renders, which the compiler emits. */
export const ASIDE_TYPES = ['note', 'tip', 'caution', 'danger'];

/** Inline HTML tags a page may use, with no attributes. */
const ALLOWED_TAGS = new Set(['br', 'hr', 'sup', 'sub', 'kbd', 'mark']);

const issue = (code, detail = '') => ({ code, detail });
/** Named entities a page may use. */
const PLAIN_ENTITIES = new Set(['amp', 'lt', 'gt', 'quot', 'apos', 'nbsp']);

/**
 * Remove fenced code blocks and inline code spans, so the prose rules don't
 * flag what readers see as code. Returns `{ prose, issues }`.
 *
 * This only guesses at what the Markdown parser will treat as code, so every
 * guess errs toward checking more, never less:
 *
 * - a fence is recognized only at column 0 (fences inside lists, quotes, or
 *   indented four spaces are left in the prose and checked);
 * - an unclosed fence, a `:::` line inside a fence, and any backslash-escaped
 *   backtick are issues (`structure:code`), and the text stays in the prose;
 * - a code span must open and close with backtick runs of exactly the same
 *   length, as in CommonMark;
 * - a line whose content starts with `<` (after any quote or list markers)
 *   can open an HTML block, inside which backticks and fences are not code,
 *   so it is an issue (`structure:html`) whatever the tag.
 *
 * The rendered HTML is checked again after the build (scripts/check-site.mjs).
 */
export function stripCode(body) {
	const issues = [];
	if (/\\`/.test(body)) issues.push(issue('structure:code', 'escaped backtick'));
	const lines = body.split('\n');
	const out = [...lines];
	let open = null;
	for (let n = 0; n < lines.length; n += 1) {
		const line = lines[n];
		if (open) {
			const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
			if (close && close[1][0] === open.fence[0] && close[1].length >= open.fence.length) {
				for (let k = open.start; k <= n; k += 1) out[k] = '';
				open = null;
			} else if (/^ {0,3}:{3,}/.test(line)) {
				issues.push(issue('structure:code', 'directive inside a fence'));
				open = null;
			}
			continue;
		}
		if (/^(?:[ \t]*(?:>|[-*+][ \t]|\d{1,9}[.)][ \t]))*[ \t]*</.test(line)) issues.push(issue('structure:html', 'html block'));
		const fence = /^(`{3,}|~{3,})(.*)$/.exec(line);
		if (fence && !(fence[1][0] === '`' && fence[2].includes('`'))) open = { fence: fence[1], start: n };
	}
	if (open) issues.push(issue('structure:code', 'unclosed fence'));
	const prose = out
		// In a table row, cells are split before code spans are read, so a
		// span can't cross a `|`. Strip spans cell by cell, on every line.
		.map((line) =>
			line
				.split(/(?<!\\)\|/)
				.map((cell) => cell.replace(/(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, ''))
				.join('|'),
		)
		.join('\n');
	return { prose, issues };
}

/** Markers of DM-only material (SPEC §5.9, "Structure"), on the full text. */
function markerIssues(text) {
	const found = [];
	// Also escaped (`\[\[`) and entity-encoded brackets, which render as `[[`.
	if (/\\?\[\\?\[|&(?:#0*91|#x0*5b|lsqb|lbrack);/i.test(text)) found.push(issue('structure:wikilink'));
	if (/!\[\[/.test(text)) found.push(issue('structure:embed'));
	if (/\[!\s*secret/i.test(text)) found.push(issue('structure:secret'));
	if (/^[ \t]*(?:>[ \t]*)+\[![^\]\n]*\]/m.test(text)) found.push(issue('structure:callout'));
	if (/\bDM[\s_-]+only\b/i.test(text)) found.push(issue('structure:dm-marker', 'DM only'));
	if (/\bDM[\s_-]+notes?\b/i.test(text)) found.push(issue('structure:dm-marker', 'DM Notes'));
	if (
		/^[ \t]*#{1,6}[ \t].*\bplanning\b/im.test(text) ||
		/\[!\s*planning/i.test(text) ||
		/\(\s*planning\s*\)/i.test(text) ||
		/^[ \t]*(?:[*_]+)?planning(?:[*_]+)?[ \t]*:/im.test(text)
	) {
		found.push(issue('structure:planning-marker'));
	}
	if (/%%/.test(text)) found.push(issue('structure:comment'));
	return found;
}

/**
 * Prose with backslash-escaped `<` removed. In CommonMark, `\<` is a literal
 * `<` that can't open a tag, but only after an odd number of backslashes:
 * `\\<b>` is an escaped backslash followed by a real tag. (Inside an HTML
 * block backslashes don't escape, but any line that could open one is
 * already an issue; see stripCode.)
 */
const withoutEscapedLt = (prose) => prose.replace(/(?<!\\)((?:\\\\)*)\\</g, '$1');

/**
 * The one image form a page may use, as the compiler writes it (SPEC §5.6):
 * `![alt](../../assets/images/<hash>.<ext>)`, relative to the page's own
 * folder, so the `../` count must match the page's depth. The alt text is
 * the page title.
 */
// The alt text may not hold a backslash: `![x\](…)](…)` would end it early.
const IMAGE = /!\[([^[\]\\\n]*)\]\(((?:\.\.\/)+)assets\/images\/[0-9a-f]{32}\.(?:png|jpg|webp)\)/g;

/**
 * Replace each well-formed image with its alt text, so the link and path
 * rules below don't see its relative path. Any other Markdown image, or one
 * at the wrong depth, stays and fails `images:markdown`.
 */
function withoutImages(prose, slug) {
	const depth = slug === null ? -1 : slug.split('/').length;
	return prose.replace(IMAGE, (whole, alt, up) => (up.length / 3 === depth ? alt : whole));
}

/** Rules on the body with code removed. */
function proseIssues(rawProse, slug) {
	const found = [];
	const prose = withoutImages(rawProse, slug);
	const markup = withoutEscapedLt(prose);
	for (const match of markup.matchAll(/<(\/?)([A-Za-z][A-Za-z0-9-]*)([^>]*)>/g)) {
		const [, , tag, attrs] = match;
		if (!ALLOWED_TAGS.has(tag.toLowerCase()) || !/^\s*\/?\s*$/.test(attrs)) {
			found.push(issue('structure:html', tag));
		}
	}
	// Comments, processing instructions, declarations, and CDATA all hide text.
	if (/<[!?]/.test(markup)) found.push(issue('structure:html', 'comment'));
	// Named entities other than the plain ones could spell or split a name
	// that the name checks then miss (`&Eacute;`, `&ZeroWidthSpace;`).
	for (const match of prose.matchAll(/&([A-Za-z][A-Za-z0-9]*);/g)) {
		if (!PLAIN_ENTITIES.has(match[1])) found.push(issue('structure:entity', match[1]));
	}
	if (/\]\(\s*<?[^)\s>]*>?\s+["'(]/.test(prose)) found.push(issue('links:title'));
	const withoutHrefs = prose.replace(/\]\([^)\n]*\)/g, ']()');
	if (/(^|\s)#[\p{L}_][\p{L}\p{N}_/-]*/mu.test(withoutHrefs)) found.push(issue('structure:tag'));
	if (/[\w)\]]\.mdx?\b/i.test(prose)) found.push(issue('structure:vault-path'));
	if (/!\[[^\]\n]*\]\(/.test(prose)) found.push(issue('images:markdown'));
	if (
		/\b(?:https?|ftp|file):\/\//i.test(prose) ||
		/\b(?:javascript|vbscript|data|mailto):\S/i.test(prose) ||
		/\bwww\.\w/i.test(prose)
	) {
		found.push(issue('links:external'));
	}
	for (const match of prose.matchAll(/\]\(\s*<?([^)\s>]*)/g)) {
		const href = match[1];
		if (!(href.startsWith(`${BASE}/`) || href.startsWith('#'))) found.push(issue('links:external'));
	}
	if (/^[ \t]*\[[^\]\n]+\]:[ \t]*\S/m.test(prose)) found.push(issue('links:reference-definition'));
	for (const match of prose.matchAll(/^[ \t]*(:{3,})([A-Za-z][\w-]*)?/gm)) {
		const type = match[2];
		if (type !== undefined && !ASIDE_TYPES.includes(type)) found.push(issue('structure:directive', type));
	}
	// The one leaf directive is a skill tree's, as the compiler writes it,
	// alone in its paragraph (docs/specs/skill-trees.md).
	for (const leaf of leafDirectives(rawProse)) if (!leaf.ok) found.push(issue('structure:directive', leaf.hash ? 'skill-tree placement' : 'leaf'));
	return found;
}

/** The slug of a compiled page from its path under `docs/`, or null. */
export function slugFromPath(relPath) {
	const normalized = relPath.replace(/\\/g, '/');
	const match = /^(.+)\.md$/.exec(normalized);
	if (!match) return null;
	return match[1];
}

/** Format zod issues as codes without content. */
function schemaIssues(error) {
	return error.issues.map((i) => {
		const field = i.path?.[0];
		if (i.code === 'unrecognized_keys') return issue('schema:unknown-field', i.keys.join(', '));
		if (field !== undefined) return issue(`schema:${String(field)}`, i.message);
		return issue('schema:rule', i.message);
	});
}

/**
 * Check one compiled page. `relPath` is its path under `docs/`
 * (`people/some-name.md`). Returns `{ issues, data, body }`; `data` is null
 * when the frontmatter can't be read.
 */
export function checkCompiledPage(relPath, text) {
	const issues = [];
	const slug = slugFromPath(relPath);
	if (slug === null) return { issues: [issue('structure:not-markdown')], data: null, body: '' };
	const index = slug === INDEX_SLUG;
	if (!index && /(^|\/)index$/.test(slug)) issues.push(issue('structure:index-page'));

	let data = null;
	let body = '';
	try {
		({ data, body } = parsePage(text));
	} catch (err) {
		if (!(err instanceof FrontmatterError)) throw err;
		issues.push(issue(err.code));
	}

	if (data) {
		const result = pageSchema(z, { index }).safeParse(data);
		if (!result.success) issues.push(...schemaIssues(result.error));
		else if (!index && data.access !== undefined) {
			// A hidden page lives at `hidden/` and its token, and nothing else
			// does: no category's folder is `hidden/`.
			if (!isHiddenSlug(slug)) issues.push(issue('schema:slug', `expected ${HIDDEN_FOLDER}/ and a token`));
		} else if (!index) {
			const expected = expectedSlug(data);
			if (expected !== slug) issues.push(issue('schema:slug', `expected ${expected}`));
		}
	}

	issues.push(...markerIssues(text));
	const code = stripCode(body);
	issues.push(...code.issues, ...proseIssues(code.prose, slug));
	// A tree belongs on a page of its own, never on a recap or the landing page.
	const treeHashes = leafDirectives(code.prose).map((l) => l.hash).filter(Boolean);
	if ((index || data?.category === 'session') && treeHashes.length > 0) issues.push(issue('trees:page'));
	// Each tree's markup has its own ids, so a page shows a tree once.
	if (new Set(treeHashes).size < treeHashes.length) issues.push(issue('trees:duplicate'));
	// An image, a download, or a tree's icons are public files at their own
	// addresses, so sealing the page wouldn't seal them. This code isn't
	// revertible: the page is dropped, never kept at an older copy.
	if (data?.access === 'sealed') {
		if (/!\[/.test(code.prose)) issues.push(issue('sealed:media', 'image'));
		if (code.prose.includes(`${BASE}/downloads/`)) issues.push(issue('sealed:media', 'download'));
		if (treeHashes.length > 0) issues.push(issue('sealed:media', 'skill tree'));
	}
	return { issues, data, body };
}
