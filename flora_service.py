"""flora_service.py — data layer for the FLoRA tab.

The tab shows the *product*: `transform_sources.build()` output, with the stable
`flora_id` from `flora_records` attached and the corrections editors made to FLoRA
records applied (flora_edits.py). Nothing is materialised — the dataset is derived
from source_records on demand, so it can never drift from the records the Source
Records tab shows. This tab is where records are corrected; source records are not.

Transport-agnostic like source_records_service: cursors in, plain dicts out.

WHY A CACHE
-----------
A build of some 3,000 records takes seconds (about 10 on a laptop, December 2026), so
the frame is cached and reused until the underlying tables actually change, detected
by a cheap signature query (row counts plus the latest updated_at) rather than a timer:
a correction saved here, a sync or a duplicate ruling shows up immediately instead of
after an arbitrary delay. Every save pays for one build; a batch of changes
(flora_batch.py) for one between them all.

The build's two big inputs — every source row, and every cached work_metadata
row with its abstract — are cached separately, each keyed on only the signature
fields of its own table. A preprint ruling, an exclusion or a registry refresh
changes the signature but neither input, so it re-runs the build in memory
instead of re-downloading both tables. Before this, reviewing the preprint queue
pulled the whole dataset out of the database once per click.

The cache is per process. Several pods each keep their own; they agree because
they derive from the same rows.
"""
import threading
from datetime import datetime, timedelta, timezone
from typing import NamedTuple

import numpy as np
import pandas as pd

import bibliographic_helpers
import entry_checks
import flora_edits
import flora_registry
import preprint_dedup
import transform_sources
import final_export
from validate_flora import POSSIBLE_PROBLEM, PROBLEM

# Columns the grid shows. The heavy ones (abstract_r, the quotes) are fetched only
# when a single record is opened, and are always present in the export.
LIST_COLUMNS = [
    "flora_id", "export_id", "source_display_id",
    "type", "source",
    # oa_work_id_* rides with the DOI it was resolved from, on both sides. It is the
    # identifier for papers OpenAlex knows but a DOI lookup cannot reach directly,
    # and it is the only id on a row whose DOI is a placeholder.
    "doi_o", "oa_work_id_o", "ref_o",
    "doi_r", "oa_work_id_r", "url_r", "ref_r",
    "outcome",
    # Which fields an editor corrected on this record, if any (flora_edits.py).
    "edited_fields",
    # Outcomes its merged source rows disagree on, until a correction settles it.
    "outcome_conflict",
]

SORT_COLUMNS = {
    "flora_id": "flora_id",
    "source_display_id": "source_display_id",
    "type": "type",
    "source": "source",
    "doi_o": "doi_o",
    "doi_r": "doi_r",
    "outcome": "outcome",
}

_cache = {"signature": None, "files": None, "frame": None, "dedup_log": None,
          "rows_key": None, "rows": None, "metadata_key": None, "metadata": None}
_lock = threading.Lock()


class _Signature(NamedTuple):
    """One probe's reading. Still a tuple, so two probes compare field by field."""
    n_source: object
    max_updated: str
    n_ruled: object
    n_flora: object
    n_excluded: object
    registry_updated: str
    n_metadata: str
    metadata_updated: str
    references_updated: str
    exclusions: str
    aliases: str
    dedup_decisions: str
    source_versions: str = "None"
    metadata_versions: str = "None"
    edits: str = "None"

    def rows_key(self) -> tuple:
        """What transform_sources.load() reads: source_records, nothing else."""
        return self.n_source, self.max_updated, self.n_ruled, self.source_versions

    def metadata_key(self) -> tuple:
        """The database half of what enrich_works.load_metadata() reads:
        work_metadata. The files it merges in are keyed separately."""
        return (self.n_metadata, self.metadata_updated, self.references_updated,
                self.metadata_versions)


