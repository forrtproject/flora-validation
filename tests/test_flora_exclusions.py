"""Excluding a FLoRA record from the FLoRA tab (flora_exclusions.py), without a database.

The build runs for real on source rows given here; the few tables it and the service
read come from an in-memory stand-in, which also takes the exclusion rows a save adds,
so a save's own rebuild sees them. The exclusion is keyed on what the build's step 3
compares, which is neither the sheet's values nor FLoRA's.
"""
import ast
import inspect
import json
import re
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Literal
from unittest.mock import Mock
from uuid import UUID

import pandas as pd
import pytest
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.testclient import TestClient
from pydantic import BaseModel, Field

import flora_edits
import flora_exclusions
import flora_service
import preprint_dedup
import security_events
import sync_exclusions
import transform_sources
from extractor_vocab import REPLICATION_OUTCOMES

ROOT = Path(__file__).resolve().parents[1]
ORIGINAL, REPORT = "10.9999/original.1", "10.9999/report.1"
OTHER_ORIGINAL = "10.9999/original.2"
ADMIN = {"id": 7, "handle": "luke"}
ANA = {"id": 8, "handle": "ana"}

# Every column load() selects, blank.
LOADED = re.search(r"SELECT (.*?) FROM source_records", inspect.getsource(transform_sources.load),
                   re.S).group(1)
BLANK = {re.split(r"\s+AS\s+|::", column.strip())[-1]: None for column in LOADED.split(",")}


def source(display_id, **values):
    """One source row as load() returns it: an entry-sheet replication of ORIGINAL by
    REPORT."""
    return {**BLANK, "record_id": f"id-{display_id}", "display_id": display_id,
            "source": "replications", "type": "replication",
            "doi_o": ORIGINAL, "doi_r": REPORT, "outcome": "failed", **values}


class Db:
    """The tables the build and the service read, in memory. A save's INSERT lands in
    `exclusions`, so the rebuild in its transaction sees it."""

    def __init__(self, *rows, exclusions=(), metadata=None, job=None):
        self.rows = list(rows)
        self.exclusions = [{"exclusion_id": str(uuid.uuid4()), "added_by": "sheet",
                            "doi_o": None, "url_r": None, "flora_id": None, "export_id": None,
                            **e} for e in exclusions]
        self.metadata = metadata or {}
        self.job = job
        self.log = []                                   # flora_exclusion_log rows
        self.result = []
        self.sql = []

    def execute(self, sql, params=None):
        self.sql.append(sql)
        self.result = self._answer(" ".join(sql.split()), params)

    def fetchone(self):
        return self.result[0] if self.result else None

    def fetchall(self):
        return list(self.result)

    def _answer(self, sql, params):
        if "to_regclass" in sql:
            return [{"present": False}]
        if "FROM outcome_alias" in sql:
            return [{"raw_value": v, "canonical_value": v} for v in REPLICATION_OUTCOMES]
        if sql.startswith("INSERT INTO transform_exclusions"):
            doi_o, doi_r, url_r, reason, added_by, flora_id, export_id = params
            row = {"exclusion_id": str(uuid.uuid4()), "doi_o": doi_o, "doi_r": doi_r,
                   "url_r": url_r, "reason": reason, "added_by": added_by, "flora_id": flora_id,
                   "export_id": export_id, "added_at": datetime(2026, 12, 7, tzinfo=timezone.utc)}
            self.exclusions.append(row)
            return [row]
        if sql.startswith("INSERT INTO flora_exclusion_log"):
            keys = ("action", "flora_id", "export_id", "scope", "exclusions", "reason", "note",
                    "records", "done_by")
            self.log.append({"log_id": str(uuid.uuid4()), **dict(zip(keys, params)),
                             "done_at": datetime(2026, 12, 7, tzinfo=timezone.utc)})
            return []
        if "FROM flora_exclusion_log" in sql:
            return [dict(row) for row in reversed(self.log)][:params[0]]
        if "FROM transform_exclusions WHERE flora_id = ANY(%s) OR export_id = ANY(%s)" in sql:
            return [{"added_by": e["added_by"], "added_at": e.get("added_at")} for e in self.exclusions
                    if e["flora_id"] in params[0] or e["export_id"] in params[1]]
        if "FROM transform_exclusions" in sql:
            return [dict(e) for e in self.exclusions]
        if "FROM source_sync_jobs" in sql:
            return [{"job_id": self.job}] if self.job else []
        if "FROM source_records WHERE record_id = ANY" in sql:
            return [{"record_id": r["record_id"], "display_id": r["display_id"], "source": r["source"]}
                    for r in self.rows if r["record_id"] in params[0]]
        if "FROM source_records WHERE deleted_at IS NULL AND NOT" in sql:
            return [{"record_id": r["record_id"], "display_id": r["display_id"]}
                    for r in self.rows if r["source"] not in params[0]]
        return []


def dataset(cur):
    """The FLoRA tab's frame: the build, with each record registered under its source
    row's display id (FLoRA ID) and FLORA-<number> (CSV ID)."""
    built = transform_sources.build(cur, verbose=False, rows=pd.DataFrame(cur.rows),
                                    metadata=cur.metadata)
    built["flora_id"] = built["source_display_id"]
    built["export_id"] = built["source_display_id"].map(lambda d: "FLORA-" + d.split("-")[1])
    return built


@pytest.fixture(autouse=True)
def tab(monkeypatch):
    """No confirmed rulings from the file, and the tab's frame from the stand-in."""
    monkeypatch.setattr(preprint_dedup, "load_confirmed", lambda path=None: [])
    monkeypatch.setattr(flora_service, "dataset", dataset)


def ids(cur):
    return sorted(dataset(cur)["flora_id"])


def refusal(call):
    with pytest.raises(flora_exclusions.ExclusionRefused) as caught:
        call()
    return caught.value


# ── what step 3 compares ──────────────────────────────────────────────────────

