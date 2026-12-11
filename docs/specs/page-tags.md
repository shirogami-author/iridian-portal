# Page tags

**Status:** Not started. Recorded 2026-12-10.
**Depends on:** nothing. The [tag board](tag-board.md) depends on this.
**SPEC sections:** §3 (publication policy; tags are claims), §5.1 (content
format), §5.2 (site), §5.6 (compiler), §5.8 (generator), §5.9 (checks),
§5.11 (Portal Policy), §5.14 (the `/portal-page` helper's interface).

## The request

A reader asked for tagging beyond "ally, foe, acquaintance". Today a page
has one category, from a fixed list. This adds **tags**: any number per
page, beside the category, that say more about the subject, such as
"Deceased", "Merchant", "Noble", or "Lantern Company".

## Decisions (DM, 2026-12-10)

- **Tags sit beside the category.** The category stays as it is (one per
  page, the fixed list in SPEC §5.1). Tags are extra, and any non-session
  page may have them.
- **The DM keeps the list of tags in the Portal Policy**, as global rules.
  A page may use only a tag on that list. The public repo knows the format
  of a tag, never the list.
- **Each tag may have a one-line blurb**, shown on its tag page and the tag
  index ([tag board](tag-board.md)).
- **Whoever writes the page assigns tags, with evidence.** A tag is a claim,
  like a description: the page's writer (a `/portal-page` session with the
  DM, or the CI generator) adds a tag only when SPEC §3.2's evidence
  supports it. In `/portal-page`, the DM confirms tags in the interview, as
  with any uncertain claim. There's no new ruling type for assigning tags.

## Why tags need care

A tag can give away as much as a page's text. "Deceased" on someone the
party believes alive, "Lantern Company" on a member the party hasn't
unmasked, or "Traitor" on anyone, is a spoiler in one word. So:

- tags are claims under SPEC §3.2, needing evidence like any sentence;
- the vault's own `tags:` frontmatter is never a source for them (SPEC §3.3:
  vault tags aren't evidence, and can be spoilers);
- a tag the DM defines but no published page uses never reaches the site,
  since its existence alone could hint at what's coming;
- tag labels and blurbs meet the hidden-name and real-name checks.

## What exists today

- `src/lib/model.mjs`: `CATEGORIES`, `PAGE_FIELDS`, `SOURCE_FIELDS`,
  `portalFields(z)`, and `pageSchema(z)`. The compiler, the generator's
  `formatPage` calls, the session publisher, and the build guard all derive
  from `PAGE_FIELDS` or `SOURCE_FIELDS` (as the `effect` field showed,
  STATUS M7, Update 2026-12-07).
- `scripts/lib/policy.mjs`: `parsePolicy` keeps only top-level bullets that
  match the grammar. Global rules match `GLOBAL` and `PARTY`. `image <file>:`
  and `file <file>:` rulings show the `<kind> <name>: <value>` shape.
  `policyForGenerator` builds the generator's copy of the Policy.
- `scripts/lib/generator.mjs`: `partySource` applies the Policy's `party`
  rules to sources without Claude. That's the model for applying the tag
  list.
- `scripts/check.mjs`: `pageText` already reads every frontmatter value, so
  a `tags` list on a page meets the hidden-name and real-name checks with
  no change. Generator mode runs schema, structure, links, and registry.
- `scripts/stage-content.mjs` copies `docs/`, `assets/images/`, and
  `assets/files/`; the deploy's sparse checkout covers `/docs/` and
  `/assets/`.
- `src/components/PageTitle.astro` shows the badges and "Also known as"
  under the title, outside the content area.

## Design

### The Policy rule

A global rule in `DM Notes/Portal Policy.md`, one tag per line, in the
`<kind> <name>: <value>` shape of the `image` and `file` rulings:

```markdown
## Global rules
- tag Deceased: Those the party knows to have died.
- tag Merchant
- tag Lantern Company: Members of the company, as far as the party knows.
```

- The label is everything between `tag ` and the first colon (or the end
  of the line). A label is plain text: no links, no colons, no Markdown,
  at most 40 characters. The blurb, if any, is one line of plain text.
- Two rules whose labels slugify the same (`slugify` in `model.mjs`) are an
  error: the second is dropped and counted in the report.
- `tag` rules live in the Policy file only, like other global rules. A
  note's `portal` frontmatter can't carry one (SPEC §5.14 step 4).