def _signature(cur) -> _Signature:
    """Cheap 'has anything changed' probe.

    Counts plus the newest updated_at. A sync or a duplicate ruling bumps
    updated_at or the count, a registry refresh bumps the flora count, and a saved
    change grows the change log — so every way the dataset can change moves this.

    updated_at alone is not enough for the two big tables. NOW() is a
    transaction's START time, so a long sync that commits after a reviewer's
    quicker edit lands with an older updated_at and leaves the maximum where it
    was. The xmin sums move on every committed insert or update however long it
    ran, which matters now that those tables are cached separately.
    """
    cur.execute(
        """
        SELECT (SELECT COUNT(*) FROM source_records)                AS n_source,
               (SELECT MAX(updated_at) FROM source_records)         AS max_updated,
               (SELECT COUNT(*) FROM source_records
                 WHERE duplicate_status IS NOT NULL)                AS n_ruled,
               (SELECT COUNT(*) FROM flora_records)                 AS n_flora,
               (SELECT COUNT(*) FROM transform_exclusions)          AS n_excluded,
               (SELECT MAX(last_seen_at) FROM flora_records)        AS registry_updated,
               (SELECT COUNT(*) FROM work_metadata)                 AS n_metadata,
               (SELECT MAX(fetched_at) FROM work_metadata)          AS metadata_updated,
               (SELECT MAX(reference_checked_at) FROM work_metadata) AS references_updated,
               (SELECT SUM(xmin::text::bigint) FROM source_records) AS source_versions,
               (SELECT SUM(xmin::text::bigint) FROM work_metadata)  AS metadata_versions,
               (SELECT md5(string_agg(row_to_json(e)::text, '' ORDER BY row_to_json(e)::text))
                  FROM transform_exclusions e) AS exclusions_signature,
               (SELECT md5(string_agg(row_to_json(a)::text, '' ORDER BY row_to_json(a)::text))
                  FROM outcome_alias a) AS aliases_signature,
               -- DOI order too: keep_1 names doi_1, so a re-ruling that stores the
               -- pair the other way round changes the outcome with the same action.
               (SELECT md5(string_agg(concat_ws('|', pair_key, side, doi_1, doi_2, action),
                                      '' ORDER BY pair_key))
                  FROM preprint_dedup_decisions) AS dedup_decisions_signature,
               -- Changes made to FLoRA records: exactly which ones are visible. A
               -- count and the newest id are not enough, because a save rolled back
               -- after its rebuild can leave the cache with a set of changes whose
               -- count and maximum another committed set later has too.
               (SELECT md5(string_agg(change_id::text, ',' ORDER BY change_id))
                  FROM flora_record_changes) AS edits_signature
        """
    )
    row = cur.fetchone()
    return _Signature(row["n_source"], str(row["max_updated"]), row["n_ruled"],
            row["n_flora"], row["n_excluded"],
            *(str(row.get(field)) for field in ("registry_updated", "n_metadata",
              "metadata_updated", "references_updated", "exclusions_signature", "aliases_signature",
              "dedup_decisions_signature", "source_versions", "metadata_versions",
              "edits_signature")))


def _current(cur) -> "tuple[pd.DataFrame, list]":
    """The cached build: the frame, and the preprint dedup log that came with it."""
    signature = _signature(cur)
    # The seed and manual-reference files load_metadata() merges in. Checked on
    # every request like the signature: a stat per file, no database traffic.
    files = bibliographic_helpers.reference_files_version()
    metadata_key = (signature.metadata_key(), files)
    with _lock:
        if (_cache["signature"] == signature and _cache["files"] == files
                and _cache["frame"] is not None):
            return _cache["frame"], _cache["dedup_log"]
        rows = _cache["rows"] if _cache["rows_key"] == signature.rows_key() else None
        metadata = _cache["metadata"] if _cache["metadata_key"] == metadata_key else None

    if rows is None:
        rows = transform_sources.load(cur)
    if metadata is None:
        from enrich_works import load_metadata          # local: avoids an import cycle
        metadata = load_metadata(cur)
    frame = transform_sources.build(cur, verbose=False, rows=rows, metadata=metadata)
    # Taken before the joins below: attrs are metadata, and the review queue must
    # not depend on whether a later frame operation carries them along.
    dedup_log = list(frame.attrs.get("preprint_dedup_log") or [])
    # The same for what an exclusion made here works from (flora_exclusions.py): the
    # rows feeding each record, what step 3 matches each row on, the rows step 0 left
    # out for an exclusion of one record, the rows a replication-side ruling dropped
    # (and what for), and the rows whose identifiers were corrected, which step 6c
    # checks against the exclusions again.
    # Shared, not copied: every filter and page of the tab would otherwise deep-copy
    # these dicts of one entry per source row. Nothing changes them after the build.
    feeders = {key: transform_sources.SharedAttr(frame.attrs.get(key) or {})
               for key in ("merged_record_ids", "exclusion_keys", "record_exclusions",
                           "ruled_out", "identifier_edits")}
    frame = flora_registry.attach_ids(cur, frame)
    frame = _attach_merged_ids(cur, frame)
    frame = flora_edits.apply(cur, frame)
    frame = _attach_outcome_conflicts(frame)
    # Pinned on the cached frame too, so a caller holding the frame reads the log of
    # that same build — not whatever a concurrent build left in the cache since.
    frame.attrs["preprint_dedup_log"] = dedup_log
    frame.attrs.update(feeders)

    with _lock:
        _cache["signature"] = signature
        _cache["files"] = files
        _cache["frame"] = frame
        _cache["dedup_log"] = dedup_log
        _cache["rows_key"] = signature.rows_key()
        _cache["rows"] = rows
        _cache["metadata_key"] = metadata_key
        _cache["metadata"] = metadata
    return frame, dedup_log


def dataset(cur) -> pd.DataFrame:
    """The prepared FLoRA dataset with flora_id attached. Read-only."""
    return _current(cur)[0]


def work_titles(cur, dois) -> dict:
    """{doi: the title a record with that DOI gets, None for one not looked up yet}, from
    the metadata the cached build was made with."""
    dataset(cur)
    with _lock:
        metadata = _cache["metadata"]
    found = {doi: metadata.get(bibliographic_helpers.normalise_key(doi)) or {} for doi in dois}
    return {doi: transform_sources.clean_text(work.get("title"), one_line=True) or None
            for doi, work in found.items()}


