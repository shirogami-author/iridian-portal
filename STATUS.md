# Implementation status

Progress against [`SPEC.md`](SPEC.md), plus findings to carry into later
milestones.

> **This file is public.** Like everything in this repo, it must never contain
> campaign secrets, unrevealed names, real-world names of players, or excerpts
> of DM-only material. Keep findings about the tooling, not the campaign.

## Milestones

| Milestone | Status | Completed |
| --- | --- | --- |
| M1: Live skeleton, hardened | **Done** | 2026-11-28 |
| M2: Content model, compiler, and site rendering | **Done** | 2026-11-28 |
| M3: Sanitizer, registry, and session recaps, published by hand | **Done** | 2026-11-30 |
| M4: Nightly pipeline, without Claude | **Done** | 2026-11-30 |
| M5: Claude generator, with the DM as the gate | **Done** | 2026-12-02 |
| M6: Auditor and automatic publishing | **Deferred** (SPEC §2, 2026-12-02) | |
| M7: The Iridia look | **Done** | 2026-12-02 |
| M8: Interactive bootstrap and operations | Not started (**next**) | |

### Future features

Features a reader of the portal asked for, recorded on 2026-12-10 after an
interview with the DM. They aren't milestones: each can be built at any
time, on its own, from its spec in [`docs/specs/`](docs/specs/README.md).
When one lands, it gets a dated **Update** section like other work here,
and its spec is folded into SPEC.md. Four rows came from the DM
(2026-12-19): secrets for the players to find, chosen from a list of
pitches. Seal words, also from the DM, followed on 2026-12-23.

| Feature | Spec | Depends on | Status |
| --- | --- | --- | --- |
| Link previews: a card with the target's title, category, description, and portrait on links in page text | [`link-previews.md`](docs/specs/link-previews.md) | Nothing | **Done** 2026-12-11 (M7, Update 2026-12-11) |
| Page tags: tags beside the category, from the DM's list in the Policy, assigned with evidence | [`page-tags.md`](docs/specs/page-tags.md) | Nothing | Not started |
| Tag board: a page per tag, and a `/tags/` board filtering every page by tags and category | [`tag-board.md`](docs/specs/tag-board.md) | Page tags | Not started |
| Skill trees: a hero's skill tree, drawn read-only in a page with its progress and tooltips (recorded 2026-12-14) | [`skill-trees.md`](docs/specs/skill-trees.md) | Nothing | **Built** 2026-12-14 (M7, Update 2026-12-14); the real tree's page waits on the DM (Carried forward, General) |
| Effects that spread: links, preview cards, search results, and tab titles of a corrupted page catch its corruption (recorded 2026-12-19) | [`effects-that-spread.md`](docs/specs/effects-that-spread.md) | Nothing | **Done** 2026-12-21 (M7, Update 2026-12-21) |
| More page effects: `shifting`, `scorched`, and `waterlogged` (recorded 2026-12-19) | [`more-page-effects.md`](docs/specs/more-page-effects.md) | Nothing | **Built** 2026-12-23 (M7, Update 2026-12-23); the first real page with one waits on the DM (Carried forward, General) |
| The archive's voice: the site's interface text in an anonymous archivist's voice, and a console note (recorded 2026-12-19) | [`archive-voice.md`](docs/specs/archive-voice.md) | Nothing | Not started |
| Hidden records: unlisted pages, secret doors, words of power in the search box, and sealed records (recorded 2026-12-19) | [`hidden-records.md`](docs/specs/hidden-records.md) | Nothing | **Built** 2026-12-22 (M7, Update 2026-12-22); the first real hidden pages wait on the DM (Carried forward, General) |
| Seal words: a phrase that opens a sealed record, apart from the one that finds it in the search box (recorded 2026-12-23) | [`seal-words.md`](docs/specs/seal-words.md) | Hidden records | Not started |

## M1: Live skeleton, hardened

### Delivered

- **Site** (this repo): Astro 7.4.13 and Starlight 0.43.2 on Node 26 LTS
  (`.nvmrc`), with `site` and `base: '/iridian-portal'` and the title
  "The Iridian Portal".
  - `astro.config.mjs`: a no-op integration named `@astrojs/sitemap` stops
    Starlight from adding the real one.
  - `src/route-middleware.mjs`: strips Starlight's `<link rel="sitemap">` and
    pins exactly one `noindex, nofollow` robots tag on every page, including
    the 404 page.
  - `src/content.config.mjs`: the docs collection with the stock
    `docsSchema()`. The portal schema extends it in M2.
  - `public/favicon.svg`: a generic placeholder icon.
- **Scripts**:
  - `scripts/stage-content.mjs <content-checkout>`: copies `docs/` into the
    git-ignored `src/content/docs/`. Refuses symlinks and an empty tree, and
    prints counts only.
  - `scripts/check-site.mjs [dist]`: a post-build privacy check. Each HTML
    page must have exactly one robots tag, and it must be the noindex one.
    There must be no sitemap link, no sitemap file, and no robots.txt. Prints
    counts only, unless run with `--verbose`.
  - Both scripts report file-system errors by error code only, so page paths
    stay out of public logs.
- **`.github/workflows/deploy.yml`**:
  - runs on `push` to `main` and on `workflow_dispatch`, never on
    `pull_request`;
  - sparse-checks out `/docs/` and `/assets/` of the content repo (non-cone
    mode, so no root files);
  - runs `astro build --silent`, with its log kept in `$RUNNER_TEMP`;
  - runs `check-site`, then `upload-pages-artifact` (`retention-days: 1`),
    then `deploy-pages`;
  - runs the build job only from `main`, in the `content-read` environment;
  - pins every action to a SHA.
- **Content repo** (`iridian-portal-content`, private):
  - the §5.1 folder skeleton (empty folders kept with `.gitkeep`);
  - `docs/index.mdx`, the hand-written welcome page (Starlight `splash`
    template);
  - `.github/workflows/dispatch-deploy.yml`, which runs `gh workflow run
    deploy.yml` with `PORTAL_DISPATCH_TOKEN`;
  - `README.md` and `.gitignore`.
- **State repo** (`iridian-portal-state`, private): created, empty.
- **`README.md`**: the four repos, how deploys work, secrets, local
  development, taking a page down, stopping everything, and the hardening.

### Repository settings applied

All of these were set through the GitHub API, so none of them is in git.

| Repo | Setting |
| --- | --- |
| portal | Branch protection on `main`: no force pushes, no deletion, `enforce_admins` on. No required reviews or status checks yet. |
| portal | Fork pull-request workflows need approval: `all_external_contributors`. |
| portal | Default `GITHUB_TOKEN` is read-only, and can't approve pull requests. |
| portal | Actions must be pinned to SHAs (`sha_pinning_required: true`). |
| portal | Pages source is GitHub Actions. The `github-pages` environment allows `main` only. |
| portal | `content-read` environment, which allows `main` only and holds `CONTENT_READ_KEY`. |
| portal | Actions artifact and log retention is 14 days. |
| content | Default `GITHUB_TOKEN` is read-only. Issues and projects are off. |
| state | Issues and projects are off. |

### Secrets and keys

The DM created these. The auto-mode classifier blocks Claude from creating
credentials.

| Secret | Where | Deploy key |
| --- | --- | --- |
| `CONTENT_READ_KEY` | portal, `content-read` environment | read-only on content |
| `PORTAL_DISPATCH_TOKEN` | content, repo-level | (fine-grained PAT: Actions read and write, portal only) |
| `CONTENT_WRITE_KEY` | vault, repo-level | write on content |
| `STATE_WRITE_KEY` | vault, repo-level | write on state |

### Verification (2026-11-28)

- A push to content `main` dispatched `deploy.yml` without touching this
  repo, and the change appeared on the live site.
- A manual `gh workflow run deploy.yml` succeeded, with no warning
  annotations.
- On the live site, the index and 404 pages each have exactly one
  `noindex, nofollow` tag and no sitemap link. `sitemap-index.xml`,
  `sitemap-0.xml`, and `robots.txt` all return 404.
- The public deploy log shows counts only: "staged 1 page(s)",
  "Build passed: 2 HTML page(s)", and a check-site pass.
- Two rounds of independent review (Opus, medium effort). Round 2 found
  nothing significant.
- No campaign content or real names in either repo.

### Where M1 differs from the spec

The spec was updated to match.

- **Pages actions:** `configure-pages` v6, `upload-pages-artifact` v5, and
  `deploy-pages` v5. These are the current Node 24 majors; the spec named v5,
  v4, and v4.
- **`CONTENT_READ_KEY`** is an environment secret, not a repo secret. The
  environment's `main`-only policy is enforced by GitHub, so a branch can't
  read the key by editing the workflow. §4.3 was updated.

## M2: Content model, compiler, and site rendering

### Delivered

- **The content model** (`src/lib/model.mjs`), shared by the site and the
  sync scripts:
  - the fixed categories, the folder for each, the two campaigns, and the
    acts (`Act 1`, `Act 1.5`, `Act 2`, with folders `act-1`, `act-1-5`,
    `act-2`);
  - `portalFields(z)`, which extends Starlight's `docsSchema` in
    `src/content.config.mjs`;
  - `pageSchema(z)`, the strict schema for one compiled page: no field
    outside §5.1, and the rules that tie fields to categories (only sessions
    have `session`, `campaign`, `act`, and `summary`; only main-campaign
    sessions have an act; only places have a region; the landing page has no
    category);
  - `slugify` and `expectedSlug`: a page's path must be its category's folder
    (plus region, or act) and its slugified **title**.
- **Frontmatter** (`src/lib/frontmatter.mjs`): a strict reader for a small
  YAML subset (quoted and plain strings, numbers, dates, booleans, lists) and
  a writer that emits JSON-quoted strings. Anything YAML could read another
  way (`null`, `1e3`, `a: b`, `x # y`, nested maps, block scalars, comments)
  is refused rather than guessed at, so the guard sees what Astro sees.
- **Page rules** (`src/lib/page-rules.mjs`), shared by the guard and the
  checks: schema, folder and slug, DM-only markers (`[!secret]`, "DM Notes",
  "DM only", planning headings, `(planning)`, `%%`), raw, escaped, or
  entity-encoded `[[`, leftover callouts, tags, `.md` paths, inline HTML
  outside a small allowlist (`br`, `hr`, `sup`, `sub`, `kbd`, `mark`, no
  attributes), any line that could open an HTML block, comments and other
  `<!…>` or `<?…?>` markup, external and relative links, link titles,
  reference-style links, unknown directives, ambiguous code
  (`structure:code`), and Markdown images (until M7).
- **The compiler** (`scripts/compile.mjs`, SPEC §5.6), minus images:
  - labeled links resolve through the manifest (case-insensitively, through
    renames) to site links, or fall back to the plain label;
  - bare links resolve when the target is a registry name or a structural
    title; otherwise the page is held (`links:bare-hidden`), except on
    deterministic pages;
  - a bare same-page `[[#Heading]]` is held unless the heading is on the page;
  - heading anchors only when the heading exists on the compiled target page,
    with ids computed the way github-slugger computes them;
  - callouts to asides, nested, with titles, fold markers, and CommonMark lazy
    continuation; `[!secret]` and unknown types are held;
  - embeds stripped and counted; fenced code left alone;
  - `description` and `summary` get plain labels;
  - `lastUpdated` changes only when the compiled page changes;
  - a page held for a formatting problem (`source:*`, an unknown callout
    type), or passed in `exclude`, keeps its last compiled version and stays
    a link target. A new held page is dropped, and so is any page held for a
    possible leak (`links:bare-hidden`, `callout:secret`) or whose manifest
    entry no longer publishes it, so an old copy can't undo a takedown.
    Reverted pages go through the checks again. A page whose slug changed in
    the same run is dropped, since its old slug isn't known;
  - the CLI rebuilds `docs/` in full, removes pages no source produced (and
    any `.mdx`), prints counts only, and exits 1 if any page was held.
- **The checks** (`scripts/check.mjs`, SPEC §5.9): schema (including
  duplicate titles and aliases, normalized), structure (the page rules plus
  vault folder paths from a private list), links (bare-hidden from the
  compiler; every internal link and anchor resolves), and registry (a title
  may not contain a vault name that isn't a registry name; every alias must
  be a registry name; deterministic pages are exempt). Generator mode runs
  exactly these. Full mode adds the hidden-name and real-name checks in M5;
  until then the two modes are the same. `--vault-names` and
  `--vault-folders` are required, so a forgotten flag can't skip a check.
- **Registry helpers** (`scripts/lib/names.mjs`): §5.5 normalization, and a
  registry file loader with a `structural` list.
- **The build-time guard** (`src/integrations/content-guard.mjs`): an Astro
  integration that runs the page rules on every staged page at the start of
  `astro build` and `astro dev`. It refuses `.mdx` outright, any other
  non-Markdown file (`.gitkeep` excepted), and symlinks. It logs counts only;
  `PORTAL_GUARD_VERBOSE=1` lists files locally.
