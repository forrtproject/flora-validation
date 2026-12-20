#!/usr/bin/env python3
"""flora_admin.py — change FLoRA records from the command line, as yourself.

Signs in to the FLoRA validation website with your own admin handle and password and
calls the admin API the FLoRA tab uses. A change made here is the same as a click in
the tab: it is saved under your handle, goes through the same checks, and lands in the
record's change log and the audit log (whose user agent names this script).

Put your sign-in in a .env file and give its path with --env (default: ./.env):

    FLORA_ADMIN_HANDLE=your-admin-handle
    FLORA_ADMIN_PASSWORD='your-admin-password'
    FLORA_ADMIN_URL=https://validation.forrt.org      # optional; this is the default

Quote the password: unquoted, a space followed by # starts a comment. Variables
already set in the environment win over the file. Keep the file out of git.

Read only:
    whoami                                  check the sign-in
    find TEXT                               search the FLoRA tab (DOI, title, ID)
    show ID                                 one record: fields, corrections, history
    exclusions [--history]                  records excluded in the FLoRA tab
    batch-status BATCH-ID                   whether a batch was made, if its answer was lost
Changes (without --apply, a dry run: it prints what would happen and a plan code; with
--apply --plan CODE it makes exactly that, and sends nothing if anything it showed has
changed since). The dry run of an edit, type change or exclusion also asks the website to
check it, and shows what it would change besides, such as keeping a replaced preprint DOI
among the alternative identifiers, and the paper a new DOI stands for:
    edit ID --set FIELD=VALUE ... [--revert FIELD ...] --note TEXT
    change-type ID --to TYPE [--set FIELD=VALUE ...] --note TEXT
    exclude ID --scope record|pair|paper --reason TEXT
                                            record: this record only, whatever its
                                            sources; pair (the default) and paper:
                                            entry-sheet records only
    restore-exclusion EXCLUSION_ID --note TEXT
    withdraw MAN-ID --reason TEXT           a record added by hand
    restore-withdrawn MAN-ID --note TEXT
Many changes with one yes:
    batch FILE.json                         a dry run of every change in the file, and
                                            one plan code; --apply --plan CODE makes
                                            them all, refused if anything changed since

The edits, type changes and exclusions of a batch are made together: all of them, or
none. The others (restore-exclusion, withdraw, restore-withdrawn) follow one by one and
stop at the first refusal, with those before it made. The dry run says which go which
way. An older website cannot make changes together; its dry run says that all of them
would go one by one.

A batch file is a JSON list (or {"changes": [...]}), at most 500 changes, one per
record, each with the arguments of its command. Values are text (a whole number is
taken as its digits); null clears a field. A change the dry run leaves out, because the
website refuses it or another change touches the same record, is not made:

    [{"action": "edit", "id": "FLORA-000123", "set": {"outcome": "failed"},
      "revert": ["year_r"], "note": "p. 4 of the report"},
     {"action": "change-type", "id": "FLORA-000124", "to": "reproduction",
      "set": {"outcome_computation": "failed"}, "note": "a reanalysis, p. 2"},
     {"action": "exclude", "id": "FLORA-000430", "scope": "pair", "reason": "..."},
     {"action": "exclude", "id": "VAL-000640", "scope": "record", "reason": "..."},
     {"action": "restore-exclusion", "exclusion_id": "6d1c...", "note": "..."},
     {"action": "withdraw", "id": "MAN-000007", "reason": "..."},
     {"action": "restore-withdrawn", "id": "MAN-000007", "note": "..."}]

ID is a FLoRA ID (REPL-000482) or a CSV ID (FLORA-000430). Every change needs a note
or reason of 3 to 500 characters: say why, with the evidence (the page of the paper,
the DOI's landing page). Changes are refused from 02:00 to 05:00 UTC, while the nightly
sync and build run. --json (before the command) prints the server's answers as JSON on
stdout and the readable lines on stderr.

Imports nothing from the repository: copy it anywhere and run it with Python 3.9+.
It never prints the password or the session cookie, and signs out when it is done.
"""
from __future__ import annotations

import argparse
import hashlib
import http.client
import http.cookiejar
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timezone

DEFAULT_URL = "https://validation.forrt.org"
USER_AGENT = "flora-admin-cli/1 (scripts/flora_admin.py)"
TIMEOUT = 300                       # an exclusion rebuilds FLoRA before it answers
NIGHTLY = (2, 5)                    # UTC hours: the nightly sync and build
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}
# A note or reason, as the website bounds it: a correction's note and an exclusion's
# reason or restore note are at most 500 characters.
NOTE_MIN, NOTE_MAX = 3, 500
BATCH_MAX = 500
BATCH_PATH = "/api/admin/flora/batch"
# The fields that decide which source rows are one record.
IDENTIFIERS = {"doi_o", "doi_r", "url_o", "url_r"}
# What a batch makes together; the website has no such way for the other actions.
TOGETHER = ("edit", "change-type", "exclude")
# When the answer to a batch is lost: how often and how long the website is asked what
# became of it, in seconds.
POLL_EVERY, POLL_FOR, POLL_TIMEOUT = 15, 600, 30
# Where the readable lines go: stdout, or stderr with --json so stdout is JSON only.
OUT = sys.stdout


class Failed(Exception):
    """A stop with a message for the person: exit code 1, nothing more to do."""


class Unanswered(Failed):
    """A change was sent and no answer came: it may or may not have been made."""


# ── settings ──────────────────────────────────────────────────────────────────

def read_env(path: str) -> dict:
    """KEY=VALUE lines of a .env file; a missing file is an empty one."""
    values = {}
    try:
        with open(path, encoding="utf-8-sig") as handle:
            lines = handle.read().splitlines()
    except FileNotFoundError:
        return values
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if key.startswith("export "):
            key = key[len("export "):].strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
            value = value[1:-1]
        elif " #" in value:
            value = value.split(" #", 1)[0].rstrip()
        values[key] = value
    return values


def settings(env_path: str) -> dict:
    found = {**read_env(env_path), **{k: v for k, v in os.environ.items()
                                      if k.startswith("FLORA_ADMIN_")}}
    handle = (found.get("FLORA_ADMIN_HANDLE") or "").strip()
    password = found.get("FLORA_ADMIN_PASSWORD") or ""
    url = (found.get("FLORA_ADMIN_URL") or DEFAULT_URL).strip().rstrip("/")
    missing = [name for name, value in (("FLORA_ADMIN_HANDLE", handle),
                                        ("FLORA_ADMIN_PASSWORD", password)) if not value]
    if missing:
        raise Failed(f"Set {' and '.join(missing)} in {env_path} (or the environment). "
                     "They are your own admin sign-in for the FLoRA validation website.")
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != "https" and not (parsed.scheme == "http" and parsed.hostname in LOCAL_HOSTS):
        raise Failed(f"FLORA_ADMIN_URL must start with https:// (it is {url!r}); the password "
                     "is not sent over plain http.")
    return {"handle": handle, "password": password, "url": url}