def source_rows(cur) -> pd.DataFrame:
    """transform_sources.load(cur): the build's input rows, shared with the cached
    build while source_records has not changed. For a reader that needs the rows
    rather than the build (manual_records works out where a row will land).

    Only in a transaction that has not written to source_records: rows read after
    an uncommitted write would be cached, and outlive a rollback."""
    cur.execute(
        """
        SELECT (SELECT COUNT(*) FROM source_records)                AS n_source,
               (SELECT MAX(updated_at) FROM source_records)         AS max_updated,
               (SELECT COUNT(*) FROM source_records
                 WHERE duplicate_status IS NOT NULL)                AS n_ruled,
               (SELECT SUM(xmin::text::bigint) FROM source_records) AS source_versions
        """
    )
    row = cur.fetchone()
    # The same reading as _Signature.rows_key(), so the two caches are one.
    key = (row["n_source"], str(row["max_updated"]), row["n_ruled"], str(row["source_versions"]))
    with _lock:
        if _cache["rows_key"] == key and _cache["rows"] is not None:
            return _cache["rows"]
    rows = transform_sources.load(cur)
    with _lock:
        _cache["rows_key"] = key
        _cache["rows"] = rows
    return rows


# The corrections that settle an outcome clash: a replication's outcome, or either
# axis a reproduction's outcome is derived from (a reproduction's editor offers no
# `outcome` field, so its edited_fields never name one). Settling a clash in the record
# stores the outcome chosen, or the one shown, as such corrections
# (flora_edits.confirm_outcome).
_OUTCOME_FIELDS = {"outcome", "outcome_computation", "outcome_robustness"}


def _attach_outcome_conflicts(frame):
    """`outcome_conflict`: the outcomes its duplicate source rows gave ("failed |
    uninformative") where no rule settled them (preprint_dedup.NEEDS_DECISION). The
    build marks the record itself, so a DOI rewritten later, a placeholder DOI or a
    neighbour ruled distinct cannot move the mark. The Conflicts filter lists these
    until the outcome is corrected or confirmed in this tab."""
    frame = frame.copy()
    column = preprint_dedup.CONFLICT_COLUMN
    if column not in frame.columns:
        frame[column] = None
        return frame
    edited = (frame["edited_fields"] if "edited_fields" in frame.columns
              else pd.Series(None, index=frame.index))
    frame[column] = [
        None if pd.isna(mark) or _OUTCOME_FIELDS & set(str(fields or "").split()) else mark
        for mark, fields in zip(frame[column], edited)]
    return frame


def _attach_merged_ids(cur, frame):
    """Add the display_ids the dedup collapsed into each row, as one searchable string.

    Without this, the 314 absorbed source records are a dead end: someone reads
    REPL-000481 in the Source Records tab, searches for it here, finds nothing, and
    concludes the record was dropped — when in fact its content is in the product
    under the id of the row that absorbed it.

    Not a grid column: it is for finding a row, not for reading.
    """
    if frame.empty:
        return frame
    cur.execute(
        """
        SELECT f.primary_source_record_id::text AS sid,
               string_agg(s.display_id, ' ' ORDER BY s.display_id) AS merged
        FROM flora_records f
        JOIN source_records s ON s.record_id = ANY(f.merged_source_record_ids)
        GROUP BY f.primary_source_record_id
        """
    )
    mapping = {r["sid"]: r["merged"] for r in cur.fetchall()}
    frame = frame.copy()
    frame["merged_display_ids"] = frame["source_record_id"].map(mapping)
    return frame


def invalidate() -> None:
    """Drop the cached frame and its inputs. For tests and for a caller that knows
    it just wrote."""
    with _lock:
        for key in _cache:
            _cache[key] = None


def _cell(value):
    """One frame cell as something the JSON encoder will accept.

    Both endpoints that hand a frame row to FastAPI have to come through here,
    because a frame carries two kinds of value the response layer refuses:

    * MISSING TEXT. pandas 3 stores a `str` column's missing values as NaN, and
      `DataFrame.where(cond, None)` cannot put a None into one — the float comes
      straight back out. Starlette's JSONResponse serialises with
      `allow_nan=False`, so a single missing DOI turned the whole page into a 500
      rather than into a null.
    * NULLABLE NUMERICS. Int64/Float64 columns (author_overlap and its percentage)
      hand back np.int64/np.float64, which jsonable_encoder cannot encode at all.

    Checked in that order: a numpy scalar is unwrapped first so that np.float64
    NaN is then recognised as missing.
    """
    if isinstance(value, np.generic):
        value = value.item()
    try:
        if value is None or pd.isna(value):
            return None
    except (TypeError, ValueError):
        # pd.isna on a list or an array answers element-wise, which is not a
        # question about this cell. Nothing in the grid is a container today; this
        # only stops a future column from raising here.
        return value
    return value


def _open_findings(cur) -> dict:
    """entry_checks.open_by_record, read once per request and shared by the filters,
    the counts and the list's chips. Empty without a cursor: the tests that hand the
    tab a bare frame have no database."""
    return entry_checks.open_by_record(cur) if cur is not None else {}


def _flagged(frame: pd.DataFrame, findings: dict, test) -> pd.Series:
    """Which rows have open findings that `test` accepts."""
    ids = {flora_id for flora_id, found in findings.items() if test(found)}
    return frame["flora_id"].isin(ids)


