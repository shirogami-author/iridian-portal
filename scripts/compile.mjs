#!/usr/bin/env node
// The link and page compiler (SPEC §5.6). Turns page sources (vault-style
// Markdown with wikilinks) into compiled pages for the content repo.
//
//   node scripts/compile.mjs --sources <dir> --manifest <file> \
//     --registry <file> --out <content-dir> [--date YYYY-MM-DD] \
//     [--images <dir> [--policy <file>]] [--report <file>] [--verbose]
//
// `--sources` is a flat folder of `<Note Title>.md` page sources (the state
// repo's sources/published/). Pages are written to `<content-dir>/docs/`,
// and compiled pages that no source produced are removed, so the whole tree
// is rebuilt on every run.
//
// What it does to each source:
//
// - `[[Target|label]]` becomes a site link with the label as its text when
//   Target is published, and the plain label otherwise. The target name is
//   never emitted.
// - Bare `[[Target]]` resolves the same way when Target is a registry name
//   or a structural title (a session citation such as `[[Session 4]]`).
//   Otherwise it's a failure that holds the page (`links:bare-hidden`),
//   except on deterministic (verbatim recap) pages. When Target is a vault
//   note's title, it must be registered for that very note: a name the
//   party knows for one note doesn't make another note's title known.
// - `[[Target#Heading]]` gets an anchor only if the heading exists on the
//   compiled target page.
// - `> [!note]`, `[!tip]`, and `[!warning]` callouts become Starlight
//   asides; `[!secret]` and unknown callout types are failures. A folded
//   callout (`[!warning]-`) becomes a collapsed aside (`{collapsed}`).
// - An image embed (`![[file.png]]`) becomes a Markdown image of a
//   hash-named asset, with the page title as its alt text, when an image
//   index is given and the image is publishable (scripts/lib/images.mjs).
//   An image that is held, missing, or ambiguous holds the page
//   (`images:*`). Note embeds, other files, and every embed when no index is
//   given are stripped.
// - A link to a downloadable file (`[[Book.pdf|Download the PDF]]`, or an
//   embed of one) becomes a site link to the file under `downloads/`, named
//   after the page (scripts/lib/files.mjs), when the index publishes it and
//   the page's own note links it. A bare link's text is the page title and
//   the file type. Otherwise it's the plain label, and a held, missing, or
//   ambiguous file holds the page (`files:*`).
// - A skill tree embed (`![[Tree.json]]`), alone on its line, becomes a
//   leaf directive naming the tree's hash, `::skill-tree{tree="<hash>"}`, in
//   a paragraph of its own (docs/specs/skill-trees.md), when the index
//   publishes the tree and the page's own note embeds it. A held, missing,
//   ambiguous, or unreadable tree, a plain link to one, an embed that shares
//   its line, and a directive written by hand hold the page (`trees:*`).
//   Without an index, the embed is dropped. A session page's tree embeds are
//   dropped, and a landing page can't show one.
// - A link to a hidden page (docs/specs/hidden-records.md) resolves to its
//   address like any other: that's a secret door. A link into a sealed record
//   loses its `#heading`, which would show the record's heading, and the
//   landing page never has a door: its link stays plain text.
// - `lastUpdated` changes only when the compiled page changes.
//
// Prints counts only, unless run with --verbose (for private debugging).

import { lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { FrontmatterError, formatPage, parsePage } from '../src/lib/frontmatter.mjs';
import { INDEX_SLUG, PAGE_FIELDS, SOURCE_FIELDS, slugToHref } from '../src/lib/model.mjs';
import { stripCode } from '../src/lib/page-rules.mjs';
import { treeDirective } from '../src/lib/skill-tree.mjs';
import { DOWNLOAD_LINK_IN_SOURCE, downloadHref, isDownloadFile } from './lib/files.mjs';
import { buildImageIndex, embedTarget, embeddedByNote, imageResolver, isImageFile, toContentRoot, writeAssets, writeFileAssets, writeTreeAssets } from './lib/images.mjs';
import { loadRegistry } from './lib/names.mjs';
import { parsePolicy } from './lib/policy.mjs';
import { isTreeFile } from './lib/skill-trees.mjs';
import { WIKILINK, createSlugger, githubSlug, headingText, parseWikilink } from './lib/wikilinks.mjs';

/** Manifest statuses whose pages are compiled and can be linked to. */
export const COMPILED_STATUSES = new Set(['published', 'deterministic']);

/**
 * Issue codes that mean a formatting problem, shared by the compiler and the
 * sync (SPEC §5.9). A page held only for these keeps its last compiled
 * version, which is checked again. Anything else may be a leak (a hidden
 * name, a DM marker, raw HTML, a tag, a vault path), so the page is dropped.
 * All of `schema:` is safe to revert: a duplicate name or a broken rule in
 * the new version says nothing about the old one, and the old one is checked
 * again on its own.
 */
export const REVERTIBLE = /^(?:schema:|structure:(?:code|directive|callout|not-markdown|index-page)$|links:(?:broken|anchor|external|title|reference-definition)$|images:|files:(?!hidden-name$|real-name$)|trees:(?!hidden-name$|real-name$|text$)|source:|callout:unknown-type$)/;

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/;
const CALLOUT = /^>[ \t]?\[!([^\]\n]*)\]([-+]?)[ \t]*(.*)$/;
const ASIDE_FOR = { note: 'note', tip: 'tip', warning: 'caution', caution: 'caution', danger: 'danger' };
const DEFAULT_TITLE = { warning: 'Warning' };
const FENCE = /^[ \t]*(`{3,}|~{3,})/;
// Lines that start a new block, so they can't continue a paragraph lazily.
const BLOCK_START = /^[ \t]{0,3}(?:#{1,6}(?:[ \t]|$)|[-*+][ \t]|1[.)][ \t]|`{3,}|~{3,}|(?:[-*_][ \t]*){3,}$|:{3,}|<|\|)/;
const isParagraphLine = (line) => line.trim() !== '' && !BLOCK_START.test(line) && !/^[ \t]*>/.test(line);

const escapeLabel = (text) => text.replace(/([[\]])/g, '\\$1');

function closesFence(line, fence) {
	const match = FENCE.exec(line);
	return Boolean(match && match[1][0] === fence[0] && match[1].length >= fence.length && line.trim() === match[1]);
}

/** Call `fn` on each line outside fenced code, replacing it with the result. */
function mapProseLines(lines, fn) {
	let fence = null;
	return lines.map((line) => {
		if (fence) {
			if (closesFence(line, fence)) fence = null;
			return line;
		}
		const open = FENCE.exec(line);
		if (open) {
			fence = open[1];
			return line;
		}
		return fn(line);
	});
}

/**
 * A case-insensitive view of the manifest that follows renames
 * (`{ "status": "renamed", "renamed_to": "New Title" }`).
 */
export function manifestIndex(manifest) {
	const byLower = new Map();
	for (const key of Object.keys(manifest)) {
		const lower = key.toLowerCase();
		if (!byLower.has(lower)) byLower.set(lower, key);
	}
	const find = (name) => (Object.hasOwn(manifest, name) ? name : byLower.get(String(name).toLowerCase()));
	return {
		/** The manifest key and entry for a note, after renames. */
		resolve(name) {
			let key = find(name);
			const seen = new Set();
			while (key !== undefined && manifest[key]?.status === 'renamed' && !seen.has(key)) {
				seen.add(key);
				key = find(manifest[key].renamed_to ?? '');
			}
			if (key === undefined || manifest[key]?.status === 'renamed') return null;
			return { key, entry: manifest[key] };
		},
	};
}

/** The text a wikilink displays: its label, or the name it was written with. */
function display(link) {
	return link.label ?? (link.target || link.heading || '');
}

