"""flora_exclusions.py — take a FLoRA record out of FLoRA from the FLoRA tab, and
bring it back.

An admin excludes a record in one of three ways, each a set of transform_exclusions
rows that carry the admin's handle and the record's IDs (flora_id, export_id):

- "This record only": one row for each source row the record is built from, its own
  and those merged into it, whatever their source (source_record_id; for a row
  validated on this website also its entry, entry_record_id), and for each row a
  replication-side preprint ruling dropped in favour of those (attrs["ruled_out"]).
  The build's step 0 drops those rows before anything else, so nothing else leaves
  FLoRA. It runs before the rulings: without the rows they dropped, those would come
  back as records of their own.
- "This pair only": one row for each pair (doi_o, doi_r) its rows carry.
- "The whole replication paper": one row for each replication paper (doi_r, or url_r
  for a report without a DOI). The build's step 3 drops the rows these two match.

The record leaves the FLoRA tab at once. The public data (Download full CSV, the
public API, flora.csv) changes at the next pipeline run, which retires its FLoRA ID.
Restore deletes the rows: the record is back in the tab at once, under the same
FLoRA ID, and public at the next run.

THIS RECORD ONLY
----------------
It works through the exclusion, never through the source's own tool, so nothing
changes where a row came from: an entry-sheet row stays in Source Records, an entry
validated on this website stays validated in Entries (and in the daily validated
export), a record added by hand stays active, an adjudicated answer stays published
in Disagreements. The preview says so for each row. A validated row is matched by
its entry as well, so the row a resolve in Entries writes for the same entry stays
out. A row entered later with the same identifiers is not excluded: Excluded flags a
record in FLoRA with the identifiers of an excluded row.

PAIR AND PAPER: KEYED ON WHAT STEP 3 SEES, ENTRY SHEETS ONLY
------------------------------------------------------------
Step 3 runs after the confirmed preprint rulings (2b) have rewritten doi_o, and
before the automatic ones (6b) and the corrections made in this tab (6c) change
identifiers again, so it compares neither the sheet's values nor FLoRA's. The build
records each row's step-3 identifiers (attrs["exclusion_keys"]); these exclusions
are keyed on those, and the preview works out from them which records would leave.

They match every row with those identifiers, now and later, so they take out
entry-sheet rows only: a pair or paper validated on this website later would leave
FLoRA while Entries still serves it to validators. One that would reach a row of
another source is refused, naming it, and points to "This record only".

The nightly exclusions sync replaces only the rows of `sheet`, `notebook` and
`notebook-cos` (sync_exclusions.py) and leaves every other row alone, so a handle
with one of those names is refused.

WHO DID IT, KEPT FOR GOOD
-------------------------
Each exclude and each restore also writes one flora_exclusion_log row in the same
transaction: who, when, the reason or note, the rows and the FLoRA IDs. A restore
deletes the transform_exclusions rows and security_events are pruned after a year,
so this log is what still says who excluded a record once it is back. The Excluded
list shows it under History.

Each write takes one rebuild, in its own transaction, and checks it before it
commits: the record has gone, no row of another source has (but the record's own,
excluded "this record only"), and no record the preview did not show has either;
when every exclusion of the write is "this record only", every other record is built
from the same source rows as before (none gone, thinned, merged or back as a record
of its own: _refuse_changed), but those a batch edits. Otherwise nothing is written. A batch of changes
(flora_batch.py) excludes through the same steps (prepare, insert, verify, finish),
with one rebuild for all of its changes.

No FastAPI types here: app.py maps ExclusionRefused to an HTTP response.
"""
from __future__ import annotations

import json
import uuid
from datetime import datetime
from pathlib import Path
from typing import NamedTuple

import numpy as np
import pandas as pd
import yaml

import flora_edits
import flora_service
import source_sync_runner
import transform_sources

# The added_by of the rows the nightly sync replaces. Copied rather than imported:
# sync_exclusions loads .env and the sheet fetcher on import. A test keeps them equal.
SYNCED = ("sheet", "notebook", "notebook-cos")
SCOPES = ("record", "pair", "paper")
REASON_MIN = 3
REASON_MAX = 500
# The records an answer names at most, so an audit event stays under its size limit.
NAMED_MAX = 50
# The History under the Excluded list shows this many actions, newest first. The log
# itself keeps every one.
HISTORY_MAX = 200
REGISTRY_PATH = Path(__file__).parent / "sources.yml"
VALIDATED = "validated"
# A validated row's entry (unvalidated.record_id), which sync_validated.py keeps in raw;
# NULL for every other row. transform_sources.load() reads it the same way.
ENTRY_SQL = ("CASE WHEN source = 'validated' AND raw->>'record_id' <> '' "
             "THEN raw->>'record_id' END")

# How a row of a source that is not an entry sheet is named, and what excluding it
# here does where it came from. An entry sheet is named by its label in sources.yml.
OTHER_SOURCES = {
    "validated": ("validated on this website",
                  "The entry stays validated in Entries and in the daily validated export; "
                  "editing it there does not bring the record back."),
    "manual": ("added by hand",
               "The entry stays active and shows it is excluded. If the entry itself is "
               "wrong, withdraw it under Added by hand instead."),
    "adjudicated": ("an adjudicated answer",
                    "It stays published in Disagreements, and publishing it again does not "
                    "bring it back. If the answer is wrong, withdraw it there instead."),
}
SHEET_ROW_NOTE = "The row stays in Source Records as the sheet has it."
# A row a preprint ruling dropped for this record (_ruled_out_with), before its own note.
RULED_OUT_NOTE = ("Ruled out in Preprint duplicates in favour of this record, so it leaves with "
                  "it; otherwise it would come back as a record of its own.")

EFFECT = ("It leaves the FLoRA tab at once. Download full CSV and the public API change at "
          "the next pipeline run, which retires its FLoRA ID; the repository copy "
          "(output/flora.csv) after the next nightly run. Its source records are not changed, "
          "and Restore brings it back under the same FLoRA ID.")
RESTORE_EFFECT = ("It is back in the FLoRA tab now, and in Download full CSV and the public "
                  "API at the next pipeline run.")


class ExclusionRefused(Exception):
    """A refused request: an HTTP status and a detail {code, message, ...}."""

    def __init__(self, status: int, code: str, message: str, **extra):
        super().__init__(message)
        self.status = status
        self.detail = {"code": code, "message": message, **extra}


_SHEETS = None


def _sheets() -> dict:
    """{key: label} of every source of sources.yml, enabled or not: the entry sheets."""
    global _SHEETS
    if _SHEETS is None:
        registry = yaml.safe_load(REGISTRY_PATH.read_text(encoding="utf-8")) or {}
        _SHEETS = {s["key"]: s.get("label") or s["key"] for s in registry.get("sources") or []}
    return _SHEETS


def sheet_sources() -> frozenset:
    """Every source of sources.yml, enabled or not: the entry sheets. The sources
    that are not sheets (validated, adjudicated, manual) have no entry there."""
    return frozenset(_sheets())


