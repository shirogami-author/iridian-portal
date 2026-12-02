#!/usr/bin/env node
// Build the site from the invented fixture world (test/fixtures/world), for
// CI and local testing (SPEC §6, M2):
//
// 1. compile the fixture sources into _fixture/docs/ (scripts/compile.mjs);
// 2. stage them into src/content/docs/ (scripts/stage-content.mjs);
// 3. run `astro build`.
//
// Then `node --test test/site/` checks the built HTML. The fixture world is
// invented, so this script's output may name pages.
//
//   node scripts/build-fixture-site.mjs

import { execFileSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
run(process.execPath, ['scripts/stage-content.mjs', out]);
run(process.execPath, [path.join(root, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build']);
