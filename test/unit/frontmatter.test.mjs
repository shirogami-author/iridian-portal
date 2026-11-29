import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FrontmatterError, formatPage, parsePage } from '../../src/lib/frontmatter.mjs';

const parse = (fm) => parsePage(`---\n${fm}\n---\nbody\n`).data;
const rejects = (fm, code) =>
	assert.throws(
		() => parse(fm),
		(err) => err instanceof FrontmatterError && (code === undefined || err.code === code),
	);

test('reads the supported scalar forms', () => {
	assert.deepEqual(
		parse('title: "A \\"quoted\\" title"\nplain: Just words here\nsingle: \'It\'\'s\'\nn: 27\nd: 1.5\nok: true\nwhen: 2026-11-28'),
		{
			title: 'A "quoted" title',
			plain: 'Just words here',
			single: "It's",
			n: 27,
			d: 1.5,
			ok: true,
			when: new Date(Date.UTC(2026, 10, 28)),
		},
	);
});

test('reads flow and block lists', () => {
	assert.deepEqual(parse('aliases: ["One", Two, \'Three, four\']'), { aliases: ['One', 'Two', 'Three, four'] });
	assert.deepEqual(parse('aliases:\n  - One\n  - "Two"'), { aliases: ['One', 'Two'] });
	assert.deepEqual(parse('aliases: []'), { aliases: [] });
});

test('rejects anything outside the subset', () => {
	rejects('title: Colon: inside', 'frontmatter:ambiguous-value');
	rejects('title: trailing # comment', 'frontmatter:ambiguous-value');
	rejects('title: null', 'frontmatter:ambiguous-value');
	rejects('n: 0x1F', 'frontmatter:ambiguous-value');
	rejects('n: 1e3', 'frontmatter:ambiguous-value');
	rejects('title: *anchor', 'frontmatter:ambiguous-value');
	rejects('title: |\n  multi', 'frontmatter:unsupported-value');
	rejects('sidebar: {order: 1}', 'frontmatter:unsupported-value');
	rejects('sidebar:\n  order: 1', 'frontmatter:unsupported-value');
	rejects('title: "a"\ntitle: "b"', 'frontmatter:duplicate-key');
	rejects('# comment', 'frontmatter:comment');
	rejects('title: "unterminated', 'frontmatter:bad-string');
	rejects('aliases: ["a", ]', 'frontmatter:empty-value');
	rejects('aliases: [a, [b]]');
	rejects('when: 2026-02-30', 'frontmatter:bad-date');
	rejects('title:', 'frontmatter:empty-value');
});

test('requires fenced frontmatter', () => {
	assert.throws(() => parsePage('no frontmatter'), { code: 'frontmatter:missing' });
	assert.throws(() => parsePage('---\ntitle: x\n'), { code: 'frontmatter:unclosed' });
	assert.throws(() => parsePage('---\ntitle: x\n----\n'), { code: 'frontmatter:unclosed' });
});

test('round-trips what it writes', () => {
	const data = { title: 'A: tricky # title', aliases: ['x', 'y "z"'], session: 3, lastUpdated: new Date(Date.UTC(2026, 0, 2)) };
	const text = formatPage(data, 'Body.\n', ['title', 'aliases', 'session', 'lastUpdated']);
	assert.match(text, /^---\ntitle: "A: tricky # title"\n/);
	assert.match(text, /lastUpdated: 2026-01-02\n---\n\nBody\.\n$/);
	assert.deepEqual(parsePage(text), { data, body: 'Body.\n' });
});

test('normalizes line endings', () => {
	assert.deepEqual(parsePage('---\r\ntitle: "x"\r\n---\r\nbody\r\n'), { data: { title: 'x' }, body: 'body\n' });
});

test('keeps whitespace that YAML keeps', () => {
	assert.deepEqual(parse('title:  Name'), { title: ' Name' });
});
