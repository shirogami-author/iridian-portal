// Staging the hidden pages' keys file (scripts/stage-content.mjs,
// docs/specs/hidden-records.md). Runs in a copy of the script's own layout,
// so it never touches this checkout's staged content.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { root } from '../helpers.mjs';

const dir = await mkdtemp(path.join(os.tmpdir(), 'portal-stage-'));
after(() => rm(dir, { recursive: true, force: true }));

test('staging copies the keys file where the build reads it, and clears an old one', async () => {
	const content = path.join(dir, 'content');
	const script = path.join(dir, 'repo', 'scripts', 'stage-content.mjs');
	const staged = path.join(dir, 'repo', 'src', 'content', 'hidden.json');
	await mkdir(path.dirname(script), { recursive: true });
	await copyFile(path.join(root, 'scripts', 'stage-content.mjs'), script);
	await mkdir(path.join(content, 'docs'), { recursive: true });
	await mkdir(path.join(content, 'assets'));
	await writeFile(path.join(content, 'docs', 'index.md'), '# Home\n');
	await writeFile(path.join(content, 'assets', 'hidden.json'), '{"pages":[]}\n');
	const run = () => spawnSync(process.execPath, [script, content], { encoding: 'utf8' });
	assert.match(run().stdout, /staged 1 page\(s\).* a keys file\n$/);
	assert.equal(await readFile(staged, 'utf8'), '{"pages":[]}\n');
	await rm(path.join(content, 'assets', 'hidden.json'));
	assert.match(run().stdout, / no keys file\n$/);
	await assert.rejects(stat(staged), { code: 'ENOENT' });
	// Only that name, only there.
	await writeFile(path.join(content, 'assets', 'hidden2.json'), '{}');
	assert.equal(run().status, 1);
});