# ── the website ───────────────────────────────────────────────────────────────

class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """The admin API never redirects: a redirect is answered as the error it is, so the
    session is never carried to another address."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Site:
    """A signed-in session on the website: a cookie, never shown, ended by close()."""

    def __init__(self, url: str):
        self.url = url
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar),
                                                  _NoRedirect())
        self.signed_in = False

    def call(self, method: str, path: str, body=None, query=None, *, reads=None, timeout=None):
        """One request. `reads`: it changes nothing, so a lost answer can just be asked
        for again (by default, a GET)."""
        reads = method == "GET" if reads is None else reads
        address = self.url + path
        if query:
            address += "?" + urllib.parse.urlencode(query)
        data = None if body is None else json.dumps(body).encode("utf-8")
        request = urllib.request.Request(address, data=data, method=method)
        request.add_header("User-Agent", USER_AGENT)
        request.add_header("Accept", "application/json")
        if data is not None:
            request.add_header("Content-Type", "application/json")
        try:
            with self.opener.open(request, timeout=timeout or TIMEOUT) as response:
                text = response.read().decode("utf-8")
        except urllib.error.HTTPError as error:
            refused = ApiError(error.code, _detail(error.read().decode("utf-8", "replace")))
            # The website's own refusals have a code, or are a 4xx. Any other comes from a
            # proxy on the way, which says nothing about the website behind it.
            if not reads and refused.code is None and (error.code >= 500 or error.code == 408):
                raise self._unanswered(f"HTTP {error.code}") from None
            raise refused from None
        except urllib.error.URLError as error:
            raise Failed(f"Could not reach {self.url}: {error.reason}") from None
        # A timeout, or a connection dropped before or in the middle of the answer.
        except (OSError, http.client.HTTPException) as error:
            if reads:
                raise Failed(f"No answer from {self.url} ({error.__class__.__name__}). "
                             "Try again in a minute.") from None
            raise self._unanswered(error.__class__.__name__) from None
        try:
            return json.loads(text) if text else None
        except ValueError:
            raise Failed(f"{self.url} answered something that is not JSON. Is FLORA_ADMIN_URL "
                         "the FLoRA validation website?") from None

    def _unanswered(self, why: str) -> Unanswered:
        return Unanswered(f"No answer from {self.url} ({why}), so this change may or may not have "
                          "been made. Check with `show` or `exclusions` before running it again.")

    def sign_in(self, handle: str, password: str) -> dict:
        try:
            answer = self.call("POST", "/api/admin/login",
                               {"handle": handle, "password": password, "remember": False},
                               reads=True)
        except ApiError as error:
            if error.status == 401:
                raise Failed("Sign-in refused: check FLORA_ADMIN_HANDLE and FLORA_ADMIN_PASSWORD. "
                             "After 8 failures in 15 minutes the website waits before it "
                             "lets you try again.") from None
            raise Failed(f"Sign-in failed: {error}") from None
        self.signed_in = True
        return answer

    def close(self) -> None:
        if self.signed_in:
            self.signed_in = False
            try:
                self.call("POST", "/api/logout", {})
            except Exception:           # noqa: BLE001 - the session expires on its own
                pass


class ApiError(Exception):
    def __init__(self, status: int, detail):
        self.status, self.detail = status, detail
        super().__init__(_message(detail) or f"HTTP {status}")

    @property
    def code(self):
        """What the website calls its refusal, or None."""
        return self.detail.get("code") if isinstance(self.detail, dict) else None

    def describe(self) -> str:
        return f"Refused by the website ({self.status}" + (f", {self.code}" if self.code else "") \
            + f"): {self}"


def _detail(text: str):
    """What the website says in an error: its `detail`. Any other body is not the
    website's own, and is kept as text only, so that nothing in it counts as a code."""
    try:
        body = json.loads(text)
    except ValueError:
        return text.strip()[:500]
    if isinstance(body, dict) and "detail" in body:
        return body["detail"]
    return _message(body)[:500]


def _message(detail) -> str:
    if isinstance(detail, str):
        return detail
    if isinstance(detail, dict):
        return str(detail.get("message") or detail.get("detail") or json.dumps(detail))
    if isinstance(detail, list):        # FastAPI's validation errors
        return "; ".join(f"{'.'.join(str(p) for p in item.get('loc', [])[1:])}: {item.get('msg')}"
                         for item in detail if isinstance(item, dict))
    return str(detail)


def _why(error: Exception) -> str:
    return error.describe() if isinstance(error, ApiError) else str(error)


# ── printing ──────────────────────────────────────────────────────────────────

def say(text: str = "") -> None:
    print(text, file=OUT, flush=True)


def _value(value) -> str:
    if value is None or value == "":
        return "(empty)"
    text = str(value).replace("\n", " ")
    return text if len(text) <= 160 else text[:157] + "..."


def _full(value) -> str:
    """A value the person is asked to approve: in full, every line of it."""
    if value is None or value == "":
        return "(empty)"
    return str(value).replace(chr(13) + chr(10), chr(10)).replace(chr(10), chr(10) + " " * 8)


def _ids(record: dict) -> str:
    flora_id, export_id = record.get("flora_id"), record.get("export_id")
    if export_id and export_id != flora_id:
        return f"{flora_id or '(no FLoRA ID)'} (CSV {export_id})"
    return flora_id or export_id or "(no ID)"


def _pair(row: dict) -> str:
    """What an exclusion row matches: a source row (this record only), a pair, or a
    replication paper."""
    if row.get("source_record_id") or row.get("display_id"):
        return (f"{row.get('display_id') or row.get('source_record_id')} "
                f"({row.get('source_label') or row.get('source') or 'source row'})")
    if row.get("doi_o") and row.get("doi_r"):
        return f"{row['doi_o']} -> {row['doi_r']}"
    if row.get("doi_r"):
        return f"{row['doi_r']} (every pair)"
    return f"{row.get('url_r') or '?'} (every pair)"


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _check_window() -> None:
    now = _now()
    if NIGHTLY[0] <= now.hour < NIGHTLY[1]:
        raise Failed(f"It is {now:%H:%M} UTC. Changes wait until 05:00 UTC: the nightly sync "
                     "and build run from 02:00, and a change saved while they run can be "
                     "published half-applied.")


