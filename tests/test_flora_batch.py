"""Many changes to FLoRA records, made together or not at all (flora_batch.py), without a
database: what refuses a change or a batch, and the routes.

The build runs for real on source rows given here, over the in-memory tables of
tests/test_flora_exclusions.py, which here also hold the change log, flora_data's
updates and the audit events. What needs PostgreSQL (the locks, the rollback, one
rebuild, the same result as saves one by one) is in tests/test_flora_batch_database.py.
"""
import ast
import json
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Annotated, Literal
from unittest.mock import Mock
from uuid import UUID

import pytest
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.testclient import TestClient
from psycopg2 import errors
from pydantic import BaseModel, ConfigDict, Field, field_validator

import flora_batch
import flora_edits
import flora_exclusions
import flora_service
import preprint_dedup
import security_events
from tests import test_flora_exclusions
from tests.test_flora_exclusions import (ADMIN, ARTICLE, GOOLSBEE, NBER, ORIGINAL, OTHER_ORIGINAL,
                                         REPORT, source)

ROOT = Path(__file__).resolve().parents[1]
BATCH_ID = "5d1c2d4e-0000-4000-8000-000000000009"
PREPRINT, JOURNAL = "10.31234/osf.io/abcde", "10.9999/journal.1"
# Records are published only with a title on both sides.
TITLED = {doi: {"title": f"The paper {doi}", "authors": "Ana Fox"} for doi in (
    ORIGINAL, OTHER_ORIGINAL, REPORT, "10.9999/report.2", "10.9999/report.3", PREPRINT, JOURNAL)}


class Db(test_flora_exclusions.Db):
    """With the tables a batch reads and writes besides."""

    def __init__(self, *rows, changes=None, held=None, events=(), **tables):
        super().__init__(*rows, **{"metadata": TITLED, **tables})
        self.changes = dict(changes or {})          # {export_id: (change_id, corrections)}
        self.held, self.events = held, list(events)     # held: a lock another session has
        self.published = []

    def _answer(self, sql, params):
        if "pg_try_advisory_xact_lock" in sql:
            return [{"free": f"hashtext('{self.held}')" not in sql}]
        if "FROM flora_record_changes WHERE export_id = ANY" in sql:
            return [{"export_id": export_id, "change_id": change_id, "corrections": corrections}
                    for export_id, (change_id, corrections) in self.changes.items()
                    if export_id in params[0]]
        if sql.startswith("INSERT INTO flora_record_changes"):
            made = []
            for change in params[2].adapted:
                number = 100 + len(self.changes)
                self.changes[change["export_id"]] = (number, change["corrections"])
                made.append({"export_id": change["export_id"], "change_id": number})
            return made
        if sql.startswith("UPDATE flora_data SET"):
            self.published.extend(params[0].adapted)
            return [{"id": row["id"]} for row in params[0].adapted]
        if "FROM security_events" in sql:
            return [e for e in self.events if (e["action"], e["target_id"]) == params]
        return super()._answer(sql, params)

    def audit(self, action, **fields):
        self.events.append({"action": action, "occurred_at": datetime(2026, 12, 10, tzinfo=timezone.utc),
                            "actor_handle": "luke", **fields})

    def writes(self):
        return [sql for sql in self.sql if sql.strip().startswith(("INSERT", "UPDATE", "DELETE"))]


def dataset(cur):
    """The exclusion tests' frame, with the corrections in force."""
    cur.reads = getattr(cur, "reads", 0) + 1
    return flora_edits.apply(cur, test_flora_exclusions.dataset(cur),
                             {export_id: corrections for export_id, (_, corrections) in cur.changes.items()})


@pytest.fixture(autouse=True)
def tab(monkeypatch):
    monkeypatch.setattr(preprint_dedup, "load_confirmed", lambda path=None: [])
    monkeypatch.setattr(flora_service, "dataset", dataset)
    monkeypatch.setattr(flora_service, "work_titles", lambda cur, dois: {
        doi: cur.metadata.get(doi, {}).get("title") for doi in dois})
    monkeypatch.setattr(flora_batch, "_now", lambda: datetime(2026, 12, 10, 12, tzinfo=timezone.utc))


