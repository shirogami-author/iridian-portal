// Skill trees (docs/specs/skill-trees.md): reading and normalizing an
// export, state and totals, the `tree` ruling, the index, the compiler, the
// checks, writing trees, the build guard, staging, the drawing, and
// check-site. Every tree is invented: Wren Ashdown's Lantern Path, with the
// resources Ember and Frost, exists only in the fixtures.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { z } from 'astro/zod';
import { checkPages, checkSources } from '../../scripts/check.mjs';
import { REVERTIBLE, compileSources } from '../../scripts/compile.mjs';
import { buildImageIndex, embedsIn, imageResolver, notesEmbeddingRuledTrees, writeTreeAssets } from '../../scripts/lib/images.mjs';
import { parsePolicy, policyForGenerator } from '../../scripts/lib/policy.mjs';
import { MAX_ICON, TREE_PADDING, TreeError, readTree, skillTexts } from '../../scripts/lib/skill-trees.mjs';
import { noteRulings } from '../../scripts/lib/vault.mjs';
import { checkQuestion } from '../../scripts/sync.mjs';
import { guardContent } from '../../src/integrations/content-guard.mjs';
import { connectionPaths, monogram, renderTree, skillTreesPlugin } from '../../src/integrations/skill-trees.mjs';
import { checkCompiledPage } from '../../src/lib/page-rules.mjs';
import { connectionStates, leafDirectives, skillStates, totalsText, treeDirective, treeSchema, treeTotals, treesIn } from '../../src/lib/skill-tree.mjs';
import { fixtures, loadWorld, registryOf, root, source } from '../helpers.mjs';

const png = async (r = 200, g = 120, b = 40, size = 48) => (await sharp({ create: { width: size, height: size, channels: 3, background: { r, g, b } } }).png().toBuffer()).toString('base64');
const dataUri = async (...args) => `data:image/png;base64,${await png(...args)}`;

/** A skill in the tool's format. */
const toolSkill = async (o) => ({
	id: o.id,
	x: o.x ?? 1000,
	y: o.y ?? 1000,
	name: o.name ?? `Skill ${o.id}`,
	showTooltip: false,
	description: o.description ?? '',
	maxPoints: o.max ?? 1,
	currentPoints: o.points ?? 0,
	requiredPoints: o.requiredPoints ?? 0,
	image: o.image === undefined ? await dataUri() : o.image,
	resources: o.resources ?? [],
	size: o.size ?? 60,
	prerequisiteModeOverride: o.override ?? 'global',
	exclusiveSkillIds: o.exclusive ?? [],
});
const toolConnection = (from, to, extra = {}) => ({ id: `${from}-${to}`, from, to, hasControlPoint: false, controlPoint: { x: 0, y: 0 }, mutuallyExclusive: false, dotted: false, isHovered: false, ...extra });
/** A whole export, with the editor state the reader must drop. */
const toolTree = async (skills, connections = [], { mode = 'one' } = {}) =>
	Buffer.from(
		JSON.stringify({
			Skills: [{ 'Skill Name': 'Summary', 'Skill Image': 'summary-icon.png' }],
			'Class Name': 'Class Title',
			FullData: {
				skills: await Promise.all(skills.map(toolSkill)),
				connections,
				prerequisiteMode: mode,
				newsItems: [{ id: 'n1', title: 'Tool news headline', content: 'Tool news body' }],
				accountStatus: { logged_in: true, email: 'someone@example.invalid' },
				customImages: [{ id: 'img', src: await dataUri(), name: 'custom-icon-name.png' }],
				currentBackgroundLink: 'assets/backgrounds/dusk-background.jpg',
				treePosition: { x: 4, y: 5 },
			},
		}),
	);

const errorOf = async (bytes) => {
	try {
		await readTree(bytes);
	} catch (err) {
		if (err instanceof TreeError) return `${err.code}:${err.detail}`;
		throw err;
	}
	return null;
};

/** A folder of files: `{ rel: bytes }`, for buildImageIndex. */
async function folder(files) {
	const dir = await mkdtemp(path.join(tmpdir(), 'portal-trees-'));
	for (const [rel, bytes] of Object.entries(files)) {
		await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
		await writeFile(path.join(dir, rel), bytes);
	}
	return { root: dir, files: Object.keys(files).map((rel) => ({ rel })) };
}

const FIXTURE_HASH = '0f2ddb5d37f48cf19db27c61c934b7d0';
const fixtureTree = () => readFile(path.join(fixtures, 'world', 'images', 'Art', 'Lantern Path.json'));

