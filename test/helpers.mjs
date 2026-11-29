// Shared helpers for the unit tests. Not a test file itself.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSources } from '../scripts/compile.mjs';
import { loadRegistry } from '../scripts/lib/names.mjs';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const fixtures = path.join(root, 'test', 'fixtures');
const json = async (...p) => JSON.parse(await readFile(path.join(fixtures, ...p), 'utf8'));

/** The invented fixture world, loaded. */
export async function loadWorld() {
	return {
		sources: await readSources(path.join(fixtures, 'world', 'sources')),
		manifest: await json('world', 'manifest.json'),
		registry: loadRegistry(await json('world', 'registry.json')),
		vaultNames: await json('world', 'vault-names.json'),
		vaultFolders: await json('world', 'vault-folders.json'),
		hiddenNames: (await json('world', 'hidden-names.json')).names,
	};
}

/** The failing fixtures: `[{ note, text, entry, expect }]`. */
export async function loadBad() {
	const manifest = await json('bad', 'manifest.json');
	const sources = await readSources(path.join(fixtures, 'bad', 'sources'));
	return sources.map(({ note, text }) => ({ note, text, entry: manifest[note], expect: manifest[note].expect }));
}

/** A minimal registry for small tests. */
export const registryOf = (names, structural = []) => loadRegistry({ names, structural });

/** Build a source page from frontmatter fields and a body. */
export function source(fields, body) {
	const lines = Object.entries(fields).map(([k, v]) => `${k}: ${JSON.stringify(v)}`);
	return `---\n${lines.join('\n')}\n---\n\n${body}\n`;
}
