"""flora_registry.py — stable, citable ids for rows of the FLoRA product.

The id a FLoRA row carries is the source record's own display_id (REPL-000397,
FRED-000001, VAL-000012), copied once and pinned — one namespace shared with the
Source Records tab, and stable even when the dedup survivor changes underneath it.

`transform_sources.build()` is a pure function of source_records: it derives
outcomes, cleans DOIs and deduplicates on every run. Reproducible, but anonymous —
nothing in a produced row can be cited, and nothing links it back to the record it
came from. This module supplies both, and is the only thing that writes to
`flora_records`.

IDENTITY FOLLOWS PROVENANCE, NOT CONTENT
----------------------------------------
A FLoRA row is "the same record" when it derives from the same source_records row.
Not when its doi_o|doi_r key matches — that key changes the moment a reviewer
corrects a DOI, which would silently mint a new id for a record that has not
changed. source_records ids are UUIDs on an insert-only table, so they are the one
thing in the system that genuinely does not move.

THE SURVIVOR CAN CHANGE
-----------------------
The transform collapses duplicates and keeps the first row by display_id. A
reviewer ruling that survivor a duplicate promotes a different row to survivor —
same paper, same FLoRA record, different primary source id. So matching falls back
to any overlap between the row's source ids (survivor + absorbed) and those an
existing flora_record already claims, and re-points the record rather than issuing
a new id.

RETIREMENT, NEVER DELETION
--------------------------
A row that stops appearing (excluded, ruled a duplicate, merged away) is stamped
`retired_at`. Ids are never reused and rows are never deleted: a published id must
keep resolving to what it meant, even when the record behind it is gone.

Usage:
    python flora_registry.py            # refresh
    python flora_registry.py --dry-run  # report, write nothing
"""
import argparse
import os
import sys

import psycopg2
import psycopg2.extras
from dotenv import load_dotenv

from console_encoding import use_utf8_output
from pipeline_logging import start as start_logging
import transform_sources

load_dotenv()
use_utf8_output()

def _mint_ids(cur, source_ids: list, taken: set) -> dict:
    """flora_id for each new row: the source record's own display_id, pinned.

    There is no separate FLORA- series. The id a FLoRA row carries is the id already
    visible in the Source Records tab — REPL-000397, FRED-000001, VAL-000012 — so
    there is one namespace to learn instead of two, and tracing a published row back
    needs no lookup table.

    "Pinned" is the whole point: the id is copied ONCE, at first assignment, and then
    lives in flora_records. It does not follow the primary source record afterwards.
    If a reviewer rules the survivor a duplicate and a different row is promoted, the
    record keeps the id it was published under and only `primary_source_record_id`
    moves. Reading display_id live instead would change 207 rows' identity on a
    reviewer's decision, which is what an id must never do.

    Collisions are possible but rare, and only via that same route: record R pins
    REPL-000001 and later re-points elsewhere, then REPL-000001 returns as its own
    row (a reviewer ruled it 'distinct'). The display_id is then already spoken for,
    so the newcomer takes a -R2 suffix rather than colliding on the unique index or
    silently stealing an id someone may have cited.
    """
    if not source_ids:
        return {}
    cur.execute(
        "SELECT record_id::text AS record_id, display_id FROM source_records "
        "WHERE record_id = ANY(%s::uuid[])",
        (source_ids,),
    )
    display = {r["record_id"]: r["display_id"] for r in cur.fetchall()}

    minted = {}
    for source_id in source_ids:
        base = display.get(source_id) or f"UNKNOWN-{source_id[:8]}"
        candidate, n = base, 1
        while candidate in taken:
            n += 1
            candidate = f"{base}-R{n}"
        taken.add(candidate)
        minted[source_id] = candidate
    return minted