test('readTree keeps what a drawing needs, drops the editor state, and moves the tree to the padding', async () => {
	const { tree, icons, hash } = await readTree(await fixtureTree());
	assert.match(hash, /^[0-9a-f]{32}$/);
	assert.ok(treeSchema(z).safeParse(tree).success);
	assert.deepEqual(Object.keys(tree), ['v', 'mode', 'width', 'height', 'skills', 'connections']);
	const text = JSON.stringify(tree);
	for (const dropped of ['news', 'Tool news', 'logged_in', 'example.invalid', 'lantern-icon-01', 'harrowgate-dusk', 'The Lantern Path', 'treePosition', 'data:image', 'color']) {
		assert.ok(!text.includes(dropped), `${dropped} is dropped`);
	}
	// Coordinates: the bounding box starts at the padding on both axes.
	assert.equal(Math.min(...tree.skills.map((s) => s.x)), TREE_PADDING);
	assert.equal(Math.min(...tree.skills.map((s) => s.y)), TREE_PADDING);
	assert.equal(tree.width, Math.max(...tree.skills.map((s) => s.x + s.size)) + TREE_PADDING);
	// Top to bottom, then left to right; icons named by position.
	const names = tree.skills.map((s) => s.name);
	assert.equal(names[0], "Wayfinder's Spark");
	assert.equal(names[1], 'Kindle');
	tree.skills.forEach((s, i) => assert.ok(s.icon === null || s.icon === `${i + 1}.webp`));
	// The skill whose image is one of the tool's own icons gets the monogram.
	assert.equal(tree.skills[0].icon, null);
	assert.equal(icons.length, tree.skills.length - 1);
	// Descriptions: paragraphs on blank lines, single breaks as spaces.
	assert.deepEqual(tree.skills[1].description, ['Wren lights the small brass lantern she carries.', 'Its glow shows the way home.']);
	// Resource values as integers; every skill takes the tree's mode.
	assert.deepEqual(tree.skills.find((s) => s.name === 'Twin Flame').resources, [{ name: 'Ember', value: 1 }, { name: 'Frost', value: 1 }]);
	assert.ok(tree.skills.every((s) => s.mode === 'one'));
	// Connections are straight, as the tool draws them: its stale control point is ignored. One is dotted.
	assert.equal(tree.connections.filter((c) => c.curve).length, 0);
	assert.equal(tree.connections.filter((c) => c.dotted).length, 1);
	// Icons: WebP, square, at most 220 px and twice the drawn size, never
	// enlarged, cut to a circle (a transparent corner).
	for (const icon of icons) {
		const meta = await sharp(icon.bytes).metadata();
		assert.equal(meta.format, 'webp');
		assert.equal(meta.width, meta.height);
		assert.ok(meta.width <= MAX_ICON);
		assert.equal(meta.exif, undefined);
		const { data } = await sharp(icon.bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
		assert.equal(data[3], 0, 'the corner is transparent');
	}
	// A locked skill's icon is greyscale; an available one keeps its colour.
	const pixel = async (name) => [...(await sharp(icons.find((i) => i.name === `${tree.skills.findIndex((s) => s.name === name) + 1}.webp`).bytes).raw().toBuffer()).subarray(4 * (24 * 48 + 4), 4 * (24 * 48 + 4) + 3)];
	const [r, g, b] = await pixel('Twin Flame');
	assert.ok(Math.abs(r - g) <= 2 && Math.abs(g - b) <= 2, 'locked: grey');
	const [r2, , b2] = await pixel('Cinder Mark');
	assert.ok(Math.abs(r2 - b2) > 40, 'available: in colour');
	const big = await readTree(await toolTree([{ id: 1, size: 330, image: await dataUri(1, 2, 3, 900) }]));
	assert.equal((await sharp(big.icons[0].bytes).metadata()).width, MAX_ICON);
	const small = await readTree(await toolTree([{ id: 1, size: 60, image: await dataUri(1, 2, 3, 40) }]));
	assert.equal((await sharp(small.icons[0].bytes).metadata()).width, 40, 'never enlarged');
});

test('readTree: the fixture tree’s hash is pinned, so every machine agrees on it', async () => {
	// The hash covers the inputs, never sharp's encoded bytes, which can
	// differ between the DM's Mac and CI. If this changes, it changed for
	// every published tree: bump nothing silently.
	assert.equal((await readTree(await fixtureTree())).hash, FIXTURE_HASH);
});

test('readTree: the hash is stable, and one point changes it', async () => {
	const skills = [{ id: 1, points: 1, resources: [{ name: 'Ember', value: '1' }] }, { id: 2, y: 1200 }];
	const a = await readTree(await toolTree(skills, [toolConnection(1, 2)]));
	const b = await readTree(await toolTree(skills, [toolConnection(1, 2)]));
	assert.equal(a.hash, b.hash);
	const c = await readTree(await toolTree([skills[0], { ...skills[1], points: 1 }], [toolConnection(1, 2)]));
	assert.notEqual(a.hash, c.hash);
	// Points are clamped to the maximum, and the maximum to 1–99.
	const clamped = await readTree(await toolTree([{ id: 1, max: 2, points: 7 }, { id: 2, y: 1200, max: 500 }]));
	assert.deepEqual(clamped.tree.skills.map((s) => [s.points, s.max]), [[2, 2], [0, 99]]);
});

test('readTree fails closed, with a code for each problem', async () => {
	const svg = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><script>alert(1)</script></svg>').toString('base64')}`;
	const svgAsPng = `data:image/png;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>').toString('base64')}`;
	const cases = [
		[Buffer.from('not json'), 'unreadable:not-a-tree'],
		[Buffer.from('{"FullData":{"skills":{}}}'), 'unreadable:not-a-tree'],
		[await toolTree([]), 'unreadable:no-skills'],
		[await toolTree([{ id: 1 }, { id: 1 }]), 'unreadable:duplicate-id'],
		[await toolTree([{ id: 1 }], [toolConnection(1, 9)]), 'unreadable:connection-end'],
		[await toolTree([{ id: 1 }, { id: 2 }], [toolConnection(1, 2), toolConnection(2, 1)]), 'unreadable:cycle'],
		[await toolTree([{ id: 1, resources: [{ name: 'Ember', value: 'lots' }] }]), 'unreadable:resource-value'],
		[await toolTree([{ id: 1, name: '' }]), 'unreadable:name-empty'],
		[await toolTree([{ id: 1, name: 'x'.repeat(81) }]), 'unreadable:name-too-long'],
		[await toolTree([{ id: 1, description: 'x'.repeat(4001) }]), 'unreadable:description-too-long'],
		[await toolTree([{ id: 1, name: 'Bad\u0007Bell' }]), 'unreadable:name-control'],
		[await toolTree(Array.from({ length: 201 }, (_, i) => ({ id: i + 1, image: null }))), 'unreadable:too-many-skills'],
		[await toolTree([{ id: 1 }, { id: 2 }], [toolConnection(1, 2, { mutuallyExclusive: true })]), 'unsupported:mutually-exclusive'],
		[await toolTree([{ id: 1, exclusive: [2] }, { id: 2 }]), 'unsupported:exclusive-skills'],
		[await toolTree([{ id: 1, requiredPoints: 3 }]), 'unsupported:required-points'],
		[await toolTree([{ id: 1 }], [], { mode: 'some' }), 'unsupported:prerequisite-mode'],
		[await toolTree([{ id: 1, override: 'any' }]), 'unsupported:prerequisite-override'],
		[await toolTree([{ id: 1, override: 'all' }]), 'unsupported:prerequisite-override'],
		[Buffer.from(JSON.stringify({ FullData: { prerequisiteMode: 'one', connections: [], skills: [{ id: 1, x: 0, y: 0, size: 60, name: 'Old', damage: 2 }] } })), 'unsupported:required-points'],
		// Flavour text in `damage` is read as the tool reads it: a leading number counts.
		[Buffer.from(JSON.stringify({ FullData: { prerequisiteMode: 'one', connections: [], skills: [{ id: 1, x: 0, y: 0, size: 60, name: 'Old', damage: '1d6 fire' }] } })), 'unsupported:required-points'],
		[await toolTree([{ id: 1, image: svg }]), 'icon:type'],
		[await toolTree([{ id: 1, image: svgAsPng }]), 'icon:format'],
		[await toolTree([{ id: 1, image: 'data:image/png;base64,AAAA' }]), 'icon:undecodable'],
	];
	for (const [bytes, expected] of cases) assert.equal(await errorOf(bytes), expected, expected);
	// `damage` text with no leading number is ignored, as the tool ignores it.
	assert.equal(await errorOf(Buffer.from(JSON.stringify({ FullData: { prerequisiteMode: 'one', connections: [], skills: [{ id: 1, x: 0, y: 0, size: 60, name: 'Old', damage: '[5 * CurrentPoints] fire' }] } }))), null);
	// A path to one of the tool's icons, or no image, is a monogram, not a failure.
	assert.equal(await errorOf(await toolTree([{ id: 1, image: 'assets/images/skills/sword.png' }, { id: 2, y: 1200, image: null }])), null);
});

test('state and totals: one and all, overrides, roots, and lit, open, and dim connections', async () => {
	const { tree } = await readTree(await fixtureTree());
	const states = skillStates(tree);
	const by = (name) => states.get(tree.skills.find((s) => s.name === name).id);
	assert.equal(by('Kindle'), 'taken');
	assert.equal(by('Ashen Step'), 'taken');
	assert.equal(by('Cinder Mark'), 'available', 'one parent taken');
	assert.equal(by('Rime Lantern'), 'available', 'one of two parents taken, in a `one` tree');
	assert.equal(by('Twin Flame'), 'locked', 'no parent taken');
	assert.equal(by("Wayfinder's Spark"), 'available', 'a root with no points');
	const links = connectionStates(tree, states);
	assert.deepEqual([...new Set(links)].sort(), ['dim', 'lit', 'open']);
	// Each taken skill's value counts once, as in the tool's stats summary:
	// Ashen Step's two points of Ember 1 add 1, not 2.
	assert.deepEqual(treeTotals(tree), { resources: [{ name: 'Ember', value: 2 }, { name: 'Frost', value: 1 }], taken: 3, total: 8 });
	assert.equal(totalsText(treeTotals(tree)), 'Ember 2 · Frost 1 · 3 of 8 skills taken');

	// The tree's own mode is `all` here; a root with a point is taken.
	const all = (await readTree(await toolTree([{ id: 1, points: 1 }, { id: 2, x: 1200 }, { id: 3, y: 1200 }], [toolConnection(1, 3), toolConnection(2, 3)], { mode: 'all' }))).tree;
	const s = skillStates(all);
	assert.deepEqual([s.get(1), s.get(2), s.get(3)], ['taken', 'available', 'locked']);
	// Nothing taken: the totals line is the count alone.
	assert.equal(totalsText(treeTotals((await readTree(await toolTree([{ id: 1, resources: [{ name: 'Ember', value: 2 }] }]))).tree)), '0 of 1 skill taken');
});

test('the tree ruling: in the Policy, in note frontmatter, and as the generator sees it', () => {
	const parsed = parsePolicy('- tree Attachments/Lantern Path.json: publish\n- tree Old Path.json: hold\n');
	assert.deepEqual(parsed.trees, [
		{ file: 'Attachments/Lantern Path.json', text: 'publish' },
		{ file: 'Old Path.json', text: 'hold' },
	]);
	assert.equal(parsed.counts.tree, 2);
	assert.equal(parsed.counts.other, 0);
	assert.match(policyForGenerator(parsed), /^- tree Lantern Path\.json: publish$/m);
	const note = { title: 'The Lantern Path', frontmatter: { portal: ['tree Lantern Path.json: publish'] } };
	assert.deepEqual(noteRulings(note), ['- tree Lantern Path.json: publish']);
});

test('the index: trees are held until a ruling publishes them; hidden, unreadable, unsupported, and copies of held trees', async () => {
	const good = await fixtureTree();
	const unsupported = await toolTree([{ id: 1 }, { id: 2 }], [toolConnection(1, 2, { mutuallyExclusive: true })]);
	const { root: dir, files } = await folder({
		'Attachments/Lantern Path.json': good,
		'Attachments/Unruled.json': await toolTree([{ id: 1 }]),
		'Attachments/Strange.json': unsupported,
		'Attachments/settings.json': '{"theme":"dark"}',
		'DM Notes/Secret Path.json': good,
		'.obsidian/app.json': '{}',
		'Other/Copy.json': good,
		'Other/Twin.json': await toolTree([{ id: 5 }]),
		'Elsewhere/Twin.json': await toolTree([{ id: 6 }]),
	});
	const index = await buildImageIndex({
		root: dir,
		files,
		treeRulings: [
			{ file: 'Lantern Path.json', text: 'publish' },
			{ file: 'Strange.json', text: 'publish' },
			{ file: 'Copy.json', text: 'publish (shown in [[Session 4]])' },
			{ file: 'Twin.json', text: 'publish' },
			{ file: 'Missing.json', text: 'hold' },
		],
	});
	const status = Object.fromEntries(index.trees.map((t) => [t.rel, `${t.status}/${t.reason}`]));
	assert.deepEqual(status, {
		'.obsidian/app.json': 'hidden/dm-or-dot-folder',
		'Attachments/Lantern Path.json': 'publish/ruling',
		'Attachments/Strange.json': 'unsupported/mutually-exclusive',
		'Attachments/Unruled.json': 'held/needs-ruling',
		'Attachments/settings.json': 'unreadable/not-a-tree',
		'DM Notes/Secret Path.json': 'hidden/dm-or-dot-folder',
		'Elsewhere/Twin.json': 'held/needs-ruling',
		'Other/Copy.json': 'publish/ruling',
		'Other/Twin.json': 'held/needs-ruling',
	});
	// The missing hold and the ambiguous publish are both counted.
	assert.equal(index.unmatchedRulings, 2);
	const images = imageResolver(JSON.parse(JSON.stringify(index)));
	const lantern = images.resolveTree('Lantern Path.json');
	assert.equal(lantern.status, 'publish');
	assert.match(lantern.asset, /^trees\/[0-9a-f]{32}$/);
	const hash = lantern.asset.slice(6);
	assert.ok(images.publishedTree(hash));
	assert.equal(images.treeSourceOf(hash), 'Attachments/Lantern Path.json');
	assert.equal(images.treeData(hash).skills.length, 8);
	assert.equal(images.resolveTree('Unruled.json').status, 'held');
	assert.equal(images.resolveTree('settings.json').status, 'unreadable');
	assert.equal(images.resolveTree('Twin.json').status, 'ambiguous');
	assert.equal(images.resolveTree('Nowhere.json').status, 'missing');
	assert.equal(images.resolveTree('portrait.png').status, 'not-tree');
	// A hidden tree isn't read, so its visible copy publishes on its own ruling.
	assert.equal(images.resolveTree('Copy.json').status, 'publish');
	assert.deepEqual(images.treeCounts(), { hidden: 2, publish: 2, unsupported: 1, held: 3, unreadable: 1 });
	// A held copy of a published tree takes it down.
	const held = imageResolver(await buildImageIndex({ root: dir, files: files.filter((f) => !f.rel.startsWith('.')), treeRulings: [{ file: 'Lantern Path.json', text: 'publish' }] }));
	assert.equal(held.resolveTree('Lantern Path.json').reason, 'copy-of-held');
	assert.equal(held.publishedTree(hash), false);
});

test('notes embed trees: only embeds count, and a changed tree ruling re-queues the notes that embed it', () => {
	assert.deepEqual([...embedsIn('![[Lantern Path.json]] and [[Other.json]]')], ['lantern path.json']);
	const notes = [
		{ title: 'The Lantern Path', body: 'Intro.\n\n![[Lantern Path.json]]\n' },
		{ title: 'Wren Ashdown', body: 'See [[The Lantern Path]].' },
		{ title: 'Elsewhere', body: '![[Attachments/Lantern Path.json]]' },
	];
	const rels = ['Attachments/Lantern Path.json', 'Attachments/Other.json'];
	assert.deepEqual(notesEmbeddingRuledTrees([{ file: 'Lantern Path.json' }], notes, rels), ['The Lantern Path', 'Elsewhere']);
	assert.deepEqual(notesEmbeddingRuledTrees([{ file: 'Other.json' }], notes, rels), []);
	assert.deepEqual(notesEmbeddingRuledTrees([], notes, rels), []);
});

/** A small world: the fixture tree, published, and a held one. */
async function treeWorld() {
	const { root: dir, files } = await folder({ 'Attachments/Lantern Path.json': await fixtureTree(), 'Attachments/Held Path.json': await toolTree([{ id: 1 }]) });
	const images = imageResolver(await buildImageIndex({ root: dir, files, treeRulings: [{ file: 'Lantern Path.json', text: 'publish' }] }));
	return { dir, images, hash: images.resolveTree('Lantern Path.json').asset.slice(6) };
}

test('the compiler: a published tree becomes its directive; anything else holds the page', async () => {
	const { images, hash } = await treeWorld();
	const manifest = {};
	const noteEmbeds = new Map();
	const sources = [];
	const add = (note, body, embeds = body, extra = {}) => {
		manifest[note] = { status: 'published', slug: `lore/${note.toLowerCase().replace(/ /g, '-')}`, ...extra };
		noteEmbeds.set(note, embedsIn(embeds));
		sources.push({ note, text: source({ title: note, category: extra.category ?? 'lore' }, body) });
	};
	add('Good', 'Intro.\n![[Lantern Path.json]]\nAfter.');
	add('Held', '![[Held Path.json]]');
	add('Linked', 'See [[Lantern Path.json|the tree]].', '![[Lantern Path.json]]');
	add('Inline', 'Here: ![[Lantern Path.json]]');
	add('Listed', '- ![[Lantern Path.json]]');
	add('Quoted', '> ![[Lantern Path.json]]');
	add('Stray', '![[Lantern Path.json]]', '');
	add('Written', `::skill-tree{tree="${hash}"}`);
	const { pages, failures, stats } = compileSources({ sources, manifest, registry: registryOf([]), today: '2026-12-14', images, noteEmbeds });
	const good = pages.find((p) => p.note === 'Good');
	assert.ok(good.body.includes(`Intro.\n\n${treeDirective(hash)}\n\nAfter.`), good.body);
	assert.equal(stats.treesEmbedded, 1);
	assert.deepEqual(
		failures.map((f) => [f.note, f.issues.map((i) => i.code)]).sort(),
		[
			['Held', ['trees:held']],
			['Inline', ['trees:placement']],
			['Linked', ['trees:link']],
			['Listed', ['trees:placement']],
			['Quoted', ['trees:placement']],
			['Stray', ['trees:not-in-note']],
			['Written', ['trees:markdown']],
		],
	);
	// No file name reaches a page, failing or not.
	for (const p of pages) assert.doesNotMatch(p.text, /Lantern Path\.json|Held Path/);
	// A missing tree (with no note embeds to compare, as the CLI compiles).
	const missing = compileSources({ sources: [{ note: 'Good', text: source({ title: 'Good', category: 'lore' }, '![[Nowhere.json]]') }], manifest, registry: registryOf([]), today: '2026-12-14', images });
	assert.deepEqual(missing.failures[0].issues.map((i) => i.code), ['trees:missing']);
	// A link in the description holds the page too, without printing the file.
	const described = compileSources({ sources: [{ note: 'Good', text: source({ title: 'Good', category: 'lore', description: 'See [[Lantern Path.json]].' }, 'x') }], manifest, registry: registryOf([]), today: '2026-12-14', images });
	assert.deepEqual(described.failures[0].issues.map((i) => i.code), ['trees:link']);
	// The landing page can't show one; a recap's embed is dropped; without an index, every embed is dropped.
	const landing = compileSources({ sources: [{ note: 'Home', text: source({ title: 'Home' }, '![[Lantern Path.json]]') }], manifest: { Home: { status: 'published', slug: 'index' } }, registry: registryOf([]), today: '2026-12-14', images });
	assert.deepEqual(landing.failures[0].issues.map((i) => i.code), ['trees:page']);
	const recap = compileSources({ sources: [{ note: 'Session 4', text: source({ title: 'Session 4', category: 'session', campaign: 'main', session: 4 }, 'Text.\n\n![[Lantern Path.json]]') }], manifest: { 'Session 4': { status: 'deterministic', slug: 'sessions/act-2/session-4' } }, registry: registryOf([]), today: '2026-12-14', images });
	assert.doesNotMatch(recap.pages[0].body, /skill-tree/);
	const plain = compileSources({ sources: sources.slice(0, 1), manifest, registry: registryOf([]), today: '2026-12-14' });
	assert.equal(plain.failures.length, 0);
	assert.doesNotMatch(plain.pages[0].body, /skill-tree|Lantern/);
	// Every trees: code reverts but the possible leaks.
	assert.ok(REVERTIBLE.test('trees:held') && REVERTIBLE.test('trees:missing'));
	assert.ok(!REVERTIBLE.test('trees:hidden-name') && !REVERTIBLE.test('trees:real-name') && !REVERTIBLE.test('trees:text'));
});

test('checks: a tree must be published now, and its text is the page’s', async () => {
	const { images, hash } = await treeWorld();
	const page = (body, slug = 'lore/the-lantern-path') => ({ note: 'The Lantern Path', slug, text: `---\ntitle: "The Lantern Path"\ncategory: "lore"\n---\n\n${body}\n` });
	const issues = (p, options = {}) => checkPages({ pages: [p], manifest: {}, registry: registryOf([]), vaultNames: [], vaultFolders: [], images, ...options }).get('The Lantern Path');
	const codes = (...args) => issues(...args).map((i) => i.code);
	assert.deepEqual(codes(page(treeDirective(hash))), []);
	assert.deepEqual(codes(page(treeDirective('b'.repeat(32)))), ['trees:missing']);
	assert.deepEqual(codes(page(treeDirective(hash)), { images: null }), ['trees:unverified']);
	// Full mode: hidden names in a skill's text hold the page (named by skill), and real names fail.
	const full = (hidden, realNames, body = treeDirective(hash)) => issues(page(body), { mode: 'full', hidden, realNames });
	assert.deepEqual(full([], []), []);
	const hit = full([{ name: 'Wayfinder', note: 'The Wayfinder' }], []);
	assert.deepEqual(hit.map((i) => [i.code, i.detail, i.skill]), [['trees:hidden-name', 'Wayfinder', "Wayfinder's Spark"]]);
	assert.deepEqual(full([], ['Rime']).map((i) => [i.code, i.detail, i.skill]), [['trees:real-name', '', 6]]);
	// The held item's question names the skill, and points at the tool.
	const q = checkQuestion('The Lantern Path', hit, 'was left out');
	assert.match(q.question, /skill tree uses a name the party hasn't heard: “Wayfinder” \(skill “Wayfinder's Spark”\)/);
	// The fixture world, with its tree, passes in full.
	const world = await loadWorld();
	const { results, pages } = checkSources({ ...world, mode: 'full', hidden: world.hiddenNames, realNames: [], today: '2026-12-14' });
	assert.deepEqual([...results].filter(([, i]) => i.length > 0), []);
	assert.equal(treesIn(pages.find((p) => p.slug === 'lore/the-lantern-path').body).length, 1);
});

