// The Portal Policy parser (SPEC §5.11). `DM Notes/Portal Policy.md` holds
// the DM's rulings as structured bullets, and notes may hold their own in
// frontmatter (`portal_known`, `portal`): the vault reader appends those to
// the Policy as ordinary lines (`mergeNoteRulings` in ./vault.mjs), so this
// parser sees one Policy either way. The parser keeps only lines that
// match the ruling grammar and drops everything else, so free text (and the
// DM's reasons, kept in a `[!secret]` callout) never reaches the generator.
//
// The grammar, one top-level bullet per line:
//
//   - common: <statement>                 a common-knowledge rule (global)
//   - known-folder: <vault folder>        every note in the folder (and its
//                                         subfolders) is known by its title
//                                         and aliases (global; registry
//                                         source 5). Never shown to the
//                                         generator, since folder names can
//                                         be spoilers.
//   - known-names: [[Note]], [[Note|Alias]], Plain Name
//                                         several known names at once
//   - real-names: Name, Other Name        names that must never appear
//   - party: [[Note]], [[Note]]           the main campaign's party: the
//   - party <campaign>: [[Note]], …        notes whose pages are hero (or
//                                         party) pages, listed under that
//                                         campaign (`party prison-break:`).
//                                         Applied by the sync, without Claude
//   - sweep-allow: term                   a generic word the leak sweep allows
//   - [[Note]]: known name                the note's title is a known name
//   - [[Note|Alias]]: known name          the alias (the label) is known
//   - [[Note]]: exclude                   never publish the note
//   - [[Note]]: publish verbatim …        a handout (a `DM Notes/` note)
//                                         published as written
//   - image <file>: <ruling>              an image ruling (used from M7)
//   - file <file>: <ruling>               a downloadable file (PDF, EPUB)
//                                         ruling; files are held unless
//                                         one says `publish`
//   - tree <file>: <ruling>               a skill tree (a JSON export)
//                                         ruling; trees are held unless
//                                         one says `publish`
//   - [[Note]]: <ruling>                  any other ruling about a note, for
//   - [[Note]]#Section: <ruling>          the generator: "backstory known as
//   - [[Note#Section]]: <ruling>          of [[Session 29]]", "publish", …
//
// `known` may be written for `known name`. Rulings are one line each. Only
// top-level bullets count: lines inside callouts, blockquotes, fences, or
// nested lists are ignored, and so is anything that isn't ruling-shaped.

import { CAMPAIGNS } from '../../src/lib/model.mjs';
import { fenceCloses, fenceOpen } from './markdown.mjs';

