// Downloadable files (SPEC §5.6): PDFs and EPUBs that a published page
// links for readers to download, such as an in-world book.
//
// A file is published the way an image is (scripts/lib/images.mjs, which
// holds the shared index), with three differences:
//
// - **Held by default.** A file is published only when an
//   `file <name>: publish` ruling names it. The checks can read only part of
//   a file, so the DM's ruling is the gate.
// - **Copied as it is.** A file can't be re-encoded the way an image is, so
//   its metadata reaches the public. Instead, its readable text (below) goes
//   through the same hidden-name and real-name checks as the page that links
//   it (SPEC §5.9).
// - **A link, not an embed.** A page source links the file,
//   `[[Book.pdf|Download the PDF]]`; the compiler turns that into a site link
//   to `<base>/downloads/<hash>/<page slug>.<ext>`. The download is named
//   after the page, never after the vault file, and the hash folder means a
//   changed file gets a new URL.
//
// What the checks can read:
//
// - **EPUB:** every text entry (XHTML, HTML, XML, OPF, NCX, CSS, plain
//   text) in full, with attribute values, and every entry's name. Images
//   inside the book are not read.
// - **PDF:** the document information (title, author, subject, keywords,
//   creator, producer) and the XMP metadata, including where they sit in
//   compressed object streams. **Not the body text**: PDF text is stored as
//   font glyph codes, and reading it reliably needs a PDF library.
//
// Nothing here names campaign content. Codes and counts are safe to log;
// vault paths and file text are not.

import { inflateRawSync, inflateSync } from 'node:zlib';
import { BASE } from '../../src/lib/model.mjs';

/** Files the portal publishes for download, by extension (lowercase). */
export const FILE_EXTENSIONS = ['pdf', 'epub'];
/** The largest file published, in bytes (`files:too-large` above it). */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** Most bytes read out of one file's compressed parts, in total. */
const MAX_INFLATED = 64 * 1024 * 1024;

const extOf = (rel) => /\.([^./]+)$/.exec(rel)?.[1]?.toLowerCase() ?? '';
export const isDownloadFile = (rel) => FILE_EXTENSIONS.includes(extOf(rel));

/** An index asset for a file: `files/<32 hex>.<ext>`. */
export const FILE_ASSET = /^files\/[0-9a-f]{32}\.(?:pdf|epub)$/;
/** A published file's path under `assets/files/` (content) or `downloads/` (site). */
export const DOWNLOAD_FILE = /^[0-9a-f]{32}\/[a-z0-9]+(?:-[a-z0-9]+)*\.(?:pdf|epub)$/;
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A compiled download link's destination. */
export const DOWNLOAD_HREF = new RegExp(`^${escapeRegExp(BASE)}/downloads/([0-9a-f]{32})/([a-z0-9]+(?:-[a-z0-9]+)*)\\.(pdf|epub)$`);
const DOWNLOAD_LINK = new RegExp(`\\]\\(\\s*<?(${escapeRegExp(BASE)}/downloads/[^)\\s>]*)`, 'g');

/** The site URL of a file (`files/<hash>.<ext>`) linked from the page at `slug`. */
export function downloadHref(asset, slug) {
	const [, hash, ext] = /^files\/([0-9a-f]{32})\.(pdf|epub)$/.exec(asset);
	return `${BASE}/downloads/${hash}/${String(slug).split('/').at(-1)}.${ext}`;
}

/**
 * The download links in a compiled page's text: `{ href, asset, rel, name }`
 * for each well-formed one (`asset` is the index's `files/<hash>.<ext>`,
 * `rel` the path under `assets/files/`), and `{ href, asset: null }` for a
 * link into `downloads/` that isn't.
 */
export function downloadsIn(text) {
	return [...String(text).matchAll(DOWNLOAD_LINK)].map((m) => {
		const match = DOWNLOAD_HREF.exec(m[1]);
		if (!match) return { href: m[1], asset: null, rel: null, name: null };
		const [, hash, name, ext] = match;
		return { href: m[1], asset: `files/${hash}.${ext}`, rel: `${hash}/${name}.${ext}`, name };
	});
}

// ---------------------------------------------------------------------------
// Reading a file's text, for the name checks.

/** Decode the entities XML and HTML text commonly uses. */
function decodeEntities(text) {
	const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', mdash: '—', ndash: '–', hellip: '…' };
	return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (whole, dec, hex, name) => {
		const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : null;
		if (code !== null) return code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
		return named[name.toLowerCase()] ?? whole;
	});
}

