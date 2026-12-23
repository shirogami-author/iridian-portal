#!/usr/bin/env node
// Build the site from the invented fixture world (test/fixtures/world), for
// CI and local testing (SPEC §6, M2):
//
// 1. compile the fixture sources into _fixture/docs/ (scripts/compile.mjs);
// 2. write the hidden pages' keys file, _fixture/assets/hidden.json, from the
//    fixture Policy's words, with the sync's own functions;
// 3. stage them into src/content/ (scripts/stage-content.mjs);
// 4. run `astro build`.
//
// Then `node --test test/site/` checks the built HTML. The fixture world is
// invented, so this script's output may name pages.
//
//   node scripts/build-fixture-site.mjs

import { execFileSync } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePage } from '../src/lib/frontmatter.mjs';
import { readCompiled } from './compile.mjs';
import { buildKeys, hiddenCounts, hiddenLine, hiddenRulings, writeKeys } from './lib/hidden-pages.mjs';
import { parsePolicy } from './lib/policy.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const world = path.join(root, 'test', 'fixtures', 'world');
const out = path.join(root, '_fixture');
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit' });

await rm(out, { recursive: true, force: true });
run(process.execPath, [
	'scripts/compile.mjs',
	'--sources', path.join(world, 'sources'),
	'--manifest', path.join(world, 'manifest.json'),
	'--registry', path.join(world, 'registry.json'),
	'--out', out,
	'--date', '2026-11-01',
	'--images', path.join(world, 'images'),
	'--policy', path.join(world, 'policy.md'),
	'--verbose',
]);

const manifest = JSON.parse(await readFile(path.join(world, 'manifest.json'), 'utf8'));
const { words } = hiddenRulings(parsePolicy(await readFile(path.join(world, 'policy.md'), 'utf8')), { resolveTitle: (t) => (Object.hasOwn(manifest, t) ? t : null) });
const noteAt = new Map(Object.entries(manifest).map(([note, { slug }]) => [slug, note]));
const pages = [...(await readCompiled(out))].map(([slug, text]) => ({ note: noteAt.get(slug), slug, data: parsePage(text).data }));
// A fixed salt, so the fixture site is the same in every build.
const keys = await buildKeys({ pages, words, previous: { salt: 'Zml4dHVyZS1zYWx0LTAwMQ' } });
await writeKeys(out, keys);
console.log(`build-fixture-site: ${hiddenLine(hiddenCounts(keys))}`);

run(process.execPath, ['scripts/stage-content.mjs', out]);
run(process.execPath, [path.join(root, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build']);
