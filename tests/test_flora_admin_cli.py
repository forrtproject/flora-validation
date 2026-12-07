"""scripts/flora_admin.py: an admin's own sign-in, the FLoRA tab's API, dry runs by default.

Runs the script against a stand-in website on localhost that answers the few routes it
calls, checks the session cookie, and records every request, so a test can say exactly
what was sent: nothing that writes without --apply, the password only to the sign-in.
"""
import json
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from scripts import flora_admin

ROOT = Path(__file__).resolve().parents[1]
PASSWORD = "s3cret-pass-word"
EXCLUSION_ID = "6d1c2d4e-0000-4000-8000-000000000001"

RECORD = {
    "flora_id": "REPL-000482", "export_id": "FLORA-000430", "type": "replication",
    "source": "replications", "source_display_id": "REPL-000482",
    "doi_o": "10.31235/osf.io/3ye4b", "doi_r": "10.1177/20531680231188262",
    "merged_sources": [], "check_findings": [],
    "editing": {
        "version": 3,
        "fields": [
            {"field": "doi_o", "value": "10.31235/osf.io/3ye4b", "choices": None},
            {"field": "outcome", "value": "failed", "choices": ["successful", "failed", "mixed"]},
            {"field": "year_r", "value": "2023", "choices": None,
             "edit": {"derived": "2022", "edited_by": "luke", "change_id": 3}},
        ],
        "history": [{"change_id": 3, "changed_at": "2026-12-01", "admin_handle": "luke",
                     "changes": {"year_r": ["2022", "2023"]}, "note": "journal year"}],
        "type_change": {"type": "reproduction", "drops": ["outcome"],
                        "fields": [{"field": "outcome_computation", "required": True,
                                    "choices": ["successful", "failed"]}]},
    },
}
PREVIEW = {"scope": "pair", "refusal": None, "warnings": ["1 correction stays in its log"],
           "matches_on": [{"doi_o": "10.31235/osf.io/3ye4b", "doi_r": "10.1177/20531680231188262",
                           "url_r": None}],
           "removes": [{"label": "REPL-000482", "flora_id": "REPL-000482", "export_id": "FLORA-000430"}],
           "effect": "It leaves the FLoRA tab at once."}
EXCLUSIONS = {"exclusions": [{"exclusion_id": EXCLUSION_ID, "scope": "pair", "added_by": "Hamid",
                              "added_at": "2026-12-06T23:00:00Z", "reason": "its own preprint",
                              "identifiers": PREVIEW["matches_on"],
                              "records": [{"flora_id": "REPL-000482", "export_id": "FLORA-000430"}]}],
              "count": 1,
              "history": [{"action": "restored", "done_by": "ana", "done_at": "2026-12-08T10:00:00Z",
                           "records": ["REPL-000300"], "note": "checked", "excluded_by": "luke"}]}


class Site:
    """The stand-in website: its answers, what it was sent, and who is signed in."""

    def __init__(self):
        self.requests = []
        self.answers = {}
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), self._handler())
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"

    def _handler(self):
        site = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def _reply(self, status, body, cookie=None):
                data = json.dumps(body).encode()
                self.send_response(status)
                if 300 <= status < 400:
                    self.send_header("Location", "http://127.0.0.1:9/elsewhere")
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                if cookie:
                    self.send_header("Set-Cookie", cookie)
                self.end_headers()
                self.wfile.write(data)

            def _serve(self, method):
                length = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(length)) if length else None
                path = self.path.split("?")[0]
                site.requests.append({"method": method, "path": path, "query": self.path,
                                      "body": body, "cookie": self.headers.get("Cookie"),
                                      "agent": self.headers.get("User-Agent")})
                if path == "/api/admin/login":
                    if body == {"handle": "lukas", "password": PASSWORD, "remember": False}:
                        return self._reply(200, {"handle": "lukas", "trusted": True},
                                           cookie="flora_session=tok; Path=/; HttpOnly")
                    return self._reply(401, {"detail": "Invalid handle or password"})
                if self.headers.get("Cookie") != "flora_session=tok":
                    return self._reply(401, {"detail": "Unauthorized"})
                status, answer, *delay = site.answers.get((method, path), (404, {"detail": "Not Found"}))
                if delay:
                    time.sleep(delay[0])        # longer than the client waits
                try:
                    return self._reply(status, answer)
                except OSError:
                    return None                 # the client gave up

            def do_GET(self):
                self._serve("GET")

            def do_POST(self):
                self._serve("POST")

            def do_PATCH(self):
                self._serve("PATCH")

        return Handler

    def writes(self):
        return [(r["method"], r["path"]) for r in self.requests
                if r["method"] != "GET" and r["path"] not in ("/api/admin/login", "/api/logout")]


