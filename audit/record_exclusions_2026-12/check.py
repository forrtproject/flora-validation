"""Read-only check of "This record only" exclusions, after deploying them (2026-12).

The FLoRA tab's Exclude from FLoRA gained a third scope, "This record only"
(flora_exclusions.py): one transform_exclusions row per source row a record is built
from, keyed on source_record_id (and, for a row validated on the website, on its
entry, entry_record_id), which the build drops first (transform_sources.py, step 0).
db_schema.sql adds the two columns, two partial unique indexes and a named CHECK,
transform_exclusions_keyed, in place of the old unnamed one.

This script only reads. It opens a read-only transaction, confirms that
transaction_read_only is on, and prints ids and counts: no DOI, no title, no
handle. It checks:

  1. the schema: both columns are uuid, transform_exclusions_keyed exists and the
     old CHECK is gone, both unique indexes exist, and row-level security is on for
     transform_exclusions and flora_exclusion_log;
  2. the rows: counts by kind (record, pair, paper) and by who added them (the
     nightly sync's three names, or an admin); none of the record rows is under a
     sync name, names a source row that does not exist, or names an entry that is not
     its validated row's;
  3. each record exclusion (one per FLoRA ID and time): whether its record is
     retired in the registry and in the public data, and that no live FLoRA record
     is built on one of its rows once a pipeline run has passed since;
  4. one `excluded` row in flora_exclusion_log with scope `record` per exclusion;
  5. the counts of the nightly sync's rows (sheet, notebook, notebook-cos). With
     --counts FILE the first run saves them there and later runs compare.

It imports nothing from the repository. DATABASE_URL is read from the .env file
given with --env and never printed. Exit code 0: nothing unexpected; 1: something
is listed under "Unexpected"; 2: it could not run.

usage: python audit/record_exclusions_2026-12/check.py --env PATH [--counts FILE]
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

import psycopg2
from psycopg2.extras import RealDictCursor

SYNCED = ("sheet", "notebook", "notebook-cos")
COLUMNS = ("source_record_id", "entry_record_id")
CHECK_NAME = "transform_exclusions_keyed"
INDEXES = {"idx_transform_exclusions_source_record": "source_record_id",
           "idx_transform_exclusions_entry_record": "entry_record_id"}
# The CHECK the table was created with, as pg_get_constraintdef writes it, without
# brackets and spaces.
OLD_CHECK = "CHECKdoi_rISNOTNULLORurl_rISNOTNULL"


def database_url(path: str) -> str:
    """DATABASE_URL from a .env file. Never printed."""
    try:
        lines = Path(path).read_text(encoding="utf-8-sig").splitlines()
    except OSError as error:
        raise SystemExit(f"Cannot read {path}: {error.strerror or error}.")
    for line in lines:
        line = line.strip()
        if line.startswith("export "):
            line = line[len("export "):].strip()
        if not line.startswith("DATABASE_URL="):
            continue
        value = line.split("=", 1)[1].strip()
        if value[:1] in ("'", '"'):
            value = value[1:value.index(value[0], 1)] if value[0] in value[1:] else value[1:]
        else:
            value = value.split(" #", 1)[0].strip()
        if value:
            return value
    raise SystemExit(f"No DATABASE_URL in {path}.")


def connect(url: str):
    """A read-only transaction, confirmed by the server."""
    connection = psycopg2.connect(url, connect_timeout=20)
    connection.set_session(readonly=True, autocommit=False)
    cur = connection.cursor(cursor_factory=RealDictCursor)
    cur.execute("SHOW transaction_read_only")
    if cur.fetchone()["transaction_read_only"] != "on":
        connection.close()
        raise SystemExit("The transaction is not read-only. Nothing was checked.")
    # The times it prints say UTC. Changes only this session, which a read-only
    # transaction allows.
    cur.execute("SET TIME ZONE 'UTC'")
    return connection, cur


def check_schema(cur, unexpected: list) -> bool:
    """Part 1. Whether the record columns are there (False: the website has not
    started on the new code yet, and parts 2 to 4 are skipped)."""
    print("1. Schema")
    cur.execute("""SELECT attname, format_type(atttypid, atttypmod) AS type FROM pg_attribute
                   WHERE attrelid = 'transform_exclusions'::regclass AND attname = ANY(%s)
                     AND NOT attisdropped""", (list(COLUMNS),))
    types = {row["attname"]: row["type"] for row in cur.fetchall()}
    for column in COLUMNS:
        print(f"   column {column}: {types.get(column, 'missing')}")
    if not types:
        print("   The columns are missing: the website has not applied db_schema.sql with "
              "this change yet.")
    for column, kind in types.items():
        if kind != "uuid":
            unexpected.append(f"column {column} is {kind}, not uuid")
    if types and set(types) != set(COLUMNS):
        unexpected.append("only one of the two columns exists")

    cur.execute("""SELECT conname, pg_get_constraintdef(oid) AS definition FROM pg_constraint
                   WHERE conrelid = 'transform_exclusions'::regclass AND contype = 'c'
                   ORDER BY conname""")
    checks = {row["conname"]: re.sub(r"[()\s]", "", row["definition"]) for row in cur.fetchall()}
    old = sorted(name for name, definition in checks.items() if definition == OLD_CHECK)
    print(f"   CHECK constraints: {', '.join(sorted(checks)) or 'none'}")
    if types:
        if CHECK_NAME not in checks:
            unexpected.append(f"{CHECK_NAME} is missing")
        if old:
            unexpected.append(f"the old CHECK is still there ({', '.join(old)})")
        if len(checks) != 1:
            unexpected.append(f"{len(checks)} CHECK constraints on transform_exclusions, not 1")

    cur.execute("""SELECT indexname, indexdef FROM pg_indexes
                   WHERE schemaname = 'public' AND tablename = 'transform_exclusions'""")
    indexes = {row["indexname"]: row["indexdef"] for row in cur.fetchall()}
    for name, column in INDEXES.items():
        definition = indexes.get(name)
        state = ("missing" if definition is None
                 else "unique, partial" if definition.startswith("CREATE UNIQUE INDEX")
                 and f"WHERE ({column} IS NOT NULL)" in definition else "NOT unique and partial")
        print(f"   index {name}: {state}")
        if types and state != "unique, partial":
            unexpected.append(f"index {name} is {state}")

    cur.execute("""SELECT relname, relrowsecurity FROM pg_class
                   WHERE oid IN ('transform_exclusions'::regclass, 'flora_exclusion_log'::regclass)
                   ORDER BY relname""")
    for row in cur.fetchall():
        print(f"   row-level security on {row['relname']}: {'on' if row['relrowsecurity'] else 'OFF'}")
        if not row["relrowsecurity"]:
            unexpected.append(f"row-level security is off on {row['relname']}")
    return bool(types)


def check_rows(cur, unexpected: list) -> None:
    """Part 2."""
    print("2. Rows of transform_exclusions")
    cur.execute("""SELECT CASE WHEN source_record_id IS NOT NULL THEN 'record'
                               WHEN doi_o IS NOT NULL THEN 'pair' ELSE 'paper' END AS kind,
                          CASE WHEN added_by = ANY(%s) THEN added_by ELSE 'an admin' END AS who,
                          COUNT(*) AS n
                   FROM transform_exclusions GROUP BY 1, 2 ORDER BY 1, 2""", (list(SYNCED),))
    for row in cur.fetchall():
        print(f"   {row['kind']:7} {row['who']:13} {row['n']}")
    cur.execute("""SELECT COUNT(DISTINCT added_by) AS n FROM transform_exclusions
                   WHERE source_record_id IS NOT NULL AND NOT (added_by = ANY(%s))""", (list(SYNCED),))
    print(f"   admins with record exclusions: {cur.fetchone()['n']}")

    cur.execute("""SELECT exclusion_id::text AS id FROM transform_exclusions
                   WHERE source_record_id IS NOT NULL AND added_by = ANY(%s) ORDER BY 1""",
                (list(SYNCED),))
    _none("record rows under a sync name", [row["id"] for row in cur.fetchall()], unexpected)
    cur.execute("""SELECT e.exclusion_id::text AS id FROM transform_exclusions e
                   WHERE e.source_record_id IS NOT NULL
                     AND NOT EXISTS (SELECT 1 FROM source_records s
                                     WHERE s.record_id = e.source_record_id)
                   ORDER BY 1""")
    _none("record rows naming no source row", [row["id"] for row in cur.fetchall()], unexpected)
    cur.execute("""SELECT e.exclusion_id::text AS id FROM transform_exclusions e
                   LEFT JOIN source_records s ON s.record_id = e.source_record_id
                   WHERE e.entry_record_id IS NOT NULL
                     AND (s.record_id IS NULL OR s.source <> 'validated'
                          OR lower(s.raw->>'record_id') IS DISTINCT FROM e.entry_record_id::text)
                   ORDER BY 1""")
    _none("entries that are not their validated row's", [row["id"] for row in cur.fetchall()],
          unexpected)


def _none(what: str, ids: list, unexpected: list) -> None:
    print(f"   {what}: {len(ids)}")
    if ids:
        unexpected.append(f"{what}: {', '.join(ids[:20])}" + (" and more" if len(ids) > 20 else ""))


def check_groups(cur, unexpected: list) -> None:
    """Parts 3 and 4."""
    cur.execute("SELECT MAX(last_seen_at) AS at FROM flora_records")
    last_run = cur.fetchone()["at"]
    cur.execute("""SELECT flora_id, export_id, added_at, COUNT(*) AS n,
                          array_agg(exclusion_id::text ORDER BY exclusion_id) AS ids
                   FROM transform_exclusions WHERE source_record_id IS NOT NULL
                   GROUP BY flora_id, export_id, added_at ORDER BY added_at, flora_id""")
    groups = [dict(row) for row in cur.fetchall()]
    print(f"3. Record exclusions: {len(groups)} (the registry last ran at "
          f"{last_run:%Y-%m-%d %H:%M} UTC)" if last_run else
          f"3. Record exclusions: {len(groups)} (the registry has not run)")
    for group in groups:
        # The rows it drops: its own source rows, and a validated row of one of its
        # entries that replaced one (a resolve in Entries since).
        cur.execute("""SELECT e.source_record_id AS row_id FROM transform_exclusions e
                       WHERE e.exclusion_id = ANY(%(ids)s::uuid[])
                       UNION
                       SELECT s.record_id FROM transform_exclusions e
                       JOIN source_records s ON s.source = 'validated' AND s.deleted_at IS NULL
                        AND lower(s.raw->>'record_id') = e.entry_record_id::text
                       WHERE e.exclusion_id = ANY(%(ids)s::uuid[])""", {"ids": group["ids"]})
        rows = [row["row_id"] for row in cur.fetchall()]
        cur.execute("""SELECT flora_id FROM flora_records
                       WHERE retired_at IS NULL
                         AND (primary_source_record_id = ANY(%(rows)s::uuid[])
                              OR merged_source_record_ids && %(rows)s::uuid[])
                       ORDER BY flora_id""", {"rows": rows})
        live = [row["flora_id"] for row in cur.fetchall()]
        cur.execute("SELECT retired_at FROM flora_records WHERE flora_id = %s", (group["flora_id"],))
        registry = cur.fetchone()
        cur.execute("SELECT retired_at FROM flora_data WHERE id = %s", (group["export_id"],))
        public = cur.fetchone()
        ran = bool(last_run and last_run > group["added_at"])

        def state(found):
            return ("not there" if found is None else
                    "retired" if found["retired_at"] is not None else "live")
        print(f"   {group['flora_id']} ({group['export_id']}), excluded "
              f"{group['added_at']:%Y-%m-%d %H:%M} UTC, {group['n']} row(s): registry "
              f"{state(registry)}, public data {state(public)}"
              + ("" if ran else "; no pipeline run since, so it waits for the next one"))
        if ran:
            if state(registry) == "live":
                unexpected.append(f"{group['flora_id']} is still live in the registry after a run")
            if live:
                unexpected.append(f"live records built on rows excluded with {group['flora_id']}: "
                                  + ", ".join(live))
        cur.execute("""SELECT COUNT(*) AS n FROM flora_exclusion_log
                       WHERE action = 'excluded' AND scope = 'record' AND flora_id = %s
                         AND done_at = %s""", (group["flora_id"], group["added_at"]))
        logged = cur.fetchone()["n"]
        if logged != 1:
            unexpected.append(f"{group['flora_id']}: {logged} 'excluded' rows in "
                              "flora_exclusion_log for it, not 1")
    cur.execute("SELECT COUNT(*) AS n FROM flora_exclusion_log WHERE scope = 'record'")
    print(f"4. flora_exclusion_log rows with scope record: {cur.fetchone()['n']} "
          "(one 'excluded' row per exclusion above, and one per restore)")


def check_sync_counts(cur, counts_file: "str | None", unexpected: list) -> None:
    """Part 5."""
    cur.execute("""SELECT added_by, COUNT(*) AS n FROM transform_exclusions
                   WHERE added_by = ANY(%s) GROUP BY added_by""", (list(SYNCED),))
    counts = {name: 0 for name in SYNCED}
    counts.update({row["added_by"]: row["n"] for row in cur.fetchall()})
    print("5. The nightly sync's rows: " + ", ".join(f"{name} {n}" for name, n in counts.items()))
    if not counts_file:
        return
    path = Path(counts_file)
    if not path.exists():
        path.write_text(json.dumps(counts, indent=2) + "\n", encoding="utf-8")
        print(f"   saved to {path} to compare with later")
        return
    before = json.loads(path.read_text(encoding="utf-8"))
    changed = [f"{name} {before.get(name)} -> {n}" for name, n in counts.items() if before.get(name) != n]
    print("   the same as in " + str(path) if not changed else "   changed since " + str(path)
          + ": " + "; ".join(changed))
    if changed:
        unexpected.append("the nightly sync's rows changed (" + "; ".join(changed) + "); "
                          "a change to the Exclusions sheet also does this")


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--env", required=True, help="a .env file holding DATABASE_URL")
    parser.add_argument("--counts", metavar="FILE",
                        help="the sync's counts: saved there on the first run, compared after")
    args = parser.parse_args(argv)
    connection, cur = connect(database_url(args.env))
    unexpected = []
    try:
        print("Read-only transaction: transaction_read_only is on.")
        if check_schema(cur, unexpected):
            check_rows(cur, unexpected)
            check_groups(cur, unexpected)
        check_sync_counts(cur, args.counts, unexpected)
    finally:
        connection.rollback()
        connection.close()
    print()
    if unexpected:
        print("Unexpected:")
        for line in unexpected:
            print(f"  - {line}")
        return 1
    print("Nothing unexpected.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except psycopg2.Error as error:
        print(f"Stopped: the database refused a query ({error.__class__.__name__}). Nothing was "
              "written.")
        sys.exit(2)
