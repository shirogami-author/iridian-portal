# The Iridian Portal

The player-facing website for **The Dueling Fates**, a D&D campaign set in the
world of Iridia. It shows only what the players have learned at the table, or
what anyone in Iridia would commonly know.

**Site:** <https://shirogami-author.github.io/iridian-portal/>. It isn't meant
to be found: every page asks search engines not to index it, and there is no
sitemap.

> **This repository is public.** Nothing committed here may contain campaign
> secrets, unrevealed names, real-world names of players, or excerpts of
> DM-only material. That includes commit messages. Examples and fixtures use
> invented content. See [`SPEC.md`](SPEC.md).

## The repositories

| Repo | Visibility | Holds |
| --- | --- | --- |
| `the-dueling-fates` (**vault**) | Private | The DM's Obsidian vault. Pages are published from it in Claude sessions, with the vault's `/portal-page` skill. It also runs the CI sync on demand: its `portal-sync.yml` calls this repo's reusable `sync.yml`, pinned to a commit SHA. |
| `iridian-portal-state` (**state**) | Private | The private bookkeeping both ways of publishing share: the manifest, the page sources (published and pending), the work queue and run history (`state.json`), and held items. |
| `iridian-portal-content` (**content**) | Private | **Exactly what is public:** compiled pages in `docs/` and optimized images in `assets/`. Nothing else. In PR mode, the sync's pages wait on its `sync/pending` branch for the DM to merge. |
| `iridian-portal` (**portal**, this repo) | Public | The Astro + Starlight site, the deploy workflow, the tooling both ways of publishing run (sanitizer, registry, compiler, checks), the CI sync, the publication policy in `CLAUDE.md`, and the spec. |

Curated content never enters this repo's git history. It is pulled in at build
time and published only as a GitHub Pages deployment.

## How deploys work

1. A change lands on `main` of the **content** repo: pushed by the DM at the
   end of a `/portal-page` session, merged from the CI sync's pull request,
   or deleted by hand, to take a page down.
2. The content repo's `dispatch-deploy.yml` runs
   `gh workflow run deploy.yml` on this repo, using the `PORTAL_DISPATCH_TOKEN`
   secret (a fine-grained PAT with **Actions: read and write** on this repo
   only).
3. This repo's [`deploy.yml`](.github/workflows/deploy.yml):
   - checks out the site code;
   - sparse-checks out only `docs/` and `assets/` of the content repo, with the
     read-only deploy key `CONTENT_READ_KEY`;
   - copies the pages into `src/content/docs/` (`scripts/stage-content.mjs`);
   - runs a **quiet** `astro build` that logs counts only;
   - verifies that every page carries `noindex, nofollow` and that no sitemap
     exists (`scripts/check-site.mjs`);
   - seals the sealed records (`scripts/seal.mjs`), then checks the site again
     as it will be served (`check-site.mjs --sealed`), so no sealed text is
     uploaded readable;
   - uploads and deploys the result to GitHub Pages.

A push to this repo's `main` also redeploys, and so does running the
**Deploy portal** workflow by hand from the Actions tab. The deploy never runs
on `pull_request`.

A green run of `dispatch-deploy.yml` only means the deploy was *queued*. Check
the result under this repo's **Actions** tab.

### Taking a page down

1. Delete the page from the content repo's `main`. The push redeploys the
   site, and the CDN may serve the old copy for up to 10 more minutes.
2. Delete the public deploy runs that built the page:
   `gh run list -R shirogami-author/iridian-portal -w deploy.yml`, then
   `gh run delete <id>` for each one. `upload-pages-artifact` lists every built
   file in its log, so the page's slug stays in those runs until they are
   deleted or expire. That includes the addresses of hidden pages (below):
   the DM accepted that, and anything that must not be read early is sealed.
   Log retention on this repo is set to 14 days, and the
   Pages artifact itself expires after 1 day.
3. Never re-run the `deploy` job of a run from before the takedown. It would
   redeploy that run's old artifact, page included. Start a fresh deploy with
   **Run workflow** instead.

