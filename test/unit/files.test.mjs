// Downloadable files (SPEC §5.6): reading their text, the index, the
// compiler's links, the checks, writing them, the build guard, staging, and
// the `file` ruling. Every file is invented.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkPages, checkSources } from '../../scripts/check.mjs';
import { compileSources } from '../../scripts/compile.mjs';
import { MAX_FILE_BYTES, downloadHref, downloadsIn, readableText } from '../../scripts/lib/files.mjs';
import { buildImageIndex, embedsIn, imageResolver, writeFileAssets } from '../../scripts/lib/images.mjs';
import { parsePolicy, policyForGenerator } from '../../scripts/lib/policy.mjs';
import { noteRulings } from '../../scripts/lib/vault.mjs';
import { guardContent } from '../../src/integrations/content-guard.mjs';
import { loadWorld, makeEpub, makePdf, registryOf, root, source } from '../helpers.mjs';

const book = () =>
	makeEpub({
		'META-INF/container.xml': '<container><rootfile full-path="OEBPS/content.opf"/></container>',
		'OEBPS/content.opf': '<package><metadata><title>Salt and Lanterns</title><creator>Wendeline Quillfeather</creator></metadata></package>',
		'OEBPS/chapter.xhtml': '<html><body><p>The lamplighter&rsquo;s daughter met Tamsin at dusk.</p><img alt="A map of Gullhaven" src="map.png"/></body></html>',
	});

/** A folder of files: `{ rel: bytes }`. Returns `{ root, files }` for buildImageIndex. */
async function folder(files) {
	const dir = await mkdtemp(path.join(tmpdir(), 'portal-files-'));
	for (const [rel, bytes] of Object.entries(files)) {
		await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
		await writeFile(path.join(dir, rel), bytes);
	}
	return { root: dir, files: Object.keys(files).map((rel) => ({ rel })) };
}

test('readable text: an EPUB in full (attributes and entities too); a PDF’s metadata, compressed or not', async () => {
	const epub = readableText(await book(), 'epub');
	assert.match(epub, /Wendeline Quillfeather/);
	assert.match(epub, /lamplighter’s daughter met Tamsin/);
	assert.match(epub, /A map of Gullhaven/, 'attribute values count');
	assert.match(epub, /OEBPS chapter xhtml/, 'entry names count');
	assert.match(readableText(await makeEpub({ 'a.xhtml': '<p>Stored text</p>' }, { store: true }), 'epub'), /Stored text/);

	const pdf = readableText(await makePdf({ Title: 'Tide Table', Author: 'Wendeline \\(the elder\\) Quillfeather' }, { streamInfo: { Creator: 'Gullhaven Press' }, xmp: '<dc:creator>Wick Tallow</dc:creator>' }), 'pdf');
	assert.match(pdf, /Tide Table/);
	assert.match(pdf, /Wendeline \(the elder\) Quillfeather/);
	assert.match(pdf, /Gullhaven Press/, 'inside a Flate stream');
	assert.match(pdf, /Wick Tallow/, 'XMP');
	// UTF-16 text strings, as hex.
	const utf16 = Buffer.from('﻿Salt', 'utf16le').swap16().toString('hex');
	assert.match(readableText(Buffer.from(`%PDF-1.4\n<< /Title <${utf16}> >>\n`), 'pdf'), /Salt/);
});

test('readable text: a file that is not what its extension says is unreadable', async () => {
	assert.equal(readableText(Buffer.from('%PDF'), 'epub'), null);
	assert.equal(readableText(await book(), 'pdf'), null);
	assert.equal(readableText(Buffer.from('PK\u0003\u0004 not really a zip'), 'epub'), null);
	// A zip whose first entry isn't the EPUB mimetype.
	const zip = await makeEpub({ 'a.txt': 'x' });
	zip.write('mimetypf', 30, 'latin1');
	assert.equal(readableText(zip, 'epub'), null);
});

