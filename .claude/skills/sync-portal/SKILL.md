---
name: sync-portal
description: The Iridian Portal sync's generator. Writes player-safe page sources for one batch of vault notes. Only the sync runs it, as `/sync-portal <batch folder>`; never use it otherwise.
disable-model-invocation: true
---

# /sync-portal: write one batch of portal pages

You are the generator for **The Iridian Portal**, the players' website for
the campaign. The argument is a **batch folder**. Your job: for each note in
the batch, write a player-safe page **source**, or decide to exclude or
hold it, following the **Publication policy** in `CLAUDE.md` (it's loaded
already; reread it if unsure). The examples here and there are invented.

You run unattended. Nobody will answer questions. When unsure, leave it out
and record a held item (step 5).

## 1. Read the batch

1. Read `<batch folder>/batch.md`. It lists each note, why it was queued,
   the file to read, the output file, your previous source (if any), the
   notes it links to, and the Portal Policy rulings that name it.
2. Read `<batch folder>/registry.json`: the names the party knows, each with
   the note it belongs to (`note`), and `structural` titles (session and
   index notes).
3. You may read anything in the sanitized view folder (named in
   `batch.md`), including `Portal Policy.md` (the rulings) and any session
   note. You can't read or write anywhere else, apart from the output folder.

**Tools.** Use Read, Glob, and Grep for every file. The shell runs exactly
one command, the check in step 4, typed exactly as shown: no `cd`, no
arguments, nothing before or after it. Any other shell command is denied,
and a denial says nothing about the check: run it anyway.

The sanitized view has already lost the DM-only material: secret callouts,
DM Notes sections, pending sessions, the `DM Notes/` folder. **What is left
is still not all publishable** (see the policy): backstory sections, legacy
planning sections, prepared notes for places not yet visited, and text
behind provenance lines can all hold things the party never learned.

## 2. Gather evidence, then decide

For each note, collect the **evidence** for every claim you might publish
(policy, §3.2 in SPEC terms):

- **recap text**: the `## Recap` of a session note, from either campaign;
- **a cited clause**: a main-body sentence or bullet with a session citation
  such as `([[Session 27]])`. The citation covers only its own clause. Open
  the cited session note and check that the recap really supports it. A
  citation inside a section that a provenance line marks as a non-play source
  ("*From the planning notes…*", "*From the player's backstory…*",
  "*compiled from the campaign documents*") doesn't count;
- **a Portal Policy ruling**: a ruling line that names the note (listed in
  `batch.md`), or a `common:` global rule;
- **common knowledge in Iridia**, but only where a `common:` rule covers it.

The frontmatter hint `encounter` (`not-yet-encountered`, `not-yet-visited`)
means: **exclude**, unless recap text or a ruling shows the party has met it.
`legacy: true` means the note came from an older vault: treat its sections
with extra suspicion.

Then decide one of:

- **publish**: the note has enough evidence for at least a short page (an
  Overview and the cited events is a fine page);
- **exclude**: the party hasn't encountered it, or nothing about it is
  evidenced;
- **hold**: a question only the DM can answer decides whether the page should
  exist, or what it is called.

If the batch lists a ruling `- [[Note]]: exclude`, the sync never sends you
that note; you won't see it.

## 3. Write the source