@pytest.fixture
def site():
    stand_in = Site()
    stand_in.answers.update({
        ("POST", "/api/logout"): (200, {"signed_out": True}),
        ("GET", "/api/me"): (200, {"kind": "admin", "admin": {"handle": "lukas", "trusted": True}}),
        ("GET", "/api/admin/flora"): (200, {"records": [RECORD], "total": 1}),
        ("GET", "/api/admin/flora/REPL-000482"): (200, RECORD),
        ("GET", "/api/admin/flora/REPL-000482/exclude-preview"): (200, PREVIEW),
        ("GET", "/api/admin/flora/exclusions"): (200, EXCLUSIONS),
    })
    yield stand_in
    stand_in.server.shutdown()


@pytest.fixture(autouse=True)
def daytime(monkeypatch):
    """Outside the nightly window unless a test says otherwise."""
    monkeypatch.setattr(flora_admin, "_now", lambda: datetime(2026, 12, 7, 12, tzinfo=timezone.utc))
    for name in ("FLORA_ADMIN_HANDLE", "FLORA_ADMIN_PASSWORD", "FLORA_ADMIN_URL"):
        monkeypatch.delenv(name, raising=False)


@pytest.fixture
def env(tmp_path, site):
    path = tmp_path / ".env"
    path.write_text(f"# Lukas\nFLORA_ADMIN_HANDLE=lukas\nexport FLORA_ADMIN_PASSWORD=\"{PASSWORD}\"\n"
                    f"FLORA_ADMIN_URL={site.url}/  # local\n", encoding="utf-8")
    return str(path)


def run(env, *args):
    return flora_admin.main(["--env", env, *args])


# ── sign-in and settings ──────────────────────────────────────────────────────

def test_it_signs_in_as_the_person_and_signs_out(site, env, capsys):
    assert run(env, "whoami") == 0
    out = capsys.readouterr().out
    assert "as lukas (trusted admin)" in out
    assert PASSWORD not in out and "tok" not in out
    paths = [r["path"] for r in site.requests]
    assert paths == ["/api/admin/login", "/api/me", "/api/logout"]
    assert all(r["agent"] == flora_admin.USER_AGENT for r in site.requests)
    # The password goes to the sign-in only.
    assert all(PASSWORD not in json.dumps(r["body"]) for r in site.requests[1:])


def test_a_wrong_password_says_which_settings_to_check(site, tmp_path, capsys):
    path = tmp_path / ".env"
    path.write_text(f"FLORA_ADMIN_HANDLE=lukas\nFLORA_ADMIN_PASSWORD=wrong\nFLORA_ADMIN_URL={site.url}\n")
    assert run(str(path), "whoami") == 1
    out = capsys.readouterr().out
    assert "FLORA_ADMIN_HANDLE and FLORA_ADMIN_PASSWORD" in out and "wrong" not in out
    assert [r["path"] for r in site.requests] == ["/api/admin/login"]


def test_missing_settings_and_plain_http_are_refused(tmp_path, capsys):
    path = tmp_path / ".env"
    path.write_text("FLORA_ADMIN_HANDLE=lukas\n")
    assert run(str(path), "whoami") == 1
    assert "Set FLORA_ADMIN_PASSWORD" in capsys.readouterr().out
    path.write_text("FLORA_ADMIN_HANDLE=lukas\nFLORA_ADMIN_PASSWORD=x\n"
                    "FLORA_ADMIN_URL=http://validation.forrt.org\n")
    assert run(str(path), "whoami") == 1
    assert "must start with https://" in capsys.readouterr().out


def test_the_environment_wins_over_the_file(tmp_path, monkeypatch):
    path = tmp_path / ".env"
    path.write_text("FLORA_ADMIN_HANDLE=lukas\nFLORA_ADMIN_PASSWORD='from file'\n")
    monkeypatch.setenv("FLORA_ADMIN_HANDLE", "ana")
    found = flora_admin.settings(str(path))
    assert (found["handle"], found["password"], found["url"]) == ("ana", "from file", flora_admin.DEFAULT_URL)