def _note(text, what="--note") -> str:
    """Checked here with the website's own bounds, so a dry run the person said yes to
    is not then refused."""
    text = (text or "").strip() if isinstance(text, str) or text is None else None
    if text is None:
        raise Failed(f"{what} must be text.")
    if len(text) < NOTE_MIN:
        raise Failed(f"Give {what} with why, and the evidence (at least {NOTE_MIN} characters).")
    if len(text) > NOTE_MAX:
        raise Failed(f"{what} is {len(text)} characters; the website keeps at most {NOTE_MAX}.")
    return text


def _assignments(pairs) -> dict:
    out = {}
    for pair in pairs or []:
        if "=" not in pair:
            raise Failed(f"--set takes FIELD=VALUE, not {pair!r}.")
        field, value = pair.split("=", 1)
        out[field.strip()] = value
    return out


# ── read-only commands ────────────────────────────────────────────────────────

def cmd_whoami(site, args):
    me = site.call("GET", "/api/me")
    admin = (me or {}).get("admin") or {}
    if args.json:
        return me
    say(f"Signed in to {site.url} as {admin.get('handle')}"
        + (" (trusted admin)" if admin.get("trusted") else "") + ".")


def cmd_find(site, args):
    found = site.call("GET", "/api/admin/flora",
                      query={"search": args.text, "per_page": args.limit, "page": 1})
    if args.json:
        return found
    records = found.get("records") or []
    say(f"{found.get('total', len(records))} record(s) match {args.text!r}"
        + (f"; the first {len(records)}:" if found.get("total", 0) > len(records) else ":"))
    for r in records:
        say(f"  {_ids(r):34} {r.get('type') or '':13} {r.get('outcome') or '':20} "
            f"{r.get('doi_o') or r.get('url_o') or '?'} -> {r.get('doi_r') or r.get('url_r') or '?'}")


def _path(ref: str) -> str:
    return urllib.parse.quote(str(ref), safe="")


def _record(site, ref: str) -> dict:
    try:
        return site.call("GET", f"/api/admin/flora/{_path(ref)}")
    except ApiError as error:
        if error.status == 404:
            raise Failed(f"{ref} is not in the FLoRA tab. A record added by hand that is not "
                         "built yet is shown with its MAN- ID; an excluded or withdrawn one "
                         "is listed under `exclusions`.") from None
        raise


def _manual(site, ref: str) -> dict:
    try:
        return site.call("GET", f"/api/admin/flora/manual/{_path(ref)}")
    except ApiError as error:
        if error.status == 404:
            raise Failed(f"No record added by hand is called {ref}. Its ID starts with MAN-; "
                         "the FLoRA tab lists them under Added by hand.") from None
        raise


def cmd_show(site, args):
    if args.id.upper().startswith("MAN-"):
        entry = _manual(site, args.id)
        if args.json:
            return entry
        say(f"{entry.get('display_id')}: added by hand, {entry.get('status')}, version {entry.get('version')}")
        for key in ("type", "doi_o", "doi_r", "url_r", "outcome"):
            say(f"  {key:12} {_value(entry.get(key))}")
        return None
    record = _record(site, args.id)
    if args.json:
        return record
    editing = record.get("editing") or {}
    say(f"{_ids(record)}: {record.get('type')}, from {record.get('source') or '?'} "
        f"({record.get('source_display_id') or '?'})")
    for field in editing.get("fields") or []:
        edit = field.get("edit")
        mark = (f"   [corrected by {edit.get('edited_by')}; the build gives {_value(edit.get('derived'))}]"
                if edit else "")
        say(f"  {field['field']:30} {_value(field.get('value'))}{mark}")
    if not editing:
        say("  (no FLoRA ID yet: it can be changed once the pipeline has run)")
    merged = record.get("merged_sources") or []
    if merged:
        say(f"  merged from {len(merged)} other source row(s)")
    findings = record.get("check_findings") or []
    if findings:
        say(f"  {len(findings)} entry-check finding(s)")
    history = editing.get("history") or []
    say(f"  version {editing.get('version', '?')}; {len(history)} change(s) in its log"
        + (":" if history else ""))
    for change in history[:5]:
        say(f"    #{change.get('change_id')} {change.get('changed_at')} by {change.get('admin_handle')}: "
            f"{', '.join(sorted((change.get('changes') or {}).keys())) or 'restore'}"
            + (f" ({_value(change.get('note'))})" if change.get("note") else ""))


def _exclusions(site, cache=None) -> dict:
    if cache is not None and "exclusions" in cache:
        return cache["exclusions"]
    listed = site.call("GET", "/api/admin/flora/exclusions")
    if cache is not None:
        cache["exclusions"] = listed
    return listed


def cmd_exclusions(site, args):
    listed = _exclusions(site)
    if args.json:
        return listed
    entries = listed.get("exclusions") or []
    say(f"{len(entries)} exclusion(s) made in the FLoRA tab or by a script:")
    for e in entries:
        records = ", ".join(_ids(r) for r in e.get("records") or []) or "(no record now)"
        say(f"  {e['exclusion_id']}  {records}  {e.get('scope')}  by {e.get('added_by')} "
            f"{str(e.get('added_at'))[:10]}: {_value(e.get('reason'))}")
        if e.get("scope") == "record":
            say("      source rows: " + "; ".join(f"{_pair(r)}: {r.get('text') or r.get('status')}"
                                                for r in e.get("rows") or []))
            if not e.get("matches_now"):
                say("      takes nothing out now: restore it to clear it")
            if e.get("lookalikes"):
                say(f"      in FLoRA with the same identifiers: {', '.join(e['lookalikes'])} "
                    "(if it is this record entered again, exclude it too)")
            continue
        say(f"      matched on {'; '.join(_pair(i) for i in e.get('identifiers') or [])}")
    if args.history:
        say()
        say("History (newest first):")
        for h in listed.get("history") or []:
            text = h.get("note") if h.get("action") == "restored" else h.get("reason")
            extra = (f" (excluded by {h.get('excluded_by')})"
                     if h.get("action") == "restored" and h.get("excluded_by") else "")
            say(f"  {str(h.get('done_at'))[:16]}  {h.get('action'):8} by {h.get('done_by')}{extra}: "
                f"{', '.join(h.get('records') or []) or h.get('flora_id') or '?'}  {_value(text)}")


# ── changes ───────────────────────────────────────────────────────────────────
#
# A change is described by a spec ({"action": ..., "id": ..., ...}: a command's
# arguments, or one entry of a batch file), checked without the website first. It is
# then worked out against the website as it is now (prepare_*), which gives what it
# would do, what pins that (the record's version, or the records an exclusion would
# take), and the one request that makes it. A single command and a batch share this.

