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
| M2: Content model, compiler, and site rendering | Not started | |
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

## Proposed spec changes

None open. M1's two changes (see "Where M1 differs from the spec") went into
SPEC.md directly, before `CLAUDE.md` set up this process.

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

### M4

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

### Tooling notes

- Node 26 LTS was installed on the DM's machine with Homebrew
  (`brew install node`).
- Astro telemetry is disabled on the DM's machine (`astro telemetry disable`)
  and in CI (`ASTRO_TELEMETRY_DISABLED=1`).
- The local content clone lives at `../iridian-portal-content`, next to this
  repo.