test('checks: a link, a URL, markup, or a DM marker in a skill fails', async () => {
	const text = async (description, vaultFolders = []) => {
		const { root: dir, files } = await folder({ 'T.json': await toolTree([{ id: 1, name: 'Odd Skill', description }]) });
		const images = imageResolver(await buildImageIndex({ root: dir, files, treeRulings: [{ file: 'T.json', text: 'publish' }] }));
		const hash = images.resolveTree('T.json').asset.slice(6);
		const p = { note: 'T', slug: 'lore/t', text: `---\ntitle: "T"\ncategory: "lore"\n---\n\n${treeDirective(hash)}\n` };
		return checkPages({ pages: [p], manifest: {}, registry: registryOf([]), vaultNames: [], vaultFolders, images }).get('T').map((i) => `${i.code}:${i.detail}:${i.skill}`);
	};
	assert.deepEqual(await text('Plain text, with a colon: fine.'), []);
	assert.deepEqual(await text('See [[Somewhere]].'), ['trees:text:link:Odd Skill']);
	assert.deepEqual(await text('Visit https://example.com today.'), ['trees:text:url:Odd Skill']);
	assert.deepEqual(await text('Bold <b>text</b>.'), ['trees:text:html:Odd Skill']);
	assert.deepEqual(await text('From the DM Notes.'), ['trees:text:dm-marker:Odd Skill']);
	// A vault folder path in a skill's text is the page's vault path.
	assert.deepEqual(await text('Kept in Antagonists/Notes.', ['Characters/Antagonists']), ['structure:vault-path::undefined']);
	assert.deepEqual(await text('Kept in Antagonists.', ['Characters/Antagonists']), []);
});

