# Link previews

**Status:** Built 2026-12-11 (STATUS.md, M7, Update 2026-12-11). Recorded 2026-12-10.
**Depends on:** nothing. Site code only.
**SPEC sections:** §5.2 (site, check-site, performance budget), §5.6
(compiled links), §3.2 and §3.5 (why the preview text is already safe).

## The request

A reader asked for hover-over, one-line descriptions on links to other
articles. When a reader points at a link in a page's text, a small card
shows what the linked page is, without leaving the page.

## Decisions (DM, 2026-12-10)

- **A rich card**, not the browser's tooltip: the target page's title, its
  category badge, its one-line description, and its portrait thumbnail if
  it has one.
- **Links in page text only**: links inside the compiled Markdown
  (`.sl-markdown-content`). Not citation marks (they keep their session-name
  tooltip), not "Mentioned in", browse lists, the landing page, or the
  sidebar.
- **Touch: tap to preview first.** On a touch screen, the first tap on a
  previewable link opens its card, which has a link to open the page. A
  second tap on the same link, or a tap on the card's link, navigates.

## What exists today

- Every compiled page has a one-line `description` in its frontmatter
  (SPEC §5.1); nearly every non-session page sets one. Session pages have a
  one-line `summary` instead. Both are already public: Starlight puts the
  description in the page's `<meta name="description">`, the browse pages
  list it, and the session indexes list each summary.
