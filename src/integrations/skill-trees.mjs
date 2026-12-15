// Skill trees (docs/specs/skill-trees.md): the drawing.
//
// A page shows a tree through one leaf directive, alone in its paragraph,
// as the compiler writes it: `::skill-tree{tree="<hash>"}`. This Sätteri
// mdast plugin replaces it with static HTML, built at build time from the
// staged tree (`src/content/trees/<hash>.json`, matched against
// `treeSchema`) and its icons (`public/trees/<hash>/<n>.webp`):
//
//   <figure class="portal-tree">
//     <p class="portal-tree__totals">Ember 3 · Frost 1 · 4 of 18 skills taken</p>
//     <div class="portal-tree__frame" role="group" aria-label="Skill tree" tabindex="0">
//       <svg class="portal-tree__svg" viewBox="0 0 W H" width="W" height="H" style="--portal-tree-min:…px">
//         <path class="portal-tree__link portal-tree__link--lit" d="…"/>
//         <path class="portal-tree__arrow portal-tree__arrow--lit" d="…"/>
//         <g class="portal-tree__skill portal-tree__skill--taken" tabindex="0" role="img"
//            aria-label="Kindle, taken" data-skill="portal-tree-3f2a91c0-1">
//           <circle class="portal-tree__focus" …/><circle class="portal-tree__glow" …/>
//           <image class="portal-tree__icon" href="<base>/trees/<hash>/1.webp" …/>
//           <circle class="portal-tree__ring" …/>
//         </g>
//       </svg>
//     </div>
//     <details class="portal-tree__list">
//       <summary>Every skill, as a list</summary>
//       <ul><li id="portal-tree-3f2a91c0-1"><strong>Kindle</strong> <span class="portal-tree__state">Taken</span>
//         <span class="portal-tree__values">Ember 1</span><p>…</p></li></ul>
//     </details>
//   </figure>
//
// - Each connection runs from centre to centre, trimmed at both rings, with
//   an arrowhead at the target (its own small path, so no `marker` or
//   `url()` reference is needed); a dotted one is dashed (in CSS). The
//   reader draws every connection straight, as the tool does; a `curve`
//   (a quadratic Bézier control point) would be drawn if one were given.
// - The icons were cut to a circle when the sync encoded them, so they need
//   no clip path. A skill with no icon shows a monogram of its name.
// - State is never colour alone: the ring's weight and dash say it too
//   (src/styles/portal.css).
// - The list is what a screen reader, a reader without JavaScript, and
//   Pagefind see, and the tooltip's source (src/scripts/skill-tree.js).
//   Skills come top to bottom, then left to right, in the list and in the
//   SVG's tab order.
// - Every text is escaped. Nothing here comes from the vault except through
//   the normalized tree.
//
// check-site allows exactly this markup inside the content (`portal-tree*`
// classes, these elements and attributes, icons only under
// `<base>/trees/<hash>/`, and the one inline style).

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'astro/zod';
import { BASE } from '../lib/model.mjs';
import { TREE_HASH, connectionStates, skillStates, totalsText, treeSchema, treeTotals, valuesText } from '../lib/skill-tree.mjs';

/** Gap between a ring and a connection's end, and the arrowhead's size, in tree px. */
const GAP = 4;
const ARROW = { length: 8, half: 4.5 };
const STATE_WORD = { taken: 'Taken', available: 'Available', locked: 'Locked' };

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = (n) => String(Math.round(n * 10) / 10);
const attrs = (pairs) =>
	Object.entries(pairs)
		.filter(([, v]) => v !== null && v !== undefined)
		.map(([k, v]) => ` ${k}="${escapeHtml(v)}"`)
		.join('');
const tag = (name, pairs, inner = null) => (inner === null ? `<${name}${attrs(pairs)}/>` : `<${name}${attrs(pairs)}>${inner}</${name}>`);

/** A skill's monogram: the first letters of its first two words. */
export function monogram(name) {
	const words = String(name).match(/[\p{L}\p{N}]+/gu) ?? [];
	return words
		.slice(0, 2)
		.map((w) => [...w][0].toUpperCase())
		.join('');
}