def _load_existing(cur) -> tuple:
    """Returns (by_primary, by_any_source). The second maps EVERY source id a
    record has claimed to its candidate records, so a changed survivor is still
    recognised after multiple changes. Candidates prefer active, earlier records;
    a split can leave several records with overlapping historical provenance."""
    cur.execute(
        """
        SELECT flora_record_id::text AS flora_record_id, flora_id,
               primary_source_record_id::text AS primary_source_record_id,
               -- ::text[] is load-bearing. psycopg2 has no uuid[] parser registered,
               -- so a bare uuid[] arrives as the raw '{a,b}' STRING — and iterating
               -- that yields single characters, silently producing a by_any index of
               -- punctuation. Every survivor change then looked like a brand-new
               -- record and minted a fresh id.
               merged_source_record_ids::text[] AS merged_source_record_ids,
               historical_source_record_ids::text[] AS historical_source_record_ids,
               retired_at
        FROM flora_records
        ORDER BY (retired_at IS NOT NULL), export_position NULLS LAST,
                 first_seen_at, flora_id
        """
    )
    by_primary, by_any = {}, {}
    for row in cur.fetchall():
        record = dict(row)
        by_primary[record["primary_source_record_id"]] = record
        claims = [record["primary_source_record_id"],
                  *(record["merged_source_record_ids"] or []),
                  *(record.get("historical_source_record_ids") or [])]
        for sid in dict.fromkeys(str(sid) for sid in claims):
            by_any.setdefault(sid, []).append(record)
    return by_primary, by_any


def backfill_source_history(cur, verbose: bool = True) -> int:
    """Seed past days from source_records.first_seen_at.

    Genuine history, not a reconstruction: source_records is insert-only and every
    row carries the timestamp it first landed, so the cumulative count on any past
    date is exactly what the table held that day.

    `total_rows` is left NULL for these days on purpose. The product's size then
    cannot be recovered — the exclusion and dedup rules that yield today's number
    did not exist — and inventing a curve would be worse than showing none.

    ON CONFLICT DO NOTHING: a day we actually recorded is never overwritten by a
    seeded estimate.
    """
    cur.execute(
        """
        INSERT INTO flora_dataset_history (recorded_on, source_rows)
        SELECT day, SUM(COUNT(*)) OVER (ORDER BY day)
        FROM (
            SELECT (first_seen_at AT TIME ZONE 'UTC')::date AS day FROM source_records
        ) t
        GROUP BY day
        ORDER BY day
        ON CONFLICT (recorded_on) DO NOTHING
        """
    )
    seeded = cur.rowcount
    if verbose and seeded:
        print(f"  history: seeded {seeded} past day(s) from source_records")
    return seeded


def has_measured_by(cur) -> bool:
    """Whether flora_dataset_history has its measured_by column yet. db_schema.sql
    adds it when the deployed site starts; the nightly job runs from the repository
    and can reach the database before that."""
    cur.execute("""SELECT 1 FROM pg_attribute
                   WHERE attrelid = to_regclass('flora_dataset_history')
                     AND attname = 'measured_by' AND NOT attisdropped""")
    return cur.fetchone() is not None


def record_history(cur, frame, verbose: bool = True) -> dict:
    """One row per day for the dataset-size chart, upserted.

    Recorded here rather than in transform_sources.build() because the build is
    read-only — and because refresh() already has the complete frame, so this
    costs a single INSERT rather than a second two-second build.

    Counted with the corrections made to FLoRA records applied, as the export is: a
    row with no title of its own is published once a correction supplies one.
    """
    if not frame.empty and "source_record_id" in frame.columns:
        import flora_edits                          # local: flora_edits imports transform_sources
        frame = flora_edits.apply(cur, attach_ids(cur, frame))
    frame = transform_sources.drop_untitled(frame)
    total = len(frame)
    replications = int((frame["type"] == "replication").sum()) if total else 0
    reproductions = int((frame["type"] == "reproduction").sum()) if total else 0

    cur.execute("SELECT COUNT(*) AS n FROM source_records")
    source_rows = cur.fetchone()["n"]

    # Without the column every recorded total reads as the pipeline's anyway.
    column, value, update = ((", measured_by", ", 'pipeline'", "measured_by = 'pipeline',")
                             if has_measured_by(cur) else ("", "", ""))
    cur.execute(
        f"""
        INSERT INTO flora_dataset_history
            (recorded_on, total_rows, replications, reproductions, source_rows{column})
        VALUES ((NOW() AT TIME ZONE 'UTC')::date, %s, %s, %s, %s{value})
        ON CONFLICT (recorded_on) DO UPDATE SET
            total_rows = EXCLUDED.total_rows,
            replications = EXCLUDED.replications,
            reproductions = EXCLUDED.reproductions,
            source_rows = EXCLUDED.source_rows,
            {update}
            recorded_at = NOW()
        """,
        (total, replications, reproductions, source_rows),
    )
    if verbose:
        print(f"  history: {total} row(s) recorded for today "
              f"({replications} replication, {reproductions} reproduction)")
    return {"total_rows": total, "replications": replications,
            "reproductions": reproductions, "source_rows": source_rows}


