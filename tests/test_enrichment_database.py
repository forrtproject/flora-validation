"""Metadata enrichment CLI against disposable PostgreSQL and scripted providers."""
import io
import json
import sys
import urllib.error
from unittest.mock import Mock

import pytest
from psycopg2.extras import RealDictCursor

import bibliographic_helpers as bh
import enrich_works as ew
from tests.test_preparation_database import add_source, local_database  # noqa: F401


@pytest.fixture
def enrichment(local_database, monkeypatch):
    monkeypatch.setattr(sys, "argv", ["enrich_works.py", "--type-minutes", "0"])
    monkeypatch.setattr(ew, "start_logging", lambda _: None)
    monkeypatch.setattr(ew.time, "sleep", lambda _: None)
    monkeypatch.setattr(bh, "load_reference_seed", lambda: {"records": {}, "url_to_doi": {}})
    monkeypatch.setattr(bh, "load_manual_references", lambda: {})
    monkeypatch.setattr(bh, "fetch_doi_reference", lambda doi: {"title": "Original " + doi})
    monkeypatch.setattr(bh, "fetch_unpaywall", lambda *args: None)
    originals = {f"10.9999/test.{i}": f"W1234{i}" for i in range(1, 4)}
    monkeypatch.setattr(ew, "_fetch_batch", lambda dois: [
        {"doi": doi, "id": originals[doi], "title": "Original " + doi}
        for doi in dois if doi in originals
    ])
    monkeypatch.setattr(bh.urllib.request, "urlopen",
                        lambda *args, **kwargs: pytest.fail("Unexpected HTTP request"))
    with local_database, local_database.cursor(cursor_factory=RealDictCursor) as cur:
        for i, doi in enumerate(originals, 1):
            add_source(cur, {"doi_o": doi, "url_r": f"https://osf.io/zz9z{i}"},
                       f"REPL-{i:06d}")
    return local_database


def metadata(connection):
    with connection, connection.cursor() as cur:
        cur.execute("SELECT doi, (reference_checked_at IS NOT NULL), not_found FROM work_metadata")
        return {key: (checked, missing) for key, checked, missing in cur.fetchall()}


def test_osf_cooldown_preserves_completed_metadata_and_retries_pending(
        enrichment, monkeypatch, capsys):
    urls = []
    rate_limited = True

    def lookup(request, timeout):
        assert request.host == "api.osf.io"
        urls.append(request.full_url)
        if rate_limited and len(urls) > 3:
            raise urllib.error.HTTPError(request.full_url, 429, "Rate limited",
                                         {"Retry-After": "120"}, None)
        citation = ("@misc{test,title={Replication report}}" if "/bibtex/" in request.full_url
                    else "Replication report.")
        response = io.BytesIO(json.dumps({"data": {"attributes": {"citation": citation}}}).encode())
        response.headers = {"Content-Type": "application/json"}
        return response

    monkeypatch.setattr(bh.urllib.request, "urlopen", lookup)
    with monkeypatch.context() as patch:
        refresh = Mock(side_effect=ew.EnrichmentError("OpenAlex unavailable during refresh"))
        patch.setattr(ew, "refresh_work_ids", refresh)
        assert ew.main() == 1
        refresh.assert_not_called()
    log = capsys.readouterr().out
    assert "api.osf.io: HTTP 429; Retry-After exceeds 60s budget" in log
    assert "2 OSF reference lookup(s) pending" in log
    # The second key's APA succeeded, but its BibTeX was throttled. The partial
    # citation must stay pending, and a third key must not start.
    assert len(urls) == 4 and urls[-1].endswith("/bibtex/")

    completed = metadata(enrichment)
    assert len(completed) == 4 and set(completed.values()) == {(True, False)}
    assert sum(key.startswith("10.") for key in completed) == 3
    first_osf = urls[0].split("/nodes/")[1].split("/")[0]
    assert f"osf.io/{first_osf}" in completed

    rate_limited = False
    urls.clear()
    assert ew.main() == 0
    assert len(urls) == 4 and all(f"/nodes/{first_osf}/" not in url for url in urls)
    assert len(metadata(enrichment)) == 6
    assert set(metadata(enrichment).values()) == {(True, False)}


def test_other_reference_errors_still_roll_back_metadata(enrichment, monkeypatch, capsys):
    monkeypatch.setattr(bh, "fetch_doi_reference",
                        Mock(side_effect=bh.ReferenceLookupError("Crossref unavailable")))
    assert ew.main() == 1
    assert "FAILED - Crossref unavailable" in capsys.readouterr().out
    assert metadata(enrichment) == {}
