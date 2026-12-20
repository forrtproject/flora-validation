"""A batch of changes to FLoRA records, end to end against PostgreSQL (flora_batch.py).

It takes one rebuild for all of its changes, leaves in the database what the same
changes saved one by one leave, and leaves nothing when it fails, however late. Its
locks, and what status() makes of them, are tried with several connections. Opt-in like
tests/test_preparation_database.py (FLORA_TEST_DATABASE_URL).
"""
import threading
import uuid
from datetime import datetime, timezone

import pandas as pd
import psycopg2
import pytest
from psycopg2.extras import RealDictCursor

import flora_batch
import flora_edits
import flora_exclusions
import flora_service
import flora_store
import security_events
import transform_sources
from tests.test_flora_edits_database import _live, _pipeline, _save, offline  # noqa: F401
from tests.test_manual_records_database import admin_api  # noqa: F401
from tests.test_preparation_database import add_source, local_database  # noqa: F401

LUKE = {"id": 7, "handle": "luke"}
PREPRINT, JOURNAL = "10.31234/osf.io/abcde", "10.9999/journal"
PAPER = "10.9999/paper"                             # one replication of two originals


@pytest.fixture(autouse=True)
def noon(monkeypatch):
    monkeypatch.setattr(flora_batch, "_now", lambda: datetime(2026, 12, 10, 12, tzinfo=timezone.utc))


@pytest.fixture
def eight(local_database, offline):  # noqa: F811
    """REPL-000001 to REPL-000008, published, each with its own original. The second has
    a preprint as its replication, the third a correction, and 7 and 8 are one paper."""
    works = {JOURNAL: "The journal article", "10.9999/fixed": "The right replication"}
    with local_database, local_database.cursor(cursor_factory=RealDictCursor) as cur:
        for n in range(1, 9):
            doi_r = {2: PREPRINT, 7: PAPER, 8: PAPER}.get(n, f"10.9999/report.{n}")
            add_source(cur, {"doi_o": f"10.9999/original.{n}", "doi_r": doi_r, "outcome": "successful",
                             "outcome_quote": f"Quote {n}."}, f"REPL-00000{n}")
            works.update({f"10.9999/original.{n}": f"Original study {n}", doi_r: f"Report {doi_r}"})
        for doi, title in works.items():
            cur.execute("INSERT INTO work_metadata (doi, title, authors, year) "
                        "VALUES (%s, %s, 'Ana Fox', '2020')", (doi, title))
    _pipeline(local_database)
    _save(local_database, {"title_r": "A corrected title", "year_r": "2019"}, 0, record="REPL-000003")
    return local_database


def cursor(connection):
    return connection.cursor(cursor_factory=RealDictCursor)


def version(connection, record="REPL-000003"):
    with connection, cursor(connection) as cur:
        return flora_edits.version(cur, record)


def batch(connection):
    """One of everything, with the preprint kept, a correction dropped, a field cleared."""
    def edit(number, record, fields, version=0, revert=()):
        return {"number": number, "action": "edit", "id": record, "fields": fields,
                "revert": list(revert), "version": version,
                "notes": {field: f"p. {number}" for field in [*fields, *revert]}}

    def exclusion(number, record, scope, removes, matches):
        return {"number": number, "action": "exclude", "id": record, "scope": scope,
                "reason": "a commentary", "expected_removals": removes,
                "expected_matches": [{"doi_o": doi_o, "doi_r": doi_r, "url_r": None}
                                     for doi_o, doi_r in matches]}
    changes = [
        edit(1, "REPL-000001", {"doi_r": "https://doi.org/10.9999/FIXED", "outcome_quote": None}),
        edit(2, "REPL-000002", {"doi_r": JOURNAL}),
        edit(3, "REPL-000003", {"outcome": "failed"}, version(connection), ["year_r"]),
        {"number": 4, "action": "change-type", "id": "REPL-000004", "type": "reproduction",
         "fields": {"outcome_computation": "computational issues", "outcome_robustness": "robust"},
         "version": 0, "notes": {"type": "a reanalysis"}},
        exclusion(5, "REPL-000006", "pair", ["REPL-000006"], [("10.9999/original.6", "10.9999/report.6")]),
        exclusion(6, "REPL-000007", "paper", ["REPL-000007", "REPL-000008"], [(None, PAPER)])]
    with connection, cursor(connection) as cur:
        answer = flora_batch.check(cur, changes, LUKE)
    assert answer["refused"] == []
    changed = {c["number"]: c["changes"] for c in answer["changes"]}
    return [change if change["action"] == "exclude"
            else {**change, "expected_changes": changed[change["number"]]} for change in changes]