test('trees are written to assets/trees by hash, kept while complete, and removed when no page shows them', async () => {
	const { dir, images, hash } = await treeWorld();
	const content = await mkdtemp(path.join(tmpdir(), 'portal-tree-assets-'));
	const page = { text: `x\n\n${treeDirective(hash)}\n` };
	assert.deepEqual(await writeTreeAssets(content, [page], { images, root: dir }), { used: 1, written: 1, removed: 0 });
	const folderPath = path.join(content, 'assets', 'trees', hash);
	const names = (await readdir(folderPath)).sort();
	assert.deepEqual(names, ['2.webp', '3.webp', '4.webp', '5.webp', '6.webp', '7.webp', '8.webp', 'tree.json']);
	const tree = JSON.parse(await readFile(path.join(folderPath, 'tree.json'), 'utf8'));
	assert.ok(treeSchema(z).safeParse(tree).success);
	assert.deepEqual(await writeTreeAssets(content, [page], { images, root: dir }), { used: 1, written: 0, removed: 0 });
	// An incomplete folder is written again.
	await rm(path.join(folderPath, '2.webp'));
	assert.deepEqual(await writeTreeAssets(content, [page], { images, root: dir }), { used: 1, written: 1, removed: 0 });
	// The vault file changed under the run: refuse to write it under the old hash.
	await rm(folderPath, { recursive: true });
	await writeFile(path.join(dir, 'Attachments', 'Lantern Path.json'), await toolTree([{ id: 1 }]));
	await assert.rejects(writeTreeAssets(content, [page], { images, root: dir }), { code: 'ETREECHANGED' });
	await writeFile(path.join(content, 'assets', 'trees', '.gitkeep'), '');
	assert.deepEqual(await writeTreeAssets(content, [], { images, root: dir }), { used: 0, written: 0, removed: 0 });
	assert.deepEqual(await readdir(path.join(content, 'assets', 'trees')), ['.gitkeep']);
});