def edit(number, flora_id, fields=None, version=0, revert=(), **more):
    return {"number": number, "action": "edit", "id": flora_id, "fields": dict(fields or {}),
            "revert": list(revert), "version": version, "notes": {}, "expected_changes": None, **more}


def to_reproduction(number, flora_id, version=0, **more):
    return {"number": number, "action": "change-type", "id": flora_id, "type": "reproduction",
            "fields": {"outcome_computation": "computational issues", "outcome_robustness": "not checked"},
            "version": version, "notes": {}, "expected_changes": None, **more}


def exclusion(number, flora_id, removes=None, matches=((ORIGINAL, REPORT),), scope="pair", **more):
    return {"number": number, "action": "exclude", "id": flora_id, "scope": scope,
            "reason": "a commentary", "expected_removals": list(removes or [flora_id]),
            "expected_matches": [{"doi_o": doi_o, "doi_r": doi_r, "url_r": None} for doi_o, doi_r in matches],
            **more}


def checked(cur, *changes):
    """The check's refusals as {number: code}, and what it says the others change."""
    answer = flora_batch.check(cur, list(changes), ADMIN)
    return ({r["number"]: r["code"] for r in answer["refused"]},
            {c["number"]: c["changes"] for c in answer["changes"]})


def as_shown(cur, *changes):
    """The changes as the script sends them after its dry run."""
    _, changed = checked(cur, *changes)
    return [{**change, "expected_changes": changed.get(change["number"])}
            if change["action"] != "exclude" else change for change in changes]


def apply(cur, *changes, audit=None, batch_id=BATCH_ID):
    return flora_batch.apply(cur, batch_id, list(changes), ADMIN, audit or cur.audit)


def refusal(call):
    with pytest.raises(flora_batch.BatchRefused) as caught:
        call()
    return caught.value


def three():
    return Db(source("REPL-000001"), source("REPL-000002", doi_r="10.9999/report.2"),
              source("REPL-000003", doi_o=OTHER_ORIGINAL, doi_r="10.9999/report.3"))


# ── the check ─────────────────────────────────────────────────────────────────

def test_the_check_answers_every_change_and_every_refusal_and_writes_nothing():
    cur = three()
    cur.changes["FLORA-000002"] = (7, {"title_o": "Theirs"})
    refused, changed = checked(
        cur, edit(1, "FLORA-000001", {"outcome": "success"}),
        edit(2, "REPL-000002", {"outcome": "mixed"}, version=6),
        edit(3, "REPL-000003", {"year_r": "20"}),
        edit(4, "REPL-000404", {"outcome": "mixed"}),
        edit(5, "REPL-000003", {"title_r": "a" + chr(0)}),
        to_reproduction(6, "REPL-000003"),
        exclusion(7, "REPL-000404"))
    assert refused == {2: "version_conflict", 3: "invalid", 4: "not_found", 5: "invalid", 7: "not_found"}
    assert changed[1] == {"outcome": ["failed", "successful"]}
    assert changed[6]["type"] == ["replication", "reproduction"]
    assert cur.sql[0] == "SET TRANSACTION READ ONLY"
    assert cur.writes() == [] and not any("lock" in sql.lower() for sql in cur.sql)
    assert cur.reads == 1                           # what the tab has; no rebuild


def test_the_check_shows_a_preprint_doi_the_save_would_keep():
    """The person asked for the journal DOI only."""
    cur = Db(source("REPL-000001", doi_r=PREPRINT))
    _, changed = checked(cur, edit(1, "REPL-000001", {"doi_r": JOURNAL}))
    assert changed[1] == {"doi_r": [PREPRINT, JOURNAL], "alt_identifier_r": [None, PREPRINT]}


def test_the_check_names_the_paper_a_new_doi_stands_for():
    """Its title and authors replace the record's, and a wrong DOI shows."""
    changes = [edit(1, "REPL-000001", {"doi_r": JOURNAL}), edit(2, "REPL-000002", {"doi_r": "10.9999/typo"}),
               edit(3, "REPL-000003", {"outcome": "mixed"})]
    answer = flora_batch.check(three(), changes, ADMIN)
    assert [c["works"] for c in answer["changes"]] == [
        {"doi_r": f"The paper {JOURNAL}"}, {"doi_r": None}, {}]


