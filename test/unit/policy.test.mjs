import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePolicy, policyForGenerator } from '../../scripts/lib/policy.mjs';

const POLICY = `---
tags:
  - dm_notes
---

# Portal Policy

Free text that is dropped.

## Global rules

- common: The public lore of the coast is common knowledge.
- real-names: Casey Invented, Morgan Madeup; Alex Placeholder
- REAL-NAMES:   Dana Fictional

## Rulings

- [[Orla Venn]]: known name
- [[Orla Venn|Captain Venn]]: known
* [[The Brass Lantern]]: Known Name.
- [[Drowned Chapel]]: exclude
- [[Orla Venn#Backstory]]: known name
- Orla Venn: known name
  - [[Nested Note]]: known name
-[[No Space]]: known name

\`\`\`
- [[In A Fence]]: known name
\`\`\`

> - [[In A Quote]]: known name
> - real-names: Quoted Name

## Sweep allowlist

- sweep-allow: Lantern
- sweep-allow:   Grey  Fleet
`;

test('parses known, real-names, and sweep-allow lines, and nothing else', () => {
	const policy = parsePolicy(POLICY);
	assert.deepEqual(policy.known, [
		{ name: 'Orla Venn', target: 'Orla Venn' },
		{ name: 'Captain Venn', target: 'Orla Venn' },
		{ name: 'The Brass Lantern', target: 'The Brass Lantern' },
	]);
	assert.deepEqual(policy.realNames, ['Casey Invented', 'Morgan Madeup', 'Alex Placeholder', 'Dana Fictional']);
	assert.deepEqual(policy.sweepAllow, ['Lantern', 'Grey  Fleet']);
	// common, exclude, a heading link, and a link-less ruling are counted, not read.
	assert.deepEqual(policy.counts, { known: 3, 'real-names': 2, 'sweep-allow': 2, other: 4 });
});

test('the generator copy keeps ruling lines and drops real names', () => {
	const text = policyForGenerator(parsePolicy(POLICY));
	assert.equal(
		text,
		[
			'# Portal Policy',
			'',
			'- [[Orla Venn]]: known name',
			'- [[Orla Venn|Captain Venn]]: known',
			'* [[The Brass Lantern]]: Known Name.',
			'- sweep-allow: Lantern',
			'- sweep-allow:   Grey  Fleet',
			'',
		].join('\n'),
	);
	assert.doesNotMatch(text, /Casey|Morgan|Alex|Dana|Free text|exclude|common/);
	assert.equal(policyForGenerator(parsePolicy('# Empty\n')), '# Portal Policy\n\n');
});
