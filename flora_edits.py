"""flora_edits.py — changes made to FLoRA records, and the log that keeps them.

Source records are what the entry sheets and the validated set supplied, and they
stay that way: nobody edits them by hand. A change is made to the FLoRA record a
source row feeds. Every save appends one row to `flora_record_changes`, as the
website records' admin_decisions does: who, when, each field it changed as
[before, after], and a note on each of those changes (`notes`, by field; a restore
has one `note` for the whole). The `before` values are the original entries. Each row
also holds every correction in force once it was made, so the record can be put
back to the state of any row in the log (restore()).

A save rewrites the record's row in `flora_data`, the FLoRA table the public API
reads, at once (publish()). The pipeline rebuilds that table from the source
records on every run, so every build re-applies the latest corrections from the
log on top of what it derived:

  * identifiers (doi_o, doi_r, url_o, url_r) replace the derived ones after every
    duplicate step, so a change never drops, merges or hides a record, and the row
    is then joined to the metadata again, so the title, authors and journal follow
    a corrected DOI rather than describing the paper it replaced.
    transform_sources.build() calls apply_identifiers() for this (step 6c).
  * every corrected field replaces the finished value once ids are attached, in
    apply(). The FLoRA tab, its export, validation and the published CSV all read
    the frame after this step.

A correction outlives the build that produced the value it replaces: a sync or an
enrichment refresh can change the derived value underneath, and the correction
still wins. A field reverted, or restored to before its first change, shows the
derived value again.

A record's type is corrected the same way, by change_type() alone: one save that
also sets what the new type's outcome is. apply() takes it first, because the type
decides which other corrections a record can hold and what follows from them.

Records are keyed on their permanent published id: flora_data.id, which is
flora_records.export_id. The log references the registry rather than flora_data
because a row can be corrected before it is first published — a missing title is
exactly what keeps a row out of the export.

Transport-agnostic like the other services: cursors in, plain dicts out.
"""
import json
import re
from typing import NamedTuple

import pandas as pd
from psycopg2.extras import Json

import author_overlap
import flora_store
import transform_sources
from extractor_vocab import (
    OUTCOME_COMPUTATION_VALUES,
    OUTCOME_ROBUSTNESS_VALUES,
    REPLICATION_OUTCOMES,
    derive_reproduction_outcome,
    normalize_axis_value,
    normalize_outcome,
    split_joined_outcome,
)


def _side(side):
    return [f"ref_{side}", f"doi_{side}", f"url_{side}", f"alt_identifier_{side}",
            f"title_{side}", f"author_{side}", f"journal_{side}", f"year_{side}",
            f"volume_{side}", f"issue_{side}", f"pages_{side}", f"language_{side}",
            f"oa_url_{side}", f"bibtex_ref_{side}"]


# What an editor can correct, grouped as the editor shows it. Frame column names,
# not the published ones: corrections are applied to the frame, before
# to_output_shape renames ref_* to apa_ref_*. Identity, provenance and values the
# build computes from others (the DOI hashes, OpenAlex work ids, author overlap)
# are not here: they are derived again from what is.
FIELD_GROUPS = {
    "replication": [
        ("Original", _side("o")),
        ("Replication", _side("r") + ["abstract_r"]),
        ("Outcome", ["outcome", "outcome_quote", "outcome_quote_source"]),
    ],
    "reproduction": [
        ("Original", _side("o")),
        ("Reproduction", _side("r") + ["abstract_r"]),
        # A reproduction's outcome, quote and quote source are derived from the two
        # coded axes, so the axes are what an editor corrects.
        ("Computational", ["outcome_computation", "outcome_computational_quote",
                           "out_quote_computational_source"]),
        ("Robustness", ["outcome_robustness", "outcome_robustness_quote",
                        "out_quote_robust_source"]),
    ],
}

# Read by the duplicate steps and the metadata join, so the build applies them after
# the first and repeats the second for their rows (apply_identifiers, step 6c).
IDENTIFIER_FIELDS = ("doi_o", "doi_r", "url_o", "url_r")
AXIS_FIELDS = tuple(field for name, fields in FIELD_GROUPS["reproduction"][2:]
                    for field in fields)
# The build runs these through clean_text (its step 8); a correction gets the same
# treatment, so a pasted title cannot carry markup the build would have removed.
CLEANED_FIELDS = ("title_o", "title_r", "journal_o", "journal_r", "ref_o", "ref_r",
                  "abstract_r", "outcome_quote", "outcome_computational_quote",
                  "outcome_robustness_quote")
URL_FIELDS = ("url_o", "url_r", "oa_url_o", "oa_url_r")
LONG_FIELDS = ("ref_o", "ref_r", "title_o", "title_r", "author_o", "author_r",
               "bibtex_ref_o", "bibtex_ref_r", "abstract_r", "outcome_quote",
               "outcome_computational_quote", "outcome_robustness_quote")
CHOICES = {
    "outcome": sorted(REPLICATION_OUTCOMES),
    "outcome_computation": sorted(OUTCOME_COMPUTATION_VALUES),
    "outcome_robustness": sorted(OUTCOME_ROBUSTNESS_VALUES),
}
# What a record's outcome is: what a confirmation pins, and what a change of type has
# to set (and a later save has to leave set).
CONFIRMED_FIELDS = {"replication": ("outcome",),
                    "reproduction": ("outcome_computation", "outcome_robustness")}
_YEAR_RE = re.compile(r"^(1[5-9]\d{2}|2\d{3})$")
NOTE_LIMIT = 500                                    # characters, per note


class RecordNotFound(LookupError):
    """No FLoRA record with that id in the current dataset."""


class VersionConflict(Exception):
    """The record's change log moved since the caller loaded it."""

    def __init__(self, current_version: int):
        super().__init__("This record was changed by someone else.")
        self.current_version = current_version