def source_label(source) -> str:
    """What a source row's source is called here: "entry sheet Replications",
    "validated on this website"."""
    if source in OTHER_SOURCES:
        return OTHER_SOURCES[source][0]
    if source in _sheets():
        return f"entry sheet {_sheets()[source]}"
    return f"source {source or 'unknown'}"


def _row_note(source) -> str:
    """What excluding a row of this source does where it came from."""
    if source in OTHER_SOURCES:
        return OTHER_SOURCES[source][1]
    return SHEET_ROW_NOTE if source in _sheets() else "The row stays in Source Records."


def _text(value) -> "str | None":
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return None
    return str(value).strip() or None


def _uuid(value) -> "str | None":
    """A UUID as PostgreSQL writes it, or None for anything else."""
    try:
        return str(uuid.UUID(str(value).strip()))
    except (ValueError, AttributeError, TypeError):
        return None


def clean_reason(reason) -> str:
    text = (_text(str(reason).replace(chr(0), "")) if reason is not None else None) or ""
    if len(text) < REASON_MIN:
        raise ExclusionRefused(422, "reason_required",
                               "Say why it is excluded (at least 3 characters).", field="reason")
    if len(text) > REASON_MAX:
        raise ExclusionRefused(422, "too_long",
                               f"The reason is longer than {REASON_MAX} characters.", field="reason")
    return text


def _check_scope(scope) -> None:
    if scope not in SCOPES:
        raise ExclusionRefused(422, "bad_scope", "Choose this record only, this pair only or the "
                                                 "whole replication paper.")


# ── reading the build ─────────────────────────────────────────────────────────

def _position(frame, flora_id: str) -> "int | None":
    """The record's row in a FLoRA frame, by its FLoRA or CSV ID, as a position (the
    frame's index need not be unique), or None."""
    if frame.empty or not flora_id:
        return None
    matched = frame["flora_id"] == flora_id
    if "export_id" in frame:
        matched = matched | (frame["export_id"] == flora_id)
    hits = np.flatnonzero(matched.to_numpy())
    return int(hits[0]) if len(hits) else None


def _row(frame, flora_id: str):
    position = _position(frame, flora_id)
    return None if position is None else frame.iloc[position]


def _feeders(frame, source_record_id) -> list:
    """The source rows a record is built from: its own and those merged into it."""
    merged = (frame.attrs.get("merged_record_ids") or {}).get(source_record_id)
    return list(dict.fromkeys([str(source_record_id),
                               *(str(m) for m in (merged if isinstance(merged, list) else []))]))


def _owners(frame) -> dict:
    """{source row id: position of the frame row it feeds}."""
    owner = {}
    if frame.empty:
        return owner
    for position, source_record_id in enumerate(frame["source_record_id"]):
        for record_id in _feeders(frame, source_record_id):
            owner.setdefault(record_id, position)
    return owner


def _ruled_out_with(frame, rows, owners: "dict | None" = None) -> list:
    """The source rows a replication-side ruling dropped only for these rows (the
    build's ruled_out: preprint_dedup._note_ruled_out), and those dropped only for them
    in turn. Once the rows leave, each would come back as a record of its own, so an
    exclusion of one record takes them with it. None that feeds a record (`owners`,
    _owners(frame) when not given)."""
    ruled_out = frame.attrs.get("ruled_out") or {}
    if not ruled_out:
        return []
    owners = _owners(frame) if owners is None else owners
    taken, found, more = set(rows), [], True
    while more:
        more = False
        for record_id, kept_by in ruled_out.items():
            if (record_id not in taken and record_id not in owners and kept_by
                    and set(kept_by) <= taken):
                taken.add(record_id)
                found.append(record_id)
                more = True
    return sorted(found)


def _built_from(frame) -> dict:
    """{a record's own source row: the source rows it is built from, as a frozenset}."""
    if frame.empty:
        return {}
    return {str(s): frozenset(_feeders(frame, s)) for s in frame["source_record_id"]}


def _label(row) -> str:
    """How a record is named: its FLoRA ID, or its source row before it has one."""
    return _text(row.get("flora_id")) or _text(row.get("source_display_id")) or "a record"


def _record(row) -> dict:
    return {"label": _label(row), "flora_id": _text(row.get("flora_id")),
            "export_id": _text(row.get("export_id")),
            "source_display_id": _text(row.get("source_display_id")),
            "type": _text(row.get("type")), "doi_o": _text(row.get("doi_o")),
            "doi_r": _text(row.get("doi_r")), "url_r": _text(row.get("url_r"))}


def _proposed(keys, scope: str) -> list:
    """The exclusion rows that remove rows with these step-3 keys. Refuses keys no
    exclusion of that scope can match."""
    rows, seen = [], set()
    for doi_o, doi_r, url_r in keys:
        if scope == "pair":
            # Step 3 matches a pair only with both DOIs: without doi_r nothing would
            # match, and without doi_o the row would take the whole paper.
            if not doi_r:
                raise ExclusionRefused(
                    422, "no_replication_doi",
                    "Its replication has no DOI, so there is no pair to exclude. Choose This "
                    "record only, or the whole replication paper (a report is matched on its link).")
            if not doi_o:
                raise ExclusionRefused(
                    422, "no_original_doi",
                    "It has no original DOI, so there is no pair to exclude. Choose This record "
                    "only, or the whole replication paper.")
            row, seen_as = {"doi_o": doi_o, "doi_r": doi_r, "url_r": None}, ("pair", doi_o, doi_r)
        elif doi_r:
            row, seen_as = {"doi_o": None, "doi_r": doi_r, "url_r": None}, ("doi", doi_r)
        elif url_r:
            row = {"doi_o": None, "doi_r": None, "url_r": url_r}
            seen_as = ("url", transform_sources.norm_url(url_r))
        else:
            raise ExclusionRefused(
                422, "no_identifier",
                "It has neither a replication DOI nor a report link, so no replication paper can "
                "be matched. Choose This record only.")
        if seen_as not in seen:
            seen.add(seen_as)
            rows.append(row)
    return rows


def _matched(keys: dict, exclusions: list) -> set:
    """The rows of {record_id: step-3 key} that step 3 would drop for these
    exclusions, by the same rules (transform_sources.build, step 3)."""
    clean = transform_sources.clean_doi
    pairs = {(clean(e["doi_o"]), clean(e["doi_r"])) for e in exclusions
             if e.get("doi_o") and e.get("doi_r")}
    dois = {clean(e["doi_r"]) for e in exclusions if e.get("doi_r") and not e.get("doi_o")} - {None}
    urls = {transform_sources.norm_url(e["url_r"]) for e in exclusions
            if e.get("url_r") and not e.get("doi_o")} - {None}
    return {record_id for record_id, (doi_o, doi_r, url_r) in keys.items()
            if (doi_r is not None and ((doi_o, doi_r) in pairs or doi_r in dois))
            or (urls and url_r and transform_sources.norm_url(url_r) in urls)}


