// Link previews (docs/specs/link-previews.md): a small card with the target
// page's title, category badge, one-line description, and portrait, shown
// when a reader points at, focuses, or taps a link in a page's text.
//
// - Only links inside the compiled Markdown (`.sl-markdown-content`) that
//   point at another page in the preview index. Citation marks, the
//   References list, heading anchors, same-page anchors, downloads, and
//   links to the current page are left alone.
// - The index (/link-previews.json) is fetched on the first pointer, focus,
//   or touch on such a link. Until it arrives, or if it fails, links behave
//   as they always have.
// - The card is built with createElement and textContent only, never
//   innerHTML: the index holds content strings.
//
// Loaded from src/components/MarkdownContent.astro as a bundled module, so
// check-site's rule for scripts in <main> still holds. The card itself, and
// its placement, are shared with skill tree tooltips (src/scripts/card.js).

import { BASE, slugToHref } from '../lib/model.mjs';
import { el, hideCard, makeCard, place as placeCard, showCard, topBound } from './card.js';

const INDEX_URL = `${BASE}/link-previews.json`;
const TONES = new Set(['accent', 'green', 'red', 'gold', 'blue', 'purple', 'neutral']);
const OPEN_DELAY = 300; // ms of hover before a card opens
const CLOSE_DELAY = 200; // ms after the pointer leaves the link and the card
const TOUCH_WAIT = 1000; // ms a first tap waits for the index before navigating
// Unlikely as a heading slug, so the ids can't clash with the page's own.
const CARD_ID = 'portal-lp-card';

const content = document.querySelector('.sl-markdown-content');

let index = null; // Map of slug → entry, once loaded
let loading = null; // the fetch, started once
let card = null; // the card element, built on first use
let parts = null; // the card's parts, filled per link
let current = null; // the link whose card is open
let mode = null; // how the open card was opened: 'hover', 'focus', or 'touch'
let openTimer = 0;
let closeTimer = 0;
let refocused = null; // a link close() gave focus back to: its focus doesn't reopen the card
let pendingTap = null; // the tap waiting for the index, if any
let failed = false; // the fetch failed: links stay as they are
let lastPointer = { type: null, time: 0 }; // the last pointerdown anywhere
let lastKey = 0; // when a key was last pressed
let closedByTap = null; // a touch card the last tap closed: { link, time }
const TOUCH_CLICK = 1500; // ms within which a click follows its touch

/** Fetch the index once. Resolves to the Map, or null if it failed. */
function loadIndex() {
	loading ??= fetch(INDEX_URL, { credentials: 'same-origin' })
		.then((response) => (response.ok ? response.json() : null))
		.then((data) => {
			if (data && typeof data === 'object' && !Array.isArray(data)) index = new Map(Object.entries(data));
			else failed = true;
			return index;
		})
		.catch(() => {
			failed = true;
			return null;
		});
	return loading;
}

/**
 * The slug a link would preview, from its structure alone, or null when the
 * link is never previewed. Whether the index knows the slug is checked
 * separately, since the index may not have loaded yet.
 */
function candidateSlug(link) {
	if (!(link instanceof HTMLAnchorElement) || !content?.contains(link)) return null;
	if (link.closest('sup.portal-cite, .portal-references, .sl-anchor-link')) return null;
	if (link.hasAttribute('download')) return null;
	const href = link.getAttribute('href') ?? '';
	if (!href.startsWith(`${BASE}/`)) return null;
	let url;
	try {
		url = new URL(link.href);
	} catch {
		return null;
	}
	if (url.origin !== location.origin) return null;
	const page = (pathname) => pathname.replace(/\/+$/, '');
	if (page(url.pathname) === page(location.pathname)) return null;
	const rest = url.pathname.slice(BASE.length + 1);
	if (rest === 'downloads' || rest.startsWith('downloads/')) return null;
	let slug;
	try {
		slug = decodeURIComponent(page(rest));
	} catch {
		return null;
	}
	return slug || null;
}

/** The index entry for a link, if the index has loaded and knows it. */
const entryFor = (link) => {
	const slug = candidateSlug(link);
	const entry = slug && index?.get(slug);
	return entry && typeof entry.t === 'string' ? entry : null;
};

/** The link an event happened in, if it's a candidate. */
function linkFrom(target) {
	const link = target instanceof Element ? target.closest('a') : null;
	return link && candidateSlug(link) ? link : null;
}

