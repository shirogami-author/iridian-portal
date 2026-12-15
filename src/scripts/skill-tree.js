// Skill tree tooltips (docs/specs/skill-trees.md): a card with a skill's
// name, resource values, and description, shown when a reader points at,
// focuses, or taps a skill in a tree drawn by src/integrations/skill-trees.mjs.
//
// - The card's text comes from the tree's own list (`.portal-tree__list`),
//   which the page already has: the skill's `data-skill` names its item.
//   Built with createElement and textContent only, never innerHTML.
// - Mouse: opens after a short hover; closes a little after the pointer
//   leaves both the skill and the card. Keyboard: opens on visible focus,
//   closes on blur or Escape. Touch: a tap opens it, a tap on another skill
//   moves it, and a tap elsewhere, a scroll (of the page or the tree's
//   frame), or Escape closes it. Nothing navigates.
// - The card and its placement are shared with link previews
//   (src/scripts/card.js).
//
// Loaded only on pages with a tree, from src/components/MarkdownContent.astro,
// as a bundled module. Without JavaScript, the list still has everything.

import { el, hideCard, makeCard, place, showCard, topBound } from './card.js';

const OPEN_DELAY = 300; // ms of hover before a card opens
const CLOSE_DELAY = 200; // ms after the pointer leaves the skill and the card
const TOUCH_CLICK = 1500; // ms within which a click follows its touch
const CARD_ID = 'portal-tree-card';

const content = document.querySelector('.sl-markdown-content');

let card = null; // built on first use
let current = null; // the skill whose card is open
let mode = null; // how it was opened: 'hover', 'focus', or 'touch'
let openTimer = 0;
let closeTimer = 0;
let lastPointer = { type: null, time: 0 }; // the last pointerdown anywhere
let lastKey = 0; // when a key was last pressed

/** The skill an event happened in, if any. */
function skillFrom(target) {
	const skill = target instanceof Element ? target.closest('.portal-tree__skill') : null;
	return skill && content?.contains(skill) ? skill : null;
}

/** A skill's item in its tree's list. */
function itemFor(skill) {
	const id = skill.getAttribute('data-skill');
	const item = id ? document.getElementById(id) : null;
	return item?.matches('.portal-tree__list li') && skill.closest('.portal-tree')?.contains(item) ? item : null;
}

function buildCard() {
	card = makeCard('portal-card portal-tree-card', CARD_ID);
	card.setAttribute('role', 'tooltip');
	card.addEventListener('pointerenter', (event) => {
		if (event.pointerType !== 'touch') clearTimeout(closeTimer);
	});
	card.addEventListener('pointerleave', (event) => {
		if (event.pointerType !== 'touch' && mode === 'hover') scheduleClose();
	});
	document.body.append(card);
}

/** Fill the card from a list item: the name, the values, and the paragraphs. */
function fill(item) {
	const parts = [];
	const title = el('p', 'portal-tree-card__title');
	title.textContent = item.querySelector(':scope > strong')?.textContent ?? '';
	parts.push(title);
	const values = item.querySelector(':scope > .portal-tree__values');
	if (values) {
		const line = el('p', 'portal-tree-card__values');
		line.textContent = values.textContent;
		parts.push(line);
	}
	for (const p of item.querySelectorAll(':scope > p')) {
		const para = el('p', 'portal-tree-card__text');
		para.textContent = p.textContent;
		parts.push(para);
	}
	card.replaceChildren(...parts);
	card.scrollTop = 0;
}

function open(skill, how, point) {
	const item = itemFor(skill);
	if (!item) return false;
	clearTimeout(openTimer);
	clearTimeout(closeTimer);
	if (!card) buildCard();
	if (current && current !== skill) current.removeAttribute('aria-describedby');
	current = skill;
	mode = how;
	fill(item);
	showCard(card);
	place(card, skill, point);
	skill.setAttribute('aria-describedby', CARD_ID);
	return true;
}