def auditing(cur):
    return lambda action, **fields: security_events.record(
        cur, action, actor_kind="admin", actor_id=7, actor_handle="luke", **fields)


def apply(connection, changes, batch_id=None):
    with connection, cursor(connection) as cur:
        return flora_batch.apply(cur, batch_id or str(uuid.uuid4()), changes, LUKE, auditing(cur))


def status(connection, batch_id):
    with connection, cursor(connection) as cur:
        return flora_batch.status(cur, batch_id)


TABLES = {
    "flora_record_changes": "export_id, admin_id, admin_handle, action, note, changes, corrections, "
                            "restored_from, notes",
    "flora_data": "*",
    "transform_exclusions": "doi_o, doi_r, url_r, reason, added_by, flora_id, export_id, "
                            "source_record_id, entry_record_id",
    "flora_exclusion_log": "action, flora_id, export_id, scope, reason, note, records, done_by",
    "security_events": "action, actor_handle, target_kind, target_id, detail"}


def stored(cur):
    """The tables a change writes, without ids and times."""
    found = {}
    for table, columns in TABLES.items():
        cur.execute(f"SELECT {columns} FROM {table}")
        rows = [{key: value for key, value in row.items() if not key.endswith("_at")}
                for row in cur.fetchall() if row.get("action") != security_events.FLORA_BATCH_APPLIED]
        found[table] = sorted(rows, key=repr)
    return found


def test_a_batch_leaves_what_the_same_changes_saved_one_by_one_leave(eight):
    changes = batch(eight)
    with cursor(eight) as cur:
        answers, audit = {}, auditing(cur)
        for change in changes:
            record, notes = change["id"], change.get("notes")
            if change["action"] == "edit":
                answer = flora_service.update_record(cur, record, change["fields"], change["revert"],
                                                     change["version"], LUKE, notes)
            elif change["action"] == "change-type":
                answer = flora_service.change_type(cur, record, change["type"], change["fields"],
                                                   change["version"], LUKE, notes)
            else:
                answer = flora_exclusions.exclude(cur, record, change["scope"], change["reason"],
                                                  change["expected_removals"], LUKE,
                                                  change["expected_matches"])
                audit(security_events.FLORA_EXCLUDED, target_kind="flora_record",
                      target_id=answer["export_id"], detail=flora_exclusions.audit_detail(answer))
            answers[change["number"]] = answer
        one_by_one, tab = stored(cur), flora_service.dataset(cur)
        eight.rollback()

        made = flora_batch.apply(cur, str(uuid.uuid4()), changes, LUKE, audit)["made"]
        together = stored(cur)
        for table in TABLES:
            assert together[table] == one_by_one[table], table
        assert len(together["flora_record_changes"]) == 5 and len(together["flora_exclusion_log"]) == 2
        pd.testing.assert_frame_equal(flora_service.dataset(cur), tab)
    eight.commit()
    for answer in made:
        alone = answers[answer["number"]]
        for key in ("changed_fields", "reverted_fields", "published", "warnings", "removed", "head", "scope"):
            assert answer.get(key) == alone.get(key), (answer["number"], key)
    # What the person asked for, with the replaced preprint kept.
    with eight, cursor(eight) as cur:
        assert flora_store.get_record(cur, "REPL-000002")["alt_identifier_r"] == PREPRINT
        fixed = flora_store.get_record(cur, "REPL-000001")
    assert (fixed["doi_r"], fixed["title_r"], fixed["outcome_quote"]) == (
        "10.9999/fixed", "The right replication", None)
    # And the next pipeline run writes those same rows.
    stats = _pipeline(eight)
    assert (stats["updated"], stats["retired"], stats["unchanged"]) == (0, 3, 5)
    assert _live(eight)[0] == [f"REPL-00000{n}" for n in range(1, 6)]


