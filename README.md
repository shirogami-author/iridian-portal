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
| `the-dueling-fates` (**vault**) | Private | The DM's Obsidian vault. It also runs the nightly sync: its `portal-sync.yml` calls this repo's reusable `sync.yml`, pinned to a commit SHA. |
| `iridian-portal-state` (**state**) | Private | The sync's private bookkeeping: the manifest, the page sources (published and pending), the work queue and run history (`state.json`), and held items. |
| `iridian-portal-content` (**content**) | Private | **Exactly what is public:** compiled pages in `docs/` and optimized images in `assets/`. Nothing else. In PR mode, the sync's pages wait on its `sync/pending` branch for the DM to merge. |
| `iridian-portal` (**portal**, this repo) | Public | The Astro + Starlight site, the deploy workflow, and (in later milestones) the sync tooling, Claude skills, and this spec. |

Curated content never enters this repo's git history. It is pulled in at build
time and published only as a GitHub Pages deployment.

## How deploys work

1. A change lands on `main` of the **content** repo: from the nightly sync
   (in PR mode, when the DM merges the sync's pull request), or by hand, to
   take a page down.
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
   deleted or expire. Log retention on this repo is set to 14 days, and the
   Pages artifact itself expires after 1 day.
3. Never re-run the `deploy` job of a run from before the takedown. It would
   redeploy that run's old artifact, page included. Start a fresh deploy with
   **Run workflow** instead.

If you delete a page from content `main` by hand, the next sync notices
(the deleting commit doesn't carry the sync's `Portal-Sync-Run` trailer),
marks the note `excluded` in the manifest, and says so in the report,
instead of re-creating the page. Add an `exclude` ruling to the Portal
Policy to keep it down for good. The landing page is the exception: the sync
always re-creates it. If content `main`'s history is rewritten (a
force-push), every page missing from it is treated as taken down.

To bring back a page taken down by hand, remove `"hand_deleted": true` and
its `excluded` status from the note's entry in the state repo's
`manifest.json` (for a session page, delete the entry), and push. From M5, a
Policy ruling that names the note also restores it.

**Only deletions stick.** Editing a page in the content repo by hand, to
redact a sentence say, does *not* last: the next sync recompiles every page
from the state repo's sources and overwrites the edit. Delete the page
instead, then fix the vault note or add a ruling.

### Stopping everything

- **Stop publishing:** set `publish_mode` to `off` in the vault's
  `portal-sync.yml` (the schedule uses its default), or disable that
  workflow in the vault's Actions tab. In PR mode, not merging the sync's
  PR also keeps everything off the site.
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
| `CLAUDE_CODE_OAUTH_TOKEN` | vault | Output of `claude setup-token` on the DM's Pro account. One-year lifetime. Used by the generator (from M5) and the auditor (from M6). |

The vault's `portal-sync.yml` passes `tokens_expire_on`, the earliest expiry
of these tokens. The sync report warns 30 days ahead.

## Local development

Requires Node 26 (see `.nvmrc`). Building the real site also needs a local
clone of the private content repo; the tests use an invented fixture world
instead.

```sh
npm ci
npm test                                     # unit tests
npm run build:fixture                        # build the site from the fixture world
npm run check:site && npm run test:site      # privacy check and site tests

npm run stage -- ../iridian-portal-content   # copy docs/ into src/content/docs/
npm run dev                                  # http://localhost:4321/iridian-portal/
npm run build && npm run check:site          # production build + privacy check
```

`src/content/docs/` and `_fixture/` are git-ignored. Never commit staged
content here.

## The nightly sync

The vault's `.github/workflows/portal-sync.yml` runs at 09:17 UTC every night
and on manual dispatch. It calls this repo's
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
   M6); compile and check every page; run a private preflight build; push
   content, then state; and post the report.

**PR mode.** Until the auditor arrives in M6, `publish_mode` is `pr`, and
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
report** issue (the comment is posted when the gate opens and filled in at
the end, so the PR can link to it): pages added, updated, and removed, with links; renamed,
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
| `- sweep-allow: <term>` | A generic word the leak sweep (M6) allows. |
| `- [[Note]]: known name` | The note's title is known. `- [[Note\|Alias]]: known name` makes an alias known. |
| `- [[Note]]: exclude` | Never publish the note. Takes the page down, without Claude, on the next run. |
| `- [[Note]]: publish verbatim …` | Publish a `DM Notes/` note as a handout: its text after the header block's `---` line, without the provenance line or callouts. |
| `- [[Note]]: <ruling>`, `- [[Note]]#Section: <ruling>` | Any other ruling, for the generator: `backstory known as of [[Session 29]]`, `publish`, … |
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
  pull content `main`, or let one nightly run record a new one.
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
- `--requeue <value>` works as in the nightly sync.
- It prints counts only.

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
- **Every other page** is written by Claude, the generator
  (`scripts/lib/generator.mjs` and the `/sync-portal` skill), from the
  sanitized view only, under the evidence rules of the publication policy.
- **Page sources** are vault-style Markdown with `[[wikilinks]]`, kept in the
  private state repo. `scripts/compile.mjs` turns them into
  **compiled pages**: links resolved to site URLs (or plain text, so a hidden
  name is never printed), Obsidian callouts turned into Starlight asides, and
  embeds stripped.
- `scripts/check.mjs` runs the deterministic checks (SPEC §5.9) on compiled
  pages: schema, structure, links, and the registry; and, after the
  generator has exited, the hidden-name and real-name checks. Any failure
  holds the page. Proper nouns that aren't known names are warnings for the
  DM's review.
- The **content guard** (`src/integrations/content-guard.mjs`) runs at the
  start of every build. It fails the build if a page is MDX, has frontmatter
  outside the portal schema, sits in the wrong folder, or contains a raw
  `[[`, a `[!secret]`, another DM-only marker, raw HTML, or an external link.
  It logs counts only.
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

## Status

Milestones **M1** (live skeleton, hardened), **M2** (content model,
compiler, and site rendering), **M3** (the sanitizer, the registry, and
session recaps published by hand), and **M4** (the nightly pipeline,
without Claude) are done. Session recaps publish themselves every night
through the private pipeline, with the report on the vault's pinned issue.

**M5** (the Claude generator, with the DM as the gate) is built and
reviewed: the generator, the full Portal Policy, handouts, the hidden-name
and real-name checks, and PR mode. It closes once the vault's caller runs
it in PR mode and the DM has merged at least five sync PRs. See
[`STATUS.md`](STATUS.md) for progress and findings, and [`SPEC.md`](SPEC.md)
§6 for the plan.
