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
| `the-dueling-fates` (**vault**) | Private | The DM's Obsidian vault. From M4 it also runs the nightly sync, which calls this repo's reusable workflow. |
| `iridian-portal-state` (**state**) | Private | The sync's private bookkeeping: manifest, page sources, held items, audit evidence. From M3 it holds the manifest and the page sources. |
| `iridian-portal-content` (**content**) | Private | **Exactly what is public:** compiled pages in `docs/` and optimized images in `assets/`. Nothing else. |
| `iridian-portal` (**portal**, this repo) | Public | The Astro + Starlight site, the deploy workflow, and (in later milestones) the sync tooling, Claude skills, and this spec. |

Curated content never enters this repo's git history. It is pulled in at build
time and published only as a GitHub Pages deployment.

## How deploys work

1. A change lands on `main` of the **content** repo, by hand for now and from
   the nightly sync later.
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

### Stopping everything

Emptying the content repo does **not** take the site down. The deploy refuses
to build with no pages, so the previous deployment stays live. To take the
whole site offline, unpublish GitHub Pages in this repo's **Settings → Pages**.

## Secrets

| Secret | Stored in | What it is |
| --- | --- | --- |
| `CONTENT_READ_KEY` | portal, `content-read` environment (main only) | SSH private key. Its public half is a **read-only** deploy key on the content repo. |
| `PORTAL_DISPATCH_TOKEN` | content | Fine-grained PAT, **Actions: read and write** on the portal repo only. Expires in a year at most. |
| `CONTENT_WRITE_KEY` | vault | SSH private key. Its public half is a **write** deploy key on the content repo. Used from M4. |
| `STATE_WRITE_KEY` | vault | SSH private key. Its public half is a **write** deploy key on the state repo. Used from M4. |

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

## Running the sync locally

From M3, `scripts/sync-local.mjs` runs the deterministic steps of the sync
on the DM's machine (SPEC §5.13): sanitize the vault, build the known-names
registry, write the session pages, compile, and check. The vault, content,
and state clones sit next to this repo.

```sh
npm run sync-local -- --vault ../the-dueling-fates \
  --content ../iridian-portal-content --state ../iridian-portal-state
```

- The vault is only read. The content and state repos are written on a
  local `sync/local` branch, made fresh from `main` and committed. Review it
  with `git -C <repo> diff main..sync/local`, then merge it into `main` and
  push by hand: content first, then state.
- It refuses to run if either repo has uncommitted changes, or if an earlier
  `sync/local` hasn't been merged. Delete that branch to start over.
- Private outputs go to a new temporary folder (or `--out <dir>`), printed at
  the end: the sanitized view, the registry, the hidden-name, real-name, and
  candidate lists, `review.md` (the names to approve as Portal Policy lines),
  and `report.json` (every held or skipped page, and why). They name vault
  notes, so keep them out of every public place. The script refuses an
  output folder inside any of the four repos.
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
- **Page sources** are vault-style Markdown with `[[wikilinks]]`, kept in the
  private state repo. `scripts/compile.mjs` turns them into
  **compiled pages**: links resolved to site URLs (or plain text, so a hidden
  name is never printed), Obsidian callouts turned into Starlight asides, and
  embeds stripped.
- `scripts/check.mjs` runs the deterministic checks (SPEC §5.9) on compiled
  pages. Any failure holds the page.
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

Milestones **M1** (live skeleton, hardened) and **M2** (content model,
compiler, and site rendering) are done. **M3** (the sanitizer, the registry,
and session recaps published by hand) is built and reviewed, and is waiting
on the DM: the review of the hidden names, the first Portal Policy, a
spot-check of the session pages, and the first push of recaps to the
content repo. See [`STATUS.md`](STATUS.md)
for progress and findings, and [`SPEC.md`](SPEC.md) §6 for the plan.
