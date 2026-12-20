"""flora_batch.py — many changes to FLoRA records, made together or not at all.

scripts/flora_admin.py sends the edits, type changes and exclusions of a batch file in
one request. Saved one by one, each takes a rebuild of FLoRA (flora_service.dataset);
here they share one transaction and one rebuild. What a change is, what refuses it and
what it logs are those of a single save: flora_edits.prepare_save() and
prepare_type_change(), and flora_exclusions.prepare().

`changes` is a list of dicts, each with the `number` its answer and its refusal name it by:

    {number, action: "edit", id, fields, revert, version, notes, expected_changes}
    {number, action: "change-type", id, type, fields, version, notes, expected_changes}
    {number, action: "exclude", id, scope, reason, expected_removals, expected_matches}

An exclusion's scope is any of the single one's: "record" (this record only, whatever
its sources), "pair" or "paper" (entry-sheet records only).

check() says what each would do and which are refused; it writes nothing and waits for
nobody. apply() makes them all, or raises BatchRefused and nothing is kept.

NO CHANGE IS MADE THAT THE DRY RUN DID NOT SHOW
-----------------------------------------------
apply() works every change out again under its locks. An edit is refused unless it
corrects exactly the fields and values check() answered (`expected_changes`), an
exclusion unless it takes the records and matches the identifiers or source rows its
preview showed. After the rebuild it compares the two builds: exactly the records the
exclusions named have left, no row of another source has left but those of a record
excluded "this record only", every edited record is still there, and no row merged into
a record has come back as one of its own (flora_exclusions.verify, _refuse_split). What merely follows from a correction (the title and authors of
a new DOI, a reproduction's outcome from its two parts) is not answered field by field;
for a new DOI check() names the paper it stands for.

CHANGES THAT MEET IN ONE BATCH
------------------------------
A change is worked out against FLoRA as it is before the batch, so two that touch one
record are refused: two edits of it, an edit and an exclusion that takes it or a row
merged into it, two exclusions that take or change it. So is an edit onto identifiers
the batch excludes. Two edits that make their records look alike are made, and both
answers say so.

WHEN THE ANSWER IS LOST
-----------------------
The audit event of a batch carries its id and commits with it, and a batch holds a lock
named after its id while it runs, so status() can tell afterwards whether it was made.

No FastAPI types here: app.py maps BatchRefused to an HTTP response.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import NamedTuple

from psycopg2 import errors

import flora_edits
import flora_exclusions
import flora_service
import security_events
import source_sync_runner

# UTC hours of the nightly sync and build. A batch that overlaps them can be published
# half-applied, and it is refused here too rather than only by the script.
NIGHTLY = (2, 5)
LOCK_TIMEOUT = "60s"
# The fields whose change can make a record look like another (duplicate_warnings).
IDENTITY_FIELDS = {"type", "doi_o", "doi_r", "url_r"}


class BatchRefused(Exception):
    """A refused batch, of which nothing is kept: an HTTP status and a detail
    {code, message, ...}."""

    def __init__(self, status: int, code: str, message: str, **extra):
        super().__init__(message)
        self.status = status
        self.detail = {"code": code, "message": message, **extra}


class _Refusal(Exception):
    """Why one change cannot be made."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


class _Plan(NamedTuple):
    refused: list       # [{number, code, message}]
    exclusions: list    # [(change, flora_exclusions.prepare(), reason, handle)]
    edits: list         # [(change, the record as shown, its logged change)]


def _now() -> datetime:
    return datetime.now(timezone.utc)


# ── working the changes out ───────────────────────────────────────────────────

def _has_nul(value) -> bool:
    if isinstance(value, dict):
        return any(_has_nul(part) for pair in value.items() for part in pair)
    if isinstance(value, (list, tuple)):
        return any(_has_nul(part) for part in value)
    return isinstance(value, str) and chr(0) in value


def _exclusion(cur, frame, change: dict, admin: dict, loaded, taken: dict) -> tuple:
    text, handle = flora_exclusions.asked(change["scope"], change["reason"], admin)
    prepared = flora_exclusions.prepare(cur, frame, change["id"], change["scope"],
                                        change["expected_removals"], change["expected_matches"],
                                        loaded)
    leaving, staying = prepared["labels"], prepared["keeps_fewer_rows"]
    clash = next((label for label in [*leaving, *staying] if label in taken), None)
    if clash is not None:
        raise _Refusal("same_record", f"Change {taken[clash][0]} also takes {clash}, or rows merged "
                                      "into it, out of FLoRA. Put this one in a later batch.")
    taken.update({label: (change["number"], True) for label in leaving})
    taken.update({label: (change["number"], False) for label in staying})
    return change, prepared, text, handle