def editable_fields(record_type) -> list:
    groups = FIELD_GROUPS.get(record_type, FIELD_GROUPS["replication"])
    return [field for _, fields in groups for field in fields]


def field_spec(record_type) -> list:
    """The editable fields in display order, as the editor renders them."""
    groups = FIELD_GROUPS.get(record_type, FIELD_GROUPS["replication"])
    return [{"field": field, "group": group,
             "label": transform_sources.OUTPUT_RENAMES.get(field, field),
             "long": field in LONG_FIELDS, "choices": CHOICES.get(field)}
            for group, fields in groups for field in fields]


def _text(value):
    """A frame cell or request value as stripped text, None when absent.

    Years can arrive as numbers from the metadata cache; 1972.0 is the year 1972,
    not a different value from the "1972" an editor sees and sends back.
    """
    if value is None:
        return None
    if isinstance(value, float):
        if pd.isna(value):
            return None
        if value.is_integer():
            value = int(value)
    try:
        if pd.isna(value):
            return None
    except (TypeError, ValueError):
        pass
    text = str(value).strip()
    return text or None


def _lines(value):
    """Text with every line break written as \\n. A browser sends a textarea's
    breaks as \\n whatever the stored value used, so comparing without this would
    take an untouched field for a changed one."""
    return None if value is None else value.replace("\r\n", "\n").replace("\r", "\n")


def _same(raw, shown) -> bool:
    """Whether a submitted value is the one the editor was shown: equal once line
    breaks are written alike, or equal but for the line breaks a one-line input
    cannot hold."""
    raw, shown = _lines(_text(raw)), _lines(shown)
    if raw == shown:
        return True
    return (raw is not None and shown is not None and "\n" in shown and "\n" not in raw
            and raw == shown.replace("\n", ""))


def clean_value(field: str, value, record_type) -> "str | None":
    """A correction as it will be stored, or ValueError saying why it cannot be.

    Blank means "this field is deliberately empty", which is a correction too.
    """
    if field not in editable_fields(record_type):
        raise ValueError(f"{field} cannot be corrected on a {record_type or 'record'}")
    text = _lines(_text(value))
    if text is None:
        return None
    if field in CLEANED_FIELDS:
        text = transform_sources.clean_text(
            text, one_line=field not in transform_sources.PARAGRAPH_COLUMNS)
    if field in ("doi_o", "doi_r"):
        doi = transform_sources.clean_doi(text)
        if not doi or not doi.startswith("10."):
            raise ValueError(f"{field} must be a DOI starting with 10. (leave it blank for none)")
        return doi
    if field in ("alt_identifier_o", "alt_identifier_r"):
        return transform_sources.normalise_identifier_list(text)
    if field == "outcome":
        outcome = normalize_outcome(text)
        if outcome not in REPLICATION_OUTCOMES:
            raise ValueError(f"outcome must be one of: {', '.join(sorted(REPLICATION_OUTCOMES))}")
        return outcome
    if field in ("outcome_computation", "outcome_robustness"):
        return normalize_axis_value(field, text)
    if field in ("year_o", "year_r") and not _YEAR_RE.match(text):
        raise ValueError(f"{field} must be a four-digit year")
    if field in URL_FIELDS and not re.match(r"^https?://\S+$", text, re.I):
        raise ValueError(f"{field} must be a web address starting with http:// or https://")
    if field in ("author_o", "author_r") and text.startswith("["):
        # The structured form the metadata join supplies. A typo in it would make
        # the author list and the overlap computed from it silently empty.
        try:
            authors = json.loads(text)
        except ValueError:
            raise ValueError(f"{field} is not valid JSON; fix it or enter the names as plain text")
        if not isinstance(authors, list):
            raise ValueError(f"{field} must be a JSON list of authors")
    return text


# ── reading the log ───────────────────────────────────────────────────────────

# The corrections in force: those recorded by each record's newest change.
_LATEST = """
    SELECT DISTINCT ON (export_id) export_id, corrections
    FROM flora_record_changes
    ORDER BY export_id, change_id DESC
"""


_REFUSED = object()


def _stored_value(export_id, field: str, value, record_type):
    """A logged correction as a build may use it, or _REFUSED.

    The log is replayed on every build, so a row that would not pass today (an older
    rule, a hand edit) must neither reach the public data nor stop the build: it is
    skipped and logged, and the record builds with its derived value.
    """
    try:
        return clean_value(field, value, record_type)
    except (TypeError, ValueError) as exc:
        print(f"[flora_edits] correction skipped on {export_id}: {exc}")
        return _REFUSED


def _corrected_type(export_id, fields: dict):
    """The type corrected on a record, or None. Replayed on every build like any
    correction, so a value that is no type is skipped and logged (_stored_value)."""
    value = fields.get("type")
    if value is None or value in tuple(FIELD_GROUPS):
        return value
    print(f"[flora_edits] correction skipped on {export_id}: {value!r} is not a record type")
    return None


def _table_exists(cur) -> bool:
    """The nightly job runs from the repository and can reach the database before
    the deployed site's init_db() has created the table."""
    cur.execute("SELECT to_regclass('flora_record_changes') IS NOT NULL AS present")
    return bool(cur.fetchone()["present"])


def load(cur) -> dict:
    """Every correction in force: {export_id: {field: value}}."""
    if not _table_exists(cur):
        return {}
    cur.execute(_LATEST)
    return {row["export_id"]: dict(row["corrections"])
            for row in cur.fetchall() if row["corrections"]}