def _sources(cur, record_ids) -> dict:
    """{record_id: {display_id, source, entry_record_id}} for these source rows."""
    record_ids = sorted(set(record_ids))
    if not record_ids:
        return {}
    cur.execute(f"SELECT record_id::text AS record_id, display_id, source, {ENTRY_SQL} AS "
                "entry_record_id FROM source_records WHERE record_id = ANY(%s::uuid[])", (record_ids,))
    return {row["record_id"]: dict(row) for row in cur.fetchall()}


def _corrected(frame) -> list:
    """[(position, source row id, doi_o, doi_r, url_r)] of the records whose identifiers
    were corrected in this tab, with the corrected ones."""
    edits = frame.attrs.get("identifier_edits") or {}
    if not edits:
        return []
    return [(position, *values) for position, values in enumerate(
                zip(*(frame[column] for column in ("source_record_id", "doi_o", "doi_r", "url_r"))))
            if values[0] in edits]


class Loaded(NamedTuple):
    """What an exclusion is worked out from besides the frame, read once for every
    exclusion of a batch (flora_batch.py)."""
    exclusions: list    # transform_exclusions, oldest first
    sources: dict       # {row id: {display_id, source, entry_record_id}} of every live source row
    owners: dict        # _owners(frame)
    corrected: list     # _corrected(frame)

    @property
    def others(self) -> dict:
        """The live rows that are not from an entry sheet."""
        sheets = sheet_sources()
        return {key: row for key, row in self.sources.items() if row["source"] not in sheets}


def load_list(cur) -> list:
    """Loaded.exclusions."""
    cur.execute("SELECT doi_o, doi_r, url_r, reason, added_by, added_at, flora_id, export_id, "
                "source_record_id::text AS source_record_id "
                "FROM transform_exclusions ORDER BY added_at")
    return [dict(row) for row in cur.fetchall()]


def load(cur, frame, exclusions: list) -> Loaded:
    cur.execute(f"SELECT record_id::text AS record_id, display_id, source, {ENTRY_SQL} AS "
                "entry_record_id FROM source_records WHERE deleted_at IS NULL")
    sources = {row["record_id"]: dict(row) for row in cur.fetchall()}
    return Loaded(exclusions, sources, _owners(frame), _corrected(frame))


def _named(ids, limit: int = 8) -> str:
    ids = list(ids)
    return ", ".join(ids[:limit]) + (f" and {len(ids) - limit} more" if len(ids) > limit else "")


def _corrections(cur, export_id) -> int:
    if not export_id or not flora_edits._table_exists(cur):
        return 0
    cur.execute("SELECT COUNT(*) AS n FROM flora_record_changes WHERE export_id = %s", (export_id,))
    return int(cur.fetchone()["n"])


# ── the preview ───────────────────────────────────────────────────────────────

def _work_out(cur, frame, flora_id: str, scope: str, loaded: "Loaded | None" = None) -> dict:
    """What excluding the record would do on this frame. Raises ExclusionRefused
    for a refusal; nothing is written."""
    target = _position(frame, flora_id)
    if target is None:
        raise ExclusionRefused(404, "not_found",
                               "This record is not in the current FLoRA dataset. Reload the grid.")
    if scope == "record":
        return _work_out_record(cur, frame, target, loaded)
    row = frame.iloc[target]
    sources_of = frame["source_record_id"].tolist()
    keys = frame.attrs.get("exclusion_keys") or {}
    own = {record_id: keys[record_id] for record_id in _feeders(frame, sources_of[target])
           if record_id in keys}
    proposed = _proposed(dict.fromkeys(own.values()), scope)
    matched = _matched(keys, proposed)
    owner = loaded.owners if loaded else _owners(frame)

    reached = {}                                   # position -> its rows this matches
    for record_id in matched:
        if record_id in owner:
            reached.setdefault(owner[record_id], set()).add(record_id)
    # Step 6c drops a row whose corrected identifiers an exclusion matches, so a
    # record corrected onto these identifiers leaves too, whole.
    corrected_out = set()
    for position, source_record_id, *identifiers in (loaded.corrected if loaded
                                                     else _corrected(frame)):
        if transform_sources.matching_exclusion(proposed, *identifiers):
            corrected_out.add(position)
            reached[position] = set(_feeders(frame, source_record_id))
    removed, kept = set(), set()
    for position, rows in reached.items():
        whole = set(_feeders(frame, sources_of[position]))
        (removed if position in corrected_out or whole <= rows else kept).add(position)

    # These match every row with the identifiers, later ones too, so they stay with
    # the entry sheets; "this record only" takes a record whatever its sources.
    rows_reached = set().union(*reached.values()) if reached else set()
    sources = ({r: loaded.sources[r] for r in rows_reached if r in loaded.sources} if loaded
               else _sources(cur, rows_reached))
    others = sorted((s for s in sources.values() if s["source"] not in sheet_sources()),
                    key=lambda s: str(s["display_id"]))
    if others:
        raise ExclusionRefused(
            409, "other_sources",
            "This pair and the whole replication paper take out entry-sheet rows only, and this "
            "would also reach "
            + "; ".join(f"{s['display_id']} ({source_label(s['source'])})" for s in others)
            + ". To take out this record whatever its sources, choose This record only.",
            rows=[{"display_id": s["display_id"], "source": s["source"]} for s in others])
    # A record whose own source row goes while rows merged into it stay is still in
    # FLoRA, built from those, and shows here without its ID until the next run.
    stays = sorted({position for position in kept
                    if sources_of[position] in reached[position] or position == target}
                   | ({target} if target not in removed else set()))
    if stays:
        raise ExclusionRefused(
            409, "not_removed",
            f"{_named(_label(frame.iloc[p]) for p in stays)} would stay in FLoRA, built from "
            "source rows this exclusion does not match. Correct the record, or rule its rows "
            "duplicates in Source Records, instead.")
    others_out = sorted((frame.iloc[p] for p in removed if p != target), key=_label)
    # Records that stay, built from fewer rows: some merged into them go too.
    thinned = sorted(_label(frame.iloc[p]) for p in kept - set(stays))
    return {"scope": scope, "flora_id": _text(row.get("flora_id")),
            "export_id": _text(row.get("export_id")), "record": _record(row),
            "matches_on": proposed, "removes": [_record(r) for r in [row, *others_out]],
            "keeps_fewer_rows": thinned}


