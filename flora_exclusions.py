"""flora_exclusions.py — take a FLoRA record out of FLoRA from the FLoRA tab, and
bring it back.

An admin excludes a record fed by entry-sheet rows: one transform_exclusions row for
each pair (doi_o, doi_r) its rows carry ("this pair only"), or for each replication
paper (doi_r, or url_r for a report without a DOI: "the whole replication paper").
The build's step 3 then drops those rows, so the record leaves the FLoRA tab at once.
The public data (Download full CSV, the public API, flora.csv) changes at the next
pipeline run, which retires its FLoRA ID. Restore deletes the rows: the record is
back in the tab at once, under the same FLoRA ID, and public at the next run.

KEYED ON WHAT STEP 3 SEES
-------------------------
Step 3 runs after the confirmed preprint rulings (2b) have rewritten doi_o, and
before the automatic ones (6b) and the corrections made in this tab (6c) change
identifiers again, so it compares neither the sheet's values nor FLoRA's. The build
records each row's step-3 identifiers (attrs["exclusion_keys"]); the exclusion is
keyed on those, and the preview works out from them which records would leave.

ENTRY-SHEET RECORDS ONLY
------------------------
Every other source takes its rows out of FLoRA its own way and keeps its own record
of it: a record added by hand is withdrawn under Added by hand, an adjudicated answer
in Disagreements, a record validated on this website is sent back in Entries. An
exclusion that would reach one of their rows is refused, naming it.

The rows added here carry the admin's handle in added_by and the record's IDs
(flora_id, export_id). The nightly exclusions sync replaces only the rows of
`sheet`, `notebook` and `notebook-cos` (sync_exclusions.py) and leaves every other
row alone, so a handle with one of those names is refused.

WHO DID IT, KEPT FOR GOOD
-------------------------
Each exclude and each restore also writes one flora_exclusion_log row in the same
transaction: who, when, the reason or note, the rows and the FLoRA IDs. A restore
deletes the transform_exclusions rows and security_events are pruned after a year,
so this log is what still says who excluded a record once it is back. The Excluded
list shows it under History.

Each write takes one rebuild, in its own transaction, and checks it before it
commits: the record has gone, no row of another source has, and no record the
preview did not show has either. Otherwise nothing is written. A batch of changes
(flora_batch.py) excludes through the same steps (prepare, insert, verify, finish),
with one rebuild for all of its changes.

No FastAPI types here: app.py maps ExclusionRefused to an HTTP response.
"""
from __future__ import annotations

import json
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
SCOPES = ("pair", "paper")
REASON_MIN = 3
REASON_MAX = 500
# The records an answer names at most, so an audit event stays under its size limit.
NAMED_MAX = 50
# The History under the Excluded list shows this many actions, newest first. The log
# itself keeps every one.
HISTORY_MAX = 200
REGISTRY_PATH = Path(__file__).parent / "sources.yml"

# Where a row of each other source is taken out of FLoRA instead.
POINTERS = {
    "manual": "added by hand: withdraw it under Added by hand",
    "adjudicated": "an adjudicated answer: withdraw it in Disagreements",
    "validated": "validated on this website: send it back for review in Entries",
}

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


def sheet_sources() -> frozenset:
    """Every source of sources.yml, enabled or not: the entry sheets. The sources
    that are not sheets (validated, adjudicated, manual) have no entry there."""
    global _SHEETS
    if _SHEETS is None:
        registry = yaml.safe_load(REGISTRY_PATH.read_text(encoding="utf-8")) or {}
        _SHEETS = frozenset(s["key"] for s in registry.get("sources") or [])
    return _SHEETS


def _pointer(source: str) -> str:
    return POINTERS.get(source) or f"from {source}, which is not an entry sheet"


def _text(value) -> "str | None":
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return None
    return str(value).strip() or None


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
        raise ExclusionRefused(422, "bad_scope", "Choose this pair only or the whole replication paper.")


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
                    "Its replication has no DOI, so this pair cannot be excluded on its own. "
                    "Exclude the whole replication paper instead: a report is matched on its link.")
            if not doi_o:
                raise ExclusionRefused(
                    422, "no_original_doi",
                    "It has no original DOI, so there is no pair to exclude. Exclude the whole "
                    "replication paper instead.")
            row, seen_as = {"doi_o": doi_o, "doi_r": doi_r, "url_r": None}, ("pair", doi_o, doi_r)
        elif doi_r:
            row, seen_as = {"doi_o": None, "doi_r": doi_r, "url_r": None}, ("doi", doi_r)
        elif url_r:
            row = {"doi_o": None, "doi_r": None, "url_r": url_r}
            seen_as = ("url", transform_sources.norm_url(url_r))
        else:
            raise ExclusionRefused(
                422, "no_identifier",
                "It has neither a replication DOI nor a report link, so no exclusion can match it.")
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
    """{record_id: {display_id, source}} for these source rows."""
    record_ids = sorted(set(record_ids))
    if not record_ids:
        return {}
    cur.execute("SELECT record_id::text AS record_id, display_id, source FROM source_records "
                "WHERE record_id = ANY(%s::uuid[])", (record_ids,))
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
    others: dict        # {row id: {display_id, source}} of the live rows not from an entry sheet
    owners: dict        # _owners(frame)
    corrected: list     # _corrected(frame)