def test_the_build_records_what_step_3_compares_after_a_confirmed_ruling(monkeypatch):
    """2b rewrites doi_o before step 3: the key is the DOI kept, not the sheet's."""
    preprint, journal = "10.31234/osf.io/abcd1", "10.9999/journal.1"
    monkeypatch.setattr(preprint_dedup, "load_confirmed", lambda path=None: [
        {"side": "original", "doi_1": preprint, "doi_2": journal, "action": "keep_2"}])
    cur = Db(source("REPL-000001", doi_o=preprint, url_r=" https://osf.io/report "),
             source("REPL-000002", doi_o="https://doi.org/10.9999/OTHER.1", doi_r=None, url_r=None))
    keys = dataset(cur).attrs["exclusion_keys"]
    assert keys == {"id-REPL-000001": (journal, REPORT, "https://osf.io/report"),
                    "id-REPL-000002": ("10.9999/other.1", None, None)}


def test_the_tab_keeps_what_its_build_matched_on(monkeypatch):
    """flora_service pins them on the frame it caches, as it does the preprint log,
    whatever the steps after the build carry along."""
    import enrich_works
    import flora_registry
    cur = Db(source("REPL-000001"))
    monkeypatch.setattr(flora_service, "_signature",
                        lambda cur: flora_service._Signature(*["now"] * 12))
    monkeypatch.setattr(transform_sources, "load", lambda cur: pd.DataFrame(cur.rows))
    monkeypatch.setattr(enrich_works, "load_metadata", lambda cur: {})
    real = flora_registry.attach_ids

    def attach(cur, frame):
        frame = real(cur, frame)
        frame.attrs = {}                    # a frame operation that drops them
        return frame
    monkeypatch.setattr(flora_registry, "attach_ids", attach)
    flora_service.invalidate()
    try:
        frame, _ = flora_service._current(cur)
    finally:
        flora_service.invalidate()
    assert frame.attrs["exclusion_keys"] == {"id-REPL-000001": (ORIGINAL, REPORT, None)}
    assert frame.attrs["merged_record_ids"] == {"id-REPL-000001": []}
    assert frame.attrs["identifier_edits"] == {}


# ── the two scopes ────────────────────────────────────────────────────────────

def test_this_pair_only_keeps_the_replications_other_pairs():
    cur = Db(source("REPL-000001"), source("REPL-000002", doi_o=OTHER_ORIGINAL))
    plan = flora_exclusions.plan(cur, "REPL-000001", "pair")
    assert plan["refusal"] is None and plan["warnings"] == []
    assert plan["matches_on"] == [{"doi_o": ORIGINAL, "doi_r": REPORT, "url_r": None}]
    assert [r["label"] for r in plan["removes"]] == ["REPL-000001"]
    assert "leaves the FLoRA tab at once" in plan["effect"]
    assert "next pipeline run" in plan["effect"]
    assert cur.exclusions == []                                  # a preview writes nothing

    done = flora_exclusions.exclude(cur, "REPL-000001", "pair", "  Its own preprint.  ",
                                    ["REPL-000001"], ADMIN)
    assert (done["removed"], done["head"]) == (["REPL-000001"], "Excluded REPL-000001.")
    [row] = cur.exclusions
    assert (row["doi_o"], row["doi_r"], row["url_r"], row["reason"], row["added_by"],
            row["flora_id"], row["export_id"]) == (ORIGINAL, REPORT, None, "Its own preprint.",
                                                   "luke", "REPL-000001", "FLORA-000001")
    assert ids(cur) == ["REPL-000002"]


def test_the_whole_paper_takes_every_pair_of_the_replication():
    cur = Db(source("REPL-000001"), source("REPL-000002", doi_o=OTHER_ORIGINAL),
             source("REPL-000003", doi_r="10.9999/report.2"))
    plan = flora_exclusions.plan(cur, "FLORA-000001", "paper")     # the CSV ID opens it too
    assert plan["matches_on"] == [{"doi_o": None, "doi_r": REPORT, "url_r": None}]
    assert [r["label"] for r in plan["removes"]] == ["REPL-000001", "REPL-000002"]
    assert plan["warnings"] == ["1 other record leaves with it: REPL-000002."]
    # The preview's list is confirmed: without it only the record itself may go.
    assert refusal(lambda: flora_exclusions.exclude(
        cur, "REPL-000001", "paper", "Not a replication", None, ADMIN)).detail["code"] == "plan_changed"
    assert cur.exclusions == []
    done = flora_exclusions.exclude(cur, "REPL-000001", "paper", "Not a replication",
                                    ["REPL-000002", "REPL-000001"], ADMIN)
    assert done["head"] == "Excluded REPL-000001 and 1 other record."
    assert ids(cur) == ["REPL-000003"]


def test_a_plan_that_changed_since_the_preview_is_refused():
    cur = Db(source("REPL-000001"))
    plan = flora_exclusions.plan(cur, "REPL-000001", "paper")
    cur.rows.append(source("REPL-000002", doi_o=OTHER_ORIGINAL))   # synced meanwhile
    refused = refusal(lambda: flora_exclusions.exclude(
        cur, "REPL-000001", "paper", "Not a replication", [r["label"] for r in plan["removes"]], ADMIN))
    assert (refused.status, refused.detail["code"]) == (409, "plan_changed")
    assert refused.detail["removes"] == ["REPL-000001", "REPL-000002"]
    assert cur.exclusions == []


def test_a_report_without_a_doi_is_excluded_on_its_link_with_the_rows_sharing_it():
    """Step 3 matches a url_r exclusion against every row's link, DOI rows too."""
    cur = Db(source("REPL-000001", doi_r=None, url_r="https://osf.io/abc"),
             source("REPL-000002", url_r="https://www.osf.io/abc/"),
             source("REPL-000003", doi_o=OTHER_ORIGINAL, url_r="https://osf.io/other"))
    pair = flora_exclusions.plan(cur, "REPL-000001", "pair")
    assert pair["refusal"]["code"] == "no_replication_doi" and pair["removes"] == []
    paper = flora_exclusions.plan(cur, "REPL-000001", "paper")
    assert paper["matches_on"] == [{"doi_o": None, "doi_r": None, "url_r": "https://osf.io/abc"}]
    assert [r["label"] for r in paper["removes"]] == ["REPL-000001", "REPL-000002"]
    flora_exclusions.exclude(cur, "REPL-000001", "paper", "A blog post",
                             ["REPL-000001", "REPL-000002"], ADMIN)
    assert ids(cur) == ["REPL-000003"]


