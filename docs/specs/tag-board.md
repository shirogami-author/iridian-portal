# Tag board

**Status:** Not started. Recorded 2026-12-10.
**Depends on:** [Page tags](page-tags.md), which adds the `tags` field and
the staged `src/content/tags.json`. Build that first.
**SPEC sections:** §5.2 (site: browse pages, landing page, sidebar,
check-site, performance budget).

## The request

A reader asked to view articles by tag. This adds a page for each tag and a
**tag board**: one page that shows every page as a card and filters them by
tags and category.

## Decisions (DM, 2026-12-10)

- **Static pages plus a filter.** A page per tag at `/tags/<slug>/`, which
  works without JavaScript. A `/tags/` board that lists every tag (with
  counts and blurbs, linking to the tag pages) and, with a small script,
  filters by several tags at once.
- **Category is a filter too.** The board has a row of category chips above
  the tag chips, so a reader can ask for, say, Foes with the Lantern Company
  tag.
- **A card grid.** Each page is a card: its portrait (or a monogram), title,
  category badge, and description, like the landing page's hero cards.

## What exists today

- **Browse pages** (`src/pages/browse/[group].astro`): one per folder group,
  built with `StarlightPage` from `groupSections` in `src/site/catalog.mjs`.
  Their markup is inside `.sl-markdown-content`, so check-site's content
  allowlist names their classes (`portal-entries`, `portal-entry-where`).
- **The landing page** (`src/components/Landing.astro`): hero cards with a
  portrait or a monogram (its `monogram` helper is local to the component),
  and browse tiles (`portal-tile`).
- **The sidebar** (`astro.config.mjs`) follows the folders; the route
  middleware (`src/route-middleware.mjs`) drops empty groups per page.
- From [page tags](page-tags.md): each non-session page may have `tags`
  (labels), and `src/content/tags.json` lists each tag in use with its
  `label`, `slug`, and optional `blurb`. Tag chips under a page's title are
  plain text until this lands.
- **check-site**: inside the content area, only allowlisted tags, classes,
  and attributes; each HTML page under 250 KB; the site's JavaScript under
  200 KB.

## Design

### Shared pieces

- `src/site/catalog.mjs` gains `tags()`: the staged tag data joined to the
  pages (`[{ label, slug, blurb, entries }]`, sorted by label with
  `sortKey`), and `taggable`: every page that isn't a session or the
  landing page.
- A **card** component (`src/components/PageCard.astro`): portrait or
  monogram, title (a link), the page's first badge (`badgesFor`), and its
  description. Move `monogram` from `Landing.astro` into `catalog.mjs` so
  both use it. Portraits are optimized as on the landing page (small,
  lazy-loaded); the image rules in check-site apply as usual.

### Tag pages: `/tags/<slug>/`

`src/pages/tags/[tag].astro`, one per tag in `tags()`, built with
`StarlightPage`:

- title: the tag's label; description: its blurb (shown under the title)
  or, without one, "Pages tagged <label>.";
- cards grouped under headings, in this order, each heading only when it
  has cards: Heroes (hero and party pages), then the browse groups in
  `GROUPS` order (People, Places, Organizations, Items, History, Lore,
  Handouts). Within a group, by title (`byTitle`). The headings appear in
  "On this page";
- a link back to the board (`/tags/`).

### The board: `/tags/`

`src/pages/tags/index.astro`, built with `StarlightPage`, only when at
least one tag exists:

- **Without JavaScript**, it reads top to bottom as:
  1. **Tags:** every tag as a link to its page, with its count and blurb.
  2. **All pages:** a card for every taggable page, by title. Each card
     carries `data-tags` (its tag slugs, space-separated) and
     `data-category` (its category).
- **With JavaScript** (`src/scripts/tag-board.js`, bundled into `_astro/`,
  never inlined, as check-site requires), the script inserts a filter
  panel above "All pages":
  - a row of category toggles (only categories some taggable page has, in
    `CATEGORIES` order, with plural labels from `CATEGORY`), and a row of
    tag toggles. Each is a `<button aria-pressed>`. The tag links in the
    "Tags" list stay links;
  - **matching:** a card shows when it has **every** selected tag, and,
    if any category is selected, **one of** the selected categories;
  - a live count ("12 pages", in an `aria-live="polite"` region), an empty
    state ("No pages match."), and a "Clear filters" button;
  - the selection is kept in the query string (`?tag=lantern-company&tag=merchant&category=foe`)
    with `history.replaceState`, and read on load, so a filtered board can
    be shared. Unknown values are ignored;
  - cards are shown and hidden with a class the script toggles, not by
    re-rendering. The script reads only the `data-` attributes, and builds
    any new element with `createElement` and `textContent`, never
    `innerHTML`.