def load_identifiers(cur) -> dict:
    """Identifier corrections, with the source rows each record may be built from.

    The build has no published ids yet, so a record is found by the source rows it
    claims in the registry: its primary first, then the rows it absorbed or once
    derived from. Those matter on the run where a duplicate ruling changes which row
    survives: the registry is refreshed only after that build, so the primary alone
    would miss the new survivor and its corrected DOI would go out with the old
    paper's metadata.
    """
    if not _table_exists(cur):
        return {}
    cur.execute(f"""
        SELECT c.export_id, c.corrections, f.primary_source_record_id::text AS primary_id,
               f.merged_source_record_ids::text[] AS merged_ids,
               f.historical_source_record_ids::text[] AS historical_ids
        FROM ({_LATEST}) c JOIN flora_records f ON f.export_id = c.export_id
    """)
    records = []
    for row in cur.fetchall():
        # Editable on every record type, so the type does not change the answer.
        fields = {field: _stored_value(row["export_id"], field, value, "replication")
                  for field, value in (row["corrections"] or {}).items()
                  if field in IDENTIFIER_FIELDS}
        fields = {field: value for field, value in fields.items() if value is not _REFUSED}
        if fields:
            candidates = [row["primary_id"], *(row["merged_ids"] or []),
                          *(row["historical_ids"] or [])]
            records.append((list(dict.fromkeys(candidates)), fields))
    if not records:
        return {}
    cur.execute("SELECT primary_source_record_id::text AS id FROM flora_records")
    return {"records": records, "primaries": {row["id"] for row in cur.fetchall()}}


def identifier_values(cur, fields) -> list:
    """Corrected identifiers on live records, for enrich_works to fetch metadata for.

    Without this a corrected DOI would never be looked up, and the row would lose
    its title, and with it its place in the export, for good.
    """
    if not _table_exists(cur):
        return []
    cur.execute(f"""
        SELECT c.corrections
        FROM ({_LATEST}) c JOIN flora_records f ON f.export_id = c.export_id
        WHERE f.retired_at IS NULL
    """)
    values = {value for row in cur.fetchall()
              for field, value in (row["corrections"] or {}).items()
              if field in fields and value}
    return sorted(values)


# ── applying them to a build ─────────────────────────────────────────────────

def _set(frame, idx, column, value):
    if column not in frame.columns:
        frame[column] = None
    # A column the metadata join filled with numbers (a year) or nothing at all
    # (float NaN) refuses a string in place.
    if isinstance(value, str) and frame[column].dtype.kind in "biufc":
        frame[column] = frame[column].astype(object)
    frame.at[idx, column] = value


def apply_identifiers(df, identifiers: dict) -> dict:
    """Put corrected identifiers on the build's working frame, in place.

    Each record's corrections go to the row of its primary source record, or, when
    that row is not in this build, to the first row it absorbed or derived from that
    is no other record's primary. Returns {source_record_id: {field: derived value}}:
    the values replaced, which the editor shows beside each correction.
    """
    replaced = {}
    if not identifiers or df.empty:
        return replaced
    rows = {rid: idx for idx, rid in zip(df.index, df["record_id"])}
    primaries = identifiers.get("primaries") or set()
    targets, taken = [], set()
    # Primaries first: a record's own row is never given to another record.
    for candidates, fields in identifiers["records"]:
        if candidates and candidates[0] in rows:
            targets.append((candidates[0], fields))
            taken.add(candidates[0])
    for candidates, fields in identifiers["records"]:
        if not candidates or candidates[0] in rows:
            continue
        target = next((sid for sid in candidates[1:]
                       if sid in rows and sid not in primaries and sid not in taken), None)
        if target is not None:
            targets.append((target, fields))
            taken.add(target)
    for source_record_id, fields in targets:
        idx = rows[source_record_id]
        for field, value in fields.items():
            before = _text(df.at[idx, field]) if field in df.columns else None
            if field in ("doi_o", "doi_r") and before \
                    and transform_sources.DUMMY_DOI_RE.match(before):
                before = None                       # the build strips placeholders
            replaced.setdefault(source_record_id, {})[field] = before
            _set(df, idx, field, value)
    return replaced


def _from_axes(row) -> dict:
    """What a reproduction's axes make its outcome, quote and quote source."""
    return {"outcome": derive_reproduction_outcome(row.get("outcome_computation"),
                                                   row.get("outcome_robustness")),
            "outcome_quote": transform_sources.clean_text(transform_sources.derive_quote(row)),
            "outcome_quote_source": transform_sources.derive_quote_source(row)}


def apply(cur, frame, corrections: "dict | None" = None):
    """The frame with every correction in force applied. Returns a copy.

    Adds `edited_fields` (the corrected field names, space-separated, for the grid
    and its filter) and attrs["flora_edits"] = {export_id: {field: derived value}}.
    Values computed from a corrected field follow it: a reproduction's outcome,
    quote and quote source from its axes, and the author overlap from the authors.
    A corrected type comes first, and a record corrected to a replication has no
    axes, as the build leaves a replication.
    """
    if frame.empty or "export_id" not in frame.columns:
        return frame
    if corrections is None:
        corrections = load(cur)
    out = frame.copy()
    out["edited_fields"] = None
    identifier_derived = frame.attrs.get("identifier_edits") or {}
    rows = {export_id: idx for idx, export_id in zip(out.index, out["export_id"])
            if isinstance(export_id, str) and export_id}
    derived = {}
    for export_id, fields in corrections.items():
        idx = rows.get(export_id)
        if idx is None:
            # Retired, or registered after this build: nothing to correct here.
            continue
        built_type = out.at[idx, "type"]
        corrected_type = _corrected_type(export_id, fields)
        record_type = corrected_type or built_type
        allowed = set(editable_fields(record_type))
        before = identifier_derived.get(_text(out.at[idx, "source_record_id"])) or {}
        applied = {}
        if corrected_type and corrected_type != built_type:
            # On the frame before anything reads it: derive_quote goes by the row's type.
            applied["type"] = built_type
            _set(out, idx, "type", corrected_type)
        for field, value in fields.items():
            if field not in allowed:
                continue
            value = _stored_value(export_id, field, value, record_type)
            if value is _REFUSED:
                continue
            applied[field] = before[field] if field in before else (
                _text(out.at[idx, field]) if field in out.columns else None)
            _set(out, idx, field, value)
        if not applied:
            continue
        if record_type == "reproduction" and applied.keys() & {"type", *AXIS_FIELDS}:
            for field, value in _from_axes(out.loc[idx]).items():
                _set(out, idx, field, value)
        elif "type" in applied:
            for field in AXIS_FIELDS:
                _set(out, idx, field, None)
        if applied.keys() & {"author_o", "author_r"}:
            overlap, pct = author_overlap.count(out.at[idx, "author_o"], out.at[idx, "author_r"])
            _set(out, idx, "author_overlap", overlap)
            _set(out, idx, "author_overlap_pct", pct)
        out.at[idx, "edited_fields"] = " ".join(sorted(applied))
        derived[export_id] = applied
    # Shared by the frames made from this one, like the build's own (SharedAttr): with
    # some hundred corrections, copying it took longer than most of what the tab does.
    out.attrs["flora_edits"] = transform_sources.SharedAttr(derived)
    return out