def _work_out_record(cur, frame, target: int, loaded: "Loaded | None" = None) -> dict:
    """What "this record only" would do: one exclusion row for each source row the
    record is built from, whatever its source, and for each a preprint ruling dropped
    for it (_ruled_out_with). A row feeds one record, so this one alone leaves;
    verify() checks that on the rebuild."""
    row = frame.iloc[target]
    own = _feeders(frame, frame["source_record_id"].iloc[target])
    ruled = _ruled_out_with(frame, own, loaded.owners if loaded else None)
    feeders = own + ruled
    found = ({r: loaded.sources[r] for r in feeders if r in loaded.sources} if loaded
             else _sources(cur, feeders))
    if any(record_id not in found for record_id in feeders):
        raise ExclusionRefused(409, "plan_changed",
                               "Its source rows have changed since this view of FLoRA was built. "
                               "Reload the grid.")
    matches, rows, entries = [], [], set()
    for record_id in feeders:
        source = found[record_id]["source"]
        entry = _uuid(found[record_id].get("entry_record_id")) if source == VALIDATED else None
        if entry in entries:
            entry = None                            # one exclusion row names an entry
        entries.add(entry)
        match = {"source_record_id": record_id, "entry_record_id": entry,
                 "display_id": found[record_id]["display_id"], "source": source}
        matches.append(match)
        note = _row_note(source)
        rows.append({**match, "source_label": source_label(source),
                     "note": f"{RULED_OUT_NOTE} {note}" if record_id in ruled else note})
    return {"scope": "record", "flora_id": _text(row.get("flora_id")),
            "export_id": _text(row.get("export_id")), "record": _record(row),
            "matches_on": matches, "rows": rows, "removes": [_record(row)],
            "keeps_fewer_rows": []}


def plan(cur, flora_id: str, scope: str) -> dict:
    """What excluding a record would do, from the build the tab shows (no rebuild):
    the exclusion rows it would add, the records that would leave, and a refusal
    when it cannot be done here. Reads only."""
    _check_scope(scope)
    frame = flora_service.dataset(cur)
    try:
        result = _work_out(cur, frame, flora_id, scope)
        refusal = None
    except ExclusionRefused as refused:
        if refused.status == 404:
            raise
        row = _row(frame, flora_id)
        result = {"scope": scope, "flora_id": _text(row.get("flora_id")),
                  "export_id": _text(row.get("export_id")), "record": _record(row),
                  "matches_on": [], "removes": [], "keeps_fewer_rows": [],
                  **({"rows": []} if scope == "record" else {})}
        refusal = refused.detail
    earlier = _earlier(cur, result["flora_id"], result["export_id"])
    if earlier is not None and refusal is None:
        refusal = _stale(earlier).detail
    corrections = _corrections(cur, result["export_id"])
    warnings = []
    if len(result["removes"]) > 1:
        warnings.append(f"{len(result['removes']) - 1} other record"
                        + (" leaves" if len(result["removes"]) == 2 else "s leave")
                        + " with it: " + _named(r["label"] for r in result["removes"][1:]) + ".")
    if result.get("keeps_fewer_rows"):
        warnings.append(f"{_named(result['keeps_fewer_rows'])} stay in FLoRA but lose source rows "
                        "merged into them, which this also matches.")
    if corrections:
        warnings.append(f"It has {corrections} correction" + ("" if corrections == 1 else "s")
                        + ". They stay in its log and apply again if it is restored.")
    if source_sync_runner.active_job_id(cur):
        warnings.append("A pipeline run is queued or running. If it reads the exclusions before "
                        "you exclude, the public data changes at the run after it.")
    return {**result, "refusal": refusal, "warnings": warnings, "corrections": corrections,
            "effect": EFFECT}


# ── excluding and restoring ───────────────────────────────────────────────────

def _lock(cur) -> None:
    """Serialises exclusions made and restored here with each other."""
    cur.execute("SELECT pg_advisory_xact_lock(hashtext('transform_exclusions'), 0)")


def _nonsheet(cur) -> dict:
    """{record_id: display_id} of every live source row not from an entry sheet."""
    cur.execute("SELECT record_id::text AS record_id, display_id FROM source_records "
                "WHERE deleted_at IS NULL AND NOT (source = ANY(%s))", (sorted(sheet_sources()),))
    return {row["record_id"]: row["display_id"] for row in cur.fetchall()}


def _earlier(cur, *ids) -> "dict | None":
    """An exclusion made here before for this record, by its FLoRA or CSV ID."""
    ids = sorted({i for i in ids if i})
    if not ids:
        return None
    cur.execute("SELECT added_by, added_at, source_record_id::text AS source_record_id "
                "FROM transform_exclusions "
                "WHERE flora_id = ANY(%s) OR export_id = ANY(%s) ORDER BY added_at LIMIT 1",
                (ids, ids))
    found = cur.fetchone()
    return dict(found) if found else None


def _stale(earlier: dict) -> ExclusionRefused:
    """An earlier exclusion of a record that is in FLoRA again: it no longer matches."""
    when = earlier.get("added_at")
    day = when.date().isoformat() if isinstance(when, datetime) else str(when or "")[:10]
    who = (f"An earlier exclusion of this record (by {earlier.get('added_by') or 'someone'}"
           + (f" on {day}" if day else "") + ")")
    if earlier.get("source_record_id"):
        return ExclusionRefused(
            409, "stale_exclusion",
            who + " no longer takes it out: one of its source rows has been replaced or ruled a "
            "duplicate since, so it is back in FLoRA. Restore that exclusion under Excluded, then "
            "exclude the record again.")
    return ExclusionRefused(
        409, "stale_exclusion",
        who + " no longer matches it: its identifiers have "
        "changed since (a preprint ruling, a correction or a sheet edit), so it is back in "
        "FLoRA. Restore that exclusion under Excluded, then exclude the record again; the "
        "restore also brings back any other record it still takes out, so exclude those "
        "again too if they should stay out.")


def _match_key(row: dict) -> tuple:
    """What an exclusion row matches on, as the preview and the save compare it: a
    source row and its entry, or identifiers."""
    if row.get("source_record_id"):
        return ("row", str(row["source_record_id"]).strip().lower(),
                _uuid(row.get("entry_record_id")) or "")
    clean = transform_sources.clean_doi
    return ("ids", clean(row.get("doi_o")) or "", clean(row.get("doi_r")) or "",
            _text(row.get("url_r")) or "")


def _registered(frame) -> set:
    if frame.empty:
        return set()
    return {flora_id for flora_id in frame["flora_id"] if _text(flora_id)}


def _stamp(value):
    return value.isoformat() if isinstance(value, datetime) else value


# What flora_exclusion_log keeps of each row: these always, and the source row of an
# exclusion of one record (with its display ID and source) when it has one.
_LOGGED = ("exclusion_id", "doi_o", "doi_r", "url_r", "reason", "added_by", "added_at")
_LOGGED_ROW = ("source_record_id", "entry_record_id", "display_id", "source")


def _log(cur, action: str, done_by: str, *, flora_id, export_id, scope, rows, reason,
         note=None, records=()) -> None:
    """One flora_exclusion_log row: the lasting record of who excluded or restored.
    Written in the caller's transaction, so it exists exactly when the action does."""
    kept = [{**{key: _stamp(row.get(key)) for key in _LOGGED if key in row},
             **{key: row[key] for key in _LOGGED_ROW if row.get(key) is not None}}
            for row in rows]
    cur.execute(
        """
        INSERT INTO flora_exclusion_log
            (action, flora_id, export_id, scope, exclusions, reason, note, records, done_by)
        VALUES (%s, %s, %s, %s, %s::jsonb, %s, %s, %s, %s)
        """,
        (action, flora_id, export_id, scope, json.dumps(kept), reason, note,
         list(records), done_by))


