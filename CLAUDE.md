# The Iridian Portal: notes for Claude

The Iridian Portal is the public, player-facing website for The Dueling Fates,
a D&D campaign set in Iridia. This repo holds the Astro + Starlight site, its
deploy workflow, and, as the milestones land, the sync tooling and Claude
skills that turn the DM's private vault into player-safe pages. The tooling is
Node (ESM, standard library plus the site's own dependencies). It's developed
on the DM's Mac and runs in GitHub Actions.

> **This repository is public.** Nothing committed here may contain campaign
> secrets, unrevealed names, real-world names of players, or excerpts of
> DM-only material (SPEC §1, §4.5). That covers code, docs, tests, fixtures,
> commit messages, and branch names. Examples and fixtures use invented
> content.

## The documents

| File | What it is for | Who reads it |
| --- | --- | --- |
| `SPEC.md` | **The design, and the source of truth.** What to build and why: the publication policy, architecture, components, milestones, and operations. Its §2 records the decisions and where they came from. | Whoever builds the portal |
| `STATUS.md` | **The record of the work.** Each milestone gets a row in the table and its own section: what was built, the settings applied outside git, how the exit criteria were checked, and where the build differs from the spec. It also holds the **Proposed spec changes** waiting to go into SPEC.md, and the **Carried forward** notes for later milestones. | Whoever builds the portal, and the DM |
| `README.md` | What the four repos are, how deploys work, secrets, local development, takedown, and the hardening. Its **Status** section gives the current milestone. | Anyone landing on the repo |
| `CLAUDE.md` | This file. From M5 it also carries the full publication policy (SPEC §3), because the sync's Claude sessions load it. | Claude |

## How they're used

- **Read before working:** read `SPEC.md`'s sections for the task, and
  `STATUS.md`'s **Carried forward** notes for the current milestone. Carried
  forward notes can change how the spec should be read.
- **Building differs from the spec?** Don't edit SPEC.md on the spot. Add the
  change to **Proposed spec changes** in `STATUS.md`, with the section number
  and the reason. They're folded into SPEC.md in a batch, usually when a
  milestone closes. When folding them in:
  - add a dated line to SPEC §2 for any change of decision;
  - mark them folded in `STATUS.md`.
- **Findings:** anything the spec didn't anticipate goes in that milestone's
  section of `STATUS.md`. If it affects a later milestone, also add it to
  **Carried forward**, under that milestone.
- **Settings outside git:** repo settings, environments, and secrets applied
  through the GitHub API are recorded in the milestone's section of
  `STATUS.md`. They're nowhere else.
- **Deferred work:** raise out-of-scope ideas with the DM. Don't build them
  into the code or the spec.
- **STATUS.md is a record:** add to earlier milestone sections (with a dated
  **Update**) rather than rewrite them.
- **Keep README current** when a milestone starts or closes, or when the
  deploy, secrets, or hardening change.

## Milestones

1. **Build on `main`.** Milestones (SPEC §6) are built directly on `main`,
   with no milestone branches. Every push to `main` redeploys the site, so
   push only commits that pass the tests and the build.
2. **Review.** Before closing, have the changes reviewed by an independent
   subagent, and record the review rounds in `STATUS.md`.
3. **Exit check.** A milestone is done when its "Done when" criteria pass
   for real, not just locally. Most are checked against GitHub and the live
   site. Record how each was checked in `STATUS.md`.
4. **Close.** Then:
   - re-run the tests and the build;
   - mark the milestone done in `STATUS.md`;
   - fold in the proposed spec changes;
   - update README's **Status** section;
   - commit and push `main`.

Throwaway branches the spec calls for still apply, for example `off`-mode
test runs from vault branches (SPEC §5.12) and the M6 red-team branch
(SPEC §6).

## Commands

```
npm ci
npm test                                     # unit tests (test/unit/)
npm run build:fixture                        # compile the fixture world, stage it, build
npm run check:site && npm run test:site      # privacy check and site tests on dist/
npm run stage -- ../iridian-portal-content   # copy content docs/ into src/content/docs/
npm run build && npm run check:site          # build, then the privacy check on dist/
npm run dev                                  # http://localhost:4321/iridian-portal/
```

`npm run compile` and `npm run check` run `scripts/compile.mjs` and
`scripts/check.mjs`; each prints its flags when run without them.
`npm run sync` is the nightly orchestrator (`scripts/sync.mjs prepare |
generate | finish | spike`, run by `.github/workflows/sync.yml` in the
vault's context), and `npm run sync-local` runs the same phases locally.
Running the sync with `--preflight` stages real pages into the git-ignored
`src/content/docs/` and `dist/`; run `npm run build:fixture` again before
the site tests. The build
runs the content guard first (`src/integrations/content-guard.mjs`); set
`PORTAL_GUARD_VERBOSE=1` to list failing files locally.

Node 26 LTS (`.nvmrc`). The private content repo is cloned next to this one,
at `../iridian-portal-content`.

## Rules

- **Nothing from the vault enters this repo.** No real note titles, names,
  quotes, or paths, even while debugging. Tests against the real vault run
  only in the private sync job, and report counts (SPEC §4.5). Before every
  commit, read the diff and the commit message with that in mind. From M6,
  the leak sweep (SPEC §5.9) checks it mechanically as well.
- **Never commit staged content.** `src/content/docs/`, `dist/`,
  `_content/`, and `_fixture/` are git-ignored. Test fixtures are invented.
- **Shared code:** `src/lib/` (the content model, frontmatter, and page
  rules) is used by both the site and the sync scripts. Keep it free of
  campaign content and of dependencies beyond Astro's own `astro/zod`.
- **Logs are public here.** Workflows and scripts that run in this repo print
  counts and pass/fail lines only, never page names, paths, or content. Report
  file-system errors by error code (see `scripts/stage-content.mjs`).
- **Workflows:**
  - pin every action to a full commit SHA, with the tag in a comment (the
    repo setting requires it);
  - never run a workflow that has secrets on `pull_request`;
  - give each job only the permissions it needs;
  - keep jobs that hold content keys `main`-only, through an environment.
- **Credentials belong to the DM.** Claude can't create keys, tokens, or
  secrets. Give the DM exact, copy-pasteable commands, then verify the result
  (`gh secret list`, `gh repo deploy-key list`).
- **Dependencies:** Node's standard library and the site's own packages
  (Astro, Starlight, sharp). Pin exact versions in `package.json`.
- **The vault is read-only.** The pipeline writes to the vault repo only by
  posting a report issue (SPEC §1). Its bookkeeping goes in the state repo.
- Write docs as the existing ones are written: plain language, short
  sentences, and section references like `SPEC §5.6`.

## Publication policy

Added in M5: the full SPEC §3, restated with invented examples, for the
generator and auditor skills. Until then, SPEC §3 is the policy.
