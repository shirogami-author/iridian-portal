// Checks on the site built from the fixture world (SPEC §6, M2 "Done when").
// Run `node scripts/build-fixture-site.mjs` first, then
// `node scripts/seal.mjs dist`, so these test what deploys. Without a fixture
// build in dist/, they're skipped.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { deriveKey, findPage, isWordIndex, openRecord } from '../../src/lib/hidden.mjs';
import { root, loadWorld } from '../helpers.mjs';

const dist = path.join(root, 'dist');
const built = existsSync(path.join(dist, 'people', 'captain-orla-venn', 'index.html'));
const skip = built ? false : 'no fixture build in dist/ (run scripts/build-fixture-site.mjs)';
const BASE = '/iridian-portal';

async function walk(dir) {
	const files = [];
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) files.push(...(await walk(full)));
		else files.push(full);
	}
	return files;
}
const html = (slug) => readFile(path.join(dist, slug, 'index.html'), 'utf8');
/** The page's main content, without the sidebar or header. */
const main = (page) => page.slice(page.indexOf('<main'), page.indexOf('</main>'));
const text = (fragment) => fragment.replace(/<[^>]+>/g, ' ').replace(/&#39;|&rsquo;/g, "'").replace(/\s+/g, ' ');

test('no hidden name appears anywhere in the built site, search index included', { skip }, async () => {
	const { hiddenNames } = await loadWorld();
	const needles = hiddenNames.map((n) => n.toLowerCase());
	let scanned = 0;
	for (const file of await walk(dist)) {
		let content = await readFile(file);
		if (file.endsWith('.pf_fragment') || file.endsWith('.pf_index') || file.endsWith('.pf_meta') || file.endsWith('.pf_filter')) {
			content = gunzipSync(content);
		}
		const haystack = content.toString('utf8').toLowerCase();
		scanned += 1;
		for (const needle of needles) assert.ok(!haystack.includes(needle), `${path.relative(dist, file)} contains a hidden name`);
	}
	assert.ok(scanned > 20);
});

test('labeled links resolve, with the label as their text', { skip }, async () => {
	const page = main(await html('people/captain-orla-venn'));
	const links = [...page.matchAll(/<a href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map(([, href, label]) => `${label} -> ${href}`);
	for (const expected of [
		`Company -> ${BASE}/party/main/the-lantern-company/`,
		`the hooded stranger -> ${BASE}/people/the-hooded-stranger/`,
		`the old tower -> ${BASE}/places/saltglass-coast/harrowgate-lighthouse/`,
		`the tunnels -> ${BASE}/places/saltglass-coast/harrowgate/`,
		`the Company’s navigator -> ${BASE}/party/main/wren-ashdown/#overview`,
		`her early years -> #early-life`,
		`Session 3 -> ${BASE}/sessions/act-1-5/session-3-between-tides/`,
	]) {
		assert.ok(links.includes(expected), `missing link: ${expected}`);
	}
});

test('links to unpublished pages fall back to plain labels', { skip }, async () => {
	for (const slug of ['people/captain-orla-venn', 'sessions/act-1/session-2-a-couriers-coat']) {
		const page = main(await html(slug));
		assert.match(text(page), /a nervous clerk at the customs house/);
		assert.doesNotMatch(page, /<a [^>]*>a nervous clerk<\/a>/);
	}
});

test('callouts render as Starlight asides, nested ones included', { skip }, async () => {
	const page = main(await html('people/captain-orla-venn'));
	assert.match(page, /<aside aria-label="Friend of the Company" class="starlight-aside starlight-aside--tip">/);
	assert.match(page, /<aside aria-label="Warning" class="starlight-aside starlight-aside--caution">[\s\S]*<aside aria-label="What the party saw" class="starlight-aside starlight-aside--note">/);
	assert.doesNotMatch(page, /\[!|:::/);
});

test('every internal link and anchor resolves', { skip }, async () => {
	const files = (await walk(dist)).filter((f) => f.endsWith('.html'));
	const ids = new Map();
	for (const file of files) {
		const content = await readFile(file, 'utf8');
		ids.set(file, new Set([...content.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])));
	}
	let checked = 0;
	for (const file of files) {
		const content = main(await readFile(file, 'utf8'));
		for (const [, href] of content.matchAll(/<a href="([^"]+)"/g)) {
			let target = file;
			let anchor = '';
			if (href.startsWith('#')) anchor = href.slice(1);
			else if (href.startsWith(`${BASE}/downloads/`)) {
				// A download is a file, not a page.
				assert.ok(existsSync(path.join(dist, href.slice(BASE.length))), `${path.relative(dist, file)} links to a missing download: ${href}`);
			} else if (href.startsWith(`${BASE}/`)) {
				const [p, hash = ''] = href.slice(BASE.length).split('#');
				target = path.join(dist, p, 'index.html');
				anchor = hash;
				assert.ok(ids.has(target), `${path.relative(dist, file)} links to a missing page: ${href}`);
			} else assert.fail(`${path.relative(dist, file)} has an external link: ${href}`);
			if (anchor) assert.ok(ids.get(target).has(decodeURIComponent(anchor)), `${path.relative(dist, file)}: missing anchor ${href}`);
			checked += 1;
		}
	}
	assert.ok(checked > 40);
});

/** The prev/next links of a page, as page slugs. */
async function pagination(slug) {
	const page = await html(slug);
	const find = (rel) => page.match(new RegExp(`<a href="${BASE}/([^"]*)/" rel="${rel}"`))?.[1] ?? null;
	return { prev: find('prev'), next: find('next') };
}

test('session pages link to the previous and next session of their own campaign', { skip }, async () => {
	const mainCampaign = [
		'sessions/act-1/session-1-salt-and-smoke',
		'sessions/act-1/session-2-a-couriers-coat',
		'sessions/act-1-5/session-3-between-tides',
		'sessions/act-2/session-4-ashes-on-the-water',
	];
	const prisonBreak = ['sessions/prison-break/session-1-iron-doors', 'sessions/prison-break/session-2-the-long-climb'];
	for (const list of [mainCampaign, prisonBreak]) {
		for (const [i, slug] of list.entries()) {
			assert.deepEqual(await pagination(slug), { prev: list[i - 1] ?? null, next: list[i + 1] ?? null }, slug);
		}
	}
	assert.deepEqual(await pagination('people/captain-orla-venn'), { prev: null, next: null });
});

test('each campaign has a session index, in order', { skip }, async () => {
	const order = async (slug) => [...main(await html(slug)).matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]);
	assert.deepEqual(await order('sessions/main'), [
		`${BASE}/sessions/act-1/session-1-salt-and-smoke/`,
		`${BASE}/sessions/act-1/session-2-a-couriers-coat/`,
		`${BASE}/sessions/act-1-5/session-3-between-tides/`,
		`${BASE}/sessions/act-2/session-4-ashes-on-the-water/`,
	]);
	assert.deepEqual(await order('sessions/prison-break'), [
		`${BASE}/sessions/prison-break/session-1-iron-doors/`,
		`${BASE}/sessions/prison-break/session-2-the-long-climb/`,
	]);
	assert.match(text(main(await html('sessions/main'))), /Act 1 .*Act 1\.5 .*Act 2 /);
	assert.match(text(main(await html('sessions/main'))), /A letter burned unread\./);
});

test('the sidebar lists sessions in order, and hidden pages nowhere', { skip }, async () => {
	const page = await html('people/captain-orla-venn');
	const sidebar = page.slice(page.indexOf('id="starlight__sidebar"'), page.indexOf('</nav>', page.indexOf('id="starlight__sidebar"')));
	const labels = text(sidebar);
	assert.match(labels, /Act 1 Session 1: Salt and Smoke Session 2: A Courier's Coat Act 1\.5 Session 3/);
	assert.match(labels, /Saltglass Coast/);
	// The hidden handout isn't in its group (an empty group: test/unit/sidebar.test.mjs).
	assert.match(labels, /Handouts The Burned Letter The Dueling Fates/);
});

test('search is indexed', { skip }, async () => {
	const entry = JSON.parse(await readFile(path.join(dist, 'pagefind', 'pagefind-entry.json'), 'utf8'));
	const pages = (await walk(dist)).filter((f) => f.endsWith('.html') && !f.endsWith('404.html') && !f.startsWith(path.join(dist, 'hidden'))).length;
	assert.equal(entry.languages.en.page_count, pages, 'every page but the hidden ones');
	const fragments = await readdir(path.join(dist, 'pagefind', 'fragment'));
	const all = fragments.map((f) => gunzipSync(readFileSync(path.join(dist, 'pagefind', 'fragment', f))).toString()).join('\n');
	assert.match(all, /Sunstone Amulet/);
	assert.match(all, /"url":"\/people\/captain-orla-venn\/"/);
	// Struck text split into letters (page effects) is indexed as words.
	assert.match(all, /The harbor master signed every page/);
	assert.match(all, /Bring the chart to the customs house/);
	assert.match(all, /The pilot swears it was charted/);
	// So is a name whose letters shift: in the page's title, its text, and a heading.
	const saint = fragments.map((f) => gunzipSync(readFileSync(path.join(dist, 'pagefind', 'fragment', f))).toString()).find((f) => f.includes('"url":"/people/ysmeine/"'));
	assert.match(saint, /"title":"Ysmeine"/);
	assert.match(saint, /Ysmeine is a goddess of the salt marshes/);
	assert.match(saint, /call her the Low Saint, and leave her/);
	assert.match(saint, /Ysmeine[’']s Shrines/);
	assert.doesNotMatch(all, /[ξψλφζθδ]/, 'the glyphs are not text');
});

test('each campaign lists its party page, then its own heroes, before its sessions', { skip }, async () => {
	const page = await html('people/captain-orla-venn');
	const sidebar = text(page.slice(page.indexOf('starlight__sidebar'), page.indexOf('<main')));
	assert.match(sidebar, /The Dueling Fates The Lantern Company The Party Tamsin Reed Wren Ashdown All sessions Act 1 /);
	assert.match(sidebar, /Prison Break The Heroes Kestrel Vane All sessions Sessions /);
	assert.doesNotMatch(sidebar.slice(sidebar.indexOf('The Dueling Fates The Lantern'), sidebar.indexOf('Prison Break The Heroes')), /Kestrel Vane/);
	assert.ok(existsSync(path.join(dist, 'party', 'main', 'the-lantern-company', 'index.html')));
	assert.ok(existsSync(path.join(dist, 'party', 'main', 'wren-ashdown', 'index.html')));
	assert.ok(existsSync(path.join(dist, 'party', 'prison-break', 'kestrel-vane', 'index.html')));
});

test('the first "On this page" entry is the page title, not a second Overview', { skip }, async () => {
	const page = await html('people/captain-orla-venn');
	const toc = page.slice(page.indexOf('<starlight-toc'), page.indexOf('</starlight-toc>'));
	assert.match(toc, /href="#_top"[^>]*>\s*<span[^>]*>Captain Orla Venn<\/span>/);
	assert.equal(text(toc).match(/\bOverview\b/g)?.length, 1);
});

// M7: the Iridia look.

test('images: hash-named, optimized, with the page title as alt text; held and hidden ones absent', { skip }, async () => {
	const imgs = (slug) => html(slug).then((p) => [...main(p).matchAll(/<img\b[^>]*>/g)].map((m) => m[0]));
	const [portrait] = await imgs('party/main/wren-ashdown');
	assert.match(portrait, /alt="Wren Ashdown"/);
	assert.match(portrait, new RegExp(`src="${BASE}/_astro/[0-9a-f]{32}\\.[\\w-]+\\.webp"`));
	// The 2000×2500 source was resized by the compiler: its longest side is 1600px.
	assert.match(portrait, /width="1280" height="1600"/);
	assert.equal((await imgs('places/saltglass-coast/harrowgate')).length, 1, 'the map published by an image ruling');
	const built = (await readdir(path.join(dist, '_astro'))).filter((f) => /\.(?:webp|png|jpe?g)$/.test(f));
	assert.ok(built.length > 0 && built.every((f) => /^[0-9a-f]{32}\./.test(f)), 'every built image is hash-named');
	// Four images are published: three portraits and the ruled map. The
	// battle map and the DM-folder image are never staged.
	const staged = await readdir(path.join(root, 'src', 'content', 'assets', 'images'));
	assert.equal(staged.length, 4);
});

test('downloads: a ruled file is served under the page name, and a file with no ruling is not', { skip }, async () => {
	const links = [...main(await html('items/the-harbor-ledger')).matchAll(/<a href="([^"]*\/downloads\/[^"]*)"[^>]*>([^<]*)<\/a>/g)];
	assert.deepEqual(links.map((m) => m[2]), ['Download the copied pages', 'The Harbor Ledger (EPUB)']);
	const [href] = new Set(links.map((m) => m[1]));
	assert.match(href, new RegExp(`^${BASE}/downloads/[0-9a-f]{32}/the-harbor-ledger\\.epub$`));
	const served = await readFile(path.join(dist, href.slice(BASE.length + 1)));
	assert.deepEqual(served, await readFile(path.join(root, 'test', 'fixtures', 'world', 'images', 'Art', 'Harbor Ledger.epub')), 'copied as it is');
	// Only the ruled file reaches the site; the PDF with no ruling doesn't.
	const downloads = await walk(path.join(dist, 'downloads'));
	assert.equal(downloads.length, 1);
	assert.ok(!downloads.some((f) => /Tide|Harbor Ledger/.test(f)), 'no vault file name reaches the site');
});

test('a folded callout renders as a closed details with the aside classes', { skip }, async () => {
	const page = main(await html('items/the-harbor-ledger'));
	assert.match(page, /<details class="starlight-aside starlight-aside--caution portal-aside--collapsed"><summary class="starlight-aside__title">Before you read<\/summary><div class="starlight-aside__content"><p>Water damage/);
	assert.doesNotMatch(page, /<details[^>]*\bopen\b/);
	assert.doesNotMatch(page, /\{collapsed\}/);
});

test('page titles carry category, region, and campaign badges, and aliases', { skip }, async () => {
	const meta = async (slug) => {
		const page = await html(slug);
		return text(page.slice(page.indexOf('<h1'), page.indexOf('sl-markdown-content')));
	};
	assert.match(await meta('people/captain-orla-venn'), /Captain Orla Venn Ally Also known as Orla Venn and Orla/);
	assert.match(await meta('places/saltglass-coast/harrowgate/the-brass-lantern'), /Place Saltglass Coast › Harrowgate/);
	assert.match(await meta('party/main/wren-ashdown'), /Hero The Dueling Fates/);
	assert.match(await meta('sessions/act-1-5/session-3-between-tides'), /The Dueling Fates Act 1\.5/);
});

test('"Mentioned in" lists the pages that link here, sessions first', { skip }, async () => {
	const page = main(await html('people/captain-orla-venn'));
	const section = page.slice(page.indexOf('portal-mentioned-in'));
	assert.match(text(section), /Mentioned in Sessions .*Session 3.* Pages .*The Story So Far/);
	const landing = main(await html(''));
	assert.doesNotMatch(landing, /portal-mentioned-in/);
});

test('the landing page: latest sessions, the story, the parties with portraits, browse links, recently updated', { skip }, async () => {
	const page = main(await html(''));
	const t = text(page);
	assert.match(t, /Latest sessions The Dueling Fates Session 4: Ashes on the Water .* Prison Break Session 2: The Long Climb/);
	assert.ok(t.indexOf('Latest sessions') < t.indexOf('The Lantern Company came to'), 'the story follows the latest sessions');
	assert.match(t, /The Lantern Company The Dueling Fates Tamsin Reed Wren Ashdown/);
	assert.match(t, /The Heroes Prison Break K Kestrel Vane/);
	// Heroes with a portrait show it; Kestrel has none, so gets a monogram.
	assert.equal([...page.matchAll(/class="portal-hero-portrait"/g)].length, 2);
	assert.match(page, /portal-monogram" aria-hidden="true">\s*K\s*</);
	for (const group of ['people', 'places', 'organizations', 'items', 'history', 'lore', 'handouts']) assert.match(page, new RegExp(`href="${BASE}/browse/${group}/"`));
	assert.match(t, /Handouts 1 page/, 'the hidden handout is not counted');
	assert.match(t, /Recently updated/);
});

test('browse pages list every page in the group, people by category and places by region', { skip }, async () => {
	const t = text(main(await html('browse/people')));
	assert.match(t, /Allies .*Captain Orla Venn/);
	assert.match(t, /Foes .*The Hooded Stranger/);
	assert.match(t, /Deities .*The Tide Mother/);
	assert.match(text(main(await html('browse/places'))), /Saltglass Coast .*The Brass Lantern \(Harrowgate\)/);
	const handouts = main(await html('browse/handouts'));
	assert.deepEqual([...handouts.matchAll(/<li>\s*<a href="([^"]+)"/g)].map((m) => m[1]), [`${BASE}/handouts/the-burned-letter/`]);
});

test('session citations render as numbered marks, with a References list', { skip }, async () => {
	const page = main(await html('people/captain-orla-venn'));
	const marks = [...page.matchAll(/<sup id="(cite-ref-\d+-\d+)" class="portal-cite"[^>]*><a href="#(cite-note-\d+)" title="([^"]+)">\[(\d+)\]<\/a><\/sup>/g)];
	assert.ok(marks.length >= 3, 'marks on the page');
	// No citation is left in parentheses.
	assert.doesNotMatch(text(page), /\(\s*Session \d+\s*\)/);
	const list = page.slice(page.indexOf('<ol class="portal-references"'));
	assert.ok(list.length > 0 && page.includes('id="references">References</h2>'), 'a References heading and list');
	for (const [, refId, noteId, label, n] of marks) {
		assert.equal(noteId, `cite-note-${n}`);
		const item = list.match(new RegExp(`<li id="${noteId}">(.*?)</li>`))?.[1] ?? '';
		assert.ok(item.includes(`href="#${refId}"`), `${noteId} links back to ${refId}`);
		assert.match(item, new RegExp(`<a href="${BASE}/sessions/[^"]+/">${label}</a>`), `${noteId} links to ${label}`);
	}
});

test('a page with an effect: the wrapper outside the content, blanks marked, text unchanged', { skip }, async () => {
	const full = await html('items/the-harbor-ledger');
	const page = main(full);
	// The wrapper holds exactly the content: "Mentioned in" comes after it.
	const start = page.indexOf('<div class="portal-effect portal-effect--corrupted"><div class="sl-markdown-content">');
	assert.ok(start !== -1, 'the wrapper is just outside the content');
	let depth = 0;
	let end = start;
	for (const tag of page.slice(start).matchAll(/<(\/?)div\b[^>]*>/g)) {
		depth += tag[1] ? -1 : 1;
		if (depth === 0) {
			end = start + tag.index;
			break;
		}
	}
	assert.ok(end > start && end < page.indexOf('portal-mentioned-in'), '"Mentioned in" is outside the wrapper');
	assert.match(text(page.slice(page.indexOf('portal-mentioned-in'))), /Sunstone Amulet/);
	// Each run of █ is one span, except in code; the struck phrases are still <del>.
	assert.equal([...page.matchAll(/<span class="portal-redacted">█+<\/span>/g)].length, 6);
	assert.match(page, /<code dir="auto">██ ███<\/code>/);
	// Struck text is split into letters, for the melt; the words are unchanged.
	assert.equal([...page.matchAll(/<del>/g)].length, 2);
	assert.match(page, /<del><span class="portal-melt-char">T<\/span><span class="portal-melt-char">h<\/span><span class="portal-melt-char">e<\/span> <span class="portal-melt-char">h<\/span>/);
	assert.match(text(page.replace(/<\/span><span class="portal-melt-char">/g, '')), /The harbor master signed every page Someone/);
	assert.match(text(page), /a ship called the ██████ , but/);
	assert.match(page, /class="starlight-aside starlight-aside--caution"/);
	// Pages without an effect have no wrapper and no letter spans.
	assert.doesNotMatch(main(await html('items/sunstone-amulet')), /portal-effect|portal-melt-char/);
	assert.doesNotMatch(main(await html('')), /portal-effect/);
});

test('scorched and waterlogged pages: their wrapper, and struck text in letters, with blanks and asides', { skip }, async () => {
	for (const [slug, effect, struck] of [
		['handouts/the-burned-letter', 'scorched', ['Bring the chart to the customs house', 'whatever the lamplighter told you']],
		['items/the-gulls-logbook', 'waterlogged', ['All hands accounted for', 'The pilot swears it was charted']],
	]) {
		const page = main(await html(slug));
		assert.ok(page.includes(`<div class="portal-effect portal-effect--${effect}"><div class="sl-markdown-content">`), slug);
		const phrases = [...page.matchAll(/<del>([\s\S]*?)<\/del>/g)].map((m) => m[1]);
		assert.ok(phrases.every((p) => /^(?:<span class="portal-melt-char">[^<]+<\/span>|\s)+$/.test(p)), 'every letter is marked');
		assert.deepEqual(phrases.map((p) => p.replace(/<[^>]+>/g, '')), struck);
		assert.equal([...page.matchAll(/<span class="portal-redacted">█+<\/span>/g)].length, 2);
		assert.match(page, /class="starlight-aside starlight-aside--caution"/);
		assert.doesNotMatch(page, /portal-name|portal-shift-char/);
		// Its title is Starlight's own.
		assert.match(await html(slug), /<h1 id="_top"[^>]*>The /);
	}
});

test('a shifting page: its names marked in its text and its title, and nowhere else; its text unchanged', { skip }, async () => {
	const full = await html('people/ysmeine');
	const page = main(full);
	assert.ok(page.includes('<div class="portal-effect portal-effect--shifting"><div class="sl-markdown-content">'));
	const mark = (name) => `<span class="portal-name">${[...name].map((c) => (/\s/.test(c) ? c : `<span class="portal-shift-char">${c}</span>`)).join('')}</span>`;
	const plain = (fragment) => fragment.replace(/<[^>]+>/g, '');
	const names = [...contentOf(page).matchAll(/<span class="portal-name">((?:<span class="portal-shift-char">[^<]+<\/span>|\s)+)<\/span>/g)].map((m) => plain(m[1]).replace(/\s+/g, ' '));
	assert.deepEqual(names, ['Ysmeine', 'Ysmeine', 'Ysmeine', 'the Low Saint', 'the Low Saint', 'Ysmeine', 'Ysmeine', 'YSMEINE', 'the Low Saint']);
	// A callout's title is a flex container: the words around the name share one box with it, folded or not.
	assert.ok(page.includes(`</svg><span>How to spell ${mark('Ysmeine')}, if you must</span></p>`));
	assert.ok(page.includes(`<summary class="starlight-aside__title"><span>What ${mark('the Low Saint')} is owed</span></summary>`));
	assert.match(page, /<aside aria-label="How to spell Ysmeine, if you must"/);
	assert.match(page, /<code dir="auto">Ysmeine<\/code>/);
	// Struck text is as on any page, and so are its blanks.
	assert.match(page, /<del>Her feast falls at midwinter<\/del>/);
	assert.doesNotMatch(page, /portal-melt-char/);
	// The title: the same marks, and it still reads as the preview's title does.
	assert.ok(full.includes(`<h1 id="_top" class="portal-shifting-title">${mark('Ysmeine')}</h1>`));
	assert.equal([...full.matchAll(/<h1\b/g)].length, 1);
	const index = JSON.parse(await readFile(path.join(dist, 'link-previews.json'), 'utf8'));
	assert.equal(index['people/ysmeine'].t, 'Ysmeine');
	assert.match(full, /<title>Ysmeine \| The Iridian Portal<\/title>/);
	// A heading that says the name keeps its address, and its line in "On this page".
	assert.ok(page.includes(`<h2 id="ysmeines-shrines">${mark('Ysmeine')}’s Shrines</h2>`));
	assert.match(full, /<a href="#ysmeines-shrines"[^>]*>\s*<span[^>]*>Ysmeine’s Shrines<\/span>/);
	// No other page has a mark, though one links to it by name.
	const mother = await html('people/the-tide-mother');
	assert.match(main(mother), new RegExp(`<a href="${BASE}/people/ysmeine/">Ysmeine</a>`));
	for (const file of (await walk(dist)).filter((f) => f.endsWith('.html') && !f.includes(path.join('people', 'ysmeine')))) assert.doesNotMatch(await readFile(file, 'utf8'), /portal-name|portal-shift/, path.relative(dist, file));
});

// Effects that spread (docs/specs/effects-that-spread.md).

test('the effect stylesheet lists the corrupted page and the shifting one in every link form, and nothing else; every page loads it', { skip }, async () => {
	const css = await readFile(path.join(dist, 'effects.css'), 'utf8');
	const href = `${BASE}/items/the-harbor-ledger`;
	const forms = (page) => [`a[href="${page}/"]`, `a[href="${page}"]`, `a[href^="${page}/#"]`, `a[href^="${page}#"]`, `.portal-preview[data-href="${page}/"]`];
	const listed = (block) => new Set([...block.matchAll(/[^\s(,]*\[[^\]]*\]/g)].map((m) => m[0]));
	const [corrupted, shifting, ...rest] = css.split('/*! effect: ').slice(1);
	assert.deepEqual(rest, []);
	assert.deepEqual(listed(corrupted), new Set(forms(href)));
	assert.deepEqual(listed(shifting), new Set(forms(`${BASE}/people/ysmeine`)));
	assert.match(corrupted, /animation: portal-link-glitch/);
	assert.match(shifting, /animation: portal-link-shiver/);
	// A search result can be clicked anywhere only while its link isn't positioned.
	assert.match(css, /#starlight__search \.pagefind-ui__result-link \{\s*position: static;/);
	// The keyframes and the colours it uses are in the site's own stylesheet.
	const own = (await walk(path.join(dist, '_astro'))).filter((f) => f.endsWith('.css')).map((f) => readFileSync(f, 'utf8')).join('\n');
	assert.match(own, /@keyframes portal-link-glitch/);
	assert.match(own, /@keyframes portal-link-shiver/);
	for (const [, name] of css.matchAll(/var\((--[\w-]+)\)/g)) assert.match(own, new RegExp(`:root[^{}]*\\{[^}]*${name}:`), name);
	const pages = (await walk(dist)).filter((f) => f.endsWith('.html'));
	for (const file of pages) {
		const page = await readFile(file, 'utf8');
		const head = page.slice(0, page.indexOf('</head>'));
		assert.equal(head.split(`<link rel="stylesheet" href="${BASE}/effects.css"`).length, 2, path.relative(dist, file));
	}
	// The links it reaches are there, as it expects them: in the sidebar, page text, "Mentioned in", and the browse page.
	const link = `href="${href}/"`;
	const amulet = await html('items/sunstone-amulet');
	assert.ok(amulet.slice(0, amulet.indexOf('<main')).includes(link), 'sidebar');
	const [before, mentioned] = main(await html('party/main/wren-ashdown')).split('portal-backlinks"');
	assert.ok(main(amulet).split('portal-backlinks"')[0].includes(link), 'page text');
	assert.ok(before && mentioned.includes(link), '"Mentioned in"');
	assert.ok(main(await html('browse/items')).includes(link), 'browse page');
});

test('the tab script is a bundled module, only on a page whose effect spreads; every module script is a file', { skip }, async () => {
	const decays = [];
	for (const file of (await walk(dist)).filter((f) => f.endsWith('.html'))) {
		const page = await readFile(file, 'utf8');
		// Starlight's own small inline scripts (its theme, its sidebar state)
		// aren't modules, and none is in <main>.
		for (const [tag] of page.matchAll(/<script\b[^>]*type="module"[^>]*>/g)) assert.match(tag, new RegExp(`src="${BASE}/_astro/[\\w.-]+\\.js"`));
		for (const [, src] of main(page).matchAll(/<script\b(?:[^>]*src="([^"]*)")?[^>]*>/g)) {
			assert.ok(src, `an inline script in ${path.relative(dist, file)}`);
			if (readFileSync(path.join(dist, src.slice(BASE.length)), 'utf8').includes('visibilitychange')) decays.push(path.relative(dist, file).split(path.sep).join('/'));
		}
	}
	assert.deepEqual(decays.sort(), ['hidden/k3v9q2m7x8p4t6wa/index.html', 'items/the-harbor-ledger/index.html', 'people/ysmeine/index.html']);
});

// Link previews (docs/specs/link-previews.md).

test('link previews: an index entry for every listed page but the landing page, with only what the page shows', { skip }, async () => {
	const index = JSON.parse(await readFile(path.join(dist, 'link-previews.json'), 'utf8'));
	const docs = path.join(root, 'src', 'content', 'docs');
	const slugs = (await walk(docs))
		.filter((f) => f.endsWith('.md'))
		.map((f) => path.relative(docs, f).split(path.sep).join('/').slice(0, -3))
		.filter((slug) => slug !== 'index' && !slug.startsWith('hidden/'));
	assert.deepEqual(Object.keys(index).sort(), slugs.sort());
	for (const entry of Object.values(index)) assert.ok(Object.keys(entry).every((k) => ['t', 'c', 'tone', 'd', 'p'].includes(k)));
	// Orla has a portrait, so a thumbnail; Kestrel has none.
	const orla = index['people/captain-orla-venn'];
	const { p, ...fields } = orla;
	assert.deepEqual(fields, { t: 'Captain Orla Venn', c: 'Ally', tone: 'green', d: "Captain of the Gull's Wager, and the Company's first friend in Harrowgate." });
	assert.match(p, new RegExp(`^${BASE}/_astro/[0-9a-f]{32}\\.[\\w-]+\\.webp$`));
	assert.ok(existsSync(path.join(dist, p.slice(BASE.length))));
	assert.equal(index['party/prison-break/kestrel-vane'].p, undefined);
	// A session previews with its campaign and summary.
	assert.deepEqual(index['sessions/act-2/session-4-ashes-on-the-water'], { t: 'Session 4: Ashes on the Water', c: 'The Dueling Fates', tone: 'accent', d: 'A letter burned unread.' });
	// No hidden fixture name, in any case.
	const { hiddenNames } = await loadWorld();
	const raw = JSON.stringify(index).toLowerCase();
	for (const name of hiddenNames) assert.ok(!raw.includes(name.toLowerCase()), 'the index holds a hidden name');
});

test('link previews: content pages load the script as a bundled module; the landing, browse, and index pages do not', { skip }, async () => {
	const holds = (tag, needle) => readFileSync(path.join(dist, tag.match(/src="([^"]+)"/)[1].slice(BASE.length)), 'utf8').includes(needle);
	const previewScript = (page) => [...main(page).matchAll(/<script\b[^>]*>/g)].map((m) => m[0]).filter((tag) => tag.includes('MarkdownContent') && holds(tag, 'link-previews.json'));
	for (const slug of ['people/captain-orla-venn', 'items/the-harbor-ledger', 'sessions/act-1/session-1-salt-and-smoke']) {
		const tags = previewScript(await html(slug));
		assert.equal(tags.length, 1, slug);
		assert.match(tags[0], new RegExp(`^<script type="module" src="${BASE}/_astro/[\\w.-]+\\.js">$`));
		const file = path.join(dist, tags[0].match(/src="([^"]+)"/)[1].slice(BASE.length));
		assert.match(await readFile(file, 'utf8'), /link-previews\.json/);
		// The card carries its page's address, which the effect stylesheet selects.
		assert.match(await readFile(file, 'utf8'), /\.dataset\.href\s*=/);
	}
	for (const slug of ['', 'browse/people', 'sessions/main']) assert.deepEqual(previewScript(await html(slug)), [], slug || 'landing');
	assert.doesNotMatch(await readFile(path.join(dist, '404.html'), 'utf8'), /MarkdownContent\.astro_astro_type_script/);
});

// Skill trees (docs/specs/skill-trees.md).
test('skill trees: the tree page has the totals, the drawing, and the list, with every state and hash-pathed icons', { skip }, async () => {
	const page = main(await html('lore/the-lantern-path'));
	assert.match(page, /<p class="portal-tree__totals">Ember 2 · Frost 1 · 3 of 8 skills taken<\/p>/);
	assert.equal([...page.matchAll(/<svg class="portal-tree__svg"/g)].length, 1);
	for (const state of ['taken', 'available', 'locked']) assert.match(page, new RegExp(`portal-tree__skill--${state}`), state);
	for (const state of ['lit', 'open', 'dim']) assert.match(page, new RegExp(`portal-tree__link--${state}`), state);
	assert.match(page, /portal-tree__link--dotted/);
	assert.doesNotMatch(page, /<path class="portal-tree__link[^"]*" d="[^"]*Q/, 'every connection is straight, as the tool draws it');
	assert.match(page, /<text class="portal-tree__monogram"[^>]*>WS<\/text>/);
	const items = [...page.matchAll(/<li id="(portal-tree-[0-9a-f]{8}-\d+)"><strong>([^<]+)<\/strong>/g)];
	assert.equal(items.length, 8);
	assert.deepEqual(items.slice(0, 2).map((m) => m[2]), ['Wayfinder&#39;s Spark', 'Kindle']);
	for (const [, id] of items) assert.match(page, new RegExp(`data-skill="${id}"`));
	const icons = [...page.matchAll(/<image class="portal-tree__icon" href="([^"]+)"/g)].map((m) => m[1]);
	assert.equal(icons.length, 7);
	for (const href of icons) {
		assert.match(href, new RegExp(`^${BASE}/trees/[0-9a-f]{32}/[1-9]\\d*\\.webp$`));
		assert.ok(existsSync(path.join(dist, href.slice(BASE.length))), href);
	}
	// The list is what search sees.
	const fragments = (await walk(path.join(dist, 'pagefind'))).filter((f) => f.endsWith('.pf_fragment'));
	assert.ok(fragments.some((f) => gunzipSync(readFileSync(f)).toString('utf8').includes('The lantern holds through the longest night')));
	// Wren's page links to it.
	assert.match(main(await html('party/main/wren-ashdown')), new RegExp(`<a href="${BASE}/lore/the-lantern-path/">The Lantern Path</a>`));
});

test('skill trees: no file name, editor state, or held tree reaches the site', { skip }, async () => {
	const needles = ['lantern path.json', 'lantern-icon-01', 'ember notes', 'ember note', 'second note', 'tool news', 'harrowgate-dusk', 'example.invalid', 'patreon'];
	for (const file of await walk(dist)) {
		let content = readFileSync(file);
		if (/\.pf_(?:fragment|index|meta|filter)$/.test(file)) content = gunzipSync(content);
		const haystack = content.toString('utf8').toLowerCase();
		for (const needle of needles) assert.ok(!haystack.includes(needle), `${path.relative(dist, file)} contains ${needle}`);
	}
	// The icons are files, never data URIs in the page.
	assert.doesNotMatch(await html('lore/the-lantern-path'), /data:image/);
	// One tree folder, the published one.
	assert.equal((await readdir(path.join(dist, 'trees'))).length, 1);
});

test('skill trees: the tooltip script loads as a bundled module only on a page with a tree; the frame scrolls, the page doesn’t', { skip }, async () => {
	const treeScript = async (slug) => {
		const tags = [...main(await html(slug)).matchAll(/<script\b[^>]*>/g)].map((m) => m[0]).filter((tag) => tag.includes('MarkdownContent'));
		const sources = await Promise.all(tags.map((t) => readFile(path.join(dist, t.match(/src="([^"]+)"/)?.[1].slice(BASE.length) ?? 'missing'), 'utf8').catch(() => '')));
		return { tags, tooltip: sources.filter((s) => s.includes('portal-tree-card')) };
	};
	const page = await treeScript('lore/the-lantern-path');
	assert.equal(page.tags.length, 2);
	for (const tag of page.tags) assert.match(tag, new RegExp(`^<script type="module" src="${BASE}/_astro/[\\w.-]+\\.js">$`));
	assert.equal(page.tooltip.length, 1);
	for (const slug of ['people/captain-orla-venn', 'party/main/wren-ashdown']) assert.equal((await treeScript(slug)).tooltip.length, 0, slug);
	// The frame scrolls sideways; the SVG keeps at least 80% of its size.
	const css = (await walk(path.join(dist, '_astro'))).filter((f) => f.endsWith('.css')).map((f) => readFileSync(f, 'utf8')).join('\n');
	assert.match(css, /\.portal-tree__frame\{[^}]*overflow-x:auto/);
	assert.match(css, /svg\.portal-tree__svg\{[^}]*min-width:var\(--portal-tree-min\)/);
});

// Hidden records (docs/specs/hidden-records.md). The words are the fixture
// Policy's.
const CELLAR = 'hidden/k3v9q2m7x8p4t6wa';
const LETTER = 'hidden/x8f2c5n1r7d3h9qe';
const CELLAR_WORD = 'below the brass lantern';
const LETTER_WORD = 'the tide keeps its own ledger';
const json = async (...p) => JSON.parse(await readFile(path.join(dist, ...p), 'utf8'));
/** The Markdown content area of a page, up to what follows it. */
const contentOf = (page) => main(page).split('sl-markdown-content">')[1].split('portal-backlinks"')[0];

test('hidden pages: built at their addresses, and named only by their doors', { skip }, async () => {
	assert.match(await html(CELLAR), /<h1[^>]*>The Tide Cellar<\/h1>/);
	// Every mention of a hidden address, or of a hidden page's title, in any file but the page itself.
	const mentions = [];
	for (const file of await walk(dist)) {
		const rel = path.relative(dist, file).split(path.sep).join('/');
		if (rel.startsWith('hidden/')) continue;
		let content = await readFile(file);
		if (/\.pf_(?:fragment|index|meta|filter)$/.test(file)) content = gunzipSync(content);
		const found = content.toString('utf8').match(/k3v9q2m7x8p4t6wa|x8f2c5n1r7d3h9qe|Tide Cellar|Last Letter/gi) ?? [];
		for (const f of found) mentions.push(`${rel}: ${f}`);
	}
	assert.deepEqual(mentions.sort(), ['items/the-harbor-ledger/index.html: x8f2c5n1r7d3h9qe', 'places/saltglass-coast/harrowgate/the-brass-lantern/index.html: k3v9q2m7x8p4t6wa']);
	for (const slug of [CELLAR, LETTER]) {
		const page = await html(slug);
		assert.doesNotMatch(page, /data-pagefind-body/, 'not searched');
		assert.doesNotMatch(page, /portal-mentioned-in/, 'its doors are not listed');
		const before = page.slice(0, page.indexOf('<main'));
		assert.doesNotMatch(before.slice(before.indexOf('<body')), new RegExp(slug), 'not in its own sidebar');
	}
	assert.doesNotMatch(await html(LETTER), /Tide Cellar/);
});

test('"Mentioned in" and the counts leave hidden pages out', { skip }, async () => {
	// The Tide Cellar links to the tavern, to Wren, and to Tamsin. None of them says so.
	for (const slug of ['places/saltglass-coast/harrowgate/the-brass-lantern', 'party/main/wren-ashdown', 'party/main/tamsin-reed']) assert.doesNotMatch(text(await html(slug)), /Tide Cellar|Last Letter/, slug);
	// The landing page counts a group's pages as its browse page lists them.
	const landing = text(main(await html('')));
	const listed = [...main(await html('browse/places')).matchAll(/<li>/g)].length;
	assert.match(landing, new RegExp(`Places ${listed} pages`));
});

test('secret doors: ordinary links in the page text, styled as the text around them by CSS alone', { skip }, async () => {
	assert.ok(contentOf(await html('places/saltglass-coast/harrowgate/the-brass-lantern')).includes(`<a href="${BASE}/${CELLAR}/">the cellar stairs</a>`));
	// One inside a blank is a blank, so it glitches like the others.
	assert.ok(contentOf(await html('items/the-harbor-ledger')).includes(`<a href="${BASE}/${LETTER}/"><span class="portal-redacted">██████</span></a>`));
	const css = (await walk(path.join(dist, '_astro'))).filter((f) => f.endsWith('.css')).map((f) => readFileSync(f, 'utf8')).join('\n');
	const door = /\.sl-markdown-content a\[href\^=["']?\/iridian-portal\/hidden\/["']?\]\{([^}]*)\}/g;
	const [rule, highContrast] = [...css.matchAll(door)].map((m) => m[1]);
	assert.match(rule, /color:inherit/);
	assert.match(rule, /text-decoration:none/);
	assert.match(highContrast, /color:canvastext/i);
});

test("a sealed record's other names are nowhere on the site", { skip }, async () => {
	// The page has one, so this can fail.
	assert.match(await readFile(path.join(root, 'src', 'content', 'docs', `${LETTER}.md`), 'utf8'), /The Thirteenth Bell/);
	for (const file of await walk(dist)) {
		let content = await readFile(file);
		if (/\.pf_(?:fragment|index|meta|filter)$/.test(file)) content = gunzipSync(content);
		assert.ok(!/thirteenth bell/i.test(content.toString('utf8')), `${path.relative(dist, file)} holds a sealed record's other name`);
	}
});

test('words of power: each word leads to its page, and a wrong one nowhere', { skip }, async () => {
	const index = await json('words.json');
	assert.ok(isWordIndex(index));
	assert.equal(index.entries.length, 2);
	const lead = async (word) => findPage(index, await deriveKey(word, index));
	assert.equal(await lead(CELLAR_WORD), CELLAR.split('/')[1]);
	assert.equal(await lead('The Tide—keeps its own ledger!'), LETTER.split('/')[1]);
	assert.equal(await lead('the tide keeps its own secrets'), null);
	// No key, and no word, is in anything that's served.
	const keys = JSON.parse(await readFile(path.join(root, 'src', 'content', 'hidden.json'), 'utf8')).pages.flatMap((p) => p.keys);
	assert.equal(keys.length, 2);
	for (const file of await walk(dist)) {
		const content = readFileSync(file).toString('utf8');
		for (const needle of [...keys, CELLAR_WORD, LETTER_WORD]) assert.ok(!content.includes(needle), `${path.relative(dist, file)} holds a key or a word`);
	}
});

test('a sealed record: the seal, no "On this page", nothing of its text, and a file its word opens', { skip }, async () => {
	const page = await html(LETTER);
	assert.match(page, /<h1[^>]*>Orla(?:'|&#39;)s Last Letter<\/h1>/);
	assert.match(text(main(page)), /Handout A letter in a captain's hand, never sent\. This record is sealed\./);
	assert.equal([...page.matchAll(/data-seal="x8f2c5n1r7d3h9qe"/g)].length, 1);
	assert.doesNotMatch(page, /starlight-toc|On this page/);
	// Its effect's wrapper is there, and empty, so it isn't shown (src/styles/portal.css).
	assert.ok(page.includes('<div class="portal-effect portal-effect--scorched"><div class="sl-markdown-content"></div></div>'), 'sealed: run `node scripts/seal.mjs dist` first');
	assert.doesNotMatch(page, /<form|<input[^>]*type="text"/, 'the prompt is built by its script');
	for (const words of ['harbor books', 'Lamp Goes Out', 'cellar stair', 'if-the-lamp']) assert.ok(!page.includes(words), 'the record is in its page');
	const index = await json('words.json');
	const record = await json('sealed', 'x8f2c5n1r7d3h9qe.json');
	const opened = await openRecord(record, await deriveKey(LETTER_WORD, index));
	assert.match(opened, /The harbor books balance to the penny/);
	assert.match(opened, /<h2 id="if-the-lamp-goes-out">/);
	assert.equal(await openRecord(record, await deriveKey(CELLAR_WORD, index)), null);
	assert.deepEqual(await readdir(path.join(dist, 'sealed')), ['x8f2c5n1r7d3h9qe.json']);
});

test('the search script is a bundled module on every page, and the seal script only on a sealed record', { skip }, async () => {
	const seals = [];
	for (const file of (await walk(dist)).filter((f) => f.endsWith('.html'))) {
		const page = await readFile(file, 'utf8');
		const sources = [...page.matchAll(/<script type="module" src="([^"]+)"><\/script>/g)].map((m) => readFileSync(path.join(dist, m[1].slice(BASE.length)), 'utf8'));
		// Each names what it looks for: the results it goes above, and the seal.
		assert.equal(sources.filter((s) => s.includes('pagefind-ui__drawer')).length, 1, path.relative(dist, file));
		if (sources.some((s) => s.includes('portal-seal__prompt'))) seals.push(path.relative(dist, file).split(path.sep).join('/'));
	}
	assert.deepEqual(seals, [`${LETTER}/index.html`]);
	// An unlisted page is a page like any other: it has its previews.
	assert.match(await html(CELLAR), /MarkdownContent\.astro_astro_type_script/);
});
