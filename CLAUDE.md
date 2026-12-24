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
| `docs/specs/` | **Feature specs**: small, self-contained specs for features outside the milestones, each buildable on its own at any time. Its `README.md` lists them with their status. A spec is a proposal until it's built and folded into SPEC.md. | Whoever builds that feature |
| `README.md` | What the four repos are, how deploys work, secrets, local development, takedown, and the hardening. Its **Status** section gives the current milestone. | Anyone landing on the repo |
| `CLAUDE.md` | This file. It also carries the full publication policy (SPEC §3), because every Claude session that writes pages reads it: the CI sync's generator, and the vault's `/portal-page`. | Claude |

## How they're used

- **Read before working:** read `SPEC.md`'s sections for the task, and
  `STATUS.md`'s **Carried forward** notes for the current milestone. Carried
  forward notes can change how the spec should be read.
- **Building a feature spec?** Read the spec in `docs/specs/`, the SPEC
  sections it cites, and the **Carried forward** notes. Its **When it
  lands** section says what to record and fold in afterwards.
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
test runs from vault branches (SPEC §5.12) and, when M6 returns, its
red-team branch (SPEC §6).

## Commands

```
npm ci
npm test                                     # unit tests (test/unit/)
npm run build:fixture                        # compile the fixture world, stage it, build
npm run check:site && npm run seal           # privacy check on dist/, then seal the sealed records
npm run check:site -- --sealed               # the same check on what's deployed: nothing sealed is readable
npm run test:site                            # site tests, on the sealed build
npm run stage -- ../iridian-portal-content   # copy content docs/ and assets/ into src/content/
npm run build && npm run check:site          # build, then the privacy check on dist/ (then seal, as above)
npm run dev                                  # http://localhost:4321/iridian-portal/
```

