"""apps_script/Lock.gs keeps its own copy of sources.yml's accepted statuses and
enabled sheets, because it runs inside Google, not here. This keeps the copies
equal: a sheet locked by the wrong rule either blocks rows the import has not
taken yet or leaves imported rows open."""
import json
import re
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
LOCK = (ROOT / "apps_script" / "Lock.gs").read_text(encoding="utf-8")
REGISTRY = yaml.safe_load((ROOT / "sources.yml").read_text(encoding="utf-8"))


def _const(name: str) -> str:
    m = re.search(rf"^const {name} = (\[.*?\]);", LOCK, re.S | re.M)
    assert m, f"{name} not found in Lock.gs"
    return m.group(1)


def _as_json(js: str) -> list:
    """The two literals are plain: quoted strings, numbers, null, bare keys."""
    js = re.sub(r"//[^\n]*", "", js)
    js = js.replace("'", '"')
    js = re.sub(r"(\w+):", r'"\1":', js)
    js = re.sub(r",(\s*[}\]])", r"\1", js)
    return json.loads(js)


def test_accepted_statuses_match():
    assert _as_json(_const("LOCK_ACCEPTED")) == REGISTRY["accepted_values"]


def test_tabs_match_the_enabled_sources():
    tabs = _as_json(_const("LOCK_TABS"))
    got = sorted((t["gid"], t["headerRow"], t["idColumn"], t["statusColumn"]) for t in tabs)
    want = sorted(
        (s["gid"], (s.get("header_row") or 0) + 1, s["id_column"], s.get("validation_column") or None)
        for s in REGISTRY["sources"] if s.get("enabled")
    )
    assert got == want


def test_repository_copy_has_no_address():
    assert "@" not in _const("LOCK_EDITORS")