ACTIONS = ("edit", "change-type", "exclude", "restore-exclusion", "withdraw", "restore-withdrawn")
SCOPES = ("record", "pair", "paper")
SCOPE_TITLES = {"record": "this record only", "pair": "this pair only",
                "paper": "the whole replication paper"}


class Change:
    def __init__(self, title, lines, pin, method, path, body, done, keys=(), asked=None):
        self.title, self.lines, self.pin = title, list(lines), dict(pin)
        self.method, self.path, self.body = method, path, body
        self.done = done                    # the answer -> the line that says it is done
        self.keys = {key for key in keys if key}    # the records it touches
        self.asked = asked or {}            # {field: the new value its lines show}
        self.expected = None                # what the website's check says it changes

    def content(self, spec) -> list:
        """Everything the person is shown and everything that is sent."""
        return [spec, self.title, self.lines, self.method, self.path, self.body, self.expected]

    def expect(self, changes: dict, works: dict) -> None:
        """Keep what the website's check says the change does, {field: [before, after]},
        and show where that is not simply what was asked for. `works` is the paper each
        new DOI stands for, {doi_o or doi_r: its title, or None when it is not known yet}."""
        self.expected, more = changes, []
        for field, (old, new) in changes.items():
            if field not in self.asked:
                more.append(f"  {field}: {_value(old)}  ->  {_full(new)}  (the website changes this too)")
            elif _plain(new) != _plain(self.asked[field]):
                more.append(f"  {field} is saved as: {_full(new)}")
        more += [f"  {field}: already so, nothing to change"
                 for field in self.asked if changes and field not in changes]
        for field, title in works.items():
            side = "original" if field == "doi_o" else "replication"
            more.append(f"  the {side}'s title, authors, journal, year and reference follow the new {field}: "
                        + (_full(title) if title else
                           "not looked up yet, so they can be blank until the next pipeline run. Check the DOI"))
        self.lines[-1:-1] = more                    # above the note

    def show(self, prefix="") -> None:
        say(prefix + self.title)
        for line in self.lines:
            say(line)


def _plain(value) -> str:
    return str(value or "").replace(chr(13) + chr(10), chr(10)).strip()


def _batch_body(changes, check: bool) -> dict:
    """The request for a batch, or for its check: [(number, spec, change)]."""
    return {"batch_id": str(uuid.uuid4()), "check": check,
            "changes": [{"number": number, "action": spec["action"], "id": spec["id"], **change.body,
                         **({"expected_changes": change.expected}
                            if not check and spec["action"] != "exclude" else {})}
                        for number, spec, change in changes]}


def check_changes(site, changes) -> "dict | None":
    """Have the website work these changes out without making them. Returns {number: why
    it refuses that one}, and notes on each of the others what it would do
    (Change.expect). None from a website older than this script, which cannot say."""
    try:
        answer = site.call("POST", BATCH_PATH, _batch_body(changes, True), reads=True)
    except ApiError as error:
        if error.status in (404, 405):
            return None
        raise
    refused = {r["number"]: _message(r) for r in answer["refused"]}
    checked = {c["number"]: c for c in answer["changes"]}
    for number, _, change in changes:
        if number not in refused:
            change.expect(checked[number]["changes"], checked[number].get("works") or {})
    return refused


def checked_spec(raw, where="") -> dict:
    """A change's arguments, checked and tidied before anything is sent."""
    if not isinstance(raw, dict):
        raise Failed(f"{where}each change is an object with an \"action\".")
    action = raw.get("action")
    if action not in ACTIONS:
        raise Failed(f"{where}\"action\" is one of {', '.join(ACTIONS)}, not {action!r}.")

    def text(key, required=True):
        value = raw.get(key)
        if value is None and not required:
            return None
        if not isinstance(value, str) or not value.strip():
            raise Failed(f"{where}{action} needs \"{key}\".")
        return value.strip()

    def fields(key):
        """{field: text or None}. A whole number is taken as its digits; anything else
        that is not text (true, 1.5, a list) is refused rather than guessed at."""
        value = raw.get(key)
        if value is None:
            return {}
        if not isinstance(value, dict):
            raise Failed(f"{where}\"{key}\" maps a field to its new value.")
        out = {}
        for field, new in value.items():
            name = field.strip()
            if not name or name in out:
                raise Failed(f"{where}\"{key}\" names the field {field!r} twice, or not at all.")
            if isinstance(new, bool) or not (new is None or isinstance(new, (str, int))):
                raise Failed(f"{where}the new value of {name} must be text (or null to clear it).")
            out[name] = str(new) if isinstance(new, int) else new
        return out

    try:
        if action == "edit":
            revert = raw.get("revert")
            revert = [] if revert is None else revert
            if not isinstance(revert, list) or not all(isinstance(f, str) and f.strip() for f in revert):
                raise Failed(f"{where}\"revert\" is a list of fields.")
            spec = {"action": action, "id": text("id"), "set": fields("set"),
                    "revert": [f.strip() for f in revert], "note": _note(raw.get("note"))}
            if not spec["set"] and not spec["revert"]:
                raise Failed("Say what to change: a field to set (--set FIELD=VALUE, or \"set\" "
                             "in a batch) or one to revert.")
            return spec
        if action == "change-type":
            to = raw.get("to")
            if to not in ("replication", "reproduction"):
                raise Failed(f"{where}\"to\" is replication or reproduction.")
            return {"action": action, "id": text("id"), "to": to, "set": fields("set"),
                    "note": _note(raw.get("note"))}
        if action == "exclude":
            scope = raw.get("scope")
            scope = "pair" if scope is None else scope
            if scope not in SCOPES:
                raise Failed(f"{where}\"scope\" is record, pair or paper.")
            return {"action": action, "id": text("id"), "scope": scope,
                    "reason": _note(raw.get("reason"), "--reason")}
        if action == "restore-exclusion":
            return {"action": action, "exclusion_id": text("exclusion_id"),
                    "note": _note(raw.get("note"))}
        if action == "withdraw":
            return {"action": action, "id": text("id"), "reason": _note(raw.get("reason"), "--reason")}
        return {"action": action, "id": text("id"), "note": _note(raw.get("note"))}
    except Failed as error:
        message = str(error)
        raise Failed(message if message.startswith(where) else where + message) from None


