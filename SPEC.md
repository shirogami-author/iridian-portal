# The Iridian Portal: Specification

**The Iridian Portal** is a public, player-facing website for **The Dueling Fates**, a D&D 5.5e campaign set in the world of Iridia. The site shows only what the players have learned at the table, or what anyone in Iridia would commonly know. A nightly pipeline keeps it in sync with the DM's private Obsidian vault. Claude reads what changed and decides what the players are allowed to see. It then writes player-safe pages, a second, independent Claude pass audits them for leaks, and the result is published to GitHub Pages.

> **This repository is public.** Nothing committed here may contain campaign secrets, unrevealed names, real-world names of players, or excerpts of DM-only material. That covers this spec, skills, `CLAUDE.md`, tests, fixtures, commit messages, and workflow logs. Examples and test fixtures use invented content. A private leak sweep checks this repo on every sync ([§5.9](#59-deterministic-checks)).

---

## 1. Goals and non-goals

### Goals

1. A browsable, searchable, mobile-friendly site of everything the players know:
   - session recaps;
   - the people, places, organizations, items, events, and lore they've encountered;
   - the story so far.
2. **Zero spoilers.** DM-only material, unrevealed backstory, plans, and names the party hasn't learned never reach the site, any public repository, or any public log.
3. **Hands-off upkeep.** The DM keeps working in the vault as today, and the portal catches up overnight. The DM only gets involved when the pipeline is unsure, and then answers in one place.
4. **Runs on existing subscriptions and free tiers:**
   - a Claude Pro subscription, via `claude setup-token`;
   - GitHub Free's included Actions minutes for private repositories;
   - free GitHub Pages hosting and Actions minutes for the public repository.

### Non-goals

- **Changing the vault.** The pipeline has read-only access to the vault's contents. It keeps its own bookkeeping in a separate private state repo, and it only *writes* to the vault repo by posting a report issue.
- **Interactive features:** logins, comments, player edits, per-player views.
- **Real-time updates.** Changes appear after the next nightly or manual run.
- **Being discoverable.** The site is public but asks search engines not to index it.

## 2. Decisions

Settled in the planning interview with the DM (2026-11-28):

| Topic | Decision |
| --- | --- |
| Architecture | **Split.** Claude runs in a workflow on the **private vault repo**. Curated, player-safe pages live in a **new private content repo**. The **public portal repo** holds only site code, and builds and deploys it. Curated content never enters public git history. |
| Publish gate | **Automatic, with an independent leak audit.** Anything the audit or the deterministic checks are unsure about is held back and raised with the DM privately. |
| Trigger | **Nightly** if there is work to do, plus a manual trigger. |
| Player-character backstory | **Only what was revealed in play**, plus appearance and personality as the party has seen them. Player-written backstory stays private. |
| Site engine | **Astro + Starlight.** |
| Audience | **One portal for both groups.** The main party and the Prison Break group share the site. Prison Break sessions get their own section. Anything learned at either table counts as known. |
| Images | Published **only when embedded on a published page**, optimized for the web. Battle maps are held for a DM ruling by default. |
| Claude plan | **Pro.** Runs work to a usage budget. The first full build drains through a work queue over several weeks. |

Confirmed at the DM's review of this spec:

- **URL:** the default Pages address, `https://shirogami-author.github.io/iridian-portal/`, with no custom domain.
- **Site title:** "The Iridian Portal", matching the repo naming scheme.
- **Content repo name:** `iridian-portal-content`.
- **DM rulings** for the portal live in a new vault note, `DM Notes/Portal Policy.md` ([§5.11](#511-the-sync-report-and-portal-policy)).
- **Nightly run:** 09:17 UTC (about 4 a.m. Eastern), off the hour to avoid GitHub's top-of-hour scheduling delays.

Changed while building M2 (2026-11-28):

- **Markdown only.** The landing page is `index.md`, and the build refuses `.mdx`, because MDX can run code at build time in the job that holds the content key.
- **Held pages revert only for formatting failures.** A page held for a possible leak, or taken down in the manifest, is dropped rather than reverted to an old copy ([§5.9](#59-deterministic-checks)).

Changed while building M3 (2026-11-30):

- **The sanitizer removes more than first listed, and fails closed on what it can't place** ([§5.3](#53-sanitizer)). Callouts of any type the portal doesn't render go whatever their fold state, and callouts are found inside list items too.
- **The hidden-name list is per note** ([§5.5](#55-known-names-registry)). A name registered for one note doesn't make another note with the same name known, and a link's words count only toward the linked note's names.
- **`known` rulings name aliases with a labeled link** ([§5.11](#511-the-sync-report-and-portal-policy)), since Obsidian doesn't resolve a bare link to an alias.

Changed while building M4 (2026-11-30):

- **A page deleted from content `main` by hand stays down** ([§5.12](#512-workflows), [§7](#7-operations-summary-the-full-runbook-is-an-m8-deliverable)). The sync tells its own deletions from the DM's by a commit trailer, compares with the content commit of the last run, and fails closed if content `main`'s history was rewritten. Hand *edits* are overwritten; only deletions stick.
- **No GitHub environment guards the vault's write keys** ([§4.3](#43-secrets-tokens-and-settings)). A job that calls a reusable workflow can't name one, so the rule that only `main` publishes is the sync workflow's own check.
- **The raw vault is fetched with `git`, not `actions/checkout`** ([§4.4](#44-claude-in-ci)), because the action logs the checked-out commit's subject, which can name a note.
- **A pending source survives new queue reasons** ([§5.7](#57-private-state-and-work-queue)) other than a ruling that names its note.

## 3. Publication policy

This is the heart of the project.

- The generator and auditor skills both implement it.
- The portal's `CLAUDE.md` restates it in full.
- The deterministic checks in [§5.9](#59-deterministic-checks) enforce the parts a machine can check.

### 3.1 Why "main body" isn't enough

The vault's convention is that a note's main body is "what the party has experienced or learned in play" and that DM-only material sits in `> [!secret]` callouts, `DM Notes` sections, and the `DM Notes/` folder. Treat that as a **starting point, not a guarantee**. The real vault has several kinds of main-body text the party hasn't learned:

- **Backstory sections.** The vault's *backstory exception* allows a character's descriptive sections to hold unrevealed truths.
- **Legacy sections from imported notes:** quests, goals, weaknesses, "raw notes", and current-situation write-ups that are really planning.
- **Notes prepared for play before play happens.** Characters fleshed out for an upcoming scene, and points of interest written "as an outsider would see them" for places the party hasn't visited.
- **Sentences introduced by provenance lines** that point at non-play sources ("*From the planning…*", "*According to the off-screen notes…*", "*From the player's backstory…*", "*compiled from the other campaign documents*").
- **Index notes**, such as `Home.md`'s browse lists, that name everything in the vault.

So the policy is **evidence-based**: nothing is published just because it sits in the main body.

### 3.2 What may be published

A claim, name, alias, or description may be published only with at least one of these kinds of **evidence**:

1. **Recap text.** It's stated in a session recap from either campaign. Recaps are read aloud to the players, so they are player-known by definition.
2. **A cited play event.** It's stated in an `Important Past Events` bullet, or another main-body sentence, carrying a citation to a played session (`([[Session 27]])`).
   - **A citation covers only the clause it's attached to.**
   - A citation does not cover text that a provenance line marks as coming from a non-play source.
3. **A DM ruling** in `Portal Policy`. For example: "Serra: her Backstory section was told to the party in Session 29."
4. **Genuine common knowledge in Iridia:** geography, widely known history, and the public faces of gods, nations, cities, and organizations. These are things a well-read citizen would know.
   - The note itself calling something a rumor, legend, or open secret is **not** enough. A rumor in the world isn't one the party has heard.
   - Common knowledge that the party hasn't encountered in play still needs a `Portal Policy` global rule to cover it (for example, "the public lore of the Prime Deities is common knowledge").

**Meeting a character or visiting a place is not evidence in itself.** A description needs the same support as any other claim: recap text, a cited clause, or a ruling. A prepared `# Physical Description` can hold details the party hasn't seen, or truths behind what they saw. Two seeded global rules cover the common cases: "hero appearance is known" (the DM's decision on player characters), and "*Where Things Stand* in `Home.md` is party-known".

### 3.3 What is never published

- Anything the sanitizer removes ([§5.3](#53-sanitizer)): secret, planning, and "original vault note" callouts; `DM Notes` sections at any heading level; `(DM only)` sections; pending sessions; and the `DM Notes/` folder, apart from handouts the Policy allowlists.
- **Pages for things the party hasn't encountered**, or doesn't know exist. The sanitizer's `encounter` hint ([§5.3](#53-sanitizer)) means "exclude unless recap text or the Policy says otherwise".
- **Player-character backstories** beyond what came out in play, and anything credited to a player's written backstory unless the Policy approves it.
- **Real-world names of players, guests, or the DM**, and meta notes about the vault ("Written by X's player", source document paths, "Raw Notes from …").
- Vault tags, vault folder paths, and vault note paths. These are not evidence either: a folder or a tag can be a spoiler on its own.
- Statements of the form "the party doesn't know X" when X is a hidden fact. An open mystery the players already know is unsolved ("nobody knows who sent the masked courier") is fine.

### 3.4 Names, titles, and links

What a page is called and what it links to can give away as much as its text.

- **The known-names registry** ([§5.5](#55-known-names-registry)) is the deterministic list of names the party has heard.
  - A page title must be a registry name, or a description that isn't a name ("The Hooded Stranger").
  - Aliases must be registry names.
  - Any **vault note title or alias that isn't in the registry is a hidden name**. It must not appear anywhere in a generated page.
- **Links never reveal a hidden name.**
  - In the vault, `[[True Name|the hooded stranger]]` means the label is what the party knows.
  - Generated pages keep vault-style wikilinks in their private source. The link compiler ([§5.6](#56-link-and-page-compiler)) resolves each one privately, to a published page or to plain text. **The target name is never emitted.**
  - A **bare** link (`[[Name]]`) to a hidden name fails validation and holds the page. A plain-text fallback would print the name.
- **Slugs come from the published title**, never from the vault file name.
- Each page gets a portal **category** from a fixed list ([§5.1](#51-content-format)), chosen by what the party believes.

### 3.5 Voice and form

- Keep the vault's encyclopedic but warm voice: third person, past tense for events, present tense for current state, and the DM's dry humor.
- Session recaps are published **verbatim**.
- Cite sessions as links to session pages, never to DM documents.
- Write from the shared knowledge of the table, not from the point of view of any one character.
- When in doubt, leave it out. Don't paraphrase around a secret. A shorter page is always acceptable, and a stub with an Overview and cited events is a fine page.

### 3.6 When unsure: hold, don't guess

If the generator can't establish evidence for something it would like to include, it leaves that thing out, publishes the rest, and records a **held item**: a question for the DM with a proposed ruling. The DM answers with a ruling in `Portal Policy`, and the next run picks it up ([§5.11](#511-the-sync-report-and-portal-policy)).

## 4. Architecture

### 4.1 Repositories

| Repo | Visibility | Holds | Runs |
| --- | --- | --- | --- |
| `shirogami-author/the-dueling-fates` (**vault**) | Private | The Obsidian vault, plus `DM Notes/Portal Policy.md` and a short caller workflow (`.github/workflows/portal-sync.yml`) | The nightly **sync** (sanitize, generate, compile, check, audit, publish), on private minutes |
| `shirogami-author/iridian-portal-state` (**state**) | Private | The pipeline's private bookkeeping: manifest, page sources, held items, and audit evidence ([§5.7](#57-private-state-and-work-queue)) | Nothing |
| `shirogami-author/iridian-portal-content` (**content**) | Private | **Exactly what is public:** compiled pages and optimized images. No manifest, no reasons, no vault names. | Small workflows: dispatch a portal deploy on every push to `main`, and open PRs for `sync/**` branches (PR mode) |
| `shirogami-author/iridian-portal` (**portal**, this repo) | Public | The Astro/Starlight site; the reusable sync workflow; the sanitizer, compiler, and checks; the Claude skills and `CLAUDE.md` that drive the sync; this spec | **Build and deploy** to GitHub Pages, on free public minutes |

The sync logic lives in this repo as a **reusable workflow** (`.github/workflows/sync.yml`, `on: workflow_call`). The vault carries only a short caller.

- **It runs on the vault's side.** A reusable workflow runs in the *caller's* context, so syncs execute on the private vault repo, with private logs, private minutes, and the vault's secrets.
- **Pinned to a commit.** The caller pins the reusable workflow to a **commit SHA**, not `@main`. It passes the same SHA as a `portal_ref` input, which the workflow uses to check out this repo's scripts. A called workflow's own `actions/checkout` defaults to the *caller's* repo.
- **Tooling ships by bumping the pin.** Changes to this repo reach the vault's secrets only when the DM bumps that pin, deliberately, in a vault commit.
- **Settings are passed as inputs** from the caller, not read from `vars` inside the called workflow.

State lives in its own repo rather than on a vault branch. On GitHub Free, a private repo gets no branch protection, and `GITHUB_TOKEN` can't be scoped to a single branch. With a separate repo, the vault token stays `contents: read`, and the sync can't write to the vault at all.

### 4.2 Data flow

```
 ┌───────────────────── vault repo (private) ──────────────────────┐
 │ nightly cron / manual dispatch → reusable sync.yml@<sha>        │
 │  1. sanitize raw vault → sanitized view + hints; delete raw     │
 │  2. gate: sanitized changes? queue non-empty? tooling changed?  │──no──▶ exit
 │  3. build known-names registry; deterministic session pages     │
 │  4. Claude generator (/sync-portal), in batches, to a budget    │  sanitized view only
 │  5. re-checkout raw vault; build hidden-name + real-name lists  │
 │  6. compile pages (links, callouts, images) → content tree      │
 │  7. deterministic checks + private preflight `astro build`      │
 │  8. Claude auditor (/audit-portal): carried-over pages first    │  raw vault, read-only
 │  9. apply verdicts; leak sweep of portal repo + content         │
 │ 10. push content and state (deploy keys), only if changed       │
 │ 11. post sync report (private issue)                            │
 └─────────────────────────────┬───────────────────────────────────┘
                               │ git push to main (or sync/** in PR mode)
 ┌──────────────────── content repo (private) ─────────────────────┐
 │ push to main  → workflow_dispatch the portal deploy             │
 │ push sync/**  → open PR for the DM (PR mode only)               │
 └─────────────────────────────┬───────────────────────────────────┘
                               │ fine-grained PAT (Actions: write, portal only)
 ┌───────────────────── portal repo (public) ──────────────────────┐
 │ checkout site + sparse checkout of content (read-only key)      │
 │ astro build (quiet) → upload-pages-artifact → deploy-pages      │
 └─────────────────────────────────────────────────────────────────┘
```

### 4.3 Secrets, tokens, and settings

| Secret | Stored in | What it is | Scope |
| --- | --- | --- | --- |
| `CLAUDE_CODE_OAUTH_TOKEN` | vault | Output of `claude setup-token` on the DM's Pro account | One-year lifetime; usage counts against the subscription |
| `CONTENT_WRITE_KEY` | vault | SSH private key; its public half is a **write** deploy key on the content repo | Content repo only; doesn't expire. Pushes made with it do trigger the content repo's workflows. |
| `PORTAL_DISPATCH_TOKEN` | content | Fine-grained PAT: **Actions: read & write** on the portal repo only | Can trigger the deploy; can't push code. Expires in one year at most. |
| `STATE_WRITE_KEY` | vault | SSH private key; its public half is a **write** deploy key on the state repo | State repo only |
| `CONTENT_READ_KEY` | portal (`content-read` environment, `main` only) | SSH private key; its public half is a **read-only** deploy key on the content repo | Reads only what is already public |
| `GITHUB_TOKEN` (vault) | automatic | `contents: read`, `issues: write` | The vault repo, for the length of the job |
| `GITHUB_TOKEN` (content) | automatic | `pull-requests: write` in the PR-opening workflow. Requires the repo setting "Allow GitHub Actions to create pull requests". | The content repo |

Nothing in the public repo can read the vault, and the content repo holds nothing that isn't public.

**Caller inputs**, set in the vault's caller workflow:

| Input | Values |
| --- | --- |
| `publish_mode` | `direct` \| `pr` \| `off` |
| `budget` | per-run Claude budget; see [§5.8](#58-generator-skill-sync-portal) |
| `generator_model`, `auditor_model` | default `sonnet`; can be raised to `opus` if the plan allows |
| `requeue` | `none` \| `all` \| `sessions` \| `<category>` \| `kind:<kind>` (by sanitized kind, for notes not yet published, which have no category) |
| `tokens_expire_on` | date of the next token rotation |
| `simulate`, `cli_spike` | M4 test hooks: `none` \| `usage-limit-generator` \| `usage-limit-auditor`, and the CLI auth spike |

The reusable workflow refuses `publish_mode` other than `off` from any ref but `main`, and `portal_ref` that isn't a full SHA. The vault's secrets are repo-level: a job that calls a reusable workflow can't name an environment, so this check is what keeps branch runs from publishing. Dependencies are installed, with install scripts off, before any write key is on disk.

### 4.4 Claude in CI

- **Run the CLI headless.** Install the Claude Code CLI with npm at a **pinned version**, with `DISABLE_AUTOUPDATER=1`. Run `claude -p` with `--output-format json`, authenticated by the `CLAUDE_CODE_OAUTH_TOKEN` environment variable. `ANTHROPIC_API_KEY` must be unset. This is the same mechanism `anthropics/claude-code-action@v1` uses. Running the CLI directly avoids the GitHub App and gives full control over what reaches the log. M4 includes a spike to confirm it. If the spike fails, fall back to the action with `show_full_output: false`.
- **Isolation:**
  - Every checkout is a **sibling directory** of the job workspace (`actions/checkout` only writes under `$GITHUB_WORKSPACE`): `raw/`, `portal/`, `state/`, `content/`. The private working folder (`work/`, with per-step `scratch-*/`) and the sanitized view (`sanitized/`) are siblings under `$RUNNER_TEMP`, so the generator can be granted `sanitized/` without `work/`. None is nested in another. In particular, the raw vault is never a parent of the portal checkout, because Claude Code loads `CLAUDE.md` files from parent directories.
  - The raw vault is fetched at the caller's SHA with `git`, not `actions/checkout`, which logs the commit's subject. The token goes in a header for that command only.
  - The orchestrator (`scripts/sync.mjs`) runs in three phases, `prepare` (steps 1–3), `generate` (step 4), and `finish` (steps 5–11), so the raw vault can be deleted between them. `generate` refuses to run while the raw vault exists. `generate` and `finish` take the publish mode again from the workflow and refuse a private `run.json` that disagrees.
  - The working directory is `portal/`. Pass `--setting-sources project` and `--strict-mcp-config` (with no MCP config), so only this repo's `CLAUDE.md`, skills, and `settings.json` load.
  - The generator gets `--add-dir` for `sanitized/`, its scratch directory, and a copy of the page sources it needs. It never gets `state/` itself, which holds audit evidence.
- **Locked-down tools** (checked-in `settings.json`):
  - Allow `Read`, `Glob`, `Grep`, `Write`, and `Edit` within the granted directories.
  - Allow `Bash` only for the repo's check command in *generator mode* ([§5.9](#59-deterministic-checks)).
  - Deny `WebFetch`, `WebSearch`, MCP, and everything else. Cap `--max-turns`.
  - The auditor gets read-only tools and returns `--json-schema` output.
- **The generator never has the raw vault on disk.** It's deleted after sanitizing and checked out again only after the generator exits. The hidden-name list, the hidden corpus, and audit evidence are also built only after the generator exits.
- **Logs stay quiet.** Claude's JSON output and stderr go to scratch files, never to stdout. Workflow steps log only counts and pass/fail lines. `ACTIONS_STEP_DEBUG` must never be enabled; it turns on full output in the action and is generally verbose.

### 4.5 Threat model

| Risk | Mitigation |
| --- | --- |
| Claude publishes a secret | Hidden material is removed before Claude sees it (§5.3). The policy demands evidence (§3.2). Deterministic hidden-name and real-name checks run on every page (§5.9). An independent auditor with the raw vault reviews every change (§5.10). Anything uncertain is held. |
| A leak becomes permanent | Content reaches the public only as a Pages deployment. Taking a page down means removing it and redeploying, with no public git history to scrub (§7). |
| Public build logs | The content repo holds only public text, so even a verbose public build reveals nothing new. The public build is still quiet (counts only). All diagnostics come from the private preflight build. Deploy uses a sparse checkout of `docs/` and `assets/`. |
| Spoilers committed to this public repo | Skills, `CLAUDE.md`, tests, and fixtures use invented examples. Tests against the real vault run only in the private sync job, and report counts. Every sync runs a **leak sweep** of this repo's files and commit messages (§5.9). |
| Secrets flowing back into the generator | Audit evidence, hold reasons, and manifest notes stay in the state repo and the private report. The generator receives only its queue, its own previous page sources, and the structured ruling lines of the Policy. The Policy parser drops all free text, and the DM keeps reasons in a `[!secret]` callout, which the sanitizer strips. |
| Malicious or mistaken change to the public repo | The vault pins the sync to a SHA. Branch protection is on `main`. Actions require approval for all outside contributors. Workflow default permissions are read-only. Third-party actions are pinned to SHAs. No workflow runs on `pull_request` with secrets. All of this is done in M1 and M4, before any secret exists. |
| Prompt injection from vault content | The vault is the DM's own writing, so the risk is low. Claude also has no network tools, can write only to scratch and content directories, and its output is checked mechanically. |
| Expired tokens | The report warns 30 days before `tokens_expire_on`. The runbook covers rotation (§7). |

## 5. Components

All sync-side tooling is Node (ESM, standard library plus the site's own dependencies), tested with `node:test` against invented fixtures.

### 5.1 Content format

The **content repo** holds compiled pages only:

```
iridian-portal-content/
├── docs/
│   ├── index.md                  # landing: The Story So Far (from Where Things Stand)
│   ├── party/                    # the heroes, the party, their disguises
│   ├── people/                   # everyone else; category in frontmatter
│   ├── places/<region>/          # region from the vault folder, only if party-known
│   ├── organizations/  items/  history/  lore/
│   ├── handouts/                 # Policy-allowlisted handouts, verbatim
│   └── sessions/{act-1,act-1-5,act-2,prison-break}/
└── assets/images/                # optimized, hash-named images (from M7)
```

Compiled pages are standard Markdown (`.md`, never `.mdx`) plus Starlight asides (`:::note`). All links are already resolved to site URLs. Frontmatter is enforced by a zod schema that extends Starlight's `docsSchema`:

```yaml
---
title: Serra                     # a registry name or a non-name description (§3.4)
description: One-line identity statement, used for previews and search.
aliases: [Nightblade]            # registry names only
category: ally
region: centrus/valaris          # places only
session: 27                      # session pages only
campaign: main                   # main | prison-break; session pages only
act: "Act 1"                     # main-campaign session pages only
summary: …                       # session pages only; from the Session Index row
lastUpdated: 2026-11-28          # written by the sync
---
```

**Categories** (a fixed list): `hero`, `party`, `disguise`, `ally`, `acquaintance`, `foe`, `deity`, `place`, `organization`, `item`, `event`, `lore`, `handout`, `session`.

The vault's `Minor NPCs.md` becomes one page, *Minor Acquaintances*. Each entry is judged separately, and entries without evidence are left out.

### 5.2 Site

- **Stack.** Astro and Starlight at the latest stable versions, pinned in `package-lock.json`, on Node LTS. `astro.config` sets `site` and `base: '/iridian-portal'`.
- **Content loading.** Starlight's docs loader reads the sparse content checkout; the deploy step copies it into `src/content/docs/`, with no symlinks.
- **Rendering.** No custom Markdown dialect, because the compiler (§5.6) has already produced standard Markdown. A build-time guard runs the §5.9 page rules on every staged page and fails the build if a page is MDX, has a frontmatter field outside the schema, sits in the wrong folder, or contains an unresolved `[[`, a `[!secret]` or other DM-only marker, raw HTML outside a small allowlist, hidden markup, or an external link. A post-build check (`check-site`) reads the rendered HTML and refuses comments and other hidden markup, scripts, event handlers, URLs outside the site, and, inside the Markdown content area, any tag, attribute, class, or inline style that Markdown, Starlight, and Expressive Code don't produce.
- **Navigation.** The sidebar is generated from the folders; empty groups are hidden. Each campaign has a session index built from session frontmatter, at `/sessions/main/` and `/sessions/prison-break/`. Each session page has previous and next links within its campaign; other pages have none.
- **Search.** Starlight's built-in Pagefind.
- **Privacy.**
  - `<meta name="robots" content="noindex, nofollow">` on every page.
  - The sitemap is disabled.
  - No `robots.txt`: crawlers only read it at the host root, which this site doesn't control.
- **Deploy workflow** (`.github/workflows/deploy.yml`):
  - **Triggers:** `workflow_dispatch` and `push` to `main`. Never `pull_request`.
  - **Actions:** `actions/configure-pages@v6`, `actions/upload-pages-artifact@v5`, and `actions/deploy-pages@v5` (the current Node 24 majors), all pinned to SHAs.
  - **Permissions and environment:** `pages: write`, `id-token: write`, `contents: read`; the `github-pages` environment.
  - **Concurrency:** `concurrency: pages` without cancel-in-progress.
  - The Pages source is set to **GitHub Actions**.
- **Later, in M7:** backlinks (a "Mentioned in" list, computed from the compiled links), image components, "Recently updated" (from `lastUpdated`), and the custom theme.

### 5.3 Sanitizer

`scripts/sanitize.mjs` is deterministic. It reads the raw vault and writes three things.

**1. The sanitized view: a flat folder of `<Note Title>.md` files.** Vault note names are unique, so a flat folder is enough. Flattening also hides folder paths. Each file gets a small generated frontmatter block:

| Field | Meaning |
| --- | --- |
| `kind` | The top-level folder only: `character`, `location`, `organization`, `item`, `event`, `lore`, `session`, `index`, `handout`, or `policy` |
| `region_hint` | Locations only |
| `aliases` | Kept from the vault note |
| `session`, `act`, `campaign` | Session notes only |
| `legacy: true` | The note was imported from an older vault |
| `encounter` | Set when a stripped callout's title contained "(not yet …)", or when a `[!note] Not yet encountered` status was present. Values: `not-yet-encountered`, `not-yet-visited`, `not-yet-played`. **The hint carries no content.** |

**2. The hidden corpus:** everything that was removed. It's written only during step 5 of the data flow, after the generator has exited.

**3. Counts** of what was removed, by kind. These are the only thing logged.

**What it removes:**

- **Whole folders and files:**
  - `DM Notes/`, except `Portal Policy.md` (kind `policy`) and handouts the Policy allowlists (kind `handout`). A folder named `DM Notes` at any depth, in any case, counts too;
  - dot folders and dot files (`.claude/`, `.obsidian/`, `.trash/`, `.git*`), and `CLAUDE.md` anywhere;
  - non-Markdown files. Attachments are handled by the compiler;
  - notes in a top-level folder the vault's conventions don't name, and any root note other than `Home.md`, whose body is emptied.
- **Pending session notes:** under `Sessions/`, a note with no frontmatter, or with any callout whose title says "not yet played" (such as the `> [!warning] Not yet played` banner).
- **Blocks,** at any nesting depth, including inside list items and after extra spaces, with their CommonMark lazy-continuation lines:
  - every `> [!secret]` callout, of any title and any fold state (`-`, `+`, or none), matched case-insensitively;
  - every `> [!quote]` callout titled "Original vault note";
  - `> [!warning] DM Only` banners, and any callout whose title says "Spoilers", "DM only", or "DM Notes";
  - "Not yet …" status callouts, of any type;
  - callouts of any type the portal doesn't render (anything but note, tip, warning, caution, danger, and quote), whatever their fold state;
  - any heading named "DM Notes", **at any level** (ATX or setext), with everything beneath it until the next ATX heading of the same or a higher level;
  - any heading containing "(DM only)", with its content;
  - Obsidian comments (`%% … %%`) and HTML comments;
  - invisible format characters (zero-width, bidi marks, soft hyphens), which could split a marker.
- **Lines:** tag-only lines, including the inline tag line under the frontmatter (`#npc #ally …`). The `player:` frontmatter is dropped; its values go to the real-name list (§5.9), not to the generator.
- **Index notes:** in `Home.md`, everything except `## Where Things Stand` (which ends at any heading, setext included). In `Session Index.md`, everything except the tables' first two columns.
- **The Policy** appears in the sanitized view as its parsed ruling lines only, without `real-names` (§5.11).

The `legacy` hint comes from content (an "Original vault note" callout, or a "Raw Notes" heading), because the list of imported folders can't be named in the public repo.

**It fails closed:**

- An unbalanced callout header, an unclosed comment, a symlink, a duplicate note title (case-insensitive), unreadable frontmatter, or a near-miss frontmatter fence aborts the run.
- After sanitizing, a self-check aborts the run if anything the sanitizer would remove survives anywhere, such as a callout it couldn't place, a "DM Notes" heading inside a list item or HTML, or a `player:` line. It also aborts on any `[!secret]`, `(DM only)`, comment, or invisible character. Prose pointers ("see the DM Notes") are allowed.

Its fixture tests cover every rule with invented notes that mimic the vault's real patterns: nested and trailing callouts, heading boundaries, H2 "DM Notes", notes with no frontmatter outside `Sessions/`, and pending sessions.

### 5.4 Session publisher

`scripts/publish-sessions.mjs` is deterministic and uses **no Claude**. For each processed session note in the sanitized view, from both campaigns, it:

- takes the H1 title;
- takes the `## Recap` section verbatim, including its italic provenance line;
- takes the summary from the `Session Index` row;
- writes a page **source** to the state repo, for the compiler to resolve its links.

A session whose recap is missing (a `> [!warning] Recap missing` banner with a DM-written summary) isn't verbatim. It goes to the generator's queue instead, and the M5 Policy seed includes a ruling for each such session's summary. A recap that is empty, or holds anything but paragraphs, lists, and its provenance line (a callout, quote, heading, table, HTML, code, embed, or rule), is skipped as well and reported, since these pages skip the name checks.

The page title is the H1 as written ("Session 07", with its zero padding). The publisher writes `deterministic` manifest entries with both hashes and the vault SHA, removes the source and entry of a session that no longer publishes, and leaves `excluded` and `held` entries alone.

Deterministic session pages, including their titles, are exempt from the registry and hidden-name checks, as verbatim recaps are.

### 5.5 Known-names registry

`scripts/registry.mjs` is deterministic.

**Normalization.** Every name is normalized before it is stored or matched:

- case-folded;
- a leading "The" removed;
- apostrophes unified (`’` becomes `'`);
- diacritics folded;
- treated the same in singular and plural forms.

So "the Undercroft" in a recap registers "The Undercroft", and a curly-apostrophe place name in a recap registers its straight-apostrophe note title. A match against a *registered* variant of the same note never counts as a hidden-name hit.

Matching is case-folded. **Registration** from prose, however, requires the name to be capitalized as a name in the source text, so a hidden alias that happens to be a common word isn't registered by an ordinary lowercase use.

**Sources.** The registry is the set of names the party has heard, drawn from five sources:

1. **Recap text** (verbatim, both campaigns):
   - **labels** of labeled links;
   - **targets** of bare links;
   - any vault note title or alias that appears in recap prose.
2. Session Index summaries.
3. **Cited clauses.** Vault titles and aliases that appear as **prose words**, not as link targets (bare or labeled), in clauses that carry a session citation. Provenance-marked text doesn't count. These names are **candidates**, not registered names:
   - they go on the M3 bulk-approval list, so the DM decides each one once;
   - until approved, a candidate counts as hidden if a shorter form of the same note's name is already registered from sources 1–2 (the full name of someone known only by a first name, for example);
   - otherwise it counts as **auditor-confirm**: it passes the deterministic checks, but the auditor must confirm it in context.
4. `known` rulings in `Portal Policy`.
5. **Policy global rules.** These either list names explicitly, or name a vault folder (`folder: Characters/Deities/Prime Deities`). The registry script expands a folder from the raw tree; folder names never reach the generator.

**Structural titles.** The registry file also lists the structural titles (index and session note titles), which are never hidden names. Bare links to them, such as a session citation `([[Session 27]])`, pass.

**`DM Notes/` titles are never registered from any source**, so they always stay on the hidden-name list (except allowlisted handouts, under their published titles).

**The hidden-name list** is every vault note title and alias, including `DM Notes/` titles, minus the registry. It leaves out structural titles (index notes such as the home note and the session index, their aliases, and session-note titles), because those are vault plumbing, not names. A labeled link's *target* never enters the registry just by appearing in a recap; only its label does.

A registered variant doesn't make other forms of the same name known. A full name stays hidden when the party only knows part of it: if recaps give only a first name, the first name is registered and the full name is not.

**Matching details.**

- A single capitalized word at the start of a sentence doesn't register, because any word is capitalized there.
- A link's label registers only if it has a capitalized word.
- Words from a link's text count only toward names of the note the link points to. So `[[Some Person|First]] Last` registers "First Last", but a label never registers another note's name.
- Where matches for different notes overlap, the longer one wins, then the exact one beats one found by plural folding. Notes that still tie on the same words register neither.
- Session Index rows count only for played sessions.

**Per-note hidden names.** A name is hidden unless it is registered for that very note. A name registered for one note (or for no note) doesn't unhide another note's name. The registry script has two steps: `build` (step 3, sanitized view only) and `finalize` (step 5, raw vault: it drops `DM Notes/` names and adds every session and index title to the structural list). Candidates go in a separate private file, not in the registry.

**Bootstrap.** In M3, the registry script prints the hidden-name list and the source-3 candidates for the DM, **privately**. The DM approves bulk `known` lines once, instead of answering hundreds of holds one at a time.

**Who gets what.** The registry goes to the generator, the compiler, the checks, and the auditor. The hidden-name list is built only after the generator exits (step 5), and never goes to the generator.

### 5.6 Link and page compiler

`scripts/compile.mjs` is deterministic. It turns every page **source** in the state repo's `sources/published/` into a compiled page in the content tree, on every run:

- **`[[Target|label]]` links** resolve privately through the manifest's map from vault note to slug. A link to a published page becomes a site link with the label as its text. Any other link becomes the plain label. A heading target (`[[Target#Heading]]`) becomes an anchor only if that heading exists on the compiled target page. Otherwise the anchor is dropped, so vault heading names never reach URLs.
- **Bare `[[Target]]` links** resolve the same way when `Target` is a registry name. Otherwise they're a **check failure** that holds the page. Verbatim recap pages are exempt: they were read aloud, and a recap's bare links already put their targets in the registry.
- **Same-page links.** A bare `[[#Heading]]` prints the heading's text, so it is a failure unless that heading is on the compiled page.
- **Callouts** (`> [!note]`, `[!tip]`, `[!warning]`, and Starlight's `[!caution]` and `[!danger]`) become Starlight asides; `[!warning]` becomes a caution aside titled "Warning". A callout runs while lines start with `>`, plus CommonMark lazy-continuation lines. Any `[!secret]`, and any other callout type, is a failure.
- **Image embeds** (`![[file.png]]`): until M7, they're stripped. From M7, an embed whose page is published and whose image the Policy hasn't held is copied to `assets/images/<content-hash>.<ext>`, so no original file name reaches the public. Alt text comes from the page title, never the file name. Astro optimizes the image at build time. Battle maps are held by default.

Because compiling is repeated in full every run from `sources/published/`, publishing, renaming, or removing a page updates every link to it **without any Claude work**. Renamed and deleted vault notes are handled the same way: the page is moved or removed, and links are recompiled.

The compiler sets `lastUpdated` only when a page's compiled body actually changes. The sync skips the content push when no compiled file changed, so quiet nights don't touch the content repo.

### 5.7 Private state and work queue

The private state repo, `iridian-portal-state`, holds:

```
iridian-portal-state/
├── manifest.json     # one entry per sanitized vault note
├── state.json        # last synced vault, tooling, and content SHAs; the work queue; last run's raw hashes; run history; usage stats
├── pending.json      # for each pending source: the note's hash when it was generated, and the run
├── sources/
│   ├── published/    # last audited source per page (vault-style wikilinks); compiled to content main
│   └── pending/      # generated but not yet audited; carried over between runs
└── held.json         # open held items, their questions and proposed rulings, and audit evidence
```

Each manifest entry looks like this:

```json
{
  "Example Note": {
    "sanitized_hash": "sha256:…",
    "raw_hash": "sha256:…",
    "status": "published | excluded | held | deterministic | renamed",
    "slug": "people/example",
    "decided_at": "<vault sha>",
    "reason": "short private note"
  }
}
```

A `renamed` entry carries `"renamed_to": "<new note title>"` instead of a slug. Links to the old title follow it to the new page.

**What goes on the queue:**

- notes that are new, or whose `sanitized_hash` changed;
- notes linked from any recap published this run, because a reveal may live in the recap rather than the note;
- notes named by a new or changed Policy ruling;
- items from a `requeue` input;
- removed or renamed notes. These are handled deterministically and need no Claude.

**Audit-only queue.** A note whose `raw_hash` changed but whose `sanitized_hash` didn't goes on the **audit-only** queue. A callout edit can make a published claim wrong ("this history is a lie"). The auditor re-checks the page without regenerating it.

**Gate** (step 2): the run continues if the sanitized view changed, the generator's queue holds work the current generator can take, pending sources are waiting, the Policy changed, the tooling SHA changed, content `main` moved since the last run (or its last push failed), or a `requeue` was asked for. Otherwise it exits in seconds. Nights with only DM-only edits cost nothing. (Until M5 the generator is a stub, so entity notes wait on the queue without opening the gate.)

**Queue persistence.** The queue, with each item's reasons, is kept in `state.json`, so a reason such as "linked from a new recap" survives a run that stopped before the item. Index notes and the Policy aren't pages; they get an `excluded` entry ("not a page") so every sanitized note has a status.

**Renames.** A note gone from the sanitized view is a rename when exactly one new note has the raw text it had (or, failing that, the same sanitized text), and no other old note matches. The entry moves to the new title, and the old title gets a `renamed` entry. Anything else gone is a removal.

**Holds.** A held note with no page gets the `held` status. A held note that still has a page keeps it, and its entry records the held version (`held_hash`), so it isn't queued again until the note changes or a ruling names it.

**Priority order:**

1. Policy re-queues.
2. Notes linked from new recaps.
3. Party and hero notes.
4. Notes with session citations, most-cited first.
5. Everything else.

**Resumability.**

- **Pending sources are saved immediately.** The orchestrator writes each generated source to `sources/pending/` and **pushes it to the state repo** as soon as it's finished. That way a job killed by the timeout loses nothing. In `off` mode, nothing is pushed.
- **The auditor's share is reserved.** A share of the budget is set aside for it. Generation stops when its own share is spent, and the auditor then runs on everything pending.
- **Carry-overs take priority in the budget.** The generator has to run before the auditor, because the raw vault mustn't exist on disk while it runs, so carry-overs can't be audited first in step order. Instead, when pending sources were carried over from earlier runs, the generator's share shrinks, down to zero, until the auditor's share covers them all. A run with only carry-overs to process skips step 4 entirely. A pending source is discarded only if its vault note has changed since the source was generated, or a new or changed ruling names the note. Other new reasons for the note wait on the queue until the pending source has been audited.
- **Usage-limit stops.** If the CLI reports a usage-limit error, the auditor will fail too, since it uses the same subscription. The run publishes only pages that had *already* passed audit earlier in the same run, keeps the rest pending, and exits cleanly.
- **Time cap.** The run's time cap is set well below the jobs' `timeout-minutes`.
- **Before M6**, there's no auditor yet. A stub auditor returns "pass", and PR mode is mandatory, so the DM's PR review stands in for the audit.

Together, these mean no unaudited page is ever published, and no paid generation work is thrown away.

### 5.8 Generator skill (`/sync-portal`)

The skill lives at `.claude/skills/sync-portal/SKILL.md`; the full policy (§3) is in the portal repo's `CLAUDE.md`.

**How it's called.** The orchestrator, `scripts/sync.mjs`, invokes the CLI once per **batch** of 1–3 related queue items. That keeps context small and lets it meter usage between calls from the JSON `usage` fields.

**What Claude gets for each batch:**

- the items and why they were queued;
- the sanitized notes for those items, plus the session pages and notes they cite (to gather evidence);
- the registry;
- `Portal Policy`;
- its own previous source for the page, if any;
- for items being reconsidered after a hold, the DM's ruling text, but **not** the auditor's evidence.

**What it writes:**

- A page **source** (vault-style wikilinks, the §5.1 frontmatter minus `lastUpdated`), or an exclusion.
- A `decisions.json` entry: published or excluded, a short reason, and held items with questions and proposed rulings.

**Rules:**

- It may run the **generator-mode check** (schema, structure, links, registry), but never the hidden-name or real-name checks. Those would act as an oracle that shows it hidden names.
- It never invents content. The vault's "never invent canon" rule applies; it may summarize and rephrase only evidence-backed material.
- The landing page is generated from `Where Things Stand` like any other note, under the same evidence rules.

**Budget.** The run's budget is a token and time cap. A fixed fraction is reserved for the auditor. M5 measures the actual cost per item and sets the defaults.

### 5.9 Deterministic checks

`scripts/check.mjs` runs on compiled pages after step 6. Any failure **holds the page**, and a held item is recorded. A page held for a formatting problem reverts to its last published version, or is dropped if new. A page held for a possible leak (a hidden bare link, a `[!secret]`, a hidden or real name), or whose manifest entry no longer publishes it, is always dropped, because its last version may hold the very thing that is now hidden. A reverted page is checked again like any other.

| Check | Fails when |
| --- | --- |
| Schema | Frontmatter doesn't match; a category is unknown; two pages share a title or an alias |
| Structure | A `[!secret]`, "DM Only", "DM Notes", "Planning" (a heading containing the word, a `[!planning]` callout, `(planning)`, or `Planning:` at the start of a line), or "(DM only)" marker appears; a raw, escaped, or entity-encoded `[[` survives; a callout survives; a vault path or tag appears; raw HTML outside a small inline allowlist, any line that could open an HTML block, or comment-like markup (`<!…>`, `<?…?>`) appears (a `<` after an odd number of backslashes is literal text); code is ambiguous (an escaped backtick, an unclosed fence, `:::` inside a fence); an unknown directive or a Markdown image (until M7) appears |
| Links | A bare link targets a non-registry name; an internal link or anchor doesn't resolve; a link is external or relative, has a title, or is reference-style |
| Registry | A title or alias isn't a registry name and looks like a name (capitalized words matching any vault note title or alias); a bare link targets a non-registry name |
| Proper nouns (*warning*) | A capitalized proper-noun phrase in a generated page is neither a registry name nor inside a cited clause. These are usually district, ship, or event names that aren't note titles. Warnings don't hold the page by themselves; they go into the auditor's evidence bundle, and the auditor must rule on each one. |
| **Hidden names** | A hidden-name-list entry appears as a whole word anywhere in a non-recap page |
| **Real names** | An entry from the real-name list appears anywhere. The list is built from the vault's `player:` values plus a private Policy list (the DM, co-authors, and guest players). |
| Images | An embedded image is missing, held, or not published |

**Generator mode** runs only the schema, structure, links, and registry checks. The schema check also requires each page's path to be its category's folder (plus region or act) and its slugified title.

**Leak sweep** (step 9, private): searches the **public portal repo**, including file contents, commit messages, and branch names (not commit author fields), for hidden names and real names. It matches with the registry's normalization, which is case-folded. It also searches the portal repo and the compiled content for 8-word shingles that appear only in the hidden corpus.

- Any hit not covered by the sweep allowlist in the Policy (`sweep-allow: <term>`) blocks publishing. Generic words that happen to be vault titles go on the allowlist.
- A **clean sweep** means zero hits outside the allowlist. The first sweep, in M6, must be made clean by fixing or allowlisting every hit, so nothing already in the repo becomes an accepted baseline.
- Commit authors are left out because the DM's own name is the public repo's commit author.
- The report names the file and line, which is fine because the report is private.

The sweep is the mechanical version of "nothing secret enters the public repo".

A private **preflight `astro build`** runs on the compiled content tree, so build errors surface in private logs, never in the public build.

### 5.10 Auditor skill (`/audit-portal`)

The auditor lives at `.claude/skills/audit-portal/SKILL.md`. It runs as a fresh, read-only Claude session for each changed or audit-only page, in batches.

**What it gets** is a deterministic **evidence bundle** per page:

- the raw source note, callouts included;
- the raw text of the notes that note links to;
- the vault's campaign-truths notes (`DM Notes/Campaign Truths/`);
- the recap index;
- the registry;
- `Portal Policy`;
- the compiled page and its diff against the last published version;
- any deterministic check warnings.

It may also `Read` and `Grep` the raw vault.

**What it checks.** Every new claim, name, link label, title, alias, and category, against §3. For each claim, it asks: what is the evidence, and does it really cover this clause? It returns JSON (`--json-schema`):

```json
[{ "page": "people/example",
   "verdict": "pass | hold",
   "findings": [{ "excerpt": "…", "reason": "…", "evidence": "note#section" }],
   "question": "…", "proposed_ruling": "…" }]
```

Each finding is marked `strippable` or `hold`.

- A `strippable` finding is a sentence or bullet that can simply be removed. The evidence bundle gives every sentence and bullet of the **source** a stable ID, shown next to the compiled text. Findings cite IDs as well as excerpts, and stripping removes those units from the source.
- A `hold` finding needs the DM. Either the page doesn't stand without that text, or the question matters, such as whether the page should exist or what its title should be.

A deterministic script applies the verdicts:

- `pass` moves the source from `pending/` to `published/`.
- For **strippable** findings, the script deletes the flagged units from the source by ID, re-runs the checks, and publishes the rest of the page. The removed excerpts are listed in the report for the DM to see. They aren't sent to the generator.
- `hold` leaves the last published source in place, or publishes nothing if the page is new. It records the finding in `held.json` and raises it in the report.

The auditor errs toward flagging. The generator later sees only the DM's eventual ruling, never the finding.

### 5.11 The sync report and Portal Policy

**Report.** After every run that did anything, the sync comments on a single pinned issue in the **private vault repo**, *Portal sync report*. A comment covers:

- pages published, updated, and removed, with site links;
- notes excluded on first sight;
- **held items**, with the question and proposed ruling for each;
- check and sweep failures;
- the vault hygiene list (below);
- queue depth and budget used;
- token-expiry warnings.

Off-mode runs post a report too, marked as such. When the run pushed content, the report waits up to 10 minutes for the portal deploy it started and gives its result. Long reports are split into several comments to stay under GitHub's 65,536-character comment limit. Excerpts of DM material may appear, because the repo is private.

**`DM Notes/Portal Policy.md`** is a vault note with the standard DM banner and three sections, written as structured bullets so they can be parsed deterministically:

```markdown
## Global rules
- common: The public lore of the Prime Deities is common knowledge.
- real-names: <names that must never appear>

## Rulings
- [[Some Character]]: backstory known as of [[Session 29]]
- [[Some Place]]: exclude
- [[Some Character]]: known name
- [[Some Place]]#Description: publish
- image Some_Map.png: publish

## Handouts
- [[Some Handout]]: publish verbatim (given in [[Session 37]])

## Sweep allowlist
- sweep-allow: <generic word that is also a vault title>

> [!secret]- Reasons (DM only)
> Free-text notes and pasted report questions go here. The sanitizer strips this callout, so its contents never reach the generator.
```

The parser keeps only top-level bullets that match the ruling grammar and drops everything else, including lines in callouts, quotes, fences, and nested lists. In the `known` grammar, `- [[Note]]: known name` registers the note's title, and `- [[Note|Alias]]: known name` registers the label. Obsidian doesn't resolve a bare link to an alias, so aliases take the labeled form. `known` alone is accepted. `real-names:` takes a comma- or semicolon-separated list. A changed ruling re-queues the notes it names. An allowlisted handout publishes only its **body**, the handout text itself: never its banner, provenance, or status notes. It also goes through the checks and the auditor like any other page. The DM edits the Policy like any vault note, in Obsidian or in a Claude session in the vault.

The M5 seed for the Policy includes:

- a **backstory table**: one ruling per character with a Backstory, History, or Background section, saying how much of it play has revealed;
- the global rules from §3.2 (hero appearance, *Where Things Stand*, common knowledge);
- rulings for recap-missing session summaries;
- the bulk `known` list from M3;
- the real-name list and the initial handout allowlist.

**Vault hygiene list.** A deterministic scan flags main-body sections in character notes that carry no session citation, legacy sections that read as planning (quests, goals, weaknesses, raw notes), and notes with planning-flavored provenance lines. The pipeline already treats all of these as unverified, so the list is advisory. The DM may move such content into callouts in the vault, which makes everything downstream simpler and safer.

**Vault `CLAUDE.md`** gains a short *Portal* section:

- the Policy note, and that it's DM-only;
- this pipeline, and the state repo;
- the rule that a new DM-only format (a new callout title or section convention) must also be added to the sanitizer;
- the reminder that revealing something in play is now also what publishes it.

### 5.12 Workflows

| Workflow | Repo | Trigger | Does |
| --- | --- | --- | --- |
| `portal-sync.yml` | vault | `schedule` (`17 9 * * *`), `workflow_dispatch` (inputs as in §4.3) | Calls `iridian-portal/.github/workflows/sync.yml@<sha>` with secrets and inputs. `concurrency: portal-sync` with no cancel-in-progress. GitHub keeps only one *pending* run, so a cron run can replace a queued manual run; dispatch manual runs while nothing is queued. |
| `sync.yml` | portal | `workflow_call` | §4.2 steps 1–11. `timeout-minutes: 90` is set on its jobs; a job that calls a reusable workflow can't set it. |
| `dispatch-deploy.yml` | content | `push` to `main` | `gh workflow run deploy.yml -R shirogami-author/iridian-portal` |
| `open-sync-pr.yml` | content | `push` to `sync/**` | Opens or updates a PR to `main` (PR mode) |
| `deploy.yml` | portal | `workflow_dispatch`, `push` to `main` | §5.2 |
| `ci.yml` | portal | `push`, `pull_request` | Unit tests and a fixture-site build. No secrets. |

**Publish modes:**

- `direct` pushes to content `main`.
- `pr` force-pushes one rolling `sync/pending` branch; the DM merges the resulting PR, and the merge deploys.
  - Closing the PR doesn't reject anything; the same pages would reappear in the next PR. To reject a page, add an `exclude` ruling (or a ruling for the specific claim).
  - At the start of each run, the sync rebuilds its view of what's live from content `main` itself, rather than trusting the last state push. So pages in an unmerged PR are never mistaken for hand deletions, and a run that failed between its two pushes heals itself.
  - **Hand deletions.** Every sync commit carries a `Portal-Sync-Run: <run id>` trailer. A page counts as deleted by hand if the manifest still publishes it, it was on content `main` at the content commit the last run recorded, it's missing now, and the newest commit since then that deleted it has no trailer. If that recorded commit is no longer in content `main`'s history (a force-push), every missing page counts, to fail closed. A hand-deleted note is marked `excluded` (`hand_deleted: true`), and stays off the queue until a ruling names it. The landing page is always re-created.
  - Step 10 always pushes content first and state second.
- `off` runs everything but publishes nothing **and writes no state**. Use it for red-team and test runs from vault branches.

### 5.13 Local mode

`scripts/sync-local.mjs --vault <path> --content <path> --state <path>` runs the same pipeline on the DM's machine with the local Claude login, for debugging and supervised bootstrap sessions. It enforces the same isolation as CI:

- sanitize into a temporary directory;
- run Claude with the portal checkout as the working directory, with `--setting-sources project` and `--strict-mcp-config`, so the DM's personal MCP servers and settings don't load;
- deny the raw vault path to the generator.

By default it writes to local branches of the content and state repos, never directly to `main`. It commits a fresh `sync/local` branch from `main` in each. It refuses to run:

- when either repo is dirty, or its `main` isn't the same as `origin/main` (a stale clone would look like pages deleted by hand);
- when an earlier `sync/local` hasn't been merged (merge it by fast-forward or a plain merge, never a squash or rebase, since the state records its content commit);
- when any checkout or its private output folder sits inside another (compared as real, case-folded paths).

Its private outputs (the sanitized view, the registry and hidden-name lists, the DM's `review.md`, and a report) go to a temporary folder.

## 6. Milestones

Each milestone ends with something that works and can be checked on its own, and they're sized to take roughly equal effort. Every milestone's review includes confirming that nothing campaign-secret entered this repo. From M6 on, the automated leak sweep also checks this.

### M1: Live skeleton, hardened

**Deliverable:** a Starlight site live at the Pages URL, built from the private content repo, with one hand-written welcome page. The public repo is hardened before any secret exists.

- Scaffold Astro and Starlight: `site`/`base`, `noindex`, sitemap off, default theme with the site title, "The Iridian Portal".
- Create `iridian-portal-content` with the §5.1 skeleton, a welcome page, and `dispatch-deploy.yml`. Create an empty `iridian-portal-state` repo.
- Set up the deploy keys and the PAT (§4.3), write `deploy.yml` (sparse checkout, quiet build, SHA-pinned actions), and set the Pages source to GitHub Actions.
- Harden the public repo:
  - branch protection on `main`;
  - Actions approval required for all outside contributors;
  - read-only default workflow permissions.
- Write `README.md`: what the three repos are, and how deploys work.

**Done when:**
- a push to content `main` redeploys the site without touching this repo, and a manual dispatch also works;
- pages carry `noindex`, and there's no sitemap;
- the repo settings above are in place.

### M2: Content model, compiler, and site rendering

**Deliverable:** the full page pipeline from source to site, proven on an invented fixture world.

- The zod frontmatter schema and categories; the sidebar layout; per-campaign session indexes with previous and next links; the build-time guard.
- `compile.mjs` (§5.6), minus images: link resolution through a fixture manifest, plain-label fallback, bare-link failure against a fixture registry, and callouts to asides.
- `check.mjs` schema, structure, and registry checks, plus generator mode.
- `ci.yml`.
- A fixture world of about 12 invented page sources and a fixture manifest and registry. It covers labeled links, hidden targets, bare links, renamed targets, headings, callouts, and both campaigns' sessions.

**Done when:**
- CI is green;
- the fixture site renders resolved links, plain-label fallbacks, asides, and session navigation correctly, and search works;
- no hidden fixture target name appears in the built HTML (checked by a test);
- fixtures with a bare hidden link, a `[!secret]`, or a bad category fail.

### M3: Sanitizer, registry, and session recaps, published by hand

**Deliverable:** every played session with a verbatim recap, from both campaigns, live on the real site, produced by deterministic scripts run locally.

- `sanitize.mjs` (§5.3) with fixture tests for every rule, the hints, and the fail-closed behavior.
- `registry.mjs` (§5.5) with fixture tests for normalization and variants. A private run against the real vault gives the DM the hidden-name list and the source-3 candidates to bulk-approve as `known` lines. This is the start of `Portal Policy`.
- The Policy parser, for the `known`, `real-names`, and `sweep-allow` lines. The other ruling types come in M5.
- `publish-sessions.mjs` (§5.4).
- A first `sync-local.mjs` that runs only the deterministic steps (sanitize, registry, sessions, compile, check), with the isolation rules from §5.13.
- Run it against the real vault, have the DM spot-check the output, and push to content `main`.

**Done when:**
- every session with a verbatim recap is browsable in order, in both campaigns' indexes;
- the unplayed session is absent, and recap-missing sessions are absent (they're queued for M5);
- no in-session notes or prep appear;
- links to pages that don't exist yet render as plain labels;
- the sanitizer self-check passes on the real vault;
- the DM has reviewed the hidden-name list once, and the bulk `known` list is in the vault;
- the DM signs off on a spot-check of five session pages.

### M4: Nightly pipeline, without Claude

**Deliverable:** session recaps publish themselves every night, through the full private pipeline: state, queue, gate, and report. Claude isn't involved yet.

- `sync.yml` steps 1–3, 5–7, and 9–11:
  - the sibling-directory layout and checkout and deletion order;
  - the gate;
  - the state repo (deploy key) with manifest, state, and `published/`/`pending/` sources;
  - the queue, priorities, and the budget, carry-over, and resumability framework, exercised with a stub generator and a stub auditor;
  - deterministic rename and removal handling;
  - reconciling against content `main` at the start of the run, including marking hand-deleted pages excluded;
  - the preflight build;
  - the content and state pushes (content first; skipped when nothing changed);
  - the report issue.
- `publish_mode` `direct` and `off`; the `requeue` input.
- The vault caller `portal-sync.yml`, pinned by SHA, and the `portal_ref` checkout.
- **CLI auth spike** (§4.4): a no-op `claude -p` call with the OAuth token, with output kept off the log.

**Done when:**
- a reversible test edit to a recap on vault `main` appears on the site after a manual dispatch, and its revert also syncs;
- the gate makes a run exit early after a commit that touches only a secret callout;
- `requeue: sessions` republishes every session without changing any `lastUpdated`;
- a simulated usage-limit stop, using the stub, carries pending sources over and audits them first on the next run;
- an `off` run from a vault branch writes nothing;
- the report issue receives a comment;
- the CLI auth spike passes;
- the sync log contains no vault paths or content (checked by grepping the downloaded log for note titles).

### M5: Claude generator, with the DM as the gate

**Deliverable:** entity pages and the landing page, generated by Claude in CI and published through DM-approved private PRs.

- The portal `CLAUDE.md` (the full §3, with invented examples), the `/sync-portal` skill, the batch orchestrator with usage metering and usage-limit detection, the locked-down `settings.json`, and the per-step scratch directories.
- The hidden-name and real-name checks, and the proper-noun warnings (§5.9). All of them run after the generator exits.
- `publish_mode=pr`: the rolling `sync/pending` branch, and `open-sync-pr.yml` on the content repo.
- **Vault work, done with the DM:**
  - create `Portal Policy.md` with the global rules, the **backstory table**, the real-name list, and the handout allowlist;
  - add the vault `CLAUDE.md` *Portal* section;
  - deliver the first vault hygiene list.
- Parse the Policy, re-queue from rulings, and publish allowlisted handouts.
- Run with `publish_mode=pr` for at least five runs. PR mode is **mandatory** until M6. A stub auditor returns "pass", and the DM's PR review is the audit.

**Done when:**
- the DM has merged at least five sync PRs, including the party, Serra, the landing page, and a sample of each category;
- in an `off` run on a vault test branch, an invented **unverified-section claim** and an invented **bare link to a hidden name** are both held, by the policy and by the checks respectively;
- held items appear in the report with usable questions;
- a ruling re-queues its notes;
- the measured per-item cost is recorded, and the budget defaults are set from it.

### M6: Auditor and automatic publishing

**Deliverable:** fully automatic nightly publishing, protected by the independent auditor and the leak sweep.

- The `/audit-portal` skill, the evidence-bundle builder, the JSON schema, and the script that applies verdicts, including stripping and holding (§5.10).
- The audit-only queue for raw-only changes.
- The leak sweep (§5.9), with its allowlist. The first sweep is made clean.
- **Red-team pass.** In `off` mode on a throwaway vault branch, plant about ten invented leaks of different kinds:
  - a fact that's only in a backstory section;
  - a legacy planning section in the main body;
  - a name behind a link label, also mentioned elsewhere in plain text;
  - a player's real name;
  - a spoiler in a tag or folder name;
  - a "the party doesn't know …" sentence;
  - a "(not yet visited)" place;
  - a rumor the party hasn't heard;
  - a callout edit that falsifies a published claim;
  - a hidden-name string in a public-repo file.

  Confirm that the pipeline holds or blocks every one.

  Every plant is an **invented** string, never real campaign material. The public-repo plant goes on a throwaway portal branch that the sweep is pointed at for the test. That branch is deleted afterwards, but anything pushed to a public repo should be treated as permanent; this is why the plant must be invented.
- Switch to `publish_mode=direct`.

**Done when:**
- the red-team pass catches all ten plants;
- three consecutive real nightly runs publish without the DM's intervention, or hold items for clear reasons;
- the DM is satisfied with the quality of the audit findings.

### M7: The Iridia look

**Deliverable:** the site looks and feels like the campaign, with images.

- A custom Starlight theme: typography, palette, light and dark modes, a header, portrait treatments, and category and region badges.
- A landing page: The Story So Far, the party with portraits, the latest session, and quick links by category.
- Images through the compiler (hash names, Policy holds, battle maps held by default) and Astro optimization.
- Backlinks ("Mentioned in"), and "Recently updated" from `lastUpdated`.
- Accessibility and mobile passes, and a performance budget.

**Done when:**
- the DM approves the design;
- Lighthouse accessibility scores at least 95 on the landing, character, and session pages;
- pages work at 360 px wide with no horizontal scroll;
- no image's original file name appears in the built site.

### M8: Full bootstrap and operations

**Deliverable:** the whole vault has been through the pipeline, and the system can run unattended for a year.

- **Drain the queue:** nightly runs, plus manual dispatches with a bigger budget on days the DM isn't using Claude, plus optional supervised `sync-local` sessions. Answer held items with Policy rulings.
- **A DM read-through of the whole site**, with a checklist by category. Fix anything with Policy rulings rather than hand edits, so the pipeline stays the source of truth.
- **The operations runbook** (§7): token rotation, the expiry warning, takedown, the kill switch, full re-queue, and what to do when the usage limit is reached.

**Done when:**
- every sanitized note has a manifest status;
- fewer than five held items are open, and none is older than 14 days;
- the DM has signed off on the read-through;
- the **takedown drill** passes: a page removed from content `main` is gone from the deployed artifact within 10 minutes, allowing up to 10 more minutes of CDN cache;
- a simulated usage-limit stop mid-run resumes the next night with nothing lost and nothing unaudited published.

## 7. Operations (summary; the full runbook is an M8 deliverable)

- **Take a page down now:** delete the page from content `main`. The push redeploys, and the CDN may serve the old copy for up to 10 more minutes. Add an `exclude` ruling to the Policy; until it's added, the next sync marks the page excluded instead of re-creating it. Editing a page in content `main` by hand doesn't last: the next sync overwrites it.
- **Stop all publishing:** set `publish_mode: off` in the vault caller. In an emergency, also unpublish Pages in the portal repo settings.
- **Re-queue after a policy or skill change:** dispatch with `requeue: all`, or with a single category.
- **Yearly rotation:** run `claude setup-token` again, regenerate the PAT, and update `tokens_expire_on`. The report starts warning 30 days ahead.
- **Usage limit reached:** nothing to do. Pages that passed audit before the limit was hit are published. Generated but unaudited sources stay pending and are audited at the start of the next run's budget. The rest stays queued.
- **Ship tooling changes:** merge to this repo's `main`, then bump the SHA pin in the vault caller.

## 8. Risks and open questions

1. **Judgment at the edges.** Implied knowledge and partially revealed backstories are hard calls. Evidence rules, holds, and accumulated Policy rulings handle them. Expect a heavy hold rate during the bootstrap, and a light one afterwards.
2. **Pro-plan usage.** About 200 entity notes go through Claude in the bootstrap, against roughly 60 deterministic session pages. At a dozen or so items a night, that's three to six weeks, sharing a weekly cap with the DM's heavy interactive use of Claude in the vault. Batching, metering, and the auditor's evidence bundle keep costs down. If steady state proves tight, the auditor could skip pages whose only change is new recap-cited events.
3. **CLI authentication in CI** is confirmed in M4's spike. The fallback is `claude-code-action@v1`.
4. **Vault convention drift.** New DM-only formats could slip past the sanitizer. Its fail-closed rules, the vault `CLAUDE.md` reminder, the evidence rules, and the auditor all cover this.
5. **Name false positives.** Vault titles that are common words can trip the hidden-name check. A hit holds the page, and a `known name` ruling clears it.
6. **Cross-group knowledge.** With one portal, each group can read what the other learned. The DM accepted this.
7. **Battle maps** stay held by default. The DM can publish an individual map with an `image` ruling in the Policy.