If you delete a page from content `main` by hand, the next sync (or
`/portal-page` refresh) notices
(the deleting commit doesn't carry the sync's `Portal-Sync-Run` trailer),
marks the note `excluded` in the manifest, and says so in the report,
instead of re-creating the page. Add `"exclude"` to the note's `portal`
frontmatter (or an `exclude` ruling to the Portal Policy) to keep it down
for good. The landing page is the exception: the sync
always re-creates it. If content `main`'s history is rewritten (a
force-push), every page missing from it is treated as taken down.

To bring back a page taken down by hand, remove `"hand_deleted": true` and
its `excluded` status from the note's entry in the state repo's
`manifest.json` (for a session page, delete the entry), and push. From M5, a
Policy ruling that names the note also restores it.

**Taking an image down.** Don't delete an image from `assets/images/` on
its own: a page that still shows it fails the build guard, so the deploy
fails and the old site, image included, stays live; and the next refresh
writes it back. Delete the pages that show it instead (above), or add
`"image <file>: hold"` to the note's `portal` frontmatter (or an `image`
line to the Portal Policy). The next refresh or run then drops every page
that shows it, and its asset with them, until the pages are rewritten
without it. Removing the embed from the vault note isn't enough
on its own: the page then fails its check and keeps its last version,
image included, until it's rewritten.

**Taking a skill tree down** works the same way: `"tree <file>: hold"` in
the note's `portal` frontmatter (or a `tree` line in the Policy) drops every
page that shows it, and its `assets/trees/` folder, on the next refresh.

**Only deletions stick.** Editing a page in the content repo by hand, to
redact a sentence say, does *not* last: the next sync recompiles every page
from the state repo's sources and overwrites the edit. Delete the page
instead, then fix the vault note or add a ruling.

### Stopping everything

- **Stop publishing:** don't push from `/portal-page` sessions; set
  `publish_mode` to `off` in the vault's `portal-sync.yml`, or disable that
  workflow in the vault's Actions tab. Not merging the sync's PR also keeps
  its pages off the site.
- **Take the site offline:** unpublish GitHub Pages in this repo's
  **Settings → Pages**. Emptying the content repo does **not** take the
  site down: the deploy refuses to build with no pages, so the previous
  deployment stays live.

## Secrets

| Secret | Stored in | What it is |
| --- | --- | --- |
| `CONTENT_READ_KEY` | portal, `content-read` environment (main only) | SSH private key. Its public half is a **read-only** deploy key on the content repo. |
| `PORTAL_DISPATCH_TOKEN` | content | Fine-grained PAT, **Actions: read and write** on the portal repo only. Expires in a year at most. |
| `CONTENT_WRITE_KEY` | vault | SSH private key. Its public half is a **write** deploy key on the content repo. Used by the sync. |
| `STATE_WRITE_KEY` | vault | SSH private key. Its public half is a **write** deploy key on the state repo. Used by the sync. |
| `CLAUDE_CODE_OAUTH_TOKEN` | vault | Output of `claude setup-token` on the DM's Pro account. One-year lifetime. Used by the CI sync's generator (and its auditor, once M6 returns). |