def test_a_record_without_an_original_doi_has_no_pair_to_exclude():
    """An exclusion without doi_o takes the whole paper, so "this pair" is refused."""
    cur = Db(source("REPL-000001", doi_o=None, ref_o="An original without a DOI"))
    refused = refusal(lambda: flora_exclusions.exclude(
        cur, "REPL-000001", "pair", "Wrong pair", ["REPL-000001"], ADMIN))
    assert (refused.status, refused.detail["code"]) == (422, "no_original_doi")
    assert flora_exclusions.plan(cur, "REPL-000001", "paper")["refusal"] is None


def test_a_record_with_neither_doi_nor_link_cannot_be_matched():
    cur = Db(source("REPL-000001", doi_r=None, url_r=None, ref_r="A report"))
    assert flora_exclusions.plan(cur, "REPL-000001", "paper")["refusal"]["code"] == "no_identifier"


def test_an_unknown_record_or_scope_is_refused():
    cur = Db(source("REPL-000001"))
    assert refusal(lambda: flora_exclusions.plan(cur, "REPL-999999", "pair")).status == 404
    assert refusal(lambda: flora_exclusions.plan(cur, "REPL-000001", "article")).status == 422


# ── keyed on what step 3 sees ─────────────────────────────────────────────────

NBER, ARTICLE = "10.3386/w6614", "10.1016/s0047-2727(99)00036-5"
GOOLSBEE = {
    NBER: {"title": "Coveting Thy Neighbor's Manufacturing", "authors": "Austan Goolsbee",
           "journal": "National Bureau of Economic Research", "year": "1998"},
    ARTICLE: {"title": "Coveting thy neighbor's manufacturing", "authors": "Austan Goolsbee",
              "journal": "Journal of Public Economics", "year": "2000"},
}


def test_rows_on_two_pairs_are_excluded_by_two_rows_keyed_as_step_3_saw_them():
    """REPL-001032 and REPL-001530 (test_duplicate_steps): 6b moves the working paper's
    row to the article and merges the two after step 3, so FLoRA shows one pair while
    step 3 saw two. A pair exclusion needs both, or the other row comes back."""
    cur = Db(source("REPL-001032", doi_o=NBER), source("REPL-001530", doi_o=ARTICLE),
             metadata=GOOLSBEE)
    [record] = dataset(cur).to_dict("records")
    assert (record["flora_id"], record["doi_o"]) == ("REPL-001032", ARTICLE)
    plan = flora_exclusions.plan(cur, "REPL-001032", "pair")
    assert plan["matches_on"] == [{"doi_o": NBER, "doi_r": REPORT, "url_r": None},
                                  {"doi_o": ARTICLE, "doi_r": REPORT, "url_r": None}]
    flora_exclusions.exclude(cur, "REPL-001032", "pair", "Not a replication of it",
                             ["REPL-001032"], ADMIN)
    assert len(cur.exclusions) == 2 and ids(cur) == []
    assert {e["flora_id"] for e in cur.exclusions} == {"REPL-001032"}


def test_a_doi_o_moved_after_step_3_is_keyed_on_the_one_step_3_saw():
    """FLoRA shows the article; a pair exclusion on it would match nothing."""
    cur = Db(source("REPL-001032", doi_o=NBER, doi_r="10.9999/one"),
             source("REPL-001530", doi_o=ARTICLE, doi_r="10.9999/two"), metadata=GOOLSBEE)
    assert dataset(cur).set_index("flora_id").at["REPL-001032", "doi_o"] == ARTICLE
    on_flora = Db(*cur.rows, metadata=GOOLSBEE, exclusions=[
        {"doi_o": ARTICLE, "doi_r": "10.9999/one", "reason": "FLoRA's values"}])
    assert ids(on_flora) == ["REPL-001032", "REPL-001530"]
    plan = flora_exclusions.plan(cur, "REPL-001032", "pair")
    assert plan["matches_on"] == [{"doi_o": NBER, "doi_r": "10.9999/one", "url_r": None}]
    flora_exclusions.exclude(cur, "REPL-001032", "pair", "Wrong original", ["REPL-001032"], ADMIN)
    assert ids(cur) == ["REPL-001530"]


def test_a_corrected_doi_o_is_keyed_on_the_one_step_3_saw(monkeypatch):
    corrected = "10.9999/corrected.1"
    monkeypatch.setattr(flora_edits, "load_identifiers", lambda cur: {
        "records": [(["id-REPL-000001"], {"doi_o": corrected})], "primaries": {"id-REPL-000001"}})
    cur = Db(source("REPL-000001"))
    assert dataset(cur)["doi_o"].tolist() == [corrected]
    plan = flora_exclusions.plan(cur, "REPL-000001", "pair")
    assert plan["matches_on"] == [{"doi_o": ORIGINAL, "doi_r": REPORT, "url_r": None}]
    assert plan["record"]["doi_o"] == corrected
    flora_exclusions.exclude(cur, "REPL-000001", "pair", "Wrong pair", ["REPL-000001"], ADMIN)
    assert ids(cur) == []


def test_a_record_corrected_onto_the_excluded_pair_leaves_too(monkeypatch):
    """Step 6c drops a corrected row an exclusion matches, so the preview says so."""
    monkeypatch.setattr(flora_edits, "load_identifiers", lambda cur: {
        "records": [(["id-REPL-000002"], {"doi_r": REPORT})], "primaries": {"id-REPL-000002"}})
    cur = Db(source("REPL-000001"), source("REPL-000002", doi_r="10.9999/report.2"),
             source("REPL-000003", doi_r="10.9999/report.3"))
    plan = flora_exclusions.plan(cur, "REPL-000001", "pair")
    assert [r["label"] for r in plan["removes"]] == ["REPL-000001", "REPL-000002"]
    flora_exclusions.exclude(cur, "REPL-000001", "pair", "Wrong pair",
                             ["REPL-000001", "REPL-000002"], ADMIN)
    assert ids(cur) == ["REPL-000003"]


