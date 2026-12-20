# FLoRA Validation

For a visual explanation, open the [clickable pipeline field guide](pipeline-guide/index.html).
It maps all admin tabs and actions to their save locations, update timing and source code,
with separate input, processing, output and storage diagrams. The [text guide](pipeline-guide/README.md)
also links to individual READMEs and PNG/SVG pictures for slides. This is a dated code snapshot;
see its maintenance instructions when application behavior changes.

## FLoRA pipeline

The administrator's **Source Records → Run pipeline** action builds
`flora.csv`, validates that exact file, and keeps CSV/Markdown/JSON downloads
for each run. The export begins with `id`, `id_md5`, then the 35 supplied reference
columns; existing reference rows keep their order and new records append.

See the [full integration report](PIPELINE_INTEGRATION_REPORT.md) for the supplied
helper mapping, exact CSV comparison, checks, configuration, and operating commands.

The stored dataset, the `flora_data` table, keeps permanent IDs and full MD5
lookup keys. See [The stored FLoRA dataset](FLORA_DATA_TABLE.md) for initial import, pipeline storage, retirement, and the title/DOI/hash lookup
helpers. The [public API guide](FLORA_API.md) documents the implemented `/v1`
DOI-prefix lookup, DOI lookup/list, search, and permanent ID-hash lookup routes.