def _apply_filters(frame: pd.DataFrame, filters: dict,
                   findings: "dict | None" = None) -> pd.DataFrame:
    out = frame
    findings = findings or {}

    if filters.get("type"):
        out = out[out["type"] == filters["type"]]

    if filters.get("source"):
        out = out[out["source"] == filters["source"]]

    if filters.get("outcome"):
        out = out[out["outcome"] == filters["outcome"]]

    # Rows the registry has not reached yet. Worth being able to find: it means a
    # sync landed rows and no refresh has run since.
    if filters.get("unregistered"):
        out = out[out["flora_id"].isna()]

    # Records whose merged source rows disagree on the outcome: a person decides.
    if filters.get("conflict"):
        out = (out[out["outcome_conflict"].notna()] if "outcome_conflict" in out.columns
               else out.iloc[0:0])

    # Records an editor has corrected, to review what was changed.
    if filters.get("edited"):
        out = (out[out["edited_fields"].notna()] if "edited_fields" in out.columns
               else out.iloc[0:0])

    # Records the entry checks flag (entry_checks.py), by level or by one check,
    # leaving out findings marked "Not a problem".
    if filters.get("problems"):
        out = out[_flagged(out, findings, lambda found: found[PROBLEM])]
    if filters.get("possible_problems"):
        out = out[_flagged(out, findings, lambda found: found[POSSIBLE_PROBLEM])]
    if filters.get("check"):
        out = out[_flagged(out, findings, lambda found: filters["check"] in found["checks"])]

    search = (filters.get("search") or "").strip()
    if search:
        cols = ["flora_id", "export_id", "source_display_id", "doi_o", "doi_r", "ref_o", "ref_r",
                # A W-id pasted from OpenAlex finds its row, which is most of the
                # point of carrying the id at all.
                "oa_work_id_o", "oa_work_id_r",
                # So a source id that was collapsed into another row still finds it.
                "merged_display_ids"]
        cols = [c for c in cols if c in out.columns]
        mask = False
        for col in cols:
            mask = mask | out[col].astype(str).str.contains(search, case=False, na=False, regex=False)
        out = out[mask]

    return out


def list_records(cur, filters: dict, sort: str = "", direction: str = "asc",
                 page: int = 1, per_page: int = 50) -> dict:
    frame = dataset(cur)
    findings = _open_findings(cur)
    filtered = _apply_filters(frame, filters, findings)

    sort_col = SORT_COLUMNS.get(sort)
    if sort_col:
        filtered = filtered.sort_values(
            sort_col, ascending=(str(direction).lower() == "asc"),
            na_position="last", kind="stable",
        )

    page = max(1, int(page))
    per_page = max(1, min(int(per_page), 200))
    start = (page - 1) * per_page

    window = filtered.iloc[start:start + per_page]
    records = [
        {key: _cell(value) for key, value in row.items()}
        for row in window.reindex(columns=LIST_COLUMNS).to_dict("records")
    ]
    # The row's chip: how many open findings it has at each level.
    for record in records:
        found = findings.get(record["flora_id"])
        record["open_findings"] = ({level: found[level] for level in (PROBLEM, POSSIBLE_PROBLEM)}
                                   if found else None)

    import flora_exclusions                         # local: it imports this module
    return {
        "records": records,
        "total": int(len(filtered)),
        "page": page,
        "per_page": per_page,
        "counts": {**counts(frame, findings),
                   # Drives the badge on the tab's review button, so nobody has to
                   # open the queue to learn whether it is empty.
                   "preprint_pending": len(preprint_dedup.unresolved(
                       frame.attrs.get("preprint_dedup_log") or [])),
                   # Exclusions made in this tab, for the Excluded chip. Not records
                   # of the frame: an excluded record is not in it. None without a
                   # cursor, as _open_findings.
                   "excluded": flora_exclusions.count(cur) if cur is not None else None},
    }


def counts(frame: pd.DataFrame, findings: "dict | None" = None) -> dict:
    findings = findings or {}
    return {
        "all_records": int(len(frame)),
        "replications": int((frame["type"] == "replication").sum()),
        "reproductions": int((frame["type"] == "reproduction").sum()),
        "unregistered": int(frame["flora_id"].isna().sum()),
        # Rows the published export drops for want of a title (the notebook's
        # Step 10). Counted here rather than filtered out: this grid is where
        # someone fixes them, and a row hidden here is a row nobody fixes.
        "untitled": len(frame) - len(transform_sources.drop_untitled(frame)),
        "edited": (int(frame["edited_fields"].notna().sum())
                   if "edited_fields" in frame.columns else 0),
        "conflicts": (int(frame["outcome_conflict"].notna().sum())
                      if "outcome_conflict" in frame.columns else 0),
        # Records, not findings: what the Problems and Possible problems filters show.
        "problems": int(_flagged(frame, findings, lambda found: found[PROBLEM]).sum()),
        "possible_problems": int(_flagged(frame, findings,
                                          lambda found: found[POSSIBLE_PROBLEM]).sum()),
        "sources": sorted(frame["source"].dropna().unique().tolist()),
        "outcomes": sorted(frame["outcome"].dropna().unique().tolist()),
    }


# Raised by update_record() and restore_record(); re-exported so callers need
# only this module.
RecordNotFound = flora_edits.RecordNotFound
VersionConflict = flora_edits.VersionConflict