/** The point at `t` on a quadratic curve. */
const quad = (a, c, b, t) => ({ x: (1 - t) ** 2 * a.x + 2 * (1 - t) * t * c.x + t ** 2 * b.x, y: (1 - t) ** 2 * a.y + 2 * (1 - t) * t * c.y + t ** 2 * b.y });
/** The quadratic sub-curve's control point between t0 and t1 (its blossom). */
const blossom = (a, c, b, t0, t1) => ({
	x: (1 - t0) * (1 - t1) * a.x + ((1 - t0) * t1 + t0 * (1 - t1)) * c.x + t0 * t1 * b.x,
	y: (1 - t0) * (1 - t1) * a.y + ((1 - t0) * t1 + t0 * (1 - t1)) * c.y + t0 * t1 * b.y,
});
const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);

/** The `t` where a curve leaves a circle around `centre` of radius `r`, searching from `from` toward `to`. */
function leave(point, centre, r, from, to) {
	const steps = 64;
	let lo = from;
	let hi = from;
	for (let i = 1; i <= steps; i += 1) {
		hi = from + ((to - from) * i) / steps;
		if (dist(point(hi), centre) >= r) break;
		lo = hi;
	}
	for (let i = 0; i < 30; i += 1) {
		const mid = (lo + hi) / 2;
		if (dist(point(mid), centre) >= r) hi = mid;
		else lo = mid;
	}
	return hi;
}

/**
 * A connection's line and arrowhead paths (`d` values), or null when the
 * rings are too close to draw it.
 */
export function connectionPaths(from, to, curve) {
	const a = { x: from.x + from.size / 2, y: from.y + from.size / 2 };
	const b = { x: to.x + to.size / 2, y: to.y + to.size / 2 };
	const ra = from.size / 2 + GAP;
	const rb = to.size / 2 + GAP;
	if (dist(a, b) <= ra + rb + ARROW.length) return null;
	const c = curve ?? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
	const point = (t) => quad(a, c, b, t);
	const t0 = leave(point, a, ra, 0, 1);
	const tTip = leave(point, b, rb, 1, 0);
	const tip = point(tTip);
	const tBase = leave(point, b, rb + ARROW.length, 1, 0);
	if (!(t0 < tBase && tBase < tTip)) return null;
	const start = point(t0);
	const base = point(tBase);
	const line = curve ? (() => {
		const k = blossom(a, c, b, t0, tBase);
		return `M${num(start.x)} ${num(start.y)}Q${num(k.x)} ${num(k.y)} ${num(base.x)} ${num(base.y)}`;
	})() : `M${num(start.x)} ${num(start.y)}L${num(base.x)} ${num(base.y)}`;
	const ux = (tip.x - base.x) / dist(tip, base);
	const uy = (tip.y - base.y) / dist(tip, base);
	const left = { x: base.x - uy * ARROW.half, y: base.y + ux * ARROW.half };
	const right = { x: base.x + uy * ARROW.half, y: base.y - ux * ARROW.half };
	const arrow = `M${num(tip.x)} ${num(tip.y)}L${num(left.x)} ${num(left.y)}L${num(right.x)} ${num(right.y)}Z`;
	return { line, arrow };
}

/**
 * A normalized tree as the page's HTML.
 *
 * @param {object} tree  matches `treeSchema`
 * @param {string} hash  the tree's hash
 * @param {{ base?: string }} [o]
 */
