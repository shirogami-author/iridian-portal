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
| M5: Claude generator, with the DM as the gate | Not started | |
| M6: Auditor and automatic publishing | Not started | |
| M7: The Iridia look | Not started | |
| M8: Full bootstrap and operations | Not started | |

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

## Proposed spec changes

None open.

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

- **The generator replaces the stub** (`stubGenerator` in
  `scripts/lib/claude.mjs`, `generator: 'stub'` in `run.json`). It must
  accept every eligible item, so the gate then opens whenever entity notes
  wait. That's expected during the bootstrap.
- **Budget defaults are placeholders** (`scripts/lib/budget.mjs`: 1M tokens,
  40% for the auditor, 60k and 40k per item). Measure and set them.
  `tokensUsed` counts input, output, and cache-creation tokens; check that
  against how the subscription limit counts.
- **Usage-limit detection** (`isUsageLimit`) matches the CLI's "Claude AI
  usage limit reached" result, HTTP 429, and stderr. Confirm against a real
  limit.
- **The generator is granted `$RUNNER_TEMP/sanitized`**, never `work/`.
  `sync-local` still writes the sanitized view inside its output folder; give
  it the same split before Claude runs locally.
- **An old copy kept for a formatting failure isn't checked for hidden
  names**, because full mode doesn't have the hidden-name and real-name
  checks yet. Add them before any generated page can be reverted (review
  round 1, finding 10).
- **PR mode and hand deletions.** A squash merge's message may drop the
  `Portal-Sync-Run` trailer, which would make the sync's own removals look
  like hand deletions. Design PR mode around merge commits, or keep the
  trailer in the PR title and body (review round 1, finding 14).
- **Rulings on hand-deleted notes.** Any ruling that names a hand-deleted
  note restores it to the queue. Once `exclude` is parsed, an `exclude`
  ruling should keep it down instead (review round 2, finding 4).
- **Hand-deleted session pages** can only be restored by editing the state
  manifest (README). Consider a ruling for it.
- **"Known" by name alone.** `check.mjs` (registry title check) and
  `compile.mjs` (the bare-link rule) still ask `registry.has(name)`, which
  is true when any note has that name. The hidden-name check, and those two,
  should use the note-aware test that `finalize` uses
  (`registry.notesFor(name).has(note)`), or the finalized hidden list.
  Otherwise a name registered for one note hides another note's name
  (review round 2).
- **Source 5 (Policy global rules)** isn't built. The spec doesn't define
  the global-rule grammar (`folder: …`, name lists). A folder rule needs the
  raw tree, which is deleted before the generator runs. So expand it either
  at step 1, into a private file the generator can't read, or at step 5.
- **Generator mode and folders:** `check.mjs --mode generator` requires
  `--vault-folders`, but folder names must never reach the generator. In
  generator mode, pass an empty list, or a file outside the generator's
  granted directories.
- **Candidates:** `registry.mjs build --candidates` writes them privately.
  `auditor-confirm` candidates pass the deterministic checks, but must go
  into the auditor's evidence bundle (M6).
- **The Policy parser** reads only `known`, `real-names`, and `sweep-allow`.
  The other ruling types, handouts, and `common` lines are counted as
  `other` until M5. The sanitized Policy is rebuilt from parsed lines, so
  M5's new ruling types must be added to the parser before the generator
  sees them.
- **Leak checks and reverting:** the hidden-name and real-name checks hold
  pages for possible leaks, so like `links:bare-hidden` they must drop the
  page, not revert it (proposed change 7).
- **Frontmatter is a strict subset.** The generator skill must quote every
  string (`title: "…"`), and use `aliases: ["…"]`. Plain values with `: ` or
  ` #`, and nested maps, are refused.
- **The generator's check command** is
  `node scripts/check.mjs --mode generator --verbose` with the sources,
  manifest, registry, and the two vault lists. Its verbose output names notes,
  so it must stay in the generator's private output.

### M7

- **Images in recaps:** `extractRecap` treats an embed as unexpected and
  skips the session. Revisit when images arrive.
- **The landing page needs a component.** The guard refuses `template` and
  `hero`, so the M7 landing page (portraits, latest session, quick links)
  should be built in site code.
- **Images:** the guard and the page rules refuse Markdown images
  (`images:markdown`) until M7 adds them through the compiler.

### Tooling notes

- Node 26 LTS was installed on the DM's machine with Homebrew
  (`brew install node`).
- Astro telemetry is disabled on the DM's machine (`astro telemetry disable`)
  and in CI (`ASTRO_TELEMETRY_DISABLED=1`).
- The local content clone lives at `../iridian-portal-content`, next to this
  repo, and the state clone at `../iridian-portal-state`.