# ── other sources take their records out their own way ────────────────────────

@pytest.mark.parametrize("kind, where", [("validated", "Entries"), ("adjudicated", "Disagreements"),
                                         ("manual", "Added by hand")])
def test_a_record_of_another_source_is_refused_naming_its_tool(kind, where):
    prefix = {"validated": "VAL", "adjudicated": "ADJ", "manual": "MAN"}[kind]
    cur = Db(source(f"{prefix}-000001", source=kind))
    plan = flora_exclusions.plan(cur, f"{prefix}-000001", "pair")
    assert plan["refusal"]["code"] == "other_sources"
    assert f"{prefix}-000001" in plan["refusal"]["message"] and where in plan["refusal"]["message"]
    refused = refusal(lambda: flora_exclusions.exclude(
        cur, f"{prefix}-000001", "pair", "Wrong", [f"{prefix}-000001"], ADMIN))
    assert (refused.status, refused.detail["code"]) == (409, "other_sources")
    assert cur.exclusions == []


def test_a_row_merged_in_from_another_source_is_refused_too():
    cur = Db(source("REPL-000001"), source("MAN-000004", source="manual"))
    assert ids(cur) == ["REPL-000001"]                  # it only fills the record's blanks
    plan = flora_exclusions.plan(cur, "REPL-000001", "pair")
    assert plan["refusal"]["code"] == "other_sources"
    assert "MAN-000004 (added by hand: withdraw it under Added by hand)" in plan["refusal"]["message"]


def test_the_whole_paper_reaching_a_validated_record_is_refused():
    cur = Db(source("REPL-000001"), source("VAL-000002", source="validated", doi_o=OTHER_ORIGINAL))
    assert flora_exclusions.plan(cur, "REPL-000001", "pair")["refusal"] is None
    paper = flora_exclusions.plan(cur, "REPL-000001", "paper")
    assert paper["refusal"]["code"] == "other_sources" and "VAL-000002" in paper["refusal"]["message"]


def test_every_entry_sheet_counts_as_one():
    assert flora_exclusions.sheet_sources() >= {"replications", "reproductions",
                                                "fred_replication_success", "score_2025"}
    assert not flora_exclusions.sheet_sources() & {"validated", "adjudicated", "manual"}


# ── the save's rules ──────────────────────────────────────────────────────────

def test_the_reason_is_3_to_500_characters():
    for reason in (None, "", "  ab  "):
        assert refusal(lambda: flora_exclusions.clean_reason(reason)).detail["field"] == "reason"
    assert flora_exclusions.clean_reason(" abc ") == "abc"
    assert flora_exclusions.clean_reason("x" * 500) == "x" * 500
    assert refusal(lambda: flora_exclusions.clean_reason("x" * 501)).detail["code"] == "too_long"


@pytest.mark.parametrize("handle", ["sheet", "notebook", "notebook-cos", "Sheet", ""])
def test_a_handle_the_sync_owns_is_refused(handle):
    """The nightly sync replaces its own rows wholesale: an exclusion under its name
    would be gone by the morning."""
    cur = Db(source("REPL-000001"))
    refused = refusal(lambda: flora_exclusions.exclude(
        cur, "REPL-000001", "pair", "Wrong pair", ["REPL-000001"], {"handle": handle}))
    assert (refused.status, refused.detail["code"]) == (422, "reserved_handle")
    assert cur.exclusions == []


def test_the_sync_and_the_service_name_the_same_rows():
    assert set(flora_exclusions.SYNCED) == {sync_exclusions.SHEET_SOURCE,
                                            sync_exclusions.NOTEBOOK_SOURCE,
                                            sync_exclusions.COS_SOURCE}


def test_a_record_already_excluded_here_is_refused():
    cur = Db(source("REPL-000001"), exclusions=[
        {"doi_o": ORIGINAL, "doi_r": REPORT, "reason": "x", "added_by": "ana",
         "flora_id": "REPL-000001", "export_id": "FLORA-000001"}])
    assert ids(cur) == []
    refused = refusal(lambda: flora_exclusions.exclude(
        cur, "FLORA-000001", "pair", "Again", ["REPL-000001"], ADMIN))
    assert (refused.status, refused.detail["code"]) == (409, "already_excluded")


def test_an_exclusion_that_stopped_matching_is_flagged_and_must_be_restored_first():
    """Keyed on step-3 identifiers: when those change (a preprint ruling, a correction,
    a sheet edit) the exclusion matches nothing and the record is back in FLoRA."""
    at = datetime(2026, 12, 1, tzinfo=timezone.utc)
    cur = Db(source("REPL-000001"), exclusions=[
        {"doi_o": "10.9999/the-preprint", "doi_r": REPORT, "reason": "own preprint", "added_by": "ana",
         "flora_id": "REPL-000001", "export_id": "FLORA-000001", "added_at": at}])
    assert ids(cur) == ["REPL-000001"]
    [entry] = flora_exclusions.list_exclusions(cur)["exclusions"]
    assert (entry["matches_now"], entry["back_in_flora"]) == (False, ["REPL-000001"])
    plan = flora_exclusions.plan(cur, "REPL-000001", "pair")
    assert plan["refusal"]["code"] == "stale_exclusion"
    assert "by ana on 2026-12-01" in plan["refusal"]["message"]
    refused = refusal(lambda: flora_exclusions.exclude(
        cur, "REPL-000001", "pair", "Again", ["REPL-000001"], ADMIN))
    assert (refused.status, refused.detail["code"]) == (409, "stale_exclusion")
    assert len(cur.exclusions) == 1 and cur.log == []


