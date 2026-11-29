import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSlugger, githubSlug, headingText, parseWikilink } from '../../scripts/lib/wikilinks.mjs';

test('parses targets, headings, blocks, labels, and table pipes', () => {
	assert.deepEqual(parseWikilink('Note'), { target: 'Note', heading: null, label: null });
	assert.deepEqual(parseWikilink('Note|the label'), { target: 'Note', heading: null, label: 'the label' });
	assert.deepEqual(parseWikilink('Note\\|label'), { target: 'Note', heading: null, label: 'label' });
	assert.deepEqual(parseWikilink('Folder/Sub/Note.md#Part#Sub Part|x'), { target: 'Note', heading: 'Sub Part', label: 'x' });
	assert.deepEqual(parseWikilink('Note#^block1'), { target: 'Note', heading: null, label: null });
	assert.deepEqual(parseWikilink('Note^block1|x'), { target: 'Note', heading: null, label: 'x' });
	assert.deepEqual(parseWikilink('#Early Life'), { target: '', heading: 'Early Life', label: null });
	assert.deepEqual(parseWikilink('Note|'), { target: 'Note', heading: null, label: null });
});

test('slugs headings like github-slugger', () => {
	assert.equal(githubSlug('Early Life'), 'early-life');
	assert.equal(githubSlug("Smugglers' Tunnels"), 'smugglers-tunnels');
	assert.equal(githubSlug('Act 1.5: The Road'), 'act-15-the-road');
	assert.equal(githubSlug('Café  Nights'), 'café--nights');
	const slug = createSlugger();
	assert.deepEqual([slug('Notes'), slug('Notes'), slug('Notes')], ['notes', 'notes-1', 'notes-2']);
});

test('heading text drops links and formatting', () => {
	const display = (l) => l.label ?? l.target;
	assert.equal(headingText('With [[Hidden|a friend]] and **bold** `code`', display), 'With a friend and bold code');
	assert.equal(headingText('A [link](/x/) here', display), 'A link here');
});
