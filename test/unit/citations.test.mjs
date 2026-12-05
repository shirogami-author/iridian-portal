// Session citations as reference marks (src/integrations/citations.mjs).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noteId, planCitations, refId, REFERENCES_HEADING } from '../../src/integrations/citations.mjs';

const BASE = '/iridian-portal';
const text = (value) => ({ type: 'text', value });
const session = (n, folder = 'act-1') => ({ type: 'link', url: `${BASE}/sessions/${folder}/session-${n}/`, title: null, children: [text(`Session ${n}`)] });
const paragraph = (...children) => ({ type: 'paragraph', children });
const root = (...children) => ({ type: 'root', children });

/** Render inline mdast as a compact string: marks as ^n, links as {label}. */
function flat(nodes) {
	return nodes
		.map((n) => {
			if (n.type === 'text') return n.value;
			if (n.data?.hName === 'sup') return `^${n.children[0].children[0].value.slice(1, -1)}`;
			if (n.type === 'link') return `{${flat(n.children)}}`;
			return flat(n.children ?? []);
		})
		.join('');
}

/** Apply a plan to a copy of the tree, as the processor would. */
function apply(tree) {
	const { edits, references } = planCitations(tree);
	for (const { parent, children } of edits) parent.children = children;
	tree.children.push(...references);
	return { tree, edits, references };
}

test('a citation becomes a mark, with no space before it', () => {
	const p = paragraph(text('Held the door ('), session(56), text(').'));
	apply(root(p));
	assert.equal(flat(p.children), 'Held the door^1.');
	const sup = p.children[1];
	assert.equal(sup.data.hProperties.id, refId(1, 1));
	assert.deepEqual(sup.data.hProperties.className, ['portal-cite']);
	assert.equal(sup.children[0].url, `#${noteId(1)}`);
	assert.equal(sup.children[0].title, 'Session 56');
});

test('the same session reuses its number; references list each use', () => {
	const a = paragraph(text('One ('), session(1), text('), two ('), session(2), text(').'));
	const b = paragraph(text('Again ('), session(1), text(').'));
	const { references } = apply(root(a, b));
	assert.equal(flat(a.children), 'One^1, two^2.');
	assert.equal(flat(b.children), 'Again^1.');
	assert.equal(b.children[1].data.hProperties.id, refId(1, 2));
	const [heading, list] = references;
	assert.equal(heading.depth, 2);
	assert.equal(flat(heading.children), REFERENCES_HEADING);
	assert.equal(list.ordered, true);
	assert.deepEqual(
		list.children.map((li) => [li.data.hProperties.id, flat(li.children[0].children)]),
		[
			[noteId(1), '↑ {a} {b} {Session 1}'],
			[noteId(2), '{↑} {Session 2}'],
		],
	);
	// Back links go to each use; the source links keep their URL.
	const back = list.children[0].children[0].children[0].children.filter((n) => n.type === 'link');
	assert.deepEqual(back.map((l) => l.url), [`#${refId(1, 1)}`, `#${refId(1, 2)}`]);
	assert.equal(list.children[0].children[0].children.at(-1).url, session(1).url);
});

test('a list of sessions gives a mark each; a range gives one', () => {
	const list = paragraph(text('Both ('), session(1), text(', '), session(2), text(' and '), session(3), text(').'));
	const range = paragraph(text('All ('), session(4), text(' – '), session(7, 'act-2'), text(').'));
	const { references } = apply(root(list, range));
	assert.equal(flat(list.children), 'Both^1^2^3.');
	assert.equal(flat(range.children), 'All^4.');
	assert.equal(range.children[1].children[0].title, 'Session 4 – Session 7');
	assert.equal(flat(references[1].children[3].children[0].children), '{↑} {Session 4} – {Session 7}');
});

test('a citation closing into another opens both', () => {
	const p = paragraph(text('A ('), session(1), text('), then B ('), session(2), text(')'));
	apply(root(p));
	assert.equal(flat(p.children), 'A^1, then B^2');
});

test('marks number in document order, nested inline nodes included', () => {
	const em = { type: 'emphasis', children: [text('at sea ('), session(5), text(')')] };
	const p = paragraph(text('Met '), em, text(' first ('), session(6), text(').'));
	apply(root(p));
	assert.equal(flat(em.children), 'at sea^1');
	assert.equal(flat(p.children), 'Met at sea^1 first^2.');
});

test('anything that is not purely a session citation is left alone', () => {
	const cases = [
		paragraph(text('See ('), session(1), text(', recap).')),
		paragraph(text('Not ('), { type: 'link', url: `${BASE}/history/the-siege/`, title: null, children: [text('The Siege')] }, text(').')),
		paragraph(text('Index ('), { type: 'link', url: `${BASE}/sessions/main/`, title: null, children: [text('All sessions')] }, text(').')),
		paragraph(text('Off-site ('), { type: 'link', url: '/elsewhere/sessions/a/b/', title: null, children: [text('S')] }, text(').')),
		paragraph(text('Prose: (see '), session(1), text(').')),
		paragraph(text('Open ('), session(1)),
		paragraph(text('Chain ('), session(1), text(' – '), session(2), text(' – '), session(3), text(').')),
	];
	const before = cases.map((p) => flat(p.children));
	const { edits, references } = apply(root(...cases));
	assert.equal(edits.length, 0);
	assert.equal(references.length, 0);
	assert.deepEqual(cases.map((p) => flat(p.children)), before);
});

test('headings and links are never rewritten', () => {
	const heading = { type: 'heading', depth: 2, children: [text('Arrival ('), session(1), text(')')] };
	const { edits, references } = apply(root(heading));
	assert.equal(edits.length, 0);
	assert.equal(references.length, 0);
	assert.equal(flat(heading.children), 'Arrival ({Session 1})');
});
