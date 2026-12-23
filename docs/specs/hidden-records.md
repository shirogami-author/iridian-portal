# Hidden records

**Status:** Built 2026-12-22. Recorded 2026-12-19. Where the build differs is in
[`STATUS.md`](../../STATUS.md) (M7, Update 2026-12-22).
**Depends on:** nothing. [Effects that spread](effects-that-spread.md) and
[the archive's voice](archive-voice.md) each meet this spec at one point
(below).
**SPEC sections:** §1 (non-goals: features on the site), §3 (publication
policy), §4.5 (threat model), §5.1 (content format), §5.2 (site,
check-site), §5.6 and §5.7 (links and the manifest's slugs), §5.9 (checks),
§5.11 (Portal Policy), §5.12 (workflows), §5.14 (the `/portal-page`
helper's interface).

## The request

The DM asked for secrets for the players to find as they explore the
portal: things that reward looking closely, and that add to the feeling
that it's a real wiki kept for the party, rather than breaking it. This
spec is one feature in four parts, all about hidden pages and how to reach
them:

- **unlisted pages**, published but listed nowhere;
- **secret doors**, links to them hidden in other pages' text;
- **words of power**, typed into the search box, that lead to a hidden
  page;
- **sealed records**, hidden pages whose text stays encrypted until the
  right word opens them.

Every example below is invented. *The Tide Cellar*, *Orla's Last Letter*,
and the phrase "the tide keeps its own ledger" exist only in this spec and
the fixtures.

## Decisions (DM, 2026-12-19)

- **One spec, one feature:** unlisted pages, secret doors, words of power,
  and sealed records, as pitched.
- **Words of power are typed into the search box.** There's no hidden
  keyboard listener.
- **A match shows a special result.** A distinct, in-world entry appears
  above the normal results, and the reader clicks it to go in. Nothing
  happens while they're still typing.
- **The deploy stays as it is.** The deploy log lists every built file, and
  the Pages artifact (the whole built site) can be downloaded for a day by
  any signed-in GitHub user. So someone digging through GitHub can find an
  unlisted page. Anything that must not be read early is sealed instead.
- **Hidden isn't unpublished** (from the pitch). Every hidden page needs
  evidence under SPEC §3, like any page.

## Words used here

| Word | Meaning |
| --- | --- |
| Hidden page | An unlisted page or a sealed record |
| Unlisted page | A published page at an unguessable address, listed nowhere on the site |
| Secret door | A link, in a page's text, to a hidden page, styled so it passes unnoticed |
| Sealed record | A hidden page whose text is encrypted in what's deployed. It shows a seal until the right word opens it |
| Word of power | A word or phrase the DM rules for a hidden page. Typed into the search box, it leads there; typed at a seal, it opens it |

## Why hidden isn't unpublished

Whatever reaches the browser can be read by someone who looks. The page
source shows every door's address. The deploy log lists every file. Words
can be guessed. This repo is public, so every mechanism here can be read
too. A hidden page can be hard to find, but never truly unpublished. So:

- every hidden page meets the publication policy, word for word, as if it
  were listed;
- the mechanism lives here, generic; what's hidden (which page, which word)
  lives in the vault and the private content repo;
- words never leave the vault. The site gets only what a word derives.

The fun is in finding things, not in guarding information.

## What exists today

- **Slugs** come from the folder and the published title (`expectedSlug` in
  `src/lib/model.mjs`). The manifest keeps each note's `slug`;
  `slugFor(note, text, entry)` in `scripts/lib/generator.mjs` computes it,
  and the page rules (`src/lib/page-rules.mjs`) refuse a page whose slug
  isn't its expected one (`schema:slug`). The compiler resolves links
  through the manifest's slugs.
- **Rulings applied without Claude.** `partySource` sets or removes
  `campaign` from the Policy's `party` rules on every run, and `applyParty`
  in `scripts/sync.mjs` moves a page whose folder changes. That's the model
  for applying hidden-page rulings.
- **The Policy parser** (`scripts/lib/policy.mjs`) recognizes `exclude`,
  `known`, and `publish verbatim` note rulings by machine. `real-names` and
  `known-folder` lines are private (`PRIVATE_TYPES`): they never reach the
  generator's copy of the Policy (`policyForGenerator`) or `publicLines`.
  A note's `portal` frontmatter entries become `- [[Note]]: <entry>` lines
  (`noteRulings` in `scripts/lib/vault.mjs`).
- **Starlight's frontmatter** has `pagefind`, `sidebar.hidden`, and
  `tableOfContents`. The portal's strict schema doesn't allow them in
  pages, but `src/content.config.mjs`'s transform can set them after
  validation, as it already sets session pages' sidebar order.
- **Search.** Starlight adds `data-pagefind-body` to a page's `<main>` only
  when Pagefind is on for it (`Page.astro`), and Pagefind then indexes only
  pages that have it. Pagefind's fragments (`pagefind/fragment/*.pf_fragment`)
  are gzip, holding each page's URL. Starlight's `Search` component can be
  overridden in `components`. Pagefind's UI renders in the page's own DOM.
- **The site catalog** (`src/site/catalog.mjs`) builds "Mentioned in" from
  every compiled page's links, the landing page's recent pages, the browse
  groups (by folder), and the link preview index's entries.
- **Link previews** give a card only to links whose slug is in
  `link-previews.json`.
- **Downloads are styled by an attribute selector** on their links, so the
  compiled Markdown stays plain. That's the precedent for doors.
- **check-site** refuses inline scripts, forms, and event handlers in
  `<main>`, and any tag, class, or attribute in the content area that the
  site's own Markdown pipeline doesn't produce.
- **Workflows.** `deploy.yml`: build (quiet), check-site, upload, deploy.
  `ci.yml`: unit tests, the fixture build, check-site, site tests. The
  private preflight (`preflightBuild` in `scripts/sync.mjs`, used by the CI
  sync and `sync-local --preflight`): stage, build, check-site.
- **Web Crypto** (`crypto.subtle`, with PBKDF2, HMAC, and AES-GCM) is in
  every current browser on a secure origin (Pages serves HTTPS; `localhost`
  counts), and in Node as `globalThis.crypto`. One module can serve the
  sync, the build, and the browser, with no dependency.

## Design

### In the vault: three rulings

```markdown
- [[The Tide Cellar]]: unlisted
- [[The Tide Cellar]]: word below the brass lantern
- [[Orla's Last Letter]]: sealed
- [[Orla's Last Letter]]: word the tide keeps its own ledger
```

Or in the note's own frontmatter, like any ruling:

```yaml
portal:
  - "sealed"
  - "word the tide keeps its own ledger"
```

- **`unlisted`** makes the note's page an unlisted page.
- **`sealed`** makes it a sealed record (which is unlisted too). With both,
  `sealed` wins.
- **`word <phrase>`** gives the page a word of power. An unlisted page may
  have any number of words, or none (reached only by doors). A sealed record
  needs exactly one: its seal. With none or several, the page is held
  (`access:sealed-word`).
- **Words are private.** `word` lines join `PRIVATE_TYPES`, so they never
  reach the generator, `publicLines`, the state repo, the report, or any
  log.
- **Word rules.** A word, normalized (below), needs at least 5 letters or
  digits (`words:short`, the word dropped). Two notes can't share a word
  (`words:duplicate`: the later one is dropped, so a sealed record left
  without its word is held). A word on a listed page is ignored, with a
  warning (`words:listed`).
- **`exclude` beats everything.** An excluded note isn't published,
  hidden or not.
- **None of them re-queues a page.** They're applied without Claude, like
  `party` rules.

Suggest phrases over single words (below, under **Privacy**).

### The field

`access` joins `PAGE_FIELDS`: `unlisted` or `sealed`.

- `pageSchema` refuses it on session, hero, and party pages and the landing
  page (`schema:rule`).
- **The ruling is its only source.** A new `accessSource(text, access)`,
  beside `partySource`, sets `access` from the rulings on every source, on
  every run, in both paths, and removes it from a page no ruling names. So
  removing the ruling lists the page again, as removing a `party` rule
  does. The generator check and the helper's `check` warn when a source
  sets an `access` the rulings don't (`access:unruled`), so a writer hears
  about it.
- A typo in a ruling (`unlistd`) lists the page. That's only a spoiled
  puzzle, never a leak, because the page meets the policy either way. The
  sync report's counts ("2 hidden pages, 1 sealed") let the DM spot it.

### Addresses

- A hidden page lives at **`hidden/<token>`**. The token is 16 random
  characters from `[a-z0-9]` (about 80 bits), made by the tooling when the
  page is first hidden, and kept in the manifest's `slug`.
- `slugFor` keeps the token while the page stays hidden, so a retitle
  doesn't move it. A page that stops being hidden moves to its usual slug.
  If it's hidden again, it gets a new token, and the old address no longer
  works. Its signature doesn't change (the helper imports it, SPEC §5.14).
- `expectedFolder` returns `hidden` for a page with `access`. The page
  rules accept a page with `access` only at `hidden/` plus a token, and a
  page without `access` never under `hidden/` (`schema:slug`).
- The compiler resolves a link to a hidden page through the manifest, as
  for any page, so a door's link is the hidden address.

### Keeping hidden pages out of view

Every place on the site that lists pages leaves hidden pages out.

| Where | How |
| --- | --- |
| The sidebar | `hidden/` isn't in the sidebar config. The content transform also sets `sidebar.hidden` |
| Search | The transform sets `pagefind: false`, so Starlight leaves out `data-pagefind-body` and Pagefind skips the page |
| Browse pages | `hidden` isn't a browse group |
| The landing page's recent pages | The catalog leaves hidden pages out |
| "Mentioned in" | A hidden page never counts as mentioning another page. A hidden page shows no "Mentioned in" of its own, which would list its doors |
| Link previews | Hidden pages aren't in `link-previews.json`, so a door gets no card |
| "On this page" (sealed records) | The transform sets `tableOfContents: false`, since it would list the record's headings |
| The effect stylesheet | When [effects that spread](effects-that-spread.md) is built, hidden pages are left out of it, so a door never glitches. Whichever lands second adds this |

### Secret doors

- **A door is any link, in a page's text, to a hidden page:**
  `[[The Tide Cellar|the cellar stairs]]`. A writer adds one only where the
  DM asks for it, in the interview or in a ruling on the door's note.
- **CSS alone styles it:** `.sl-markdown-content a[href^='/iridian-portal/hidden/']`
  takes the colour of the text around it and loses its underline. It keeps
  the pointer cursor and the focus ring. That's the tell: a reader who
  sweeps the page with a mouse, or tabs through it, finds the door. On a
  phone, only a tap finds it. A screen reader announces it as a link, as it
  must.
- **A door can be a blank:** `[[The Tide Cellar|██████]]`. The redaction
  plugin wraps the `█` inside the link, so on a corrupted page the door
  glitches like every other blank.
- check-site's content allowlist doesn't change: a door is an ordinary
  link.

### Words of power

**Normalizing.** In `src/lib/hidden.mjs`, shared by the sync, the build,
and the browser: Unicode NFKC, lowercase, curly quotes made straight,
everything but letters, digits, and spaces removed, runs of spaces
collapsed, and the ends trimmed. "The Tide keeps its own ledger!" and "the
tide keeps its own ledger" are the same word.

**Keys.** A word's key is PBKDF2-SHA-256 of the normalized word, with the
site's salt and iteration count, 32 bytes long.

- The salt is 16 random bytes, made by the sync once and reused, read back
  from the content repo's keys file (below).
- The iteration count is a constant in `src/lib/hidden.mjs`. Start at
  200,000 and tune it so that a mid-range phone derives a key in about a
  quarter of a second. It's written into both files, so a change can be
  read.

**The keys file** (private, in the content repo). After the final check, the
sync writes `assets/hidden.json`, and commits it only when it changes:

```json
{
  "version": 1,
  "salt": "<base64url>",
  "iterations": 200000,
  "pages": [
    { "page": "hidden/k3v9q2m7x8p4t6wa", "sealed": false, "keys": ["<base64url>"] },
    { "page": "hidden/x8f2c5n1r7d3h9qe", "sealed": true, "keys": ["<base64url>"] }
  ]
}
```

- It has one entry per hidden page, with the keys of its words: none for
  an unlisted page with no words, exactly one for a sealed record.
- **It holds keys, never words.** The content repo is private, and it
  already holds every page in plain text, so a key there gives nothing new
  away. The words stay in the vault.
- `stage-content` copies it to `src/content/hidden.json` (git-ignored). The
  deploy's sparse checkout already covers `/assets/`.
- Local mode and the vault's helper write it the same way, since they share
  the sync's phases.

**The word index** (public). A static endpoint, `src/pages/words.json.js`,
builds `/words.json` from the staged keys file:

```json
{ "v": 1, "salt": "<base64url>", "iterations": 200000, "entries": ["<base64url>", "<base64url>"] }
```

- It has one entry per word: AES-256-GCM, under that word's key, of
  `{"go":"/iridian-portal/hidden/<token>/"}`, written as base64url of the
  IV and the ciphertext. The IV is the first 12 bytes of HMAC-SHA-256 of
  the plaintext under the key. So an unchanged entry is the same in every
  build, and no IV repeats under one key for different plaintexts.
- Entries are sorted, so their order says nothing. Without the word, an
  entry is noise: it doesn't name its page, and nothing says which entry is
  whose.
- The file is always written, even with no entries.

**In the search box.** `src/components/Search.astro` overrides Starlight's
`Search`: it renders the default, plus a bundled script, `src/scripts/words.js`.

- On the first input in the search dialog, it fetches `words.json` once.
  If that fails, if `crypto.subtle` is missing, or if there are no entries,
  it does nothing more, and search works as it always has.
- 500 ms after the reader stops typing, it normalizes the term. If the term
  has 5 to 80 letters or digits, it derives the key (cached per term) and
  tries to decrypt each entry. A wrong key fails GCM's check, so there are
  no false matches.
- **On a match**, it shows the special result above Pagefind's results,
  outside the part of the dialog Pagefind redraws: a line of in-world text
  ("Something answers.") and one link to the hidden page, built with
  `createElement` and `textContent`. A destination that isn't under
  `<base>/hidden/` with a well-formed token is ignored.
- **Following it** stores the key in `sessionStorage` under the page's
  token, so a sealed record opens on arrival (an unlisted page ignores it),
  then goes there.
- When the term changes, the special result goes. Pagefind's own results
  are never touched; the word itself will usually find nothing there.
- Nothing is sent anywhere: the key is derived and checked in the browser.

### Sealed records

**At build time,** in this order, in every workflow that builds the site:

1. **Astro builds the sealed record** like any page, at its hidden address,
   with Pagefind and "On this page" off. Its title, badges, and description
   render as usual: they're what the seal shows. Its body renders in the
   content area. `MarkdownContent.astro` adds the seal, outside the content
   area: `<div class="portal-seal" data-seal="<token>">`.
2. **check-site** checks every page, including sealed records in plain
   text, as today.
3. **`scripts/seal.mjs dist`** seals each record. It reads the staged keys
   file, cuts out the inner HTML of the record's `.sl-markdown-content`,
   encrypts it under the record's key (AES-256-GCM, IV as above), writes
   `dist/sealed/<token>.json` (`{ "v": 1, "data": "<base64url>" }`), and
   leaves the content area empty. It prints counts only, and fails on a
   sealed page with no key, or a key with no page.
4. **`check-site --sealed`** is the final check: everything check-site
   checks anyway, plus every sealed page's content area is empty and its
   blob exists and is well-formed, and every blob belongs to a sealed page.
5. Only then is the site uploaded.

The plain text exists in `dist/` only between steps 1 and 3, on the runner,
and is never uploaded. A workflow that left out the seal step would fail at
step 4.

**What the reader sees.** The record's title, badges, and description, and
the seal: a wax disc drawn in CSS, with "This record is sealed." Without
JavaScript, that's all. With it, `src/scripts/sealed.js` (bundled, loaded
only on sealed records):

- If `sessionStorage` holds a key for this token (from the search box), it
  tries that first.
- Otherwise it builds a labelled text input ("Speak the word") and a
  button. Enter submits.
- On submit, it gets the salt and count from `words.json` (once), derives
  the key, fetches `<base>/sealed/<token>.json`, and decrypts it.
- **A wrong word:** "The seal holds.", in a polite live region. The input
  keeps its text and focus. There's no lockout: it's a static site, and
  there's nothing to protect but a puzzle.
- **The right word:** the record's HTML goes into the empty content area,
  the prompt goes away, the key goes into `sessionStorage` (so the record
  stays open in that tab until the tab closes), and focus moves to the start
  of the record. A short "seal breaking" animation plays, with
  `prefers-reduced-motion: no-preference` only.
- Link previews work in the opened record, since their script delegates
  from `.sl-markdown-content`.

**Setting `innerHTML`.** This is the one place the portal does. It's safe
here: the HTML is the site's own build output, checked by check-site before
it was sealed, and GCM authenticates it under the word's key, so a changed
blob doesn't decrypt. Anyone who could replace files on the live site could
change any script anyway.

**What a sealed record can't hold:** images, downloads, and skill trees
(`sealed:media`). Each is a public file at its own address, so sealing the
page wouldn't seal them. The page rules hold a sealed record that has one.

### Interface text

The special result, the seal, and the prompt speak in the archive's voice.
Draft: "Something answers." with "Follow it"; "This record is sealed.";
"Speak the word" and "Break the seal"; "The seal holds." The DM settles the
wording at review. When [the archive's voice](archive-voice.md) is built,
the text goes in its `src/site/voice.mjs`; whichever lands second moves it.

### The writers

- **`CLAUDE.md`**, a **Hidden pages** paragraph in the publication policy:
  - an unlisted page or sealed record is published, and needs the same
    evidence as any page. Hidden isn't unpublished: page sources can be
    read and words guessed;
  - `access` comes from the DM's `unlisted` or `sealed` ruling, and the
    tooling sets it. Never write it yourself;
  - a secret door is a link to a hidden page. Add one only where the DM
    asks for it;
  - never write a word of power anywhere: not in a page, a source, a held
    item, a report, a commit message, or a log. Words live only in the
    Policy and in note frontmatter;
  - a sealed record's title, badges, and description show on its seal. Its
    title should be a description that gives nothing away ("A Sealed
    Letter") unless the DM says otherwise;
  - no images, downloads, or trees on a sealed record.
- **`.claude/skills/sync-portal/SKILL.md`:** never write `access`; the door
  rule. The generator never sees `word` lines.
- **The vault's `/portal-page`** lives in the vault. Tell the DM what it
  needs (SPEC §5.14). Its interview offers the three rulings when the DM
  wants a hidden page, and suggests phrases over single words. The helper's
  `context` says whether a note is hidden and whether it has a word, never
  printing the word into anything that's committed. Check this repo's
  change against the helper with a `refresh` and a `check` on the real vault
  (counts only) before pushing, as `STATUS.md`'s **Carried forward**
  (General) asks.

### Workflows

- **`deploy.yml`:** after "Check privacy guards", add "Seal records"
  (`node scripts/seal.mjs dist`) and "Check sealed records"
  (`node scripts/check-site.mjs dist --sealed`), before the upload. Both
  print counts only. The upload step stays as it is (DM, 2026-12-19).
- **`ci.yml`:** the same two steps after the fixture build's check, before
  the site tests, so they test what deploys.
- **The private preflight** (`preflightBuild`): the same two steps.
- **`package.json`:** a `seal` script. `CLAUDE.md`'s **Commands** and the
  README's deploy section say so.

## Privacy and checks

### What a reader can reach without the way in

| Who | Unlisted page | Sealed record |
| --- | --- | --- |
| A reader of the site | Nothing, until they find a door or a word | The seal: title, badges, description |
| A reader of a door page's source | Its address | Its address, and the seal |
| A reader of the deploy log or the Pages artifact (accepted, DM, 2026-12-19) | Every hidden address, and an unlisted page's whole text | Addresses, and ciphertext only |
| A reader of this repo | How it all works, and fixture words only | The same |
| Someone guessing words against `words.json` offline | A shortcut to a page they could reach anyway | The record, if they guess its word |

So anything that must not be read early goes in a sealed record, under a
phrase. A three- or four-word phrase resists guessing; a single dictionary
word falls to a patient player with a word list. Either way, everything
hidden meets the publication policy.

The seal's prompt and the search hook are the first places a reader types
something the site acts on. They keep nothing beyond the tab's
`sessionStorage`, send nothing anywhere, and show nothing to anyone else,
so they're none of the features SPEC §1 rules out (logins, comments, player
edits, per-player views). Record that when this is folded into SPEC §1.

### Checks

- **The sync, local mode, and the helper:** the rules above, as held items
  (`access:sealed-word`, `sealed:media`) or warnings (`words:short`,
  `words:duplicate`, `words:listed`, `access:unruled`), with counts only. A
  word never reaches the report, the state, the generator, or a log.
- **The build guard:** the keys file parses; every page in `docs/hidden/`
  has an entry and every entry a page; a sealed entry has exactly one key;
  no sealed page shows an image, download, or tree; and no page outside
  `hidden/` carries `access`.
- **check-site** (every run):
  - links into `hidden/` appear only in page text. One anywhere else (the
    sidebar, "Mentioned in", browse pages, the landing page) fails
    (`hidden link`);
  - no hidden page has `data-pagefind-body`, and no Pagefind fragment
    (decompressed) names a hidden URL;
  - no hidden page is a key in `link-previews.json`, or in `effects.css`
    if it exists;
  - `words.json` has only its fields, a valid salt and count, and
    well-formed entries;
  - a sealed page has no "On this page".
- **check-site `--sealed`** (the final run): all of that, plus every sealed
  page's content area is empty, its blob exists, is well-formed, and is
  within the HTML budget, and every blob in `sealed/` belongs to a sealed
  page.
- **Logs** print counts only, such as "2 hidden pages (1 sealed), 3 words".

## Files

| File | Change |
| --- | --- |
| `src/lib/hidden.mjs` | New: normalizing words, deriving keys, encrypting and decrypting entries and blobs, and the constants. Web Crypto only, shared by the sync, the build, and the browser |
| `src/lib/model.mjs` | `access` in `PAGE_FIELDS`, `portalFields`, and `pageSchema`; `expectedFolder` for hidden pages |
| `src/lib/page-rules.mjs` | Hidden slugs; `sealed:media` |
| `scripts/lib/policy.mjs` | Parse `unlisted`, `sealed`, and `word`; `word` is private |
| `scripts/lib/generator.mjs` | `accessSource`; `slugFor` keeps a hidden token |
| `scripts/sync.mjs`, `scripts/sync-local.mjs` | Apply access where the party rules are applied; write `assets/hidden.json`; the preflight's seal steps; counts |
| `scripts/generator-check.mjs` | Apply access; the `access:unruled` warning |
| `scripts/stage-content.mjs` | Stage the keys file |
| `scripts/build-fixture-site.mjs` | Write the fixture's keys file with the sync's function |
| `src/integrations/content-guard.mjs` | The guard rules |
| `src/content.config.mjs` | `pagefind`, `sidebar.hidden`, and `tableOfContents` for hidden pages |
| `src/site/catalog.mjs` | Leave hidden pages out of backlinks and recent pages |
| `src/pages/link-previews.json.js` | Skip hidden pages |
| `src/pages/words.json.js` | New: the word index |
| `src/components/MarkdownContent.astro` | No "Mentioned in" on hidden pages; the seal and its script on sealed records |
| `src/components/Search.astro` | New: Starlight's search, plus the words script |
| `src/scripts/words.js`, `src/scripts/sealed.js` | New |
| `src/styles/portal.css` | Doors, the seal, the prompt, and the special result |
| `scripts/seal.mjs` | New: the seal step |
| `scripts/check-site.mjs` | The checks above, and `--sealed` |
| `.github/workflows/deploy.yml`, `.github/workflows/ci.yml` | The seal steps |
| `package.json`, `.gitignore` | `seal`; `src/content/hidden.json` |
| `CLAUDE.md`, `.claude/skills/sync-portal/SKILL.md`, `README.md` | The writers' rules, the commands, and the deploy |
| Fixture world | An unlisted page (*The Tide Cellar*) with a door from *The Brass Lantern* and a word; a sealed handout (*Orla's Last Letter*) with its word; a door inside a blank on *The Harbor Ledger*. The words are invented, and appear only in fixture rulings and tests |

## Tests

- **`hidden.mjs`:** normalizing (case, punctuation, curly quotes, spaces,
  NFKC); a known-answer key (a fixed word, salt, and count give a fixed
  key); encrypting then decrypting; a wrong key fails; the same input gives
  the same output.
- **Policy:** the three rulings, in the Policy and in frontmatter;
  `sealed` beats `unlisted`; a short word, a shared word, a word on a
  listed page, and a sealed record with no word or two; `word` lines never
  in `policyForGenerator` or `publicLines`.
- **`accessSource` and `slugFor`:** `access` set and removed with the
  ruling; a token kept across runs and retitles; a new token when a page is
  hidden again; refused on session, hero, party, and landing pages.
- **Compiler and page rules:** a link to a hidden page compiles to its
  address; a hidden page at a normal slug, or a normal page under
  `hidden/`, fails; a sealed page with an image fails.
- **Sync and local mode:** `assets/hidden.json` holds keys and never words
  (a test searches the content tree, the state, and the run's output for
  the fixture words); unchanged rulings leave it byte-identical; the salt
  is reused; logs print counts only.
- **Guard and check-site:** each rule above, passing and failing;
  `--sealed` fails on an unsealed record, a missing blob, and a stray blob.
- **`seal.mjs`:** seals a fixture record, and the blob decrypts with the
  fixture key to the original HTML; a sealed page with no key fails.
- **Site tests** (on the sealed build): the unlisted page exists and
  appears in no sidebar, browse page, "Mentioned in", recent list, preview
  index, or Pagefind fragment; the door on *The Brass Lantern* links it;
  the sealed record has its seal, no "On this page", and an empty content
  area; its blob decrypts with its fixture word to HTML holding its
  source's text; `words.json` decrypts with the fixture words to the two
  addresses, and to nothing with a wrong word; the search script is a
  bundled module on every page, and the seal script only on the sealed
  record.
- **By hand**, on the fixture site and then the live one: find the door with
  a mouse, the keyboard, and a tap; type each word into the search on a
  desktop and a phone, and follow the special result; a wrong word and a
  near miss; open the record from its seal with the right word and a wrong
  one; reload it in the same tab (still open) and open it in a new one
  (sealed); reduced motion; VoiceOver on iOS on the prompt and the opened
  record.

## Done when

- The DM rules, in the vault, an unlisted page with a door and a sealed
  record with a word, and on the live site:
  - the door finds the unlisted page;
  - each word in the search box shows the special result, which leads to
    its page;
  - the seal opens with its word, and with nothing else;
  - neither page appears in the sidebar, search, browse pages, "Mentioned
    in", the recent pages, or link previews.
- The live sealed record's HTML and its `sealed/` file hold none of its
  plain text.
- `npm test`; `npm run build:fixture && npm run check:site && npm run seal
  && npm run check:site -- --sealed && npm run test:site`; and
  `sync-local --generator stub --budget 0 --preflight` against the real
  repos (STATUS **Carried forward**, General) all pass.
- The DM has the `/portal-page` changes, or they're made with the DM's
  go-ahead, and the helper's `refresh` and `check` pass.
- Lighthouse accessibility is at least 95 on the sealed record, closed and
  open.
- `STATUS.md` records how each point was checked.

## Out of scope

- Hiding the deploy log's file list, or deleting the Pages artifact after
  a deploy (DM, 2026-12-19). If unlisted pages ever need that, it's a
  workflow change: archive without listing the files, and delete the
  artifact once the deploy succeeds.
- Several words for one sealed record, sealed sections of an ordinary page,
  and images, downloads, or trees in a sealed record.
- Words that do anything but lead to a hidden page, such as spells that
  change the site.
- Remembering opened seals beyond the tab, hints, counting attempts, and
  lockouts.
- Words or doors for listed pages.
- Hidden session pages, hero pages, party pages, and a hidden landing page.

## When it lands

- `STATUS.md`: a dated **Update** section with how it was checked and the
  review rounds; mark the row in **Future features** done; add the
  `/portal-page` follow-up, and any live check waiting on the DM, to
  **Carried forward**.
- `SPEC.md`: fold into §1 (the seal's prompt and the search hook keep and
  send nothing), §3 (hidden isn't unpublished), §4.5 (the word index, the
  sealed files, and keys in the content repo), §5.1 (the field, the
  `hidden/` folder, and `assets/hidden.json`), §5.2 (unlisted pages, doors,
  the search hook, sealing, and the checks), §5.7 (hidden slugs in the
  manifest), §5.9 (the checks), §5.11 (the rulings; `word` lines are
  private), §5.12 (the seal steps), and §5.14 (the helper), with a dated
  line in §2.
- This spec: set its status to **Built**, with the date. Update the table
  in `docs/specs/README.md`.