# ── reading ───────────────────────────────────────────────────────────────────

def test_show_and_find_read_only(site, env, capsys):
    assert run(env, "show", "REPL-000482") == 0
    out = capsys.readouterr().out
    assert "REPL-000482 (CSV FLORA-000430): replication" in out
    assert "corrected by luke; the build gives 2022" in out and "version 3" in out
    assert run(env, "find", "3ye4b") == 0
    assert "1 record(s) match '3ye4b'" in capsys.readouterr().out
    assert site.writes() == []


def test_exclusions_list_with_history(site, env, capsys):
    assert run(env, "exclusions", "--history") == 0
    out = capsys.readouterr().out
    assert EXCLUSION_ID in out and "by Hamid" in out and "its own preprint" in out
    assert "restored by ana (excluded by luke)" in out


# ── changes ───────────────────────────────────────────────────────────────────

def dry_plan(env, capsys, *args):
    """Run a dry run; the plan code it prints."""
    assert run(env, *args) == 0
    return plan_of(capsys.readouterr().out)


def test_an_edit_is_a_dry_run_until_apply(site, env, capsys):
    edit = ["edit", "REPL-000482", "--set", "outcome=mixed", "--revert", "year_r",
            "--note", "p. 4 of the report"]
    assert run(env, *edit) == 0
    out = capsys.readouterr().out
    assert "outcome: failed  ->  mixed" in out and "year_r: 2023  ->  2022" in out
    assert "Nothing was changed" in out and "with --apply --plan " in out
    assert site.writes() == []

    site.answers[("PATCH", "/api/admin/flora/REPL-000482")] = (200, {"change_id": 4, "published": True})
    assert run(env, *edit, "--apply", "--plan", plan_of(out)) == 0
    assert "Saved as change #4 under your handle" in capsys.readouterr().out
    [patch] = [r for r in site.requests if r["method"] == "PATCH"]
    assert patch["body"] == {"fields": {"outcome": "mixed"}, "revert": ["year_r"], "version": 3,
                             "notes": {"outcome": "p. 4 of the report", "year_r": "p. 4 of the report"}}


@pytest.mark.parametrize("args, message", [
    (["--set", "outcome=mixed"], "Give --note"),
    (["--set", "colour=red", "--note", "why not"], "Not editable on a replication: colour"),
    (["--set", "outcome=great", "--note", "why not"], "outcome takes one of"),
    (["--revert", "doi_o", "--note", "why not"], "doi_o has no correction to revert"),
    (["--set", "outcome", "--note", "why not"], "--set takes FIELD=VALUE"),
])
def test_an_edit_that_cannot_be_made_sends_nothing(site, env, capsys, args, message):
    assert run(env, "edit", "REPL-000482", *args, "--apply", "--plan", "0123456789ab") == 1
    assert message in capsys.readouterr().out
    assert site.writes() == []


def test_a_change_type_needs_the_new_types_required_fields(site, env, capsys):
    assert run(env, "change-type", "REPL-000482", "--to", "reproduction", "--note", "a reanalysis") == 1
    assert "Give the new type's outcome_computation" in capsys.readouterr().out
    change = ["change-type", "REPL-000482", "--to", "reproduction", "--set",
              "outcome_computation=failed", "--note", "a reanalysis"]
    code = dry_plan(env, capsys, *change)
    site.answers[("POST", "/api/admin/flora/REPL-000482/type")] = (200, {"change_id": 4})
    assert run(env, *change, "--apply", "--plan", code) == 0
    out = capsys.readouterr().out
    assert "corrections it drops: outcome" in out and "change #4" in out
    [post] = [r for r in site.requests if r["method"] == "POST" and r["path"].endswith("/type")]
    assert post["body"] == {"type": "reproduction", "fields": {"outcome_computation": "failed"},
                            "version": 3, "notes": {"type": "a reanalysis",
                                                    "outcome_computation": "a reanalysis"}}


def test_a_type_change_shows_every_field_it_sends(site, env, capsys):
    """A field the new type keeps, corrected at the same time, is shown as it is and
    as it would be; one neither type has is refused."""
    change = ["change-type", "REPL-000482", "--to", "reproduction", "--set", "outcome_computation=failed",
              "--set", "doi_o=10.9999/the-article", "--note", "a reanalysis"]
    assert run(env, *change) == 0
    assert "doi_o: 10.31235/osf.io/3ye4b  ->  10.9999/the-article" in capsys.readouterr().out
    assert run(env, "change-type", "REPL-000482", "--to", "reproduction", "--set",
               "outcome_computation=failed", "--set", "colour=red", "--note", "a reanalysis") == 1
    assert "Not a field of this record or of a reproduction: colour" in capsys.readouterr().out
    assert site.writes() == []


