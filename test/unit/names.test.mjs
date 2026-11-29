import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadRegistry, normalizeName } from '../../scripts/lib/names.mjs';

test('normalizes case, a leading "The", apostrophes, diacritics, and plurals', () => {
	assert.equal(normalizeName('The Undercroft'), normalizeName('undercroft'));
	assert.equal(normalizeName('Kael’s Rest'), normalizeName("Kael's Rest"));
	assert.equal(normalizeName('Café Lumière'), normalizeName('cafe lumiere'));
	assert.equal(normalizeName('The Brass Lanterns'), normalizeName('brass lantern'));
	assert.equal(normalizeName('Silver Allies'), normalizeName('silver ally'));
	assert.equal(normalizeName('Glass Foxes'), normalizeName('Glass Fox'));
	assert.equal(normalizeName('  Many   spaces '), 'many space');
	assert.notEqual(normalizeName('Brass'), normalizeName('Bras'));
	assert.notEqual(normalizeName('Theodore'), normalizeName('odore'));
});

test('a registered short name does not register the full name', () => {
	const registry = loadRegistry({ names: [{ name: 'Orla', note: 'Orla Venn' }] });
	assert.ok(registry.has('orla'));
	assert.ok(!registry.has('Orla Venn'));
	assert.deepEqual([...registry.notesFor('Orla')], ['Orla Venn']);
});

test('structural titles are separate from names', () => {
	const registry = loadRegistry({ names: ['Harrowgate'], structural: ['Session 4'] });
	assert.ok(registry.has('the harrowgate'));
	assert.ok(registry.isStructural('session 4'));
	assert.ok(!registry.has('Session 4'));
});