def test_a_batch_of_record_exclusions_leaves_what_they_leave_one_by_one(eight):
    """Many Labs 1 went as eight of these. Here three: two entry-sheet records, of which
    7 shares its paper with 8, and one validated on the website."""
    from tests.test_flora_exclusions_database import _validated
    _validated(eight)
    _pipeline(eight)
    changes = []
    with eight, cursor(eight) as cur:
        for number, record in enumerate(["REPL-000006", "REPL-000007", "VAL-000001"], 1):
            plan = flora_exclusions.plan(cur, record, "record")
            changes.append({"number": number, "action": "exclude", "id": record, "scope": "record",
                            "reason": "not one of the effects", "expected_removals": [record],
                            "expected_matches": [{"source_record_id": m["source_record_id"],
                                                  "entry_record_id": m["entry_record_id"]}
                                                 for m in plan["matches_on"]]})
    with cursor(eight) as cur:
        audit = auditing(cur)
        for change in changes:
            answer = flora_exclusions.exclude(cur, change["id"], "record", change["reason"],
                                              change["expected_removals"], LUKE, change["expected_matches"])
            audit(security_events.FLORA_EXCLUDED, target_kind="flora_record",
                  target_id=answer["export_id"], detail=flora_exclusions.audit_detail(answer))
        one_by_one, tab = stored(cur), flora_service.dataset(cur)
        eight.rollback()

        made = flora_batch.apply(cur, str(uuid.uuid4()), changes, LUKE, audit)["made"]
        together = stored(cur)
        for table in TABLES:
            assert together[table] == one_by_one[table], table
        assert len(together["transform_exclusions"]) == 3
        pd.testing.assert_frame_equal(flora_service.dataset(cur), tab)
    eight.commit()
    assert [answer["removed"] for answer in made] == [["REPL-000006"], ["REPL-000007"], ["VAL-000001"]]
    _pipeline(eight)
    registered = _live(eight)[1]
    assert "REPL-000008" in registered
    assert not {"REPL-000006", "REPL-000007", "VAL-000001"} & set(registered)


def test_a_batch_takes_one_rebuild_and_the_next_page_none(eight, monkeypatch):
    changes, built = batch(eight), []
    real = transform_sources.build
    monkeypatch.setattr(transform_sources, "build", lambda *args, **kwargs: (
        built.append(1), real(*args, **kwargs))[1])
    apply(eight, changes)
    assert built == [1]
    with eight, cursor(eight) as cur:
        assert flora_service.get_record(cur, "REPL-000003")["outcome"] == "failed"
    assert built == [1]


def test_a_check_writes_nothing_and_cannot(eight, monkeypatch):
    with eight, cursor(eight) as cur:
        before = stored(cur)
    changes = batch(eight)
    with eight, cursor(eight) as cur:
        assert stored(cur) == before
    # In a transaction PostgreSQL itself keeps from writing.
    monkeypatch.setattr(flora_exclusions, "load_list", lambda cur: cur.execute(
        "INSERT INTO transform_exclusions (doi_r, reason) VALUES ('10.1/x', 'no')"))
    with pytest.raises(psycopg2.errors.ReadOnlySqlTransaction):
        with eight, cursor(eight) as cur:
            flora_batch.check(cur, changes, LUKE)