- With nothing selected, all cards show, as without the script.

### Getting there

- **Tag chips** under a page's title (`PageTitle.astro`) become links to
  their tag pages.
- **The sidebar** gains a "Tags" link (to `/tags/`) after Handouts. The
  route middleware drops it when the site has no tags.
- **The landing page** gains a "Tags" tile among the browse tiles, with the
  number of tags, only when there are any.

## Privacy and checks

- Every page here is computed from the compiled pages and the staged tag
  data, which [page tags](page-tags.md) already checks (only tags in use,
  names checked). So the board shows nothing the pages don't, like the
  browse pages (SPEC §5.2).
- **check-site's content allowlist** gains the board's and the card's
  classes (keep the list short and prefixed `portal-`), and the
  `data-tags` and `data-category` attributes, each held to a value pattern
  the way `imageAttrValues` holds image attributes (slugs separated by
  single spaces; one category from `CATEGORIES`). Nothing else.
- **Budget.** The board renders a card for every taggable page, so it's
  the site's largest page. Measure it on the real content and keep it well
  under the 250 KB HTML limit: lazy-loaded thumbnails, short markup. If it
  grows near the limit, raise it with the DM rather than raising the limit
  silently. The script counts toward the 200 KB JavaScript total.

## Files

| File | Change |
| --- | --- |
| `src/pages/tags/index.astro` | New: the board |
| `src/pages/tags/[tag].astro` | New: one page per tag |
| `src/components/PageCard.astro` | New: the card |
| `src/scripts/tag-board.js` | New: the filter |
| `src/site/catalog.mjs` | `tags()`, `taggable`, `monogram` |
| `src/components/Landing.astro` | Use the shared `monogram`; the Tags tile |
| `src/components/PageTitle.astro` | Chips become links |
| `astro.config.mjs`, `src/route-middleware.mjs` | The sidebar link, dropped when there are no tags |
| `src/styles/portal.css` | Cards, grid, filter panel, at 360 px and up, both themes |
| `scripts/check-site.mjs`, `test/unit/check-site.test.mjs` | The allowlist additions |
| `test/site/site.test.mjs` | Site tests |

## Tests

- **check-site unit tests:** the new classes and `data-` attributes pass
  with good values and fail with bad ones (`data-category="secret"`, a
  `data-tags` value with markup).
- **Site tests** on the fixture (which [page tags](page-tags.md) gives
  tagged pages and an unused tag):
  - each used tag has a page listing exactly its pages, grouped as above;
    the unused tag has no page and appears nowhere;
  - the board lists every tag with its count, and a card for every
    taggable page with the right `data-tags` and `data-category`;
  - tag chips on a page link to their tag pages;
  - the sidebar and landing page link to `/tags/`;
  - the board's script tag is a bundled `_astro` module.
- **The filter by hand**, on the fixture site, in both themes and at
  360 px: one tag, two tags (AND), a category with a tag, two categories
  (OR), clear, a shared URL, keyboard only, and with JavaScript off.

## Done when

- The live site has a page for each tag in use and a working board, with
  links from the sidebar, the landing page, and each page's tag chips.
- The board filters by tags and category as above, and works without
  JavaScript as a plain list of tags and pages.
- `npm test`, `npm run build:fixture && npm run check:site && npm run
  test:site`, and `npm run build && npm run check:site` on the real
  content all pass, with the board's size recorded.
- `STATUS.md` records how each point was checked.

## Out of scope

- Filtering the browse pages or search results by tag.
- Showing tags in [link previews](link-previews.md), if that has landed.
  Easy to add later; ask the DM.
- Sorting the board other than by title, or saving a reader's filters
  between visits.

## When it lands

- `STATUS.md`: a dated **Update** section with how it was checked and the
  review rounds; mark the row in **Future features** done.
- `SPEC.md`: fold into §5.2 (tag pages, the board, the sidebar and landing
  links, check-site's allowlist), with a dated line in §2.
- This spec: set its status to **Built**, with the date. Update the table
  in `docs/specs/README.md`.