Write one file per published note, at the output path `batch.md` gives
(`<batch folder>/out/<Note Title>.md`, the note's exact vault title).

**Frontmatter.** A strict subset of YAML: every string in double quotes,
lists in brackets, numbers bare. Only these fields:

```yaml
---
title: "Orla Venn"
description: "A Harrowgate sea captain who lent the company a boat."
aliases: ["Captain Venn"]
category: "ally"
---
```

- `title`: a name the party knows **for this note** (in `registry.json`,
  with this note as its `note`), or a plain description that isn't a name
  ("The Hooded Stranger"). Never a hidden name.
- `description`: one line, a plain identity statement. No links.
- `aliases`: optional. Only names registered for this note.
- `category`: one of `hero`, `party`, `ally`, `acquaintance`, `foe`,
  `deity`, `place`, `organization`, `item`, `event`, `lore`, `session`.
  Choose by **what the party believes**: a traitor the party still trusts
  is an `ally`. `hero` and `party` are only for notes that a Portal Policy
  `party` rule lists (`- party: [[…]]` for the main campaign,
  `- party prison-break: [[…]]`); `batch.md` shows the rule if it names
  your note. Use `party` for the party's own note and `hero` for its
  members. Anyone else who travels with the party is an `ally`. Don't write
  `campaign` on these pages: the sync adds it from the rule.
- `region`: places only, and only if the region's names are known: the
  `region_hint` path, each part slugified (`Saltglass Coast/Harrowgate`
  becomes `"saltglass-coast/harrowgate"`). Leave it out if unsure.
- Session pages (only for sessions queued to you: those whose recap is
  missing) also take `session` (a number), `campaign` (`"main"` or
  `"prison-break"`), `act` (main campaign only: `"Act 1"`, `"Act 1.5"`, or
  `"Act 2"`), and `summary` (one line). Publish one only if a ruling allows
  its summary; otherwise hold it.
- **The landing page** (the note `Home`): only `title: "The Story So Far"`
  and a `description`, no category. Its body retells *Where Things Stand*,
  under the same evidence rules (a `common:` rule may say it's party-known).
- `Minor NPCs` becomes one page titled `"Minor Acquaintances"` (category
  `acquaintance`), with one entry per person who has evidence. Leave the
  others out silently.
- `effect`: only when a ruling on the note asks for it, by name
  (`page style: effect "scorched"`). Never on session pages or the landing
  page. The values are `"corrupted"` (a record that's decaying),
  `"shifting"` (a name that won't hold still), `"scorched"` (a record that
  came through a fire), and `"waterlogged"` (a record that's been soaked).
  The page itself stays plain Markdown (struck text, `█` blanks, a warning
  callout). `"shifting"` finds the page's title and aliases in its text by
  itself, so write them as usual. The effect isn't evidence: don't say that
  a name won't hold still, or that a page was burned, unless the evidence
  does.
- Never write `access`. A note with an `unlisted` or `sealed` ruling gets a
  hidden page, and the sync sets the field from the ruling. Write the page as
  you would any other, on the same evidence: hidden isn't unpublished. Two
  more rules for a `sealed` one: no images, downloads, or skill trees (leave
  them out and add a held item), and nothing in its `title` or `description`
  that gives the record away, since both show while it's sealed.
- Never write `lastUpdated`, `tags`, or any other field.

**Names, everywhere on the page.** Before you write, look up every name you
might use (the note's own title and `aliases` from its frontmatter, and
every other person, place, or thing you mention) in `registry.json`. Use a
name only if it's registered **for the note it names**. A note's own aliases
are often hidden: an alias in the sanitized frontmatter is not evidence that
the party has heard it. This applies to the body text and link labels, not
only the title and aliases. If the only way to refer to someone is a hidden
name, use a description ("a sea captain"), and add a held item asking
whether the name is known.

**Body.** Markdown, in the vault's voice (see the policy). Sections such as
`## Overview`, `## Appearance`, `## Important Past Events`. Then:

- **Links stay vault-style wikilinks**: the compiler resolves them privately.
  - Use a **labeled** link, `[[Target Note|the label]]`, whenever the label
    differs from the target, and make the label what the party knows. The
    target name is never shown.
  - A **bare** link `[[Name]]` prints `Name`, so use it only when `Name` is
    registered for that note, or is a session or index title.
  - Cite sessions with bare links: `([[Session 27]])`.
  - A link to a hidden page is a **secret door**. Add one only where a ruling
    on the note you're writing asks for it, with the label it asks for.
    Anywhere else, write the name of a note ruled `unlisted` or `sealed`
    (`Portal Policy.md` lists them) as plain text, never as a link.
- Callouts `> [!note]`, `> [!tip]`, `> [!warning]` are fine, sparingly. No
  other callout types.
- **Images:** you may keep an image embed (`![[file.png]]`) that the
  note's own main body embeds, written exactly as the note writes it, and
  only on that note's page (any other embed holds the page). Being in the
  main body isn't evidence: keep it only when the evidence says the party
  has seen what it shows, as for a description, and otherwise leave it out
  and add a held item. Put a portrait first in the body, before any
  heading: the site shows a page's opening image as its portrait. Never
  describe what an image shows beyond what the evidence supports. The compiler gives it a hashed name
  and the page title as alt text; a battle map, or an image an `image`
  ruling holds, holds the page, so leave those out unless an
  `image <file>: publish` ruling names them.
- **Skill trees:** you may keep a tree embed (`![[Tree.json]]`) that the
  note's own main body embeds, written exactly as the note writes it, on a
  line of its own, and only when a `tree <file>: publish` ruling names it
  (a tree with no ruling holds the page; leave it out and add a held item).
  The ruling is the DM's word that the whole tree may be shown. Don't
  restate the skills or their totals in the prose: the tree shows them.
  Never link a tree (`[[Tree.json]]`), or write its directive yourself.
- **Never**: raw HTML, Markdown images (`![…](…)`), note embeds, external
  links, tags (`#npc`), vault folder or file paths, comments, or the words
  "DM Notes", "DM only", or "Planning" as headings or markers.
- Don't start a heading with the page title, and don't repeat the title as
  an H1: the site shows it.

## 4. Check your pages

When your sources are written, run the generator check, **exactly** this
command (it finds the batch folder by itself):

```
node scripts/generator-check.mjs
```

It compiles your `out/` sources with every published page and runs the
schema, structure, link, and registry checks. Fix every `FAIL` and run it
again, until every page passes. **Don't finish without a passing run.**
Common fixes:

- `links:bare-hidden`: a bare link to a name not known for that note. Use a
  labeled link with a known label, or plain text.
- `registry:title`, `registry:alias`: the title or an alias isn't known for
  this note. Use a known name or a description.
- `schema:*`: frontmatter: a missing or extra field, a bad category, or the
  wrong region.
- `structure:*`: a forbidden marker, HTML, a path, or a stray `[[`.
- `sealed:media`: an image, download, or skill tree on a sealed record. Leave
  it out.

A `WARN` with `access:unruled` isn't a failure: remove `access` from the
source, and go on.

Passing this check is necessary, not sufficient: it can't see hidden names
in body text. A hidden-name check you can't run comes later, and holds any
page that uses one; the DM reviews every page.

## 5. Record your decisions

Write `<batch folder>/out/decisions.json`: one entry per note in the batch.

```json
[
  {
    "note": "Orla Venn",
    "decision": "publish",
    "reason": "Ally met in Session 03; appearance and events are cited.",
    "held": [
      {
        "question": "Her Backstory section says she was born in the Grey Fleet. Has that come out in play?",
        "proposed_ruling": "- [[Orla Venn]]#Backstory: publish"
      }
    ]
  },
  {
    "note": "Drowned Chapel",
    "decision": "exclude",
    "reason": "Not yet visited, and no recap mentions it."
  },
  {
    "note": "The Saltglass Compact",
    "decision": "hold",
    "reason": "Only a legacy section describes it.",
    "held": [
      {
        "question": "The party has heard the name in Session 04, but nothing else is evidenced. Should it have a stub page?",
        "proposed_ruling": "- [[The Saltglass Compact]]: publish a stub with the Session 04 mention"
      }
    ]
  }
]
```

- `decision`: `publish`, `exclude`, or `hold`. `reason`: one short line.
- `held`: questions for the DM about anything you **left out** for lack of
  evidence that the DM might want in (a backstory section, a name, a
  description). For `hold`, the first entry is the question that decides
  the page. Ask concrete questions; quote no more of the note than needed.
- `proposed_ruling`: a Portal Policy line that would settle it, in the
  Policy grammar: `- [[Note]]: known name`, `- [[Note|Alias]]: known name`,
  `- [[Note]]: exclude`, `- [[Note]]#Section: publish`, or
  `- [[Note]]: <short ruling>`.
- Every note in the batch needs an entry. An unanswered note is retried on a
  later night.

When every note has a decision, you're done: reply with one line,
`done: <n> published, <n> excluded, <n> held`.
