"""Excluding a FLoRA record from the FLoRA tab, end to end against PostgreSQL.

An exclusion leaves the tab at once and the public data at the next pipeline run,
which retires the record's ID with its corrections kept in the log. Restore brings
the record back under the same IDs, at once in the tab and at the next run in the
public data. The nightly exclusions sync leaves the rows alone. flora_exclusion_log
keeps who excluded and who restored after the rows are gone. Opt-in like
tests/test_preparation_database.py (FLORA_TEST_DATABASE_URL).
"""
import pytest
from psycopg2.extras import RealDictCursor

import flora_exclusions
import flora_service
import sync_exclusions
from tests.test_flora_edits_database import (ORIGINAL, REPORT, TITLES, _live, _pipeline,  # noqa: F401
                                             _save, offline)
from tests.test_preparation_database import add_source, local_database  # noqa: F401

OTHER = "10.9999/original.2"
LUKE = {"id": None, "handle": "luke"}
ANA = {"id": None, "handle": "ana"}


@pytest.fixture
def two(local_database, offline):  # noqa: F811
    """REPL-000001 and REPL-000002: one replication of two originals, published."""
    with local_database, local_database.cursor(cursor_factory=RealDictCursor) as cur:
        add_source(cur, {"doi_o": ORIGINAL, "doi_r": REPORT, "outcome": "successful"}, "REPL-000001")
        add_source(cur, {"doi_o": OTHER, "doi_r": REPORT, "outcome": "failed"}, "REPL-000002")
        for doi, title in {**TITLES, OTHER: "The other original"}.items():
            cur.execute("INSERT INTO work_metadata (doi, title, authors, year) "
                        "VALUES (%s, %s, 'Ana Fox', '2020')", (doi, title))
    _pipeline(local_database)
    return local_database


def _in_tab(connection):
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        return sorted(flora_service.dataset(cur)["flora_id"])


def _exclude(connection, flora_id="REPL-000001", scope="pair", expected=("REPL-000001",)):
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        return flora_exclusions.exclude(cur, flora_id, scope, "Its own preprint", list(expected), LUKE)


def _rows(connection):
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("SELECT doi_o, doi_r, url_r, added_by, flora_id, export_id "
                    "FROM transform_exclusions ORDER BY added_by, doi_r")
        return [dict(row) for row in cur.fetchall()]


def test_the_schema_adds_the_record_ids_and_keeps_rls_on(local_database):  # noqa: F811
    """The fixture applies db_schema.sql twice: the columns are added once."""
    with local_database, local_database.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("SELECT column_name FROM information_schema.columns "
                    "WHERE table_name = 'transform_exclusions' AND column_name IN ('flora_id', 'export_id')")
        assert sorted(row["column_name"] for row in cur.fetchall()) == ["export_id", "flora_id"]
        cur.execute("SELECT relname, relrowsecurity FROM pg_class "
                    "WHERE relname IN ('transform_exclusions', 'flora_exclusion_log')")
        assert {row["relname"]: row["relrowsecurity"] for row in cur.fetchall()} == {
            "transform_exclusions": True, "flora_exclusion_log": True}


def _log(connection):
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("SELECT action, flora_id, export_id, scope, exclusions, reason, note, records, "
                    "done_by FROM flora_exclusion_log ORDER BY done_at, action")
        return [dict(row) for row in cur.fetchall()]


