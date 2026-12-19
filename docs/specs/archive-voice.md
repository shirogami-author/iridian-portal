# The archive's voice

**Status:** Not started. Recorded 2026-12-19.
**Depends on:** nothing. Site code only. [Hidden records](hidden-records.md)
puts its own interface text in the same module when both have landed
(below).
**SPEC sections:** §5.2 (site, the landing page, link previews,
check-site), §6 M7 (the Iridia look, and its accessibility bar).

## The request

The DM asked for secrets for the players to find on the portal, and for
touches that add to the feeling that it's a real wiki kept for the party,
rather than breaking it. Today the site's own text is Starlight's stock
wording: "Search", "No results for…", "On this page", "Page not found". This
feature rewrites the site's interface text in the voice of the archive that
keeps the records. It also leaves a short note in the browser's developer
console, for players who go looking behind the shelves.

## Decisions (DM, 2026-12-19)

- **An anonymous archive.** The portal speaks as an archivist with no name.
  It needs no new canon, and a name can be added later by changing the
  strings.
- **As pitched:** the search box and its results, "On this page", the theme
  switch, "Last updated", the 404 page, the portal's own headings and
  labels, and a line in the developer console.
- **The page text isn't touched.** Compiled pages, recaps, and aside titles
  are the pages' own words. Only the site's chrome changes.

## What exists today

- **Starlight's interface strings** come from its built-in English
  translation (`translations/en.js` in the package). A site overrides them
  with an `i18n` content collection (`i18nLoader()` and `i18nSchema()`) and
  a `src/content/i18n/en.json` file. The keys include the search button,
  the theme select, "On this page", "Last updated:", the 404 text, and the
  Pagefind UI's strings (`pagefind.zero_results`, `pagefind.many_results`,
  and the rest), which Starlight passes to the search dialog. The portal
  has no `i18n` collection, which is why the build warns that it's missing
  (STATUS, Carried forward, M2).
- **The 404 page** is Starlight's fallback route: a splash page titled
  "404", with the `404.text` string as its tagline and no actions. It isn't
  a compiled page.
- **The portal's own strings** are in its components: the landing page's
  headings and tile blurbs (`src/components/Landing.astro`), "Mentioned in"
  and its "Sessions" and "Pages" groups (`Backlinks.astro`), the browse
  groups' labels and blurbs (`GROUPS` in `src/site/catalog.mjs`), the
  session index's empty message (`src/pages/sessions/[campaign].astro`),
  and the preview card's "Open page" link (`src/scripts/link-previews.js`).
- **The route middleware** (`src/route-middleware.mjs`) already edits each
  page's route data: the head, the sidebar, the first "On this page" entry.
- **`SiteTitle.astro`** renders the header title on every Starlight page,
  including the 404 page, browse pages, and session indexes.
- **Scripts must be bundled files.** check-site refuses inline scripts in
  `<main>`. Astro inlines a script under Vite's inline limit (4 KB
  minified), as `MarkdownContent.astro`'s comment warns.
- **Accessibility:** M7 required Lighthouse accessibility of at least 95 on
  the landing, character, and session pages.

## Design

### What the voice is

An archivist who keeps the party's records: dry, a little proud of the
stacks, never chatty. It calls pages *records*, searching *searching the
archive*, and the landing page *the front page*. It never states anything
about the world: no places, people, gods, or events, so this repo stays
free of campaign content. It never contradicts a page's own title (session
pages are still "Session 12").

**Accessible names stay plain.** Labels that only screen reader users hear,
and that they navigate by, keep Starlight's wording: the skip link, the menu
button, the sidebar's navigation label, the theme select's own label, the
heading anchors, and the badges' "About this page". The voice goes on text
everyone sees.

### Starlight's strings

Add the `i18n` collection to `src/content.config.mjs`, and
`src/content/i18n/en.json` with the overrides below. It's site code, tracked
in git like the components (only `src/content/docs/`, `assets/`, and
`trees/` are staged and ignored). It also ends the build's missing-collection
warning.

