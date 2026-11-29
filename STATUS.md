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
| M3: Sanitizer, registry, and session recaps, published by hand | Not started | |
| M4: Nightly pipeline, without Claude | Not started | |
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

## Proposed spec changes

None open.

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

- **Use the library functions.** `compileSources` and `checkPages` return
  per-page results; the CLIs exit 1 whenever anything is held, and print
  note names only with `--verbose`.
- **Reverting is narrow.** `compileSources` keeps a page's last compiled
  version (`reverted: true`) only for formatting failures and for notes
  passed in `exclude` that the manifest still publishes. `exclude` means
  "held this run, keep the old copy"; to take a page down, change its
  manifest status. A page whose slug changes in the same run that it fails is
  dropped; keeping it at its old slug would need the old slug from state.
  Reverted pages are in `pages`, so a failing `checkPages` result on one
  must drop it. Never pass a note held for a possible leak in `exclude`,
  because `exclude` reverts.
- **Vault secrets are repo-level.** Consider moving `CONTENT_WRITE_KEY`,
  `STATE_WRITE_KEY`, and `CLAUDE_CODE_OAUTH_TOKEN` into a vault environment
  that allows `main` only, so `off`-mode runs from vault branches can't push.
  `off` mode writes nothing anyway, but this would make that enforced rather
  than a matter of convention. That needs a caller design that passes secrets
  through to the reusable workflow while still allowing branch runs in `off`
  mode.
- **GitHub Free private repos have no branch protection** (§4.1). The state
  repo's write key can push to any branch of the state repo.
- **The `content-read` environment records a deployment** on every build job.
  That's harmless, but the repo's Deployments list gets noisy.

### M5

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
  repo.