/** Markup as text: tags become spaces, their attribute values kept. */
function markupText(markup) {
	const withAttrs = markup.replace(/<[^>]*>/g, (tag) => ` ${[...tag.matchAll(/=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => m[1] ?? m[2]).join(' ')} `);
	return decodeEntities(withAttrs).replace(/\s+/g, ' ');
}

/** Thrown for a file that isn't what its extension says, or can't be read safely. */
class UnreadableFile extends Error {}
const unreadable = (why) => {
	throw new UnreadableFile(why);
};

/** Inflate with a running cap, so a small file can't expand without limit. */
function inflater() {
	let total = 0;
	return (bytes, raw) => {
		const left = MAX_INFLATED - total;
		if (left <= 0) unreadable('inflated-too-large');
		let out;
		try {
			out = (raw ? inflateRawSync : inflateSync)(bytes, { maxOutputLength: left });
		} catch (err) {
			if (err?.code === 'ERR_BUFFER_TOO_LARGE' || /maxOutputLength|buffer.*too large/i.test(String(err?.message))) unreadable('inflated-too-large');
			return null;
		}
		total += out.length;
		return out;
	};
}

// EPUB: a zip whose first entry is an uncompressed `mimetype` file.

const TEXT_ENTRY = /\.(?:x?html?|xml|opf|ncx|css|txt|smil)$/i;

function zipEntries(buf) {
	// The end-of-central-directory record is within the last 64 KiB + 22 bytes.
	let eocd = -1;
	for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
		if (buf.readUInt32LE(i) === 0x06054b50) {
			eocd = i;
			break;
		}
	}
	if (eocd === -1) unreadable('zip-no-directory');
	const count = buf.readUInt16LE(eocd + 10);
	const dirSize = buf.readUInt32LE(eocd + 12);
	const dirOffset = buf.readUInt32LE(eocd + 16);
	if (count === 0xffff || dirOffset === 0xffffffff || dirOffset + dirSize > eocd) unreadable('zip-unsupported');
	const entries = [];
	let p = dirOffset;
	for (let n = 0; n < count; n += 1) {
		if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) unreadable('zip-bad-directory');
		const flags = buf.readUInt16LE(p + 8);
		const method = buf.readUInt16LE(p + 10);
		const compressed = buf.readUInt32LE(p + 20);
		const size = buf.readUInt32LE(p + 24);
		const nameLength = buf.readUInt16LE(p + 28);
		const extraLength = buf.readUInt16LE(p + 30);
		const commentLength = buf.readUInt16LE(p + 32);
		const offset = buf.readUInt32LE(p + 42);
		const name = buf.subarray(p + 46, p + 46 + nameLength).toString('utf8');
		if (flags & 0x1) unreadable('zip-encrypted');
		if (compressed === 0xffffffff || size === 0xffffffff || offset === 0xffffffff) unreadable('zip-unsupported');
		entries.push({ name, method, compressed, size, offset });
		p += 46 + nameLength + extraLength + commentLength;
	}
	return entries;
}

function zipEntryData(buf, entry, inflate) {
	const p = entry.offset;
	if (p + 30 > buf.length || buf.readUInt32LE(p) !== 0x04034b50) unreadable('zip-bad-entry');
	const start = p + 30 + buf.readUInt16LE(p + 26) + buf.readUInt16LE(p + 28);
	const data = buf.subarray(start, start + entry.compressed);
	if (data.length !== entry.compressed) unreadable('zip-bad-entry');
	if (entry.method === 0) return data;
	if (entry.method === 8) return inflate(data, true) ?? unreadable('zip-bad-entry');
	return unreadable('zip-unsupported');
}

function epubText(buf) {
	if (buf.length < 38 || buf.readUInt32LE(0) !== 0x04034b50) unreadable('not-epub');
	// The first entry must be `mimetype`, stored, holding the EPUB media type.
	const nameLength = buf.readUInt16LE(26);
	const first = buf.subarray(30, 30 + nameLength).toString('latin1');
	const body = buf.subarray(30 + nameLength + buf.readUInt16LE(28)).subarray(0, 20).toString('latin1');
	if (first !== 'mimetype' || buf.readUInt16LE(8) !== 0 || body !== 'application/epub+zip') unreadable('not-epub');
	const inflate = inflater();
	const parts = [];
	for (const entry of zipEntries(buf)) {
		parts.push(entry.name.replace(/[/._-]+/g, ' '));
		if (!TEXT_ENTRY.test(entry.name)) continue;
		parts.push(markupText(zipEntryData(buf, entry, inflate).toString('utf8')));
	}
	return parts.join('\n');
}

