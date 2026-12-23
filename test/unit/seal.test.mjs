// The seal step (scripts/seal.mjs, docs/specs/hidden-records.md): a sealed
// record's HTML leaves its page, and only its key brings it back.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { contentArea } from '../../scripts/lib/content-area.mjs';
import { formatKeys } from '../../scripts/lib/hidden-pages.mjs';
import { sealSite } from '../../scripts/seal.mjs';
import { deriveKey, isSealedRecord, openRecord } from '../../src/lib/hidden.mjs';
import { root } from '../helpers.mjs';

const SEALED = 'x8f2c5n1r7d3h9qe';
const UNLISTED = 'k3v9q2m7x8p4t6wa';
const KDF = { salt: 'Zml4dHVyZS1zYWx0LTAwMQ', iterations: 1000 };
const key = await deriveKey('the tide keeps its own ledger', KDF);
const RECORD = '<p>Count the ships “by their bells”.</p>\n<div class="sl-heading-wrapper level-h2"><h2 id="a">A &#x3C;div> B</h2></div><aside title="> </div> <"><p>Wait.</p></aside>\n';
const page = (inner, seal = `<div class="portal-seal" data-seal="${SEALED}"><p>This record is sealed.</p></div>`) => `<!DOCTYPE html><html><head><title>A letter</title></head><body><main><div class="content-panel"><h1 id="_top">A letter</h1></div>${seal}<div class="portal-effect"><div class="sl-markdown-content">${inner}</div></div><footer><div>Foot</div></footer></main></body></html>`;
const keysFile = (pages) => ({ version: 1, ...KDF, pages });
const BOTH = keysFile([{ page: `hidden/${UNLISTED}`, sealed: false, keys: [] }, { page: `hidden/${SEALED}`, sealed: true, keys: [key] }]);

const cleanup = [];
after(async () => {
	for (const dir of cleanup) await rm(dir, { recursive: true, force: true });
});
async function site(files) {
	const dir = await mkdtemp(path.join(os.tmpdir(), 'portal-seal-'));
	cleanup.push(dir);
	for (const [rel, text] of Object.entries(files)) {
		await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
		await writeFile(path.join(dir, rel), text);
	}
	return dir;
}
const at = (token) => `hidden/${token}/index.html`;
const files = () => ({ 'index.html': '<main></main>', [at(SEALED)]: page(RECORD), [at(UNLISTED)]: page('<p>A cellar.</p>', '') });

test('the content area is found by balanced divs, and only when there is exactly one', () => {
	const html = page(RECORD);
	const area = contentArea(html);
	assert.equal(html.slice(area.start, area.end), RECORD);
	assert.equal(contentArea('<main></main>'), null);
	assert.equal(contentArea('<div class="sl-markdown-content">never closed'), null);
	assert.equal(contentArea(`${html}${html}`), null);
	assert.equal(contentArea('<div class="sl-markdown-content"><div class="sl-markdown-content"></div></div>'), null);
	assert.equal(contentArea('<div class="not-sl-markdown-content"></div>'), null);
	const empty = '<div class="x sl-markdown-content" ></div>';
	assert.deepEqual(contentArea(empty), { start: empty.length - 6, end: empty.length - 6 });
});

test('a sealed record leaves its page, and its key brings it back', async () => {
	const dir = await site(files());
	assert.deepEqual(await sealSite(dir, BOTH), { sealed: 1, unused: 0, problems: [] });
	const html = await readFile(path.join(dir, at(SEALED)), 'utf8');
	assert.equal(html, page(''), 'only the content area changed');
	assert.deepEqual(await readdir(path.join(dir, 'sealed')), [`${SEALED}.json`]);
	const text = await readFile(path.join(dir, 'sealed', `${SEALED}.json`), 'utf8');
	assert.doesNotMatch(text, /ships|bells/);
	const record = JSON.parse(text);
	assert.ok(isSealedRecord(record));
	assert.equal(await openRecord(record, key), RECORD);
	assert.equal(await openRecord(record, await deriveKey('the tide keeps its ledger', KDF)), null);
	assert.equal(await readFile(path.join(dir, at(UNLISTED)), 'utf8'), files()[at(UNLISTED)], 'an unlisted page is left alone');
	// Again: the record is gone from the page, and sealing nothing would lose it.
	assert.deepEqual(await sealSite(dir, BOTH), { sealed: 0, unused: 0, problems: ['nothing to seal'] });
	assert.equal(await readFile(path.join(dir, 'sealed', `${SEALED}.json`), 'utf8'), text);
});

