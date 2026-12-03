// Images (SPEC §5.6, M7): the image index, the compiler's embeds, the page
// rules, the checks, the build guard, and staging. Every image is invented.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { checkPages, checkSources } from '../../scripts/check.mjs';
import { compileSources } from '../../scripts/compile.mjs';
import { assetsIn, buildImageIndex, embedTarget, embedsIn, imageResolver, isBattleMap, writeAssets } from '../../scripts/lib/images.mjs';
import { noteRulings } from '../../scripts/lib/vault.mjs';
import { checkCompiledPage } from '../../src/lib/page-rules.mjs';
import { guardContent } from '../../src/integrations/content-guard.mjs';
import { loadWorld, registryOf, root, source } from '../helpers.mjs';

const png = (width = 40, height = 50, colour = '#2f5d62') => sharp({ create: { width, height, channels: 3, background: colour } }).png().toBuffer();

/** A folder of image files: `{ rel: bytes }`. Returns `{ root, files }` for buildImageIndex. */
async function imageFolder(files) {
	const dir = await mkdtemp(path.join(tmpdir(), 'portal-images-'));
	for (const [rel, bytes] of Object.entries(files)) {
		await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
		await writeFile(path.join(dir, rel), bytes);
	}
	return { root: dir, files: Object.keys(files).map((rel) => ({ rel })) };
}

test('battle maps are recognized from any word of the path', () => {
	for (const rel of ['Attachments/Harbor Map.png', 'a/harbor_map_2.jpg', 'HarborMap.png', 'citymaps/inn.png', 'Battle/inn.png', 'x/battlemaps/y.webp', 'Docks Encounter.png', 'Combat grid.jpg', 'tactical/inn.png']) assert.ok(isBattleMap(rel), rel);
	for (const rel of ['Attachments/Portrait.png', 'mapleton-inn.png', 'Art/Amapola.png', 'Combatant.png']) assert.ok(!isBattleMap(rel), rel);
});

test('the image index: published, battle maps held, rulings, hidden folders, unreadable files', async () => {
	const { root: dir, files } = await imageFolder({
		'Attachments/portrait.png': await png(),
		'Attachments/Harbor Map.png': await png(60, 40, '#cfe3e6'),
		'Attachments/World Map.png': await png(61, 40, '#a9c48f'),
		'Attachments/spoiler.png': await png(10, 10, '#000000'),
		'DM Notes/cellar.png': await png(12, 12),
		'.trash/old.png': await png(13, 13),
		'Attachments/broken.png': Buffer.from('not an image'),
		'Attachments/notes.pdf': Buffer.from('%PDF'),
	});
	const rulings = [
		{ file: 'World Map.png', text: 'publish (shown in [[Session 04]])' },
		{ file: 'Attachments/spoiler.png', text: 'hold' },
	];
	const index = await buildImageIndex({ root: dir, files, rulings });
	const status = Object.fromEntries(index.images.map((i) => [i.rel, [i.status, i.reason]]));
	assert.deepEqual(status, {
		'.trash/old.png': ['hidden', 'dm-or-dot-folder'],
		'Attachments/Harbor Map.png': ['held', 'battle-map'],
		'Attachments/World Map.png': ['publish', 'ruling'],
		'Attachments/broken.png': ['unreadable', 'unreadable'],
		'Attachments/portrait.png': ['publish', 'embedded'],
		'Attachments/spoiler.png': ['held', 'ruling'],
		'DM Notes/cellar.png': ['hidden', 'dm-or-dot-folder'],
	});
	const portrait = index.images.find((i) => i.rel === 'Attachments/portrait.png');
	assert.match(portrait.asset, /^images\/[0-9a-f]{32}\.png$/);
});