/** Convert Obsidian callouts in `lines` to Starlight asides, recursively. */
function convertCallouts(lines, ctx) {
	const out = [];
	let fence = null;
	let maxColons = 0;
	for (let i = 0; i < lines.length; i += 1) {
		const line = lines[i];
		if (fence) {
			out.push(line);
			if (closesFence(line, fence)) fence = null;
			continue;
		}
		const open = FENCE.exec(line);
		if (open) {
			fence = open[1];
			out.push(line);
			continue;
		}
		const match = CALLOUT.exec(line);
		if (!match) {
			out.push(line);
			continue;
		}
		// The callout runs while lines start with `>`. As in CommonMark, a
		// plain line straight after a paragraph line is a lazy continuation
		// and stays inside.
		const inner = [];
		let j = i + 1;
		let previous = match[3] || '[!]';
		while (j < lines.length) {
			const next = lines[j];
			if (next.startsWith('>')) inner.push(next.replace(/^> ?/, ''));
			else if (next.trim() !== '' && isParagraphLine(previous) && !BLOCK_START.test(next)) inner.push(next);
			else break;
			previous = inner.at(-1);
			j += 1;
		}
		i = j - 1;

		const type = match[1].trim().toLowerCase();
		if (type === 'secret') ctx.fail('callout:secret');
		const kind = ASIDE_FOR[type];
		if (!kind && type !== 'secret') ctx.fail('callout:unknown-type', type);
		const converted = convertCallouts(inner, ctx);
		const colons = Math.max(3, converted.maxColons + 1);
		maxColons = Math.max(maxColons, colons);
		const title = ctx.plain(match[3].trim()) || DEFAULT_TITLE[type] || '';

		if (out.length > 0 && out.at(-1).trim() !== '') out.push('');
		// A folded callout (`[!warning]- …`) renders collapsed (SPEC §5.2).
		out.push(`${':'.repeat(colons)}${kind ?? 'note'}${title ? `[${escapeLabel(title)}]` : ''}${match[2] === '-' ? '{collapsed}' : ''}`);
		out.push(...converted.lines);
		out.push(':'.repeat(colons));
		if (j < lines.length && lines[j].trim() !== '') out.push('');
	}
	return { lines: out, maxColons };
}