def exclude(cur, flora_id: str, scope: str, reason, expected_removals, admin: dict,
            expected_matches=None) -> dict:
    """Exclude a record: its transform_exclusions rows, then one rebuild in this
    transaction, checked before anything is kept. `expected_removals` are the
    labels the preview showed (the record alone when not given), `expected_matches`
    what it showed the rows match on (not checked when not given): a plan that has
    changed since is refused."""
    text, handle = asked(scope, reason, admin)
    _lock(cur)
    before = flora_service.dataset(cur)
    prepared = prepare(cur, before, flora_id, scope, expected_removals, expected_matches)
    added = insert(cur, prepared, text, handle)
    # One rebuild, which sees the new rows (they change the cache signature). Rolled
    # back with the transaction if it is wrong; the frame it caches is keyed on rows
    # that then never existed, so no later request is served it.
    verify(cur, before, flora_service.dataset(cur), [prepared])
    return finish(cur, prepared, added, text, handle)


def asked(scope: str, reason, admin: dict) -> tuple:
    """The reason and the handle an exclusion is recorded under, or a refusal."""
    _check_scope(scope)
    text = clean_reason(reason)
    handle = _text(admin.get("handle"))
    if not handle or handle.lower() in SYNCED:
        raise ExclusionRefused(422, "reserved_handle",
                               "Exclusions are recorded under your admin handle, and this one is "
                               "the name of the nightly sync's own rows. Ask for another handle.")
    return text, handle


def _earlier_in(exclusions: list, *ids) -> "dict | None":
    """_earlier() from the rows a batch has read."""
    ids = {i for i in ids if i}
    return next((row for row in exclusions
                 if row["flora_id"] in ids or row["export_id"] in ids), None)


def prepare(cur, before, flora_id: str, scope: str, expected_removals, expected_matches=None,
            loaded: "Loaded | None" = None) -> dict:
    """What exclude() is about to do (_work_out), refused if it is not what the preview
    showed. Reads only; with `loaded`, nothing but the frame."""
    def earlier_of(*ids):
        return _earlier_in(loaded.exclusions, *ids) if loaded else _earlier(cur, *ids)

    earlier = earlier_of(flora_id)
    if earlier is not None:
        if _position(before, flora_id) is None:
            raise ExclusionRefused(409, "already_excluded",
                                   "This record is already excluded. Reload the grid.")
        raise _stale(earlier)
    worked = _work_out(cur, before, flora_id, scope, loaded)
    earlier = earlier_of(worked["flora_id"], worked["export_id"])
    if earlier is not None:
        raise _stale(earlier)
    labels = sorted(r["label"] for r in worked["removes"])
    expected = sorted(set(expected_removals)) if expected_removals is not None \
        else [worked["removes"][0]["label"]]
    matches = sorted(_match_key(m) for m in worked["matches_on"])
    if labels != expected or (expected_matches is not None
                              and matches != sorted(_match_key(m) for m in expected_matches)):
        raise ExclusionRefused(409, "plan_changed",
                               "What this would take out of FLoRA, or what it matches on, has "
                               "changed since the preview. Open the preview again.", removes=labels)
    return {**worked, "asked": flora_id, "labels": labels}


def insert(cur, prepared: dict, text: str, handle: str) -> list:
    """The transform_exclusions rows of one exclusion, as they were added."""
    added = []
    for exclusion in prepared["matches_on"]:
        if prepared["scope"] == "record":
            cur.execute(
                """
                INSERT INTO transform_exclusions
                    (source_record_id, entry_record_id, reason, added_by, flora_id, export_id)
                VALUES (%s::uuid, %s::uuid, %s, %s, %s, %s)
                RETURNING exclusion_id::text AS exclusion_id,
                          source_record_id::text AS source_record_id,
                          entry_record_id::text AS entry_record_id, added_at
                """,
                (exclusion["source_record_id"], exclusion["entry_record_id"], text, handle,
                 prepared["flora_id"], prepared["export_id"]))
            added.append({**dict(cur.fetchone()), "display_id": exclusion["display_id"],
                          "source": exclusion["source"]})
            continue
        cur.execute(
            """
            INSERT INTO transform_exclusions
                (doi_o, doi_r, url_r, reason, added_by, flora_id, export_id)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            RETURNING exclusion_id::text AS exclusion_id, doi_o, doi_r, url_r, added_at
            """,
            (exclusion["doi_o"], exclusion["doi_r"], exclusion["url_r"], text, handle,
             prepared["flora_id"], prepared["export_id"]))
        added.append(dict(cur.fetchone()))
    return added


def verify(cur, before, after, excluded: list, edited=()) -> None:
    """Refuse the rebuild `after` unless exactly the records of these exclusions left
    (prepare()'s answers; none, for a batch that only edits), and no row of another
    source but those of a record excluded "this record only". When every one of them
    is "this record only", every other record must be built from the same source rows
    as before (_refuse_changed), but those `edited` in the same batch (their own
    source rows), which flora_batch checks."""
    owner_before, owner_after = _owners(before), _owners(after)
    registered, labels, own_rows = _registered(after), set(), set()
    for prepared in excluded:
        flora_id = prepared["asked"]
        left = [record_id for record_id in _feeders(before, _row(before, flora_id)["source_record_id"])
                if record_id in owner_after]
        if _row(after, flora_id) is not None or left:
            raise ExclusionRefused(409, "not_removed",
                                   f"{prepared['record']['label']} would stay in FLoRA, built from "
                                   "source rows this exclusion does not match, so nothing was changed.")
        staying = sorted(set(prepared["labels"]) & registered)
        if staying:
            raise ExclusionRefused(409, "not_removed",
                                   f"{_named(staying)} would stay in FLoRA, which the preview said "
                                   "would leave, so nothing was changed.")
        labels.update(prepared["labels"])
        if prepared["scope"] == "record":
            own_rows.update(m["source_record_id"] for m in prepared["matches_on"])
    lost = sorted(display_id for record_id, display_id in _nonsheet(cur).items()
                  if record_id in owner_before and record_id not in owner_after
                  and record_id not in own_rows)
    if lost:
        raise ExclusionRefused(409, "other_sources",
                               f"This would also take {_named(lost)} out of FLoRA, which the "
                               "preview did not show, so nothing was changed.")
    if excluded and all(prepared["scope"] == "record" for prepared in excluded):
        # First, so that a record merged into another is named as merged, not as gone.
        _refuse_changed(before, after, excluded, edited)
        # The records edited in the same batch too: no source row of theirs may go.
        gone = set(owner_before) - set(owner_after) - own_rows
        thinned = sorted({_label(before.iloc[owner_before[record_id]]) for record_id in gone})
        if thinned:
            raise ExclusionRefused(409, "unexpected_effect",
                                   f"This would also take source rows of {_named(thinned)} out of "
                                   "FLoRA, which the preview did not show, so nothing was changed.",
                                   removes=thinned)
    vanished = sorted(_registered(before) - registered - labels)
    if vanished:
        raise ExclusionRefused(409, "unexpected_effect",
                               f"This would also take {_named(vanished)} out of FLoRA, which the "
                               "preview did not show, so nothing was changed.", removes=vanished)