function buildCard() {
	card = makeCard('portal-card portal-preview', CARD_ID);
	const portrait = el('img', 'portal-preview-portrait');
	portrait.alt = '';
	portrait.decoding = 'async';
	portrait.width = 48;
	portrait.height = 60;
	const body = el('div', 'portal-preview-body');
	const title = el('p', 'portal-preview-title');
	title.id = `${CARD_ID}-title`;
	const badge = el('span', 'portal-badge');
	badge.id = `${CARD_ID}-badge`;
	const description = el('p', 'portal-preview-description');
	description.id = `${CARD_ID}-description`;
	const open = el('a', 'portal-preview-open');
	open.textContent = 'Open page';
	body.append(title, badge, description, open);
	card.append(portrait, body);
	card.addEventListener('pointerenter', (event) => {
		if (event.pointerType !== 'touch') clearTimeout(closeTimer);
	});
	card.addEventListener('pointerleave', (event) => {
		if (event.pointerType !== 'touch' && mode === 'hover') scheduleClose();
	});
	// Close when focus moves on to something else (Tab, say). WebKit drops
	// focus to nothing when a link is tapped, as every iOS browser does when
	// "Open page" is tapped: closing then would pull the link from under the
	// tap. Taps elsewhere and Escape close the card anyway.
	card.addEventListener('focusout', (event) => {
		const to = event.relatedTarget;
		if (to && !card.contains(to) && to !== current) close();
	});
	document.body.append(card);
	parts = { portrait, title, badge, description, open };
}

function isOpen() {
	return current !== null;
}

/** Fill the card for one link's entry. */
function fill(link, entry, touch) {
	const { portrait, title, badge, description, open } = parts;
	// The page this card is for: a page's effect reaches its card by this
	// address (docs/specs/effects-that-spread.md).
	const slug = candidateSlug(link);
	if (slug) card.dataset.href = slugToHref(slug);
	else delete card.dataset.href;
	const thumb = typeof entry.p === 'string' && entry.p.startsWith(`${BASE}/_astro/`) ? entry.p : null;
	portrait.hidden = !thumb;
	if (thumb) portrait.src = thumb;
	else portrait.removeAttribute('src');
	title.textContent = entry.t;
	const hasBadge = typeof entry.c === 'string' && entry.c !== '';
	badge.hidden = !hasBadge;
	badge.textContent = hasBadge ? entry.c : '';
	badge.className = `portal-badge portal-badge--${TONES.has(entry.tone) ? entry.tone : 'neutral'}`;
	const hasDescription = typeof entry.d === 'string' && entry.d !== '';
	description.hidden = !hasDescription;
	description.textContent = hasDescription ? entry.d : '';
	open.hidden = !touch;
	if (touch) {
		open.href = link.href;
		open.setAttribute('aria-describedby', [title, hasBadge && badge, hasDescription && description].filter(Boolean).map((n) => n.id).join(' '));
	} else {
		open.removeAttribute('href');
		open.removeAttribute('aria-describedby');
	}
}

/** Below the link, flipped above when there isn't room, kept inside the viewport. */
const place = (link, point) => placeCard(card, link, point);
const show = () => showCard(card);
const hide = () => hideCard(card);

/** Open the card for a link, if the index knows it. */
function open(link, how, point) {
	const entry = entryFor(link);
	if (!entry) return false;
	clearTimeout(openTimer);
	clearTimeout(closeTimer);
	if (!card) buildCard();
	if (current && current !== link) current.removeAttribute('aria-describedby');
	current = link;
	mode = how;
	fill(link, entry, how === 'touch');
	show();
	place(link, point);
	if (how !== 'touch') link.setAttribute('aria-describedby', CARD_ID);
	return true;
}

/**
 * Close the card. Focus inside it goes back to its link when the reader
 * closed it from the keyboard (Escape); otherwise it's dropped, so a
 * focused link left behind can't reopen a card on its own.
 */
function close({ restoreFocus = false } = {}) {
	clearTimeout(openTimer);
	clearTimeout(closeTimer);
	if (!current) return;
	const link = current;
	const focusInCard = card.contains(document.activeElement);
	link.removeAttribute('aria-describedby');
	current = null;
	mode = null;
	hide();
	if (focusInCard && restoreFocus) {
		refocused = link;
		link.focus({ preventScroll: true });
		refocused = null;
	} else if (focusInCard) document.activeElement.blur();
}

function scheduleClose() {
	clearTimeout(closeTimer);
	closeTimer = setTimeout(close, CLOSE_DELAY);
}