def test_an_exclusion_leaves_the_tab_at_once_and_the_public_data_at_the_next_run(two):
    connection = two
    _save(connection, {"outcome": "failed"}, 0)
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        export_id = flora_service.get_record(cur, "REPL-000001")["export_id"]
        plan = flora_exclusions.plan(cur, "REPL-000001", "pair")
    assert plan["refusal"] is None and [r["label"] for r in plan["removes"]] == ["REPL-000001"]
    assert plan["corrections"] == 1 and any("1 correction" in w for w in plan["warnings"])
    published_before, registered_before = _live(connection)

    done = _exclude(connection)
    assert done["removed"] == ["REPL-000001"] and done["export_id"] == export_id
    assert _rows(connection) == [{"doi_o": ORIGINAL, "doi_r": REPORT, "url_r": None, "added_by": "luke",
                                  "flora_id": "REPL-000001", "export_id": export_id}]
    # The tab at once; the stored dataset only at the next run.
    assert _in_tab(connection) == ["REPL-000002"]
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        assert flora_service.list_records(cur, {})["counts"]["excluded"] == 1
    assert _live(connection) == (published_before, registered_before)

    _pipeline(connection)
    published, registered = _live(connection)
    assert export_id not in published and "REPL-000001" not in registered
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("SELECT retired_at FROM flora_data WHERE id = %s", (export_id,))
        assert cur.fetchone()["retired_at"] is not None
        cur.execute("SELECT COUNT(*) AS n FROM flora_record_changes WHERE export_id = %s", (export_id,))
        assert cur.fetchone()["n"] == 1                       # the correction stays in the log
        listed = flora_exclusions.list_exclusions(cur)
    [entry] = listed["exclusions"]
    assert (entry["records"], entry["scope"], entry["added_by"]) == (
        [{"flora_id": "REPL-000001", "export_id": export_id}], "pair", "luke")

    # Restore: back in the tab at once, under the same IDs, with its correction.
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        restored = flora_exclusions.restore(cur, entry["exclusion_id"], "checked again", ANA)
    assert restored["back"] == ["REPL-000001"] and restored["still_excluded_by"] == []
    assert _rows(connection) == []
    # The exclusion rows are gone; the log keeps who excluded it and who restored it.
    excluded, back_in = _log(connection)
    assert (excluded["action"], excluded["done_by"], excluded["reason"], excluded["records"]) == (
        "excluded", "luke", "Its own preprint", ["REPL-000001"])
    assert (excluded["flora_id"], excluded["export_id"], excluded["scope"]) == ("REPL-000001", export_id, "pair")
    assert [(r["doi_o"], r["doi_r"]) for r in excluded["exclusions"]] == [(ORIGINAL, REPORT)]
    assert (back_in["action"], back_in["done_by"], back_in["note"], back_in["records"]) == (
        "restored", "ana", "checked again", ["REPL-000001"])
    assert [r["added_by"] for r in back_in["exclusions"]] == ["luke"]
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        newest = flora_exclusions.list_exclusions(cur)["history"][0]
    assert (newest["action"], newest["done_by"], newest["excluded_by"]) == ("restored", "ana", "luke")
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        back = flora_service.get_record(cur, "REPL-000001")
    assert (back["export_id"], back["outcome"]) == (export_id, "failed")
    assert export_id not in _live(connection)[0]              # public at the next run
    _pipeline(connection)
    assert _live(connection) == (published_before, registered_before)
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("SELECT retired_at, outcome FROM flora_data WHERE id = %s", (export_id,))
        assert dict(cur.fetchone()) == {"retired_at": None, "outcome": "failed"}


def test_the_nightly_sync_leaves_an_exclusion_made_in_the_tab(two):
    connection = two
    _exclude(connection)
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        sync_exclusions._replace(cur, sync_exclusions.SHEET_SOURCE, [])
        sync_exclusions._replace(cur, sync_exclusions.NOTEBOOK_SOURCE, sync_exclusions.NOTEBOOK_EXCLUSIONS)
        sync_exclusions._replace(cur, sync_exclusions.COS_SOURCE, sync_exclusions.COS_EXCLUSIONS)
    rows = _rows(connection)
    assert [(r["doi_o"], r["doi_r"], r["flora_id"]) for r in rows if r["added_by"] == "luke"] == [
        (ORIGINAL, REPORT, "REPL-000001")]
    assert len(rows) == 1 + len(sync_exclusions.NOTEBOOK_EXCLUSIONS) + len(sync_exclusions.COS_EXCLUSIONS)
    assert _in_tab(connection) == ["REPL-000002"]