def test_an_exclusion_that_reaches_a_record_of_another_source_is_refused():
    cur = Db(source("REPL-000001"), source("VAL-000002", source="validated", doi_o=OTHER_ORIGINAL))
    assert checked(cur, exclusion(1, "VAL-000002"))[0] == {1: "other_sources"}
    assert checked(cur, exclusion(1, "REPL-000001", ["REPL-000001", "VAL-000002"],
                                  matches=((None, REPORT),), scope="paper"))[0] == {1: "other_sources"}


def test_an_edit_that_changes_nothing_is_refused_rather_than_made_silently():
    refused, _ = checked(three(), edit(1, "REPL-000001", {"outcome": "failed"}))
    assert refused == {1: "no_change"}


# ── changes that meet in one batch ────────────────────────────────────────────

@pytest.mark.parametrize("changes, refused", [
    # Two edits of one record, by either of its IDs: the later one.
    ((edit(1, "REPL-000001", {"outcome": "mixed"}), edit(2, "FLORA-000001", {"year_r": "2020"})), {2: "same_record"}),
    ((edit(1, "REPL-000001", {"outcome": "mixed"}), to_reproduction(2, "REPL-000001")), {2: "same_record"}),
    # An edit of a record an exclusion takes, whichever comes first.
    ((edit(1, "REPL-000001", {"outcome": "mixed"}), exclusion(2, "REPL-000001")), {1: "same_record"}),
    # Two exclusions of one record; the pair and the whole paper.
    ((exclusion(1, "REPL-000001"), exclusion(2, "FLORA-000001", ["REPL-000001"])), {2: "same_record"}),
    ((exclusion(1, "REPL-000001"),
      exclusion(2, "REPL-000001", matches=((None, REPORT),), scope="paper")), {2: "same_record"}),
    # An edit onto the identifiers an exclusion of the batch is about to match.
    ((edit(1, "REPL-000002", {"doi_r": REPORT}), exclusion(2, "REPL-000001")), {1: "invalid"}),
    # Nothing in common.
    ((edit(1, "REPL-000002", {"outcome": "mixed"}), exclusion(2, "REPL-000001")), {}),
])
def test_changes_that_meet_are_refused(changes, refused):
    cur = three()
    assert checked(cur, *changes)[0] == refused
    if refused:
        answer = refusal(lambda: apply(cur, *as_shown(cur, *changes)))
        assert (answer.status, answer.detail["code"]) == (409, "batch_refused")
        assert {r["number"]: r["code"] for r in answer.detail["refused"]} == refused
        assert cur.writes() == []


def test_an_edit_onto_an_identifier_this_batch_excludes_names_the_change():
    answer = flora_batch.check(three(), [edit(1, "REPL-000002", {"doi_r": REPORT}),
                                         exclusion(2, "REPL-000001")], ADMIN)
    assert "(change 2 of this batch: a commentary)" in answer["refused"][0]["message"]


def test_a_record_that_loses_merged_rows_to_an_exclusion_is_not_edited_in_the_same_batch():
    """REPL-001530's row is merged into REPL-001032 (test_flora_exclusions). Excluding the
    report on its link takes that row too, so REPL-001032 stays with fewer rows, and what
    the build gives for it can change under the edit."""
    cur = Db(source("REPL-001032", doi_o=NBER), source("REPL-001530", doi_o=ARTICLE, url_r="https://osf.io/r"),
             source("REPL-000003", doi_o=OTHER_ORIGINAL, doi_r=None, url_r="https://osf.io/r"),
             metadata={**TITLED, **GOOLSBEE})
    plan = flora_exclusions.plan(cur, "REPL-000003", "paper")
    assert plan["refusal"] is None and plan["keeps_fewer_rows"] == ["REPL-001032"]
    taking = exclusion(1, "REPL-000003", scope="paper", expected_matches=plan["matches_on"])
    assert checked(cur, taking, edit(2, "REPL-001032", {"year_r": "2001"}))[0] == {2: "same_record"}