def prepare_edit(site, spec, cache) -> Change:
    values, reverts, note = spec["set"], spec["revert"], spec["note"]
    record = _record(site, spec["id"])
    editing = record.get("editing") or {}
    if not editing:
        raise Failed(f"{spec['id']} has no FLoRA ID yet; it can be changed once the pipeline has run.")
    fields = {f["field"]: f for f in editing.get("fields") or []}
    unknown = sorted((set(values) | set(reverts)) - set(fields))
    if unknown:
        raise Failed(f"Not editable on a {record.get('type')}: {', '.join(unknown)}. "
                     f"Editable: {', '.join(fields)}.")
    for field, value in values.items():
        choices = fields[field].get("choices")
        if choices and value and value not in choices:
            raise Failed(f"{field} takes one of: {', '.join(map(str, choices))}.")
    for field in reverts:
        if not fields[field].get("edit"):
            raise Failed(f"{field} has no correction to revert.")
    version = editing.get("version")
    lines = [f"  {field}: {_value(fields[field].get('value'))}  ->  {_full(value)}"
             for field, value in values.items()]
    lines += [f"  {field}: {_value(fields[field].get('value'))}  ->  "
              f"{_full(fields[field]['edit'].get('derived'))}  (back to what the build gives)"
              for field in reverts]
    merged = record.get("merged_sources") or []
    if merged and IDENTIFIERS & {*values, *reverts}:
        lines.append(f"  {len(merged)} other source row(s) are merged into this record; one that no longer "
                     "belongs with it comes back as a record of its own")
    lines.append(f"  note: {note}")

    def done(result):
        text = f"Saved as change #{result.get('change_id')} under your handle." \
            + (" The public data shows it now." if result.get("published") else "")
        return "\n".join([text] + [f"  warning: {w if isinstance(w, str) else _message(w)}"
                                   for w in result.get("warnings") or []])
    return Change(f"{_ids(record)}, version {version}:", lines, {"version": version},
                  "PATCH", f"/api/admin/flora/{_path(spec['id'])}",
                  {"fields": values, "revert": reverts, "version": version,
                   "notes": {field: note for field in [*values, *reverts]}},
                  done, (record.get("flora_id"), record.get("export_id")),
                  {**values, **{field: fields[field]["edit"].get("derived") for field in reverts}})


def prepare_change_type(site, spec, cache) -> Change:
    note, values = spec["note"], spec["set"]
    record = _record(site, spec["id"])
    editing = record.get("editing") or {}
    change = editing.get("type_change")
    if not change:
        raise Failed(f"{spec['id']} cannot change type here (it has no FLoRA ID yet, or is of neither type).")
    if spec["to"] != change.get("type"):
        raise Failed(f"{spec['id']} is a {record.get('type')}; it can only become a {change.get('type')}.")
    missing = [f["field"] for f in change.get("fields") or [] if f.get("required") and not values.get(f["field"])]
    if missing:
        raise Failed(f"Give the new type's {', '.join(missing)} with --set FIELD=VALUE.")
    added = {f["field"]: f for f in change.get("fields") or []}
    current = {f["field"]: f for f in editing.get("fields") or []}
    unknown = sorted(set(values) - set(added) - set(current))
    if unknown:
        raise Failed(f"Not a field of this record or of a {change.get('type')}: {', '.join(unknown)}.")
    version = editing.get("version")
    lines = [f"  {s['field']}{' (required)' if s.get('required') else ''}: "
             + (_full(values[s["field"]]) if s["field"] in values
                else "(not given: what the source has for it stays, if anything)")
             + (f"   choices: {', '.join(map(str, s['choices']))}" if s.get("choices") else "")
             for s in change.get("fields") or []]
    # The other fields it corrects at the same time, each as it is and as it would be.
    lines += [f"  {field}: {_value(current[field].get('value'))}  ->  {_full(value)}"
              for field, value in values.items() if field not in added]
    if change.get("drops"):
        lines.append(f"  corrections it drops: {', '.join(change['drops'])}")
    lines.append(f"  note: {note}")
    return Change(f"{_ids(record)}: {record.get('type')}  ->  {change.get('type')}, version {version}",
                  lines, {"version": version}, "POST", f"/api/admin/flora/{_path(spec['id'])}/type",
                  {"type": change["type"], "fields": values, "version": version,
                   "notes": {field: note for field in ["type", *values]}},
                  lambda result: f"Saved as change #{result.get('change_id')} under your handle.",
                  (record.get("flora_id"), record.get("export_id")), {"type": change["type"], **values})


def prepare_exclude(site, spec, cache) -> Change:
    record = spec["scope"] == "record"
    try:
        preview = site.call("GET", f"/api/admin/flora/{_path(spec['id'])}/exclude-preview",
                            query={"scope": spec["scope"]})
    except ApiError as error:
        # FastAPI's own refusal of a scope it does not know, which has no code.
        if record and error.status == 422 and error.code is None:
            raise Failed("This website is older than this script: it cannot exclude one record "
                         "whatever its sources (--scope record). Nothing was changed.") from None
        raise
    if preview.get("refusal"):
        why = _message(preview["refusal"])
        # The website names "This record only"; here it is a scope.
        raise Failed(f"Not possible here: {why}" + (" (--scope record)" if "This record only" in why
                                                    else ""))
    removes = preview.get("removes") or []
    matches = preview.get("matches_on") or []
    labels = sorted(r["label"] for r in removes)
    lines = ["  leaves FLoRA: " + ", ".join(_ids(r) for r in removes)]
    if record:
        lines.append("  source rows it excludes:")
        lines += [f"    {r.get('display_id')} ({r.get('source_label') or r.get('source')}): "
                  f"{r.get('note') or ''}".rstrip(": ") for r in preview.get("rows") or matches]
    else:
        lines.append("  matched on:   " + "; ".join(_pair(m) for m in matches))
    lines += [f"  note: {warning}" for warning in preview.get("warnings") or []]
    lines.append(f"  reason: {spec['reason']}")
    if preview.get("effect"):
        lines.append(f"  {preview['effect']}")
    keys = {spec["id"], *labels}
    for r in removes:
        keys |= {r.get("flora_id"), r.get("export_id")}
    if record:
        # A row added by hand among them is its entry too: withdrawing it in the same
        # batch is a change to this record.
        keys |= {m.get("display_id") for m in matches}
    shown = (("source_record_id", "entry_record_id") if record else ("doi_o", "doi_r", "url_r"))
    # The website refuses (plan_changed) if its own plan differs from these records
    # or what they match on by the time it saves.
    return Change(f"Exclude {spec['id']}, {SCOPE_TITLES[spec['scope']]}:",
                  lines, {"expect": labels}, "POST", f"/api/admin/flora/{_path(spec['id'])}/exclude",
                  {"scope": spec["scope"], "reason": spec["reason"], "expected_removals": labels,
                   "expected_matches": [{key: m.get(key) for key in shown} for m in matches]},
                  lambda result: f"{result.get('head')} Saved under your handle; Restore with "
                                 "`restore-exclusion`.", keys)