test('page rules: one tree directive, alone in its paragraph, never on a recap or the landing page', () => {
	const hash = 'a'.repeat(32);
	const lore = (body) => `---\ntitle: "The Lantern Path"\ncategory: "lore"\n---\n\n${body}\n`;
	const codes = (rel, text) => checkCompiledPage(rel, text).issues.map((i) => i.code);
	assert.deepEqual(codes('lore/the-lantern-path.md', lore(`Intro.\n\n${treeDirective(hash)}\n\nAfter.`)), []);
	assert.deepEqual(codes('lore/the-lantern-path.md', lore(`Intro.\n${treeDirective(hash)}`)), ['structure:directive']);
	assert.deepEqual(codes('lore/the-lantern-path.md', lore(`  ${treeDirective(hash)}`)), ['structure:directive']);
	assert.deepEqual(codes('lore/the-lantern-path.md', lore(`> ${treeDirective(hash)}`)), ['structure:directive']);
	assert.deepEqual(codes('lore/the-lantern-path.md', lore('::other{x="1"}')), ['structure:directive']);
	assert.deepEqual(codes('lore/the-lantern-path.md', lore(`::skill-tree{tree="${hash}" extra="1"}`)), ['structure:directive']);
	assert.deepEqual(codes('lore/the-lantern-path.md', lore(`${treeDirective(hash)}\n\n${treeDirective(hash)}`)), ['trees:duplicate']);
	// In code, it's text.
	assert.deepEqual(codes('lore/the-lantern-path.md', lore(`\`\`\`text\n${treeDirective(hash)}\n\`\`\``)), []);
	const session = `---\ntitle: "Session 4"\ncategory: "session"\ncampaign: "main"\nsession: 4\nact: 2\n---\n\n${treeDirective(hash)}\n`;
	assert.ok(codes('sessions/act-2/session-4.md', session).includes('trees:page'));
	assert.ok(codes('index.md', `---\ntitle: "Home"\n---\n\n${treeDirective(hash)}\n`).includes('trees:page'));
	assert.deepEqual(leafDirectives(`a\n\n${treeDirective(hash)}\n\n::x`).map((l) => l.ok), [true, false]);
});