# The entry checks' findings (entry_checks.py), for the record view and "Not a
# problem"; re-exported for the same reason.
FindingNotFound = entry_checks.FindingNotFound
dismiss_finding = entry_checks.dismiss
undismiss_finding = entry_checks.undismiss
check_runs = entry_checks.last_runs
checks_summary = entry_checks.summary


def check_findings(cur, record: dict) -> list:
    """The open findings about a record from get_record(), dismissed ones included.
    By its FLoRA ID, which the findings are kept by, whichever ID opened it."""
    return entry_checks.findings_for(cur, record["flora_id"]) if record.get("flora_id") else []


def find_record(frame, flora_id: str) -> "tuple[dict, dict] | None":
    """Find a row and its underlying values for corrected fields in one build."""
    if frame.empty:
        return None
    matched = frame["flora_id"] == flora_id
    if "export_id" in frame:
        matched = matched | (frame["export_id"] == flora_id)
    match = frame[matched]
    if match.empty:
        return None
    row = {key: _cell(value) for key, value in match.iloc[0].items()}
    derived = (frame.attrs.get("flora_edits") or {}).get(row.get("export_id")) or {}
    return row, derived


def find_records(frame, flora_ids) -> dict:
    """find_record() for many ids of one frame, reading it once: {id: (row, derived)},
    without the ids that are not in it."""
    if frame.empty:
        return {}
    positions = {}
    for position, ids in enumerate(zip(*(frame[column] for column in ("flora_id", "export_id")
                                         if column in frame))):
        for found in ids:
            positions.setdefault(found, position)
    wanted = {flora_id: positions[flora_id] for flora_id in flora_ids if flora_id in positions}
    edits = frame.attrs.get("flora_edits") or {}
    records = {}
    for flora_id, row in zip(wanted, frame.iloc[list(wanted.values())].to_dict("records")):
        row = {key: _cell(value) for key, value in row.items()}
        records[flora_id] = row, edits.get(row.get("export_id")) or {}
    return records


def _find(cur, flora_id: str) -> "tuple[dict, dict] | None":
    return find_record(dataset(cur), flora_id)


def get_record(cur, flora_id: str) -> "dict | None":
    """One full row, every column. Used by the detail panel."""
    found = _find(cur, flora_id)
    return found[0] if found else None


def editing(cur, record: dict) -> "dict | None":
    """The editor's view of a record from get_record(), or None for a row the
    registry has not given a published id yet: changes are keyed on it."""
    if not record.get("export_id"):
        return None
    found = _find(cur, record["export_id"])
    return flora_edits.editing_info(cur, record, found[1] if found else {})


def _changed(cur, flora_id: str, change) -> dict:
    """Run one change against the record as the tab shows it, then write what it
    altered through to flora_data. The source records are not touched."""
    found = _find(cur, flora_id)
    if found is None:
        raise RecordNotFound(flora_id)
    before, derived = found
    result = change(before, derived)
    result["published"] = False
    result["warnings"] = []
    if result["change_id"]:
        # Rebuilt in this transaction, which already sees the new change, so the
        # values that follow from it (a title brought in by a corrected DOI) are
        # the ones written.
        after = _find(cur, before["export_id"])
        result["published"] = bool(after) and flora_edits.publish(cur, before, after[0])
        moved = set(result.get("changed_fields", [])) | set(result.get("reverted_fields", []))
        # The type too: the duplicate steps only compare records of one type.
        if after and moved & {"type", "doi_o", "doi_r", "url_r"}:
            result["warnings"] = flora_edits.duplicate_warnings(dataset(cur), after[0])
    return result


def update_record(cur, flora_id: str, fields: dict, revert: list, version: int,
                  admin: dict, notes: "dict | None" = None) -> dict:
    """Save an editor's changes to one FLoRA record: one row of its change log, and
    its row in flora_data rewritten. This tab shows it at once (the change log is
    part of the cache signature), and so does the public API."""
    return _changed(cur, flora_id, lambda record, derived: flora_edits.save(
        cur, record, derived, fields, revert, version, admin, notes))


def restore_record(cur, flora_id: str, change_id: int, version: int,
                   admin: dict, note: str = "") -> dict:
    """Put a FLoRA record back as it was right after one change in its log, or as
    derived before any change (change_id 0)."""
    return _changed(cur, flora_id, lambda record, derived: flora_edits.restore(
        cur, record, derived, change_id, version, admin, note))


def confirm_outcome(cur, flora_id: str, version: int, admin: dict, note: str = "",
                    outcome: "str | None" = None) -> dict:
    """Settle an outcome clash: confirm the outcome shown, or choose another of the
    outcomes its duplicates gave (flora_edits.confirm_outcome)."""
    return _changed(cur, flora_id, lambda record, derived: flora_edits.confirm_outcome(
        cur, record, derived, version, admin, note, outcome))


def change_type(cur, flora_id: str, new_type: str, fields: dict, version: int,
                admin: dict, notes: "dict | None" = None) -> dict:
    """Change a FLoRA record between replication and reproduction: one row of its
    change log, and its row in flora_data rewritten (flora_edits.change_type)."""
    return _changed(cur, flora_id, lambda record, derived: flora_edits.change_type(
        cur, record, derived, new_type, fields, version, admin, notes))