// PDF: the information dictionary and XMP, read from the raw file and from
// every Flate stream (object streams can hold the information dictionary).

const INFO_KEYS = /\/(?:Title|Author|Subject|Keywords|Creator|Producer)\s*(\(|<(?!<))/g;

/** Read a PDF literal string starting after its `(`; returns its bytes. */
function literalString(bin, start) {
	const out = [];
	let depth = 1;
	for (let i = start; i < bin.length && i < start + 65536; i += 1) {
		const c = bin[i];
		if (c === '\\') {
			const next = bin[i + 1] ?? '';
			const escapes = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' };
			if (escapes[next] !== undefined) {
				out.push(escapes[next].charCodeAt(0));
				i += 1;
			} else if (/[0-7]/.test(next)) {
				const oct = /^[0-7]{1,3}/.exec(bin.slice(i + 1, i + 4))[0];
				out.push(parseInt(oct, 8) & 0xff);
				i += oct.length;
			} else if (next === '\r' || next === '\n') {
				i += next === '\r' && bin[i + 2] === '\n' ? 2 : 1;
			} else i += 1;
			continue;
		}
		if (c === '(') depth += 1;
		if (c === ')' && (depth -= 1) === 0) break;
		out.push(c.charCodeAt(0) & 0xff);
	}
	return Buffer.from(out);
}

/** Read a PDF hex string starting after its `<`; returns its bytes. */
function hexString(bin, start) {
	const end = bin.indexOf('>', start);
	const hex = bin.slice(start, end === -1 ? start : end).replace(/[^0-9a-f]/gi, '');
	return Buffer.from(hex.length % 2 ? `${hex}0` : hex, 'hex');
}

/** A PDF text string's bytes as text: UTF-16BE with a BOM, UTF-8 with one, else Latin-1 (close to PDFDocEncoding). */
function pdfTextString(bytes) {
	if (bytes[0] === 0xfe && bytes[1] === 0xff) {
		const utf16 = Buffer.from(bytes.subarray(2, 2 + ((bytes.length - 2) & ~1)));
		return utf16.swap16().toString('utf16le');
	}
	if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return bytes.subarray(3).toString('utf8');
	return bytes.toString('latin1');
}

function pdfMetadata(bin) {
	const found = [];
	for (const m of bin.matchAll(INFO_KEYS)) {
		const start = m.index + m[0].length;
		found.push(pdfTextString(m[1] === '(' ? literalString(bin, start) : hexString(bin, start)));
	}
	for (const m of bin.matchAll(/<x:xmpmeta[\s\S]*?<\/x:xmpmeta>/g)) found.push(markupText(Buffer.from(m[0], 'latin1').toString('utf8')));
	return found;
}

function pdfText(buf) {
	if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') unreadable('not-pdf');
	const bin = buf.toString('latin1');
	const parts = pdfMetadata(bin);
	const inflate = inflater();
	// Every Flate stream: `<< … /FlateDecode … >> stream\r?\n … endstream`.
	for (const m of bin.matchAll(/stream\r?\n/g)) {
		const dictStart = bin.lastIndexOf('<<', m.index);
		if (dictStart === -1 || !/\/FlateDecode/.test(bin.slice(dictStart, m.index))) continue;
		const start = m.index + m[0].length;
		const end = bin.indexOf('endstream', start);
		if (end === -1) continue;
		const out = inflate(buf.subarray(start, end));
		if (out) parts.push(...pdfMetadata(out.toString('latin1')));
	}
	return parts.join('\n');
}

/**
 * The text of a downloadable file that the name checks can read (see the
 * header), or `null` if it isn't a well-formed file of its type.
 *
 * @param {Buffer} bytes
 * @param {string} ext  `pdf` or `epub`
 */
export function readableText(bytes, ext) {
	try {
		if (ext === 'epub') return epubText(bytes);
		if (ext === 'pdf') return pdfText(bytes);
		return null;
	} catch (err) {
		if (err instanceof UnreadableFile || err instanceof RangeError) return null;
		throw err;
	}
}

/** A Markdown link into the downloads, written by hand in a page source (`files:markdown`). */
export const DOWNLOAD_LINK_IN_SOURCE = new RegExp(`\\]\\(\\s*<?[^)\\s>]*\\/downloads\\/`, 'i');