def test_two_edits_that_look_alike_are_made_and_both_say_so():
    cur = three()
    changes = as_shown(cur, edit(1, "REPL-000001", {"doi_r": "10.9999/one.paper"}),
                       edit(2, "REPL-000002", {"doi_r": "10.9999/one.paper"}))
    first, second = apply(cur, *changes)["made"]
    assert "REPL-000002 has the same original and replication identifiers" in first["warnings"][0]
    assert "REPL-000001 has the same original and replication identifiers" in second["warnings"][0]


ENTRY = "6f1c2d4e-0000-4000-8000-000000000640"


def this_record_only(cur, number, flora_id):
    """A "this record only" change as the script sends it after the preview."""
    plan = flora_exclusions.plan(cur, flora_id, "record")
    return exclusion(number, flora_id, [r["label"] for r in plan["removes"]], scope="record", expected_matches=[
        {"source_record_id": m["source_record_id"], "entry_record_id": m["entry_record_id"]}
        for m in plan["matches_on"]])


def with_a_validated_record():
    return Db(source("REPL-000001"),
              source("VAL-000002", source="validated", doi_o=OTHER_ORIGINAL, entry_record_id=ENTRY),
              source("REPL-000003", doi_o=OTHER_ORIGINAL, doi_r="10.9999/report.3"))


def test_this_record_only_meets_the_other_changes_of_its_record():
    cur = with_a_validated_record()
    record = this_record_only(cur, 1, "VAL-000002")
    assert checked(cur, record)[0] == {}
    assert checked(cur, record, edit(2, "FLORA-000002", {"outcome": "mixed"}))[0] == {2: "same_record"}
    assert checked(cur, record, this_record_only(cur, 2, "FLORA-000002"))[0] == {2: "same_record"}
    # The pair and the whole paper still keep to the entry sheets.
    assert checked(cur, exclusion(1, "VAL-000002", matches=((OTHER_ORIGINAL, REPORT),)))[0] == {
        1: "other_sources"}


def test_this_record_only_is_made_in_a_batch_with_the_other_scopes_and_edits():
    cur = with_a_validated_record()
    changes = as_shown(cur, this_record_only(cur, 1, "VAL-000002"), exclusion(2, "REPL-000001"),
                       edit(3, "REPL-000003", {"outcome": "mixed"}))
    answer = apply(cur, *changes)
    record, pair, edited = answer["made"]
    assert (record["scope"], record["removed"], pair["scope"], edited["changed_fields"]) == (
        "record", ["VAL-000002"], "pair", ["outcome"])
    assert sorted((e["source_record_id"] or "", e["entry_record_id"] or "", e["doi_o"] or "")
                  for e in cur.exclusions) == [("", "", ORIGINAL), ("id-VAL-000002", ENTRY, "")]
    assert sorted(test_flora_exclusions.ids(cur)) == ["REPL-000003"]
    events = [e for e in cur.events if e["action"] == security_events.FLORA_EXCLUDED]
    assert sorted(e["detail"]["scope"] for e in events) == ["pair", "record"]


def test_a_record_exclusion_that_would_take_other_rows_too_stops_the_batch(monkeypatch):
    """Only the record's own rows may go, also in a batch."""
    cur = Db(source("REPL-000001"), source("REPL-000002", doi_o=OTHER_ORIGINAL),
             source("REPL-000003", doi_o=OTHER_ORIGINAL))
    [change] = as_shown(cur, this_record_only(cur, 1, "REPL-000001"))

    def thinning(cur):
        frame = dataset(cur)
        if cur.exclusions:
            frame.attrs["merged_record_ids"] = {**frame.attrs["merged_record_ids"], "id-REPL-000002": []}
        return frame
    monkeypatch.setattr(flora_service, "dataset", thinning)
    answer = refusal(lambda: apply(cur, change))
    assert (answer.status, answer.detail["code"]) == (409, "unexpected_effect")
    assert "source rows of REPL-000002" in answer.detail["message"] and cur.events == []


# ── applying ──────────────────────────────────────────────────────────────────

