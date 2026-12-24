# More page effects

**Status:** Built 2026-12-23. Recorded 2026-12-19. Where the build differs is
in [`STATUS.md`](../../STATUS.md) (M7, Update 2026-12-23).
**Depends on:** nothing. When [effects that spread](effects-that-spread.md)
has landed, `shifting` also gets a link look and a tab title there (below).
**SPEC sections:** §3.5 (page effects are styling, opted in by a ruling),
§5.1 (the `effect` field and its list), §5.2 (page effects, check-site),
§5.14 (the `/portal-page` helper's interface).

## The request

The DM asked for secrets for the players to find on the portal, and for
effects that add to the feeling that it's a real wiki kept for the party,
rather than breaking it. Today there's one page effect, `corrupted`, for a
record that's decaying. The `effect` list was built to grow. This spec adds
three effects, each with a cause in the world: a name that won't hold still,
a document that came through a fire, and one that went into the water.

## Decisions (DM, 2026-12-19)

- **Three new effects:** `shifting`, `scorched`, and `waterlogged`.
- **Like `corrupted`:** CSS on plain Markdown, with build-time marks only
  where CSS can't select something. A page carries one only when a
  `page style` ruling on its note names it. Never on session pages or the
  landing page.
- **`shifting`:** a name that won't hold still. Its letters cycle and swap
  now and then, and the real text stays underneath for search and screen
  readers.
- **`scorched`:** charred, browned edges, a few embers drifting, and scorch
  marks over some words.
- **`waterlogged`:** ink that has run: soft, blurred letters, tide-line
  stains, and a faint ripple now and then.

## What exists today

- **The field.** `EFFECTS = ['corrupted']` in `src/lib/model.mjs`.
  `portalFields` and `pageSchema` take their values from it, and refuse an
  effect on session pages and the landing page. The compiler, the session
  publisher, the generator's `formatPage` calls, and the build guard derive
  from `PAGE_FIELDS` and need no change for a new value (STATUS, M7, Update
  2026-12-07).
- **The wrapper.** `MarkdownContent.astro` wraps the content in
  `<div class="portal-effect portal-effect--<effect>">`, outside
  `.sl-markdown-content`, after checking the value against `EFFECTS`.
- **The marks.** `src/integrations/redactions.mjs` wraps each run of `█` in
  `span.portal-redacted`, on every page. `src/integrations/melt.mjs` wraps
  each letter of struck text in `span.portal-melt-char`, only on pages whose
  effect is in its `MELTING` set (`corrupted`). Both are Sätteri hast
  plugins. Both leave code alone, and both keep the text whole, so search
  and screen readers read the real words. The site test checks that
  Pagefind indexes struck words whole.
- **The look** (`src/styles/portal.css`, scoped under the wrapper). For
  `corrupted`: struck text greyed, blurred, and melting letter by letter,
  sharp again on hover or focus; blanks that glitch and flash colour; a
  caution aside with scan lines; paragraphs that soften now and then. Each
  letter gets its own clock from overlapping `nth-child` cycles, since CSS
  has no randomness. All movement is inside
  `prefers-reduced-motion: no-preference`.
- **The vocabulary.** A source marks damage with plain Markdown only:
  struck text (`~~…~~`), blanks (`█`), and a warning callout. The effect
  decides how they look.
- **The page title** is Starlight's `<h1 id="_top">`, rendered by the
  `PageTitle.astro` override (`<Default />`, then badges). check-site and
  the link preview check read the title from that `<h1>`'s visible text.
- **check-site** allows `portal-redacted` and `portal-melt-char` in the
  content area, and nothing else from the effects.
- **The writers' rule** is in `CLAUDE.md` (Publication policy, Voice and
  form, **Page effects**) and `.claude/skills/sync-portal/SKILL.md`: set
  `effect` only when a ruling asks for it by name; "the only effect is
  `corrupted`".

## Design

### One vocabulary, four looks

Sources keep the same three devices. Each effect decides how they look, and
`shifting` adds one target of its own: the page's own name.

| What | `corrupted` (today) | `scorched` | `waterlogged` | `shifting` |
| --- | --- | --- | --- | --- |
| The page | Paragraphs soften now and then | Charred, browned edges; a few embers rise from the bottom edge | Tide-line stains behind the text; a slow, faint ripple passes over paragraphs | Nothing |
| Struck text | Greyed, blurred; letters melt | Charred dark brown; letters blacken one by one, glowing at the edges as if catching | The ink has run: letters bleed and drip downward, washed pale | As on any page |
| Blanks (`█`) | Glitch and flash colour | Burned holes: near-black with a ragged ember rim that flickers | Washed-out blots: pale, soft-edged, as if water lifted the ink | As on any page |
| Caution aside | Scan lines, colour split | Singed border, scorch rising from the bottom | A tide line across it, a warped edge | As on any page |
| The page's own name | | | | Letters swap for other glyphs now and then, and settle back |