if (content) {
	// Mouse and pen: open after a short hover; close a little after the
	// pointer leaves both the link and the card, so it can cross the gap.
	content.addEventListener('pointerover', (event) => {
		if (event.pointerType === 'touch') return;
		const link = linkFrom(event.target);
		if (!link || link.contains(event.relatedTarget)) return;
		loadIndex();
		// A keyboard-focused link keeps its card while the mouse wanders.
		if (mode === 'focus' && link !== current) return;
		if (link === current) {
			clearTimeout(closeTimer);
			return;
		}
		clearTimeout(openTimer);
		const point = { x: event.clientX, y: event.clientY };
		openTimer = setTimeout(() => {
			loadIndex().then(() => {
				if (link.matches(':hover')) open(link, 'hover', point);
			});
		}, OPEN_DELAY);
	});
	content.addEventListener('pointerout', (event) => {
		if (event.pointerType === 'touch') return;
		const link = linkFrom(event.target);
		if (!link || link.contains(event.relatedTarget)) return;
		clearTimeout(openTimer);
		if (link === current && mode === 'hover' && !card.contains(event.relatedTarget)) scheduleClose();
	});

	// Keyboard: open on focus that the browser shows (not a mouse click's).
	content.addEventListener('focusin', (event) => {
		const link = linkFrom(event.target);
		// Only keyboard focus: not focus a tap or a script left behind.
		if (!link || link === refocused || lastKey < lastPointer.time || !link.matches(':focus-visible')) return;
		loadIndex().then(() => {
			if (document.activeElement === link) open(link, 'focus');
		});
	});
	content.addEventListener('focusout', (event) => {
		const link = linkFrom(event.target);
		if (!link || link !== current || mode === 'hover') return;
		if (card?.contains(event.relatedTarget)) return;
		close();
	});

	// Touch: the first tap on a link previews it; a second tap on the same
	// link, or a tap on the card's link, navigates.
	content.addEventListener(
		'pointerdown',
		(event) => {
			if (event.pointerType === 'touch' && linkFrom(event.target)) loadIndex();
		},
		{ passive: true },
	);
	content.addEventListener('click', (event) => {
		const link = linkFrom(event.target);
		// A click is a tap when it says so, or when the last pointer down,
		// anywhere, was a touch. iOS (every iOS browser is WebKit) reports a
		// tap's click as `pointerType: "mouse"`, and it moves a tap that lands
		// just beside a link onto the link, so the touch itself may have hit
		// the text around it. A click from the keyboard has `detail` 0.
		const tapped = event.pointerType === 'touch' || (event.detail !== 0 && lastPointer.type === 'touch' && performance.now() - lastPointer.time < TOUCH_CLICK);
		if (!link || !tapped || failed || event.defaultPrevented || event.button !== 0) return;
		if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
		// A second tap navigates: on the open card's link, or on the link of a
		// card this same tap closed (its touch landed just beside the link).
		if (link === current && mode === 'touch') return;
		if (closedByTap?.link === link && performance.now() - closedByTap.time < TOUCH_CLICK) return;
		const point = { x: event.clientX, y: event.clientY };
		const preview = () => {
			if (!open(link, 'touch', point)) return false;
			parts.open.focus({ preventScroll: true });
			return true;
		};
		if (index) {
			if (entryFor(link)) {
				event.preventDefault();
				preview();
			}
			return;
		}
		// The index is still loading: wait a moment for it, then preview, or
		// navigate as the link would have. Only the latest tap counts.
		event.preventDefault();
		const tap = { link, scrollY: window.scrollY };
		pendingTap = tap;
		const go = () => {
			if (pendingTap !== tap) return;
			pendingTap = null;
			if (!preview()) location.assign(link.href);
		};
		loadIndex().then(go);
		setTimeout(go, TOUCH_WAIT);
	});
}

// Which kind of input came last, for telling taps and keyboard focus apart.
document.addEventListener(
	'pointerdown',
	(event) => {
		lastPointer = { type: event.pointerType, time: performance.now() };
		closedByTap = null;
	},
	{ capture: true, passive: true },
);
document.addEventListener(
	'keydown',
	() => {
		lastKey = performance.now();
	},
	{ capture: true },
);

// A tap or click elsewhere closes the card.
document.addEventListener(
	'pointerdown',
	(event) => {
		// A tap elsewhere also cancels a tap still waiting for the index.
		if (pendingTap && !pendingTap.link.contains(event.target)) pendingTap = null;
		if (!isOpen() || card.contains(event.target) || current.contains(event.target)) return;
		if (mode === 'touch' && event.pointerType === 'touch') closedByTap = { link: current, time: performance.now() };
		close();
	},
	{ passive: true },
);

document.addEventListener('keydown', (event) => {
	if (event.key === 'Escape' && isOpen()) close({ restoreFocus: true });
});

// Scrolling moves the link out from under the card. A card opened by focus
// follows its link (moving focus often scrolls the page); any other closes.
function onMove() {
	if (!isOpen()) return;
	if (mode !== 'focus') return close();
	// Close once the focused link has scrolled out of view, rather than pin
	// the card to the viewport's edge.
	const r = current.getBoundingClientRect();
	if (r.bottom < topBound() || r.top > document.documentElement.clientHeight) close();
	else place(current);
}
window.addEventListener(
	'scroll',
	() => {
		// A reader who scrolls on has given up on a tap still waiting for the
		// index. A resize (a toolbar, a rotation) isn't theirs, so it doesn't count.
		if (pendingTap && Math.abs(window.scrollY - pendingTap.scrollY) > 10) pendingTap = null;
		onMove();
	},
	{ passive: true, capture: true },
);
window.addEventListener('resize', onMove);