# ── the editor ────────────────────────────────────────────────────────────────

def version(cur, export_id: str) -> int:
    """The record's newest change id. A save quotes it, so two editors working on
    the same record cannot overwrite each other unseen."""
    cur.execute("SELECT COALESCE(MAX(change_id), 0) AS v FROM flora_record_changes "
                "WHERE export_id = %s", (export_id,))
    return int(cur.fetchone()["v"])


def history(cur, export_id: str) -> list:
    """The record's change log, newest first."""
    cur.execute(
        """
        SELECT change_id, changed_at, admin_handle, action, note, notes, changes,
               corrections, restored_from
        FROM flora_record_changes WHERE export_id = %s
        ORDER BY change_id DESC
        """,
        (export_id,),
    )
    return [dict(row) for row in cur.fetchall()]


def source_edits(cur, export_id: str) -> list:
    """Edits made to this record's source rows before changes moved to FLoRA
    records. They changed the source rows themselves, so they are still in force."""
    cur.execute(
        """
        SELECT s.display_id, e.field, e.old_value, e.new_value, e.edited_by,
               e.edited_at, e.note
        FROM flora_records f
        JOIN source_record_edits e
          ON e.record_id = f.primary_source_record_id
          OR e.record_id = ANY(f.merged_source_record_ids)
        JOIN source_records s ON s.record_id = e.record_id
        WHERE f.export_id = %s
        ORDER BY e.edited_at DESC
        """,
        (export_id,),
    )
    return [dict(row) for row in cur.fetchall()]


# Values the editor's Change study type leaves out, though the route takes them:
# validate_flora flags a replication whose outcome says it is none, and an axis that
# cannot be determined makes a reproduction's outcome cannot_be_determined, which it
# flags too. A converted record should not start out flagged.
_NOT_OFFERED_ON_TYPE_CHANGE = {"outcome": ("not_a_replication",),
                               "outcome_computation": ("cannot_be_determined",),
                               "outcome_robustness": ("cannot_be_determined",)}


def _type_change(record: dict, derived: dict, in_force: dict) -> "dict | None":
    """What changing the record to the other type takes: the fields that type shows
    and this one does not, blank, with its outcome required; the corrections in force
    it cannot hold; and the type the build gives, while a corrected one differs from
    it. None for a record of neither type."""
    other = {"replication": "reproduction", "reproduction": "replication"}.get(record.get("type"))
    if other is None:
        return None
    shown, kept = set(editable_fields(record["type"])), set(editable_fields(other))
    fields = [{**spec, "required": spec["field"] in CONFIRMED_FIELDS[other],
               "choices": spec["choices"] and [
                   choice for choice in spec["choices"]
                   if choice not in _NOT_OFFERED_ON_TYPE_CHANGE.get(spec["field"], ())]}
              for spec in field_spec(other) if spec["field"] not in shown]
    return {"type": other, "fields": fields,
            "drops": sorted(field for field in in_force if field != "type" and field not in kept),
            "derived_type": derived.get("type")}


def editing_info(cur, record: dict, derived: dict) -> dict:
    """What the editor needs for one record: each editable field with its current
    value — for a corrected one, who changed it last and what the build derives —
    the change log, and what a change of type takes (_type_change)."""
    export_id = record["export_id"]
    log = history(cur, export_id)
    in_force = (log[0]["corrections"] or {}) if log else {}
    fields = []
    for spec in field_spec(record.get("type")):
        field = spec["field"]
        spec["value"] = _text(record.get(field))
        if field in in_force and field in derived:
            # The newest change that moved this field; any change if none did (a
            # restore can pin a value the derived one has since caught up with).
            last = next((change for change in log if field in (change["changes"] or {})),
                        log[0])
            spec["edit"] = {"derived": derived[field], "edited_by": last["admin_handle"],
                            "edited_at": last["changed_at"],
                            "note": (last.get("notes") or {}).get(field) or last["note"],
                            "change_id": last["change_id"]}
        fields.append(spec)
    return {"version": log[0]["change_id"] if log else 0, "fields": fields,
            "history": log, "source_edits": source_edits(cur, export_id),
            "type_change": _type_change(record, derived, in_force)}


class Loaded(NamedTuple):
    """What a change is checked against, read once for every change of a batch
    (flora_batch.py), which holds the records' locks itself: their logs as
    {export_id: (newest change id, corrections in force)}, and the exclusion list."""
    logs: dict
    exclusions: list