def prepare_restore_exclusion(site, spec, cache) -> Change:
    entry = next((e for e in _exclusions(site, cache).get("exclusions") or []
                  if e.get("exclusion_id") == spec["exclusion_id"]), None)
    if entry is None:
        raise Failed(f"No exclusion {spec['exclusion_id']} in the FLoRA tab's list. Run `exclusions` "
                     "for the IDs; one from the Exclusions sheet is removed in the sheet.")
    records = entry.get("records") or []
    keys = {spec["exclusion_id"]}
    for r in records:
        keys |= {r.get("flora_id"), r.get("export_id")}
    # The exclusion ID pins what is restored: nothing else to repeat.
    return Change(f"Restore {', '.join(_ids(r) for r in records) or 'the record'}: "
                  f"excluded by {entry.get('added_by')} on {str(entry.get('added_at'))[:10]} "
                  f"({_value(entry.get('reason'))})", [f"  note: {spec['note']}"], {},
                  "POST", f"/api/admin/flora/exclusions/{_path(spec['exclusion_id'])}/restore",
                  {"note": spec["note"]},
                  lambda result: f"{result.get('head')} {result.get('effect') or ''}".strip(), keys)


def _prepare_manual(site, spec, action: str, text: str) -> Change:
    entry = _manual(site, spec["id"])
    version = entry.get("version")
    return Change(f"{'Withdraw' if action == 'withdraw' else 'Restore'} {entry.get('display_id')} "
                  f"(added by hand, {entry.get('status')}, version {version}): "
                  f"{_value(entry.get('doi_o'))} -> {_value(entry.get('doi_r'))}",
                  [f"  {'reason' if action == 'withdraw' else 'note'}: {text}"], {"version": version},
                  "POST", f"/api/admin/flora/manual/{_path(spec['id'])}/{action}",
                  {"version": version, "reason": text},
                  lambda result: f"{result.get('head') or 'Done.'} Saved under your handle.",
                  (spec["id"], entry.get("display_id"),
                   # The FLoRA record it feeds, so a batch cannot also change that record.
                   (entry.get("state") or {}).get("flora_id"),
                   (entry.get("state") or {}).get("into_flora_id")))


PREPARE = {
    "edit": prepare_edit,
    "change-type": prepare_change_type,
    "exclude": prepare_exclude,
    "restore-exclusion": prepare_restore_exclusion,
    "withdraw": lambda site, spec, cache: _prepare_manual(site, spec, "withdraw", spec["reason"]),
    "restore-withdrawn": lambda site, spec, cache: _prepare_manual(site, spec, "restore", spec["note"]),
}


def spec_from_args(args) -> dict:
    """A single command's arguments as a change spec."""
    action = args.command
    if action == "edit":
        raw = {"id": args.id, "set": _assignments(args.set), "revert": args.revert or [],
               "note": args.note}
    elif action == "change-type":
        raw = {"id": args.id, "to": args.to, "set": _assignments(args.set), "note": args.note}
    elif action == "exclude":
        raw = {"id": args.id, "scope": args.scope, "reason": args.reason}
    elif action == "restore-exclusion":
        raw = {"exclusion_id": args.exclusion_id, "note": args.note}
    elif action == "withdraw":
        raw = {"id": args.ref, "reason": args.reason}
    else:
        raw = {"id": args.ref, "note": args.note}
    return checked_spec({"action": action, **raw})


def _check_plan(args, code: str, what: str) -> None:
    """--apply repeats the plan code the dry run printed: what is made is what was shown."""
    if not args.plan:
        raise Failed(f"--apply needs --plan: run {what} without --apply first; it prints the "
                     "plan code to give.")
    if args.plan.strip() != code:
        raise Failed(f"{what[0].upper() + what[1:]} is not what its dry run showed (plan "
                     f"{args.plan.strip()}, now {code}): something it showed has changed since. "
                     "Nothing was changed: show the new dry run before applying.")


def cmd_change(site, args):
    """One change: a dry run, or with --apply the change the dry run showed."""
    spec = args.spec
    change = PREPARE[spec["action"]](site, spec, {})
    if spec["action"] in TOGETHER:
        refused = check_changes(site, [(1, spec, change)])
        if refused:
            raise Failed(f"Not possible here: {refused[1]}")
        if refused is None and spec["action"] != "exclude":
            change.lines.append("  (This website cannot check a change before it is saved. What it "
                                "changes besides, such as keeping a replaced preprint DOI, is not shown.)")
    change.show()
    code = plan_code([(1, spec, change)])
    if not args.apply:
        say()
        say(f"Nothing was changed. To make this change, run the same command with --apply --plan {code}.")
        return {"dry_run": True, "plan": code, "request": change.body,
                "shown": [change.title, *change.lines]} if args.json else None
    _check_plan(args, code, "the change")
    _check_window()
    result = site.call(change.method, change.path, change.body)
    if args.json:
        return result
    say(change.done(result))


# ── batches ───────────────────────────────────────────────────────────────────

def read_batch(path: str) -> list:
    """The changes in a batch file, each checked; a file with any bad entry is refused
    whole, before anything is sent."""
    try:
        with open(path, encoding="utf-8-sig") as handle:
            data = json.load(handle)
    except FileNotFoundError:
        raise Failed(f"No batch file {path}.") from None
    except OSError as error:
        raise Failed(f"Cannot read {path}: {error.strerror or error}.") from None
    except ValueError as error:
        raise Failed(f"{path} is not valid JSON: {error}") from None
    changes = data.get("changes") if isinstance(data, dict) else data
    if not isinstance(changes, list) or not changes:
        raise Failed(f"{path} holds no changes: a JSON list, or {{\"changes\": [...]}}.")
    if len(changes) > BATCH_MAX:
        raise Failed(f"{path} holds {len(changes)} changes; split it into batches of at most {BATCH_MAX}.")
    return [checked_spec(raw, f"Change {number} in {path}: ") for number, raw in enumerate(changes, 1)]


def _label(spec: dict) -> str:
    return f"{spec['action']} {spec.get('id') or spec.get('exclusion_id')}"


def _numbers(numbers) -> str:
    """Change numbers as text, runs of three and more as 4-9; "none" without any."""
    runs = []
    for number in sorted(numbers):
        if runs and number == runs[-1][-1] + 1:
            runs[-1].append(number)
        else:
            runs.append([number])
    return ", ".join(f"{run[0]}-{run[-1]}" if len(run) > 2 else ", ".join(map(str, run))
                     for run in runs) or "none"