def _refuse_changed(before, after, excluded: list, edited=()) -> None:
    """Refuse a rebuild in which a record not excluded is built from other source rows
    than before: taken out, losing rows, merged with another record, or a row that fed
    none back as a record of its own. A row feeds one record, so excluding records
    "this record only" changes no other. Records built from a row of `edited` (records'
    own source rows) are left out: a batch's edits can change them."""
    was, now = _built_from(before), _built_from(after)
    for prepared in excluded:
        row = _row(before, prepared["asked"])
        if row is not None:
            was.pop(str(row["source_record_id"]), None)
    touched = set()
    for record in edited:
        touched |= was.get(str(record)) or {str(record)}
    was = {primary: rows for primary, rows in was.items() if not rows & touched}
    now = {primary: rows for primary, rows in now.items() if not rows & touched}
    before_sets, after_sets = set(was.values()), set(now.values())
    if before_sets == after_sets:
        return
    at_before = {str(s): p for p, s in enumerate(before["source_record_id"])}
    at_after = {str(s): p for p, s in enumerate(after["source_record_id"])} if not after.empty else {}
    origin = {record_id: primary for primary, rows in was.items() for record_id in rows}

    def named_before(primary):
        return _label(before.iloc[at_before[primary]])

    # The records of the rebuild built from other rows than any record before.
    back, merged, merged_from, gaining = [], [], set(), set()
    for primary, rows in now.items():
        if rows in before_sets:
            continue
        sources = {origin.get(record_id) for record_id in rows}
        known = sources - {None}
        if not known:                               # rows that fed no record
            back.append(_label(after.iloc[at_after[primary]]))
        elif len(known) > 1:
            merged.append(" and ".join(sorted(named_before(p) for p in known)))
            merged_from |= known
        elif None in sources:                       # one record and rows that fed none
            gaining |= known
    # The records before that are not built from the same rows now.
    left, split, thinned = [], [], []
    for primary, rows in was.items():
        if rows in after_sets or primary in merged_from or primary in gaining:
            continue
        holders = [now_rows for now_rows in now.values() if now_rows & rows]
        (left if not holders else split if len(holders) > 1 else thinned).append(named_before(primary))
    gained = sorted(named_before(p) for p in gaining)
    parts = ([f"take {_named(sorted(left))} out of FLoRA"] if left else []) \
        + [f"merge {pair} into one record" for pair in sorted(merged)] \
        + ([f"bring {_named(sorted(back))} back as "
            + ("a record of its own" if len(back) == 1 else "records of their own")] if back else []) \
        + ([f"add source rows to {_named(gained)}"] if gained else []) \
        + ([f"split {_named(sorted(split))} into several records"] if split else []) \
        + ([f"take source rows of {_named(sorted(thinned))} out of FLoRA"] if thinned else [])
    affected = sorted(set(left) | set(back) | set(gained) | set(split) | set(thinned)
                      | {named_before(p) for p in merged_from})
    raise ExclusionRefused(409, "unexpected_effect",
                           "This would also " + "; ".join(parts or ["change other records"])
                           + ", which the preview did not show, so nothing was changed.",
                           removes=affected)


def finish(cur, prepared: dict, added: list, text: str, handle: str) -> dict:
    """Log an exclusion that was made, and answer what it did."""
    labels = prepared["labels"]
    _log(cur, "excluded", handle, flora_id=prepared["flora_id"], export_id=prepared["export_id"],
         scope=prepared["scope"], rows=added, reason=text, records=labels)
    return {"flora_id": prepared["flora_id"], "export_id": prepared["export_id"],
            "scope": prepared["scope"], "reason": text, "exclusions": added, "removed": labels,
            "head": f"Excluded {prepared['record']['label']}"
                    + (f" and {len(labels) - 1} other record" + ("" if len(labels) == 2 else "s")
                       if len(labels) > 1 else "") + ".",
            "effect": EFFECT}


_COLUMNS = ("exclusion_id::text AS exclusion_id, doi_o, doi_r, url_r, reason, added_by, "
            "added_at, flora_id, export_id, source_record_id::text AS source_record_id, "
            "entry_record_id::text AS entry_record_id")
_APP_ROWS = "(added_by IS NULL OR NOT (added_by = ANY(%s)))"


def _scope_of(rows) -> str:
    if any(row.get("source_record_id") for row in rows):
        return "record"
    return "pair" if all(row.get("doi_o") for row in rows) else "paper"


def _with_sources(cur, rows: list) -> list:
    """The rows of an exclusion of one record, with the display ID and source of each
    source row they name (deleted rows too)."""
    named = _sources(cur, [row["source_record_id"] for row in rows if row.get("source_record_id")])
    return [{**row, "display_id": (named.get(row["source_record_id"]) or {}).get("display_id"),
             "source": (named.get(row["source_record_id"]) or {}).get("source")}
            if row.get("source_record_id") else row for row in rows]