`npm run compile` and `npm run check` run `scripts/compile.mjs` and
`scripts/check.mjs`; each prints its flags when run without them.
`npm run sync` is the CI sync's orchestrator (`scripts/sync.mjs prepare |
generate | finish | spike`, run by `.github/workflows/sync.yml` in the
vault's context), and `npm run sync-local` runs the same phases locally
(with Claude as the generator; `--generator stub` runs without it). The
generator is `scripts/lib/generator.mjs` plus the `/sync-portal` skill; its
only permitted command is `node scripts/generator-check.mjs`, and its
settings are `.claude/sync-settings.json` (not `.claude/settings.json`, so
they don't lock down development sessions in this repo). Tests run the
generator against a fake CLI (`test/fake-claude.mjs`), never real Claude.
Running the sync with `--preflight` stages real pages into the git-ignored
`src/content/docs/` and `dist/`; run `npm run build:fixture` and
`npm run seal` again before the site tests. The build
runs the content guard first (`src/integrations/content-guard.mjs`); set
`PORTAL_GUARD_VERBOSE=1` to list failing files locally.

Node 26 LTS (`.nvmrc`). The private content repo is cloned next to this one,
at `../iridian-portal-content`.

## Rules

- **Nothing from the vault enters this repo.** No real note titles, names,
  quotes, or paths, even while debugging. Tests against the real vault run
  only in the private sync job, and report counts (SPEC §4.5). Before every
  commit, read the diff and the commit message with that in mind. The leak
  sweep (SPEC §5.9) would check it mechanically, but it's deferred with M6.
- **The vault's `/portal-page` helper imports modules from this repo**
  (SPEC §5.14 lists them) and runs `sync-local --no-git`. This repo's tests
  can't cover it, so treat those exports and flags as an interface: check a
  change against the helper before pushing it, or tell the DM what to
  change there.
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

SPEC §3, restated for every Claude session that writes pages: the vault's
interactive `/portal-page` sessions (and, once it lands, `/ingest-session`'s
publishing step), the CI sync's `/sync-portal` generator, and, once M6 returns, the
`/audit-portal` auditor. If you're running as one of them, this section is
your policy and the sections above are background. Every example is
invented: Wren Ashdown, the Lantern Company, Harrowgate, and the rest exist
only in this repo's test fixtures.

### Why "main body" isn't enough

The vault keeps DM-only material in `> [!secret]` callouts, "DM Notes"
sections, and the `DM Notes/` folder, and the sanitizer removes all of it
before you see a note. **What's left is a starting point, not a guarantee.**
The main body can still hold what the party never learned:

- **Backstory sections.** A character's Backstory, History, or Background
  may hold truths not yet revealed ("Wren grew up next door to the woman who
  would become the hooded stranger").
- **Legacy sections** from imported notes: quests, goals, weaknesses, raw
  notes, "current situation" write-ups that are really plans.
- **Notes prepared before play.** A character fleshed out for a scene that
  hasn't happened; a place described "as an outsider would see it" that the
  party hasn't visited.
- **Text behind a provenance line** that points away from play: "*From the
  planning notes…*", "*According to the off-screen notes…*", "*From the
  player's backstory…*", "*compiled from the other campaign documents*". It
  covers the rest of its section.
- **Index notes** that list everything in the vault.

So the policy is **evidence-based**: nothing is published just because it
sits in the main body.

### What may be published

A claim, name, alias, or description may be published only with at least one
kind of **evidence**:

1. **Recap text.** It's said in a session recap, from either campaign
   (recaps are read aloud at the table). "The company met Orla Venn at the
   Brass Lantern" in Session 03's recap supports "Orla Venn drinks at the
   Brass Lantern".
2. **A cited play event.** A main-body sentence or bullet with a citation to
   a played session: "Lent the company a boat ([[Session 03]])".
   - A citation covers **only the clause it's attached to**. In "Lent the
     company a boat ([[Session 03]]); she secretly owns the harbor", only
     the boat is evidenced.
   - A citation doesn't cover text that a provenance line marks as coming
     from somewhere other than play.
3. **A DM ruling** in the Portal Policy: "`- [[Wren Ashdown]]: backstory
   known as of [[Session 05]]`". (The DM may keep a note's rulings in its
   own frontmatter; the sync merges them into the Policy, so you see them
   as ordinary lines.)
4. **Common knowledge in Iridia**: geography, widely known history, the
   public faces of gods, nations, cities, and organizations; what a
   well-read citizen would know. Two limits:
   - a note calling something a rumor, a legend, or an open secret is
     **not** enough: a rumor in the world isn't one the party has heard;
   - common knowledge the party hasn't met in play still needs a `common:`
     rule in the Policy ("`- common: The public lore of the coast is common
     knowledge.`").

**Meeting someone or visiting somewhere isn't evidence in itself.** A
description needs the same support as any other claim. A prepared "Physical
Description" can hold details the party never saw, or the truth behind what
they saw ("her eyes are grey, from the curse"). The Policy's `common:` rules
usually say that hero appearance is known, and that *Where Things Stand* on
the home note is party-known.

### What is never published

- Anything the sanitizer removes (you never see it).
- **Pages for things the party hasn't encountered**, or doesn't know exist.
  An `encounter` hint (`not-yet-encountered`, `not-yet-visited`) means
  exclude, unless recap text or a ruling says otherwise.
- **Player-character backstory** beyond what came out in play, and anything
  credited to a player's written backstory, unless a ruling approves it.
- **Real-world names** of players, guests, or the DM, and meta notes about
  the vault ("Written by Wren's player", source document paths, "Raw notes
  from…").
- Vault tags, folder paths, and note paths. They aren't evidence either: a
  folder named "Antagonists" is a spoiler on its own.
- "The party doesn't know X" when X is a hidden fact. An open mystery the
  players already know is unsolved is fine: "Nobody knows who sent the
  courier."

### Names, titles, and links

What a page is called, and what it links to, can give away as much as its
text.

- The **registry** lists the names the party has heard, each tied to its
  note. A page's title must be a name registered **for that note**, or a
  description that isn't a name ("The Hooded Stranger"). Aliases must be
  registered for that note too.
- Any vault title or alias not registered for its note is a **hidden name**.
  It must not appear anywhere in a page. A name the party knows for one note
  doesn't make it known for another: if the party knows a shopkeeper called
  Mara, the villain whose alias is also Mara still can't be called Mara on
  her page.
- **Links never reveal a hidden name.** In the vault, `[[Maelis Corrow|the
  hooded stranger]]` means the label is what the party knows. Sources keep
  vault-style wikilinks; the compiler turns each into a site link or plain
  text and never prints the target. A **bare** link `[[Name]]` prints
  `Name`, so it's allowed only when `Name` is known for that note (or is a
  session or index title).
- Slugs come from the published title, never from the vault file name.
- Each page's **category** is what the party believes: a traitor the party
  still trusts is an `ally`.

### Voice and form

- The vault's encyclopedic but warm voice: third person, past tense for
  events, present tense for how things stand, and the DM's dry humor.
- Session recaps are published verbatim (by the sync, not by you).
- Cite sessions as links to session pages (`([[Session 03]])`), never to DM
  documents.
- **Images** are published only when a published page embeds them
  (`![[file.png]]`). A page may embed only an image its own note embeds in
  its main body (the sync holds any other, `images:not-in-note`), but that
  isn't evidence by itself, any more than main-body text is. An image is a
  claim, like a description: publish it only when the party has seen what
  it shows (the person or place in play, or the picture itself at the
  table), and hold it otherwise. The checks can't see pixels: a portrait
  drawn before play, or a map with labels the party hasn't seen, is yours
  to catch. A page's opening image is its portrait. Battle maps are held
  unless an `image <file>: publish` ruling names them, and an image in
  `DM Notes/` is never published. The compiler hashes the file name away
  and uses the page title as alt text.
- **Downloadable files** (PDFs and EPUBs, such as an in-world book) are
  linked, not embedded: `[[Book.pdf|Download the PDF]]`. A page may link
  only a file its own note links in its main body, and only a file a
  `file <name>: publish` ruling names; without one the file is held. The
  download is named after the page, never the vault file. Like an image,
  a file is a claim: link it only when the party has it, or the DM says it
  may be shared.
- **Skill trees** (a hero's tree, exported from the skill tree tool as one
  JSON file) are embedded on a line of their own: `![[Tree.json]]`. A page
  may embed a tree only when its own note embeds it in its main body, and
  only when a `tree <file>: publish` ruling names it; without one the tree
  is held. A tree is a claim, like an image: the ruling is the DM saying
  the whole tree may be shown, every skill, taken or not. The page's prose
  doesn't restate the skills, their descriptions, or the totals: the tree
  shows them. Never link a tree, and never embed one on a session page or
  the landing page.
- Write from the shared knowledge of the table, not one character's point
  of view.
- **Page effects.** Set `effect` in a page's frontmatter only when a ruling
  on its note asks for it, by name (`page style: effect "scorched"`), and
  never on a session page or the landing page. A page has at most one:
  - `corrupted`: a record that's decaying;
  - `shifting`: a name that won't hold still;
  - `scorched`: a record that came through a fire;
  - `waterlogged`: a record that's been soaked.

  The page itself stays plain Markdown: struck text, `█` blanks, and a
  warning callout, which each effect but `shifting` draws in its own way.
  `shifting` acts on the page's own title and aliases by itself, so the
  source needs nothing special. An effect is styling, not evidence: a page
  doesn't say that a name won't hold still, or that a letter was burned,
  unless the evidence does.
- **Hidden pages** (SPEC §5.2). The DM may rule a page `unlisted` (published
  at an unguessable address, and listed nowhere) or `sealed` (that, and its
  text stays encrypted on the site until a reader finds its word).
  - **Hidden isn't unpublished.** A hidden page needs the same evidence as
    any page: page sources can be read, and words guessed.
  - `access` comes from the DM's ruling, and the tooling sets it. Never
    write it yourself.
  - A **secret door** is a link, in a page's text, to a hidden page. Any
    link to one is a door. Add one only where a ruling on the page's own note
    asks for it, or, in an interactive session, the DM does (record it).
  - **Never write a word of power anywhere:** not in a page, a source, a
    held item, a report, a commit message, or a log. Words live only in the
    Policy and in note frontmatter.
  - A sealed record's title, badges, and description show on its seal. Its
    title should be a description that gives nothing away ("A Sealed
    Letter"), unless the DM says otherwise.
  - A sealed record holds no images, downloads, or skill trees: each is a
    public file of its own, which the seal wouldn't cover.
- **When in doubt, leave it out.** Don't paraphrase around a secret ("her
  past is complicated" still says there's a secret). A shorter page is always
  fine, and a stub with an Overview and the cited events is a good page.
- **Never invent canon.** Summarize and rephrase only evidenced material.

### When unsure: hold, don't guess

If you can't establish evidence for something you'd like to include, leave it
out, publish the rest, and record a **held item**: a question for the DM with
a proposed ruling in the Policy grammar. The DM answers with a ruling, in
`DM Notes/Portal Policy.md` or in the note's frontmatter, and the next run
picks it up.

In an interactive session with the DM, ask instead, with the ruling you'd
record for a yes. Record the answer in the vault before it goes on the page:
a page may say only what the vault records (SPEC §3.6). Hold only what the
DM defers.
