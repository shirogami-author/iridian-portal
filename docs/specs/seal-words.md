# Seal words

**Status:** Not started. Recorded 2026-12-23.
**Depends on:** [hidden records](hidden-records.md) (built 2026-12-22). It
shares nothing with [more page effects](more-page-effects.md): either can
land first. The DM plans to build this one right after it.
**SPEC sections:** §4.5 (threat model), §5.1 (`assets/hidden.json`), §5.2
(hidden pages, the search box, sealed records), §5.9 (checks), §5.11 (Portal
Policy), §5.14 (the `/portal-page` helper's interface).

## The request

A sealed record has exactly one word of power, and it does two jobs: typed
into the search box, it leads to the record, and it opens the seal too. The
DM asked for a phrase that opens the seal and is different from the one
typed into the search box. Then finding a record and reading it are two
separate steps, and a reader who comes through a secret door still needs
something the site never told them.

Every example below is invented. *Orla's Last Letter*, *The Ferryman's
Receipt*, and all the phrases exist only in the specs and the fixtures.

## Decisions

From the DM (2026-12-23):

- **A sealed record can have a seal word of its own,** apart from the words
  that lead to it.
- **Each phrase does only its own job:**

  | Phrase | In the search box | At the seal |
  | --- | --- | --- |
  | Search word (optional) | Leads to the seal, still closed | "The seal holds." |
  | Seal word | Nothing answers | Opens the record |

- **With no search word, a secret door is the only way** to find the record.
- **The ruling is `seal word <phrase>`** (below, with the reason).
- **A record with one `word` and no `seal word` works as it does today:** the
  word does both jobs. No ruling already in the vault has to change.
- **A bad seal word holds the page.** It never falls back to letting the
  search word open the record.

## What exists today

- **Rulings.** `parsePolicy` (`scripts/lib/policy.mjs`) reads `word <phrase>`
  with `WORD_TEXT`, as the private type `word`. `HIDDEN_SHAPE` and
  `WORD_MENTION` catch near misses, which go to `hiddenForm` (`access:form`).
  `wordsRepeated` finds a word in other text.
- **What they come to.** `hiddenRulings` (`scripts/lib/hidden-pages.mjs`)
  gives `access`, `words`, `unsealable`, and warnings. A sealed note without
  exactly one usable word is `unsealable`, and its page is held
  (`access:sealed-word`).
- **The keys file** (`assets/hidden.json`, version 1) has
  `{ page, sealed, keys }` for each hidden page. `keysProblems`
  (`src/lib/hidden.mjs`) wants exactly one key for a sealed page
  (`keys:sealed`) and refuses unknown fields and versions.
- **`/words.json`** has an entry for every key in that file (`wordIndex`), so
  every word answers in the search box.
- **`scripts/seal.mjs`** encrypts a record under `keys[0]`.
- **In the browser,** following the search box's answer keeps the word's key
  in `sessionStorage` under the page's token (`remember`). The seal
  (`src/scripts/sealed.js`) tries that key first, and quietly forgets one
  that doesn't fit.

## Design

### The ruling

```yaml
portal:
  - "sealed"
  - "word two coins for the crossing"
  - "seal word she never paid the second"
```

- **`seal word`, not `seal`.** Checked against the parser on 2026-12-23: on a
  note ruled `sealed`, today's version already treats `seal word …` as a near
  miss, so the phrase stays private even in a tool that predates this
  feature. It takes `seal <phrase>` for an ordinary ruling, and would show it
  to the generator and keep it in the state repo. Ordinary rulings can also
  start with "seal" ("seal and wax colour are known").
- `SEAL_WORD_TEXT` has the same limits as `WORD_TEXT` (no brackets, no markup,
  nothing after the phrase). It's tried before the near-miss test, and its
  lines are private, like `word` lines.
- **Near misses are private too,** on any note: `seal word: …`,
  `seal-word …`, `sealword …`, `seal phrase …`, and the same after a comma.
  Today a `seal word` line on a note with no hidden-page ruling reaches the
  generator, so `HIDDEN_SHAPE` has to catch these by themselves.
- `wordsRepeated` covers seal words, so the sync, the checks, and the vault's
  helper catch one that's repeated in a ruling, a draft, or a decision.

### Which phrase opens what

For a note ruled `sealed`:

| `seal word` rulings | `word` rulings | Result |
| --- | --- | --- |
| None | One usable | As today: the word leads there and opens the seal |
| None | None usable, or several | Held (`access:sealed-word`), as today |
| One, usable | Any number | The seal word opens the seal. Each word only leads there |
| One, not usable | Any number | Held |
| Several | Any number | Held |

- **Not usable** means too short, too long, already taken, or a near miss.
  Any attempt at a seal word turns off the "one word does both" rule, so a
  typo can't leave the search word opening the record.
- **One namespace.** No two phrases on the site may be the same, whichever
  kind they are and whichever note they're on (`words:duplicate`). If a note
  gives the same phrase as both, the `word` is dropped, with a warning: the
  phrase opens the seal and leads nowhere. The order of the rulings must not
  matter.
- **On a page that isn't sealed,** a `seal word` does nothing, with a warning
  (`words:no-seal`).
- **A sealed record that nothing leads to** (no word, and no door on any
  compiled page) gets a warning (`access:no-way-in`), not a hold: the DM may
  add the door next.
- The held question says which case it is, in plain words, and never quotes a
  phrase.
- **`hiddenPlan` records whether a note has its own seal word** (yes or no,
  never the phrase). If that ruling disappears while a local run is under
  way, `rulingsAgain` holds the page for that run (`access:changed`), as it
  already does for `sealed`.

### The keys file, version 2

```json
{ "page": "hidden/x8f2c5n1r7d3h9qe", "seal": "<base64url>", "keys": ["<base64url>"] }
```

- **`seal`** is the key that opens the record, or `null` for an unlisted page.
  It replaces `sealed`, which is now `seal !== null`.
- **`keys`** are the keys of the words that lead there, and the only ones that
  go into `/words.json`. When one word does both jobs, `seal` is also the one
  entry in `keys`.
- `keysProblems`: a key may appear twice only in that last case.
- **Read version 1, write version 2.** A push to the portal's `main` deploys
  with whatever keys file the content repo already has, so the build must
  accept both. One function in `src/lib/hidden.mjs` turns version 1 into
  version 2 (`seal` is `keys[0]` for a sealed page), and everything reads
  through it. **It keeps the salt.** The sync writes version 2 on its next
  run.
- `/words.json` and `/sealed/<token>.json` keep their formats.

### In the browser

- **The search box** needs no change to stay silent for a seal word: there's
  no entry for it to find.
- **A search word must not close an open record.** Today the answer's link
  overwrites the key this tab holds. With separate phrases, a reader who has
  opened the record and then searches for it again would lose the seal's key.
  So the search box's key gets an item of its own. The seal tries the key
  that opened it before, then the search box's, and forgets whichever doesn't
  fit.
- **Arriving with a search word that doesn't open the seal** shows the seal
  and its prompt with no message. "The seal holds." is only for a phrase the
  reader typed there.
- The interface text doesn't change. The site doesn't say that a record has a
  second phrase: "Speak the word" is enough of a hint.

## Privacy and checks

- **Hidden still isn't unpublished.** A record needs the same evidence as any
  page, whatever opens it.
- **What gets better:** a seal word isn't in `/words.json`, so someone
  guessing offline needs the record's address first. Guessing against
  `/sealed/<token>.json` still works after that, so the advice stands: a
  phrase of three or four words.
- **What to tell the DM:** the door's page and the seal's title and
  description are what a reader sees first. A seal word made of the same
  words can be guessed from there.
- **Private everywhere `word` is:** never in the generator's Policy,
  `publicLines`, `stateLines`, the state repo, the report, the content repo, a
  commit message, or a log. Logs count them: "2 hidden pages (2 sealed), 2
  words, 1 seal word".
- **The build guard** checks version 2's rules, and still accepts version 1.
- **check-site** already rebuilds the word index from the keys file and
  compares them. Add: no entry of `/words.json` opens with a `seal` key that
  isn't also in that page's `keys` (`words: opens a seal`).

## Files

| File | Change |
| --- | --- |
| `scripts/lib/policy.mjs` | `SEAL_WORD_TEXT`, `sealWords`, near misses, `wordsRepeated`, the header comment |
| `scripts/lib/hidden-pages.mjs` | The table above, the new warnings, `buildKeys`, `hiddenCounts`, `hiddenLine` |
| `src/lib/hidden.mjs` | Keys file version 2, reading version 1, `keysProblems` |
| `scripts/sync.mjs` | `hiddenPlan`, `rulingsAgain`, the held questions, the counts |
| `scripts/lib/report.mjs` | Text for the new warnings; `access:form` names the new form |
| `scripts/seal.mjs` | Encrypt under `seal` |
| `src/site/word-index.mjs`, `src/integrations/content-guard.mjs`, `scripts/check-site.mjs` | Read the keys file through the new function; the checks above |
| `src/scripts/keyring.js`, `src/scripts/words.js`, `src/scripts/sealed.js` | A separate item for the search box's key |
| `CLAUDE.md`, `.claude/skills/sync-portal/SKILL.md` | "Never write a word of power" covers seal words |
| Fixture world | A second sealed record, *The Ferryman's Receipt*, with the two phrases above and a door on *The Harbor Ledger*. *Orla's Last Letter* stays as it is, for the case where one word does both |

**In the vault** (the DM's, SPEC §5.14): the syntax note, the `/portal-page`
skill's **Hidden pages** section, and the helper's `context`, which says that
a sealed record needs exactly one word.

## Tests

- **Policy:** the form, in the Policy and in frontmatter; every near miss,
  on a hidden note and on an ordinary one; no phrase in `policyForGenerator`,
  `publicLines`, or `stateLines`; an ordinary ruling that starts with "seal"
  still reaches the generator.
- **`hiddenRulings`:** every row of the table; each kind of unusable seal
  word holds the page, even with one good `word`; one namespace, in either
  order; each new warning.
- **Keys file:** version 1 reads as version 2 with the same salt; unchanged
  rulings give the same bytes; each `keysProblems` rule.
- **`rulingsAgain`:** a seal word removed during a run holds the page.
- **Seal and word index:** the record opens with the seal word and not with
  its search word; `/words.json` answers the search word and not the seal
  word; a record where one word does both still works.
- **Browser scripts:** a search word followed after the record is open leaves
  it open; an arrival with a key that doesn't fit shows the prompt with no
  message.
- **Site tests** on the sealed fixture build, for both fixture records.
- **By hand,** on the fixture site: the door, each phrase in each place, a
  reload in the same tab, and a new tab.

## Done when

- The tests, the fixture build, `check:site`, `seal`, `check:site --sealed`,
  and `test:site` pass, and so does `sync-local --generator stub --budget 0
  --preflight` against the real repos.
- A deploy with a version 1 keys file in the content repo passes, **before**
  the sync writes version 2.
- A record that already works, with one word, behaves as before on the live
  site.
- The DM gives a real record its own seal word, and on the live site the
  search word finds it but doesn't open it, the seal word opens it, and the
  search box answers nothing to the seal word.
- `STATUS.md` records how each point was checked.

## Order of the rollout

1. Push the portal. It reads both versions, so the site keeps deploying.
2. Bump the vault's sync pin (`portal-sync.yml`) **before any CI sync**. A
   sync that predates this feature would ignore the seal word and let the
   search word open the record, and it would replace a version 2 keys file it
   can't read.
3. Only then add a `seal word` ruling in the vault, and run `/portal-page`.

## Out of scope

- Several seal words for one record, or a record that opens in stages.
- A different seal word for each reader. The site can't tell who is typing.
- Secret doors that ask for a phrase themselves: a door leads to the seal,
  and the seal asks.
- Hints, counting attempts, and lockouts, as in hidden records.

## When it lands

- `STATUS.md`: a dated **Update** section, the **Future features** row, and
  the pin and vault follow-ups in **Carried forward**.
- `SPEC.md`: fold into §4.5, §5.1, §5.2, §5.9, §5.11, and §5.14, with a dated
  line in §2.
- [Hidden records](hidden-records.md): a line where it says that a sealed
  record needs exactly one word, pointing here.
- This spec: set its status to **Built**, with the date. Update the table in
  `docs/specs/README.md`.
