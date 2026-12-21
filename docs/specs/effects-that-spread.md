# Effects that spread

**Status:** Built 2026-12-21. Recorded 2026-12-19. Where the build differs is in
[`STATUS.md`](../../STATUS.md) (M7, Update 2026-12-21).
**Depends on:** nothing. Site code only. [More page effects](more-page-effects.md)
and [hidden records](hidden-records.md) each add a rule here when they land
(below).
**SPEC sections:** §5.1 (the `effect` field), §5.2 (page effects, link
previews, check-site, the performance budget), §3.5 (an effect is styling,
not evidence).

## The request

The DM asked for secrets for the players to find on the portal, and for
effects that add to the feeling that it's a real wiki kept for the party,
rather than breaking it. A page with the `corrupted` effect already looks as
if its record is decaying. This feature makes the decay reach past the page.
Links to a corrupted page glitch faintly wherever they appear, and so do
the link preview card for it, its search result, and its browser tab title
while the reader looks away. The erasure follows the subject's name across
the site.

## Decisions (DM, 2026-12-19)

The DM approved this as pitched:

- **Automatic.** Every page whose frontmatter sets `effect: "corrupted"`
  spreads. There's no new ruling or field: the page's `effect` decides, as
  it does today.
- **Every link to the page, anywhere on the site:** in page text, in
  "Mentioned in", on the browse pages and the landing page, in the sidebar,
  and in search results. The link preview card for it too.
- **The browser tab.** While the reader is on another tab, the corrupted
  page's tab title decays. It's whole again when they come back.
- **Faint.** Links stay readable and usable. Nothing moves for readers who
  ask for reduced motion.
- **No source changes.** Page sources stay plain Markdown, and nothing new
  is published.

## What exists today

- **The effect** (SPEC §5.2). `MarkdownContent.astro` wraps a page's content
  in `<div class="portal-effect portal-effect--corrupted">`. The look is CSS
  in `src/styles/portal.css`, scoped under that wrapper. Its colours are
  theme tokens (`--portal-glitch-*`, and `--portal-corrupt-warm` and
  `--portal-corrupt-cool` on the wrapper). Its keyframes include
  `portal-title-glitch`, the caution aside's colour split. All movement is
  inside `prefers-reduced-motion: no-preference`.
- **Downloads are styled by an attribute selector**
  (`.sl-markdown-content a[href^='/iridian-portal/downloads/']`), so the
  compiled Markdown stays a plain link and check-site's content allowlist
  doesn't change. That's the precedent for styling links by where they
  point.
- **The site catalog** (`src/site/catalog.mjs`) knows every compiled page
  and its frontmatter, `effect` included. Static endpoints build files from
  it at build time (`src/pages/link-previews.json.js`).