def _edit(cur, change: dict, admin: dict, found, loaded, taken: dict, applying: bool) -> tuple:
    if found is None or (found[0].get("export_id")
                         and found[0]["export_id"] not in loaded.logs):
        raise _Refusal("not_found", "This record is not in the current FLoRA dataset.")
    record, derived = found
    label = flora_exclusions._label(record)
    if label in taken:
        number, leaves = taken[label]
        raise _Refusal("same_record", {
            True: f"Change {number} takes this record out of FLoRA.",
            False: f"Change {number} takes rows merged into this record out of FLoRA. Put this one "
                   "in a later batch.",
            None: f"Change {number} is on the same record. Put both in one change, or this one in a "
                  "later batch."}[leaves])
    if change["action"] == "edit":
        logged = flora_edits.prepare_save(
            cur, record, derived, change["fields"], change["revert"], change["version"], admin,
            change["notes"], loaded)
    else:
        logged = flora_edits.prepare_type_change(
            cur, record, derived, change["type"], change["fields"], change["version"], admin,
            change["notes"], loaded)
    if not logged["changes"]:
        raise _Refusal("no_change", "The record already has these values, so there is nothing to "
                                    "change.")
    if applying and logged["changes"] != change["expected_changes"]:
        raise _Refusal("plan_changed", "What this would change is not what the dry run showed. Run "
                                       "the dry run again.")
    taken[label] = (change["number"], None)
    return change, record, logged


def _work_out(cur, frame, changes: list, admin: dict, logs: dict, applying: bool) -> _Plan:
    """What every change would do on this frame, and every refusal. Reads only.

    The exclusions first, whatever their order in the batch: an edit is then checked
    against the exclusion list as the batch would leave it."""
    plan = _Plan([], [], [])
    taken = {}      # a record's label -> (the change that touches it, whether it leaves; None: edited)

    def attempt(change, work, into):
        try:
            if _has_nul(change):
                raise _Refusal("invalid", "It holds a character that cannot be stored (NUL).")
            into.append(work(change))
            return
        except _Refusal as exc:
            code, message = exc.code, str(exc)
        except flora_exclusions.ExclusionRefused as exc:
            code, message = exc.detail["code"], exc.detail["message"]
        except flora_edits.VersionConflict as exc:
            code, message = "version_conflict", str(exc)
        except ValueError as exc:
            code, message = "invalid", str(exc)
        plan.refused.append({"number": change["number"], "code": code, "message": message})

    exclusions = flora_exclusions.load_list(cur)
    excluding = [change for change in changes if change["action"] == "exclude"]
    if excluding:
        reading = flora_exclusions.load(cur, frame, exclusions)
        for change in excluding:
            attempt(change, lambda c: _exclusion(cur, frame, c, admin, reading, taken),
                    plan.exclusions)
    loaded = flora_edits.Loaded(logs, exclusions + [
        {**row, "reason": f"change {change['number']} of this batch: {text}"}
        for change, prepared, text, _ in plan.exclusions for row in prepared["matches_on"]])
    edits = [change for change in changes if change["action"] != "exclude"]
    records = flora_service.find_records(frame, [change["id"] for change in edits])
    for change in edits:
        attempt(change, lambda c: _edit(cur, c, admin, records.get(c["id"]), loaded, taken, applying),
                plan.edits)
    plan.refused.sort(key=lambda refusal: refusal["number"])
    return plan


def _works(cur, plan: _Plan) -> dict:
    """{change number: {doi_o or doi_r: the title of the paper its new value stands for,
    None when that is not known yet}}, for the edits that give a record a new DOI."""
    new = {change["number"]: {field: logged["changes"][field][1] for field in ("doi_o", "doi_r")
                              if logged["changes"].get(field, (None, None))[1]}
           for change, _, logged in plan.edits}
    dois = {doi for fields in new.values() for doi in fields.values()}
    titles = flora_service.work_titles(cur, dois) if dois else {}
    return {number: {field: titles[doi] for field, doi in fields.items()}
            for number, fields in new.items()}


def _logs(cur, frame, changes: list, lock: bool = False) -> dict:
    """The change logs of the records the batch edits (flora_edits.load_logs)."""
    records = flora_service.find_records(
        frame, [change["id"] for change in changes if change["action"] != "exclude"])
    return flora_edits.load_logs(
        cur, [record["export_id"] for record, _ in records.values() if record.get("export_id")], lock)


# ── the check ─────────────────────────────────────────────────────────────────