test('embeds resolve by path or file name, case-insensitively; ambiguity fails closed', async () => {
	const { root: dir, files } = await imageFolder({
		'Art/one.png': await png(),
		'Art/Two.jpg': await sharp(await png()).jpeg().toBuffer(),
		'Art/same.png': await png(20, 20),
		'Other/same.png': await png(21, 21),
		'Art/secret.png': await png(22, 22),
		'DM Notes/secret.png': await png(23, 23),
	});
	const images = imageResolver(await buildImageIndex({ root: dir, files }));
	assert.equal(images.resolve('one.png').status, 'publish');
	assert.equal(images.resolve('art/ONE.png').status, 'publish');
	assert.match(images.resolve('two.JPG').asset, /\.jpg$/);
	assert.equal(images.resolve('same.png').status, 'ambiguous');
	assert.equal(images.resolve('Other/same.png').status, 'publish');
	// A DM-folder image with the same name could be the one meant.
	assert.equal(images.resolve('secret.png').status, 'ambiguous');
	assert.equal(images.resolve('nowhere.png').status, 'missing');
	assert.equal(images.resolve('Some Note').status, 'not-image');
	assert.equal(embedTarget('Art/one.png|300'), 'Art/one.png');
	assert.equal(embedTarget('one.png#page=2'), 'one.png');
});

test('assets are written resized, without metadata, and removed when no page uses them', async () => {
	const big = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: '#335566' } })
		.jpeg()
		.withExif({ IFD0: { Artist: 'Invented Painter', ImageDescription: 'harbor-sketch-original.jpg' } })
		.toBuffer();
	assert.match(big.toString('latin1'), /Invented Painter/);
	const { root: dir, files } = await imageFolder({ 'Art/sketch.jpg': big });
	const images = imageResolver(await buildImageIndex({ root: dir, files }));
	const { asset } = images.resolve('sketch.jpg');
	const content = await mkdtemp(path.join(tmpdir(), 'portal-assets-'));
	await mkdir(path.join(content, 'assets', 'images'), { recursive: true });
	await writeFile(path.join(content, 'assets', 'images', '.gitkeep'), '');
	const page = { text: `![A Page](../../assets/${asset})\n` };
	assert.deepEqual(await writeAssets(content, [page], { images, root: dir }), { used: 1, written: 1, removed: 0 });
	const out = await readFile(path.join(content, 'assets', asset));
	const meta = await sharp(out).metadata();
	assert.deepEqual([meta.width, meta.height], [1600, 800]);
	assert.equal(meta.exif, undefined);
	assert.doesNotMatch(out.toString('latin1'), /Invented Painter|harbor-sketch-original/);
	// Unchanged on a second run; removed once no page refers to it.
	assert.deepEqual(await writeAssets(content, [page], { images, root: dir }), { used: 1, written: 0, removed: 0 });
	assert.deepEqual(await writeAssets(content, [], { images, root: dir }), { used: 0, written: 0, removed: 1 });
	assert.deepEqual(await readdir(path.join(content, 'assets', 'images')), ['.gitkeep']);
});