def merged_sources(cur, flora_id: str) -> list:
    """Source records collapsed into this row, for the detail panel."""
    cur.execute(
        """
        SELECT s.display_id, s.source, s.doi_o, s.doi_r, s.outcome
        FROM flora_records f
        JOIN source_records s ON s.record_id = ANY(f.merged_source_record_ids)
        WHERE f.flora_id = %s OR f.export_id = %s
        ORDER BY s.display_id
        """,
        (flora_id, flora_id),
    )
    return [dict(r) for r in cur.fetchall()]


def export_csv(cur, filters: dict) -> str:
    """Every row matching the filter, all columns, as CSV text.

    Column order is the FLoRA output contract — the same order transform_sources
    writes — so this file and the nightly artifact are interchangeable rather than
    subtly different.
    """
    frame = transform_sources.drop_untitled(
        _apply_filters(dataset(cur), filters, _open_findings(cur)))
    if not frame.empty and (
        "export_id" not in frame or "export_position" not in frame
        or frame["export_id"].map(final_export.text).eq("").any()
        or frame["export_position"].isna().any()
    ):
        raise ValueError("Run the pipeline before exporting: some records do not yet have permanent IDs.")
    # The FLoRA output contract (output_cols in the R notebook), with abstract_r,
    # the reproduction axes and our provenance ids kept after it. Also drops
    # merged_display_ids, which is a search helper and not part of the contract.
    ordered = transform_sources.to_output_shape(frame)
    # Explicit newline: pandas otherwise picks the platform line ending, so the same
    # export would differ between a Windows dev box and the Linux server. A served
    # file should not depend on which machine produced it.
    return final_export.csv_text(ordered)