As with `corrupted`, struck text is meant to be passed over but readable
with effort, and it's sharp again on hover or focus. Body text keeps full
contrast. The stains and scorch sit behind it at low strength, and every
text colour over them meets 4.5:1 in both modes.

### `scorched`

- **Edges:** uneven inset gradients, brown to near-black, darker in the
  corners, on the wrapper. No images: gradients only, as with `corrupted`.
- **Embers:** five to seven small glowing dots, made from one pseudo-element
  each on the wrapper and the aside (multiple `box-shadow`s), drifting up
  from the bottom edge and fading, on long, staggered loops.
  `pointer-events: none`. They never cross the text column in more than a
  few places at once.
- **Struck text:** char colour, with the strike as a background (as
  `corrupted` draws it). Its letters (letter spans, below) blacken one at a
  time with an ember glow (`text-shadow`), on overlapping cycles.
- **Blanks:** the `█` in char colour with a flickering orange-red rim.
- **Still** (reduced motion): edges, colours, and a steady glow. No embers,
  no flicker.

### `waterlogged`

- **Stains:** two or three faint, irregular tide lines behind the text
  (radial gradients), and a faint cockle in the paper (a soft repeating
  gradient).
- **Ripple:** now and then a slight, slow blur passes down the page, a
  paragraph at a time, on a rolling delay, gentler than `corrupted`'s
  softening.
- **Struck text:** washed toward a pale ink colour, with a vertical
  `text-shadow` smear. Its letters sag and drip slowly (letter spans).
- **Blanks:** a pale, blurred patch where the ink lifted. Still.
- **Still** (reduced motion): stains, colours, and the smear. No ripple, no
  drip.

### `shifting`

The name is the page's own title and aliases (from its frontmatter),
wherever they appear in its text and in its `<h1>`.

- **Finding the name.** A new Sätteri hast plugin,
  `src/integrations/shift.mjs`, runs only on `shifting` pages. In each text
  node outside code, blanks, and letter spans, it finds whole-word,
  case-insensitive matches of the title and each alias, longest first, and
  also the title without a leading "The". It wraps each match in
  `span.portal-name` and each letter (grapheme) in `span.portal-shift-char`.
  Spaces stay plain text, so line breaks are unchanged. A name split across
  two nodes (half in a link, say) isn't matched: that's fine.
- **The title.** On a `shifting` page, `PageTitle.astro` renders its own
  `<h1 id="_top">` with the same spans, instead of `<Default />`. Its
  visible text is still the title, so check-site and the link preview check
  read it as before.
- **The look.** Each letter has a `::after` holding an alternate glyph from
  a small fixed set in the CSS, chosen by position (`nth-child(7n + k)`),
  never from content. It's written `content: "ʞ" / ""`, so assistive
  technology doesn't read it. Now and then, on its own clock (overlapping
  cycles, as the melt uses), a letter goes transparent for a few frames and
  its glyph shows in its place, with a pixel of jitter. Once in a while, the
  whole name slips at once for about half a second, then settles. Choose
  glyphs that the system fonts on iOS, macOS, Android, and Windows all have
  (the site loads no web fonts), and check them by hand.
- **Still** (reduced motion): no swapping. The name gets a faint, fixed
  double image (an offset `text-shadow`), so it still reads as unsteady,
  and stays fully legible.
- **Search and screen readers** get the real name: the spans are inline,
  and the glyphs are generated content with empty alt text. VoiceOver on
  iOS should read the name as one word. Check it on the DM's phone, as was
  done for `corrupted`.

### The marks

- **Letter spans for struck text.** Add `scorched` and `waterlogged` to
  `melt.mjs`'s `MELTING` set. They reuse `span.portal-melt-char`, so
  check-site's allowlist needn't change for them. Update the plugin's
  comment: it's the letter marks for every effect that animates struck
  text, not only the melt.
- **Name spans.** `shift.mjs`, above, runs after the redaction and melt
  plugins and skips their spans. check-site allows `portal-name` and
  `portal-shift-char` in the content area.

### The field

`EFFECTS = ['corrupted', 'shifting', 'scorched', 'waterlogged']`. Nothing
else in the model changes. `MarkdownContent.astro`'s wrapper already takes
any listed effect. Theme tokens for the new colours (`--portal-char`,
`--portal-ember`, `--portal-tide`, `--portal-ink-wash`, and whatever else
the look needs) go in `src/styles/theme.css`, with a value for each mode.

### When effects that spread has landed

If [effects that spread](effects-that-spread.md) is built, `shifting` joins
it: a name that won't hold still shouldn't hold still wherever it's
written.

- **Links** to a `shifting` page get a faint double image that shivers now
  and then, in the effect stylesheet. Still with reduced motion.
- **The tab:** while the page is hidden, a few letters of its title swap for
  glyphs from the same set, and come back when the reader does.

