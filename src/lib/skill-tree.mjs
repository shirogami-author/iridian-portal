// Skill trees (docs/specs/skill-trees.md): the normalized tree format, and
// what a reader sees of a tree's progress. Shared by the sync's checks
// (scripts/check.mjs), the build guard (src/integrations/content-guard.mjs),
// and the site's Markdown plugin (src/integrations/skill-trees.mjs), so it
// stays pure, with no dependencies beyond `astro/zod` (passed in).
//
// A page shows a tree through one leaf directive, alone in its paragraph,
// as the compiler writes it:
//
//   ::skill-tree{tree="<32 hex>"}
//
// The hash names the tree's folder in the content repo
// (`assets/trees/<hash>/tree.json` and its icons, `<n>.webp`), and its
// staged copies (`src/content/trees/<hash>.json`, `public/trees/<hash>/`).
//
// A skill is **taken** when it has points; **available** when it has none
// and either has no parents or its prerequisites are met (`one`: any
// parent taken; `all`: every parent taken); and **locked** otherwise. A
// connection is **lit** when both ends are taken, **open** when its source
// is taken and its target available, and **dim** otherwise.

/** A tree's hash: its folder name, and the directive's attribute. */
export const TREE_HASH = /^[0-9a-f]{32}$/;
/** A tree's icon, named by the skill's position in the tree (1-based). */
export const TREE_ICON = /^[1-9]\d{0,2}\.webp$/;
/** The only directive line a page may hold for a tree. */
export const TREE_DIRECTIVE = /^::skill-tree\{tree="([0-9a-f]{32})"\}$/;
/** The directive for a tree. */
export const treeDirective = (hash) => `::skill-tree{tree="${hash}"}`;

/** Limits on a normalized tree (the reader enforces the same). */
export const TREE_LIMITS = { skills: 200, connections: 1000, extent: 20_000, name: 80, description: 4000, resources: 20, resourceName: 40, points: 99, size: [10, 400] };

const ONE_LINE = /^[^\r\n\u0085\u2028\u2029]*$/;

/**
 * The normalized tree's schema (`z` is `astro/zod`). Beyond the shapes, a
 * skill's icon is named by its position, ids are unique, and connections
 * join two different, known skills.
 */
export function treeSchema(z) {
	const text = (max) => z.string().min(1).max(max).regex(ONE_LINE).refine((s) => s === s.trim(), 'trimmed');
	const coordinate = z.number().finite().min(0).max(TREE_LIMITS.extent);
	const skill = z
		.object({
			id: z.number().int().safe(),
			name: text(TREE_LIMITS.name),
			x: coordinate,
			y: coordinate,
			size: z.number().finite().min(TREE_LIMITS.size[0]).max(TREE_LIMITS.size[1]),
			icon: z.string().regex(TREE_ICON).nullable(),
			points: z.number().int().min(0).max(TREE_LIMITS.points),
			max: z.number().int().min(1).max(TREE_LIMITS.points),
			mode: z.enum(['one', 'all']),
			resources: z.array(z.object({ name: text(TREE_LIMITS.resourceName), value: z.number().int().safe() }).strict()).max(TREE_LIMITS.resources),
			description: z.array(text(TREE_LIMITS.description)),
		})
		.strict();
	const connection = z
		.object({
			from: z.number().int().safe(),
			to: z.number().int().safe(),
			dotted: z.boolean(),
			curve: z.object({ x: coordinate, y: coordinate }).strict().nullable(),
		})
		.strict();
	return z
		.object({
			v: z.literal(1),
			mode: z.enum(['one', 'all']),
			width: z.number().int().min(1).max(TREE_LIMITS.extent),
			height: z.number().int().min(1).max(TREE_LIMITS.extent),
			skills: z.array(skill).min(1).max(TREE_LIMITS.skills),
			connections: z.array(connection).max(TREE_LIMITS.connections),
		})
		.strict()
		.superRefine((tree, ctx) => {
			const ids = new Set();
			tree.skills.forEach((s, i) => {
				if (ids.has(s.id)) ctx.addIssue({ code: 'custom', message: 'duplicate skill id' });
				ids.add(s.id);
				if (s.icon !== null && s.icon !== `${i + 1}.webp`) ctx.addIssue({ code: 'custom', message: 'icon not named by position' });
				if (s.points > s.max) ctx.addIssue({ code: 'custom', message: 'points above max' });
				if (s.x + s.size > tree.width || s.y + s.size > tree.height) ctx.addIssue({ code: 'custom', message: 'skill outside the tree' });
				if (s.description.join('').length > TREE_LIMITS.description) ctx.addIssue({ code: 'custom', message: 'description too long' });
			});
			for (const c of tree.connections) {
				if (!ids.has(c.from) || !ids.has(c.to) || c.from === c.to) ctx.addIssue({ code: 'custom', message: 'bad connection' });
				if (c.curve && (c.curve.x > tree.width || c.curve.y > tree.height)) ctx.addIssue({ code: 'custom', message: 'curve outside the tree' });
			}
		});
}

