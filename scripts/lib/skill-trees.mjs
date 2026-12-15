// Skill trees (docs/specs/skill-trees.md): reading an export from
// Skill-Tree-Maker (github.com/hdevx/Skill-Tree-Maker, MIT) and normalizing
// it into the portal's own format (src/lib/skill-tree.mjs).
//
// - **Only `FullData` is read.** Of the editor's state, only the fields a
//   drawing needs: each skill's id, name, description, position, size,
//   icon, points, resources (name and value), and prerequisite mode; each
//   connection's ends, dash, and control point; and the tree's mode. News,
//   account state, the background, image file names, and drag and pan state
//   never leave this module.
// - **It fails closed.** Anything malformed, or a feature the portal doesn't
//   draw, throws a `TreeError` whose code holds the page that embeds the
//   tree (`trees:<code>`): `unreadable`, `unsupported`, `icon`, or
//   `too-large`. Its detail names the problem, never the content.
// - **Icons** are decoded (PNG, JPEG, or WebP only: an SVG can carry
//   script), resized to twice their drawn size (at most 220 px), cut to a
//   circle, and re-encoded as WebP, which drops all metadata. A locked
//   skill's icon is written in greyscale: WebKit can't filter an SVG image
//   in CSS, and a point spent re-encodes the tree anyway. They're named
//   by the skill's position (`1.webp`), never by the tool's file names. A
//   skill whose image is a path to one of the tool's own icons gets the
//   portal's monogram instead; those icons are never fetched.
// - **Connections are straight**, centre to centre, as the tool draws them:
//   the tool keeps a control point on each connection but never draws or
//   updates it, so it's ignored. **Prerequisite overrides** on a skill are
//   `unsupported`: the tool stores them but its own point rules use only
//   the tree's mode, so honouring them would show a different state.
// - **The hash** covers the normalized tree, each icon's source (the data
//   URI, and whether it's drawn greyscale), and `TREE_ENCODER_VERSION`, so a
//   changed tree gets a new folder. It doesn't cover the encoded bytes,
//   which can differ with sharp's build: the DM's Mac and CI agree on it.
// - **The result matches `treeSchema`**, or it's `unreadable`: whatever the
//   guard and the site would refuse holds one page, never the build.
//
// Nothing here names campaign content. Codes and counts are safe to log;
// skill text and vault paths are not.

import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { z } from 'astro/zod';
import { TREE_LIMITS, skillStates, treeSchema } from '../../src/lib/skill-tree.mjs';

/** Tree files in the vault, by extension (lowercase). */
export const TREE_EXTENSIONS = ['json'];
const extOf = (rel) => /\.([^./]+)$/.exec(rel)?.[1]?.toLowerCase() ?? '';
export const isTreeFile = (rel) => TREE_EXTENSIONS.includes(extOf(rel));

/** The largest tree file read (`trees:too-large` above it). */
export const MAX_TREE_BYTES = 10 * 1024 * 1024;
/**
 * Part of every tree's hash. Bump it when the normalizer or the icon
 * encoding changes, so every tree is written again under a new name.
 */
export const TREE_ENCODER_VERSION = 'v1';
/** Space around the tree's bounding box, in px. */
export const TREE_PADDING = 24;
/** The largest icon written, in px (twice the drawn size, at most this). */
export const MAX_ICON = 220;
/** Icons with more pixels than this aren't decoded (`trees:icon`). */
const MAX_ICON_PIXELS = 25_000_000;
const ICON_TYPES = new Set(['png', 'jpeg', 'webp']);

/** A tree the portal can't draw. `code` and `detail` are safe to log. */
export class TreeError extends Error {
	constructor(code, detail) {
		super(`${code}: ${detail}`);
		this.code = code;
		this.detail = detail;
	}
}
const fail = (code, detail) => {
	throw new TreeError(code, detail);
};
const unreadable = (detail) => fail('unreadable', detail);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** True for parsed JSON that looks like a tool export (`FullData.skills` and `.connections` arrays). */
export const looksLikeTree = (json) => isObject(json) && isObject(json.FullData) && Array.isArray(json.FullData.skills) && Array.isArray(json.FullData.connections);