The wording is a **draft**. The DM settles it at review, and whatever is
approved goes in the files.

| Key | Today | Draft |
| --- | --- | --- |
| `search.label` | Search | Search the archive |
| `pagefind.search_label` | Search this site | Search the archive |
| `pagefind.searching` | Searching for [SEARCH_TERM]... | Searching the stacks for [SEARCH_TERM]… |
| `pagefind.zero_results` | No results for [SEARCH_TERM] | No record mentions [SEARCH_TERM]. |
| `pagefind.one_result` | [COUNT] result for [SEARCH_TERM] | [COUNT] record mentions [SEARCH_TERM] |
| `pagefind.many_results` | [COUNT] results for [SEARCH_TERM] | [COUNT] records mention [SEARCH_TERM] |
| `pagefind.alt_search` | No results for [SEARCH_TERM]. Showing results for [DIFFERENT_TERM] instead | No record mentions [SEARCH_TERM]. Here is what's filed under [DIFFERENT_TERM]. |
| `pagefind.search_suggestion` | No results for [SEARCH_TERM]. Try one of the following searches: | No record mentions [SEARCH_TERM]. Perhaps one of these: |
| `pagefind.load_more` | Load more results | Bring out more records |
| `tableOfContents.onThisPage` | On this page | In this record |
| `page.lastUpdated` | Last updated: | Last amended: |
| `themeSelect.dark` | Dark | Lamplight |
| `themeSelect.light` | Light | Daylight |
| `themeSelect.auto` | Auto | Follow the sky |
| `404.text` | Page not found. Check the URL or try using the search bar. | No record is kept here. It may have been moved, or it was never written. Try searching the archive. |

The theme names trade some clarity for flavour. The select keeps its own
label ("Select theme"), so the choices read in context, but if the DM
prefers plain names, keep Starlight's.