const BULLET = /^[-*+][ \t]+(.*?)[ \t]*$/;
// [[Target#Heading|Label]]#Heading: text
const NOTE_RULING = /^\[\[([^[\]|#\n]+?)(?:#([^[\]|\n]+?))?(?:\|([^[\]\n]+?))?\]\](?:#([^:\n]+?))?[ \t]*:[ \t]*(\S.*)$/;
const KNOWN_TEXT = /^known(?:[ \t]+name)?[ \t]*\.?$/i;
const EXCLUDE_TEXT = /^exclude[ \t]*\.?$/i;
const VERBATIM_TEXT = /^publish[ \t]+verbatim\b/i;
const GLOBAL = /^(common|known-folder|known-names|real-names|sweep-allow)[ \t]*:[ \t]*(\S.*)$/i;
const PARTY = /^party(?:[ \t]+([a-z][a-z-]*))?[ \t]*:[ \t]*(\S.*)$/i;
const IMAGE = /^image[ \t]+([^:\n]+?)[ \t]*:[ \t]*(\S.*)$/i;
const FILE = /^file[ \t]+([^:\n]+?)[ \t]*:[ \t]*(\S.*)$/i;
const TREE = /^tree[ \t]+([^:\n]+?)[ \t]*:[ \t]*(\S.*)$/i;
// Lines shaped like a ruling that the grammar doesn't accept.
const RULING_SHAPE = /^(?:\[\[|[A-Za-z][\w-]*[ \t]*:|(?:image|file|tree)[ \t])|:[ \t]*known\b/i;
const LIST_LINK = /^\[\[([^[\]|#\n]+?)(?:\|([^[\]\n]+?))?\]\]$/;

const splitList = (text) => text.split(/[,;]/).map((n) => n.trim()).filter(Boolean);
/** A link target as a note title: a path-form target (`Folder/Note.md`) names its last part. */
export const noteOf = (target) => String(target).trim().split('/').at(-1).replace(/\.md$/i, '').trim();

/**
 * Parse a Policy note's text (frontmatter allowed). Returns:
 *
 * - `known`: `[{ name, target }]`; `name` is the display text (the label,
 *   else the target), `target` the note the link points to (null for a plain
 *   name in `known-names`);
 * - `knownFolders`: vault folder paths whose notes are known;
 * - `common`: common-knowledge statements;
 * - `exclude`: notes never to publish;
 * - `handouts`: `[{ target, text }]`, notes to publish verbatim;
 * - `rulings`: `[{ target, heading, text, line }]`, every other note ruling;
 * - `images`: `[{ file, text }]`; `files` and `trees`: the same, for
 *   downloadable files and skill trees;
 * - `realNames`, `sweepAllow`;
 * - `party`: `[{ target, campaign }]`, each note on a campaign's party (the
 *   first rule that lists a note wins);
 * - `lines`: the accepted ruling lines, verbatim, with their `type`s in
 *   `types` (same order);
 * - `counts`: accepted lines by type, and `other` for ruling-shaped lines
 *   that weren't accepted.
 */
export function parsePolicy(text) {
	const out = { known: [], knownFolders: [], common: [], exclude: [], handouts: [], rulings: [], images: [], files: [], trees: [], realNames: [], sweepAllow: [], party: [], lines: [], types: [] };
	const counts = { known: 0, 'known-folder': 0, 'known-names': 0, common: 0, exclude: 0, handout: 0, ruling: 0, image: 0, file: 0, tree: 0, 'real-names': 0, 'sweep-allow': 0, party: 0, other: 0 };
	let body = String(text).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
	if (body.startsWith('---\n')) {
		const end = body.indexOf('\n---', 3);
		body = end === -1 ? '' : body.slice(end + 4);
	}
	const accept = (line, type) => {
		counts[type] += 1;
		out.lines.push(line);
		out.types.push(type);
	};
	let fence = null;
	for (const line of body.split('\n')) {
		if (fence) {
			if (fenceCloses(line, fence)) fence = null;
			continue;
		}
		const open = fenceOpen(line);
		if (open) {
			fence = open;
			continue;
		}
		const bullet = BULLET.exec(line);
		if (!bullet) continue;
		const item = bullet[1];
		let match;
		if ((match = NOTE_RULING.exec(item))) {
			const target = noteOf(match[1]);
			const heading = (match[2] ?? match[4] ?? '').trim() || null;
			const label = match[3]?.trim() || null;
			const rest = match[5].trim();
			if (!target) {
				counts.other += 1;
			} else if (KNOWN_TEXT.test(rest)) {
				out.known.push({ name: label ?? target, target });
				accept(line, 'known');
			} else if (label) {
				// A labeled link only means something in a known ruling.
				counts.other += 1;
			} else if (!heading && EXCLUDE_TEXT.test(rest)) {
				out.exclude.push(target);
				accept(line, 'exclude');
			} else if (!heading && VERBATIM_TEXT.test(rest)) {
				out.handouts.push({ target, text: rest });
				accept(line, 'handout');
			} else {
				out.rulings.push({ target, heading, text: rest, line });
				accept(line, 'ruling');
			}
		} else if ((match = PARTY.exec(item))) {
			const campaign = (match[1] ?? 'main').toLowerCase();
			const links = splitList(match[2]).map((entry) => LIST_LINK.exec(entry));
			if (!CAMPAIGNS.some((c) => c.id === campaign) || links.length === 0 || links.some((l) => !l || l[2])) {
				counts.other += 1;
				continue;
			}
			for (const link of links) {
				const target = noteOf(link[1]);
				if (!out.party.some((p) => p.target.toLowerCase() === target.toLowerCase())) out.party.push({ target, campaign });
			}
			accept(line, 'party');
		} else if ((match = GLOBAL.exec(item))) {
			const key = match[1].toLowerCase();
			const value = match[2].trim();
			if (key === 'common') out.common.push(value);
			else if (key === 'known-folder') {
				const folder = value.replace(/^\/+|\/+$/g, '');
				if (!folder) {
					counts.other += 1;
					continue;
				}
				out.knownFolders.push(folder);
			} else if (key === 'known-names') {
				for (const entry of splitList(value)) {
					const link = LIST_LINK.exec(entry);
					if (link) out.known.push({ name: (link[2] ?? noteOf(link[1])).trim(), target: noteOf(link[1]) });
					else if (!/[[\]]/.test(entry)) out.known.push({ name: entry, target: null });
				}
			} else if (key === 'real-names') out.realNames.push(...splitList(value));
			else out.sweepAllow.push(value);
			accept(line, key);
		} else if ((match = IMAGE.exec(item))) {
			out.images.push({ file: match[1].trim(), text: match[2].trim() });
			accept(line, 'image');
		} else if ((match = FILE.exec(item))) {
			out.files.push({ file: match[1].trim(), text: match[2].trim() });
			accept(line, 'file');
		} else if ((match = TREE.exec(item))) {
			out.trees.push({ file: match[1].trim(), text: match[2].trim() });
			accept(line, 'tree');
		} else if (RULING_SHAPE.test(item)) {
			counts.other += 1;
		}
	}
	return { ...out, counts };
}

/** True for a `party` rule line (applied without Claude, so it re-queues nothing). */
export const isPartyLine = (line) => PARTY.test(BULLET.exec(String(line))?.[1] ?? '');

/** Line types the generator never sees: real names, and folder names. */
const PRIVATE_TYPES = new Set(['real-names', 'known-folder']);

/** The accepted lines minus real names and folder rules (for the state's ruling diff too). */
export function publicLines(parsed) {
	return parsed.lines.filter((_, i) => !PRIVATE_TYPES.has(parsed.types[i]));
}

/**
 * The Policy as the sanitized view carries it: the accepted ruling lines
 * only, minus `real-names` (real names go to the private real-name list,
 * never to the generator; SPEC §5.3) and `known-folder` (folder names can be
 * spoilers; SPEC §5.5). Path-form links (`[[Folder/Note]]`) lose their
 * folders. `hiddenTargets` (lowercased titles) drops any line with a link,
 * anywhere in it, to a `DM Notes/` note that isn't a published handout,
 * since its title is always a hidden name.
 */
export function policyForGenerator(parsed, { hiddenTargets = new Set() } = {}) {
	const kept = [];
	parsed.lines.forEach((line, i) => {
		if (PRIVATE_TYPES.has(parsed.types[i])) return;
		const targets = [...line.matchAll(/\[\[([^[\]|#\n]+)/g)].map((m) => noteOf(m[1]).toLowerCase());
		if (targets.some((t) => hiddenTargets.has(t))) return;
		// A Markdown link can carry a path; an image, file, or tree ruling's file keeps only its name.
		if (/\]\(/.test(line)) return;
		if (['image', 'file', 'tree'].includes(parsed.types[i])) {
			kept.push(line.replace(/^([-*+][ \t]+(?:image|file|tree)[ \t]+)([^:\n]*\/)/i, '$1'));
			return;
		}
		kept.push(line.replace(/\[\[([^[\]|#\n]*\/)([^[\]|#\n]+)/g, (_, _dir, note) => `[[${noteOf(note)}`));
	});
	return `# Portal Policy\n\n${kept.length > 0 ? `${kept.join('\n')}\n` : ''}`;
}

/** Rulings (of any type that names notes) for one note: the lines a generator batch sees. */
export function rulingsFor(parsed, note) {
	const key = String(note).toLowerCase();
	return parsed.lines.filter((line, i) => {
		if (PRIVATE_TYPES.has(parsed.types[i])) return false;
		const subject = /^[-*+][ \t]+\[\[([^[\]|#\n]+)/.exec(line)?.[1];
		if (subject && noteOf(subject).toLowerCase() === key) return true;
		// known-names and party lists name several notes.
		return ['known-names', 'party'].includes(parsed.types[i]) && [...line.matchAll(/\[\[([^[\]|#\n]+)/g)].some((m) => noteOf(m[1]).toLowerCase() === key);
	});
}