/** Parse a file's bytes as JSON, or null. */
export function parseJson(bytes) {
	try {
		return JSON.parse(Buffer.from(bytes).toString('utf8').replace(/^﻿/, ''));
	} catch {
		return null;
	}
}

// Control characters other than line breaks and tabs are refused: invisible
// text could split a name that the checks look for.
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

function cleanText(value, what) {
	if (value === undefined || value === null) return '';
	if (typeof value !== 'string') unreadable(`${what}-type`);
	if (CONTROL.test(value)) unreadable(`${what}-control`);
	return value.replace(/\r\n?/g, '\n');
}

/** A one-line name: whitespace runs (line breaks included) become one space. */
function nameOf(value, max, what) {
	const name = cleanText(value, what).replace(/\s+/g, ' ').trim();
	if (!name) unreadable(`${what}-empty`);
	if (name.length > max) unreadable(`${what}-too-long`);
	return name;
}

/** A description: paragraphs split on blank lines, single line breaks as spaces. */
function paragraphsOf(value) {
	const text = cleanText(value, 'description').trim();
	if (text.length > TREE_LIMITS.description) unreadable('description-too-long');
	return text
		.split(/\n[ \t]*\n/)
		.map((p) => p.replace(/\s+/g, ' ').trim())
		.filter(Boolean);
}

/** A number from the tool, or a failure. */
function numberOf(value, what) {
	const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
	if (typeof n !== 'number' || !Number.isFinite(n)) unreadable(`${what}-not-a-number`);
	return n;
}

const clampInt = (n, min, max) => Math.min(max, Math.max(min, Math.round(n)));

/** A resource value: an integer, as a number or a numeric string. */
function valueOf(value) {
	if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
	if (typeof value === 'string' && /^[ \t]*[+-]?\d{1,9}[ \t]*$/.test(value)) return Number(value.trim());
	return unreadable('resource-value');
}

/** A circle's alpha mask, anti-aliased at the edge, applied to RGBA pixels in place. */
function cutCircle(pixels, size) {
	const r = size / 2;
	for (let y = 0; y < size; y += 1) {
		for (let x = 0; x < size; x += 1) {
			const d = Math.hypot(x + 0.5 - r, y + 0.5 - r);
			const coverage = Math.min(1, Math.max(0, r - d + 0.5));
			const a = (y * size + x) * 4 + 3;
			pixels[a] = Math.round(pixels[a] * coverage);
		}
	}
	return pixels;
}

/** RGBA pixels in greyscale (Rec. 709 luma), in place. */
function desaturate(pixels) {
	for (let i = 0; i < pixels.length; i += 4) {
		const l = Math.round(0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2]);
		pixels[i] = l;
		pixels[i + 1] = l;
		pixels[i + 2] = l;
	}
	return pixels;
}

/**
 * Decode an icon's data URI and encode it as the portal's WebP: square,
 * cut to a circle, twice the drawn size (never enlarged), at most 220 px,
 * and in greyscale when `grey`.
 */
export async function encodeIcon(dataUri, drawnSize, { grey = false } = {}) {
	const m = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=\s]*)$/i.exec(dataUri);
	if (!m) fail('icon', 'type');
	const bytes = Buffer.from(m[2], 'base64');
	if (bytes.length === 0) fail('icon', 'empty');
	let meta;
	try {
		meta = await sharp(bytes, { limitInputPixels: MAX_ICON_PIXELS }).metadata();
	} catch {
		fail('icon', 'undecodable');
	}
	// The data URI's type isn't trusted: sharp would also decode an SVG.
	if (!ICON_TYPES.has(meta.format)) fail('icon', 'format');
	const side = Math.max(1, Math.min(Math.round(drawnSize * 2), MAX_ICON, meta.width ?? 0, meta.height ?? 0));
	let raw;
	try {
		raw = await sharp(bytes, { limitInputPixels: MAX_ICON_PIXELS }).rotate().resize(side, side, { fit: 'cover' }).ensureAlpha().raw().toBuffer();
	} catch {
		fail('icon', 'undecodable');
	}
	if (grey) desaturate(raw);
	return sharp(cutCircle(raw, side), { raw: { width: side, height: side, channels: 4 } })
		.webp({ quality: 80, alphaQuality: 90, effort: 4 })
		.toBuffer();
}

