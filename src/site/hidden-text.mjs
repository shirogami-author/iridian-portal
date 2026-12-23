// The interface text of hidden records (docs/specs/hidden-records.md): what
// the search box answers, and what a sealed record says. All of it is here,
// and nowhere else, so it can move to the archive's voice in one piece
// (docs/specs/archive-voice.md).
//
// Used by the build and by the browser, so it imports nothing.

export const HIDDEN_TEXT = {
	/** Above the search results, when a word leads somewhere. */
	answer: 'Something answers.',
	follow: 'Follow it',
	/** A sealed record, and its prompt. */
	sealed: 'This record is sealed.',
	speak: 'Speak the word',
	breakSeal: 'Break the seal',
	/** The wrong word. */
	holds: 'The seal holds.',
	/** The word couldn't be tried: a file didn't load. */
	away: 'The record can’t be reached. Try again.',
};