test('the index: files are held until a ruling publishes them; hidden folders, size, and unreadable files', async () => {
	const { root: dir, files } = await folder({
		'Attachments/Salt and Lanterns.epub': await book(),
		'Attachments/Tide Table.pdf': await makePdf({ Title: 'Tide Table' }),
		'Attachments/broken.pdf': Buffer.from('not a pdf'),
		'Attachments/huge.pdf': Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(MAX_FILE_BYTES)]),
		'DM Notes/Plans.pdf': await makePdf({ Title: 'Plans' }),
		'Attachments/portrait.txt': Buffer.from('not indexed'),
	});
	const index = await buildImageIndex({ root: dir, files, fileRulings: [{ file: 'Salt and Lanterns.epub', text: 'publish' }, { file: 'Plans.pdf', text: 'publish' }] });
	assert.deepEqual(index.images, []);
	const status = Object.fromEntries(index.files.map((f) => [f.rel, [f.status, f.reason]]));
	assert.deepEqual(status, {
		'Attachments/Salt and Lanterns.epub': ['publish', 'ruling'],
		'Attachments/Tide Table.pdf': ['held', 'needs-ruling'],
		'Attachments/broken.pdf': ['unreadable', 'unreadable'],
		'Attachments/huge.pdf': ['too-large', 'too-large'],
		'DM Notes/Plans.pdf': ['hidden', 'dm-or-dot-folder'],
	});
	const files2 = imageResolver(index);
	const r = files2.resolveFile('salt and lanterns.EPUB');
	assert.equal(r.status, 'publish');
	assert.match(r.asset, /^files\/[0-9a-f]{32}\.epub$/);
	assert.match(files2.fileText(r.asset), /Wendeline Quillfeather/);
	assert.equal(files2.resolveFile('Plans.pdf').status, 'hidden');
	assert.equal(files2.resolveFile('portrait.png').status, 'not-file');
	assert.equal(files2.resolve('Salt and Lanterns.epub').status, 'not-image');
	// A hold beats a publish.
	const held = await buildImageIndex({ root: dir, files, fileRulings: [{ file: 'Salt and Lanterns.epub', text: 'publish' }, { file: 'Attachments/Salt and Lanterns.epub', text: 'hold' }] });
	assert.equal(imageResolver(held).resolveFile('Salt and Lanterns.epub').status, 'held');
});

test('notes link files: links and embeds of a file count, as images only count embedded', () => {
	assert.deepEqual([...embedsIn('[[Book.pdf|Read it]] ![[Other.epub]] [[portrait.png]] ![[art.png]] [[Some Note]]')].sort(), ['art.png', 'book.pdf', 'other.epub']);
});

async function compileWorld() {
	const { root: dir, files } = await folder({ 'Attachments/Salt and Lanterns.epub': await book(), 'Attachments/Tide Table.pdf': await makePdf({ Title: 'Tide Table' }) });
	const images = imageResolver(await buildImageIndex({ root: dir, files, fileRulings: [{ file: 'Salt and Lanterns.epub', text: 'publish' }] }));
	return { dir, images };
}

test('the compiler: a file link becomes a download named after the page; held files hold the page', async () => {
	const { images } = await compileWorld();
	const manifest = {
		Book: { status: 'published', slug: 'items/salt-and-lanterns' },
		Table: { status: 'published', slug: 'items/tide-table' },
		Stray: { status: 'published', slug: 'items/stray' },
		Hand: { status: 'published', slug: 'items/hand' },
	};
	const noteEmbeds = new Map([
		['Book', embedsIn('[[Salt and Lanterns.epub|Read]]')],
		['Table', embedsIn('[[Tide Table.pdf]]')],
		['Stray', new Set()],
	]);
	const sources = [
		{ note: 'Book', text: source({ title: 'Salt and Lanterns', category: 'item' }, '## Read It\n\n[[Salt and Lanterns.epub|Download the EPUB]] · [[Attachments/Salt and Lanterns.epub]]') },
		{ note: 'Table', text: source({ title: 'Tide Table', category: 'item' }, '[[Tide Table.pdf|Download]]') },
		{ note: 'Stray', text: source({ title: 'Stray', category: 'item' }, '[[Salt and Lanterns.epub|Download]]') },
		{ note: 'Hand', text: source({ title: 'Hand', category: 'item' }, `[Download](/iridian-portal/downloads/${'a'.repeat(32)}/hand.pdf)`) },
	];
	const { pages, failures, stats } = compileSources({ sources, manifest, registry: registryOf([]), today: '2026-12-09', images, noteEmbeds });
	const bookPage = pages.find((p) => p.note === 'Book');
	const href = downloadHref(images.resolveFile('Salt and Lanterns.epub').asset, 'items/salt-and-lanterns');
	assert.match(href, /^\/iridian-portal\/downloads\/[0-9a-f]{32}\/salt-and-lanterns\.epub$/);
	assert.ok(bookPage.body.includes(`[Download the EPUB](${href}) · [Salt and Lanterns (EPUB)](${href})`), bookPage.body);
	assert.doesNotMatch(bookPage.text, /Attachments/);
	assert.equal(stats.filesLinked, 2);
	assert.deepEqual(
		failures.map((f) => [f.note, f.issues.map((i) => i.code)]).sort(),
		[['Hand', ['files:markdown']], ['Stray', ['files:not-in-note']], ['Table', ['files:held']]],
	);
	// Without an index (the generator's check), a file link is its label.
	const plain = compileSources({ sources: sources.slice(0, 1), manifest, registry: registryOf([]), today: '2026-12-09' });
	assert.match(plain.pages[0].body, /^Download the EPUB · Salt and Lanterns \(EPUB\)$/m);
});