- **A `tag` rule re-queues nothing.** Adding a tag doesn't touch any page;
  pages pick it up when they're next written. Changing a blurb changes only
  the tag data (below). Removing a tag removes it from every page, without
  Claude (below).
- `parsePolicy` returns them as `tags: [{ label, slug, blurb }]`, with a
  `tag` count. `policyForGenerator` keeps them, so the generator sees the
  list.

### The field

`tags` joins `PAGE_FIELDS` (and so `SOURCE_FIELDS`): a list of tag labels.

```yaml
---
title: Orla Venn
description: A Harrowgate sea captain who lent the company a boat.
category: ally
tags: [Merchant, Lantern Company]
---
```

- `portalFields(z)`: `tags: z.array(singleLine).optional()`, with each
  label within the format above.
- `pageSchema`: session pages and the landing page can't have `tags`; a
  page's tags are distinct by slug, at most 8.
- The writer uses the Policy's label. The tooling rewrites a label that
  matches a Policy tag case-insensitively to the Policy's spelling.

### Applying the list without Claude

Next to `partySource`, a `tagSource(text, tags)` step runs on every source
before it's compiled, on every run, in both paths:

- a tag that's on the Policy list stays, in the Policy's spelling;
- a tag that isn't (a typo, a retired tag, or a vault tag copied by
  mistake) is **dropped**, and counted (`tags:dropped`, a warning).

Dropping is the safe direction: the page publishes less. It also means
retiring a tag in the Policy takes it off every page on the next run. The
generator-mode check and the helper's `check` report the same warning, so
a writer can fix the source before it's applied.

### The tag data

The site needs the labels and blurbs, but the Policy is private. So the
sync writes **`assets/tags.json`** to the content repo, built after the
final check:

```json
{ "tags": [ { "label": "Lantern Company", "slug": "lantern-company", "blurb": "Members of the company, as far as the party knows." } ] }
```

- It lists **only tags that at least one published page uses**. A tag no
  page uses isn't written.
- It's rewritten on every run, and committed only when it changes.
- `stage-content` copies it to `src/content/tags.json` (git-ignored, like
  the rest of the staged content). No deploy change is needed: the sparse
  checkout already covers `/assets/`.
- Local mode (`sync-local`) and the vault's helper write it the same way,
  since they share the sync's phases.

### Checks

- **Schema:** the field rules above (`schema:tags`).
- **Hidden and real names on pages:** already covered, since `pageText`
  reads the `tags` list.
- **The tag data:** `check.mjs` reads each label and blurb in
  `assets/tags.json` as global text. A real name fails. A hidden-name-list
  entry that's registered for no note fails; one registered for some other
  note is a `warning:shared-name`. A failing blurb is dropped from the data
  (and counted); a failing label holds every page that uses it, as a
  possible leak (dropped, not reverted, SPEC §5.9). The report and the
  helper's output print counts and, privately, the tag.
- **The build guard** (`src/integrations/content-guard.mjs`) refuses a page
  tag that isn't in the staged `tags.json`, a `tags.json` entry no page
  uses, a malformed `tags.json`, and a missing `tags.json` when any page
  has tags (`structure:tags`). With no tags anywhere, the file may be
  absent.

### The site

- `PageTitle.astro` shows a page's tags after its badges: each a small
  chip, in its own list (`aria-label="Tags"`), visually distinct from the
  category badge. Until the [tag board](tag-board.md) lands, chips are
  plain text; with it, each links to its tag page.
- Nothing else on the site changes in this spec.

### The writers

- **`CLAUDE.md`'s publication policy** gains a short **Tags** paragraph
  under "Names, titles, and links" or "Voice and form": tags come only from
  the Policy's `tag` list; each tag is a claim needing §3.2 evidence; the
  vault's own tags are never a source; when in doubt, leave it off (an
  untagged page is always fine); a tag the evidence doesn't settle is a
  question for the DM, with the proposed answer being the tag itself.
- **`/sync-portal`** (`.claude/skills/sync-portal/SKILL.md`): document the
  `tags` field and the rule above in its frontmatter section.
