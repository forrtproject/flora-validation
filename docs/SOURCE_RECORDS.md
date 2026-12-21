# Source Records — entry-sheet ingest and review

The **Source Records** tab in the admin panel is a spreadsheet-like view of the FLoRA
entry sheets, backed by a Postgres table that a nightly GitHub Action fills. Admins
browse and search those rows in the browser and rule on duplicates; a separate script
turns them into the FLoRA dataset. Records are corrected there, in the **FLoRA** tab
(§9.4): a source record always stays as its source supplied it.

This document is the complete picture: what it does, why it is built this way, how to
operate it, and what goes wrong.

---

## Contents

1. [Why this exists](#1-why-this-exists)
2. [The whole flow in one picture](#2-the-whole-flow-in-one-picture)
3. [The entry sheets](#3-the-entry-sheets)
   - [3.1 What is different about spreadsheet B](#31-what-is-different-about-spreadsheet-b)
   - [3.2 Our own validated records](#32-our-own-validated-records-validated)
   - [3.3 Records added by hand](#33-records-added-by-hand-manual)
4. [Prerequisite: the sheet UUID](#4-prerequisite-the-sheet-uuid)
   - [4.1 Locked rows](#41-locked-rows-apps_scriptlockgs)
5. [The registry (`sources.yml`)](#5-the-registry-sourcesyml)
6. [The sync (`sync_sources.py`)](#6-the-sync-sync_sourcespy)
7. [Database schema](#7-database-schema)
8. [The admin tab](#8-the-admin-tab)
9. [The transform (`transform_sources.py`)](#9-the-transform-transform_sourcespy)
   - [9.1 FLoRA record ids](#91-flora-record-ids-flora_registrypy)
   - [9.2 Identifiers: what actually exists](#92-identifiers-what-actually-exists)
   - [9.3 The FLoRA tab](#93-the-flora-tab)
   - [9.4 Correcting a FLoRA record](#94-correcting-a-flora-record-flora_editspy)
   - [9.5 Entry checks on the stored dataset](#95-entry-checks-on-the-stored-dataset-entry_checkspy)
10. [The GitHub Action](#10-the-github-action)
    - [10.1 The "Run pipeline" button](#101-the-run-pipeline-button)
11. [Common tasks](#11-common-tasks)
12. [Troubleshooting](#12-troubleshooting)
13. [Design decisions and why](#13-design-decisions-and-why)
14. [Known limits](#14-known-limits)

---

## 1. Why this exists

The FLoRA preparation pipeline (an R notebook, mirrored at
[`docs/FLoRA_Preparation_Pipeline.r`](FLoRA_Preparation_Pipeline.r)) reads the entry
sheets straight from Google, filters and deduplicates them inline, and emits
`flora.csv`. That works, but it means:

- nobody can see a source record unless they open the Google Sheet
- a malformed DOI or a mis-coded outcome can only be fixed by editing the sheet
- corrections have no author, no timestamp, and no history
- the cleaning rules are buried in an R notebook

This system puts the source records in a database with a review UI on top. Corrections
are made in the web app, attributed and timestamped, on the FLoRA record a source record
feeds. The source record stays as imported, and the correction is applied on top of every
subsequent build automatically.

**It does not replace the R pipeline.** It replaces the *sheet-reading front end* of
it, and produces the same column shape.

---

## 2. The whole flow in one picture

```
  Google Sheets (2 tabs)
    │   Apps Script stamps a static UUID in the `id` column
    ▼
  sync_sources.py            ← nightly, 03:00 UTC
    │   6 integrity gates → filter to accepted → INSERT ONLY
    ▼
  source_records  (Postgres, 1,653 rows)   ◄── authoritative from here on; never edited by hand
    ▲   also: sync_validated.py (VAL-), the adjudication (ADJ-), and every save of a
    │   record added by hand in the FLoRA tab, manual_records.py (MAN-, §3.3)
    │
    ├─► Admin panel "Source Records" tab
    │      browse · search · filter · read-only record panel · duplicate review
    │
    ▼
  transform_sources.py       ← nightly, right after the sync
    │   merge outcome → clean DOIs → exclude → strip url → dedup → project
    │   → the corrections in flora_record_changes, applied on top
    ▼
  output/flora_entry_sheets.csv  (1,590 rows × 14 FLoRA columns)
    ▲
    └── Admin panel "FLoRA" tab: records are corrected here; each save is a row
        of the change log (who, when, note, before → after) and rewrites the
        record in flora_data at once (flora_edits.py, §9.4)
```

The single most important property: **the sync only ever inserts.** Once a row is in
the database, the Google Sheet can never change it again. Corrections made in the web
app are permanent and do not need to be mirrored back to the sheet. Nor do they change
the row: they are stored against the FLoRA record, so `source_records` always shows
what the source said.

---

## 3. The entry sheets

Sheets come from **two** published Google spreadsheets. Tabs of the same spreadsheet
share one sharing permission — if it breaks, they break together — while the two
spreadsheets fail independently.

**Spreadsheet A — the original entry sheets** (registry key `document`):

| Sheet | gid | Raw rows | Accepted | Prefix |
|---|---|---:|---:|---|
| replications | `863031634` | 4,043 | **1,635** | `REPL-` |
| reproductions | `984458430` | 157 | **18** | `REPRO-` |

**Spreadsheet B — "Validating FReD replication success - Brinna"** (registry key
`fred_document`). All three are replications, and all three differ structurally from
spreadsheet A — see [§3.1](#31-what-is-different-about-spreadsheet-b):

| Sheet | gid | Raw rows | Accepted | Prefix | |
|---|---|---:|---:|---|---|
| replication success | `984458430` | 1,979 | **983** | `FRED-` | |
| replication success - BACKUP | `513210700` | 1,968 | *(974)* | `FREDB-` | **disabled** |
| SCORE 2025 validation | `1421575264` | 88 | **88** | `SCORE-` | no validation column |

The two remaining tabs of spreadsheet B — `Data validation` (`593748463`) and
`File links` (`177801713`) — are working sheets, not entry sheets, and are not
registered.

Note that gid `984458430` appears in both spreadsheets. gids are only unique within a
spreadsheet, and identity here is `(source, sheet_row_id)`, so the collision is
harmless — but it does mean a gid alone never identifies a sheet.

"Accepted" means `validation_status` (replications) or `validation` (reproductions and
the FReD tabs) is one of:

```
validated - chosen        validated - changed        validated - unchanged
```

Everything else — blank, `help needed`, `on hold`, `awaiting validation`,
`validated - discarded` — is left in the sheet and never ingested.

### 3.1 What is different about spreadsheet B

Three differences, each absorbed by a registry key rather than by code:

**The header is not the first row.** Both `replication success` tabs open with a
banner row (`should include success criterion` over the outcome columns). Parsed
normally, pandas takes that banner as the header and every real column comes back as
`Unnamed: N`, so gate 4 reports the entire sheet missing instead of the header being
off by one. `header_row: 1` moves the header down.

**The UUID is in `flora_id`, not `id`.** These tabs *do* have a column named `id` — it
holds `doi_o` and `doi_r` concatenated. Pointing `id_column` at it would key every row
on a DOI pair. `_validate_registry` now refuses any source whose `id_column` is not
also in `expected_columns`, so this fails once at startup rather than once per row.

**`SCORE 2025 validation` has no validation column.** It is an already-curated list, so
there is no per-row status to gate on. Its registry entry declares `validation_column:`
explicitly empty, every fetched row is accepted, and `validation_status` lands NULL —
which is what distinguishes these rows from ones a coder actively marked accepted.

The BACKUP tab is registered but `enabled: false`. It is ~98.5% the same studies as
`replication success` measured on `doi_o`+`doi_r`, but it shares **zero** `flora_id`
values with it, so nothing dedupes the two. Under insert-only those ~974 duplicate
rows would be permanent. It stays in the registry so the tab is documented and one
flag away, rather than silently forgotten.

Columns these tabs carry that `source_records` has no home for — `fred_id`, `link_r`,
`study_r`, `entries_per_rep`, `frq`, `validator`, `validator_notes`, and the sheet's
own `id` — are not promoted and stay recoverable in `raw`. Neither tab has a `year`
column, so `year_r` is NULL for every FReD row.

### Columns taken from each sheet

Seven columns are shared. The rest differ, which is why one table carries both with
`type` as the discriminator and unused columns left NULL.

| | replications (14) | reproductions (17) |
|---|:---:|:---:|
| `ref_o` `doi_o` `url_o` | ✅ | ✅ |
| `ref_r` `doi_r` `url_r` | ✅ | ✅ |
| `abstract_r` | ✅ | ✅ |
| `validation_status` | ✅ | ✅ *(sheet calls it `validation`)* |
| `outcome` `outcome_quote` `out_quote_source` | ✅ | — |
| `year_r` | ✅ *(sheet calls it `year`)* | — |
| `alt_identifier_o` `alt_identifier_r` | ✅ | ✅ *(reproductions since 2026-11-16)* |
| `study_o` | — | ✅ |
| `outcome_computation` + `_quote` + `out_quote_computational_source` | — | ✅ |
| `outcome_robustness` + `_quote` + `out_quote_robust_source` | — | ✅ |

Two renames happen at ingest, and nothing else:

- `validation` → `validation_status` (same concept, different sheet name)
- `year` → `year_r` (verified: it matches the year in `ref_r` 58.5% of the time versus
  3.1% for `ref_o`, so it is the replication-side year)

Every other sheet column — `prep_notes`, `quote validated`, `target_match_liberal`,
`Coder`, `validator`, `validator_notes`, `id challenge` — is preserved verbatim in the
`raw` JSONB column. Nothing a coder typed is ever discarded.

**Reproductions do not have an `outcome` column.** They carry a two-dimensional
outcome, and the single FLoRA label is derived downstream (see [§9](#9-the-transform-transform_sourcespy)).

---

### 3.2 Our own validated records (`validated`)

Not a sheet. [`sync_validated.py`](../sync_validated.py) projects the project's own
`validated` table into the same grid under the source key `validated`, prefix `VAL-`,
so everything feeding the FLoRA dataset is reviewable in one place — and so the
duplicate detector can show where the entry sheets already cover a record this project
validated itself (currently **42** such groups).

Identity is `validated.validated_record_id`, which is already a UUID, so it fits
`(source, sheet_row_id)` with nothing invented.

**This sync is not insert-only, and that is deliberate.** Insert-only exists because an
entry sheet is external, its edits are unattributed, and the database should win once a
row lands. None of that holds for a table inside this same database that we own and
that legitimately changes when an admin re-opens a record. A permanently stale copy in
the grid would be a bug, not a safeguard — so a changed validated record refreshes its
grid row and bumps `version`.

**With one hard exception:** a row whose `reviewed_at` is set has been reviewed by a
human in the grid, and is never updated. Overwriting it would silently discard a
reviewer's correction, which is exactly what insert-only was protecting against. Those
rows are counted and reported by the run instead, so a divergence stays visible rather
than being resolved by whoever wrote last.

Two fields are deliberately *not* written:

- **`validation_status` stays NULL.** That column holds the sheet coders' vocabulary
  (`validated - chosen`). These rows never passed through a sheet, so reusing one of
  those values would claim a provenance that does not exist. `source = 'validated'`
  carries the meaning instead.
- **`oa_work_id_o` / `oa_work_id_r` are left to the OpenAlex backfill**, which owns
  them; writing them here would fight `trg_clear_stale_source_oa_work_id`, the trigger
  that clears them whenever the DOI beside them is written.

For reproductions, `validated.outcome` holds the two axes joined for display
(`computationally reproducible, robust`). The grid keeps them apart in
`outcome_computation` / `outcome_robustness`, which are copied directly, so the joined
string is dropped rather than stored as a third spelling of the same data.

Everything with no column of its own — `title_o`, `title_r`, `admin_approved`,
`original_key`, `record_id`, `validated_at` — is preserved in `raw`.

It runs nightly in the same GitHub Action, after the sheet sync and with `if: always()`
so an unshared sheet cannot also stop our own records from refreshing.

```
python sync_validated.py --dry-run
python sync_validated.py
```

### 3.3 Records added by hand (`manual`)

Not a sheet either. In the FLoRA tab an admin can add a replication or reproduction
that no source holds (**Add record by hand**). [`manual_records.py`](../manual_records.py)
stores it in `manual_records`, with its history in `manual_record_events`, and every
save projects it into `source_records` in the same transaction, under source key
`manual` and prefix `MAN-`, the way the adjudication publishes ADJ- rows. So it is in
this grid and its duplicate queue at once, in the FLoRA tab at once (a live build), and
gets its FLoRA ID at the next pipeline run, nightly or **Run pipeline now** from the
save notice. It is published as `source = "manual"`; the note and the admin's name stay
in `raw` and the entry, and are never published.

- **A table of its own, not `validated` with another origin.** Those rows would publish
  as `validated`/VAL-, so they could not be told apart; take the website records'
  precedence in a merge; and flow into `validated_export.csv`, dashboards and points.
- **Fields.** The columns the build reads, cleaned at save as a correction to the same
  field is (`flora_edits.clean_value`). Required: the type; a DOI or a reference for the
  original; a DOI or a link for the replication, and its reference without a DOI; a
  replication's outcome (one `outcome_alias` maps onto itself), quote and quote source;
  both of a reproduction's verdicts, each with a quote and its source unless it is
  "not checked"; and an internal note on where it comes from. A blank quote source is
  worked out from the abstract. `study_r` is left out: the build has no column for it.
- **Duplicates are warned about, then absorbed.** As the admin types, the form lists
  records with the same identifiers, or the same DOIs where only one has a replication
  link; hidden source rows with the same fingerprint; and the website's records of the
  same replication being validated. None of it blocks the save, except identifiers on
  the exclusion list (409). Saved, an entry with another record's identifiers is
  absorbed into it: `load()` puts `manual` rows last, so the dedup (step 5) keeps the
  other row, and the pair merge (step 5b) makes the group's row from the other rows
  alone, the entry filling only blanks. The record keeps its ID and its values: no
  joined quote, no "mixed" outcome, no outcome clash. The entry fills them once every
  duplicate step is done (`preprint_dedup.apply_hand_fills`), so a value it supplies
  never competes with another source's row in a later merge, and it never replaces a
  quote the record has (`fill_blanks_by_hand`). The optional tick "a different
  study — keep it as its own record" rules the source row `distinct` (only when it does
  share identifiers; `source_records_service.resolve_duplicate`), and it becomes a record
  of its own. Only that row is ruled, so the group stays open in the Duplicates queue
  until someone rules on the other.
- **And the other way round: a hand record with its FLoRA ID keeps it.** Whoever was
  there first keeps the values. Once an entry is a FLoRA record (its row is the source
  row of a live `flora_records` record), a sheet or website row with its identifiers that
  arrives later is absorbed into it exactly as an entry arriving second would be: the
  hand record keeps its ID and values, the newcomer fills only blanks; no website
  precedence, no joined quotes, no "mixed" outcome, no clash; the same in steps 5, 5b
  and 6b. The build asks the registry which rows are a live record's source row
  (`transform_sources.load_live_primaries`, only when entries are present; the FLoRA
  tab's cache already changes with the registry) and `preprint_dedup._yields` decides,
  group by group, which rows only fill blanks. Against another source's FLoRA record a
  hand record still yields: an entry never takes over a record with an ID. Otherwise no
  preprint rule drops a hand record that has its ID. Rows filling one record fill it
  together, whichever step folded them in: those of the record's own kind first (for a
  hand record, the entries that were there with it), then in load order. A newcomer
  ruled distinct becomes a record of its own; ruling the hand row distinct leaves the
  ID where it is. An entry with no FLoRA ID yet is absorbed as before, also by a row
  arriving after it.
- **Preprint and published versions too.** An entry never removes or moves another
  source's record through the preprint rules either (2b rulings, 6b detection;
  `preprint_dedup`). Where the replication DOI to keep is held only by entries and the
  one to drop by another source, it is turned round: that record stays, with its ID,
  DOI and values, and the entries are absorbed into it (blanks only, ids recorded).
  An entry the rules drop beside another source's record is absorbed into it the same
  way. On the original side the automatic rule never moves another source's records to
  a DOI only entries hold; the entries move to theirs instead. A confirmed original-side
  ruling moves the same records with or without an entry. Switching a record to the
  published DOI is a correction in its FLoRA editor. Pairs held for review stay so.
- **Every answer says which.** `manual_records.placements()` runs the build's duplicate
  steps (0, 2, 2b, 3, 4, 5 and 5b, with the build's own functions where it has them) on
  the source rows that can share a record with the entry, with the entry last, and the
  save notice names the outcome: a record of its own (with **Run pipeline now**), or
  absorbed into REPL-000397 (whose FLoRA ID it names), with no new ID to come. The
  preprint detection after enrichment (6b) is not predicted: it needs the metadata.
- **Changed until the registry knows it under a FLoRA ID.** That is its own ID (minted
  from its display id), or the ID of the record it is the source row of, is absorbed
  into or was part of (`flora_records` primary, merged or historical source ids), as long
  as the build still puts it in that record. From then on the entry is frozen and the
  fix is made in the FLoRA editor for that record (§9.4): one place to correct a record.
  An entry absorbed into a record with no ID yet stays editable, and so does one a
  ruling in Source Records has since taken out of its record, until the next run gives
  it its own ID. Withdraw and restore work either way.
- **Published only with titles.** A record without a title on a side is left out of
  `flora.csv` and the public API (`drop_untitled`), though the tab lists it. Titles come
  from the DOI's metadata (fetched at the pipeline run) or are read from the reference
  (step 8b), so the form asks for a reference only without a DOI. The entry says so: the
  save notice when it is known at once (a DOI the metadata lookup did not find, and no
  reference), the entry from the build otherwise.
- **Excluded with its record.** Exclude from FLoRA, "this record only", on the record an
  entry feeds (§11) leaves the entry active: it shows "Excluded from FLoRA in the FLoRA
  tab: restore it under Excluded", can still be changed, and stays excluded whatever is
  changed. Withdraw is for an entry that is itself wrong; withdrawing an excluded entry
  leaves its exclusion taking nothing out, which Excluded says.
- **Withdrawn, never deleted.** Withdraw takes a reason and marks the source row deleted.
  What happens to the record is said before and after: alone in it, a registered record
  retires at the next refresh and its ID is never reused; holding other rows, it stays,
  built from them, with its ID; absorbed, nothing is retired and what the entry filled
  goes. Restore brings back the same row and display id, and its ID at the next refresh
  unless another source has taken its identifiers meanwhile. Triggers refuse `DELETE`
  on `manual_records` and any rewrite of `manual_record_events`.
- **Where to find them.** The FLoRA tab's **Added by hand** chip lists the entries from
  `manual_records`, since an absorbed one has no row of its own in the grid; this
  grid's **Added by hand** chip lists their source rows.

```
GET    /api/admin/flora/manual/options        vocabularies and limits
GET    /api/admin/flora/manual/counts         entries by status (the chip)
POST   /api/admin/flora/manual/check          what saving a draft would do (reads only)
GET    /api/admin/flora/manual?status=        the entries, with what the build makes of each
POST   /api/admin/flora/manual                add (201; a repeated client_token answers 200)
GET    /api/admin/flora/manual/{id or MAN-}   one entry: fields, history, state
PATCH  /api/admin/flora/manual/{id or MAN-}   change it while it has no FLoRA ID {fields, note, version}
POST   /api/admin/flora/manual/{id}/withdraw  {reason, version}
POST   /api/admin/flora/manual/{id}/restore   {reason (a note), version}
```

Declared before `/api/admin/flora/{flora_id}`, which would take `manual` for a record
id. Each write is in the audit trail (`flora.manual_added`, `_edited`, `_withdrawn`,
`_restored`).

---

## 4. Prerequisite: the sheet UUID

**This is the load-bearing part of the whole design. Read it before changing anything.**

Each sheet has an `id` column holding a static UUID written by Apps Script
(`Utilities.getUuid()`). The sync keys on `(source, sheet_row_id)`, so that UUID *is*
the row's identity.

Three rules the Apps Script must keep:

1. **Static value, never a formula.** A positional formula like `=ROW()` would shift
   every id below an inserted row, and the next sync would treat all of them as new —
   inserting hundreds of duplicates permanently.
2. **Never regenerate an id that already exists.** The fill function must skip a
   populated cell.
3. **Never reuse an id from a deleted row.** `ON CONFLICT DO NOTHING` would silently
   swallow the new record.

Two gaps to be aware of:

- **`onEdit()` does not fire for every row-creation path.** Rows added by a script, an
  add-on, the Sheets API, or an `IMPORTRANGE` refresh get no UUID. Run the backfill
  function on a **time-driven trigger** as well, shortly before the nightly sync. It
  is idempotent because it refuses to overwrite a populated cell.
- **Copy-pasting a row copies its UUID.** Two sheet rows then share one id. The sync
  detects this and **skips every row involved**, reporting it — because storing one and
  silently discarding the other would be unrecoverable data loss under insert-only.

A row with a blank `id` is skipped and reported. The sync never invents a fallback id;
doing so would reintroduce exactly the duplicate problem the UUID solves.

### 4.1 Locked rows (`apps_script/Lock.gs`)

The sync never reads an imported row again (§6), so an edit made to it in the sheet
does not reach FLoRA. To stop such edits, [`apps_script/Lock.gs`](../apps_script/Lock.gs)
runs inside each spreadsheet every night between 04:00 and 05:00 UTC, after the sync.
It locks the rows the sync takes: one of the `accepted_values` statuses (on SCORE
2025, which has no status column, any row) and an id that is a UUID no other such row
shares. Only the person who installed it, the addresses in its `LOCK_EDITORS` and the
spreadsheet owner can still edit them. Fixes go through the FLoRA tab (§9.4).

- The notes columns (`Coder`, `validator_notes`, `prep_notes`, `frq`) stay open in
  every row. Rows in progress, `validated - discarded` rows and empty rows stay open.
- A validated row the sync skips for its id (shared by a pasted copy, or not a UUID)
  stays open so the id can be fixed. The run's log counts them.
- An edit made between the sync (03:00) and the lock (04:00) to a row imported that
  night is still not applied; Sheet edits (§8) lists it as before. If the sync fails
  on a bad value, the lock still runs, so a validated row holding that value is locked
  and someone in `LOCK_EDITORS` fixes it.
- A row stays locked while its status is validated. If someone who can still edit it
  changes the status, the next run unlocks it.
- It makes one Google protection per group of consecutive locked rows and group of
  columns between the notes columns: about 740 on the four tabs in December 2026.
  It sends them in one Sheets API request, which Google applies whole or not at all.
- If a run would unlock more than half the rows a tab has locked (a renamed status, a
  cleared column), it adds locks but removes none, and says so in its log.
- It keeps its own copy of the tab list and the accepted statuses (`LOCK_TABS`,
  `LOCK_ACCEPTED`). Change both when `sources.yml` changes, then paste the file into
  the spreadsheet again.

Install it once per spreadsheet, as described at the top of the file: add it to the
existing Apps Script project, turn on the Google Sheets API service, fill in
`LOCK_EDITORS`, run `previewLocks` (a dry run), then `lockRowsNow` and
`installNightlyLock`. `unlockAll` undoes it. `node tests/test_sheet_lock.cjs` tests the
planning with Google's services mocked.

What changes for everyone else:

- The validation dialog cannot save to a locked row: Google refuses with its
  "protected cell" message.
- `fillMissingIds` writes the whole id column, locked rows included, so only someone
  who can edit locked rows can run it. `onEdit` writes only the edited row and is
  not affected.
- Nobody else can sort the tab or delete a locked row.

---

## 5. The registry (`sources.yml`)

[`sources.yml`](../sources.yml) is the single description of where the sheets are and
how their columns map. Adding or repointing a sheet is a config change here, never a
code change.

```yaml
document: "2PACX-1vT0VnLyrf9GC…"          # default spreadsheet
fred_document: &fred_document "2PACX-1vSlPVImL7kjz…"   # second spreadsheet
url_template: "https://docs.google.com/spreadsheets/d/e/{document}/pub?gid={gid}&single=true&output=csv"

accepted_values: ["validated - chosen", "validated - changed", "validated - unchanged"]
row_count_floor: 0.5                       # abort a source if it loses >50% of its rows

sources:
  - key: replications
    gid: 863031634                         # no `document` -> the default one
    validation_column: validation_status
    type_label: replication
    display_prefix: REPL
    id_column: id
    expected_columns: [...]                # gate 4 checks these exist
    column_map: {year: year_r}             # sheet name -> source_records name
    promoted: [...]                        # which columns become real columns
    enabled: true

  - key: score_2025
    document: *fred_document               # override -> the other spreadsheet
    gid: 1421575264
    header_row: 0                          # 0-based row the real header sits on
    validation_column:                     # explicitly empty -> accept every row
    id_column: flora_id
    ...
```

Three keys carry the multi-spreadsheet support:

| Key | Default | Meaning |
|---|---|---|
| `document` | top-level `document` | Which spreadsheet this tab belongs to |
| `header_row` | `0` | 0-based row the real header sits on; skips banner rows |
| `validation_column` | — | Empty means the sheet is pre-curated: accept every row |

R can read this file too (`yaml::read_yaml()`), so the R pipeline and the sync can
share one definition rather than two copies that happen to match today.

`enabled: false` parks a broken source without touching code or reverting a commit.

---

## 6. The sync (`sync_sources.py`)

```bash
python sync_sources.py                      # normal run
python sync_sources.py --dry-run            # read-only; runs every gate, writes nothing
python sync_sources.py --source replications
```

### The six gates

Each source passes all six before anything reaches the database. A source that fails
any gate is **skipped entirely** — its existing rows are untouched, and the other
source still syncs.

| # | Gate | What it catches |
|---|---|---|
| 0 | Registry validation | A `promoted` column that `source_records` does not have — which would insert as a permanently NULL column |
| 1 | Fetch | Network failure, timeout, **truncated response** (3 retries with backoff) |
| 2 | **Is it actually CSV?** | An unshared sheet returns **HTTP 200 with an HTML sign-in page**. The request "succeeds" and pandas parses the HTML into a one-column frame |
| 3 | Parse | Malformed CSV |
| 4 | Column contract | A renamed column upstream — fails loudly instead of producing a silently NULL column for months |
| 5 | Row-count floor | A truncated or partially-loaded sheet. Sheets grow and shrink by tens of rows; they do not halve overnight |
| 6 | Payload hash | Identical bytes to the last successful run → insert nothing and report "unchanged" (the sheet-edit check below may still read it) |

Gate 2 matters more than it looks. Under insert-only, a bad parse does not *delete*
data — it **inserts permanent garbage**, and insert-only never cleans up.

Gate 6 makes the run summary honest: "unchanged" is distinguishable from "0 new rows",
which otherwise looks identical to a silent failure.

### The merge

For each accepted row:

1. Blank `sheet_row_id`? → skip, count it
2. `sheet_row_id` duplicated within this batch? → skip **all** rows sharing it, report
3. `(source, sheet_row_id)` already in the table? → skip, it exists
4. Otherwise → assign a `display_id` and `INSERT … ON CONFLICT DO NOTHING`

That is the entire merge. Nothing is ever updated or deleted.

### The sheet-edit check

Insert-only means a coder who fixes an outcome or a DOI in the sheet *after* the row
was imported changes nothing here. That is still true, but it is no longer silent: once
a source has passed every gate (and its inserts are done), each of its live imported
rows is compared with the sheet as fetched now, by its sheet UUID, and every cell that
differs from `raw` (the row as imported) is kept as a finding in
`sheet_drift_findings` (§7). The comparison is a pure function in
[`sheet_drift.py`](../sheet_drift.py); the storing is `_drift_check` and
`_store_drift` in `sync_sources.py`. Nothing is written back to `source_records` or to
a sheet: an admin decides in Source Records > Sheet edits (§8).

- **What is compared.** The sheet columns promoted to a `source_records` column, plus
  the validation column. Notes columns (Coder, `validator_notes`, `prep_notes`, FReD's
  own `id`, `frq`) are not. The id column and pandas' `Unnamed: N` columns are skipped.
  A promoted column the row's `raw` does not have (added to the sheet after the row was
  imported) is compared with the stored column instead.
- **What is not an edit.** Spacing, line breaks, NBSP and zero-width characters,
  Unicode composition, a DOI's `https://doi.org/` or `doi:` prefix and its case, a URL's
  scheme, `www.` and trailing slash, a year's `.0`, the case of an outcome or a status,
  and the archived spellings of the reproduction axes.
- **Kinds.** `edited` (a cell differs), `not_accepted` (the status cell no longer holds
  an accepted value; never for `score_2025`, which has no status column) and `missing`
  (the UUID is gone from the sheet; `sheet_column` is `''`).
- **Lifecycle.** A finding seen again is refreshed; one the sheet put back to the
  imported value resolves; one that comes back re-opens with its `first_seen_at` and any
  decision kept. Only the sheet resolves a finding: FLoRA matching the sheet is a state
  of the view, not a resolution.
- **Left alone.** A UUID that appears more than once among *all* fetched rows (any
  status): its row and findings stay exactly as they were. The cell findings of a
  missing row. And missing rows themselves once there are more than
  max(20, 5% of the imported rows): a filter or a half-pasted tab is likelier than a
  mass deletion, so they are not recorded and the check's notes say so.
- **When it runs.** On every `ok` sync, and on an `unchanged` one unless the source's
  last check used the same payload hash and `sheet_drift.RULES_VERSION` (findings
  depend only on the payload and on `raw`, which never changes). So the first run after
  deployment, or after a rules change, reads an unchanged sheet too. Each check is a row
  of `sheet_drift_runs`, filed under the sync's `run_id`.
- **Safety.** Everything happens inside `SAVEPOINT sheet_drift`, the table-existence
  check and the reads included. Any failure rolls back to it and prints
  `⚠ sheet edits: check failed, nothing stored (…)`: the source's inserts and its sync
  result stand, and the exit code is unchanged. Before the schema is applied it prints
  `sheet edits: skipped: schema not applied yet`. A dry run compares and prints, by
  column, and stores nothing.

### Sample output

```
── Replications (replications) ──────────────────────────
  fetched 4043 rows × 21 columns
  accepted: 1635
  inserted: 9   already present: 1624   skipped (no id): 2
  ⚠ 62 paper(s) appear under more than one sheet id — flagged for review
  sheet edits: 1633 row(s) compared, 12 cell(s) differ from the import (2 new, 1 resolved, 12 open)
    by column: outcome 5, doi_r 4, validation_status 3

── Reproductions (reproductions) ────────────────────────
  unchanged since last run (157 rows) — skipping
  sheet edits: sheet unchanged since its last check (0 open)
```

The run's summary ends with `sheet edits       12 open (+2 new, 1 resolved)`: open
means not resolved, whatever FLoRA shows; the view says which still need someone.

Every run writes a row to `source_sync_runs`, which feeds the freshness banner above
the grid. Raw payloads are written to `snapshots/` (git-ignored) and uploaded as a
90-day workflow artifact — **not** in a dry run, so reaching for a dry run while
debugging a bad sync cannot destroy the evidence.

---

## 7. Database schema

All definitions live in [`db_schema.sql`](../db_schema.sql), which is idempotent and
re-executed by `init_db()` on every app start. **Any statement you add there must be
safe to run repeatedly** — guard `ALTER … RENAME` in a `DO` block, use
`IF NOT EXISTS`, `CREATE OR REPLACE`, `ON CONFLICT DO NOTHING`.

### `source_records`

One row per accepted sheet row.

| Group | Columns |
|---|---|
| Identity | `record_id` (UUID PK) · `source` · `sheet_row_id` · `display_id` · `type` |
| Shared | `ref_o` `doi_o` `url_o` `ref_r` `doi_r` `url_r` `abstract_r` |
| Replication-only | `outcome` `outcome_quote` `out_quote_source` `year_r` |
| Both types | `alt_identifier_o` `alt_identifier_r` |
| Reproduction-only | `study_o` · `outcome_computation`(+`_quote`, +`out_quote_computational_source`) · `outcome_robustness`(+`_quote`, +`out_quote_robust_source`) |
| Merged | `validation_status` |
| Derived | `oa_work_id_o` `oa_work_id_r` · `content_fingerprint` |
| Preserved | `raw` (JSONB — the complete sheet row, verbatim) |
| Review state | `reviewed_by` `reviewed_at` `version` |
| Duplicates | `duplicate_status` `duplicate_of` `duplicate_reviewed_by` `duplicate_reviewed_at` |
| Timestamps | `first_seen_at` `updated_at` |

Key constraints:

- `UNIQUE (source, sheet_row_id)` — the insert-only guarantee, enforced by the database
- `UNIQUE (display_id)`
- `CHECK` — `duplicate_status='duplicate'` requires `duplicate_of`; `'distinct'` forbids it
- `CHECK` — a row cannot be a duplicate of itself

Two triggers:

- `trg_clear_stale_source_oa_work_id` — nulls the OpenAlex work id when its DOI changes,
  so the backfill re-fetches for the correct paper
- `trg_set_source_content_fingerprint` — recomputes the duplicate-detection fingerprint
  on insert and whenever `doi_o`/`doi_r`/`url_r` changes

**Values are stored dirty on purpose.** A DOI like
`10.1002/pits.22106digital object identifier (doi)` and a year of `0` are stored exactly
as the sheet has them, because those are precisely the rows a human should see and fix.
Cleaning happens only in the transform.

### `source_record_edits`

Append-only history: `record_id`, `display_id`, `field`, `old_value`, `new_value`,
`edited_by`, `edited_at`, `note`.

There is deliberately **no cascading foreign key** — an audit trail whose whole purpose
is to outlive its record must not be deleted with it. `display_id` is denormalised so
history stays readable even if the row is gone.

**Field edits are no longer written here.** Source records stopped being editable when
corrections moved to FLoRA records (§9.4). The field rows already here are the history
of edits made before that, and they are still applied: they changed the row itself.
Duplicate rulings still append here.

### `source_sync_runs`

One row per source per run: status, gate failure reason, row counts, payload hash.
Feeds the freshness banner.

### `sheet_drift_runs` and `sheet_drift_findings`

The sheet-edit check (§6). `sheet_drift_runs` has one row per check of a source:
`sync_run_id` (the `source_sync_runs` row it ran under), `checked_at`,
`payload_sha256` and `rules_version` (an unchanged sheet under the same rules is not
checked again), `rows_compared`, `counts` (`new`, `reopened`, `changed`, `unchanged`,
`resolved`, `open`, `missing`, `ambiguous`) and `notes` (what a check left out).

`sheet_drift_findings` has one row per differing cell, unique on
`(source, sheet_row_id, sheet_column)` and kept across checks: `record_id`,
`record_column` (the column it is promoted to), `kind` (`edited`, `not_accepted`,
`missing`), `value_at_import` and `value_in_sheet` (verbatim; NULL is blank),
`sheet_row_number` (the row in the tab when last seen: rows move when a sheet is
sorted, the UUID is what identifies it), `first_seen_at`, `last_seen_at`,
`resolved_at` and the runs that last saw and resolved it. The `kept_*` columns hold a
"Keep FLoRA value" decision (who, when, the note, and the sheet value it was made
against): it holds while `value_in_sheet` still equals `kept_sheet_value`, and no
run writes them. Both tables have row-level security on, explicitly and through the
loop at the end of the schema.

### `source_display_counters`

`source` → `last_value`. Note the name: it stores the **last value handed out**, not
the next one. A reader taking "next" at face value would reissue the id just used and
collide on the `display_id` index.

### Rule tables (editable without touching code)

| Table | Purpose |
|---|---|
| `outcome_alias` | Replication outcome spelling → canonical value (11 rows) |
| `reproduction_outcome_map` | `(computational, robustness)` → single label (12 rows) |
| `transform_exclusions` | Rows dropped from the output, by `doi_r` or `url_r`, or by the pair when `doi_o` is set, with a reason; or, for "this record only" (§11), one source row (`source_record_id`, and a validated row's entry, `entry_record_id`) and no identifier. `added_by` says whose: `sheet`, `notebook` and `notebook-cos` rows are replaced by the nightly exclusions sync; any other is an admin's (the FLoRA tab's rows also carry the record's `flora_id` and `export_id`, §11) and is left alone |
| `preprint_dedup_decisions` | Admin rulings on preprint duplicate pairs (`keep_1` / `keep_2` / `keep_both`), made in the FLoRA tab |

These replace values hardcoded in the R notebook. They are read at transform time, so
changing one is a row edit and a re-run — never a data migration.

---

## 8. The admin tab

Sign in to the admin panel and pick **Source Records**.

### The grid

Server-side paging at 50 rows. Columns: ID, type, original, replication, outcome,
status, reviewed, open. *Reviewed* is the stamp left by the editor this tab used to
have; it no longer changes.

- **Filter chips** — All · Replications · Reproductions · Validated · Added by hand · Duplicates · Sheet edits · Deleted
  (Duplicates and Sheet edits open review views of their own)
- **Search** — reference, DOI, `display_id`, `study_o` (press Enter)
- **Status dropdown** — the three accepted values
- **Sortable headers** — click to sort, click again to reverse
- **Export CSV** — every row matching the current filter, not just the page
- **Freshness banner** — "Last sync — replications 6h ago · +9 new · 2 skipped"

One outcome column serves both types. Replications show `successful`; reproductions
show `computationally reproducible / robustness challenges`. Eighteen rows never needed
their own grid.

A `⚑` next to an ID means that paper appears under more than one sheet UUID.

### The record panel (read-only)

Click any row. Fields are grouped in the order a reviewer checks them — Original,
Replication (or Reproduction / Computational / Robustness), Outcome, Status — and
shown exactly as the source supplied them. Nothing in the panel can be edited.

- At the top, the FLoRA record this row feeds, with **Open in FLoRA to correct**.
  A row absorbed into another by deduplication names the record it was absorbed into.
  A row ruled a duplicate, excluded or deleted feeds none, and the panel says so.
  Sheet edits name who excluded a row: the Exclusions sheet, the R notebook's list,
  or the admin, whose exclusions the FLoRA tab lists under Excluded
- Edits made in this panel before corrections moved to FLoRA are listed at the bottom
- A row added by hand (§3.3) says who added it, when and why, with **Open entry**
- ‹ and › walk the rows of the *current filter* without returning to the grid; the
  counter reads `412 / 1653`

Why read-only: a source record is evidence of what a sheet or the validated set said.
Editing it in place lost that, and a correction made here had no clear home once the
row was deduplicated into another. A correction on the FLoRA record keeps both (§9.4).

### Duplicate review

**What a "duplicate" actually means here.** A row's `content_fingerprint` is
`md5(normalised doi_o + "|" + normalised doi_r, falling back to url_r)`, set by a
database trigger. Two rows sharing it describe **the same pair of papers**. It is a
detector, not an identity key — identity is `(source, sheet_row_id)` — and it never
blocks an import.

The fingerprint deliberately **excludes `study_o` and `study_r`**, and that single
fact explains most groups. One replication paper often covers several effects from
one original, each a legitimate row with its own outcome. Measured on the current
table, of 174 groups:

| | Groups | Meaning |
|---|---:|---|
| Every member is a different study pair | **94** (54%) | Not errors — separate effects from one paper pair |
| Every member is the same study pair | **71** (41%) | Genuine re-entry of the same effect |
| Mixed | 9 (5%) | Distinct effects plus a true repeat inside one group |

So roughly half the count is the fingerprint being intentionally coarse. Widening it to
include the study numbers was rejected: study numbering is free text across the sheets
(`1`, `1a`, `2`, blank), so it would miss real duplicates that a coder numbered
differently — and a detector that under-reports is worse than one that over-reports
into a review queue.

Groups are also worth reading by **which sources collide**. Within one sheet means a
coder entered the pair twice; across sheets means two coders reached the same pair
independently — including a `validated` row overlapping a sheet row, which says the
entry sheets already cover something this project validated itself.

Click the **Duplicates** chip. Members of each group are shown side by side with their
identifiers, references and outcomes, so the differences are scannable.

Groups where members **disagree about the outcome** are sorted first — those are the
ones worth opening. Groups spanning both sheets are badged.

For each row: **Keep — distinct** (genuinely a different record) or **Duplicate of
`<other>`**. Marking a row a duplicate automatically records the other as the surviving
`distinct` row, so a two-member group resolves in one click.

The transform honours both decisions: `duplicate` rows are excluded, and `distinct`
rows are exempt from automatic dedup.

### Sheet edits

Imported rows whose sheet row was edited after the import (§6). The **Sheet edits**
chip counts the records that need review; it opens a view of one card per source
row, with a table of its differing cells: the value at import, the sheet now, FLoRA
now (with where FLoRA's value comes from: as imported, a correction with who, when and
the note, the row it was merged into, publisher metadata, or the build) and a state.
FLoRA's side is read live from the same frame the FLoRA editor shows
([`sheet_drift_service.py`](../sheet_drift_service.py)), so a saved correction counts
at once.

| State | Counted | What to do |
|---|:-:|---|
| Sheet changed, FLoRA not yet | yes | **Use sheet value**, or Keep FLoRA value |
| Changed in both places | yes | Decide: Use sheet value, or Keep FLoRA value |
| No longer marked validated in the sheet | yes | Keep in FLoRA, or remove it with Exclude from FLoRA in its record (§11), the Exclusions sheet or a duplicate ruling |
| Row deleted from the sheet | yes | Keep in FLoRA, or Review duplicates when the paper was re-entered under a new UUID |
| FLoRA already has the sheet's value | no | Nothing |
| FLoRA uses publisher data | no | Nothing: metadata wins for references and years |
| Kept FLoRA value | no | Nothing, until the sheet changes the cell again |
| Not a FLoRA field for this type | no | Nothing (`study_o`, the status, a field the corrected type lacks) |
| Not in FLoRA | no | Nothing here: ruled a duplicate (check the kept row), excluded, retired or not built yet |

The view compares as the build does: outcomes through `outcome_alias`, DOIs through
`clean_doi`, an original's DOI landing page and a `url_r` that restates `doi_r` as
blank, alternative identifiers as a set, and an abstract filled from metadata as one the
sheet may now supply. The State select has **Needs review** (the default), **Nothing to
do**, **Resolved** (the sheet went back to the imported value) and **All**; there is a
Sheet select and an ID search (source, sheet or FLoRA ID).

- **Use sheet value** opens the FLoRA editor with the sheet's value filled in (in the
  form FLoRA stores it, checked as a save would check it) and the note "Taken from
  Replications row 245, edited in the sheet after import". Nothing is saved until Save
  corrections, which is an ordinary correction (§9.4). A value FLoRA would refuse
  (an outcome spelling `outcome_alias` does not know, say) disables the button and
  says why. Closing the editor reloads the view and the count.
- **Keep FLoRA value** takes a required note (3 to 1,000 characters) and holds while the
  sheet keeps the value it was made against; Undo withdraws it. Both are in the audit
  trail (`source_records.sheet_edit_kept`, `source_records.sheet_edit_keep_withdrawn`).
- The FLoRA editor shows the same differences for the record open in it ("Sheet edited
  after import"), each with a **Use sheet value** that fills that field in place, and a
  link to this view for the rest.
- **Download CSV** gives every finding of the filter, one row per FLoRA record it
  touches, with blank decision columns for a coding agent:
  [`SHEET_EDITS_FOR_AGENTS.md`](SHEET_EDITS_FOR_AGENTS.md).
  [`apply_sheet_edits.py`](../apply_sheet_edits.py) applies a filled-in file, by a person.

### API

All endpoints require an administrator session (the `flora_session` cookie set
by `POST /api/admin/login`).

```
GET   /api/admin/source-records                    list + counts (filters, sort, paging)
GET   /api/admin/source-records/export.csv         CSV of the current filter
GET   /api/admin/source-records/sync-status        freshness banner
GET   /api/admin/source-records/duplicates         grouped duplicate candidates
GET   /api/admin/source-records/sheet-drift/summary     Sheet edits counts + last check per sheet
GET   /api/admin/source-records/sheet-drift        records with sheet edits, classified
                                                   (state, source, search, page, per_page)
GET   /api/admin/source-records/sheet-drift/export.csv  CSV of the filter, for agents
POST  /api/admin/source-records/sheet-drift/{finding_id}/keep   {note, sheet_value}
                                                   400 note/resolved/nothing to decide,
                                                   404 unknown, 409 the sheet changed
DELETE /api/admin/source-records/sheet-drift/{finding_id}/keep  withdraw the decision
GET   /api/admin/source-records/{record_id}        full record + raw + history + neighbours
                                                   + the FLoRA records it feeds
POST  /api/admin/source-records/{record_id}/duplicate   {status, duplicate_of}
```

The literal paths are declared **before** `{record_id}` so FastAPI matches them first.
If you add another literal path, put it above the parameterised routes.

All SQL and business logic lives in
[`source_records_service.py`](../source_records_service.py), which imports no FastAPI
types at all. The routes are thin wrappers. This is deliberate — the planned Lambda
handlers call the identical functions.

---

## 9. The transform (`transform_sources.py`)

```bash
python transform_sources.py                 # writes output/flora_entry_sheets.csv
python transform_sources.py --stats-only    # report only, writes nothing
python transform_sources.py --output path/to/file.csv
```

A **pure function of the database** — it writes nothing back. Six operations, in order,
after one that comes first:

0. **Drop the rows of records excluded on their own** ("this record only", §11): the
   `transform_exclusions` rows with a `source_record_id`, which name a source row, and a
   validated row also by its entry (`entry_record_id`, the `raw->>'record_id'` that
   `sync_validated.py` keeps), so the row a resolve in Entries writes for the same entry
   is dropped too. Which rows went for which exclusion is kept beside the frame
   (`attrs["record_exclusions"]`). Until the website has applied the schema with those
   columns, the build reads the exclusions as before (`has_record_exclusions`).
1. **Derive the outcome.** Replications: normalise the spelling via `outcome_alias`.
   Reproductions: look up `(computational, robustness)` in `reproduction_outcome_map`.
   The two quotes and two sources are joined with ` || `, de-duplicated.
2. **Clean DOIs.** Strip `https://doi.org/`, `doi:`, and trailing garbage like
   `digital object identifier (doi)` or `get rights and content`. DOIs cannot contain
   whitespace, so everything from the first space is dropped.
3. **Apply exclusions** from `transform_exclusions`. Runs *before* step 4, because an
   operator registering a url-keyed exclusion copies the URL as it appears in the UI.
   The identifiers each row is compared on here are kept beside the frame
   (`attrs["exclusion_keys"]`): an exclusion made in the FLoRA tab is keyed on them (§11).
4. **Strip redundant `url_r`.** 1,403 of the replication rows carry
   `https://doi.org/<doi_r>` — the DOI written twice. In FLoRA, `url_r` means "a link
   to something that is not the DOI".
5. **Deduplicate.** Key = `type | doi_o | doi_r | url_r` (`dedup_keys`), so a row is
   dropped only when it repeats every identifier of another. What only the dropped row
   had is kept: a cell the surviving row has blank takes its value, and a missing
   outcome, or a reproduction's missing axis, comes with that row's own quote and quote
   source. Rows of one pair that differ only because one lacks a `url_r` are combined
   instead, by `merge_doi_pair_dups()` (below); two `url_r` values are two reports and
   stay two rows, as in R, whose key is `doi_o` with `url_r`, else `doi_r`. URLs are
   compared without the scheme, `www.`, `utm_` tracking parameters or a trailing slash.
   A row with no identifier at all is never a duplicate. Rows a reviewer ruled
   `distinct` are exempt. Rows added by hand come last (`load()` orders
   `source = 'manual'` after the rest), so one never survives over another source's
   row; there, and in `merge_doi_pair_dups()`, it only fills blanks (§3.3). A hand
   record that is already a FLoRA record is the exception: it goes first in its group,
   and the rows arriving after it fill its blanks.
6. **Project** to the 14 FLoRA columns and strip `DUMMY_*` placeholder DOIs.

### Ordering matters

The order above is not arbitrary. Step 0 comes first so that a record excluded on its
own takes exactly its rows: dropped later, a row would already have merged into a record
at 2b, or filled another record's blanks, and the record left behind would differ.
Cleaning before exclusions would make url-keyed exclusions unmatchable. Deduplicating before cleaning would miss rows that only look
identical after normalisation. And the order of the rows matters too: each duplicate
step keeps a group's first row, in `display_id` order, so `load()` puts rows added by
hand last whatever their `MAN-` prefix sorts as, and the build moves the rows that
only fill blanks after the others in each group before the dedup (§3.3).

### Current output

```
loaded 1653 → outcome derived 1652 → DOIs cleaned 179 → excluded 0
→ url_r stripped 1403 → deduplicated 63 → DUMMY_* stripped 11
final: 1590 rows × 14 columns
```

Columns: `doi_o` `ref_o` `url_o` `doi_r` `ref_r` `url_r` `abstract_r` `outcome`
`outcome_quote` `outcome_quote_source` `type` `source` `alt_identifier_o`
`alt_identifier_r` — the same set the R notebook calls `flora_cols`.

---

### 8.9 The R notebook, ported

The FLoRA preparation pipeline used to live in an R notebook that read the Google
Sheets directly. It is now reproduced here, so a dataset build depends on this
repository alone.

| R notebook step | Here |
|---|---|
| Download 5 sources (replications, reproductions, COS, SCORE, validated export) | `sync_sources.py` + `sync_validated.py` — all five are registry sources |
| Step 4 exclusions sheet + manual lists | [`sync_exclusions.py`](../sync_exclusions.py) |
| Outcome normalisation | `extractor_vocab` + the `outcome_alias` table |
| DOI cleaning, redundant-URL stripping | `transform_sources.clean_doi` / `strip_redundant_url` |
| Dedup | `transform_sources` step 5 + reviewer duplicate rulings |
| Step 6b/7 references and metadata | [`enrich_works.py`](../enrich_works.py) via OpenAlex |
| Step 7c text cleaning | `transform_sources.clean_text` |
| Step 8 DOI hashes | `transform_sources.doi_hash` |
| Step 9 language, 9c OA urls | `enrich_works.py` (same fetch) |
| Step 9b COS non-replications | `sync_exclusions.COS_NON_REPLICATIONS` — 16 pairs |
| Step 9d meta-paper annotation | `transform_sources.META_PAPER_DOIS` — 12 DOIs |
| Step 7b OpenAlex work-id lookup | [`enrich_works.enrich_work_ids`](../enrich_works.py) |
| Step 8b title from reference text | [`apa_references.py`](../apa_references.py) — not called by the notebook |
| COS outcome-quote shorthand | [`cos_quote_rewrite.py`](../cos_quote_rewrite.py) |
| Author overlap (`augmentation.R`) | [`author_overlap.py`](../author_overlap.py) — from cached authors, no network |
| Step 10 title filter + export log | `transform_sources.missing_title_report` |
| `validate_flora.R` | [`validate_flora.py`](../validate_flora.py) |
| `validate_flora_network.R` | [`validate_flora_network.py`](../validate_flora_network.py) |

**Two deliberate differences.**

*The title filter drops rows from the export but not from the FLoRA tab.* The filter
itself now matches the notebook and is on by default: rows with no title on one side
are logged to `output/flora_export_log.csv` and left out of the export, and
`--keep-untitled` turns that off.

It was off while our title coverage was worse than R's. R backs a title with three
fallbacks — `manual_references.xlsx`, OpenAlex lookups for OSF urls, and synthesis
from structured fields — where we had only the OpenAlex DOI lookup, leaving 331 rows
blank for reasons of **our** coverage rather than the data's. Two of those fallbacks
now exist (OpenAlex work-id lookups at Step 7b, title recovery from the reference
text at Step 8b), which closed it to 24 genuinely untitled rows — Google Docs links,
DOIs OpenAlex does not hold.

The FLoRA tab still lists those 24. It is the screen someone fixes such a row on, and
a row hidden there is a row nobody fixes; `flora_service.counts()` reports them as
`untitled` and the grid shows the number above the table.

*`url_o` is checked, structurally and over the network.* R checks neither. The
structural check reports a `url_o` holding a title, a DOI or other text rather than a
link (121 Reproductions rows held the paper's title). The network check follows the
`url_o` values that are links, leaving out the `https://doi.org/<doi_o>` the transform
fills in where the source gave none, which the DOI check covers.

**Preprint deduplication** (notebook Steps 6a and 7d) is
[`preprint_dedup.py`](../preprint_dedup.py), a port of `R/preprint_dedup.R`. It runs at
two points, as the notebook does:

- `apply_confirmed()` **before** enrichment, applying only the `keep_1`/`keep_2` rows
  of [`cache/confirmed_preprint_duplicates.csv`](../cache/confirmed_preprint_duplicates.csv).
  Running it first is what makes the metadata fetch use canonical DOIs instead of DOIs
  it is about to discard.
- `resolve()` **after** enrichment, because detection needs titles and authors. A row
  whose `doi_o` it replaces is then joined to the metadata again, so its title,
  journal and year describe the DOI it now carries.

Detection uses all four of the notebook's routes: replication-side pairs under one
`doi_o`, identical normalised titles, DOI-format variants, and fuzzy title matches
within a first-author block — at the same 0.80 similarity threshold. Verified against
the confirmed file's own recorded values: the Pennycook pair scores **0.991** here, the
number R wrote into that file.

`merge_doi_pair_dups()` is the piece our dedup previously lacked. Step 5 *drops* a
row entered twice, keeping only what the dropped row adds; this *combines* rows of
one `(type, doi_o, doi_r)` with at most one distinct `url_r` — study numbers joined
with `; `, quotes with ` || `, `COS` preferred as the source, and disagreeing
outcomes collapsed to `mixed`.
Outcomes that cannot be mixed (uninformative, statistically successful but flawed)
never publish as `A || B`, which no consumer can filter or tally: the record that
keeps the id (the group's first row) supplies the outcome, and the clash is logged
with `resolved_by` "…needs a decision" in `dup_outcome_conflicts.csv`. So is any
outcome clash step 5 settles by dropping a row (it used to read "first record"). The
record carries the clash itself (`outcome_conflict`), so a DOI rewritten later cannot
lose it. The FLoRA tab's **Conflicts** filter lists those records, marked "conflict"
in the outcome column, until someone settles it in the record: one button per
outcome the duplicates gave, the published one marked (a merged reproduction's can
be neither row's, see below; it is then offered beside theirs). Choosing the
published one confirms it, choosing another publishes that one instead (a
reproduction's two axes are set from it; the quotes stay as published, to correct in
the editor if they no longer fit); either way with an optional note, logged as
"Confirmed the outcome" or "Chose the outcome", and restorable like any change,
which brings the clash back. An outcome no duplicate gave is a normal correction in
the editor. A merged reproduction takes each axis whole (value, quote and quote
source) from the first row that judged it, and its outcome is derived from those
axes.
Absorbed `record_id`s are carried through so `flora_records` provenance survives.

**A record validated on this website wins — its values, not its identity.** When a
`source = 'validated'` row shares a key with entry-sheet or FReD rows of the same
type, its judgement (`outcome`, both reproduction axes) and `source` are what the
row publishes; when the judgements disagree, its quotes and quote sources win too.
A field it leaves blank falls back to the other rows. Which row the group becomes is
chosen exactly as before (the first), so its published FLoRA ID never moves because
of this rule, and a row a reviewer ruled *distinct* is never merged or dropped and
never speaks for another. Rows of different types are left alone. Conflicts it settles
— in the step 5 drop as well as the merges — are logged in `dup_outcome_conflicts.csv`
with `resolved_by = website record`, so the entry sheet can be corrected.

Absorbed `record_id`s are recorded by every merge, including the step 2b one that
runs before step 5; they used to be lost there, leaving the registry unable to
recognise a row whose survivor later changed.

**`type` is part of every dedup key**, as in step 5: a replication and a reproduction
of one paper are two records. The merge groups on `(type, doi_o, doi_r)`; the preprint
dedup pairs only rows of one type, and drops a losing DOI's row only where the kept DOI
has a row of the same type under the same original. Merging on `(doi_o, doi_r)` alone
had published reproductions as replications with a joined `A || B` outcome
(FLORA-001148, FLORA-002617); the next run splits them, the replication keeping its ID.
The Source Records duplicate detector still keys on the paper alone, so it can catch a
report entered in the wrong sheet; mixed-type groups are labelled there and a
cross-type *duplicate* ruling asks for confirmation. Existing cross-type rulings are
listed in `cross_type_duplicate_rulings.csv` and warned about on every run.

Confirmed decisions write the discarded DOI into `alt_identifier_o`/`alt_identifier_r`;
automatic ones do not. That asymmetry is the original's: recording an alias is a claim
of equivalence, and the automatic rule is a guess until a human agrees with it.

**The review nudge is ported too.** `maybe_open_review_issue()` files — or comments on
— a GitHub issue when pairs are being auto-resolved and
`cache/confirmed_preprint_duplicates.csv` has not been touched for 7 days. Three
outcomes, as in R: no open issue carrying `[preprint-dedup-review]` → file one; an open
one active inside the window → leave it alone; an open one itself stale → comment.

It is **off by default**, and that default is load-bearing: `build()` runs on every
FLoRA tab load, so a default of `True` would file GitHub issues when somebody opens a
page. Only `transform_sources.py --review-issue` turns it on; the nightly workflow and
the website's pipeline runs (`prepare_flora.py`) leave it off. Every failure — no `gh`,
no token, no network — is reported and ignored: a dataset build that already succeeded
must not fail on a nudge.

### 8.9.1 What a run writes

Every run also appends to **`logs/flora_pipeline.log`**, whichever way it was
started — the **Run pipeline** button, the nightly Action, cron, or a shell on the server.
[`pipeline_logging.py`](../pipeline_logging.py) tees stdout and stderr into that
file, timestamped and labelled with the component:

```
[2026-09-13 14:52:37] [sync-exclusions] START (pid 31152)
[2026-09-13 14:52:42] [sync-exclusions]   sheet rows: 5
[2026-09-13 14:52:42] [sync-exclusions] END (5.5s)
```

**Teed rather than converted to `logger.info()`.** The console output is read by
humans watching a sync and captured verbatim by `source_sync_runner` into
`source_sync_jobs.log_text`; rewriting 300 `print()` calls would have changed what
both of them see, for no gain.

**`start()` is never called at import.** `transform_sources` is imported by the web
app — `flora_service` builds the FLoRA tab from it — so a module-level call would
redirect the entire web process's output into a pipeline log the moment somebody
opened a page. Every script calls it as the first statement of `main()` instead, and
a test walks the module-level AST of every file to keep it that way.

The file rotates at 5 MB keeping one previous copy, and `logs/` is gitignored. If the
log cannot be opened the run says so on stderr and carries on unlogged: a pipeline
that refuses to run because it cannot write a log file is worse than one that runs
without it.

| Started by | Where the output goes |
|---|---|
| Run pipeline button | `source_sync_jobs.log_text` **and** `logs/flora_pipeline.log` |
| Nightly Action | the Action run log, the artifacts, **and** the file (ephemeral in CI) |
| Terminal / cron | console **and** `logs/flora_pipeline.log` |

| File | Contents |
|---|---|
| `output/flora_entry_sheets.csv` | the dataset, 45 columns |
| `output/flora_export_log.csv` | rows missing a title, with the reason |
| `output/dup_outcome_conflicts.csv` | merged groups whose outcomes disagreed, and how each resolved |
| `output/preprint_dedup_candidates.csv` | every detected pair and the action taken |
| `output/cross_type_duplicate_rulings.csv` | rows ruled a duplicate of a record of the other type (only when there are any) |

`author_o` and `author_r` are always a JSON list in fred-data's compact form, one
entry per author: `given`, `family` (or `name`, for an organisation), `sequence`, and
the `ORCID` where Crossref, DataCite or OpenAlex has one. An empty part is left out,
never written as `null`. A plain "A; B; C" value (a sheet entry, or display names)
is turned into such a list when the CSV is written, so a search index that splits on
commas does not read a whole author list as one name. Text read from a workbook
(`data/manual_references.xlsx`) has its escapes decoded: `_x000D_` is a carriage
return, as in fred-data's file.

The logs are written beside the dataset, so in the nightly job they land in
`output/`, are uploaded with it, and are committed with it whenever the night's
`flora.csv` changed. A build removes the logs it did not write, so the ones in
`output/` are always the latest build's. A Publish FLoRA release (after a failed
night, or started by hand) carries none: their records are in the JSON preparation
report of the run it is given, if any.

Preprint duplicate pairs nobody has ruled on (`needs_review`, or an unconfirmed
`auto_keep_*`) also become a warning in the preparation report and on the pipeline
job, and are listed for a decision under **FLoRA tab → Preprint duplicates**. A pair
is held as `needs_review`, with both rows kept, when its first authors differ or when
the rules cannot tell which DOI is the published version: neither is a preprint or
repository record, or both are. Only a lone preprint or repository record (a generic
OSF DOI, PsycEXTRA, an NBER working paper, PsychArchives) loses automatically, and so
does the non-canonical spelling of one DOI; R dropped `doi_2` wherever its rules could
not tell. A ruling there is stored in `preprint_dedup_decisions`, wins over
`cache/confirmed_preprint_duplicates.csv` for the same pair, shows in the tab at once
and reaches the published CSV at the next run. The run also prints, per step: how many
outcome spellings were recoded and to what, DOI values that are not DOIs, rows excluded
by each rule, cells changed per text-cleaned column, conflicting outcomes, and a closing
coverage table for every column of the output contract.

`dup_outcome_conflicts.csv` lists the groups with the same paper, the same `url_r` and
disagreeing outcomes. Those are source-data mistakes, not pipeline bugs.

---

### 9.0 Output columns: the FLoRA contract

Two column sets, easy to confuse:

- **`FLORA_COLUMNS`** — the R notebook's `flora_cols`, its *input* selection.
- **`FLORA_OUTPUT_COLUMNS`** — its `output_cols`, the shape of `flora.csv`. **This is
  what both exports now emit.**

All 35 now carry data. 15 come from our own records; the other 20 are bibliographic
enrichment, cached per DOI in `work_metadata` by
[`enrich_works.py`](../enrich_works.py).

**One API replaces the R pipeline's three.** The notebook fetches references from
CrossRef (Step 6b), language from OpenAlex (Step 9) and OA links from Unpaywall
(Step 9c). OpenAlex carries all of it — `biblio` holds volume/issue/pages, `language`
is a field, and `open_access.oa_url` is the Unpaywall data OpenAlex already ingests —
and it answers **50 DOIs per request**: ~100 requests for the whole corpus instead of
~15,000.

Measured coverage over 4,951 unique DOIs: **4,841 works cached (98%)**, 77 not held by
OpenAlex. Per column, across the 3,032 product rows:

| | Original side | Replication side |
|---|---:|---:|
| title / author / year | 98% | 89% |
| journal | 97% | 82% |
| volume / pages | 94% / 95% | 76% / 71% |
| issue | 89% | 67% |
| language | 98% | 82% |
| `oa_url` | 36% | 58% |
| bibtex | 98% | 89% |

The replication side is lower throughout because 9% of rows have no `doi_r` at all —
they are OSF links, which are not OpenAlex works.

| Filled by us | How |
|---|---|
| `doi_o` `doi_r` `url_o` `url_r` `alt_identifier_o` `alt_identifier_r` | source_records |
| `outcome` `outcome_quote` `outcome_quote_source` `type` `source` | the transform |
| `apa_ref_o` `apa_ref_r` | our `ref_o`/`ref_r`, the sheet's own reference strings (100% / 99.9%) |
| `title_*` `author_*` `journal_*` `year_*` `volume_*` `issue_*` `pages_*` `language_*` `oa_url_*` `bibtex_ref_*` | OpenAlex, cached in `work_metadata` |
| `doi_o_hash` `doi_r_hash` | `substr(md5(doi), 1, 3)` — same 3-char bucket as `openssl::md5` in R |

`apa_ref_o`/`apa_ref_r` deliberately keep the **sheets'** reference strings rather than
a synthesised one. The R pipeline prefers CrossRef's formatted citation and falls back
to the sheet (`coalesce(ref_o_clean, ref_o)`); with no CrossRef APA to prefer, the
fallback is simply the value — and it is already real APA at 100% coverage. `bibtex_ref`
IS synthesised from the structured fields, which is what the R side does via
`synthesise_missing_refs_from_fields` when CrossRef returns none.

Seven columns follow the 35 rather than being dropped: `abstract_r`, the six
reproduction axis columns, and the three provenance columns. `abstract_r` feeds
downstream classification and the axes are what the flat `outcome` is *derived from* —
discarding either to match a column list exactly would lose data the database is the
only copy of. Readers select by name, so trailing columns cost nothing;
`to_output_shape(frame, keep_extras=False)` gives an exact 35-column file if something
ever needs one.

---

### 9.1 FLoRA record ids (`flora_registry.py`)

The transform is a pure function, which makes its output reproducible but
**anonymous**: nothing in a produced row can be cited, and nothing links it back to
the record it came from. [`flora_registry.py`](../flora_registry.py) supplies both,
writing to `flora_records` — the only thing that does.

```
flora_id "FRED-000001"  →  primary_source_record_id  →  source_records (FRED-000001)
                           merged_source_record_ids  →  rows dedup collapsed into it
```

**The id is the source record's own `display_id`, pinned.** There is no separate
`FLORA-` series: a FLoRA row carries the id already visible in the Source Records tab
(`REPL-000397`, `FRED-000001`, `VAL-000012`), so there is one namespace to learn and
tracing a published row back needs no lookup.

"Pinned" is the whole point — the id is copied **once**, at first assignment, and then
lives in `flora_records`. It does not follow the primary source record afterwards.
Reading `display_id` live instead would change 207 rows' identity the moment a reviewer
ruled a survivor a duplicate, which is precisely what an identifier must not do.

Collisions are possible but rare, and only via that same route: a record pins
`REPL-000001`, later re-points elsewhere, and `REPL-000001` then returns as its own row
because a reviewer ruled it `distinct`. The newcomer takes `REPL-000001-R2` rather than
stealing an id that may already have been cited.

**Identity follows provenance, not content.** A FLoRA row is "the same record" when
it derives from the same `source_records` row — *not* when its `doi_o|doi_r` key
matches. That key changes the moment a reviewer corrects a DOI, which would silently
mint a new id for a record that has not changed. Source record ids are UUIDs on an
insert-only table, so they are the one thing in the system that genuinely does not
move.

**The survivor can change.** The transform collapses duplicates and keeps the first
row by `display_id`. A reviewer ruling that survivor a duplicate promotes a different
row — same paper, same FLoRA record, different primary source id. Matching therefore
falls back to any overlap between the row's source ids and those an existing record
already claims, and **re-points** the record instead of issuing a new id. Verified
against live data: ruling `FRED-000001` a duplicate re-pointed that record's primary
source to `REPL-000481` while the row kept `FRED-000001` as its id. The grid shows the
new source beside the id whenever the two have diverged, so it is visible rather than
hidden.

**Retirement, never deletion.** A row that stops appearing is stamped `retired_at`.
Ids are never reused and rows are never deleted — a published id must keep resolving
to what it meant.

> **The `::text[]` cast in `_load_existing` is load-bearing.** psycopg2 has no
> `uuid[]` parser registered, so a bare `uuid[]` arrives as the raw `'{a,b}'`
> **string**. Iterating that yields single characters, which silently builds an index
> of punctuation — and every survivor change then looks like a brand-new record. This
> bug was live until the survivor-change test caught it.

### 9.2 Identifiers: what actually exists

`source_records.oa_work_id_o` / `oa_work_id_r` are **empty** — nothing populates them.
[`backfill_oa_work_ids.py`](../backfill_oa_work_ids.py) targets the `unvalidated`
table, and it resolves work ids **by DOI**, so a record with no DOI gets nothing from
it either. Measured coverage:

| | Count |
|---|---:|
| Missing `doi_o` | 29 (0.9%) — none have an OpenAlex id |
| Missing `doi_r` | 300 — but 298 have a `url_r` |
| No replication-side identifier at all | **2** |

So "no DOI but has an OpenAlex work id" is currently a set of **zero** records. This
is why `flora_id` is the pinned `display_id` rather than a DOI/OpenAlex cascade: it
works for all 3,032 rows today, including the 2 with no usable identifier at all.

---

### 9.3 The FLoRA tab

The admin panel's **FLoRA** tab shows the dataset as built from the current source
records — the transform's output with `flora_id` attached — with search, filters,
sorting, a detail view and a CSV export honouring the current filter.

Nothing is materialised. [`flora_service.py`](../flora_service.py) derives the dataset
on demand (~1s) and caches the frame until the underlying tables actually change,
detected by a cheap signature query (row counts plus the newest `updated_at`) rather
than a timer — so a sync, a duplicate ruling or a correction shows up here immediately
rather than after an arbitrary delay.

| Route | Purpose |
|---|---|
| `GET /api/admin/flora` | One page of the grid, plus filter counts. Filters include `problems`, `possible_problems` and `check=<code>` (§9.5) |
| `GET /api/admin/flora/stats` | Row totals and when ids were last assigned |
| `GET /api/admin/flora/export.csv` | The stored dataset (`flora_data`); with `view=tab` (Export filtered CSV) or any filter, the matching rows of the current build |
| `GET /api/admin/flora/{flora_id}` | One full row for the editor (§9.4), with its check findings and when the checks last ran (§9.5) |
| `GET /api/admin/flora/checks/summary` | Open findings by check and level, and the last run of each part (§9.5) |
| `POST` / `DELETE /api/admin/flora/findings/dismiss` | Mark a finding "Not a problem" (`{finding_key, note}`), or withdraw the mark (`{finding_key}`) (§9.5) |
| `/api/admin/flora/manual…` | Records added by hand: add, check for duplicates, list, change, withdraw, restore (§3.3) |
| `GET /api/admin/flora/{flora_id}/exclude-preview?scope=record\|pair\|paper` | What excluding a record would do: the exclusion rows (for `record`, its source rows with what excluding each does), the records that would leave, or why it is refused (§11) |
| `POST /api/admin/flora/{flora_id}/exclude` | Exclude a record `{scope, reason, expected_removals, expected_matches}`: `record` whatever its sources, `pair` or `paper` fed by entry-sheet rows only (§11) |
| `GET /api/admin/flora/exclusions` | The exclusions made in this tab, and by scripts before it, one entry per exclusion (for "this record only" with its rows and where each stands, and `lookalikes`), with the latest excludes and restores (`history`, §11) |
| `POST /api/admin/flora/exclusions/{exclusion_id}/restore` | `{note}`: undo one; a sheet or notebook row is refused (409) |
| `POST /api/admin/flora/batch` | Up to 500 edits, type changes and exclusions, all made or none, with one rebuild; with `check`, what each would do, and nothing is written (`flora_batch.py`; [README](README.md#changes-made-together-flora_batchpy)) |
| `GET /api/admin/flora/batch/{batch_id}` | Whether that batch was made: `applied`, `running` or `not_applied` |

The export uses the same column order as the nightly artifact — `FLORA_COLUMNS` then
`PROVENANCE_COLUMNS` — so the two files are interchangeable rather than subtly
different. `flora_id` is **appended, not prepended**: §9 is explicit that positional
readers of the existing export must keep working.

The read path never writes. `attach_ids()` only joins ids that already exist, so
opening a page cannot assign one. Rows a sync has landed but no refresh has reached
show a blank id, and the tab says so in a banner rather than hiding it.

### 9.4 Correcting a FLoRA record (`flora_edits.py`)

Records are corrected here, never in Source Records. Open a row in the FLoRA tab: its
editable fields are a form, grouped Original, Replication (or Reproduction), Outcome
(or Computational / Robustness). Identity, provenance and the values the build computes
from others (DOI hashes, OpenAlex work ids, author overlap) are shown beneath as context.

Every build replays the log through the same rules the editor applies (`clean_value`). A
stored correction that fails them is skipped and logged, so one bad row can neither reach
the public data nor stop a build, and that record keeps its derived value.

**The change log.** Every save appends one row to `flora_record_changes`, the FLoRA
counterpart of the website records' `admin_decisions`: who made it, when, each field it
changed as `[before, after]`, and a note on each of those changes (`notes`, by field). A
note box opens under a field in the editor once the field is changed or marked for
revert; a note is optional and kept only for a field the save actually changed. A
restore carries one note for the whole (`note`). The `before` values are the original
entries.
Each row also holds `corrections`, every correction in force once it was made (a NULL
value is a deliberately blank field). The log is append-only; a trigger refuses updates,
deletes and truncation. A record's newest `change_id` is its version: a save quotes the
version it loaded, and a stale one gets a **409** and the editor reloads.

The log references the record by its permanent published id — `flora_data.id`, which
is the registry's `export_id`. Its foreign key points at the registry rather than at
`flora_data`, because a row can be corrected before it is first published: a missing
title is exactly what keeps a row out of the export.

**The stored dataset is rewritten at once.** A save writes what it altered into the
record's row in `flora_data` (`flora_edits.publish()`), including what follows from it —
the title a corrected DOI brings in, the outcome derived from corrected axes — and
nothing else. The row's `record_version` increases, and so does the table revision
(`flora_data_metadata.updated_at`), which the public API's cache keys on, so the API
serves the change immediately. A pipeline run that started before the save does not
overwrite it, and does not fail either: its store stage keeps the rows of records changed
since the run began as they are (`preserved` in the storage report), and the next run
stores them with the change applied. A row not yet in `flora_data` (or one the change
leaves untitled) is published by the next pipeline run, with the change applied.

**Every build re-applies the log.** The pipeline rebuilds `flora_data` from the source
records, so each build applies the corrections of each record's newest change on top of
what it derived; a later sync or metadata refresh cannot undo one:

- `doi_o`, `doi_r`, `url_o`, `url_r` are put on the row after every duplicate step —
  exact dedup, pair merge and preprint/publication dedup — so a correction can never
  drop, merge or hide a record (`transform_sources.build()`, step 6c). The row is then
  joined to the metadata again from the source's own fallbacks, so the title, authors
  and journal follow a corrected DOI. The record is found by the source records it claims
  in the registry, so a correction still reaches it on the run where a duplicate ruling
  changes which row survives. Corrected identifiers are also handed to
  `enrich_works.py`, so metadata not yet cached is fetched at the next pipeline run.
- Every corrected field then replaces the finished value once ids are attached
  (`flora_edits.apply()`). Values computed from a corrected field follow it: a
  reproduction's outcome, quote and quote source from its axes, the author overlap from
  the authors, the DOI hash from the DOI.

The FLoRA tab, its exports, `validate_flora.py` and the pipeline's `flora.csv` all read
the frame after this step, so the row a pipeline run writes is the one the save already
wrote.

**What a corrected identifier does not do.** The duplicate steps never see it, which is
what keeps every record in place. The cost: if a correction makes two records look like
one to those steps — the same identifiers, or the same DOIs where only one of the two
has a `url_r` (`record_keys`) — both stay. The save says so — it names the other record,
and the pipeline log lists such rows — so the decision is yours: rule a duplicate in
Source Records if it is the same study. A correction onto an identifier on the
exclusion list is refused, with the exclusion's reason; an exclusion added later still
removes the record, as an exclusion does.

**Validation.** DOIs are cleaned and must start with `10.`; a replication's outcome must
be in the vocabulary; a reproduction is corrected through its two axes, whose values are
normalised and checked; years must have four digits; URLs must start with `http(s)://`;
structured author lists must be valid JSON. Titles, references, abstracts and quotes go
through the same `clean_text` as the build. Fields the editor did not touch are not sent
and not re-validated, so a record whose source is dirty can still be corrected. Line
breaks are compared the way a browser writes them, so a stored `\r\n` never makes an
untouched field look changed.

**Seeing and restoring changes.** The editor lists the log under **Changes (n)**, a table
closed until opened: number, when, who, and each field's before → after with its note
underneath. **Restore
this version** on any row puts the record back exactly as it was right after that
change; **Restore original** drops every correction, so the derived values show again.
A restore is logged as a change itself (`action = 'restore'`, `restored_from`), so it can
be undone by restoring the row before it. *Revert to derived value* on a field drops that
one correction; typing the derived value back does the same, since a correction identical
to what the build produces is not kept, and a later improvement at the source flows
through. Edits made to the record's source records before corrections moved here are
listed under **Earlier edits to its source records**, also closed.

**Changing the study type.** **Change study type**, closed until opened, turns a
replication into a reproduction or back. It shows the other type's outcome fields,
blank: both axes, their quotes and quote sources for a reproduction, or `outcome`, its
quote and source for a replication. The outcome is required, and the change cannot be
submitted until it is set. The choices leave out the values `validate_flora.py` flags:
`not_a_replication` for a replication and `cannot_be_determined` for either axis. The
route and the ordinary fields still accept them. Before anything is sent, a
confirmation says what the change does: the new outcome, that a reproduction shows no
quote until axis quotes are added or that a replication's axes are cleared, the
corrections the new type cannot hold, and that unsaved edits are discarded. In the log
the change reads **Changed the study type**, with the note under its `type` line. A
record whose type is already a correction is marked so, with the type it was built as.

| Route | Purpose |
|---|---|
| `GET /api/admin/flora/{flora_id}` | The row, plus `editing`: fields, corrections with their derived values, the change log, earlier source edits, version, and `type_change`, what changing to the other type takes (its fields, the corrections that would leave the record, the type it was built as; null for a record of neither type) |
| `PATCH /api/admin/flora/{flora_id}` | Save a change `{fields, revert, version, notes}`; `notes` maps a field to the note on its change |
| `POST /api/admin/flora/{flora_id}/restore` | Restore the state after a change `{change_id, version, note}`; `change_id` 0 is the original |
| `POST /api/admin/flora/{flora_id}/confirm-outcome` | Settle an outcome clash `{version, note, outcome}`: `outcome` is one the duplicates gave (none: the one shown); logged with action `confirm` |
| `POST /api/admin/flora/{flora_id}/type` | Change a record between replication and reproduction `{type, fields, version, notes}`: `fields` must set `outcome`, or both axes, in the same save; quotes are optional. A logged change (action `edit`) kept as a `type` correction, so it survives rebuilds and a restore undoes it. The permanent id, `flora_id` and `source` stay as they are |
| `GET /api/admin/flora?edited=true` | The **Corrected** chip: records with at least one correction in force |

A correction on a record that later retires stops applying, and applies again if the
record returns. A row without a FLoRA id yet cannot be corrected: run the pipeline first.

### 9.5 Entry checks on the stored dataset (`entry_checks.py`)

The checks of `validate_flora.py` (structural) and `validate_flora_network.py`
(network) run in two places. The pipeline runs them on every build and writes
`flora_validation.md`, `flora_network_validation.md` and `.csv` beside `flora.csv`,
unchanged. The website also runs them, over the stored dataset (`flora_data`, read
as `flora_store.export_csv` publishes it), and keeps every finding in the database by
FLoRA record. The checks only report: they never change a record.

| Part | When | What it resolves |
|---|---|---|
| Structural | Whenever the stored dataset's revision moves: a pipeline run stored a snapshot, or a correction was saved | Every open structural finding it did not make again: it checks every record |
| Network | Once a UTC day from 04:00, after the 03:00 nightly pipeline stored the dataset; 45 minutes at most (`NETWORK_MINUTES`) | Only what it answered this run (below) |

```
two scheduler jobs on every pod (one per part), every 5 minutes → entry_checks.run_due
       → "is anything due?" on a pooled connection (almost always no)
       → a PostgreSQL advisory lock per part (structural 7_342_025_097,
         network 7_342_025_098) elects ONE executor of that part
       → each run is a row in flora_check_runs
```

The parts have their own jobs and locks, so the network run's 45 minutes never hold
up a correction's structural check. A network run whose process died (a deploy
mid-run) leaves a `running` row; after an hour it no longer blocks the day, and the
next run marks it `abandoned` and runs again. It stores its findings at the end
only, so a run cut off by a crash stores none; the cache keeps every success it
learnt, and the retry starts from there. The Retraction Watch file (about 68 MB) is
parsed as it downloads, so the run holds about 20 MB for it, not 500 MB.

**Where findings live.** `flora_check_findings` holds one row per finding, keyed on
`validate_flora.finding_key` (check, FLoRA IDs, column, value), with its level
(`problem` or `possible_problem`), `flora_ids` (indexed, for a record's findings),
the value and what is wrong with it. `first_seen_at` is when a run first found it,
`last_seen_at` the latest. A finding stays open (`resolved_at` NULL) until the
value it flagged changes: the key changes with the value, the run no longer finds
the old one, and resolves it. Found again later, it is re-opened under its key with
its `first_seen_at`. A finding whose records have all retired is resolved by its own
part's next run. `dismissed_at`, `dismissed_by` and `dismiss_note` are for the FLoRA tab's "Not a
problem"; they belong to the key, and no run changes them. `flora_check_runs` holds
each run: its part, status (`finished`, `incomplete`, `failed`, `abandoned`), the
dataset revision it checked, counts and notes.

**What a network run resolves.** A budget leaves targets unasked, and a request can
fail, so a network finding not found again is resolved only when this run settled
it: a DOI or link answered this run (asked, or a success still in the cache); a
Retraction Watch finding when the download was checked; an "original probably has a
DOI" finding when each of its records has a `doi_o` now or its Crossref lookup was
answered. A value gone from all of a finding's records also resolves it. A deferred
target, or one that could not be checked, keeps its finding open.

**Shared with the pipeline.** The network part uses the same cache
(`link_checks`, `original_doi_lookups`): what either learns, the other need not ask.
No suppressions file is applied here; a person dismisses a finding on its record
instead.

**In the FLoRA tab.** Two filter buttons, **Problems** and **Possible problems**,
show the FLoRA records with at least one open finding of that level that nobody has
marked "Not a problem"; their counts are records, not findings. A row with such
findings has a chip (`problem`, or `possible problem` when it has only those), with
the counts in its tooltip. `check=<code>` narrows the list to one check's records
(API only). The page reads the open findings once per request
(`entry_checks.open_by_record`, a map from FLoRA ID to counts) for the filters, the
counts and the chips. A database without the table yet gets none.

The record view has a **Check findings** section: each open finding, problems
first, with its level, its check's heading (`entry_checks.CHECK_HEADINGS`, from the
two `CHECKS` lists), the column and value, what is wrong, and when it was first
seen. A finding about several records names the others. Under the list, when each
part last ran, and that a saved correction is checked again within about 5 minutes
(the next scheduler tick after the revision moves).

**Not a problem.** The button opens a comment box. The comment is required: 3 to
1,000 characters once trimmed (`entry_checks.dismiss`). Saving records the admin's
handle in `dismissed_by` (as a correction logs `admin_handle`), the time and the
comment; the finding then shows "Marked not a problem by X on <date>: <comment>",
with Undo (`entry_checks.undismiss`), which clears the three columns. The section
is redrawn in place, so corrections typed but not saved stay in the form. A key
holds `|` and the flagged value, so it travels in the JSON body, never in the URL.
An unknown key is a 404; a missing or over-long comment, a finding already marked,
a resolved one or an Undo of an unmarked one is a 400 that says why. Both actions
are written to the audit trail (`flora.finding_dismissed`,
`flora.finding_undismissed`, with the comment), since the row keeps only the
current mark. The mark belongs to the key: a run that resolves the finding and
later re-opens it keeps it, while a changed value is a new finding that needs its
own review.

```bash
python entry_checks.py --due           # which parts are due now; runs nothing
python entry_checks.py --structural    # run a part now; refused while another run of that part holds its lock
python entry_checks.py --network --minutes 45
```

---

## 10. The GitHub Action

[`.github/workflows/sync-sources.yml`](../.github/workflows/sync-sources.yml) —
**03:00 UTC daily**, plus manual runs from the Actions tab. The **Run pipeline**
button in the admin panel runs the same stages on the server ([§10.1](#101-the-run-pipeline-button)).

```
checkout → Python 3.12 → pip install → sync_sources.py → transform_sources.py
         → upload snapshots (artifact) → upload flora dataset (artifact)
```

Needs one secret: `DATABASE_URL`.

Deliberately at 03:00, an hour ahead of the existing 04:00 `daily-export.yml`, so the
two never contend and the night's new rows are in place before the export runs.

The transform step carries `if: always()` — the transform reads only the database, so a
temporarily unshared sheet should not also cost you the nightly dataset built from rows
already stored.

The night's FLoRA release is committed to `output/` (`flora.csv` with its manifest,
release notes, history and reports) whenever `flora.csv` changed, so other repositories
can read it from a `raw.githubusercontent` URL the way they read `validated_export.csv`.
It is the file the run stored in `flora_data`, which **Download full CSV** in the FLoRA
tab also serves. A correction saved in the FLoRA tab rewrites its row in `flora_data`
at once, so from then on the download has it and the repository file gets it after the
next nightly job. A **Run pipeline** on the website stores its dataset but does not
commit it: the next nightly job commits its own build in its place, and the Publish FLoRA
workflow, which runs by itself after every nightly job (so even a failed night publishes
the stored dataset), commits it sooner when started by hand in the repository's Actions
tab. `output/flora_entry_sheets.csv` is written only by the `transform_sources.py`
command line and is not part of it.

### 10.1 The "Run pipeline" button

The Source Records tab has a pipeline panel: a **Run pipeline** button, live run status,
the complete console output of each run, and its `flora.csv` and report downloads.

The button **runs the nightly job's stages on the server** (`source_sync_runner.STAGES`,
then `prepare_flora.py`) rather than calling out to GitHub. No token, no API, nothing to
configure: if the app can reach the database and the sheets, the button works. It does
not commit to GitHub; see §10 for the repository copy.

```
button → POST /api/admin/source-sync/dispatch  (persists a queued row, returns a job id)
       → scheduler on every pod polls the queue every 5s (pooled connection)
       → PostgreSQL advisory lock elects ONE executor
       → stages run as subprocesses, log streamed into source_sync_jobs.log_text
       → panel polls /api/admin/source-sync/status every 3s (while the tab is
         visible) and tails the log
       → grid and freshness banner reload when the run ends
```

**Why a queue and not an inline call.** A run takes minutes, which an HTTP request
cannot hold open. A queued row is also durable: if the pod that accepted the click
dies, another picks the job up instead of the click being silently lost. This is the
same shape as the extractor sync in `extractor_maintenance.py`.

**Why subprocesses and not imports.** The scripts call `sys.exit`, parse `argv` and
hold module-level state. Importing them into a long-lived web process would leak that
state between runs, and a hard crash in one would take the web server down.

**The network checks have a budget here.** Each stage has 30 minutes
(`STAGE_TIMEOUT_SECONDS`), and the final one also builds and stores the dataset, so
it runs `prepare_flora.py --network-minutes 15` (`NETWORK_MINUTES`). With the cache
the nightly job keeps, the checks take minutes. On a cold or expiring cache, a full
check is about 8,500 requests and over an hour. What 15 minutes leave is then
deferred: the report says the run is incomplete and why, and the next run picks up
where this one stopped, because each success is cached as it comes. The nightly job
has no budget: GitHub gives it hours.

**One at a time.** `queue_run()` refuses (409) while a job is queued or running, and
the advisory lock means that holds across pods, not just within one process. A job
left behind by a dead pod is reaped after an hour by `_housekeeping`, so a crash
cannot block the button forever.

**What it does not guard.** The nightly GitHub Action runs the same scripts with its
own connection and cannot see this lock. That overlap is tolerated rather than
prevented: `sync_sources.py` is insert-only with `ON CONFLICT DO NOTHING`,
`sync_validated.py` upserts by a unique key, and display ids come from an atomic
counter — so a concurrent run duplicates effort but not data.

| Route | Purpose |
|---|---|
| `POST /api/admin/source-sync/dispatch` | Queue a run. 409 if one is active. Audited as `source_sync.dispatched`. |
| `GET /api/admin/source-sync/status` | Recent runs with log tails, **and** the per-source results of the last sync |
| `GET /api/admin/source-sync/jobs/{id}` | The complete log for one run |

**Two logs, deliberately.** `source_sync_jobs` records one *run of the button*, with
everything the scripts printed. `source_sync_runs` records what each *source* did —
and the nightly Action writes to it too, so the per-sheet list covers scheduled runs
that never appear in the job list. The job log says what the scripts said; the
per-sheet list says what landed.

**Requirements: none beyond what the app already has.** The server needs
`DATABASE_URL` and outbound access to `docs.google.com`. There is no token and no
GitHub API involved.

---

## 11. Common tasks

### Run a sync by hand

```bash
python sync_sources.py --dry-run   # always do this first
python sync_sources.py
```

The dry run is read-only at the database-session level and exercises every gate,
including the row-count floor and the payload-hash comparison. Against an already-synced
database it should report **"unchanged"**.

### Add a new outcome combination

A reproduction whose `(computational, robustness)` pair is not in the map produces a
blank outcome and a warning. Add the row and re-run — no migration:

```sql
INSERT INTO reproduction_outcome_map (computational, robustness, canonical)
VALUES ('computational issues', 'partially robust', 'computational issues, partially robust');
```

### Exclude a paper from the output

A replication paper that should never be in FLoRA goes in the Exclusions sheet
(`doi_r` or `url_r`, `reason`); the nightly sync copies it here as `added_by = 'sheet'`.

To take out one record, or one pair whose replication has other valid pairs, open
the record in the FLoRA tab and choose **Exclude from FLoRA…** (`flora_exclusions.py`):

- **This record only**, the default, takes the record whatever its sources: one row per
  source row it is built from, its own and those merged into it (`source_record_id`, and
  a validated row's entry, `entry_record_id`), which step 0 of the transform drops
  first, and the rows a replication-side preprint ruling dropped in favour of them,
  which would otherwise come back as records of their own (the build records them in
  `attrs["ruled_out"]`; the preview names them). Nothing else leaves FLoRA, and the
  save checks that every other record is built from the same source rows as before:
  none gone or thinned, none merged with another, none back. Three reports of one
  pair kept apart by their links merge once one goes, so that is refused, naming the
  merge. It goes through the exclusion, never the source's own tool, and the
  preview lists each row with what that means: an entry-sheet row stays in Source
  Records; a validated entry stays validated in Entries and the daily validated export,
  and a resolve there, which writes a new row for the same entry, does not bring it
  back; a record added by hand stays active and shows it is excluded (withdraw it
  instead if the entry itself is wrong); an adjudicated answer stays published, and
  publishing it again does not bring it back. A row entered later with the same
  identifiers, a sheet row re-imported under a new sheet ID among them, is not
  excluded: **Excluded** names a record in FLoRA with the identifiers of an excluded row.
- **This pair only** adds one row per (`doi_o`, `doi_r`) pair the record's source rows
  carry. It needs both DOIs: without `doi_o` an exclusion would take the whole paper.
- **The whole replication paper** adds one row per `doi_r`, or per `url_r` for a report
  without a DOI. A link matches every row that gives it, with a DOI or without.
- The rows of these two are keyed on the identifiers step 3 of the transform compares
  (after confirmed preprint rulings, before automatic ones and corrections), which the
  build records in `attrs["exclusion_keys"]`; FLoRA's values can differ.
- The dialog previews the records that would leave, and a record corrected onto
  these identifiers leaves too (step 6c). The save repeats the preview, refuses it if
  the records changed (`plan_changed`), rebuilds once in its transaction, and keeps
  nothing unless the record is gone, no row of another source went, and no record the
  preview did not show went.
- The pair and the whole paper match every row with those identifiers, in every entry
  sheet, now and later, so they take entry-sheet records only: one that would reach a
  row validated on this website, adjudicated or added by hand is refused, naming it,
  and points to "This record only".
- The record leaves the FLoRA tab at once. Download full CSV and the public API change
  at the next pipeline run, which retires its FLoRA ID; its corrections stay in its log.
- The preview also names records that stay but lose source rows merged into them. The
  save sends the records and the identifiers the preview showed (`expected_removals`,
  `expected_matches`) and is refused (`plan_changed`) if either differs, and again if a
  record the preview said would leave is still there after the rebuild.
- An exclusion keyed on identifiers that later change (a preprint ruling, a correction,
  a sheet edit) matches nothing any more, so its record comes back at the next run.
  **Excluded** flags it ("No longer excludes …"), and a new exclusion of that record is
  refused (`stale_exclusion`) until the old one is restored. A "this record only"
  exclusion whose rows were withdrawn, deleted or ruled duplicates takes nothing out:
  **Excluded** lists each row's state ("Takes nothing out now: …"), and the same holds.
- **Excluded** lists these exclusions, one per action, with the rows a script added
  before the screen, each with every record its rows take out: the records built on the
  rows they match as their own, so a whole-paper exclusion names all of them, and a
  record that only loses a row merged into it is not listed. Restore deletes
  the rows: the record is back in the tab at once under the same FLoRA ID, and public
  at the next run, unless another exclusion still matches it, which the answer names.
- Who did it is kept for good in `flora_exclusion_log`: one row per exclude and per
  restore, in the same transaction, never updated or deleted. A restore's row keeps the
  deleted rows with their `added_by`, `added_at` and reason, so who excluded the record
  is still known once it is back (the audit event in `security_events` is pruned after a
  year). **Excluded** shows the latest 200 under History.

The row stays in `source_records` — it is a true record of what the sheet said — but
drops out of the transform output. The nightly sync replaces only its own rows
(`sheet`, `notebook`, `notebook-cos`), so the ones added in the tab stay; a handle with
one of those names is refused.

### Add or repoint a sheet

Edit `sources.yml`. Set `enabled: false` to park a broken source. If you add a new
promoted column, add it to `DATA_COLUMNS` in `sync_sources.py` and to `source_records`
in `db_schema.sql` first — gate 0 will refuse the sync otherwise. A new, repointed or
parked sheet also changes `LOCK_TABS` in `apps_script/Lock.gs` (§4.1).

### Promote a column that is currently only in `raw`

1. Add it to `source_records` (`ALTER TABLE … ADD COLUMN IF NOT EXISTS`)
2. Add it to `DATA_COLUMNS` in `sync_sources.py` and to `promoted` in `sources.yml`
3. Backfill from `raw` — **do not** expect a re-sync to fill it. Insert-only means
   existing rows are never revisited:

```sql
UPDATE source_records SET new_col = raw->>'sheet_column_name' WHERE new_col IS NULL;
```

### Apply schema changes

```bash
psql "$DATABASE_URL" -f db_schema.sql
```

Safe to re-run. The app also executes it on every start.

---

## 12. Troubleshooting

### "FAILED — response was HTML, not CSV"

The spreadsheet's sharing settings changed, or the publish-to-web link was revoked.
Both sources fail together because they share one document. Re-publish the sheet
(File → Share → Publish to web) and re-run. No data is lost — a failed source is
skipped, not emptied.

### "missing expected column(s): …"

Someone renamed a column in the sheet. Either rename it back, or update
`expected_columns` and `promoted` in `sources.yml`. Gate 4 exists so this fails loudly
instead of producing a permanently NULL column nobody notices for months.

### "row count N is below 50% of last successful run"

The sheet is truncated, still loading, or was genuinely halved. Check the sheet, then
re-run. If the drop is real, the floor is `row_count_floor` in `sources.yml`.

### "N rows skipped (no id)"

Rows with a blank `id`. Run the Apps Script fill function, then re-sync. They will be
picked up as new rows.

### "⚠ N duplicated sheet id(s)"

Someone copy-pasted a row including its `id` cell. **All** rows sharing that id are
skipped. Fix it in the sheet — clear the `id` on the copied row and let the Apps Script
generate a fresh one — then re-sync.

### "display_id collision"

`source_display_counters.last_value` has fallen behind `source_records`. Usually a
partial restore, or a source `key` renamed while keeping its `display_prefix`. Fix:

```sql
UPDATE source_display_counters c SET last_value = (
  SELECT COALESCE(MAX(SUBSTRING(display_id FROM '[0-9]+$')::int), 0)
  FROM source_records WHERE source = c.source);
```

### A record's outcome is blank in the output

Two different causes, and the transform now distinguishes them:

- *"blank in the source sheet"* — the coder left it empty; correct it on the FLoRA
  record (FLoRA tab)
- *"no `reproduction_outcome_map` entry"* — add the mapping row and re-run

### The grid shows stale data

Check the freshness banner. If the last run says `failed`, read `failure_reason` in
`source_sync_runs`, or the Actions run log.

### "⚠ sheet edits: check failed, nothing stored (…)"

The sheet-edit check rolled back to its savepoint; the source's sync result and inserts
stand. The message names the error. The next sync retries it (a failed check records no
`sheet_drift_runs` row, so it is still due). Sheet edits keeps showing the findings of
the last check that ran, and says when that was.

### "sheet edits: skipped: schema not applied yet"

The nightly job reached a database the deployed site has not yet migrated. It checks
the next time, once `init_db()` has created the two tables.

### Hundreds of sheet edits at once

Expected on the first run after deployment: months of edits, and promoted columns added
to a sheet after early imports, all appear together. Run `python sync_sources.py --dry-run`
first to see the counts by source and column. A mass of "Row deleted from the sheet" is
held back by the missing-row cap (§6) and reported in the check's notes instead.

---

## 13. Design decisions and why

**Insert-only.** The sync never updates or deletes. Once a row lands, the database is
authoritative and corrections made in the web app never need to go back to the sheet. This
removed an entire override layer, a conflict queue, and tombstone/rekey logic. The
trade-off: a bad parse inserts *permanent* garbage, which is why the gates are strict.

**Identity is the sheet's UUID, not a content hash.** An earlier design hashed
`doi_o + doi_r/url_r`. That breaks the moment someone fixes a DOI typo — the hash
changes, the row looks new, and you get the duplicate row you were trying to avoid. A
static UUID makes identity explicit and survives edits to every other field.

**Values stored dirty, cleaned only in the transform.** Three reasons. Under
insert-only, cleaning at ingest would freeze today's rules into every row forever —
improving a rule later would need a migration, because a re-sync skips existing rows.
The transform is a pure function, so improving a rule means editing it and re-running.
And a DOI that *looks* clean in the grid is a DOI nobody will ever fix at the source.

**One table, not two.** Replications and reproductions share 7 of their columns and are
`bind_rows()`-ed immediately downstream. Sparse NULL columns cost essentially nothing in
Postgres, and 18 reproduction rows do not justify a second table, a second API, and a
union view to put them back together.

**Reproduction outcome dimensions are stored, not merged.** `outcome_computation` and
`outcome_robustness` are kept as-is; the single label is derived in the transform. So an
unseen combination is a lookup-table row to add, not stored data to migrate — and the
two-dimensional structure the coders actually recorded is never lost.

**Corrections live on the FLoRA record, not the source record.** Editing source records in
place lost what the source said, and gave a correction no clear home once
deduplication folded the row into another. A correction stored per field against the
pinned `flora_id` keeps the evidence intact, records who changed what, and survives a
re-sync, an enrichment refresh or a change of dedup survivor. Identifier corrections
are applied before the metadata join so a fixed DOI brings its own title and authors,
but after the dedup so a correction can never change which records exist.

**Sheet edits are reported, never applied.** Applying them automatically would undo
insert-only's guarantee (a bad paste would rewrite stored rows) and would overwrite
corrections made in FLoRA since. So each difference is a finding, classified when
someone looks against what FLoRA shows *now*, and taken in as an ordinary, noted
correction or kept with a note. Findings have tables of their own rather than
`flora_check_findings`: those are keyed on FLoRA IDs, a sheet row can feed none, and
their open findings drive the FLoRA tab's Problems filters.

**Record-level editing, not inline cell editing.** Abstracts and quotes are far too long
to edit in a grid cell, and editors work record by record, not cell by cell.

**Records added by hand have a table of their own.** Rows in `validated` with another
origin would publish as VAL- rows nobody could tell apart from validated records, take
their precedence in a merge, and reach every export and tally of validator work. A table
projected into `source_records` (§3.3) keeps them a source like any other, labelled.

**A record added by hand never takes over another source's record, and keeps its own.**
`load()` puts `manual` rows last, the pair merge lets them fill only blanks, and the
preprint rules never drop or move another source's record for a DOI only entries hold,
so an admin's entry cannot change the ID, DOI, outcome or quotes of a record a sheet or
the website holds. The mirror holds too: whoever was there first keeps the values, so
a hand record that is already a FLoRA record keeps its ID and values against a row
arriving later. That needs the registry, not only the source rows: arrival time alone
(`first_seen_at`) would let a restored or re-identified entry take a record over. A
duplicate is a warning, not a refusal; the save says when the entry will be absorbed.

**`content_fingerprint` is computed by the database.** It was originally computed in
Python at insert and frozen forever, so a reviewer correcting a DOI left a stale
fingerprint — hiding real duplicates *and* leaving false flags a reviewer might act on
by deleting a good row. A trigger keeps it correct.

---

## 14. Known limits

- **The 63 duplicate groups are real.** 127 rows (~7.6% of accepted replications) share
  a paper with another row under a different sheet UUID, and 14 of those groups disagree
  about the outcome. That is a property of the source sheets, not of this pipeline. Work
  through the Duplicates queue.
- **Rows that leave accepted status stay.** Insert-only never removes anything, so a row
  flipped back to `help needed` in the sheet remains in the table. That is intentional —
  its edits and history are worth more than the row's absence. It is reported under
  Sheet edits ("No longer marked validated in the sheet"); taking it out of FLoRA is an
  exclusion or a duplicate ruling, never automatic.
- **Sheet edits compare promoted columns only.** Notes columns are left out (v1). A
  row's number in its tab is as of the last check; the UUID is what identifies it.
  The missing-row cap can hide a real mass deletion; the check's notes and the view
  say when it did.
- **The R pipeline still reads the sheets directly.** Nothing here changes it yet. If it
  should consume `flora_entry_sheets.csv` instead, that is a commit step in the workflow
  plus a URL change in the notebook.
- **`year_r` is 99.5% clean, not 100%.** Eight of the 1,635 replication rows carry `0`,
  `2366`, `3272`, or a blank. They are visible in the grid so a reviewer can fix them.
  (All 18 reproductions have `year_r` NULL — that sheet has no year column at all.)
- **Enrichment is not wired in.** `oa_work_id_o/_r` columns and their staleness trigger
  exist, but nothing populates them yet. The machinery to do it —
  `backfill_oa_work_ids.py`, `fetch_oa.py`, `oa_ref_cache.json` — already exists in the
  repo.

---

## File map

| File | Role |
|---|---|
| [`sources.yml`](../sources.yml) | Source registry — gids, columns, accepted statuses |
| [`sync_sources.py`](../sync_sources.py) | Download, gates, insert-only merge, then the sheet-edit check (`_drift_check`) |
| [`sheet_drift.py`](../sheet_drift.py) | The sheet-edit comparison: pure, no database |
| [`sheet_drift_service.py`](../sheet_drift_service.py) | Sheet edits view: classification against FLoRA now, Keep FLoRA value, the CSV |
| [`apply_sheet_edits.py`](../apply_sheet_edits.py) | Applies a filled-in Sheet edits CSV through the FLoRA editor's save (dry run first) |
| [`docs/SHEET_EDITS_FOR_AGENTS.md`](SHEET_EDITS_FOR_AGENTS.md) | How a coding agent fills in the Sheet edits CSV |
| [`transform_sources.py`](../transform_sources.py) | Six-operation transform to the FLoRA columns |
| [`source_records_service.py`](../source_records_service.py) | All SQL and logic; no FastAPI types; read-only apart from duplicate rulings |
| [`flora_edits.py`](../flora_edits.py) | Corrections to FLoRA records: validation, storage, applied on top of every build |
| [`manual_records.py`](../manual_records.py) | Records added by hand in the FLoRA tab: validation, projection to MAN- source rows, placement, withdraw/restore (§3.3) |
| [`entry_checks.py`](../entry_checks.py) | The FLoRA checks over the stored dataset, on the website's scheduler; findings in `flora_check_findings` |
| [`app.py`](../app.py) | Thin routes (search for `Source records — entry-sheet datatable`) |
| [`db_schema.sql`](../db_schema.sql) | Tables, constraints, triggers, rule-table seeds |
| [`docs/index.html`](index.html) | `admin-tab-sources`, `src-detail-modal` |
| [`docs/app.js`](app.js) | Grid, read-only record panel, duplicate view, Sheet edits view (`Sheet edits`) (`ADMIN: SOURCE RECORDS`); FLoRA record editor (`FLoRA: record editor`) |
| [`docs/style.css`](style.css) | `SOURCE RECORDS` sections |
| [`.github/workflows/sync-sources.yml`](../.github/workflows/sync-sources.yml) | Nightly job |