def test_the_list_names_every_record_a_whole_paper_exclusion_takes(monkeypatch):
    cur = Db(source("REPL-000001"), source("REPL-000002", doi_o=OTHER_ORIGINAL))
    flora_exclusions.exclude(cur, "REPL-000002", "paper", "A commentary",
                             ["REPL-000001", "REPL-000002"], ADMIN)

    def answer(sql, params, real=cur._answer):
        if "FROM flora_records" in sql:          # the registry keeps both, retired
            return [{"flora_id": f"REPL-00000{n}", "export_id": f"FLORA-00000{n}", "retired_at": None,
                     "primary_id": f"id-REPL-00000{n}"} for n in (1, 2)]
        return real(sql, params)
    cur._answer = answer
    [entry] = flora_exclusions.list_exclusions(cur)["exclusions"]
    assert [r["flora_id"] for r in entry["records"]] == ["REPL-000002", "REPL-000001"]
    assert (entry["matches_now"], entry["back_in_flora"]) == (True, [])


def test_a_record_that_only_lost_a_merged_row_is_not_listed_as_taken_out():
    """The registry is asked only for records built on a matched row as their own: a
    record that merely held one merged in stays in FLoRA and is not this exclusion's."""
    cur = Db(source("REPL-000001"))
    flora_exclusions.exclude(cur, "REPL-000001", "pair", "Wrong pair", ["REPL-000001"], ADMIN)
    asked = []

    def answer(sql, params, real=cur._answer):
        if "FROM flora_records" in sql:
            asked.append(sql)
            # A stale answer naming another record's own row: not one of the matched rows.
            return [{"flora_id": "REPL-000009", "export_id": "FLORA-000009", "retired_at": None,
                     "primary_id": "id-REPL-000009"}]
        return real(sql, params)
    cur._answer = answer
    [entry] = flora_exclusions.list_exclusions(cur)["exclusions"]
    assert [r["flora_id"] for r in entry["records"]] == ["REPL-000001"]
    assert entry["back_in_flora"] == [] and entry["matches_now"] is True
    assert "merged_source_record_ids" not in asked[0] and "WHERE primary_source_record_id" in asked[0]


def test_the_save_is_refused_if_what_it_matches_on_changed_since_the_preview():
    cur = Db(source("REPL-000001"))
    shown = [{"doi_o": "10.9999/something-else", "doi_r": REPORT, "url_r": None}]
    refused = refusal(lambda: flora_exclusions.exclude(
        cur, "REPL-000001", "pair", "Wrong pair", ["REPL-000001"], ADMIN, expected_matches=shown))
    assert refused.detail["code"] == "plan_changed" and cur.exclusions == []
    # The same identifiers, written as the preview gave them, go through.
    plan = flora_exclusions.plan(cur, "REPL-000001", "pair")
    flora_exclusions.exclude(cur, "REPL-000001", "pair", "Wrong pair", ["REPL-000001"], ADMIN,
                             expected_matches=plan["matches_on"])
    assert ids(cur) == []


def test_a_record_the_preview_said_would_leave_but_stays_is_refused(monkeypatch):
    cur = Db(source("REPL-000001"), source("REPL-000002", doi_o=OTHER_ORIGINAL))
    real = flora_service.dataset
    calls = []

    def keeping_the_other(cur):
        calls.append(1)
        if len(calls) == 1:
            return real(cur)
        kept = real(cur.__class__(*cur.rows))                 # without the new exclusion
        return kept[kept["flora_id"] == "REPL-000001"]
    monkeypatch.setattr(flora_service, "dataset", keeping_the_other)
    refused = refusal(lambda: flora_exclusions.exclude(
        cur, "REPL-000002", "paper", "A commentary", ["REPL-000001", "REPL-000002"], ADMIN))
    assert refused.detail["code"] == "not_removed" and "REPL-000001" in refused.detail["message"]


def test_the_save_locks_before_it_reads():
    cur = Db(source("REPL-000001"))
    flora_exclusions.exclude(cur, "REPL-000001", "pair", "Wrong pair", ["REPL-000001"], ADMIN)
    lock = next(i for i, sql in enumerate(cur.sql) if "pg_advisory_xact_lock" in sql)
    assert "hashtext('transform_exclusions')" in cur.sql[lock]
    assert lock < next(i for i, sql in enumerate(cur.sql) if "transform_exclusions WHERE flora_id" in sql)


def test_a_save_whose_rebuild_keeps_the_record_is_refused(monkeypatch):
    """The checks run on the rebuild: here it pretends the rows did not match."""
    cur = Db(source("REPL-000001"))
    real = flora_service.dataset
    frames = []

    def stale(cur):
        frame = real(cur.__class__(*cur.rows)) if frames else real(cur)
        frames.append(frame)
        return frame
    monkeypatch.setattr(flora_service, "dataset", stale)
    refused = refusal(lambda: flora_exclusions.exclude(
        cur, "REPL-000001", "pair", "Wrong pair", ["REPL-000001"], ADMIN))
    assert (refused.status, refused.detail["code"]) == (409, "not_removed")
    assert len(frames) == 2                            # one read, one rebuild


def test_a_record_lost_beyond_the_preview_is_refused(monkeypatch):
    cur = Db(source("REPL-000001"), source("REPL-000002", doi_r="10.9999/report.2"))
    real = flora_service.dataset
    calls = []

    def dataset_losing_another(cur):
        frame = real(cur)
        calls.append(1)
        return frame if len(calls) == 1 else frame[frame["flora_id"] != "REPL-000002"]
    monkeypatch.setattr(flora_service, "dataset", dataset_losing_another)
    refused = refusal(lambda: flora_exclusions.exclude(
        cur, "REPL-000001", "pair", "Wrong pair", ["REPL-000001"], ADMIN))
    assert (refused.detail["code"], refused.detail["removes"]) == ("unexpected_effect", ["REPL-000002"])


def test_the_preview_names_corrections_and_a_running_pipeline():
    cur = Db(source("REPL-000001"), job="job-1")
    plan = flora_exclusions.plan(cur, "REPL-000001", "pair")
    assert any("pipeline run is queued or running" in w for w in plan["warnings"])
    assert plan["corrections"] == 0


# ── the list and restore ──────────────────────────────────────────────────────