/**
 * Read and normalize a tree export. Throws a `TreeError`.
 *
 * @param {Buffer} bytes  the file
 * @returns {Promise<{ tree: object, icons: { name: string, bytes: Buffer }[], hash: string }>}
 */
export async function readTree(bytes) {
	if (bytes.length > MAX_TREE_BYTES) fail('too-large', 'file');
	const json = parseJson(bytes);
	if (!looksLikeTree(json)) unreadable('not-a-tree');
	const data = json.FullData;

	const mode = data.prerequisiteMode;
	if (mode !== 'one' && mode !== 'all') fail('unsupported', 'prerequisite-mode');
	if (data.skills.length === 0) unreadable('no-skills');
	if (data.skills.length > TREE_LIMITS.skills) unreadable('too-many-skills');
	if (data.connections.length > TREE_LIMITS.connections) unreadable('too-many-connections');

	const skills = [];
	const ids = new Set();
	for (const s of data.skills) {
		if (!isObject(s)) unreadable('skill-shape');
		if (typeof s.id !== 'number' || !Number.isSafeInteger(s.id)) unreadable('skill-id');
		if (ids.has(s.id)) unreadable('duplicate-id');
		ids.add(s.id);
		if ((s.prerequisiteModeOverride ?? 'global') !== 'global') fail('unsupported', 'prerequisite-override');
		if (s.requiredPoints !== undefined && s.requiredPoints !== null && s.requiredPoints !== '' && numberOf(s.requiredPoints, 'required-points') > 0) fail('unsupported', 'required-points');
		// The tool still reads an old export's `damage` as required points,
		// with parseInt: a leading number counts, and anything else is ignored.
		if (s.damage !== undefined && s.damage !== null && Number.parseInt(String(s.damage), 10) > 0) fail('unsupported', 'required-points');
		if (s.exclusiveSkillIds !== undefined && s.exclusiveSkillIds !== null) {
			if (!Array.isArray(s.exclusiveSkillIds)) unreadable('exclusive-skills');
			if (s.exclusiveSkillIds.length > 0) fail('unsupported', 'exclusive-skills');
		}
		const size = numberOf(s.size, 'size');
		if (size < TREE_LIMITS.size[0] || size > TREE_LIMITS.size[1]) unreadable('size');
		const max = clampInt(numberOf(s.maxPoints ?? 1, 'max-points'), 1, TREE_LIMITS.points);
		const resources = s.resources === undefined || s.resources === null ? [] : s.resources;
		if (!Array.isArray(resources) || resources.length > TREE_LIMITS.resources) unreadable('resources');
		skills.push({
			id: s.id,
			name: nameOf(s.name, TREE_LIMITS.name, 'name'),
			x: numberOf(s.x, 'x'),
			y: numberOf(s.y, 'y'),
			size,
			image: s.image,
			points: clampInt(numberOf(s.currentPoints ?? 0, 'points'), 0, max),
			max,
			mode,
			resources: resources.map((r) => {
				if (!isObject(r)) unreadable('resource-shape');
				return { name: nameOf(r.name, TREE_LIMITS.resourceName, 'resource-name'), value: valueOf(r.value) };
			}),
			description: paragraphsOf(s.description),
		});
	}

	const connections = [];
	const seen = new Set();
	for (const c of data.connections) {
		if (!isObject(c)) unreadable('connection-shape');
		if (c.mutuallyExclusive === true) fail('unsupported', 'mutually-exclusive');
		if (!ids.has(c.from) || !ids.has(c.to)) unreadable('connection-end');
		if (c.from === c.to) unreadable('cycle');
		const key = `${c.from}\u0000${c.to}`;
		if (seen.has(key)) continue;
		seen.add(key);
		connections.push({ from: c.from, to: c.to, dotted: c.dotted === true, curve: null });
	}

	// A cycle would make "available" meaningless.
	const children = new Map(skills.map((s) => [s.id, []]));
	for (const c of connections) children.get(c.from).push(c.to);
	const visiting = new Set();
	const done = new Set();
	const visit = (id) => {
		if (done.has(id)) return;
		if (visiting.has(id)) unreadable('cycle');
		visiting.add(id);
		for (const next of children.get(id)) visit(next);
		visiting.delete(id);
		done.add(id);
	};
	for (const s of skills) visit(s.id);

	// Move the bounding box to the padding.
	const minX = Math.min(...skills.map((s) => s.x));
	const minY = Math.min(...skills.map((s) => s.y));
	const maxX = Math.max(...skills.map((s) => s.x + s.size));
	const maxY = Math.max(...skills.map((s) => s.y + s.size));
	const width = Math.ceil(maxX - minX) + 2 * TREE_PADDING;
	const height = Math.ceil(maxY - minY) + 2 * TREE_PADDING;
	if (width > TREE_LIMITS.extent || height > TREE_LIMITS.extent) unreadable('too-wide');
	const dx = TREE_PADDING - minX;
	const dy = TREE_PADDING - minY;
	const round = (n) => Math.round(n * 10) / 10;

	// Top to bottom, then left to right (by centre): the list's order, the
	// SVG's tab order, and the icons' names.
	skills.sort((a, b) => a.y + a.size / 2 - (b.y + b.size / 2) || a.x + a.size / 2 - (b.x + b.size / 2) || a.id - b.id);
	const position = new Map(skills.map((s, i) => [s.id, i + 1]));
	connections.sort((a, b) => position.get(a.from) - position.get(b.from) || position.get(a.to) - position.get(b.to));

	const states = skillStates({ skills, connections });
	const icons = [];
	const sources = [];
	const out = [];
	for (const [i, s] of skills.entries()) {
		let icon = null;
		if (typeof s.image === 'string' && /^\s*data:/i.test(s.image)) {
			icon = `${i + 1}.webp`;
			const grey = states.get(s.id) === 'locked';
			icons.push({ name: icon, bytes: await encodeIcon(s.image.trim(), s.size, { grey }) });
			sources.push({ name: icon, source: s.image.trim(), grey });
		}
		out.push({
			id: s.id,
			name: s.name,
			x: round(s.x + dx),
			y: round(s.y + dy),
			size: round(s.size),
			icon,
			points: s.points,
			max: s.max,
			mode: s.mode,
			resources: s.resources,
			description: s.description,
		});
	}
	const tree = {
		v: 1,
		mode,
		width,
		height,
		skills: out,
		connections,
	};
	if (!treeSchema(z).safeParse(tree).success) unreadable('schema');
	return { tree, icons, hash: treeHash(tree, sources) };
}

/**
 * A normalized tree's hash: the tree, each icon's source and greyscale flag,
 * and the encoder version. Never the encoded bytes, which depend on sharp's
 * build.
 */
export function treeHash(tree, sources) {
	const h = createHash('sha256').update(`skill-tree ${TREE_ENCODER_VERSION}\u0000`).update(JSON.stringify(tree));
	for (const icon of sources) h.update(`\u0000${icon.name}\u0000${icon.grey ? 'grey' : 'colour'}\u0000`).update(createHash('sha256').update(icon.source).digest());
	return h.digest('hex').slice(0, 32);
}

/**
 * A tree's text, skill by skill, for the checks: `{ position, name, text }`,
 * where `text` holds the name, the resource names, and the description's
 * paragraphs, each on its own line.
 */
export function skillTexts(tree) {
	return tree.skills.map((s, i) => ({
		position: i + 1,
		name: s.name,
		text: [s.name, ...s.resources.map((r) => r.name), ...s.description].join('\n\n'),
	}));
}