def check(cur, changes: list, admin: dict) -> dict:
    """What apply() would do with these changes now: {refused: [{number, code, message}],
    changes: [{number, changes: {field: [before, after]}, works: {field: title}}]}, the
    second for those not refused (no fields for an exclusion: its preview shows what it
    does; `works` as _works() gives it). Without the refused ones, the batch can be
    applied."""
    cur.execute("SET TRANSACTION READ ONLY")
    frame = flora_service.dataset(cur)
    plan = _work_out(cur, frame, changes, admin, _logs(cur, frame, changes), applying=False)
    changed = {change["number"]: {} for change, *_ in plan.exclusions}
    changed.update({change["number"]: logged["changes"] for change, _, logged in plan.edits})
    works = _works(cur, plan)
    return {"refused": plan.refused,
            "changes": [{"number": number, "changes": changed[number], "works": works.get(number, {})}
                        for number in sorted(changed)]}


# ── applying ──────────────────────────────────────────────────────────────────

def _refuse_if_closed(cur) -> None:
    now = _now()
    if NIGHTLY[0] <= now.hour < NIGHTLY[1]:
        raise BatchRefused(409, "nightly",
                           f"Nothing was changed. It is {now:%H:%M} UTC, and batches wait until "
                           "05:00 UTC: the nightly sync and build run from 02:00.")
    if source_sync_runner.active_job_id(cur):
        raise BatchRefused(409, "pipeline_running",
                           "Nothing was changed. A pipeline run is queued or running, and it could "
                           "publish the batch half-applied. Send the batch again when it is done.")


def apply(cur, batch_id: str, changes: list, admin: dict, audit) -> dict:
    """Make every change, or raise BatchRefused; the caller's transaction then rolls back.
    `audit(action, **fields)` records a security event on this cursor.

    Answers {batch_id, made: [...]}, one entry per change: an edit's change_id, the fields
    it changed, whether the public data shows it and its warnings; an exclusion's answer
    as exclude() gives it."""
    try:
        return _apply(cur, batch_id, changes, admin, audit)
    except (errors.DeadlockDetected, errors.LockNotAvailable) as exc:
        raise BatchRefused(503, "busy",
                           "Nothing was changed. Another save was holding what the batch needs. "
                           "Try again in a minute.") from exc


def _apply(cur, batch_id, changes, admin, audit) -> dict:
    cur.execute(f"SET LOCAL lock_timeout = '{LOCK_TIMEOUT}'")
    # What status() looks at. First, so that the same request delivered twice is told it is
    # being made, and not that another batch is.
    cur.execute("SELECT pg_try_advisory_xact_lock(hashtext('flora_batch_id'), hashtext(%s)) AS free",
                (batch_id,))
    if not cur.fetchone()["free"]:
        raise BatchRefused(409, "already_running", "This batch is being made. Ask for its status.")
    cur.execute("SELECT pg_try_advisory_xact_lock(hashtext('flora_batch'), 0) AS free")
    if not cur.fetchone()["free"]:
        raise BatchRefused(409, "batch_running",
                           "Nothing was changed. Another batch is being saved. Try again in a few "
                           "minutes.")
    _refuse_if_closed(cur)
    if _event(cur, batch_id) is not None:
        raise BatchRefused(409, "already_applied", "This batch has already been made.")

    # A build may be due. Taken before the locks that make other saves wait.
    frame = flora_service.dataset(cur)
    flora_exclusions._lock(cur)
    logs = _logs(cur, frame, changes, lock=True)
    before = flora_service.dataset(cur)
    plan = _work_out(cur, before, changes, admin, logs, applying=True)
    if plan.refused:
        raise BatchRefused(409, "batch_refused",
                           f"Nothing was changed. {len(plan.refused)} of the {len(changes)} change(s) "
                           "cannot be made as shown.", refused=plan.refused)

    added = [flora_exclusions.insert(cur, prepared, text, handle)
             for _, prepared, text, handle in plan.exclusions]
    change_ids = flora_edits.append_all(cur, [logged for _, _, logged in plan.edits], admin)
    # The one rebuild: it sees the rows above, which change the cache signature.
    after = flora_service.dataset(cur)
    try:
        # The records it edits are checked by _refuse_split instead.
        flora_exclusions.verify(cur, before, after, [prepared for _, prepared, *_ in plan.exclusions],
                                edited={str(record["source_record_id"]) for _, record, _ in plan.edits})
    except flora_exclusions.ExclusionRefused as exc:
        raise BatchRefused(409, "unexpected_effect", exc.detail["message"]) from exc
    _refuse_split(before, after, plan)

    records = flora_service.find_records(after, list(change_ids))
    published = flora_edits.publish_many(
        cur, [(record, records[record["export_id"]][0]) for _, record, _ in plan.edits])
    made = {}
    keys = None
    for change, record, logged in plan.edits:
        export_id, warnings = record["export_id"], []
        if IDENTITY_FIELDS & logged["changes"].keys():
            keys = keys or flora_edits.identity_keys(after)
            warnings = flora_edits.duplicate_warnings(after, records[export_id][0], keys)
        made[change["number"]] = {
            "flora_id": record.get("flora_id"), "export_id": export_id,
            "change_id": change_ids[export_id], "changed_fields": logged["changed_fields"],
            "reverted_fields": logged["reverted_fields"], "published": export_id in published,
            "warnings": warnings}
    for (change, prepared, text, handle), rows in zip(plan.exclusions, added):
        made[change["number"]] = flora_exclusions.finish(cur, prepared, rows, text, handle)

    # Asked again: a run queued since would overlap the batch just the same.
    _refuse_if_closed(cur)
    _record(cur, batch_id, plan, made, change_ids, audit)
    return {"batch_id": batch_id,
            "made": [{"number": number, **made[number]} for number in sorted(made)]}