def test_a_batch_is_made_with_one_rebuild_and_answers_each_change():
    cur = three()
    changes = as_shown(cur, edit(3, "REPL-000002", {"outcome": "mixed"}), exclusion(5, "REPL-000001"),
                       to_reproduction(9, "REPL-000003"))
    cur.reads = 0
    answer = apply(cur, *changes)
    assert cur.reads == 3                           # to warm the cache, under the locks, rebuilt
    assert answer["batch_id"] == BATCH_ID
    assert [m["number"] for m in answer["made"]] == [3, 5, 9]
    edited, excluded, retyped = answer["made"]
    assert (edited["change_id"], edited["changed_fields"], edited["published"]) == (100, ["outcome"], True)
    assert (retyped["change_id"], retyped["export_id"]) == (101, "FLORA-000003")
    assert excluded["head"] == "Excluded REPL-000001." and len(excluded["exclusions"]) == 1
    assert [row["reason"] for row in cur.exclusions] == ["a commentary"]
    assert [(row["id"], row["data"]["outcome"]) for row in cur.published] == [
        ("FLORA-000002", "mixed"), ("FLORA-000003", "computational issues, not checked")]
    # One event per exclusion, as a single one has, and the batch's own.
    assert [e["action"] for e in cur.events] == [security_events.FLORA_EXCLUDED,
                                                 security_events.FLORA_BATCH_APPLIED]
    assert cur.events[1]["target_id"] == BATCH_ID
    assert cur.events[1]["detail"] == {"changes": 3, "edits": 1, "type_changes": 1, "exclusions": 1,
                                       "records_removed": 1, "first_change_id": 100, "last_change_id": 101}


def test_every_refusal_is_named_and_nothing_is_rebuilt():
    cur = three()
    changes = as_shown(cur, edit(1, "REPL-000001", {"outcome": "mixed"}),
                       edit(2, "REPL-000002", {"outcome": "mixed"}), edit(3, "REPL-000003", {"outcome": "mixed"}))
    cur.changes = {"FLORA-000001": (8, {}), "FLORA-000003": (9, {"year_r": "2020"})}     # meanwhile
    cur.reads = 0
    answer = refusal(lambda: apply(cur, *changes))
    assert answer.detail["message"].startswith("Nothing was changed. 2 of the 3 change(s)")
    assert [(r["number"], r["code"]) for r in answer.detail["refused"]] == [
        (1, "version_conflict"), (3, "version_conflict")]
    assert cur.reads == 2 and cur.writes() == []


@pytest.mark.parametrize("changed", [
    lambda change: {**change, "expected_changes": None},                # never checked
    lambda change: {**change, "expected_changes": {"doi_r": [PREPRINT, JOURNAL]}},      # a field unseen
    lambda change: {**change, "expected_changes": {
        "doi_r": ["10.9999/other", JOURNAL], "alt_identifier_r": [None, PREPRINT]}}])   # another value
def test_an_edit_that_would_do_more_than_was_shown_is_refused(changed):
    cur = Db(source("REPL-000001", doi_r=PREPRINT))
    [change] = as_shown(cur, edit(1, "REPL-000001", {"doi_r": JOURNAL}))
    answer = refusal(lambda: apply(cur, changed(change)))
    assert [r["code"] for r in answer.detail["refused"]] == ["plan_changed"] and cur.writes() == []
    assert apply(cur, change)["made"][0]["changed_fields"] == ["alt_identifier_r", "doi_r"]


def test_an_exclusion_that_would_take_more_than_was_shown_is_refused():
    cur = three()
    change = exclusion(1, "REPL-000001", matches=((None, REPORT),), scope="paper")
    cur.rows.append(source("REPL-000004", doi_o=OTHER_ORIGINAL))        # synced meanwhile
    answer = refusal(lambda: apply(cur, change))
    assert [r["code"] for r in answer.detail["refused"]] == ["plan_changed"] and cur.exclusions == []


@pytest.mark.parametrize("now, cur, code", [
    (datetime(2026, 12, 10, 2, 0, tzinfo=timezone.utc), {}, "nightly"),
    (datetime(2026, 12, 10, 4, 59, tzinfo=timezone.utc), {}, "nightly"),
    (datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc), {"job": "job-1"}, "pipeline_running"),
    (datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc), {"held": "flora_batch"}, "batch_running"),
    (datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc), {"held": "flora_batch_id"}, "already_running"),
    (datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc), {"events": [{
        "action": security_events.FLORA_BATCH_APPLIED, "target_id": BATCH_ID}]}, "already_applied"),
])
def test_when_a_batch_is_not_taken(monkeypatch, now, cur, code):
    cur = Db(source("REPL-000001"), **cur)
    monkeypatch.setattr(flora_batch, "_now", lambda: now)
    changes = as_shown(cur, edit(1, "REPL-000001", {"outcome": "mixed"}))           # a check is
    answer = refusal(lambda: apply(cur, *changes))
    assert (answer.status, answer.detail["code"]) == (409, code) and cur.writes() == []
    assert code.startswith("already_") or answer.detail["message"].startswith("Nothing was changed.")


