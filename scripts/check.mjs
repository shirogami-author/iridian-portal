#!/usr/bin/env node
// Deterministic checks on compiled pages (SPEC §5.9). Any failure holds the
// page.
//
//   node scripts/check.mjs --sources <dir> --manifest <file> \
//     --registry <file> --vault-names <file> --vault-folders <file> \
//     [--mode generator|full] [--report <file>] [--verbose]
//
// The sources are compiled in memory (scripts/compile.mjs), then checked:
//
// | Check     | Fails when |
// | --------- | ---------- |
// | schema    | frontmatter doesn't match; unknown category; page in the wrong folder or slug; two pages share a title or alias |
// | structure | a DM-only marker, raw `[[`, callout, tag, vault path, or disallowed HTML survives |
// | links     | a bare link targets a non-registry name; an internal link or anchor doesn't resolve; an external link |
// | registry  | a title contains a vault name that isn't a registry name; an alias isn't a registry name |
//
// Generator mode (the mode the generator may run, SPEC §5.8) runs exactly
// these. Full mode adds the hidden-name and real-name checks, which arrive in
// M5; until then the two modes run the same checks. Deterministic pages
// (verbatim recaps) are exempt from the registry checks.
//
// `--vault-names` is a JSON list of vault note titles and aliases; in
// generator mode it must come from the sanitized view only. `--vault-folders`
// is a JSON list of vault folder paths, for the vault-path check. Both are
// required (an empty list is allowed), so neither check is skipped silently.
//
// Prints counts only, unless run with --verbose. The generator runs it with
// --verbose so it can fix its own pages; that output stays private.

import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { BASE, INDEX_SLUG } from '../src/lib/model.mjs';
import { checkCompiledPage } from '../src/lib/page-rules.mjs';
import { collectHeadings, compileSources, quietErrors, readJson, readSources, todayUtc } from './compile.mjs';
import { loadRegistry, normalizeName } from './lib/names.mjs';

export const MODES = ['generator', 'full'];
export const CHECKS = { generator: ['schema', 'structure', 'links', 'registry'], full: ['schema', 'structure', 'links', 'registry'] };

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const words = (name) => normalizeName(name).split(' ').filter(Boolean);

/** True if the word sequence `needle` appears in `haystack`. */
function containsWords(haystack, needle) {
	if (needle.length === 0 || needle.length > haystack.length) return false;
	for (let i = 0; i + needle.length <= haystack.length; i += 1) {
		if (needle.every((w, k) => haystack[i + k] === w)) return true;
	}
	return false;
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
 * @param {string[]} options.vaultNames  vault note titles and aliases (required: an
 *   empty list must be passed explicitly, so the registry check can't be
 *   skipped by accident)
 * @param {string[]} options.vaultFolders  vault folder paths (required, likewise)
 * @param {'generator' | 'full'} [options.mode]
 * @returns {Map<string, { code: string, detail: string }[]>} note → issues (every page has an entry)
 */
export function checkPages({ pages, manifest, registry, vaultNames, vaultFolders, mode = 'generator' }) {
	if (!MODES.includes(mode)) throw new Error(`unknown mode: ${mode}`);
	if (!Array.isArray(vaultNames) || !Array.isArray(vaultFolders)) throw new Error('vaultNames and vaultFolders are required');
	const results = new Map(pages.map((p) => [p.note, []]));
	const parsed = new Map();

	for (const page of pages) {
		const { issues, data, body } = checkCompiledPage(`${page.slug}.md`, page.text);
		results.get(page.note).push(...issues);
		parsed.set(page.note, { data, body, ids: headingIds(body) });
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

	// Structure: vault folder paths.
	const folderNames = new Set();
	for (const folder of vaultFolders) {
		for (const segment of String(folder).split('/')) if (segment.trim()) folderNames.add(segment.trim());
	}
	const folderPatterns = [...folderNames].map((f) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(f)}/`, 'iu'));
	for (const page of pages) {
		// Site URLs share words with folder names (`/places/`), so link
		// destinations are left out.
		const text = page.text.replace(/\]\([^)\n]*\)/g, ']()');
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
			if (anchor && !parsed.get(targetNote).ids.has(anchor)) results.get(page.note).push({ code: 'links:anchor', detail: href });
		}
	}

	// Registry: titles and aliases (SPEC §3.4).
	const hidden = vaultNames
		.filter((n) => typeof n === 'string' && n.trim() && !registry.has(n) && !registry.isStructural(n))
		.map(words);
	for (const page of pages) {
		if (manifest[page.note]?.status === 'deterministic') continue;
		const { data } = parsed.get(page.note);
		if (!data) continue;
		if (typeof data.title === 'string' && !registry.has(data.title)) {
			const titleWords = words(data.title);
			if (hidden.some((h) => containsWords(titleWords, h))) results.get(page.note).push({ code: 'registry:title', detail: data.title });
		}
		for (const alias of Array.isArray(data.aliases) ? data.aliases : []) {
			if (typeof alias === 'string' && !registry.has(alias)) results.get(page.note).push({ code: 'registry:alias', detail: alias });
		}
	}

	return results;
}

/**
 * Compile sources in memory and check them. Returns every source's issues,
 * compile failures included: `{ results: Map(note → issues), pages }`.
 */
export function checkSources({ sources, manifest, registry, vaultNames, vaultFolders, mode = 'generator', today = todayUtc() }) {
	const { pages, failures } = compileSources({ sources, manifest, registry, today });
	const results = checkPages({ pages, manifest, registry, vaultNames, vaultFolders, mode });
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
			report: { type: 'string' },
			verbose: { type: 'boolean', default: false },
		},
	});
	const required = ['sources', 'manifest', 'registry', 'vault-names', 'vault-folders'];
	if (required.some((k) => !values[k]) || !MODES.includes(values.mode)) {
		console.error('usage: check.mjs --sources <dir> --manifest <file> --registry <file> --vault-names <file> --vault-folders <file> [--mode generator|full] [--report <file>] [--verbose]');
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