def _refuse_split(before, after, plan: _Plan) -> None:
    """Refuse a rebuild in which a source row that was merged into a record is a record of
    its own, which no dry run shows: the two were linked as versions of one paper, and a
    correction of the record's identifiers undoes that (preprint_dedup.merge_publication_pair)."""
    owners, standing = flora_exclusions._owners(before), set(after["source_record_id"])
    own = set(before["source_record_id"])
    split = {}                                      # the record's source row -> what left it
    for _, row in after[~after["source_record_id"].isin(own)].iterrows():
        position = owners.get(str(row["source_record_id"]))
        record = None if position is None else before["source_record_id"].iloc[position]
        if record in standing:
            split.setdefault(record, []).append(flora_exclusions._label(row))
    if not split:
        return
    numbers = {record["source_record_id"]: change["number"] for change, record, _ in plan.edits}
    named = flora_exclusions._named([label for labels in split.values() for label in labels])
    raise BatchRefused(
        409, "unexpected_effect",
        f"Nothing was changed. {named} would become a record of its own again, which the dry run "
        "did not show.",
        refused=[{"number": numbers[record], "code": "unexpected_effect",
                  "message": f"It would bring {flora_exclusions._named(labels)}, now merged into this "
                             "record, back as a record of its own. Leave it out of the batch; if that is "
                             "right, make it by itself."}
                 for record, labels in split.items() if record in numbers])


def _record(cur, batch_id, plan, made, change_ids, audit) -> None:
    """One event per exclusion, as a single one has, and one for the batch. The edits'
    record is their change log."""
    removed = 0
    for change, *_ in plan.exclusions:
        result = made[change["number"]]
        removed += len(result["removed"])
        audit(security_events.FLORA_EXCLUDED, target_kind="flora_record",
              target_id=result["export_id"] or result["flora_id"],
              detail=flora_exclusions.audit_detail(result))
    type_changes = sum(change["action"] == "change-type" for change, *_ in plan.edits)
    audit(security_events.FLORA_BATCH_APPLIED, target_kind="flora_batch", target_id=batch_id,
          detail={"changes": len(made), "edits": len(plan.edits) - type_changes,
                  "type_changes": type_changes, "exclusions": len(plan.exclusions),
                  "records_removed": removed,
                  "first_change_id": min(change_ids.values(), default=None),
                  "last_change_id": max(change_ids.values(), default=None)})
    # security_events.record() never raises. But a failed insert aborts the transaction,
    # and its commit would then roll everything back without a word while the caller was
    # told the batch was made.
    try:
        kept = _event(cur, batch_id)
    except errors.InFailedSqlTransaction:
        kept = None
    if kept is None:
        raise BatchRefused(503, "not_recorded",
                           "Nothing was changed. The batch could not be written to the audit log.")


# ── afterwards ────────────────────────────────────────────────────────────────

def _event(cur, batch_id: str) -> "dict | None":
    cur.execute("SELECT occurred_at, actor_handle, detail FROM security_events "
                "WHERE action = %s AND target_id = %s",
                (security_events.FLORA_BATCH_APPLIED, batch_id))
    found = cur.fetchone()
    return dict(found) if found else None


def status(cur, batch_id: str) -> dict:
    """Whether a batch was made: {batch_id, status: applied | running | not_applied}, and
    for an applied one when, by whom and its counts.

    The lock first: a batch makes its event visible before it lets the lock go, so one
    that ends between the two questions is found by the second."""
    cur.execute("SELECT pg_try_advisory_xact_lock_shared(hashtext('flora_batch_id'), hashtext(%s)) "
                "AS free", (batch_id,))
    if not cur.fetchone()["free"]:
        return {"batch_id": batch_id, "status": "running"}
    event = _event(cur, batch_id)
    if event is None:
        return {"batch_id": batch_id, "status": "not_applied"}
    return {"batch_id": batch_id, "status": "applied",
            "applied_at": event["occurred_at"].astimezone(timezone.utc),
            "applied_by": event["actor_handle"], "counts": event["detail"]}