/** A staged site: docs, tree data, and icons. */
async function staged({ page, tree, icons = {} }) {
	const dir = await mkdtemp(path.join(tmpdir(), 'portal-guard-trees-'));
	const docs = path.join(dir, 'docs');
	const data = path.join(dir, 'trees');
	const iconsDir = path.join(dir, 'public-trees');
	await mkdir(path.join(docs, 'lore'), { recursive: true });
	await mkdir(data, { recursive: true });
	await writeFile(path.join(docs, 'lore', 'the-lantern-path.md'), page);
	for (const [hash, value] of Object.entries(tree ?? {})) await writeFile(path.join(data, `${hash}.json`), typeof value === 'string' ? value : JSON.stringify(value));
	for (const [rel, bytes] of Object.entries(icons)) {
		await mkdir(path.dirname(path.join(iconsDir, rel)), { recursive: true });
		await writeFile(path.join(iconsDir, rel), bytes);
	}
	return (await guardContent(docs, undefined, null, { data, icons: iconsDir })).problems.map((p) => p.code).sort();
}

test('the build guard: staged trees match the schema, have their icons, and are shown; directives name a staged tree', async () => {
	const { tree, icons, hash } = await readTree(await fixtureTree());
	const page = `---\ntitle: "The Lantern Path"\ncategory: "lore"\n---\n\n${treeDirective(hash)}\n`;
	const iconFiles = Object.fromEntries(icons.map((i) => [`${hash}/${i.name}`, i.bytes]));
	assert.deepEqual(await staged({ page, tree: { [hash]: tree }, icons: iconFiles }), []);
	assert.deepEqual(await staged({ page, tree: {}, icons: {} }), ['trees:missing']);
	assert.deepEqual(await staged({ page, tree: { [hash]: tree }, icons: { ...iconFiles, [`${hash}/1.webp`]: 'x' } }), ['trees:stray-icon']);
	assert.deepEqual(await staged({ page, tree: { [hash]: tree }, icons: { ...iconFiles, [`${'c'.repeat(32)}/1.webp`]: 'x' } }), ['trees:stray-icon']);
	assert.deepEqual(await staged({ page, tree: { [hash]: tree }, icons: { ...iconFiles, [`${hash}/Original.png`]: 'x' } }), ['structure:tree']);
	const { [`${hash}/2.webp`]: _, ...missing } = iconFiles;
	assert.deepEqual(await staged({ page, tree: { [hash]: tree }, icons: missing }), ['trees:missing-icon']);
	assert.ok((await staged({ page, tree: { [hash]: { ...tree, extra: true } }, icons: iconFiles })).includes('trees:schema'));
	assert.deepEqual(await staged({ page, tree: { [hash]: 'not json' }, icons: iconFiles }).then((c) => c.includes('trees:schema')), true);
	assert.deepEqual(await staged({ page: page.replace(treeDirective(hash), 'No tree.'), tree: { [hash]: tree }, icons: iconFiles }), ['trees:unused']);
});

