// Shared helpers for the unit tests. Not a test file itself.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSources } from '../scripts/compile.mjs';
import { buildImageIndex, imageResolver } from '../scripts/lib/images.mjs';
import { loadRegistry } from '../scripts/lib/names.mjs';
import { parsePolicy } from '../scripts/lib/policy.mjs';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const fixtures = path.join(root, 'test', 'fixtures');
const json = async (...p) => JSON.parse(await readFile(path.join(fixtures, ...p), 'utf8'));

/** The fixture world's image index: its `images/` folder, with `policy.md`'s image rulings. */
export async function worldImages() {
	const dir = path.join(fixtures, 'world', 'images');
	const files = (await readdir(dir, { recursive: true, withFileTypes: true }))
		.filter((e) => e.isFile())
		.map((e) => ({ rel: path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/') }));
	const rulings = parsePolicy(await readFile(path.join(fixtures, 'world', 'policy.md'), 'utf8')).images;
	return buildImageIndex({ root: dir, files, rulings });
}

/** The invented fixture world, loaded. */
export async function loadWorld() {
	return {
		images: imageResolver(await worldImages()),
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

const fixtureVaultSource = path.join(fixtures, 'vault');
let fixtureVaultCopy;

/**
 * The invented fixture vault, copied to a temporary folder with a
 * `CLAUDE.md` and a `.claude/` skill added. Those two aren't committed:
 * Claude Code would load them when it works in this repo.
 */
export function fixtureVault() {
	fixtureVaultCopy ??= (async () => {
		const { cp, mkdir, mkdtemp, writeFile } = await import('node:fs/promises');
		const os = await import('node:os');
		const dir = path.join(await mkdtemp(path.join(os.tmpdir(), 'portal-fixture-vault-')), 'vault');
		await cp(fixtureVaultSource, dir, { recursive: true });
		await writeFile(path.join(dir, 'CLAUDE.md'), '# CLAUDE.md\n\nVault notes for an agent. Mentions Silas Grimmond and the Drowned Chapel.\n');
		await mkdir(path.join(dir, '.claude', 'skills', 'example'), { recursive: true });
		await writeFile(path.join(dir, '.claude', 'skills', 'example', 'SKILL.md'), '---\nname: example\n---\n\nMentions Silas Grimmond, who must never be read.\n');
		return dir;
	})();
	return fixtureVaultCopy;
}

/**
 * An in-memory vault, shaped like `readVault`'s result, from
 * `{ 'Folder/Note.md': text }`. Saves writing files for small cases.
 */
export async function fakeVault(filesByPath) {
	const { classify, mergeNoteRulings, parseNote, sha256, stringList } = await import('../scripts/lib/vault.mjs');
	const files = Object.keys(filesByPath).map((rel) => ({ rel, cls: classify(rel) }));
	const notes = files
		.filter((f) => !['dot', 'non-markdown', 'claude-md'].includes(f.cls))
		.map(({ rel, cls }) => {
			const text = filesByPath[rel];
			const { frontmatter, body } = parseNote(text);
			return {
				rel,
				title: rel.split('/').at(-1).slice(0, -3),
				cls,
				folder: rel.split('/').slice(0, -1).join('/'),
				text,
				frontmatter,
				body,
				aliases: stringList(frontmatter?.aliases),
				hash: sha256(text),
			};
		});
	const folders = [...new Set(files.flatMap((f) => f.rel.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'))))];
	mergeNoteRulings(notes);
	return { files, notes, folders };
}

/**
 * A fake `claude` executable (test/fake-claude.mjs behind a shell wrapper),
 * for running the generator without Claude. Steer it with the FAKE_CLAUDE
 * environment variable.
 */
export async function fakeClaudeBin() {
	const { chmod, mkdtemp, writeFile } = await import('node:fs/promises');
	const os = await import('node:os');
	const dir = await mkdtemp(path.join(os.tmpdir(), 'portal-fake-claude-'));
	const bin = path.join(dir, 'claude');
	await writeFile(bin, `#!/bin/sh\nexec "${process.execPath}" "${path.join(root, 'test', 'fake-claude.mjs')}" "$@"\n`);
	await chmod(bin, 0o755);
	return bin;
}