def history(cur, window_days: int = 400) -> dict:
    """The dataset-size series for the public page.

    Reads counts only — never builds the frame. This is served unauthenticated, so
    it must stay cheap and must expose nothing but aggregate totals: no identifiers,
    no references, no reviewer information.

    ONE ROW PER CALENDAR DAY, NOT PER RUN
    -------------------------------------
    flora_dataset_history has a row only for days something happened. Plotting those
    rows directly puts Aug 10, Aug 14 and Aug 21 at equal spacing on the x-axis,
    which makes a quiet fortnight look like the same elapsed time as a busy day and
    misstates every slope on the chart. So the series is filled out to a real daily
    calendar:

    `source_rows`  is computed for every day as the number of source records whose
                   first_seen_at falls on or before it. source_records is insert-only
                   and first_seen_at never moves, so this is exact for days no run
                   touched — it is a count, not an interpolation. NULL before the first
                   record arrived: nothing was being ingested yet, which is not zero.

    `total_rows`   is carried forward from the last run. The published dataset only
                   changes when the pipeline regenerates it, so on a day with no run
                   it genuinely still held the previous run's count. It stays NULL
                   before the first recorded run rather than being extended backwards:
                   today's exclusion and deduplication rules did not exist then, and
                   applying them to an older set of rows would produce a number that
                   was never true on that day.

    `replications` / `reproductions` are recorded with the total at every run, and
                   are carried and withheld exactly as it is.

    `measured_by`  says where a total came from: "pipeline" (this site's run),
                   "flora.csv" (the row count of fred-data's output/flora.csv
                   published that day, backfilled for the days before this pipeline
                   existed: from 20 Jan 2026, by backfill_flora_history.py from git
                   history, a pull request's kept history and fred-data's README
                   update log) or "fred-data" (the same, from the old fred-data
                   pipeline's root flora.csv, 11 Nov 2025 - 13 Jan 2026).

    The old pipeline's last count is not carried forward: its flora.csv left the
    repository root that day, and output/flora.csv first appeared on 20 Jan 2026.
    The days up to the next count stay NULL, a stretch with no counts. Every other
    day after a count carries it, flora.csv days included, as between pipeline runs.

    `latest` also names, over the whole history rather than the capped `daily`
    window: `launched_on`, the day the validator opened (its first account), and
    `launch_total_rows`, the dataset size in force at the end of that day;
    `first_counted_on`, the first day with a dataset size (the page shades the
    fred-data pipeline's era from it to the launch); `pipeline_from`, the
    first pipeline count after flora.csv counts (None without flora.csv counts); and
    `no_counts_from` / `no_counts_until`, the first and last day of that stretch
    with no counts (None without one).
    """
    cur.execute(
        """
        WITH bounds AS (
            SELECT LEAST(
                       (SELECT MIN((first_seen_at AT TIME ZONE 'UTC')::date) FROM source_records),
                       (SELECT MIN(recorded_on) FROM flora_dataset_history),
                       (NOW() AT TIME ZONE 'UTC')::date
                   ) AS first_day,
                   GREATEST(
                       (SELECT MAX(recorded_on) FROM flora_dataset_history),
                       (NOW() AT TIME ZONE 'UTC')::date
                   ) AS last_day
        ),
        calendar AS (
            SELECT generate_series(first_day, last_day, INTERVAL '1 day')::date AS day
            FROM bounds
        ),
        arrivals AS (
            SELECT (first_seen_at AT TIME ZONE 'UTC')::date AS day, COUNT(*) AS n
            FROM source_records
            GROUP BY 1
        ),
        first_arrival AS (
            SELECT MIN((first_seen_at AT TIME ZONE 'UTC')::date) AS day FROM source_records
        )
        SELECT c.day,
               CASE WHEN f.day IS NULL OR c.day < f.day THEN NULL
                    ELSE COALESCE(SUM(a.n) OVER (ORDER BY c.day), 0)::int
               END AS source_rows,
               h.total_rows,
               h.replications,
               h.reproductions,
               CASE WHEN h.total_rows IS NULL THEN NULL
                    ELSE COALESCE(h.measured_by, 'pipeline') END AS measured_by,
               (SELECT (MIN(created_at) AT TIME ZONE 'UTC')::date FROM validators) AS launched_on,
               -- Derived from total_rows, NOT from the row existing.
               -- flora_dataset_history also holds SEEDED days: backfill_source_history
               -- writes recorded_on + source_rows, and no total, for every past day
               -- source records arrived on. Those are days the pipeline did not run,
               -- so the carry-forward below fills their total in — and keying this on
               -- the row's existence would then publish that carried figure as a
               -- reading, which is the one thing this page must not do.
               h.total_rows IS NOT NULL AS was_run
        FROM calendar c
        CROSS JOIN first_arrival f
        LEFT JOIN arrivals a ON a.day = c.day
        LEFT JOIN flora_dataset_history h ON h.recorded_on = c.day
        ORDER BY c.day
        """
    )
    rows = [dict(r) for r in cur.fetchall()]

    old = [r["day"] for r in rows if r["was_run"] and r.get("measured_by") == "fred-data"]
    last_old = old[-1] if old else None
    after_old = next((r["day"] for r in rows if r["was_run"] and last_old
                      and r["day"] > last_old), None)
    carried = None
    for r in rows:
        if r["total_rows"] is not None:
            carried = r
        elif carried is not None and carried["day"] != last_old:
            r["total_rows"] = carried["total_rows"]
            r["replications"] = carried["replications"]
            r["reproductions"] = carried["reproductions"]
            r["measured_by"] = carried.get("measured_by")

    series = [{
        "date": str(r["day"]),
        "total_rows": r["total_rows"],
        # The split exists at most where the total does. A seeded day reads 0 here,
        # not NULL (the columns default to 0), and "0 replications" on a day nothing
        # was measured is a figure that was never true. A count with no type
        # recorded (the old pipeline's) stores NULL and passes it through.
        "replications": r["replications"] if r["total_rows"] is not None else None,
        "reproductions": r["reproductions"] if r["total_rows"] is not None else None,
        "source_rows": r["source_rows"],
        # The chart draws every day; the table marks which of them is a reading
        # rather than a day the previous reading still stood for.
        "measured": r["was_run"],
        "measured_by": r.get("measured_by") if r["total_rows"] is not None else None,
    } for r in rows]

    # Month-end: where each month finished, which is the value that was true at the
    # end of it. A monthly mean would smooth away the step changes that are the whole
    # shape of this series. The current month reports today.
    by_month = {}
    for point in series:
        by_month[point["date"][:7]] = point
    monthly = [{"month": month, **point} for month, point in sorted(by_month.items())]

    last = rows[-1] if rows else None
    launched = last.get("launched_on") if last else None
    at_launch = next((r for r in rows if r["day"] == launched), None)
    counted = [r for r in rows if r["was_run"]]
    pipeline_from, saw_csv = None, False
    for r in counted:
        if r.get("measured_by") == "flora.csv":
            saw_csv = True
        elif saw_csv:
            pipeline_from = r["day"]
            break
    no_counts = None
    if after_old and (after_old - last_old).days > 1:
        no_counts = (last_old + timedelta(days=1), after_old - timedelta(days=1))
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "latest": {
            "date": str(last["day"]),
            "total_rows": last["total_rows"],
            "replications": last["replications"] or 0,
            "reproductions": last["reproductions"] or 0,
            "source_rows": last["source_rows"],
            "measured_on": str(carried["day"]) if carried else None,
            "launched_on": str(launched) if launched else None,
            "launch_total_rows": at_launch["total_rows"] if at_launch else None,
            "first_counted_on": str(counted[0]["day"]) if counted else None,
            "pipeline_from": str(pipeline_from) if pipeline_from else None,
            "no_counts_from": str(no_counts[0]) if no_counts else None,
            "no_counts_until": str(no_counts[1]) if no_counts else None,
        } if last else None,
        # Capped, since the whole history would grow without bound in a public
        # payload. What the page needs from beyond it is in `latest`.
        "daily": series[-window_days:],
        "monthly": monthly,
    }


def stats(cur) -> dict:
    """Headline numbers for the panel above the grid."""
    frame = dataset(cur)
    cur.execute(
        """
        SELECT COUNT(*) FILTER (WHERE retired_at IS NULL) AS live,
               COUNT(*) FILTER (WHERE retired_at IS NOT NULL) AS retired,
               MAX(last_seen_at) AS last_refresh
        FROM flora_records
        """
    )
    registry = dict(cur.fetchone())
    return {
        "rows": int(len(frame)),
        "replications": int((frame["type"] == "replication").sum()),
        "reproductions": int((frame["type"] == "reproduction").sum()),
        "unregistered": int(frame["flora_id"].isna().sum()),
        "registry_live": registry["live"],
        "registry_retired": registry["retired"],
        "last_refresh": registry["last_refresh"],
    }