def test_a_pipeline_run_queued_during_the_batch_stops_it(monkeypatch):
    cur = three()
    [change] = as_shown(cur, edit(1, "REPL-000001", {"outcome": "mixed"}))
    real = flora_edits.publish_many
    monkeypatch.setattr(flora_edits, "publish_many", lambda cur, pairs: (
        setattr(cur, "job", "job-1"), real(cur, pairs))[1])
    assert refusal(lambda: apply(cur, change)).detail["code"] == "pipeline_running"
    assert cur.events == []


def test_a_record_lost_beyond_what_was_shown_stops_a_batch_that_only_edits(monkeypatch):
    for lost, message in (("REPL-000002", "This would also take REPL-000002 out of FLoRA"),
                          ("REPL-000001", "This would also take REPL-000001 out of FLoRA")):
        cur = three()
        [change] = as_shown(cur, edit(1, "REPL-000001", {"outcome": "mixed"}))

        def losing(cur, lost=lost):
            frame = dataset(cur)
            return frame[frame["flora_id"] != lost] if cur.changes else frame
        with monkeypatch.context() as patch:
            patch.setattr(flora_service, "dataset", losing)
            answer = refusal(lambda: apply(cur, change))
        assert (answer.status, answer.detail["code"]) == (409, "unexpected_effect")
        assert message in answer.detail["message"] and cur.published == [] and cur.events == []


def test_a_row_of_another_source_lost_from_a_record_stops_the_batch(monkeypatch):
    """The record stays, so only its rows tell."""
    cur = Db(source("REPL-000001"), source("MAN-000004", source="manual"))
    [change] = as_shown(cur, edit(1, "REPL-000001", {"outcome": "mixed"}))

    def losing(cur):
        frame = dataset(cur)
        if cur.changes:
            frame.attrs["merged_record_ids"] = {}
        return frame
    monkeypatch.setattr(flora_service, "dataset", losing)
    answer = refusal(lambda: apply(cur, change))
    assert answer.detail["code"] == "unexpected_effect" and "MAN-000004" in answer.detail["message"]
    assert cur.published == [] and cur.events == []


def test_a_merged_row_that_comes_back_as_its_own_record_stops_the_batch_and_names_the_change(monkeypatch):
    """REPL-001530's row is merged into REPL-001032 until the edit."""
    cur = Db(source("REPL-001032", doi_o=NBER), source("REPL-001530", doi_o=ARTICLE),
             source("REPL-000003", doi_o=OTHER_ORIGINAL, doi_r="10.9999/report.3"),
             metadata={**TITLED, **GOOLSBEE})
    changes = as_shown(cur, edit(1, "REPL-000003", {"outcome": "mixed"}),
                       edit(2, "REPL-001032", {"outcome": "mixed"}))

    def splitting(cur):
        if cur.changes:
            cur.metadata = TITLED                   # what made them one
        return dataset(cur)
    monkeypatch.setattr(flora_service, "dataset", splitting)
    answer = refusal(lambda: apply(cur, *changes))
    assert (answer.status, answer.detail["code"]) == (409, "unexpected_effect")
    assert "REPL-001530 would become a record of its own again" in answer.detail["message"]
    [refused] = answer.detail["refused"]
    assert refused["number"] == 2 and "REPL-001530" in refused["message"]
    assert cur.published == [] and cur.events == []


@pytest.mark.parametrize("error", [errors.LockNotAvailable, errors.DeadlockDetected])
def test_a_lock_not_had_is_busy_not_an_error(monkeypatch, error):
    cur = three()
    changes = as_shown(cur, edit(1, "REPL-000001", {"outcome": "mixed"}))
    monkeypatch.setattr(flora_exclusions, "_lock", Mock(side_effect=error("held")))
    answer = refusal(lambda: apply(cur, *changes))
    assert (answer.status, answer.detail["code"]) == (503, "busy")
    assert answer.detail["message"].startswith("Nothing was changed.")


