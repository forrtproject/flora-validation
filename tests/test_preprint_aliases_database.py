"""Preprint alias writes and registry contention on isolated PostgreSQL."""
import json
import sys
from contextlib import closing

import psycopg2
import pytest
from psycopg2.extras import RealDictCursor

import flora_edits
import flora_registry
import preprint_aliases
import transform_sources
from preprint_aliases import apply_aliases
from tests.test_automatic_publications_database import (
    ARTICLE, EARLY, ORIGINAL, UNRELATED, _add, _changes, database,  # noqa: F401
)
from tests.test_flora_edits_database import _pipeline, _published, offline  # noqa: F401
from tests.test_preparation_database import local_database  # noqa: F401


@pytest.fixture
def candidates(database):
    _add(database, (ORIGINAL, ARTICLE), (UNRELATED, "10.9999/report.2"))
    return [
        {"record_id": "REPL-000001", "doi": ARTICLE, "alias": EARLY, "side": "r", "status": "auto"},
        {"record_id": "REPL-000002", "doi": "10.9999/report.2",
         "alias": "10.31234/osf.io/zz9zy", "side": "r", "status": "auto"},
    ]


def test_alias_batch_rebuilds_once_after_saving_and_can_be_retried(
        database, candidates, mocker, monkeypatch, tmp_path):
    output = tmp_path / "candidates.csv"
    monkeypatch.setattr(sys, "argv", ["preprint_aliases.py", "--apply", "--output", str(output),
                                    "--cache", str(tmp_path / "cache")])
    monkeypatch.setattr(preprint_aliases, "scan", lambda *args, **kwargs: (candidates, {}))
    build = mocker.spy(transform_sources, "build")
    assert preprint_aliases.main() == 0
    assert json.loads(output.with_suffix(".status.json").read_text())["records_updated"] == 2
    assert build.call_count == 2  # one fresh baseline and one rebuild for both saves
    assert _changes(database) == (2, [])

    for candidate in candidates:
        record, _ = _published(database, candidate["record_id"])
        assert record["alt_identifier_r"] == candidate["alias"]
    _pipeline(database)
    assert preprint_aliases.main() == 0
    assert json.loads(output.with_suffix(".status.json").read_text())["records_updated"] == 0
    assert _changes(database) == (2, [])


def test_alias_batch_rolls_back_log_and_publication_on_failure(database, candidates, monkeypatch):
    publish = flora_edits.publish

    def fail_second(cur, before, after):
        if before["export_id"] == candidates[1]["record_id"]:
            raise RuntimeError("test publication failure")
        return publish(cur, before, after)

    before = [_published(database, row["record_id"]) for row in candidates]
    with monkeypatch.context() as patch:
        patch.setattr(flora_edits, "publish", fail_second)
        with pytest.raises(RuntimeError, match="test publication failure"):
            with database, database.cursor(cursor_factory=RealDictCursor) as cur:
                apply_aliases(cur, candidates)
    assert _changes(database) == (0, [])
    assert [_published(database, row["record_id"]) for row in candidates] == before
    with database, database.cursor(cursor_factory=RealDictCursor) as cur:
        assert len(apply_aliases(cur, candidates)) == 2


def test_stable_registry_refresh_does_not_wait_for_alias_log_foreign_key(database, candidates):
    with database, database.cursor(cursor_factory=RealDictCursor) as writer:
        assert len(apply_aliases(writer, candidates)) == 2
        # Keep the alias transaction open so its log inserts still hold KEY SHARE.
        with closing(psycopg2.connect(database.dsn)) as builder, builder:
            with builder.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("SET LOCAL lock_timeout = '500ms'")
                result = flora_registry.refresh(cur, verbose=False)
                assert result["rematched"] == 0 and result["unchanged"] == 2
    assert _changes(database) == (2, [])
