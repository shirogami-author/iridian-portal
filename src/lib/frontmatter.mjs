// A strict reader and writer for the small YAML subset that page sources and
// compiled pages use for frontmatter (SPEC §5.1).
//
// Supported: `key: value` lines, where the value is a double-quoted (JSON)
// string, a single-quoted string, a plain one-line string, an integer, a
// decimal, a date (YYYY-MM-DD), a boolean, or a list (flow `[a, b]` or block
// `- a` lines). Nested maps, multi-line strings, anchors, tags, comments, and
// plain values that YAML could read another way are rejected rather than
// guessed at: the guard and the checks must see exactly what Astro will see.
//
// The writer emits only JSON-quoted strings, so its output is unambiguous
// YAML.

/** A frontmatter problem. `code` is safe to log; `detail` may hold content. */
export class FrontmatterError extends Error {
	constructor(code, detail = '') {
		super(detail ? `${code}: ${detail}` : code);
		this.code = code;
		this.detail = detail;
	}
}

/** Trim spaces and tabs only: YAML keeps other whitespace, such as NBSP. */
const trimYaml = (s) => s.replace(/^[ \t]+|[ \t]+$/g, '');

const KEY = /^([A-Za-z][A-Za-z0-9_]*):(?:[ \t]+(.*))?$/;
const BLOCK_ITEM = /^[ \t]+-[ \t]+(.*)$/;
const INT = /^-?(?:0|[1-9]\d*)$/;
const DECIMAL = /^-?(?:0|[1-9]\d*)\.\d+$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const BOOLEAN = /^(?:true|True|TRUE|false|False|FALSE)$/;
// Plain values YAML would read as something other than a string.
const AMBIGUOUS = /^(?:null|Null|NULL|~|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN)|[-+]?(?:\d|\.\d).*|<<)$/;
// Characters a plain value may not start with (YAML indicators).
const INDICATOR_START = /^[-?:,[\]{}#&*!|>'"%@`]/;

/** Split a page into frontmatter text and body. */
export function splitFrontmatter(text) {
	const normalized = String(text).replace(/\r\n?/g, '\n');
	if (!normalized.startsWith('---\n')) throw new FrontmatterError('frontmatter:missing');
	const end = normalized.indexOf('\n---', 3);
	if (end === -1) throw new FrontmatterError('frontmatter:unclosed');
	const after = normalized.slice(end + 4);
	if (after !== '' && !after.startsWith('\n')) throw new FrontmatterError('frontmatter:unclosed');
	return { frontmatter: normalized.slice(4, end + 1), body: after.replace(/^\n+/, '') };
}

function parseScalar(raw, { inFlow = false } = {}) {
	const value = trimYaml(raw);
	if (value === '') throw new FrontmatterError('frontmatter:empty-value');
	if (value.startsWith('"')) {
		try {
			const parsed = JSON.parse(value);
			if (typeof parsed !== 'string') throw new Error();
			return parsed;
		} catch {
			throw new FrontmatterError('frontmatter:bad-string', value);
		}
	}
	if (value.startsWith("'")) {
		if (!/^'(?:[^']|'')*'$/.test(value)) throw new FrontmatterError('frontmatter:bad-string', value);
		return value.slice(1, -1).replace(/''/g, "'");
	}
	if (BOOLEAN.test(value)) return value.toLowerCase() === 'true';
	if (INT.test(value)) return Number(value);
	if (DECIMAL.test(value)) return Number(value);
	const date = DATE.exec(value);
	if (date) {
		const d = new Date(Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3])));
		if (d.toISOString().slice(0, 10) !== value) throw new FrontmatterError('frontmatter:bad-date', value);
		return d;
	}
	if (AMBIGUOUS.test(value)) throw new FrontmatterError('frontmatter:ambiguous-value', value);
	if (INDICATOR_START.test(value)) throw new FrontmatterError('frontmatter:ambiguous-value', value);
	if (/:(\s|$)|\s#/.test(value)) throw new FrontmatterError('frontmatter:ambiguous-value', value);
	if (inFlow && /[,[\]{}]/.test(value)) throw new FrontmatterError('frontmatter:ambiguous-value', value);
	return value;
}