def plan_code(ready, together=()) -> str:
    """Names the changes exactly as the dry run worked them out and showed them: each
    one's lines (old and new values, the records that would leave, the reason), its
    request (with the record's version, or the records an exclusion takes), what the
    website's check said of it, and which ones are made together. Anything shown that
    changes changes the code, so --apply then sends nothing."""
    content = [[number, *change.content(spec)] for number, spec, change in ready]
    content.append([number for number, _, _ in together])
    return hashlib.sha256(json.dumps(content, sort_keys=True, default=str).encode()).hexdigest()[:12]


def cmd_batch(site, args):
    specs = args.specs
    cache, ready, left_out = {}, [], []
    for number, spec in enumerate(specs, 1):
        try:
            ready.append((number, spec, PREPARE[spec["action"]](site, spec, cache)))
        except (Failed, ApiError) as error:
            left_out.append((number, spec, _why(error)))
        except Exception as error:                  # noqa: BLE001 - an answer of an odd shape
            left_out.append((number, spec, f"the website's answer was not as expected "
                                           f"({error.__class__.__name__}: {error})"))
    # One change per record: the second would be worked out against the record before
    # the first is made.
    owner, kept = {}, []
    for number, spec, change in ready:
        clash = next((owner[key] for key in sorted(change.keys) if key in owner), None)
        if clash is not None:
            left_out.append((number, spec, f"it touches the same record as change {clash}; put "
                                           "both in one change, or in a later batch"))
            continue
        owner.update({key: number for key in change.keys})
        kept.append((number, spec, change))
    together = [item for item in kept if item[1]["action"] in TOGETHER]
    refused = check_changes(site, together) if together else {}
    older = refused is None                         # it cannot make changes together
    if older:
        together, refused = [], {}
    left_out += [(number, spec, refused[number]) for number, spec, _ in kept if number in refused]
    left_out.sort(key=lambda item: item[0])
    ready = [item for item in kept if item[0] not in refused]
    together = [item for item in together if item[0] not in refused]
    singly = [item for item in ready if item not in together]
    code = plan_code(ready, together)

    for number, spec, change in ready:
        change.show(f"{number}. {spec['action']}: ")
    if left_out:
        say()
        say(f"Cannot be made, so left out ({len(left_out)}):")
        for number, spec, why in left_out:
            say(f"  {number}. {_label(spec)}: {why}")
    if not ready:
        raise Failed("None of the changes in the batch can be made. Nothing was changed.")
    say()
    if together:
        say(f"Together, all of them or none: {_numbers(n for n, _, _ in together)}.")
    if singly:
        say(("Then ONE" if together else "ONE") + " AT A TIME, stopping at the first refusal, with "
            f"those before it made: {_numbers(n for n, _, _ in singly)}."
            + (" This website is older than this script and cannot make changes together."
               if older else ""))
    summary = {"plan": code, "changes": [{"number": n, "action": s["action"], "request": c.body,
                                          "shown": [c.title, *c.lines]} for n, s, c in ready],
               "together": [n for n, _, _ in together], "one_at_a_time": [n for n, _, _ in singly],
               "left_out": [{"number": n, "label": _label(s), "why": w} for n, s, w in left_out]}
    if not args.apply:
        say()
        say(f"{len(ready)} change(s) would be made. Nothing was changed. To make them all, run "
            f"the same command with --apply --plan {code}.")
        return {"dry_run": True, **summary} if args.json else None

    _check_plan(args, code, "the batch")
    say()
    made, results = [], []
    if together:
        _check_window()
        answers = send_together(site, together, singly)
        for number, spec, change in together:
            made.append(number)
            results.append({"number": number, "answer": answers.get(number)})
            if number in answers:
                say(f"{number}. {change.done(answers[number])}")
    for position, (number, spec, change) in enumerate(singly):
        try:
            _check_window()
            result = site.call(change.method, change.path, change.body)
        except (Failed, ApiError) as error:
            rest = [n for n, _, _ in singly[position + 1:]]
            unknown = isinstance(error, Unanswered)
            not_made = ([] if unknown else [number]) + rest
            raise Failed(f"Stopped at change {number} ({_label(spec)}): {_why(error)}\n"
                         f"Made: {_numbers(made)}."
                         + (f" Unknown: {number}." if unknown else "")
                         + f" Not made: {_numbers(not_made)}."
                         + " Run the batch's dry run again: the changes already made show as "
                         "changed or gone.") from None
        made.append(number)
        results.append({"number": number, "answer": result})
        say(f"{number}. {change.done(result)}")
    say(f"All {len(made)} change(s) made under your handle.")
    return {"plan": code, "made": results} if args.json else None


def send_together(site, together, later) -> dict:
    """Make these changes in one request: {number: the website's answer}, or Failed with
    what became of them. {} when they were made but the answer was lost. `later` are the
    changes that would have followed."""
    body = _batch_body(together, False)
    batch_id = body["batch_id"]
    say(f"Sending {len(together)} change(s) as batch {batch_id}. This can take a few minutes; do "
        f"not run it again meanwhile. If it is cut off: `batch-status {batch_id}`.")
    nothing = f"Made: none. Not made: {_numbers(n for n, _, _ in [*together, *later])}."
    try:
        answer = site.call("POST", BATCH_PATH, body)
        return {made["number"]: made for made in answer["made"]}
    except ApiError as error:
        if error.status in (404, 405):
            raise Failed("The website can no longer make changes together. Nothing was changed: run "
                         "the batch's dry run again, and show it before applying.") from None
        # A request a proxy sent on twice: the second one's answer says nothing about the
        # first, which is made or still being made.
        if error.code not in ("already_applied", "already_running"):
            labels = {number: _label(spec) for number, spec, _ in together}
            why = [f"  {r['number']}. {labels.get(r['number'], '?')}: {_message(r)}"
                   for r in (error.detail.get("refused") or [] if error.code else [])]
            raise Failed("\n".join([error.describe(), *why, nothing,
                                    "Run the batch's dry run again for a new plan code."])) from None
    except (Failed, KeyError, TypeError):           # no answer, or not one of the website's
        pass
    say(f"The website's answer did not arrive. Asking it what became of the batch, for up to "
        f"{POLL_FOR // 60} minutes.")
    became = batch_outcome(site, batch_id)
    if became == "applied":
        say(f"The batch was made, all of it: {_numbers(n for n, _, _ in together)}. Its answer, with any "
            "warnings, is lost; `show` has each record's log.")
        return {}
    if became == "not_applied":
        raise Failed(f"The batch was not made. {nothing} Run its dry run again.")
    raise Failed(f"It is not known whether the batch was made. Unknown: {_numbers(n for n, _, _ in together)}. "
                 f"Not made: {_numbers(n for n, _, _ in later)}.\nAsk again with `batch-status {batch_id}`, "
                 "and do not run the batch again before it says.")


