# Instructions for coding agents

This repository runs the FLoRA validation website (FastAPI app and admin panel) and
builds FLoRA (`output/flora.csv`), which fred-data copies every day. Start with
[README.md](README.md) and [CONTRIBUTING.md](CONTRIBUTING.md);
[docs/README.md](docs/README.md) is the implementation guide.

## Never

- **Never import or run `app.py` outside pytest.** Importing it applies `db_schema.sql`
  to whatever `DATABASE_URL` is set (a local `.env` usually points at production) and
  can start the scheduled jobs. Check syntax with `python -m py_compile app.py`.
  Inside pytest it is safe: `tests/conftest.py` sets a placeholder URL.
- **Never write to the production database, the Google entry sheets or
  `source_records`.** Source rows are the record of what a sheet said; fixes go on top
  of them (table below). A person applies every production change: in the admin panel,
  or through `scripts/flora_admin.py` under their own sign-in, where an agent runs
  `--apply` only for a dry run the person has just seen and said yes to (section below).
- **Never hand-edit `output/flora.csv` or other build outputs.** The nightly build
  rewrites them. Record a correction or fix the code instead.
- Never print or commit `DATABASE_URL`, keys, or names and emails from the data.

## Before handing over

- `python -m pytest -q` and `node --check docs/app.js`.
- Frontend changes (`docs/`): the matching `node tests/test_*_ui.cjs`.
- Database changes: test against a throwaway local PostgreSQL through
  `FLORA_TEST_DATABASE_URL`. Put a new table in `db_schema.sql` before the row-level
  security block at its end, which turns RLS on for every table the app owns.
- When behaviour changes, update the doc that describes it in the same change.

## Fixing FLoRA data: which tool