def refresh(cur, dry_run: bool = False, verbose: bool = True, *, frame=None) -> dict:
    """Register a complete transform, optionally reusing the caller's build.

    A caller supplying ``frame`` must hold the registry table lock before
    building it, so another refresh cannot overtake that snapshot. The normal
    CLI path acquires the lock and builds here.
    """
    def say(*args):
        if verbose:
            print(*args)

    # Serialize before reading existing claims or allocating IDs. Locking only
    # during register_order lets concurrent refreshes both mint from stale state.
    cur.execute("LOCK TABLE flora_records IN SHARE ROW EXCLUSIVE MODE")
    if frame is None:
        frame = transform_sources.build(cur, verbose=False)
    if frame.empty:
        say("  transform produced no rows — nothing to register")
        return {"rows": 0, "assigned": 0, "rematched": 0, "unchanged": 0, "retired": 0}

    merged_map = frame.attrs.get("merged_record_ids", {})
    key_map = frame.attrs.get("dedup_key", {})
    by_primary, by_any = _load_existing(cur)

    # A group can split after a duplicate is ruled distinct. Reserve every
    # surviving primary's record before looking through absorbed source IDs:
    # otherwise an earlier row can steal a later primary's published identity.
    primary_matches = {source_id: by_primary[source_id]
                       for source_id in frame["source_record_id"]
                       if source_id in by_primary}
    reserved_records = {record["flora_record_id"] for record in primary_matches.values()}

    assigned = rematched = unchanged = 0
    seen_flora_records = set()
    to_create, to_update, to_rematch = [], [], []

    for source_id in frame["source_record_id"]:
        merged = [str(m) for m in (merged_map.get(source_id) or [])]
        existing = primary_matches.get(source_id)
        if existing is None:
            # Survivor changed: find a record already claiming any of these ids.
            for candidate_id in [source_id, *merged]:
                for candidate in by_any.get(candidate_id, []):
                    if (candidate["flora_record_id"] not in reserved_records
                            and candidate["flora_record_id"] not in seen_flora_records):
                        existing = candidate
                        break
                if existing is not None:
                    break
            if existing is not None:
                rematched += 1

        if existing is None:
            to_create.append((source_id, merged, key_map.get(source_id)))
            assigned += 1
        else:
            seen_flora_records.add(existing["flora_record_id"])
            update = (merged, key_map.get(source_id), existing["flora_record_id"])
            if source_id == existing["primary_source_record_id"]:
                to_update.append(update)
            else:
                to_rematch.append((source_id, *update))
            unchanged += 1

    retired = [r["flora_record_id"] for r in by_primary.values()
               if r["flora_record_id"] not in seen_flora_records and r["retired_at"] is None]

    say(f"  transform rows:   {len(frame)}")
    say(f"  new ids to issue: {assigned}")
    say(f"  re-matched after a survivor change: {rematched}")
    say(f"  already registered: {unchanged - rematched}")
    say(f"  to retire: {len(retired)}")

    if dry_run:
        say("\n[dry-run] nothing written")
        return {"rows": len(frame), "assigned": assigned, "rematched": rematched,
                "unchanged": unchanged, "retired": len(retired)}

    if to_create:
        # Every id ever issued, live or retired — a retired one is still spoken for,
        # because it may already have been published.
        taken = {r["flora_id"] for r in by_primary.values()}
        minted = _mint_ids(cur, [source_id for source_id, _, _ in to_create], taken)
        psycopg2.extras.execute_batch(
            cur,
            """
            INSERT INTO flora_records
                (flora_id, primary_source_record_id, merged_source_record_ids, dedup_key)
            VALUES (%s, %s, %s::uuid[], %s)
            """,
            [(minted[source_id], source_id, merged, key)
             for source_id, merged, key in to_create],
        )

    if to_update or to_rematch:
        # last_seen_at moves every run; retired_at clears because a row that came
        # back is live again and must keep the id it was published under.
        # Naming a unique key in SET requests a stronger tuple lock for the
        # identity trigger, even when its value stays the same. That conflicts
        # with the foreign-key check on inserts into flora_record_changes.
        update_sql = """
            UPDATE flora_records
               SET {primary}
                   merged_source_record_ids = %s::uuid[],
                   -- SET expressions read the old row. Keep its previous
                   -- primary and absorbed sources even when neither survives
                   -- the current transform, so a later return keeps its ID.
                   historical_source_record_ids = ARRAY(
                       SELECT DISTINCT sid FROM unnest(
                           historical_source_record_ids
                           || ARRAY[primary_source_record_id]
                           || merged_source_record_ids
                       ) AS prior(sid)
                   ),
                   dedup_key = %s,
                   last_seen_at = NOW(),
                   retired_at = NULL
             WHERE flora_record_id = %s
        """
        if to_update:
            psycopg2.extras.execute_batch(cur, update_sql.format(primary=""), to_update)
        if to_rematch:
            psycopg2.extras.execute_batch(
                cur, update_sql.format(primary="primary_source_record_id = %s,"), to_rematch)

    if retired:
        psycopg2.extras.execute_batch(
            cur,
            "UPDATE flora_records SET retired_at = NOW() WHERE flora_record_id = %s",
            [(rid,) for rid in retired],
        )

    from final_export import register_order
    register_order(cur, frame)
    backfill_source_history(cur, verbose=verbose)
    record_history(cur, frame, verbose=verbose)

    return {"rows": len(frame), "assigned": assigned, "rematched": rematched,
            "unchanged": unchanged, "retired": len(retired)}