def load_logs(cur, export_ids, lock: bool = False) -> dict:
    """Loaded.logs for these records. `lock` takes each one's lock first, as _guard
    does, in order of their ids; they are held until the transaction ends."""
    export_ids = sorted(set(export_ids))
    if not export_ids:
        return {}
    if lock:
        cur.execute("SELECT pg_advisory_xact_lock(hashtext('flora_record_changes'), hashtext(id)) "
                    "FROM unnest(%s::text[]) AS id", (export_ids,))
    cur.execute(
        """
        SELECT DISTINCT ON (export_id) export_id, change_id, corrections
        FROM flora_record_changes WHERE export_id = ANY(%s)
        ORDER BY export_id, change_id DESC
        """,
        (export_ids,))
    newest = {row["export_id"]: (int(row["change_id"]), dict(row["corrections"] or {}))
              for row in cur.fetchall()}
    return {export_id: newest.get(export_id, (0, {})) for export_id in export_ids}


def _guard(cur, record: dict, expected_version, loaded: "Loaded | None" = None) -> tuple:
    """Lock the record's log, check the caller saw its newest change, and return
    (export_id, corrections in force). With `loaded`, from what a batch has read."""
    if expected_version is None:
        raise ValueError("version is required")
    export_id = record.get("export_id")
    if not export_id:
        raise ValueError("This row has no FLoRA id yet. Run the pipeline, then correct it.")
    if loaded is not None:
        current_version, in_force = loaded.logs[export_id]
        if int(expected_version) != current_version:
            raise VersionConflict(current_version)
        return export_id, dict(in_force)
    # Serialises saves to one record without touching the registry's rows, which
    # a running pipeline holds while it refreshes them.
    cur.execute("SELECT pg_advisory_xact_lock(hashtext('flora_record_changes'), hashtext(%s))",
                (export_id,))
    current_version = version(cur, export_id)
    if int(expected_version) != current_version:
        raise VersionConflict(current_version)
    if not current_version:
        return export_id, {}
    cur.execute("SELECT corrections FROM flora_record_changes WHERE change_id = %s",
                (current_version,))
    return export_id, dict(cur.fetchone()["corrections"] or {})


def _change(export_id, record, derived, in_force, corrections, action, admin,
            note=None, restored_from=None, notes=None) -> dict:
    """One row of the log, not written yet: every field whose value moves, as [before,
    after], with the note given on each of those fields (`notes`) or on the whole
    (`note`). No `changes`: nothing moves, and there is nothing to write."""
    def derived_value(field):
        return derived[field] if field in derived else _text(record.get(field))

    # Every editor action (save, type change, revert or restore) uses this log.
    # Keep an outgoing preprint in the same atomic correction as its replacement.
    from preprint_identifiers import preserve_preprint
    corrections = dict(corrections)
    for side in ('o', 'r'):
        doi, alt = 'doi_' + side, 'alt_identifier_' + side
        before = in_force.get(doi, derived_value(doi))
        after = corrections.get(doi, derived_value(doi))
        existing = corrections.get(alt, derived_value(alt))
        retained = preserve_preprint(existing, before, after)
        if retained != existing:
            corrections[alt] = retained

    changes = {}
    for field in sorted(set(in_force) | set(corrections)):
        before = in_force[field] if field in in_force else derived_value(field)
        after = corrections[field] if field in corrections else derived_value(field)
        # Logged when the value moves, and also when only the correction comes or
        # goes: dropping one that equals the derived value changes nothing shown,
        # but the field follows the source again from then on.
        if before != after or (field in in_force) != (field in corrections) \
                or in_force.get(field) != corrections.get(field):
            changes[field] = [before, after]
    # A note belongs to the change of its field: one on a field the save left as
    # it was has nothing to explain.
    notes = {field: text for field, text in ((field, _text(text))
                                              for field, text in (notes or {}).items())
             if field in changes and text}
    return {"export_id": export_id, "admin": admin, "action": action, "note": _text(note),
            "changes": changes, "corrections": corrections, "restored_from": restored_from,
            "notes": notes,
            # What the change does to the corrections: set or changed, or dropped.
            "changed_fields": sorted(f for f in changes if f in corrections),
            "reverted_fields": sorted(f for f in changes if f in in_force and f not in corrections)}


def _append(cur, change: dict) -> dict:
    """Append one change to the log, unless nothing moves, and say what it did."""
    change_id = None
    if change["changes"]:
        cur.execute(
            """
            INSERT INTO flora_record_changes
                (export_id, admin_id, admin_handle, action, note, changes, corrections,
                 restored_from, notes)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING change_id
            """,
            (change["export_id"], change["admin"].get("id"), change["admin"]["handle"],
             change["action"], change["note"], Json(change["changes"]),
             Json(change["corrections"]), change["restored_from"], Json(change["notes"])),
        )
        change_id = cur.fetchone()["change_id"]
    return {"export_id": change["export_id"], "change_id": change_id,
            "changed_fields": change["changed_fields"],
            "reverted_fields": change["reverted_fields"],
            "version": change_id or version(cur, change["export_id"])}


def append_all(cur, changes: list, admin: dict) -> dict:
    """Append a batch's changes, worked out by prepare_save() and prepare_type_change(),
    one per record, in one statement. {export_id: change id}."""
    if not changes:
        return {}
    cur.execute(
        """
        INSERT INTO flora_record_changes
            (export_id, admin_id, admin_handle, action, note, changes, corrections, notes)
        SELECT export_id, %s::int, %s, action, note, changes, corrections, notes
        FROM jsonb_to_recordset(%s) AS change(export_id text, action text, note text,
            changes jsonb, corrections jsonb, notes jsonb)
        RETURNING export_id, change_id
        """,
        (admin.get("id"), admin["handle"],
         Json([{key: change[key] for key in ("export_id", "action", "note", "changes",
                                             "corrections", "notes")} for change in changes])))
    return {row["export_id"]: int(row["change_id"]) for row in cur.fetchall()}