- **The vault's `/portal-page`** lives in the vault, so this repo can't
  change it. Tell the DM what it needs (SPEC §5.14's interface rule): the
  helper's `context` output should list the Policy's tags; the skill's
  interview should propose tags with their evidence, as it does for any
  uncertain claim; and its drafts may carry `tags`. Check the change
  against the helper with a `refresh` and a `check` on the real vault
  (counts only) before pushing, as `STATUS.md`'s **Carried forward**
  (General) asks.

## Privacy and checks, in short

| Risk | Guard |
| --- | --- |
| A tag that spoils (a hidden status, faction, or role) | Evidence rule for writers; the DM confirms in `/portal-page`; leave it out when in doubt |
| A vault tag copied onto a page | Not on the Policy list, so dropped before compiling |
| A tag defined in advance hinting at what's coming | Only tags in use reach `tags.json` and the site |
| A hidden or real name in a label or blurb | The page checks (labels) and the tag-data check (labels and blurbs) |
| Logs naming tags | Scripts here print counts only |

## Files

| File | Change |
| --- | --- |
| `src/lib/model.mjs` | `tags` in `PAGE_FIELDS`, `portalFields`, `pageSchema`; a tag-label format |
| `scripts/lib/policy.mjs` | Parse `tag` rules; keep them in `policyForGenerator` |
| `scripts/lib/generator.mjs` | `tagSource`, applied where `partySource` is |
| `scripts/sync.mjs`, `scripts/sync-local.mjs` | Apply `tagSource`; write `assets/tags.json`; report counts |
| `scripts/check.mjs` | The tag-data check; `tags:dropped` warnings |
| `scripts/stage-content.mjs` | Stage `assets/tags.json` |
| `src/integrations/content-guard.mjs` | The guard rules above |
| `src/components/PageTitle.astro`, `src/styles/portal.css` | Tag chips |
| `.gitignore` | `src/content/tags.json` |
| `CLAUDE.md`, `.claude/skills/sync-portal/SKILL.md` | The writers' rules |
| Fixture world and fixture Policy | Invented `tag` rules (one unused, one with a blurb), tagged pages, and a source with an unknown tag |

## Tests

- **Policy:** labels with and without blurbs, a colliding slug, a malformed
  label (a link, a colon, too long), a `tag` in a note's frontmatter
  (refused), and the generator's copy keeping them.
- **Schema:** `tags` on a session page or the landing page fails; duplicate
  tags fail; more than 8 fail.
- **`tagSource`:** keeps listed tags in the Policy's spelling, drops the
  rest, and counts them; leaves pages without tags unchanged.
- **Tag data:** only used tags are written; an unused tag is absent; a
  hidden name in a blurb drops the blurb; a hidden name in a label holds
  its pages; a real name in either fails.
- **Guard:** a page tag missing from `tags.json`, an unused entry, a
  malformed file.
- **Sync and local mode:** removing a `tag` rule takes the tag off pages
  with no Claude call, and re-queues nothing.
- **Site:** the fixture's tagged page shows its chips; the unused fixture
  tag appears nowhere in `dist/`.

## Done when

- The DM adds a `tag` rule, a page written with that tag reaches the live
  site with its chip, and an unused tag doesn't.
- Removing the rule takes the tag off the page on the next run.
- `npm test`, `npm run build:fixture && npm run check:site && npm run
  test:site`, and `sync-local --generator stub --budget 0 --preflight`
  against the real repos (STATUS **Carried forward**, General) all pass.
- The DM has the `/portal-page` changes, or they're made with the DM's
  go-ahead, and the helper's `refresh` and `check` pass.
- `STATUS.md` records how each point was checked.

## Out of scope

- Browsing by tag: that's the [tag board](tag-board.md).
- Tag hierarchies, tag aliases, and renaming a tag in place. A rename is a
  retire plus an add, and pages regain it when they're next written.
- Backfilling tags onto every published page at once. Tags arrive as the
  DM works through pages; a backlog pass can add them later.
- Pagefind search filters by tag.

## When it lands

- `STATUS.md`: a dated **Update** section with how it was checked and the
  review rounds; mark the row in **Future features** done; add any
  `/portal-page` follow-up to **Carried forward**.
- `SPEC.md`: fold into §3 (tags as claims), §5.1 (the field and
  `assets/tags.json`), §5.2 (chips), §5.6 or §5.7 (applying the list),
  §5.9 (the checks), §5.11 (the `tag` rule), and §5.14 (the helper's
  `context`), with a dated line in §2.
- This spec: set its status to **Built**, with the date. Update the table
  in `docs/specs/README.md`.