test('the compiler: an embed becomes a hash-named image at the page depth, with the title as alt text', async () => {
	const { root: dir, files } = await imageFolder({ 'Art/hero.png': await png(), 'Art/Harbor Map.png': await png(30, 30) });
	const images = imageResolver(await buildImageIndex({ root: dir, files }));
	const manifest = { Hero: { status: 'published', slug: 'party/main/wren' }, Fight: { status: 'published', slug: 'history/fight' } };
	const sources = [
		{ note: 'Hero', text: source({ title: 'Wren', category: 'hero', campaign: 'main' }, '![[hero.png|300]]\n\n## Overview\n\nA navigator.\n\n> [!note] Sketch\n> ![[Art/hero.png]]') },
		{ note: 'Fight', text: source({ title: 'The Fight', category: 'event' }, 'A brawl.\n\n![[Harbor Map.png]]') },
	];
	const { pages, failures, stats } = compileSources({ sources, manifest, registry: registryOf([]), today: '2026-12-02', images });
	const hero = pages.find((p) => p.note === 'Hero');
	const [asset] = assetsIn(hero.text);
	assert.match(hero.body, new RegExp(`^!\\[Wren\\]\\(\\.\\./\\.\\./\\.\\./assets/${asset.replace('.', '\\.')}\\)`));
	assert.equal(assetsIn(hero.text).length, 2, 'inside an aside too');
	assert.doesNotMatch(hero.text, /hero\.png|Art\//);
	assert.deepEqual(failures.map((f) => [f.note, f.issues.map((i) => i.code)]), [['Fight', ['images:held']]]);
	assert.equal(stats.imagesEmbedded, 2);

	// Without an index (the generator's check, older callers), embeds are stripped.
	const stripped = compileSources({ sources, manifest, registry: registryOf([]), today: '2026-12-02' });
	assert.deepEqual(stripped.failures, []);
	assert.equal(assetsIn(stripped.pages.map((p) => p.text).join('\n')).length, 0);
});

test('page rules: only the compiler image form, at the right depth', () => {
	const hash = 'a'.repeat(32);
	const page = (body) => `---\ntitle: "Wren"\ncategory: "ally"\n---\n\n${body}\n`;
	const codes = (rel, body) => checkCompiledPage(rel, page(body)).issues.map((i) => i.code);
	assert.deepEqual(codes('people/wren.md', `![Wren](../../assets/images/${hash}.png)`), []);
	assert.deepEqual(codes('people/wren.md', `Text ![Wren](../../assets/images/${hash}.webp) inline.`), []);
	assert.ok(codes('people/wren.md', `![Wren](../assets/images/${hash}.png)`).includes('images:markdown'), 'wrong depth');
	assert.ok(codes('people/wren.md', `![Wren](../../assets/images/${hash}.svg)`).includes('images:markdown'));
	assert.ok(codes('people/wren.md', '![Wren](../../assets/images/harbor-map.png)').includes('images:markdown'));
	assert.ok(codes('people/wren.md', `![Wren](../../assets/images/${hash}.png "title")`).includes('images:markdown'));
	assert.ok(codes('people/wren.md', '![Wren](https://example.com/x.png)').includes('images:markdown'));
	assert.ok(codes('people/wren.md', `[x](../../assets/images/${hash}.png)`).includes('links:external'), 'a plain link to an asset');
});

test('checks: a page may refer only to an asset the index publishes', async () => {
	const world = await loadWorld();
	const { results } = checkSources({ ...world, today: '2026-12-02' });
	assert.deepEqual([...results].filter(([, i]) => i.length > 0), []);
	const text = `---\ntitle: "Wren"\ncategory: "ally"\n---\n\n![Wren](../../assets/images/${'b'.repeat(32)}.png)\n`;
	const pages = [{ note: 'Wren', slug: 'people/wren', text }];
	const check = (images) => checkPages({ pages, manifest: {}, registry: registryOf([]), vaultNames: [], vaultFolders: [], images }).get('Wren').map((i) => i.code);
	assert.deepEqual(check(world.images), ['images:missing']);
	assert.deepEqual(check(null), ['images:unverified']);
});

test('the build guard: only hash-named images in assets, and every image a page uses is there', async () => {
	const dir = await mkdtemp(path.join(tmpdir(), 'portal-guard-assets-'));
	const docs = path.join(dir, 'docs');
	const assets = path.join(dir, 'assets', 'images');
	await mkdir(path.join(docs, 'people'), { recursive: true });
	await mkdir(assets, { recursive: true });
	const hash = 'c'.repeat(32);
	await writeFile(path.join(docs, 'people', 'wren.md'), `---\ntitle: "Wren"\ncategory: "ally"\n---\n\n![Wren](../../assets/images/${hash}.png)\n`);
	assert.deepEqual((await guardContent(docs)).problems, [{ code: 'images:missing', file: 'people/wren.md' }]);
	await writeFile(path.join(assets, `${hash}.png`), await png());
	await writeFile(path.join(assets, '.gitkeep'), '');
	assert.deepEqual((await guardContent(docs)).problems, []);
	await writeFile(path.join(assets, 'Harbor Map.png'), await png());
	assert.deepEqual((await guardContent(docs)).problems, [{ code: 'structure:asset', file: 'assets/images/Harbor Map.png' }]);
});

test('staging refuses an asset that is not a hash-named image', async () => {
	const dir = await mkdtemp(path.join(tmpdir(), 'portal-stage-'));
	await mkdir(path.join(dir, 'docs'), { recursive: true });
	await writeFile(path.join(dir, 'docs', 'index.md'), '---\ntitle: "Home"\n---\n\nHello.\n');
	await mkdir(path.join(dir, 'assets', 'images'), { recursive: true });
	await writeFile(path.join(dir, 'assets', 'images', `${'d'.repeat(32)}.png`), await png());
	// Only the refusal is tested: it comes before staging replaces anything.
	await writeFile(path.join(dir, 'assets', 'images', 'portrait-original.png'), await png());
	let out = '';
	try {
		execFileSync(process.execPath, [path.join(root, 'scripts', 'stage-content.mjs'), dir], { stdio: 'pipe' });
	} catch (err) {
		out = String(err.stderr);
	}
	assert.match(out, /an asset that is not a hash-named image/);
	assert.doesNotMatch(out, /portrait-original/);
});

test('an image ruling in a note frontmatter is the Policy image line', () => {
	const note = { title: 'Wren Ashdown', frontmatter: { portal: ['image Wren Portrait.png: publish', 'exclude'] } };
	assert.deepEqual(noteRulings(note), ['- image Wren Portrait.png: publish', '- [[Wren Ashdown]]: exclude']);
});

test('image rulings: any form of the file name matches, a hold beats a publish, and only a plain "publish" publishes', async () => {
	const { root: dir, files } = await imageFolder({ 'Art/x.webp': await sharp(await png()).webp().toBuffer(), 'Art/y.png': await png(), 'Art/Old Map.png': await png(31, 31) });
	const statusOf = async (rulings, rel = 'Art/x.webp') => (await buildImageIndex({ root: dir, files, rulings })).images.find((i) => i.rel === rel).status;
	for (const file of ['[[x.webp]]', '![[x.webp]]', '![[x.webp|300]]', 'x', 'Art/x.webp', '/Art/X.WEBP']) {
		assert.equal(await statusOf([{ file, text: 'hold' }]), 'held', file);
	}
	assert.equal(await statusOf([{ file: 'x.webp', text: 'publish' }, { file: 'Art/x.webp', text: 'hold' }]), 'held');
	assert.equal(await statusOf([{ file: 'x.webp', text: 'publish? not yet' }]), 'held');
	assert.equal(await statusOf([{ file: 'Old Map.png', text: 'publish once they arrive' }], 'Art/Old Map.png'), 'held');
	assert.equal(await statusOf([{ file: 'Old Map.png', text: 'publish (shown in [[Session 04]])' }], 'Art/Old Map.png'), 'publish');
	// A ruling that names no image is counted, so the report can say so.
	assert.equal((await buildImageIndex({ root: dir, files, rulings: [{ file: 'Wrong/Prefix/x.webp', text: 'hold' }, { file: 'y.png', text: 'hold' }] })).unmatchedRulings, 1);
});

test('a held image keeps its byte-identical copies down too', async () => {
	const bytes = await png();
	const { root: dir, files } = await imageFolder({ 'Art/kept.png': bytes, 'Art/copy.png': bytes });
	const images = imageResolver(await buildImageIndex({ root: dir, files, rulings: [{ file: 'kept.png', text: 'hold' }] }));
	assert.deepEqual(images.resolve('copy.png'), { status: 'held', asset: null, reason: 'copy-of-held', rel: 'Art/copy.png' });
	// So does a DM-folder image: its copy in a public folder isn't published.
	const hidden = await imageFolder({ 'DM Notes/sketch.png': bytes, 'Art/sketch-copy.png': bytes });
	assert.equal(imageResolver(await buildImageIndex(hidden)).resolve('sketch-copy.png').status, 'held');
});

test('a truncated image is unreadable in the index, so it holds only its pages', async () => {
	const whole = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#123456' } }).jpeg().toBuffer();
	const { root: dir, files } = await imageFolder({ 'Art/cut.jpg': whole.subarray(0, Math.floor(whole.length / 2)) });
	assert.equal((await buildImageIndex({ root: dir, files })).images[0].status, 'unreadable');
});

test('a page may embed only images its own note embeds', async () => {
	const { root: dir, files } = await imageFolder({ 'Art/hero.png': await png(), 'Art/other.png': await png(41, 41) });
	const images = imageResolver(await buildImageIndex({ root: dir, files }));
	const manifest = { Hero: { status: 'published', slug: 'party/main/wren' } };
	const sources = [{ note: 'Hero', text: source({ title: 'Wren', category: 'hero', campaign: 'main' }, '![[hero.png]]\n\n![[Art/other.png]]\n\nText.') }];
	const noteEmbeds = new Map([['Hero', embedsIn('Intro.\n\n![[Art/hero.png|200]]\n')]]);
	const { failures } = compileSources({ sources, manifest, registry: registryOf([]), today: '2026-12-02', images, noteEmbeds });
	assert.deepEqual(failures[0].issues.map((i) => [i.code, i.detail]), [['images:not-in-note', 'Art/other.png']]);
});

test('an escaped bracket in alt text can not end it early, and a title with brackets still compiles', async () => {
	const hash = 'e'.repeat(32);
	const page = (body) => `---\ntitle: "Wren"\ncategory: "ally"\n---\n\n${body}\n`;
	const codes = checkCompiledPage('people/wren.md', page(`![x\\](../../assets/images/${hash}.webp)](/iridian-portal/_astro/zz.png)`)).issues.map((i) => i.code);
	assert.ok(codes.includes('images:markdown'), codes.join(', '));
	const { root: dir, files } = await imageFolder({ 'Art/hero.png': await png() });
	const images = imageResolver(await buildImageIndex({ root: dir, files }));
	const sources = [{ note: 'Hero', text: source({ title: 'Wren [the Elder]', category: 'ally' }, '![[hero.png]]\n\nText.') }];
	const { pages, failures } = compileSources({ sources, manifest: { Hero: { status: 'published', slug: 'people/wren-the-elder' } }, registry: registryOf([]), today: '2026-12-02', images });
	assert.deepEqual(failures, []);
	assert.match(pages[0].body, /^!\[Wren the Elder\]\(/);
	assert.deepEqual(checkCompiledPage('people/wren-the-elder.md', pages[0].text).issues, []);
});

test('an image between the halves of a hidden name still reads as the name', async () => {
	const world = await loadWorld();
	const text = `---\ntitle: "A Harbor"\ncategory: "place"\nregion: "saltglass-coast"\n---\n\nMae![A Harbor](../../../assets/images/${'f'.repeat(32)}.png)lis was here.\n`;
	const results = checkPages({ pages: [{ note: 'Harbor', slug: 'places/saltglass-coast/a-harbor', text }], manifest: {}, registry: world.registry, vaultNames: [], vaultFolders: [], mode: 'full', hidden: [{ name: 'Maelis', note: 'Maelis Corrow' }], realNames: [], images: world.images });
	assert.ok(results.get('Harbor').some((i) => i.code === 'names:hidden'));
});

test('round 2: the note rule compares images, not file names; sources may not write images; handouts drop held images', async () => {
	const { root: dir, files } = await imageFolder({ 'Art/hero.png': await png(), 'Secret/hero.png': await png(42, 42), 'DM Notes/letter-seal.png': await png(43, 43) });
	const images = imageResolver(await buildImageIndex({ root: dir, files }));
	const manifest = { Hero: { status: 'published', slug: 'party/main/wren' }, Letter: { status: 'published', slug: 'handouts/a-letter' } };
	const compile = (sources, noteEmbeds) => compileSources({ sources, manifest, registry: registryOf([]), today: '2026-12-02', images, noteEmbeds });
	const hero = (body) => [{ note: 'Hero', text: source({ title: 'Wren', category: 'hero', campaign: 'main' }, body) }];
	const notes = new Map([['Hero', embedsIn('![[Art/hero.png]]')], ['Letter', embedsIn('![[letter-seal.png]]')]]);
	// Same file name, another folder: a different image.
	assert.deepEqual(compile(hero('![[Secret/hero.png]]\n\nText.'), notes).failures[0].issues.map((i) => i.code), ['images:not-in-note']);
	assert.deepEqual(compile(hero('![[Art/hero.png]]\n\nText.'), notes).failures, []);
	// A source can't write the compiled image form itself.
	const [asset] = assetsIn(compile(hero('![[Art/hero.png]]\n\nText.'), notes).pages[0].text);
	assert.ok(compile(hero(`![Maelis Corrow](../../../assets/${asset})\n\nText.`), notes).failures[0].issues.some((i) => i.code === 'images:markdown'));
	// A handout keeps its text and loses an image it may not show.
	const letter = [{ note: 'Letter', text: source({ title: 'A Letter', category: 'handout' }, 'Dear friends,\n\n![[letter-seal.png]]\n\nYours.') }];
	const result = compile(letter, notes);
	assert.deepEqual(result.failures, []);
	assert.equal(assetsIn(result.pages[0].text).length, 0);
});

test('round 2: alt text must be the page title', async () => {
	const world = await loadWorld();
	const page = (alt) => ({ note: 'Orla', slug: 'people/orla', text: `---\ntitle: "Orla"\ncategory: "ally"\n---\n\n![${alt}](../../assets/images/${'a'.repeat(32)}.png)\n` });
	const codes = (alt) => checkPages({ pages: [page(alt)], manifest: {}, registry: registryOf([]), vaultNames: [], vaultFolders: [], images: world.images }).get('Orla').map((i) => i.code);
	assert.ok(codes('Maelis Corrow').includes('images:alt'));
	assert.ok(!codes('Orla').includes('images:alt'));
});

test('round 2: hedged publishes hold; rulings on hidden images count as matched; a shared-name publish publishes nothing', async () => {
	const { root: dir, files } = await imageFolder({ 'Art/Old Map.png': await png(), 'Maps/Old Map.png': await png(44, 44), 'DM Notes/plan.png': await png(45, 45) });
	const index = async (rulings) => buildImageIndex({ root: dir, files, rulings });
	const status = (i, rel) => i.images.find((x) => x.rel === rel).status;
	assert.equal(status(await index([{ file: 'Art/Old Map.png', text: 'publish (not yet)' }]), 'Art/Old Map.png'), 'held');
	assert.equal((await index([{ file: 'plan.png', text: 'hold' }])).unmatchedRulings, 0);
	const shared = await index([{ file: 'Old Map.png', text: 'publish' }]);
	assert.equal(status(shared, 'Art/Old Map.png'), 'held');
	assert.equal(status(shared, 'Maps/Old Map.png'), 'held');
	assert.equal(shared.unmatchedRulings, 1);
	assert.equal(status(await index([{ file: 'Art/Old Map.png', text: 'publish' }]), 'Art/Old Map.png'), 'publish');
});

test('round 3: image syntax in code is not an image; a publish naming several files publishes none', async () => {
	const { root: dir, files } = await imageFolder({ 'A/Art/x.png': await png(), 'B/Art/x.png': await png(46, 46) });
	const index = await buildImageIndex({ root: dir, files, rulings: [{ file: 'Art/x.png', text: 'publish' }] });
	assert.equal(index.unmatchedRulings, 1);
	const images = imageResolver(index);
	const manifest = { Note: { status: 'published', slug: 'lore/markdown' } };
	const body = 'Write `![alt](x)` in Markdown.\n\n```\n![alt](x)\n```\n';
	const { pages, failures } = compileSources({ sources: [{ note: 'Note', text: source({ title: 'Markdown', category: 'lore' }, body) }], manifest, registry: registryOf([]), today: '2026-12-02', images });
	assert.deepEqual(failures, []);
	const results = checkPages({ pages, manifest, registry: registryOf([]), vaultNames: [], vaultFolders: [], images });
	assert.deepEqual(results.get('Note'), []);
});
