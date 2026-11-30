import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backstorySeed, hygieneMarkdown, hygieneScan } from '../../scripts/lib/hygiene.mjs';

const note = (title, kind, body) => ({ title, data: { kind }, body });

test('the hygiene scan flags uncited character sections, planning sections, and provenance lines', () => {
	const notes = [
		note('Session 03', 'session', '## Recap\n\nThings happened.\n'),
		note('Wren Ashdown', 'character', [
			'# Overview',
			'',
			'A cartographer ([[Session 03]]).',
			'',
			'# Backstory',
			'',
			'*From the player\'s written backstory.*',
			'',
			'Grew up by the sea.',
			'',
			'# Goals',
			'',
			'Find the map ([[Session 03]]).',
			'',
			'```',
			'# Not a heading',
			'```',
		].join('\n')),
		note('Harrowgate', 'location', '# Overview\n\nA port town.\n\n## Current Situation\n\nUnder siege.\n'),
		note('Home', 'index', '# Raw Notes\n\nx\n'),
	];
	const { items, backstory } = hygieneScan(notes);
	assert.deepEqual(items, [
		{ note: 'Harrowgate', section: 'Current Situation', reason: 'planning-section' },
		{ note: 'Wren Ashdown', section: 'Backstory', reason: 'provenance' },
		{ note: 'Wren Ashdown', section: 'Backstory', reason: 'uncited' },
		{ note: 'Wren Ashdown', section: 'Goals', reason: 'planning-section' },
	]);
	assert.deepEqual(backstory, [{ note: 'Wren Ashdown', section: 'Backstory' }]);
	assert.deepEqual(backstorySeed(backstory), ['- [[Wren Ashdown]]: backstory not revealed in play (sections: Backstory)']);
	assert.deepEqual(hygieneMarkdown(items, { limit: 1 }), ['- Harrowgate: Current Situation (reads as planning)', '- …and 1 more note(s).']);
});