Unchanged: `skipLink.label`, `search.ctrlKey`, `search.cancelLabel`,
`menuButton.accessibleLabel`, `sidebarNav.accessibleLabel`,
`themeSelect.accessibleLabel`, `heading.anchorLabel`, `page.previousLink`,
`page.nextLink`, `pagefind.clear_search`, `pagefind.filters_label`, the
`aside.*` titles (an untitled aside's title is part of its page), and the
strings the portal never shows.

### The portal's strings

Gather the portal's own interface text into one module,
`src/site/voice.mjs`, plain strings with no imports, so the components and
the browser scripts read it from one place. It's where a name goes if the
DM names the archive later. Draft wording:

| Where | Today | Draft |
| --- | --- | --- |
| Landing: the sessions section | Latest sessions | Latest session records |
| Landing: the browse section | Browse | The stacks |
| Landing: the session index tile | Every session recap, in order. | Every session record, in order. |
| Landing: the recent pages section | Recently updated | Recently amended |
| "Mentioned in" | Mentioned in | Cited elsewhere |
| Its groups | Sessions · Pages | Session records · Other records |
| Session index, when empty | No sessions have been published yet. | No session records have been filed yet. |
| The preview card's link | Open page | Open the record |
| The 404 page's title | 404 | A Missing Record |
| The 404 page's action | (none) | Back to the front page |

The browse groups' labels and blurbs ("Where the party has been, and what it
has heard of.") already read in the voice, and stay. So does
"References", the citation list's heading: it's what a wiki calls it.

### The 404 page

In the route middleware, for the 404 route (`route.entry.id === '404'`):
set the hero's title, add one hero action linking to the landing page
(`<base>/`), and replace the page's `<title>` in `route.head` with the same
title. The tagline is `404.text`, from `en.json`. The page stays out of
search and the sidebar as it is now.

### The console note

`src/scripts/archivist.js` writes one short note with `console.info` when a
page loads, styled with `%c` in the theme's brass. It's loaded from a
`<script>` in `SiteTitle.astro`, so it runs on every page. Draft:

```
The archivist looks up from the ledger.
"Reading the backs of the shelves? Everything here was filed for a reason.
Mind the dust, and put things back where you found them."
```

It names nothing in the world, links nowhere, and runs nothing else. The
text is in this public repo, like the rest of the chrome.

**Keep it a bundled file.** It's far under Vite's inline limit, so set
`vite.build.assetsInlineLimit: 0` in `astro.config.mjs`, unless [effects
that spread](effects-that-spread.md) has already done so. Then every script
stays an `_astro` file.

### When hidden records lands

[Hidden records](hidden-records.md) adds interface text of its own: the
special search result for a word of power, a sealed record's prompt, and
its replies. Whichever of the two lands second moves that text into
`voice.mjs`, in the same voice.

## Privacy and checks

- The strings say nothing about the world, so nothing here is campaign
  content, and nothing new is published.
- check-site is unchanged. The console script must pass its `ownAsset`
  rule as a bundled module. The 404 page's action is a link inside the
  site.
- The site test checks the new strings (below), so a Starlight upgrade that
  renames a key fails loudly instead of quietly reverting the wording.

## Files

| File | Change |
| --- | --- |
| `src/content.config.mjs` | The `i18n` collection |
| `src/content/i18n/en.json` | New: Starlight's overrides |
| `src/site/voice.mjs` | New: the portal's own strings |
| `src/components/Landing.astro`, `src/components/Backlinks.astro`, `src/pages/sessions/[campaign].astro` | Read their text from `voice.mjs` |
| `src/scripts/link-previews.js` | "Open page" from `voice.mjs` |
| `src/route-middleware.mjs` | The 404 page's title, action, and `<title>` |
| `src/scripts/archivist.js` | New: the console note |
| `src/components/SiteTitle.astro` | Load the console note |
| `astro.config.mjs` | `vite.build.assetsInlineLimit: 0`, if not already set |
| `test/site/site.test.mjs` | Site tests |

## Tests

- **Site tests** on the fixture: the 404 page has the new title (in its
  `<h1>` and `<title>`), the tagline, and a link to the landing page; the
  search dialog's translations on a page carry the new Pagefind strings;
  the search button reads "Search the archive"; the landing page's
  headings, "Mentioned in" on a fixture page, and the empty session index
  wording use `voice.mjs`; the console script is a bundled `_astro` module
  on the landing page, a content page, a browse page, and the 404 page; no
  page has an inline script.
- **By hand:** the search dialog with no results, one result, and many; the
  theme select; the 404 page (any wrong address under the base); the
  console in Chrome, Firefox, and Safari; a phone at 360 px.

## Done when

- The DM has settled the wording, and it's live: the search, the theme
  select, "In this record", "Last amended", the landing page, "Mentioned
  in", the preview card, and the 404 page.
- The console note appears on the live site.
- Lighthouse accessibility is at least 95 on the landing page, a character
  page, a session page, and the 404 page.
- `npm test`, `npm run build:fixture && npm run check:site && npm run
  test:site`, and `npm run build && npm run check:site` on the real content
  all pass.
- `STATUS.md` records how each point was checked.

## Out of scope

- Naming the archive, or any canon about it. If the DM names it, that's a
  change to `voice.mjs` and `en.json`.
- The site title and tagline in the header.
- The text of compiled pages, recaps, and asides.
- A different 404 page for different addresses.
- Translations into other languages.

## When it lands

- `STATUS.md`: a dated **Update** section with how it was checked and the
  review rounds; mark the row in **Future features** done; mark the M2
  carried-forward note about the missing `i18n` collection handled.
- `SPEC.md`: fold into §5.2 (the voice, the strings' two homes, the 404
  page, and the console note), with a dated line in §2.
- This spec: set its status to **Built**, with the date. Update the table
  in `docs/specs/README.md`.