FLoRA Validation is the human-review and publication layer for the
[FORRT FLoRA database](https://forrt.org/replication-hub/flora/). It receives
replication/reproduction pairs from the separate `flora-extractor` project, asks
two validators to review each extraction, uses Gemini as a sanity check or
tiebreaker, gives administrators the final publication decision, and exports the
approved records as CSV.

This repository also contains a second, independent pipeline for importing and
reviewing FLoRA's published Google entry sheets. Those source records live in
`source_records`, are reviewed in the Source Records tab (corrections go on the FLoRA
record), and are combined with the app's approved records by `sync_validated.py`. The
FLoRA pipeline (`prepare_flora.py`) produces `output/flora.csv`; the older direct
transform command remains available.

This document describes the implementation in the checked-out `main` revision,
not the intended design in old planning documents. Where the current code and an
older document disagree, the Python, JavaScript, and `db_schema.sql` behavior
described here is the source of truth.

> [!CAUTION]
> Identity is now server-side: no endpoint accepts a client-supplied `coder_id`,
> sessions are opaque `HttpOnly` cookies that expire and can be revoked, and
> there is no fallback admin password.
>
> **Validator sign-in is deliberately weak.** A handle plus the account's email
> address signs you in; the email that follows is only a notice. Handles are
> public, so anyone who guesses a validator's address can obtain their session.
> This is a chosen trade-off, not an oversight — see
> [Security and current limitations](#security-and-current-limitations) before
> exposing the service publicly.

## Contents

- [What belongs in this repository](#what-belongs-in-this-repository)
- [System architecture](#system-architecture)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Application startup](#application-startup)
- [Extractor CSV import pipeline](#extractor-csv-import-pipeline)
- [Human validation workflow](#human-validation-workflow)
- [Consensus and Gemini validation](#consensus-and-gemini-validation)
- [Administrator workflow](#administrator-workflow)
- [Observatory disagreements (adjudication)](#observatory-disagreements-adjudication)
- [Source Records pipeline](#source-records-pipeline)
- [Database reference](#database-reference)
- [API reference](#api-reference)
- [Scheduled work and exports](#scheduled-work-and-exports)
- [Maintenance commands](#maintenance-commands)
- [Repository file map](#repository-file-map)
- [Testing and verification](#testing-and-verification)
- [Deployment notes](#deployment-notes)
- [Security and current limitations](#security-and-current-limitations)
- [Troubleshooting](#troubleshooting)

## What belongs in this repository

This is the validation application, not the academic-paper discovery/extraction
engine.

The upstream `forrtproject/flora-extractor` repository is responsible for:

1. discovering candidate papers;
2. classifying papers as replications, reproductions, or false positives;
3. linking each replication/reproduction to an original study;
4. extracting outcome labels, evidence, identifiers, and provenance; and
5. writing `data/extracted.csv`.

This repository is responsible for:

1. downloading or accepting that CSV;
2. importing eligible rows into PostgreSQL;
3. serving the validator and administrator interfaces;
4. collecting two human judgements per record;
5. running Gemini sanity checks and tiebreaks;
6. storing approved rows in `validated`;
7. exporting the validated data;
8. synchronizing the separate FLoRA entry sheets into `source_records`; and
9. reviewing, deduplicating, and transforming those entry-sheet rows.

The two input pipelines share PostgreSQL and the admin frontend. Approved
validation records also enter `source_records` through `sync_validated.py`, so
the final preparation pipeline can combine, deduplicate, and export both inputs:

```text
flora-extractor/data/extracted.csv
        |
        v
extractor_maintenance.py
        |
        +-> sync_csv.py -> csv_to_db.py     (snapshot kept in extractor_snapshots)
        +-> find_orphans.py                 (read-only summary)
        +-> csv_to_db.py --retire           (pairs named in retired_pairs.csv)
        |
        v
unvalidated + record_metadata + validation_queue
        |
        v
two humans -> consensus_engine.py -> Gemini/admin
        |
        v
validated -> export_validated.py -> data/validated_export.csv


published Google entry sheets
        |
        v
sources.yml -> sync_sources.py -> source_records
        |
        v
admin Source Records review + duplicate decisions
        |
        v
transform_sources.py -> output/flora_entry_sheets.csv
```

## System architecture

| Layer | Implementation |
| --- | --- |
| HTTP server | FastAPI in `app.py` |
| Production process | Uvicorn, configured by `Procfile` |
| Database | PostgreSQL via synchronous `psycopg2` connections |
| Schema/migrations | Idempotent SQL in `db_schema.sql`; legacy copier in `db_migrate.py` |
| Frontend | One static HTML page, plain JavaScript, and CSS in `docs/` |
| LLM | Google Gemini through `google-genai` |
| In-process schedules | APScheduler |
| Repository schedules | GitHub Actions |
| Data processing | pandas, PyYAML, Python standard library |
| Email | Resend: validator sign-in notices, new-message notices and handle reminders, admin invitation and reset links |
| Tests | pytest with mocked cursors, HTTP, and Gemini calls |

There is no frontend build step. `docs/index.html` loads `docs/style.css` and
`docs/app.js` directly. FastAPI mounts `docs/` at `/` after registering all API
routes. The same frontend can fall back to a static/localStorage demo when its
probe to `./api/leaderboard` fails.

Each `db()` context is one transaction: it commits on success and rolls back on
any exception. Its connection comes from a small per-process pool (`db_pool.py`)
and goes back to it afterwards, because opening a connection per request cost a
TLS handshake that Supabase bills as egress. Code that needs session state
(advisory locks, read-only sessions) opens its own connection instead. There is
no ORM in this repository.

## Quick start

### Prerequisites

- Python 3.12 is the declared runtime (`runtime.txt`).
- A PostgreSQL database. Supabase is the documented hosted option, but ordinary
  PostgreSQL-compatible providers work because the app uses `psycopg2` directly.
- A Gemini API key for consensus calls.
- Optional Resend credentials for email.

### Windows PowerShell

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
Copy-Item .env.example .env
```

Edit `.env`, at minimum setting `DATABASE_URL`, `GEMINI_API_KEY`, and a strong
`ADMIN_PASSWORD`, then start the app:

```powershell
python -m uvicorn app:app --host 127.0.0.1 --port 8000 --reload
```

Open `http://127.0.0.1:8000`.

### macOS or Linux

```bash
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
cp .env.example .env
python -m uvicorn app:app --host 127.0.0.1 --port 8000 --reload
```

### Important first-start behavior

Importing `app.py` is not read-only. Before Uvicorn begins serving requests, it:

1. requires `DATABASE_URL`;
2. executes all of `db_schema.sql`;
3. checks whether `unvalidated` is empty;
4. invokes `csv_to_db.py` on `data/extracted_latest.csv` if it is empty;
5. creates the initial `admin` account if `admins` is empty; and
6. starts four APScheduler jobs.

Use a disposable database for development unless you intend those actions to run.

## Configuration

`python-dotenv` loads `.env` from the repository root. `.env` is ignored by Git.

| Variable | Required | Default in code | Used by |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes | none | App, schema initialization, import, migration, sync, transform, export, and maintenance scripts |
| `GEMINI_API_KEY` | Required when consensus invokes Gemini | none | `llm_validator.py` |
| `ADMIN_HANDLE` | No | `flora_muenster` | Handle for the bootstrap administrator. Not a secret |
| `APP_BASE_URL` | No | `https://validation.forrt.org` | Origin used to build invitation, recovery and sign-in links, and allowed to make state-changing requests |
| `ALLOWED_ORIGINS` | No | empty | Additional comma-separated origins allowed to make state-changing requests |
| `SESSION_COOKIE_INSECURE` | No | unset | Development only: drop `Secure` from the session cookie for plain-HTTP localhost |
| `ADMIN_PASSWORD` | Required when `admins` is empty | none — startup fails without it | Seeds the first trusted administrator. Stored as an Argon2id hash; there is no fallback password |
| `RESEND_API_KEY` | No | empty | Enables email. Without it `/api/forgot-handle` returns 503, an admin link is shown to the sender instead, and no sign-in or new-message notice goes out |
| `EMAIL_FROM` | No | `Flora Validator <noreply@forrt.org>` | Sender for every email |
| `GITHUB_TOKEN` | No for a public source repository | empty | Authorization header for nightly extractor CSV download |
| `GITHUB_REPO` | No | `forrtproject/flora-extractor` | Extractor source repository |
| `GITHUB_BRANCH` | No | `main` | Extractor source branch |
| `EXTRACTOR_DATA_DIR` | No | `data/` | Working directory for `extracted_latest.csv` and the per-run snapshot archives the later stages verify by sha256; need not survive a redeploy, because each imported snapshot is also kept in `extractor_snapshots` |
| `EXTRACTOR_SNAPSHOTS_KEPT` | No | `10` | Imported snapshots kept in the database (~4 MB each, minimum 2); older ones remain commits in flora-extractor's history |
| `EXTRACTOR_AUTO_RETIRE` | No | `1` | Run the retire stage at the end of each full sync; `0`/`off` disables it |
| `EXTRACTOR_MAX_RETIRE_PERCENT` | No | `15` | Cap on one automatic retire, as a percentage of `unvalidated`; over it nothing is retired |
| `EXTRACTOR_MAINTENANCE_LOG` | No | `logs/extractor_maintenance.log` | Combined log file for the extractor pipeline; each run's complete log is also kept in `extractor_maintenance_runs` |
| `EXTRACTOR_STAGE_TIMEOUT_SECONDS` | No | `7200` | Maximum runtime for each sync/report/retire subprocess |
| `EXTRACTOR_LOCK_WAIT_SECONDS` | No | `15` | Brief advisory-lock retry for an already-reserved run |
| `PAPER_REVIEW_ENABLED` | No | off | Opens replications with several coded originals in one review table. See `docs/PROJECT.md`, "The paper review table" |
| `ADJUDICATION_ENABLED` | No | `0` | Switches on the Observatory-disagreements feature (`adjudication/`, its own PostgreSQL schema `adjudication`); a failed setup leaves it off, is retried once a minute, and never affects the app. See [Observatory disagreements](#observatory-disagreements-adjudication) |
| `SUBMISSION_FAILURE_STAMP_TTL_MINUTES` | No | `30` | Lifetime of a one-time automatic-release capability issued after a server-observed judgement failure |
| `OPENALEX_MAILTO` | No | maintainer email embedded in code | Polite-pool contact sent to OpenAlex (`enrich_works.py`, the backfills, the adjudication importer) and to Crossref (the network checks' DOI lookup for originals, `validate_flora_network.py`) |
| `PORT` | Provided by many hosts | none | Expanded by the `Procfile`, not read in Python |

The checked-in `.env.example` and `sync_csv.py` both use the extractor's `main`
branch. Override `GITHUB_BRANCH` only when intentionally testing another contract.

`export_validated.py` and `fetch_oa.py` contain a maintainer contact directly in
the source for OpenAlex/Unpaywall requests. The other scripts that send one read
it from `OPENALEX_MAILTO`, with the same address as the default.

Do not commit `.env`, database passwords, Gemini keys, GitHub tokens, or Resend
keys. The repository does not provide a secret manager.

## Application startup

`app.py` performs startup work at module scope rather than through a FastAPI
lifespan hook:

```text
load .env
  -> read DATABASE_URL and optional settings
  -> construct FastAPI app
  -> execute db_schema.sql
  -> bootstrap extractor CSV if unvalidated is empty
  -> seed first admin if admins is empty
  -> start APScheduler
  -> mount docs/ at /
```

The schema is designed to be re-executable: it uses `IF NOT EXISTS`, guarded
`DO` blocks, upserts, and repeatable data updates. It is still real migration
work and can lock or rewrite rows during startup. Its last step enables row-level
security on every table in `public` that the connecting role owns and that no extension
owns; other owners' tables are skipped, and the app is unaffected because owners
bypass it (nothing is `FORCE`d).

When `unvalidated` is empty and `data/extracted_latest.csv` exists, startup runs
the importer with `check=True` and the explicit `--allow-legacy-schema` flag used
for the bundled archived seed. An importer error therefore aborts startup instead
of presenting an empty application as healthy. If the file itself is absent,
startup has nothing to bootstrap and can still come online with zero records;
verify both the file and `unvalidated` on a fresh deployment.

The background scheduler is created in every process that imports `app.py`.
Running `--reload` can restart it; running multiple Uvicorn workers creates one
scheduler per worker. This matters for network calls and recurring database work.
Use one app worker unless schedules are moved into a dedicated worker or protected
with distributed locks.

The public health endpoint is `GET /api/health`. It deliberately performs no
database query, so it proves only that the Python process can answer HTTP.

## Extractor CSV import pipeline

### Download

`sync_csv.py` builds this URL:

```text
https://raw.githubusercontent.com/{GITHUB_REPO}/{GITHUB_BRANCH}/data/extracted.csv
```

It sends `Authorization: token ...` only when `GITHUB_TOKEN` is set and uses a
60-second request timeout. A successful download is first written to:

- `data/extracted_YYYYMMDDTHHMMSSZ_<run-id>.csv` (immutable archive); and
- a temporary `data/.extracted_candidate_*.csv` staging file.

The archive is read back off disk and its sha256 recorded in the run history as
`archive_file`/`archive_sha256`. That digest — not `extracted_latest.csv` — is
what Parts 2 and 3 are bound to, so a truncated or silently failed write fails
Part 1 instead of authorising deletion.

It calls `csv_to_db.run_import()` with the staged candidate. Only after import
succeeds does `os.replace()` atomically promote that candidate to
`data/extracted_latest.csv`; the promoted bytes are then compared directly with
the downloaded candidate before Part 1 is marked complete.

`sync_once()` returns a boolean to the orchestrated child process. A standalone
`sync_csv.py` command routes through `extractor_maintenance.py`, so it receives the
same PostgreSQL lock, durable run history, completion gate, and non-zero failure
exit as scheduled/admin synchronization. Therefore a committed import followed by
a failed promotion is retained as an incomplete newest Part 1 and blocks the
orphan report and the retire stage.

### Eligibility rules

`csv_to_db.py` loads the entire CSV with `dtype=str`, UTF-8 BOM handling, and
blank-cell replacement. A row is eligible only when both conditions hold:

- `paper_type` (or legacy `filter_status`) is `replication` or `reproduction`;
- `link_method` is one of:

  - `author_year_match`
  - `llm_abstract`
  - `llm_fulltext`
  - `single_candidate_after_requery`
  - `title_pattern_match`
  - `citation_context_match`
  - `same_author_year_title_overlap`

False positives, `no_original_found`, unresolved, pending, and API-error rows are
reported in summary counts but not imported.

Strict mode validates the complete validation-side subset of the Stage-3 header
before considering rows. It also requires either `paper_type` or its historical name
`filter_status`. Missing identity, evidence, lineage, or provenance columns raise
`InputSchemaError` rather than being converted to empty strings. The
September 2026 extractor-only additions (`pdf_url`, `pdf_name`, `study_status`,
`study_status_reasoning`, `study_status_model`, and `osf_type`) are accepted and
ignored, as are unknown future extra columns. They do not become database fields
or make older valid 52-column exports fail. The
`--allow-legacy-schema` switch deliberately bypasses this header gate for an
intentional archived-snapshot replay; it should not be used for routine syncs.
Use `--dry-run` on a new extractor contract before writing to production.

### Imported records

Each newly accepted row creates:

- one `unvalidated` row with a new UUID `record_id`;
- one `record_metadata` row linked by that UUID; and
- three `validation_queue` rows: `human_1`, `human_2`, and `llm`.

The `llm` queue slot is created for schema symmetry but the current consensus
code stores Gemini's result in `unvalidated.llm_validator`; it does not complete
the `llm` queue row.

The main field mapping is:

| CSV | Database destination |
| --- | --- |
| `pair_id` | `unvalidated.pair_id`, `record_metadata.pair_id` |
| `doi_r` | `unvalidated.doi_r` |
| `study_r` | `unvalidated.study_r` as the within-paper study number(s) |
| `title_r` | `unvalidated.title_r` as the replication/reproduction paper title |
| `year_r`, `url_r`, `ref_r`, `abstract_r` | Corresponding `unvalidated` columns |
| `doi_o` | `unvalidated.doi_o` |
| `study_o` | `unvalidated.study_o` as the original paper's within-paper study number(s) |
| `title_o` | `unvalidated.title_o` as the original paper title |
| `year_o`, `ref_o` | Corresponding `unvalidated` columns |
| `url_o` | preferred for `unvalidated.url_o`; otherwise derived as `https://doi.org/{doi_o}` |
| `oa_work_id_o` or `openalex_id_o` | bare `W...` in `unvalidated.oa_work_id_o` |
| `oa_work_id_r` or `openalex_id_r` | bare `W...` in `unvalidated.oa_work_id_r` |
| `type` | `unvalidated.type` |
| `outcome` | `unvalidated.outcome`; exact `success`/`failure` become `successful`/`failed` |
| `outcome_phrase` | `unvalidated.outcome_quote` |
| `out_quote_source` | `unvalidated.out_quote_source` |
| Reproduction axes and their quote/source fields | Independent `unvalidated` axis/evidence columns |
| Replication OpenAlex work ID | Numeric `record_metadata.work_id` lineage key |
| Import/row `release_id`, when supplied | `record_metadata.release_id` |
| Filter/link/full-text provenance and bibliography fields | `record_metadata` |

Metadata stores filter status/method/evidence/confidence, original-match
type/confidence, DOI verification, link method/evidence/confidence/model,
`screen_categories`, `pdf_source`, `parse_method`, outcome
confidence/reasoning/model, both author strings, replication
journal/OpenAlex/source, BibTeX references, `work_id`, optional `release_id`, and
`original_rank`/`n_originals`.

### DOI-less originals

An original may legitimately have no DOI. In that case the importer keeps
`doi_o` as an empty string, preserves an extractor-provided `url_o` (usually an
OpenAlex URL), and stores a bare OpenAlex ID when available.

Before import, `_flag_ambiguous_doi_o_titles()` groups DOI-less originals by the
replication DOI, study number, and normalized paper title. A blank original
title, or the same normalized `(study_o, title_o)` identity appearing more than
once in one replication group, is appended to `unvalidated.admin_notes` for
manual review. The row is still imported.

### Idempotency and updates

`pair_id` is the normal import identity. `INSERT ... ON CONFLICT (pair_id) DO
NOTHING` remains the final duplicate-insert guard, but an existing row is no
longer ignored: the importer refreshes extractor-owned raw fields and upserts
`record_metadata`. Human summaries, `final_*` decisions, points, and workflow
decisions are not overwritten. For an already validated record, only safe
identity backfills—study numbers and matching-paper OpenAlex IDs—propagate into
`validated`.

If an upstream correction changes `pair_id`, the importer uses the stable
`(work_id, original_rank)` source slot to re-key the existing raw record. It
refuses an ambiguous source-slot match instead of merging records arbitrarily.
A rejected record stays rejected, with two exceptions, both when the re-key ships a
different original: an admin removed its original ("Remove this original", the newest
rejecting entry in `admin_decisions`, with both validators' judgements still proposing
the removal), or an admin withdrew it before validation as the wrong original (the
newest status-changing entry in `admin_decisions`, one whose `status_before` and
`status_after` differ, is `withdrawn` with `detail.scope = 'wrong_original'`; entries
that change no status, such as a dismissed suggestion, are skipped). Either way the record returns to `unvalidated` with clean slots,
its earlier state is archived in `retired_records` (reason `original_replaced`, with a
detail naming which), a note says why it re-opened, and the re-opening is logged as
`reopened_by_import`. A record rejected as not meeting FLoRA inclusion criteria is
about the paper and stays rejected, as does a pair withdrawn as a duplicate or with its
whole article, and a removed or withdrawn original whose re-key only corrected the
replication DOI. A senior's reject or a consensus reject is not logged, so it never
re-opens a record: after a re-open, the logged `reopened_by_import` is the newest
status-changing entry, and the old withdrawal no longer counts.
Blank or duplicate resolved `pair_id` values, missing required OpenAlex lineage,
and DOI-less originals without a stable OpenAlex identity fail validation before
database writes.

The whole non-dry import runs in one transaction: any uncaught error rolls back
inserts, refreshes, re-keys, metadata changes, and queue creation from that run.

### Current extractor contract

Strict imports require the current Stage-3 column set. Missing identity,
provenance, or evidence columns raise `InputSchemaError`; the importer does not
silently substitute blanks. `--allow-legacy-schema` is an explicit exception for
intentional archived-snapshot replay and is used only for the bundled seed during
fresh startup.

| Extractor information | Database destination and update behavior |
| --- | --- |
| `study_r`, `study_o` | Stored as within-paper study identifiers in `unvalidated` and propagated to the matching `validated` row; titles remain in `title_r`/`title_o`. |
| Reproduction axes and axis quote/source evidence | Stored independently in `unvalidated`, queue corrections, final fields, and `validated`; flat outcome is derived from the axes. |
| `pdf_source`, `parse_method` | Stored in `record_metadata`; `llm_fulltext` with blank `pdf_source` produces an import warning. |
| `work_id`, `release_id` lineage | Numeric replication work identity and optional routing release are stored in `record_metadata`; missing resolved work identity is rejected. |
| OpenAlex IDs | Stored on both papers; existing raw rows refresh, while validated IDs backfill only when the DOI identity still matches. |
| `pdf_url`, `pdf_name`, `study_status`, `study_status_reasoning`, `study_status_model`, `osf_type` | Accepted as extractor-only diagnostics and intentionally ignored; unrelated extra columns never break ingestion. |
| Corrected extractor fields for an existing `pair_id` | Raw extraction and metadata refresh in place without replacing validator/admin decisions. |

### Outcome vocabulary enforced by the validation schema

Replication outcomes accepted by `unvalidated.outcome` are:

- `successful`
- `failed`
- `mixed`
- `uninformative`
- `descriptive only`
- `statistically successful but flawed`
- `cannot_be_determined`
- `not_a_replication` at normalization boundaries (not published as a validated
  replication outcome)

Reproductions use the independent axis vocabularies documented below. The four
settled computation values and three settled robustness values produce twelve
valid flat compatibility labels. Historical spellings such as
`computationally successful` and `computation not checked` are normalized during
import/migration. Blank axis cells are stored as SQL `NULL`, never `''`, so
replication rows with no reproduction axes satisfy the database constraints.

## Human validation workflow

### Validator identity and onboarding

Validators sign in with a handle plus the email address on that account. Both
values must match the same row; a first-time pairing inserts a `validators` row.
`POST /api/login` opens a server-side session and sets an `HttpOnly` cookie, and
every later request is identified by that cookie. The browser never sends an
identity of its own.

**Mailbox ownership is not verified.** The email that follows a sign-in is a
notice sent afterwards, so anyone who knows a validator's public handle and
guesses their address can obtain a real session. This is a deliberate trade-off
in favour of frictionless sign-in — see
[Security and current limitations](#security-and-current-limitations).

Accounts created before email sign-in hold a personal code instead. Their owner
exchanges it once through `POST /api/login/claim-code`, which attaches an email,
clears the code, and signs them in.

New validators complete the curated examples in root `onboarding.json` (served by
`GET /api/onboarding`). Returning validators can be shown release notes from
`docs/updates.json` when `last_seen_update` is behind
`CURRENT_UPDATE_VERSION` in `app.py`.

Validator tiers are:

| Tier | Meaning in current code |
| --- | --- |
| 0 | Regular validator |
| 1 | Trusted label; included in admin quality counts |
| 2 | Senior; may fast-reject and can auto-validate an agreed record |

`vote_score` defaults to 10 and is the base for points. Tier changes do not
automatically change `vote_score`.

### Record serving

The browser prefetches up to three pairs through `POST /api/next-pairs`
(a POST because it claims queue rows):

- one started pair, with a five-day lock;
- remaining pairs as buffered claims, with a 45-minute lock;
- at most five pairs can be requested in one call.

The claim update uses `FOR UPDATE SKIP LOCKED` on the queue slot. A validator
cannot receive a record already associated with their `validator_id`, and only
records with a free human slot are candidates.

A record a validator skipped is served to them again only when no other record in the
mode can be given to them, the one skipped longest ago first, and its card says "You
skipped this entry before" (`skipped_before` in the response). This covers that
validator and that record only, not the other originals of its paper. Past skips count,
for every reason except the historical `submission_failed`. Serving reads them from
`validation_skips` (`_OWN_SKIPS_SQL` in `app.py`), because releasing the slot leaves no
other trace. Buffered records were claimed earlier, so up to three can come before a
record that becomes available later. An "inaccessible" skip restricts the record, so it
is not served at all.

Normal mode excludes records with no abstract or outcome
`cannot_be_determined`; a record with no outcome at all but an abstract is in normal
mode. Hard mode contains those records and awards double
backend points. Restricted-access records are removed from both pools until an
administrator assigns them.

Admins can enable priority serving for `failed`, `successful`, or `mixed`
outcomes and optionally a four-digit year range. `priority_share` controls the
probability of selecting the priority subset; the selector falls back to the
other subset and then the whole pool so the rule cannot empty the queue. A subset
whose only records left are ones the validator skipped counts as empty, so priority
never lifts a skipped record above the rest.

### Three review gates

The live UI asks:

1. Is the extracted type correct (`replication`, `reproduction`, or neither)?
2. Is the linked original paper correct (`correct`, wrong paper, or can't tell)?
3. Is the outcome correct (`looks right`, mischaracterised, or can't tell)?

Validators can also suggest an original DOI/title, edit the replication title,
suggest a replication URL or published DOI, edit the abstract, edit/extend the
outcome quote, choose a corrected outcome, and add notes.

“Can't tell” is stored as `incorrect` in the three check columns and preserved as
`was_unsure_original` or `was_unsure_outcome` in `additional_checks`. The consensus
engine reads those flags and sends the record to `need_review`.

### The coded original set (gate 2)

One replication can target several originals, and the extractor codes one row per
`(replication, original)` pair, so gate 2 shows a validator one of them at a time.
A paper replicating a dominant original plus secondary ones may legitimately be
coded against only the dominant one or against all of them, so a single row cannot
distinguish a defensible subset from a wrong match.

Gate 2 therefore lists every original coded for the same `doi_r` and marks the row
being judged; the validator answers for that row alone. Served by `_coded_originals`
(`app.py`) on every pair payload and rendered by `_codedOriginalsBlock`
(`docs/app.js`), which draws nothing when there is only one coded original.

The set carries no validation status or judgement fields — that would anchor the
second validator against the two-human consensus design — and a blank `doi_r` is
never grouped. The DOI match is case-insensitive, with a matching functional index,
because DOI names are case-insensitive by spec and an exact match could split one
paper's set; the pair identity key itself is unchanged. Rejected rows are filtered out in the `WHERE` clause: an
admin-resolved duplicate stays in `unvalidated` as `rejected` carrying the same
original as its survivor, which would otherwise list one original twice. The list
is capped only as a runaway guard, the judged row is pinned so truncation cannot
drop it, and the true set size is reported even when the list is capped.

Reporting an original the extractor *missed* is not yet supported.

For normal-mode abstract quotes, the frontend uses a fuzzy quote-in-abstract gate.
If the effective quote is not found, it adds `quote_not_in_abstract`; consensus
then requires admin review. The check is skipped for declared full-text quotes,
hard mode, assignments, not-a-validation decisions, and missing quote/abstract.

### Replication outcome UI

The replication outcome gate offers **Looks right**, **Right outcome, better
quote**, **Mischaracterised** and **Can't tell**. "Right outcome, better quote"
opens the quote editor and cannot be submitted until the quote's wording changes
(punctuation, case and spacing alone do not count); it is sent as
`outcome_check = "correct"` with the new `corrected_outcome_quote` and
`additional_checks.outcome_quote_disputed = true`. "Looks right" may also carry a
quote edit, for a quote that was fine but could be longer. Clicking any choice
while the quote editor is open keeps the edit and then takes the choice.

"Can't tell" is sent as `outcome_check = "incorrect"` with no `corrected_outcome`
and `was_unsure_outcome`; the record keeps its outcome and consensus routes it to
review. Only the evidence of the submitted type travels with a judgement: a quote
edited before a type change is not sent.

"Mischaracterised" greys out the category the page shows, because choosing it
would not be a correction. Every replication judgement records that shown category
in `additional_checks.shown_outcome`, and the API (`_same_outcome_as_agreement`)
stores `incorrect` plus that same category as agreement with
`outcome_quote_disputed`, so it neither splits consensus against a "Looks right" nor
costs the agreement bonus. It never compares against the record's outcome alone: an
import can change that under an open page, and a genuine "failed → successful" then
looks like "successful → successful".

Saved drafts retain the type and outcome values they were reviewed against. If
those values change before resume, the affected choices must be reviewed again;
text edits are retained. Older drafts without that baseline also require fresh
choices, so a saved correction cannot silently become agreement with a new import.

An assignment shows, and resolves against, the record's effective values
(`_effective_record`): an earlier `final_*` decision in place of the extracted value
it replaced, for the type, outcome, quotes, titles, link, abstract and original DOI.
"Looks right" stores exactly what the screen showed, and "Mischaracterised" can
restore anything else, the extracted value included. The highlighted original in
the coded set uses the same effective original as the assignment's main card.
New assignment summaries preserve these values in `shown_record` for the admin
audit card; older summaries fall back to the extracted record because their full
historical baseline was not saved.

A record with no extracted outcome shows "No outcome extracted" and offers no
agreement; "Can't tell" on it stores `cannot_be_determined`.

`backfill_outcome_agreement.py` converts judgements saved before this rule only
where the judgement saw today's outcome: recorded as its `shown_outcome`, or, with
`--extractor-history`, where every row that could have been the record (under its
`pair_id`, duplicates included, or in its `work_id`/`original_rank` slot under an
earlier `pair_id`) in every version of the extracted file the app could have
imported — flora-extractor on any branch, merges included, and this repository's
`data/extracted*.csv` — up to the judgement's submission gives that outcome.
Anything else is listed for a person to check and converted only with
`--include-unverified` — and then never re-evaluated, by the script or by the
nightly tiebreaker retry (`_retry_tiebreakers` skips any record holding a converted
judgement). It is a dry run unless given `--apply`. Each converted judgement keeps
the answer it replaced (`outcome_agreement_original`), and `--apply` first saves
every judgement it changes, and `--reevaluate` every record it settles, to
`backups/` (git-ignored). Re-evaluation also requires the record to remain a
replication. Its row is locked while eligibility is checked and consensus runs, so
a later type change cannot turn old replication judgements into approval of a
reproduction.

The dashboard counts outcome quote corrections apart from outcome corrections: a
judgement that reworded its outcome quote, whichever button went with it, by the
rule that earns the point. Each judgement records that answer as
`additional_checks.outcome_quote_reworded` when it is submitted, against the quote
its screen showed; older ones are compared with the record's extracted quote. The
Corrections row shows judgements (Type, Original, Outcome, Outcome quote, Title;
"does not meet FLoRA inclusion criteria" counts under Type alone), and "Extracted vs Final" adds validated
articles whose final quote was reworded, leaving type changes to Type.

### The other type vs out of FLoRA

Both replications and reproductions belong in FLoRA; a record is rejected
(`not_validation`) when it does not meet FLoRA inclusion criteria, which a paper
can fail even when it calls itself a replication. Every screen names that case
the same way, "does not meet FLoRA inclusion criteria" (shortened to "does not
meet inclusion criteria" on the validator's buttons and "Does not meet criteria"
in the dashboard matrices), never "not a replication" or "neither type". The
admin entry panel's "Other decisions" offers two separate actions: "↻ Is a
reproduction" (or "↻ Is a replication") switches the Type field, opens that
type's fields and puts the cursor where they need input, to be saved with "Mark
as Resolved"; "✗ Reject — does not meet FLoRA inclusion criteria" asks for
confirmation and rejects. A record already rejected shows the same "↻ Is a
reproduction", which opens its edit panel as a reproduction. The senior
fast-reject reads "Reject — does not meet FLoRA inclusion criteria". The stored
values keep their names (`not_validation`, the outcome `not_a_replication`, the
withdraw scope `not_replication`); only what people read changed.

### Auto-validation, self-approval and the decision log

Two agreeing validators skip admin review (`consensus_engine.auto_validation_rule`)
when the AI sanity check agrees too and either:

- **trusted**: one of them is ⭐ Trusted or ★★ Senior, or
- **experienced**: both have had more than 19 entries approved by an admin and
  fewer than 3 judgements flagged, ever.

Only a plain agreement qualifies: never "Can't tell", a quote not found in the
abstract, a senior reject, "neither type", a tiebreaker, or a disputed original
(consensus keeps part of the wrong one), and never a duplicate of an entry already
validated (an admin merges those). "Approved" counts admin approvals only (`APPROVED_BY_ADMIN_SQL`, also
the validators table and the approval card), so the rules never feed themselves.
It counts an approved entry even where the validator's judgement on it was flagged;
the rule counts flags on their own. Validator Stats also shows **Approved unflagged**
(`APPROVED_UNFLAGGED_BY_ADMIN_SQL`, built from the same fragment): the approved
entries where none of that validator's judgements is flagged. Twenty of those is the
bar for inviting someone as a FLoRA contributor (the **Ready to invite** preset);
the rules above do not use it.
This replaces the Senior shortcut, which ignored the AI check. A look-back over
every past agreement found the admin review changed no type, outcome or original
study on any entry these rules would have let through.

An auto-validated entry records its rule (`auto_validated_rule`,
`auto_validated_at`). The admin list shows it as "Auto-validated" under its own
filter, the dashboard counts it, and its panel says so and offers "Send back for
review", which takes it out of the validated table until an admin decides it; its
Source Records row is then marked deleted (see below). Entries validated without
an admin before these rules have no rule recorded and are labelled as such.
`auto_validate_waiting.py` applies the rules once to entries that were already
waiting for approval, using the sanity check each already had and publishing what
an admin approval would (`consensus_engine.approval_values`); it is a dry run
unless given `--apply`, and saves the entries to `backups/` first. Admin approval
now also refuses to publish a duplicate of an entry already validated (409):
resolving it offers the merge. That holds for two approvals at the same moment too:
the insert itself refuses, so one of them gets the 409.

An admin who validated an entry may decide it (approve, resolve, reject) only when
the other validator agreed with them; the server refuses otherwise, and the panel
says why. That needs each admin account linked to the person's validator account
(`admins.validator_id`), which trusted admins set in the Admins tab (a matching
email or handle is suggested). Nobody sets the link on their own account; another
trusted admin does. The two judgements must come from two different people who
agree — except a senior reject, which fills both slots with the senior's own
reject by design: that senior may carry it through. "Hide entries I validated"
leaves those out of the list.

Every admin decision is logged in `admin_decisions` — who, when, the status before
and after, each published value it changed (a `final_*` decision, else the
extracted value it stands in for), and in `detail` what the decision was beyond its
action (a withdrawal's scope and reason) — and listed on the entry's panel.

### Source Records rows of records no longer validated

`sync_validated.py` copies every validated record into Source Records (source
`validated`, `VAL-` ids), which feeds the FLoRA build. When a record leaves the
validated set — sent back, rejected, merged — its row is never removed: it is
marked deleted (`deleted_at`, `deleted_reason`) at the commit that took it out
(trigger `retire_validated_source_row`), and keeps its row and display id. Every
admin edit writes a new validated row, so the sync also marks the row it replaced
deleted, naming the new one. A deleted row no longer feeds FLoRA
(`transform_sources.load`), is left out of enrichment and duplicate detection,
cannot be edited, and is listed in the grid only under "Deleted".

### Reproduction outcome UI

When the effective type is `reproduction`, the frontend replaces the single
replication outcome gate with two independently reviewed axes:

| Axis | Canonical choices | Uncertainty choice |
| --- | --- | --- |
| Computation | `computationally reproducible`, `computational issues`, `technical failure`, `not checked` | `cannot_be_determined` (displayed as **Can't tell**) |
| Robustness | `robust`, `robustness challenges`, `not checked` | `cannot_be_determined` (displayed as **Can't tell**) |

Each axis has its own **Looks right / Mischaracterised / Can't tell** decision and
its own quote and quote-source fields. The browser sends
`corrected_outcome_computation`, `corrected_computational_quote`,
`corrected_computational_source`, `corrected_outcome_robustness`,
`corrected_robustness_quote`, and `corrected_robustness_source`.

`JudgeRequest`, `validation_queue`, `unvalidated`, and `validated` all carry those
independent fields. `extractor_vocab.py` validates the vocabularies and derives the
flat compatibility outcome only after both axes are resolved. The twelve settled
4x3 combinations remain valid; an incomplete or uncertain pair derives
`cannot_be_determined`. Legacy joined outcomes are translated at import/migration
boundaries rather than treated as the authoritative judgement. Changing a record
between replication and reproduction clears fields that do not belong to the new
type, preventing a joined reproduction result or stale axes from leaking across.

### Points

The live backend calculates a normal submission as:

```text
validator.vote_score
+ 2 when original_check == "correct"
+ 2 when outcome_check == "correct"
+ 1 when nonblank validator_notes are supplied
+ 1 when an outcome quote of the submitted type (the replication quote, or either
    reproduction axis quote) is reworded from the extracted one shown
    (letters and digits compared; punctuation, case and spacing do not count)
```

Hard-pool submissions multiply that total by two. Assigned restricted records
also multiply the normal total by two. Senior fast-reject awards only the base
`vote_score`. Skipping and reporting inaccessible content award no points. A normal
skip records a controlled reason and optional comment in `validation_skips`; comments
are required for eligibility, data-quality, and "other" reasons. The queue release,
history insert, and `skipped_count` increment commit atomically. The record then goes
to the end of that validator's queue (see [Record serving](#record-serving)).
The endpoint locks the `unvalidated` row before clearing a queue slot, so two
simultaneous skips cannot leave `validation_status` stuck in progress.

Some frontend labels and static-demo scoring constants do not match the live
backend. In particular, the note UI says `+3 pts`, but `_points_for()` adds one.
The backend response and database totals are authoritative in online mode.

### Durable background submission recovery

Normal-mode buffered judgements are saved optimistically in the background. The
complete payload remains in `localStorage` until the server confirms either a
successful judgement or an authorised recovery outcome. Every queued payload has
a browser-generated UUID `submission_id`; persisted payloads from an older
frontend receive one before their next retry.

```text
queued judgement + submission_id
        |
        v
POST /api/judge
        |
        +-- commit succeeds ----------------------> remove local pending copy
        |
        +-- server observes pre-commit failure
                |
                v
        verify unfinished slot ownership
                |
                v
        store SHA-256(stamp) + scoped audit row
                |
                v
        browser retries, then consumes raw stamp at
        POST /api/submission-failures/release
```

The server creates or rotates a stamp only when all of these conditions hold:

1. `/api/judge` actually reached the application and failed before commit;
2. that failure was a **server-side** one — an unhandled exception, or a
   deliberate 5xx. A 4xx is a decision about the request, not a failed save, so
   it is returned unchanged with no stamp;
3. the request contains a valid `submission_id`; and
4. the requested validator still owns an unfinished human queue slot for that
   record.

Condition 2 matters because the browser treats every 4xx as terminal and spends
whatever stamp it is handed. Without it, an ordinary correctable error such as
`type_check must be 'correct' or 'incorrect'` would authorise the browser to
discard the validator's completed judgement and reassign the record. Slot-gone
answers (409 "already submitted", 400 "Already judged this record") need no
stamp either: the server has already released the slot, and the browser closes
the pending item from the response itself.

The random raw stamp is returned only in structured error detail with code
`judgement_save_failed`. PostgreSQL stores only its SHA-256 digest. The default
lifetime is 30 minutes and can be changed with
`SUBMISSION_FAILURE_STAMP_TTL_MINUTES`.

The release endpoint accepts only the stamp—never a client-supplied `coder_id`,
`record_id`, or `queue_id`. It locks in the same order used by judgement and Skip
transactions (`unvalidated` record, queue slot, failure audit row), re-checks the
stamp and exact binding, and conditionally clears only that unfinished slot.

| Recovery state | Meaning |
| --- | --- |
| `save_failed` | The server rolled back the judgement and the current stamp may still be consumed before expiry. |
| `saved_after_retry` | The browser resent the queued judgement with the same `submission_id` and it committed, so the capability was never needed. Closed by `/api/judge` itself, in the same transaction as the judgement. |
| `released` | The one-time stamp released its exact unfinished slot. |
| `slot_closed` | The slot had already been submitted, released, or changed; the stamp was consumed without clearing anything. |
| `expired` | The stamp lifetime elapsed. A later server-confirmed failure must issue a fresh stamp before release. |

The endpoint is idempotent after consumption: replaying the same stamp reports its
final state but cannot act again. The two-minute stale-slot reaper materialises
elapsed `save_failed` rows as `expired` for accurate admin history.

A retry that succeeds closes its own row. Nothing else can know it did: the
browser simply drops the queued item and never tells the server. Without that
step the row stayed `save_failed` until the reaper marked it `expired` — an
audit trail claiming the validator lost work they had in fact saved, and
indistinguishable from the case where they really did. Historical rows that
already aged into `expired` cannot be reclassified, because the distinction was
never recorded; the fix applies from here on.

Network failures, gateway failures that do not return a stamp, client errors
raised inside the handler, and FastAPI request validation failures outside the
`/api/judge` handler cannot authorise a release. The browser keeps the entire
pending judgement in those cases. It also retains the payload if stamp
consumption fails, expires, or returns an unknown state.

A submission the server rejected is shown in the Background saves list as
"rejected by server; kept" rather than "save failed; release pending" — no
release is coming, and the work is still there.

A parked first item does not block later submissions: the processor skips
blocked entries and continues through the remaining queue. The header's
pending-save button opens a recovery dialog at any time. Each blocked judgement
offers **Retry** (which clears an expired failure capability), **Export JSON**
(a local backup that does not submit or remove it), and explicitly confirmed
**Discard**. Until a server-confirmed outcome or deliberate discard occurs, the
complete payload remains in `localStorage` across reloads.

A queued judgement belongs to the validator who wrote it, not to the browser it
was written in. Each one records its author, and it is only ever sent, listed or
acted on while that person is signed in. Signing out deliberately leaves the
queue intact — the work is theirs and it resumes when they return — but the next
person to use that machine can neither see it nor flush it. This matters because
the server now takes identity from the session cookie rather than from a
`coder_id` in the payload: without the ownership check, a judgement left behind
by one sign-in would be submitted as whoever signed in next.

Automatic recovery is deliberately separate from voluntary Skip behavior:

- it writes `submission_failure_releases`, not `validation_skips`;
- it does not increment `validators.skipped_count` or affect Skipped-panel
  escalation thresholds;
- admin record detail shows it in a separate collapsed **Automatic save recovery**
  ledger; and
- `/api/skip` rejects `submission_failed`. That value remains in the SQL constraint
  only so historical audit rows continue to load.

This capability closes the misleading internal-reason path. Validator routes no
longer trust a client-supplied `coder_id` — identity comes from the session
cookie — but sign-in itself still does not prove mailbox ownership, so read
[Security and current limitations](#security-and-current-limitations) before
deploying publicly.

### Restricted access and assignments

In hard mode a validator can report that the article is inaccessible. The backend:

1. sets `unvalidated.restricted_access` and reporter metadata;
2. releases that validator's unfinished human slot; and
3. removes the record from ordinary serving.

An admin can assign or reassign the record through `assignments`. The assignee
submits one judgement through `/api/assignment-judge`; that judgement directly
sets `consensus_reached` (or `rejected` for `not_validation`), closes the
assignment, clears restricted access, and awards double points. It still awaits
admin approval when accepted.

### History, messages, and static mode

“My Judgements” returns at most the latest 100 completed queue rows and can open
a detail view with raw extraction, final validated values, flags, and a linked
message thread. List rows include extracted and corrected reproduction axes. The
detail response also includes each axis's extracted/corrected/final quote and
source evidence. DOI-less originals render their stored/OpenAlex URL instead of a
dash when no registered DOI exists.

Admins can send individual or broadcast messages. Flagging a judgement with a
reason creates a linked outbound message. Validators can reply once to an
outbound/root message; administrators can continue the thread.

If the initial leaderboard probe fails, the browser switches to static mode. It
loads `docs/pairs.json`, `docs/hard_pairs.json`, and `docs/onboarding.json`, then
stores users/judgements in localStorage. Static mode is a demonstration, not an
offline replica of PostgreSQL behavior: its routes, points, identity, and workflow
are simpler, and it has no real admin/consensus/export path.

## Consensus and Gemini validation

`evaluate_consensus(cur, record_id)` runs after every ordinary human submission.
It returns without action until both human slots are complete.

Before ordinary agreement logic, it checks three hard stops:

1. a `senior_reject` marker makes rejection authoritative;
2. either validator's “can't tell” flag sends the record to `need_review`;
3. either validator's quote gate flag sends the record to `need_review`.

Corrections are compared exactly for DOI/title/outcome/type/replication title/URL,
except:

- published replication DOIs are normalized before comparison; and
- corrected abstracts are compared after lowercasing and removing non-alphanumerics.

The implemented decision tree is:

| Human result | Gemini | Stored result |
| --- | --- | --- |
| Checks and corrections agree; both say `not_validation` | Sanity check confirms the same human checks | `rejected` |
| Same rejection, but Gemini errors/disagrees/is uncertain | Sanity check | `need_review` |
| Checks and corrections agree on a valid record; at least one submitted validator is senior | Sanity check is recorded but does not overrule humans | `validated` and inserted into `validated` |
| Same agreement without a senior | Sanity check is recorded but does not overrule humans | `consensus_reached`, awaiting admin approval |
| Checks agree but corrections differ | Not called | `need_review` |
| Checks differ; Gemini uniquely matches one non-rejecting human | Tiebreak | `consensus_reached` with that human as winner |
| Checks differ; Gemini supports a `not_validation` human | Tiebreak | `need_review` for an admin decision |
| Gemini errors, is uncertain on a disputed field, matches both/neither, or produces a three-way split | Tiebreak | `need_review`, with `is_tiebreaker` when applicable |

Final values use the winning human's corrections and raw extraction as fallback.
When either human edited an abstract or quote, the longest submitted text is
selected. The quote source is `abstract` when normalized quote text occurs inside
the final abstract, otherwise `full_text`; an existing source is kept when no new
quote was suggested.

### Gemini implementation

`llm_validator.py` currently uses `gemini-3.1-flash-lite` and structured JSON
output. Every check can be `correct`, `incorrect`, or `uncertain`. Unknown/missing
check strings become `uncertain`, never `correct`.

The model receives only the abstract and extracted metadata; the prompt tells it
not to use external knowledge. Replication and reproduction outcome vocabularies
are selected separately. Corrected outcomes are constrained by the prompt,
Gemini response schema, and server-side coercion. A small synonym map handles
common replication-label near misses; an unknown suggestion is dropped and the
outcome check becomes uncertain.

Each Gemini attempt times out after 30 seconds (`llm_validator._GEMINI_TIMEOUT_MS`), because
`/api/judge` holds the record's row lock through the call. Gemini calls retry once. Persistent failures return an error object instead of
raising through the submission transaction. The nightly retry job revisits only
open records whose stored Gemini object contains `error`: it re-runs consensus on a
`need_review` tiebreaker, and on any other `need_review` or `consensus_reached`
record it only saves the new answer. Genuine three-way disagreements are not
repeatedly called. Neither retry holds the record's row lock across the call: the write
happens under the lock only if the record is unchanged, so an admin decision made during
the call stands.

## Administrator workflow

The admin interface is one screen with tabs for validation entries, Source
Records, validator statistics, admin accounts/site banner, dashboard metrics,
priority serving, the extractor pipeline, restricted-access assignments, and
messaging.

### Login and admin accounts

On an empty `admins` table, startup creates:

- handle: `admin`
- password: `ADMIN_PASSWORD`, or the unsafe fallback
- trusted: true

### Sessions

A successful sign-in mints a random token, stores only its SHA-256 digest in
`sessions`, and returns it in an `HttpOnly; Secure; SameSite=Lax` cookie. Page
scripts cannot read it, and it never appears in a URL or a request body.

Every private endpoint takes a `current_validator` or `current_admin`
dependency, so identity comes from that cookie. `coder_id` is no longer accepted
anywhere — not in a body, not in a query string, and not as a field on any
request model. A caller asking for another validator's id simply gets their own
data, or a 401 if they have no session.

Expiry and revocation are columns evaluated by the database at the moment of
use, which is what makes logout, password changes, and admin deletion take
effect immediately.

### Coming back without signing in again

Both sign-in forms offer **"Stay signed in on this device"**. It lengthens the
session; it does not store a credential:

| | Session lasts |
| --- | --- |
| Ticked | 30 days |
| Unticked | 12 hours |

**No password is ever written to the browser, for either role.** That is not an
omission to be fixed later — it cannot be done safely. `localStorage` is
readable by any script on the page, and encrypting it needs a key that same
script can read, so the encryption protects nothing. The session cookie is the
correct mechanism and already does the job better: it is `HttpOnly`, so page
scripts cannot read it at all, and the server can revoke it at any moment.

What *is* remembered is the identifier, so returning users find the form filled:
the handle for administrators, the handle and email for validators.

That validator prefill deserves care. Because sign-in needs only those two
values, a filled form on a shared machine is a working credential. Two things
follow:

- The login screen shows **"Not you? Clear this device"** whenever it has
  prefilled anything.
- Signing out deliberately clears the remembered email, keeping only the handle.
  A session that merely expired keeps both, because nobody chose to leave.

Leaving the box unticked is the right choice on a shared or public machine: the
session then dies in 12 hours whatever else happens. **The choice is remembered
per device**, so unticking it is not silently undone on the next visit, and
"Not you? Clear this device" resets it to the safe option rather than leaving a
30-day session armed for whoever sits down next.

### Inactivity auto-logout

After 30 minutes without input (warned at 25, counted in wall-clock time so a
sleeping laptop or a throttled background tab cannot extend it) the browser
signs the session out and returns to the login screen. All open tabs follow.

This **revokes the session on the server**, exactly as pressing Log out does; it
is not a local screen change. The distinction matters because the session is an
`HttpOnly` cookie rather than a value in `localStorage`: clearing local state
alone would leave the cookie live, and the reload would resolve it through
`GET /api/me` and sign the same person straight back in. Only the tab's own
session ends — the same account stays signed in on other devices.

| Endpoint | Purpose |
| --- | --- |
| `POST /api/login` | Handle + account email; opens a validator session immediately |
| `POST /api/admin/login` | Password sign-in, opens an administrator session |
| `GET /api/me` | Who the cookie belongs to |
| `POST /api/logout` | Revoke this session |

Accounts created before email sign-in have a personal code and no address.
`POST /api/login/claim-code` lets that owner present the code once, choose an
email, and be signed in; the code is cleared in the same statement so the weaker
credential does not survive as a second way in. Only an account with no email
can be claimed, so a guessed code cannot repoint somebody else's account at a new
mailbox. Every failure returns one generic message, and attempts are throttled.

That last guard is a check-then-act on one row, so the row is locked with
`SELECT ... FOR UPDATE` and the write is conditional on `email IS NULL`. Without
both, two people presenting the same code concurrently each received a session
and whichever transaction committed last decided which mailbox owned the
account.

`POST /api/login` is subject to the same class of race when two first-time
sign-ins collide on a handle or an email. The insert catches the unique
violation and answers `409 — please try again` rather than a 500, and the login
button is disabled while a request is open so a double-click cannot cause it.

Validator sign-in does **not** require reading the mailbox: handle plus the
address on the account is enough, and `_notify_sign_in()` then emails the owner
that a sign-in happened. Because the session already exists by then, that email
reports rather than prevents. Both values must match the same account, and
attempts are throttled, but neither stops someone who knows both.

Cross-site protection is middleware, not a per-route decision: any
state-changing request whose `Sec-Fetch-Site` is `cross-site`, or whose `Origin`
is not `APP_BASE_URL` or one of `ALLOWED_ORIGINS`, is refused with 403.
`/api/next-pairs` became a POST because it claims queue rows. API responses
carry `Cache-Control: no-store`.

Sign-in attempts are throttled per identifier and per client address: 8 failures
in 15 minutes and further attempts get 429 until the window passes.

Every branch that tells a caller something about an account they do not own
counts against that throttle — including "that handle is already taken" and
"this account was created with a personal code". The second matters most: it
names exactly the accounts that still hold a personal code, which is the list
worth guessing against `/api/login/claim-code`. Unrecorded, either could be
probed without limit.

#### Which address the server believes

Both halves of that throttle have to be real, and the address half is the one an
attacker gets a say in. A caller trying one password against many different
handles never accumulates against the identifier clause, so the address clause
is the only thing counting — and an address the caller chooses counts against
nothing.

`X-Forwarded-For` grows left to right: every proxy **appends** the address it
actually saw. With one proxy in front of the app an honest request arrives as
`<client>`, while a caller who sets the header themselves arrives as
`<anything they like>, <client>`. The leftmost entry is therefore theirs to
invent, and a fresh one per request defeats any per-address limit.

So the server reads the entry `TRUSTED_PROXY_HOPS` places from the **right** —
the one its own proxy wrote — and ignores everything to the left of it. Honest
callers see no difference: behind a single proxy the two readings are the same
address. Set `TRUSTED_PROXY_HOPS=0` when nothing proxies the app and the header
is ignored outright; a chain shorter than the configured hop count is not
trusted either, and falls back to the peer address. Misconfiguring it too high
resolves addresses to a proxy, which over-throttles rather than under-throttles.

The same address is what `security_events` records, so an audit trail cannot be
signed with an address of the caller's choosing. Entries that are not valid IP
addresses are discarded rather than stored.

This bounds abuse per address; it does not make an address an identity. Several
validators behind one institutional NAT share a count, which is why the
identifier clause exists alongside it.

### Administrator sign-in

Administrators sign in through their own form, reached by triple-clicking the
panel on the left of the login screen or by opening `/?admin=1`. It prefills the
remembered handle and focuses the password field; the password itself is never
stored. It is out of the
way for tidiness, **not** as a security measure: `/api/admin/login` is a public
endpoint, and the password, throttling and session are what protect it.

That form replaced a heuristic which treated any value in the login screen's
Email field with no `@` in it as an admin password. A password that did contain
one — as strong passwords often do — was posted to the *validator* endpoint
instead, where it was stored in `validators.email` in plaintext and opened a
validator session under the admin's handle. The Email field is now only ever an
email address.

### Security event audit trail

Privileged actions are appended to `security_events`: admin sign-in, failed
sign-in, sign-out, invitations, password changes, admin deletion, trust changes,
validator tier changes, code claims, assignments, and maintenance runs. Each row
records the action, the actor **as the server resolved them**, the target, the
client address, and a JSON detail blob.

Events are written on the same cursor as the action they describe, so an action
that rolls back takes its event with it. A failed audit write is logged loudly
but never fails the action itself. Every field is length-bounded inside
`security_events.record()` rather than at each call site: some of what lands
here is attacker-supplied — the handle on a failed sign-in, for one — and an
audit table nobody reads until it matters is a tempting place to dump data.
Credential fields are separately bounded on the request models, so an
unauthenticated caller cannot make the server hash a megabyte with Argon2. Rows are kept for 365 days — far longer than
`login_attempts`, which exists to throttle rather than to explain — and pruned by
the hourly housekeeping job.

`GET /api/admin/security-events` reads the trail (filters: `action`, `days`,
`limit`). It is read-only: nothing in the application updates or deletes an
event except the retention prune, so an admin cannot tidy away their own trail.

### Administrator invitations

A trusted administrator creates an account with a handle and an email address —
never a password. The row is written with `password_hash` NULL, which cannot be
authenticated against, and a single-use link is emailed. The recipient opens it,
chooses their own password, and the link is spent. Nobody else ever sees that
password, including the person who sent the invitation.

Only the SHA-256 digest of the link token is stored in `auth_links`, the same
discipline used for submission-failure stamps: a database dump yields no working
link. Issuing a new link revokes any outstanding one for that account and
purpose, so a superseded email cannot still be redeemed. Invitations last 48
hours; recovery links last 2.

If `RESEND_API_KEY` is unset or delivery fails, the link is returned **once** to
the trusted administrator who triggered it, so an invitee is never stranded by a
mail outage. `python admin_password.py --handle NAME --invite` prints one from
the command line for the same reason.

From the Admins tab, a trusted administrator can send another administrator a
reset link (or a fresh invitation, if that account has no password yet). It goes
only to the address on file; a different `email` in the request is refused, so
nobody can redirect someone else's recovery to their own inbox. An account with
no address on file needs one in the request. That address goes on the link but
is written to `admins.email` only when the link is redeemed, which is the first
proof it reaches its owner, and only if no other admin holds it by then. Nobody
can send a link for their own account, and the reset email names the sender.

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `POST /api/admin/admins` | trusted admin | Create an account and email its invitation |
| `POST /api/admin/invite/resend` | trusted admin | Send another admin a reset link (or a fresh invitation if they have no password yet), replacing the outstanding one |
| `GET /api/admin/auth-link/{token}` | public | Name the account a live link belongs to |
| `POST /api/admin/auth-link/redeem` | public | Spend a link to set the password |

`POST /api/admin/login` verifies the submitted password against an Argon2id hash
and opens an administrator session, returned as the same `HttpOnly` cookie
validators get but with a 12-hour lifetime. Protected routes take a
`current_admin` dependency; the old `X-Admin-Token` header and the derived
bearer token it carried are gone. Trusted admins can create/delete admins and
toggle trust. An admin cannot delete their own account, change their own trust,
or delete the last admin. Deleting an admin or changing a password revokes that
account's sessions immediately.

### Validation entry states

`unvalidated.validation_status` can be:

| Status | Meaning |
| --- | --- |
| `unvalidated` | No active/completed human work |
| `validation_inprogress` | At least one queue slot is claimed or complete |
| `consensus_reached` | Automated consensus succeeded; ordinary records await admin approval |
| `need_review` | Uncertainty, conflicting corrections, quote flag, LLM ambiguity/error, or manual flag |
| `validated` | Accepted into the authoritative `validated` table |
| `rejected` | Confirmed not to belong in FLoRA |

The entries table supports filters for pending approval, review, repeated skips,
saved admin comments, validated, and excluded records, plus DOI/title search,
safe whitelisted sorting, agreement percentages, LLM-dissent markers,
validator/tier counts, skip counts, and pagination. The **Skipped** filter includes
a record after more than five distinct validators have skipped it for any reason,
or after at least two distinct validators have reported `eligibility_unclear` or
`data_quality`. Repeated skips by one validator remain auditable but cannot meet a
threshold by themselves.

The table is built to fit a laptop screen without scrolling sideways; on narrower
screens its frame scrolls. **Skips** shows only the number of distinct
validators, with skip events and issue reports in its tooltip. Validators show as 1
and 2, with handles in tooltips, and the LLM has no badge because it runs on every
entry. Long outcomes are cut, with the full text on hover. **Study** puts the title
and study label on one line, any flags on the next so a long title cannot hide them,
and an added original's `↳` line below. **Approved by** appears only on the
**Validated** filter.

In the **Pending Approval** filter the rows open in place. An open row shows what
approving would publish, what each validator and the LLM said, the paper's other
coded originals, suggested originals and the admin note, with any warnings at the
top. An admin can approve, flag for review or save the note there; the row then
leaves the list and the next one opens. Everything else stays in the full review,
which is also where a rejection is made. The other filters have no Approve button:
the **Pending approval** status pill goes to that entry's row there and opens it.

Each original of a paper keeps its own copy of the paper's link and abstract, and
both reach FLoRA. When originals that are `consensus_reached` or `validated` differ
on either, the open row and the full review warn that they would publish the paper
two ways. It is a warning, never a block. Links ignore case, scheme, `www.`/`dx.` and
a trailing slash. Abstracts ignore markup, case, punctuation and a leading label, and
count as one abstract when at least 75% of their words match, so a small edit to one
does not show.

The detail view includes raw/final values, independent reproduction axes and
their evidence, human/LLM summaries, queue rows, validator history counts, flags,
notes, quote-source controls, and correction fields. **Skip history** is collapsed
by default and lists every event's time, validator, controlled reason, and
comment. The independent **Automatic save recovery** ledger is also collapsed by
default and is not counted as skip activity.

### Approve, review, reject, and resolve

- **Approve** accepts only `consensus_reached`, marks the row `validated`, and
  inserts the effective final values into `validated`. An entry that matches
  another validated record is refused with an HTTP 409 that points to Mark as
  Resolved; it never overwrites that record. Just before sending it, the browser
  re-reads the entry and stops if what the panel shows has changed or the entry was
  decided; the server does not compare values, so a change in the last moment can
  still pass. Any warning on the entry needs a second press, and an admin the
  self-approval rule stops can neither approve nor flag from the panel.
- **Flag for review** moves a pending approval back to `need_review` and can save
  an admin note.
- **Resolve** can correct type, both paper identities/titles/links, abstract,
  outcome/quote/source, published DOI, and alternative identifiers. A final type
  of `not_validation` rejects and deletes any `validated` row for that record.
- **Quote source** in the resolve form is a suggestion, not a choice to make. With
  a quote and no stored source, the field selects what `quote_source_for` would
  pick, marks it "(suggested)" with a one-line reason, and follows edits to the
  quote and abstract until the admin picks a source. An untouched suggestion sends
  nothing, so the server detects the source and records no name. A stored source
  always stays selected; when a stored `abstract` or `full_text` contradicts the
  text, a hint offers a one-click change. `out_quote_source_by` names an admin only
  when the submitted source differs from the stored one; the stored value sent back
  keeps the name it had, or none. The added-originals form works the same way, and
  the manual record form shows the suggestion as a placeholder. The reproduction
  axis sources on the resolve form get no suggestion, because resolve does not
  detect them.
- **Senior fast-reject** is a validator action, but the admin view exposes the
  resulting rejection and allows an override through resolve.

The authoritative identity key is
`(doi_r, study_r, title_r, original_key, study_o, title_o)`, where
`original_key` is the original DOI or, for a DOI-less original, its OpenAlex work
ID. This keeps study numbers separate from titles and prevents all blank original
DOIs from collapsing onto one identity.

Admin **Resolve** never silently overwrites a different validated record. A
colliding identity first returns a structured HTTP 409 and saves nothing. The
browser compares this record (A, the duplicate) with the existing validated record
(B, the authoritative survivor), says what a merge does, and requires a second,
explicit confirmation. A confirmed merge keeps B unchanged in `validated`, marks
A rejected, preserves A's raw extraction, metadata, and judgements, keeps the
form's corrections and note on A alone, and writes an auditable
`validated_record_merges` link with the administrator and resolution snapshot. A
merge cannot be undone. Replaying the same confirmed merge is idempotent; naming a
different or stale survivor is rejected. Afterwards A's review says it was merged and
offers no resolve actions, only a link to B; admin notes can still be saved.

### Extractor pipeline operations

The **Extractor Pipeline** tab explains what the nightly run does, in three steps:

1. download and compare: CSV download at the extractor's latest commit, the byte
   checks, and counts of the pairs added and dropped since the last import (a
   dropped pair is only counted, never deleted, and never stops the run);
2. import and report: database import, promotion, and a read-only summary of the
   records the CSV no longer lists; and
3. retire withdrawn records: the pairs flora-extractor names in
   `data/retired_pairs.csv` are removed when nobody has worked on them, after a
   copy is saved in `retired_records`; touched records are only flagged.

**Run full sync** starts the same run now (all three steps); it is the tab's only
run button. A single stage can still be run from the command line for
troubleshooting (`python extractor_maintenance.py --stage sync` or `--stage find`),
and `EXTRACTOR_AUTO_RETIRE=0` makes the full run import without retiring. Nothing deletes records by their absence from the CSV: the
retire stage is the only route, and `EXTRACTOR_AUTO_RETIRE=0` turns it off. Only
one maintenance run can be queued or running across all workers/pods.

Each run is a card: its status in words, a one-line summary, the counts (pairs in
the CSV, new, no longer listed, retired, flagged), a timeline of the steps with
their durations, and plain-language notes for anything that went wrong. **View
log** loads the complete log, grouped by step (failed steps open), with import
progress lines and long retire plans folded, and Copy / Download / Plain text.
The tab shows the latest seven days (up to 90 through the API). There is no
attention badge on the tab.

Manual requests persist their `queued` row before returning HTTP 202. They are
then claimed by the database-backed dispatcher rather than a process-local
background callback, so a web response or pod shutdown cannot silently discard
the job.

### Admin metrics and communication

The dashboard reports pipeline statuses, validated outcomes, correction counts,
human agreement, extractor-to-final changes, validator activity, tiebreakers, and
admin overrides. Validator statistics include timing only for submissions between
10 seconds and 90 minutes after display.

Admins can flag/unflag an individual queue judgement. Supplying a flag reason
creates a linked validator message. Messaging supports per-validator messages,
broadcasts, threads, read state, and inbox badges. The Messages tab shows each
validator's email address. A public site banner is stored as a single row and
returned without admin authentication at `/api/banner`.

A validator is emailed about a single message, an admin reply, and a flag with a
reason, but not about a broadcast. The email goes out after the message is saved,
says only that one is waiting, and never contains its text. The response reports
it as `email_notice`: `sent`, `no_email` (none on file), `off` (no
`RESEND_API_KEY`), or `failed`. The message is saved in every case. While the app
is open, the validator's browser polls `/api/messages/unread` every 30 seconds and
fetches the messages only when a new one has arrived.

## Observatory disagreements (adjudication)

fred-data PR #143 lists 159 rows where FLoRA's pipeline and the Metascience
Observatory give different answers about the same replication. The `adjudication/`
package settles them inside the app. It is an isolated feature: its tables live in
their own PostgreSQL schema, `adjudication` (records, judgements, final), applied by
`adjudication/bootstrap.py` and never by `db_schema.sql`; nothing there references a
main table; and `ADJUDICATION_ENABLED` switches it on. A setup that fails leaves the
feature off, is retried in the background once a minute, and never stops the app;
its error text is shown to admins only.

1. **Import** (admin, Disagreements tab, or `python -m adjudication.importer
   [--apply]`): the CSV is read at a fixed commit; OpenAlex and Europe PMC add the
   replication's abstract and the originals' titles. A cell with a note after its
   DOI ("10.1017/… (case conflict 1)") is reduced to the DOI; the full cell stays
   in the row's raw copy and keeps such rows apart. The import waits for judging's
   lock, so a judged row is never changed, and nothing is deleted.
2. **Judging** (Trusted and Senior validators): a bar at the top of their work
   area ("⚖ 12 Observatory disagreements left for you to judge") opens the judging
   window; it is not a header button, because the header has no room left. The
   window shows the replication,
   then FLoRA's answer (with its outcome quote and why it linked that original) and
   the Observatory's, labelled by source. The validator says which original is
   right (FLoRA's, the Observatory's, both, neither with a suggested DOI, or can't
   tell; a side without an original reads "We couldn't find the original. Suggest
   one") and what the outcome is, in FLoRA's vocabulary. Each row gets two
   judgements from two different validators, who never see each other's answers.
   Opening a row claims one of its two places for 60 minutes; claims and
   submissions are serialised by one advisory lock. A submission earns normal
   points: the validator's `vote_score`, +2 for a decided original, +2 for a
   decided outcome, +1 for a note. The second submission moves the row to
   "awaiting approval". A skip is never served to that validator again.
3. **Approval** (any admin): the Review list shows both judges by name and whether
   they agree. The admin approves the final original and outcome, prefilled with
   what the judges agreed on, edited where needed; this is a row in
   `adjudication.final`, with whose answer it was (`basis`: FLoRA, the Observatory,
   or the admin's own). It can be undone until it has been in FLoRA, and changed
   whenever it is not in FLoRA. While a row waits for its second judgement, admins
   see who judged it but not the answer, and an admin account linked to one of
   the judges cannot approve that row.
4. **Publishing to FLoRA**: an approved answer becomes a Source Records row, source
   `adjudicated`, display id `ADJ-000001`, which the FLoRA build takes like any
   other source. Before publishing, the outcome is checked against
   `outcome_alias`: the build refuses the whole export for a replication outcome
   that table does not map, so an answer with an unmapped outcome can be approved
   but not published. The schema maps every replication outcome the website stores,
   `cannot_be_determined` included; a `not_a_replication` answer is refused before
   this check, as not meeting FLoRA's inclusion criteria. A reproduction is
   published on its two axes. Where the replication is already in Source Records
   (8 of the 136 papers), the review window lists those rows; publishing adds a
   separate row, and Source Records' duplicate review decides which FLoRA keeps.
   When a live row holds the very same replication–original pair, the window says
   so before publishing: the build keeps one row per pair, and a row from the
   website (`validated`) imposes its outcome on the one it keeps, so one of the two
   should be ruled a duplicate. Entry-sheet rows are never edited. A row reviewed
   in Source Records is never overwritten or withdrawn from here. **Withdraw**
   marks the row deleted (never removed) and returns the answer to "approved";
   publishing again brings back the same display id. `validate_flora.py` knows the
   source `adjudicated`.
5. **Exports**: *Final answers (CSV)* has one row per approved answer, in the
   column order of the FLoRA build's input (`transform_sources.FLORA_COLUMNS`) and
   then the adjudication's own columns; *All judgements (CSV)* has every row with
   both answers, both judges by name and their answers, agreement, and the final
   answer, for the analysis (a first answer stays blank until the second is in).
   Notes people typed are escaped so a spreadsheet cannot run them as formulas.

Removing the feature: switch it off, then `DROP SCHEMA adjudication CASCADE`. Rows
already published stay in Source Records under source `adjudicated` until they
are withdrawn.

## Records added by hand

An admin can add a replication or reproduction that no source holds in the FLoRA
tab (**Add record by hand**), with an internal note on where it comes from. It is
stored in `manual_records` (history in `manual_record_events`) and, on every save,
projected into Source Records as source `manual`, display id `MAN-000001`: in the
FLoRA tab at once, with its FLoRA ID at the next pipeline run. Duplicates are a
warning, never a refusal (except an excluded pair): the build puts these rows last,
so one with the identifiers of a record another source holds is merged into it and
only fills its blanks, and the save notice names that record; the preprint rules never
let it remove or move another source's record either. The other way round, a hand
record that already has its FLoRA ID keeps it and its values: a row arriving later
with its identifiers only fills its blanks. An entry can be changed until
the registry knows it under a FLoRA ID (its own, or that of the record it is merged
into); then it is frozen and fixed in the FLoRA editor for that record. It can be
withdrawn (its source row marked deleted) and restored with the same id. `validate_flora.py` knows the source `manual`. Details:
[SOURCE_RECORDS.md §3.3](SOURCE_RECORDS.md#33-records-added-by-hand-manual).

## Excluding a record

An admin takes a record out of FLoRA from its editor in the FLoRA tab (**Exclude from
FLoRA…**, `flora_exclusions.py`), with a reason of 3 to 500 characters, in one of three
ways. Each adds `transform_exclusions` rows that carry the admin's handle and the
record's `flora_id` and `export_id`:

- **This record only** (the default), whatever its sources: one row per source row the
  record is built from, its own and those merged into it (`source_record_id`; a row
  validated on this website also by its entry, `entry_record_id`). The build drops
  those rows before anything else (step 0), so they merge with nothing and fill nothing,
  and nothing else leaves FLoRA. It works through the exclusion, never through the
  source's own tool, and the preview says for each row what that means where it came
  from:
  - an entry-sheet row stays in Source Records as the sheet has it;
  - a row validated on this website: the entry stays validated in Entries and in the
    daily validated export (`data/validated_export.csv`). A resolve in Entries writes a
    new validated row, and so a new source row and VAL ID, for the same entry: that row
    is dropped too, by its entry, so editing the entry does not bring the record back;
  - a record added by hand: the entry stays active and shows that it is excluded.
    Withdraw (under Added by hand) remains the tool when the entry itself is wrong;
    withdrawing an excluded entry leaves its exclusion taking nothing out, which
    **Excluded** says;
  - an adjudicated answer stays published in Disagreements, and publishing it again
    brings back the same source row, still excluded.

  A row entered later with the same identifiers is not excluded (a sheet row
  re-imported under a new sheet ID among them): **Excluded** names a record in FLoRA
  with the identifiers of an excluded row. A row ruled a duplicate of an excluded row
  leaves with it, as with the other two ways. So does a preprint that a ruling in
  Preprint duplicates dropped in favour of the record (and one dropped for that one in
  turn): the build records what each replication-side ruling dropped and for which rows
  (`attrs["ruled_out"]`), and step 0 runs before the rulings, so without it the
  preprint would come back as a record of its own. The preview lists it, with that
  reason.
- **This pair only**: a row per (`doi_o`, `doi_r`) pair its rows carry.
- **The whole replication paper**: a row per `doi_r`, or per `url_r` for a report
  without a DOI, which also takes every row giving that link.

The last two match every row with those identifiers, in every entry sheet, now and
later, so they take entry-sheet records only: one that would reach a row of another
source (validated, adjudicated, added by hand) is refused, naming it, and points to
"This record only". Their rows are keyed on the identifiers the build's step 3
compares, after confirmed preprint rulings and before automatic ones and corrections.

The dialog previews the records that would leave (and, for "this record only", the
source rows) and the save refuses a plan that changed since. It leaves the tab at once;
Download full CSV and the public API change at the next pipeline run, which retires its
FLoRA ID (the corrections stay in its log). The save rebuilds once in its transaction
and keeps nothing unless the record is gone, no record the preview did not show went,
and no row of another source went, other than the record's own rows under "this record
only". Under "this record only" alone, every other record must be built from the same
source rows as before: none taken out, none losing rows, no two merged (three reports
of one pair, kept apart by their links, merge once one of them goes) and no row back
as a record of its own; the refusal names which. A batch leaves out of that the records
it edits, which its own check covers. A restore names every record it brings back,
also one with no FLoRA ID yet (an entry validated again since).
**Excluded** lists these exclusions, and the rows a script added before the screen,
with Restore: the rows are deleted, so the record is back in the tab at once under the
same FLoRA ID and public at the next run. Each exclude and restore also writes a
`flora_exclusion_log` row in the same transaction (who, when, the reason or note, the
rows, with each source row's display ID and source for "this record only", and the
FLoRA IDs), never updated or deleted, so who excluded a record is still known after the
restore deleted its rows and after `security_events` pruned the audit event (a year);
**Excluded** shows it under History. An exclusion that takes nothing out any more is
flagged and must be restored before the record can be excluded again: a pair or paper
exclusion whose identifiers have since changed (a preprint ruling, a correction, a
sheet edit), or a "this record only" exclusion whose rows were withdrawn, deleted or
ruled duplicates (each row's state is listed). Details:
[SOURCE_RECORDS.md §11](SOURCE_RECORDS.md#exclude-a-paper-from-the-output).

## FLoRA-tab changes from the command line

`scripts/flora_admin.py` makes the FLoRA tab's changes from a terminal, for an admin or
a coding agent working for one: find and show a record, edit and revert fields, change
the type, exclude (`--scope record`, `pair` or `paper`) and restore, withdraw and restore a
record added by hand. It signs in
with the admin's own handle and password (`FLORA_ADMIN_HANDLE`, `FLORA_ADMIN_PASSWORD`
in a `.env` given with `--env`; `FLORA_ADMIN_URL` defaults to the live site and must be
https) and calls the same admin routes as the tab. So each change carries that admin's
handle and goes through the same checks, change log and audit trail; the audit's user
agent is `flora-admin-cli/1`. A change only prints what it would do, and a plan code,
until it is run again with `--apply --plan CODE`. The code is a hash of everything the
dry run showed (old and new values, the records that would leave) and of the request,
which carries the record's version or the records an exclusion takes. `--apply` works
the change out again and sends nothing unless the code is the same; the website's own
version and `plan_changed` checks cover the moment of the save. The dry run of an edit, a
type change or an exclusion also has the website check it (`POST /api/admin/flora/batch`
with `check`), and shows the fields a save would change besides those asked for: the
replaced preprint DOI kept in `alt_identifier_o`/`_r`, or a value stored another way. For a
new DOI it names the paper it stands for, whose title, authors, journal, year and reference
the record gets, or says that the DOI has not been looked up yet. With `--json`, `shown`
holds the same lines.

`batch FILE.json` takes up to 500 such changes, one per record (a hand-added entry counts
as the FLoRA record it feeds, and so does each source row an exclusion of "this record
only" names): its dry run leaves out, and names, the ones that cannot be made, prints one
code for the rest, and says how they would be made:

- **Together**: edits, type changes and exclusions of any scope go in one request (below),
  all of them or none.
- **One at a time**, after those: `restore-exclusion`, `withdraw` and `restore-withdrawn`,
  in order. They stop at the first refusal, naming what was made, what was not, and what
  was sent without an answer. The website has no batch for them: what a restore brings back
  is not fixed by its preview, and the other two write source rows.

A website without the batch route (404 or 405) makes all of them one at a time, and the
dry run says so. The code covers the way as well as the changes, so a yes to one is never
used for the other.

Redirects are not followed. Every change needs a note or reason of 3 to 500 characters.
`--apply` is refused from 02:00 to 05:00 UTC, while the nightly job runs. The script signs
out when done, never prints the password or the cookie, and imports nothing from the
repository (standard library only). How an agent uses it: [AGENTS.md](../AGENTS.md).

### Changes made together (`flora_batch.py`)

Every save rebuilds FLoRA once, to write through what follows from it and to check an
exclusion: seconds each, so hundreds of them one by one can take an hour. `flora_batch.py`
makes up to 500 edits, type changes and exclusions (of any scope) in one transaction with
one rebuild.
What a change is, what refuses it and what it logs are the single save's own functions
(`flora_edits.prepare_save`, `prepare_type_change`, `flora_exclusions.prepare`), and the
tables end up as they would one by one.

- **No change is made that the check did not show.** Each edit is sent back with what the
  check answered (`expected_changes`: every field it corrects, before and after), each
  exclusion with its preview's records and identifiers (or, for "this record only", its
  source rows). Each is worked out again under the locks and refused if it differs. After
  the rebuild, exactly the named records must have left FLoRA, no row of another source may
  have but those of a record excluded "this record only" (when those are all its
  exclusions, no other source row at all), and no row merged into a record may have
  come back as a record of its own (`unexpected_effect`, naming the edit). That happens when
  a publication link had made two rows one record and the edit changes its identifiers; a
  single save allows it. What merely follows from a correction is not listed field by field:
  the metadata of a new DOI (`works` names the paper), a reproduction's outcome from its two
  parts.
- **All refusals at once.** A 409 `batch_refused` lists every change that cannot be made.
  Two changes that meet in one batch are refused: two on one record, an edit of a record an
  exclusion takes or takes rows from, two exclusions that reach one record, an edit onto
  identifiers the batch excludes. Two edits that make their records look alike are made,
  with a warning on both.
- **When it is not taken** (409, nothing changed): from 02:00 to 05:00 UTC (`nightly`),
  while a pipeline run is queued or running (`pipeline_running`, asked again before the
  commit), or while another batch runs (`batch_running`; `already_running` for the same
  request delivered twice, whose status says what becomes of it). Single saves have none of these
  limits. A lock not had within 60 seconds is a 503 `busy`.
- **Others meanwhile.** It holds the exclusions lock and the locks of the records it edits
  from before the rebuild until its end: a save of one of those records waits, then gets
  the usual version conflict; excludes and restores wait; every other save goes on.
- **Records.** Each edit is in its record's change log and each exclusion in
  `flora_exclusion_log` and the audit trail (`flora.excluded`), as a single one is. The
  batch adds one audit event, `flora.batch_applied`, with its id, its counts and the range
  of its change ids. `GET /api/admin/flora/batch/{batch_id}` reads that event, so it can say
  whether a batch whose answer was lost was made.

## Source Records pipeline

The Source Records subsystem is separate from human validation. Its detailed
design is also documented in [SOURCE_RECORDS.md](SOURCE_RECORDS.md), but the
runtime behavior is summarized here.

### Registry

`sources.yml` defines one published Google document with two tabs:

| Source key | Type | Display prefix | Validation column |
| --- | --- | --- | --- |
| `replications` | replication | `REPL` | `validation_status` |
| `reproductions` | reproduction | `REPRO` | `validation` (mapped to `validation_status`) |

Only these sheet values are accepted:

- `validated - chosen`
- `validated - changed`
- `validated - unchanged`

The registry lists expected headers, promoted columns, renames, UUID column,
Google `gid`, and source label. Unpromoted sheet columns remain recoverable in
the `raw` JSONB object.

### Sync integrity gates

`sync_sources.py` applies the following before inserts:

0. every configured promoted column must exist in the fixed database mapping;
1. download retries up to three times with a 30-second timeout;
2. payload must be nonempty CSV rather than an HTML sign-in page;
3. pandas must parse it;
4. all expected source headers must exist;
5. row count cannot fall below 50% of the last successful/unchanged run by default;
6. an unchanged SHA-256 payload is recorded and skipped.

Each source commits independently. Gate failure records a failed
`source_sync_runs` row and leaves existing source records untouched. A non-dry run
writes the source payload into `snapshots/{source}.csv`; GitHub Actions uploads
those snapshots as artifacts rather than committing them.

### Insert-only identity

Source sync is insert-only. Identity is `(source, sheet_row_id)`, where
`sheet_row_id` must be the static UUID in the sheet. A blank or malformed UUID is
skipped. If an accepted sheet contains the same UUID more than once, every row
with that duplicated UUID is skipped to avoid choosing one silently.

New rows receive sequential human-readable IDs such as `REPL-000001`. The
database trigger calculates a duplicate fingerprint from normalized original DOI
plus replication DOI (or replication URL). The fingerprint is a review signal,
not identity.

Once a source record exists, later sheet changes do not update it, and nobody edits it
by hand: corrections are made to the FLoRA record it feeds (below).

### Review service

`source_records_service.py` contains transport-independent SQL used by FastAPI.
The Source Records UI is read-only apart from duplicate rulings. It supports:

- pagination up to 200 rows per page;
- type, status, outcome-axis, source, duplicate, deleted, and text filters;
- whitelisted sorting;
- CSV export of the full filtered set;
- full raw JSON, and the history of edits made before corrections moved to FLoRA;
- the FLoRA record each row feeds, with a link to correct it there; and
- previous/next navigation inside the active filter.

### FLoRA record corrections

`flora_edits.py` logs every save to a FLoRA record as one row of the append-only
`flora_record_changes` (who, when, each field as `[before, after]` with its own
note, and every correction in force afterwards), keyed on the record's published id
(`flora_data.id`). A save rewrites the record's row in `flora_data` at once and moves
the table revision the public API caches on. Every build re-applies the newest
corrections on top of what it derived: identifiers (`doi_*`, `url_*`) after
deduplication, with the corrected rows joined to the metadata again so the title and
authors follow a corrected DOI, and every correction after ids are attached. Saves
quote the record's latest `change_id` as a version; a stale save receives HTTP 409. Any
row of the log can be restored, which is logged as a change too.

A record's study type changes through its own route,
`POST /api/admin/flora/{flora_id}/type`, never through an ordinary save. The same
change must set the new type's outcome, `outcome` for a replication or both axes for
a reproduction, so a record is never half converted. The type is stored as a
correction like any other: the record keeps its published id, `source` and
`flora_id`, every build re-applies it, and a restore undoes it. A reproduction's
quote is built from its axis quotes, so a record converted without them publishes no
quote until an ordinary save adds them. Corrections the new type cannot hold leave
the new row but stay in the log. The change is logged with action `edit`, and its
`changes` include `type`. The FLoRA tab's record editor uses this route in its
**Change study type** section.

### Source duplicate decisions

Duplicate groups are computed across both sheets. An admin can mark a row:

- `distinct`: keep it in transform output; or
- `duplicate`: exclude it and point `duplicate_of` at the surviving row.

The service rejects self-duplicates and refuses to point at a survivor already
marked as a duplicate. Marking A as a duplicate of B automatically marks an
unreviewed B as distinct. Database constraints require coherent status/pointer
combinations and prevent self-reference.

### Transform

`transform_sources.py` is read-only with respect to PostgreSQL. It:

0. drops the source rows of records excluded "this record only" (`transform_exclusions`
   rows with `source_record_id`; a validated row also by its entry, `entry_record_id`),
   before any other step, so they merge with nothing and fill nothing. It records which
   rows it dropped for which exclusion (`attrs["record_exclusions"]`). Until the website
   has added the columns, it reads the exclusions as before (`has_record_exclusions`);
1. normalizes replication outcomes through `outcome_alias` and derives the flat
   reproduction compatibility outcome directly from the two authoritative axes;
2. cleans DOI prefixes, case, whitespace, and known scraped suffixes;
3. applies `transform_exclusions`: by the pair (`doi_o`, `doi_r`) when the
   exclusion has `doi_o`, else by replication DOI or URL. It records each row's
   identifiers as this step compares them (`attrs["exclusion_keys"]`), which is what
   an exclusion made in the FLoRA tab is keyed on (`flora_exclusions.py`);
4. removes `url_r` when it merely repeats the DOI resolver;
5. removes admin-confirmed duplicates, drops a row that repeats every identifier
   of another (keeping what only it had), and combines rows of one paper pair that
   differ only by a missing `url_r`, except rows marked distinct; and
6. writes the 20-column FLoRA projection, with the six reproduction-axis/evidence
   columns appended for positional compatibility with older consumers.

Reproduction quote text and quote sources are joined with ` || ` for the legacy
flat fields so neither axis is silently discarded, while each original axis,
quote, and source is also exported independently. A replication's outcome, quote and
source are exported on their own in the same way, as `outcome_replication`,
`outcome_replication_quote` and `out_quote_replication_source`: copies of the flat
fields for replications, blank for reproductions, derived at every export. The flat
fields stay for older readers. Where the COS rewrite turns coder shorthand into a
sentence, that quote is the coder's note, not report text, so its source is marked
`coding note: <basis>` (or `coding note` when none was recorded); a source already
marked in the sheet is left as it is. Unknown replication aliases,
bad canonical aliases, or invalid axis values are all reported and abort the
write rather than producing a partial file. `DUMMY_...` identifiers are stripped
before output.

The output columns are:

```text
doi_o, ref_o, url_o,
doi_r, ref_r, url_r,
abstract_r,
outcome, outcome_quote, outcome_quote_source,
type, source,
alt_identifier_o, alt_identifier_r,
outcome_computation, outcome_computational_quote,
out_quote_computational_source,
outcome_robustness, outcome_robustness_quote,
out_quote_robust_source,
outcome_replication, outcome_replication_quote,
out_quote_replication_source
```

## Database reference

`db_schema.sql` currently creates or evolves 20 application tables. It also
contains data migrations, indexes, helper functions, and triggers, so it should
be reviewed as executable migration history, not only fresh-install DDL.

### Validation tables

| Table | Purpose and important keys |
| --- | --- |
| `validators` | One row per validator; unique handle/email/code, tier, vote score, totals, onboarding/login/update/reminder state |
| `unvalidated` | One extractor pair per UUID; unique `pair_id`, raw paper fields, workflow flags, three JSONB summaries, `final_*`, admin/restriction/OpenAlex/published-ID fields |
| `validation_queue` | Unique `(record_id, validator_slot)` rows for `human_1`, `human_2`, `llm`; claims, checks, corrections, flags, notes, points, timestamps |
| `validation_skips` | Append-only skip events with record, validator, reusable-slot reference, controlled reason, comment, and timestamp |
| `submission_failure_releases` | Server-observed save failures, hashed one-time release stamps, and explicit recovery state; excluded from voluntary skip statistics |
| `validated` | Authoritative accepted output; UUID PK, source `record_id`, effective paper/outcome fields, unique identity `(doi_r, study_r, title_r, original_key, study_o, title_o)` |
| `validated_record_merges` | Explicit duplicate-resolution audit linking a merged record to the authoritative validated record |
| `record_metadata` | One-to-one extractor provenance and bibliography linked to `unvalidated.record_id` |
| `assignments` | One restricted record assignment; unique `record_id`, assignee, assigner, open/done timestamps |

### Accounts, communication, and serving

| Table | Purpose |
| --- | --- |
| `admins` | Plaintext handle/password and trusted flag |
| `site_banner` | Singleton public banner row (`id = 1`) |
| `validator_messages` | Bidirectional messages, parent threads, queue link, validator/admin read state |
| `serving_config` | Singleton priority-serving rule (`id = 1`) |
| `extractor_maintenance_runs` | Scheduled/manual status, stage results, CSV safety comparison, and complete log; a partial unique index prevents duplicate active reservations while an advisory lock excludes live processes |

### Source Records tables

| Table | Purpose |
| --- | --- |
| `source_records` | Insert-only sheet identity, promoted/raw fields, review/version state, duplicate decision; never edited by hand |
| `source_record_edits` | Duplicate-decision audit rows, and field edits made before corrections moved to FLoRA records |
| `flora_record_changes` | Append-only change log of FLoRA records: one row per save with who, note, `[before, after]` per field and the corrections in force; the newest row per record is re-applied by every build |
| `source_sync_runs` | Per-source freshness, gate result, counts, and payload hash |
| `source_display_counters` | Last sequential number handed out per source |
| `transform_exclusions` | Decisions omitted from transformed output, by DOI/URL or, for "this record only", by source row (`source_record_id`, and a validated row's entry, `entry_record_id`; CHECK `transform_exclusions_keyed`: identifiers or one source row, never both): rows the exclusions sync replaces (`added_by` `sheet`, `notebook`, `notebook-cos`), and rows an admin added in the FLoRA tab (their handle, and the record's `flora_id` and `export_id`) or a script before it, which the sync leaves alone |
| `flora_exclusion_log` | One row per exclude or restore made in the FLoRA tab: who, when, the reason or note, the `transform_exclusions` rows (on a restore with their `added_by` and `added_at`) and the FLoRA IDs; never updated or deleted, so who excluded a record outlives the restore |
| `preprint_dedup_decisions` | Admin rulings on preprint duplicate pairs, made in the FLoRA tab |
| `outcome_alias` | Replication raw-to-canonical outcome lookup |

The former `reproduction_outcome_map` table is deliberately dropped by the
schema: reproductions retain both independent axes, and the flat compatibility
label is derived deterministically without a lossy lookup.

### Database functions and triggers

| Object | Behavior |
| --- | --- |
| `clear_stale_oa_work_id()` / `trg_clear_stale_oa_work_id` | Clears validation-pipeline OpenAlex IDs when an effective DOI changes |
| `clear_stale_source_oa_work_id()` / `trg_clear_stale_source_oa_work_id` | Clears Source Records OpenAlex IDs after DOI edits |
| `source_norm_doi()` | Normalizes DOI text for a Source Records fingerprint |
| `source_norm_url()` | Normalizes URL text for a Source Records fingerprint |
| `source_content_fingerprint()` | Calculates duplicate-review fingerprint |
| `set_source_content_fingerprint()` / `trg_set_source_content_fingerprint` | Recalculates the fingerprint on insert or identifier edit |

`db_schema.sql` also normalizes historical `success`/`failure` values, migrates
old tier columns, seeds singleton/rule rows, backfills available OpenAlex IDs into
`validated`, renames an old display-counter column, and removes the edit-history
foreign key that formerly cascaded deletions.

## API reference

Identity comes from the `flora_session` cookie on every private route. All
`/api/admin/...` routes except admin login require an administrator session;
validator routes require a validator session. No route accepts a `coder_id` from
the caller. State-changing requests are refused unless they originate from
`APP_BASE_URL` or `ALLOWED_ORIGINS`.

### Public and validator routes

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/login` | Register/sign in with handle plus the account email; opens a session |
| POST | `/api/login/claim-code` | One-time: trade a pre-email personal code for an email address |
| POST | `/api/logout` | Revoke this session |
| GET | `/api/me` | Who the session cookie belongs to |
| GET | `/api/onboarding` | Return curated onboarding pairs |
| POST | `/api/onboarding/complete` | Stamp onboarding completion |
| POST | `/api/update-seen` | Record current update version |
| GET | `/api/my-judgements` | Latest 100 completed judgements for the signed-in validator |
| GET | `/api/my-judgements/{queue_id}` | One judgement, final record, and message thread |
| POST | `/api/next-pairs` | Resume/claim active and buffered pairs; normal/hard mode. A record lost to another claimer is left out and the claim tries the next. Records this validator skipped come last, with `skipped_before` true |
| POST | `/api/pairs/{queue_id}/start` | Promote a buffered claim to started |
| POST | `/api/paper-review/claim` | Reserve this validator's open records of a paper as buffered holds; never waits for a row lock. A record they skipped stays out, unless they already hold one of the paper's skipped records that the table can answer (`PAPER_REVIEW_ENABLED`) |
| POST | `/api/paper-review/refresh` | Renew an open review table's holds and return the records still held |
| GET | `/api/health` | Process-only liveness check |
| POST | `/api/restricted` | Report inaccessible hard-mode article and release slot |
| GET | `/api/my-assignments` | Open restricted assignments for the signed-in validator |
| GET | `/api/assignment/{record_id}` | Load one assigned record |
| POST | `/api/assignment-judge` | Resolve assigned record and award double points |
| POST | `/api/judge` | Submit ordinary judgement and run consensus |
| POST | `/api/skip` | Release a claimed slot and atomically save its reason/comment history; the record goes to the end of that validator's queue. `reason_code` is optional for rolling-deployment compatibility and answers `reason_recorded: true` |
| POST | `/api/submission-failures/release` | Consume a server-issued one-time stamp to recover one failed background submission; never counts as a skip |
| POST | `/api/senior-reject` | Tier-2 immediate rejection |
| GET | `/api/stats` | Validator totals, queue total, and rank |
| GET | `/api/leaderboard` | Validators sorted by points/judgements/handle |
| POST | `/api/forgot-handle` | Rate-limited, non-enumerating Resend reminder |
| GET | `/api/banner` | Public active site banner |
| GET | `/api/messages` | Validator message list |
| GET | `/api/messages/unread` | Unread count and newest team message id; polled by the open app |
| POST | `/api/messages/{msg_id}/read` | Mark owned message read |
| POST | `/api/messages/{parent_id}/reply` | Reply to an owned outbound root message |
| GET | `/api/disagreements/summary` | Whether this validator judges the Observatory disagreements, and how many are left (Trusted and Senior; never fails) |
| POST | `/api/disagreements/next` | The validator's current disagreement, or the next one, claimed for them |
| POST | `/api/disagreements/{record_id}/submit` | Submit which original is right and the outcome; awards normal points |
| POST | `/api/disagreements/{record_id}/skip` | Pass on a disagreement; it is not served to them again |

### Admin validation and account routes

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/admin/login` | Argon2id password check; opens an administrator session |
| GET | `/api/admin/stats` | Per-validator timing, email, flags, approved and approved-unflagged counts, contributor mark, summary, `invite_min_approved_unflagged` |
| GET | `/api/admin/dashboard` | Pipeline/outcome/correction/agreement matrices |
| GET | `/api/admin/serving-config` | Read priority-serving singleton |
| PUT | `/api/admin/serving-config` | Save priority-serving rule |
| GET | `/api/admin/serving-config/preview` | Count proposed priority/rest pools |
| POST | `/api/admin/banner` | Set or disable site banner |
| GET | `/api/admin/validators` | Minimal validator picker list |
| GET | `/api/admin/restricted` | Restricted-access queue and assignment state |
| POST | `/api/admin/assign` | Assign/reassign restricted record |
| GET | `/api/admin/validators/{validator_id}/flagged` | Flagged judgements for one validator |
| POST | `/api/admin/validators/{validator_id}/set-tier` | Set tier 0, 1, or 2 |
| POST | `/api/admin/validators/{validator_id}/contributor` | Mark (`{"contributor": true}`) or clear a FLoRA contributor; sets rather than toggles, keeps the first date and admin, audited, emails nobody |
| GET | `/api/admin/admins` | List admin accounts |
| POST | `/api/admin/admins` | Trusted-admin account creation |
| DELETE | `/api/admin/admins/{admin_id}` | Trusted-admin account deletion |
| POST | `/api/admin/admins/{admin_id}/toggle-trusted` | Toggle another admin's trust |
| POST | `/api/admin/invite/resend` | Send another admin a reset link or fresh invitation (`admin_id`, plus `email` only when none is on file) |
| GET | `/api/admin/entries` | Filtered/paginated validation entry grid |
| GET | `/api/admin/entries/{record_id}` | Full review detail and queue rows |
| POST | `/api/admin/entries/{record_id}/approve` | Approve pending consensus |
| POST | `/api/admin/entries/{record_id}/remove-original` | Confirm that both validators were right to mark the original wrong with no replacement: rejects this record only |
| GET | `/api/admin/entries/{record_id}/withdraw-preview` | Read only: for `scope=not_replication`, the article's other pairs a withdrawal would take along (`open`), leave for review (`review`) or be refused over (`blocked`) |
| POST | `/api/admin/entries/{record_id}/withdraw` | Take an entry still open for validation out before its validators decide it, with a required `scope` (`wrong_original`, `duplicate`, `not_replication`) and `reason`: rejects it (and, for `not_replication`, every open pair of the same replication paper, all or none), closes its open slots, puts the scope and reason at the head of the admin note, and returns the article's pairs in `validated`, `consensus_reached` or `need_review` (left unchanged) as `review_records`; already rejected pairs are not returned |
| POST | `/api/admin/entries/{record_id}/flag-review` | Move pending record to review |
| POST | `/api/admin/entries/{record_id}/note` | Save persistent admin note |
| GET | `/api/admin/entries/{record_id}/extra-originals` | The entry's Other originals section: validators' suggestions, added originals, and whether originals are added at once, drafted for Mark as Resolved, or blocked (with why) |
| POST | `/api/admin/entries/{record_id}/extra-originals` | Add up to 10 originals at once to a validated, admin-checked entry; all or none, refusals name the original and field |
| POST | `/api/admin/entries/{record_id}/extra-originals/suggestions/{suggestion_id}/dismiss` | Dismiss a validator's suggested original |
| POST | `/api/admin/entries/{record_id}/extra-original/remove` | Remove an added original; it leaves FLoRA at the next sync and its suggestions reopen |
| POST | `/api/admin/entries/{record_id}/resolve` | Correct and accept/reject a record; a confirmed `merge_into_record_id` performs an explicit audited duplicate merge; optional `extra_originals` (up to 10) are created with it in one transaction, on the survivor after a merge (see VALIDATION_DB_SCHEMA.md, Other originals) |
| POST | `/api/admin/queue/{queue_id}/flag` | Toggle judgement flag and optionally message and email the validator |
| GET | `/api/admin/maintenance/runs` | At least seven days of run summaries, plus the retire settings |
| GET | `/api/admin/maintenance/runs/{run_id}` | Complete retained log for one run |
| POST | `/api/admin/maintenance/run` | Queue the full routine (`full`) or the sync (`sync`) or report (`find`) alone |

### Admin adjudication routes

All answer 503 while the feature is switched off or not set up.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/admin/disagreements/status` | Whether the feature is on and set up; counts per status and kind |
| POST | `/api/admin/disagreements/import` | Preview (`apply: false`, read-only) or run the import of PR #143's rows |
| GET | `/api/admin/disagreements/records` | Every record with both judges' answers; `?status=` filters |
| GET | `/api/admin/disagreements/records/{record_id}` | Both answers, both judgements, the final answer, what FLoRA already holds |
| POST | `/api/admin/disagreements/records/{record_id}/approve` | Approve or change the final original and outcome |
| POST | `/api/admin/disagreements/records/{record_id}/undo` | Undo an unpublished approval |
| POST | `/api/admin/disagreements/records/{record_id}/publish` | Add the approved answer to Source Records (source `adjudicated`) |
| POST | `/api/admin/disagreements/records/{record_id}/withdraw` | Mark that Source Records row deleted |
| GET | `/api/admin/disagreements/export/final.csv` | Approved answers in FLoRA's column order |
| GET | `/api/admin/disagreements/export/judgements.csv` | Every record with both judges' answers, for the analysis |

### Admin messaging routes

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/admin/messages` | Thread-level conversation list |
| GET | `/api/admin/thread/{thread_id}` | Load/optionally mark one thread read |
| POST | `/api/admin/thread/{thread_id}/reply` | Admin thread reply; emails the validator |
| GET | `/api/admin/messages/{validator_id}` | Full validator conversation (legacy view) |
| POST | `/api/admin/message` | Individual message, emailed as a notice, or broadcast, not emailed |

### Source Records admin routes

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/admin/source-records` | Filtered, sorted, paginated grid |
| GET | `/api/admin/source-records/export.csv` | Export every filtered row |
| GET | `/api/admin/source-records/sync-status` | Latest run per source |
| GET | `/api/admin/source-records/duplicates` | Cross-table fingerprint groups |
| POST | `/api/admin/source-records/{record_id}/duplicate` | Mark distinct/duplicate and survivor |
| GET | `/api/admin/source-records/{record_id}` | Detail, history, duplicates, FLoRA records fed, neighbors |
| GET | `/api/admin/flora/exclusions` | Exclusions made in the FLoRA tab (and by scripts before it), one entry per exclusion (for "this record only" also `rows`, each source row with where it stands, and `lookalikes`, records in FLoRA with the identifiers of an excluded row), and `history`: the latest 200 excludes and restores from `flora_exclusion_log` |
| POST | `/api/admin/flora/exclusions/{exclusion_id}/restore` | `{note}`: delete that exclusion's rows; the record is back in the tab at once and public at the next pipeline run. 409 for a sheet or notebook row |
| GET | `/api/admin/flora/{flora_id}/exclude-preview` | `?scope=record\|pair\|paper` (default `pair`): the exclusion rows (for `record`, also `rows`: each source row with its source and what excluding it does there), the records that would leave, or a `refusal` (reads only) |
| POST | `/api/admin/flora/{flora_id}/exclude` | `{scope, reason, expected_removals, expected_matches}`: exclude a record, `record` whatever its sources, `pair` or `paper` for one fed by entry-sheet rows only (201). `expected_matches` is the preview's `matches_on` (`doi_o`, `doi_r`, `url_r`, or `source_record_id`, `entry_record_id`). 409 `other_sources`, `not_removed`, `already_excluded`, `stale_exclusion`, `plan_changed`, `unexpected_effect`; 422 for a missing identifier or reason |
| POST | `/api/admin/flora/batch` | `{batch_id, check, changes}`: up to 500 edits, type changes and exclusions, all made or none, with one rebuild. `check: true` writes nothing and answers what each would change and which are refused. 409 `batch_refused` (with `refused`: every one that cannot be made), `nightly`, `pipeline_running`, `batch_running`, `already_running`, `already_applied`, `unexpected_effect`; 503 `busy`, `not_recorded` |
| GET | `/api/admin/flora/batch/{batch_id}` | Whether that batch was made: `applied` (when, by whom, counts), `running` or `not_applied` |
| GET | `/api/admin/flora/{flora_id}` | FLoRA record with its editable fields, corrections and history |
| PATCH | `/api/admin/flora/{flora_id}` | Version-checked change `{fields, revert, version, notes}` (a note per field), written through to `flora_data` |
| POST | `/api/admin/flora/{flora_id}/restore` | Restore the state after a logged change (`change_id` 0: the original) |
| POST | `/api/admin/flora/{flora_id}/confirm-outcome` | Settle an outcome clash (FLoRA tab, Conflicts) `{version, note, outcome}`: confirm the outcome shown, or choose another the duplicates gave |
| POST | `/api/admin/flora/{flora_id}/type` | Change a record between replication and reproduction `{type, fields, version, notes}`: `fields` sets the new type's outcome, in one logged change a restore can undo |
| GET | `/api/admin/flora/manual/options` | Records added by hand: the form's vocabularies |
| GET | `/api/admin/flora/manual/counts` | Entries added by hand, active and withdrawn |
| POST | `/api/admin/flora/manual/check` | What saving a draft would do: matching records, own record or absorbed (reads only) |
| GET | `/api/admin/flora/manual` | Entries added by hand (`?status=active\|withdrawn\|all`), with what the build makes of each |
| POST | `/api/admin/flora/manual` | Add a record by hand `{fields, note, keep_distinct, client_token}`; 409 for an excluded pair |
| GET | `/api/admin/flora/manual/{ref}` | One entry by id or `MAN-` id: fields, history, state |
| PATCH | `/api/admin/flora/manual/{ref}` | Change an entry the registry does not know under a FLoRA ID yet `{fields, note, keep_distinct, version}` |
| POST | `/api/admin/flora/manual/{ref}/withdraw` | `{reason, version}`: its source row is marked deleted |
| POST | `/api/admin/flora/manual/{ref}/restore` | `{reason, version}`: the same row and id come back |

Literal Source Records routes are declared before the `{record_id}` detail route
so values such as `export.csv` and `duplicates` are not parsed as UUIDs.

## Scheduled work and exports

### APScheduler inside the web process

| UTC schedule | Function | Effect |
| --- | --- | --- |
| 00:22 daily | `_nightly_llm_retry()` | One process, under an advisory lock: re-runs consensus on failed Gemini tiebreakers (`_retry_tiebreakers`), then re-asks Gemini for other open records holding an error and saves only the answer (`_retry_llm_errors`) |
| 02:00 daily | `extractor_maintenance.run_scheduled()` | Locked sync/import → OpenAlex enrichment → read-only orphan report → retire of the pairs flora-extractor withdrew |
| Every 10 seconds | `extractor_maintenance.run_queued()` | Claims a durable manual request or recovers work abandoned by a terminated pod |
| Every 2 minutes | `_reap_stale_slots()` | Releases 45-minute buffered and five-day started claims; marks elapsed failure stamps `expired` |

The OpenAlex backfill reads missing IDs from `unvalidated`, fetches DOI batches
of up to 50 without holding a DB connection, then bulk-updates `unvalidated`.
In the same write transaction it synchronizes matching missing IDs into existing
`validated` rows, including records filled by older backfill runs, so exports do
not wait for a later schema execution.

The extractor pipeline is fail-fast. Before import, it counts the unique resolved
`pair_id`s the candidate adds and drops against the baseline the orchestrator
names from run history — the previous run's immutable archive, verified by
sha256, falling back to `data/extracted_latest.csv` only while that file still
holds those exact bytes. The counts never stop a run, whatever the share of
dropped pairs: nothing is deleted by absence, and the retire stage removes only
the pairs flora-extractor lists. (A removal limit, `EXTRACTOR_MAX_REMOVAL_PERCENT`,
used to block large drops; it was removed on 2026-10-01.) A baseline that cannot
be found only loses the counts (warning `baseline_unavailable`). A zero-resolved
candidate is still an extractor error: the known-good CSV stays active and the
orphan report and the retire stage are logged as `SKIPPED`.
New resolved IDs are a visible non-blocking note. Every scheduled or manual
run is retained in `extractor_maintenance_runs` for the admin **Extractor
Pipeline** tab; output also appends to the configured text log and stdout. A new
extractor commit is picked up at the next 02:00 UTC run, not through a webhook.

A session-level PostgreSQL advisory lock is held from before a run starts until
its final history update completes. Every pod and web worker therefore shares one
authoritative process mutex. A live but old process cannot be replaced merely
because its status timestamp is stale; a crashed pod releases the lock
automatically when PostgreSQL closes its connection. Each child stage is also
terminated after `EXTRACTOR_STAGE_TIMEOUT_SECONDS` so a hang cannot own the lock
indefinitely.

The OpenAlex backfill is no longer an independent 02:30 job. The 02:00 run
executes it inside the same advisory-lock lifetime after a successful import, so
it cannot overlap a slow sync or a manually started run. Every cron trigger declares `UTC`
explicitly; the host or pod timezone cannot shift execution at daylight-saving
boundaries.

Manual `202 Accepted` responses are durable queue acknowledgements, not
in-process FastAPI callbacks. The request row is committed before the response;
all pods poll it, but the advisory lock elects one executor. If that pod exits,
a replacement requeues the same run. Repeating it is safe: the import refreshes
in place, and a pair the retire stage already removed is a no-op the next time.

Stage progression uses the durable run record, not only subprocess exit codes.
Part 1 becomes `SUCCESS` only after download, validation, database import, atomic
promotion, an exact post-promotion byte comparison, and a verified archive digest
all complete for that `run_id`. The report starts only from that verified state,
and the retire stage only after the report has been committed as `SUCCESS` in the
same run. A standalone report inherits the newest verified sync run ID; the
newest failed or incomplete sync blocks it instead of falling back to an older
success.

Run-scoped completion markers are paired with the snapshot's `archive_sha256`,
because a run ID proves only that some pod finished a sync. The report and the
retire stage receive the archive path and verify the file before reading it, and
the retire stage also compares that digest with the one PostgreSQL recorded for
the run. A pod whose `EXTRACTOR_DATA_DIR` lacks the archive restores it from
`extractor_snapshots` first; with no copy there it blocks with
`snapshot_archive_unavailable`, and one holding different bytes under the same
name blocks with `snapshot_archive_mismatch` (a restore never overwrites a file).

Each retire batch briefly requests `EXCLUSIVE NOWAIT` locks on all eight affected
tables (`unvalidated`, `validated`, queue, skip and automatic-failure audit,
metadata, assignments, and messages) and re-plans under them. If validation is
already writing, the batch fails and is logged instead of waiting; after the locks
are acquired, new validation writes wait. A record cannot therefore be claimed or
judged between the decision that it is untouched and its removal. Every removed
record is first archived whole in `retired_records` in the same transaction.

Every snapshot the sync imports is also kept in `extractor_snapshots` (gzip,
keyed by sha256, with the flora-extractor commit it was read at). Before a sync
the orchestrator restores the previous import from there if the working
directory lost it (a redeploy blocked every night from 2026-09-13 to 2026-09-30
while a removal limit, since removed, needed it); the extractor's git history
remains the second fallback. Only the newest `EXTRACTOR_SNAPSHOTS_KEPT` are kept.

Every run's status, stage results and durations, counts, orphan and retire
summaries, and complete log live in `extractor_maintenance_runs`, which is never
pruned: `GET /api/admin/maintenance/runs/{run_id}` returns one log, and the admin
tab shows it. Parent progress updates merge JSON rather than replacing it.

### GitHub Actions

`.github/workflows/sync-sources.yml` runs at 03:00 UTC and manually. It:

1. installs Python 3.12 dependencies;
2. syncs the entry sheets, exclusions and validated records, and enriches new DOIs;
3. assigns FLoRA ids (`flora_registry.py`) and runs `prepare_flora.py --output-dir
   output`, which stores the dataset in `flora_data` and writes `output/flora.csv`;
4. uploads the reports, the dataset and the sheet snapshots as 90-day artifacts; and
5. commits the FLoRA release in `output/` (`flora.csv`, its manifest, release
   notes, history, reports and the transform's logs) when `flora.csv` changed, so
   other repositories can read it from the repository. A failed build commits
   nothing. The build removes transform logs it did not write, so the committed
   ones are always this build's.

`.github/workflows/publish-flora.yml` (Publish FLoRA) runs once a day as soon as the
nightly job (Sync entry sheets) finishes, succeeded or not, and by hand from the Actions tab, for
instance right after a website **Run pipeline** (give the run's id to include its
report): a website run does not commit by itself, as the web server cannot push. After
a good night Publish FLoRA finds `flora.csv` already committed and commits nothing;
after a failed one it still publishes the stored dataset with the day's
corrections. `publish_flora.py` writes the stored dataset (`flora_data`) to `output/flora.csv`
with its manifest, notes and history row, and the workflow commits `output/` when
`flora.csv` changed. The run's preparation and validation reports are included only
when that run built exactly these bytes; otherwise they, and the transform's logs,
are removed rather than left beside a file they do not describe.

The Railway image is built with `cache/confirmed_preprint_duplicates.csv` (the
one file of `cache/` that `.dockerignore` keeps): without it a website run merges and
canonicalises preprint pairs differently from the nightly job, and records were
retired and restored by turns.

All three workflows push through `.github/scripts/commit_and_push.sh`, each naming
the files it owns: the release files listed in `.github/release-files.txt` (the same
list as `prepare_flora.RELEASE_FILES`), or the daily export's three files. When another
job pushed after the checkout, the push is retried on the new tip: every owned file is
set to exactly this job's version, present or absent, so two releases' files are never
mixed, and files the job does not own keep the tip's. Nothing is merged line by line.
A release retry first compares the manifests' `data_version` (when `flora_data` was
last written, and the newest correction included) and leaves a tip of newer data in
place.

`.github/workflows/daily-export.yml` runs at 04:00 UTC and manually. It:

1. runs `export_validated.py` with repository secret `DATABASE_URL`;
2. stages `data/validated_export.csv`, `data/needs_manual_refs.csv`, and
   `oa_ref_cache.json`; and
3. commits/pushes only when those files changed, through the same script.

No workflow currently runs pytest or JavaScript syntax checks.

### Validated export

`export_validated.py` reads `validated`, joins the extractor `source` from
`record_metadata`, and writes:

- `data/validated_export.csv`; and
- `data/needs_manual_refs.csv`.

The validated export currently contains:

```text
doi_r, doi_o, oa_work_id_r, oa_work_id_o,
url_r, url_o, ref_r, ref_o,
abstract_r, year_r, year_o,
type, outcome, outcome_quote, outcome_quote_source, source,
doi_r_published, alt_identifier_r,
outcome_computation, outcome_computational_quote,
out_quote_computational_source,
outcome_robustness, outcome_robustness_quote,
out_quote_robust_source,
study_r, title_r, study_o, title_o,
work_id, release_id, screen_categories,
pdf_source, parse_method, outcome_reasoning, outcome_llm_model,
bibtex_ref_o, bibtex_ref_r
```

Newer columns are appended where possible for positional compatibility with older
consumers. The query reads provenance through a lateral `record_metadata` source;
`FROM record_metadata` is required inside that lateral subquery. OpenAlex citation
strings replace stored references when a lookup succeeds; stored references
remain as fallback. Responses are cached in committed `oa_ref_cache.json`.

`needs_manual_refs.csv` flags replication/original sides without a real DOI and
usable URL (including non-DOI URLs placed in DOI fields) and provides blank
reference-completion columns.

## Maintenance commands

Run dry modes before write modes and back up the database before destructive
operations.

### Extractor data

```bash
# Preview/import new rows and refresh extractor-owned fields on existing pair_ids
python csv_to_db.py --input data/extracted_latest.csv --dry-run
python csv_to_db.py --input data/extracted_latest.csv

# Download from configured extractor branch and import through the audited runner
python sync_csv.py

# Run the complete routine pipeline (sync, orphan report, retire)
python extractor_maintenance.py

# Run one stage from the command line (admins can do the same in the UI)
python extractor_maintenance.py --stage sync
python extractor_maintenance.py --stage find

# Summarise database rows missing from the current eligible CSV (read-only)
python find_orphans.py --input data/extracted_latest.csv

# Preview, then apply, the retirement of the pairs flora-extractor withdrew
python csv_to_db.py --input data/extracted_latest.csv --retire github
python csv_to_db.py --input data/extracted_latest.csv --retire github --apply --expect-retire N

# Refresh raw original-study fields for existing pair_ids
python update_originals.py data/extracted_latest.csv
python update_originals.py data/extracted_latest.csv --apply

# Refresh outcome/type/quote only for untouched unvalidated rows
python update_outcomes.py --input data/extracted_latest.csv --dry-run
python update_outcomes.py --input data/extracted_latest.csv
```

`update_originals.py` never changes `final_*` or human decisions. It normally
refuses blank replacements, except a blank DOI explicitly verified as `no_doi`.
It also applies the DOI-less ambiguity flag.

`update_outcomes.py` touches only extractor outcome/type fields when the record is
still `unvalidated` and no human slot was shown or completed. That includes both
reproduction axes and each axis's quote/source evidence. It validates the current
CSV contract and vocabulary, normalizes quote sources, derives the flat
reproduction outcome from the axes, and binds blank axes as SQL `NULL` rather than
the constraint-invalid empty string.

### Backfills and caches

```bash
python backfill_oa_work_ids.py --dry-run
python backfill_oa_work_ids.py

python backfill_quote_source.py
python backfill_quote_source.py --apply
python backfill_quote_source.py --recompute-all
python backfill_quote_source.py --recompute-all --apply

python backfill_flora_history.py --fred-data ../fred-data
python backfill_flora_history.py --fred-data ../fred-data --apply

python backfill_author_orcids.py
python backfill_author_orcids.py --apply

python fetch_oa.py
python build_static.py
```

Quote-source backfill updates `validated` only. It never overwrites a source
locked by a non-null `out_quote_source_by`, and `--recompute-all` refreshes only
`abstract` and `full_text`, never a section name such as `discussion` or a compound
value. `fetch_oa.py` refreshes the Unpaywall
cache used for UI links; `build_static.py` regenerates all three docs JSON files
from root demo inputs. `backfill_flora_history.py` fills the dataset size history
before the pipeline's first count from the daily flora.csv versions in a
fred-data clone; see [Dataset size history](FLORA_DATA_TABLE.md#dataset-size-history).
`backfill_author_orcids.py` refreshes the cached author lists (`work_metadata.authors_json`)
from Crossref and DataCite once, so they carry the ORCIDs the cache used to drop;
it changes only `authors` and `authors_json`.

### Source Records

```bash
python sync_sources.py --dry-run
python sync_sources.py
python sync_sources.py --source replications

python transform_sources.py --stats-only
python transform_sources.py
python transform_sources.py --output output/flora_entry_sheets.csv
```

Dry Source Records sync still opens a read-only database connection because row
count and payload-hash gates depend on previous runs.

### Schema and migration

```bash
# Copy old pairs/coders/judgements schema into the current tables
python db_migrate.py

# Interactive destructive reset
python db_reset.py
```

`db_migrate.py` is intended for a legacy database and should run before the app.
It executes the current schema, copies coders by handle, copies JSON pairs, and
maps old judgements into free human slots. Malformed pair JSON aborts the
migration instead of being silently discarded. Legacy coder IDs are translated to
current validator IDs by matching handles, and reruns can repair rows written by
the older numeric-ID migrator. Migrated summaries are restored into
`validator_1`/`validator_2`; one completed human leaves the record
`validation_inprogress`, while two completed humans route it to `need_review` so
occupied slots cannot strand it. The migrator intentionally does not publish a
consensus result from incomplete legacy evidence; audit its printed counts and
admin-review queue after running it.

`db_reset.py` requires typing `YES`, but its docstring is wrong: it does not keep
validators. Its clear list includes `validated`, `submission_failure_releases`,
`validation_skips`, `validation_queue`, `record_metadata`, `unvalidated`, and
`validators`, each truncated with `CASCADE`.
Because of cascades, dependent application data can also be removed. Do not run it
against a database you have not backed up.

## Repository file map

### Runtime backend

| File | Role |
| --- | --- |
| `app.py` | FastAPI app, database context, startup, API routes, scheduler, and static mount |
| `db_schema.sql` | Current PostgreSQL schema, repeatable migrations, constraints, seed rows, triggers |
| `csv_to_db.py` | Strict extractor CSV importer, existing-row refresh/re-key logic, lineage mapping, and DOI-less ambiguity flag |
| `consensus_engine.py` | Two-human/LLM decision tree and final-row insertion |
| `llm_validator.py` | Gemini prompt, response schema, coercion, retry, error object |
| `source_records_service.py` | Source Records queries, review edits, versions, duplicate decisions |
| `email_templates.py` | Inline HTML/plaintext templates of every email |

### Synchronization, export, and maintenance

| File | Role |
| --- | --- |
| `sync_csv.py` | Staged extractor download, immutable archive, snapshot safety comparison, import, atomic promotion, and verification |
| `extractor_maintenance.py` | Locked sync → orphan report → retire routine, database copy of each imported snapshot, and unified audit log |
| `sync_sources.py` | Gated insert-only Google entry-sheet synchronization |
| `transform_sources.py` | Source Records cleaning/dedup/projection CSV transform |
| `export_validated.py` | Validated CSV and manual-reference report, OpenAlex citation cache |
| `backfill_oa_work_ids.py` | Batched OpenAlex work-ID lookup for `unvalidated` with matching propagation into `validated` |
| `backfill_quote_source.py` | Dry-by-default quote-source classification on `validated` |
| `backfill_flora_history.py` | Dry-by-default dataset size history from published flora.csv versions |
| `backfill_author_orcids.py` | Dry-by-default refresh of cached author lists, with their ORCIDs |
| `publish_flora.py` | Stored FLoRA dataset to `output/` for the repository copy (Publish FLoRA workflow) |
| `update_originals.py` | Dry-by-default raw original-reference refresh by `pair_id` |
| `update_outcomes.py` | Outcome/type/quote refresh for untouched rows |
| `find_orphans.py` | Read-only summary of database records absent from the current resolved CSV |
| `db_migrate.py` | Legacy `pairs/coders/judgements` copier |
| `db_reset.py` | Interactive destructive truncate utility |
| `fetch_oa.py` | Unpaywall cache refresh for static/open-access links |
| `build_static.py` | Static demo JSON generator |

### Frontend

| File | Role |
| --- | --- |
| `docs/index.html` | All login, update, onboarding, game, admin, modal, history, assignment, and inbox markup |
| `docs/dataset.html` | Public data report: FLoRA size over time, with source records behind a toggle |
| `docs/app.js` | Online/static API adapter, state, rendering, validation gates, buffering, admin and Source Records UI |
| `docs/style.css` | Entire responsive visual system |
| `docs/favicon.svg` | Application icon, also referenced by email HTML |
| `docs/updates.json` | Version-1 returning-user update cards |
| `docs/pairs.json` | Generated static normal-mode dataset |
| `docs/hard_pairs.json` | Generated static hard-mode dataset |
| `docs/onboarding.json` | Generated/decorated onboarding dataset |
| `docs/_config.yml` | GitHub Pages/Jekyll exclusion for `superpowers/` |

The HTML loads Google Fonts plus CDN copies of canvas-confetti, marked, and
Chart.js. Online deployments therefore depend on those public CDNs for the
associated presentation features.

### Input, output, and caches

| File/path | Meaning |
| --- | --- |
| `extracted.csv` | Small root dataset used by static generation, not the nightly database source |
| `onboarding.json` | Curated root onboarding source |
| `oa_cache.json` | Checked-in Unpaywall UI-link cache |
| `oa_ref_cache.json` | Checked-in OpenAlex citation cache for export |
| `data/extracted_latest.csv` | Last candidate whose import, atomic promotion, and post-promotion byte verification all completed |
| `data/extracted_YYYYMMDDTHHMMSSZ_<run-id>.csv` | Immutable extractor snapshots; exclusive creation adds a numeric suffix on an exact collision |
| `data/validated_export.csv` | Committed generated validated export |
| `data/needs_manual_refs.csv` | Committed generated manual-reference queue |
| `output/flora_entry_sheets.csv` | Generated Source Records transform |
| `snapshots/` | Ignored local Source Records payload snapshots; workflow artifacts in CI |
| `data.db` | Ignored local legacy SQLite artifact; current app does not read it |

The repository currently tracks multiple dated CSV snapshots and the generated
exports. Large data diffs are therefore possible after branch changes or scheduled
work; inspect them separately from source changes.

### Configuration and deployment

| File | Role |
| --- | --- |
| `.env.example` | Environment template; includes the explicit extractor branch |
| `requirements.txt` | Unpinned minimum Python package versions, except a temporary `opentelemetry-api<1.46` bound (FastAPI 0.165 telemetry breaks with 1.46) |
| `runtime.txt` | Python 3.12 runtime declaration |
| `Procfile` | Single Uvicorn web process using host `0.0.0.0` and `$PORT` |
| `sources.yml` | Authoritative entry-sheet registry and promoted-field mapping |
| `.github/workflows/daily-export.yml` | 04:00 UTC export-and-commit job |
| `.github/workflows/sync-sources.yml` | 03:00 UTC source sync/transform/artifact job |
| `.gitignore` | Ignores secrets, virtualenv, caches, local SQLite, snapshots, and `.claude` |

### Tests

| File | Current coverage focus |
| --- | --- |
| `tests/test_consensus_engine.py`, `test_consensus_axes.py` | Consensus, uncertainty, paired quote/source selection, reproduction axes, senior decisions, and LLM branches |
| `tests/test_csv_to_db.py`, `test_current_extractor_contract.py`, `test_study_identifiers.py` | Strict CSV contract, importer identity, refresh/re-key behavior, study numbers, lineage, URL fallbacks, and DOI-less originals |
| `tests/test_reproduction_judgement.py`, `test_reproduction_axes.py` | Browser/API/schema reproduction-axis contract, evidence, type conversion, and history rendering |
| `tests/test_integrity_fixes.py`, `test_validated_identity.py` | Concurrent completion guards, migration mapping/status, explicit validated duplicate merge, source constraints, and export/backfill integrity |
| `tests/test_skip_history.py` | Skip audit/escalation, modal behavior and wording, draft preservation, server-issued failure stamps, and automatic-release isolation |
| `tests/test_skip_serving_database.py` | Skipped records come last for the validator who skipped them, against a real PostgreSQL (opt-in) |
| `tests/test_sync_csv.py`, `test_extractor_maintenance.py`, `test_extractor_snapshots.py` | Download/archive safety, snapshot thresholds, promotion verification, stage gates, fail-fast behavior, advisory locks, timeout, logs, the retire gate, and the database copy of each snapshot |
| `tests/test_llm_validator.py`, `test_quote_source.py` | Structured LLM responses, canonical vocabularies, uncertainty, malformed/error retry, quote-source normalization, the browser suggestion's parity with `quote_source_for`, and when a source is recorded in an admin's name |
| `tests/test_audit_regressions.py`, `test_extractor_vocab.py`, `test_console_encoding.py`, `test_transform_outcomes.py` | Cross-file regression contracts, shared vocabulary/schema parity, Windows console safety, and Source Records transformation |
| `tests/__init__.py` | Empty package marker |

### Documentation and historical material

| File | Status |
| --- | --- |
| `docs/README.md` | This implementation-based project guide |
| `docs/PROJECT.md` | Detailed validator/admin and maintenance narrative updated with the current workflow |
| `docs/SOURCE_RECORDS.md` | Detailed Source Records design and operating notes |
| `docs/SETUP.md` | Deployment-focused setup and environment guide |
| `docs/ARCHITECTURE.md` | High-level runtime, transaction, maintenance, and database architecture |
| `docs/CSV_SCHEMA.md` | Extractor-oriented historical schema; Stage 4 describes an obsolete Flask/SQLite design |
| `docs/VALIDATION_DB_SCHEMA.md` | Current validation-table schema and migration behavior, including skip and automatic-failure audits |
| `docs/STAGE4_VALIDATE.md` | Historical Stage 4 integration material |
| `docs/FLoRA_Preparation_Pipeline.r` | Downstream/historical R preparation pipeline |
| `docs/superpowers/specs/...` | Dated design specification, not runtime code |
| `docs/superpowers/plans/...` | Dated implementation plan, not runtime code |

Other tracked tooling includes a local `frontend-design` agent skill and
`skills-lock.json`. `node_modules/playwright*` is vendored, but this repository
has no root `package.json` or Playwright config. First-party Playwright browser
checks are in `tests/test_*_ui.cjs`.
Treat vendored package code as third-party. `.DS_Store` is a tracked operating
system artifact and has no runtime role.

The root `README.md` provides contributor orientation; there is no root license file in the current tree. This
file is the existing project README under `docs/`.

## Testing and verification

Install development dependencies through the same requirements file, then run:

```bash
python -m pytest -q
```

The ordinary pytest suite uses mocked cursors and external calls rather than live
PostgreSQL or Gemini services. Run `python -m pytest --collect-only -q` to inspect
the current test inventory.

No `.env` is needed: `tests/conftest.py` sets `DATABASE_URL` to a placeholder before
anything is imported, so a `.env` holding the production URL is never loaded into a
test run. Tests that need a real PostgreSQL are skipped unless
`FLORA_TEST_DATABASE_URL` names a local server they may create throwaway databases on.

Useful focused commands:

```bash
python -m pytest -q tests/test_consensus_engine.py
python -m pytest -q tests/test_csv_to_db.py
python -m pytest -q tests/test_llm_validator.py
python -m pytest -q tests/test_sync_csv.py
python -m pytest -q tests/test_skip_history.py
node --check docs/app.js
```

The ordinary pytest tests do not exercise FastAPI routes end to end against a real
PostgreSQL database or live Gemini/OpenAlex/GitHub/Google Sheets services. The
first-party Playwright checks launch Chromium with intercepted requests and
fixtures. Run the relevant scripts separately for frontend changes, for example
`node tests/test_pipeline_ui.cjs`; install Chromium once with
`npx playwright install chromium`. Most transaction, migration, importer, export,
source-transform, and admin contracts are regression-tested with mocked cursors
or source-level checks. Passing tests are useful evidence, not a substitute for staging
the PostgreSQL schema and critical user journeys.

For database changes, also apply `db_schema.sql` to a temporary PostgreSQL
database and test representative inserts/updates. SQLite cannot validate the
PostgreSQL JSONB, partial indexes, triggers, `FILTER`, `LATERAL`, UUID, or locking
behavior used here.

## Deployment notes

The declared process is:

```text
web: uvicorn app:app --host 0.0.0.0 --port $PORT
```

Before deployment:

1. create a database backup;
2. set all production secrets, especially `ADMIN_PASSWORD`;
3. confirm `GITHUB_BRANCH` points at the intended extractor contract;
4. run `csv_to_db.py --dry-run` against the exact CSV;
5. inspect schema/import logs from a staging database;
6. run pytest and `node --check`;
7. use one app worker unless the scheduler is externalized;
8. verify `unvalidated`, queue-slot counts, `submission_failure_releases`, and
   admin login after startup; and
9. verify an actual Gemini consensus call before accepting validator traffic.

Application startup executes `db_schema.sql` idempotently. This working tree adds
`submission_failure_releases`; deploy/restart the backend before relying on the
new browser recovery flow and confirm the table and its two indexes exist. The
default stamp TTL is safe for the current retry window; set
`SUBMISSION_FAILURE_STAMP_TTL_MINUTES` explicitly if operations require a
different value. Old frontends cannot forge a new automatic-failure event because
`/api/skip` rejects the legacy reason, while new frontends against an old backend
retain pending work because no server stamp is returned.

### Rolling deployment and `/api/skip`

This release adds `reason_code` to `/api/skip`. Both directions of version skew
are handled, so no downtime window or forced reload is required:

| Situation | Behaviour |
| --- | --- |
| Old page → new backend | `reason_code` is optional and defaults to `prefer_another`, the only intent the old skip dialog offered. The record is released normally. Rejecting it with 422 would have been destructive: the old page clears its local draft *before* calling `/api/skip`, so a failed release loses unsent work and leaves the record claimed. |
| New page → old backend | The old backend answers `{"skipped": true}` with no `reason_recorded`. The page then reports only "Record skipped." instead of claiming the reason, comment, or restricted-access routing was stored. The record is still released. |
| Reload timing | `index.html` is served with `Cache-Control: no-cache, must-revalidate`, and its `app.js` / `style.css` links carry a `?v=<content hash>`. A changed asset gets a new URL and is fetched on the next load; an unchanged one keeps its URL and stays cached. |

The legacy default cannot distort operations: `prefer_another` never requires a
comment and never counts toward the issue-based escalation that surfaces records
in the admin Skipped panel. Once no old page can still be open, the default may
be removed and `reason_code` made required again.

Use HTTPS at the reverse proxy. The application sets no secure session cookie
because it has no session system. Database connections are opened per operation;
set provider connection limits and timeouts accordingly.

The in-process CSV sync writes into the checked-out filesystem. On an ephemeral
host those archives disappear on restart and are not committed by the app. The
database remains the durable imported state, while the latest local file may not.

The GitHub export workflow needs `contents: write` and a `DATABASE_URL` repository
secret. The Source Records workflow needs `DATABASE_URL` but does not request
write permission because it uploads artifacts rather than committing output.

## Security and current limitations

This section records important properties of the current implementation so they
are not mistaken for guarantees.

### Authentication and secrets

**The one that still matters:**

- **Validator sign-in does not prove mailbox ownership.** A handle plus the
  address on the account opens a session, and the email that follows is only a
  notice. Handles are public on the leaderboard, so anyone who guesses a
  validator's address can act as them. This is a deliberate choice recorded in
  `login()` and in PROJECT.md section 19, not an oversight; the fix is one
  endpoint away, since `auth_links` already implements single-use emailed links.

**Resolved, listed so old reports are not read as current:**

- No endpoint accepts `coder_id` from the caller; identity is a server-issued
  session in an `HttpOnly; Secure; SameSite=Lax` cookie, stored only as a digest.
- Sessions expire (validators 30 days, admins 12 hours) and are individually
  revocable. Logout, a password change, and admin deletion all revoke at once.
- Admin passwords are Argon2id hashes. The derived `sha256(password + suffix)`
  bearer token is gone, so two admins with the same password no longer share one.
- Cross-site state-changing requests are refused, and sign-in attempts are
  throttled per identifier and per client address.
- There is no fallback admin password: an empty `admins` table with no
  `ADMIN_PASSWORD` fails startup rather than seeding a known account.

**Not done:** multi-factor authentication for trusted administrators. Admin
authentication is a single factor, so a leaked password is the whole defence
gone — and a trusted admin can create and delete other admins.

### Data integrity and concurrency

- Ordinary and assigned submissions lock their claim and conditionally complete
  only an open row before points are awarded. Skip, senior rejection, stale-slot
  reaping, and automatic failure release use the same record-before-queue lock
  order to avoid double credit and request/reaper deadlocks.
- The API rejects contradictory type corrections and validates/canonicalizes
  reproduction axes. Consensus keeps each chosen quote paired with its own source.
- Admin **Resolve** returns a structured conflict when its validated identity
  collides. The administrator must explicitly merge the duplicate into the
  existing survivor; the action is stored in `validated_record_merges`, and a
  resolve race uses `DO NOTHING` rather than overwriting the survivor.
- The ordinary **Approve** path and automatic publication also use `DO NOTHING` for
  the same identity key, so neither overwrites a validated record. Approve answers a
  collision with an HTTP 409 that points to Mark as Resolved, which keeps the explicit
  merge the only way to join two records.
- Source Records axes are constrained and normalized before transformation.
  Unknown combinations are reported rather than silently published as internally
  contradictory raw values.
- These guarantees are covered mainly with mocked/source-level tests. Verify
  PostgreSQL constraints, trigger order, and concurrent requests in staging after
  schema changes.

### Import, migration, and synchronization

- Nightly maintenance stages the candidate separately, validates schema/vocabulary
  and resolved identities, blocks zero-resolved or excessive-removal snapshots,
  imports first, atomically promotes second, verifies exact promoted bytes, and
  records a run-scoped Part 1 completion marker. Orphan stages cannot run after an
  incomplete Part 1 or failed report.
- Same-day archives use UTC timestamp plus maintenance run ID, so later syncs do
  not erase earlier evidence. On ephemeral hosts those files still require a
  persistent volume if rollback history must survive pod replacement.
- Existing pair IDs refresh extractor-owned fields and metadata; re-keying uses
  `(work_id, original_rank)`. Study numbers, lineage, full-text provenance,
  OpenAlex identity, independent axes, and axis evidence all have destinations.
- Bootstrap checks importer exit status. Blank axes bind as SQL `NULL` in both the
  importer and `update_outcomes.py`. Legacy migration aborts malformed JSON, maps
  validators by handle, and routes fully occupied migrated records to admin review.
- OpenAlex backfill synchronizes both `unvalidated` and existing `validated` rows
  in one transaction.
- The extractor maintenance pipeline has a PostgreSQL advisory lock and child
  timeouts across workers/pods. Other in-process APScheduler jobs are still
  instantiated per web worker, so one worker remains the recommended deployment
  unless those auxiliary schedules are externalized.
- Running `csv_to_db.py` directly validates one file but does not compare it with
  the previous snapshot. Use `sync_csv.py` or `extractor_maintenance.py` for the
  audited recurring workflow (sync, report, retire).

### Coverage and operations

- The ordinary suite does not provide live FastAPI+PostgreSQL integration coverage.
  First-party browser checks use Chromium with intercepted requests and fixtures.
  External-service and most database behavior is mocked or checked at the
  SQL/source-contract level.
- Requirements use lower bounds rather than a lock file, so future installs can
  resolve materially different dependency versions.
- `GET /api/health` does not check the database, scheduler, Gemini, Resend, GitHub,
  Google Sheets, or successful import freshness.
- Dated material under `docs/superpowers/`, `STAGE4_VALIDATE.md`, and parts of
  `CSV_SCHEMA.md` describe obsolete SQLite/Flask or pre-migration behavior. Read
  this implementation guide and current code before copying historical commands.

## Troubleshooting

### The app fails immediately with `DATABASE_URL`

`app.py` reads `os.environ["DATABASE_URL"]` during import. Ensure `.env` is in the
repository root and the URL is a direct PostgreSQL URI. Test it independently
before starting Uvicorn.

### Startup is slow or changes the database unexpectedly

Every import of `app.py` executes the complete schema and starts the scheduler.
`--reload` and multiworker operation can repeat startup. Check process count and
use one worker for diagnosis.

### Fresh deployment shows no validation records

Check startup output from the `csv_to_db.py` subprocess. Bootstrap uses
`check=True`, so a failed seed import should fail application startup rather than
silently serving an empty deployment. The bundled archived snapshot is replayed
with `--allow-legacy-schema`; normal current CSV imports remain strict. If there
is no subprocess output, first confirm `data/extracted_latest.csv` exists. Run the
importer manually with `--dry-run`, inspect required headers, vocabulary, resolved
identity, and lineage, then run the real import and query:

```sql
SELECT COUNT(*) FROM unvalidated;
SELECT validator_slot, COUNT(*) FROM validation_queue GROUP BY validator_slot;
```

For each clean import, the three slot counts should match imported record count.

### CSV import rolls back

The whole run is transactional. Read the first importer/schema error rather than
the final rollback line. Current pre-write checks reject missing Stage-3 columns,
unknown vocabulary, blank or duplicate resolved `pair_id`s, missing numeric
replication work IDs, unstable DOI-less original identity, and ambiguous
`(work_id, original_rank)` re-keys. Legacy reproduction spellings are normalized,
and blank axes bind as SQL `NULL`. Dry-run validates the file contract and
identity but does not execute PostgreSQL constraints or triggers.

### A recurring import does not update a record

Current imports refresh extractor-owned raw fields and metadata for an existing
`pair_id` while preserving human summaries and `final_*` decisions. If nothing
changed, confirm that the row is resolved, the intended `pair_id` is present, and
the sync used the expected branch/file. If `pair_id` changed, inspect `work_id`
and `original_rank`; the importer re-keys only one unambiguous source-slot match.
Do not delete validated work merely to force a reimport.

### “My Judgements” shows no reproduction axes

The list and detail APIs now return independent computation/robustness axes; detail
also returns each axis's extracted, corrected, and final quote/source evidence.
Confirm the record's effective type is `reproduction`, restart the backend so
`db_schema.sql` has added the axis columns, and hard-refresh the frontend to avoid
an older cached `docs/app.js`. A genuinely uncoded axis remains blank.

### Static mode appears on the live site

The browser switches to static mode when `./api/leaderboard` fails. Open that URL
directly and inspect HTTP/proxy routing. Static mode can appear even while the
HTML itself is served correctly.

### Gemini records stay in `need_review`

Inspect `unvalidated.llm_validator`. An `error` key qualifies the row for the
00:22 UTC retry. A successful but uncertain/disagreeing result intentionally
stays for human/admin review and is not retried nightly.

### Source Records freshness is red or stale

Inspect the latest `source_sync_runs` rows and workflow logs. Typical gate errors
are an unpublished sheet returning HTML, renamed/missing headers, row count below
the configured floor, malformed UUIDs, duplicated sheet UUIDs, or a display
counter collision. Existing rows are left intact after gate failure.

### DOI metadata enrichment reports an OSF rate limit

Enrichment tries each request up to three times. It honours `Retry-After` in
seconds or as an HTTP date and defers the lookup if the wait exceeds 60 seconds.
If OSF still returns HTTP 429, the run defers that lookup and the remaining
OSF lookups. It saves completed metadata and reports how many lookups were
deferred. The enrichment step fails so final preparation waits for a successful
run. The next scheduled run retries previously unchecked references. If you
used `--retry-missing` to recheck a cached miss, use it again to retry that
deferred lookup.

### Source transform has blank reproduction outcomes

Run `python transform_sources.py --stats-only`. It prints unmapped
or invalid values before refusing to write. For a reproduction, correct the
underlying `source_records.outcome_computation` or `outcome_robustness` value to a
codebook category; there is no `reproduction_outcome_map`. For a replication,
add or repair a deliberate `outcome_alias` row, review the resulting vocabulary,
and rerun.

### OpenAlex IDs or references are missing

Use `backfill_oa_work_ids.py --dry-run` for work IDs and inspect
`oa_ref_cache.json` for export-reference errors. DOI corrections deliberately
clear stale work IDs. The real backfill updates `unvalidated` and synchronizes
matching missing IDs into existing `validated` rows in the same transaction; if
an export remains blank, verify that the validated DOI still matches the paper
identity used for the backfill.

### Removing records

Records are removed only by the retire stage, and only those flora-extractor lists
in `data/retired_pairs.csv` that nobody has worked on; each is archived whole in
`retired_records` first, so it can be restored. Nothing is deleted because it is
merely absent from the CSV: most such records are validated work the extractor
withholds on purpose. `find_orphans.py` summarises them read-only. Avoid
`db_reset.py` unless the entire validation dataset and validator accounts are
intended to be truncated and a verified backup exists.

## Versioned FLoRA Zenodo releases

See [FLoRA Zenodo releases](FLORA_ZENODO_RELEASES.md) for offline bundle assembly,
record changelogs, citation/DOI consistency, sandbox testing and the manually approved
production command. This is separate from the daily repository publication.