def test_the_list_holds_app_rows_one_entry_per_exclusion(monkeypatch):
    at = datetime(2026, 12, 6, tzinfo=timezone.utc)
    cur = Db(source("REPL-001032", doi_o=NBER), source("REPL-001530", doi_o=ARTICLE),
             source("REPL-000430", doi_o="10.31235/osf.io/3ye4b", doi_r="10.9999/own"),
             metadata=GOOLSBEE, exclusions=[
                 {"doi_o": NBER, "doi_r": REPORT, "reason": "r", "added_by": "luke",
                  "flora_id": "REPL-001032", "export_id": "FLORA-001032", "added_at": at},
                 {"doi_o": ARTICLE, "doi_r": REPORT, "reason": "r", "added_by": "luke",
                  "flora_id": "REPL-001032", "export_id": "FLORA-001032", "added_at": at},
                 # The script's row: no IDs, found through the registry.
                 {"doi_o": "10.31235/osf.io/3ye4b", "doi_r": "10.9999/own", "reason": "own preprint",
                  "added_by": "Hamid", "added_at": at},
                 {"doi_r": "10.9999/sheet", "reason": "sheet row", "added_at": at},
                 {"doi_r": "10.9999/cos", "doi_o": "10.9999/x", "reason": "cos",
                  "added_by": "notebook-cos", "added_at": at}])

    def answer(sql, params, real=cur._answer):
        if "FROM transform_exclusions WHERE (added_by IS NULL OR NOT" in sql:
            return [dict(e) for e in cur.exclusions if e["added_by"] not in params[0]]
        if "FROM flora_records" in sql:
            return [{"flora_id": "REPL-000482", "export_id": "FLORA-000430",
                     "retired_at": at, "primary_id": "id-REPL-000430"}]
        return real(sql, params)
    cur._answer = answer
    listed = flora_exclusions.list_exclusions(cur)
    assert listed["count"] == 2 == flora_exclusions.count(cur)
    by_records = {tuple(r["flora_id"] for r in e["records"]): e for e in listed["exclusions"]}
    assert set(by_records) == {("REPL-001032",), ("REPL-000482",)}
    pair = by_records[("REPL-001032",)]
    assert (pair["scope"], len(pair["identifiers"]), pair["by_script"]) == ("pair", 2, False)
    script = by_records[("REPL-000482",)]
    assert (script["added_by"], script["by_script"], script["records"][0]["export_id"]) == \
        ("Hamid", True, "FLORA-000430")


def test_restore_deletes_the_whole_exclusion_and_says_what_is_back():
    cur = Db(source("REPL-001032", doi_o=NBER), source("REPL-001530", doi_o=ARTICLE),
             metadata=GOOLSBEE)
    flora_exclusions.exclude(cur, "REPL-001032", "pair", "Wrong pair", ["REPL-001032"], ADMIN)
    assert ids(cur) == []
    deleted = []

    def answer(sql, params, real=cur._answer):
        if "FROM transform_exclusions WHERE exclusion_id = %s" in sql:
            return [dict(e) for e in cur.exclusions if e["exclusion_id"] == params[0]]
        if "FROM transform_exclusions WHERE flora_id = %s AND added_at = %s" in sql:
            return [dict(e) for e in cur.exclusions
                    if (e["flora_id"], e["added_at"]) == params[:2] and e["added_by"] not in params[2]]
        if sql.startswith("DELETE FROM transform_exclusions"):
            deleted.extend(params[0])
            cur.exclusions = [e for e in cur.exclusions if e["exclusion_id"] not in params[0]]
            return []
        return real(sql, params)
    cur._answer = answer
    done = flora_exclusions.restore(cur, cur.exclusions[1]["exclusion_id"], " checked again ", ANA)
    assert len(deleted) == 2 and cur.exclusions == []
    assert (done["back"], done["still_excluded_by"], done["note"]) == (["REPL-001032"], [], "checked again")
    assert done["head"] == "Restored REPL-001032." and "back in the FLoRA tab now" in done["effect"]
    detail = flora_exclusions.restore_audit_detail(done)
    assert detail["back"] == ["REPL-001032"] and detail["exclusions"][0]["added_at"].startswith("2026-12-07")

    # The rows are gone, but the log still says who excluded it, and who restored it.
    restored = cur.log[-1]
    assert (restored["action"], restored["done_by"], restored["note"], restored["records"]) ==         ("restored", "ana", "checked again", ["REPL-001032"])
    assert (restored["flora_id"], restored["reason"], restored["scope"]) == ("REPL-001032", "Wrong pair", "pair")
    rows = json.loads(restored["exclusions"])
    assert {(r["doi_o"], r["added_by"]) for r in rows} == {(NBER, "luke"), (ARTICLE, "luke")}
    assert all(r["added_at"].startswith("2026-12-07") for r in rows)
    newest, oldest = flora_exclusions.history(cur)
    assert (newest["action"], newest["done_by"], newest["excluded_by"]) == ("restored", "ana", "luke")
    assert newest["excluded_at"].startswith("2026-12-07")
    assert (oldest["action"], oldest["done_by"], oldest["excluded_by"]) == ("excluded", "luke", None)


def test_an_exclusion_is_logged_with_who_why_and_what_left():
    cur = Db(source("REPL-001032", doi_o=NBER), source("REPL-001530", doi_o=ARTICLE),
             metadata=GOOLSBEE)
    done = flora_exclusions.exclude(cur, "REPL-001032", "pair", " Wrong pair ", ["REPL-001032"], ADMIN)
    (logged,) = cur.log
    assert (logged["action"], logged["done_by"], logged["reason"], logged["scope"]) ==         ("excluded", "luke", "Wrong pair", "pair")
    assert (logged["flora_id"], logged["export_id"], logged["records"]) ==         ("REPL-001032", "FLORA-001032", ["REPL-001032"])
    rows = json.loads(logged["exclusions"])
    assert sorted((r["doi_o"], r["doi_r"]) for r in rows) == sorted((e["doi_o"], e["doi_r"])
                                                                  for e in done["exclusions"])
    assert {r["exclusion_id"] for r in rows} == {e["exclusion_id"] for e in done["exclusions"]}
    # The list carries the history.
    assert flora_exclusions.list_exclusions(cur)["history"][0]["done_by"] == "luke"