/** Each skill's state, by id: `taken`, `available`, or `locked`. */
export function skillStates(tree) {
	const parents = new Map(tree.skills.map((s) => [s.id, []]));
	for (const c of tree.connections) parents.get(c.to)?.push(c.from);
	const taken = new Set(tree.skills.filter((s) => s.points > 0).map((s) => s.id));
	const states = new Map();
	for (const s of tree.skills) {
		if (taken.has(s.id)) {
			states.set(s.id, 'taken');
			continue;
		}
		const ps = parents.get(s.id);
		const met = ps.length === 0 || (s.mode === 'all' ? ps.every((p) => taken.has(p)) : ps.some((p) => taken.has(p)));
		states.set(s.id, met ? 'available' : 'locked');
	}
	return states;
}

/** Each connection's state, in the tree's order: `lit`, `open`, or `dim`. */
export function connectionStates(tree, states = skillStates(tree)) {
	return tree.connections.map((c) => {
		const from = states.get(c.from);
		const to = states.get(c.to);
		if (from === 'taken' && to === 'taken') return 'lit';
		if (from === 'taken' && to === 'available') return 'open';
		return 'dim';
	});
}

/**
 * The totals over taken skills: each resource's value, once per taken
 * skill however many points it has (as the tool's own stats summary adds
 * them), summed, in order of first appearance (resources no taken skill
 * grants are left out); and how many skills are taken, of how many.
 */
export function treeTotals(tree) {
	const sums = new Map();
	let taken = 0;
	for (const s of tree.skills) {
		if (s.points <= 0) continue;
		taken += 1;
		for (const r of s.resources) sums.set(r.name, (sums.get(r.name) ?? 0) + r.value);
	}
	return { resources: [...sums].map(([name, value]) => ({ name, value })), taken, total: tree.skills.length };
}

/** A skill's resource values as a reader sees them: `Ember 1 · Frost 1`. */
export const valuesText = (resources) => resources.map((r) => `${r.name} ${r.value}`).join(' · ');

/** The totals line: `Ember 3 · Frost 1 · 4 of 18 skills taken`. */
export function totalsText(totals) {
	const count = `${totals.taken} of ${totals.total} ${totals.total === 1 ? 'skill' : 'skills'} taken`;
	return totals.resources.length > 0 ? `${valuesText(totals.resources)} · ${count}` : count;
}

/**
 * A line that could be a leaf directive (`::name`), after any indentation,
 * quote, or list markers. Container directives (`:::`) aren't.
 */
const LEAF_DIRECTIVE = /^(?:[ \t]*(?:>|[-*+][ \t]|\d{1,9}[.)][ \t]))*[ \t]*::(?!:)/;

/**
 * The leaf directives in a page body (with code already removed, so line
 * numbers still match): `{ hash, ok }` each. `hash` is set for a
 * well-formed tree directive; `ok` when it's also alone in its paragraph,
 * unindented, with a blank line (or the body's edge) on each side.
 */
export function leafDirectives(prose) {
	const lines = String(prose).split('\n');
	const found = [];
	lines.forEach((line, i) => {
		if (!LEAF_DIRECTIVE.test(line)) return;
		const hash = TREE_DIRECTIVE.exec(line)?.[1] ?? null;
		const blank = (n) => n < 0 || n >= lines.length || lines[n].trim() === '';
		found.push({ hash, ok: hash !== null && blank(i - 1) && blank(i + 1) });
	});
	return found;
}

/** The hashes of the trees a page body shows (well-formed directives only). */
export function treesIn(text) {
	return [...String(text).matchAll(/^::skill-tree\{tree="([0-9a-f]{32})"\}$/gm)].map((m) => m[1]);
}