# ---------------------------------------------------------------------------
# Preprint duplicates: the review queue in the FLoRA tab.
#
# The build detects pairs that may be one paper under two DOIs, typically a
# preprint and its publication. The pairs it could not settle (held with both rows
# kept, or dropped by the default guess) wait here for an admin. A ruling goes into
# preprint_dedup_decisions, which the transform reads on every build: this tab
# reflects it at once, the published CSV at the next pipeline run.
# ---------------------------------------------------------------------------

class PairNotFound(LookupError):
    """The pair is not detected by the current build, so there is nothing to rule on."""


_REVIEW_FIELDS = ("side", "doi_o_group", "title_sim", "resolution", "applied_action",
                  "doi_remove", "doi_keep")
_PAPER_FIELDS = ("doi", "title", "first_author", "year", "is_preprint",
                 "source_display_id", "type", "outcome", "url")


def _lower(value) -> str:
    return "" if _cell(value) is None else str(value).strip().lower()


def _review_item(decision: dict) -> dict:
    """One candidate as a review card needs it: the verdict on the pair, and each
    side as a paper someone can recognise."""
    item = {field: _cell(decision.get(field)) for field in _REVIEW_FIELDS}
    item["pair_key"] = preprint_dedup.pair_key(decision.get("doi_1"), decision.get("doi_2"))
    item["papers"] = []
    for n in (1, 2):
        paper = {field: _cell(decision.get(f"{field}_{n}")) for field in _PAPER_FIELDS}
        paper["is_repository"] = preprint_dedup.is_repository_doi(paper["doi"])
        paper["repository"] = preprint_dedup.repository_kind(paper["doi"])
        paper["position"] = n
        item["papers"].append(paper)
    return item


def preprint_review(cur) -> dict:
    """Pairs awaiting a ruling, and the rulings already made, newest first."""
    _, dedup_log = _current(cur)
    pending = [_review_item(d) for d in preprint_dedup.unresolved(dedup_log)]
    cur.execute(
        """
        SELECT pair_key, side, doi_1, doi_2, action, doi_o_group, title_1, title_2,
               note, decided_by, decided_at
        FROM preprint_dedup_decisions
        ORDER BY decided_at DESC
        """
    )
    decided = [{key: _cell(value) for key, value in dict(row).items()}
               for row in cur.fetchall()]
    return {"pending": pending, "decided": decided, "total_pending": len(pending)}


def decide_preprint_pair(cur, doi_1: str, doi_2: str, action: str,
                         admin_handle: str, note: str = "") -> dict:
    """Record an admin's ruling on a pair the current build detected.

    Only a detected pair can be ruled on: it is what the admin was shown. The
    ruling is stored in the candidate's own DOI order, so keep_1 / keep_2 name the
    same paper here as in the candidates log, whichever order the client sent.
    """
    if action not in preprint_dedup.VALID_ACTIONS:
        raise ValueError("action must be keep_1, keep_2 or keep_both")
    key = preprint_dedup.pair_key(doi_1, doi_2)
    _, dedup_log = _current(cur)
    candidate = next((d for d in dedup_log
                      if preprint_dedup.pair_key(d.get("doi_1"), d.get("doi_2")) == key), None)
    if candidate is None:
        raise PairNotFound(key)
    if not _lower(candidate.get("doi_1")) or not _lower(candidate.get("doi_2")):
        raise ValueError("This pair has a missing DOI and cannot be ruled on here")
    if action != "keep_both" and _lower(doi_1) != _lower(candidate["doi_1"]):
        action = "keep_2" if action == "keep_1" else "keep_1"

    cur.execute(
        """
        INSERT INTO preprint_dedup_decisions
            (pair_key, side, doi_1, doi_2, action, doi_o_group, title_1, title_2,
             note, decided_by)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        ON CONFLICT (pair_key) DO UPDATE
           SET side = EXCLUDED.side, doi_1 = EXCLUDED.doi_1, doi_2 = EXCLUDED.doi_2,
               action = EXCLUDED.action, doi_o_group = EXCLUDED.doi_o_group,
               title_1 = EXCLUDED.title_1, title_2 = EXCLUDED.title_2,
               note = EXCLUDED.note, decided_by = EXCLUDED.decided_by,
               decided_at = NOW()
        """,
        (key, _cell(candidate.get("side")), candidate["doi_1"], candidate["doi_2"],
         action, _cell(candidate.get("doi_o_group")), _cell(candidate.get("title_1")),
         _cell(candidate.get("title_2")), (note or "").strip() or None, admin_handle),
    )
    return {"pair_key": key, "action": action, "decided_by": admin_handle,
            "doi_1": candidate["doi_1"], "doi_2": candidate["doi_2"]}


def undo_preprint_decision(cur, pair_key: str) -> dict:
    """Withdraw a ruling and return what it was, for the audit trail. The pair
    returns to the default rules on the next build, or to the confirmed file's
    ruling if the file has one for it."""
    cur.execute(
        "DELETE FROM preprint_dedup_decisions WHERE pair_key = %s "
        "RETURNING action, doi_1, doi_2, note, decided_by",
        (pair_key,))
    withdrawn = cur.fetchone()
    if withdrawn is None:
        raise PairNotFound(pair_key)
    return dict(withdrawn)
