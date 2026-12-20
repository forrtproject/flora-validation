"""Excluding a FLoRA record from the FLoRA tab, end to end against PostgreSQL.

An exclusion leaves the tab at once and the public data at the next pipeline run,
which retires the record's ID with its corrections kept in the log. Restore brings
the record back under the same IDs, at once in the tab and at the next run in the
public data. The nightly exclusions sync leaves the rows alone. flora_exclusion_log
keeps who excluded and who restored after the rows are gone. Opt-in like
tests/test_preparation_database.py (FLORA_TEST_DATABASE_URL).
"""
import psycopg2
import pytest
from psycopg2 import errors
from psycopg2.extras import RealDictCursor

import final_export
import flora_exclusions
import flora_service
import sync_exclusions
import sync_validated
from tests.test_auto_validation import _record
from tests.test_deleted_source_rows import _validate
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


# ── this record only ──────────────────────────────────────────────────────────

VALIDATED_REPORT = "10.9999/validated.1"


def _schema(cur):
    cur.execute((final_export.ROOT / "db_schema.sql").read_text(encoding="utf-8"))


def _constraints(cur):
    cur.execute("SELECT conname, pg_get_constraintdef(oid) AS definition FROM pg_constraint "
                "WHERE conrelid = 'transform_exclusions'::regclass AND contype = 'c' ORDER BY conname")
    return {row["conname"]: row["definition"] for row in cur.fetchall()}


def test_the_schema_keys_an_exclusion_on_identifiers_or_on_one_source_row(local_database):  # noqa: F811
    """Applied twice by the fixture: the columns, one CHECK, two unique indexes, RLS on."""
    with local_database, local_database.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("SELECT column_name, data_type FROM information_schema.columns "
                    "WHERE table_name = 'transform_exclusions' "
                    "AND column_name IN ('source_record_id', 'entry_record_id')")
        assert {row["column_name"]: row["data_type"] for row in cur.fetchall()} == {
            "source_record_id": "uuid", "entry_record_id": "uuid"}
        assert list(_constraints(cur)) == ["transform_exclusions_keyed"]
        cur.execute("SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'transform_exclusions' "
                    "AND indexname LIKE 'idx_transform_exclusions_%_record'")
        indexes = {row["indexname"]: row["indexdef"] for row in cur.fetchall()}
        assert set(indexes) == {"idx_transform_exclusions_source_record", "idx_transform_exclusions_entry_record"}
        assert all(d.startswith("CREATE UNIQUE INDEX") and "IS NOT NULL" in d for d in indexes.values())
        cur.execute("SELECT relrowsecurity FROM pg_class WHERE relname = 'transform_exclusions'")
        assert cur.fetchone()["relrowsecurity"] is True


def test_the_schema_replaces_the_old_check_on_a_table_that_has_rows(local_database):  # noqa: F811
    """As the live table is: the unnamed CHECK it was created with, rows of every kind."""
    with local_database, local_database.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("ALTER TABLE transform_exclusions DROP CONSTRAINT transform_exclusions_keyed")
        cur.execute("ALTER TABLE transform_exclusions DROP COLUMN source_record_id, DROP COLUMN entry_record_id")
        cur.execute("ALTER TABLE transform_exclusions ADD CHECK (doi_r IS NOT NULL OR url_r IS NOT NULL)")
        assert list(_constraints(cur)) == ["transform_exclusions_check"]
        cur.execute("INSERT INTO transform_exclusions (doi_o, doi_r, url_r, reason, added_by) VALUES "
                    "(NULL, '10.1/a', NULL, 'sheet row', 'sheet'), ('10.1/o', '10.1/b', NULL, 'cos', 'notebook-cos'), "
                    "(NULL, NULL, 'https://osf.io/x', 'a link', 'luke')")
    for _ in range(2):
        with local_database, local_database.cursor(cursor_factory=RealDictCursor) as cur:
            _schema(cur)
    with local_database, local_database.cursor(cursor_factory=RealDictCursor) as cur:
        assert list(_constraints(cur)) == ["transform_exclusions_keyed"]
        cur.execute("SELECT COUNT(*) AS n FROM transform_exclusions WHERE source_record_id IS NULL")
        assert cur.fetchone()["n"] == 3