Use the narrowest tool, and give every decision a note with the evidence (the page of
the paper, the DOI's landing page).

| Problem | Tool |
|---|---|
| A field of a record is wrong (DOI, outcome, quote, year…) | FLoRA tab: open the record, edit, Save corrections. Every build re-applies it. |
| Wrong type (replication / reproduction) | FLoRA tab: change the type on the record. |
| A preprint and its journal version are both in FLoRA | FLoRA tab → Preprint duplicates: keep one, or both. See [docs/published-versions.md](docs/published-versions.md). |
| The same pair entered twice | Source Records → Duplicates → "Duplicate of …". Only rows with the same original **and** replication DOI (or report URL, when there is no DOI) are grouped there. |
| A replication paper should not be in FLoRA at all | A row in the Exclusions sheet (`doi_r` or `url_r`, `reason`; tab named in `sources.yml`). It removes **every** pair with that replication. For one paper decided in the app, Exclude from FLoRA with "The whole replication paper" does the same. |
| One record should not be in FLoRA, whatever its source (entry sheet, validated on the website, added by hand, adjudicated) | FLoRA tab: open the record → Exclude from FLoRA, "This record only" (the default), with a reason. It adds one `transform_exclusions` row per source row the record is built from (a validated row also by its entry, so a resolve in Entries does not bring it back), which the build drops before anything else, with any preprint a ruling in Preprint duplicates dropped in its favour: nothing else leaves FLoRA, and a save that would change another record is refused. The source keeps its own state: the entry stays validated in Entries, a hand-added entry stays active, an adjudicated answer stays published. A row entered later with the same identifiers is not excluded; Excluded flags a record in FLoRA with them. Restore it under Excluded. |
| A pair is wrong in every entry sheet, now and later, but the replication has other valid pairs (e.g. the original is the replication's own preprint) | FLoRA tab: open the record → Exclude from FLoRA, "This pair only", with a reason (entry-sheet records). It adds pair-keyed `transform_exclusions` rows under the admin's handle, which the nightly sync leaves alone (it replaces only `sheet`, `notebook` and `notebook-cos` rows). Restore it under Excluded; `flora_exclusion_log` keeps who excluded and restored it for good. One flagged "No longer excludes" (its identifiers changed since) is restored, then the record excluded again. A record with a validated, adjudicated or hand-added row is refused here: use "This record only". |
| A website entry still open for validation should not be | Entries: open it → Withdraw from validation, with a scope (wrong original; correct pair already in FLoRA; does not meet the inclusion criteria, which takes the whole article) and a reason. |
| A record added by hand should go | If the entry itself is wrong (a mistake, not a replication): FLoRA tab, open the hand-added entry and Withdraw it (it can be restored). If the entry is right but its record should not be in FLoRA: Exclude from FLoRA, "This record only". |
| Sheet rows edited after import | [docs/SHEET_EDITS_FOR_AGENTS.md](docs/SHEET_EDITS_FOR_AGENTS.md) |
| An entry-check finding that is fine | "Not a problem" on the record. |

A record that leaves FLoRA has its FLoRA ID retired at the next build. IDs are never
reused.

## Making a FLoRA-tab change for a person: `scripts/flora_admin.py`

When a person asks you to change, exclude or restore a FLoRA record, you can make it
through the website as them, with [scripts/flora_admin.py](scripts/flora_admin.py). It
signs in with **their own** admin handle and password and calls the FLoRA tab's API, so
the change is saved under their handle, with the website's checks, change log and audit
trail. It needs only Python 3.9+ and runs from any folder, fred-data included.

Setup, once, by the person: a `.env` that git ignores, holding their own admin sign-in:

```
FLORA_ADMIN_HANDLE=their-admin-handle
FLORA_ADMIN_PASSWORD='their-admin-password'
```

Pass its path with `--env` (default `./.env`). **Never open, print, copy or commit that
file, never put a password in a command or a message, and never use anyone else's.**
If the sign-in fails, tell the person; do not retry (8 failures lock it for 15 minutes).

| Problem (table above) | Command |
|---|---|
| Find the record | `find TEXT`, then `show ID` (FLoRA ID `REPL-…` or CSV ID `FLORA-…`) |
| A field is wrong | `edit ID --set FIELD=VALUE --note "…"`; `--revert FIELD` drops a correction |
| Wrong type | `change-type ID --to reproduction --set outcome_computation=… --note "…"` |
| One record should go, whatever its source | `exclude ID --scope record --reason "…"` |
| One pair should go (entry-sheet records) | `exclude ID --scope pair --reason "…"` |
| The whole replication paper should go (entry-sheet records) | `exclude ID --scope paper --reason "…"` |
| Undo an exclusion | `exclusions --history`, then `restore-exclusion EXCLUSION_ID --note "…"` |
| Several of these at once | `batch FILE.json` (step 4 below); `batch-status BATCH-ID` if its answer was lost |
| A record added by hand should go, or come back | `withdraw MAN-ID --reason "…"` / `restore-withdrawn MAN-ID --note "…"` |

How to run a change:

1. Read first: `show ID`. Check the record is the one meant.
2. Run the change **without `--apply`**. It changes nothing and prints what would
   happen (old → new values, or the records that would leave), with any field the
   website changes besides, such as a replaced preprint DOI it keeps in
   `alt_identifier_r`. For a new DOI it names the paper: check that it is the one meant.
3. Show the person that output and wait for an explicit yes. Then run the same command
   with the `--apply --plan CODE` its last line prints, and report the answer. The code
   covers everything the dry run showed and everything it would send: if any of it has
   changed in between, it is refused and nothing is sent.
4. Several changes take one yes: write them to a JSON file (one entry per record,
   format at the top of the script) and run `batch FILE.json`. Its dry run shows every
   change, lists any it has to leave out and why, and ends with one plan code. Show the
   person the whole output, including what is left out; on their yes run
   `batch FILE.json --apply --plan CODE`. The code covers every change as shown: if
   anything shown has changed since, nothing is sent.
   - The dry run says how the changes would be made. Tell the person before they say
     yes. **Together, all of them or none**: the edits, type changes and exclusions, in
     one request that takes one rebuild. **One at a time**, after those: restores and
     withdrawals, which stop at the first refusal with those before it made. An older
     website makes everything one at a time, and the dry run says so.
   - If the changes made together are refused, none was made, and the answer names each
     one that stood in the way. "It would bring … back as a record of its own" is for the
     person to decide: leave that edit out of the batch, or make it by itself.
   - If one made by itself is refused, the script says which were made, which not, and
     which are unknown (sent without an answer: check those with `show`). Either way, run
     the dry run again for the rest and ask again.
   - If the answer is lost, the script asks the website for up to 10 minutes what became
     of the batch. If it still does not know, ask with `batch-status BATCH-ID` and **do
     not run the batch again** before that says made or not made.
   - The website takes no batch while a pipeline run is queued or running (nothing is
     changed). Run the same command again when the run is done.
5. If `--apply` is refused because the record changed meanwhile, run `show` and the dry
   run again, and ask again. If it gets no answer, check with `show` or `exclusions`
   before running it again.

`--json`, before the command, puts the website's answer as JSON on stdout and the
readable lines on stderr. Every change needs a note or reason of 3 to 500 characters
with the evidence (the page of the paper, the DOI's landing page). Changes are refused from 02:00 to 05:00 UTC, while the nightly job
runs. A refusal from the website is the answer: don't work around it. For example, a
pair or paper exclusion that would reach a row validated on the website is refused, and
the script points to `--scope record`. The
script does not cover Preprint duplicates, Source Records duplicates, Entries, the
Exclusions sheet or "Not a problem" marks: the person does those in the website.

## Production changes: the agent prepares, a person runs

For a change neither the screens nor `scripts/flora_admin.py` can make, write one
script with three modes:

- `check`: opens a read-only transaction (`readonly=True`, then confirms
  `transaction_read_only` is `on`), prints only ids, DOIs and counts, lists anything
  unexpected, and writes nothing.
- `apply`: repeats the checks and writes nothing if one fails; one transaction; safe
  to run twice. It refuses to run from 02:00 to 05:00 UTC, while the nightly sync and
  build run: saves that overlap them have published a part-corrected `flora.csv`.
- `rollback`: undoes exactly what `apply` wrote.

The script imports nothing from this repository and reads `DATABASE_URL` from a `.env`
path given on the command line, without printing it. The row it writes carries the
date, the reason and the evidence. Hand the person the `check` command first.

## Messages and pull requests

Keep messages for the team to a few plain lines, with the decision or question first;
give details when asked. A PR description says what changes, why, and how it was
checked.
