#!/usr/bin/env node
// The generator-mode check (SPEC §5.8, §5.9), as the generator runs it:
//
//   node scripts/generator-check.mjs
//
// It takes no arguments. The orchestrator sets PORTAL_GENERATOR_SCRATCH to
// the batch's scratch folder (scripts/lib/generator.mjs), and Claude may run
// exactly this command and nothing else. It compiles every published source
// with the batch's new sources from `out/` laid over them, and runs the
// schema, structure, links, and registry checks: never the hidden-name or
// real-name checks, which would show the generator hidden names.
//
// A source that sets an `access` no ruling gives it gets a warning
// (`access:unruled`), not a failure: the sync takes it out.
//
// It prints the issues for the batch's own pages, which name notes. That
// output goes to Claude, inside the private run, and nowhere else.

import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSources } from './check.mjs';
import { readSources } from './compile.mjs';
import { accessSource, accessUnruled, partySource, slugFor } from './lib/generator.mjs';
import { loadRegistry } from './lib/names.mjs';

export async function generatorCheck(scratch) {
	const json = async (...p) => JSON.parse(await readFile(path.join(scratch, ...p), 'utf8'));
	// The sync applies the Policy's party rules to every source (hero pages
	// get their campaign), and the rulings that hide pages, so the check does too.
	const party = await json('check', 'party.json').catch(() => ({}));
	const access = await json('check', 'access.json').catch(() => ({}));
	const ruled = (rules, note) => (Object.hasOwn(rules, note) ? rules[note] : undefined);
	const withRulings = ({ note, text }) => ({ note, text: partySource(accessSource(text, ruled(access, note)), ruled(party, note)) });
	const published = (await readSources(path.join(scratch, 'check', 'published'))).map(withRulings);
	// out/ also holds decisions.json: only the Markdown sources are pages.
	const outDir = path.join(scratch, 'out');
	const fresh = [];
	const unruled = [];
	for (const name of (await readdir(outDir)).sort()) {
		if (!name.endsWith('.md') || name.startsWith('.')) continue;
		const source = { note: name.slice(0, -3), text: await readFile(path.join(outDir, name), 'utf8') };
		if (accessUnruled(source.text, ruled(access, source.note))) unruled.push(source.note);
		fresh.push(withRulings(source));
	}
	const manifest = await json('check', 'manifest.json');
	const own = new Set(fresh.map((s) => s.note));
	for (const { note, text } of fresh) manifest[note] = { ...(manifest[note] ?? {}), status: 'published', slug: slugFor(note, text, manifest[note]) ?? 'unknown' };
	const sources = [...published.filter((s) => !own.has(s.note)), ...fresh];
	const { results } = checkSources({
		sources,
		manifest,
		registry: loadRegistry(await json('registry.json')),
		vaultNames: (await json('check', 'vault-names.json')).names,
		vaultFolders: [],
		mode: 'generator',
		access,
	});
	return { results: [...results].filter(([note]) => own.has(note)), checked: own.size, unruled };
}

async function main() {
	const scratch = process.env.PORTAL_GENERATOR_SCRATCH;
	if (!scratch || !path.isAbsolute(scratch)) {
		console.error('generator-check: PORTAL_GENERATOR_SCRATCH is not set; only the sync runs this.');
		process.exit(2);
	}
	try {
		const { results, checked, unruled } = await generatorCheck(scratch);
		const failing = results.filter(([, issues]) => issues.length > 0);
		if (checked === 0) console.log('generator-check: no sources in out/ yet.');
		for (const [note, issues] of results) {
			console.log(issues.length === 0 ? `PASS ${note}` : `FAIL ${note}: ${issues.map((i) => (i.detail ? `${i.code} (${i.detail})` : i.code)).join('; ')}`);
		}
		for (const note of unruled) console.log(`WARN ${note}: access:unruled (remove \`access\`: only a ruling sets it, and the sync takes this one out)`);
		console.log(`generator-check: ${checked} page(s), ${failing.length} failing`);
		if (failing.length > 0) process.exitCode = 1;
	} catch (err) {
		console.error(`generator-check: error (${err?.code ?? err?.name ?? 'unknown'})`);
		process.exit(2);
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
