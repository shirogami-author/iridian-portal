// Where a built page's Markdown content is: the inner HTML of its one
// `.sl-markdown-content` element. The seal step cuts it out of a sealed
// record, and check-site makes sure nothing is left there
// (docs/specs/hidden-records.md), so both must agree on where it is.

const TAG = /<(\/?)([A-Za-z][^\s/>]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const isContentArea = (attrs) => /(?:^|\s)class\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(attrs)?.slice(1).some((v) => v?.split(/\s+/).includes('sl-markdown-content')) ?? false;

/**
 * The content area's inner HTML, as `{ start, end }` offsets into the page,
 * or null when the page doesn't have exactly one, or it never closes.
 */
export function contentArea(html) {
	let area = null;
	let start = -1;
	let depth = 0; // open <div>s from the content area's own, 0 outside it
	for (const match of html.matchAll(TAG)) {
		const [whole, close, name, attrs] = match;
		if (name.toLowerCase() !== 'div') continue;
		if (!close && isContentArea(attrs)) {
			if (area || depth > 0) return null;
			start = match.index + whole.length;
			depth = 1;
		} else if (depth > 0) {
			depth += close ? -1 : 1;
			if (depth === 0) area = { start, end: match.index };
		}
	}
	return depth === 0 ? area : null;
}
