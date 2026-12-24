# Feature specs

Small, self-contained specifications for features that aren't part of a
milestone. Any of them can be built at any time, in any order, unless its
**Depends on** line says otherwise. Each gives one agent enough context to
build that one feature: what to build, why, the decisions already made with
the DM, the files involved, the tests, and how to check that it's done.

`SPEC.md` stays the source of truth for the portal as a whole. A feature
spec is a proposal until it's built. When it lands, it's folded into
`SPEC.md` like any other change (see **When it lands** in each spec), and
its status line here and in the spec says so.

| Spec | What it adds | Depends on | Status |
| --- | --- | --- | --- |
| [Link previews](link-previews.md) | A preview card (title, category, description, portrait) when a reader hovers, focuses, or taps a link to another page | Nothing | Built 2026-12-11 |
| [Page tags](page-tags.md) | Tags beside a page's category, from a list the DM keeps in the Portal Policy, assigned only with evidence | Nothing | Not started |
| [Tag board](tag-board.md) | A page per tag, and a `/tags/` board that filters every page by tags and category | Page tags | Not started |
| [Skill trees](skill-trees.md) | A hero's skill tree, from the tool's JSON in the vault, drawn read-only in a page with its progress and a tooltip on each skill | Nothing | Built 2026-12-14 |
| [Effects that spread](effects-that-spread.md) | Links to a corrupted page glitch wherever they appear, and so do its preview card, its search result, and its tab title while the reader is away | Nothing | Built 2026-12-21 |
| [More page effects](more-page-effects.md) | Three new page effects: `shifting` (a name that won't hold still), `scorched`, and `waterlogged` | Nothing | Built 2026-12-23 |
| [The archive's voice](archive-voice.md) | The site's own text (search, labels, the 404 page) in an anonymous archivist's voice, and a note in the browser console | Nothing | Not started |
| [Hidden records](hidden-records.md) | Unlisted pages, secret doors, words of power typed into the search box, and sealed records that only a word opens | Nothing | Built 2026-12-22 |
| [Seal words](seal-words.md) | A phrase that opens a sealed record and is different from the one typed into the search box to find it | Hidden records | Not started |

## Working on one

- Read the spec, then the `SPEC.md` sections it cites, then `STATUS.md`'s
  **Carried forward** notes. `CLAUDE.md`'s rules apply as always: the repo
  is public, so examples and fixtures are invented, and logs print counts
  only.
- Build on `main`, as milestones are (`CLAUDE.md`, **Milestones**). Push
  only commits that pass the tests and the build.
- Where the build has to differ from the spec, say so in `STATUS.md`, the
  same way milestones do.
- Have the change reviewed by an independent subagent before calling it
  done, and record the rounds in `STATUS.md`.

## Adding one

Interview the DM first, then write the spec with the same sections as the
others: the request, the decisions (dated), what exists today, the design,
privacy and checks, the files, the tests, **Done when**, out of scope, and
**When it lands**. Add a row to the table above and to `STATUS.md`'s
**Future features**.