function close() {
	clearTimeout(openTimer);
	clearTimeout(closeTimer);
	if (!current) return;
	current.removeAttribute('aria-describedby');
	current = null;
	mode = null;
	hideCard(card);
}

function scheduleClose() {
	clearTimeout(closeTimer);
	closeTimer = setTimeout(close, CLOSE_DELAY);
}

if (content) {
	// Mouse and pen: open after a short hover; close a little after the
	// pointer leaves both the skill and the card, so it can cross the gap.
	content.addEventListener('pointerover', (event) => {
		if (event.pointerType === 'touch') return;
		const skill = skillFrom(event.target);
		if (!skill || skill.contains(event.relatedTarget)) return;
		// A keyboard-focused skill keeps its card while the mouse wanders.
		if (mode === 'focus' && skill !== current) return;
		if (skill === current) {
			clearTimeout(closeTimer);
			return;
		}
		clearTimeout(openTimer);
		const point = { x: event.clientX, y: event.clientY };
		openTimer = setTimeout(() => {
			if (skill.matches(':hover')) open(skill, 'hover', point);
		}, OPEN_DELAY);
	});
	content.addEventListener('pointerout', (event) => {
		if (event.pointerType === 'touch') return;
		const skill = skillFrom(event.target);
		if (!skill || skill.contains(event.relatedTarget)) return;
		clearTimeout(openTimer);
		if (skill === current && mode === 'hover' && !card.contains(event.relatedTarget)) scheduleClose();
	});

	// Keyboard: open on focus the browser shows, after a key press (not focus
	// a tap or a script left behind).
	content.addEventListener('focusin', (event) => {
		const skill = skillFrom(event.target);
		if (!skill || lastKey < lastPointer.time || !skill.matches(':focus-visible')) return;
		open(skill, 'focus');
	});
	content.addEventListener('focusout', (event) => {
		const skill = skillFrom(event.target);
		if (skill && skill === current && mode === 'focus') close();
	});

	// Touch: a tap opens a skill's card, or moves it from another skill. A
	// click is a tap when it says so, or when the last pointer down was a
	// touch: iOS (every iOS browser is WebKit) reports a tap's click as
	// `pointerType: "mouse"`. A mouse click opens the card at once.
	content.addEventListener('click', (event) => {
		const skill = skillFrom(event.target);
		if (!skill) return;
		const tapped = event.pointerType === 'touch' || (event.detail !== 0 && lastPointer.type === 'touch' && performance.now() - lastPointer.time < TOUCH_CLICK);
		if (skill === current && (mode === 'touch' || !tapped)) return;
		open(skill, tapped ? 'touch' : 'hover', { x: event.clientX, y: event.clientY });
	});
}

// Which kind of input came last, for telling taps and keyboard focus apart.
document.addEventListener(
	'pointerdown',
	(event) => {
		lastPointer = { type: event.pointerType, time: performance.now() };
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
		if (!current || card.contains(event.target) || current.contains(event.target)) return;
		close();
	},
	{ passive: true },
);

document.addEventListener('keydown', (event) => {
	if (event.key === 'Escape' && current) close();
});

// Scrolling, of the page or the tree's frame, moves the skill out from under
// the card. A card opened by focus follows its skill (moving focus often
// scrolls); any other closes. Scrolling inside the card itself is reading.
window.addEventListener(
	'scroll',
	(event) => {
		if (!current || card.contains(event.target)) return;
		if (mode !== 'focus') return close();
		const r = current.getBoundingClientRect();
		const frame = current.closest('.portal-tree__frame')?.getBoundingClientRect();
		const outOfFrame = frame && (r.right < frame.left || r.left > frame.right);
		if (outOfFrame || r.bottom < topBound() || r.top > document.documentElement.clientHeight) close();
		else place(card, current);
	},
	{ passive: true, capture: true },
);
window.addEventListener('resize', () => {
	if (current) place(card, current);
});