def test_a_second_submit_is_refused(two):
    connection = two
    _exclude(connection)
    with pytest.raises(flora_exclusions.ExclusionRefused) as caught:
        _exclude(connection)
    assert (caught.value.status, caught.value.detail["code"]) == (409, "already_excluded")
    assert len(_rows(connection)) == 1


def test_a_save_its_rebuild_refuses_leaves_nothing_behind(two, monkeypatch):
    """Rolled back whole: no row stays, and the frame the refused rebuild cached is
    not served afterwards."""
    connection = two
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        target = flora_service.dataset(cur)
        record_id = target.set_index("flora_id").at["REPL-000001", "source_record_id"]
    # The rebuild's check finds a row of another source gone.
    monkeypatch.setattr(flora_exclusions, "_nonsheet", lambda cur: {record_id: "VAL-000009"})
    with pytest.raises(flora_exclusions.ExclusionRefused) as caught:
        _exclude(connection)
    assert caught.value.detail["code"] == "other_sources"
    assert _rows(connection) == [] and _log(connection) == []
    assert _in_tab(connection) == ["REPL-000001", "REPL-000002"]


def test_the_whole_paper_takes_both_pairs_and_comes_back_whole(two):
    connection = two
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        plan = flora_exclusions.plan(cur, "REPL-000002", "paper")
    assert [r["label"] for r in plan["removes"]] == ["REPL-000002", "REPL-000001"]
    _exclude(connection, "REPL-000002", "paper", ["REPL-000001", "REPL-000002"])
    assert _in_tab(connection) == []
    [row] = _rows(connection)
    assert (row["doi_o"], row["doi_r"], row["flora_id"]) == (None, REPORT, "REPL-000002")
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        [entry] = flora_exclusions.list_exclusions(cur)["exclusions"]
        restored = flora_exclusions.restore(cur, entry["exclusion_id"], "", LUKE)
    assert restored["back"] == ["REPL-000001", "REPL-000002"]
    assert _in_tab(connection) == ["REPL-000001", "REPL-000002"]


def test_a_scripts_exclusion_is_listed_by_its_record_and_restorable(two):
    """As backups/flora_000430_exclude_2026-12-06.py wrote it: no IDs on the row."""
    connection = two
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        export_id = flora_service.get_record(cur, "REPL-000001")["export_id"]
        cur.execute("INSERT INTO transform_exclusions (doi_o, doi_r, reason, added_by) "
                    "VALUES (%s, %s, 'its own preprint', 'Hamid')", (ORIGINAL, REPORT))
    _pipeline(connection)
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        listed = flora_exclusions.list_exclusions(cur)
    [entry] = listed["exclusions"]
    assert (entry["by_script"], entry["added_by"], entry["records"]) == (
        True, "Hamid", [{"flora_id": "REPL-000001", "export_id": export_id}])
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        restored = flora_exclusions.restore(cur, entry["exclusion_id"], "", LUKE)
    assert restored["back"] == ["REPL-000001"] and _rows(connection) == []
    # The script wrote no log row; the restore's keeps who the script ran as.
    [logged] = _log(connection)
    assert (logged["action"], logged["done_by"], logged["flora_id"], logged["records"]) == (
        "restored", "luke", None, ["REPL-000001"])
    assert [(r["added_by"], r["reason"]) for r in logged["exclusions"]] == [("Hamid", "its own preprint")]


def test_a_sheet_exclusion_is_not_restored_here(two):
    connection = two
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        sync_exclusions._replace(cur, sync_exclusions.SHEET_SOURCE, [(None, REPORT, None, "commentary")])
        cur.execute("SELECT exclusion_id::text AS id FROM transform_exclusions")
        sheet_id = cur.fetchone()["id"]
        assert flora_exclusions.list_exclusions(cur)["exclusions"] == []
    with pytest.raises(flora_exclusions.ExclusionRefused) as caught:
        with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
            flora_exclusions.restore(cur, sheet_id, "", LUKE)
    assert caught.value.detail["code"] == "not_app"
    assert len(_rows(connection)) == 1 and _log(connection) == []
