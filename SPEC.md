# The Iridian Portal: Specification

**The Iridian Portal** is a public, player-facing website for **The Dueling Fates**, a D&D 5.5e campaign set in the world of Iridia. The site shows only what the players have learned at the table, or what anyone in Iridia would commonly know. Its pages come from the DM's private Obsidian vault.

The DM publishes pages **interactively**, in Claude sessions in the vault. Claude researches what the party knows, asks the DM about anything the evidence doesn't settle, records the answers in the vault, and writes a player-safe page for the DM to approve. Deterministic tooling from this repo strips DM-only material, checks every page for hidden and real names, and compiles it. The result is published to GitHub Pages. This happens in sessions that work through the backlog and, once the planned publishing step lands, after each session as part of ingesting it ([§5.14](#514-interactive-publishing-portal-page), [§5.15](#515-publishing-after-a-session-ingest-session)).

An **unattended pipeline** does the same job in GitHub Actions, with Claude as the generator and the DM reviewing a PR. It's built, and it runs on demand. Its independent auditor and automatic publishing are deferred until the DM wants unattended publishing again ([§2](#2-decisions)).

> **This repository is public.** Nothing committed here may contain campaign secrets, unrevealed names, real-world names of players, or excerpts of DM-only material. That covers this spec, skills, `CLAUDE.md`, tests, fixtures, commit messages, and workflow logs. Examples and test fixtures use invented content. Every diff is read for this before it's pushed. The private leak sweep that would check it mechanically ([§5.9](#59-deterministic-checks)) is deferred with the auditor.

---

## 1. Goals and non-goals

### Goals

1. A browsable, searchable, mobile-friendly site of everything the players know:
   - session recaps;
   - the people, places, organizations, items, events, and lore they've encountered;
   - the story so far.
2. **Zero spoilers.** DM-only material, unrevealed backstory, plans, and names the party hasn't learned never reach the site, any public repository, or any public log.
3. **Upkeep that fits the DM's routine.** Publishing happens in the Claude sessions the DM already runs in the vault: in passes through the backlog and, once its publishing step lands (§5.15), after a session is ingested. Claude settles what the evidence settles and asks the DM only the rest, on the spot. Every answer is recorded in the vault, so it never has to be given twice.
4. **Pages worth reading.** A page tells a player everything the party knows about its subject, not just what a recap happened to mention. Where the vault note is thin, the DM can flesh it out in the same session.
5. **Runs on existing subscriptions and free tiers:**
   - a Claude Pro subscription: the DM's own login for interactive sessions, and `claude setup-token` for the CI sync;
   - GitHub Free's included Actions minutes for private repositories;
   - free GitHub Pages hosting and Actions minutes for the public repository.

### Non-goals