def test_a_long_new_value_is_shown_in_full(site, env, capsys):
    quote = "We could not replicate the effect. " * 10 + "\nSecond paragraph of the quote."
    assert run(env, "edit", "REPL-000482", "--set", f"doi_o={quote}", "--note", "p. 4") == 0
    out = capsys.readouterr().out
    assert "We could not replicate the effect. " * 10 in out
    assert "\n        Second paragraph of the quote." in out


EXCLUDE = ["exclude", "REPL-000482", "--reason", "Its own preprint, see FLORA-000816"]


def test_an_exclusion_previews_then_sends_what_the_preview_showed(site, env, capsys):
    assert run(env, *EXCLUDE) == 0
    out = capsys.readouterr().out
    assert "leaves FLoRA: REPL-000482 (CSV FLORA-000430)" in out
    assert "10.31235/osf.io/3ye4b -> 10.1177/20531680231188262" in out and site.writes() == []

    site.answers[("POST", "/api/admin/flora/REPL-000482/exclude")] = (
        201, {"head": "Excluded REPL-000482.", "removed": ["REPL-000482"]})
    assert run(env, *EXCLUDE, "--apply", "--plan", plan_of(out)) == 0
    assert "Excluded REPL-000482. Saved under your handle" in capsys.readouterr().out
    [post] = [r for r in site.requests if r["path"].endswith("/exclude")]
    assert post["body"] == {"scope": "pair", "reason": "Its own preprint, see FLORA-000816",
                            "expected_removals": ["REPL-000482"],
                            "expected_matches": [{"doi_o": "10.31235/osf.io/3ye4b",
                                                  "doi_r": "10.1177/20531680231188262", "url_r": None}]}
    assert "scope=pair" in [r for r in site.requests if r["path"].endswith("preview")][0]["query"]


def test_a_refused_exclusion_sends_nothing(site, env, capsys):
    site.answers[("GET", "/api/admin/flora/REPL-000482/exclude-preview")] = (200, {
        **PREVIEW, "refusal": {"code": "other_sources", "message": "VAL-000002 is validated on "
                               "this website: send it back for review in Entries."}})
    assert run(env, *EXCLUDE, "--apply", "--plan", "0123456789ab") == 1
    assert "Not possible here: VAL-000002 is validated" in capsys.readouterr().out
    assert site.writes() == []


def test_a_server_refusal_is_reported_with_its_code(site, env, capsys):
    code = dry_plan(env, capsys, *EXCLUDE)
    site.answers[("POST", "/api/admin/flora/REPL-000482/exclude")] = (409, {"detail": {
        "code": "plan_changed", "message": "What this would take out of FLoRA has changed."}})
    assert run(env, *EXCLUDE, "--apply", "--plan", code) == 1
    assert "Refused by the website (409, plan_changed): What this would take" in capsys.readouterr().out


def test_restoring_an_exclusion(site, env, capsys):
    restore = ["restore-exclusion", EXCLUSION_ID, "--note", "the original is right"]
    assert run(env, *restore) == 0
    out = capsys.readouterr().out
    assert "excluded by Hamid on 2026-12-06" in out and site.writes() == []
    path = f"/api/admin/flora/exclusions/{EXCLUSION_ID}/restore"
    site.answers[("POST", path)] = (200, {"head": "Restored REPL-000482.", "effect": "Back now."})
    assert run(env, *restore, "--apply", "--plan", plan_of(out)) == 0
    assert "Restored REPL-000482. Back now." in capsys.readouterr().out
    assert site.writes() == [("POST", path)]
    assert run(env, "restore-exclusion", "00000000-0000-4000-8000-000000000000", "--note", "x y z",
               "--apply", "--plan", plan_of(out)) == 1