def restore(cur, exclusion_id: str, note, admin: dict) -> dict:
    """Delete an exclusion made in the app, with the rows added by the same action
    (same flora_id and added_at), then rebuild once. Answers which records are back
    and what still excludes them."""
    text = _text(str(note).replace(chr(0), "")) if note is not None else None
    if text and len(text) > REASON_MAX:
        raise ExclusionRefused(422, "too_long", f"The note is longer than {REASON_MAX} characters.",
                               field="note")
    handle = _text(admin.get("handle"))
    if not handle:
        raise ExclusionRefused(422, "no_handle",
                               "Restores are recorded under your admin handle, and this account "
                               "has none. Ask for one.")
    _lock(cur)
    cur.execute(f"SELECT {_COLUMNS} FROM transform_exclusions WHERE exclusion_id = %s FOR UPDATE",
                (str(exclusion_id),))
    first = cur.fetchone()
    if first is None:
        raise ExclusionRefused(404, "not_found", "This exclusion is no longer there. Reload the list.")
    if first["added_by"] in SYNCED:
        raise ExclusionRefused(409, "not_app",
                               "This exclusion comes from the Exclusions sheet or the R notebook. "
                               "Remove it there; the nightly sync would add it back.")
    rows = [dict(first)]
    if first["flora_id"]:
        cur.execute(f"SELECT {_COLUMNS} FROM transform_exclusions "
                    f"WHERE flora_id = %s AND added_at = %s AND {_APP_ROWS} "
                    "ORDER BY exclusion_id FOR UPDATE",
                    (first["flora_id"], first["added_at"], list(SYNCED)))
        rows = [dict(row) for row in cur.fetchall()]
    scope = _scope_of(rows)
    if scope == "record":
        rows = _with_sources(cur, rows)
    before = flora_service.dataset(cur)
    cur.execute("DELETE FROM transform_exclusions WHERE exclusion_id = ANY(%s::uuid[])",
                ([row["exclusion_id"] for row in rows],))
    after = flora_service.dataset(cur)
    back = sorted(_registered(after) - _registered(before))

    # What still removes the rows this exclusion took out: the sheet, or another one.
    keys = after.attrs.get("exclusion_keys") or {}
    if scope == "record":
        ids = {row["exclusion_id"] for row in rows}
        freed = sorted(record_id for record_id, by in
                       (before.attrs.get("record_exclusions") or {}).items() if by in ids)
        # A freed row that feeds a record again brings it back, with or without a FLoRA
        # ID: one validated again in Entries since is a new row of the same entry.
        owner_after = _owners(after)
        standing = set() if before.empty else {str(s) for s in before["source_record_id"]}
        returned = {owner_after[record_id] for record_id in freed if record_id in owner_after}
        back = sorted(set(back) | {_label(after.iloc[position]) for position in returned
                                   if str(after["source_record_id"].iloc[position]) not in standing})
    else:
        freed = sorted(_matched(keys, rows))
    _, remaining = transform_sources.load_rules(cur)
    by_id = {e.get("exclusion_id"): e for e in remaining if e.get("exclusion_id")}
    dropped_now = after.attrs.get("record_exclusions") or {}
    still = []
    for record_id in freed:
        match = (transform_sources.matching_exclusion(remaining, *keys[record_id])
                 if record_id in keys else by_id.get(dropped_now.get(record_id)))
        if match is not None and match not in still:
            still.append(match)
    still = [{"added_by": e.get("added_by"), "reason": e.get("reason"), "doi_o": e.get("doi_o"),
              "doi_r": e.get("doi_r"), "url_r": e.get("url_r")} for e in still]
    name = first["flora_id"] or first["export_id"] or "the record"
    if back:
        head = f"Restored {_named(back)}."
    elif still:
        head = (f"Removed the exclusion, but {name} stays out of FLoRA: "
                + "; ".join(_excluded_by(e) for e in still) + ".")
    else:
        head = f"Removed the exclusion of {name}."
    # The rows are gone now: their reason, added_by and added_at are kept in the log.
    _log(cur, "restored", handle, flora_id=first["flora_id"], export_id=first["export_id"],
         scope=scope, rows=rows, reason=first["reason"], note=text, records=back)
    return {"restored": rows, "back": back, "still_excluded_by": still, "note": text,
            "flora_id": first["flora_id"], "export_id": first["export_id"],
            "head": head, "effect": RESTORE_EFFECT if back else ""}


def _excluded_by(exclusion: dict) -> str:
    who = exclusion.get("added_by")
    where = ("the Exclusions sheet" if who == "sheet"
             else "the R notebook's list" if who in ("notebook", "notebook-cos")
             else f"an exclusion added by {who}" if who else "another exclusion")
    why = _text(exclusion.get("reason"))
    return f"{where} excludes it too" + (f" ({why})" if why else "")


# ── the list ──────────────────────────────────────────────────────────────────

def _group_key(row: dict):
    return (row["flora_id"], row["added_at"]) if row["flora_id"] else row["exclusion_id"]


def count(cur) -> int:
    """Exclusions made in the app, one per action: the Excluded chip's count."""
    cur.execute(f"SELECT exclusion_id::text AS exclusion_id, flora_id, added_at "
                f"FROM transform_exclusions WHERE {_APP_ROWS}", (list(SYNCED),))
    return len({_group_key(dict(row)) for row in cur.fetchall()})


def _records_of(cur, record_ids: set) -> dict:
    """{source row id: [the FLoRA records built on it]}, retired ones included. Only a
    record whose own (primary) row this is: an exclusion that also takes a row merged
    into another record leaves that record in FLoRA, so it is not one it takes out."""
    if not record_ids:
        return {}
    cur.execute(
        """
        SELECT flora_id, export_id, retired_at, primary_source_record_id::text AS primary_id
        FROM flora_records
        WHERE primary_source_record_id = ANY(%s::uuid[])
        ORDER BY flora_id
        """,
        (sorted(record_ids),),
    )
    found = {}
    for row in cur.fetchall():
        if row["primary_id"] not in record_ids:
            continue
        entry = {"flora_id": row["flora_id"], "export_id": row["export_id"],
                 "retired": row["retired_at"] is not None}
        if entry not in found.setdefault(row["primary_id"], []):
            found[row["primary_id"]].append(entry)
    return found


def _row_details(cur, record_ids) -> dict:
    """{source row id: where it stands} for the rows exclusions of one record name and
    the rows they drop, deleted ones too."""
    record_ids = sorted({r for r in record_ids if r})
    if not record_ids:
        return {}
    cur.execute(
        """
        SELECT s.record_id::text AS record_id, s.display_id, s.source, s.type,
               s.doi_o, s.doi_r, s.url_r, s.deleted_at IS NOT NULL AS deleted,
               s.deleted_reason, s.duplicate_status, d.display_id AS duplicate_of
        FROM source_records s
        LEFT JOIN source_records d ON d.record_id = s.duplicate_of
        WHERE s.record_id = ANY(%s::uuid[])
        """,
        (record_ids,),
    )
    return {row["record_id"]: dict(row) for row in cur.fetchall()}


def _row_state(row: dict, info: "dict | None", dropped: dict, details: dict) -> dict:
    """One row of an exclusion of one record as the Excluded list shows it: what it is
    and whether the build leaves it out now."""
    source_record_id, exclusion_id = row["source_record_id"], row["exclusion_id"]
    # The rows a resolve in Entries wrote for the same entry, dropped through it.
    replaced_by = sorted((details.get(other) or {}).get("display_id") or other
                         for other, by in dropped.items()
                         if by == exclusion_id and other != source_record_id)
    if dropped.get(source_record_id) == exclusion_id:
        status, text = "excluded", "taken out of FLoRA"
    elif replaced_by:
        status = "replaced"
        text = f"replaced by {_named(replaced_by)}, which is taken out through its entry"
    elif info is None:
        status, text = "missing", "no longer in Source Records"
    elif info.get("deleted"):
        reason = _text(info.get("deleted_reason"))
        status, text = "deleted", "deleted from Source Records" + (f": {reason}" if reason else "")
    elif info.get("duplicate_status") == "duplicate":
        status = "duplicate"
        text = f"ruled a duplicate of {info.get('duplicate_of') or 'another row'}"
    else:
        status, text = "not_built", "not taken out now"
    source = (info or {}).get("source")
    return {"exclusion_id": exclusion_id, "source_record_id": source_record_id,
            "entry_record_id": row.get("entry_record_id"),
            "display_id": (info or {}).get("display_id"), "source": source,
            "source_label": source_label(source) if source else None,
            "status": status, "text": text, "replaced_by": replaced_by}


def _by_key(frame) -> dict:
    """{record key: the labels of the FLoRA records with it}, as the duplicate steps
    compare identifiers (transform_sources.record_keys)."""
    found = {}
    if frame.empty:
        return found
    ids = frame["source_display_id"] if "source_display_id" in frame else [None] * len(frame)
    for key, flora_id, display_id in zip(transform_sources.record_keys(frame), frame["flora_id"], ids):
        if isinstance(key, str):
            label = _label({"flora_id": flora_id, "source_display_id": display_id})
            found.setdefault(key, set()).add(label)
    return found