export function renderTree(tree, hash, { base = BASE } = {}) {
	if (!TREE_HASH.test(hash)) throw new Error('skill tree: bad hash');
	const id = (n) => `portal-tree-${hash.slice(0, 8)}-${n}`;
	const states = skillStates(tree);
	const links = connectionStates(tree, states);
	const byId = new Map(tree.skills.map((s) => [s.id, s]));

	const paths = [];
	tree.connections.forEach((c, i) => {
		const drawn = connectionPaths(byId.get(c.from), byId.get(c.to), c.curve);
		if (!drawn) return;
		const state = links[i];
		paths.push(tag('path', { class: `portal-tree__link portal-tree__link--${state}${c.dotted ? ' portal-tree__link--dotted' : ''}`, d: drawn.line }));
		paths.push(tag('path', { class: `portal-tree__arrow portal-tree__arrow--${state}`, d: drawn.arrow }));
	});

	const skills = tree.skills.map((s, i) => {
		const n = i + 1;
		const state = states.get(s.id);
		const cx = num(s.x + s.size / 2);
		const cy = num(s.y + s.size / 2);
		const r = s.size / 2;
		const face = s.icon
			? tag('image', { class: 'portal-tree__icon', href: `${base}/trees/${hash}/${s.icon}`, x: num(s.x), y: num(s.y), width: num(s.size), height: num(s.size) })
			: tag('circle', { class: 'portal-tree__face', cx, cy, r: num(r) }) + tag('text', { class: 'portal-tree__monogram', x: cx, y: cy, dy: '0.35em', 'font-size': num(s.size * 0.36), 'aria-hidden': 'true' }, escapeHtml(monogram(s.name)));
		const inner = [
			tag('circle', { class: 'portal-tree__focus', cx, cy, r: num(r + 7) }),
			state === 'taken' ? tag('circle', { class: 'portal-tree__glow', cx, cy, r: num(r + 2) }) : '',
			face,
			tag('circle', { class: 'portal-tree__ring', cx, cy, r: num(r) }),
		].join('');
		return tag('g', { class: `portal-tree__skill portal-tree__skill--${state}`, tabindex: '0', role: 'img', 'aria-label': `${s.name}, ${state}`, 'data-skill': id(n) }, inner);
	});

	const svg = tag(
		'svg',
		{ class: 'portal-tree__svg', viewBox: `0 0 ${tree.width} ${tree.height}`, width: String(tree.width), height: String(tree.height), style: `--portal-tree-min:${Math.round(tree.width * 0.8)}px` },
		paths.join('') + skills.join(''),
	);
	const items = tree.skills.map((s, i) => {
		const values = s.resources.length > 0 ? ` ${tag('span', { class: 'portal-tree__values' }, escapeHtml(valuesText(s.resources)))}` : '';
		const description = s.description.map((p) => tag('p', {}, escapeHtml(p))).join('');
		return tag('li', { id: id(i + 1) }, `${tag('strong', {}, escapeHtml(s.name))} ${tag('span', { class: 'portal-tree__state' }, STATE_WORD[states.get(s.id)])}${values}${description}`);
	});
	return tag(
		'figure',
		{ class: 'portal-tree' },
		[
			tag('p', { class: 'portal-tree__totals' }, escapeHtml(totalsText(treeTotals(tree)))),
			tag('div', { class: 'portal-tree__frame', role: 'group', 'aria-label': 'Skill tree', tabindex: '0', 'data-pagefind-ignore': '' }, svg),
			tag('details', { class: 'portal-tree__list' }, `${tag('summary', {}, 'Every skill, as a list')}${tag('ul', {}, items.join(''))}`),
		].join(''),
	);
}

/**
 * Read a staged tree and render it. Throws (failing the build) when the
 * tree isn't staged, doesn't match the schema, or misses an icon: the
 * guard should have refused it already.
 */
export function stagedTree(hash, { dataDir, iconsDir, base = BASE }) {
	if (!TREE_HASH.test(hash)) throw new Error('skill tree: bad directive');
	let data;
	try {
		data = JSON.parse(readFileSync(path.join(dataDir, `${hash}.json`), 'utf8'));
	} catch {
		throw new Error('skill tree: a page shows a tree that is not staged');
	}
	const result = treeSchema(z).safeParse(data);
	if (!result.success) throw new Error('skill tree: a staged tree does not match the schema');
	for (const s of result.data.skills) if (s.icon && !existsSync(path.join(iconsDir, hash, s.icon))) throw new Error('skill tree: an icon is not staged');
	return renderTree(result.data, hash, { base });
}

/** The Sätteri mdast plugin, reading staged trees from these folders. */
export function skillTreesPlugin({ dataDir, iconsDir, base = BASE }) {
	return {
		name: 'portal-skill-trees',
		leafDirective(node) {
			if (node.name !== 'skill-tree') return undefined;
			const hash = node.attributes?.tree;
			if (typeof hash !== 'string' || Object.keys(node.attributes).length !== 1 || (node.children ?? []).length > 0) throw new Error('skill tree: bad directive');
			return { type: 'html', value: stagedTree(hash, { dataDir, iconsDir, base }) };
		},
	};
}

/**
 * The Astro integration. It registers before Starlight's own plugins (the
 * integration is listed first), so it sees the directive first. Like the
 * other marks, it must be Sätteri.
 */
export default function skillTrees() {
	return {
		name: 'portal-skill-trees',
		hooks: {
			'astro:config:setup': ({ config }) => {
				const plugins = config.markdown?.processor?.options?.mdastPlugins;
				if (!Array.isArray(plugins)) throw new Error('portal-skill-trees: the Markdown processor is not Sätteri');
				plugins.push(
					skillTreesPlugin({
						dataDir: fileURLToPath(new URL('./content/trees/', config.srcDir)),
						iconsDir: fileURLToPath(new URL('./trees/', config.publicDir)),
					}),
				);
			},
		},
	};
}