def test_a_refused_exclusion_logs_nothing():
    cur = Db(source("REPL-000001"))
    refusal(lambda: flora_exclusions.exclude(cur, "REPL-000001", "pair", "ab", ["REPL-000001"], ADMIN))
    refusal(lambda: flora_exclusions.exclude(cur, "REPL-000001", "pair", "Wrong pair", ["REPL-000002"],
                                             ADMIN))
    assert cur.log == []


def test_a_restore_needs_a_handle_to_log():
    cur = Db(source("REPL-000001"))
    flora_exclusions.exclude(cur, "REPL-000001", "pair", "Wrong pair", ["REPL-000001"], ADMIN)
    refused = refusal(lambda: flora_exclusions.restore(cur, cur.exclusions[0]["exclusion_id"], "",
                                                       {"id": 9, "handle": " "}))
    assert (refused.status, refused.detail["code"]) == (422, "no_handle")
    assert len(cur.exclusions) == 1 and [row["action"] for row in cur.log] == ["excluded"]


def test_restore_says_what_still_excludes_the_record():
    cur = Db(source("REPL-000001"))
    flora_exclusions.exclude(cur, "REPL-000001", "pair", "Wrong pair", ["REPL-000001"], ADMIN)
    cur.exclusions.append({"exclusion_id": str(uuid.uuid4()), "doi_o": None, "doi_r": REPORT,
                           "url_r": None, "reason": "a commentary", "added_by": "sheet",
                           "flora_id": None, "export_id": None})
    mine = cur.exclusions[0]

    def answer(sql, params, real=cur._answer):
        if "FROM transform_exclusions WHERE exclusion_id = %s" in sql:
            return [dict(e) for e in cur.exclusions if e["exclusion_id"] == params[0]]
        if "FROM transform_exclusions WHERE flora_id = %s AND added_at = %s" in sql:
            return [dict(mine)]
        if sql.startswith("DELETE FROM transform_exclusions"):
            cur.exclusions = [e for e in cur.exclusions if e["exclusion_id"] not in params[0]]
            return []
        return real(sql, params)
    cur._answer = answer
    done = flora_exclusions.restore(cur, mine["exclusion_id"], "", ADMIN)
    assert done["back"] == [] and done["still_excluded_by"][0]["added_by"] == "sheet"
    assert done["head"] == ("Removed the exclusion, but REPL-000001 stays out of FLoRA: "
                            "the Exclusions sheet excludes it too (a commentary).")
    # A sheet row is the sheet's to remove.
    sheet = cur.exclusions[0]
    refused = refusal(lambda: flora_exclusions.restore(cur, sheet["exclusion_id"], "", ADMIN))
    assert (refused.status, refused.detail["code"]) == (409, "not_app")


def test_the_events_are_known_and_bounded():
    assert {security_events.FLORA_EXCLUDED, security_events.FLORA_EXCLUSION_RESTORED} <= \
        security_events.ACTIONS
    detail = flora_exclusions.audit_detail({
        "scope": "paper", "reason": "x" * 500, "removed": [f"REPL-{n:06d}" for n in range(300)],
        "exclusions": [{"doi_o": None, "doi_r": "10.1/" + "r" * 40, "url_r": None}] * 40})
    assert detail["removed_count"] == 300 and len(detail["removed"]) == flora_exclusions.NAMED_MAX
    assert len(security_events._detail_json(detail)) < security_events.MAX_DETAIL_CHARS


def test_sheet_edits_say_who_excluded_a_row():
    import sheet_drift_service
    row = {"doi_o": ORIGINAL, "doi_r": REPORT, "url_r": None}
    text = lambda added_by: sheet_drift_service._not_in_flora(
        row, [], [{"doi_o": None, "doi_r": REPORT, "url_r": None, "reason": "why",
                   "added_by": added_by}], {})["text"]
    assert text("sheet") == "Excluded by the Exclusions sheet: why"
    assert text("notebook-cos") == "Excluded by the R notebook's list: why"
    assert text("luke") == "Excluded by luke (FLoRA tab, Excluded): why"
    assert text(None) == "Excluded (FLoRA tab, Excluded): why"


# ── routes ────────────────────────────────────────────────────────────────────

ROUTES = ("_exclusion_call", "FloraExclusion", "FloraExclusionRestore", "admin_flora_exclusions",
          "admin_flora_exclusion_restore", "admin_flora_exclude_preview", "admin_flora_exclude")
EXCLUSION_ID = "5d1c2d4e-0000-4000-8000-000000000001"


@pytest.fixture
def api():
    app = FastAPI()
    done = {"flora_id": "REPL-000001", "export_id": "FLORA-000001", "scope": "pair",
            "reason": "Wrong pair", "removed": ["REPL-000001"], "head": "Excluded REPL-000001.",
            "exclusions": [{"exclusion_id": EXCLUSION_ID, "doi_o": ORIGINAL, "doi_r": REPORT,
                            "url_r": None}], "effect": "…"}
    restored = {"flora_id": "REPL-000001", "export_id": "FLORA-000001", "back": ["REPL-000001"],
                "still_excluded_by": [], "note": None, "head": "Restored REPL-000001.",
                "restored": [{"doi_o": ORIGINAL, "doi_r": REPORT, "url_r": None, "reason": "r",
                              "added_by": "luke", "added_at": datetime(2026, 12, 7)}]}
    service = SimpleNamespace(
        ExclusionRefused=flora_exclusions.ExclusionRefused,
        list_exclusions=Mock(return_value={"exclusions": [], "count": 0}),
        plan=Mock(return_value={"removes": [], "refusal": None}),
        exclude=Mock(return_value=done), restore=Mock(return_value=restored),
        audit_detail=flora_exclusions.audit_detail,
        restore_audit_detail=flora_exclusions.restore_audit_detail)

    def current_admin():
        raise HTTPException(401, "Admin sign-in required")

    @contextmanager
    def db():
        yield "isolated-cursor"

    source_path = ROOT / "app.py"
    tree = ast.parse(source_path.read_text(encoding="utf-8"))
    nodes = [node for node in tree.body
             if isinstance(node, (ast.FunctionDef, ast.ClassDef)) and node.name in ROUTES]
    assert {node.name for node in nodes} == set(ROUTES)
    audit = Mock()
    namespace = {"app": app, "Depends": Depends, "HTTPException": HTTPException,
                 "BaseModel": BaseModel, "Field": Field, "Request": Request, "Literal": Literal,
                 "UUID": UUID, "current_admin": current_admin, "db": db,
                 "flora_exclusions": service, "security_events": security_events, "_audit": audit}
    exec(compile(ast.Module(body=nodes, type_ignores=[]), str(source_path), "exec"), namespace)
    app.dependency_overrides[current_admin] = lambda: dict(ADMIN)
    return SimpleNamespace(app=app, client=TestClient(app), service=service, audit=audit)