`scorched` and `waterlogged` don't spread. Their damage is to the record,
not the name.

### The writers

- **`CLAUDE.md`** (Publication policy, Voice and form, **Page effects**):
  list the four effects and what each is for (`corrupted`, a record that's
  decaying; `shifting`, a name that won't hold still; `scorched`, a record
  that came through a fire; `waterlogged`, a record that's been soaked).
  The rule is unchanged: set `effect` only when a ruling on the note names
  it (`page style: effect "scorched"`), and never on a session page or the
  landing page. Add that `shifting` acts on the page's own names by
  itself, so the source needs nothing special, and that the effect isn't
  evidence: a page doesn't say a name won't hold still unless the evidence
  does.
- **`.claude/skills/sync-portal/SKILL.md`:** the same list in its
  frontmatter section.
- **The vault's `/portal-page`** lives in the vault. Tell the DM what it
  needs (SPEC §5.14): its draft rules should accept the new values, from a
  ruling only. No helper module changes, since `EFFECTS` is read from
  `src/lib/model.mjs`.

## Privacy and checks

- An effect is styling. It publishes nothing, and the text under it is the
  page's own, checked like any other.
- **check-site** allows two new classes in the content area,
  `portal-name` and `portal-shift-char`, and nothing else.
- The schema refuses an unknown effect (`schema:effect`), and an effect on
  a session page or the landing page (`schema:rule`), as now.
- The glyph set is fixed in CSS. It's decoration, not content.

## Files

| File | Change |
| --- | --- |
| `src/lib/model.mjs` | The three values in `EFFECTS`, and its comment |
| `src/integrations/melt.mjs` | `scorched` and `waterlogged` in `MELTING`; the comment |
| `src/integrations/shift.mjs` | New: the name marks, on `shifting` pages |
| `astro.config.mjs` | Register `shift.mjs` after `melt.mjs` |
| `src/components/PageTitle.astro` | The `<h1>` with letter spans on `shifting` pages |
| `src/styles/portal.css`, `src/styles/theme.css` | The three looks, their still versions, and their tokens |
| `scripts/check-site.mjs` | Allow `portal-name` and `portal-shift-char` |
| `CLAUDE.md`, `.claude/skills/sync-portal/SKILL.md` | The writers' rule |
| Fixture world | Three invented pages, each linked from another page: a deity whose name won't hold still (*Ysmeine*, alias *the Low Saint*, named several times in her page and once in code), a scorched handout (*The Burned Letter*), and a waterlogged item (*The Gull's Logbook*), each with struck text, blanks, and a warning callout |

## Tests

- **Model:** each new value passes; an unknown value fails; an effect on a
  session page or the landing page still fails.
- **`shift.mjs`** (`test/unit/shift.test.mjs`, through Sätteri like
  `melt.test.mjs`): wraps the title and aliases, whole words only and
  case-insensitively; the longest match wins; "The" may be left off the
  title; code, blanks, and letter spans are skipped; spaces stay plain
  text; pages without the effect are untouched.
- **`melt.mjs`:** struck text is split on `scorched` and `waterlogged`
  pages, and still not on pages without an effect.
- **check-site:** the two new classes pass in the content area; another
  class still fails.
- **Site tests** on the fixture: each page has its wrapper class; the
  shifting page's names and `<h1>` letters are wrapped, and its title still
  matches its link preview entry; Pagefind finds *Ysmeine* by name, and the
  struck words of the other two pages whole.
- **By hand:** screenshots of each fixture page in both themes, with
  reduced motion on and off; the glyphs on iOS, Android, macOS, and
  Windows; VoiceOver on iOS on the shifting page. Screenshots aren't
  committed if they show real content.

## Done when

- The DM approves each look on the fixture site (or a real page ruled for
  it).
- Lighthouse accessibility is at least 95 on each fixture page.
- `npm test` and `npm run build:fixture && npm run check:site && npm run
  test:site` pass, and so does `npm run build && npm run check:site` on the
  real content.
- `STATUS.md` records how each point was checked. If no real page has a new
  effect yet, the live check goes into **Carried forward** (General), for
  when the DM rules one.

## Out of scope

- Effects on parts of a page. An effect covers the page.
- More than one effect on a page.
- Shifting text other than the page's own names. If the DM wants another
  word to shift, that needs its own marker, and its own decision.
- Images or sounds in an effect. The looks are CSS only.
- Spreading `scorched` and `waterlogged` beyond their pages.

## When it lands

- `STATUS.md`: a dated **Update** section with how it was checked and the
  review rounds; mark the row in **Future features** done; add the
  `/portal-page` change to **Carried forward** if the DM hasn't made it.
- `SPEC.md`: fold into §5.1 (the effect list), §5.2 (each look, the name
  marks, and the check-site classes), and §3.5 (the four effects), with a
  dated line in §2.
- This spec: set its status to **Built**, with the date. Update the table
  in `docs/specs/README.md`.