def batch_outcome(site, batch_id: str) -> str:
    """Ask until the website says what became of a batch: applied, not_applied or, after
    POLL_FOR seconds, unknown. not_applied counts only when it is said twice in a row: a
    request can still be on its way the first time."""
    until, said = time.monotonic() + POLL_FOR, None
    while time.monotonic() < until:
        time.sleep(POLL_EVERY)
        try:
            status = site.call("GET", f"{BATCH_PATH}/{batch_id}", timeout=POLL_TIMEOUT).get("status")
        except (Failed, ApiError, AttributeError):
            status = None
        if status == "applied" or status == said == "not_applied":
            return status
        said = status
    return "unknown"


def cmd_batch_status(site, args):
    try:
        answer = site.call("GET", f"{BATCH_PATH}/{_path(args.batch_id)}")
    except ApiError as error:
        if error.status == 404:
            raise Failed("This website is older than this script: it makes no changes together, so "
                         "it has no batches.") from None
        raise
    if args.json:
        return answer
    status, counts = answer.get("status"), answer.get("counts") or {}
    if status == "applied":
        say(f"Batch {args.batch_id} was made, all of it: by {answer.get('applied_by')}, "
            f"{str(answer.get('applied_at'))[:16]} UTC. {counts.get('edits', 0)} edit(s), "
            f"{counts.get('type_changes', 0)} type change(s), {counts.get('exclusions', 0)} exclusion(s).")
    elif status == "running":
        say(f"Batch {args.batch_id} is still being made. Ask again in a minute.")
    else:
        say(f"Batch {args.batch_id} was not made: none of its changes were saved. (If it was sent only "
            "a moment ago, ask again in a minute.)")


# ── entry point ───────────────────────────────────────────────────────────────

def parser() -> argparse.ArgumentParser:
    top = argparse.ArgumentParser(
        prog="flora_admin.py", description="Change FLoRA records as yourself, through the "
        "FLoRA validation website. Changes only show what they would do without --apply.")
    top.add_argument("--env", default=".env", help="the .env file with FLORA_ADMIN_HANDLE and "
                     "FLORA_ADMIN_PASSWORD (default: ./.env)")
    top.add_argument("--json", action="store_true", help="print the server's answers as JSON")
    commands = top.add_subparsers(dest="command", required=True)

    def command(name, fn, help_text, write=False):
        sub = commands.add_parser(name, help=help_text, description=help_text)
        sub.set_defaults(fn=fn)
        if write:
            sub.add_argument("--apply", action="store_true", help="make the change")
            sub.add_argument("--plan", metavar="CODE", help="with --apply: the plan code the "
                             "dry run printed; refused if anything it showed changed since")
        return sub

    command("whoami", cmd_whoami, "check the sign-in")
    sub = command("find", cmd_find, "search the FLoRA tab by DOI, title or ID")
    sub.add_argument("text")
    sub.add_argument("--limit", type=int, default=20)
    sub = command("show", cmd_show, "one record: fields, corrections and change log")
    sub.add_argument("id")
    sub = command("exclusions", cmd_exclusions, "records excluded in the FLoRA tab")
    sub.add_argument("--history", action="store_true", help="also every exclude and restore")

    sub = command("batch-status", cmd_batch_status, "whether a batch was made")
    sub.add_argument("batch_id", metavar="BATCH-ID")

    sub = command("edit", cmd_change, "correct fields of a record", write=True)
    sub.add_argument("id")
    sub.add_argument("--set", action="append", metavar="FIELD=VALUE")
    sub.add_argument("--revert", action="append", metavar="FIELD",
                     help="drop the correction, back to what the build gives")
    sub.add_argument("--note")
    sub = command("change-type", cmd_change, "replication <-> reproduction", write=True)
    sub.add_argument("id")
    sub.add_argument("--to", required=True, choices=["replication", "reproduction"])
    sub.add_argument("--set", action="append", metavar="FIELD=VALUE")
    sub.add_argument("--note")
    sub = command("exclude", cmd_change, "take a record out of FLoRA", write=True)
    sub.add_argument("id")
    sub.add_argument("--scope", choices=list(SCOPES), default="pair",
                     help="record: this record only, whatever its sources; pair (the default) "
                          "or paper: entry-sheet records only")
    sub.add_argument("--reason")
    sub = command("restore-exclusion", cmd_change, "undo an exclusion", write=True)
    sub.add_argument("exclusion_id")
    sub.add_argument("--note")
    sub = command("withdraw", cmd_change, "withdraw a record added by hand", write=True)
    sub.add_argument("ref", metavar="MAN-ID")
    sub.add_argument("--reason")
    sub = command("restore-withdrawn", cmd_change, "bring back a withdrawn one",
                  write=True)
    sub.add_argument("ref", metavar="MAN-ID")
    sub.add_argument("--note")
    sub = command("batch", cmd_batch, "several changes with one dry run and one --apply",
                  write=True)
    sub.add_argument("file", help="a JSON list of changes (see the top of this script)")
    return top


def main(argv=None) -> int:
    global OUT
    args = parser().parse_args(argv)
    if not hasattr(args, "apply"):
        args.apply = False
    OUT = sys.stderr if args.json else sys.stdout
    site = None
    try:
        # What is asked is checked before signing in, so a bad request sends nothing.
        if args.command == "batch":
            args.specs = read_batch(args.file)
        elif args.command in ACTIONS:
            args.spec = spec_from_args(args)
        elif args.command == "batch-status":
            try:
                args.batch_id = str(uuid.UUID(args.batch_id))
            except ValueError:
                raise Failed(f"{args.batch_id} is not a batch ID: `batch --apply` prints it when it "
                             "sends the batch.") from None
        config = settings(args.env)
        site = Site(config["url"])
        site.sign_in(config["handle"], config["password"])
        answer = args.fn(site, args)
        if args.json and answer is not None:
            print(json.dumps(answer, indent=2, ensure_ascii=False, default=str), flush=True)
        return 0
    except ApiError as error:
        say(error.describe())
        return 1
    except Failed as error:
        say(str(error))
        return 1
    except Exception as error:                      # noqa: BLE001 - say it, without a traceback
        say(f"Stopped: the website's answer was not as expected ({error.__class__.__name__}: "
            f"{error}). If a change was being sent, check with `show` or `exclusions`.")
        return 1
    finally:
        if site is not None:
            site.close()


if __name__ == "__main__":
    sys.exit(main())