def test_a_failure_after_the_rebuild_leaves_nothing(eight, monkeypatch):
    changes, batch_id = batch(eight), str(uuid.uuid4())
    with eight, cursor(eight) as cur:
        before = stored(cur)
        tab = sorted(flora_service.dataset(cur)["flora_id"])

    def failing(cur, *args):
        raise RuntimeError("late")
    with monkeypatch.context() as patch, pytest.raises(RuntimeError, match="late"):
        patch.setattr(flora_exclusions, "finish", failing)
        apply(eight, changes, batch_id)
    with eight, cursor(eight) as cur:
        assert stored(cur) == before
        assert sorted(flora_service.dataset(cur)["flora_id"]) == tab
    assert status(eight, batch_id)["status"] == "not_applied"
    apply(eight, changes, batch_id)                 # the same batch, as it was shown
    assert status(eight, batch_id)["status"] == "applied"


def test_a_failed_audit_row_is_not_reported_as_a_batch_that_was_made(eight):
    """security_events.record logs the failure and goes on. Without the read-back, the
    commit would roll everything back and the caller be told it was made."""
    changes, batch_id = batch(eight), str(uuid.uuid4())
    with eight, cursor(eight) as cur:
        before = stored(cur)
        cur.execute("ALTER TABLE security_events ADD CONSTRAINT refusing CHECK (action NOT LIKE 'flora.%')")
    with pytest.raises(flora_batch.BatchRefused) as caught:
        apply(eight, changes, batch_id)
    assert (caught.value.status, caught.value.detail["code"]) == (503, "not_recorded")
    with eight, cursor(eight) as cur:
        assert stored(cur) == before
    assert status(eight, batch_id)["status"] == "not_applied"


def shown(connection, *changes):
    """These edits, with what the check says of them; and the titles it names."""
    edits = [{"number": number, "action": "edit", "id": record, "fields": fields, "revert": [],
              "version": version(connection, record), "notes": {}}
             for number, (record, fields) in enumerate(changes, 1)]
    with connection, cursor(connection) as cur:
        answer = flora_batch.check(cur, edits, LUKE)
    assert answer["refused"] == []
    return ([{**change, "expected_changes": c["changes"]} for change, c in zip(edits, answer["changes"])],
            [c["works"] for c in answer["changes"]])


def revision(cur):
    cur.execute("SELECT updated_at FROM flora_data_metadata")
    return cur.fetchone()["updated_at"]


def test_a_doi_not_looked_up_yet_is_said_and_its_untitled_row_is_not_published(eight):
    """The public row stays until the pipeline has the title; the other edit's is written,
    and moves the revision the public API's cache goes by."""
    changes, works = shown(eight, ("REPL-000005", {"doi_r": "10.9999/unknown"}),
                           ("REPL-000001", {"doi_r": "10.9999/fixed"}))
    assert works == [{"doi_r": None}, {"doi_r": "The right replication"}]
    with eight, cursor(eight) as cur:
        before, moved = flora_store.get_record(cur, "REPL-000005"), revision(cur)
    made = apply(eight, changes)["made"]
    assert [m["published"] for m in made] == [False, True]
    with eight, cursor(eight) as cur:
        assert flora_store.get_record(cur, "REPL-000005")["doi_r"] == before["doi_r"]
        assert flora_store.get_record(cur, "REPL-000001")["title_r"] == "The right replication"
        assert revision(cur) > moved