test('staging copies tree data and icons apart, and refuses anything else under assets/trees', async () => {
	const dir = await mkdtemp(path.join(tmpdir(), 'portal-stage-trees-'));
	await mkdir(path.join(dir, 'docs'), { recursive: true });
	await writeFile(path.join(dir, 'docs', 'index.md'), '---\ntitle: "Home"\n---\n\nHello.\n');
	await mkdir(path.join(dir, 'assets', 'trees', 'd'.repeat(32)), { recursive: true });
	// Only the refusal is tested: it comes before staging replaces anything.
	await writeFile(path.join(dir, 'assets', 'trees', 'd'.repeat(32), 'Lantern Path.json'), '{}');
	let out = '';
	try {
		execFileSync(process.execPath, [path.join(root, 'scripts', 'stage-content.mjs'), dir], { stdio: 'pipe' });
	} catch (err) {
		out = String(err.stderr);
	}
	assert.match(out, /not a hash-named image, a published file, or a tree/);
	assert.doesNotMatch(out, /Lantern Path/);
});

test('the drawing: states as classes, escaped text, monograms, the list, and trimmed connections', async () => {
	const { tree, hash } = await readTree(await toolTree([
		{ id: 1, name: '<script>alert(1)</script>', points: 1, resources: [{ name: 'Ember', value: 2 }], description: 'A & B\n\n"quoted"' },
		{ id: 2, y: 1200, name: 'second skill', image: null },
	], [toolConnection(1, 2, { dotted: true })]));
	const html = renderTree(tree, hash, { base: '/iridian-portal' });
	assert.doesNotMatch(html, /<script/);
	assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
	assert.match(html, /<p class="portal-tree__totals">Ember 2 · 1 of 2 skills taken<\/p>/);
	assert.match(html, /portal-tree__skill--taken/);
	assert.match(html, /portal-tree__skill--available/);
	assert.match(html, /portal-tree__link portal-tree__link--open portal-tree__link--dotted/);
	assert.match(html, new RegExp(`<image class="portal-tree__icon" href="/iridian-portal/trees/${hash}/1\\.webp"`));
	assert.match(html, /<text class="portal-tree__monogram"[^>]*>SS<\/text>/);
	assert.match(html, /<li id="portal-tree-[0-9a-f]{8}-1"><strong>&lt;script&gt;/);
	assert.match(html, /<p>A &amp; B<\/p><p>&quot;quoted&quot;<\/p>/);
	assert.match(html, new RegExp(`data-skill="portal-tree-${hash.slice(0, 8)}-2"`));
	assert.match(html, /style="--portal-tree-min:\d+px"/);
	assert.equal(monogram("wayfinder's spark"), 'WS');
	// A connection starts and ends outside both rings.
	const a = { x: 0, y: 0, size: 60 };
	const b = { x: 0, y: 200, size: 60 };
	const { line, arrow } = connectionPaths(a, b, null);
	const [x0, y0, x1, y1] = line.match(/-?[\d.]+/g).map(Number);
	assert.ok(y0 >= 30 + 30 && x0 === 30 && x1 === 30 && y1 < 200);
	assert.match(arrow, /^M30 196/);
	assert.equal(connectionPaths(a, { x: 0, y: 70, size: 60 }, null), null, 'rings too close to draw');
	assert.match(connectionPaths(a, b, { x: 120, y: 130 }).line, /Q/);
});

