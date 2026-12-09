// Collapsed asides (SPEC §5.2): a folded callout compiles to a collapsed
// directive, which renders as a native `details`. Everything is invented.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileSources } from '../../scripts/compile.mjs';
import { checkCompiledPage } from '../../src/lib/page-rules.mjs';
import { COLLAPSED_CLASS, collapseDirective } from '../../src/integrations/collapsible.mjs';
import { registryOf, source } from '../helpers.mjs';

test('the compiler marks a folded callout collapsed, and only a folded one', () => {
	const body = '> [!warning]- Before you read\n> Water damage.\n\n> [!note]+ Open\n> Shown.\n\n> [!tip] Plain\n> Shown too.';
	const { pages, failures } = compileSources({ sources: [{ note: 'Ledger', text: source({ title: 'Ledger', category: 'item' }, body) }], manifest: { Ledger: { status: 'published', slug: 'items/ledger' } }, registry: registryOf([]), today: '2026-12-09' });
	assert.deepEqual(failures, []);
	assert.match(pages[0].body, /^:::caution\[Before you read\]\{collapsed\}$/m);
	assert.match(pages[0].body, /^:::note\[Open\]$/m);
	assert.match(pages[0].body, /^:::tip\[Plain\]$/m);
	assert.deepEqual(checkCompiledPage('items/ledger.md', pages[0].text).issues, []);
});

test('a collapsed directive becomes a details with the aside classes; others are left to Starlight', () => {
	const label = { type: 'paragraph', data: { directiveLabel: true }, children: [{ type: 'text', value: 'Before you read' }] };
	const para = { type: 'paragraph', children: [{ type: 'text', value: 'Water damage.' }] };
	const out = collapseDirective({ type: 'containerDirective', name: 'caution', attributes: { collapsed: '' }, children: [label, para] });
	assert.equal(out.data.hName, 'details');
	assert.deepEqual(out.data.hProperties.className, ['starlight-aside', 'starlight-aside--caution', COLLAPSED_CLASS]);
	const [summary, content] = out.children;
	assert.equal(summary.data.hName, 'summary');
	assert.deepEqual(summary.children, label.children);
	assert.deepEqual(content.children, [para]);
	// No title: the variant's default.
	assert.deepEqual(collapseDirective({ type: 'containerDirective', name: 'note', attributes: { collapsed: '' }, children: [para] }).children[0].children, [{ type: 'text', value: 'Note' }]);
	assert.equal(collapseDirective({ type: 'containerDirective', name: 'caution', attributes: {}, children: [para] }), undefined);
	assert.equal(collapseDirective({ type: 'containerDirective', name: 'spoiler', attributes: { collapsed: '' }, children: [para] }), undefined);
});