def test_a_restore_whose_exclusion_changed_since_the_dry_run_is_refused(site, env, capsys):
    """The exclusion ID is the same, but what it holds is not what the person saw."""
    restore = ["restore-exclusion", EXCLUSION_ID, "--note", "the original is right"]
    code = dry_plan(env, capsys, *restore)
    entry = {**EXCLUSIONS["exclusions"][0], "records": [{"flora_id": "REPL-000816", "export_id": "FLORA-000816"}]}
    site.answers[("GET", "/api/admin/flora/exclusions")] = (200, {**EXCLUSIONS, "exclusions": [entry]})
    assert run(env, *restore, "--apply", "--plan", code) == 1
    assert "The change is not what its dry run showed" in capsys.readouterr().out
    assert site.writes() == []


def test_withdrawing_a_record_added_by_hand_sends_its_version(site, env, capsys):
    site.answers[("GET", "/api/admin/flora/manual/MAN-000007")] = (200, {
        "display_id": "MAN-000007", "status": "active", "version": 2, "doi_o": "10.1/a", "doi_r": "10.1/b"})
    site.answers[("POST", "/api/admin/flora/manual/MAN-000007/withdraw")] = (200, {"head": "Withdrew MAN-000007."})
    withdraw = ["withdraw", "MAN-000007", "--reason", "not a replication"]
    assert run(env, *withdraw, "--apply", "--plan", dry_plan(env, capsys, *withdraw)) == 0
    assert "Withdrew MAN-000007. Saved under your handle." in capsys.readouterr().out
    [post] = [r for r in site.requests if r["path"].endswith("/withdraw")]
    assert post["body"] == {"version": 2, "reason": "not a replication"}


def test_no_change_while_the_nightly_job_runs(site, env, capsys, monkeypatch):
    monkeypatch.setattr(flora_admin, "_now", lambda: datetime(2026, 12, 7, 3, 10, tzinfo=timezone.utc))
    code = dry_plan(env, capsys, *EXCLUDE)                  # a dry run is fine meanwhile
    assert run(env, *EXCLUDE, "--apply", "--plan", code) == 1
    assert "Changes wait until 05:00 UTC" in capsys.readouterr().out
    assert site.writes() == []


def test_json_prints_the_answer(site, env, capsys):
    assert run(env, "--json", "show", "REPL-000482") == 0       # before the command
    assert json.loads(capsys.readouterr().out)["export_id"] == "FLORA-000430"


def test_a_note_longer_than_the_website_keeps_is_refused_before_the_dry_run(site, env, capsys):
    assert run(env, "exclude", "REPL-000482", "--reason", "x" * 501) == 1
    assert "the website keeps at most 500" in capsys.readouterr().out
    assert site.requests == []                         # refused before signing in


def test_json_with_apply_keeps_stdout_json_only(site, env, capsys):
    assert run(env, "--json", *EXCLUDE) == 0
    code = json.loads(capsys.readouterr().out)["plan"]
    site.answers[("POST", "/api/admin/flora/REPL-000482/exclude")] = (
        201, {"head": "Excluded REPL-000482.", "removed": ["REPL-000482"]})
    assert run(env, "--json", *EXCLUDE, "--apply", "--plan", code) == 0
    captured = capsys.readouterr()
    assert json.loads(captured.out)["removed"] == ["REPL-000482"]
    assert "leaves FLoRA" in captured.err


def test_no_answer_to_a_change_says_to_check_before_retrying(site, env, capsys, monkeypatch):
    code = dry_plan(env, capsys, *EXCLUDE)
    monkeypatch.setattr(flora_admin, "TIMEOUT", 0.5)
    site.answers[("POST", "/api/admin/flora/REPL-000482/exclude")] = (201, {}, 2)
    site.answers[("POST", "/api/logout")] = (200, {}, 2)      # signing out fails quietly too
    assert run(env, *EXCLUDE, "--apply", "--plan", code) == 1
    out = capsys.readouterr().out
    assert "may or may not have been made" in out and "Traceback" not in out


def test_an_unknown_hand_added_record_says_where_to_look(site, env, capsys):
    assert run(env, "withdraw", "MAN-999999", "--reason", "not a replication") == 1
    assert "No record added by hand is called MAN-999999" in capsys.readouterr().out
    assert site.writes() == []