def test_an_exclusion_that_would_also_take_a_record_corrected_onto_its_pair_is_refused(eight):
    """REPL-000005's own row does not match it; what it was corrected to does."""
    changes, _ = shown(eight, ("REPL-000005", {"doi_o": "10.9999/original.6", "doi_r": "10.9999/report.6"}))
    apply(eight, changes)
    taking = {"number": 1, "action": "exclude", "id": "REPL-000006", "scope": "pair", "reason": "a commentary",
              "expected_removals": ["REPL-000006"],
              "expected_matches": [{"doi_o": "10.9999/original.6", "doi_r": "10.9999/report.6", "url_r": None}]}
    with pytest.raises(flora_batch.BatchRefused) as caught:
        apply(eight, [taking])
    assert [r["code"] for r in caught.value.detail["refused"]] == ["plan_changed"]
    made = apply(eight, [{**taking, "expected_removals": ["REPL-000005", "REPL-000006"]}])["made"]
    assert made[0]["removed"] == ["REPL-000005", "REPL-000006"]


def test_an_edit_that_parts_two_linked_versions_is_refused_by_name(eight):
    """A publication link made the preprint's row part of the journal article's record. A
    corrected DOI undoes that, and the row is a record of its own again."""
    with eight, cursor(eight) as cur:
        add_source(cur, {"doi_o": "10.9999/original.2", "doi_r": JOURNAL, "outcome": "successful"}, "REPL-000009")
        cur.execute("INSERT INTO preprint_dedup_decisions (pair_key, side, doi_1, doi_2, action, decided_by) "
                    "VALUES ('k', 'replication (publication link)', %s, %s, 'keep_2', 'auto')", (PREPRINT, JOURNAL))
    _pipeline(eight)
    with eight, cursor(eight) as cur:
        frame = flora_service.dataset(cur)
        [record] = frame.loc[frame["doi_r"] == JOURNAL, "flora_id"]
        assert len(frame) == 8
    changes, _ = shown(eight, ("REPL-000001", {"outcome": "failed"}), (record, {"doi_r": "10.9999/fixed"}))
    with eight, cursor(eight) as cur:
        before = stored(cur)
    with pytest.raises(flora_batch.BatchRefused) as caught:
        apply(eight, changes)
    assert caught.value.detail["code"] == "unexpected_effect"
    assert [r["number"] for r in caught.value.detail["refused"]] == [2]
    with eight, cursor(eight) as cur:
        assert stored(cur) == before and len(flora_service.dataset(cur)) == 8


# ── several at once ───────────────────────────────────────────────────────────

@pytest.fixture
def others(eight):
    connections = [psycopg2.connect(eight.dsn) for _ in range(2)]
    yield connections
    for connection in connections:
        connection.close()


def test_a_save_of_a_batchs_record_waits_and_is_then_refused(eight, others, monkeypatch):
    """The batch holds the record's lock from before its rebuild until its end, so a save
    made meanwhile on the version from before finds the batch's change."""
    changes, outcome = batch(eight), []

    def save():
        try:
            outcome.append(_save(others[0], {"outcome": "mixed"}, 0, record="REPL-000001"))
        except flora_service.VersionConflict as conflict:
            outcome.append(conflict)

    thread = threading.Thread(target=save)
    real = flora_edits.publish_many

    def publish(cur, pairs):
        thread.start()
        thread.join(timeout=1)
        assert thread.is_alive() and outcome == []  # it waits
        return real(cur, pairs)
    monkeypatch.setattr(flora_edits, "publish_many", publish)
    apply(eight, changes)
    thread.join(timeout=30)
    [conflict] = outcome
    assert isinstance(conflict, flora_service.VersionConflict)
    assert conflict.current_version == version(eight, "REPL-000001")