/** Collect a page's headings: Map from base slug to its id on the page. */
export function collectHeadings(lines) {
	const ids = new Map();
	const slugger = createSlugger();
	mapProseLines(lines, (line) => {
		const match = /^(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
		if (match) {
			const text = headingText(match[2], display);
			const id = slugger(text);
			const base = githubSlug(text);
			if (!ids.has(base)) ids.set(base, id);
		}
		return line;
	});
	return ids;
}

/**
 * Compile page sources.
 *
 * @param {object} options
 * @param {{ note: string, text: string }[]} options.sources
 * @param {Record<string, object>} options.manifest  the §5.7 manifest
 * @param {ReturnType<typeof loadRegistry>} options.registry
 * @param {Map<string, string>} [options.previous]  slug → previously compiled text
 * @param {string} options.today  YYYY-MM-DD, for `lastUpdated`
 * @param {Set<string>} [options.exclude]  notes to leave out (held this run)
 * @param {Iterable<string>} [options.noteTitles]  every vault note title the
 *   caller knows of (the sanitized view), for the note-aware bare-link rule.
 *   Manifest keys are used as well.
 * @param {ReturnType<typeof imageResolver>} [options.images]  the image
 *   index. Without it, every embed is stripped (as before M7).
 * @param {Map<string, Set<string>>} [options.noteEmbeds]  note → the images
 *   its sanitized text embeds (`embedsIn`). When given, a page may embed only
 *   its own note's images (`images:not-in-note`).
 * @param {Record<string, 'unlisted' | 'sealed'> | null} [options.access]  the
 *   rulings that hide pages, by note (`run.hidden.access`). When given, a held
 *   page doesn't revert to a compiled copy made under another ruling: an
 *   unlisted page that's now sealed keeps its address, so its old copy, in
 *   plain text, sits at the same slug.
 * @returns {{ pages: object[], failures: object[], stats: object }} `pages`
 *   includes held pages kept at their previous version (`reverted: true`).
 */
export function compileSources({ sources, manifest, registry, previous = new Map(), today, exclude = new Set(), noteTitles = [], datesFrom = new Map(), images = null, noteEmbeds = null, access = null }) {
	const index = manifestIndex(manifest);
	// Which note a bare link's target is the title of, case-insensitively.
	const titleOf = new Map();
	for (const title of [...noteTitles, ...Object.keys(manifest).filter((k) => manifest[k]?.status !== 'renamed')]) {
		if (!titleOf.has(title.toLowerCase())) titleOf.set(title.toLowerCase(), title);
	}
	const knownTarget = (target) => {
		const note = titleOf.get(String(target).toLowerCase());
		return note ? registry.knownFor(target, note) : registry.has(target);
	};
	const drafts = [];
	const failures = [];
	const stats = { embedsStripped: 0, imagesEmbedded: 0, filesLinked: 0, treesEmbedded: 0, reverted: 0 };
	const slugOwners = new Map();

	// Pass 1: everything that doesn't depend on other pages.
	for (const { note, text } of sources) {
		if (exclude.has(note)) continue;
		const issues = [];
		const fail = (code, detail = '') => issues.push({ code, detail });
		// Sources are named by their manifest key, exactly.
		const entry = Object.hasOwn(manifest, note) ? manifest[note] : undefined;
		const slug = entry?.slug;
		if (!entry) fail('manifest:missing');
		else if (!COMPILED_STATUSES.has(entry.status)) fail('manifest:status', String(entry.status));
		if (entry && (typeof slug !== 'string' || !(slug === INDEX_SLUG || SLUG_PATTERN.test(slug)))) {
			fail('manifest:bad-slug', String(slug));
		}
		const exempt = entry?.status === 'deterministic';

		// Same-page heading links without a label print the heading's text;
		// they are checked once the page's own headings are known.
		const selfHeadings = [];
		const checkBare = (link) => {
			if (link.label !== null || exempt) return;
			if (link.target === '') {
				if (link.heading) selfHeadings.push(link.heading);
			} else if (!registry.isStructural(link.target) && !knownTarget(link.target)) {
				fail('links:bare-hidden', link.target);
			}
		};
		// Replace wikilinks with plain display text (titles of asides, and
		// frontmatter text), applying the bare-link rule.
		const plain = (value) =>
			value.replace(WIKILINK, (_, bang, inner) => {
				if (bang) {
					stats.embedsStripped += 1;
					return '';
				}
				const link = parseWikilink(inner);
				if (isTreeFile(link.target)) {
					fail('trees:link', link.target);
					return '';
				}
				checkBare(link);
				return display(link);
			});

		let data = {};
		let body = '';
		try {
			({ data, body } = parsePage(text));
		} catch (err) {
			if (!(err instanceof FrontmatterError)) throw err;
			fail(`source:${err.code}`);
		}
		for (const key of Object.keys(data)) {
			if (!SOURCE_FIELDS.includes(key)) fail('source:unknown-field', key);
		}
		for (const value of [data.title, ...(Array.isArray(data.aliases) ? data.aliases : [])]) {
			if (typeof value === 'string' && /\[\[/.test(value)) fail('source:link-in-title');
		}
		const pageData = {};
		for (const key of SOURCE_FIELDS) {
			if (data[key] === undefined) continue;
			pageData[key] = ['description', 'summary'].includes(key) && typeof data[key] === 'string' ? plain(data[key]) : data[key];
		}

		const ctx = { fail, plain };
		// Image embeds become hash-named Markdown images (SPEC §5.6). Their
		// alt text is the page title, never the file name. Anything else
		// embedded is stripped.
		// Brackets and backslashes are left out of the alt text, so it can't end early.
		const alt = typeof data.title === 'string' ? data.title.replace(/[[\]\\]/g, '') : '';
		const embed = (inner) => {
			const target = embedTarget(inner);
			if (images && isImageFile(target) && typeof slug === 'string') {
				// A page shows only images its own note embeds in its main body
				// (deterministic pages copy theirs from the note itself).
				if (noteEmbeds && !exempt && !embeddedByNote(target, noteEmbeds.get(note) ?? new Set(), images)) {
					fail('images:not-in-note', target);
					stats.embedsStripped += 1;
					return '';
				}
				const image = images.resolve(target);
				if (image.status === 'publish') {
					stats.imagesEmbedded += 1;
					return `![${alt}](${toContentRoot(slug)}assets/${image.asset})`;
				}
				// A handout is the DM's text, published as written: an image it
				// may not show is left out, rather than holding the handout.
				if (data.category !== 'handout') fail(`images:${image.status}`, image.reason === image.status ? target : `${image.reason}: ${target}`);
			}
			stats.embedsStripped += 1;
			return '';
		};
		// A downloadable file becomes a link to its published copy (SPEC §5.6).
		const fileLink = (inner) => {
			const target = embedTarget(inner);
			const pipe = inner.indexOf('|');
			const label = pipe === -1 ? '' : inner.slice(pipe + 1).trim();
			const text = label || `${alt} (${target.split('.').at(-1).toUpperCase()})`;
			if (!images || typeof slug !== 'string') return text;
			if (noteEmbeds && !exempt && !embeddedByNote(target, noteEmbeds.get(note) ?? new Set(), images)) {
				fail('files:not-in-note', target);
				return text;
			}
			const file = images.resolveFile(target);
			if (file.status === 'publish') {
				stats.filesLinked += 1;
				return `[${escapeLabel(text)}](${downloadHref(file.asset, slug)})`;
			}
			if (data.category !== 'handout') fail(`files:${file.status}`, file.reason === file.status ? target : `${file.reason}: ${target}`);
			return text;
		};
		// A skill tree becomes its directive, in a paragraph of its own
		// (docs/specs/skill-trees.md). It must stand alone on its line, so it
		// can't sit in a list, a callout, or a sentence.
		const treeEmbed = (inner, alone) => {
			const target = embedTarget(inner);
			const leaveOut = () => {
				stats.embedsStripped += 1;
				return '';
			};
			// A recap is the vault's text, as written: its embeds are dropped.
			if (!images || typeof slug !== 'string' || exempt) return leaveOut();
			if (slug === INDEX_SLUG) {
				fail('trees:page');
				return leaveOut();
			}
			if (!alone) {
				fail('trees:placement', target);
				return leaveOut();
			}
			if (noteEmbeds && !embeddedByNote(target, noteEmbeds.get(note) ?? new Set(), images)) {
				fail('trees:not-in-note', target);
				return leaveOut();
			}
			const tree = images.resolveTree(target);
			if (tree.status === 'publish') {
				stats.treesEmbedded += 1;
				return `\n${treeDirective(tree.asset.slice('trees/'.length))}\n`;
			}
			// A handout may not show a tree it can't, as with an image.
			if (data.category !== 'handout') fail(`trees:${tree.status}`, tree.reason === tree.status ? target : `${tree.reason}: ${target}`);
			return leaveOut();
		};
		// Images come only from embeds, downloads only from file links, and
		// trees only from tree embeds: a source that writes a Markdown image,
		// a link into the downloads, or a tree directive itself would skip
		// their rules. Code (fenced or inline) is left alone.
		const prose = stripCode(body).prose;
		if (/!\[[^\]\n]*\]\(/.test(prose)) fail('images:markdown');
		if (DOWNLOAD_LINK_IN_SOURCE.test(prose)) fail('files:markdown');
		if (/::\s*skill-tree/i.test(prose)) fail('trees:markdown');
		let lines = mapProseLines(body.split('\n'), (line) =>
			line.replace(/(!?)\[\[([^[\]\n]*)\]\]/g, (whole, bang, inner) => {
				const target = embedTarget(inner);
				if (isDownloadFile(target)) return fileLink(inner);
				if (isTreeFile(target)) {
					if (bang) return treeEmbed(inner, line.trim() === whole && !/^(?: {4}|\t)/.test(line));
					// A tree is shown, never linked: the link would print the file name.
					fail('trees:link', target);
					return '';
				}
				return bang ? embed(inner) : whole;
			}),
		)
			.join('\n')
			.split('\n');
		lines = convertCallouts(lines, ctx).lines;
		mapProseLines(lines, (line) => {
			for (const match of line.matchAll(WIKILINK)) if (!match[1]) checkBare(parseWikilink(match[2]));
			return line;
		});

		if (typeof slug === 'string') {
			if (!slugOwners.has(slug)) slugOwners.set(slug, []);
			slugOwners.get(slug).push(note);
		}
		const headings = collectHeadings(lines);
		for (const heading of selfHeadings) {
			if (!headings.has(githubSlug(headingText(heading, display)))) fail('links:bare-hidden', `#${heading}`);
		}
		drafts.push({ note, slug, data: pageData, lines, headings, issues });
	}

	for (const draft of drafts) {
		if (slugOwners.get(draft.slug)?.length > 1) draft.issues.push({ code: 'manifest:duplicate-slug', detail: draft.slug });
	}
	const good = new Map();
	for (const draft of drafts) {
		if (draft.issues.length > 0) failures.push({ note: draft.note, slug: draft.slug, issues: draft.issues });
		else good.set(draft.note, draft);
	}

	// A held page reverts to its last compiled version, if it has one
	// (SPEC §5.9), and stays a link target. A new held page is dropped. Only
	// formatting failures revert: a page held for a possible leak
	// (`links:bare-hidden`, `callout:secret`), or whose manifest entry no
	// longer publishes it, is dropped, so a takedown or a newly hidden name
	// can't be undone by an old copy. Reverted pages are returned with the
	// others, so the checks run on them again.
	const pages = [];
	const goodSlugs = new Set([...good.values()].map((d) => d.slug));
	const publishable = (note) => COMPILED_STATUSES.has(manifest[note]?.status);
	const heldNotes = [
		...failures.filter((f) => publishable(f.note) && f.issues.every((i) => REVERTIBLE.test(i.code))).map((f) => [f.note, f.slug]),
		...[...exclude].filter(publishable).map((note) => [note, manifest[note].slug]),
	];
	const linkTargets = new Map(good);
	const ruledAccess = (note) => (Object.hasOwn(access, note) ? access[note] : undefined);
	for (const [note, slug] of heldNotes) {
		const before = typeof slug === 'string' && !goodSlugs.has(slug) && (slugOwners.get(slug)?.length ?? 0) <= 1 ? previous.get(slug) : undefined;
		if (before === undefined || linkTargets.has(note)) continue;
		let parsed;
		try {
			parsed = parsePage(before);
		} catch (err) {
			if (!(err instanceof FrontmatterError)) throw err;
			continue;
		}
		if (access && parsed.data.access !== ruledAccess(note)) continue;
		goodSlugs.add(slug);
		linkTargets.set(note, { slug, data: parsed.data, headings: collectHeadings(parsed.body.split('\n')) });
		pages.push({ note, slug, path: `docs/${slug}.md`, text: before, data: parsed.data, body: parsed.body, changed: false, reverted: true });
		stats.reverted += 1;
	}

	// Pass 2: resolve links against the pages that compiled.
	for (const draft of good.values()) {
		const linkTo = (link) => {
			let targetDraft = draft;
			if (link.target !== '') {
				const resolved = index.resolve(link.target);
				targetDraft = resolved && COMPILED_STATUSES.has(resolved.entry.status) ? linkTargets.get(resolved.key) : undefined;
			}
			const text = display(link);
			if (!targetDraft) return text;
			const other = targetDraft !== draft;
			if (other && draft.slug === INDEX_SLUG && targetDraft.data.access !== undefined) return text;
			const anchorId = link.heading && !(other && targetDraft.data.access === 'sealed') ? targetDraft.headings.get(githubSlug(headingText(link.heading, display))) : undefined;
			if (!other) {
				return anchorId ? `[${escapeLabel(text)}](#${anchorId})` : text;
			}
			return `[${escapeLabel(text)}](${slugToHref(targetDraft.slug)}${anchorId ? `#${anchorId}` : ''})`;
		};
		const bodyLines = mapProseLines(draft.lines, (line) =>
			line.replace(WIKILINK, (whole, bang, inner) => (bang ? '' : linkTo(parseWikilink(inner)))),
		);
		const body = `${bodyLines.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;

		let lastUpdated = new Date(`${today}T00:00:00Z`);
		const before = previous.get(draft.slug);
		const candidate = formatPage(draft.data, body, PAGE_FIELDS);
		const sameAs = (text) => {
			if (text === undefined) return null;
			try {
				const old = parsePage(text);
				const { lastUpdated: oldDate, ...oldData } = old.data;
				return formatPage(oldData, old.body, PAGE_FIELDS) === candidate && oldDate instanceof Date ? oldDate : null;
			} catch (err) {
				if (!(err instanceof FrontmatterError)) throw err;
				return null;
			}
		};
		let changed = true;
		const kept = sameAs(before);
		if (kept) {
			lastUpdated = kept;
			changed = false;
		} else {
			// PR mode: a page already waiting in the open pull request keeps
			// its date there, so an unchanged night doesn't touch the PR.
			lastUpdated = sameAs(datesFrom.get(draft.slug)) ?? lastUpdated;
		}
		const data = { ...draft.data, lastUpdated };
		pages.push({
			note: draft.note,
			slug: draft.slug,
			path: `docs/${draft.slug}.md`,
			text: formatPage(data, body, PAGE_FIELDS),
			data,
			body,
			changed: changed || before === undefined,
		});
	}
	return { pages, failures, stats };
}

// ---------------------------------------------------------------------------
// File helpers shared with check.mjs.

/** Read a flat folder of page sources: `[{ note, text }]`. */
export async function readSources(dir) {
	const sources = [];
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		if (entry.name.startsWith('.')) continue;
		if (!entry.isFile() || !entry.name.endsWith('.md')) throw Object.assign(new Error('bad source entry'), { code: 'EBADSOURCE' });
		sources.push({ note: entry.name.slice(0, -3), text: await readFile(path.join(dir, entry.name), 'utf8') });
	}
	return sources.sort((a, b) => (a.note < b.note ? -1 : a.note > b.note ? 1 : 0));
}

/** Read every compiled page under `<content>/docs/`: Map(slug → text). */
export async function readCompiled(contentDir) {
	const pages = new Map();
	const docs = path.join(contentDir, 'docs');
	const walk = async (dir) => {
		for (const entry of await readdir(dir, { withFileTypes: true })) {
			const full = path.join(dir, entry.name);
			if (entry.isSymbolicLink()) throw Object.assign(new Error('symlink'), { code: 'ESYMLINK' });
			if (entry.isDirectory()) await walk(full);
			else if (entry.name.endsWith('.md')) {
				pages.set(path.relative(docs, full).split(path.sep).join('/').slice(0, -3), await readFile(full, 'utf8'));
			}
		}
	};
	if ((await lstat(docs).catch(() => null))?.isDirectory()) await walk(docs);
	return pages;
}

/**
 * Write compiled pages under `<contentDir>/docs/`, and remove compiled pages
 * that aren't in `pages` (and any MDX: the compiler emits Markdown only).
 * `previous` is what `readCompiled` returned before compiling.
 */
export async function writeContent(contentDir, pages, previous) {
	const docs = path.join(contentDir, 'docs');
	let written = 0;
	for (const page of pages) {
		const file = path.join(docs, ...page.slug.split('/')) + '.md';
		if (previous.get(page.slug) === page.text) continue;
		await mkdir(path.dirname(file), { recursive: true });
		await writeFile(file, page.text);
		written += 1;
	}
	const keep = new Set(pages.map((p) => p.slug));
	let removed = 0;
	for (const slug of previous.keys()) {
		if (keep.has(slug)) continue;
		await rm(path.join(docs, ...slug.split('/')) + '.md');
		removed += 1;
	}
	const walk = async (dir) => {
		for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) await walk(full);
			else if (entry.name.endsWith('.mdx')) {
				await rm(full);
				removed += 1;
			}
		}
	};
	await walk(docs);
	return { written, removed };
}

export const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));

export function todayUtc() {
	return new Date().toISOString().slice(0, 10);
}

/** Exit on errors with the error code only: paths would name pages. */
export function quietErrors(tool) {
	for (const event of ['uncaughtException', 'unhandledRejection']) {
		process.on(event, (err) => {
			console.error(`${tool}: error (${err?.code ?? err?.name ?? 'unknown'})`);
			if (process.argv.includes('--verbose')) console.error(err);
			process.exit(1);
		});
	}
}

// ---------------------------------------------------------------------------
// CLI

async function main() {
	quietErrors('compile');
	const { values } = parseArgs({
		options: {
			sources: { type: 'string' },
			manifest: { type: 'string' },
			registry: { type: 'string' },
			out: { type: 'string' },
			date: { type: 'string' },
			report: { type: 'string' },
			images: { type: 'string' },
			policy: { type: 'string' },
			verbose: { type: 'boolean', default: false },
		},
	});
	for (const required of ['sources', 'manifest', 'registry', 'out']) {
		if (!values[required]) {
			console.error('usage: compile.mjs --sources <dir> --manifest <file> --registry <file> --out <content-dir> [--date YYYY-MM-DD] [--images <dir> [--policy <file>]] [--report <file>] [--verbose]');
			process.exit(1);
		}
	}
	const today = values.date ?? todayUtc();
	if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) {
		console.error('compile: --date must be YYYY-MM-DD');
		process.exit(1);
	}

	// `--images` is a folder of image files, read like a vault's attachments;
	// `--policy` gives its `image` rulings.
	let images = null;
	if (values.images) {
		const files = (await readdir(values.images, { recursive: true, withFileTypes: true }))
			.filter((e) => e.isFile())
			.map((e) => ({ rel: path.relative(values.images, path.join(e.parentPath, e.name)).split(path.sep).join('/') }));
		const policy = values.policy ? parsePolicy(await readFile(values.policy, 'utf8')) : { images: [], files: [], trees: [] };
		images = imageResolver(await buildImageIndex({ root: values.images, files, rulings: policy.images, fileRulings: policy.files, treeRulings: policy.trees }));
	}

	const previous = await readCompiled(values.out);
	const { pages, failures, stats } = compileSources({
		sources: await readSources(values.sources),
		manifest: await readJson(values.manifest),
		registry: loadRegistry(await readJson(values.registry)),
		previous,
		today,
		images,
	});

	const { written, removed } = await writeContent(values.out, pages, previous);
	const assets = images ? await writeAssets(values.out, pages, { images, root: values.images }) : null;
	const fileAssets = images ? await writeFileAssets(values.out, pages, { images, root: values.images }) : null;
	const treeAssets = images ? await writeTreeAssets(values.out, pages, { images, root: values.images }) : null;

	if (values.report) {
		await writeFile(values.report, `${JSON.stringify({ pages: pages.map(({ note, slug, changed }) => ({ note, slug, changed })), failures, stats }, null, 2)}\n`);
	}
	console.log(
		`compile: ${pages.length} page(s), ${written} written, ${pages.length - written} unchanged, ${removed} removed, ` +
			`${failures.length} held (${stats.reverted} kept at their last version), ${stats.embedsStripped} embed(s) stripped` +
			(assets ? `, ${assets.used} image(s) (${assets.written} written, ${assets.removed} removed)` : '') +
			(fileAssets ? `, ${fileAssets.used} file(s) (${fileAssets.written} written, ${fileAssets.removed} removed)` : '') +
			(treeAssets ? `, ${treeAssets.used} tree(s) (${treeAssets.written} written, ${treeAssets.removed} removed)` : ''),
	);
	if (failures.length > 0) {
		const counts = {};
		for (const f of failures) for (const i of f.issues) counts[i.code] = (counts[i.code] ?? 0) + 1;
		console.error(`compile: held pages (${Object.entries(counts).map(([c, n]) => `${c}: ${n}`).join(', ')})`);
		if (values.verbose) {
			for (const f of failures) console.error(`  ${f.note}: ${f.issues.map((i) => (i.detail ? `${i.code} (${i.detail})` : i.code)).join('; ')}`);
		}
		process.exit(1);
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