function parseFlowList(raw) {
	const inner = trimYaml(raw).slice(1, -1);
	const items = [];
	let i = 0;
	const skipSpace = () => {
		while (i < inner.length && /[ \t]/.test(inner[i])) i += 1;
	};
	skipSpace();
	if (i === inner.length) return items;
	while (i <= inner.length) {
		skipSpace();
		let start = i;
		if (inner[i] === '"') {
			i += 1;
			while (i < inner.length && inner[i] !== '"') i += inner[i] === '\\' ? 2 : 1;
			i += 1;
		} else if (inner[i] === "'") {
			i += 1;
			for (;;) {
				if (i >= inner.length) {
					i = inner.length + 1;
					break;
				}
				if (inner[i] === "'") {
					if (inner[i + 1] === "'") i += 2;
					else {
						i += 1;
						break;
					}
				} else i += 1;
			}
		} else {
			while (i < inner.length && inner[i] !== ',') i += 1;
		}
		if (i > inner.length) throw new FrontmatterError('frontmatter:bad-list', raw);
		items.push(parseScalar(inner.slice(start, i), { inFlow: true }));
		skipSpace();
		if (i === inner.length) break;
		if (inner[i] !== ',') throw new FrontmatterError('frontmatter:bad-list', raw);
		i += 1;
	}
	return items;
}

/**
 * Parse frontmatter text (without the `---` fences) into a plain object.
 * Throws FrontmatterError on anything outside the subset.
 */
export function parseFrontmatterText(text) {
	const data = Object.create(null);
	const lines = text.split('\n');
	for (let n = 0; n < lines.length; n += 1) {
		const line = lines[n];
		if (trimYaml(line) === '') continue;
		if (/^\s/.test(line)) throw new FrontmatterError('frontmatter:unexpected-indent');
		if (line.startsWith('#')) throw new FrontmatterError('frontmatter:comment');
		const match = KEY.exec(line);
		if (!match) throw new FrontmatterError('frontmatter:bad-line');
		const [, key, rawValue = ''] = match;
		if (key in data) throw new FrontmatterError('frontmatter:duplicate-key', key);
		const value = trimYaml(rawValue);
		if (value === '') {
			const items = [];
			while (n + 1 < lines.length && BLOCK_ITEM.test(lines[n + 1])) {
				n += 1;
				items.push(parseScalar(BLOCK_ITEM.exec(lines[n])[1]));
			}
			if (items.length === 0 && /^\s/.test(lines[n + 1] ?? '')) throw new FrontmatterError('frontmatter:unsupported-value', key);
			if (items.length === 0) throw new FrontmatterError('frontmatter:empty-value', key);
			data[key] = items;
		} else if (value.startsWith('[')) {
			if (!value.endsWith(']')) throw new FrontmatterError('frontmatter:bad-list', value);
			data[key] = parseFlowList(value);
		} else if (value.startsWith('{') || value === '|' || value === '>' || /^[|>][-+0-9]*$/.test(value)) {
			throw new FrontmatterError('frontmatter:unsupported-value', key);
		} else {
			data[key] = parseScalar(value);
		}
	}
	return { ...data };
}

/** Parse a whole page: `{ data, body }`. Throws FrontmatterError. */
export function parsePage(text) {
	const { frontmatter, body } = splitFrontmatter(text);
	return { data: parseFrontmatterText(frontmatter), body };
}

function formatValue(value) {
	if (typeof value === 'string') return JSON.stringify(value);
	if (typeof value === 'number' && Number.isFinite(value)) return String(value);
	if (typeof value === 'boolean') return String(value);
	if (value instanceof Date) return value.toISOString().slice(0, 10);
	if (Array.isArray(value)) return `[${value.map(formatValue).join(', ')}]`;
	throw new FrontmatterError('frontmatter:unwritable-value');
}

/** Write a page: frontmatter in the order of `keys`, then the body. */
export function formatPage(data, body, keys = Object.keys(data)) {
	const lines = ['---'];
	for (const key of keys) {
		if (data[key] === undefined) continue;
		lines.push(`${key}: ${formatValue(data[key])}`);
	}
	lines.push('---', '', '');
	const text = `${lines.join('\n')}${body.replace(/^\n+/, '')}`;
	return text.endsWith('\n') ? text : `${text}\n`;
}
