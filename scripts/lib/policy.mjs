// The Portal Policy parser (SPEC §5.11). `DM Notes/Portal Policy.md` holds
// the DM's rulings as structured bullets. The parser keeps only lines that
// match the ruling grammar and drops everything else, so free text (and the
// DM's reasons, kept in a `[!secret]` callout) never reaches the generator.
//
// M3 handles three line types:
//
//   - [[Note]]: known name            the note's title is a known name
//   - [[Note|Alias]]: known name      the alias (the label) is a known name
//   - real-names: Name, Other Name    names that must never appear
//   - sweep-allow: term               a generic word the leak sweep allows
//
// `known` may be written for `known name`. The other ruling types (`exclude`,
// `publish`, backstory rulings, `image`, handouts, and the `common` global
// rules) arrive in M5; until then such lines are counted as `other`.
//
// Only top-level bullets count: lines inside callouts, blockquotes, fences,
// or nested lists are ignored.

import { fenceCloses, fenceOpen } from './markdown.mjs';

const BULLET = /^[-*+][ \t]+(.*?)[ \t]*$/;
const KNOWN = /^\[\[([^[\]|#\n]+?)(?:\|([^[\]\n]+?))?\]\][ \t]*:[ \t]*known(?:[ \t]+name)?[ \t]*\.?$/i;
const REAL_NAMES = /^real-names[ \t]*:[ \t]*(.+)$/i;
const SWEEP_ALLOW = /^sweep-allow[ \t]*:[ \t]*(.+)$/i;
// Lines shaped like a ruling that M3 doesn't read yet.
const RULING_SHAPE = /^(?:\[\[|[A-Za-z][\w-]*[ \t]*:|image[ \t])|:[ \t]*known\b/i;

/**
 * Parse a Policy note's text (frontmatter allowed). Returns
 * `{ known: [{ name, target }], realNames, sweepAllow, lines, counts }`:
 *
 * - `known`: `name` is the display text (the label, else the target), and
 *   `target` is the note the link points to;
 * - `lines`: the accepted ruling lines, verbatim;
 * - `counts`: accepted lines by type, and `other` for ruling-shaped lines
 *   that weren't read.
 */
export function parsePolicy(text) {
	const known = [];
	const realNames = [];
	const sweepAllow = [];
	const lines = [];
	const counts = { known: 0, 'real-names': 0, 'sweep-allow': 0, other: 0 };
	let body = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
	if (body.startsWith('---\n')) {
		const end = body.indexOf('\n---', 3);
		body = end === -1 ? '' : body.slice(end + 4);
	}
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
		if ((match = KNOWN.exec(item))) {
			const target = match[1].trim();
			const name = (match[2] ?? match[1]).trim();
			if (!name) continue;
			known.push({ name, target });
			counts.known += 1;
			lines.push(line);
		} else if ((match = REAL_NAMES.exec(item))) {
			const names = match[1].split(/[,;]/).map((n) => n.trim()).filter(Boolean);
			realNames.push(...names);
			counts['real-names'] += 1;
			lines.push(line);
		} else if ((match = SWEEP_ALLOW.exec(item))) {
			sweepAllow.push(match[1].trim());
			counts['sweep-allow'] += 1;
			lines.push(line);
		} else if (RULING_SHAPE.test(item)) {
			counts.other += 1;
		}
	}
	return { known, realNames, sweepAllow, lines, counts };
}

/**
 * The Policy as the sanitized view carries it: the accepted ruling lines
 * only, minus `real-names` (real names go to the private real-name list,
 * never to the generator; SPEC §5.3).
 */
export function policyForGenerator(parsed) {
	const kept = parsed.lines.filter((line) => !REAL_NAMES.test(BULLET.exec(line)?.[1] ?? ''));
	return `# Portal Policy\n\n${kept.length > 0 ? `${kept.join('\n')}\n` : ''}`;
}