test('the Markdown plugin draws a staged tree, and refuses an unstaged one or a bad directive', async () => {
	const { tree, icons, hash } = await readTree(await fixtureTree());
	const dir = await mkdtemp(path.join(tmpdir(), 'portal-plugin-trees-'));
	await mkdir(path.join(dir, 'data'), { recursive: true });
	await mkdir(path.join(dir, 'icons', hash), { recursive: true });
	await writeFile(path.join(dir, 'data', `${hash}.json`), JSON.stringify(tree));
	for (const icon of icons) await writeFile(path.join(dir, 'icons', hash, icon.name), icon.bytes);
	const plugin = skillTreesPlugin({ dataDir: path.join(dir, 'data'), iconsDir: path.join(dir, 'icons') });
	const node = { type: 'leafDirective', name: 'skill-tree', attributes: { tree: hash }, children: [] };
	assert.equal(plugin.leafDirective(node).type, 'html');
	assert.match(plugin.leafDirective(node).value, /^<figure class="portal-tree">/);
	assert.equal(plugin.leafDirective({ ...node, name: 'other' }), undefined);
	assert.throws(() => plugin.leafDirective({ ...node, attributes: { tree: 'b'.repeat(32) } }), /not staged/);
	assert.throws(() => plugin.leafDirective({ ...node, attributes: { tree: hash, x: '1' } }), /bad directive/);
	await rm(path.join(dir, 'icons', hash, icons[0].name));
	assert.throws(() => plugin.leafDirective(node), /icon is not staged/);
});

test('readTree: its output always matches the schema the guard and the site use', async () => {
	const cases = [
		[{ id: 1, size: 59.5, x: -40.25, y: -10.75 }],
		[{ id: 1, size: 330, x: 0, y: 0 }, { id: 2, size: 30, x: 5000, y: 3, image: null }],
		[{ id: 7, x: 1e4, y: 1e4, points: 99, max: 99, resources: Array.from({ length: 20 }, (_, i) => ({ name: `R${i}`, value: -i })) }],
	];
	for (const skills of cases) {
		const ids = skills.map((s) => s.id);
		const connections = ids.slice(1).map((id) => toolConnection(ids[0], id, { hasControlPoint: true, controlPoint: { x: -9999, y: 9999 } }));
		const { tree } = await readTree(await toolTree(skills, connections));
		assert.ok(treeSchema(z).safeParse(tree).success, JSON.stringify(skills));
	}
});

test('skill texts: the name, resource names, and paragraphs, per skill, for the checks', async () => {
	const { tree } = await readTree(await fixtureTree());
	const texts = skillTexts(tree);
	assert.equal(texts.length, 8);
	assert.deepEqual(texts[1], { position: 2, name: 'Kindle', text: 'Kindle\n\nEmber\n\nWren lights the small brass lantern she carries.\n\nIts glow shows the way home.' });
});