def test_every_route_needs_an_admin(api):
    api.app.dependency_overrides.clear()
    calls = [("get", "/api/admin/flora/exclusions", None),
             ("get", "/api/admin/flora/REPL-000001/exclude-preview?scope=pair", None),
             ("post", "/api/admin/flora/REPL-000001/exclude", {"scope": "pair", "reason": "Wrong"}),
             ("post", f"/api/admin/flora/exclusions/{EXCLUSION_ID}/restore", {"note": ""})]
    for method, url, body in calls:
        response = getattr(api.client, method)(url, **({"json": body} if body else {}))
        assert response.status_code == 401, url
    api.service.exclude.assert_not_called()
    api.service.restore.assert_not_called()


def test_the_preview_takes_a_scope(api):
    assert api.client.get("/api/admin/flora/REPL-000001/exclude-preview").status_code == 200
    api.service.plan.assert_called_once_with("isolated-cursor", "REPL-000001", "pair")
    assert api.client.get("/api/admin/flora/REPL-000001/exclude-preview?scope=paper").status_code == 200
    assert api.service.plan.call_args.args[-1] == "paper"
    assert api.client.get("/api/admin/flora/REPL-000001/exclude-preview?scope=article").status_code == 422
    api.service.plan.side_effect = flora_exclusions.ExclusionRefused(404, "not_found", "Not here.")
    response = api.client.get("/api/admin/flora/REPL-999999/exclude-preview")
    assert (response.status_code, response.json()["detail"]["code"]) == (404, "not_found")


def test_an_exclusion_passes_the_admin_and_is_audited(api):
    response = api.client.post("/api/admin/flora/REPL-000001/exclude",
                               json={"scope": "paper", "reason": "Not a replication",
                                     "expected_removals": ["REPL-000001"]})
    assert response.status_code == 201 and response.json()["head"] == "Excluded REPL-000001."
    api.service.exclude.assert_called_once_with(
        "isolated-cursor", "REPL-000001", "paper", "Not a replication", ["REPL-000001"], ADMIN,
        expected_matches=None)
    args, kwargs = api.audit.call_args
    assert args[1] == security_events.FLORA_EXCLUDED
    assert (kwargs["target_kind"], kwargs["target_id"]) == ("flora_record", "FLORA-000001")
    assert kwargs["detail"]["removed"] == ["REPL-000001"] and kwargs["detail"]["scope"] == "pair"


def test_a_refusal_keeps_its_code_and_is_not_audited(api):
    api.service.exclude.side_effect = flora_exclusions.ExclusionRefused(
        409, "other_sources", "Not from the entry sheets.")
    response = api.client.post("/api/admin/flora/VAL-000001/exclude",
                               json={"scope": "pair", "reason": "Wrong"})
    assert response.status_code == 409
    assert response.json()["detail"] == {"code": "other_sources", "message": "Not from the entry sheets."}
    assert api.client.post("/api/admin/flora/REPL-000001/exclude",
                           json={"scope": "article", "reason": "Wrong"}).status_code == 422
    api.audit.assert_not_called()


def test_a_restore_takes_an_exclusion_id_and_is_audited(api):
    assert api.client.post("/api/admin/flora/exclusions/not-a-uuid/restore",
                           json={"note": ""}).status_code == 422
    response = api.client.post(f"/api/admin/flora/exclusions/{EXCLUSION_ID}/restore",
                               json={"note": "checked"})
    assert response.status_code == 200
    api.service.restore.assert_called_once_with("isolated-cursor", EXCLUSION_ID, "checked", ADMIN)
    args, kwargs = api.audit.call_args
    assert args[1] == security_events.FLORA_EXCLUSION_RESTORED
    assert kwargs["target_id"] == "FLORA-000001" and kwargs["detail"]["back"] == ["REPL-000001"]
    api.service.restore.side_effect = flora_exclusions.ExclusionRefused(409, "not_app", "The sheet's.")
    assert api.client.post(f"/api/admin/flora/exclusions/{EXCLUSION_ID}/restore",
                           json={}).status_code == 409
    assert api.audit.call_count == 1


def test_the_list_route_is_declared_before_the_record_route():
    """/flora/{flora_id} would otherwise answer /flora/exclusions."""
    source_text = (ROOT / "app.py").read_text(encoding="utf-8")
    assert source_text.index('@app.get("/api/admin/flora/exclusions")') < \
        source_text.index('@app.get("/api/admin/flora/{flora_id}")')


# ── the page ──────────────────────────────────────────────────────────────────

def test_every_exclusion_element_the_script_uses_is_on_the_page():
    script = (ROOT / "docs" / "app.js").read_text(encoding="utf-8")
    page = (ROOT / "docs" / "index.html").read_text(encoding="utf-8")
    used = set(re.findall(r'\$\("#(flora-exclusions[\w-]*)"\)', script))
    assert used, "the exclusions script no longer looks up its elements"
    assert {i for i in used if f'id="{i}"' not in page} == set()