def _checked_notes(notes) -> dict:
    """The notes on a change's fields, or ValueError saying why one cannot be kept."""
    notes = dict(notes or {})
    for field, text in notes.items():
        if not isinstance(text, str):
            raise ValueError(f"The note on {field} must be text")
        if len(text) > NOTE_LIMIT:
            raise ValueError(f"The note on {field} is longer than {NOTE_LIMIT} characters")
    return notes


def save(cur, record: dict, derived: dict, fields: dict, revert, expected_version,
         admin: dict, notes: "dict | None" = None) -> dict:
    """Record an editor's changes to one FLoRA record as one row of its log.

    `record` is the record as the FLoRA tab currently shows it and `derived` the
    build's own values for the fields already corrected (apply()'s attrs).

    `fields` maps a field to its new value; `revert` names corrections to drop, so
    the derived value shows again; `notes` maps a field to the note on its change.
    A value equal to what is shown changes nothing.
    A value equal to what the build derives drops the correction rather than storing
    a copy of it, so a later change to the source or the metadata flows through.

    Raises VersionConflict if another change landed since the caller loaded it.
    """
    return _append(cur, prepare_save(cur, record, derived, fields, revert, expected_version,
                                     admin, notes))


def prepare_save(cur, record: dict, derived: dict, fields: dict, revert, expected_version,
                 admin: dict, notes: "dict | None" = None,
                 loaded: "Loaded | None" = None) -> dict:
    """The change save() records, checked but not written (_change). With `loaded`, a
    batch's own reading, nothing is locked or read."""
    record_type = record.get("type")
    fields, revert = dict(fields or {}), list(dict.fromkeys(revert or []))
    allowed = set(editable_fields(record_type))
    unknown = sorted((set(fields) | set(revert)) - allowed)
    if unknown:
        raise ValueError(f"Cannot be corrected on a {record_type or 'record'}: {', '.join(unknown)}")
    if set(fields) & set(revert):
        raise ValueError("A field cannot be changed and reverted in the same save")
    notes = _checked_notes(notes)
    export_id, in_force = _guard(cur, record, expected_version, loaded)

    corrections = dict(in_force)
    for field in revert:
        corrections.pop(field, None)
    for field, raw in fields.items():
        shown = in_force[field] if field in in_force else _text(record.get(field))
        if _same(raw, shown):
            continue                                # untouched; not even re-validated
        new = clean_value(field, raw, record_type)
        if new == shown:
            continue
        base = derived.get(field, shown) if field in in_force else shown
        if new == base and field in in_force:
            corrections.pop(field)                  # back to the derived value
        else:
            corrections[field] = new
    if "type" in corrections:
        # The build gave this record another type's outcome, or none at all, so
        # dropping one of these would leave it half converted.
        needed = [field for field in CONFIRMED_FIELDS.get(record_type, ())
                  if field in in_force and field not in corrections]
        if needed:
            raise ValueError(f"This record's type was changed, so it needs {', '.join(needed)}. "
                             "Change the type back, or restore an earlier version, to undo it.")
    _refuse_excluded(cur, record, derived, in_force, corrections, loaded)
    return _change(export_id, record, derived, in_force, corrections, "edit", admin, notes=notes)


def restore(cur, record: dict, derived: dict, change_id: int, expected_version,
            admin: dict, note: str = "") -> dict:
    """Put the record back as it was right after one change in its log, or before
    the first (change_id 0: the derived values). Recorded as a change itself, so a
    restore can be undone by restoring the change before it."""
    export_id, in_force = _guard(cur, record, expected_version)
    if int(change_id):
        cur.execute("SELECT corrections FROM flora_record_changes "
                    "WHERE change_id = %s AND export_id = %s", (int(change_id), export_id))
        row = cur.fetchone()
        if row is None:
            raise RecordNotFound(f"change {change_id} of {export_id}")
        stored = row["corrections"] or {}
        # The type that row gives the record, not the one it has now: a restore can
        # cross a change of type, in either direction.
        allowed = set(editable_fields(_corrected_type(export_id, stored)
                                      or derived.get("type", record.get("type"))))
        target = {field: value for field, value in stored.items()
                  if field in allowed or field == "type"}
    else:
        target = {}
    _refuse_excluded(cur, record, derived, in_force, target)
    return _append(cur, _change(export_id, record, derived, in_force, target, "restore", admin,
                                note, restored_from=int(change_id) or None))


def outcome_options(record: dict) -> list:
    """The outcomes a record's duplicate source rows gave, where no rule chose
    between them (its outcome_conflict, "failed | uninformative")."""
    return [part.strip() for part in str(record.get("outcome_conflict") or "").split(" | ")
            if part.strip()]


def _chosen_values(record_type, outcome) -> dict:
    """The corrections that make `outcome` the record's outcome: a replication's
    outcome, or the two axes a reproduction's outcome is derived from."""
    if record_type == "replication":
        return {"outcome": clean_value("outcome", outcome, record_type)}
    computation, robustness = split_joined_outcome(outcome)
    if computation is None:                      # "cannot_be_determined": neither axis
        computation = robustness = "cannot_be_determined"
    return {"outcome_computation": clean_value("outcome_computation", computation, record_type),
            "outcome_robustness": clean_value("outcome_robustness", robustness, record_type)}