- **Links take a few forms.** Compiled links are `slugToHref(slug)`, with a
  trailing slash, sometimes with an anchor. Starlight builds the sidebar's
  links, and Pagefind's UI builds the search results' links (`a.pagefind-ui__result-link`,
  in the page's own DOM, not a shadow root) in the browser from its index.
  Sub-results carry an anchor.
- **The preview card** (`src/scripts/link-previews.js`, on the shared
  `src/scripts/card.js`) is one element, `div.portal-card.portal-preview`,
  appended to `<body>` and refilled for each link. Its title is
  `p.portal-preview-title`. The skill tree tooltip is also a `.portal-card`.
- **Scripts must be bundled files.** check-site refuses inline scripts in
  `<main>` and allows only `<script type="module" src="<base>/_astro/….js">`.
  Astro inlines a script under Vite's inline limit (4 KB minified), as
  `MarkdownContent.astro`'s comment warns.
- **check-site's CSS budget** (150 KB) counts only `_astro/*.css`.
- **Starlight's `<title>`** is `<page title> | The Iridian Portal`.

## Design

### The effect stylesheet

A static endpoint, `src/pages/effects.css.js`, builds `/effects.css` at
build time from `catalog()`. For each effect that has a link look (only
`corrupted`, in this spec), it writes one rule set whose selector lists every
built page carrying that effect, in each form a link to it takes:

```css
:is(
  a[href="/iridian-portal/items/the-harbor-ledger/"],
  a[href="/iridian-portal/items/the-harbor-ledger"],
  a[href^="/iridian-portal/items/the-harbor-ledger/#"],
  a[href^="/iridian-portal/items/the-harbor-ledger#"],
  .portal-preview[data-href="/iridian-portal/items/the-harbor-ledger/"] .portal-preview-title
) { … }
```

- **The look lives in a CSS file**, not in JavaScript. `src/styles/effect-links.css`
  is a template, with one block per effect and a placeholder where the
  selector list goes. It isn't in Starlight's `customCss`. The endpoint reads
  it (`?raw`) and fills each block with its effect's selectors, leaving out
  a block that has no pages. Keyframes stay in `portal.css`, beside the
  effect's own.
- **Every page loads it.** Starlight's `head` config adds
  `<link rel="stylesheet" href="/iridian-portal/effects.css">` after the
  theme. With no page carrying an effect, the file is still written, with
  no rules, so the link never breaks.
- **Why a stylesheet, and not classes.** One mechanism reaches every link:
  page text, "Mentioned in", browse lists, the landing page, the sidebar,
  and Pagefind's results, which only exist in the browser. It needs no
  markup change, no JavaScript, and no change to check-site's content
  allowlist, as with downloads. Classes would need a Markdown plugin, a
  route middleware change, three components, and a script for the search
  results.
- **The selector list is public**, and that's fine: each href is a built
  page that already shows its effect, and the sidebar already links it.

### The look

For `corrupted`, from the effect's own palette:

- **At rest:** a faint two-tone colour split on the link's text
  (`text-shadow` from `--portal-corrupt-warm` and `--portal-corrupt-cool`,
  as the caution aside's title has). Those tokens are set on the effect's
  wrapper today. Move them to the root, so a link on any page can use them.
- **Now and then:** every 7 to 9 seconds, for two or three frames, a
  stronger split and a one-pixel jump, like `portal-title-glitch`. Links
  fall out of step with each other, by overlapping `nth-of-type` delays, as
  the effect's blanks do.
- **Unchanged:** the link's colour, underline, focus ring, and hover state.
  A reader can still tell it's a link and read it at full contrast.
- **Flashing** stays within WCAG 2.3.1: no more than three flashes in any
  second, and never a large area.
- **Reduced motion:** the faint split only.
- **The sidebar's current page** (`aria-current="page"`) gets the same look.
- **The card.** The preview script sets `data-href` on the card to the
  target page's href (trailing slash, no anchor) each time it fills it, and
  removes it when the target has none. The stylesheet's selector covers the
  card's title for each target. The skill tree tooltip never gets a
  `data-href`, so it's never affected.

### The tab

`src/scripts/tab-decay.js`, loaded by `MarkdownContent.astro` only on a page
whose `effect` is `corrupted`:

- When the page is hidden (`visibilitychange`), it replaces about a third of
  the letters in the page-title part of `document.title` with `█`, chosen
  at random each time. The ` | The Iridian Portal` suffix is never touched.
- When the page is shown again, it restores the exact original title.
- It reads the title once, at load. A title with no letters is left alone.
- It runs whatever the motion setting: nothing on screen moves, only the
  tab's text, and only while the reader is elsewhere.

**Keep it a bundled file.** It's far under Vite's inline limit, so set
`vite.build.assetsInlineLimit: 0` in `astro.config.mjs`. Then every script
stays an `_astro` file, as check-site requires, and the warning in
`MarkdownContent.astro` can go. Check that images are unaffected: content
images go through Astro's image service, and check-site's image rules would
catch a data URI.

### When the other specs land

- **[Hidden records](hidden-records.md):** the stylesheet must leave out
  hidden pages. A link to a hidden page is a secret door, and a glitching
  door isn't secret. Whichever of the two lands second adds that rule, and
  its check.
- **[More page effects](more-page-effects.md):** `shifting` gets a link
  look here (a name that won't hold still, wherever it's written).
  `scorched` and `waterlogged` don't: their damage is to the record itself,
  not its name.

## Privacy and checks

- **Nothing new is published.** The stylesheet holds the hrefs of built
  pages and which effect each carries, and each of those pages already
  shows its effect. The tab script changes only what the reader sees in the
  tab.
- **check-site** reads `effects.css`:
  - every href in a selector is a built page, and that page carries the
    effect its block is for (its HTML has `portal-effect--<effect>`);
  - every built page with an effect that has a link look is listed in that
    effect's block;
  - the file has no `url(`, `@import`, or `expression(`;
  - it counts toward the CSS budget, with the `_astro` files.
  It prints counts only, as always.
- **The site test** checks that the tab script is a bundled `_astro` module
  on a corrupted page, and that pages without the effect don't load it.

## Files

| File | Change |
| --- | --- |
| `src/pages/effects.css.js` | New: the stylesheet endpoint |
| `src/styles/effect-links.css` | New: the link looks, as a template |
| `src/styles/portal.css` | The keyframes; the corrupted colour tokens moved to the root |
| `astro.config.mjs` | The `head` link; `vite.build.assetsInlineLimit: 0` |
| `src/scripts/link-previews.js` | `data-href` on the card |
| `src/scripts/tab-decay.js` | New: the tab title |
| `src/components/MarkdownContent.astro` | Load the tab script on corrupted pages; drop the inline-limit warning |
| `scripts/check-site.mjs` | The `effects.css` checks and budget |
| `test/unit/check-site.test.mjs` | Cases for the stylesheet check |
| `test/site/site.test.mjs` | Site tests on the fixture |

## Tests

- **check-site unit tests:** a selector for a page that isn't built, for a
  page without the effect, a corrupted page missing from the list, and a
  `url(` each fail; a good stylesheet passes; the stylesheet counts toward
  the CSS budget.
- **Site tests** (`npm run build:fixture && npm run test:site`):
  `effects.css` exists and lists *The Harbor Ledger* (the fixture's
  corrupted page) in every link form, and nothing else; every page links
  it in its head; the tab script is a bundled module on the Harbor Ledger
  page and absent elsewhere; no page has an inline script.
- **The tab script's logic** as a unit test: a title with and without the
  suffix, one with no letters, and restoring the original exactly.
- **By hand**, on the fixture site and then the real one, in both themes,
  with reduced motion on and off: a link to the corrupted page in page
  text, in "Mentioned in", on the browse page, in the sidebar, and in
  search results; its preview card on hover and on a phone; the tab title
  after switching tabs and back. Screenshots aren't committed if they show
  real content.

## Done when

- On the live site, links to the corrupted page glitch faintly in page
  text, "Mentioned in", the browse page, the sidebar, and search results;
  its preview card does too; its tab title decays while hidden and comes
  back whole.
- With reduced motion, the links show only the faint split.
- Lighthouse accessibility is at least 95 on the corrupted page and the
  landing page.
- `npm test`, `npm run build:fixture && npm run check:site && npm run
  test:site`, and `npm run build && npm run check:site` on the real content
  all pass.
- `STATUS.md` records how each point was checked.

## Out of scope

- Changing the text of a link, or of anything else, on any page: the
  spread is a look only.
- A per-page choice to spread or not. If the DM wants one later, it's a
  `page style` ruling the tooling reads.
- The favicon. A decaying favicon would need generated images per page.
- Effects other than `corrupted`. [More page effects](more-page-effects.md)
  adds `shifting`'s link look.

## When it lands

- `STATUS.md`: a dated **Update** section with how it was checked and the
  review rounds; mark the row in **Future features** done.
- `SPEC.md`: fold into §5.2 (the effect stylesheet, the link look, the tab
  script, the check-site checks, and the budget), with a dated line in §2.
- This spec: set its status to **Built**, with the date. Update the table
  in `docs/specs/README.md`.