@pytest.mark.parametrize("columns, values, error", [
    ("reason", "'nothing named'", errors.CheckViolation),
    ("source_record_id, doi_r, reason", "gen_random_uuid(), '10.1/a', 'both'", errors.CheckViolation),
    ("source_record_id, doi_o, reason", "gen_random_uuid(), '10.1/o', 'both'", errors.CheckViolation),
    ("entry_record_id, doi_r, reason", "gen_random_uuid(), '10.1/a', 'an entry alone'", errors.CheckViolation),
    ("source_record_id, reason", "'5d1c2d4e-0000-4000-8000-000000000001', 'twice'", errors.UniqueViolation),
    ("source_record_id, entry_record_id, reason",
     "gen_random_uuid(), '6f1c2d4e-0000-4000-8000-000000000001', 'one entry twice'", errors.UniqueViolation),
])
def test_a_row_of_the_wrong_shape_is_refused(local_database, columns, values, error):  # noqa: F811
    with local_database, local_database.cursor() as cur:
        cur.execute("INSERT INTO transform_exclusions (source_record_id, entry_record_id, reason, added_by) "
                    "VALUES ('5d1c2d4e-0000-4000-8000-000000000001', '6f1c2d4e-0000-4000-8000-000000000001', "
                    "'the first', 'luke')")
    with pytest.raises(error):
        with local_database, local_database.cursor() as cur:
            cur.execute(f"INSERT INTO transform_exclusions ({columns}) VALUES ({values})")


def _validated(connection, title="A validated replication"):
    """An entry validated on this website, in Source Records as a VAL- row; its entry ID."""
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        entry = _record(cur, status="validated", admin_checked=True, doi_r=VALIDATED_REPORT)
        _validate(cur, entry, title=title)
        cur.execute("INSERT INTO work_metadata (doi, title, authors, year) VALUES (%s, %s, 'Ana Fox', "
                    "'2020'), ('10.9/orig', 'The original', 'Ana Fox', '2020') ON CONFLICT DO NOTHING",
                    (VALIDATED_REPORT, title))
        sync_validated.sync(cur, False)
    return entry


def _resolve_again(connection, entry):
    """What every resolve in Entries does: a new validated row for the same entry."""
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("DELETE FROM validated WHERE record_id = %s", (entry,))
        _validate(cur, entry, title="A corrected title")
        sync_validated.sync(cur, False)


def _exclude_record(connection, flora_id="VAL-000001"):
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        plan = flora_exclusions.plan(cur, flora_id, "record")
        assert plan["refusal"] is None, plan["refusal"]
        return plan, flora_exclusions.exclude(cur, flora_id, "record", "Not a replication", [flora_id],
                                              LUKE, expected_matches=plan["matches_on"])


def test_a_validated_record_is_excluded_on_its_own_and_restored_under_its_id(two):
    connection = two
    entry = _validated(connection)
    _pipeline(connection)
    assert _in_tab(connection) == ["REPL-000001", "REPL-000002", "VAL-000001"]
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        assert flora_exclusions.plan(cur, "VAL-000001", "pair")["refusal"]["code"] == "other_sources"
    plan, done = _exclude_record(connection)
    [row] = plan["rows"]
    assert (row["display_id"], row["source"], row["entry_record_id"]) == ("VAL-000001", "validated", entry)
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("SELECT doi_o, doi_r, url_r, entry_record_id::text AS entry, added_by, flora_id "
                    "FROM transform_exclusions")
        assert [dict(r) for r in cur.fetchall()] == [
            {"doi_o": None, "doi_r": None, "url_r": None, "entry": entry, "added_by": "luke",
             "flora_id": "VAL-000001"}]
        cur.execute("SELECT validation_status FROM unvalidated WHERE record_id = %s", (entry,))
        assert cur.fetchone()["validation_status"] == "validated"        # Entries is not touched
    assert done["head"] == "Excluded VAL-000001."
    # Out of the tab at once; the registry and the public data at the next run.
    assert _in_tab(connection) == ["REPL-000001", "REPL-000002"]
    assert "VAL-000001" in _live(connection)[1]
    _pipeline(connection)
    published, registered = _live(connection)
    assert "VAL-000001" not in registered and "VAL-000001" not in published
    (logged,) = _log(connection)
    assert (logged["scope"], [r["display_id"] for r in logged["exclusions"]]) == ("record", ["VAL-000001"])

    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        [listed] = flora_exclusions.list_exclusions(cur)["exclusions"]
        assert (listed["scope"], listed["matches_now"], listed["lookalikes"]) == ("record", True, [])
        restored = flora_exclusions.restore(cur, listed["exclusion_id"], "checked again", ANA)
    assert restored["back"] == ["VAL-000001"] and _rows(connection) == []
    assert _in_tab(connection) == ["REPL-000001", "REPL-000002", "VAL-000001"]
    _pipeline(connection)
    assert "VAL-000001" in _live(connection)[1] and "VAL-000001" in _live(connection)[0]