def load_list(cur) -> list:
    """Loaded.exclusions."""
    cur.execute("SELECT doi_o, doi_r, url_r, reason, added_by, added_at, flora_id, export_id "
                "FROM transform_exclusions ORDER BY added_at")
    return [dict(row) for row in cur.fetchall()]


def load(cur, frame, exclusions: list) -> Loaded:
    cur.execute("SELECT record_id::text AS record_id, display_id, source FROM source_records "
                "WHERE deleted_at IS NULL AND NOT (source = ANY(%s))", (sorted(sheet_sources()),))
    others = {row["record_id"]: dict(row) for row in cur.fetchall()}
    return Loaded(exclusions, others, _owners(frame), _corrected(frame))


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

    # Rows of another source go out where they came in, which keeps its record of it.
    rows_reached = set().union(*reached.values()) if reached else set()
    sources = ({r: loaded.others[r] for r in rows_reached if r in loaded.others} if loaded
               else _sources(cur, rows_reached))
    others = sorted((s for s in sources.values() if s["source"] not in sheet_sources()),
                    key=lambda s: str(s["display_id"]))
    if others:
        raise ExclusionRefused(
            409, "other_sources",
            "Not from the entry sheets, so not excluded here: "
            + "; ".join(f"{s['display_id']} ({_pointer(s['source'])})" for s in others) + ".",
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
                  "matches_on": [], "removes": [], "keeps_fewer_rows": []}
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
    cur.execute("SELECT added_by, added_at FROM transform_exclusions "
                "WHERE flora_id = ANY(%s) OR export_id = ANY(%s) ORDER BY added_at LIMIT 1",
                (ids, ids))
    found = cur.fetchone()
    return dict(found) if found else None


def _stale(earlier: dict) -> ExclusionRefused:
    """An earlier exclusion of a record that is in FLoRA again: it no longer matches."""
    when = earlier.get("added_at")
    day = when.date().isoformat() if isinstance(when, datetime) else str(when or "")[:10]
    return ExclusionRefused(
        409, "stale_exclusion",
        f"An earlier exclusion of this record (by {earlier.get('added_by') or 'someone'}"
        + (f" on {day}" if day else "") + ") no longer matches it: its identifiers have "
        "changed since (a preprint ruling, a correction or a sheet edit), so it is back in "
        "FLoRA. Restore that exclusion under Excluded, then exclude the record again; the "
        "restore also brings back any other record it still takes out, so exclude those "
        "again too if they should stay out.")


def _match_key(row: dict) -> tuple:
    clean = transform_sources.clean_doi
    return (clean(row.get("doi_o")) or "", clean(row.get("doi_r")) or "",
            _text(row.get("url_r")) or "")


def _registered(frame) -> set:
    if frame.empty:
        return set()
    return {flora_id for flora_id in frame["flora_id"] if _text(flora_id)}


def _stamp(value):
    return value.isoformat() if isinstance(value, datetime) else value


def _log(cur, action: str, done_by: str, *, flora_id, export_id, scope, rows, reason,
         note=None, records=()) -> None:
    """One flora_exclusion_log row: the lasting record of who excluded or restored.
    Written in the caller's transaction, so it exists exactly when the action does."""
    kept = [{key: _stamp(row.get(key)) for key in
             ("exclusion_id", "doi_o", "doi_r", "url_r", "reason", "added_by", "added_at")
             if key in row} for row in rows]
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
    """Exclude a record: one transform_exclusions row per key, then one rebuild in
    this transaction, checked before anything is kept. `expected_removals` are the
    labels the preview showed (the record alone when not given), `expected_matches`
    the identifiers it showed (not checked when not given): a plan that has changed
    since is refused."""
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


def verify(cur, before, after, excluded: list) -> None:
    """Refuse the rebuild `after` unless exactly the records of these exclusions left
    (prepare()'s answers; none, for a batch that only edits), and no row of another source."""
    owner_before, owner_after = _owners(before), _owners(after)
    registered, labels = _registered(after), set()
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
    lost = sorted(display_id for record_id, display_id in _nonsheet(cur).items()
                  if record_id in owner_before and record_id not in owner_after)
    if lost:
        raise ExclusionRefused(409, "other_sources",
                               f"This would also take {_named(lost)} out of FLoRA, which are not from "
                               "the entry sheets, so nothing was changed.")
    vanished = sorted(_registered(before) - registered - labels)
    if vanished:
        raise ExclusionRefused(409, "unexpected_effect",
                               f"This would also take {_named(vanished)} out of FLoRA, which the "
                               "preview did not show, so nothing was changed.", removes=vanished)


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
            "added_at, flora_id, export_id")