def _lookalikes(by_key: dict, excluded: list, mine: set) -> list:
    """FLoRA records with the identifiers of these excluded source rows: perhaps the
    record entered again, which an exclusion of one record does not take out."""
    if not by_key or not excluded:
        return []
    shaped = pd.DataFrame([{key: row.get(key) for key in ("type", "doi_o", "doi_r", "url_r")}
                           for row in excluded])
    # As step 4 leaves a link: none where it only restates the DOI.
    shaped["url_r"] = [transform_sources.strip_redundant_url(row)
                       for row in shaped.to_dict("records")]
    keys = transform_sources.record_keys(shaped).dropna()
    return sorted(set().union(*(by_key.get(key, set()) for key in keys)) - mine)


def list_exclusions(cur) -> dict:
    """Every exclusion made in the app, newest first, one entry per action: the rows
    added_by an admin (or by no one, before the sync named its own), with every record
    they take out (a whole paper can take several; a script's rows carry no FLoRA ID),
    looked up from the rows they match. An exclusion that matches no row any more (its
    identifiers changed since, or its source rows were deleted or ruled duplicates) or
    whose record is in FLoRA again is flagged: it no longer does what it says. An
    exclusion of one record also lists its rows, each with where it stands, and the
    records in FLoRA with their identifiers (`lookalikes`)."""
    cur.execute(f"SELECT {_COLUMNS} FROM transform_exclusions WHERE {_APP_ROWS} "
                "ORDER BY added_at DESC, exclusion_id", (list(SYNCED),))
    groups = {}
    for row in cur.fetchall():
        groups.setdefault(_group_key(dict(row)), []).append(dict(row))
    found, matched, registered, dropped, details, by_key = {}, {}, set(), {}, {}, {}
    if groups:
        frame = flora_service.dataset(cur)
        keys = frame.attrs.get("exclusion_keys") or {}
        dropped = frame.attrs.get("record_exclusions") or {}
        registered = _registered(frame)
        named = set()
        for rows in groups.values():
            if _scope_of(rows) == "record":
                ids = {row["exclusion_id"] for row in rows}
                matched[rows[0]["exclusion_id"]] = {r for r, by in dropped.items() if by in ids}
                named.update(row["source_record_id"] for row in rows)
            else:
                matched[rows[0]["exclusion_id"]] = _matched(keys, rows)
        found = _records_of(cur, set().union(*matched.values()) | named)
        details = _row_details(cur, named | set(dropped))
        by_key = _by_key(frame) if named else {}
    entries = []
    for rows in groups.values():
        first = rows[0]
        scope = _scope_of(rows)
        records = ([{"flora_id": first["flora_id"], "export_id": first["export_id"]}]
                   if first["flora_id"] else [])
        taken = set(matched.get(first["exclusion_id"], ()))
        if scope == "record":
            taken |= {row["source_record_id"] for row in rows}
        for record_id in sorted(taken):
            for record in found.get(record_id, []):
                entry = {"flora_id": record["flora_id"], "export_id": record["export_id"]}
                if entry not in records:
                    records.append(entry)
        entry = {
            "exclusion_id": first["exclusion_id"], "scope": scope,
            "identifiers": [{"doi_o": r["doi_o"], "doi_r": r["doi_r"], "url_r": r["url_r"]}
                            for r in rows if not r.get("source_record_id")],
            "reason": first["reason"], "added_by": first["added_by"],
            "added_at": first["added_at"], "records": records,
            "by_script": not first["flora_id"],
            "matches_now": bool(matched.get(first["exclusion_id"])),
            "back_in_flora": [r["flora_id"] for r in records if r["flora_id"] in registered]}
        if scope == "record":
            entry["rows"] = [_row_state(row, details.get(row["source_record_id"]), dropped, details)
                             for row in rows]
            excluded = [details[r] for r in sorted({row["source_record_id"] for row in rows}
                                                   | matched.get(first["exclusion_id"], set()))
                        if r in details]
            entry["lookalikes"] = _lookalikes(by_key, excluded, {r["flora_id"] for r in records})
        entries.append(entry)
    return {"exclusions": entries, "count": len(entries), "history": history(cur)}


def history(cur, limit: int = HISTORY_MAX) -> list:
    """The latest exclude and restore actions, newest first, from flora_exclusion_log:
    who, when, the record, the reason or note, and on a restore who had excluded it."""
    cur.execute(
        """
        SELECT log_id::text AS log_id, action, flora_id, export_id, scope, exclusions,
               reason, note, records, done_by, done_at
        FROM flora_exclusion_log
        ORDER BY done_at DESC, log_id
        LIMIT %s
        """,
        (limit,))
    entries = []
    for row in cur.fetchall():
        rows = row["exclusions"] or []
        if isinstance(rows, str):
            rows = json.loads(rows)
        first = rows[0] if rows else {}
        entry = {
            "log_id": row["log_id"], "action": row["action"], "flora_id": row["flora_id"],
            "export_id": row["export_id"], "scope": row["scope"],
            "identifiers": [{"doi_o": r.get("doi_o"), "doi_r": r.get("doi_r"),
                             "url_r": r.get("url_r")} for r in rows if not r.get("source_record_id")],
            "reason": row["reason"], "note": row["note"], "records": list(row["records"] or []),
            "done_by": row["done_by"], "done_at": row["done_at"],
            # On a restore: who had excluded it, and when.
            "excluded_by": first.get("added_by") if row["action"] == "restored" else None,
            "excluded_at": first.get("added_at") if row["action"] == "restored" else None}
        if row["scope"] == "record":
            entry["rows"] = [{"source_record_id": r.get("source_record_id"),
                              "display_id": r.get("display_id"), "source": r.get("source"),
                              "source_label": source_label(r["source"]) if r.get("source") else None}
                             for r in rows if r.get("source_record_id")]
        entries.append(entry)
    return entries


def _audit_row(row: dict) -> dict:
    """An exclusion row in an audit event: its source row, or its identifiers."""
    if row.get("source_record_id"):
        return {"display_id": row.get("display_id"), "source": row.get("source")}
    return {"doi_o": row.get("doi_o"), "doi_r": row.get("doi_r"), "url_r": row.get("url_r")}


def audit_detail(result: dict) -> dict:
    """An exclusion's audit event: its rows and the records it removed, capped."""
    removed = result.get("removed") or []
    return {"scope": result["scope"], "reason": result["reason"],
            "exclusions": [_audit_row(e) for e in result["exclusions"][:20]],
            "removed": removed[:NAMED_MAX], "removed_count": len(removed)}


def restore_audit_detail(result: dict) -> dict:
    return {"exclusions": [{**_audit_row(r), "reason": r["reason"], "added_by": r["added_by"],
                            "added_at": _stamp(r["added_at"])} for r in result["restored"][:20]],
            "note": result.get("note"), "back": result["back"][:NAMED_MAX],
            "still_excluded": len(result["still_excluded_by"])}