def test_a_batch_that_cannot_be_recorded_is_not_reported_as_made():
    """security_events.record logs a failed insert and goes on; the transaction is lost."""
    cur = three()
    [change] = as_shown(cur, edit(1, "REPL-000001", {"outcome": "mixed"}))
    answer = refusal(lambda: apply(cur, change, audit=lambda action, **fields: None))
    assert (answer.status, answer.detail["code"]) == (503, "not_recorded")


def test_whole_numbers_and_years_are_published_as_one_save_publishes_them():
    """In a column with blanks pandas would turn 5 into 5.0."""
    rows = [{"export_id": f"FLORA-00000{n}", "flora_id": f"REPL-00000{n}", "type": "replication",
             "doi_o": "10.1/o", "doi_r": f"10.1/{n}", "title_o": "O", "title_r": "R", "year_o": year,
             "volume_o": volume, "author_o": None, "author_r": None}
            for n, (year, volume) in enumerate([(1972.0, 5), ("1975", None), (None, None)], 1)]
    together = flora_edits._published(rows)
    assert together == {f"FLORA-00000{n}": flora_edits._published([row])[f"FLORA-00000{n}"]
                        for n, row in enumerate(rows, 1)}
    assert together["FLORA-000001"]["volume_o"] == "5"


# ── routes ────────────────────────────────────────────────────────────────────

ROUTES = ("_FloraBatchChange", "_FloraBatchCorrection", "FloraBatchEdit", "FloraBatchTypeChange",
          "FloraBatchExclusion", "FloraBatch", "_batch_call", "admin_flora_batch",
          "admin_flora_batch_status")
URL = "/api/admin/flora/batch"


@pytest.fixture
def api():
    app = FastAPI()
    service = SimpleNamespace(
        BatchRefused=flora_batch.BatchRefused, check=Mock(return_value={"refused": [], "changes": []}),
        apply=Mock(return_value={"batch_id": BATCH_ID, "made": []}),
        status=Mock(return_value={"batch_id": BATCH_ID, "status": "running"}))

    def current_admin():
        raise HTTPException(401, "Admin sign-in required")

    @contextmanager
    def db():
        yield "isolated-cursor"

    source_path = ROOT / "app.py"
    tree = ast.parse(source_path.read_text(encoding="utf-8"))
    nodes = [node for node in tree.body
             if isinstance(node, (ast.FunctionDef, ast.ClassDef)) and node.name in ROUTES
             or isinstance(node, ast.Assign) and node.targets[0].id == "FloraBatchText"]
    assert len(nodes) == len(ROUTES) + 1
    audit = Mock()
    namespace = {"app": app, "Depends": Depends, "HTTPException": HTTPException, "BaseModel": BaseModel,
                 "ConfigDict": ConfigDict, "Field": Field, "field_validator": field_validator,
                 "Request": Request, "Annotated": Annotated, "Literal": Literal, "UUID": UUID,
                 "current_admin": current_admin, "db": db, "flora_batch": service, "_audit": audit}
    exec(compile(ast.Module(body=nodes, type_ignores=[]), str(source_path), "exec"), namespace)
    app.dependency_overrides[current_admin] = lambda: dict(ADMIN)
    return SimpleNamespace(app=app, client=TestClient(app), service=service, audit=audit)


def body(*changes, check=False, **more):
    return {"batch_id": BATCH_ID, "check": check, "changes": list(changes), **more}


EDIT = edit(1, "REPL-000001", {"outcome": "mixed", "title_o": None}, version=3,
            notes={"outcome": "p. 4"}, expected_changes={"outcome": ["failed", "mixed"]})


def test_the_routes_need_an_admin(api):
    api.app.dependency_overrides.clear()
    assert api.client.post(URL, json=body(EDIT)).status_code == 401
    assert api.client.get(f"{URL}/{BATCH_ID}").status_code == 401
    api.service.apply.assert_not_called()
    api.service.status.assert_not_called()