test('checks: download links reach a published file named after the page; file text meets the name checks', async () => {
	const { images } = await compileWorld();
	const asset = images.resolveFile('Salt and Lanterns.epub').asset;
	const page = (slug, href) => ({ note: 'Book', slug, text: `---\ntitle: "Salt and Lanterns"\ncategory: "item"\n---\n\n[Download](${href})\n` });
	const codes = (p, options = {}) =>
		checkPages({ pages: [p], manifest: {}, registry: registryOf([]), vaultNames: [], vaultFolders: [], images, ...options })
			.get('Book')
			.map((i) => i.code);
	const good = downloadHref(asset, 'items/salt-and-lanterns');
	assert.deepEqual(codes(page('items/salt-and-lanterns', good)), []);
	assert.deepEqual(codes(page('items/salt-and-lanterns', good.replace('salt-and-lanterns.epub', 'other-name.epub'))), ['files:name']);
	assert.deepEqual(codes(page('items/salt-and-lanterns', `/iridian-portal/downloads/${'b'.repeat(32)}/salt-and-lanterns.epub`)), ['files:missing']);
	assert.deepEqual(codes(page('items/salt-and-lanterns', '/iridian-portal/downloads/Salt.epub')), ['files:link']);
	assert.deepEqual(codes(page('items/salt-and-lanterns', good), { images: null }), ['files:unverified']);
	// Full mode: the book's text is checked like the page's.
	const full = (hidden, realNames) => codes(page('items/salt-and-lanterns', good), { mode: 'full', hidden, realNames });
	assert.deepEqual(full([], []), []);
	assert.deepEqual(full([{ name: 'Gullhaven', note: 'Gullhaven' }], []), ['files:hidden-name']);
	// In a file, a hidden name counts only where it's written as a name: the
	// book's "the lamplighter's daughter" isn't the hidden "Lamplighter".
	assert.deepEqual(full([{ name: 'Lamplighter', note: 'Someone' }, { name: 'Daughters', note: 'Someone Else' }], []), []);
	assert.deepEqual(full([{ name: 'Map of Gullhaven', note: 'Gullhaven' }], []), [], 'lowercase in the text');
	assert.deepEqual(full([{ name: 'map of Gullhaven', note: 'Gullhaven' }], []), ['files:hidden-name'], 'its own lowercase words match lowercase text');
	assert.deepEqual(full([], ['Wendeline Quillfeather']), ['files:real-name']);
	// The fixture world, with its published file, passes.
	const world = await loadWorld();
	const { results } = checkSources({ ...world, today: '2026-12-09' });
	assert.deepEqual([...results].filter(([, i]) => i.length > 0), []);
	const ledger = checkSources({ ...world, today: '2026-12-09' }).pages.find((p) => p.slug === 'items/the-harbor-ledger');
	assert.equal(downloadsIn(ledger.text).length, 2);
});