def test_one_batch_at_a_time_and_its_status_while_it_runs(eight, others, monkeypatch):
    changes, batch_id, seen = batch(eight), str(uuid.uuid4()), {}
    real = flora_edits.publish_many

    def publish(cur, pairs):
        seen["own"] = status(others[0], batch_id)["status"]
        seen["another"] = status(others[0], str(uuid.uuid4()))["status"]
        for name, its_id in (("second", None), ("delivered twice", batch_id)):
            with pytest.raises(flora_batch.BatchRefused) as caught:
                apply(others[1], changes, its_id)
            others[1].rollback()
            seen[name] = caught.value.detail["code"]
        return real(cur, pairs)
    monkeypatch.setattr(flora_edits, "publish_many", publish)
    apply(eight, changes, batch_id)
    assert seen == {"own": "running", "another": "not_applied", "second": "batch_running",
                    "delivered twice": "already_running"}
    found = status(others[0], batch_id)
    assert (found["status"], found["applied_by"]) == ("applied", "luke")
    assert found["applied_at"].utcoffset().total_seconds() == 0         # the script says UTC
    assert (found["counts"]["edits"], found["counts"]["type_changes"], found["counts"]["exclusions"],
            found["counts"]["records_removed"]) == (3, 1, 2, 3)
    # Sent twice: the second says it was made, and changes nothing.
    with pytest.raises(flora_batch.BatchRefused) as caught:
        apply(eight, changes, batch_id)
    assert caught.value.detail["code"] == "already_applied"


def test_a_lock_held_too_long_is_busy_and_changes_nothing(eight, others, monkeypatch):
    changes = batch(eight)
    monkeypatch.setattr(flora_batch, "LOCK_TIMEOUT", "200ms")
    with cursor(others[0]) as cur:                  # a save in progress on REPL-000001
        flora_edits.load_logs(cur, ["REPL-000001"], lock=True)
        with pytest.raises(flora_batch.BatchRefused) as caught:
            apply(eight, changes)
    assert (caught.value.status, caught.value.detail["code"]) == (503, "busy")
    others[0].rollback()
    assert len(apply(eight, changes)["made"]) == 6
    with eight, cursor(eight) as cur:               # the wait was the batch's own setting
        cur.execute("SHOW lock_timeout")
        assert cur.fetchone()["lock_timeout"] == "0"


# ── the routes, on the real app ───────────────────────────────────────────────

URL = "/api/admin/flora/batch"


def test_the_routes_check_make_and_find_a_batch(admin_api, eight):  # noqa: F811
    changes, batch_id = batch(eight), str(uuid.uuid4())
    assert admin_api.get(f"{URL}/{batch_id}").json() == {"batch_id": batch_id, "status": "not_applied"}
    checked = admin_api.post(URL, json={"batch_id": batch_id, "check": True, "changes": changes})
    assert checked.status_code == 200 and checked.json()["refused"] == []
    assert checked.json()["changes"][1] == {"number": 2, "changes": {
        "alt_identifier_r": [None, PREPRINT], "doi_r": [PREPRINT, JOURNAL]},
        "works": {"doi_r": "The journal article"}}

    response = admin_api.post(URL, json={"batch_id": batch_id, "check": False, "changes": changes},
                              headers={"User-Agent": "flora-admin-cli/1"})
    assert response.status_code == 200, response.text
    assert [made["number"] for made in response.json()["made"]] == [1, 2, 3, 4, 5, 6]
    assert admin_api.get(f"{URL}/{batch_id}").json()["status"] == "applied"
    with eight, cursor(eight) as cur:
        cur.execute("SELECT action, target_id, user_agent FROM security_events ORDER BY event_id")
        assert [tuple(row.values()) for row in cur.fetchall()] == [
            ("flora.excluded", "REPL-000006", "flora-admin-cli/1"),
            ("flora.excluded", "REPL-000007", "flora-admin-cli/1"),
            ("flora.batch_applied", batch_id, "flora-admin-cli/1")]

    # Sent again as a new batch: every change is refused by name, and none is made.
    again = admin_api.post(URL, json={"batch_id": str(uuid.uuid4()), "check": False, "changes": changes})
    assert again.status_code == 409 and again.json()["detail"]["code"] == "batch_refused"
    assert [r["code"] for r in again.json()["detail"]["refused"]] == [
        *["version_conflict"] * 4, *["already_excluded"] * 2]