def test_apply_makes_only_the_change_the_dry_run_showed(site, env, capsys):
    """--apply repeats the plan code the dry run printed; if anything it showed has
    changed since, it stops before sending anything."""
    edit = ["edit", "REPL-000482", "--set", "outcome=mixed", "--note", "p. 4 of the report"]
    code = dry_plan(env, capsys, *edit)
    assert run(env, *edit, "--apply") == 1
    assert "--apply needs --plan" in capsys.readouterr().out
    # Someone corrected the record meanwhile: a new version.
    site.answers[("GET", "/api/admin/flora/REPL-000482")] = (200, {
        **RECORD, "editing": {**RECORD["editing"], "version": 4}})
    assert run(env, *edit, "--apply", "--plan", code) == 1
    assert f"(plan {code}, now " in capsys.readouterr().out
    # The same version, but the value shown as "old" is not the one the person saw.
    fields = [{**f, "value": "successful"} if f["field"] == "outcome" else f
              for f in RECORD["editing"]["fields"]]
    site.answers[("GET", "/api/admin/flora/REPL-000482")] = (200, {
        **RECORD, "editing": {**RECORD["editing"], "fields": fields}})
    assert run(env, *edit, "--apply", "--plan", code) == 1
    assert "not what its dry run showed" in capsys.readouterr().out
    # The dry run showed one record leaving; the whole paper now takes two.
    exclude = ["exclude", "REPL-000482", "--scope", "paper", "--reason", "a commentary"]
    code = dry_plan(env, capsys, *exclude)
    site.answers[("GET", "/api/admin/flora/REPL-000482/exclude-preview")] = (200, {
        **PREVIEW, "removes": [*PREVIEW["removes"], {"label": "REPL-000816", "flora_id": "REPL-000816"}]})
    assert run(env, *exclude, "--apply", "--plan", code) == 1
    assert "not what its dry run showed" in capsys.readouterr().out
    assert site.writes() == []


def test_a_redirect_is_not_followed(site, env, capsys):
    site.answers[("GET", "/api/me")] = (302, {})
    assert run(env, "whoami") == 1
    assert "Refused by the website (302" in capsys.readouterr().out
    assert [r["path"] for r in site.requests] == ["/api/admin/login", "/api/me", "/api/logout"]


# ── batches: many changes, one yes ──────────────────────────────────────────

MANUAL = {"display_id": "MAN-000007", "status": "active", "version": 2, "doi_o": "10.1/a", "doi_r": "10.1/b"}


def batch_file(tmp_path, changes):
    path = tmp_path / "changes.json"
    path.write_text(json.dumps(changes), encoding="utf-8")
    return str(path)


@pytest.fixture
def batch(site, tmp_path):
    """An edit, an exclusion, a withdrawal; one the website refuses; one on a record
    another change already touches."""
    site.answers[("GET", "/api/admin/flora/manual/MAN-000007")] = (200, MANUAL)
    site.answers[("GET", "/api/admin/flora/REPL-000999/exclude-preview")] = (200, {
        **PREVIEW, "refusal": {"code": "other_sources", "message": "VAL-000002 is validated."}})
    return batch_file(tmp_path, {"changes": [
        {"action": "edit", "id": "REPL-000482", "set": {"outcome": "mixed"}, "note": "p. 4"},
        {"action": "withdraw", "id": "MAN-000007", "reason": "not a replication"},
        {"action": "exclude", "id": "REPL-000999", "reason": "a commentary"},
        {"action": "exclude", "id": "FLORA-000430", "scope": "pair", "reason": "own preprint"},
    ]})


def plan_of(out):
    return out.rsplit("--plan ", 1)[1].split(".")[0]


def test_a_batch_dry_run_shows_every_change_and_one_plan_code(site, env, batch, capsys):
    site.answers[("GET", "/api/admin/flora/FLORA-000430/exclude-preview")] = (200, PREVIEW)
    assert run(env, "batch", batch) == 0
    out = capsys.readouterr().out
    assert "1. edit: REPL-000482 (CSV FLORA-000430), version 3:" in out
    assert "outcome: failed  ->  mixed" in out
    assert "2. withdraw: Withdraw MAN-000007 (added by hand, active, version 2)" in out
    assert "Cannot be made, so left out (2):" in out
    assert "3. exclude REPL-000999: Not possible here: VAL-000002 is validated." in out
    # FLORA-000430 is REPL-000482, which change 1 already edits.
    assert "4. exclude FLORA-000430: it touches the same record as change 1" in out
    assert "2 change(s) would be made. Nothing was changed." in out
    assert len(plan_of(out)) == 12 and site.writes() == []


