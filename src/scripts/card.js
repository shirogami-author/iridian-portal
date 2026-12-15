// The floating card shared by link previews (src/scripts/link-previews.js)
// and skill tree tooltips (src/scripts/skill-tree.js): one element appended
// to <body>, shown as a manual popover (or, where the Popover API is
// missing, a fixed element toggled with `hidden`), placed beside what it
// describes and kept inside the viewport. Its base look is the
// `portal-card` class in src/styles/portal.css; each script adds its own.
//
// Built with createElement only: callers fill it with textContent.

export const MARGIN = 16; // px between the card and the viewport's edges
export const GAP = 6; // px between the anchor and the card

export const supportsPopover = typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype;

export function el(tag, className) {
	const node = document.createElement(tag);
	if (className) node.className = className;
	return node;
}

/** A new, hidden card with these classes and id. The caller appends it. */
export function makeCard(className, id) {
	const card = el('div', className);
	card.id = id;
	if (supportsPopover) card.popover = 'manual';
	else card.hidden = true;
	return card;
}

/** The line box of the anchor to place against: the one the pointer is on, if any. */
export function anchorRect(anchor, point) {
	const rects = [...anchor.getClientRects()].filter((r) => r.width > 0 || r.height > 0);
	if (rects.length === 0) return anchor.getBoundingClientRect();
	if (!point) return rects[0];
	const distance = (r) => Math.max(r.top - point.y, 0, point.y - r.bottom) * 1000 + Math.max(r.left - point.x, 0, point.x - r.right);
	return rects.reduce((best, r) => (distance(r) < distance(best) ? r : best));
}

export const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));

/** The bottom of Starlight's fixed bars (the header, and on phones "On this page"): the top of what a reader can see. */
export function topBound() {
	let bound = 0;
	for (const bar of document.querySelectorAll('header.header, mobile-starlight-toc nav')) {
		const r = bar.getBoundingClientRect();
		if (r.height > 0 && r.top <= bound + 1 && r.bottom < document.documentElement.clientHeight / 2) bound = Math.max(bound, r.bottom);
	}
	return bound;
}

/** Below the anchor, flipped above when there isn't room, kept inside the viewport. */
export function place(card, anchor, point) {
	const r = anchorRect(anchor, point);
	const width = document.documentElement.clientWidth;
	const height = document.documentElement.clientHeight;
	// The CSS limit uses 100vw, which counts a classic scrollbar; this doesn't.
	card.style.maxWidth = `min(20rem, ${width - 2 * MARGIN}px)`;
	const { offsetWidth: w, offsetHeight: h } = card;
	const minTop = Math.max(MARGIN, topBound() + GAP);
	let top = r.bottom + GAP;
	if (top + h > height - MARGIN && r.top - GAP - h >= minTop) top = r.top - GAP - h;
	card.style.top = `${Math.round(clamp(top, minTop, height - MARGIN - h))}px`;
	card.style.left = `${Math.round(clamp(r.left, MARGIN, width - MARGIN - w))}px`;
}

export function showCard(card) {
	if (supportsPopover) {
		if (!card.matches(':popover-open')) card.showPopover();
	} else card.hidden = false;
}

export function hideCard(card) {
	if (supportsPopover) {
		if (card.matches(':popover-open')) card.hidePopover();
	} else card.hidden = true;
}
