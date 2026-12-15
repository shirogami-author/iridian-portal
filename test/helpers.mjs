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

/** The fixture world's image index: its `images/` folder, with `policy.md`'s image, file, and tree rulings. */
export async function worldImages() {
	const dir = path.join(fixtures, 'world', 'images');
	const files = (await readdir(dir, { recursive: true, withFileTypes: true }))
		.filter((e) => e.isFile())
		.map((e) => ({ rel: path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/') }));
	const policy = parsePolicy(await readFile(path.join(fixtures, 'world', 'policy.md'), 'utf8'));
	return buildImageIndex({ root: dir, files, rulings: policy.images, fileRulings: policy.files, treeRulings: policy.trees });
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

/**
 * A minimal EPUB: a zip whose first entry is the stored `mimetype`, then
 * `entries` (`{ name: text }`), deflated unless `store` is set.
 */
export async function makeEpub(entries, { store = false } = {}) {
	const { crc32, deflateRawSync } = await import('node:zlib');
	const files = [['mimetype', Buffer.from('application/epub+zip'), true], ...Object.entries(entries).map(([n, t]) => [n, Buffer.from(t), store])];
	const locals = [];
	const central = [];
	let offset = 0;
	for (const [name, data, stored] of files) {
		const body = stored ? data : deflateRawSync(data);
		const nameBuf = Buffer.from(name);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(stored ? 0 : 8, 8);
		local.writeUInt32LE(crc32(data), 14);
		local.writeUInt32LE(body.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(nameBuf.length, 26);
		const dir = Buffer.alloc(46);
		dir.writeUInt32LE(0x02014b50, 0);
		dir.writeUInt16LE(20, 4);
		dir.writeUInt16LE(20, 6);
		dir.writeUInt16LE(stored ? 0 : 8, 10);
		dir.writeUInt32LE(crc32(data), 16);
		dir.writeUInt32LE(body.length, 20);
		dir.writeUInt32LE(data.length, 24);
		dir.writeUInt16LE(nameBuf.length, 28);
		dir.writeUInt32LE(offset, 42);
		locals.push(local, nameBuf, body);
		central.push(dir, nameBuf);
		offset += 30 + nameBuf.length + body.length;
	}
	const dirBuf = Buffer.concat(central);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(files.length, 8);
	end.writeUInt16LE(files.length, 10);
	end.writeUInt32LE(dirBuf.length, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...locals, dirBuf, end]);
}

/**
 * A minimal PDF-shaped file: a header, an information dictionary from
 * `info` (`{ Title: '…' }`, as literal strings), and, if `streamInfo` is
 * given, a second dictionary inside a Flate stream (as an object stream
 * would hold it).
 */
export async function makePdf(info, { streamInfo = null, xmp = '' } = {}) {
	const { deflateSync } = await import('node:zlib');
	const dict = (o) => `<< ${Object.entries(o).map(([k, v]) => `/${k} (${v})`).join(' ')} >>`;
	const parts = [Buffer.from(`%PDF-1.7\n1 0 obj\n${dict(info)}\nendobj\n`)];
	if (streamInfo) {
		const body = deflateSync(Buffer.from(dict(streamInfo)));
		parts.push(Buffer.from(`2 0 obj\n<< /Type /ObjStm /Filter /FlateDecode /Length ${body.length} >>\nstream\n`), body, Buffer.from('\nendstream\nendobj\n'));
	}
	if (xmp) parts.push(Buffer.from(`3 0 obj\n<< /Type /Metadata >>\nstream\n<x:xmpmeta xmlns:x="adobe:ns:meta/">${xmp}</x:xmpmeta>\nendstream\nendobj\n`));
	parts.push(Buffer.from('%%EOF\n'));
	return Buffer.concat(parts);
}