- **Tooling that changes the vault.** This repo's tooling and the CI sync only read the vault. The sync keeps its bookkeeping in a separate private state repo, and it only *writes* to the vault repo by posting a report issue. The interactive skills do write to the vault (rulings, and notes fleshed out from the DM's answers), but only what the DM approves, as any Claude session in the vault does.
- **Interactive features on the site:** logins, comments, player edits, per-player views. (A sealed record's prompt and the words the search box answers to aren't these: they keep nothing beyond the tab's `sessionStorage`, send nothing anywhere, and show nothing to anyone else, [§5.2](#52-site).)
- **Real-time updates.** Changes appear when the DM pushes at the end of a publishing session, or after a CI run's PR is merged.
- **Being discoverable.** The site is public but asks search engines not to index it.

## 2. Decisions

Settled in the planning interview with the DM (2026-11-28):

| Topic | Decision |
| --- | --- |
| Architecture | **Split.** Claude runs in a workflow on the **private vault repo**. Curated, player-safe pages live in a **new private content repo**. The **public portal repo** holds only site code, and builds and deploys it. Curated content never enters public git history. |
| Publish gate | **Automatic, with an independent leak audit.** Anything the audit or the deterministic checks are unsure about is held back and raised with the DM privately. *Changed at the close of M5: the DM is the gate (see below).* |
| Trigger | **Nightly** if there is work to do, plus a manual trigger. *Changed in M5: manual only, and interactive publishing is the main path (see below).* |
| Player-character backstory | **Only what was revealed in play**, plus appearance and personality as the party has seen them. Player-written backstory stays private. |
| Site engine | **Astro + Starlight.** |
| Audience | **One portal for both groups.** The main party and the Prison Break group share the site. Prison Break sessions get their own section. Anything learned at either table counts as known. |
| Images | Published **only when embedded on a published page**, optimized for the web. Battle maps are held for a DM ruling by default. |
| Downloadable files | PDFs and EPUBs (an in-world book, say), linked from a published page and **held until a `file` ruling publishes them**. Copied as they are, so what the checks can read of them meets the name checks. *Added 2026-12-09.* |
| Skill trees | A hero's skill tree, exported from Skill-Tree-Maker as one JSON file, **drawn read-only in a page**, with its progress, totals, and a tooltip on each skill. **Held until a `tree` ruling publishes it.** Only the fields a drawing needs are kept, and its text meets the name checks as the page's own. *Added 2026-12-14.* |
| Claude plan | **Pro.** Runs work to a usage budget. The first full build drains through a work queue over several weeks. |

Confirmed at the DM's review of this spec:

- **URL:** the default Pages address, `https://shirogami-author.github.io/iridian-portal/`, with no custom domain.
- **Site title:** "The Iridian Portal", matching the repo naming scheme.
- **Content repo name:** `iridian-portal-content`.
- **DM rulings** for the portal live in a new vault note, `DM Notes/Portal Policy.md` ([§5.11](#511-the-sync-report-and-portal-policy)).
- **Nightly run:** 09:17 UTC (about 4 a.m. Eastern), off the hour to avoid GitHub's top-of-hour scheduling delays. *Removed in M5 (see below).*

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

Changed while building M5 (2026-11-30 to 2026-12-01):

- **No nightly schedule** ([§5.12](#512-workflows)). GitHub didn't run the cron reliably on this plan, so the DM removed it. The CI sync runs on manual dispatch.
- **The DM's review of a sync PR acts through the vault and the page sources**, never on the PR branch ([§5.16](#516-reviewing-a-sync-pr-portal-review)). Every run recompiles every page from the sources, so a fix made only on the branch wouldn't last.
- **Disguises get no pages of their own** (DM, 2026-12-01). A hero's page mentions the disguise; the `disguise` category is gone ([§5.1](#51-content-format)).
- **The party rosters come from the Policy** ([§5.11](#511-the-sync-report-and-portal-policy)), not from Claude: which notes are each campaign's heroes and party.
- **A note may carry its own rulings in its frontmatter** (DM, 2026-12-01), next to what they unlock. Global rules stay in the Policy file.

Changed at the close of M5 (2026-12-02), by the DM:

- **Publishing is interactive.** The five sync PRs showed that recaps alone are too thin a source for an informative wiki: they leave out much of what the party saw and learned. So pages are now written in Claude sessions in the vault, with the DM, who answers what the evidence doesn't settle. The answers go into the vault (rulings, and fleshed-out notes with their session citations), where every later run sees them. The session is the generator and the DM the auditor. Approved pages go straight to content `main`, with no PR ([§5.14](#514-interactive-publishing-portal-page), [§5.15](#515-publishing-after-a-session-ingest-session)).
- **Publishing will follow each session.** The vault's session-ingest skill will end by publishing what the session touched: its recap, and the pages of the notes it changed.
- **The CI sync stays, on demand.** It's kept in working order, in PR mode, for when in-session notes are detailed enough for unattended generation. The two paths share the state repo and refuse to run over each other ([§5.12](#512-workflows)).
- **The auditor and automatic publishing (M6) are deferred** until unattended publishing returns. Until then `direct` mode stays refused, and the DM's review is the audit: in the session, or of the sync PR. The leak sweep is deferred with them.
- **Next is the Iridia look (M7)**, built while the DM works through the backlog interactively. M8 becomes the interactive bootstrap and its operations.

Changed while building M7 (2026-12-02):

- **A page shows only images its own note embeds** in its main body ([§5.6](#56-link-and-page-compiler)). That's required, not evidence: an image is a claim, like a description ([§3.2](#32-what-may-be-published)).
- **Battle maps are found by name**, and an `image` ruling's hold beats a publish ([§5.11](#511-the-sync-report-and-portal-policy)). Whether other images should also be held by default is open with the DM.
- **The landing page, badges, backlinks, and browse pages are site code** computed from the compiled pages, with no new frontmatter ([§5.2](#52-site)). A page's opening image is its portrait.
- **A performance budget** is part of `check-site` ([§5.2](#52-site)).

Changed after M7 (2026-12-05), by the DM:

- **Session citations render as reference marks** ([§5.2](#52-site)): numbered superscripts with a References list, so pages read more smoothly. Only the rendering changes; page sources still cite sessions inline, where the evidence rules and the DM's review need them.

Changed after M7 (2026-12-07), by the DM:

- **Page effects** ([§5.1](#51-content-format), [§5.2](#52-site), [§3.5](#35-voice-and-form)): an optional `effect` field (one value, `corrupted`) gives a page a visual effect by CSS (with build-time marks on its blanks and struck letters), so a record can look as if it's decaying. Sources stay plain Markdown (struck text, `█` blanks, a warning callout); a page carries an effect only when a ruling on its note names it. Never on session pages or the landing page.

Changed after M7 (2026-12-09), by the DM:

- **Folded callouts render collapsed** ([§5.2](#52-site), [§5.6](#56-link-and-page-compiler)), as they do in Obsidian, so a page can keep content notes or other asides closed until a reader opens them. No published page had a folded callout before this.

- **Downloadable files** ([§5.1](#51-content-format), [§5.2](#52-site), [§5.6](#56-link-and-page-compiler), [§5.9](#59-deterministic-checks), [§5.11](#511-the-sync-report-and-portal-policy), [§3.5](#35-voice-and-form)): a page can offer a PDF or EPUB for download, so the party's in-world books can be read in full. A file reaches the site only when its page's note links it, the page source links it, and a `file <name>: publish` ruling names it. Files can't be re-encoded like images, so the checks read what they can of each one (an EPUB in full; a PDF's metadata) against the hidden and real names; a PDF's body text is the DM's to vouch for.

Changed after M7 (2026-12-10), by the DM, at a reader's request:

- **Link previews** ([§5.2](#52-site)): a card with the target's title, category badge, one-line description, and portrait thumbnail on links in a page's text, on hover, keyboard focus, or a first tap. Built from a static index of fields every target page already shows, so it publishes nothing new. Recorded in [`docs/specs/link-previews.md`](docs/specs/link-previews.md).

Changed after M7 (2026-12-14), by the DM:

- **Skill trees** ([§3.5](#35-voice-and-form), [§5.1](#51-content-format), [§5.2](#52-site), [§5.6](#56-link-and-page-compiler), [§5.7](#57-private-state-and-work-queue), [§5.9](#59-deterministic-checks), [§5.11](#511-the-sync-report-and-portal-policy), [§5.14](#514-interactive-publishing-portal-page)): a hero's skill tree, built and spent in Skill-Tree-Maker and kept in the vault as its JSON export under a stable name, gets a page of its own, drawn read-only with each skill taken, available, or locked, the totals of its resources, and a tooltip on each skill. A tree reaches the site only when its page's note embeds it and a `tree <file>: publish` ruling names it; the ruling covers the whole tree. When the DM overwrites the export after a point is spent, the next refresh publishes it, with no Claude work. Recorded in [`docs/specs/skill-trees.md`](docs/specs/skill-trees.md). The sync's gate also opens now when an image, file, or tree changes in the vault with no note changed (`media`).

Changed after M7 (2026-12-21), by the DM (decided 2026-12-19):

- **Effects that spread** ([§5.2](#52-site)): the `corrupted` effect reaches past its page. Every link to the page, anywhere on the site, carries a faint trace of it, and so does its link preview card; its browser tab's title decays while the reader is on another tab. It's automatic for any page with the effect: no new ruling, field, or source change. Recorded in [`docs/specs/effects-that-spread.md`](docs/specs/effects-that-spread.md).

Changed after M7 (2026-12-22), by the DM (decided 2026-12-19):

- **Hidden records** ([§1](#1-goals-and-non-goals), [§3.5](#35-voice-and-form), [§4.5](#45-threat-model), [§5.1](#51-content-format), [§5.2](#52-site), [§5.6](#56-link-and-page-compiler), [§5.7](#57-private-state-and-work-queue), [§5.9](#59-deterministic-checks), [§5.11](#511-the-sync-report-and-portal-policy), [§5.12](#512-workflows), [§5.14](#514-interactive-publishing-portal-page)): secrets for the players to find. A ruling can make a page **unlisted** (at a random address, listed nowhere) or **sealed** (that, and its text encrypted in what's deployed). A link to one in a page's text is a **secret door**, and a **word of power**, typed into the search box or at a seal, leads to it or opens it. Hidden isn't unpublished: a hidden page meets the publication policy like any other. A `word` ruling never leaves the vault. The deploy stays as it was: its public log and the Pages artifact name every hidden address, and the DM accepted that, so anything that must not be read early is sealed. Recorded in [`docs/specs/hidden-records.md`](docs/specs/hidden-records.md).

Changed after M7 (2026-12-23), by the DM (decided 2026-12-19):

- **More page effects** ([§3.5](#35-voice-and-form), [§5.1](#51-content-format), [§5.2](#52-site)): three more effects, each with a cause in the world: `shifting` (a name that won't hold still), `scorched` (a record that came through a fire), and `waterlogged` (a record that's been soaked). Like `corrupted`, each is CSS on plain Markdown, opted in by a ruling. `shifting` also spreads to links, preview cards, and the browser tab; the other two don't, since their damage is to the record and not to the name. Recorded in [`docs/specs/more-page-effects.md`](docs/specs/more-page-effects.md).

## 3. Publication policy

This is the heart of the project.

- Every Claude session that writes pages implements it: the vault's interactive skills ([§5.14](#514-interactive-publishing-portal-page), [§5.15](#515-publishing-after-a-session-ingest-session)), where the DM rules on whatever the evidence doesn't settle, and the CI sync's generator ([§5.8](#58-generator-skill-sync-portal)) and its deferred auditor ([§5.10](#510-auditor-skill-audit-portal)).
- The portal's `CLAUDE.md` restates it in full, and every one of those sessions reads it.
- The deterministic checks in [§5.9](#59-deterministic-checks) enforce the parts a machine can check, on both paths.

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
3. **A DM ruling**, in the note's own frontmatter or in `Portal Policy` ([§5.11](#511-the-sync-report-and-portal-policy)). For example: "Serra: her Backstory section was told to the party in Session 29."
4. **Genuine common knowledge in Iridia:** geography, widely known history, and the public faces of gods, nations, cities, and organizations. These are things a well-read citizen would know.
   - The note itself calling something a rumor, legend, or open secret is **not** enough. A rumor in the world isn't one the party has heard.
   - Common knowledge that the party hasn't encountered in play still needs a `Portal Policy` global rule to cover it (for example, "the public lore of the Prime Deities is common knowledge").

**Images** follow the same rule. A page may show only an image its own note embeds in its main body, and that isn't evidence by itself: an image is a claim, like a description, so it needs the party to have seen what it shows (the person or place in play, or the picture at the table). The checks can't see pixels, so a portrait drawn before play is the writer's and the DM's to catch.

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
- A page links a **downloadable file** (`[[Book.pdf|Download the PDF]]`) only when its own note links it in its main body and a `file` ruling publishes it ([§5.6](#56-link-and-page-compiler)). Like an image, the file is a claim: publish it only when the party has it, or the DM says it may be shared.
- A page embeds a **skill tree** (`![[Tree.json]]`, on a line of its own) only when its own note embeds it in its main body and a `tree` ruling publishes it ([§5.6](#56-link-and-page-compiler)). A tree is a claim, like an image: the ruling is the DM saying the whole tree, every skill, may be shown. The page's prose carries the tree's rules and doesn't restate the skills: the tree shows them.
- A page carries a visual `effect` ([§5.1](#51-content-format)) only when a ruling on its note asks for it, by name (`page style: effect "scorched"`): `corrupted` for a record that's decaying, `shifting` for a name that won't hold still, `scorched` for a record that came through a fire, `waterlogged` for one that's been soaked. The effect is styling, not evidence: the text under it follows the same rules as any other page, and doesn't say that a name won't hold still unless the evidence does.
- **Hidden isn't unpublished.** An unlisted page or a sealed record ([§5.2](#52-site)) needs the same evidence as any page: addresses can be found, page sources read, and words guessed. A link to one is a secret door, and goes in only where the DM asks for it. A word of power is never written anywhere but its ruling. A sealed record's title, badges, and description show on its seal, so its title is a description that gives nothing away unless the DM says otherwise.
- When in doubt, leave it out. Don't paraphrase around a secret. A shorter page is always acceptable, and a stub with an Overview and cited events is a fine page.

### 3.6 When unsure: ask, or hold

Nothing is published on a guess.

- **In an interactive session** ([§5.14](#514-interactive-publishing-portal-page)), Claude asks the DM, in one batch, about every claim and name the evidence doesn't settle, with the ruling it would record for a yes. A question the DM skips is a "not now": the claim is left out. A question the DM defers ("ask me later") becomes a held item.
- **In an unattended run** ([§5.8](#58-generator-skill-sync-portal)), the generator leaves the thing out, publishes the rest, and records a **held item**: a question for the DM with a proposed ruling. The DM answers with a ruling, and the next run picks it up ([§5.11](#511-the-sync-report-and-portal-policy)).

**A page says only what the vault records.** The DM's answer goes into the vault before it goes on a page: a ruling (in the note's frontmatter, or a global rule in the Policy), or a fact added to the note with its session citation. Pages are rewritten from the vault, by later sessions and by the CI sync, never from an earlier conversation. So an answer that lived only in a session would be lost, or contradicted, the next time the page is written.

## 4. Architecture

### 4.1 Repositories

| Repo | Visibility | Holds | Runs |
| --- | --- | --- | --- |
| `shirogami-author/the-dueling-fates` (**vault**) | Private | The Obsidian vault, plus `DM Notes/Portal Policy.md`; the interactive skills `/portal-page`, `/ingest-session`, and `/portal-review` (`.claude/skills/`); and a short caller workflow (`.github/workflows/portal-sync.yml`) | **Interactive publishing**, in Claude sessions on the DM's Mac. The **CI sync** (sanitize, generate, compile, check, publish to a PR), on manual dispatch and private minutes |
| `shirogami-author/iridian-portal-state` (**state**) | Private | The private bookkeeping both paths share: manifest, page sources, the queue, held items, and (from M6) audit evidence ([§5.7](#57-private-state-and-work-queue)) | Nothing |
| `shirogami-author/iridian-portal-content` (**content**) | Private | **Exactly what is public:** compiled pages and optimized images. No manifest, no reasons, no vault names. | Small workflows: dispatch a portal deploy on every push to `main`, and open PRs for `sync/**` branches (PR mode) |
| `shirogami-author/iridian-portal` (**portal**, this repo) | Public | The Astro/Starlight site; the reusable sync workflow; the sanitizer, registry, compiler, and checks that both paths run; the CI generator's skill and `CLAUDE.md`, which carries the publication policy for every page-writing session; this spec | **Build and deploy** to GitHub Pages, on free public minutes |

The interactive skills live in the vault because they edit it and follow its conventions. Their helper drives this repo's tooling from the DM's local checkout ([§5.14](#514-interactive-publishing-portal-page)). This repo holds the code that decides what's safe; the vault holds the conversation about what the party knows.

The CI sync's logic lives in this repo as a **reusable workflow** (`.github/workflows/sync.yml`, `on: workflow_call`). The vault carries only a short caller.

- **It runs on the vault's side.** A reusable workflow runs in the *caller's* context, so syncs execute on the private vault repo, with private logs, private minutes, and the vault's secrets.
- **Pinned to a commit.** The caller pins the reusable workflow to a **commit SHA**, not `@main`. It passes the same SHA as a `portal_ref` input, which the workflow uses to check out this repo's scripts. A called workflow's own `actions/checkout` defaults to the *caller's* repo.
- **Tooling ships by bumping the pin.** Changes to this repo reach the vault's secrets only when the DM bumps that pin, deliberately, in a vault commit.
- **Settings are passed as inputs** from the caller, not read from `vars` inside the called workflow.

State lives in its own repo rather than on a vault branch. On GitHub Free, a private repo gets no branch protection, and `GITHUB_TOKEN` can't be scoped to a single branch. With a separate repo, the vault token stays `contents: read`, and the sync can't write to the vault at all.

### 4.2 Data flow

There are two ways a page reaches content `main`. Both run the same sanitizer, registry, session publisher, compiler, and checks from this repo, write the same state, and end in the same deploy.

**Interactive (the main path).** A Claude session in the vault, with the DM, one note per pass ([§5.14](#514-interactive-publishing-portal-page)):

```
 ┌───────────── DM's Mac: a Claude session in the vault ────────────┐
 │ /portal-page [note] (later also /ingest-session's last step)     │
 │  1. refresh: sync-local with no Claude on the vault's working    │
 │     copy; commit state and content clones locally (no push)      │
 │  2. pick the note: the queue, or the one the DM names; context   │
 │  3. research the evidence; sort claims; interview the DM         │
 │  4. record the answers in the vault: frontmatter rulings,        │
 │     fleshed-out notes with session citations                     │
 │  5. refresh; draft the page source; full checks; DM approves     │
 │  6. apply the decision to the state clone; refresh               │
 │  7. next note, or: commit the vault, preflight build, and push   │
 │     vault, content, and state (only when the DM says so)         │
 └─────────────────────────────┬────────────────────────────────────┘
                               │ git push to content main (DM's credentials)
                               ▼
                 content repo → portal deploy, as below
```

**The CI sync (on demand).** The unattended pipeline, in the vault's Actions, with Claude as the generator and the DM reviewing a PR. The step numbers below are referred to throughout §5:

```
 ┌───────────────────── vault repo (private) ──────────────────────┐
 │ manual dispatch → reusable sync.yml@<sha>                       │
 │  1. sanitize raw vault → sanitized view + hints; delete raw     │
 │  2. gate: sanitized changes? queue non-empty? tooling changed?  │──no──▶ exit
 │  3. build known-names registry; deterministic session pages     │
 │  4. Claude generator (/sync-portal), in batches, to a budget    │  sanitized view only
 │  5. re-checkout raw vault; build hidden-name + real-name lists  │
 │  6. compile pages (links, callouts, images) → content tree      │
 │  7. deterministic checks + private preflight `astro build`      │
 │  8. auditor: a stub that passes (/audit-portal is deferred, M6) │
 │  9. apply verdicts (leak sweep deferred with the auditor)       │
 │ 10. push content and state (deploy keys), only if changed       │
 │ 11. post sync report (private issue)                            │
 └─────────────────────────────┬───────────────────────────────────┘
                               │ git push to sync/pending (PR mode; main in direct, from M6)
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

**The interactive path needs no secrets of its own.** It runs on the DM's Mac, with the DM's own Claude login and git credentials. None of the keys above is involved.

**Caller inputs**, set in the vault's caller workflow:

| Input | Values |
| --- | --- |
| `publish_mode` | `pr` \| `off`. `direct` is refused while the auditor is deferred (`pr-mode-until-m6`), in `sync.yml`'s input check and in `prepare`. |
| `budget` | per-run Claude budget; see [§5.8](#58-generator-skill-sync-portal). `0` is a run with no Claude: it rebuilds every page from the state's sources and the PR. |
| `generator_model`, `auditor_model` | `sonnet` or `opus`; the caller picks the default |
| `requeue` | `none` \| `all` \| `sessions` \| `<category>` \| `kind:<kind>` (by sanitized kind, for notes not yet published, which have no category) |
| `tokens_expire_on` | date of the next token rotation |
| `simulate`, `cli_spike` | M4 test hooks: `none` \| `usage-limit-generator` \| `usage-limit-auditor`, and the CLI auth spike |

The reusable workflow refuses `publish_mode` other than `off` from any ref but `main`, and `portal_ref` that isn't a full SHA. The vault's secrets are repo-level: a job that calls a reusable workflow can't name an environment, so this check is what keeps branch runs from publishing. Dependencies are installed, with install scripts off, and then the Claude CLI, before any write key is on disk.

While the CI sync is dormant, its tokens still expire: `CLAUDE_CODE_OAUTH_TOKEN` and `PORTAL_DISPATCH_TOKEN` within a year. The dispatch token is needed by **both** paths, since every push to content `main` deploys through it.

### 4.4 Claude in CI

- **Run the CLI headless.** Install the Claude Code CLI with npm at a **pinned version**, with `DISABLE_AUTOUPDATER=1`. Run `claude -p` with `--output-format json`, authenticated by the `CLAUDE_CODE_OAUTH_TOKEN` environment variable. `ANTHROPIC_API_KEY` must be unset. This is the same mechanism `anthropics/claude-code-action@v1` uses. Running the CLI directly avoids the GitHub App and gives full control over what reaches the log. M4 includes a spike to confirm it. If the spike fails, fall back to the action with `show_full_output: false`.
- **Isolation:**
  - Every checkout is a **sibling directory** of the job workspace (`actions/checkout` only writes under `$GITHUB_WORKSPACE`): `raw/`, `portal/`, `state/`, `content/`. The private working folder (`work/`, with per-step `scratch-*/`) and the sanitized view (`sanitized/`) are siblings under `$RUNNER_TEMP`, so the generator can be granted `sanitized/` without `work/`. None is nested in another. In particular, the raw vault is never a parent of the portal checkout, because Claude Code loads `CLAUDE.md` files from parent directories.
  - The raw vault is fetched at the caller's SHA with `git`, not `actions/checkout`, which logs the commit's subject. The token goes in a header for that command only.
  - The orchestrator (`scripts/sync.mjs`) runs in three phases, `prepare` (steps 1–3), `generate` (step 4), and `finish` (steps 5–11), so the raw vault can be deleted between them. `generate` refuses to run while the raw vault exists. `generate` and `finish` take the publish mode again from the workflow and refuse a private `run.json` that disagrees.
  - The working directory is `portal/`. Pass `--setting-sources project` and `--strict-mcp-config` (with no MCP config), so only this repo's `CLAUDE.md`, skills, and `settings.json` load.
  - The generator gets `--add-dir` for `sanitized/` and its batch folder (`work/scratch-gen-<n>/`), which holds a copy of the page sources it needs. It reads those and the portal checkout, and writes only the batch folder's `out/`. It never gets `state/` itself, which holds audit evidence, or the rest of `work/`.
  - A change to the portal checkout during a call stops the run (`portal-modified`), since the checks that follow run from it. Local mode refuses Claude on a dirty checkout.
- **Locked-down tools** (`.claude/sync-settings.json`, passed with `--settings`; not `.claude/settings.json`, which this repo's own development sessions load):
  - The permission mode is `dontAsk`: only pre-approved calls run. The settings have no path deny rules, because a `Write(./**)` deny also blocked the allowed folder. (Local mode adds read denies for the raw clones on the command line, §5.13.)
  - Allow `Read`, `Glob`, and `Grep` in the granted directories, and `Write` and `Edit` in `out/`.
  - Allow `Bash` only for `node scripts/generator-check.mjs`, typed exactly, with no arguments. It finds its batch folder from an environment variable, so it can't be pointed elsewhere. It runs the *generator-mode* checks ([§5.9](#59-deterministic-checks)).
  - Everything else is denied: `WebFetch`, `WebSearch`, MCP, and other commands. Cap `--max-turns`.
  - The auditor (M6) gets the same lockdown with read-only tools, and returns `--json-schema` output.
- **The generator never has the raw vault on disk.** It's deleted after sanitizing and checked out again only after the generator exits. The hidden-name list, the hidden corpus, and audit evidence are also built only after the generator exits.
- **Logs stay quiet.** Claude's JSON output and stderr go to scratch files, never to stdout. Workflow steps log only counts and pass/fail lines. `ACTIONS_STEP_DEBUG` must never be enabled; it turns on full output in the action and is generally verbose.

### 4.5 Threat model

| Risk | Mitigation |
| --- | --- |
| The CI generator publishes a secret | Hidden material is removed before Claude sees it (§5.3). The policy demands evidence (§3.2). Deterministic hidden-name and real-name checks run on every page (§5.9). The DM reviews every change in the sync PR; from M6, an independent auditor with the raw vault does (§5.10). Anything uncertain is held. |
| An interactive session publishes a secret | The session runs in the vault, so unlike the CI generator it can read DM-only material, and the sanitizer can't keep it from Claude. It writes pages from the sanitized note, never the raw one (§5.14), and the policy demands evidence (§3.2). The full checks, hidden and real names included, must pass before a page is applied, and the skill runs the preflight build before every push. The DM approves every page, shown with an evidence map, and every push. |
| The interactive path runs unpinned tooling | The vault's helper imports this repo's modules from the DM's local checkout, not from a pinned SHA, so a change here reaches it as soon as the DM pulls. The checkout and the machine are the DM's own, and no CI secret is involved. Changes to the modules it uses are checked against it before they're pushed (§5.14). |
| A leak becomes permanent | Content reaches the public only as a Pages deployment. Taking a page down means removing it and redeploying, with no public git history to scrub (§7). |
| Public build logs | The content repo holds only public text, so even a verbose public build reveals nothing new. The public build is still quiet (counts only). All diagnostics come from the private preflight build. Deploy uses a sparse checkout of `docs/` and `assets/`. |
| Spoilers committed to this public repo | Skills, `CLAUDE.md`, tests, and fixtures use invented examples. Tests against the real vault run only privately, and report counts. Every diff and commit message is read for spoilers before it's pushed. From M6, every sync runs a **leak sweep** of this repo's files and commit messages (§5.9). |
| Secrets flowing back into the generator | Audit evidence, hold reasons, and manifest notes stay in the state repo and the private report. The generator receives only its queue, its own previous page sources, and the structured ruling lines of the Policy. The Policy parser drops all free text, and the DM keeps reasons in a `[!secret]` callout, which the sanitizer strips. |
| Malicious or mistaken change to the public repo | The vault pins the sync to a SHA. Branch protection is on `main`. Actions require approval for all outside contributors. Workflow default permissions are read-only. Third-party actions are pinned to SHAs. No workflow runs on `pull_request` with secrets. All of this is done in M1 and M4, before any secret exists. |
| Prompt injection from vault content | The vault is the DM's own writing, so the risk is low. Claude also has no network tools, can write only to scratch and content directories, and its output is checked mechanically. |
| A hidden page is found early ([§5.2](#52-site)) | Accepted for an unlisted page: its address is in its doors' page sources, the deploy's public log, and the Pages artifact (a day), and its text is in the artifact. It meets the publication policy, so finding it spoils a puzzle, not a secret. Anything that must not be read early is sealed: only its title, badges, description, and ciphertext are deployed. Someone patient can guess a word offline against the word index or the sealed file. A guess costs 200,000 rounds of PBKDF2, which protects a phrase, not a single dictionary word. |
| A word of power gets out | Words stay in the vault: the parser marks their lines private, so they never reach the generator, the state repo, the report, or a log. It does the same with the rulings most likely to hold one by mistake (§5.11), but a word written some other way in an ordinary ruling is the DM's to catch. The content repo gets the keys they derive (`assets/hidden.json`), which give nothing new away there, since it holds every page in plain text. |
| Expired tokens | The CI report warns 30 days before `tokens_expire_on`, but only when the CI sync runs. While it's dormant, the dates are in the runbook (§7), and the dispatch token matters to both paths. |
| The two paths overwrite each other | They share the state repo. An interactive refresh refuses while a CI run is in progress or a sync PR is open, and the DM doesn't dispatch the CI sync while a session has unpushed commits (§5.12). Each records its runs the same way, so either reads the other's pages and deletions as its own. |

## 5. Components

All tooling in this repo is Node (ESM, standard library plus the site's own dependencies), tested with `node:test` against invented fixtures.

- **Both paths** use the content format, site, sanitizer, session publisher, registry, compiler, checks, and Policy (§5.1–§5.6, §5.9, §5.11), and the state (§5.7).
- **The CI sync** adds the generator (§5.8), the deferred auditor (§5.10), the report (§5.11), the workflows (§5.12), and the vault's PR-review skill (§5.16). Local mode (§5.13) runs the same pipeline on the DM's Mac.
- **The interactive path** is the vault's skills (§5.14, §5.15). They drive local mode with no Claude in it, and the session itself writes the pages.

### 5.1 Content format

The **content repo** holds compiled pages only:

```
iridian-portal-content/
├── docs/
│   ├── index.md                  # landing: The Story So Far (from Where Things Stand)
│   ├── party/{main,prison-break}/  # each campaign's heroes and party page
│   ├── people/                   # everyone else; category in frontmatter
│   ├── places/<region>/          # region from the vault folder, only if party-known
│   ├── organizations/  items/  history/  lore/
│   ├── handouts/                 # Policy-allowlisted handouts, verbatim
│   ├── hidden/                   # hidden pages (§5.2), each at <16 random characters>.md
│   └── sessions/{act-1,act-1-5,act-2,prison-break}/
└── assets/
    ├── hidden.json               # the hidden pages' keys file (below); only once a page is hidden
    ├── images/                   # hash-named, resized images, without metadata (§5.6)
    ├── files/<hash>/<page>.<ext> # downloadable PDFs and EPUBs, as they are (§5.6)
    └── trees/<hash>/             # skill trees: tree.json (normalized) and <n>.webp icons (§5.6)
```

Compiled pages are standard Markdown (`.md`, never `.mdx`) plus Starlight asides (`:::note`) and one leaf directive, a skill tree's (`::skill-tree{tree="<hash>"}`, alone in its paragraph, never on a session page or the landing page). All links are already resolved to site URLs. Frontmatter is enforced by a zod schema that extends Starlight's `docsSchema`:

```yaml
---
title: Serra                     # a registry name or a non-name description (§3.4)
description: One-line identity statement, used for previews and search.
aliases: [Nightblade]            # registry names only
category: ally
region: centrus/valaris          # places only
session: 27                      # session pages only
campaign: main                   # main | prison-break; session, hero, and party pages only
act: "Act 1"                     # main-campaign session pages only
summary: …                       # session pages only; from the Session Index row
effect: corrupted                # optional page effect (§5.2); never on session pages or the landing page
access: unlisted                 # unlisted | sealed: a hidden page (§5.2), set from the rulings; never on session, hero, or party pages or the landing page
lastUpdated: 2026-11-28          # written by the compiler
---
```

**Effects** (a fixed list): `corrupted`, `shifting`, `scorched`, `waterlogged`. A page carries at most one, and only when a ruling on its note asks for it ([§3.5](#35-voice-and-form)). Session recaps are verbatim, and the landing page is site chrome, so neither may have one.

**Hidden pages.** The DM's `unlisted` and `sealed` rulings ([§5.11](#511-the-sync-report-and-portal-policy)) are the only source of `access`: the tooling sets it on every source, on every run, and removes it from any page no ruling names. A page with `access` lives at `hidden/<token>.md`, whatever its category, and nothing else does (`schema:slug`). The **keys file**, `assets/hidden.json`, holds the site's salt, the PBKDF2 iteration count, and, for each hidden page, its address, whether it's sealed, and the keys of its words. It never holds a word. The sync writes it after the final check, and commits it only when it changes.

**Categories** (a fixed list): `hero`, `party`, `ally`, `acquaintance`, `foe`, `deity`, `place`, `organization`, `item`, `event`, `lore`, `handout`, `session`.

**Heroes and parties.** Which notes are each campaign's heroes and party comes from the Policy's `party` rules ([§5.11](#511-the-sync-report-and-portal-policy)), not from Claude. The tooling applies them to the sources: a listed note's page becomes a `hero` page (or keeps `party`, for the party's own note) with that `campaign`, in `party/<campaign>/`. A hero or party page whose note no rule lists loses its `campaign`, and the schema check holds it. Disguises get no pages of their own: their notes get `exclude` rulings, and the hero's page mentions the disguise.

The vault's `Minor NPCs.md` becomes one page, *Minor Acquaintances*. Each entry is judged separately, and entries without evidence are left out.

### 5.2 Site

- **Stack.** Astro and Starlight at the latest stable versions, pinned in `package-lock.json`, on Node LTS. `astro.config` sets `site` and `base: '/iridian-portal'`.
- **Content loading.** Starlight's docs loader reads the sparse content checkout; the deploy step copies it into `src/content/docs/`, with no symlinks.
- **Rendering.** No custom Markdown dialect, because the compiler (§5.6) has already produced standard Markdown. A build-time guard runs the §5.9 page rules on every staged page and fails the build if a page is MDX, has a frontmatter field outside the schema, sits in the wrong folder, or contains an unresolved `[[`, a `[!secret]` or other DM-only marker, raw HTML outside a small allowlist, hidden markup, or an external link. A post-build check (`check-site`) reads the rendered HTML and refuses comments and other hidden markup, scripts, event handlers, URLs outside the site, and, inside the Markdown content area, any tag, attribute, class, or inline style that Markdown, Starlight, and Expressive Code don't produce.
  - **Session citations render as reference marks.** At build time, a Markdown plugin (`src/integrations/citations.mjs`, run by Astro's Markdown processor, Sätteri) turns each parenthesized session citation into a numbered superscript mark, wiki style, and adds a References list at the end of the page. A citation is a parenthesis holding only links to session pages; anything else, and every heading, is left as written. Marks number by first appearance, a session cited again reuses its number, and each mark carries the session's name as a tooltip. The sources keep `([[Session 3]])` next to each claim, so the compiler, the checks, the evidence rules (§3), and "Mentioned in" are unaffected. `check-site`'s allowlist covers the marks' classes, and a `title` only on a mark's link.
  - **Page effects.** A page whose frontmatter sets `effect` (§5.1) gets a visual effect, by CSS alone (`src/styles/portal.css`), with no JavaScript for the page's own look and no change to the page source, which stays plain Markdown. The page body component wraps the content in `<div class="portal-effect portal-effect--<effect>">`, outside `.sl-markdown-content`; "Mentioned in" stays outside the wrapper. Small HTML plugins for Sätteri mark what CSS can't select: `src/integrations/redactions.mjs` wraps every run of `█` outside code in `<span class="portal-redacted">`, on every page; `src/integrations/melt.mjs` wraps each letter of struck text in `<span class="portal-melt-char">`, only on pages whose effect animates it (all but `shifting`); and `src/integrations/shift.mjs` marks the page's own name, only on `shifting` pages (below). The text is unchanged, so search and screen readers read the real words. A source marks damage with the same three devices whatever the effect (struck text, `█` blanks, a warning callout), and each effect decides how they look. A sealed record shows no effect until it's opened. On the stained pages every text colour keeps 4.5:1 over the stains, and struck text is sharp and still on hover or focus. With `prefers-reduced-motion: reduce` nothing moves in any of them. `check-site` allows `portal-redacted`, `portal-melt-char`, `portal-name`, and `portal-shift-char` in the content area, and nothing else from the effects.
    - **`corrupted`** makes a record look as if it's decaying: struck-through text stays struck but is greyed, blurred, and faded, so readers pass over it, and its letters melt one by one, each on its own clock (it's sharp and still again on hover or focus); blanks twitch now and then, flashing vivid colours for a few frames; a caution aside gets scan lines and a colour split; and paragraphs soften now and then. Still, struck text is struck, faintly blurred, and faded, but legible, and the aside keeps its scan lines.
    - **`shifting`** is a name that won't hold still. The name is the page's title (with or without a leading "The") and its aliases, whole and in any case, wherever the page's text says them outside code. Each is wrapped in `<span class="portal-name">`, and each of its letters in `<span class="portal-shift-char">`; the page's `<h1>` gets the same marks from `PageTitle.astro`. In a callout's title or a link, both of which can be flex containers, the text around a name is kept in one plain `<span>`. Now and then a letter goes clear for a moment and a Greek one shows in its place, and once in a while the whole name slips for half a second. The glyphs are generated content with empty alternative text, picked by the letter's place and never by what it is. Still, the name has a faint double image; it also holds still in high contrast mode, and in a browser that can't give generated content alternative text.
    - **`scorched`** came through a fire: burned, uneven edges, darkest in the corners; a few embers rising from the bottom, behind the text and never past its edges; struck text charred, its letters catching one by one; blanks like holes with a glowing rim; a singed caution aside. Still, there are no embers and no flicker.
    - **`waterlogged`** has been soaked: faint tide lines and a cockle in the paper, behind the text; struck text washed pale, its letters running; blanks like blots where the ink lifted; a warped caution aside with a tide line across it; and now and then a faint ripple that passes down the page, a block at a time.
  - **Effects that spread.** An effect in `LINK_EFFECTS` (`src/lib/model.mjs`: `corrupted` and `shifting`) also marks every link to its page: in page text, "Mentioned in", the browse and landing pages, the sidebar, and search results, and on the title of its link preview card. A static endpoint (`src/pages/effects.css.js`) builds `/effects.css` from the compiled pages at build time, and every page loads it. Its rules select links by address, in each form a link takes, and the preview script puts its target's address on the card (`data-href`), so no markup changes. The looks are a template (`src/styles/effect-links.css`), one block per effect. For `corrupted`, a link's text has a faint two-tone split, and every 7 to 9 seconds, for two frames, a stronger one with a one-pixel jump (no jump in search results, whose links can't be positioned without shrinking their click area). A card is a quick read, so its title first glitches about 1.5 seconds after the card opens, then keeps the same cycle. For `shifting`, a link's text has a faint double image, and every 8 to 9 seconds a short shiver, with the same rule for search results and the same timing on a card. A link's colour, underline, focus ring, and hover state don't change, and with `prefers-reduced-motion: reduce` only the faint split or double image is left. On a page with such an effect, a bundled module (`src/scripts/tab-decay.js`) changes the tab's title while the reader is on another tab, never the site's name, and restores it exactly when they return: a corrupted title loses about a third of its letters to blanks, and a few of a shifting one's swap for glyphs. `check-site` checks the stylesheet: it loads nothing, every address in it is a built page that shows its block's effect, in one of the exact forms, and every built page with such an effect is listed in every form.
- **Hidden pages** ([`docs/specs/hidden-records.md`](docs/specs/hidden-records.md)). An **unlisted** page or a **sealed** record is published at `/hidden/<token>/` (16 random characters) and listed nowhere: not in the sidebar, search, browse pages, the landing page's recent pages, "Mentioned in" (in either direction), link previews, or `effects.css`.
  - **Secret doors.** Any link to a hidden page in a page's text. CSS alone styles it, by its address: it takes the colour of the text around it, with no underline, and keeps the pointer cursor and the focus ring. A screen reader announces it as a link. A door can sit inside a `█` blank. The landing page never has one: the compiler prints plain text there (§5.6).
  - **Words of power.** `src/lib/hidden.mjs`, shared by the sync, the build, and the browser (Web Crypto, no dependency), compares a word by its letters and digits alone (Unicode-folded, in lowercase, without accents, spaces, or punctuation; 5 to 80 of them). A word's key is PBKDF2-SHA-256 of that, with the keys file's salt and 200,000 iterations. A static endpoint (`src/pages/words.json.js`) builds `/words.json` from the staged keys file: the salt, the count, and one entry per word, which is the page's address under AES-256-GCM with that word's key. The IV is the first 12 bytes of HMAC-SHA-256 of the text under the key, so a build is repeatable. Entries are sorted and all one length, and say nothing without a word. The file is always written, even empty.
  - **In the search box,** `src/components/Search.astro` adds a bundled module (`src/scripts/words.js`) to Starlight's search. When the reader stops typing, it derives a key and tries the entries. On a match, a special result ("Something answers.") appears above Pagefind's, with a link to the page. Following it keeps the key in `sessionStorage`, so a sealed record opens on arrival. Pagefind's own results are never touched, and nothing is sent anywhere.
  - **Sealed records.** Astro builds one in plain text, with its seal (`<div class="portal-seal" data-seal="<token>">`) outside the content area. After `check-site`, `scripts/seal.mjs` cuts out the content area's HTML, encrypts it under the record's one key, and writes `dist/sealed/<token>.json`, leaving the content area empty. `check-site --sealed` then checks the site as it will be served, and only then is it uploaded. The reader sees the title, badges, description, and a wax seal; a bundled module (`src/scripts/sealed.js`, only on sealed records) builds the prompt, opens the record with the right word, and keeps it open in that tab. This is the one place the portal sets `innerHTML`: the HTML is the site's own build output, already checked, and GCM authenticates it. A sealed record can't hold images, downloads, or skill trees (`sealed:media`), since each is a public file of its own.
- **Navigation.** The sidebar is generated from the folders; empty groups are hidden. Each campaign has a session index built from session frontmatter, at `/sessions/main/` and `/sessions/prison-break/`. Each session page has previous and next links within its campaign; other pages have none.
  - Each campaign's sidebar group lists, in order: its party page, its heroes ("The Party" for the main campaign, "The Heroes" for Prison Break), and its sessions. The route middleware (`src/route-middleware.mjs`) lifts the party page out of the heroes group and drops a heroes group left empty. URLs and folders are unchanged.
  - The first "On this page" entry, the link to the top of the page, carries the page's title rather than Starlight's "Overview", since most pages open with an `## Overview` heading of their own.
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
- **The Iridia look** (M7):
  - a theme (`src/styles/`): an iridian and brass palette, dark (ink) and light (parchment) modes with every text colour at least 4.5:1, a book face for headings and reading text, and no web fonts, so nothing loads from elsewhere;
  - component overrides (`src/components/`): the header title with an inline-SVG emblem; badges under each title (category, a place's region, a hero's or party's campaign, a session's campaign and act) and "Also known as" for aliases; and the page body, which adds "Mentioned in" (backlinks from the compiled links, sessions first) after the content. They sit outside `.sl-markdown-content`, so `check-site`'s content allowlist still covers exactly the compiled Markdown;
  - the **landing page**: the latest session of each campaign, The Story So Far, each campaign's party page and heroes with portraits (a monogram without one), tiles for each browse page and session index, and the eight most recently updated pages (from `lastUpdated`);
  - **portraits**: a page whose body opens with an image shows it as a portrait, by CSS alone; the landing page uses it for the hero's card;
  - **browse pages** at `/browse/<group>/`: People (by category), Places (by top-level region), Organizations, Items, History, Lore, Handouts; a group with no pages has none;
  - all of it computed from the compiled pages at build time (`src/site/catalog.mjs`), so it shows nothing the pages don't.
- **Performance budget**, in `check-site`: each HTML page under 250 KB, each optimized image under 300 KB, each download under 10 MB, each skill tree icon under 40 KB and each tree's icons under 1 MB, the link preview index under 150 KB, and the site's CSS (with `effects.css`) under 150 KB and JavaScript under 200 KB in total, uncompressed. Pages must work at 360 px wide with no horizontal scroll.
- **Collapsed asides.** A Markdown plugin (`src/integrations/collapsible.mjs`, on Sätteri, ahead of Starlight's asides) renders a `{collapsed}` aside (§5.6) as a native `<details>` with the aside's classes, closed until the reader opens it, with no JavaScript. Its summary is the title, with a chevron instead of Starlight's icon (which Starlight doesn't export). `check-site` allows `details`, `summary`, and `portal-aside--collapsed`.
- **Link previews.** Pointing at, focusing, or tapping a link in a page's text (`.sl-markdown-content`, on compiled pages other than the landing page) shows a card with the target page's title, first badge, one-line description (a session's summary), and portrait thumbnail. A static endpoint (`src/pages/link-previews.json.js`) builds `/link-previews.json` from the compiled pages at build time, with only those fields, so a card shows only what its target page already shows (§3.2, §3.5). A bundled module (`src/scripts/link-previews.js`) fetches it on the first interaction and builds one popover card, appended to `<body>`, with `textContent` only. Citation marks, the References list, heading anchors, same-page anchors, downloads, and links to the current page get no card; "Mentioned in", browse lists, the landing page, and the sidebar have none. On a mouse, the card opens after a short hover; on a keyboard, on visible focus, closing on blur or Escape; on touch, the first tap previews (with an "Open page" link) and a second tap navigates. `check-site` checks the index: every key a built page, only the allowed fields, each title matching its page, each description the page's own or text a built page shows, each thumbnail a hash-named `_astro/` image that exists.
- **Downloads** (§5.6) are served from `downloads/<hash>/<page>.<ext>`. A download link reads as a brass-edged button, by CSS alone. The build guard refuses anything else in the staged `public/downloads/`, and a download a page links that isn't there; `check-site` does the same on the built site.
- **Skill trees** (§5.6; [`docs/specs/skill-trees.md`](docs/specs/skill-trees.md)). Staging copies each `assets/trees/<hash>/tree.json` to `src/content/trees/<hash>.json` (not served: the page shows all of it) and its icons to `public/trees/<hash>/`. A Markdown plugin (`src/integrations/skill-trees.mjs`, on Sätteri, ahead of Starlight) replaces each `skill-tree` directive with static HTML built from the staged tree, matched against the tree schema (`src/lib/skill-tree.mjs`, shared with the checks):
  - a **totals line** (`Ember 3 · Frost 1 · 4 of 18 skills taken`: each resource's value, once per taken skill whatever its points, as the tool's own stats summary adds them, leaving out resources none grants; a value must be a plain integer, so the tool's formula values, `10%` or `[5 * CurrentPoints]`, are `trees:unreadable`);
  - one **SVG** in a frame: connections straight from centre to centre, as the tool draws them, trimmed at the rings, with an arrowhead path at the target (dashed when dotted), and each skill a ring and its icon. A skill is **taken** (it has points; a thick brass ring with a glow), **available** (no points, and no parents or its prerequisites met, `one` or `all`; a thin iridian ring), or **locked** (a thin dashed ring, the icon dimmed and, written so by the sync, greyscale); state is never colour alone, and every ring meets 3:1 in both modes. A connection is **lit** (both ends taken; brass), **open** (source taken, target available; iridian), or **dim**. A skill whose image was one of the tool's own icons shows a monogram. The SVG is as wide as the column, never narrower than 80% of the tree's own size nor wider than it; below that, the frame scrolls sideways, and the page doesn't;
  - a collapsed native **list** of every skill (name, state, values, description), top to bottom then left to right, which is the SVG's tab order too. It's what search, screen readers, and readers without JavaScript see, and the tooltip's source.
  
  A bundled module (`src/scripts/skill-tree.js`, loaded from the page body component only on a page with a tree) shows a **tooltip** card with a skill's name, values, and description, built with `textContent` from the list: after a short hover; on visible keyboard focus (closing on blur or Escape); on a tap (another skill's tap moves it; a tap elsewhere, a scroll of the page or the frame, or Escape closes it). Tall descriptions scroll inside the card. The card, its look, and its placement are shared with link previews (`src/scripts/card.js`, the `portal-card` class). The build guard refuses anything in the staged tree folders but schema-valid `<hash>.json` trees and the `<n>.webp` icons they name, a missing icon, a tree or icon no page shows, and a directive naming an unstaged tree. `check-site` allows, inside a `figure.portal-tree`, only the plugin's markup (its elements, `portal-tree*` classes, its attributes with well-formed values, `portal-tree-<hash8>-<n>` ids, icons only at `<base>/trees/<hash>/<n>.webp` that exist, and one inline style, `--portal-tree-min:<n>px`, on the SVG), and fails on a tree folder no page shows. Budget: each icon under 40 KB, and a tree's icons under 1 MB.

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
- **The Policy** appears in the sanitized view as its parsed ruling lines only, including the rulings merged from notes' frontmatter, and without `real-names`, `known-folder` (folder names can be spoilers), or rulings that name a hidden `DM Notes/` note (§5.11). Notes keep only the sanitizer's own frontmatter fields, so their `portal_known` and `portal` lists never reach the sanitized view as such.
- **Handouts:** a `DM Notes/` note that a `publish verbatim` ruling names becomes a note of kind `handout`, holding only its text: what follows the first thematic break (`---`) that stands after a blank line, without callouts, `Source:` or `Status:` lines, and italic-only or provenance lines at its start and end. A handout with no such break isn't published (`files:handout-unsplit`).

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
4. `known` rulings: in `Portal Policy`, or as `portal_known` entries in the note's own frontmatter.
5. **Policy global rules:** `known-names:` lists names explicitly, and `known-folder:` names a vault folder (`known-folder: Characters/Deities/Prime Deities`). A folder is expanded from the raw tree at step 1, so folder names never reach the generator. A plain `known-names` name goes to the one note that has it as a title or alias, or to none when several share it; a labeled `known` ruling settles that case.

**Structural titles.** The registry file also lists the structural titles (index and session note titles), which are never hidden names. Bare links to them, such as a session citation `([[Session 27]])`, pass.

**`DM Notes/` titles are never registered from any source**, so they always stay on the hidden-name list (except allowlisted handouts, under their published titles). They're dropped at step 3 as well as at `finalize`, so the generator never sees one as known. A `DM Notes/` title that is also an ordinary phrase trips the hidden-name check wherever the phrase is used; the vault's convention is a `PRIVATE - ` prefix on such titles.

**The hidden-name list** is every vault note title and alias, including `DM Notes/` titles, minus the registry. It leaves out structural titles (index notes such as the home note and the session index, their aliases, and session-note titles), because those are vault plumbing, not names. A labeled link's *target* never enters the registry just by appearing in a recap; only its label does.

A registered variant doesn't make other forms of the same name known. A full name stays hidden when the party only knows part of it: if recaps give only a first name, the first name is registered and the full name is not.

**Matching details.**

- A single capitalized word at the start of a sentence doesn't register, because any word is capitalized there.
- A link's label registers only if it has a capitalized word.
- Words from a link's text count only toward names of the note the link points to. So `[[Some Person|First]] Last` registers "First Last", but a label never registers another note's name.
- Where matches for different notes overlap, the longer one wins, then the exact one beats one found by plural folding. Notes that still tie on the same words register neither.
- Session Index rows count only for played sessions.

**Per-note hidden names.** A name is hidden unless it is registered for that very note (`registry.knownFor(name, note)`). A name registered for one note (or for no note) doesn't unhide another note's name. Titles, aliases, and bare links are checked the same way. The registry script has two steps: `build` (step 3, sanitized view only) and `finalize` (step 5, raw vault: it drops `DM Notes/` names and adds every session and index title to the structural list). Candidates go in a separate private file, not in the registry.

**Bootstrap.** In M3, the registry script prints the hidden-name list and the source-3 candidates for the DM, **privately**. The DM approves bulk `known` lines once, instead of answering hundreds of holds one at a time.

**Who gets what.** The registry goes to the generator, the compiler, the checks, and the auditor. In the CI sync, the hidden-name list is built only after the generator exits (step 5), and never goes to the generator. An interactive session already has the raw vault, so its helper shows each note's known and hidden names, to keep them off the page ([§5.14](#514-interactive-publishing-portal-page)).

### 5.6 Link and page compiler

`scripts/compile.mjs` is deterministic. It turns every page **source** in the state repo's `sources/published/` into a compiled page in the content tree, on every run:

- **`[[Target|label]]` links** resolve privately through the manifest's map from vault note to slug. A link to a published page becomes a site link with the label as its text. Any other link becomes the plain label. A heading target (`[[Target#Heading]]`) becomes an anchor only if that heading exists on the compiled target page. Otherwise the anchor is dropped, so vault heading names never reach URLs.
- **Bare `[[Target]]` links** resolve the same way when `Target` is a registry name. Otherwise they're a **check failure** that holds the page. Verbatim recap pages are exempt: they were read aloud, and a recap's bare links already put their targets in the registry.
- **Links to hidden pages** (§5.2) resolve like any other, to the hidden address, with two exceptions: a link on the landing page becomes its label, and a heading target on a sealed record is dropped, since the address would show the heading.
- **Same-page links.** A bare `[[#Heading]]` prints the heading's text, so it is a failure unless that heading is on the compiled page.
- **Callouts** (`> [!note]`, `[!tip]`, `[!warning]`, and Starlight's `[!caution]` and `[!danger]`) become Starlight asides; `[!warning]` becomes a caution aside titled "Warning". A folded callout (`[!warning]- Title`) becomes a collapsed aside, `:::caution[Title]{collapsed}` (§5.2). A callout runs while lines start with `>`, plus CommonMark lazy-continuation lines. Any `[!secret]`, and any other callout type, is a failure.
- **Image embeds** (`![[file.png]]`, by name or path, with or without a `|size`; `scripts/lib/images.mjs`):
  - an **image index** of the raw vault's images (`png`, `jpg`, `webp`, `gif`), built at step 5 with the Policy's `image` rulings. It holds vault paths, so it stays private (local mode writes it to the work folder for the interactive helper);
  - an image in a `DM Notes` folder or a dot folder is never published, and neither is a byte-identical copy of one, or of a held image. **Battle maps are held by default**: any path word that is or ends in "map", or is "battle", "combat", "encounter", "grid", or "tactical";
  - a page may embed only an image its **own note** embeds in the sanitized view, compared by the file each resolves to (`images:not-in-note`);
  - a publishable image becomes `![<page title>](../…/assets/images/<hash>.<ext>)`, relative to the page. The alt text is the page title, never the file name. An image that is held, hidden, missing, ambiguous, unreadable, or over 25 MB holds the page (`images:*`, a formatting code, so the page reverts), except on a handout, which drops the image and keeps its text. A source that writes a Markdown image itself is held;
  - the sync writes each image the final pages use to the content repo as `assets/images/<hash>.<ext>`, resized to at most 1600 px and re-encoded, which drops all metadata, and removes assets no page uses. The hash covers the source bytes and an encoder version, so an asset is never rewritten in place;
  - Astro optimizes each image again at build time, into hash-named WebP files with a `srcset`;
  - with no index (the CI generator's check), embeds are stripped, as before M7. Images in recaps still make a session non-verbatim (§5.4).
- **Downloadable files** (`[[Book.pdf|Download the PDF]]`, a PDF or EPUB, linked or embedded; `scripts/lib/files.mjs`, with the index in `images.mjs`):
  - the same index lists them, with what the checks can read of each: an EPUB's text entries in full (with attribute values and entry names), and a PDF's information dictionary and XMP metadata, compressed object streams included. A PDF's body text isn't read: it's stored as font glyph codes;
  - a file is **held unless a `file <name>: publish` ruling names it**; one in a `DM Notes` or dot folder is never published, and neither is a byte-identical copy of a held one. A file over 10 MB, or one that isn't what its extension says, isn't published (`files:too-large`, `files:unreadable`);
  - a page may link only a file its own note links or embeds in the sanitized view (`files:not-in-note`). A link becomes `[label](<base>/downloads/<hash>/<page>.<ext>)`, named after the page's slug, never the vault file; a bare link's label is the page title and the type (`Book (PDF)`). A held, missing, or ambiguous file holds the page; a handout leaves the link as its label. A source that writes a link into the downloads itself is held (`files:markdown`). With no index, a file link is its label;
  - the sync copies each linked file, as it is, to the content repo's `assets/files/<hash>/<page>.<ext>`, and removes files no page links. Staging copies them to the site's `public/downloads/`, which the build serves as they are.
- **Skill trees** (`![[Tree.json]]`, a Skill-Tree-Maker export; `scripts/lib/skill-trees.mjs`, with the index in `images.mjs`; [`docs/specs/skill-trees.md`](docs/specs/skill-trees.md)):
  - the same index lists every JSON file in the vault. One with `FullData.skills` and `FullData.connections` arrays is read as a tree; any other is `unreadable` (`not-a-tree`). One in a `DM Notes` or dot folder is never read or published, and neither is a byte-identical copy of a held tree;
  - **only `FullData` is read**, and of it only what a drawing needs: each skill's id, name, description, position (its top-left corner), size, icon, points, and resources (name and value); each connection's ends and dash; the tree's mode. A connection's control point is ignored: the tool keeps one but never draws or updates it, so connections are straight, as in the tool. News, account state, the background, image file names, and editor state never leave the reader. It **fails closed**: malformed data (bad shapes, a duplicate id, a connection to an unknown skill, a cycle, no skills or more than 200, a non-integer resource value, a name over 80 characters or a description over 4,000, control characters) is `trees:unreadable`; a feature the portal doesn't draw (`mutuallyExclusive` connections, exclusive skills, required points or an old export's `damage`, a mode other than `one` or `all`, or a per-skill prerequisite override, which the tool stores but its own point rules ignore) is `trees:unsupported`, naming it; output that doesn't match the tree schema is `trees:unreadable`, so it holds one page and never reaches the guard; an icon that isn't a PNG, JPEG, or WebP that sharp can decode (an SVG is refused, whatever its data URI says) is `trees:icon`; a file over 10 MB is `trees:too-large`;
  - the reader **normalizes** it: coordinates moved so the bounding box starts at 24 px, with 24 px of padding; skills ordered top to bottom, then left to right; descriptions as plain-text paragraphs; points clamped (0 to the maximum, the maximum 1 to 99); each icon resized to twice its drawn size (at most 220 px), cut to a circle, greyscale if the skill is locked, and re-encoded as WebP (no metadata), named by its position (`<n>.webp`). Its hash covers the normalized tree, each icon's source and greyscale flag, and an encoder version, never the encoded bytes (they can differ with sharp's build, and the DM's machine and CI must agree);
  - a tree is **held unless a `tree <file>: publish` ruling names it**. A page may embed only a tree its own note embeds in the sanitized view (`trees:not-in-note`), on a line of its own (`trees:placement`): it becomes `::skill-tree{tree="<hash>"}`, in a paragraph of its own. A held, missing, ambiguous, or unreadable tree holds the page (a formatting code, so the page reverts), except on a handout, which drops it; a plain link to a tree (`trees:link`), a directive written by hand (`trees:markdown`), and a tree on the landing page (`trees:page`) hold it too. A recap's tree embed is dropped. With no index, the embed is dropped;
  - the sync writes each tree the final pages show to the content repo as `assets/trees/<hash>/` (`tree.json` and its icons), and removes trees no page shows. A changed tree gets a new hash, so its page's `lastUpdated` changes and nothing is rewritten in place.

Because compiling is repeated in full every run from `sources/published/`, publishing, renaming, or removing a page updates every link to it **without any Claude work**. Renamed and deleted vault notes are handled the same way: the page is moved or removed, and links are recompiled.

The compiler sets `lastUpdated` only when a page's compiled body actually changes. The sync skips the content push when no compiled file changed, so quiet nights don't touch the content repo.

### 5.7 Private state and work queue

The private state repo, `iridian-portal-state`, holds the bookkeeping that **both paths share**. An interactive refresh records a run (mode `local`) as the CI sync does, its content commits carry the same `Portal-Sync-Run` trailer, and an interactive decision writes the same manifest entry, source, and held items. So either path takes up where the other left off.

```
iridian-portal-state/
├── manifest.json     # one entry per sanitized vault note
├── state.json        # last synced vault, tooling, and content SHAs; the work queue; last run's raw hashes; the published sources' hash; run history; measured usage
├── pending.json      # for each pending source: the note's hash when it was generated, and the run
├── sources/
│   ├── published/    # last approved source per page (vault-style wikilinks); compiled to content main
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

A **hidden page's** slug is `hidden/<token>` (§5.2). The tooling makes the token when the page is first hidden, and the manifest keeps it, so a retitle or a change from unlisted to sealed doesn't move the page. A page that's listed again moves to its usual slug, and gets a new token if it's hidden once more, so an old address stops working for good.

**What goes on the queue:**

- notes that are new, or whose `sanitized_hash` changed;
- notes linked from any recap published this run, because a reveal may live in the recap rather than the note;
- notes named by a new or changed Policy ruling, wherever it's kept (the Policy file or the note's frontmatter);
- items from a `requeue` input;
- removed or renamed notes. These are handled deterministically and need no Claude.

**Audit-only queue.** A note whose `raw_hash` changed but whose `sanitized_hash` didn't goes on the **audit-only** queue. A callout edit can make a published claim wrong ("this history is a lie"). The auditor re-checks the page without regenerating it.

**Gate** (step 2): the run continues if the sanitized view changed, the generator's queue holds work the current generator can take, pending sources are waiting, the Policy changed, the tooling SHA changed, content `main` moved since the last run (or its last push failed), the published sources differ from what the last run wrote (`sources`: `state.json`'s `published_hash`, so a hand-edited source is rebuilt), an image, downloadable file, or skill tree outside `DM Notes` and dot folders changed in the vault (`media`: `state.json`'s `media_hash`, so a point spent in a tree is published with no note changed), or a `requeue` was asked for. Otherwise it exits in seconds. Runs after only DM-only edits cost nothing. With a budget of 0, the queue alone doesn't open the gate.

The queue is also the interactive path's to-do list: `/portal-page` takes its next note from it, in the same priority order ([§5.14](#514-interactive-publishing-portal-page)).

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
- **While the auditor is deferred** (M6), a stub auditor returns "pass", and PR mode is mandatory, so the DM's PR review stands in for the audit.
- **Measured usage.** Only real Claude runs are measured (`usage.measured`); stubs and failed batches aren't. The per-note estimate comes from the measurements, with a 10k-token floor; the default is 40k tokens a note.

Together, these mean no unaudited page is ever published, and no paid generation work is thrown away.

An interactive decision skips `pending/`: the DM has already approved the page in the session, so it goes straight to `sources/published/` ([§5.14](#514-interactive-publishing-portal-page)).

### 5.8 Generator skill (`/sync-portal`)

The CI sync's generator. The skill lives at `.claude/skills/sync-portal/SKILL.md`; the full policy (§3) is in the portal repo's `CLAUDE.md`. The wrapper is `scripts/lib/generator.mjs`.

**How it's called.** The orchestrator, `scripts/sync.mjs`, invokes the CLI once per **batch** of 1–3 related queue items, as `/sync-portal <batch folder>`, under the lockdown in [§4.4](#44-claude-in-ci). That keeps context small and lets it meter usage between calls from the JSON `usage` fields.

**The batch folder** (`work/scratch-gen-<n>/`) holds `batch.md` (the items, their reasons, the rulings that name each, and the notes each links to), the registry, the generator's previous source for each item, and the check's inputs: every published source, a manifest reduced to status, slug, and rename, and the sanitized view's names.

**What Claude gets for each batch:**

- the items and why they were queued;
- the sanitized notes for those items, plus the session pages and notes they cite (to gather evidence);
- the registry;
- `Portal Policy`;
- its own previous source for the page, if any;
- for items being reconsidered after a hold, the DM's ruling text, but **not** the auditor's evidence.

**What it writes:**

- A page **source** in `out/` (vault-style wikilinks, the §5.1 frontmatter minus `lastUpdated` and `campaign`), or an exclusion.
- `out/decisions.json`: per note, `publish`, `exclude`, or `hold`, a short reason, and `held` questions with proposed rulings. Questions about a page it publishes are **open questions**: held items marked `partial`, which don't hold the page.

**Rules:**

- It may run the **generator-mode check** (schema, structure, links, registry), but never the hidden-name or real-name checks. Those would act as an oracle that shows it hidden names.
- It never invents content. The vault's "never invent canon" rule applies; it may summarize and rephrase only evidence-backed material.
- A note's own aliases in the sanitized frontmatter aren't evidence that the party has heard them.
- The landing page is generated from `Where Things Stand` like any other note, under the same evidence rules. A decision to exclude it becomes a hold, and the page stays.
- A note left undecided stays on the queue. After three failed attempts (an undecided note or a failed call), it's held.

**Budget.** The run's budget is a token and time cap. A fixed fraction (40%) is reserved for the auditor. The default is 1M tokens a run, at the measured cost per note (§5.7). A budget of `0` is a run with no Claude: it sanitizes, publishes sessions, applies Policy exclusions, names, and party rules, compiles and checks every page from the state's sources, and rebuilds the PR. It leaves the queue alone.

### 5.9 Deterministic checks

`scripts/check.mjs` runs on compiled pages after step 6. Any failure **holds the page**, and a held item is recorded. A page held for a formatting problem reverts to its last published version, or is dropped if new. A page held for a possible leak (a hidden bare link, a `[!secret]`, a hidden or real name), or whose manifest entry no longer publishes it, is always dropped, because its last version may hold the very thing that is now hidden. A reverted page is checked again like any other.

| Check | Fails when |
| --- | --- |
| Schema | Frontmatter doesn't match; a category is unknown; two pages share a title or an alias |
| Structure | A `[!secret]`, "DM Only", "DM Notes", "Planning" (a heading containing the word, a `[!planning]` callout, `(planning)`, or `Planning:` at the start of a line), or "(DM only)" marker appears; a raw, escaped, or entity-encoded `[[` survives; a callout survives; a vault path or tag appears; raw HTML outside a small inline allowlist, any line that could open an HTML block, or comment-like markup (`<!…>`, `<?…?>`) appears (a `<` after an odd number of backslashes is literal text); code is ambiguous (an escaped backtick, an unclosed fence, `:::` inside a fence); an unknown directive (a leaf directive other than a skill tree's, alone in its paragraph), or a Markdown image other than the compiler's form (`![<title>](../…/assets/images/<hash>.<ext>)` at the page's own depth, with no backslash or bracket in the alt text), appears |
| Links | A bare link targets a non-registry name; an internal link or anchor doesn't resolve; a link is external or relative, has a title, or is reference-style |
| Registry | A title or alias isn't a registry name and looks like a name (capitalized words matching any vault note title or alias); a bare link targets a non-registry name |
| Proper nouns (*warning*) | A capitalized proper-noun phrase in a generated page is neither a registry name nor inside a cited clause (a sentence or item that links to a session page). These are usually district, ship, or event names that aren't note titles. Warnings don't hold the page by themselves. They go to the report, and to the interactive session's `check` output; from M6, into the auditor's evidence bundle, where the auditor must rule on each one. |
| **Hidden names** | A hidden-name-list entry appears as a whole word anywhere in a non-recap page: title, description, aliases, summary, region (as words), or body, with link destinations left out. Names are matched as a reader sees the text: entities decoded, emphasis and allowed tags dropped, hyphens splitting words, and both with markers dropped and as spaces. A hidden name inside a registered name of the same note (a first name inside a known full name) isn't a hit. A hidden name the party knows for *another* note is a warning (`warning:shared-name`) on other pages, and holds its own note's page. |
| **Real names** | An entry from the real-name list appears anywhere, recaps included. The list is built from the vault's `player:` values plus a private Policy list (the DM, co-authors, and guest players). A real name matches only where each of its words is capitalized in the text, so a name that is also an ordinary word doesn't hold a page; a sentence-initial word still counts. |
| Hidden pages | A page with `access` isn't at `hidden/<token>`, or a page there has none (`schema:slug`); a sealed record has an image, a download, or a skill tree (`sealed:media`); a sealed record's note doesn't have exactly one usable word (`access:sealed-word`). The last two drop the page. So does any failure of a page whose last compiled copy has a different `access` from its ruling: a page that's newly sealed never comes back as its readable copy. A source that sets an `access` the rulings don't is a warning to its writer (`access:unruled`). |
| Images | An embedded image is held, hidden, missing, ambiguous, unreadable, or not the note's own; a page refers to an asset the image index doesn't publish; an image's alt text isn't the page title. An image reads as nothing to the name checks where it stands, and its alt text is checked separately. |
| Skill trees | An embedded tree is held, hidden, missing, ambiguous, unreadable, unsupported, has a bad icon, isn't the note's own, isn't alone on its line, or is linked rather than embedded; a page shows a tree the index doesn't publish now (`trees:missing`), the same tree twice, or a tree on a session page or the landing page; a skill's text holds a wikilink or Markdown link, a URL, markup, or a DM-only marker (`trees:text`). The tree's text (skill names, description paragraphs, resource names) is part of the page's for the vault-path check, and, in full mode, for the hidden-name and real-name checks, read as page text (`trees:hidden-name`, `trees:real-name`; both drop the page, as possible leaks, and so does `trees:text`). Issues name the skill (a real-name hit by its position only). |
| Files | A linked file is held, hidden, missing, ambiguous, unreadable, too large, or not the note's own; a download link isn't to a file the index publishes (`files:missing`), isn't in the compiler's form (`files:link`), or isn't named after its page (`files:name`). In full mode, what the checks can read of each linked file meets the hidden-name and real-name checks, as the page's own text does (`files:hidden-name`, `files:real-name`; both drop the page, as possible leaks). |

Named entities outside a plain set (`&Eacute;`, `&ZeroWidthSpace;`) are refused (`structure:entity`), in the checks and the build guard, since they could spell or split a name. A held item from the checks carries a question and a proposed ruling: a `known name` ruling for a hidden name, or "leave it out" for a `DM Notes/` title, which no ruling can make known.

**Generator mode** runs only the schema, structure, links, and registry checks. The schema check also requires each page's path to be its category's folder (plus region, act, or campaign) and its slugified title. The CI generator's check (`scripts/generator-check.mjs`) runs it with an empty folder list.

**Full mode** runs everything. In the CI sync it runs only after the generator exits. The interactive helper's `check` runs full mode on every draft, since the session already has the raw vault, so the hidden-name check is no oracle there ([§5.14](#514-interactive-publishing-portal-page)). The vault-path check leaves out a place's `region` value, which is taken from the vault folder by design.

**Leak sweep** (deferred with M6; step 9, private): searches the **public portal repo**, including file contents, commit messages, and branch names (not commit author fields), for hidden names and real names. It matches with the registry's normalization, which is case-folded. It also searches the portal repo and the compiled content for 8-word shingles that appear only in the hidden corpus.

- Any hit not covered by the sweep allowlist in the Policy (`sweep-allow: <term>`) blocks publishing. Generic words that happen to be vault titles go on the allowlist.
- A **clean sweep** means zero hits outside the allowlist. The first sweep, in M6, must be made clean by fixing or allowlisting every hit, so nothing already in the repo becomes an accepted baseline.
- Commit authors are left out because the DM's own name is the public repo's commit author.
- The report names the file and line, which is fine because the report is private.

The sweep is the mechanical version of "nothing secret enters the public repo".

A private **preflight `astro build`** runs on the compiled content tree, so build errors surface in private logs, never in the public build.

### 5.10 Auditor skill (`/audit-portal`)

> **Deferred** (§2, 2026-12-02) until the DM wants unattended publishing again. Until then the DM is the auditor: in the interactive session, or reviewing the sync PR. This section is the design for when it returns.

The auditor lives at `.claude/skills/audit-portal/SKILL.md`. It runs as a fresh, read-only Claude session for each changed or audit-only page, in batches.

**What it gets** is a deterministic **evidence bundle** per page:

- the raw source note, callouts included;
- the raw text of the notes that note links to;
- the vault's campaign-truths notes (`DM Notes/Campaign Truths/`);
- the recap index;
- the registry;
- `Portal Policy`;
- the compiled page and its diff against the last published version;
- any deterministic check warnings (proper nouns and shared names), and the `auditor-confirm` candidates (§5.5).

It may also `Read` and `Grep` the raw vault.

Pages the DM approved in an interactive session, or edited through `/portal-review`, have already had their audit. M6 decides whether such sources are audited again when the auditor returns; they reach `sources/published/` without passing through `pending/`.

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

**Report** (CI sync only). Once a run's gate has opened and the generator has finished (before step 5), the sync reserves a comment on a single pinned issue in the **private vault repo**, *Portal sync report*, and fills it when the run ends (or says the run stopped). A comment covers:

- pages published, updated, and removed, with site links;
- notes excluded on first sight, and Policy exclusions;
- **held items** and **open questions**, with the question and proposed ruling for each, and a count above each list. An item whose note is still queued after a Policy change is marked ⏳ ("waiting to be regenerated after a Policy change"): a held item stays open until its note is regenerated, so without the mark a question a new ruling already answers would look unanswered;
- check failures and warnings (and, from M6, sweep failures);
- how many pages are hidden, how many of those are sealed, and how many words they have, never a word;
- the vault hygiene list (below), when it changes;
- queue depth, budget used, failed batches, and each batch's usage;
- the PR's status, and token-expiry warnings.

Off-mode runs post a report too, marked as such. When the run pushed content, the report waits up to 10 minutes for the portal deploy it started and gives its result. Long reports are split into several comments to stay under GitHub's 65,536-character comment limit. Excerpts of DM material may appear, because the repo is private.

An interactive session reports in the session itself, and records its decisions in the state like a run (§5.14).

**The Portal Policy** is the DM's rulings, in two places that the tooling reads as one:

- **`DM Notes/Portal Policy.md`**, a vault note with the standard DM banner. It holds the **global rules**, and may hold note rulings too.
- **A note's own frontmatter**, for rulings about that note, next to what they unlock. This is where the interactive skills record them. Two lists, every entry a quoted string: `portal_known` (names the party knows for the note) and `portal` (rulings about it; `"#Section: …"` for a section). The keys are snake_case, exactly: the frontmatter reader takes no hyphens, and a hyphenated key stops the run.

```markdown
## Global rules
- common: The public lore of the Prime Deities is common knowledge.
- known-folder: <a vault folder whose notes' titles the party knows>
- known-names: <names, comma-separated>
- party: [[Some Hero]], [[Another Hero]], [[The Party Note]]
- party prison-break: [[A Prisoner]]
- real-names: <names that must never appear>
- sweep-allow: <generic word that is also a vault title>

## Rulings
- [[Some Character]]: backstory known as of [[Session 29]]
- [[Some Place]]: exclude
- [[Some Character]]: known name
- [[Some Place]]#Description: publish
- [[Some Handout]]: publish verbatim (given in [[Session 37]])
- [[Some Place]]: unlisted
- [[Some Letter]]: sealed
- [[Some Letter]]: word a phrase the players must find
- image Some_Map.png: publish
- tree Some_Tree.json: publish

> [!secret]- Reasons (DM only)
> Free-text notes and pasted report questions go here. The sanitizer strips this callout, so its contents never reach the generator.
```

```yaml
# In Some Character's own frontmatter: the same kinds of ruling
portal_known:
  - "Captain Venn"                # = - [[Some Character|Captain Venn]]: known name
portal:
  - "#Physical Description: publish"   # = - [[Some Character]]#Physical Description: publish
  - "backstory not revealed in play (sections: History)"
```

**Merged at the vault reader.** `readVault` (`scripts/lib/vault.mjs`) appends each note's entries to the Policy note's text as the ordinary lines they stand for, under one heading, in path order. The sanitizer, the registry, the queue's ruling diff, and the generator all read that one Policy. A ruling moved from the file into its note produces the same line, so it re-queues nothing. Rulings with no Policy note to hold them stop the run (`note-rulings-without-policy`), since an ignored `exclude` would publish. An entry that can't make a well-formed line is dropped. A reason worth keeping goes in the note's DM-only callout, never in an entry: entries are shown to the generator.

**The grammar.** The parser keeps only top-level bullets that match it and drops everything else, including lines in callouts, quotes, fences, and nested lists. Link targets may be titles or vault paths.

- **Global rules:** `common:` (common knowledge, §3.2), `known-folder:` and `known-names:` (§5.5), `party:` and `party <campaign>:` (each campaign's roster, §5.1; the first rule that lists a note wins), `real-names:` (a comma- or semicolon-separated list), and `sweep-allow:`.
- **`known`:** `- [[Note]]: known name` registers the note's title, and `- [[Note|Alias]]: known name` registers the label. Obsidian doesn't resolve a bare link to an alias, so aliases take the labeled form. `known` alone is accepted.
- **`exclude`:** takes the page down without Claude (manifest `excluded`, `policy_excluded: true`) and keeps the note off the queue. Removing the ruling decides the note again. An `exclude` on the landing page, or on a note that doesn't exist, is reported and ignored. An `exclude` keeps a hand-deleted page down; any other ruling that names a session page taken down by hand restores it.
- **`publish verbatim`:** allowlists a `DM Notes/` handout (§5.3). It publishes only the handout text, never its banner, provenance, or status notes, through the same checks as any page.
- **`unlisted`, `sealed`, and `word <phrase>`:** a hidden page, and its words of power (§5.2). With both `unlisted` and `sealed`, `sealed` wins. An unlisted page may have any number of words, or none; a sealed record needs exactly one. They're applied without Claude, like `party` rules, and re-queue nothing.
  - `word` lines are private: they never reach the generator, the state repo, the report, or a log. Nor do most rulings that only look like one of these (`word: …`, `sealed, word …`, a citation after the phrase, or, on a hidden page's note, "the word is …"): one does nothing, and the report warns about it (`access:form`). A ruling on any note that repeats a word in its text is kept back too (`words:repeated`).
  - A **secret door** is asked for with an ordinary ruling on the note whose page has it (`a secret door to [[Some Place]] on "the cellar stairs"`), so a later rewrite of the page keeps it.
  - A word that's too short or too long (`words:short`, `words:long`), that another note already has (`words:duplicate`), or that's for a listed page (`words:listed`) is ignored, with a warning. So is a ruling on the landing page or a session, hero, or party page (`access:ineligible`), or on a note that doesn't exist (`access:unknown-note`).
  - The report also says when a hidden page is listed again (`access:listed-again`), in case the DM didn't mean it, and when a ruling changed while a run was going (`access:changed`): that run keeps the page as hidden as it was.
- **`image <file>: <ruling>`:** the file by name, path, or wikilink (`[[x.png]]`), case-insensitively; a name with no extension matches any image with that base name. Only exactly `publish`, optionally with a parenthetical that cites a note (`publish (shown in [[Session 04]])`), publishes; any other text holds the image, and a hold beats a publish. (The parenthetical isn't read further: write a hedge as a hold.) A publish that matches several images publishes none. A note's frontmatter may carry them (`portal: ["image Portrait.png: publish"]`). Rulings that name no image are counted in the report.
- **`file <file>: <ruling>`:** a downloadable file (PDF, EPUB), matched like an `image` ruling, with the same rule for `publish`. Unlike an image, a file with no ruling is held. A note's frontmatter may carry them (`portal: ["file Book.pdf: publish"]`).
- **`tree <file>: <ruling>`:** a skill tree (a JSON export), matched like an `image` ruling, with the same rule for `publish`; a tree with no ruling is held. The ruling covers the whole tree. A note's frontmatter may carry them (`portal: ["tree Lantern Path.json: publish"]`). A changed `tree` ruling re-queues the notes that embed the tree. Rulings that name no tree are counted with the image and file rulings.
- **Anything else** about a note or a section (`[[Note]]#Section:` or `[[Note#Section]]:`) is a one-line ruling passed to whoever writes the page.

A changed ruling re-queues the notes it names; `party`, `unlisted`, `sealed`, and `word` rules re-queue nothing, since the tooling applies them without Claude. The generator's copy of the Policy drops `real-names`, `known-folder`, `word`, and lines that link to hidden `DM Notes/` notes. The DM edits the Policy like any vault note, in Obsidian or in a Claude session in the vault.

The Policy was seeded in M5 with a **backstory table** (one ruling per character with a Backstory, History, or Background section, saying how much of it play has revealed), the global rules from §3.2 (hero appearance, *Where Things Stand*, common knowledge), rulings for recap-missing session summaries, the bulk `known` list from M3, the real-name list, and the first handouts. Local mode's private `hygiene.md` drafts these.

**Vault hygiene list.** A deterministic scan (`scripts/lib/hygiene.mjs`) flags main-body sections in character notes that carry no session citation, sections whose heading reads as planning (quests, goals, weaknesses, raw notes), and provenance lines that point at non-play sources. Every path already treats all of these as unverified, so the list is advisory. The DM may move such content into callouts in the vault, or settle it in a `/portal-page` interview, which makes everything downstream simpler and safer.

**Vault `CLAUDE.md`** has a short *Portal* section:

- the Policy, its two places, and that it's DM-only;
- the interactive skills, the CI sync, and the state repo;
- the rule that a new DM-only format (a new callout title or section convention) must also be added to the sanitizer;
- the `PRIVATE - ` prefix for `DM Notes/` titles that are ordinary phrases (§5.5);
- the reminder that revealing something in play is now also what publishes it.

### 5.12 Workflows

| Workflow | Repo | Trigger | Does |
| --- | --- | --- | --- |
| `portal-sync.yml` | vault | `workflow_dispatch` (inputs as in §4.3) | Calls `iridian-portal/.github/workflows/sync.yml@<sha>` with secrets and inputs. `concurrency: portal-sync` with no cancel-in-progress. The nightly schedule (`17 9 * * *`) was removed in M5 (§2). If it returns, note that GitHub keeps only one *pending* run, so a scheduled run can replace a queued manual run. |
| `sync.yml` | portal | `workflow_call` | §4.2 steps 1–11. `timeout-minutes: 90` is set on its jobs; a job that calls a reusable workflow can't set it. |
| `dispatch-deploy.yml` | content | `push` to `main` | `gh workflow run deploy.yml -R shirogami-author/iridian-portal` |
| `open-sync-pr.yml` | content | `push` to `sync/**` | Opens a PR to `main` unless one is open (PR mode), and rewrites its description on every push to link the run's report comment |
| `deploy.yml` | portal | `workflow_dispatch`, `push` to `main` | §5.2. After `check-site`, it seals the sealed records (`scripts/seal.mjs`) and checks the site again (`check-site --sealed`), before the upload |
| `ci.yml` | portal | `push`, `pull_request` | Unit tests and a fixture-site build, sealed and checked as the deploy does. No secrets. |

**Publish modes:**

- `direct` pushes to content `main`. It's refused while the auditor is deferred.
- `pr` force-pushes one rolling `sync/pending` branch (one commit on content `main`); the DM merges the resulting PR, and the merge deploys. State goes to state `main`.
  - The content repo allows merge commits only, so each sync commit's trailers survive the merge, and deletes merged branches.
  - The PR-mode content commit carries the URL of its run's report comment as a `Portal-Sync-Report` trailer, and `open-sync-pr.yml` links it from the PR description (only a URL of the exact expected shape).
  - A page already in the open PR keeps its `lastUpdated`, and a run whose tree equals the branch's doesn't push, so quiet runs don't touch the PR. When nothing differs from `main` any more, the branch is deleted.
  - Closing the PR doesn't reject anything; the same pages would reappear in the next PR. To reject a page, add an `exclude` ruling (or a ruling for the specific claim). To change a page, use `/portal-review` (§5.16).
  - At the start of each run, the sync rebuilds its view of what's live from content `main` itself, rather than trusting the last state push. The state's `content_sha` is always content `main`'s commit. So pages in an unmerged PR are never mistaken for hand deletions, and a run that failed between its two pushes heals itself.
  - **Hand deletions.** Every sync commit carries a `Portal-Sync-Run: <run id>` trailer. A page counts as deleted by hand if the manifest still publishes it, it was on content `main` at the content commit the last run recorded, it's missing now, and the newest commit since then that deleted it has no trailer. If that recorded commit is no longer in content `main`'s history (a force-push), every missing page counts, to fail closed. A hand-deleted note is marked `excluded` (`hand_deleted: true`), and stays off the queue until a ruling names it. The landing page is always re-created.
  - Step 10 always pushes content first and state second.
- `off` runs everything but publishes nothing **and writes no state**. Use it for red-team and test runs from vault branches.

**Living with the interactive path.** Both paths write the state repo and content `main`, so only one may be in flight:

- an interactive refresh refuses while a `portal-sync` run is queued or running, or while a sync PR is open (merge or close it first). If `gh` can't list them, it warns and goes on, so the DM checks by hand;
- the DM doesn't dispatch the CI sync while an interactive session has unpushed commits. If one does, the next refresh stops with a divergence message rather than overwrite anything;
- both mark their content commits with the `Portal-Sync-Run` trailer, so neither takes the other's deletions for hand deletions.

### 5.13 Local mode

`scripts/sync-local.mjs --vault <path> --content <path> --state <path>` runs the same pipeline on the DM's machine with the local Claude login, for debugging, for zero-Claude rebuilds, and as the engine of the interactive path (§5.14). Claude is the default generator; `--generator stub` runs without it, and `--budget 0` rebuilds every page from the sources. It enforces the same isolation as CI:

- sanitize into a temporary directory, with `<out>/sanitized` beside `<out>/work`, as in CI;
- run Claude with the portal checkout as the working directory, with `--setting-sources project` and `--strict-mcp-config`, so the DM's personal MCP servers and settings don't load;
- deny the raw vault path to the generator.

By default it writes to local branches of the content and state repos, never directly to `main`. It commits a fresh `sync/local` branch from `main` in each. It refuses to run:

- when either repo is dirty, or its `main` isn't the same as `origin/main` (a stale clone would look like pages deleted by hand);
- when an earlier `sync/local` hasn't been merged (merge it by fast-forward or a plain merge, never a squash or rebase, since the state records its content commit);
- when any checkout or its private output folder sits inside another (compared as real, case-folded paths).

Its private outputs (the sanitized view, the registry and hidden-name lists, the DM's `review.md`, `hygiene.md`, and a report) go to a temporary folder.

`--no-git` skips the branch and commit steps. The interactive helper runs it that way, with `--generator stub --budget 0`, and commits to the clones' `main` itself (§5.14).

### 5.14 Interactive publishing (`/portal-page`)

**The main path.** A Claude session in the vault publishes one note at a time, with the DM. The session is the generator, and the DM, who approves every page and every push, is the auditor. So there is no PR: approved pages go straight to content `main`.

**Where it lives.** The skill is in the vault (`.claude/skills/portal-page/`), not here, because it edits the vault and follows the vault's conventions. It reads this repo's `CLAUDE.md` publication policy at the start of every session; that is its policy too. Its helper (`portal-page.mjs`) runs this repo's tooling from the DM's sibling checkout, read-only, with no Claude inside it:

| Command | Does |
| --- | --- |
| `refresh [--preflight]` | Checks the clones (fast-forwards them from origin; refuses during a CI run, with a sync PR open, or with a dirty portal checkout; if `gh` can't check runs or PRs, it only warns). Runs `sync-local --generator stub --budget 0 --no-git` on the vault's **working copy**, and commits state and content (`docs/` and `assets/`) to their `main`s **locally**, with the `Portal-Sync-Run` trailer. Never pushes. Prints what changed. `--preflight` also runs the site build. |
| `queue` | The queue, in the §5.7 priority order, with each note's reasons and open questions. |
| `context <note>` | Everything about one note: its hints and rulings, its known and hidden names, the known names of the notes it links to, cited sessions, recaps that mention it, the images it embeds, the files it links, and the skill trees it embeds, with whether each can be published (and a tree's skill count), whether it's a hidden page, with its number of words and its doors (never a word), open questions from earlier runs, and the paths of its sanitized note, vault note, current source, and draft. |
| `check <note>` | Compiles the draft with every published page and runs the **full** checks (§5.9), hidden and real names included, with the last refresh's image index and the notes' own embeds (§5.6). A skill tree's issues name the skill. Applies the party and access rulings to the draft first, as the sync does, and lists the draft's secret doors. Writes the compiled preview beside the draft. |
| `apply <note>` | Records the decision (publish, exclude, or hold) in the state clone: the source in `sources/published/`, the manifest entry, the queue, and held items. Discards any pending CI source for the note. Refuses to publish a draft that fails `check`, and any decision whose reason or questions hold one of the note's words of power. |
| `push` | Pushes the vault, then content (which deploys), then state. Only when the DM says so. |

`check` and `apply` refuse when the vault changed since the last `refresh`, since the registry and hashes would be stale. A refusal starts with `STOP:` and says why; the session shows it to the DM and never works around it. Drafts and private outputs go to a temporary folder outside every repo.

**One pass:**

1. **Choose the note:** the top of the queue, or the note the DM names (to rework a live page, say). A `DM Notes/` note can only become a handout. Special cases: handouts publish verbatim; the landing page is *The Story So Far*, from *Where Things Stand*, and can't be excluded; a session comes here only when its recap is missing; the minor-NPC note becomes one *Minor Acquaintances* page.
2. **Research,** enough to settle the easy cases: the `context` output, the sanitized note (the page is written from this, never the raw note), the current source, the raw note only to know what is DM-only, every cited session's recap, and the recaps that mention the note. Sort every claim and name into **evidenced** (and by what), **uncertain** (in the main body, no evidence, could have come out at the table), and **out** (sanitized away, not yet encountered, a player's written backstory, real names). Judge whether the evidenced material makes only a thin page.
3. **Interview the DM, in one batch:** the page as it stands (title, category, aliases, and an outline with each section's evidence); one question per uncertain claim, with the ruling it would record; the names it needs; for a thin page, an offer to flesh out the vault note first, with the two to five gaps that matter most to a player (never proposing answers, which would be invented canon); conflicts between sources; and publish, exclude, or hold, only if that's unclear.
4. **Record the answers in the vault** (§3.6): rulings in the note's frontmatter (§5.11), narrow enough to cover exactly what the DM confirmed; a "not revealed" ruling for a no the generator would otherwise keep asking; a fact learned in play in the main body with its session citation; a fact the party doesn't know in a DM-only callout. Reasons go in a DM-only callout, never in an entry. Global rules are the only rulings that go in the Policy file. Then `refresh`, since the hashes and registry changed.
5. **Draft, check, and review:** the source in the §5.1 frontmatter subset (no `lastUpdated` or `campaign`; the tooling adds them) with vault-style wikilinks, run `check` until it passes, then show the DM the source with an evidence map, one line per section or event. A change that adds a fact needs its evidence recorded first; a wording change doesn't.
6. **Apply** the decision with a short private reason. Questions the DM deferred become held items (`partial` on a published page). Then `refresh`, and tell the DM about any other page the session's rulings changed.
7. **Next note, or finish:** commit the vault (with the DM's approval, only the files the session changed), `refresh --preflight`, list what will go live, and `push` on the DM's yes. If the DM stops without pushing, the local commits wait for the next session's refresh.

**The helper's interface.** The helper imports this repo's modules directly, from the DM's checkout: `scripts/lib/{vault,policy,generator,names,state,queue,sessions,images}.mjs`, `scripts/sanitize.mjs`, `scripts/check.mjs`, and `src/lib/{frontmatter,model}.mjs`, and it runs `scripts/sync-local.mjs` with the flags above. It reads the last run's `run.json` too, `party` and `hidden` included. Those exports and flags are an interface. This repo's tests can't run the helper, since it lives in the private vault, so a change to them is checked against the helper (a `refresh` and a `check` on the real vault, reporting counts only) before it's pushed.

### 5.15 Publishing after a session (`/ingest-session`)

**Planned** (§6, M8). The vault's `/ingest-session` skill turns the DM's in-session notes and recap into vault content: it researches what the session touched, interviews the DM about gaps, conflicts, and what the party learned, and writes the session note, its index row, the entity notes' cited events, and *Where Things Stand*. It gains a last step that publishes the result, so the portal is current when the ingest is done.

- **It runs after the ingest's own checks pass**, in the same session, and reuses `/portal-page`'s helper and rules (§5.14).
- **The recap needs no Claude.** A `refresh` publishes the new session page verbatim (§5.4) and the landing page's source is queued, since *Where Things Stand* changed.
- **The pages are the session's notes:** the notes the recap links (`recap-link`), the notes the ingest changed (`changed`), and the landing page. Each existing page is revised in light of what changed, and a new note the party met gets its first page.
- **The ingest interview is most of the evidence.** It already asks what the party learned, and it writes those facts into the main body with session citations, which the policy accepts (§3.2). So the publishing step asks only what's still uncertain, in one batch for all the session's pages, and records answers as §5.14 does.
- **One review and one push.** The DM sees every page with its evidence map, approves them together or one by one, and the step ends with the vault commit, a preflight build, and a push, as `/portal-page` does.
- A note the DM wants to leave for later stays on the queue for a `/portal-page` pass.

### 5.16 Reviewing a sync PR (`/portal-review`)

For the CI path. The vault's `/portal-review <PR URL>` skill works through the DM's review comments on a sync PR: it answers why a page changed, traces each claim to its evidence, interviews the DM about corrections (did the party learn it, and when; is the page what the party believes), fixes the vault and the page **sources** in the state repo, rebuilds the PR with a `budget: 0` run, and replies to each thread.

It never edits the content repo or the PR branch: every run recompiles every page from `sources/published/`, so a fix made only on the branch would come back on the next run, even after the merge. It fixes the vault too, so the next generation of the page doesn't drift back. A note whose main body it changes is regenerated by the next run with a budget, starting from the edited source.

## 6. Milestones

Each milestone ends with something that works and can be checked on its own, and they're sized to take roughly equal effort. Every milestone's review includes confirming that nothing campaign-secret entered this repo; the automated leak sweep would also check this, but it's deferred with M6.

M1–M5 and M7 are done. M6 is deferred (§2, 2026-12-02), and M8 is next. M1–M5 are kept as they were planned; `STATUS.md` records how each was built and where the build differs.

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

**Closed** on 2026-12-02, when the DM moved publishing to the interactive path (§2). The five PRs were merged. The `off`-run criterion moved to M6's red-team pass, where it belongs with the auditor.

### M6: Auditor and automatic publishing (deferred)

**Deferred** on 2026-12-02 (§2), until the DM wants unattended publishing again: most likely once in-session notes are detailed enough for the generator to work from. Before starting it, read `STATUS.md`'s **Carried forward** notes for M6, and decide with the DM:

- whether the schedule comes back, and at what hour;
- whether pages approved interactively are audited again (§5.10);
- how a run and an interactive session take turns, once runs publish without a PR.

**Deliverable:** fully automatic publishing, protected by the independent auditor and the leak sweep.

- The `/audit-portal` skill, the evidence-bundle builder, the JSON schema, and the script that applies verdicts, including stripping and holding (§5.10).
- The audit-only queue for raw-only changes.
- The leak sweep (§5.9), with its allowlist. The first sweep is made clean.
- **Red-team pass.** In `off` mode on a throwaway vault branch, plant twelve invented leaks of different kinds: these ten, plus the two from M5 below.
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

  From M5: an invented unverified-section claim and an invented bare link to a hidden name, held by the policy and by the checks respectively.

  Confirm that the pipeline holds or blocks every one.

  Every plant is an **invented** string, never real campaign material. The public-repo plant goes on a throwaway portal branch that the sweep is pointed at for the test. That branch is deleted afterwards, but anything pushed to a public repo should be treated as permanent; this is why the plant must be invented.
- Switch to `publish_mode=direct`.
- A simulated usage-limit stop mid-run resumes the next run with nothing lost and nothing unaudited published (moved from M8).

**Done when:**
- the red-team pass catches all twelve plants;
- three consecutive real runs publish without the DM's intervention, or hold items for clear reasons;
- the DM is satisfied with the quality of the audit findings;
- the usage-limit drill passes.

### M7: The Iridia look

**Done** (2026-12-02), built while the DM worked through the backlog with `/portal-page`; the DM approved the design on the live site. The vault's `/portal-page` was updated for images in the same change (its helper commits `assets/`, and its `check` uses the image index).

**Deliverable:** the site looks and feels like the campaign, with images.

- A custom Starlight theme: typography, palette, light and dark modes, a header, portrait treatments, and category and region badges.
- A landing page: The Story So Far, the party with portraits, the latest session, and quick links by category.
- Images through the compiler (hash names, `image` rulings, battle maps held by default) and Astro optimization. The vault's `/portal-page` draft rules forbid embeds until this lands; tell the DM what to change there when it does.
- Backlinks ("Mentioned in"), and "Recently updated" from `lastUpdated`.
- Accessibility and mobile passes, and a performance budget.

**Done when:**
- the DM approves the design;
- Lighthouse accessibility scores at least 95 on the landing, character, and session pages;
- pages work at 360 px wide with no horizontal scroll;
- no image's original file name appears in the built site.

### M8: Interactive bootstrap and operations

**Deliverable:** the whole vault has been through the interactive path, publishing is part of ingesting a session, and the system can run for a year with no attention beyond the DM's sessions in the vault.

- **Work through the backlog** with `/portal-page`, at the DM's pace (begun during M7). The CI runs' open held items are answered the same way: a pass on the note.
- **The publishing step in `/ingest-session`** (§5.15), in the vault. It's vault work, so it can land any time before M8 closes. Any change it needs in this repo (a helper command, a queue filter) is built here, with tests.
- **Renames that change a note's text:** the tooling rewrites links to the old title in the published sources when a rename is unambiguous by title, instead of the DM following it by hand (`STATUS.md`, Carried forward).
- **A DM read-through of the whole site**, with a checklist by category. Fixes go through the vault (a `/portal-page` pass on the note), never by hand in the content repo, so the vault stays the source of truth.
- **The operations runbook** (§7): takedown, the kill switch, a session interrupted before its push, taking turns with the CI sync, token rotation (with the CI sync dormant, nothing else warns), and what to do when the usage limit stops a session.

**Done when:**
- every sanitized note has a manifest status, and the queue holds only notes the DM has chosen to leave for later;
- fewer than five held items are open, and none is older than 14 days;
- a real session has been ingested and published in one sitting, through `/ingest-session`;
- a rename that changes a note's text leaves no published source with a broken link, with no hand edits;
- the DM has signed off on the read-through;
- the **takedown drill** passes: a page removed from content `main` is gone from the deployed artifact within 10 minutes, allowing up to 10 more minutes of CDN cache.

## 7. Operations (summary; the full runbook is an M8 deliverable)

- **Publish:** run `/portal-page` in the vault (a note, or the top of the queue). Once its step lands (§5.15), `/ingest-session` publishes what a session touched. Nothing goes live until the DM says to push.
- **Fix a live page:** another `/portal-page` pass on its note. Fix the vault, not the page: hand edits in content `main` don't last, since every refresh and run recompiles every page from the state's sources.
- **Take a page down now:** delete the page from content `main`. The push redeploys, and the CDN may serve the old copy for up to 10 more minutes. Add `"exclude"` to the note's `portal` frontmatter; until it's added, the next refresh or run marks the page excluded instead of re-creating it.
- **A session stopped before its push:** its commits wait in the local state and content clones, and the next session's `refresh` picks them up. Don't dispatch the CI sync until they're pushed.
- **Stop all publishing:** don't push; set `publish_mode: off` in the vault caller (or disable that workflow), and leave sync PRs unmerged. In an emergency, also unpublish Pages in the portal repo settings.
- **Run the CI sync:** dispatch `portal-sync.yml` with no interactive commits waiting, then review its PR with `/portal-review`. A sync PR left open blocks interactive sessions: merge or close it first. `requeue: all`, or a single category, re-queues after a policy or skill change.
- **Yearly rotation:** run `claude setup-token` again, regenerate the PAT, and update `tokens_expire_on`. The CI report warns 30 days ahead, but only when the CI sync runs; while it's dormant, keep the dates in the runbook. The PAT matters to both paths: every push to content `main` deploys through it.
- **Usage limit reached:** in a session, stop; the next session's refresh picks up where it left off. In a CI run, nothing to do: pages that passed audit before the limit was hit are published, unaudited sources stay pending, and the rest stays queued.
- **Ship tooling changes:** merge to this repo's `main`. The interactive path picks them up when the DM pulls the local checkout; check the helper against them first (§5.14). The CI sync picks them up when the DM bumps the SHA pin in the vault caller.

## 8. Risks and open questions

1. **Judgment at the edges.** Implied knowledge and partially revealed backstories are hard calls. The interactive path puts each one to the DM, and records the answer as a ruling, so it's asked once. Expect long interviews during the bootstrap, and short ones afterwards.
2. **The DM's attention is the gate.** On the interactive path, a page is as safe as the DM's review of it. The full checks catch hidden and real names mechanically; the evidence map is there to make a claim without evidence easy to spot. If reviews get rushed, a CI run in PR mode (or, from M6, the auditor) is a second opinion.
3. **Pro-plan usage.** The backlog of about 200 notes drains in interactive sessions, which share the DM's weekly limit with everything else they do in the vault. One note a pass keeps each session's cost small and lets the DM stop at any point.
4. **Two paths, one state.** The interactive path and the CI sync write the same state and content. Refusals keep them from running over each other (§5.12), but a dispatch while a session has unpushed commits still needs the DM to sort out by hand.
5. **The helper depends on this repo's internals.** The vault's helper imports modules from here (§5.14), and this repo's tests can't run it. A refactor here can break it without failing CI.
6. **Vault convention drift.** New DM-only formats could slip past the sanitizer. Its fail-closed rules, the vault `CLAUDE.md` reminder, the evidence rules, and the DM's review all cover this.
7. **Name false positives.** Vault titles that are common words can trip the hidden-name check. A hit holds the page, and a `known name` ruling (or a `PRIVATE - ` prefix on a `DM Notes/` title) clears it.
8. **Cross-group knowledge.** With one portal, each group can read what the other learned. The DM accepted this.
9. **Battle maps** stay held by default. The DM can publish an individual map with an `image` ruling.
10. **CLI authentication in CI** was confirmed in M4's spike. The fallback is `claude-code-action@v1`.
