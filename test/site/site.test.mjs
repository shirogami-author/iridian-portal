// Checks on the site built from the fixture world (SPEC §6, M2 "Done when").
// Run `node scripts/build-fixture-site.mjs` first; without a fixture build in
// dist/, these tests are skipped.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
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
			else if (href.startsWith(`${BASE}/`)) {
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

test('the sidebar lists sessions in order and drops empty groups', { skip }, async () => {
	const page = await html('people/captain-orla-venn');
	const sidebar = page.slice(page.indexOf('id="starlight__sidebar"'), page.indexOf('</nav>', page.indexOf('id="starlight__sidebar"')));
	const labels = text(sidebar);
	assert.match(labels, /Act 1 Session 1: Salt and Smoke Session 2: A Courier's Coat Act 1\.5 Session 3/);
	assert.match(labels, /Saltglass Coast/);
	assert.doesNotMatch(labels, /Handouts/);
});

test('search is indexed', { skip }, async () => {
	const entry = JSON.parse(await readFile(path.join(dist, 'pagefind', 'pagefind-entry.json'), 'utf8'));
	const pages = (await walk(dist)).filter((f) => f.endsWith('.html') && !f.endsWith('404.html')).length;
	assert.equal(entry.languages.en.page_count, pages);
	const fragments = await readdir(path.join(dist, 'pagefind', 'fragment'));
	const all = fragments.map((f) => gunzipSync(readFileSync(path.join(dist, 'pagefind', 'fragment', f))).toString()).join('\n');
	assert.match(all, /Sunstone Amulet/);
	assert.match(all, /"url":"\/people\/captain-orla-venn\/"/);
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