def attach_ids(cur, frame):
    """Add the registered flora_id to an already-built frame, without writing.

    The read path (the FLoRA tab and its export) uses this: it must never assign an
    id as a side effect of someone opening a page. A row with no id yet shows blank
    until the next refresh.
    """
    if frame.empty:
        return frame
    cur.execute(
        "SELECT primary_source_record_id::text AS sid, flora_id, export_id, export_position FROM flora_records"
    )
    records = [dict(r) for r in cur.fetchall()]
    mapping = {r["sid"]: r["flora_id"] for r in records}
    frame = frame.copy()
    frame["flora_id"] = frame["source_record_id"].map(mapping)
    for column in ("export_id", "export_position"):
        frame[column] = frame["source_record_id"].map({r["sid"]: r.get(column) for r in records})
    return frame


def main() -> int:
    start_logging("flora-registry")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true",
                        help="report what would change; write nothing")
    args = parser.parse_args()

    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        print("DATABASE_URL is not set", file=sys.stderr)
        return 2

    print("=== FLoRA record registry ===")
    conn = psycopg2.connect(database_url)
    conn.autocommit = False
    try:
        with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            stats = refresh(cur, dry_run=args.dry_run)
        if not args.dry_run:
            conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    print(f"\n  registered: {stats['rows']} row(s); "
          f"{stats['assigned']} new id(s), {stats['retired']} retired")
    print("=== done ===")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
