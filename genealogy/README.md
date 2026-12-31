# Blackwood Family Atlas

A static, responsive genealogy explorer hosted by GitHub Pages at `/misc/genealogy/`.
There is no build step, external API, analytics, font service, or JavaScript dependency.

## Sharing a tree

Open **Share** and select **Copy link** or **Download PNG**. From a person’s record the PNG starts at that person, using the current direction and depth. For example,
`#tree/mary-adair/descendants?depth=3&zoom=fit` fits three generations of
descendants to the recipient’s screen. The tree URL also preserves the
hypotheses toggle, layout, manual zoom percentage and relative scroll position.
Choose Horizontal or Vertical under Layout. PNG exports follow that choice.
Over either diagram, pinch with two fingers on a phone or trackpad or hold Ctrl or Command while scrolling
to zoom at the pointer. Ordinary scrolling pans. Hover or focus the diagram
and use + or − to zoom, 0 to reset, or F to fit.
Default settings are omitted so existing links still work. The Share button
is hidden for local imports, which never put local IDs into the address.

**Download PNG** draws the complete tree through the chosen depth, including
offscreen branches, directly in the browser. Check for private details before
sharing a PNG from a local import. Large trees automatically use a lower
pixel density to fit mobile canvas limits.

## Updating the atlas

The research document is the **source of truth**, and `tree.json` is its structured,
public-safe projection. The explorer loads the JSON at runtime, so a data change
automatically updates the tree, profiles, search, people index, branches, timeline,
research ledger, and source index. No HTML/CSS/JS changes are necessary.

When the research document is updated:

1. Read the latest authorized copy of the family research document in Google Docs.
   Read the addenda first: corrections based on stronger sources supersede earlier
   notes. Do not change document sharing or publish its raw content.
2. Compare it against `tree.json`. Add people, aliases, links, dated events,
   evidence, and research questions; update existing records using their stable IDs.
   Do not silently delete competing claims: move them into the notes/ledger and
   mark the status accordingly.
3. Review privacy manually. This is a **public repository**. Include only historical
   deceased persons or persons securely known to have lived long ago, historical
   locations and non-sensitive notes. Anonymize recent-generation connectors and
   never publish living people's names, ages, precise birth dates, current addresses,
   contact details, health information, minor children, or identifying numbers.
   Do not put sensitive data anywhere in the Git history, even a branch or draft PR.
   Public validation rejects Google Docs and Drive file links in citations and notes
   because their sharing settings cannot be verified. Cite the underlying record.
4. Run `python genealogy/validate.py`, `python genealogy/test_data.py`, and `node genealogy/test_search.js`.
   Review the diff, especially new or corrected links, and the rendered browser.
5. The authorized scheduled sync may commit only the validated public-safe `tree.json`
   to `main` using its current blob SHA to avoid overwriting a concurrent update.
   If any validation or privacy check fails, stop and request review. The existing
   Pages workflow publishes the change; verify its outcome. Bump `updated` when
   historical data changes, record `sourceModified`, and record the provider's
   `sourceSha256` when available, in the same JSON update. Never advance the
   checkpoint before successful review. The Sources view shows the included revision.

### Prompt for an authorized research agent

> When you finish updating the family research document, synchronize the historical
> research into blackary/misc/genealogy/tree.json following this README. Preserve
> stable IDs, correct superseded data, retain conflicts, attach individual sources
> to each relationship, and never expose living-person or sensitive information
> in the public repository. Validate the JSON, inspect the diff, and publish only
> validated public-safe data. If the document fingerprint is unchanged, don't commit.

This workflow intentionally does not provide a public URL for the private Google
Doc, nor does it ask the browser for access tokens. Direct live synchronization
from a private unstructured Google Doc is performed by the authorized scheduled
agent, not the public browser.

### Local private data

Use **Load local JSON** in the explorer to load a compatible JSON on your own device.
The file is parsed in-memory; it is never uploaded, saved to local storage, or
shared. Refreshing the page restores the public dataset. Do not commit a private
file, even temporarily. To validate one locally use
`python genealogy/validate.py --private /path/to/private.json`.

## Data format (schema version 1)

- `people`: stable unique `id`, `name`, `branch`, text `birth`, `death`,
  `place`, `notes`, optional `aliases` array, `sources` source ID array,
  `status` (supported/tentative/conflict), and optional `private` boolean.
  Keep dates as strings so ranges, approximate and competing dates remain visible.
- `links`: `from`, `to` person IDs, `type` (parent/spouse), `status`,
  `sources`, and `note`. **Parent links point parent → child.** One direction is
  sufficient for spouse links. Do not insert a speculative relationship as supported.
- `sources`: unique `id`, `title`, `kind`, optional HTTPS `url`, `detail`.
- `events`: numeric `year`, human-readable `date`, `title`, `people` ID array,
  `place`, `sources`, `note`, and `kind` (Migration/Marriage/Faith/Record/Milestone).
  Birth/death events are generated from people when requested in the timeline.
- `issues`: `title`, `people`, `detail`, `next`, `sources`,
  `status` (open/conflict/resolved).
- `branches`: `label` and `root` person ID for navigation shortcuts.
- `updated`: ISO date of the public projection; `sourceModified`: ISO UTC timestamp of the Google Doc revision reviewed; optional `sourceSha256`: the provider-reported SHA-256 checksum of that same reviewed revision. `schemaVersion`: 1.

Evidence label **supported** means the supplied research has affirmative evidence,
not that every detail has been proven by an original record. **Tentative** denotes
a working hypothesis; **conflict** denotes competing evidence. Sources distinguish
original records, contemporary histories, indexes, and user-contributed trees.

## Local preview and checks

From the repo root:

```sh
python genealogy/validate.py
python genealogy/test_data.py
node genealogy/test_search.js
node --check genealogy/app.js
node --check genealogy/tree-png.js
# Reproduce the CI schema check in a local Python environment
python -m pip install "jsonschema==4.26.0"
python genealogy/check_schema.py
# Optional, with Python Playwright and Chromium installed
python genealogy/check_tree.py
python -m http.server 8000
```

Open `http://localhost:8000/genealogy/`. Test the tree in both directions, turn
hypotheses off, change generations and zoom, search aliases (e.g. Eleseander),
filter by year/branch/evidence, compare Smart search against All fields, jump across the timeline, inspect a source and
research question, and load the public JSON locally with the file picker.

### Reviewing changes

Use `python3 genealogy/atlas_cli.py diff-summary` to compare record counts
with Git HEAD, or pass `--base path/to/baseline.json`. The summary omits
record contents. Review the actual diff privately for evidence and privacy.

Install the schema validator shown above before running
`python3 genealogy/atlas_cli.py upsert-person patch.json`. This dry-runs a
partial person object containing its stable ID against the same schema and
public data checks used in CI. Add `--write` to save a changed record locally.
The public validator requires connected people, so add new people and their
relationships together in the dataset before using the helper for refinements.
The helper leaves dates and research checkpoints alone. The editor schema
is in `tree.schema.json`. Run all release checks after any change.

## Exploring connections

Select **Unlimited** under Generations to follow all recorded generations in
either direction. Shared tree URLs use `depth=all`. The active hypothesis
filter still applies. Separate paths to a shared ancestor remain visible.

**Find connection** starts from the current tree root. Filter either selector
by name, alias or year. The diagram shows a shortest path through
parent, child and spouse links. Parents appear above their children or to
their left in horizontal mode. Select a name on the path to jump to its
entry in the ordered list below. Switch off hypotheses to
search again using supported links only. A path through a spouse is not evidence
of biological descent. Select any card to open its record.