The vault's `portal-sync.yml` passes `tokens_expire_on`, the earliest expiry
of these tokens. The sync report warns 30 days ahead, but only when the CI
sync runs. `/portal-page` sessions need none of these secrets (they use the
DM's own login and git credentials), but every push to content `main`
deploys through `PORTAL_DISPATCH_TOKEN`, so its expiry matters to them too.

## Local development

Requires Node 26 (see `.nvmrc`). Building the real site also needs a local
clone of the private content repo; the tests use an invented fixture world
instead.

```sh
npm ci
npm test                                     # unit tests
npm run build:fixture                        # build the site from the fixture world
npm run check:site && npm run seal           # privacy check, then seal the sealed records
npm run check:site -- --sealed               # the privacy check on what deploys
npm run test:site                            # site tests, on the sealed build

npm run stage -- ../iridian-portal-content   # copy docs/ and assets/ into src/content/
npm run dev                                  # http://localhost:4321/iridian-portal/
npm run build && npm run check:site          # production build + privacy check
```

`src/content/docs/`, `src/content/assets/`, and `_fixture/` are git-ignored.
Never commit staged content here.

## Publishing pages

There are two ways to publish (SPEC §4.2). Both run this repo's sanitizer,
registry, compiler, and checks, and share the state repo.

**Interactively, with `/portal-page` (the main way).** In a Claude session
in the vault, the DM runs `/portal-page` (with a note, or none for the top
of the queue). Claude researches what the party knows, interviews the DM
about anything the evidence doesn't settle, records the answers in the
vault (rulings in the note's frontmatter, and facts with their session
citations), and drafts the page. The full checks run on the draft, the DM
approves it, and the session moves on to the next note. At the end, with
the DM's say-so, it pushes the vault, content (which deploys), and state.
There's no PR: the DM is the reviewer. The skill and its helper live in
the vault; the helper runs `scripts/sync-local.mjs` from this checkout with
no Claude in it (SPEC §5.14). After a session is ingested,
`/ingest-session` will publish what it touched the same way (SPEC §5.15,
planned).

The helper refuses to run while a CI sync is running or a sync PR is open,
and the CI sync shouldn't be dispatched while a session has unpushed
commits.

## Hidden pages

A page can be published and still take some finding (SPEC §5.2). Three
rulings on a note, in its `portal` frontmatter or the Portal Policy, make a
**hidden page**:

| Ruling | What it does |
| --- | --- |
| `unlisted` | The page is published at a random address (`/hidden/<token>/`), and nothing on the site lists it: not the sidebar, search, browse pages, "Mentioned in", recent pages, or link previews. |
| `sealed` | The same, and its text is encrypted in what's deployed. The page shows its title, badges, and description, and a seal. |
| `word <phrase>` | A **word of power** for the page. Typed into the search box, it leads there. A sealed record needs exactly one, and typed at its seal, it opens it. |

A **secret door** is any link to a hidden page in another page's text. It's
styled like the text around it, so a reader finds it by pointing, tabbing,
or tapping.

- Hidden isn't unpublished: a hidden page meets the publication policy like
  any other. Whoever looks hard enough can find an unlisted page.
- A `word` ruling never leaves the vault. The sync writes only the keys words
  derive, to `assets/hidden.json` in the private content repo. The site gets
  a file of encrypted entries (`/words.json`) that say nothing without a
  word.
- The rulings are applied without Claude, and removing one lists the page
  again at its usual address.

## The CI sync

The vault's `.github/workflows/portal-sync.yml` runs on manual dispatch
(its nightly schedule was removed: GitHub didn't run it reliably on this
plan). It calls this repo's
[`sync.yml`](.github/workflows/sync.yml), pinned to a commit SHA, so the sync
runs in the vault's context: private minutes, private logs, the vault's
secrets. Changes here reach it only when the DM bumps that pin.

`sync.yml` runs `scripts/sync.mjs` in three phases (SPEC §4.2):

1. **prepare:** sanitize the vault; follow renamed notes and drop removed
   ones; notice pages deleted from content `main` by hand; write the session
   pages; build the registry and the work queue; and decide the **gate**.
   With nothing to do (no sanitized change, no Policy or tooling change, no
   work the generator can take, nothing pending, and content `main`
   unchanged), the run stops here. The raw vault is deleted after this phase.
2. **generate:** Claude, as the `/sync-portal` skill
   ([`.claude/skills/sync-portal/SKILL.md`](.claude/skills/sync-portal/SKILL.md)),
   works through the queue in batches of up to three related notes, to its
   share of the budget, and each batch's pending sources are pushed to the
   state repo at once. It follows the publication policy in
   [`CLAUDE.md`](CLAUDE.md): nothing is published without evidence. It runs
   locked down (see below). Handouts the Policy allowlists are published
   verbatim, without Claude.
3. **finish:** with the raw vault checked out again, finalize the registry
   and build the hidden-name and real-name lists; check the pending sources
   (now with the hidden-name and real-name checks, which the generator never
   sees); audit them (carried-over ones first; the auditor is a stub until
   M6, which is deferred); compile and check every page; run a private preflight build; push
   content, then state; and post the report.

**PR mode.** While the auditor (M6) is deferred, `publish_mode` is `pr`, and
`direct` is refused: the sync force-pushes one rolling `sync/pending`
branch to the content repo, whose `open-sync-pr.yml` opens a pull request
for it. The DM reviews it and merges it **with a merge commit** (the only
kind the content repo allows), and the merge deploys. Closing the PR rejects
nothing; to keep a page off the site, add an `exclude` ruling to the Portal
Policy. The PR's description links to the report of the run that built it.

**Reviewing the PR.** The DM leaves review comments, then runs
`/portal-review <PR URL>` in a Claude session in the vault (the skill lives
in the vault). It answers questions, interviews the DM about corrections,
fixes the vault and the page **sources** in the state repo, then dispatches
the sync with `budget: 0`, which uses no Claude: it recompiles and checks
every page and force-pushes the PR branch. It replies to each thread.
Never edit the PR branch itself: every sync recompiles every page from the
state's sources, so the edit would be lost.

**The generator's lockdown** (SPEC §4.4). Claude runs from this repo's
checkout with `--setting-sources project`, `--strict-mcp-config`, and
[`.claude/sync-settings.json`](.claude/sync-settings.json), in `dontAsk`
permission mode. It may read this checkout, the sanitized view, and its own
batch folder; write only that folder's `out/`; and run only
`node scripts/generator-check.mjs` (the generator-mode checks). Everything
else is denied: the work folder, the state repo, the network, other
commands. A change to this checkout during a batch stops the run.

Dispatch inputs: `publish_mode` (`pr`, or `off` to run everything and write
nothing; runs from vault branches must use `off`), `requeue` (`none`, `all`,
`sessions`, a category, or `kind:<kind>`), `budget` (`0` for a run with
no Claude), `generator_model`,
`simulate` (test hooks for usage-limit stops), and `cli_spike`.

Every run that does anything comments on the vault's pinned **Portal sync
report** issue (the comment is reserved after the generator, before
`finish`, and filled in at the end, so the PR can link to it): pages added, updated, and removed, with links; renamed,
removed, and hand-deleted notes; **held items** (each with a question and a
proposed Policy ruling); open questions about claims left out of published
pages; check failures and warnings; the vault hygiene list when it changes;
the queue, the budget, and each batch's measured usage; the portal deploy's
result; and token-expiry warnings. Logs print counts only.

### The Portal Policy

`DM Notes/Portal Policy.md` holds the DM's rulings, one bullet per line
(SPEC §5.11). The parser reads only these shapes, and drops everything else:

| Line | Means |
| --- | --- |
| `- common: <statement>` | Common knowledge in Iridia (a global rule). |
| `- known-folder: <vault folder>` | Every note in the folder is known by its title and aliases. Never shown to the generator. |
| `- known-names: [[Note]], [[Note\|Alias]], Plain Name` | Several known names at once. |
| `- real-names: Name, Other Name` | Names that must never appear on any page. |
| `- sweep-allow: <term>` | A generic word the leak sweep (deferred with M6) allows. |
| `- [[Note]]: known name` | The note's title is known. `- [[Note\|Alias]]: known name` makes an alias known. |
| `- [[Note]]: exclude` | Never publish the note. Takes the page down, without Claude, on the next run. |
| `- [[Note]]: publish verbatim …` | Publish a `DM Notes/` note as a handout: its text after the header block's `---` line, without the provenance line or callouts. |
| `- [[Note]]: <ruling>`, `- [[Note]]#Section: <ruling>` | Any other ruling, for the generator: `backstory known as of [[Session 29]]`, `publish`, … |
| `- [[Note]]: unlisted`, `- [[Note]]: sealed`, `- [[Note]]: word <phrase>` | A hidden page, and its words (see **Hidden pages**). `word` lines are private: they never reach the generator, the state repo, or a report. |
| `- image <file>: <ruling>` | An image ruling (used from M7). |

**Rulings in a note's frontmatter.** A ruling about one note can live in
that note instead, as two lists of strings (snake_case keys, because the
frontmatter reader takes no hyphens):

```yaml
portal_known: ["Orla Venn", "Mistress of the Grey Fleet"]
portal:
  - "#Backstory: publish"
  - "race and class are known"
```

`portal_known` entries are known names (`- [[Note]]: known name`, or
`- [[Note|Name]]: known name` for any name but the title); `portal` entries
are rulings (`"#Section: …"` becomes `- [[Note]]#Section: …`, anything else
`- [[Note]]: …`, `exclude` and `publish verbatim …` included). The vault
reader appends them to the Policy as those lines, under a `## Rulings from
note frontmatter` heading, so everything downstream sees one Policy, and
moving a ruling between the two places changes nothing. The sanitizer drops
both fields from the notes themselves. Global rules (`common`, `real-names`,
`known-folder`, `known-names`, `party`, `sweep-allow`) stay in the Policy
file.

A new or changed ruling re-queues the notes it names. A ruling that names a
session page taken down by hand brings it back. Link targets may be
path-form (`[[Folder/Note]]`); an `exclude` that names no note is reported.

**Handout layout.** An allowlisted handout keeps only its text. Write the
note as: the title and any banner, status callout, or "Related:" line;
then a line holding only `---`, after a blank line; then the handout
itself. Italic-only lines at the start and end of the text, and lines that
start with a `Source:`, `Status:`, or `Provenance:` label, are removed too.
A handout without the `---` line isn't published.

## Running the sync locally

`scripts/sync-local.mjs` runs the same three phases on the DM's machine, in
one process (SPEC §5.13). The vault, content, and state clones sit next to
this repo.

```sh
npm run sync-local -- --vault ../the-dueling-fates \
  --content ../iridian-portal-content --state ../iridian-portal-state
```

- The vault is only read. The content and state repos are written on a
  local `sync/local` branch, made fresh from `main` and committed. Review it
  with `git -C <repo> diff main..sync/local`, then merge it into `main` and
  push by hand: content first, then state.
- It refuses to run if either repo has uncommitted changes, if its `main`
  isn't the same as `origin/main` (pull first), or if an earlier
  `sync/local` hasn't been merged. Delete that branch to start over.
- Merge `sync/local` into `main` with a fast-forward or a plain merge, never
  a squash or a rebase: the state records the branch's content commit, and
  later runs compare content `main` with it. If a run stops with
  `content-behind-last-run`, content `main` doesn't contain that commit:
  pull content `main`, or let one CI run record a new one.
- The generator is Claude, with your local login and the same lockdown as
  in CI: it can't read the vault, content, or state clones.
  `--generator stub` runs without Claude; `--model` picks the model;
  `--budget <tokens>` caps the run (a small budget runs one batch).
- Private outputs go to a new temporary folder (or `--out <dir>`), printed at
  the end. As in CI, it holds `sanitized/` (the sanitized view, which the
  generator may read) and `work/`: the registry, the hidden-name, real-name,
  and candidate lists, `review.md` (the names to approve as Portal Policy
  lines), `hygiene.md` (the vault hygiene list and a draft backstory table
  for the Policy), `report.md` (the sync report), `run.json`, and each
  batch's `scratch-gen-<n>/` folder. They name vault notes, so keep them out
  of every public place. The script refuses an output folder inside any of
  the four repos.
- `--preflight` also runs the preflight build, which stages the real pages
  into this checkout's git-ignored `src/content/docs/` and `dist/`. Run
  `npm run build:fixture` afterwards before the site tests.
- `--requeue <value>` works as in the CI sync.
- It prints counts only.
- `--no-git` skips the branch and the commits. The vault's `/portal-page`
  helper runs it that way (with `--generator stub --budget 0`) and commits
  to the clones' `main` itself, so treat the flag as part of the helper's
  interface, not just a test hook.

The steps also run one at a time: `npm run sanitize`, `npm run registry`,
`npm run sessions`, `npm run compile`, and `npm run check`. Each prints its
flags when run without them.

## How a page gets to the site

- The **sanitizer** (`scripts/sanitize.mjs`) strips DM-only material from the
  vault: the `DM Notes/` folder, secret and other DM-only callouts, "DM
  Notes" sections, comments, and unplayed sessions. It aborts if any DM-only
  marker survives. The **registry** (`scripts/registry.mjs`) lists the names
  the party has heard, and every other vault name is a hidden name.
- **Session pages** are written by `scripts/publish-sessions.mjs`, with no
  Claude: each played session's recap, verbatim.
- **Every other page** is written by Claude under the evidence rules of the
  publication policy: in a `/portal-page` session in the vault, with the DM
  approving each page; or, in the CI sync, by the generator
  (`scripts/lib/generator.mjs` and the `/sync-portal` skill), from the
  sanitized view only.
- **Page sources** are vault-style Markdown with `[[wikilinks]]`, kept in the
  private state repo. `scripts/compile.mjs` turns them into
  **compiled pages**: links resolved to site URLs (or plain text, so a hidden
  name is never printed), Obsidian callouts turned into Starlight asides, and
  image embeds turned into images (other embeds are stripped).
- **Images** (`scripts/lib/images.mjs`, SPEC §5.6) are published only when a
  published page embeds them. Images in `DM Notes/` never are, and battle
  maps are held unless an `image <file>: publish` ruling names them. The
  compiler writes each image to the content repo's `assets/images/` under a
  hash of its contents, resized and without metadata, with the page title as
  its alt text, so no original file name reaches the site. Astro optimizes
  it again at build time. A page's opening image is shown as its portrait.
- **Skill trees** (`scripts/lib/skill-trees.mjs`,
  [`docs/specs/skill-trees.md`](docs/specs/skill-trees.md)): a page embeds a
  hero's tree, a JSON export from the skill tree tool, and the site draws it
  read-only, with its progress, totals, and a tooltip on each skill. A tree
  is held until a `tree <file>: publish` ruling names it. The sync keeps only
  the fields a drawing needs, re-encodes the icons, and writes the tree to
  the content repo's `assets/trees/<hash>/`; a point spent in the vault gives
  a new hash on the next refresh, with no Claude work.
- `scripts/check.mjs` runs the deterministic checks (SPEC §5.9) on compiled
  pages: schema, structure, links, and the registry; and, after the
  generator has exited, the hidden-name and real-name checks. Any failure
  holds the page. Proper nouns that aren't known names are warnings for the
  DM's review.
- The **content guard** (`src/integrations/content-guard.mjs`) runs at the
  start of every build. It fails the build if a page is MDX, has frontmatter
  outside the portal schema, sits in the wrong folder, or contains a raw
  `[[`, a `[!secret]`, another DM-only marker, raw HTML, or an external link,
  or if `assets/` holds anything but hash-named images. It also checks that
  the hidden pages and their keys file agree. It logs counts only.
- `scripts/check-site.mjs` checks the built HTML: the noindex tag, no
  sitemap, content limited to what Markdown and Starlight produce, images
  only from hash-named files with alt text, and the performance budget. It
  also makes sure that nothing on the site gives a hidden page away, and,
  with `--sealed`, that no sealed text is left readable.
- [`ci.yml`](.github/workflows/ci.yml) runs the unit tests, proves the guard
  fails a bad build, and builds and tests the fixture site. It holds no
  secrets.

## Repository hardening

- Branch protection on `main`: no force pushes and no deletion, enforced for
  admins too.
- Workflows from outside contributors need approval before they run.
- Workflow tokens default to read-only, and can't approve pull requests.
- All actions are pinned to commit SHAs, and the repo setting requiring SHA
  pins is on.
- The deploy's build job, which holds the content read key, runs only from
  `main`. The key is an environment secret, and its environment allows only
  `main`.
- Actions logs are kept for 14 days.

## The site

Starlight, with the portal's own look (SPEC §5.2): the theme in
`src/styles/` (palette, typography, light and dark modes, no web fonts),
and component overrides in `src/components/`: the header title, badges
under each page title, and the page body, which adds "Mentioned in"
(backlinks from the compiled links) and, on the landing page, the latest
sessions, each party with portraits, browse links, and recently updated
pages. Browse pages are at `/browse/<group>/`. All of it is computed from
the compiled pages (`src/site/catalog.mjs`), so it shows nothing the pages
don't.

## Status

Milestones **M1** (live skeleton, hardened), **M2** (content model,
compiler, and site rendering), **M3** (the sanitizer, the registry, and
session recaps published by hand), **M4** (the sync pipeline, without
Claude), **M5** (the Claude generator, with the DM as the gate), and **M7**
(the Iridia look: the theme, the landing page, images, backlinks, and
browse pages) are done.

At M5's close (2026-12-02) the DM moved publishing to the interactive
`/portal-page` sessions in the vault; the CI sync stays, on manual dispatch
and in PR mode. **M6** (the auditor and automatic publishing) is deferred
until unattended publishing returns. **M8** (the interactive bootstrap and
operations) is next: the DM works through the backlog with `/portal-page`,
and `/ingest-session` gains its publishing step. See [`STATUS.md`](STATUS.md) for progress
and findings, and [`SPEC.md`](SPEC.md) §6 for the plan.

Three reader-requested features (link previews, page tags, and a tag
board) are specified in [`docs/specs/`](docs/specs/README.md), to be
built at any time, outside the milestones.