- `src/site/catalog.mjs` builds site views from the compiled pages:
  `CATEGORY` (labels and badge tones), `badgesFor`, `portraitOf` (the image
  a page's body opens with), and `hrefOf`. The landing page already turns a
  portrait into an optimized image.
- Compiled internal links are absolute: `[label](/iridian-portal/<slug>/)`
  (SPEC §5.6). Citation marks are links inside `sup.portal-cite`; the
  References list uses `.portal-references` and `.portal-ref-back`.
- `scripts/check-site.mjs` refuses scripts in `<main>` other than the
  site's own bundled modules (`<script type="module" src="/iridian-portal/_astro/….js">`),
  and caps the site's JavaScript at 200 KB in total.
- No page has client-side JavaScript of the portal's own yet. Starlight's
  and Pagefind's scripts are the only ones.

## Design

### The preview index

A static endpoint, `src/pages/link-previews.json.js`, builds one JSON file
at build time from `catalog()`:

```json
{
  "people/orla-venn": { "t": "Orla Venn", "c": "Ally", "tone": "green", "d": "A Harrowgate sea captain who lent the company a boat.", "p": "/iridian-portal/_astro/<hash>.webp" },
  "sessions/act-1/session-3": { "t": "Session 3", "c": "Session", "tone": "accent", "d": "<the session's summary>" }
}
```

- Keys are page slugs (`entry.id`). The landing page is left out.
- `t` is the title, `c` and `tone` the first badge's text and tone
  (`badgesFor`; for a session, its campaign), `d` the description (or a
  session's summary), and `p` a portrait thumbnail, only when the page has
  a portrait. A field with no value is left out.
- The thumbnail is made with Astro's `getImage()` from the portrait's
  `ImageMetadata`, small (about 96 px wide, WebP), so it's a hash-named
  file in `_astro/` like every other optimized image.
- **Nothing else goes in.** Every field is something the target page
  already shows. That's what keeps this feature outside the publication
  policy: it shows on one page what another page already publishes.

### The script

One small module script (`src/scripts/link-previews.js`, imported from a
`<script>` in the `MarkdownContent` override, so Astro bundles it into
`_astro/`). It must stay a bundled file: if Astro would inline it (Vite
inlines small assets), stop that, because check-site refuses inline
scripts in `<main>`.

- **Which links.** Event delegation on `.sl-markdown-content`. A link is
  previewable when its `href` starts with the base path, its slug is a key
  in the index, and it isn't any of these: a citation mark (inside
  `sup.portal-cite`), a link in the References list, a heading anchor
  (`.sl-anchor-link`), a same-page anchor, a download (`/downloads/`), or a
  link to the current page. A link to a heading on another page previews
  that page.
- **Loading.** The index is fetched once, on the first pointer, focus, or
  touch on a previewable link, and kept for the page's life. Until it
  arrives, or if it fails, links behave exactly as they do today.
- **Mouse.** Open after about 300 ms of hover. Stay open while the pointer
  is on the link or the card; close about 200 ms after it leaves both, so
  the pointer can cross the gap. Modifier and middle clicks are never
  touched.
- **Keyboard.** Open when a previewable link gets focus (`:focus-visible`
  only, so a mouse click doesn't trigger it). Close on blur or Escape.
  While open, the link has `aria-describedby` pointing at the card.
- **Touch** (`pointerType === 'touch'`). The first tap on a previewable link
  opens its card and cancels the navigation. A second tap on the same link
  while its card is open navigates. The card's "Open page" link navigates.
  A tap elsewhere, scrolling, or Escape closes the card. Moving focus to
  the card's link when a tap opens it lets VoiceOver users hear the card
  and activate the link.
- **The card.** One element, reused, created on first use and appended to
  `<body>` (outside `<main>`). It uses the Popover API (`popover="manual"`)
  so it sits above everything without z-index fights. The script builds it
  with `createElement` and `textContent` only, **never `innerHTML`**: the
  index holds content strings. It contains the portrait (`alt=""`, since the
  title is beside it), the title, the badge (reusing the
  `.portal-badge--<tone>` styles), the description, and, on touch, an
  "Open page" link.
- **Placement.** Below the link, flipped above when there isn't room,
  clamped to the viewport with a 16 px margin. At most 20 rem wide, so it
  fits a 360 px screen. For a link that wraps across lines, anchor to the
  line the pointer is on (`getClientRects()`).
- **Look.** Theme tokens from `src/styles/theme.css`, in both modes, styled
  in `src/styles/portal.css`. A short fade, inside
  `prefers-reduced-motion: no-preference` only.

### What doesn't change

Page sources, the compiler, the checks, the build guard, the vault's
`/portal-page` helper, and the content repo. No new frontmatter, no new
dependency.

## Privacy and checks

- The index holds only titles, category labels, descriptions, summaries,
  and portrait thumbnails of built pages. **check-site** gains a check on
  `link-previews.json`: it parses, every key is a built page, every entry
  has only the allowed fields, each `t` matches the title in that page's
  HTML, and each `p` is a hash-named file in `_astro/` that exists. It
  prints counts only, as always.
- **Budget:** add a limit for the index (start at 150 KB, uncompressed) to
  check-site's `BUDGET`. The script's size counts toward the existing
  200 KB JavaScript total.
- The card is built at run time, outside `<main>`, so check-site's content
  allowlist doesn't change. The script tag must pass check-site's
  `ownAsset` rule.
- Pagefind indexes the built HTML, so the card never reaches search.

## Files

| File | Change |
| --- | --- |
| `src/pages/link-previews.json.js` | New: the index endpoint |
| `src/scripts/link-previews.js` | New: the behaviour |
| `src/components/MarkdownContent.astro` | Load the script on every page except the landing page |
| `src/site/catalog.mjs` | Maybe a helper for the preview fields, shared with the endpoint |
| `src/styles/portal.css` | The card's styles |
| `scripts/check-site.mjs` | The index check and its budget |
| `test/unit/check-site.test.mjs` | Cases for the index check |
| `test/site/site.test.mjs` | Site tests on the fixture |
| `astro.config.mjs` | Only if needed to keep the script from being inlined |

## Tests

- **check-site unit tests:** an index with an extra field, an unknown slug,
  a title that doesn't match, or a missing thumbnail fails; a good one
  passes; an index over budget fails.
- **Site tests** (`npm run build:fixture && npm run test:site`): the index
  exists, has an entry for each fixture page except the landing page, and
  holds no hidden fixture name; a fixture page with a portrait has `p`, and
  one without doesn't; the script tag on a content page is a bundled
  `_astro` module; the landing page doesn't load it.
- **The behaviour by hand**, in a browser on the fixture site, in both
  themes: hover, keyboard focus and Escape, a link near each screen edge,
  a link that wraps, a citation mark (no card), a download link (no card),
  touch at 360 px (first tap previews, second navigates), and reduced
  motion. Then the same on a real page after `npm run stage` and
  `npm run build`. Screenshots aren't committed if they show real content.

## Done when

- Hovering, focusing, or tapping a link in a page's text on the live site
  shows the target's card, as above, on desktop and on a phone.
- Citation marks, downloads, anchors, and links outside the page text
  behave as before.
- `npm test`, `npm run build:fixture && npm run check:site && npm run
  test:site`, and `npm run build && npm run check:site` on the real content
  all pass.
- `STATUS.md` records how each point was checked.

## Out of scope

- Previews in "Mentioned in", browse lists, the landing page, the sidebar,
  or search results.
- Showing more of the target than its title, category, description, and
  portrait (an excerpt of its first paragraph, say). An excerpt would need
  its own decision about what may be cut from where.
- Previews of a heading's section on another page.

## When it lands

- `STATUS.md`: a dated **Update** section (under M7, as other site features
  were, or under the current milestone), with how it was checked and the
  review rounds; mark the row in **Future features** done.
- `SPEC.md`: fold it into §5.2 (a **Link previews** bullet, and the new
  check-site check and budget), with a dated line in §2.
- This spec: set its status to **Built**, with the date. Update the table
  in `docs/specs/README.md`.
