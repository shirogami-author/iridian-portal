# Skill trees

**Status:** Built 2026-12-14 (STATUS.md, M7, Update 2026-12-14). Recorded 2026-12-14.
Where the build differs from this proposal (connections drawn straight,
per-skill overrides refused, totals counting each skill's value once, as
the tool does), STATUS's "Where it differs from the spec" and SPEC.md win.
**Depends on:** nothing.
**SPEC sections:** §3.2 and §3.5 (a tree is a claim, like an image or a
file), §5.1 (content format), §5.2 (site, check-site, performance budget),
§5.6 (compiler: embeds, images, files), §5.9 (checks), §5.11 (Portal
Policy), §5.14 (the `/portal-page` helper's interface).

## The request

The DM gave one hero a skill tree: a point to spend each level, and the
odd extra point the DM grants in play. The DM built the tree in
[Skill-Tree-Maker](https://github.com/hdevx/Skill-Tree-Maker) (MIT), which
exports it as one JSON file, and the player spends points in that tool. The
DM asked for the tree on the portal, read-only: the skills, their layout,
the connections between them, and a tooltip on each skill, like the link
previews. It should sit in a page, not take over the screen as the tool
does. As the player spends points, the DM updates the JSON, and the portal
follows.

The real tree has 18 skills and 25 connections, each skill with an icon
embedded in the JSON as a PNG data URI. The file is about 3.6 MB, nearly
all of it icons. Every example below is invented: Wren Ashdown's
*Lantern Path*, with the resources Ember and Frost, exists only in this
repo's fixtures.

## Decisions (DM, 2026-12-14)

- **A page of its own.** The tree gets its own page, drawn inline in the
  page's content, and the hero's page links to it. The page also carries
  the tree's rules (how points are earned and spent, and what the
  resources do) as ordinary prose, from a vault note written through
  `/portal-page`.
- **The whole tree is shareable now.** Every skill, taken or not. The DM
  records that as a `tree` ruling (below); without one, a tree is held,
  like a downloadable file.
- **Progress shows.** Each skill is drawn **taken** (it has points),
  **available** (it could take a point next), or **locked**. Connections
  between taken skills light up.
- **The tooltip shows** the skill's name, its description, and its
  resource values (`Ember 1 · Frost 1`). Not its points or its
  requirements.
- **The Iridia look,** with the tool's own icons: rings, connections, and
  the card in the portal's theme, in both modes. Not the tool's look.
- **On a phone, the tree scrolls sideways** inside its own frame, at a
  readable size. The page itself never scrolls sideways.
- **Totals.** A line above the tree sums the resources over taken skills:
  `Ember 3 · Frost 1 · 4 of 18 skills taken`.
- **The DM updates the JSON in the vault**, under a stable file name. The
  next refresh publishes it, with no Claude work.

## What exists today

- **Embeds and rulings.** The compiler turns `![[file.png]]` into a
  hash-named image and `[[Book.pdf|…]]` into a download (SPEC §5.6,
  `scripts/lib/images.mjs` and `scripts/lib/files.mjs`). Both come from the
  private **image index** of the raw vault. Both have rulings in the
  `<kind> <file>: <ruling>` shape (`scripts/lib/policy.mjs`); a file with
  no ruling is held. A page may use only what its own note embeds or links
  in the sanitized view (`images:not-in-note`, `files:not-in-note`). A JSON
  file is neither, so an embed of one is held today.
- **Recompiling.** Every run, and every helper `refresh`, recompiles every
  page from `sources/published/`. An image or file that changes in the
  vault reaches the site on the next run, with no re-queue: the note's
  sanitized text hasn't changed.
- **Markdown plugins** run on Sätteri (`src/integrations/*.mjs`),
  registered before Starlight. `collapsible.mjs` shows how to claim a
  directive before Starlight's asides do.
- **Link previews** (`src/scripts/link-previews.js`, SPEC §5.2): one card,
  appended to `<body>`, in the Popover API, built with `textContent` only.
  It handles mouse, keyboard, and touch, including iOS taps that land
  beside a link (STATUS, M7, Update 2026-12-11). Placement is
  `anchorRect`, `topBound`, and `place`.
- **check-site** (`scripts/check-site.mjs`) allows, inside
  `.sl-markdown-content`, only what Markdown, Starlight, Expressive Code,
  and the portal's plugins produce, and only a few inline styles
  (`allowedStyle`). It caps each page, image, and download, and the site's
  CSS and JavaScript.
- **Staging** (`scripts/stage-content.mjs`) copies `docs/`,
  `assets/images/`, and `assets/files/` (to `public/downloads/`). The
  deploy's sparse checkout covers `/docs/` and `/assets/`.

## The tool's format

An export has three top-level keys: `Skills`, `Class Name`, and
`FullData`. **Only `FullData` is read.** `Skills` is a summary the tool
derives for its own import (its "Skill Dependencies" are a skill's
*outgoing* links), and `Class Name` is the tree's title in the tool.
`FullData` is the editor's whole state. The parts that matter:

| Field | Meaning | Used |
| --- | --- | --- |
| `skills[].id` | A number, unique in the tree | Yes |
| `skills[].name`, `.description` | Plain text; the description uses `\n` for breaks | Yes |
| `skills[].x`, `.y` | The skill's **top-left** corner, in px | Yes |
| `skills[].size` | Its diameter in px (the tool's presets are 30, 60, 110, and 330) | Yes |
| `skills[].image` | A `data:image/…;base64,` URI, or a path to one of the tool's own icons | Data URIs only |
| `skills[].maxPoints`, `.currentPoints` | Points allowed and spent | Yes |
| `skills[].resources[]` | `{ name, value, color }`; `value` is a numeric string | Name and value |
| `skills[].prerequisiteModeOverride` | `global`, `one`, or `all` | Yes |
| `skills[].requiredPoints`, `.exclusiveSkillIds` | Points needed in the tree; skills it excludes | Only 0 and `[]` (below) |
| `connections[]` | `{ from, to, dotted, hasControlPoint, controlPoint, mutuallyExclusive }` | All but `mutuallyExclusive`, which must be false |
| `prerequisiteMode` | `one` (any parent unlocks a skill) or `all` | Yes |

Everything else (news items, account status, the background, custom image
file names, drag and pan state) is ignored, and never reaches the content
repo.

## Design

### In the vault

- The JSON lives with the vault's images (for example
  `Attachments/Lantern Path.json`), **under a stable name**. To update it,
  the DM exports from the tool and overwrites the file. Git keeps the
  history.
- A note for the tree carries the rules as prose and embeds the tree where
  it should appear: `![[Lantern Path.json]]`. It's an ordinary note, so
  its title needs to be a registered name, and its text needs evidence or
  a ruling, like any other.
- The hero's note links to the tree's note in its main body.
- The Policy, or the note's frontmatter, carries the ruling (below).

### The Policy rule

`tree <file>: <ruling>`, a new kind in the `image` and `file` shape:

```markdown
- tree Lantern Path.json: publish
```

```yaml
portal:
  - "tree Lantern Path.json: publish"
```

- Matched like an `image` or `file` ruling: by name, path, or wikilink,
  case-insensitively. Only exactly `publish`, optionally with a citing
  parenthetical, publishes; anything else holds; a hold beats a publish; a
  publish that matches several files publishes none.
- **A tree with no ruling is held.** One in a `DM Notes` or dot folder is
  never published.
- A tree ruling re-queues the notes that embed the tree, like an `image`
  ruling.
- `parsePolicy` returns them with the others, and the report counts
  rulings that name no tree.

### Reading a tree (`scripts/lib/skill-trees.mjs`)

The image index gains JSON files: a `.json` file in the raw vault is
indexed as a tree when it parses and has `FullData.skills` and
`FullData.connections` arrays. Any other JSON file is not indexed, and an
embed of it holds the page (`trees:unreadable`).

`readTree(bytes)` parses and **normalizes** a tree. It fails closed: any
problem holds the page that embeds it, under one of these codes.

- **`trees:unreadable`:** not JSON, wrong shapes, a duplicate id, a
  connection to an unknown skill, a cycle, no skills, or more than 200.
- **`trees:unsupported`:** a feature the portal doesn't draw:
  `mutuallyExclusive` connections, a non-empty `exclusiveSkillIds`,
  `requiredPoints` above 0, or a prerequisite mode other than `one` or
  `all`. The held item says which, so the DM can ask for support. (The
  tool's code doesn't show how these behave, and the real tree uses none
  of them.)
- **`trees:too-large`:** a file over 10 MB.
- **`trees:icon`:** an icon data URI that isn't PNG, JPEG, or WebP, or
  that sharp can't decode. SVG is refused: it can carry script. A skill
  whose `image` is a path (one of the tool's own icons) gets the portal's
  placeholder instead, a monogram of its name. The tool's icons are never
  fetched.

Points and values are clamped to sane integers: `currentPoints` between 0
and `maxPoints`, `maxPoints` between 1 and 99, and resource values parsed
as integers (`trees:unreadable` if not). Text is trimmed. A name is one
line, at most 80 characters; a description is at most 4,000.

The normalized tree:

```json
{
  "v": 1,
  "mode": "one",
  "width": 758, "height": 878,
  "skills": [
    { "id": 1, "name": "Kindle", "x": 24, "y": 24, "size": 110,
      "icon": "1.webp", "points": 1, "max": 1, "mode": "one",
      "resources": [ { "name": "Ember", "value": 1 } ],
      "description": [ "First paragraph.", "Second paragraph." ] }
  ],
  "connections": [ { "from": 1, "to": 2, "dotted": false, "curve": null } ]
}
```

- **Coordinates are moved** so the tree's bounding box starts at 24 px,
  with 24 px of padding on every side. The tool's canvas offsets (a tree
  that starts at x = 1350, say) don't become empty space.
- **Each icon** is decoded, resized with sharp to twice its drawn size (at
  most 220 px), and re-encoded as WebP, which drops all metadata. Icons
  are named by their position in the tree, never by the tool's file names.
- **Descriptions** become a list of paragraphs, split on blank lines.
  Single line breaks become spaces. The text is plain: never Markdown,
  never HTML.
- The tree's **hash** covers the normalized JSON, the icons' bytes, and an
  encoder version. A changed tree gets a new hash, so nothing is rewritten
  in place.

### Compiling

- **Only an embed** (`![[Lantern Path.json]]`) places a tree, on a line of
  its own. A plain link to one is a failure (`trees:link`).
- A page may embed only a tree its own note embeds in the sanitized view
  (`trees:not-in-note`). A held, missing, or ambiguous tree holds the page.
  With no index (the CI generator's check), the embed is dropped, as images
  were before M7.
- The embed compiles to a **leaf directive** naming the hash:

  ```markdown
  ::skill-tree{tree="3f2a…"}
  ```

  A source that writes the directive itself is held (`trees:markdown`), as
  with images and downloads.
- The sync writes each tree the final pages use to the content repo, as
  `assets/trees/<hash>/tree.json` plus `assets/trees/<hash>/<n>.webp`, and
  removes trees no page uses. Local mode and the vault's helper do the
  same, since they share the sync's phases.
- `lastUpdated` changes when the hash does, so an updated tree shows in
  "Recently updated".

### State and totals (`src/lib/skill-tree.mjs`)

Pure functions, shared by the checks and the site, with no dependencies
beyond `astro/zod`:

- `treeSchema(z)`: the normalized format above, used by the build guard
  and the site.
- `skillStates(tree)`, giving each skill one state:
  - **taken:** it has points;
  - **available:** no points, and either no incoming connections, or its
    prerequisites met (its own mode, or the tree's: `one` needs any parent
    taken, `all` needs every parent taken);
  - **locked:** anything else.

  A starting skill the DM grants for free has no parents, so it shows as
  available until it has a point. The DM gives it its point in the tool.
- Connection states: **lit** when both ends are taken, **open** when its
  source is taken and its target is available, and **dim** otherwise.
- `treeTotals(tree)`: each resource's value times the skill's points,
  summed over taken skills, in order of first appearance; plus the
  number of skills taken. Every skill in the real tree has one point at
  most, so value and value-times-points agree there. Check the totals
  against the tool's stats summary when building.

### Checks

- **Text.** `check.mjs` reads the tree's text (skill names, description
  paragraphs, and resource names) as part of the page that embeds it. The
  hidden-name, real-name, and structure checks run on it like any page
  text: a hit holds the page (dropped, not reverted, SPEC §5.9). An
  unresolved `[[`, a URL, or HTML in the text is a failure. Reports print
  counts and codes; the private report and the helper's output name the
  skill.
- **The build guard** (`src/integrations/content-guard.mjs`) refuses:
  a `skill-tree` directive that isn't alone in its paragraph, or names a
  tree that isn't staged; a staged tree that doesn't match `treeSchema`, or
  whose icons aren't all staged; an icon or tree that no page uses; any
  other leaf directive; and a `skill-tree` directive on a session page or
  the landing page.
- **check-site** allows the tree's markup (below) inside
  `.sl-markdown-content`, and nothing more:
  - the elements `figure`, `svg`, `defs`, `clipPath`, `circle`, `path`,
    `marker`, `g`, `image`, `title`, and the list's `details`, `summary`,
    `ul`, `li`, `p`, `strong`, and `span`;
  - the classes `portal-tree*`;
  - the attributes the plugin writes, with `href` on an `image` only to
    `<base>/trees/<hash>/<n>.webp` that exists, and ids only of the form
    `portal-tree-<hash8>-…`;
  - one more inline style: `--portal-tree-min:<n>px` on the tree's `svg`.

  It also checks each tree's icons against the budget, and fails on a
  staged tree folder no page uses.
- **Budget:** each icon under 40 KB, and a tree's icons under 1 MB
  together. The page stays under the existing 250 KB.

### Staging

`stage-content` copies each `assets/trees/<hash>/tree.json` to
`src/content/trees/<hash>.json`, and the icons to
`public/trees/<hash>/`. Both are git-ignored. The tree data isn't served
as a file: the page shows all of it already. No deploy change: the sparse
checkout covers `/assets/`.

### The site

A Sätteri mdast plugin (`src/integrations/skill-trees.mjs`, registered
before Starlight) replaces each `skill-tree` directive with static HTML,
built from the staged tree at build time:

```html
<figure class="portal-tree">
  <p class="portal-tree__totals">Ember 3 · Frost 1 · 4 of 18 skills taken</p>
  <div class="portal-tree__frame" role="group" aria-label="The Lantern Path, as a tree" tabindex="0">
    <svg class="portal-tree__svg" viewBox="0 0 758 878" style="--portal-tree-min:607px" aria-hidden="false">
      <defs><clipPath id="portal-tree-3f2a91c0-clip" clipPathUnits="objectBoundingBox">…</clipPath><marker …/></defs>
      <path class="portal-tree__link portal-tree__link--lit" d="…" />
      <g class="portal-tree__skill portal-tree__skill--taken" tabindex="0" role="img"
         aria-label="Kindle, taken" data-skill="portal-tree-3f2a91c0-1">
        <circle …/><image href="/iridian-portal/trees/3f2a…/1.webp" clip-path="url(#portal-tree-3f2a91c0-clip)" …/>
      </g>
      …
    </svg>
  </div>
  <details class="portal-tree__list">
    <summary>Every skill, as a list</summary>
    <ul>
      <li id="portal-tree-3f2a91c0-1"><strong>Kindle</strong> <span class="portal-tree__state">Taken</span>
        <span class="portal-tree__values">Ember 1</span><p>First paragraph.</p><p>Second paragraph.</p></li>
      …
    </ul>
  </details>
</figure>
```

- **The drawing** is one SVG per tree. Each connection is a path from
  centre to centre, trimmed at both rings, with a small arrowhead at the
  target. A connection with a control point is a quadratic curve through
  it. A dotted one is dashed. Each skill is a ring and its icon, clipped to
  a circle. There are no labels on the tree; the name is in the tooltip.
- **State is never colour alone:**
  - *taken*: a thick brass ring with a soft glow, the icon in full colour;
  - *available*: a thin iridian ring, the icon in full colour;
  - *locked*: a faint dashed ring, the icon in greyscale and dimmed.

  Connections: *lit* in brass, *open* in iridian, *dim* faint. All from
  theme tokens, in both modes, with every ring meeting 3:1 against the
  page.
- **Size.** The SVG is as wide as the column, but never narrower than
  80% of its natural width (`--portal-tree-min`). Below that, the frame
  scrolls sideways, and the page doesn't. On a desktop the real tree fits,
  or nearly. At 360 px it scrolls, with its icons at about four-fifths of
  their size in the tool. The frame is focusable, so a keyboard can scroll
  it.
- **The list** is a collapsed native disclosure, with no JavaScript. It's
  what a screen reader, a reader without JavaScript, and Pagefind's search
  see. It's also the tooltip's source. Skills are listed top to bottom,
  then left to right, and the SVG's tab order is the same.
- **The totals line** leaves out resources no taken skill grants. With
  nothing taken, it reads `0 of 18 skills taken`.

### The tooltip

A small module, `src/scripts/skill-tree.js`, loaded only on pages with a
tree, from the `MarkdownContent` override, bundled into `_astro/` like the
link previews script.

- **The card** uses the link preview card's look and placement. Move
  `anchorRect`, `topBound`, `place`, and the card's base styles into a
  shared module (`src/scripts/card.js`) and a shared class, and use them
  from both scripts. **Don't change link previews' behaviour:** re-run its
  browser checks in Chromium and WebKit after the move.
- **Its content**, built with `createElement` and `textContent` only, from
  the skill's list item: the name, the resource values, and the
  description's paragraphs. At most 20 rem wide; tall descriptions scroll
  inside the card (at most 60% of the viewport's height).
- **Mouse:** opens after about 300 ms of hover on a skill, and closes
  about 200 ms after the pointer leaves both the skill and the card.
- **Keyboard:** opens when a skill gets visible focus, closes on blur or
  Escape. While open, the skill has `aria-describedby` pointing at the
  card.
- **Touch:** a tap on a skill opens its card, and a tap on another skill
  moves it. A tap elsewhere, a scroll of the page or the frame, or Escape
  closes it. Nothing navigates, so none of the link previews' two-tap
  logic is needed. iOS still reports a tap as a mouse click, so treat a
  click as a tap when the last pointer down was a touch, as link previews
  does.
- Without JavaScript, the skills have no card, and the list still has
  everything.

### The writers

- **`CLAUDE.md`'s publication policy** gains a **Skill trees** bullet
  under "Voice and form": a page embeds a tree (`![[Tree.json]]`) only
  when its own note embeds it and a `tree <file>: publish` ruling names it;
  without one the tree is held. A tree is a claim, like an image: the
  ruling is the DM saying the whole tree may be shown. The page's prose
  doesn't restate the skills; the tree shows them.
- **`/sync-portal`** (`.claude/skills/sync-portal/SKILL.md`): the same
  rule, in its embeds section.
- **The vault's `/portal-page`** lives in the vault (SPEC §5.14). It needs:
  the helper's `context` listing the note's trees and their status, as it
  lists images and files; its `check` reporting `trees:*` codes; and the
  skill knowing the `tree` ruling. With the DM's go-ahead, make these in
  the vault in the same change, and run the helper's `refresh` and `check`
  against the real vault (counts only) before pushing.

### Updating the tree

1. The player spends a point; the DM records it in the tool (or imports the
   player's export) and exports the JSON.
2. The DM overwrites the vault's file, under the same name, and commits.
3. The next `/portal-page` pass (its `refresh`), `/ingest-session`'s
   publishing step, or a CI sync recompiles the page. No Claude writing,
   and no re-queue. The DM pushes when the session says so, as always.

If the file is renamed, its ruling and its embed must follow.

## Privacy and checks, in short

| Risk | Guard |
| --- | --- |
| A skill that gives away what the party hasn't seen | The `tree` ruling is the DM's call on the whole tree; no ruling, no tree |
| A hidden or real name in a skill's text | The page checks read the tree's text as the page's |
| A vault file name in the output | Hash-named folders, icons by position; the tool's image names are never read |
| Editor state, account data, or news in the export | Only the fields in "The tool's format" are read; the rest never reaches the content repo |
| Script in an icon | PNG, JPEG, and WebP only, re-encoded by sharp; SVG refused |
| Script or markup in a description | Plain text, rendered with `textContent` and as escaped text |
| A tool feature drawn wrongly | Unsupported features hold the page, with a reason |
| Logs naming skills | Scripts here print counts and codes only |

## Files

| File | Change |
| --- | --- |
| `scripts/lib/skill-trees.mjs` | New: `readTree`, the normalizer, icon encoding, the hash |
| `scripts/lib/images.mjs` | Index tree JSON files; resolve tree embeds |
| `scripts/lib/policy.mjs` | The `tree` ruling |
| `scripts/compile.mjs` | Tree embeds to directives; `trees:*` codes |
| `scripts/sync.mjs`, `scripts/sync-local.mjs` | Write and prune `assets/trees/` |
| `scripts/check.mjs` | Tree text as page text; the `trees:*` codes |
| `scripts/stage-content.mjs` | Stage tree data and icons |
| `scripts/check-site.mjs` | The allowlist, the inline style, the icon checks and budget |
| `src/lib/skill-tree.mjs` | New: `treeSchema`, `skillStates`, `treeTotals` |
| `src/integrations/skill-trees.mjs`, `astro.config.mjs` | New: the plugin, registered before Starlight |
| `src/integrations/content-guard.mjs` | The guard rules |
| `src/scripts/skill-tree.js`, `src/scripts/card.js`, `src/scripts/link-previews.js` | The tooltip; the shared card |
| `src/components/MarkdownContent.astro` | Load the tooltip script on pages with a tree |
| `src/styles/portal.css` | The tree, its states, the frame, the card |
| `.gitignore` | `src/content/trees/`, `public/trees/` |
| `CLAUDE.md`, `.claude/skills/sync-portal/SKILL.md` | The writers' rule |
| Fixture world and fixture Policy | An invented tree (below), its note, a `tree` ruling, and a held tree |

## Tests

- **Fixtures.** An invented *Lantern Path* for Wren Ashdown, made with the
  tool or by hand in its format: about eight skills with tiny generated
  PNG icons; two resources; one skill of each state; a curved connection
  and a dotted one; an `all` override; a root with no points; one skill
  whose image is a tool path. Plus an unsupported tree (a
  `mutuallyExclusive` connection), an SVG-icon tree, and a tree with no
  ruling.
- **`readTree`:** the fields kept and dropped (no news, no account, no
  image file names in the output); coordinates moved to the padding;
  descriptions split into paragraphs; each `trees:*` code; the hash stable
  for the same input and changed by one point.
- **State and totals:** `one` and `all`, an override, a root with and
  without points, lit, open, and dim connections; totals with values times
  points.
- **Policy:** a `tree` ruling in the file and in frontmatter; a hold beats
  a publish; an ambiguous publish publishes nothing; a ruling that names no
  tree is counted.
- **Compile and check:** a published tree becomes its directive; a held
  one, a plain link, a hand-written directive, and a tree not in the note
  each hold the page; a hidden fixture name in a description holds the
  page; a real fixture name fails.
- **Sync and local mode:** a changed tree gets a new folder and the old
  one is removed, with no Claude call and no re-queue.
- **Guard and check-site:** a directive naming an unstaged tree, a stray
  icon, an icon outside the tree folders, a markup class outside the
  allowlist, and an icon over budget each fail.
- **Site** (`npm run build:fixture && npm run test:site`): the fixture
  tree's page has the SVG, the totals, and the list; each state's class
  appears; icons are hash-pathed and exist; no fixture file name appears
  in `dist/`; the page at 360 px has no horizontal scroll outside the
  frame.
- **The behaviour by hand**, in Chromium and WebKit, in both themes:
  hover, keyboard focus and Escape, touch (open, move, tap away, scroll
  away), a skill near each edge, a long description, the frame scrolling
  at 360 px, reduced motion, and no JavaScript. Then link previews' own
  checks, unchanged. Screenshots of real content aren't committed.

## Done when

- The real tree's page is live, linked from the hero's page, with every
  skill, connection, and icon where the tool draws them. The DM compares
  the two side by side.
- The DM updates the tree in the vault (a point spent), refreshes, and
  pushes; the live page shows the new state and totals, with no hand edits
  in the content repo.
- Tooltips work on the live site with a mouse, a keyboard, and a phone,
  and the DM has checked them on a phone.
- At 360 px the tree scrolls inside its frame and the page doesn't.
  Lighthouse accessibility is at least 95 on the tree's page.
- `npm test`, `npm run build:fixture && npm run check:site && npm run
  test:site`, and `sync-local --generator stub --budget 0 --preflight`
  against the real repos (STATUS **Carried forward**, General) all pass.
- The vault's `/portal-page` changes are in, with the DM's go-ahead, and
  the helper's `refresh` and `check` pass.
- `STATUS.md` records how each point was checked.

## Out of scope

- Spending points on the portal, or any editing. The tool is where points
  are spent.
- What the resources do in play (bonuses computed from the totals). That
  belongs in the page's prose, if anywhere.
- The tool's background images, skill-name labels, and its own icon set.
- `mutuallyExclusive` connections, exclusive skills, and required points.
  They hold the page until there's a tree that uses them and a decision on
  how to draw them.
- A history of which point was spent when.
- Link previews for skills, or links into a skill from other pages.

## When it lands

- `STATUS.md`: a dated **Update** section with how it was checked and the
  review rounds; mark the row in **Future features** done; add any
  `/portal-page` follow-up to **Carried forward**.
- `SPEC.md`: fold into §3.5 (trees as claims), §5.1 (`assets/trees/`),
  §5.2 (the tree, its tooltip, check-site, and the budget), §5.6 (tree
  embeds), §5.9 (the checks), §5.11 (the `tree` ruling), and §5.14 (the
  helper's `context` and `check`), with a dated line in §2 and a row in
  §1's decisions table.
- This spec: set its status to **Built**, with the date. Update the table
  in `docs/specs/README.md`.