def test_one_yes_makes_the_whole_batch_as_shown(site, env, batch, capsys):
    assert run(env, "batch", batch) == 0
    code = plan_of(capsys.readouterr().out)
    site.answers[("PATCH", "/api/admin/flora/REPL-000482")] = (200, {"change_id": 4})
    site.answers[("POST", "/api/admin/flora/manual/MAN-000007/withdraw")] = (200, {"head": "Withdrew MAN-000007."})
    assert run(env, "batch", batch, "--apply", "--plan", code) == 0
    out = capsys.readouterr().out
    assert "1. Saved as change #4 under your handle." in out
    assert "2. Withdrew MAN-000007. Saved under your handle." in out
    assert "All 2 change(s) made under your handle." in out
    assert site.writes() == [("PATCH", "/api/admin/flora/REPL-000482"),
                             ("POST", "/api/admin/flora/manual/MAN-000007/withdraw")]
    patch, withdraw = [r["body"] for r in site.requests
                       if r["method"] != "GET" and r["path"] not in ("/api/admin/login", "/api/logout")]
    assert patch["version"] == 3 and withdraw == {"version": 2, "reason": "not a replication"}


def test_a_batch_needs_its_plan_code_and_refuses_if_anything_changed(site, env, batch, capsys):
    assert run(env, "batch", batch) == 0
    code = plan_of(capsys.readouterr().out)
    assert run(env, "batch", batch, "--apply") == 1
    assert "--apply needs --plan" in capsys.readouterr().out
    assert run(env, "batch", batch, "--apply", "--plan", "0123456789ab") == 1
    assert "not what its dry run showed" in capsys.readouterr().out
    # Someone saves a change to MAN-000007 after the person said yes.
    site.answers[("GET", "/api/admin/flora/manual/MAN-000007")] = (200, {**MANUAL, "version": 3})
    assert run(env, "batch", batch, "--apply", "--plan", code) == 1
    assert f"(plan {code}, now " in capsys.readouterr().out
    assert site.writes() == []


def test_a_batch_stops_at_the_first_refusal_and_says_what_was_made(site, env, batch, capsys):
    assert run(env, "batch", batch) == 0
    code = plan_of(capsys.readouterr().out)
    site.answers[("PATCH", "/api/admin/flora/REPL-000482")] = (200, {"change_id": 4})
    site.answers[("POST", "/api/admin/flora/manual/MAN-000007/withdraw")] = (409, {"detail": {
        "code": "version_conflict", "message": "This entry was changed by someone else."}})
    assert run(env, "batch", batch, "--apply", "--plan", code) == 1
    out = capsys.readouterr().out
    assert "1. Saved as change #4" in out
    assert "Stopped at change 2 (withdraw MAN-000007): Refused by the website (409, version_conflict)" in out
    assert "Made: 1. Not made: 2." in out


def test_a_batch_waits_for_the_nightly_job_too(site, env, batch, capsys, monkeypatch):
    assert run(env, "batch", batch) == 0
    code = plan_of(capsys.readouterr().out)
    monkeypatch.setattr(flora_admin, "_now", lambda: datetime(2026, 12, 7, 2, 30, tzinfo=timezone.utc))
    assert run(env, "batch", batch, "--apply", "--plan", code) == 1
    assert "Changes wait until 05:00 UTC" in capsys.readouterr().out and site.writes() == []


@pytest.mark.parametrize("changes, message", [
    ([{"action": "delete", "id": "REPL-1"}], "Change 1 in "),
    ([{"action": "edit", "id": "REPL-1", "set": {"outcome": "failed"}}], "Give --note"),
    ([{"action": "exclude", "id": "REPL-1", "scope": "all", "reason": "why not"}], "is pair or paper"),
    ([{"action": "edit", "id": "REPL-1", "note": "nothing to do"}], "Say what to change"),
    ([], "holds no changes"),
    ([{"action": "withdraw", "id": "MAN-1", "reason": "x y z"}] * 201, "batches of at most 200"),
    ([{"action": "edit", "id": "REPL-1", "set": {"outcome": True}, "note": "why not"}], "must be text"),
    ([{"action": "edit", "id": "REPL-1", "set": {"outcome": ["a"]}, "note": "why not"}], "must be text"),
    ([{"action": "edit", "id": "REPL-1", "set": {"year_r": 2023.5}, "note": "why not"}], "must be text"),
    ([{"action": "edit", "id": "REPL-1", "set": [], "note": "why not"}], "maps a field"),
    ([{"action": "edit", "id": "REPL-1", "set": {"a": "1", " a": "2"}, "note": "why not"}], "twice"),
    ([{"action": "exclude", "id": "REPL-1", "scope": 0, "reason": "why not"}], "is pair or paper"),
    ([{"action": "exclude", "id": 482, "reason": "why not"}], "exclude needs \"id\""),
    ([{"action": "withdraw", "id": "MAN-1", "reason": ["x y z"]}], "--reason must be text"),
])
def test_a_bad_batch_file_is_refused_before_signing_in(site, env, tmp_path, capsys, changes, message):
    assert run(env, "batch", batch_file(tmp_path, changes)) == 1
    assert message in capsys.readouterr().out
    assert site.requests == []


