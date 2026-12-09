# Published-version identifier corrections (fred-data #120)

`published_versions.py` checks the prepared `output/flora.csv`, on both DOI
sides, for journal versions of preprints. It recognises OSF-hosted servers,
bioRxiv/medRxiv, SSRN, Research Square, arXiv, Preprints.org, JMIR preprints,
and generic OSF repository DOIs. OSF projects are not assumed to be preprints.

Validation and ordinary editor replacements also retain outgoing preprint DOIs.
The [fred-data #162 retention audit](https://gist.github.com/LukasWallrich/70e82459b7bf7fe3cf8ee9d98ae058d8/1e83cda029ec0c7574dbd23b179901f519a7d9a2)
documents the affected rows, shared publication bridge and logged backfill.

```sh
python3 published_versions.py
```

## Evidence and confidence

The [OSF API](https://developer.osf.io/) supplies the journal article's DOI as
`attributes.doi` (OSF's article_doi field). Crossref's
[relation metadata](https://www.crossref.org/documentation/schema-library/markup-guide-metadata-segments/relationships/)
is checked in both directions: is-preprint-of/is-version-of on a preprint, and
has-preprint/has-version on journal records found through paginated relation.object
queries. Preprint-to-preprint version relations never count as publication.

An OpenAlex lookup of the preprint DOI can return a work with a different primary
DOI: OpenAlex merges a preprint and its journal article into one work. A journal target
must be verified as a Crossref journal-article or a DataCite JournalArticle.
DataCite is needed for Replication Research articles. A matching bibliography
requires title similarity of at least .90 and matching
first-author surnames against the target's registered bibliography. An explicit
relation or OpenAlex DOI merge with that match is eligible for automatic
resolution. Prefer
the source's Crossref bibliography;
use the input title and authors when it has none. No title-search fallback is
used, and OpenAlex merges to another preprint, repository or dissertation cannot
create a journal candidate.

A renamed title, missing/inconsistent first author, or conflicting journal
targets requires review and has no automatic action. OpenAlex merges count as
links because a December 2026 check on FLoRA found them as reliable as explicit
relations and far more complete. Of 188 preprint-server DOIs, OpenAlex linked 103
to another version and Crossref relations 44. The 41 linked by both agreed. For
111 preprints already recorded as aliases, OpenAlex merged 83 with the recorded
journal DOI and contradicted none. Every renamed or author-mismatched merge
inspected (52) was a genuine version. OpenAlex sometimes names a repository copy
(Cambridge Apollo, ZORA, BORIS) as the published version, which the journal-article
check rejects. Renamed papers may need manual verification of the
source and publisher bibliographies. The two shortened cited-author lists in the
seven-case audit remain review-only in the routine; their separately approved
corrections document the manual verification.

## Automatic resolution

```sh
# Preview against the current database; no changes.
python3 resolve_publication_versions.py
# Apply only the verified subset.
python3 resolve_publication_versions.py --apply
# Materialize queued merges through normal preparation and validation.
python3 prepare_flora.py --output-dir output --network-minutes 5
```

Automatic resolution requires one journal target, an OSF, Crossref or OpenAlex link,
title similarity >= .90, and consistent nonblank first-author surnames (ignoring
case and diacritic differences). It rechecks
the current record against that bibliography before applying anything. Any API
lookup failure prevents all automatic writes for that run. Human preprint rulings
and confirmed-file decisions take priority; reviewer-confirmed distinct rows are
never merged automatically. Pairs whose absorbed record has editor corrections
to content or outcomes also require review, so those corrections cannot be lost.

A standalone version uses the existing FLoRA correction log to update doi_o/r
and append its previous identifier to alt_identifier_o/r. Both versions under
the same other DOI and study type use preprint_dedup_decisions and the existing
pair merger at final preparation. The resolver never bypasses that validation
gate to publish a newly rebuilt dataset. The publisher record leads, absorbed source IDs and aliases are
retained, and outcome/quote conflicts follow existing merge rules. Replication
and reproduction records, and reports targeting different originals, are not
collapsed. A previously corrected DOI's preserved preprint alias can still
identify a pair that needs merging.

`auto_eligible=yes` appears in the discovery and per-record review CSVs. The
standalone discovery command itself remains read-only; the resolver recomputes
candidates from the live database and applies the eligible subset. Renamed and
conflicting records stay in the review artifact.

A candidate whose journal target is the record's other paper is never applied:
the row pairs a study with its own earlier version, as FLORA-000430 paired a
replication with its own preprint as the original. It is listed for review, and
correct_publication_identifiers.py refuses such a correction.

The existing FLoRA editor can undo corrections. To reverse an automatic merge, or keep a
standalone preprint after reverting its correction, add an explicit `keep_both`
ruling for the DOI pair to `cache/confirmed_preprint_duplicates.csv` and rerun
preparation. This prevents automatic reapplication. Withdrawing a ruling in the
Preprint duplicates tab alone does not preserve that override.

## Preprint aliases for journal articles

`preprint_aliases.py` works in the other direction. For each journal DOI in
FLoRA, on either side, it reads the OpenAlex work and takes the preprint-server
DOIs listed among its locations. Generic OSF, repository and Cold Spring Harbor
journal DOIs are not preprints. An alias is added to alt_identifier_o/r
automatically only when the preprint's own registration (Crossref, else
DataCite) matches the record: title similarity >= .90 and the same first-author
surname. The one exception is OSF versions: _v1/_v2 DOIs and the unversioned DOI
name versions of one preprint, and reference lists cite them individually. Once
one version matches (or is already recorded), every version DOI OpenAlex lists is
added, so downstream users need not normalise versions. DOIs OpenAlex does not
list are never constructed.

OSF itself lists a preprint's versions. For every OSF preprint DOI a record side
already has (doi_o/r or alt_identifier_o/r), the job reads
`api.osf.io/v2/preprints/{guid}/versions/` and adds the other version DOIs OSF
reports. For example, VAL-000385 cites `10.31234/osf.io/ezp6d_v1` and gains
`10.31234/osf.io/ezp6d_v2`. DOIs are never built from the _vN pattern, so the
unversioned DOI, which OSF does not report, is not added. A version is added
automatically only when OSF reports it accepted (every published version checked
on PsyArXiv, SocArXiv and the unmoderated OSF Preprints is "accepted"), not
withdrawn, with a registered DOI (`preprint_doi_created`), under a DOI prefix the
record side already uses; anything else goes to review. The journal DOI that OSF
serves as `attributes.doi` is never an alias. OSF version lists are refreshed after
seven days. At most 30 new lists are requested per run (`--max-osf-lookups`), and
after one request fails no new ones are made that run; cached lists are still used.

```sh
# Preview from the release CSV; writes output/preprint_alias_candidates.csv.
python3 preprint_aliases.py
# Live database: add the automatic subset through the editor's change log.
python3 preprint_aliases.py --apply
```

Statuses in the candidate CSV: `auto` (added on --apply), `review` (renamed,
another first author or a failed lookup; for OSF versions, withdrawn, not accepted,
no registered DOI, or listed under another DOI prefix), `deferred` (another record
cites the preprint as its DOI, on either side, so the pair is a duplicate for the
published-version resolver; for OSF versions also when records cite different
versions of one preprint as their DOI), and `self_pair` (OpenAlex or OSF lists the
row's original and replication as versions of one paper, including through the
other side's aliases or another OSF version; the row needs a person's check). An
alias both sources propose gets one row, OpenAlex's. Aliases are written with
actor `automation:preprint-aliases` and can be reverted in the FLoRA editor; OSF
versions are noted as "Versions OSF lists for the recorded preprint".

In the December 2026 check, 17 of 340 randomly sampled journal DOIs (5%) had a
preprint OpenAlex knew and FLoRA did not record, and every inspected candidate
was a genuine version. New OpenAlex lookups are capped at 1,000 per scheduled run,
so the first pass over FLoRA's roughly 4,700 journal DOIs takes about five nights.
Journal articles published more than three years ago are looked up once and not
refreshed, because a new preprint version is then unlikely; more recent ones are
refreshed after 30 days. A failed lookup skips only its DOI.

## Apply changes through the FLoRA correction log

The companion `output/published_version_candidates.corrections.csv` has one row
per FLoRA record and DOI side. It contains record_id, flora_id, side (o/r),
old_identifier, new_doi, confidence, evidence, evidence_url, note, and approved.
The exported review CSV leaves approved blank; automatic eligibility is separate
from manual approval. Review the evidence and set approved=yes only
for corrections you approve. Weaker candidates require manual verification before
a reviewer can attest to high confidence in an approved CSV.

```sh
# Dry run: validate every approved row and show the exact edits.
python3 correct_publication_identifiers.py output/published_version_candidates.corrections.csv --admin-handle "$USER"
# Apply the reviewed batch in one transaction.
python3 correct_publication_identifiers.py output/published_version_candidates.corrections.csv --admin-handle "$USER" --apply
```

DATABASE_URL is required. The script uses flora_service.update_record, hence the
same flora_edits.save audit log, concurrency checks, exclusion checks, metadata
rebuild and live publication as the editor. It changes doi_o/r and appends the old
identifier to alt_identifier_o/r, preserving existing aliases. URL-only I4R
reports can use their handle as old_identifier. If the journal DOI is already
primary, a missing preprint alias can still be added. An already-correct record
is a no-op; stale identifiers or concurrent edits abort the whole batch.

Missing target reference metadata is fetched before applying corrections; failure
to obtain a title aborts the transaction. The script verifies the stored live
fields before committing. The log retains every field's before/after values,
actor, timestamp and note. Record IDs, source rows and dedup decisions stay intact.
Normal subsequent pipeline builds reapply these corrections and enrich their DOIs
through flora_edits.identifier_values.

For an administrator without a local database connection, Publish FLoRA has an
explicit workflow_dispatch checkbox, apply_approved_identifier_corrections. It
applies only the reviewed cache/approved_publication_corrections.csv, using the
existing database secret, and records github-actions plus the triggering actor.
The checkbox defaults to false. A second manual option, resolve_published_versions, runs automatic resolution against the live database.
The approved file contains the seven verified recent cases, the two
user-specified fixtures, and 36 corrections from fred-data #179: preprints, OSF
projects, theses and working papers whose journal version the routine does not
check (OSF projects and repository DOIs are not assumed to be preprints). Each was
found by a Crossref title and first-author search and checked against the Crossref
record. A thesis keeps its own DOI, with the journal article in alt_identifier_r
(data/corrections/fred_data_179_fields.csv): its outcome is coded from the thesis,
and the article can differ in sample and analysis. Candidates that need a person's judgement, and versions that already exist
as another record, are listed in data/corrections/fred_data_179_published_version_review.csv
and are not applied. Rows marked `superseded` are skipped: their record was later merged
into one that already carries the DOI. Subsequent runs safely skip already-correct records.

## Schedule, cache and failure handling

Sync entry sheets runs automatic resolution and then preprint aliases after
enrichment and ID assignment, before final preparation and validation. The alias
candidates are uploaded as their own 90-day artifact, and the resolver's two
candidate CSVs and status JSON as another. Set OPENALEX_MAILTO to
supply the contact address in the generic client user-agent. Requests run serially
at least .5 seconds apart, with bounded retries and Retry-After handling.
Cooldowns longer than 60 seconds are reported as failed lookups without waiting
or retrying before the provider permits; both seconds and HTTP dates are supported. Resolver
responses including 404/410 misses expire after seven days. The alias job keeps
them for 30 days (indefinitely for journal articles over three years old) and
OSF version lists for seven days.
Transient failures are not cached as absence. Actions cache preserves successful results between runs.
Discovery failures remain visible in logs and the status artifact and do not block
a validated release. Failed automatic batches roll back; review-only candidates
never enter the automatic write path.

The alias job logs discovery and apply separately. Discovery closes its read
transaction before contacting providers. When aliases are saved, one transaction
appends the editor log entries, rebuilds the dataset once for the batch, and
updates the affected rows in the published table. A retry skips aliases already
recorded. The registry refresh only updates a primary source ID when the survivor
changes, so routine refreshes can run alongside the alias log's foreign-key checks.

See the [10 November census and seven-case list](https://gist.github.com/LukasWallrich/70e82459b7bf7fe3cf8ee9d98ae058d8/1e83cda029ec0c7574dbd23b179901f519a7d9a2)
and its evidence CSVs. Seda et al. remains a negative control with no journal
candidate. No Google Sheet is involved.