def test_a_validated_record_resolved_again_stays_out_through_its_entry(two):
    connection = two
    entry = _validated(connection)
    _pipeline(connection)
    _exclude_record(connection)
    _resolve_again(connection, entry)
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("SELECT display_id, deleted_at IS NOT NULL AS deleted FROM source_records "
                    "WHERE source = 'validated' ORDER BY display_id")
        assert [tuple(r.values()) for r in cur.fetchall()] == [("VAL-000001", True), ("VAL-000002", False)]
    assert _in_tab(connection) == ["REPL-000001", "REPL-000002"]
    _pipeline(connection)
    assert not [i for i in _live(connection)[1] if i.startswith("VAL-")]
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        [listed] = flora_exclusions.list_exclusions(cur)["exclusions"]
    [row] = listed["rows"]
    assert (listed["matches_now"], row["status"], row["replaced_by"]) == (True, "replaced", ["VAL-000002"])


def test_the_nightly_sync_leaves_a_record_exclusion(two, monkeypatch):
    connection = two
    _validated(connection)
    _pipeline(connection)
    _exclude_record(connection)
    monkeypatch.setattr(sync_exclusions, "fetch_rows", lambda url: [(None, "10.9999/other", None, "commentary")])
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        sync_exclusions.sync(cur, verbose=False)
        cur.execute("SELECT added_by, COUNT(*) AS n FROM transform_exclusions "
                    "WHERE source_record_id IS NOT NULL GROUP BY added_by")
        assert [dict(r) for r in cur.fetchall()] == [{"added_by": "luke", "n": 1}]
    assert _in_tab(connection) == ["REPL-000001", "REPL-000002"]


def test_a_build_before_the_website_adds_the_columns_reads_the_exclusions_as_before(two):
    """The nightly job can run the new code on a database the website has not upgraded."""
    connection = two
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("ALTER TABLE transform_exclusions DROP CONSTRAINT transform_exclusions_keyed")
        cur.execute("ALTER TABLE transform_exclusions DROP COLUMN source_record_id, DROP COLUMN entry_record_id")
        cur.execute("INSERT INTO transform_exclusions (doi_o, doi_r, reason, added_by) "
                    "VALUES (%s, %s, 'its own preprint', 'luke')", (ORIGINAL, REPORT))
    assert _in_tab(connection) == ["REPL-000002"]
    _pipeline(connection)
    assert _live(connection)[1] == ["REPL-000002"]


JOURNAL = "10.9999/journal.1"
PREPRINT = "10.31234/osf.io/abcde"


def _with_titles(cur, *dois):
    for doi in dois:
        cur.execute("INSERT INTO work_metadata (doi, title, authors, year) VALUES (%s, %s, 'Ana Fox', "
                    "'2020') ON CONFLICT DO NOTHING", (doi, f"Title of {doi}"))


def _tab_dois(connection):
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        frame = flora_service.dataset(cur)
        return sorted(zip(frame["source_display_id"], frame["doi_r"]))


@pytest.fixture
def ruled(local_database, offline):  # noqa: F811
    """A journal record whose preprint a replication-side ruling in Preprint duplicates
    dropped (keep the journal), and another replication of the same original."""
    with local_database, local_database.cursor(cursor_factory=RealDictCursor) as cur:
        add_source(cur, {"doi_o": ORIGINAL, "doi_r": JOURNAL, "outcome": "successful"}, "REPL-000001")
        add_source(cur, {"doi_o": ORIGINAL, "doi_r": PREPRINT, "outcome": "successful"}, "REPL-000002")
        add_source(cur, {"doi_o": ORIGINAL, "doi_r": REPORT, "outcome": "failed"}, "REPL-000003")
        _with_titles(cur, ORIGINAL, JOURNAL, PREPRINT, REPORT)
        cur.execute("INSERT INTO preprint_dedup_decisions (pair_key, side, doi_1, doi_2, action, decided_by) "
                    "VALUES ('k1', 'replication', %s, %s, 'keep_2', 'luke')", (PREPRINT, JOURNAL))
    _pipeline(local_database)
    return local_database