def confirm_outcome(cur, record: dict, derived: dict, expected_version, admin: dict,
                    note: str = "", outcome: "str | None" = None) -> dict:
    """Settle an outcome its duplicate source rows disagreed on (the FLoRA tab's
    Conflicts), as a change of its own: one of the outcomes they gave is chosen.

    Without `outcome`, or with the one shown, the shown values are confirmed: a save
    that changes nothing records nothing, so they are stored as corrections (a
    reproduction's two axes). With another of the duplicates' outcomes, that one is
    stored instead. Either way it is a person's decision from then on, like any
    correction: it holds over later builds and can be restored away like any other.
    """
    record_type = record.get("type")
    fields = CONFIRMED_FIELDS.get(record_type)
    if not fields:
        raise ValueError(f"A {record_type or 'record'} has no outcome to confirm")
    note = _text(note)
    if note and len(note) > NOTE_LIMIT:
        raise ValueError(f"The note is longer than {NOTE_LIMIT} characters")
    # The version first: a page loaded before someone else settled the clash offers
    # outcomes the record no longer has, and has to reload rather than be refused.
    export_id, in_force = _guard(cur, record, expected_version)
    chosen = _text(outcome)
    if chosen and chosen != _text(record.get("outcome")):
        options = outcome_options(record)
        if chosen not in options:
            raise ValueError("Choose one of the outcomes its duplicates gave: "
                             + (", ".join(options) or "this record has no outcome clash"))
        values = _chosen_values(record_type, chosen)
    else:
        values = {}
    corrections = dict(in_force)
    for field in fields:
        if field in values:
            corrections[field] = values[field]
        else:
            corrections.setdefault(field, _text(record.get(field)))
    return _append(cur, _change(export_id, record, derived, in_force, corrections, "confirm",
                                admin, note=note))


def change_type(cur, record: dict, derived: dict, new_type: str, fields: dict,
                expected_version, admin: dict, notes: "dict | None" = None) -> dict:
    """Change a record between replication and reproduction, as one row of its log.

    `fields` sets what the new type's outcome is, in the same save, so a record is
    never half converted: a reproduction's two axes, or a replication's outcome. It
    can set anything else the new type shows too; a reproduction's quotes and their
    sources are optional, and a normal save can add them later.

    Corrections in force that the new type cannot hold leave the new row; the log
    keeps them, so a restore brings them back. Changing to the type the build gives
    drops the type correction, as save() drops a value equal to the derived one.
    The record keeps its permanent id, and its flora_id and source.

    Logged with action "edit": the table's CHECK has no action for this, and the
    row's `changes` say what it is.
    Raises VersionConflict if another change landed since the caller loaded it.
    """
    return _append(cur, prepare_type_change(cur, record, derived, new_type, fields,
                                            expected_version, admin, notes))


def prepare_type_change(cur, record: dict, derived: dict, new_type: str, fields: dict,
                        expected_version, admin: dict, notes: "dict | None" = None,
                        loaded: "Loaded | None" = None) -> dict:
    """The change change_type() records, checked but not written; `loaded` as in
    prepare_save()."""
    if new_type not in FIELD_GROUPS:
        raise ValueError("type must be replication or reproduction")
    notes = _checked_notes(notes)
    # The version first: a page loaded before someone else changed the type has to
    # reload rather than be told the record already is what it asked for.
    export_id, in_force = _guard(cur, record, expected_version, loaded)
    if new_type == record.get("type"):
        raise ValueError(f"This record is already a {new_type}")
    allowed = set(editable_fields(new_type))
    unknown = sorted(set(fields or {}) - allowed)
    if unknown:
        raise ValueError(f"Cannot be corrected on a {new_type}: {', '.join(unknown)}")
    cleaned = {field: clean_value(field, raw, new_type) for field, raw in (fields or {}).items()}
    missing = [field for field in CONFIRMED_FIELDS[new_type] if not cleaned.get(field)]
    if missing:
        raise ValueError(f"A {new_type} needs {', '.join(missing)}")
    corrections = {**{field: value for field, value in in_force.items() if field in allowed},
                   **cleaned}
    if new_type != derived.get("type", record.get("type")):
        corrections["type"] = new_type
    _refuse_excluded(cur, record, derived, in_force, corrections, loaded)
    # A dropped correction's field now shows what the new type makes of it, which is
    # not the derived value _change would log: a replication has no axes, and a
    # reproduction's outcome comes from them.
    follows = (_from_axes({**corrections, "type": new_type})
               if new_type == "reproduction" else {})
    shown = {field: follows.get(field) for field in set(in_force) - set(corrections) - {"type"}}
    return _change(export_id, record, {**derived, **shown}, in_force, corrections, "edit",
                   admin, notes=notes)


def _refuse_excluded(cur, record, derived, in_force, corrections, loaded=None):
    """Refuse a change that puts a record on an excluded identifier.

    The build would leave the record out, so the change would make it disappear;
    better to say so now, with the exclusion's reason. Checked only when the change
    touches doi_o, doi_r or url_r, the identifiers exclusions match on.
    """
    moved = {field for field in ("doi_o", "doi_r", "url_r")
             if in_force.get(field) != corrections.get(field)
             or (field in in_force) != (field in corrections)}
    if not moved:
        return

    def value(field):
        if field in corrections:
            return corrections[field]
        return derived[field] if field in derived else _text(record.get(field))

    if loaded is None:
        cur.execute("SELECT doi_o, doi_r, url_r, reason FROM transform_exclusions")
        exclusions = [dict(row) for row in cur.fetchall()]
    else:
        exclusions = loaded.exclusions
    match = transform_sources.matching_exclusion(
        exclusions, value("doi_o"), value("doi_r"), value("url_r"))
    if match is not None:
        raise ValueError("These identifiers are on the exclusion list, so the record would "
                         "leave FLoRA" + (f" ({match['reason']})" if match.get("reason") else "")
                         + ". Remove the exclusion first if the record belongs in FLoRA.")


def identity_keys(frame) -> tuple:
    """What duplicate_warnings() compares: each row's record_keys and dedup_keys."""
    return transform_sources.record_keys(frame), transform_sources.dedup_keys(frame)