_APP_ROWS = "(added_by IS NULL OR NOT (added_by = ANY(%s)))"


def _scope_of(rows) -> str:
    return "pair" if all(row.get("doi_o") for row in rows) else "paper"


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
    before = flora_service.dataset(cur)
    cur.execute("DELETE FROM transform_exclusions WHERE exclusion_id = ANY(%s::uuid[])",
                ([row["exclusion_id"] for row in rows],))
    after = flora_service.dataset(cur)
    back = sorted(_registered(after) - _registered(before))

    # What still removes the rows this exclusion matched: the sheet, or another one.
    keys = after.attrs.get("exclusion_keys") or {}
    _, remaining = transform_sources.load_rules(cur)
    still = []
    for record_id in sorted(_matched(keys, rows)):
        match = transform_sources.matching_exclusion(remaining, *keys[record_id])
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
         scope=_scope_of(rows), rows=rows, reason=first["reason"], note=text, records=back)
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


def list_exclusions(cur) -> dict:
    """Every exclusion made in the app, newest first, one entry per action: the rows
    added_by an admin (or by no one, before the sync named its own), with every record
    they take out (a whole paper can take several; a script's rows carry no FLoRA ID),
    looked up from the rows they match. An exclusion that matches no row any more (its
    identifiers changed since) or whose record is in FLoRA again is flagged: it no
    longer does what it says."""
    cur.execute(f"SELECT {_COLUMNS} FROM transform_exclusions WHERE {_APP_ROWS} "
                "ORDER BY added_at DESC, exclusion_id", (list(SYNCED),))
    groups = {}
    for row in cur.fetchall():
        groups.setdefault(_group_key(dict(row)), []).append(dict(row))
    found, matched, registered = {}, {}, set()
    if groups:
        frame = flora_service.dataset(cur)
        keys = frame.attrs.get("exclusion_keys") or {}
        registered = _registered(frame)
        for rows in groups.values():
            matched[rows[0]["exclusion_id"]] = _matched(keys, rows)
        found = _records_of(cur, set().union(*matched.values()))
    entries = []
    for rows in groups.values():
        first = rows[0]
        records = ([{"flora_id": first["flora_id"], "export_id": first["export_id"]}]
                   if first["flora_id"] else [])
        for record_id in sorted(matched.get(first["exclusion_id"], ())):
            for record in found.get(record_id, []):
                entry = {"flora_id": record["flora_id"], "export_id": record["export_id"]}
                if entry not in records:
                    records.append(entry)
        entries.append({
            "exclusion_id": first["exclusion_id"], "scope": _scope_of(rows),
            "identifiers": [{"doi_o": r["doi_o"], "doi_r": r["doi_r"], "url_r": r["url_r"]}
                            for r in rows],
            "reason": first["reason"], "added_by": first["added_by"],
            "added_at": first["added_at"], "records": records,
            "by_script": not first["flora_id"],
            "matches_now": bool(matched.get(first["exclusion_id"])),
            "back_in_flora": [r["flora_id"] for r in records if r["flora_id"] in registered]})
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
        entries.append({
            "log_id": row["log_id"], "action": row["action"], "flora_id": row["flora_id"],
            "export_id": row["export_id"], "scope": row["scope"],
            "identifiers": [{"doi_o": r.get("doi_o"), "doi_r": r.get("doi_r"),
                             "url_r": r.get("url_r")} for r in rows],
            "reason": row["reason"], "note": row["note"], "records": list(row["records"] or []),
            "done_by": row["done_by"], "done_at": row["done_at"],
            # On a restore: who had excluded it, and when.
            "excluded_by": first.get("added_by") if row["action"] == "restored" else None,
            "excluded_at": first.get("added_at") if row["action"] == "restored" else None})
    return entries


def audit_detail(result: dict) -> dict:
    """An exclusion's audit event: its rows and the records it removed, capped."""
    removed = result.get("removed") or []
    return {"scope": result["scope"], "reason": result["reason"],
            "exclusions": [{"doi_o": e["doi_o"], "doi_r": e["doi_r"], "url_r": e["url_r"]}
                           for e in result["exclusions"][:20]],
            "removed": removed[:NAMED_MAX], "removed_count": len(removed)}


def restore_audit_detail(result: dict) -> dict:
    return {"exclusions": [{"doi_o": r["doi_o"], "doi_r": r["doi_r"], "url_r": r["url_r"],
                            "reason": r["reason"], "added_by": r["added_by"],
                            "added_at": _stamp(r["added_at"])} for r in result["restored"][:20]],
            "note": result.get("note"), "back": result["back"][:NAMED_MAX],
            "still_excluded": len(result["still_excluded_by"])}