test('files are written to assets/files as they are, and removed when no page links them', async () => {
	const { dir, images } = await compileWorld();
	const asset = images.resolveFile('Salt and Lanterns.epub').asset;
	const content = await mkdtemp(path.join(tmpdir(), 'portal-file-assets-'));
	const page = { text: `[Download](${downloadHref(asset, 'items/salt-and-lanterns')})\n` };
	assert.deepEqual(await writeFileAssets(content, [page], { images, root: dir }), { used: 1, written: 1, removed: 0 });
	const [hash] = await readdir(path.join(content, 'assets', 'files'));
	const written = await readFile(path.join(content, 'assets', 'files', hash, 'salt-and-lanterns.epub'));
	assert.deepEqual(written, await readFile(path.join(dir, 'Attachments', 'Salt and Lanterns.epub')));
	assert.deepEqual(await writeFileAssets(content, [page], { images, root: dir }), { used: 1, written: 0, removed: 0 });
	assert.deepEqual(await writeFileAssets(content, [], { images, root: dir }), { used: 0, written: 0, removed: 1 });
	assert.deepEqual(await readdir(path.join(content, 'assets', 'files')), []);
});

test('the build guard: only published files in downloads, and every download a page links is there', async () => {
	const dir = await mkdtemp(path.join(tmpdir(), 'portal-guard-files-'));
	const docs = path.join(dir, 'docs');
	const downloads = path.join(dir, 'downloads');
	await mkdir(path.join(docs, 'items'), { recursive: true });
	const hash = 'c'.repeat(32);
	await writeFile(path.join(docs, 'items', 'book.md'), `---\ntitle: "Book"\ncategory: "item"\n---\n\n[Download](/iridian-portal/downloads/${hash}/book.pdf)\n`);
	assert.deepEqual((await guardContent(docs)).problems, [{ code: 'files:missing', file: 'items/book.md' }]);
	await mkdir(path.join(downloads, hash), { recursive: true });
	await writeFile(path.join(downloads, hash, 'book.pdf'), await makePdf({ Title: 'Book' }));
	assert.deepEqual((await guardContent(docs, undefined, downloads)).problems, []);
	await writeFile(path.join(downloads, hash, 'Original Name.pdf'), 'x');
	assert.deepEqual((await guardContent(docs, undefined, downloads)).problems, [{ code: 'structure:download', file: `downloads/${hash}/Original Name.pdf` }]);
});

test('staging refuses a file asset that is not a published file', async () => {
	const dir = await mkdtemp(path.join(tmpdir(), 'portal-stage-files-'));
	await mkdir(path.join(dir, 'docs'), { recursive: true });
	await writeFile(path.join(dir, 'docs', 'index.md'), '---\ntitle: "Home"\n---\n\nHello.\n');
	await mkdir(path.join(dir, 'assets', 'files', 'd'.repeat(32)), { recursive: true });
	// Only the refusal is tested: it comes before staging replaces anything.
	await writeFile(path.join(dir, 'assets', 'files', 'd'.repeat(32), 'Secret Plans.pdf'), 'x');
	let out = '';
	try {
		execFileSync(process.execPath, [path.join(root, 'scripts', 'stage-content.mjs'), dir], { stdio: 'pipe' });
	} catch (err) {
		out = String(err.stderr);
	}
	assert.match(out, /not a hash-named image, a published file, or a tree/);
	assert.doesNotMatch(out, /Secret Plans/);
});

test('the file ruling: in the Policy, in note frontmatter, and as the generator sees it', () => {
	const parsed = parsePolicy('- file Attachments/Salt and Lanterns.epub: publish\n- file Tide Table.pdf: hold\n');
	assert.deepEqual(parsed.files, [
		{ file: 'Attachments/Salt and Lanterns.epub', text: 'publish' },
		{ file: 'Tide Table.pdf', text: 'hold' },
	]);
	assert.equal(parsed.counts.file, 2);
	assert.match(policyForGenerator(parsed), /^- file Salt and Lanterns\.epub: publish$/m);
	const note = { title: 'Salt and Lanterns', frontmatter: { portal: ['file Salt and Lanterns.pdf: publish', '#Overview: publish'] } };
	assert.deepEqual(noteRulings(note), ['- file Salt and Lanterns.pdf: publish', '- [[Salt and Lanterns]]#Overview: publish']);
});