test('a page deleted from the content repo is still taken down: its key is only counted', async () => {
	const without = (rel) => Object.fromEntries(Object.entries(files()).filter(([k]) => k !== rel));
	assert.deepEqual(await sealSite(await site(without(at(SEALED))), BOTH), { sealed: 0, unused: 1, problems: [] });
	assert.deepEqual(await sealSite(await site(without(at(UNLISTED))), BOTH), { sealed: 1, unused: 1, problems: [] });
});

test('a record is written before it leaves its page', async () => {
	const dir = await site(files());
	await mkdir(path.join(dir, 'sealed', `${SEALED}.json`), { recursive: true }); // so the record can't be written
	await assert.rejects(sealSite(dir, BOTH), { code: 'EISDIR' });
	assert.equal(await readFile(path.join(dir, at(SEALED)), 'utf8'), files()[at(SEALED)], 'the page still holds it');
});

test('the site and the keys file must agree, or nothing is written', async () => {
	const only = (token) => keysFile(BOTH.pages.filter((p) => p.page.endsWith(token)));
	const cases = [
		[files(), only(UNLISTED), ['page with no key']],
		[files(), keysFile(BOTH.pages.map((p) => ({ ...p, sealed: false }))), ['sealed page with no key']],
		[{ ...files(), [at(SEALED)]: page(RECORD, '') }, BOTH, ['sealed page with no seal']],
		[{ ...files(), [at(SEALED)]: page(RECORD, `<div data-seal="${UNLISTED}"></div>`) }, BOTH, ['sealed page with no seal']],
		[{ ...files(), [at(SEALED)]: page(RECORD).replace('sl-markdown-content', 'other') }, BOTH, ['no content area']],
		[{ ...files(), 'hidden/a-page/index.html': page('x', '') }, BOTH, ['not a hidden page']],
	];
	for (const [tree, keys, problems] of cases) {
		const dir = await site(tree);
		assert.deepEqual(await sealSite(dir, keys), { sealed: 0, unused: 0, problems });
		await assert.rejects(readdir(path.join(dir, 'sealed')), { code: 'ENOENT' });
		for (const [rel, text] of Object.entries(tree)) assert.equal(await readFile(path.join(dir, rel), 'utf8'), text);
	}
});

test('the command prints counts only, and passes with nothing hidden', async () => {
	const script = path.join(root, 'scripts', 'seal.mjs');
	const dir = await site(files());
	const keys = path.join(await site({ 'keys.json': formatKeys(BOTH) }), 'keys.json');
	assert.equal(execFileSync(process.execPath, [script, dir, '--keys', keys], { encoding: 'utf8' }), 'seal: sealed 1 record(s)\n');
	const again = spawnSync(process.execPath, [script, dir, '--keys', keys], { encoding: 'utf8' });
	assert.deepEqual([again.status, again.stderr], [1, 'seal: FAIL (nothing to seal: 1)\n']);
	const bare = await site({ 'index.html': '<main></main>' });
	assert.equal(execFileSync(process.execPath, [script, bare, '--keys', path.join(bare, 'none.json')], { encoding: 'utf8' }), 'seal: sealed 0 record(s)\n');
	const bad = spawnSync(process.execPath, [script, dir, '--keys', path.join(await site({ 'keys.json': '{}' }), 'keys.json')], { encoding: 'utf8' });
	assert.deepEqual([bad.status, bad.stderr], [1, 'seal: FAIL (the keys file is not sound)\n']);
});