def test_a_check_and_a_batch_pass_the_changes_on_as_sent(api):
    changes = [EDIT, to_reproduction(2, "REPL-000002"), exclusion(3, "REPL-000003"),
               exclusion(4, "VAL-000004", scope="record", expected_matches=[
                   {"source_record_id": "5d1c2d4e-0000-4000-8000-000000000004", "entry_record_id": None}])]
    assert api.client.post(URL, json=body(*changes, check=True)).json() == {"refused": [], "changes": []}
    api.service.check.assert_called_once_with("isolated-cursor", changes, ADMIN)
    api.service.apply.assert_not_called()
    assert api.client.post(URL, json=body(*changes)).status_code == 200
    cur, batch_id, sent, admin, audit = api.service.apply.call_args.args
    assert (cur, batch_id, sent, admin) == ("isolated-cursor", BATCH_ID, changes, ADMIN)
    # Audited as the caller, on the batch's own cursor.
    audit("flora.batch_applied", target_id=BATCH_ID)
    args, kwargs = api.audit.call_args
    assert args[:2] == ("isolated-cursor", "flora.batch_applied")
    assert kwargs == {"actor": ADMIN, "target_id": BATCH_ID}


def without(change, key):
    return {k: v for k, v in change.items() if k != key}


@pytest.mark.parametrize("sent", [
    body(),                                                         # no changes
    body(*[edit(n, "REPL-1", {"outcome": "mixed"}) for n in range(1, 502)]),
    body(EDIT, EDIT),                                               # one number twice
    body(EDIT, dry_run=True),                                       # an unknown key
    body({**EDIT, "field": "outcome"}),
    body({**EDIT, "action": "restore-exclusion"}),
    body(without(EDIT, "version")),
    body({**EDIT, "fields": {"outcome": 5}}),
    body({**EDIT, "fields": {"abstract_r": "x" * 100_001}}),
    body({**to_reproduction(1, "REPL-1"), "type": "commentary"}),
    body(without(exclusion(1, "REPL-1"), "expected_removals")),
    body(without(exclusion(1, "REPL-1"), "expected_matches")),
    body(exclusion(1, "REPL-1", scope="article")),
    {**body(EDIT), "batch_id": "batch-1"},
    without(body(EDIT), "check"),
])
def test_a_body_that_is_not_a_batch_is_refused(api, sent):
    assert api.client.post(URL, json=sent).status_code == 422
    api.service.check.assert_not_called()
    api.service.apply.assert_not_called()


def test_a_refused_batch_names_its_changes(api):
    refused = [{"number": 1, "code": "version_conflict", "message": "This record was changed by someone else."}]
    api.service.apply.side_effect = flora_batch.BatchRefused(409, "batch_refused", "Nothing was changed.",
                                                             refused=refused)
    response = api.client.post(URL, json=body(EDIT))
    assert response.status_code == 409
    assert response.json()["detail"] == {"code": "batch_refused", "message": "Nothing was changed.",
                                         "refused": refused}
    api.service.apply.side_effect = flora_batch.BatchRefused(503, "busy", "Nothing was changed.")
    assert api.client.post(URL, json=body(EDIT)).status_code == 503


def test_the_status_takes_a_batch_id(api):
    assert api.client.get(f"{URL}/{BATCH_ID}").json()["status"] == "running"
    api.service.status.assert_called_once_with("isolated-cursor", BATCH_ID)
    assert api.client.get(f"{URL}/not-a-uuid").status_code == 422


def test_the_batch_routes_are_declared_before_the_record_route():
    """/flora/{flora_id} would otherwise answer /flora/batch."""
    source_text = (ROOT / "app.py").read_text(encoding="utf-8")
    record = source_text.index('@app.get("/api/admin/flora/{flora_id}")')
    assert source_text.index('@app.post("/api/admin/flora/batch")') < record
    assert source_text.index('@app.get("/api/admin/flora/batch/{batch_id}")') < record


def test_the_largest_batch_is_recorded_in_full():
    detail = {"changes": 500, "edits": 500, "type_changes": 0, "exclusions": 0, "records_removed": 0,
              "first_change_id": 10 ** 12, "last_change_id": 10 ** 12 + 500}
    assert security_events.FLORA_BATCH_APPLIED in security_events.ACTIONS
    assert json.loads(security_events._detail_json(detail)) == detail
