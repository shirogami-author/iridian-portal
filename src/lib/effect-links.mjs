// The effect stylesheet (docs/specs/effects-that-spread.md): how `/effects.css`
// is built from its template (src/styles/effect-links.css) and the pages that
// carry an effect. Pure, so it's tested without a build; the endpoint
// (src/pages/effects.css.js) gives it the site's pages.

import { LINK_EFFECTS, slugToHref } from './model.mjs';

/** Where the template takes an effect's selector list. */
const PLACEHOLDER = 'EFFECT-LINKS';

/** The comment that opens an effect's block, in the template and in the built file (check-site reads it). */
const BLOCK = /\/\*! effect: ([a-z]+) \*\//;

/** A CSS string. Slugs are plain (`slugify`), so there is nothing to escape; anything else is refused. */
function cssString(value) {
	if (!/^[\w/#.-]+$/.test(value)) throw new Error('effect-links: a page address has a character it should not have');
	return `"${value}"`;
}

/** Every form a link to a page takes, and its preview card's title. */
export function linkSelectors(slug) {
	const href = slugToHref(slug);
	const bare = href.replace(/\/$/, '');
	return [
		`a[href=${cssString(href)}]`,
		`a[href=${cssString(bare)}]`,
		`a[href^=${cssString(`${href}#`)}]`,
		`a[href^=${cssString(`${bare}#`)}]`,
		`.portal-preview[data-href=${cssString(href)}] .portal-preview-title`,
	];
}

/**
 * The stylesheet: each effect's block of the template, with its pages' link
 * selectors in place of the placeholder. An effect no page carries has no
 * block, so the file can be empty.
 *
 * @param {string} template
 * @param {{ slug: string, effect?: string }[]} pages
 */
export function effectLinksCss(template, pages) {
	const [, ...parts] = template.split(BLOCK);
	const blocks = new Map();
	for (let i = 0; i < parts.length; i += 2) blocks.set(parts[i], parts[i + 1]);
	if (parts.length / 2 !== LINK_EFFECTS.length || !LINK_EFFECTS.every((effect) => blocks.get(effect)?.includes(PLACEHOLDER))) {
		throw new Error('effect-links: the template needs one block for each effect in LINK_EFFECTS');
	}
	let css = '';
	for (const [effect, block] of blocks) {
		const slugs = pages.filter((page) => page.effect === effect).map((page) => page.slug).sort();
		if (slugs.length === 0) continue;
		const selectors = slugs.flatMap(linkSelectors).join(', ');
		const rules = block.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\n\s*\n+/g, '\n').trim();
		css += `/*! effect: ${effect} */\n${rules.replaceAll(PLACEHOLDER, selectors)}\n`;
	}
	return css;
}