def test_a_whole_number_is_taken_as_its_digits():
    spec = flora_admin.checked_spec({"action": "edit", "id": "REPL-1", "set": {"year_r": 2023},
                                     "note": "journal year"})
    assert spec["set"] == {"year_r": "2023"}


def test_a_batch_file_that_cannot_be_read_says_so(site, env, tmp_path, capsys):
    assert run(env, "batch", str(tmp_path)) == 1                 # a folder
    assert "Cannot read" in capsys.readouterr().out and site.requests == []


def test_a_change_sent_without_an_answer_is_unknown_not_unmade(site, env, batch, capsys, monkeypatch):
    code = plan_of((run(env, "batch", batch), capsys.readouterr().out)[1])
    monkeypatch.setattr(flora_admin, "TIMEOUT", 0.5)
    site.answers[("PATCH", "/api/admin/flora/REPL-000482")] = (200, {"change_id": 4}, 2)
    assert run(env, "batch", batch, "--apply", "--plan", code) == 1
    out = capsys.readouterr().out
    assert "Made: none. Unknown: 1. Not made: 2." in out
    assert "may or may not have been made" in out


def test_a_hand_added_record_and_the_flora_record_it_feeds_clash(site, env, tmp_path, capsys):
    site.answers[("GET", "/api/admin/flora/manual/MAN-000007")] = (200, {
        **MANUAL, "state": {"flora_id": "REPL-000482", "into_flora_id": None}})
    path = batch_file(tmp_path, [
        {"action": "edit", "id": "FLORA-000430", "set": {"outcome": "mixed"}, "note": "p. 4"},
        {"action": "withdraw", "id": "MAN-000007", "reason": "not a replication"}])
    site.answers[("GET", "/api/admin/flora/FLORA-000430")] = (200, RECORD)
    assert run(env, "batch", path) == 0
    assert "2. withdraw MAN-000007: it touches the same record as change 1" in capsys.readouterr().out


def test_an_answer_of_an_odd_shape_leaves_that_change_out(site, env, tmp_path, capsys):
    site.answers[("GET", "/api/admin/flora/REPL-000482/exclude-preview")] = (200, {
        **PREVIEW, "removes": [{"flora_id": "REPL-000482"}]})          # no label
    site.answers[("GET", "/api/admin/flora/manual/MAN-000007")] = (200, MANUAL)
    path = batch_file(tmp_path, [
        {"action": "exclude", "id": "REPL-000482", "reason": "own preprint"},
        {"action": "withdraw", "id": "MAN-000007", "reason": "not a replication"}])
    assert run(env, "batch", path) == 0
    out = capsys.readouterr().out
    assert "1. exclude REPL-000482: the website's answer was not as expected (KeyError" in out
    assert "1 change(s) would be made" in out and "Traceback" not in out


# ── the instructions ──────────────────────────────────────────────────────────

def test_every_command_is_in_the_docstring_and_agents_md():
    commands = flora_admin.parser()._subparsers._group_actions[0].choices
    agents = (ROOT / "AGENTS.md").read_text(encoding="utf-8")
    assert "scripts/flora_admin.py" in agents
    for name in commands:
        assert f"    {name} " in flora_admin.__doc__, name


def test_it_imports_nothing_from_the_repository():
    source = (ROOT / "scripts" / "flora_admin.py").read_text(encoding="utf-8")
    imported = {line.split()[1].split(".")[0] for line in source.splitlines()
                if line.startswith(("import ", "from "))}
    assert imported <= {"__future__", "argparse", "hashlib", "http", "json", "os", "sys", "urllib",
                        "datetime"}