- **`check-site.mjs`** now also reads each page's rendered `<main>` with a
  quote-aware tokenizer: no comment or other raw markup, no script, style,
  frame, form, link, or meta tag (except Expressive Code's own `_astro/`
  stylesheet and empty module script), no event handler, no URL outside the
  site (in any URL attribute, or `url(…)`), and no `[[` or `[!secret` in the
  text. Inside the Markdown content area it allowlists tags, attributes, and
  inline styles (Expressive Code's colour variables, Starlight's icon size,
  and table alignment), classes (`sr-only` only inside a heading anchor),
  ids (heading slugs, never Starlight's own), and checkbox inputs for task
  lists, so hidden text (`hidden`, `display:none`, `sr-only`) fails.
- **Site:**
  - the sidebar follows the content folders. The route middleware drops empty
    groups, labels region folders ("saltglass-coast" becomes "Saltglass
    Coast"), and sorts entity pages by title, ignoring a leading "The";
  - sessions are ordered by session number (the content schema gives session
    pages a sidebar order), under one group per act, and one group for
    Prison Break;
  - per-campaign session indexes at `/sessions/main/` and
    `/sessions/prison-break/` (`src/pages/sessions/[campaign].astro`), built
    from session frontmatter, grouped by act, with summaries;
  - session pages link to the previous and next session of their own
    campaign. Pagination is off on every other page.
- **The fixture world** (`test/fixtures/world/`): 21 invented page sources
  (landing, two heroes, the party, people, a foe published under a
  description, places in nested regions, an organization, an item, an event,
  lore, a deity, minor acquaintances, four main-campaign sessions over three
  acts, and two Prison Break sessions), a manifest with excluded, held, and
  renamed notes, a registry, vault names and folders, and a list of strings
  that must never reach the built site. `test/fixtures/bad/` holds six
  failing sources.
- **Tests** (`node:test`): 50 unit tests in `test/unit/`, and 9 site tests in
  `test/site/` that run on the built fixture site.
  `scripts/build-fixture-site.mjs` compiles, stages, and builds the fixture
  world.
- **`.github/workflows/ci.yml`**, on `push` and `pull_request`, with no
  secrets and `contents: read`: unit tests, a check that the guard fails a
  real build with each of two bad pages (a raw wikilink, and an HTML block
  hiding an event handler), the fixture build, `check-site`, and the site tests.
  Actions are pinned to the same SHAs as `deploy.yml`.
- **Content repo:** `docs/index.mdx` becomes `docs/index.md` (the splash
  template and hero go with it), and its README says pages are `.md` only.
  This is pushed before portal `main`, so the guard never sees the `.mdx`.

### Verification (2026-11-28)

Against M2's "Done when" criteria:

- **CI is green:** `ci.yml` passed on `main` at the M2 commit: 50 unit tests,
  both guard probes refused in a real build, the fixture build,
  `check-site`, and 9 site tests. `deploy.yml` passed on the same commit.
- **The fixture site renders correctly** (site tests on the built HTML):
  - resolved links carry the label as their text, including links through a
    rename, to a page published under a description, and with anchors;
  - links to excluded and held pages are plain labels;
  - tip, caution, and nested note asides render as Starlight asides;
  - every internal link and anchor resolves;
  - each session page's previous and next links stay within its campaign,
    across acts; entity pages have none;
  - both session indexes list their sessions in order, grouped by act;
  - the sidebar orders sessions by number and drops empty groups.
- **Search works:** Pagefind indexed every page (`page_count` matches the
  built pages), and the decompressed fragments hold fixture page text and
  URLs. Not exercised in a browser.
- **No hidden fixture name in the built site:** a site test searches every
  built file, with the Pagefind index decompressed, for the 11 strings in
  `hidden-names.json` (hidden titles and aliases, a renamed title, a heading
  that only the vault has).
- **Failing fixtures fail:** a bare hidden link, a `[!secret]`, and a bad
  category (plus a hidden title, a "DM Notes" heading, and an external link)
  are each held, alone, with the expected code, and no other page is
  affected.
- **Live site:** after the content repo's `index.md` change and the M2 push,
  `/`, `/sessions/main/`, and `/sessions/prison-break/` return 200 with the
  noindex tag, and the sitemap is still 404. The public deploy log shows
  counts only ("staged 1 page(s)", "Build passed: 4 HTML page(s)", and the
  `check-site` pass line).
- No campaign content or real names in either repo's diff.

### Review

Three rounds of independent review (Opus, medium effort), each with probes
through a real `astro build`:

1. **Round 1:** four ways to steer the guard's code detection into hiding raw
   HTML, comments, and external links; a bare `[[#Heading]]` printing a vault
   heading; held pages deleted instead of reverted; the registry title check
   off when a flag was forgotten; and smaller issues (escaped `[[`, lazy
   continuation, heading ids with entities, NBSP trimming). All fixed.
2. **Round 2:** HTML blocks opened by an allowed tag, comment-like markup
   (`<?…?>`, `<!…>`, CDATA), gaps in `check-site`'s regexes, and the new
   revert logic undoing a manifest takedown. All fixed; `check-site`
   rewritten around a tokenizer and an allowlist.
3. **Round 3:** nothing blocking. Inline code and task lists failed the new
   allowlist, and a code span across table cells hid an `sr-only` span. Both
   fixed, with fixtures and tests; content ids restricted to heading slugs.

### Findings

- **The guard can't be sure what Markdown treats as code or raw HTML.**
  Review showed that a line-by-line guess could be steered into hiding raw
  HTML, comments, and external links from the prose rules:
  - round 1: escaped backticks, ```` ```js``` ```` on one line, and fences
    indented four spaces or inside list items;
  - round 2: a line holding only an allowed tag (`<hr>`, `<br>`) opens a
    CommonMark HTML block, inside which backticks are not code, so
    `` `<img/onerror=…>` `` reached the built page; and `<?…?>`, `<!…>`, and
    CDATA, which browsers hide like comments, passed both layers.

  The guard now errs toward checking more: fences only at column 0, exact
  backtick runs, `structure:code` for escaped backticks, unclosed fences, and
  `:::` inside a fence, and `structure:html` for any line that could open an
  HTML block and for all `<!` and `<?` markup, and it strips code spans cell
  by cell, since a span can't cross a table `|` (round 3). `check-site` was
  rewritten from regexes to a tokenizer with an allowlist, so it no longer
  depends on guessing attribute syntax (`<img/onerror=…>`, `>` inside
  quotes, `xlink:href`, `ping`), and it refuses hidden text in table cells
  (`sr-only` outside a heading anchor). Each bypass is a regression test.
- **Wikilinks can't span lines or contain brackets** in Obsidian, and the
  compiler doesn't recognize them. The raw `[[` survives and the page is held,
  which is the safe outcome.
- **Bare session citations** (`([[Session 4]])`) aren't registry names, but
  §5.5 says session and index titles are never hidden names. The registry
  file therefore carries a `structural` list, and bare links to those titles
  pass. Their display text is the vault title ("Session 4").
- **Expressive Code** puts a stylesheet and a module script inside `<main>`
  next to the first code block. `check-site` allows exactly those two forms.
- **Rendered output differs in small ways from plain Markdown:** inline code
  is `<code dir="auto">`, and task lists render disabled checkbox inputs.
  The fixture world now has both, so the `check-site` allowlist is tested
  against them.
- **Smart punctuation:** the Markdown pipeline turns `'` into `’` in rendered
  text, so tests that compare rendered text must allow for it.
- **The splash landing page is gone:** the guard refuses `template` and
  `hero`, which aren't in the §5.1 schema. M7's landing page should be site
  code (a custom component), not frontmatter.
- **Branch protection status checks:** CI is not a required check, because
  `enforce_admins` is on and milestones are pushed straight to `main`; a
  required check would block those pushes.
- **`slugify` keeps ASCII only.** A title written entirely in a non-Latin
  script gets an empty slug and fails `schema:slug`. That holds the page,
  which is safe, but it would need a ruling or a code change.

## M3: Sanitizer, registry, and session recaps, published by hand

### Delivered

- **Shared helpers** (`scripts/lib/`):
  - `markdown.mjs`: line-level Markdown for vault notes (fences, ATX and
    multi-line setext headings, blockquote depth, a looser quote reader that
    sees through list markers, lazy continuation). Where it has to guess, it
    guesses toward removing more.
  - `vault.mjs`: reads a raw vault. It classifies every file from its path
    (dot folders, `CLAUDE.md`, non-Markdown, the Policy, `DM Notes` at any
    depth and in any case, index notes, entity and session kinds, unknown
    folders), and parses frontmatter with the strict M2 reader. A symlink, a
    duplicate title (case-insensitive), or frontmatter that doesn't parse
    (including a fence that is almost `---`) aborts the run.
  - `policy.mjs`: the Portal Policy parser for `known`, `real-names`, and
    `sweep-allow` lines. Only top-level bullets count. Lines in callouts,
    quotes, fences, and nested lists are ignored, and lines shaped like
    rulings that M3 doesn't read are counted as `other`.
  - `sessions.mjs`: recap extraction and the Session Index reader, shared
    by the session publisher and the registry.
- **`scripts/sanitize.mjs`** (SPEC §5.3): writes the flat sanitized view
  with the generated frontmatter (`kind`, `region_hint`, `aliases`,
  `session`, `act`, `campaign`, `legacy`, `encounter`). It optionally
  writes the hidden corpus, and prints counts by kind of removal. It goes
  beyond the spec in a few places (proposed change 1 below), and the
  self-check aborts on any DM-only marker, removable callout, or DM heading
  that survives anywhere: in a list item, an indented quote, a setext or
  HTML heading, a `player:` line, or invisible characters.
- **`scripts/publish-sessions.mjs`** (SPEC §5.4): one page source per played
  session, from both campaigns: the H1 title, the `## Recap` section
  verbatim with its provenance line, and the summary from the Session Index
  row. A recap that is missing, empty, or holds anything but paragraphs and
  lists (a callout, quote, heading, table, HTML, code, embed, or rule) is
  skipped, because deterministic pages skip the name checks. It updates the
  manifest (`deterministic` entries with both hashes and the vault SHA),
  removes sessions that no longer publish, and leaves `excluded` and `held`
  entries alone.
- **`scripts/registry.mjs`** (SPEC §5.5):
  - `build` reads the sanitized view only. It registers names from recap
    text, Session Index summaries (rows of played sessions only), and
    `known` rulings, and lists the source-3 candidates with their status
    (`hidden` or `auditor-confirm`) in a separate private file.
  - `finalize` reads the raw vault. It drops `DM Notes` names from the
    registry and adds every session and index title to the structural
    list. It writes the hidden-name list, the real-name list (`player:`
    values plus `real-names`), the vault names and folders for the checks,
    and `review.md`, the DM's list of names to approve, as Policy lines
    ready to paste.
- **`scripts/sync-local.mjs`** (SPEC §5.13): runs the deterministic steps in
  pipeline order. It writes the content and state repos on a fresh
  `sync/local` branch from `main` and commits them; it never writes `main`
  itself, and never writes the vault. Private outputs go to a temporary
  folder. It refuses to run:
  - when either repo is dirty, or an earlier `sync/local` isn't merged
    (both repos are checked before either is switched);
  - when any checkout or the output folder sits inside another (real paths,
    case-folded on macOS);
  - when the landing page would be removed.

  A page that fails a check is dropped for now; M4 adds reverting and held
  items.
- **`scripts/compile.mjs`**: the write step is now an exported
  `writeContent`, used by both the CLI and `sync-local`.
- **The fixture vault** (`test/fixtures/vault/`, 29 files, invented)
  mimics the real vault's patterns: nested and trailing callouts with lazy
  continuation, H2 and setext "DM Notes", "(DM only)" headings, comments,
  unknown callout types, "Not yet encountered" status notes, original-vault
  quotes, a location with no frontmatter, `player:` frontmatter, an index
  note with a browse list, a Session Index with a titled row and the Prison
  Break table, played, pending (with and without frontmatter), and
  recap-missing sessions, a DM Notes folder, and a Policy with a secret
  Reasons callout.
  The tests copy it to a temporary folder and add a `CLAUDE.md` and a
  `.claude/` skill there. Neither is committed, because Claude Code would
  load them while working in this repo.
- **Tests:** 91 unit tests (up from 50), adding `sanitize`, `policy`,
  `sessions`, `registry`, and `sync-local` suites, plus a `fakeVault`
  helper for small in-memory vaults.
- **npm scripts:** `sanitize`, `registry`, `sessions`, `sync-local`.
- **README:** a "Running the sync locally" section, and the sanitizer,
  registry, and session publisher in "How a page gets to the site".
- **State repo** (`iridian-portal-state`, private, cloned at
  `../iridian-portal-state`): a first commit on `main` with a README, the §5.7 layout, and the
  landing page's source. That source is the hand-written welcome page under
  the manifest key `Home` (status `published`, slug `index`), so the
  compiler, which rebuilds `docs/` in full, keeps it. M5 replaces it with
  the generated landing page.

- **The guard** (`src/lib/page-rules.mjs`): a `<` after an odd number of
  backslashes is literal text, not HTML, so recaps can write stage
  directions as `\<…>`. `\\<b>` (an escaped backslash, then a real tag) is
  still `structure:html`, and so is any line that could open an HTML block.

### The run against the real vault (2026-11-29)

Run privately with `sync-local` from this machine. Counts only:

- **Sanitizer:** 262 notes written, and the self-check passed. Removed: 70
  DM Notes files, 1 pending session, 143 secret callouts, 110 DM sections,
  17 original-vault quotes, 3 "not yet" status notes, 1 spoiler banner, and
  199 tag lines. Four `player:` fields went to the real-name list.
- **Registry:** 178 names registered, 230 hidden names, 3 candidates, and 4
  real names.
- **Sessions:** 58 session pages (53 main, 5 Prison Break). One
  recap-missing session was skipped, as it should be (queued for M5).
- **Check:** 2 session pages held with `structure:html`. Their recaps
  contain angle-bracket stage directions, which would render as raw HTML.
  This is a question for the DM (see Findings).
- **Leak check:** none of the 57 compiled pages contains any of the 118,694
  eight-word shingles that appear only in the hidden corpus. The compiled
  pages contain no links except session navigation (links to pages that
  don't exist yet are plain labels).
- **Local site build** from the `sync/local` content: the guard and
  `check-site` pass (60 HTML pages). Both session indexes list their
  sessions in order (51 main, 5 Prison Break). Each session page's previous
  and next links skip the held sessions, and the unplayed and
  recap-missing sessions have no page.

### The DM's steps (2026-11-30)

- The DM reviewed `review.md` and created `DM Notes/Portal Policy.md`. It
  has 86 `known` rulings (the candidates, and names from the hidden list
  that the players know), a `real-names` line, and one `common` rule for
  M5.
- The DM rewrote the two held recaps' stage directions (and every other
  unescaped `<` in the vault) as `\<…>`, and the guard now accepts that
  (see Delivered).
- The DM spot-checked session pages on the `sync/local` branch and
  approved publishing.
- The final `sync-local` run, with the Policy in place:
  - 263 notes;
  - 260 registered names, 147 hidden, 0 candidates, and 5 real names;
  - 58 session pages, plus the landing page;
  - 0 held, and the leak check is still clean.

  Its content differed from the spot-checked branch only by the two
  recaps that now pass, and by `lastUpdated`.
- Content `main` and state `main` were fast-forwarded to `sync/local` and
  pushed, content first. The dispatched deploy passed.

### Verification (2026-11-30)

Against M3's "Done when" criteria, on the live site and in GitHub:

- **Every session with a verbatim recap is browsable in order, in both
  indexes:** `/sessions/main/` lists 53 sessions and
  `/sessions/prison-break/` lists 5, each in session order. Every page
  returns 200 with the `noindex, nofollow` tag.
- **The unplayed session and the recap-missing session are absent:** both
  slugs return 404.
- **No in-session notes or prep appear:** none of the 59 compiled pages
  contains any eight-word shingle that appears only in the hidden corpus.
  The recaps' stage directions render as literal text.
- **Links to pages that don't exist yet render as plain labels:** the only
  links in session pages' content are previous and next.
- **The sanitizer self-check passes on the real vault,** in every run.
- **The DM has reviewed the hidden-name list once, and the bulk `known`
  list is in the vault:** done, as above.
- **The DM signed off on a spot-check of five session pages:** done.
- **Privacy:** the sitemap and `robots.txt` are still 404. The public deploy
  log shows counts only ("staged 59 page(s)", "Build passed: 62 HTML
  page(s)", and the `check-site` pass). Page slugs appear only in the
  artifact upload's file listing, as recorded under General.
- CI and the deploy passed on every M3 commit to portal `main`.

### Review

Three rounds of independent review (Opus, medium effort), plus a focused
fourth on a late guard change, with probes on invented vaults and real
builds:

1. **Round 1:** two blocking issues and eleven others, all fixed:
   - a pending session whose banner was bold, or had two spaces after
     `>`, was published as a verbatim page;
   - callouts inside list items, or with extra spaces after `>`, weren't
     recognized, and the self-check missed the non-secret ones;
   - "DM Notes" headings indented with tabs or inside list items, and
     multi-line setext headings, survived;
   - spoiler banners with other wording or another type survived;
   - the home note kept text past a setext heading;
   - a `DM Notes` folder nested in an entity folder was published;
   - a near-miss frontmatter fence put `player:` into the body;
   - the registry over-registered when plural folding or a link's label
     matched another note's name, and the hidden list ignored which note a
     name belonged to;
   - Session Index rows of pending sessions counted as heard;
   - the isolation check could be fooled by case or a symlink;
   - the git steps could throw away an unmerged earlier run, or switch one
     repo before finding the other dirty;
   - extra Session Index columns were kept.
2. **Round 2:** nothing blocking, and every round 1 fix confirmed. Fixed:
   - any "not yet" hint, such as a secret "(not yet revealed)", stopped a
     played session from publishing; now only "not yet played" does;
   - "not yet played" counted only at the start of a callout title;
   - `Player:` in prose would stop the run;
   - HTML headings and zero-width characters could hide a DM heading.

   One item is carried forward to M5: the compiler and checks still decide
   "known" by name alone.
3. **Round 3** (on the round 2 fixes only): nothing blocking, and no error
   line can carry vault content; every error detail is a code or a marker
   name. Fixed:
   - other format characters (bidi marks, invisible operators, variation
     selectors, fillers) could still split a marker; now `\p{Cf}` and the
     other invisible fillers are stripped, aliases included;
   - a capitalized `Player:` key didn't reach the real-name list.

   Accepted as fail-safe: one "not yet played" callout drops a whole session
   as pending. On the real vault the pending count (1) equals the number of
   unplayed sessions.
4. **A focused check of the escaped `<` guard change**, made after round 3:
   nothing blocking. Of about 22 attack inputs, the guard flagged every one
   that could render a real tag or comment, including `\\<img>`,
   `&#92;<img>`, escapes inside links and autolinks, and table-cell tricks.
   The 11 inputs it accepted all rendered as escaped text in a real build,
   and `check-site` passed. One note: an aside title such as
   `:::note[\<img …>]` puts a raw `<` inside a quoted `aria-label`. That's
   inert, but a later check that searches built HTML for `<img` as text
   would see it.

### Findings

- **The sanitizer's guesses go one way.** For removal, a callout extends
  through anything that might be a lazy continuation, and a DM section ends
  only at an ATX heading outside a fence. For keeping (the home note's
  section), a setext heading ends the section too. Anything the sanitizer
  can't place (a DM heading in a list item, a removable callout it didn't
  remove, an HTML heading) aborts the run through the self-check, rather
  than being guessed at.
- **Prose pointers to DM Notes are common** ("see DM Notes"), so the
  self-check looks for DM headings, not for the phrase. Five sanitized
  notes mention it in prose. The generator and the compiled-page checks
  (`structure:dm-marker`) handle those.
- **Names often span a link and the prose after it**, such as a first name
  as a link label followed by the surname in plain text. The registry
  marks every word that came from a link with that link's note. A name may
  use a link's words only if it belongs to that same note, so a label never
  registers another note's name. Without the marks, either the spanning
  names were lost, or labels registered unrelated notes.
- **Cross-note name collisions:** a longer name hides a shorter one inside
  it, an exact match beats a plural-folded one, and two notes that still tie
  on the same words register neither. The hidden list is per note: a name
  registered for one note doesn't unhide another note with the same name.
- **Provenance lines:** almost every italic-only line in the vault's entity
  notes names a non-play source ("From …", "Summarized from …"). So any
  italic-only line marks the rest of its section as unverified for source-3
  candidates, whatever it says.
- **Angle brackets in recaps:** two transcribed recaps had stage
  directions in angle brackets. As raw HTML they would have vanished from
  the page, so the checks held them. The DM escaped them in the vault
  (`\<…>`), and the guard now treats a `<` after an odd number of
  backslashes as text. That change was probed separately (review round 4).
- **The Policy is uncommitted in the vault** at M3's close. The local run
  reads the working tree, so it was included. The nightly sync (M4) reads
  the vault's committed `main`, so the Policy must be committed by then.
- **Session titles stay as the vault writes them** ("Session 07", with the
  zero padding), and slugs follow (`session-07`).
- **The legacy hint comes from content, not folders.** The vault's list of
  imported folders and notes can't be named in this public repo. So
  `legacy: true` comes from an "Original vault note" callout or a "Raw
  Notes" heading.
- **SPEC.md's examples include a few names that are also real vault
  titles.** A private sweep of this repo found no others, apart from
  generic words and structural titles. M6's first sweep must fix or
  allowlist them.
- **Real names in prose reach the sanitized view** ("Written by …'s
  player" notes, and provenance lines). SPEC §5.3 removes only the
  `player:` field. The real-name check (M5) catches them on compiled pages.
  Removing any line that holds a real name in the sanitizer is an idea to
  raise with the DM.

## M4: Nightly pipeline, without Claude

### Delivered

- **The orchestrator** (`scripts/sync.mjs`, SPEC §4.2, §5.7), in three
  phases so the raw vault can be deleted between them:
  - `prepare` (steps 1–3): sanitize; follow renamed notes and drop removed
    ones; find pages deleted from content `main` by hand; write the session
    pages; give index notes and the Policy an `excluded` ("not a page")
    entry; build the registry and the queue; decide the gate. It writes
    nothing to the checkouts, only `run.json` in the private work folder and
    the sanitized view next to it.
  - `generate` (step 4): batches of up to three related items, in priority
    order, to the generator's share of the budget and the time cap. After
    each batch, the pending sources and `pending.json` are committed and
    pushed to state `main` (direct mode). It refuses to run while the raw
    vault exists, and refuses a `run.json` whose mode disagrees with the
    workflow's.
  - `finish` (steps 5–11, without the M6 sweep): finalize the registry
    against the raw vault (checked to be the same commit); check the pending
    sources; audit them, carried-over ones first; compile and check every
    published source until stable, reverting formatting failures and
    dropping possible leaks; the private preflight build; push content, then
    state; write the report.
  - A usage-limit stop in the generator skips the auditor. One in the
    auditor publishes what passed already. Either way the rest stays
    pending and the run exits cleanly.
- **The generator and auditor are stubs** (`scripts/lib/claude.mjs`). The
  stub generator only "regenerates" notes that already have a published
  source, as that same source, so M4 never writes new content. The other
  entity notes wait on the queue and don't open the gate. The stub auditor
  passes everything. `simulate` makes either one hit a usage limit. Their
  made-up token counts aren't recorded as usage.
- **The CLI runner and auth spike** (`scripts/lib/claude.mjs`):
  - `runClaude` runs `claude -p --output-format json --setting-sources
    project --strict-mcp-config --no-session-persistence`, with
    `ANTHROPIC_API_KEY` removed and the updater off;
  - output and stderr go to files;
  - a timeout sends SIGTERM, then SIGKILL;
  - usage limits are read from the structured fields and stderr of a failed
    call only;
  - `sync.mjs spike` is the M4 no-op call, with no tools and one turn.
- **Libraries:**
  - `queue.mjs`: requeue parsing, eligibility, priorities, renames and
    removals, hand deletions, Policy changes, batching;
  - `state.mjs`: the state repo's files;
  - `budget.mjs`: budget split and meter;
  - `git.mjs`: commits with the `Portal-Sync-Run` trailer, pushes that
    never force, and the deletion history;
  - `report.mjs`: report rendering, splitting, and token-expiry warnings.
- **`scripts/post-report.mjs`** finds, or creates and pins, the vault's
  **Portal sync report** issue, and posts the report, split under the
  comment limit. If the run pushed content, it first waits up to 10 minutes
  for the portal deploy that push started, and adds its result. If a phase
  failed before writing the report, it posts the phase and the error code.
- **`.github/workflows/sync.yml`** (`on: workflow_call`), in this order:
  - check the inputs (`publish_mode` direct or off; `off` only from
    branches other than `main`; `portal_ref` a full SHA);
  - check out the portal at `portal_ref`;
  - `npm ci --ignore-scripts`;
  - fetch the raw vault with `git` at `github.sha`;
  - check out state and content (full history) with the deploy keys;
  - `prepare`, then delete the raw vault (`always()`);
  - the optional CLI spike;
  - `generate`, fetch the vault again, `finish --preflight`;
  - delete the raw vault again, and post the report (`always()`).

  Every step prints counts and pass/fail lines only. Actions are pinned to
  SHAs, and the CLI to 2.1.326.
- **The vault caller** (`the-dueling-fates/.github/workflows/portal-sync.yml`,
  committed with the DM's approval):
  - `schedule: 17 9 * * *` and `workflow_dispatch`, with inputs
    `publish_mode`, `requeue`, `budget`, `simulate`, and `cli_spike`;
  - `permissions: contents: read, issues: write`;
  - `concurrency: portal-sync`;
  - pinned to a portal SHA, with the same SHA as `portal_ref`;
  - `tokens_expire_on: "2027-11-28"`.
- **State repo files:**
  - `state.json`: the vault, tooling, and content SHAs; the sanitized and
    Policy hashes; the Policy ruling lines without real names; last run's
    raw hashes; the queue with reasons; run history (60 runs); usage;
  - `held.json`;
  - `pending.json`.
- **`sync-local`** now runs the same three phases in one process, with
  `--requeue` and `--preflight`. It refuses a content or state clone that
  isn't at `origin/main`. Local commits keep the DM's identity but carry
  the trailer.
- **The session publisher** keeps `decided_at` when nothing about a session
  changed, so state commits reflect real changes.
- **Tests:** 125 unit tests (up from 91):
  - `queue.test.mjs`;
  - `sync.test.mjs`, end to end on the fixture vault, with local bare repos
    standing in for the content and state remotes;
  - the reworked `sync-local.test.mjs`.

### Settings and secrets applied outside git

| Where | What |
| --- | --- |
| vault | `CLAUDE_CODE_OAUTH_TOKEN` secret, set by the DM (2026-11-30) |
| vault | Issue #1, **Portal sync report**, created and pinned by the first run |
| vault | `.github/workflows/portal-sync.yml` (in git, but in the vault repo) |

### Verification (2026-11-30)

The exit check ran on vault `main`. The criteria passed on pin `38202e4`,
and the log check on the final pin `3a41634`. The test edits are invented
sentences, each reverted, with the DM's approval.

- **A recap edit reaches the site, and its revert too:**
  - an invented sentence appended to one played session's recap appeared on
    the live page after a manual dispatch;
  - the revert removed it after the next dispatch;
  - both runs updated exactly one page, and the report gave the portal
    deploy's real result (success);
  - done on pins `058f9d4` and `38202e4`.
- **The gate exits early on a DM-only edit:**
  - after a commit that only added a line inside a `[!secret]` callout, the
    run printed `gate: nothing to do; exiting`;
  - `generate` and `finish` were skipped and nothing was posted;
  - its revert exited early too (pin `3087e9e`).
- **`requeue: sessions`** republished all 58 sessions, content `main` didn't
  move, and every `lastUpdated` was unchanged.
- **A simulated usage-limit stop:** `requeue: kind:index` with
  `simulate: usage-limit-auditor`.
  - The stopped run "regenerated" the landing page, pushed it mid-run, and
    stopped at the auditor ("pending sources are carried over"). State
    `main` showed the pending source and its run.
  - The next run opened the gate on `pending` and skipped generation. It
    audited the carry-over first ("audited 1 (1 carried over)") and
    published it.
- **An off run from a vault branch writes nothing:**
  - a `direct` dispatch from a throwaway branch was refused by the input
    check;
  - an `off` dispatch from it, with an invented recap edit and
    `requeue: kind:index`, would have updated one page and generated one
    source;
  - it pushed nothing: the content and state heads were unchanged, no
    branches were created, and the live page was untouched;
  - it posted a report marked as off mode;
  - the branch was deleted.
- **The report issue receives comments:** the first run created and pinned
  issue #1, and every run that did anything commented on it.
- **The CLI auth spike passed:** `claude -p` with the OAuth token, 1 turn,
  output kept off the log.
- **The sync log contains no vault paths or content:**
  - every downloaded log (17 runs) was searched for all 548 vault note
    titles, aliases, and folder paths;
  - the only hits were generic: `/home/runner`, the runner image's Readme, a
    `kind:index` input, and the sync's own `sessions:` label;
  - this search found that `actions/checkout` logged the vault's latest
    commit subject, so the raw vault is now fetched with `git`;
  - on the final pin, the vault's commit subject is not in the log.
- CI and the deploy passed on every M4 commit to portal `main`.

### Review

Three rounds of independent review (Opus, medium effort), with probes on
copies of the fixture vault and bare git remotes:

1. **Round 1:** nothing blocking for M4. Fixed:
   - a takedown by force-push, or inside a merge, was re-created;
   - hand-deleted notes would be regenerated in M5;
   - a held published note was queued again every night;
   - stub usage would skew M5's estimates;
   - usage limits were read from the model's own reply;
   - paid pending sources were discarded on any new reason;
   - a failed deploy lookup stopped the report;
   - write keys were on disk while install scripts ran;
   - `run.json` decided the mode, and lived next to the sanitized view;
   - renames failed on stale raw hashes;
   - smaller items: error codes, two `REVERTIBLE` lists, an optional
     `--raw`, no SIGKILL.

   Hand edits being overwritten is documented, not fixed (below).
2. **Round 2:** nothing blocking. Fixed:
   - a restoring ruling was lost if the run stopped early;
   - a stale local clone looked like a force-push and took pages down (a
     regression from round 1);
   - the sanitized rename fallback could take a raw-text match;
   - an older sync deletion could excuse a newer hand one;
   - a superseded deploy was reported as cancelled;
   - stale holds stayed open.
3. **Round 3:** nothing blocking. Fixed:
   - a sync deletion merged with a merge commit read as a hand deletion (a
     regression from round 2);
   - a stale `changed` reason survived a cleared hold;
   - a deploy that only ever ended cancelled timed out.

   Documented: how to merge `sync/local`, and what
   `content-behind-last-run` means.

### Findings

- **Hand deletions need history, not just a list.** Comparing the manifest
  with content `main` alone can't tell a takedown from a page the sync
  itself removed, or from a page whose push failed. So:
  - every sync commit carries a `Portal-Sync-Run` trailer;
  - the state records content `main`'s commit at the end of each run;
  - a page counts as hand-deleted if it was there at that commit and the
    newest deletion since then has no trailer;
  - one-parent commits are read before merge entries, since a merge's own
    entry is newer than the commit that made the deletion;
  - a rewritten history fails closed.

  The content checkout needs `fetch-depth: 0`.
- **Only deletions stick.** The sync recompiles every page from the state's
  sources, so a hand edit to content `main` is overwritten by the next run.
  README and SPEC §7 say to delete instead.
- **`actions/checkout` logs the commit subject** ("HEAD is now at …"). For
  the vault that can name a note, so the vault is fetched with `git`. The
  state and content checkouts still log their HEAD subject. Those are the
  sync's own counts-only messages, except after a DM's hand commit to
  content. Keep takedown commit messages generic.
- **YAML reads a bare `off` as false.** The caller's `options: [direct, off]`
  made GitHub refuse `off` (HTTP 422). The options are quoted now.
- **No environment can guard the vault's keys.** A job that calls a
  reusable workflow can't name an environment. So the vault's secrets stay
  repo-level, and the `main`-only rule for publishing runs is `sync.yml`'s
  own input check. A vault branch could change the caller's pin, but only
  the DM pushes to the vault.
- **`npm ci --ignore-scripts` is enough.** The only lockfile package with an
  install script is `fsevents` (macOS, optional). sharp and esbuild use
  prebuilt optional packages.
- **The build is fast:** the preflight `astro build` of 59 pages takes about
  a second. A whole sync run takes 25–60 seconds of runner time, plus up to
  10 minutes of waiting for the deploy on nights that publish.
- **GitHub returned an HTTP 500 on one dispatch.** Retrying worked. The
  report is the place to look when a scheduled run seems missing.
- **The real vault, through the pipeline:**
  - 263 notes, 58 session pages, 59 compiled pages, 0 held;
  - 202 entity notes waiting on the queue for M5;
  - the landing page went through the stub round trip unchanged.

## M5: Claude generator, with the DM as the gate

### Delivered

- **The Portal Policy grammar** (`scripts/lib/policy.mjs`, SPEC §5.11), in
  full:
  - global rules: `common:`, `known-folder:`, `known-names:`, `real-names:`,
    `sweep-allow:`;
  - note rulings: `known name` (title or labeled alias), `exclude`,
    `publish verbatim` (handouts), `image <file>:` (kept for M7), and any
    other one-line ruling about a note or a section (`[[Note]]#Section:` or
    `[[Note#Section]]:`), passed to the generator;
  - the generator's copy (the sanitized Policy) drops `real-names`,
    `known-folder` (folder names can be spoilers), and rulings that name a
    `DM Notes/` note that isn't an allowlisted handout.
- **Handouts** (SPEC §5.3, §5.11): a `DM Notes/` note named by a
  `publish verbatim` ruling becomes a sanitized note of kind `handout`,
  holding only its text: what follows the first thematic break (`---`) that
  stands after a blank line, without leading italic provenance lines and
  without callouts. A handout with no such break isn't published
  (`files:handout-unsplit`). The orchestrator publishes handouts
  deterministically (category `handout`, the note's title), without Claude,
  through the same checks and (stub) audit as any page.
- **Registry** (SPEC §5.5): source 5 (`known-folder` rules, expanded from the
  raw tree at step 1, so folder names never reach the generator, and
  `known-names` lists); allowlisted handouts registered under their titles,
  and kept through `finalize`.
- **Note-aware known names** (carried forward from M3): a name the party
  knows for one note no longer makes it known for another.
  `registry.knownFor(name, note)` is true only when the name is registered
  for that very note. A plain `known-names` name is given to the one note
  that has it as a title or alias, or to none when several share it. The
  compiler's bare-link rule, the title and alias checks, and the
  hidden-name list use it.
- **The full-mode checks** (`scripts/check.mjs`, SPEC §5.9), run only after
  the generator exits:
  - **hidden names**: every hidden-list entry, matched as whole words
    (normalized: case, a leading "The", apostrophes, diacritics, plurals,
    and a possessive `'s`), in the title, description, aliases, summary,
    region (as words), and body of every non-recap page, with link
    destinations left out. A hidden name inside a registered name of the
    same note (a first name inside a known full name) is that name, not a
    hit. A hidden name the party knows for *another* note is a
    `warning:shared-name` on other notes' pages, and holds the hidden note's
    own page;
  - **real names**: every page, recaps included; the issue carries no
    detail;
  - **proper-noun warnings**: capitalized phrases on generated pages that
    are neither registry names nor in a cited clause (a sentence or item that
    links to a session page). Warnings go to the report.
  - Leak codes (`names:*`) are never reverted: the page is dropped.
- **The generator** (`scripts/lib/generator.mjs`, SPEC §5.8):
  - one CLI call per batch of up to three related notes, as
    `/sync-portal <batch folder>`, from the portal checkout, with
    `--setting-sources project`, `--strict-mcp-config`,
    `--no-session-persistence`, `--settings .claude/sync-settings.json`,
    `--permission-mode dontAsk`, `--tools Read,Glob,Grep,Write,Edit,Bash`,
    `--add-dir` for the sanitized view and the batch folder, and
    `--allowedTools` for writes to the batch's `out/` and the one command
    `node scripts/generator-check.mjs`. Everything else is denied;
  - the batch folder (`work/scratch-gen-<n>/`) holds `batch.md` (items,
    reasons, the rulings that name each, the notes each links to), the
    registry, the generator's previous source for each item, and the check's
    inputs (every published source, a manifest reduced to status, slug, and
    rename, and the sanitized view's names);
  - `out/decisions.json` gives, per note, `publish`, `exclude`, or `hold`, a
    reason, and `held` questions with proposed rulings. Questions on a
    published page become **open questions** (held items with
    `partial: true`, which don't hold the page);
  - a note left undecided stays on the queue; after three failed attempts
    (an undecided note or a failed call) it's held;
  - a decision to exclude the landing page becomes a hold, and the page
    stays;
  - if the portal checkout's `git status` changes during a call, the run
    stops (`portal-modified`), since the checks that follow run from it.
- **`scripts/generator-check.mjs`**: the generator's only command. No
  arguments; it finds the batch folder from `PORTAL_GENERATOR_SCRATCH`,
  compiles every published source with the batch's `out/` sources laid over
  them, and runs the generator-mode checks with an empty folder list.
- **The `/sync-portal` skill** (`.claude/skills/sync-portal/SKILL.md`) and
  **the publication policy in `CLAUDE.md`** (SPEC §3 in full, with invented
  examples from the fixture world).
- **PR mode** (SPEC §5.12): content goes to the rolling `sync/pending` branch
  (one commit on content `main`, force-pushed), state to state `main`.
  - The state's `content_sha` is always content `main`'s commit, so pages
    waiting in the PR are never taken for hand deletions.
  - A page already in the open PR keeps its `lastUpdated` there, and a run
    whose tree equals the branch's doesn't push, so quiet nights don't touch
    the PR.
  - When nothing differs from `main` any more, the branch is deleted.
  - `direct` is refused while the generator is Claude and the auditor a
    stub (`pr-mode-until-m6`), in `sync.yml`'s input check and in
    `prepare`.
- **Policy-driven queue changes:** `exclude` takes a page down (manifest
  `excluded`, `policy_excluded: true`) without Claude, and keeps the note
  off the queue; removing the ruling decides the note again. A ruling that
  names a session page taken down by hand brings it back; an `exclude`
  ruling keeps a hand-deleted page down. A changed `known-folder` rule
  re-queues the notes in the folder.
- **The vault hygiene list** (`scripts/lib/hygiene.mjs`, SPEC §5.11):
  uncited sections of character notes, sections whose heading reads as
  planning, and provenance lines that point at non-play sources. The report
  shows it when it changes. Local mode writes `hygiene.md`: the full list
  and a draft of the Policy seed (the backstory table, rulings for
  recap-missing sessions, handout candidates, and the two seeded global
  rules).
- **The report** gains PR status, open questions, check warnings, Policy
  exclusions, the hygiene list, failed batches, and each batch's usage.
  Held items from the checks name the hidden name and propose a
  `known name` ruling.
- **`sync-local`** runs the Claude generator by default (`--generator stub`
  without), with `--model` and `--budget`, and `<out>/sanitized` beside
  `<out>/work`, as in CI. The vault, content, and state clones are denied to
  the generator by name.
- **`sync.yml`**: `publish_mode` `pr` (the default) or `off`; the CLI
  installed right after `npm ci`, before any write key is on disk; the
  generate step gets `CLAUDE_CODE_OAUTH_TOKEN`; `generator_model` passed to
  `prepare`.
- **Content repo** (`iridian-portal-content`):
  `.github/workflows/open-sync-pr.yml` opens a PR for a pushed `sync/**`
  branch unless one is open.
- **Tests:** 154 unit tests (up from 125): the Policy grammar, handouts, the
  name checks and warnings, note-aware rules, the generator wrapper against
  a fake CLI (`test/fake-claude.mjs`), the generator check, exclusions,
  restoring a hand-deleted session, PR mode through a merge, the Claude path
  end to end with a fake CLI, failed attempts, and the hygiene scan.

### Settings applied outside git (2026-11-30)

| Where | What |
| --- | --- |
| content | Merge commits only: `allow_squash_merge` and `allow_rebase_merge` off, `allow_merge_commit` on, so each sync commit's `Portal-Sync-Run` trailer survives a merge. `delete_branch_on_merge` on. |
| content | Actions may create pull requests (`can_approve_pull_request_reviews: true`), for `open-sync-pr.yml`. Default token permissions stay read-only. |
| content | `.github/workflows/open-sync-pr.yml` (in git, but in the content repo). |

### Verification so far (2026-11-30)

- **Unit tests:** 154, all passing; the fixture build, `check-site`, and the
  9 site tests pass.
- **The real vault, with the stub generator** (`sync-local --generator stub`,
  local branches only, then deleted): 263 notes, 58 session pages, 59
  compiled pages, **0 held**: no session page contains a real name, and
  the landing page passes the hidden-name check. 223 hygiene items; a
  28-line draft backstory table.
- **The real vault, with Claude** (local mode, Sonnet, `--budget 300000`,
  local branches only, then deleted, nothing pushed). Two runs, three
  batches of three character notes:
  - **The lockdown held.** In every batch Claude tried a shell command
    (`cd <folder> && cat …`, or listing the work folder); each was denied.
  - **Measured cost:** 111k, 105k, and 135k tokens per batch of three
    (input, output, and cache creation), so about 39k a note, plus about
    1M cache reads a batch; 23–38 turns; 1.5–2 minutes a batch; about $0.60
    a batch at API prices (the subscription is what's actually used).
  - **The checks did their job.** Of six pages, four passed the full checks
    and two were held for hidden names (a note's own unheard alias, and a
    `DM Notes/` title used as an ordinary phrase). The generator-mode check
    passed all six, as designed: it can't see hidden names in body text.
  - **The questions were usable:** fifteen open questions with proposed
    rulings in Policy grammar (backstory sections left out, race and class
    left out, an appearance rule missing).
  - The first run stopped with `portal-modified`: I edited the portal
    checkout while Claude ran, and the guard caught it.
- **Leak sweep of this milestone's diff** (private, against all 489 vault
  titles and aliases and the real-name list): hits only on structural
  titles and names SPEC already uses ("Home", session titles, "Portal
  Policy", "Minor NPCs", "Iridia"), and on ordinary words of the Policy's
  `real-names` placeholder.

### Findings

- **`dontAsk` is the lockdown.** In `-p` mode with `--permission-mode
  dontAsk`, only pre-approved calls run: reads in the working folders,
  `--allowedTools` writes and commands. A deny rule like `Write(./**)`
  also blocked the allowed folder, so the lockdown uses no deny rules for
  paths, only `dontAsk` plus allow rules. Read-only `echo` still runs.
- **The locked-down settings can't be `.claude/settings.json`:** this repo's
  own development sessions load it. They're in `.claude/sync-settings.json`,
  passed with `--settings`.
- **Claude gives up on the shell after one denial.** In the first real run
  it never ran the check after a denied `cd … && cat`, and said so. The
  skill now says the check is the one command, typed exactly, and that a
  denial says nothing about it.
- **`decisions.json` in `out/` broke the check** (`EBADSOURCE`): found by
  the real run; the check now reads only `.md` sources.
- **The generator uses names it sees in the sanitized frontmatter.** A note's
  own aliases aren't evidence that the party has heard them. The skill now
  says so, and the full-mode check holds what slips through.
- **`DM Notes/` titles that are ordinary phrases** (a mechanics note, say)
  trip the hidden-name check, and can never be approved with a `known name`
  ruling. The held item now says so and proposes a "leave out" ruling
  instead. The DM may prefer to rename such notes. Also: the registry the
  generator sees now drops `DM Notes/` names at step 3, not only at
  finalize, so its own check refuses them as aliases.
- **A stub measurement survived in the real state** (one item, 1,000
  tokens, from an early M4 run before stubs stopped recording). It made the
  per-item estimate 1,000 tokens, so the budget barely limited a run. Usage
  is now kept in `usage.measured`, written only by real Claude runs, with a
  10k floor; the old keys are dropped on the next write.
- **Session pages change when hero pages appear:** recaps' links to a newly
  published page stop being plain labels, so the first PR with heroes also
  updates most session pages (54 in the real run). That's expected.
- **`batch.md` is large** for hero notes (35 kB), because it lists every
  note each item links to. It costs tokens; worth trimming if budgets get
  tight.
- **Proper-noun warnings are noisy** on character pages (deity epithets,
  spell names, sentence-initial words). They're advisory.
- **The vault-path check held every place page with a nested region**
  (2026-12-01). It scanned the whole compiled page, frontmatter included, so
  a two-segment `region` (`coast/old-town`) matched the vault folder it was
  taken from, and the full check held the page. The generator couldn't see
  it, since generator mode has no folder list. Three place pages were held in
  a real nightly run. The check now blanks the frontmatter `region` value
  before matching; the rest of the frontmatter is still checked.

### Review

Three rounds of independent review (Opus, medium effort), with probes on
invented vaults, a fake CLI, and real builds:

1. **Round 1:** three should-fix findings and four minor ones, all fixed:
   - the hidden-name check could be dodged by markup the reader doesn't
     see: allowed tags (`Maelis<br>Corrow`), entities, emphasis inside a
     word, and hyphens (`Vex-sworn`, a hyphenated region);
   - the generator's copy of the Policy kept a hidden DM note's title when
     it wasn't the line's first link, and path-form links;
   - a failed batch was charged only its estimate, and the estimate went
     into the measurements;
   - a plain `known-names` entry still held its own note's page;
   - an `exclude` ruling with a typo or a path was silently ignored (it now
     resolves paths, and an unknown target is a report warning);
   - handout provenance survived when it wasn't a leading italic line;
   - the `portal-modified` guard missed further edits to modified files.
2. **Round 2:** two regressions from round 1's fixes, and four minor
   findings, all fixed:
   - a plain name counted for every note, so a secret alias spelled the same
     passed. Now a plain `known-names` name goes to the one note that has
     it, or to none, and `knownFor` is strict;
   - dropping markup characters joined words (`Maelis_Corrow`). The name
     checks now match two readings of the text, with markers dropped and as
     spaces;
   - named entities outside a plain set (`&Eacute;`, `&ZeroWidthSpace;`)
     could spell or split a name. The page rules now refuse them
     (`structure:entity`), in the checks and the build guard;
   - `image` rulings and Markdown links could carry DM folder names to the
     generator;
   - more provenance shapes in handouts (`Status:`, labels in lists and
     quotes);
   - an untracked symlink broke the portal fingerprint.
3. **Round 3:** nothing blocking or should-fix. Two minor notes, carried
   forward: an ambiguous plain name holds even the note the DM meant (fails
   closed; the held item proposes the labeled ruling), and the entity rule
   would also hold a recap with a named entity (none exist).

### Update (2026-11-30): reviewing the sync PR

The DM reviewed the first sync PR with review comments: some asked why a
page changed, some asked to check a claim, and some corrected or added
canon. Re-running the sync to act on them would cost a whole run's Claude
budget, so the review now has its own path, which needs no Claude:

- **The `/portal-review <PR URL>` skill**, in the **vault**
  (`.claude/skills/portal-review/`), not here: it edits the vault, and it
  follows the vault's own conventions. It reads the open threads, traces
  each claim to its evidence, interviews the DM about corrections (did the
  party learn it, and when; is the page what the party believes), fixes the
  vault and the page **sources** in the state repo, rebuilds the PR, and
  replies to each thread. It never edits the content repo or the PR branch:
  every sync recompiles every page from `sources/published/`, so a fix made
  only on the branch would come back on the next run, even after the merge.
- **`budget: 0`** is a run with no Claude (`scripts/lib/budget.mjs`): it
  sanitizes, publishes sessions, applies Policy exclusions and names,
  compiles and checks every page, and force-pushes the PR branch. The queue
  alone no longer opens the gate when the budget is 0.
- **A hand-edited source opens the gate** (`sources`): `state.json` records
  a hash of the published sources (`published_hash`) at the end of every
  run, and `prepare` compares it with what it reads.
- **The PR links to its run's report.** A new workflow step,
  `post-report.mjs --reserve`, posts a placeholder comment on the report
  issue once the gate opens, and saves its URL. The PR-mode content commit
  carries it as a `Portal-Sync-Report` trailer. The content repo's
  `open-sync-pr.yml` now rewrites the PR description on every push, linking
  the newest trailer's comment (only a URL of the exact expected shape), and
  mentions the skill. The report fills the reserved comment when the run
  ends, or says the run stopped.
- **Real names match only when capitalized** (`scripts/check.mjs`). The
  check had held two recaps because a real-name entry is also an ordinary
  English word, used in lowercase. Every word of a real name must now start
  with a capital letter in the text. A sentence-initial word still matches,
  which fails closed. A third recap held for a real name was a true hit, and
  the DM fixed it in the vault.
- **Tests:** 157 (up from 154): real names by case, a `budget: 0` rebuild of
  a hand-edited source with a failing fake CLI that is never called, and
  the report trailer (including a malformed URL, which is left out).

Checked against the real content privately (counts only): of 102 pages,
the old rule flagged 3 and the new rule flags 1, the recap the DM has since
fixed; the fixed recap has no hit.

These changes reach the sync only when the vault caller's pin is bumped to
this commit.

**First use (2026-12-01).** The vault caller was bumped to `343efbf`. The
review of the first sync PR followed the skill's steps by hand: six
threads (three "why was this left out", one check, two corrections). After
interviewing the DM, three vault notes and two page sources changed, and a
`budget: 0` run rebuilt the PR: no Claude usage, no new holds, the three
recaps left out by the real-name check back on the branch, and the PR
description linking that run's report comment. All six threads were
answered and resolved. On that first run the gate opened for `tooling`;
`sources` can only fire once a run has stored `published_hash`.

### Update (2026-12-01): each campaign's party

The sidebar's one "The Party" group listed every hero, party, and disguise
page from both campaigns, and missed main-party heroes whose pages were
held. Now:

- **A roster in the Portal Policy:** `- party: [[…]], …` for the main
  campaign and `- party prison-break: [[…]], …` (`scripts/lib/policy.mjs`).
  The first rule that lists a note wins. The rules reach the generator, and
  each named note's batch shows its rule, but they re-queue nothing: the
  sync applies them without Claude.
- **The sync applies the roster to the sources** (`partySource`, in
  `finish` and in the generator's check): a listed note's page becomes a
  `hero` page (or keeps `party`, for the party's own note) with that
  `campaign`; a hero or party page whose note no rule lists loses its
  `campaign`, and the schema check holds it. A page that moves gets its new
  slug in the manifest.
- **Hero and party pages carry `campaign`** (`src/lib/model.mjs`), and live
  in their campaign's `partyFolder`: `party/main/` and
  `party/prison-break/`. The sidebar lists each campaign's heroes under the
  campaign, before its sessions: "The Party" under "The Dueling Fates",
  "The Heroes" under "Prison Break".
- **No `disguise` category.** The DM decided disguises get no pages of
  their own; their notes get `exclude` rulings, and a hero's page mentions
  the disguise.
- **Tests:** 160 unit tests (up from 157) and 10 site tests (up from 9): the
  grammar, `partySource`, a page moving between campaigns with `budget: 0`
  and no re-queue, a hero off every roster held, and the sidebar.

Found while doing this: the heroes missing from the main party had been held
because their pages used ordinary phrases that are also `DM Notes/` titles
(see M5 Findings). The DM moved the mechanics notes out of `DM Notes/` (to a
`Lore/` subfolder, so the sanitizer keeps them) and gave two other DM notes a
`PRIVATE - ` prefix; the vault's `CLAUDE.md` now asks for that prefix.

**Two more findings (2026-12-01):**

- **The content-model change broke the portal deploy** until the next sync
  PR is merged. Every push to `main` rebuilds content `main`, and its hero
  pages had no `campaign` (and one used the removed `disguise` category), so
  the build-time guard refused them. The live site was unaffected (Pages
  keeps the last deployment). A local `budget 0` run with the new tooling
  migrates those pages without Claude, and its preflight build passed.
- **A vault rename breaks the links in published sources.** The DM renamed
  a hero's note, which changed its text, so the sync treats it as a removal
  and a new note. Every published source that linked the old title with a
  bare link was then dropped by the checks (`links:bare-hidden`), eight
  pages in the local `budget 0` run, until the generator rewrites them. The
  sources were updated by hand to the new name (the review skill's path),
  and the rerun held none.

### Update (2026-12-01): the party page and "On this page"

Two navigation fixes the DM asked for after the second sync PR was merged
(`src/route-middleware.mjs`):

- **The party page sits under the campaign itself.** A campaign's `party`
  page was listed among its heroes. The route middleware now lifts it out
  of the heroes group and lists it first under the campaign, ahead of "The
  Party" (or "The Heroes"); a heroes group left empty is dropped. URLs and
  folders are unchanged.
- **No second "Overview" in "On this page".** Starlight labels the
  table of contents' first entry, the link to the top of the page,
  "Overview", and most pages open with an `## Overview` heading of their
  own. The middleware labels that entry with the page's title instead.
- **Tests:** 11 site tests (up from 10): the sidebar test now expects the
  party page above the heroes, and a new test checks the first table of
  contents entry. Checked against a build of content `main` as well:
  `check-site` passed on all 97 pages.

### Update (2026-12-01): rulings in note frontmatter

The DM now publishes pages interactively as well as through the sync (a
vault skill that runs local mode with no Claude and writes sources itself),
so rulings pile up faster. A Policy file of a few hundred one-note rulings
was hard to review next to the notes they unlock, and broke silently when a
note was renamed from the shell. So a note can now carry its own rulings:

- **Two frontmatter lists** (`scripts/lib/vault.mjs`): `portal_known`
  (names the party knows for the note) and `portal` (rulings about it;
  `"#Section: …"` for a section). The keys are snake_case: the frontmatter
  reader takes no hyphens, and a hyphenated key would stop the run.
- **Merged at the vault reader.** `readVault` appends them to the Policy
  note's text and body as the ordinary lines they stand for, under one
  heading, in path order (`mergeNoteRulings`). The sanitizer, the registry,
  the queue's ruling diff, and the generator's batches all read that one
  Policy, unchanged. A ruling moved from the file into its note produces
  the same line, so it re-queues nothing.
- **Fails closed:** rulings with no Policy note to hold them stop the run
  (`note-rulings-without-policy`); an ignored `exclude` would publish. An
  entry that can't make a well-formed line is dropped, as the Policy drops
  lines outside its grammar.
- **The sanitizer already drops both fields**: it keeps only its own
  frontmatter fields.
- Global rules stay in the Policy file. The report, `review.md`, and the
  hygiene draft now point at either place.
- **Tests:** 165 unit tests (up from 162): the entry-to-line mapping and
  malformed entries; the reader's merge, the sanitized Policy, a handout
  allowlisted from its own frontmatter, and the no-Policy failure; and, end
  to end, a ruling moved into a note with an empty ruling diff, and a
  session excluded from its frontmatter without Claude.

### Still to do before M5 closes

The exit check needs the DM and real nightly runs.

1. **The vault caller** (`portal-sync.yml`), in a vault commit:
   - bump both SHAs to this milestone's commit;
   - make `publish_mode` options `["pr", "off"]`, default `pr`, and pass
     `${{ inputs.publish_mode || 'pr' }}`;
   - add a `generator_model` input (`sonnet` or `opus`) and pass it.
2. **The Policy seed:**
   - replace the `real-names` placeholder with the real list;
   - add the two seeded global rules;
   - add the backstory table, rulings for the recap-missing session, and
     the handout allowlist.

   Local mode's private `hygiene.md` drafts all of these.
3. **The vault `CLAUDE.md` Portal section** (SPEC §5.11).
4. **At least five PR runs, merged by the DM,** including the party, a hero,
   the landing page, and a sample of each category.
5. **An `off` run on a vault test branch,** with an invented
   unverified-section claim and an invented bare link to a hidden name, both
   held.
6. **A ruling that re-queues its notes**, seen in a real run (tested with
   the fake CLI).
7. **Held items in the report with usable questions**, seen in a real run
   (seen in the local run's private report).
8. **Budget defaults:** set from the local measurement. Check them against a
   few real nightly runs.

### Update (2026-12-02): interactive publishing

The five sync PRs showed the DM that recaps alone are too thin a source for
an informative wiki. The DM built a vault skill, `/portal-page`, that
publishes one note at a time in a live session, and used it through
2026-12-01 (the `portal-page: …` commits on content `main`). The DM then decided (SPEC §2, 2026-12-02):

- **Interactive publishing is the main path.** The session is the generator
  and the DM the auditor; approved pages go straight to content `main`
  (SPEC §5.14). `/ingest-session` gains a step that publishes what a session
  touched (SPEC §5.15, planned for M8).
- **The CI sync stays**, on manual dispatch, in PR mode, for when in-session
  notes are detailed enough for unattended generation.
- **M6 is deferred**, and M7 is next. M8 becomes the interactive bootstrap.

How the skill uses this repo (read from the vault's skill, nothing copied):

- Its helper imports this repo's modules from the sibling checkout and runs
  `scripts/sync-local.mjs --generator stub --budget 0 --no-git` on the
  vault's working copy, then commits state and content to their `main`s
  locally, with the `Portal-Sync-Run` trailer. So `--no-git`, documented as
  "for tests", is now a production flag, and the imported modules are an
  interface this repo's tests can't cover (SPEC §5.14, Carried forward).
- Its `check` runs the full checks, hidden names included, on each draft.
  That's no oracle there: the session already has the raw vault.
- Its `apply` writes straight to `sources/published/` (no `pending/`) and
  discards any pending CI source for the note.
- It refuses while a CI run is going or a sync PR is open.

SPEC.md was refactored for this at the DM's request (§1–§8): see
**Proposed spec changes** below.

### Exit check (2026-12-02)

M5 closes on the DM's decision to move publishing to the interactive path.
Each criterion, and how it was checked:

| Criterion | Result |
| --- | --- |
| At least five sync PRs merged, including the party, a hero, the landing page, and a sample of each category | **Met.** Content PRs #1–#5 were merged (2026-12-01). Content `main` now holds a page in every category but `handout` (counted by frontmatter, counts only): the party page, 7 heroes, 59 sessions, the landing page, and allies, acquaintances, foes, deities, places, organizations, items, events, and lore. No handout page exists yet. |
| An `off` run on a vault test branch holds an invented unverified-section claim and an invented bare link to a hidden name | **Not run.** Moved to M6's red-team pass (SPEC §6), where it belongs with the auditor. The two checks it would exercise are covered by unit tests with invented fixtures, and the checks held real pages for hidden names and bare hidden links in real runs. |
| Held items appear in the report with usable questions | **Met.** Ten report comments from real runs (2026-11-30 to 2026-12-02) list held items with proposed rulings; the DM answered them with rulings. 78 held items are open in the state now. |
| A ruling re-queues its notes | **Met.** The `policy` gate reason opened 23 of the last 60 recorded runs, and `/portal-page` works its queue from it. |
| The measured per-item cost is recorded, and the budget defaults are set from it | **Met.** `usage.measured` holds 178 real items and 4.3M tokens (about 24k a note). The defaults (40k a note, 1M a run, 40% for the auditor) stay: they're conservative against the measurement. |

The "Still to do" list above: the caller is pinned to `02526de`, with
`publish_mode` options `pr` and `off` and a `generator_model` input; the
Policy is seeded (global rules, the real-name list, the rosters, and a
`known-folder` rule; note rulings now live in note frontmatter); the vault's
`CLAUDE.md` has its Portal section.

### Review round 4 (2026-12-02)

One independent review (a subagent) of the M5 commits since round 3
(`3c18c82..02526de`: the zero-Claude PR review, party rosters, the region
check, navigation, the ⏳ mark, and frontmatter rulings) and of this
close's doc changes. `npm test` passed. **No leaks**: no vault title or
real name in the doc diff or in those commits.

- **Doc findings, all fixed:** the planned `/ingest-session` step read as
  working in a few places; the report comment is reserved after the
  generator, not when the gate opens; the helper only warns when `gh`
  can't check for runs and PRs; the skill (not the helper) runs the
  preflight before a push; `/portal-review` belongs to the CI path; stale
  "nightly" wording; the deny-rule wording in SPEC §4.4; the red-team count;
  a "Done when" for M8's rename work; two M5 notes moved to M6. The
  `--no-git` comment in `scripts/sync-local.mjs` now says the helper uses
  it.
- **Code findings, not fixed in this change** (carried forward, General):
  1. *should-fix:* real names match only when capitalized
     (`scripts/check.mjs`), so a real name the list itself writes with a
     lowercase word (a "de" or "van" particle, a lowercase handle) can never
     hold a page. Latent: no current entry has one.
  2. *should-fix:* a misspelled or differently cased frontmatter key
     (`Portal:`, `portals:`) is ignored silently, so an `exclude` there
     wouldn't apply; a note title with `#`, `[`, `]`, or `|` drops all its
     rulings; malformed `#Section` entries are dropped without a count
     (`scripts/lib/vault.mjs`).
  3. *minor:* the merged rulings sit under an H2, so a future `# DM Notes`
     H1 at the end of the Policy would hide them from the generator's copy
     (fails closed), and an unclosed fence at its end would hide them from
     the raw parse too (fails open for `exclude`). Neither exists today.
  4. *minor:* if `post-report --reserve` fails on a transient API error,
     `finish` is skipped and the run publishes nothing, silently
     (`sync.yml`; `continue-on-error` on that step fixes it).
  Also minor: code comments in `sync.yml`, `scripts/sync-local.mjs`, and
  the report issue's body still say "nightly".

**An open sync PR** (content #6, from the run of 2026-12-02) is still open
at the close. `/portal-page` refuses to run while it is, so the DM merges or
closes it before the next interactive session.

## M7: The Iridia look

### Delivered

- **Images through the compiler** (`scripts/lib/images.mjs`, SPEC §5.6):
  - an **image index** of the raw vault's images (`png`, `jpg`, `webp`,
    `gif`), each with a content hash. It holds vault paths, so it's private:
    local mode writes it to the work folder as `images.json`, never to a
    repo;
  - images in a `DM Notes` folder or a dot folder are never published. An
    embed that could also mean one of them, or several images, is
    `ambiguous` and holds the page;
  - **battle maps are held by default**: any path word that is or ends in
    "map" or "maps", or is "battle", "combat", "encounter", "grid", or
    "tactical" (`Harbor Map.png`, `HarborMap.png`, `citymaps/…`);
  - **`image <file>: …` rulings**: the file by name, path, or wikilink,
    case-insensitively (no extension matches any). Only exactly "publish",
    optionally with a parenthetical that cites a note, publishes; anything
    else holds, and a hold beats a publish. A publish that matches several
    files publishes none. Rulings that name no image are counted in the
    report. A note's frontmatter may carry them too
    (`portal: ["image Portrait.png: publish"]`), and the vault reader turns
    that entry into the Policy's own `- image …` line;
  - **a page may embed only an image its own note embeds** in the sanitized
    view, compared by the file each resolves to (`images:not-in-note`).
    That's required, not evidence: an image is a claim, like a description
    (SPEC §3.2);
  - the compiler turns `![[file.png]]` (by name or path, with or without a
    `|size`) into `![<page title>](../…/assets/images/<hash>.<ext>)`,
    relative to the page, so Astro optimizes it. Alt text is the page title,
    without brackets or backslashes. A held, missing, ambiguous, hidden,
    unreadable, or too-large (over 25 MB) image holds the page (`images:*`,
    a formatting code, so the page reverts), except on a handout, which
    drops the image and keeps its text. A source that writes a Markdown
    image itself is held. Without an index, every embed is stripped, as
    before;
  - images are fully decoded when indexed (with a pixel limit), so a
    damaged file holds only its pages. A held or hidden image keeps its
    byte-identical copies held too. The asset hash covers an encoder
    version, so a change to the encoder renames every asset;
  - `writeAssets` writes each image the final pages use to the content
    repo's `assets/images/<hash>.<ext>`, resized to at most 1600 px on its
    longest side and re-encoded, which drops EXIF and every other metadata
    field. It never rewrites an existing asset (its name is its source's
    hash), and removes assets no page uses, so an image comes down with the
    last page that shows it.
- **Checks and guards:**
  - the page rules accept exactly that image form, at the page's own depth;
    anything else is `images:markdown` (and a relative link is still
    `links:external`);
  - `checkPages` refuses a page that refers to an asset the index doesn't
    publish (`images:missing`), so a page reverted to a version that shows
    a now-held image is dropped, and its asset removed. Without an index,
    any image fails (`images:unverified`). An image's alt text must be the
    page title (`images:alt`). To the name checks an image reads as
    nothing where it stands (so it can't split a name), and its alt text
    is checked on its own;
  - the build guard refuses anything in `assets/` but hash-named images,
    and a page whose image isn't staged;
  - `check-site` allows `<img>` and `<source>` only from hash-named
    `_astro/` files (`<32 hex>.<astro hash>.<ext>`, `src` and every
    `srcset` entry), an `<img>` only with an `alt` attribute, and only the
    attribute values Astro writes.
- **The sync** builds the index in `finish` (from the raw vault, with the
  merged Policy's image rulings), passes it to the compiler and the checks,
  writes assets after the pages, and commits `docs` and `assets` together
  (`CONTENT_DIRS`). The off-mode preview copies both. `commitAll` skips a
  path that is neither on disk nor tracked, since a content repo may have no
  `assets/` yet. The report and the counts line give image counts.
- **Staging:** `stage-content` copies `assets/` to `src/content/assets/`
  (git-ignored), where the pages' relative paths point, and refuses any
  other file there.
- **The theme** (`src/styles/theme.css`, `portal.css`): an iridian
  green-blue and brass palette; dark mode is ink, light mode parchment.
  Every text and badge colour pair is at least 4.5:1 (checked by script).
  Headings and reading text in a book face from the reader's own fonts
  (Iowan Old Style, Palatino, Georgia), UI in the system face; no web
  fonts, so the site loads nothing from elsewhere.
- **Component overrides** (`src/components/`):
  - `SiteTitle`: an inline-SVG emblem, the title, and the campaign's name on
    wide screens. The favicon is the same emblem, with a dark-mode variant;
  - `PageTitle`: badges under the title (category; a place's region path; a
    hero's or party page's campaign; a session's campaign and act) and
    "Also known as" for aliases. Only frontmatter the page already carries;
  - `MarkdownContent`: renders the compiled Markdown as Starlight does, then
    "Mentioned in" (backlinks, sessions first in play order, then pages by
    title) on every page but the landing page, which gets its own sections
    instead. They sit outside `.sl-markdown-content`, and the override has
    no scoped styles, so `check-site`'s content allowlist still covers
    exactly the compiled Markdown.
- **The landing page** (`Landing.astro`): the latest session of each
  campaign, then The Story So Far (the compiled landing page), then each
  campaign's party page and heroes with portraits (a monogram when a hero
  has none), browse tiles with counts, a tile for each session index, and
  the eight most recently updated pages (from `lastUpdated`).
- **Portraits:** a page whose body opens with an image shows it as a framed
  portrait, floated right on wide screens and centred above the text on
  narrow ones (CSS only, no new frontmatter). The landing page uses the
  same image for the hero's card, through `astro:assets`.
- **Browse pages** (`src/pages/browse/[group].astro`): People (by category),
  Places (by top-level region), Organizations, Items, History, Lore,
  Handouts. A group with no pages has no page.
- **Site data** (`src/site/catalog.mjs`): backlinks, latest sessions,
  parties, recently updated, groups, and portraits, all computed from the
  compiled pages at build time. It lives outside `src/lib/`, which must not
  depend on Astro.
- **Images in Astro** (`astro.config.mjs`): `layout: 'constrained'` with
  responsive styles, so every image gets a `srcset` of WebP widths.
- **The performance budget** (`check-site`): each HTML page under 250 KB,
  each optimized image under 300 KB, and the site's CSS under 150 KB and
  JavaScript under 200 KB in total (uncompressed).
- **The `/sync-portal` skill and the publication policy in `CLAUDE.md`**
  now allow an image embed that the note itself embeds, on its own page,
  with the portrait first.
- **Fixtures:** invented images in `test/fixtures/world/images/` (three
  portraits, a map published by a ruling in `test/fixtures/world/policy.md`,
  a battle map held by default, and a `DM Notes` image), embedded by four
  fixture sources; two new failing fixtures (`images:held`,
  `images:hidden`); the image file names are on the fixture's list of
  strings that must never reach the built site.
- **The vault's `/portal-page`** (with the DM's go-ahead, 2026-12-02; two
  local vault commits, pushed with the next session's `push`): the helper
  imports `scripts/lib/images.mjs`; `refresh` commits the content clone's
  `docs/` and `assets/`; `check` passes the last refresh's image index
  (`images.json`) and the sanitized notes' embeds to `checkSources`;
  `context` lists the images a note embeds and whether each can be
  published, with the ruling that would publish a held one. The skill
  allows an image the note itself embeds, portrait first, and says an
  embed isn't evidence by itself.
- **Tests:** 186 unit tests (up from 165) and 16 site tests (up from 11).

### Verification (2026-12-02)

Checked locally first, against the fixture build and a local build of the
real content (staged from the content clone, git-ignored, nothing
committed; counts only here):

- **Lighthouse** 12.3 (mobile, headless Chromium 131): accessibility,
  performance, and best practices all **100**, in both light and dark mode,
  on the real landing page, a hero page, and a session page; and 100 on the
  fixture's landing page, a hero page with a portrait, a place with a map,
  and a browse page.
- **360 px:** every page of the real build (157 pages) and of the fixture
  build (30), in both themes, has no horizontal scroll (Playwright,
  `scrollWidth` at a 360 px viewport).
- **No image's original file name in the built site:** the fixture's six
  image file names are on its list of strings that must never appear, and
  the site test searches every built file, Pagefind's index decompressed.
  Every built image is named `<32 hex>.<astro hash>.webp`, and `check-site`
  refuses any other image source.
- **Content `main` stays buildable:** origin's content `main` (169 pages)
  builds with this code, and `check-site` passes on it (179 HTML pages,
  within the performance budget). The real site had 90 KB of HTML on its
  largest page, 100 KB of CSS, and 120 KB of JavaScript.
- **Colour contrast:** every text and badge colour pair is at least 4.5:1
  in both themes (computed; the lowest is 6.7:1 for badges).
- **The vault helper:** `refresh`, `context`, and `check` run against
  throwaway clones of the content and state repos (`PORTAL_PAGE_STATE`,
  `PORTAL_PAGE_CONTENT`, `PORTAL_PAGE_WORK`), with the real vault: 169
  pages, nothing changed, nothing held; 18 vault images, all publishable by
  default; a real note's own image compiles to a hash-named asset in
  `check`, and an image the note doesn't embed fails `images:not-in-note`.
  `apply` followed by `refresh` wasn't run, even on the throwaway clones:
  the auto-mode classifier refused it as an outward action.
- **The DM's approval of the design:** given on the live site, 2026-12-02
  (see the table below).

**Live (2026-12-02),** after pushing `6d5b833`: CI and the dispatched deploy
passed, and the public deploy log shows counts only ("staged 169 page(s),
0 image(s)", "Build passed: 179 HTML page(s)", and the `check-site` pass
with the performance budget).

| Criterion | Result |
| --- | --- |
| The DM approves the design | **Met:** the DM approved it on the live site (2026-12-02), after the first portraits went live. |
| Lighthouse accessibility at least 95 on the landing, character, and session pages | **Met, on the live site:** 100 on all three, in light and dark mode (performance and best practices 100 too). |
| Pages work at 360 px with no horizontal scroll | **Met, on the live site:** all 178 pages, both themes. |
| No image's original file name in the built site | **Met by construction and in tests:** the live site has no images yet (no published page embeds one). The fixture build's site test finds none of its six file names anywhere, and every deploy's `check-site` refuses an image that isn't hash-named. |

The sitemap and `robots.txt` still return 404.

**Update (2026-12-02): the first images.** At the DM's request, `/portal-page`
passes added the vault portraits to the main party's four hero pages and
one ally's page. The heroes' are covered by the global rule that their
appearance is known; the ally's by an `image` ruling in her frontmatter.
The helper's `check` passed each draft; `refresh --preflight` wrote and
committed the five assets with the pages; the helper's `push` deployed
them. On the live site each page opens with its portrait, its alt text is
the page title, and its source is a hash-named `_astro/` WebP; the
landing page shows the four heroes' portraits; no original file name
appears on those pages. A follow-up CSS fix keeps heading rules beside a
floated portrait, and backs cut-out (transparent) portraits.

### Close (2026-12-02)

The DM approved the design, so every "Done when" criterion is met. At the
close: 186 unit tests, the fixture build, `check-site`, and the 16 site
tests pass; content `main` (169 pages, 5 images) builds and passes
`check-site` within the performance budget. M7's spec changes were already
in SPEC.md; §6 now marks M7 done and M8 next. The questions for the DM that
M7 raised (image defaults, images in recaps) are under Carried forward, M8.

### Review

Three rounds of independent review (Opus, medium effort), with probes on
invented images, sources, and pages:

1. **Round 1:** no leak path; four should-fix findings and several minor
   ones, all fixed:
   - an escaped bracket in alt text (`![x\](…)](…)`) passed the page rules
     and let any same-site path become an image source (`check-site` would
     have caught it at deploy);
   - `image` rulings failed open when written as a wikilink, without an
     extension, with a hedge, or after an earlier publish;
   - "an image the note embeds" wasn't enforced, so an embed copied out of
     a DM-only callout would publish;
   - deleting an asset by hand neither took it down nor stayed deleted
     (documented: take an image down with a hold ruling);
   - minor: an image could split a hidden name past the name checks; a
     truncated image would fail the whole run; a byte-identical copy got
     around a hold; existing assets were never re-encoded; `<source>` wasn't
     checked; more battle-map words.

   Also raised: the vault helper committed only `docs/` and checked drafts
   without the image index. The DM had already asked for the helper to be
   updated, and it was.
2. **Round 2:** no leak; three should-fix and six minor findings, all
   fixed: the note rule compared file names, not images; a source could
   write the compiled image form itself (skipping the note rule and the
   alt text's name check); a handout with an image would be held; a hedge
   in parentheses published; rulings on hidden images counted as matching
   nothing; a shared-name publish covered every file of that name; copies
   of hidden images were published.
3. **Round 3:** nothing blocking, no leak; five minor findings. Fixed:
   image syntax in inline or fenced code failed the new rules; a publish
   with a folder could still match several files. Documented: bumping the
   encoder version drops reverted pages with images for one run; a
   parenthetical after "publish" isn't read beyond needing a citation.

### Findings

- **Images need site code and compiler code together.** Astro optimizes a
  Markdown image only by a relative path from the page, so the compiler
  writes `../…/assets/images/…` and staging puts `assets/` next to `docs/`
  in `src/content/`, where those paths land. The page rules check the
  `../` count against the page's depth.
- **Astro keeps the source file name in its output** (`<name>.<hash>.webp`),
  so hashing the name in the compiler is what keeps original names out of
  the site. Astro's own re-encode drops metadata too, but the content repo
  holds exactly what is public, so the compiler strips it first.
- **Starlight gives the landing page an empty id** in route data, while the
  collection calls it `index`; the body override accepts both.
- **A component's scoped styles would put attributes on
  `.sl-markdown-content`** and fail `check-site`'s content allowlist, so the
  overrides have no scoped styles; all styles are global, in
  `src/styles/`.
- **Starlight wraps headings** (`.sl-heading-wrapper`) for their anchor
  links, so heading rules and spacing target the wrapper.
- **The battle-map rule is a name heuristic.** A battle map named, say,
  "Docks at night.png" publishes if a published page embeds it. The
  evidence rule and the DM's review cover it; a hold ruling fixes one.
  **For the DM:** should images other than hero portraits be held by
  default, like maps? Not built.
- **The index reads every vault image on every run** (18 now, all small).
  Cache it by size and modification time if that grows slow.
- **Images in recaps** still make a session non-verbatim (`extractRecap`),
  so its page isn't published until the recap has no embed. Raise with the
  DM before M8's read-through.
- **Playwright's Chromium download stalled** at the unzip step under
  Node 26. Unzipping the downloaded archive by hand (`ditto -x -k`) into
  the browser cache worked. Lighthouse and Playwright were installed in a
  scratch folder, never in this repo.
- **The DM decided M5's round 4 code findings are non-issues** (2026-12-02),
  so they weren't fixed before M7's push, as Carried forward had asked.

### Where M7 differs from the spec

All of these went into SPEC.md at this close (§2, §3.2, §5.1, §5.2, §5.6,
§5.9, §5.11, §5.14, §6), with a dated note in §2.

- A page may show only images its own note embeds, and that isn't
  evidence by itself (§3.2, §5.6).
- Battle maps are found by name, with more words than "map"; a hold beats
  a publish; rulings match any form of the file name (§5.11).
- Handouts drop an image they may not show instead of being held (§5.6).
- The landing page, badges, backlinks, browse pages, and portraits are
  site code, with no new frontmatter; a performance budget is part of
  `check-site` (§5.2).
- The helper's interface gains `scripts/lib/images.mjs`, and `refresh`
  commits `assets/` (§5.14).

### Update (2026-12-05): session citations as reference marks

At the DM's request, pages read more smoothly: a session citation renders
as a numbered superscript mark, wiki style, with a References list at the
end of the page.

- **Built in the site, not the content.** `src/integrations/citations.mjs`
  is an mdast plugin for Sätteri (Astro 7's Markdown processor; remark
  plugins would need `@astrojs/markdown-remark`, a new dependency). A small
  integration adds it to the processor and fails the build if the processor
  isn't Sätteri. Page sources, the compiler, the generator, the checks, and
  "Mentioned in" are unchanged: they still see `([[Session 3]])`, which is
  what the evidence rules (SPEC §3) and the DM's review need.
- **What counts as a citation:** a parenthesis holding only links to session
  pages, separated by commas, semicolons, or "and" (a mark each), or by a
  dash (a range, one mark). Anything else is left as written, as are
  headings and links. Marks number by first appearance; a session cited
  again reuses its number, and its reference has a back link for each use.
  Each mark carries the session's name as a tooltip.
- **check-site** allows the three new classes (`portal-cite`,
  `portal-references`, `portal-ref-back`) and a `title` only on a link
  inside a `sup.portal-cite`.
- **Checked:** unit tests (`test/unit/citations.test.mjs`, and check-site
  cases), a site test on the fixture, `npm run build && npm run check:site`
  on the real content (pass; every parenthesized session citation outside
  a heading became a mark), and a look at a real page at desktop and phone
  widths.

### Update (2026-12-07): page effects

At the DM's request, a page can opt in to a visual effect, so a record can
look as if it's decaying. Sources stay plain Markdown.

- **The field.** `effect` (`EFFECTS = ['corrupted']` in `src/lib/model.mjs`)
  joins `PAGE_FIELDS` and the schema. `pageSchema` refuses it on session
  pages and the landing page (`schema:rule`); an unknown value is
  `schema:effect`. The compiler, the generator's `formatPage` calls, the
  session publisher, and the build-time guard all derive from
  `PAGE_FIELDS` or `SOURCE_FIELDS`, so they needed no change.
- **The wrapper.** `MarkdownContent.astro` wraps the content in
  `<div class="portal-effect portal-effect--corrupted">`, outside
  `.sl-markdown-content`, so check-site's content allowlist is unchanged
  for it. "Mentioned in" stays outside the wrapper.
- **Blanks.** `src/integrations/redactions.mjs` wraps each run of `█`
  outside code in `<span class="portal-redacted">`, on every page. The
  mini-spec asked for a rehype plugin in `markdown.rehypePlugins`; Astro 7's
  processor is Sätteri, so it's a Sätteri hast plugin, added by a small
  integration (like the citation marks), and the build fails if the
  processor isn't Sätteri. check-site allows `portal-redacted`.
- **The CSS** (`src/styles/portal.css`, scoped under the wrapper): struck
  text melts instead of being struck (sharp again on hover or focus, with
  its paragraph), the
  blanks glitch every few seconds with a two-tone colour split from the
  theme tokens, the caution aside gets scan lines, a broken edge, and a
  colour split on its title, and paragraphs soften now and then. All
  movement is inside `prefers-reduced-motion: no-preference`; without it,
  struck text is faintly blurred and faded, and nothing moves.
- **Where it differs from the mini-spec.** The melt sags (an animated
  relative `top`), blurs, fades, and drips (`text-shadow`), but doesn't
  stretch: `scaleY` needs a transform, so `inline-block`, and an
  inline-block phrase can't wrap with the text around it (review round 1).
  Expressive Code's own `<del>` markers in code blocks are left alone.
- **Fixtures.** A new fixture item, *The Harbor Ledger*, carries the
  effect, with struck text, blanks, code, and a warning callout; the
  Sunstone Amulet links to it, so it has "Mentioned in".
- **Checked:** unit tests (check, compile, guard, check-site, and
  `test/unit/redactions.test.mjs` through Sätteri), a site test on the
  fixture page, `npm run build:fixture && npm run check:site`, and
  screenshots of the fixture page in both themes, with reduced motion on
  and off.

### Update (2026-12-07): stronger strikes, melting letters, and colour

The DM's feedback on the live page: struck text didn't read clearly enough
as struck, and the twitching blanks never changed colour.

- **Struck text stays struck**, with a heavier strike, and is greyed,
  blurred, and faded, so readers skip it but can still read it with effort.
  The strike is a background on the phrase (with `box-decoration-break:
  clone` for wrapped lines), not a `line-through`: a text decoration moves
  with each relatively positioned letter, so the line broke up as the
  letters melted (review round 3).
- **Letters melt one by one.** `src/integrations/melt.mjs` (a Sätteri hast
  plugin, after the redaction marks) wraps each letter (grapheme) of struck
  text in `span.portal-melt-char`, only on pages whose frontmatter has the
  `corrupted` effect (it reads the frontmatter Astro passes the
  processor). CSS has no randomness, so overlapping `nth-child` cycles
  (durations on 2n, 3n, 5n, 7n; delays on 3n+1, 4n+2, 5n+3, 7n+4, 11n+5)
  give each letter its own clock, and a custom property offsets each
  phrase. A letter sags below the strike, drips, fades, and re-forms. The
  letters stay inline, and the site test checks that Pagefind still
  indexes the struck words whole. check-site allows `portal-melt-char`.
- **Blanks flash colour.** Three glitch patterns on different clocks
  flash a blank vivid magenta, cyan, lime, or amber for a few frames, then
  back to the text colour. The colours are new theme tokens
  (`--portal-glitch-*`, a vivid set for each theme).
- **VoiceOver on iOS** (the DM checked, 2026-12-07) reads struck text as
  whole words, announced as "deletion" (the `del` element's role), which
  is kept: it's the only cue that the text is struck. The letter spans
  and blanks don't split what it reads; links and other style changes
  do, as on any page. Desktop screen readers, copy-paste, and Pagefind
  read the words whole.
- **Checked:** unit tests (`test/unit/melt.test.mjs`, check-site), the
  site test, `npm run build:fixture && npm run check:site`, and
  screenshots in both themes, with reduced motion on and off.

### Update (2026-12-09): downloadable files

At the DM's request, a page can offer a PDF or EPUB for download, so the
party's in-world books can be read in full on the portal.

- **The pipeline is the image pipeline's.** `scripts/lib/files.mjs` reads
  files and builds download URLs; the index, the resolver, and the
  note-links rule live with the images in `scripts/lib/images.mjs`, so the
  sync, the compiler, the checks, and the vault's helper (which pass the
  image index around already) needed no new plumbing. The index gains a
  `files` list; `imageResolver` gains `resolveFile`, `publishedFile`,
  `fileSourceOf`, `fileText`, and `fileCounts`; `embedsIn` now also returns
  the files a note links or embeds; `buildImageIndex` takes `fileRulings`.
  Existing exports keep their behaviour.
- **Held by default.** A file is published only by a `file <name>:
  publish` ruling (in the Policy, or a note's `portal` frontmatter). Images
  publish by default because the sync re-encodes them; a file is copied as
  it is, metadata and all.
- **What the checks read.** An EPUB's text entries in full (attribute
  values and entry names too), and a PDF's information dictionary and XMP,
  compressed object streams included, go through the hidden-name and
  real-name checks with the page that links the file (`files:hidden-name`,
  `files:real-name`). A PDF's body text isn't read: it's stored as font
  glyph codes, and decoding it needs a PDF library. The `file` ruling is the
  DM's word for it. The zip and Flate readers cap what they inflate (64 MB
  per file), and anything malformed is `unreadable`.
- **Links.** A page source links the file (`[[Book.pdf|Download the
  PDF]]`); the compiler writes `[label](<base>/downloads/<hash>/<page>.<ext>)`.
  The file name comes from the page's slug; the hash folder gives a changed
  file a new URL. A bare link's label is the page title and the type. A
  hand-written link into the downloads holds the source (`files:markdown`).
- **Content and site.** The sync writes `assets/files/<hash>/<page>.<ext>`
  in the content repo (the deploy's sparse checkout of `assets/` already
  covers it). Staging copies it to `public/downloads/` (git-ignored), and
  copies only `assets/images/` to `src/content/assets/`. The build guard
  checks `public/downloads/` (`structure:download`, `files:missing`), and
  `check-site` checks the built `downloads/` (file names, a 10 MB budget,
  and that every download link reaches a file). Download links are styled
  as buttons by CSS alone (an attribute selector on the link), so the
  content allowlist is unchanged.
- **Fixtures.** The fixture world gets an invented EPUB with a `file`
  ruling, linked from *The Harbor Ledger*, and a PDF with no ruling, which
  must not reach the site.
- **Checked:** `npm test` (new `test/unit/files.test.mjs`: readers,
  index, compiler, checks, writing, guard, staging, rulings), `npm run
  build:fixture && npm run check:site && npm run test:site` (a new site
  test on the download).

### Update (2026-12-09): collapsed asides

At the DM's request, a page can keep an aside closed until a reader opens
it (for content notes on a download, say).

- **The compiler** adds `{collapsed}` to a folded callout's directive
  (`[!warning]- Title` → `:::caution[Title]{collapsed}`). The page rules
  already accept directive attributes. Before this, a fold marker was
  dropped; no published page had one.
- **The plugin** (`src/integrations/collapsible.mjs`) is a Sätteri mdast
  plugin with a `containerDirective` visitor, registered before Starlight's
  (the integration is listed first), that builds `details` > `summary` +
  content with Starlight's aside classes. Starlight drops attributes it
  doesn't know, so a hast pass can't find the marker, and wrapping the
  directive from a `before` hook didn't survive Sätteri's tree. Starlight's
  aside icons aren't exported, so the summary has a CSS chevron.
- **check-site** allows `details`, `summary`, and `portal-aside--collapsed`
  in the content area.
- **Checked:** `test/unit/collapsible.test.mjs`, the compile test's fold
  case, a fixture folded callout on *The Harbor Ledger* with a site test,
  and `npm run build:fixture && npm run check:site`.

### Update (2026-12-11): link previews

A reader asked for previews on links to other pages
([`docs/specs/link-previews.md`](docs/specs/link-previews.md), decisions
with the DM on 2026-12-10). Pointing at, focusing, or tapping a link in a
page's text shows a card with the target's title, first badge, one-line
description, and portrait thumbnail.

- **The index.** `src/pages/link-previews.json.js` builds
  `/link-previews.json` from `catalog()`: one entry per compiled page but
  the landing page, keyed by slug, with `t`, `c` and `tone` (the first
  badge, from `badgesFor`), `d`, and `p`, each left out when empty. The
  fields come from a new `previewOf` in `src/site/catalog.mjs`. A session's
  `d` is its summary (its description if it has none). The thumbnail is
  `getImage()` of the portrait at 96×120, WebP, cropped from the top like
  the landing page's, so it's a hash-named file in `_astro/`.
- **The script.** `src/scripts/link-previews.js`, loaded from a `<script>`
  in the `MarkdownContent` override and bundled by Astro into `_astro/`
  (5.8 KB minified, above Vite's 4 KB inline limit; the site test and
  check-site would catch an inline copy). Event delegation on
  `.sl-markdown-content`; the card is one popover (`popover="manual"`)
  appended to `<body>`, built with `createElement` and `textContent` only,
  styled in `portal.css` with the badge classes and theme tokens.
- **check-site** checks `link-previews.json`: it must exist and parse;
  every key is a built page other than the landing page; every entry has
  only the five fields, each a one-line string, with a known tone; each `t`
  matches that page's `<h1>`; each `c` and `tone` match that page's first
  title badge; each `d` is that page's meta description, or exactly a
  paragraph in a list item that links to the page (a session's summary, on
  its index; Starlight gives session pages the site's description); and
  each `p` is a hash-named `_astro/` image that exists.
  The index has its own budget, 150 KB uncompressed. Counts only, as
  always.
- **Checked:**
  - `npm test`: new check-site cases (a good index; a missing,
    unreadable, or non-object index; an extra field, a two-line or
    non-string field, an unknown tone; an unknown slug, the landing page;
    a wrong title; a description no page shows; a missing, misnamed, or
    outside thumbnail; an index over budget), and no slug in the output.
  - `npm run build:fixture && npm run check:site && npm run test:site`:
    two new site tests (an entry for every fixture page but the landing
    page, with only allowed fields and no hidden fixture name; a
    thumbnail on the page with a portrait and none on one without; the
    script is a bundled `_astro` module on content pages and absent from
    the landing, browse, session index, and 404 pages).
  - **By hand, in Chromium through Playwright** (in a scratch folder, not
    the repo), on the fixture site: 50 checks, all passing. Hover (the
    300 ms delay, crossing into the card, closing after leaving both,
    `aria-describedby` set and removed); keyboard Tab and Escape; a link
    to a heading on another page; a citation mark, a References link, a
    same-page anchor, "Mentioned in", the sidebar, a download, the landing
    page, and a browse page (no card); a modifier click (not touched); both
    themes; every link on a page at 360 px (inside a 16 px margin, the
    wrapped link anchored to the hovered line, flipped above near the
    bottom, no horizontal scroll); touch at 360 px (first tap previews and
    focuses "Open page", Escape closes and stays closed, a tap elsewhere or
    a scroll closes, a second tap navigates, "Open page" navigates, a
    citation tap still jumps); a slow index (the first tap waits and
    previews); a failing index (taps navigate); reduced motion (no
    animation). The index is fetched only on the first interaction, once.
  - **On the real content** (`npm run stage`, `npm run build && npm run
    check:site`): check-site passes; the index has 194 entries (190 with a
    description, 6 with a thumbnail) in 37 KB; the site's JavaScript is
    114 KB in total. Driving 30 real pages the same way (counts only): 109
    hovers and 25 taps opened a card whose title matched its index entry,
    with no navigation on the first tap and no page errors.
  - **On the live site**, after the push (CI and the deploy green): the
    index has the same 194 entries and 6 thumbnails; a content page loads
    the bundled script and the landing page doesn't; the same 30-page
    browser run, at 1280 px with a mouse and at 360 px with touch, opened
    109 hover cards and 25 tap cards, every title matching, with no page
    errors. So hover, focus, and tap work on desktop and phone sizes, and
    citation marks, downloads, anchors, and links outside the page text
    are unchanged (the fixture run above checks those one by one).
- **Where it differs from the spec:**
  - The script loads only on **compiled pages** (not the landing page,
    browse pages, session indexes, or 404), since their lists are out of
    scope and they aren't page text.
  - **A first tap while the index is loading** waits for it, up to a
    second, then previews, or navigates as the link would have. Fetching
    starts on the tap itself, so without the wait the first tap on a page
    would usually just navigate.
  - **A card opened by keyboard focus follows its link on scroll**, since
    moving focus often scrolls the page; hover and touch cards close on
    scroll, as the spec says.
  - **check-site also checks descriptions and tones** (above), and fails
    when the index is missing, so a broken endpoint can't pass silently.
- **Found by hand:** on touch, Escape gave focus back to the link, and that
  programmatic focus counts as `:focus-visible`, so the card reopened at
  once. The focus handler now ignores the focus `close()` gives back.
- **Fixed after release (2026-12-11):** on an iPhone (the DM, in Firefox
  for iOS, which like every iOS browser uses WebKit), a tap navigated
  straight to the page. WebKit reports a tap's `click` as
  `pointerType: "mouse"`, and the script believed the click over the
  `pointerdown`, which says `touch`. Chromium reports `touch` for both, so
  the browser checks missed it. A click now counts as a tap when a touch
  `pointerdown` on the same link came just before it. Reproduced in
  Chromium with a touch `pointerdown` followed by a "mouse" click (the
  card didn't open before the fix, and did after it; a second tap
  navigates); the 61 browser checks still pass.
- **Fixed after release, second (2026-12-11):** with taps previewing, the
  DM found that "Open page" didn't navigate. In WebKit a tapped link
  doesn't take focus, so the tap dropped focus from "Open page" (where
  the script had put it) to nothing; the card's `focusout` handler closed
  the card, and the click landed on the page body. A second tap on the
  original link failed the same way. The card now closes on `focusout`
  only when focus moves to something else (Tab, say); a tap elsewhere and
  Escape close it as before. Reproduced and checked in Playwright's WebKit
  build (Playwright's installer hung while extracting under Node 26, so
  its downloaded zip was verified and extracted by hand). The browser
  checks now run in both engines: 61 of 61 in Chromium, and 61 of 61 in
  WebKit, whose keyboard checks use Option+Tab, since its Tab skips links
  by default, as Safari's does.
- **Fixed after release, third (2026-12-11):** on an iPhone, after one
  link's card was shown and dismissed with a tap elsewhere, a tap on a
  link that card had covered navigated at once. It didn't reproduce
  exactly in desktop WebKit (no iOS simulator here), so three weak points
  went:
  - **Taps:** a click counted as a tap only if its touch landed on the
    same link. iOS moves a tap that lands just beside a link onto the
    link, so the touch can hit the text around it while the click (marked
    "mouse") hits the link. A click is now a tap when the last pointer
    down, anywhere, was a touch (and it isn't from the keyboard:
    `detail` 0). A second tap that lands beside an open card's link, and
    so closes the card first, still navigates.
  - **Focus after a tap:** closing a touch card handed focus back to its
    link; if iOS keeps that focus, a later focus event could reopen the
    old card over the next link (reproduced in WebKit by focusing the link
    after the tap away). Only Escape hands focus back now; otherwise it's
    dropped.
  - **Keyboard cards** open only when the last input was a key press, so
    focus left by a tap or a script can't open one.

  Checked in both engines with simulated iOS taps (a touch beside the
  link, then a "mouse" click on it): 67 of 67 browser checks in Chromium
  and in WebKit, and the reported sequence, in four variants, on a local
  build of the real content.
- **Checked on a phone (2026-12-11):** the DM, on an iPhone in Firefox
  for iOS, moved through several pages on the live site, tapping around,
  after the third fix: cards, "Open page", second taps, and tapping away
  all worked as expected. That closes the spec's "on a phone" check.
- **A known limit:** the first time a reader focuses a link by keyboard,
  the index is fetched after the focus event, so a screen reader may not
  announce that first card. Later focuses are announced.

#### Review

An independent subagent (Opus, medium effort) reviewed the change.

- **Round 1:** no high-severity findings, two medium, seven low. All
  fixed:
  - *(medium)* check-site didn't check `c` against the page: it now must
    match the page's first title badge, text and tone.
  - *(medium)* the description fallback was a substring search over every
    page's text, so almost anything passed for sessions: it's now an exact
    match with a paragraph in a list item linking to the page.
  - *(low)* hovering another link took the card from a keyboard-focused
    link: hover is ignored while a focus card is open.
  - *(low)* a focus card stayed pinned to the viewport's edge when its
    link scrolled away: it now closes once the link is out of view.
  - *(low)* two quick taps on a slow index could navigate to the first
    link: only the latest tap counts.
  - *(low)* the card's ids could clash with a heading slug: renamed to
    `portal-lp-card…`.
  - *(low)* the first keyboard focus may go unannounced: recorded above.
  - *(low)* the bundle relies on staying above Vite's inline limit: a
    comment in `MarkdownContent.astro` says so, and what to do.
  - *(low)* the card's CSS width counted a classic scrollbar: the script
    sets the limit from the viewport's client width.

  After the fixes: `npm test`, the fixture build, check-site, and the site
  tests pass; the browser checks grew to 56, all passing; and the real
  build passes check-site with the same counts as above.
- **Round 2:** all nine fixes confirmed, no regressions, no high or medium
  findings; three low:
  - a focused link under Starlight's fixed header counted as in view, and
    the card could sit over the header: the bottom of the fixed bars (the
    header, and "On this page" on phones) is now the top of the view, for
    closing and for placing the card;
  - a tap still waiting for the index acted after the reader tapped
    elsewhere or scrolled: either now cancels it;
  - check-site reads a list item only up to its first `</li>`, so an item
    with a nested list is read in part: that can only fail a description,
    never pass a wrong one, so it's noted in a comment.

  After the fixes: 59 browser checks, all passing, and the suites as above.
- **Round 3:** the round-2 fixes confirmed; one low finding, fixed: the
  pending-tap fix also cancelled on resize, so a toolbar showing or a
  rotation during the wait swallowed the tap. Only a scroll of more than
  10 px cancels it now. 61 browser checks, all passing. No findings left.

### Update (2026-12-14): skill trees

The DM asked for a hero's skill tree on the portal, read-only, from the
tool's JSON export in the vault
([`docs/specs/skill-trees.md`](docs/specs/skill-trees.md), decisions with
the DM on 2026-12-14).

- **Reading a tree** (`scripts/lib/skill-trees.mjs`). `readTree` reads only
  `FullData`, and of it only the fields the spec lists; it fails closed with
  `trees:unreadable`, `trees:unsupported` (naming the feature), `trees:icon`,
  or `trees:too-large`. It normalizes as the spec says (padding, order,
  paragraphs, clamped points, WebP icons named by position), checks its own
  output against the tree schema (`unreadable` if it doesn't match), and
  hashes the normalized tree, each icon's source and greyscale flag, and
  `TREE_ENCODER_VERSION`.
- **The index** (`scripts/lib/images.mjs`) lists every JSON file outside
  `DM Notes` and dot folders: a tree export is read, anything else is
  `unreadable` (`not-a-tree`), so an embed of it holds the page with the
  spec's code. `imageResolver` gains `resolveTree`, `publishedTree`,
  `treeSourceOf`, `treeData`, and `treeCounts`; `embedsIn` returns tree
  embeds; `buildImageIndex` takes `treeRulings`. Existing exports keep their
  behaviour, so the vault's helper needed only additions.
- **The ruling.** `tree <file>: <ruling>` in `parsePolicy`, note frontmatter
  (`noteRulings`), and the generator's copy of the Policy (folders dropped),
  matched as an `image` ruling is. A changed tree ruling re-queues the notes
  that embed the tree (`notesEmbeddingRuledTrees`).
- **Compiling and checking.** A tree embed alone on its line becomes
  `::skill-tree{tree="<hash>"}` in a paragraph of its own; the other
  `trees:*` codes are the spec's, plus `trees:placement` (an embed that
  shares its line, sits in a list or a callout), `trees:page` (the landing
  page), and `trees:duplicate` (the same tree twice on a page: its ids would
  clash). The page rules accept that one leaf directive and refuse any
  other. `check.mjs` reads each skill's name, paragraphs, and resource names
  as page text: `trees:text` (a link, URL, markup, or DM marker), the vault
  path check, and in full mode `trees:hidden-name` (naming the skill) and
  `trees:real-name` (naming its position only, since its name may be the
  hit). The three drop the page; the other `trees:` codes revert it. Held
  items explain tree hits in their question.
- **Content and site.** The sync (CI and local) writes
  `assets/trees/<hash>/` and prunes it; staging splits it into
  `src/content/trees/` and `public/trees/` (both git-ignored); the guard and
  check-site have the spec's rules. The plugin
  (`src/integrations/skill-trees.mjs`) emits escaped static HTML as a raw
  HTML node; the tooltip (`src/scripts/skill-tree.js`) shares
  `src/scripts/card.js` and the `portal-card` class with link previews,
  which moved onto them unchanged.
- **The gate** (found while building). The CI sync's gate opened only on
  note, Policy, source, or content changes, so a point spent in a tree (or
  a replaced image or PDF) never started a run; local mode and the helper
  force one. The gate now also opens on `media`: a hash of every image,
  file, and tree outside `DM Notes` and dot folders, kept in `state.json`
  as `media_hash`. The first run after this records it without opening the
  gate.
- **Fixtures.** An invented *Lantern Path* for Wren Ashdown in the tool's
  format, with editor state that must be dropped (news, account, image
  names, background), eight skills with generated icons, every state, a
  dotted connection, a stale control point (drawn straight), a root with no
  points, a tool-icon skill, and a skill with two points (counted once in
  the totals); its page, a ruling, and a
  link from Wren's page. A second tree with no ruling stays off the site.
  Unsupported, SVG-icon, and malformed trees are built in the unit tests.
- **Checked:**
  - `npm test`: 241 tests, all passing; new
    `test/unit/skill-trees.test.mjs` (reader, codes, hash, state and totals,
    ruling, index, re-queue, compiler, checks, writing, page rules, guard,
    staging, drawing, plugin), new check-site cases, and a sync test (a ruled
    tree published by hash; a point spent in the vault opens the gate on
    `media` alone and replaces the folder with no Claude; a hold takes the
    page and its folder down).
  - `npm run build:fixture && npm run check:site && npm run test:site`:
    three new site tests (the page's totals, states, icons, list, and
    search; no file name, editor state, or held tree anywhere in `dist/`;
    the tooltip script bundled only on a page with a tree, and the frame's
    scrolling CSS).
  - **By hand, in Chromium and WebKit through Playwright** (in a scratch
    folder, not the repo), on the fixture site: 86 checks in each engine,
    all passing, in both themes. Hover (the delay, crossing into the card,
    closing after leaving both, `aria-describedby`), a quick pass, every
    skill's card inside the viewport, a click; keyboard Tab in list order,
    Escape, blur; a long description scrolling inside the card on a short
    screen; at 360 px no page scroll and a scrolling frame; touch (open,
    move, tap away, page scroll, frame scroll, Escape, the edge skill after
    scrolling the frame) and an iOS-style tap (a touch, then a "mouse"
    click); reduced motion; no JavaScript (the list has everything, no
    card). Then link previews again after the move to the shared card:
    hover, keyboard, Escape, a citation mark, first tap, "Open page",
    tap away, an iOS-style tap, and a second tap navigating.
  - **On the real content:** `sync-local --generator stub --budget 0
    --preflight` against the real repos passes (no page changes; the real
    tree is indexed and held, having no ruling yet). The throwaway branches
    were deleted. Then, on private copies of the three repos, a temporary
    note embedding the real tree with a ruling: the page passed the full
    checks against the real hidden-name and real-name lists, the preflight
    build and check-site passed, all 18 skills and 25 connections drew, the
    icons came to 52 KB in all (5 KB at most, re-read after review round 1), the totals matched the tool’s
    own stats summary, and at 360 px the frame scrolled while the page
    didn't. The copies were then deleted.
  - **The vault's helper** (`/portal-page`) gained the spec's changes: its
    `context` lists the note's trees, their status, and a publishable
    tree's skill count; its `check` names the skill in a tree's issues; its
    skill knows the `tree` ruling and the `trees:*` codes; and the vault's
    Policy syntax note lists the `file` and `tree` rulings. Run against the
    real vault, with throwaway copies of the state and content clones (so
    its local commits landed nowhere): `refresh` passed (no page changes),
    `context` showed the new section, and `check` passed on a published
    page's current source. On a private vault copy with the temporary trial
    note, `context` listed the real tree as publishable and `check` passed in
    full mode. The copies were deleted.
  - **Lighthouse** (accessibility only) on the fixture tree page: 100 on
    desktop and on mobile.
- **Found while building:** Astro's local content cache keys a page's
  render on its Markdown, so a change to the plugin's output (its totals,
  say) doesn't show in a local build until `node_modules/.astro` and
  `.astro` are cleared. CI and the deploy build from scratch, so they're
  unaffected; a tree's own change gives it a new hash, and a new directive.
- **Where it differs from the spec:**
  - **Connections are straight; control points are ignored.** The review
    read the tool's source (MIT, public): it draws every connection as a
    straight bar, centre to centre; its control-point UI is commented out,
    and a connection's `controlPoint` is set once, at its midpoint, and never
    updated. Drawing it as a curve would show what the tool doesn't, and a
    stale point could fall outside the tree. The format keeps `curve` (always
    `null`), and the plugin can still draw one.
  - **A per-skill prerequisite override, or an old export's `damage`, is
    `trees:unsupported`.** The tool stores and edits the override, but its
    own point rules use only the tree's mode (and still read `damage` as
    required points), so honouring the override would show a state the tool
    doesn't. The real tree uses neither. The spec's `all`-override fixture
    became a test of the refusal.
  - **The hash covers the icons' sources, not their encoded bytes**, which
    can differ with sharp's build (the DM's arm64 Mac and Linux CI); a unit
    test pins the fixture tree's hash, so CI catches any drift. A complete
    folder is kept, so two machines' encodes under one name cause no churn.
  - **No `defs`, `clipPath`, or `marker`.** Icons are cut to a circle when
    the sync encodes them, and arrowheads are their own small paths, so the
    SVG needs no `url()` references and check-site no exception for them.
    The allowlist gains `text` instead, for the monogram the spec asks for.
  - **A locked icon is written in greyscale by the sync**, rather than
    filtered in CSS: WebKit (so every iOS browser) doesn't apply CSS
    filters to an SVG `<image>`. A point spent re-encodes the tree anyway.
  - **The SVG is never wider than the tree's own size**, so a small tree
    isn't blown up; `max-width` is 1.25 × `--portal-tree-min`, so no second
    inline style is needed. The frame shows scroll shadows at an edge with
    more tree beyond it.
  - **The frame's label is "Skill tree"**, not the page's title: the
    Markdown plugin doesn't see the page's frontmatter.
  - **The totals count each taken skill's value once**, not value × points
    as the spec said: the review read the tool's `calculateTotalStats`,
    which adds a plain value once however many points the skill has (only
    its formula values scale with points). The spec asked for the totals to
    be checked against the tool's summary, and the DM compares the two side
    by side, so the portal follows the tool. Every skill in the real tree
    has one point at most, so the two agree today. The tool's formula
    values (`10%`, `[5 * CurrentPoints]`) are `trees:unreadable`, failing
    closed. **For the DM:** say if value × points is wanted after all.
  - **A mouse click on a skill opens its card at once**, as well as hover.
  - **Codes added:** `trees:placement`, `trees:page`, `trees:duplicate`,
    `trees:text`, and in the guard `trees:schema`, `trees:stray-icon`,
    `trees:missing-icon`, `trees:unused`, and `structure:tree`.
  - **The `media` gate reason** (above), which the spec's update flow
    needed for the CI path.
  - **A hidden tree isn't read** (it's listed `hidden` with no hash), since
    `.obsidian` is full of JSON; so a visible copy of a `DM Notes` tree isn't
    caught as a copy, as an image's would be. A tree still needs its own
    ruling to publish.

#### Review

An independent subagent (Opus) reviewed the change, reading the tool's
public source to check its semantics.

- **Round 1:** no privacy or fail-open hole; one high, one medium, three
  low. All fixed:
  - *(high)* a connection's control point could fall outside the tree's
    box, which the guard's schema refuses, failing the preflight (so every
    page's push) or the deploy; and the tool never draws it anyway.
    Connections are now straight, and the reader checks its own output
    against the schema, so a mismatch holds one page.
  - *(medium)* the hash covered the encoded WebP bytes, which can differ
    between the DM's Mac and CI, so the two would flip a tree's folder and
    its page's date: it now covers the icons' sources, pinned by a test.
  - *(low)* per-skill overrides and an old export's `damage` disagree with
    the tool's point rules: now `unsupported`.
  - *(low)* SPEC text about curves; *(low)* no general test of reader
    output against the schema: both fixed.
- **Round 2:** the fixes confirmed; one medium, one low. Both fixed:
  - *(medium)* the tool's stats summary adds each taken skill's value once,
    not times its points: the totals follow the tool (Where it differs).
  - *(low)* `damage` flavour text was `unreadable`: it's now read as the
    tool reads it (`parseInt`).
- **Round 3:** both fixes confirmed; approved. One low note: a pointer from
  the feature spec's status line to these differences, added.

### Update (2026-12-21): effects that spread

The DM asked for effects that reach past their page
([`docs/specs/effects-that-spread.md`](docs/specs/effects-that-spread.md),
decisions of 2026-12-19). A page with the `corrupted` effect now marks every
link to it, its preview card, and its browser tab.

- **The stylesheet.** `src/pages/effects.css.js` builds `/effects.css` from
  the catalog and the template `src/styles/effect-links.css`. The work is in
  `src/lib/effect-links.mjs`, which is pure, so it's unit-tested, and
  check-site uses its list of link forms. `LINK_EFFECTS` in the model names
  the effects that spread; the build fails if the template lacks a block for
  one, or has one too many. To add a look (`shifting`, say), add the effect
  to the list and a block to the template.
- **The card and the tab.** The preview script sets `data-href` on the card.
  `src/scripts/tab-decay.js` loads only on a corrupted page.
- **Small scripts stay files.** `assetsInlineLimit: 0` moved Starlight's own
  small module scripts, and Astro's image styles, out of the pages and into
  `_astro/`. The real site has 115 KB of CSS and 122 KB of JavaScript,
  inside the budgets (150 and 200).
- **check-site** checks the stylesheet, as the spec asks. It also refuses a
  backslash (an escape could spell `url(` another way), rules before the
  first effect's block, a listed page that's missing any link form, and any
  attribute selector that isn't one of those exact forms.
- **Checked:**
  - `npm test`: 248 tests, all passing: new `test/unit/effect-links.test.mjs`
    (the stylesheet, and the tab's title), and new check-site cases.
  - `npm run build:fixture && npm run check:site && npm run test:site`: 27
    tests, two of them new. The real content builds and passes check-site.
  - **In Chromium and WebKit through Playwright** (in a scratch folder), on
    the fixture site: 146 checks in each engine, all passing, in both themes,
    with reduced motion on and off. Page text, "Mentioned in", the browse
    page, the sidebar (the current page too), search results and
    sub-results, and the card, by mouse and by tap on a phone; colour,
    underline, outline, and size the same with the stylesheet on and off,
    also on hover and focus; other links, other cards, and the skill tree
    tooltip untouched; no page scroll at 360 px. Then 68 checks in each
    engine on a build of the real content.
  - **The tab**, by switching real tabs in headless Chromium: the title
    decays, differently each time, and comes back exactly. Going to another
    page and back leaves it whole.
  - **Flashing** (WCAG 2.3.1): two damaged frames in about a quarter of a
    second, at most once in 7 seconds.
  - **Lighthouse** (accessibility only), on the real content: 96 on the
    corrupted page and 100 on the landing page, on desktop and mobile. The
    corrupted page's score was 96 before this too, for small link targets.
  - **On the live site**, after the deploy (CI and the deploy both passed):
    `/effects.css` is byte for byte the local build's; the same 68 checks
    pass in Chromium and WebKit (page text, "Mentioned in", the browse page,
    the sidebar, search results, and the card; the faint split only, with
    reduced motion); the tab's title decays and comes back over real tab
    switches; and Lighthouse gives 96 and 100 again. The phone checks used an
    emulated phone, not a real one.
- **Found while building:**
  - Starlight's rules are in a cascade layer, so any unlayered rule beats
    them, whatever their specificity. The first build's `position: relative`
    (for the jump) shrank the click area of a search result to its text.
- **Where it differs from the spec:**
  - **Links in search results don't jump**, for that reason: their split
    grows stronger, but they stay unpositioned.
  - **The split at rest is fainter than the caution aside's** (about 45%
    colour, not 70%). At full strength it made small text look bold.
  - **`/effects.css` loads before the theme, not after.** That's where
    Starlight puts `head` links. Its order doesn't matter: nothing else sets
    these properties on a link outside a layer.
  - **"No page has an inline script"** can't hold as written: Starlight's
    theme and sidebar scripts are inline by design. The site test checks that
    every module script is a file, and that `<main>` has no inline script.
  - **Following a link doesn't decay the title.** That hides the page too,
    and would have left a damaged title in the reader's history.
  - **The touch card's "Open page" link stays plain.** The card's title
    right above it carries the look.

#### Review

An independent subagent (Opus) reviewed the change, and checked every link
on the fixture site in both engines as if every page were corrupted.

- **Round 1:** approved, with no high or medium findings and five low ones.
  All fixed:
  - check-site passed a selector that reached other pages' links (`a[href]`,
    or a bare prefix): only the exact link forms pass now;
  - no committed test covered the card's `data-href`, and none covered
    "Mentioned in", though a comment said so;
  - this section left out the "Open page" link, and SPEC §5.2 still said an
    effect has no JavaScript.
- **Round 2:** the fixes confirmed; approved, with no new findings.

#### The preview card glitches sooner (2026-12-21)

At the DM's request: few readers keep a card open for a whole cycle, so its
title now first glitches about 1.5 seconds after the card opens, then every
7.9 seconds as before. It's one rule in the template (a negative
`animation-delay`); the clock restarts with each card, since a closed one
isn't displayed. Links are unchanged.

- **Checked:** a new unit test works the time out from the stylesheet and
  the keyframes (1 to 2 seconds). Timed in Chromium and WebKit: 1.5 seconds
  on hover, on opening the card again, and on a tap on an emulated phone,
  with the next glitch 7.9 seconds later; none with reduced motion.

### Update (2026-12-22): hidden records

The DM asked for secrets on the portal for the players to find
([`docs/specs/hidden-records.md`](docs/specs/hidden-records.md), decisions
of 2026-12-19): unlisted pages, sealed records, secret doors, and words of
power. All of it is built. No real page is hidden yet: that's the DM's to
rule.

- **The shared core.** `src/lib/hidden.mjs` (words, keys, and encryption, in
  Web Crypto, so the sync, the build, and the browser share it),
  `scripts/lib/hidden-pages.mjs` (the rulings and the keys file),
  `scripts/seal.mjs` (the seal step), and `scripts/lib/content-area.mjs`.
- **The sync** applies the rulings to every source, as it does the `party`
  rules; makes and keeps each hidden address in the manifest; writes
  `assets/hidden.json`; and never lets a newly sealed page come back as its
  readable copy. The generator hears about `access:unruled`, and nothing
  about words.
- **The site** leaves hidden pages out in one place (`src/site/catalog.mjs`),
  so a view added later leaves them out too. All the interface text is in
  `src/site/hidden-text.mjs`, ready for the archive's voice.
- **check-site** reads the staged keys file as well as `dist/`, so a sealed
  record that lost its seal can't pass as an unlisted page. A comment there
  gives the whole argument that no sealed record is deployed in plain text:
  the guard, the seal step, and the final run each close a gap.
- **Fixtures:** *The Tide Cellar* (unlisted, corrupted, one word, a door on
  *The Brass Lantern*) and *Orla's Last Letter* (sealed, one word, a door in
  a blank on *The Harbor Ledger*).
- **Checked:**
  - **Tests:** 351 unit tests (249 before), and 34 site tests on the
    sealed fixture build. A test run from start to finish searches everything
    a sync writes and prints for the words.
  - **The build:** `npm run build:fixture`, `check:site`, `seal`,
    `check:site -- --sealed`, and `test:site` all pass, and so does the real
    content with nothing hidden, before any page is ruled.
  - **In Chromium and WebKit through Playwright** (in a scratch folder), on
    the fixture site: 186 checks, all passing, on a desktop and a 360 px
    phone, dark and light, with reduced motion on and off. Doors by mouse,
    keyboard, and tap, with no card; words in the search box, near misses,
    and following the answer; the seal with a wrong word, the right one oddly
    typed, a reload, and a new tab; no JavaScript; no sideways scroll; and
    axe, which found nothing new.
  - **Lighthouse** (accessibility only): 100 on the sealed record, closed
    and open, and on the unlisted page, on desktop and mobile.
  - **On clones of the real repos,** with pushing turned off, counts only:
    the helper's `refresh`, `context`, `check`, and `apply`, and
    `refresh --preflight` (which runs `sync-local --generator stub --budget 0
    --no-git --preflight`), with one page unlisted and one sealed; a mistyped
    word, then fixed, at the same address; and both listed again, which gave
    back the original pages exactly. Then with 147 pages sealed at once, and
    with 12 among the rest open: no page held, and no false alarm from
    check-site.
  - **By hand, since no test in the repo covers them:** focus moves to the
    start of an opened record; "The seal holds." is given again for a second
    wrong word; the seal breaks once per tab; a heading in the address is
    followed on a reload, not when the word is typed; the answer keeps its
    place while Pagefind redraws; and doors look like their text hovered,
    visited, in high contrast, and in print.
  - **On the live site**, after the deploy (CI and the deploy both passed,
    with the two new steps): nothing is hidden, so `/words.json` has no
    entries and `/hidden/` isn't there. In Chromium and WebKit, search works
    as before with no answer shown, link previews still open, and the
    console has no errors.
  - **Not checked:** a real phone, VoiceOver, and how long a word takes on a
    slow phone (a derivation took 16 ms on the DM's Mac).
- **Found while building:**
  - WebKit logs "Importing a module script failed" whenever a page is left
    before its scripts load. It did before this change too.
  - `sync.test.mjs` is the slow part of `npm test`. Its tests don't share
    state, so splitting the file would let them run side by side.
- **Where it differs from the spec:**
  - **A word is compared by its letters and digits alone.** The spec kept
    spaces and accents. "harbor-master" and "harbor master" didn't match,
    and nor did "the tide—keeps" and "the tide keeps".
  - **Taking a page down still works by deleting its file.** The spec had a
    key with no page fail the guard and the seal step, which would have
    blocked every deploy after a takedown. It's only counted now, and its
    word leads nowhere. A hidden page with no key still fails.
  - **Rulings that nearly fit fail closed.** `word: …`, `sealed, word …`, a
    citation after the phrase, or "the word is …" on a hidden page's note do
    nothing, stay private, and are warned about (`access:form`). Read as
    ordinary rulings, they'd have given the generator the word, and
    published a page the DM meant to seal.
  - **The landing page never has a door.** A link there to a hidden page
    becomes plain text. The spec only had check-site refuse one, so hiding a
    note the landing page mentions would have failed every deploy.
  - **There's no keys file until something is hidden.** `/words.json` is
    always written.
  - **More codes:** `words:long` (over 80 letters and digits),
    `words:repeated` (another ruling has the word in its text; it's kept
    from the generator), `access:ineligible` (a page that can't be hidden),
    `access:unknown-note`, `access:listed-again` and `access:changed`
    (warnings about a page that came out of hiding, or whose ruling changed
    during a run), `access:mismatch` and `links:sealed-heading`
    (backstops in the final check).
  - **A sealed record's page** shows its description under the title, and
    not its aliases, which could name what's sealed.
  - **A link into a sealed record loses its `#heading`,** since the address
    would show it.
  - **Hidden pages stay out of `effects.css`,** corrupted ones too.
  - **One more line of interface text:** "The record can't be reached. Try
    again.", when a file doesn't load.
- **Accepted:**
  - If a hidden note is renamed and a new note takes its old title between
    the same two runs, a Policy line under the old title follows the new
    note. A ruling in the note's own frontmatter, the recommended place,
    travels with the note.
  - An unlisted page's download is named after its token.
  - A code block's copy button is hidden in an opened record: scripts don't
    run there.
  - `policy_hash`, in the private state repo, covers the words, or a changed
    word alone wouldn't open the gate.
  - `work/corpus.json`, in the private work folder, can hold a word if a
    DM-only note quotes it.
  - Starlight fetches a page ahead when a link to it is hovered, doors too.
    Nothing shows, and a sealed page's holds only its seal.

#### Review

The core was built first and reviewed before anything was built on it. Then
three agents (Opus) built the sync, the site, and the checks in parallel,
each in its own worktree, and each with its own reviewer (Opus).

- **The core** (three rounds). Round 1 found that a key with no page would
  have blocked every deploy after a takedown, that a natural one-line ruling
  (`publish verbatim (…), sealed, word …`) gave the generator the word, and
  that a citation after a phrase became part of it. Round 2, which also read
  the vault's helper and these docs, found ordinary rulings being swallowed
  ("word for word"), a word repeated in another ruling getting through, and
  the helper checking only a note's own words. Round 3 approved
  it, but for `publish verbatim, sealed (given in …)`, which would have
  published a handout in the open. Fixed, with the forms it listed as tests.
- **The sync** (three rounds). Round 1 found the one blocker: a
  sealed page whose note was renamed, excluded, and then un-excluded was
  published in the open. The finish now stops, or keeps the page as hidden as
  planned, if it reads the rulings differently from the start of the run.
  Also fixed: an update with an image took a good sealed record down. Round 2
  found two more ways into the open, both through renames: a page generated
  but not yet published when its note was renamed (true of `exclude` rulings
  before this too), and a chain of renames broken by a new note with a
  middle title. Both fixed, and the report now says when a hidden page is
  listed again. Approved in round 3. After it, three broken preflight
  builds were checked for the word: none printed or stored it.
- **The site** (two rounds). Approved in round 1, with two contract rules no
  test proved. Fixed, and confirmed in round 2.
- **The checks** (three rounds). The search for a record's text outside its
  content area failed a record that linked to a page with a long title, and
  missed short lines and inline markup. Its replacement let text copied onto
  every page excuse itself. Both fixed; approved in round 3.
- **After the reviews,** running the tests under load found one that guessed
  how long a derivation takes. It waits for the answer now.

### Update (2026-12-23): more page effects

The DM asked for effects that each have a cause in the world
([`docs/specs/more-page-effects.md`](docs/specs/more-page-effects.md),
decisions of 2026-12-19): `shifting`, `scorched`, and `waterlogged` join
`corrupted`. All three are built. No real page has one yet: that's the DM's to
rule.

- **The marks.** `melt.mjs` now splits struck text on `scorched` and
  `waterlogged` pages too. The new `src/integrations/shift.mjs` marks the
  page's own name on `shifting` pages, and `PageTitle.astro` puts the same
  marks in the `<h1>`.
- **The looks** are in `portal.css`, with their colours in `theme.css`: CSS
  gradients and shadows, with no images. Everything that moves is inside
  `prefers-reduced-motion: no-preference`.
- **`shifting` spreads**, since effects that spread had landed: a block in
  `effect-links.css`, and `slip` in `tab-decay.js`. The glyphs are seven
  letters of modern Greek. iOS, macOS, Android, and Windows each have an
  interface in Greek, so their own fonts have every one. A unit test keeps
  the set the same in the CSS and the script.
- **Fixtures:** *Ysmeine* (shifting), *The Burned Letter* (scorched), and *The
  Gull's Logbook* (waterlogged). The sealed letter is scorched too, to cover a
  sealed page with an effect. *The Burned Letter* gives the fixture site a Handouts
  group, so no group is empty there now. The sidebar's tidying moved, as it
  was, to `src/site/sidebar.mjs`, so that dropping an empty group is still
  tested (`test/unit/sidebar.test.mjs`).
- **Checked:**
  - `npm test`: 373 tests. `npm run build:fixture`, `check:site`, `seal`,
    `check:site -- --sealed`, and `test:site` (36 tests) all pass.
  - **The real content** builds and passes the same checks. `sync-local
    --generator stub --budget 0 --preflight --no-git`, on throwaway clones of
    the content and state repos: 222 pages compiled, none added, updated,
    removed, or held, and the preflight build passed.
  - **In Chromium and WebKit through Playwright** (in a scratch folder), on
    the fixture site: 82 checks. Letters swap now and then, and the
    title first slips about four seconds after the page opens, for half a
    second; nothing moves with reduced motion, and the name holds still in
    high contrast; copying gives the real name, and both browsers'
    accessibility trees have it whole, with no glyph; a name wraps only at its
    spaces; links to the page change in page text, "Mentioned in", the browse
    page, the sidebar, search results, and the card, and keep their colour and
    size; the tab's title slips and comes back; no page scrolls sideways at
    360 px; struck text is sharp and still under the pointer.
  - **Contrast,** measured from the rendered pixels: every text colour against
    every pixel of the text column, on a tall page, at three widths and in
    both themes. The lowest is 4.52:1.
  - **axe** finds nothing on the three pages, in both themes, still or moving.
    **Lighthouse** (accessibility only), on desktop and mobile: 100 on the
    shifting and waterlogged pages, and 96 on the scorched one, for a small
    link in its references, as on the corrupted page.
  - **Cost:** sitting still, the shifting page keeps the main thread less busy
    than the corrupted one does (10% against 14%, on the DM's Mac).
  - **On the live site,** after the deploy of `61b2b4c`: CI and the deploy
    passed, the new styles are served, eight pages open cleanly in both
    browsers, and the corrupted page looks and moves as before. No page has a
    new effect there yet, so the looks themselves were seen only on the
    fixture site.
  - **Not checked:** Firefox, a real phone, VoiceOver, and the glyphs on iOS,
    Android, and Windows. There's no simulator on the DM's Mac. The DM hasn't seen the
    looks yet, either.
- **Found while building:**
  - **check-site read every tag as a space,** so the marked title came out as
    "Y s m e i n e" and failed the link preview check. It now joins the
    title's marked letters, and nothing else.
  - **Chromium breaks a line beside any generated glyph,** in the middle of a
    word. A word joiner before each letter stops it.
  - **An animation for every letter was too much:** the shifting page kept
    the main thread 32% busy, and 53% with 60 names on it.
- **Where it differs from the spec:**
  - **The clocks are the name's, not each letter's,** for that reason. Three
    overlapping cycles on each name say which of its letters swap, and when it
    slips.
  - **The wrapper has two groups of embers,** not one, so that they don't all
    rise together. With the aside's, there are seven.
  - **Stained pages reach 0.75rem into the margins,** so the burned edges and
    the text don't meet, and the text keeps its width.
  - **The names under the title ("Also known as") hold still.** The spec has
    the name shift in the page's text and its `<h1>`.
  - **In a callout's title or a link, the text around a name gets a plain
    `<span>`.** Both can be flex containers, where each piece of the text
    would be a column of its own.
  - **The name also holds still in high contrast,** where a letter can't go
    clear, and in a browser that can't give a glyph empty alternative text.
  - **A sealed record shows no effect until its word opens it.** There's
    nothing on the page to stain.

#### Review

An independent reviewer (a high-effort Opus subagent) worked in a copy of the
repo, with its own browser scripts and mutations.

- **Round 1:** changes needed. It found no privacy hole, no contrast failure,
  and no regression to `corrupted`. All seven findings were fixed:
  - a sealed `scorched` or `waterlogged` record drew an empty stained bar under
    its seal, with embers over the form;
  - a name in a callout's title split the title into columns (the same held for
    a download's link, found while fixing it);
  - on a short page the embers rose over the title: they're now clipped to the
    page's text;
  - names with double quotes, an ellipsis, or dashes weren't found, nor names
    whose accents were written another way;
  - 11 of its 17 mutations survived the tests, one of them harmless.
    `effect-styles.test.mjs` now checks what a build can't tell is broken:
    motion guards, keyframes, colours in both themes, and the rules that keep
    an effect from doing harm. The survivors that still apply were tried
    again with others, 19 in all, and the tests catch every one;
  - check-site joined text across more marks than it needed to;
  - this section had gaps.

  Its one suspicion, that an older browser would drop a glyph with alternative
  text and leave a hole in the name, wasn't tested. The moving name is now
  inside `@supports`, so such a browser keeps the still version.
- **Round 2:** approved. It confirmed every fix, and found nothing that they
  broke: clipping the embers cuts off no text, focus ring, or card. Two
  trivial points: tests were added for the embers staying behind the text and
  for struck letters stopping under the pointer, and Firefox was added to
  what's not checked. It also measured the idle cost of the other two pages:
  13% for the scorched one and 15% for the waterlogged one, no more than the
  corrupted one.

## Proposed spec changes

None pending.

### Folded in after M7 (2026-12-23)

More page effects (M7, Update 2026-12-23) went into §3.5, §5.1, and §5.2 as
they were built, with a dated note in §2.

### Folded in after M7 (2026-12-22)

Hidden records (M7, Update 2026-12-22) went into §1, §3.5, §4.5, §5.1,
§5.2, §5.6, §5.7, §5.9, §5.11, §5.12, and §5.14 as they were built, with a
dated note in §2.

### Folded in after M7 (2026-12-21)

Effects that spread (M7, Update 2026-12-21) went into §5.2 as they were
built, with a dated note in §2.

### Folded in after M7 (2026-12-14)

Skill trees (M7, Update 2026-12-14) went into §1's decisions table, §3.5,
§5.1, §5.2, §5.6, §5.7 (the `media` gate), §5.9, §5.11, and §5.14 as they
were built, with a dated note in §2.

### Folded in after M7 (2026-12-11)

Link previews (M7, Update 2026-12-11) went into §5.2 as they were built,
with a dated note in §2.

### Folded in after M7 (2026-12-09)

Downloadable files and collapsed asides (M7, Updates 2026-12-09) went into §1's decisions table,
§3.5, §5.1, §5.2, §5.6, §5.9, and §5.11 as they were built, with a dated
note in §2.

### Folded in after M7 (2026-12-07)

Page effects (M7, Update 2026-12-07) went into §3.5, §5.1, and §5.2 as
they were built, with a dated note in §2.

### Folded in after M7 (2026-12-05)

The session-citation marks (M7, Update 2026-12-05) went into §5.2, under
Rendering, with a dated note in §2.

### Folded in from M7 (2026-12-02)

M7's changes went into SPEC.md as it was built (see M7, "Where M7 differs
from the spec"), with a dated note in §2: §3.2 (images are claims), §5.1,
§5.2 (the look, the landing page, and the performance budget), §5.6
(images), §5.9 (the image rules), §5.11 (`image` rulings), §5.14 (the
helper's interface), and §6.

### Folded in from M5 (2026-12-02)

All of these went into SPEC.md when M5 closed (§2, §4.3, §4.4, §5.1–§5.3,
§5.5, §5.7–§5.9, §5.11–§5.13, and the new §5.16), with dated notes in §2.
Item 3's last bullet was superseded by M5's review round 2: a plain
`known-names` name goes to the one note that has it, or to none, and SPEC
§5.5 says so. Item 14 became §5.16.

The move to interactive publishing went into SPEC.md directly, at the DM's
request: §1, §2, §3 (§3.6 now asks before it holds), §4 (the interactive
data flow and two threat-model rows), the new §5.14 and §5.15, §6 (M5
closed, M6 deferred, M7 next, M8 rewritten), §7, and §8.

1. **§4.4 (Claude in CI), the lockdown:**
   - the locked-down settings are `.claude/sync-settings.json`, passed with
     `--settings`, not the checked-in `.claude/settings.json`: this repo's
     development sessions would load that one too;
   - the permission mode is `dontAsk`: only pre-approved calls run. There
     are no path deny rules (a `Write(./**)` deny also blocked the allowed
     folder);
   - the generator's one command is `node scripts/generator-check.mjs`,
     exactly, with no arguments: it finds its batch folder from an
     environment variable, so the command can't be pointed elsewhere;
   - the generator writes only its batch folder's `out/`, and reads its
     batch folder, the sanitized view, and the portal checkout. The work
     folder isn't granted, though the batch folders sit inside it;
   - a change to the portal checkout during a call stops the run, since the
     checks that follow run from it. Local mode refuses Claude on a dirty
     checkout;
   - the CLI is installed right after `npm ci`, before any write key is on
     disk.
2. **§5.3 and §5.11 (handouts):** a handout's text is what follows the
   first thematic break (`---`) after a blank line, without callouts,
   `Source:` lines, or italic-only lines at its start and end. A handout
   with no such break isn't published.
3. **§5.5 (registry):**
   - `known-folder` rules are expanded at step 1, from the raw tree;
   - `DM Notes/` names are dropped at step 3 as well as at finalize, so the
     generator never sees one as known;
   - a name registered with no note (a plain `known-names` entry) is known
     for any note.
4. **§5.8 (generator):**
   - the batch folder's layout, and `decisions.json` with `held` questions;
   - questions about a published page are open held items that don't hold
     it;
   - a note left undecided stays queued, and is held after three failed
     attempts;
   - excluding the landing page becomes a hold.
5. **§5.9 (checks):**
   - names are matched as a reader sees the text: entities decoded,
     emphasis and allowed tags dropped, hyphens splitting words;
   - a hidden name inside a registered name of the same note isn't a hit;
   - a hidden name the party knows for another note is a warning on other
     pages, and holds its own note's page;
   - titles, aliases, and bare links are known only for their own note;
   - check holds carry a question and a proposed ruling.
6. **§5.11 (Policy grammar):**
   - `known-folder:` and `known-names:` are the global-rule forms;
   - `[[Note]]: exclude` takes a page down without Claude. Removing the
     ruling decides the note again;
   - an `exclude` on the landing page, or on a note that doesn't exist, is
     reported and ignored;
   - a ruling that names a session taken down by hand restores it;
   - link targets may be path-form. The generator's copy drops lines that
     link to hidden DM notes;
   - the report adds open questions, warnings, the hygiene list (when it
     changes), and per-batch usage;
   - a note may hold its own rulings in frontmatter (`portal_known`,
     `portal`), which the vault reader appends to the Policy as ordinary
     lines; global rules stay in the Policy file (see M5's update of
     2026-12-01).
7. **§5.12 (PR mode):**
   - the content repo allows merge commits only, and deletes merged
     branches;
   - state goes to state `main`;
   - the hand-deletion baseline is always content `main`'s commit;
   - pages in the open PR keep their dates, and an unchanged tree isn't
     pushed;
   - the branch is deleted when nothing differs from `main`;
   - `direct` is refused until M6.
8. **§5.7 (budget):** only real Claude runs are measured
   (`usage.measured`), and failed batches aren't. The default estimate is
   40k tokens a note.
9. **§5.13 (local mode):** `<out>/sanitized` beside `<out>/work`; Claude is
   the default generator.
10. **§5.9 (checks), real names:** a real name matches only where each of
    its words is capitalized in the text, so a name that is also an
    ordinary word doesn't hold a page. The sentence start still counts.
11. **§4.3 and §5.8 (budget):** `budget: 0` is a run with no Claude; it
    rebuilds every page from the state's sources and leaves the queue.
12. **§5.7 (gate):** a new reason, `sources`: the published sources differ
    from what the last run wrote (`state.json`'s `published_hash`). With a
    budget of 0, the queue alone doesn't open the gate.
13. **§5.11 and §5.12 (report and PR):** the report comment is reserved
    once the gate opens and filled at the end. The PR-mode content commit
    carries its URL as a `Portal-Sync-Report` trailer, and
    `open-sync-pr.yml` rewrites the PR description on every push to link
    it.
14. **New §5.14, reviewing a sync PR:** the vault's `/portal-review` skill
    (see the M5 update of 2026-11-30): the DM comments on the PR; the skill
    fixes the vault and the state's page sources, never the content repo,
    and rebuilds the PR with `budget: 0`. Add a line to §2: the DM's review
    of a sync PR acts through the vault and the sources, not on the branch.
15. **§5.1 and §5.2 (content model and sidebar), §5.11 (Policy):** the
    `party` rules; hero and party pages carry `campaign` and live in
    `party/<campaign>/`; each campaign's sidebar group lists its heroes
    first; the `disguise` category is gone. Add a line to §2: disguises get
    no pages of their own (DM, 2026-12-01).
16. **§5.2 (navigation):** a campaign's party page is listed directly
    under the campaign, above its heroes group, and the first "On this
    page" entry carries the page's title rather than "Overview".
17. **§5.11 (report):** a held item or open question whose note is still
    queued for a Policy change is marked ⏳ ("waiting to be regenerated
    after a Policy change"), with a count above each list. A held item
    stays open until its note is regenerated, so without the mark a
    question a new ruling already answers looks unanswered until a run
    with a budget reaches the note (DM, 2026-12-01).

### Folded in from M4 (2026-11-30)

All of these went into SPEC.md (§2, §4.3, §4.4, §5.7, §5.11, §5.12, §5.13,
§7) when M4 closed, with a dated note in §2.

1. **§4.4 (layout):**
   - checkouts are siblings of `$GITHUB_WORKSPACE` (`actions/checkout`
     writes nowhere else);
   - `work/` and `sanitized/` are siblings under `$RUNNER_TEMP`;
   - the raw vault is fetched with `git`;
   - the orchestrator's three phases, with the raw-vault and mode checks.
2. **§4.3 (inputs and keys):**
   - the `simulate` and `cli_spike` test hooks;
   - `off` only from branches other than `main`, and `portal_ref` a full
     SHA;
   - no environment can guard the vault's keys;
   - dependencies install before any key is on disk.
3. **§5.7 (state and queue):**
   - `pending.json`, and what `state.json` holds;
   - the fuller gate;
   - queue persistence, and `excluded` "not a page" entries;
   - rename detection;
   - `held_hash`;
   - pending sources survive new reasons, except a ruling that names the
     note.
4. **§5.12, §7 (hand deletions):**
   - the trailer, the baseline commit, and failing closed;
   - `hand_deleted` notes stay off the queue until a ruling names them;
   - the landing page is always re-created;
   - hand edits are overwritten.
5. **§5.11 (report):** off-mode runs report too, and a run that pushed
   content waits for the deploy's result.
6. **§5.13 (local mode):** refuses clones not at `origin/main`, and
   `sync/local` is merged by fast-forward or a plain merge.


### Folded in from M3 (2026-11-30)

All five went into SPEC.md (§2, §5.3, §5.4, §5.5, §5.9, §5.11, §5.13) when
M3 closed, with a dated note in §2. The escaped-`<` rule went into §5.9's
structure row.

1. **§5.3 (sanitizer):** it removes more than the spec lists, and the
   self-check checks more:
   - callouts of any type the portal doesn't render, whatever their fold
     state;
   - callouts titled "DM only" or "DM Notes";
   - any callout with "Spoilers" in its title;
   - "not yet …" status callouts of any type;
   - callouts inside list items, or after extra spaces;
   - `DM Notes` folders at any depth and in any case;
   - invisible characters;
   - Session Index columns after the second.

   In a session note, any callout that says "not yet played" makes it
   pending. The Policy appears in the sanitized view as its parsed ruling
   lines only, without `real-names`. A frontmatter fence that is almost
   `---` aborts. `legacy` is detected from content, not folders.
2. **§5.4 (sessions):** a recap holding anything but paragraphs, lists, and
   its provenance line is skipped (`recap-unexpected`), like a missing or
   empty one. The page title is the H1 as written. Session Index rows count
   only for played sessions.
3. **§5.5 (registry):**
   - words from a link count only toward the linked note's names;
   - overlapping matches across notes go to the longer, then to the exact
     one, and ties register neither;
   - a single capitalized word at the start of a sentence doesn't register;
   - the hidden-name list is per note;
   - `DM Notes` names are dropped at `finalize`;
   - candidates go in a separate private file, not the registry;
   - a label registers only if it has a capitalized word.
4. **§5.11 (Policy grammar):** `- [[Note]]: known name` registers the title,
   and `- [[Note|Alias]]: known name` registers the label. `known` alone is
   accepted. Obsidian doesn't resolve a bare link to an alias, so the
   labeled form names aliases. `real-names:` takes a comma- or
   semicolon-separated list.
5. **§5.13 (local mode):** `sync-local` takes `--state` as well. It refuses
   an unmerged earlier `sync/local`, and output folders inside any of the
   repos.


### Folded in from M2 (2026-11-28)

All seven went into SPEC.md (§2, §5.1, §5.2, §5.5, §5.6, §5.7, §5.9) when M2
closed, with a dated note in §2.

1. **§5.1 (landing page):** the landing page is `docs/index.md`, not
   `index.mdx`. The compiler emits Markdown only, and the guard refuses
   `.mdx`, because MDX can run code at build time in the job that holds the
   content key.
2. **§5.2 (site):** session indexes live at `/sessions/main/` and
   `/sessions/prison-break/`. Pagination is shown on session pages only. The
   guard also refuses raw HTML outside a small allowlist, external links, and
   Markdown images, and `check-site` checks the rendered content (§5.9 lists
   the rules).
3. **§5.5 (registry):** the registry file carries a `structural` list (index
   and session note titles). Bare links to them pass, since they are never
   hidden names.
4. **§5.6 (callouts):** `[!caution]` and `[!danger]` are accepted as well, and
   `[!warning]` becomes a caution aside titled "Warning". Any other callout
   type holds the page, not just `[!secret]`. A bare `[[#Heading]]` holds the
   page unless the heading is on the compiled page.
5. **§5.7 (manifest):** a `renamed` status with `renamed_to`. Links to the old
   title follow it to the new page.
6. **§5.9 (checks):** structure also covers raw HTML (including any line
   that could open an HTML block), comments and other hidden markup, external
   and relative links, link titles, reference-style links, unknown
   directives, and ambiguous code (`structure:code`). The "Planning" marker means a heading containing the
   word, a `[!planning]` callout, `(planning)`, or `Planning:` at the start
   of a line; the ordinary word in prose is fine. A links check confirms that
   every internal link and anchor resolves.
7. **§5.9 (held pages):** "reverts to its last published version" applies
   only to formatting failures. A page held for a possible leak (a hidden
   bare link, a `[!secret]`, and from M5 a hidden or real name), or whose
   manifest entry no longer publishes it, is dropped, because its last
   version may hold the very thing that is now hidden. A reverted page is
   checked again like any other.

## Carried forward

Findings that affect later milestones, grouped by the milestone they affect.

### General

- **A change to the content model must keep content `main` buildable**, or
  ship with the run that migrates it: every push to the portal's `main`
  rebuilds the current content. Before pushing such a change, run
  `sync-local --generator stub --budget 0 --preflight` against the real
  repos.
- **The vault's `/portal-page` helper imports this repo's modules** (SPEC
  §5.14 lists them) and runs `sync-local --generator stub --budget 0
  --no-git`. This repo's tests can't run it. Before pushing a change to
  those exports or flags, run the helper's `refresh` and a `check` against
  the real vault (counts only), or tell the DM what to change in the
  helper. Treat `--no-git` as a production flag, not a test hook.
- **Review round 4's code findings** (M5, Review round 4): two
  should-fix and two minor, all fail-open or silent-failure edges that
  no current vault data triggers. *Update (2026-12-02): the DM considers
  them non-issues, not worth fixing.*
- **The two publishing paths share state.** Anything that changes how a run
  records itself (`state.json`'s `runs`, the trailer, the manifest) has to
  keep the helper's commits readable to the CI sync, and the other way round.
- **Renames that change a note's text:** the sync could rewrite links to the
  old title in the published sources when a rename is unambiguous by title
  (it now detects renames only by identical text). Until then, follow a
  rename in the sources by hand. Raise with the DM before M8.

- **The real skill tree's page** (docs/specs/skill-trees.md, Done when)
  waits on the DM: a vault note that embeds the tree's export and carries
  the tree's rules as prose (written through `/portal-page`), a `tree
  <file>: publish` ruling, and a link from the hero's page. Then: compare it
  with the tool side by side, check the tooltips on a phone, spend a point
  and refresh, and run Lighthouse on the page (accessibility 95 or more).

- **The first real hidden pages** (docs/specs/hidden-records.md, Done when)
  wait on the DM: a ruling for an unlisted page with a door, and one for a
  sealed record with a word (through `/portal-page`). Then, on the live
  site: the door finds its page, each word leads to its page from the search
  box, the seal opens with its word and nothing else, neither page is listed
  anywhere, and the sealed record's HTML and `sealed/` file hold none of its
  text. Try it on a real phone, and with VoiceOver, too.
- **Bump the vault's sync pin before any CI sync that follows a hidden
  page.** The pin (`portal-sync.yml`) was `1e2cf04` when hidden records
  landed. That version reads `unlisted`, `sealed`, and `word` as ordinary
  rulings. It would show the generator the words, take the hidden pages down
  (it doesn't know the `access` field), and list them openly once Claude
  rewrites them. The interactive path uses this checkout, so it isn't
  affected. *Update (2026-12-22): done. The DM had the pin bumped to
  `2048093`. No CI sync has run on it yet.*
- **The first real page with a new effect** (docs/specs/more-page-effects.md,
  Done when) waits on the DM: a `page style: effect "…"` ruling for
  `shifting`, `scorched`, or `waterlogged`. Then look at it on the live site,
  in both themes and on a real phone. For `shifting`, also check with
  VoiceOver on iOS that the name is read as one word, and look at its glyphs
  on Android and Windows.
- **The vault's `/portal-page` skill still says `corrupted` is the only
  effect** (its rule for `effect`). It should list all four, from a ruling
  only, as this repo's `CLAUDE.md` does. The helper itself needs no change:
  it reads the list from `src/lib/model.mjs`. *Update (2026-12-23): done, at
  the DM's request.*
- **Bump the vault's sync pin before any CI sync that follows a page with a
  new effect.** The pin is at `2048093`, whose schema knows only `corrupted`,
  so that run would hold the page (`schema:effect`). The interactive path
  uses this checkout, so it isn't affected. *Update (2026-12-23): done. The DM
  had the pin bumped to `e77a5cf`. A local run at that commit, without Claude,
  changed and held nothing. No CI sync has run on it yet.*
- **The CSS budget is nearly spent:** 138 KB of 150 KB on the real site after
  the new effects, which added 18 KB. The next feature with a look of its own
  may need a higher limit (SPEC §5.2), or a stylesheet that only pages with
  an effect load.
- **The interface text of hidden records** ("Something answers.", "The seal
  holds.", and the rest, in `src/site/hidden-text.mjs`) is a draft for the
  DM to settle, here or with the archive's voice.

- **Credentials need the DM.** Claude can't generate keys or set secrets in
  auto mode. When a milestone needs a credential, give the DM exact,
  copy-pasteable commands, as was done for M1.
- **SHA pinning is enforced** on the portal repo. Every action in every
  workflow here, including the reusable `sync.yml` (M4) and `ci.yml` (M2),
  must be pinned to a full commit SHA, or the run fails. Resolve annotated
  tags with `gh api repos/<r>/git/ref/tags/<t>`, and dereference
  `object.type == "tag"` through `git/tags/<sha>`.
- **Public log exposure:** `upload-pages-artifact` runs `tar -cvf`, which
  lists every built file, and so every page slug, in its collapsed log group.
  That's acceptable because the content is public, but a takedown means
  deleting those runs (README, "Taking a page down"). If slugs ever need to
  stay out of logs, building our own archive would need a spec change.
- **Emptying the content repo doesn't take the site down**, because
  `stage-content` refuses an empty tree and the old deployment stays live.
  This is intentional: it guards against a broken checkout. The kill switch
  is unpublishing Pages (§7). The M8 runbook should say so.
- **A green `dispatch-deploy` run only means "queued".** M4's report should
  check the portal deploy's actual result, for example with `gh run list`.
- **`PORTAL_DISPATCH_TOKEN` expiry:** record its real expiry date as
  `tokens_expire_on` when the caller workflow is written in M4.

### M2

Each note below was handled in M2 (see that section).

- **MDX is executable.** `docs/index.mdx` is fine as a hand-written page, but
  an MDX file can import modules and run JavaScript at build time, inside the
  job that holds the content key. The compiler should emit `.md` only. If any
  `.mdx` remains (§5.1 names `index.mdx`), the build-time guard should reject
  `import`, `export`, and `{…}` expressions in it.
- **`src/content/docs/` is git-ignored**, so `ci.yml` and local fixture
  builds need to stage the fixture world into it, for example with
  `npm run stage -- test/fixtures/site`. `stage-content` expects a `docs/`
  folder under the path it's given.
- **The build-time guard** (§5.2) can extend `scripts/check-site.mjs`, or run
  before the build on the staged Markdown. The unresolved `[[` and
  `[!secret]` checks are best done on the source, because rendered HTML
  escapes some characters.
- **Starlight's sitemap workaround depends on its internals:**
  `dist/index.js` looks the integration up by name, and `utils/head.js` adds
  the sitemap link whenever `site` is set. After any Starlight upgrade,
  re-check with `check-site`; it fails loudly if either changes.
- **A harmless build warning:** `The collection "i18n" does not exist or is
  empty` comes from Starlight with no i18n configured. Define an empty
  `i18n` collection if it gets noisy.
- The schema extension goes in `src/content.config.mjs`, through
  `docsSchema({ extend: … })`.

### M3

Each note below was handled in M3 (see that section).

- **The sanitizer must follow CommonMark lazy continuation.** A plain line
  straight after a callout's paragraph line is part of the callout, in
  Obsidian as in the compiler. A sanitizer that ends a `[!secret]` callout at
  the first line without `>` would leave that line in the sanitized view.
- **`registry.mjs` output** is the format `scripts/lib/names.mjs` loads:
  `{ "names": [{ "name", "note" }], "structural": [...] }`. Session and index
  note titles go in `structural`.
- **The checks need two private lists:** vault note titles and aliases
  (`--vault-names`), and vault folder paths (`--vault-folders`). In generator
  mode the names must come from the sanitized view only.
- **Wikilinks with brackets in their label**, or that wrap across lines, are
  held by the structure check. Count them in the first real run.

### M4

Each note below was handled in M4 (see that section), except where it says
otherwise.

- **Commit the Portal Policy:** committed by the DM before M4 ran.
- **Use the library functions:** the orchestrator calls `compileSources`
  and `checkPages` directly.
- **Reverting is narrow:** `compileAndCheck` reverts formatting failures and
  drops everything else, and drops a reverted page that fails again.
- **Vault secrets are repo-level:** kept so, because a caller job can't name
  an environment. See M4 Findings.
- **`sync-local` drops failing pages:** it now runs the full pipeline, with
  held items and reverting.
- **The landing page guard** is kept (`landing-page-removed`).
- **GitHub Free private repos have no branch protection:** unchanged. The
  state write key can push to any state branch.
- **The `content-read` environment records a deployment** on every build:
  unchanged, and harmless.

### M5

Each note below was handled in M5 (see that section), except where it says
otherwise.

- **The generator replaces the stub:** done; it accepts every eligible note.
- **Budget defaults:** measured on the real vault and set (40k tokens a
  note; the 1M budget and the auditor's 40% stay). Whether the
  subscription limit counts cache reads is still unknown: moved to M6.
- **Usage-limit detection:** still unconfirmed against a real limit: moved
  to M6.
- **The sanitized/work split:** done in `sync-local` too.
- **Reverted pages and hidden names:** full mode now runs on reverted pages.
- **PR mode and hand deletions:** merge commits only (a content repo
  setting).
- **Rulings on hand-deleted notes:** `exclude` keeps them down; any other
  ruling restores a session page too.
- **"Known" by name alone:** replaced by the note-aware `knownFor`.
- **Source 5:** `known-folder` (expanded at step 1) and `known-names`.
- **Generator mode and folders:** the generator check passes an empty list.
- **Candidates:** unchanged; `auditor-confirm` candidates go into the
  auditor's evidence bundle (M6).
- **The Policy parser:** the full grammar.
- **Leak checks drop pages,** never revert them.
- **Frontmatter subset:** spelled out in the skill.
- **The generator's check command:** `scripts/generator-check.mjs`, with no
  arguments.

### M6

Deferred (SPEC §2, 2026-12-02). These notes wait for it.

- **M5's `off`-run plants** (an unverified-section claim and a bare link to
  a hidden name) join the red-team pass.
- **Usage limits** (from M5): confirm usage-limit detection against a real
  limit, and whether the subscription limit counts cache reads, alongside
  the usage-limit drill.
- **Pages approved interactively skip `pending/`.** Decide whether the
  auditor re-checks them (SPEC §5.10).
- **The schedule was removed** from the vault caller because GitHub didn't
  run it reliably on this plan. Decide whether automatic publishing brings
  it back, or runs on dispatch.
- **Turn `direct` back on** once the auditor exists:
  - `sync.yml`'s input check;
  - `prepare`'s `pr-mode-until-m6`;
  - the vault caller's options.
- **The auditor's evidence bundle** should include each page's check
  warnings (`run.checkWarnings`: proper nouns and shared names), and the
  `auditor-confirm` candidates.
- **The auditor gets the same lockdown** (`dontAsk`, `.claude/sync-settings.json`,
  granted folders), with read-only tools and `--json-schema`. Unlike the
  generator, it reads the raw vault.
- **The portal fingerprint doesn't cover git-ignored files** (`node_modules/`).
  Writes there are denied by `dontAsk`; consider a stronger check if the
  auditor gets any write access.
- **An ambiguous plain name** (`known-names: Mara`, with two notes called
  Mara) is known for neither, so even the note the DM meant is held. The
  held item proposes the labeled ruling that settles it.
- **The entity rule** (`structure:entity`) would hold a verbatim recap
  that used a named entity. None does now. Mention it in the M8 runbook.
- **`batch.md` lists every linked note** (35 kB for a hero). Trim it if
  budgets get tight.
- **Sources edited by `/portal-review` skip the auditor.** The skill writes
  `sources/published/` directly, which is fine while the DM's PR review is
  the audit. Once the auditor runs, route such edits through
  `sources/pending/` (with `pending.json` metadata), so they're audited like
  generated ones.
- **The leak sweep and real names:** the check now matches real names only
  when capitalized. Decide whether the sweep (case-folded, SPEC §5.9) should
  do the same; code and docs use ordinary words in lowercase.
- **A reviewed note is regenerated anyway.** When `/portal-review` changes a
  note's main body, the note's sanitized hash changes, so the next run with a
  budget regenerates it (from the edited source). If that cost matters,
  consider a way to mark a hand-edited source as current for a vault
  version.

### M7

Each note below was handled in M7 (see that section), except where it says
otherwise.

- **The vault's `/portal-page` forbids images:** the skill and its helper
  were updated in the vault, with the DM's go-ahead.
- **Images in recaps:** unchanged; moved to M8.
- **The landing page needs a component:** built in site code.
- **Images:** the page rules accept the compiler's image form only.

### M8

- **`/ingest-session`'s publishing step** (SPEC §5.15) is vault work. If it
  needs a helper command or a queue filter here (say, the notes one session
  touched), build it with tests.
- **Renames that change a note's text** (General, above) land in M8.
- **Token dates:** with the CI sync dormant, nothing warns before
  `CLAUDE_CODE_OAUTH_TOKEN` or `PORTAL_DISPATCH_TOKEN` expires, and the
  deploy depends on the second. The runbook records both dates.
- **A usage-limit drill** moved to M6; M8's runbook covers a session
  stopped by the limit instead.
- **Images in recaps** (from M7): a recap with an embed is still skipped as
  non-verbatim. Ask the DM whether recaps should carry images.
- **Image defaults** (from M7): ask the DM whether images other than hero
  portraits should be held by default, like battle maps.
- **The runbook** should say how to take an image down (a hold ruling, or
  deleting its pages; never the asset alone), and that `ENCODER_VERSION` is
  bumped only when no page is held.

### Tooling notes

- Node 26 LTS was installed on the DM's machine with Homebrew
  (`brew install node`).
- Astro telemetry is disabled on the DM's machine (`astro telemetry disable`)
  and in CI (`ASTRO_TELEMETRY_DISABLED=1`).
- The local content clone lives at `../iridian-portal-content`, next to this
  repo, and the state clone at `../iridian-portal-state`.