def duplicate_warnings(frame, record: dict, keys: "tuple | None" = None) -> list:
    """Records the duplicate steps would take for this one. They never see corrected
    identifiers — so a correction can never make a record disappear — and this says
    when one makes two records look like the same study to them: the same identifiers,
    or the same DOIs where only one of the two has a replication link, which step 5b
    combines (transform_sources.record_keys, as the build's own warning).

    `keys` is identity_keys(frame), for a batch that asks about many records of one
    frame: working them out is nearly all of the time this takes."""
    if frame.empty or not record.get("export_id"):
        return []
    mine = frame["export_id"] == record["export_id"]
    if not mine.any():
        return []
    groups, keys = keys or identity_keys(frame)
    group = groups[mine].iloc[0]
    if pd.isna(group):
        return []                                   # no identifiers to compare
    key = keys[mine].iloc[0]
    others = (groups == group) & ~mine
    return [f"{row.get('flora_id') or row.get('source_display_id')} "
            + ("has the same original and replication identifiers" if other == key
               else "has the same original and replication DOIs, and only one of the two "
                    "has a replication link")
            + ". If it is the same study, rule one of them a duplicate in Source Records; "
              "if they are different studies, nothing to do."
            for row, other in zip(frame[others].to_dict("records"), keys[others])]


def change_watermark(cur) -> int:
    """The newest change id, which a pipeline run notes as it starts."""
    if not _table_exists(cur):
        return 0
    cur.execute("SELECT COALESCE(MAX(change_id), 0) AS v FROM flora_record_changes")
    return int(cur.fetchone()["v"])


def changed_since(cur, watermark: int) -> set:
    """The records changed after a pipeline run noted the watermark. Each change
    rewrote its own row in flora_data, so the run keeps those rows as they are."""
    if not _table_exists(cur):
        return set()
    cur.execute("SELECT DISTINCT export_id FROM flora_record_changes WHERE change_id > %s",
                (int(watermark or 0),))
    return {row["export_id"] for row in cur.fetchall()}


# ── writing a change through to the FLoRA table ──────────────────────────────

def _published(rows: list) -> dict:
    """FLoRA tab rows as flora_data stores them, by id: the output contract, serialised
    and read back exactly as a pipeline snapshot is, so a value written here equals the
    one the next run would write."""
    # As objects: beside a blank, a whole number would become 5.0.
    frame = pd.DataFrame(rows, dtype=object)
    _, records, _ = flora_store._snapshot(transform_sources.to_output_shape(frame))
    return {record["id"]: record for record in records}


def _altered(old: dict, new: dict) -> dict:
    """The flora_data values that differ between two _published rows of a record."""
    return {column: value for column, value in new.items()
            if column not in ("id", "id_md5") and value != old.get(column)}


def publish(cur, before: dict, after: dict) -> bool:
    """Rewrite the record's row in flora_data with what a change altered.

    `before` and `after` are the record as the FLoRA tab showed it either side of
    the change, so everything that follows from it — a title brought in by a
    corrected DOI, an outcome derived from corrected axes — is written too, and
    nothing the change did not touch. Returns False when the record has no live
    row there yet (or the change leaves it untitled, which keeps it out of the
    export); the next pipeline run publishes it with the change applied.

    Moves the table's revision, which the public API's cache keys on and which
    makes a pipeline run that started before the change rebuild rather than
    overwrite it.
    """
    if transform_sources.drop_untitled(pd.DataFrame([after])).empty:
        return False
    [old], [new] = _published([before]).values(), _published([after]).values()
    changed = _altered(old, new)
    if not changed:
        return False
    data = [column for column in flora_store.DATA_COLUMNS if column in changed]
    extras = {column: value for column, value in changed.items()
              if column not in flora_store.DATA_COLUMNS}
    # Column names come from the checked-in schema contract, never from input.
    assignments = "".join(f"{column} = %s, " for column in data)
    cur.execute(
        f"""
        UPDATE flora_data
           SET {assignments}extra_fields = extra_fields || %s::jsonb,
               record_version = record_version + 1, updated_at = NOW()
         WHERE id = %s AND retired_at IS NULL
        """,
        [*(changed[column] for column in data), Json(extras), new["id"]],
    )
    if not cur.rowcount:
        return False
    cur.execute("UPDATE flora_data_metadata SET updated_at = NOW() WHERE singleton")
    return True


def publish_many(cur, pairs: list) -> set:
    """publish() for every (before, after) of a batch, in one statement that moves the
    table's revision once. Returns the export_ids whose rows it rewrote."""
    kept = transform_sources.drop_untitled(pd.DataFrame([after for _, after in pairs])).index
    titled = [pairs[position] for position in kept]
    if not titled:
        return set()
    old, new = (_published([pair[side] for pair in titled]) for side in (0, 1))
    altered = {identifier: _altered(old[identifier], row) for identifier, row in new.items()}
    altered = {identifier: changed for identifier, changed in altered.items() if changed}
    if not altered:
        return set()
    # Column names come from the checked-in schema contract, never from input.
    assignments = "".join(
        f"{column} = CASE WHEN altered.data ? '{column}' THEN altered.data->>'{column}' "
        f"ELSE flora_data.{column} END, "
        for column in flora_store.DATA_COLUMNS
        if any(column in changed for changed in altered.values()))
    cur.execute(
        f"""
        UPDATE flora_data
           SET {assignments}extra_fields = flora_data.extra_fields || altered.extras,
               record_version = flora_data.record_version + 1, updated_at = NOW()
          FROM jsonb_to_recordset(%s) AS altered(id text, data jsonb, extras jsonb)
         WHERE flora_data.id = altered.id AND flora_data.retired_at IS NULL
        RETURNING flora_data.id
        """,
        (Json([{"id": identifier,
                "data": {c: v for c, v in changed.items() if c in flora_store.DATA_COLUMNS},
                "extras": {c: v for c, v in changed.items() if c not in flora_store.DATA_COLUMNS}}
               for identifier, changed in altered.items()]),))
    published = {row["id"] for row in cur.fetchall()}
    if published:
        cur.execute("UPDATE flora_data_metadata SET updated_at = NOW() WHERE singleton")
    return published