def test_this_record_only_takes_the_preprint_a_ruling_dropped_for_it(ruled):
    """Step 0 runs before the ruling, so without its preprint the journal record would
    leave and the preprint come back as a record of its own."""
    connection = ruled
    assert _tab_dois(connection) == [("REPL-000001", JOURNAL), ("REPL-000003", REPORT)]
    plan, done = _exclude_record(connection, "REPL-000001")
    assert [(r["display_id"], r["note"].startswith(flora_exclusions.RULED_OUT_NOTE))
            for r in plan["rows"]] == [("REPL-000001", False), ("REPL-000002", True)]
    assert [r["label"] for r in plan["removes"]] == ["REPL-000001"] and done["removed"] == ["REPL-000001"]
    assert _tab_dois(connection) == [("REPL-000003", REPORT)]
    _pipeline(connection)
    assert _live(connection)[1] == ["REPL-000003"]

    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        [listed] = flora_exclusions.list_exclusions(cur)["exclusions"]
        assert len(listed["rows"]) == 2
        restored = flora_exclusions.restore(cur, listed["exclusion_id"], "checked again", ANA)
    # The journal record is back, and the ruling drops its preprint again.
    assert restored["back"] == ["REPL-000001"]
    assert _tab_dois(connection) == [("REPL-000001", JOURNAL), ("REPL-000003", REPORT)]


def test_this_record_only_refuses_to_merge_two_other_records(local_database, offline):  # noqa: F811
    """Three rows of one pair: two reports with their own links, and one with none, kept
    apart because two links stand between them (step 5b). Without the first, the other
    two merge, which no preview shows: refused, and named as a merge."""
    connection = local_database
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        add_source(cur, {"doi_o": ORIGINAL, "doi_r": JOURNAL, "url_r": "https://osf.io/aaaaa",
                         "outcome": "successful"}, "REPL-000001")
        add_source(cur, {"doi_o": ORIGINAL, "doi_r": JOURNAL, "url_r": "https://osf.io/bbbbb",
                         "outcome": "failed"}, "REPL-000002")
        add_source(cur, {"doi_o": ORIGINAL, "doi_r": JOURNAL, "outcome": "failed"}, "REPL-000003")
        _with_titles(cur, ORIGINAL, JOURNAL)
    _pipeline(connection)
    assert _in_tab(connection) == ["REPL-000001", "REPL-000002", "REPL-000003"]
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        plan = flora_exclusions.plan(cur, "REPL-000001", "record")
    # Raised through the transaction, which rolls it back, as the route's does.
    with pytest.raises(flora_exclusions.ExclusionRefused) as caught:
        with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
            flora_exclusions.exclude(cur, "REPL-000001", "record", "Not a replication", ["REPL-000001"],
                                     LUKE, expected_matches=plan["matches_on"])
    assert caught.value.detail == {
        "code": "unexpected_effect", "removes": ["REPL-000002", "REPL-000003"],
        "message": "This would also merge REPL-000002 and REPL-000003 into one record, which the "
                   "preview did not show, so nothing was changed."}
    assert _rows(connection) == [] and _log(connection) == []


def test_a_restore_names_the_entry_validated_again_since(two):
    """Excluded, then resolved again in Entries (a new VAL row of the same entry, still
    out through it), then restored: the new row comes back, and the answer says so."""
    connection = two
    entry = _validated(connection)
    _pipeline(connection)
    _exclude_record(connection)
    _resolve_again(connection, entry)
    _pipeline(connection)
    with connection, connection.cursor(cursor_factory=RealDictCursor) as cur:
        [listed] = flora_exclusions.list_exclusions(cur)["exclusions"]
        restored = flora_exclusions.restore(cur, listed["exclusion_id"], "checked again", ANA)
    assert (restored["back"], restored["effect"]) == (["VAL-000002"], flora_exclusions.RESTORE_EFFECT)
    assert restored["head"] == "Restored VAL-000002."
    logged = _log(connection)[-1]
    assert (logged["action"], logged["records"]) == ("restored", ["VAL-000002"])
