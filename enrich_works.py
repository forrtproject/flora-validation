"""Bibliographic metadata and references for the website preparation pipeline.

OpenAlex supplies language, abstract and work identifiers. The supplied R caches
seed reference fields and citations; manual overrides have highest priority.
Uncached references use Crossref, DataCite, DOI content negotiation, OSF and
Unpaywall through bibliographic_helpers. Results share the PostgreSQL cache used
by the website, and transient provider failures are never cached as misses.

Usage:
    python enrich_works.py
    python enrich_works.py --dry-run
    python enrich_works.py --retry-missing
    python enrich_works.py --limit 200

Each run also asks OpenAlex again for the work id of cached keys that have none
(refresh_work_ids), so a paper OpenAlex indexes after its first lookup gains one.

Required environment variables:
    DATABASE_URL    — PostgreSQL connection string
Optional environment variables:
    OPENALEX_MAILTO — contact address for OpenAlex's polite pool
"""
import argparse
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

import psycopg2
import psycopg2.extras
from dotenv import load_dotenv

from console_encoding import use_utf8_output
from pipeline_logging import start as start_logging
import bibliographic_helpers as references

load_dotenv()
use_utf8_output()

API = "https://api.openalex.org/works"
MAILTO = os.environ.get("OPENALEX_MAILTO", "").strip()

# OpenAlex accepts up to 50 values in an OR filter.
BATCH = 50
TIMEOUT = 60
RETRIES = 3

# The polite pool allows 10 requests/second. One every 0.15s is well inside it and
# still finishes the whole corpus in under a minute of request time.
DELAY = 0.15

FIELDS = ("id,doi,title,display_name,publication_year,language,biblio,"
          "authorships,primary_location,open_access,best_oa_location,type,abstract_inverted_index")


class EnrichmentError(RuntimeError):
    """OpenAlex could not be reached or answered with an error."""


def _norm_doi(value) -> str:
    """Match transform_sources.clean_doi's output, which is what the join uses."""
    return references.normalise_key(value)


def _fetch_batch(dois: list) -> list:
    """One OpenAlex request for up to 50 DOIs."""
    filt = "doi:" + "|".join(dois)
    # per-page above BATCH: one DOI can match several OpenAlex works (versions,
    # duplicates), so 50 DOIs can return more than 50 works. A page of 50 would drop
    # the overflow, and a DOI whose only match fell off would be cached as a miss.
    url = (f"{API}?filter={urllib.parse.quote(filt, safe='|:/().-_')}"
           f"&per-page=200&select={FIELDS}&mailto={MAILTO}")
    last = None
    for attempt in range(RETRIES):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "flora-validation/1.0"})
            with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
                return json.loads(resp.read()).get("results", [])
        except Exception as exc:                       # noqa: BLE001 - see below
            # Deliberately broad: a truncated response raises IncompleteRead or
            # ConnectionResetError, neither of which is a URLError, and letting one
            # escape would abort a run that is 90 batches in.
            last = exc
            if attempt < RETRIES - 1:
                time.sleep(2 ** attempt)
    raise EnrichmentError(f"OpenAlex request failed after {RETRIES} attempts: {last}")


# ── shaping one work ──────────────────────────────────────────────────────────

def _authors(work: dict) -> "str | None":
    names = [
        (a.get("author") or {}).get("display_name")
        for a in (work.get("authorships") or [])
    ]
    names = [n for n in names if n]
    return "; ".join(names) or None


def _authors_json(work: dict) -> "str | None":
    """The structured author list, each author's ORCID kept where OpenAlex has one."""
    items = []
    for authorship in work.get("authorships") or []:
        author = authorship.get("author") or {}
        name = author.get("display_name")
        if name:
            items.append({**references._plain_author(name), "orcid": author.get("orcid")})
    return references.author_fields(items)["authors_json"]


def reconstruct_abstract(index) -> "str | None":
    if not isinstance(index, dict) or not index:
        return None
    words = {position: word for word, positions in index.items()
             for position in (positions or []) if isinstance(position, int)}
    return " ".join(str(words[position]) for position in sorted(words)) or None


def _journal(work: dict) -> "str | None":
    source = (work.get("primary_location") or {}).get("source") or {}
    return source.get("display_name") or None


def _pages(biblio: dict) -> "str | None":
    first, last = biblio.get("first_page"), biblio.get("last_page")
    if first and last and first != last:
        return f"{first}-{last}"
    return first or last or None


def _oa_url(work: dict) -> "str | None":
    """Prefer a direct PDF, then the landing page, then OpenAlex's own oa_url.

    open_access.oa_url is frequently just https://doi.org/<doi>, which says the paper
    is open but adds nothing a reader does not already have — so it goes last.
    """
    best = work.get("best_oa_location") or {}
    return (best.get("pdf_url")
            or best.get("landing_page_url")
            or (work.get("open_access") or {}).get("oa_url")
            or None)


def _bibtex(work: dict, doi: str, row: dict) -> "str | None":
    """A BibTeX entry from the structured fields.

    Synthesised rather than fetched: CrossRef serves BibTeX one DOI per request, and
    the R pipeline already treats synthesis-from-fields as an acceptable fallback.
    Returns None without a title, because an entry with no title is not usable.
    """
    if not row.get("title"):
        return None
    key = doi.replace("/", "_").replace(".", "_")
    authors = (row.get("authors") or "").replace("; ", " and ")
    entry_type = "article" if (work.get("type") or "") == "article" else "misc"
    parts = [f"@{entry_type}{{{key},"]
    for field, value in (("title", row.get("title")), ("author", authors),
                         ("journal", row.get("journal")), ("year", row.get("year")),
                         ("volume", row.get("volume")), ("number", row.get("issue")),
                         ("pages", row.get("pages")),
                         ("doi", doi if references.is_doi(doi) else None),
                         ("url", "https://openalex.org/" + doi
                          if re.fullmatch(r"W\d+", doi) else None)):
        if value:
            # Braces in a title would unbalance the entry.
            safe = str(value).replace("{", "(").replace("}", ")")
            parts.append(f"  {field} = {{{safe}}},")
    parts.append("}")
    return "\n".join(parts)


def shape(work: dict) -> "dict | None":
    """OpenAlex work -> a work_metadata row. None if it carries no usable DOI."""
    doi = _norm_doi(work.get("doi"))
    if not doi:
        return None
    biblio = work.get("biblio") or {}
    row = {
        "doi": doi,
        "oa_work_id": (work.get("id") or "").rsplit("/", 1)[-1] or None,
        "title": work.get("title") or work.get("display_name") or None,
        "authors": _authors(work),
        "authors_json": _authors_json(work),
        "journal": _journal(work),
        "year": str(work["publication_year"]) if work.get("publication_year") else None,
        "volume": biblio.get("volume") or None,
        "issue": biblio.get("issue") or None,
        "pages": _pages(biblio),
        "language": work.get("language") or None,
        "oa_url": _oa_url(work),
        "abstract": reconstruct_abstract(work.get("abstract_inverted_index")),
        "work_type": work.get("type") or None,
    }
    row["bibtex_ref"] = _bibtex(work, doi, row)
    return row


# ── database ──────────────────────────────────────────────────────────────────

def dois_in_product(cur) -> list:
    """Every distinct cleaned DOI the FLoRA product references, both sides.

    Read from source_records rather than by running the transform: the transform is
    slower, and enrichment is keyed on the DOI alone — a row being deduplicated away
    does not change what its DOI resolves to. DOIs corrected on FLoRA records are
    added: the build joins metadata on those instead.
    """
    import flora_edits                              # local: it imports transform_sources
    corrected = flora_edits.identifier_values(cur, ("doi_o", "doi_r"))
    cur.execute(
        """
        SELECT DISTINCT doi FROM (
            SELECT doi_o AS doi FROM source_records
             WHERE duplicate_status IS DISTINCT FROM 'duplicate' AND deleted_at IS NULL
            UNION ALL
            SELECT doi_r FROM source_records
             WHERE duplicate_status IS DISTINCT FROM 'duplicate' AND deleted_at IS NULL
        ) t
        WHERE doi IS NOT NULL AND btrim(doi) <> ''
        """
    )
    seen, out = set(), []
    for value in [record["doi"] for record in cur.fetchall()] + corrected:
        # Cleaned the same way the transform cleans, so the join keys agree.
        from transform_sources import clean_doi
        doi = clean_doi(value)
        if doi and not doi.lower().startswith("dummy") and doi not in seen:
            seen.add(doi)
            out.append(doi)
    return out


def known_dois(cur, retry_missing: bool = False) -> set:
    # A type-only cache row has no bibliography yet. Do not let it suppress the
    # normal enrichment that will supply the title and references.
    sql = "SELECT doi FROM work_metadata WHERE (title IS NOT NULL OR oa_work_id IS NOT NULL OR not_found)"
    if retry_missing:
        sql += " AND NOT not_found"
    cur.execute(sql)
    return {r["doi"] for r in cur.fetchall()}


def _store(cur, rows: list) -> None:
    rows = [{"apa_ref": None, "abstract": None, "authors_json": None, "work_type": None,
             "metadata_source": "openalex", **row} for row in rows]
    psycopg2.extras.execute_batch(
        cur,
        """
        INSERT INTO work_metadata
            (doi, oa_work_id, title, authors, journal, year, volume, issue, pages,
             language, oa_url, bibtex_ref, apa_ref, abstract, authors_json,
             metadata_source, not_found, fetched_at, work_type, work_type_checked_at)
        VALUES (%(doi)s, %(oa_work_id)s, %(title)s, %(authors)s, %(journal)s, %(year)s,
                %(volume)s, %(issue)s, %(pages)s, %(language)s, %(oa_url)s,
                %(bibtex_ref)s, %(apa_ref)s, %(abstract)s, %(authors_json)s,
                %(metadata_source)s, FALSE, NOW(), %(work_type)s,
                CASE WHEN %(work_type)s IS NOT NULL THEN NOW() END)
        ON CONFLICT (doi) DO UPDATE SET
            oa_work_id = EXCLUDED.oa_work_id, title = EXCLUDED.title,
            authors = EXCLUDED.authors, journal = EXCLUDED.journal,
            year = EXCLUDED.year, volume = EXCLUDED.volume, issue = EXCLUDED.issue,
            pages = EXCLUDED.pages, language = EXCLUDED.language,
            oa_url = EXCLUDED.oa_url, bibtex_ref = EXCLUDED.bibtex_ref,
            apa_ref = COALESCE(EXCLUDED.apa_ref, work_metadata.apa_ref),
            abstract = COALESCE(EXCLUDED.abstract, work_metadata.abstract),
            authors_json = COALESCE(EXCLUDED.authors_json, work_metadata.authors_json),
            work_type = COALESCE(EXCLUDED.work_type, work_metadata.work_type),
            work_type_checked_at = CASE WHEN EXCLUDED.work_type IS NOT NULL THEN NOW()
                                       ELSE work_metadata.work_type_checked_at END,
            metadata_source = EXCLUDED.metadata_source,
            not_found = FALSE, fetched_at = NOW()
        """,
        rows,
    )


def _store_misses(cur, dois: list) -> None:
    """Recorded so a DOI OpenAlex genuinely lacks is not re-requested every night."""
    psycopg2.extras.execute_batch(
        cur,
        """
        INSERT INTO work_metadata (doi, not_found, metadata_source, fetched_at)
        VALUES (%s, TRUE, 'openalex', NOW())
        ON CONFLICT (doi) DO UPDATE SET not_found = TRUE, fetched_at = NOW()
        """,
        [(d,) for d in dois],
    )


def enrich(cur, dry_run: bool = False, retry_missing: bool = False,
           limit: int = 0, verbose: bool = True) -> dict:
    def say(*args):
        if verbose:
            print(*args)

    wanted = dois_in_product(cur)
    have = known_dois(cur, retry_missing)
    todo = [d for d in wanted if d not in have]
    if limit:
        todo = todo[:limit]

    say(f"  DOIs in the product: {len(wanted)}")
    say(f"  already cached:      {len(wanted) - len([d for d in wanted if d not in have])}")
    say(f"  to fetch:            {len(todo)}")

    if dry_run or not todo:
        if dry_run:
            say("\n[dry-run] nothing written")
        return {"wanted": len(wanted), "fetched": 0, "missing": 0, "todo": len(todo)}

    fetched = missing = 0
    for start in range(0, len(todo), BATCH):
        batch = todo[start:start + BATCH]
        works = _fetch_batch(batch)
        rows = [r for r in (shape(w) for w in works) if r]
        found = {r["doi"] for r in rows}
        absent = [d for d in batch if d not in found]

        if rows:
            _store(cur, rows)
        if absent:
            _store_misses(cur, absent)
        fetched += len(rows)
        missing += len(absent)

        done = min(start + BATCH, len(todo))
        say(f"    {done}/{len(todo)}  (+{len(rows)} found, {len(absent)} not in OpenAlex)")
        time.sleep(DELAY)

    return {"wanted": len(wanted), "fetched": fetched, "missing": missing,
            "todo": len(todo)}


# ── works that have no DOI, only an OpenAlex id ───────────────────────────────
#
# A port of augment_with_openalex_url_refs_r() in R/openalex_cache.R, which the
# notebook calls at Step 7b.
#
# Theses, working papers and conference reports frequently have no DOI, and the
# coding sheets record them as a plain OpenAlex link in url_r
# (https://openalex.org/W2186305685). Enrichment keyed on the DOI alone cannot see
# them, so those rows reach the product with no title, no authors and no year —
# and would be dropped outright by the notebook's title filter.
#
# They are cached in work_metadata under the identifier they were looked up with,
# so `doi` holds a W-id for these rows. The two namespaces cannot collide (a DOI
# always begins "10.") and metadata_source marks which is which.

WORK_ID_SOURCE = "openalex-workid"
WORK_ID_RE = re.compile(r"W\d{5,}")


def extract_work_id(value) -> "str | None":
    """The bare W-id from an OpenAlex URL, or from an already-bare id."""
    if value is None:
        return None
    match = WORK_ID_RE.search(str(value))
    return match.group(0) if match else None


def work_ids_in_product(cur) -> list:
    """W-ids referenced by a url column on a row whose DOI on that side is blank.

    Restricted to rows with no DOI on purpose: where a DOI exists it is the better
    key — it is what the rest of the pipeline joins on — and re-fetching the same
    work by a second identifier would only cost requests. URLs corrected on FLoRA
    records are added as they are.
    """
    import flora_edits                              # local: it imports transform_sources
    corrected = flora_edits.identifier_values(cur, ("url_o", "url_r"))
    # An OpenAlex link listed as an alternative identifier is a metadata key too
    # (transform_sources.join_metadata), whether a sheet or a correction put it there.
    alternatives = flora_edits.identifier_values(cur, ("alt_identifier_o", "alt_identifier_r"))
    cur.execute(
        """
        SELECT alt_identifier_o AS alt FROM source_records
         WHERE duplicate_status IS DISTINCT FROM 'duplicate' AND deleted_at IS NULL
           AND alt_identifier_o ~* 'openalex\\.org/'
        UNION ALL
        SELECT alt_identifier_r FROM source_records
         WHERE duplicate_status IS DISTINCT FROM 'duplicate' AND deleted_at IS NULL
           AND alt_identifier_r ~* 'openalex\\.org/'
        """
    )
    alternatives += [record.get("alt") for record in cur.fetchall()]
    cur.execute(
        """
        SELECT DISTINCT url FROM (
            SELECT url_o AS url FROM source_records
             WHERE duplicate_status IS DISTINCT FROM 'duplicate' AND deleted_at IS NULL
               AND (doi_o IS NULL OR btrim(doi_o) = '')
            UNION ALL
            SELECT url_r FROM source_records
             WHERE duplicate_status IS DISTINCT FROM 'duplicate' AND deleted_at IS NULL
               AND (doi_r IS NULL OR btrim(doi_r) = '')
        ) t
        WHERE url ~* 'openalex\\.org/W[0-9]+'
        """
    )
    urls = [record["url"] for record in cur.fetchall()]
    seen, out = set(), []
    for url in urls + corrected:
        work_id = extract_work_id(url)
        if work_id and work_id not in seen:
            seen.add(work_id)
            out.append(work_id)
    for listed in alternatives:
        for match in re.finditer(r"openalex\.org/(?:works/)?(W\d{5,})", listed or "", re.I):
            work_id = match.group(1).upper()
            if work_id not in seen:
                seen.add(work_id)
                out.append(work_id)
    return out


def _fetch_one_by_id(work_id: str) -> "dict | None":
    """One work by its OpenAlex id.

    One request per id, as the R does: there are a couple of dozen of these, and
    the id filter is a different endpoint shape from the DOI batch filter. A work
    that no longer exists (merged or withdrawn) answers 404, which is a miss rather
    than an error.
    """
    url = f"{API}/{work_id}?select={FIELDS}&mailto={MAILTO}"
    last = None
    for attempt in range(RETRIES):
        try:
            req = urllib.request.Request(
                url, headers={"User-Agent": "flora-validation/1.0"})
            with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
                return json.loads(resp.read())
        except urllib.error.HTTPError as exc:
            if exc.code in (404, 410):
                return None
            last = exc
        except Exception as exc:                       # noqa: BLE001 - as _fetch_batch
            last = exc
        if attempt < RETRIES - 1:
            time.sleep(2 ** attempt)
    raise EnrichmentError(
        f"OpenAlex request for {work_id} failed after {RETRIES} attempts: {last}")


def shape_by_work_id(work: dict, work_id: str) -> "dict | None":
    """OpenAlex work -> a work_metadata row keyed by the W-id rather than the DOI.

    Unlike shape(), a missing DOI is the expected case: these are the works that
    have none. Without a title there is nothing worth caching, so that is the one
    thing it refuses.
    """
    row = shape(work)
    if row is None:
        biblio = work.get("biblio") or {}
        row = {
            "doi": work_id,
            "oa_work_id": (work.get("id") or "").rsplit("/", 1)[-1] or work_id,
            "title": work.get("title") or work.get("display_name") or None,
            "authors": _authors(work),
            "authors_json": _authors_json(work),
            "journal": _journal(work),
            "year": (str(work["publication_year"])
                     if work.get("publication_year") else None),
            "volume": biblio.get("volume") or None,
            "issue": biblio.get("issue") or None,
            "pages": _pages(biblio),
            "language": work.get("language") or None,
            "oa_url": _oa_url(work),
            "abstract": reconstruct_abstract(work.get("abstract_inverted_index")),
        }
        row["bibtex_ref"] = _bibtex(work, work_id, row)
    else:
        # OpenAlex does hold a DOI for it after all. Cached under the W-id anyway,
        # because that is the key the row will be looked up by: the source sheet
        # has no DOI, so nothing downstream knows this one exists.
        row = dict(row, doi=work_id)
        row["bibtex_ref"] = _bibtex(work, work_id, row)
    if not row.get("title"):
        return None
    row["metadata_source"] = WORK_ID_SOURCE
    row["work_type"] = work.get("type") or None
    return row


def enrich_work_ids(cur, dry_run: bool = False, retry_missing: bool = False,
                    verbose: bool = True) -> dict:
    def say(*args):
        if verbose:
            print(*args)

    wanted = work_ids_in_product(cur)
    have = known_dois(cur, retry_missing)
    todo = [w for w in wanted if w not in have]

    say(f"  OpenAlex-only works (no DOI): {len(wanted)}")
    say(f"  to fetch:                     {len(todo)}")

    if dry_run or not todo:
        if dry_run and todo:
            say("  [dry-run] nothing written")
        return {"wanted": len(wanted), "fetched": 0, "missing": 0}

    rows, absent = [], []
    for work_id in todo:
        work = _fetch_one_by_id(work_id)
        row = shape_by_work_id(work, work_id) if work else None
        if row:
            rows.append(row)
        else:
            absent.append(work_id)
        time.sleep(DELAY)

    if rows:
        _store(cur, rows)
    if absent:
        _store_misses(cur, absent)
    say(f"    +{len(rows)} found, {len(absent)} not in OpenAlex")
    return {"wanted": len(wanted), "fetched": len(rows), "missing": len(absent)}


# ── work ids for cached keys that have none ───────────────────────────────────
#
# enrich() asks OpenAlex only about DOIs with no work_metadata row at all. A row
# can exist without a work id: the DOI was recorded as a miss before OpenAlex
# indexed it (most new papers), and enrich_references() then stored the Crossref or
# OSF reference under the same key, which marks it found. Neither is ever asked
# about again, so the product carried no oa_work_id for those papers.
#
# An OSF node URL is looked up by the DataCite DOI OSF mints for that node
# (10.17605/osf.io/<guid>). OpenAlex indexes that DOI for reports posted on OSF,
# and a match is the record for the same node, so the id is as safe as a DOI match.

OSF_DOI_PREFIX = "10.17605/osf.io/"


def openalex_doi(key: str) -> "str | None":
    """The DOI to ask OpenAlex about for a work_metadata key, or None."""
    if references.is_doi(key):
        return key
    match = re.fullmatch(r"osf\.io/([a-z0-9]{5})", key or "")
    return OSF_DOI_PREFIX + match.group(1) if match else None


def keys_missing_work_id(cur) -> dict:
    """Product keys whose cache row has no work id -> whether it needs the full row.

    A miss, or a row with no title (such as a type-only row from
    original_work_types), gains the whole OpenAlex row. Filling only the id there
    would mark the key known, and its bibliography would never be fetched.
    """
    wanted = set(reference_keys_in_product(cur))
    cur.execute("SELECT doi, not_found, title FROM work_metadata "
                "WHERE NULLIF(btrim(oa_work_id), '') IS NULL")
    return {r["doi"]: bool(r["not_found"]) or not (r.get("title") or "").strip()
            for r in cur.fetchall()
            if r["doi"] in wanted and openalex_doi(r["doi"])}


def refresh_work_ids(cur, dry_run: bool = False, verbose: bool = True) -> dict:
    """Ask OpenAlex again about every product key cached without a work id.

    A row with metadata gains only its work id; the reference fields keep their
    provider precedence. A cached miss gains the whole OpenAlex row, as enrich()
    would have stored had OpenAlex answered the first time. Keys still unknown
    are left as they are and asked about again next run (a few requests a night).
    """
    pending = keys_missing_work_id(cur)
    by_doi: dict = {}
    for key in pending:
        by_doi.setdefault(openalex_doi(key), []).append(key)
    if verbose:
        print(f"  cached without a work id: {len(pending)} key(s)")
    if dry_run or not by_doi:
        return {"pending": len(pending), "filled": 0}

    dois = list(by_doi)
    id_only, full_rows = [], []
    for start in range(0, len(dois), BATCH):
        for work in _fetch_batch(dois[start:start + BATCH]):
            row = shape(work)
            if not row or not row["oa_work_id"]:
                continue
            for key in by_doi.pop(row["doi"], []):
                if pending[key]:
                    full_rows.append(dict(row, doi=key))
                else:
                    id_only.append((row["oa_work_id"], key))
        time.sleep(DELAY)

    if full_rows:
        _store(cur, full_rows)
    if id_only:
        psycopg2.extras.execute_batch(
            cur,
            "UPDATE work_metadata SET oa_work_id = %s "
            "WHERE doi = %s AND NULLIF(btrim(oa_work_id), '') IS NULL",
            id_only)
    filled = len(full_rows) + len(id_only)
    if verbose:
        print(f"    +{filled} work id(s) filled; {len(pending) - filled} still unknown")
    return {"pending": len(pending), "filled": filled}


def load_metadata(cur, include_seed: bool = True) -> dict:
    """Metadata keyed by DOI/work-id/normalized URL, with manual overrides last.

    ``include_seed`` adds the supplied provider cache and reference workbook.
    Database-only callers can retain the narrower historical behavior.
    """
    cur.execute(
        """
        SELECT doi, oa_work_id, title, authors, journal, year, volume, issue,
               pages, language, oa_url, bibtex_ref, apa_ref, abstract,
               authors_json, metadata_source, reference_checked_at
        FROM work_metadata WHERE NOT not_found
        """
    )
    cached = {r["doi"]: dict(r) for r in cur.fetchall()}
    if not include_seed:
        return cached
    seed = references.load_reference_seed()
    combined = {key: dict(row) for key, row in seed["records"].items()}
    reference_fields = ("title", "authors", "authors_json", "journal", "year", "volume",
                        "issue", "pages", "apa_ref", "bibtex_ref", "metadata_source")
    for key, row in cached.items():
        supplied = combined.get(key, {})
        merged = references.merge_present(supplied, row)
        if (row.get("metadata_source") or "").startswith("openalex"):
            # OpenAlex is a fallback for bibliographic fields. Crossref/manual
            # cache values retain the precedence specified by the R helpers.
            preferred = {field: supplied.get(field) for field in reference_fields}
            # Except an author list that carries ORCIDs (fetched since, or refreshed
            # by backfill_author_orcids.py) over a seed list that lost them.
            if ("ORCID" in (row.get("authors_json") or "")
                    and "ORCID" not in (supplied.get("authors_json") or "")):
                preferred.pop("authors_json")
                preferred.pop("authors")
            merged = references.merge_present(merged, preferred)
        if row.get("reference_checked_at"):
            merged["_reference_cached"] = True
            merged["_unpaywall_cached"] = True
            # A direct Unpaywall response can correctly clear an old OA URL.
            merged["oa_url"] = row.get("oa_url")
        combined[key] = merged
    for key, row in references.load_manual_references().items():
        combined[key] = references.merge_present(combined.get(key, {}), row)
    # A reference cached as JSON (a CSL record the provider sent for an APA request)
    # is rebuilt from the work's own fields, as a missing one is.
    for key, row in combined.items():
        if references.is_structured_text(row.get("apa_ref")):
            combined[key] = references.synthesise_references({**row, "apa_ref": None}, key)
    return combined


def reference_keys_in_product(cur) -> list:
    """Both paper sides, including URL-only reports and manual DUMMY keys, and the
    identifiers corrected on FLoRA records."""
    import flora_edits                              # local: it imports transform_sources
    corrected = flora_edits.identifier_values(cur, flora_edits.IDENTIFIER_FIELDS)
    cur.execute("""
        SELECT doi_o, doi_r, url_o, url_r FROM source_records
        WHERE duplicate_status IS DISTINCT FROM 'duplicate' AND deleted_at IS NULL
    """)
    wanted = []
    seen = set()
    values = [row.get(f"{kind}_{side}") for row in cur.fetchall()
              for side in ("o", "r") for kind in ("doi", "url")]
    for value in values + corrected:
        key = references.normalise_key(value)
        if key and key not in seen:
            seen.add(key)
            wanted.append(key)
    return wanted


def _store_reference_rows(cur, rows):
    """Persist complete, merged reference results independently of OpenAlex."""
    fields = ("doi", "oa_work_id", "title", "authors", "journal", "year", "volume",
              "issue", "pages", "language", "oa_url", "bibtex_ref", "apa_ref",
              "abstract", "authors_json", "metadata_source")
    values = [{**{field: row.get(field) for field in fields},
               "metadata_source": row.get("metadata_source") or "reference-lookup",
               "not_found": not any(row.get(field) for field in ("title", "apa_ref", "bibtex_ref"))}
              for row in rows]
    assignments = ", ".join(f"{field} = EXCLUDED.{field}" for field in fields if field != "doi")
    psycopg2.extras.execute_batch(cur,
        f"""INSERT INTO work_metadata ({', '.join(fields)}, not_found, reference_checked_at, fetched_at)
            VALUES ({', '.join('%(' + field + ')s' for field in fields)},
                    %(not_found)s, NOW(), NOW())
            ON CONFLICT (doi) DO UPDATE SET {assignments},
                not_found = EXCLUDED.not_found, reference_checked_at = NOW(), fetched_at = NOW()""",
        values)


def enrich_references(cur, dry_run=False, retry_missing=False, limit=0, verbose=True):
    """Apply supplied caches, manual overrides, DOI/OSF references and Unpaywall.

    If OSF rate-limits this pass, leave its remaining uncached lookups pending
    and finish the other keys. Other failures abort the enclosing transaction.
    A confirmed missing reference is cached.
    """
    wanted = reference_keys_in_product(cur)
    meta = load_metadata(cur, include_seed=True)
    cur.execute("SELECT doi FROM work_metadata WHERE reference_checked_at IS NOT NULL"
                + (" AND NOT not_found" if retry_missing else ""))
    checked = {row["doi"] for row in cur.fetchall()}
    manual = references.load_manual_references()
    todo = [key for key in wanted if key not in checked
            and (references.is_doi(key) or references.osf_id(key) or key in manual)]
    # Curated edits should be picked up even after this identifier was cached.
    todo.extend(key for key in wanted if key in manual and key in checked)
    if limit:
        todo = todo[:limit]
    if verbose:
        print(f"  Reference keys: {len(wanted)}; to prepare: {len(todo)}; manual: {len(manual)}")
    stats = {"wanted": len(wanted), "todo": len(todo), "fetched": 0, "cached": 0,
             "missing": 0, "osf_deferred": 0, "osf_rate_limit": None}
    if dry_run:
        return stats
    email = os.getenv("UNPAYWALL_EMAIL") or os.getenv("OPENALEX_MAILTO") or MAILTO
    for position, key in enumerate(todo, 1):
        row = dict(meta.get(key) or {})
        used_network = False
        if references.is_doi(key):
            if not row.get("_reference_cached") and key not in manual:
                row = references.merge_present(row, references.fetch_doi_reference(key))
                used_network = True
            if not row.get("_unpaywall_cached"):
                oa = references.fetch_unpaywall(key, email)
                if oa is not None:
                    row["oa_url"] = oa["oa_url"]
                used_network = True
        elif references.osf_id(key) and key not in manual and not row.get("_reference_cached"):
            if stats["osf_rate_limit"] is None:
                try:
                    row = references.merge_present(row, references.fetch_osf_reference(key))
                except references.ReferenceRateLimitError as exc:
                    stats["osf_rate_limit"] = str(exc)
                    if verbose:
                        print(f"  OSF lookup deferred - {exc}")
            if stats["osf_rate_limit"] is not None:
                stats["osf_deferred"] += 1
                continue
            used_network = True
        if key in manual:
            row = references.merge_present(row, manual[key])
        row = references.synthesise_references(row, key)
        row["doi"] = key
        _store_reference_rows(cur, [row])
        stats["fetched" if used_network else "cached"] += 1
        if not any(row.get(field) for field in ("title", "apa_ref", "bibtex_ref")):
            stats["missing"] += 1
        if verbose and (position % 50 == 0 or position == len(todo)):
            print(f"    references {position}/{len(todo)}")
        if used_network:
            time.sleep(DELAY)
    return stats


def main() -> int:
    start_logging("enrich-works")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true",
                        help="report what would be fetched; write nothing")
    parser.add_argument("--retry-missing", action="store_true",
                        help="also re-request DOIs previously recorded as not found")
    parser.add_argument("--limit", type=int, default=0,
                        help="fetch at most this many DOIs (for a first look)")
    parser.add_argument("--type-minutes", type=float, default=3,
                        help="optional original-work-type refresh budget (default: 3 minutes)")
    args = parser.parse_args()
    if not math.isfinite(args.type_minutes) or args.type_minutes < 0:
        parser.error('--type-minutes must be finite and nonnegative')

    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        print("DATABASE_URL is not set", file=sys.stderr)
        return 2

    print("=== Bibliographic enrichment ===")
    conn = psycopg2.connect(database_url)
    conn.autocommit = False
    try:
        with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            import original_work_types
            original_work_types.ensure_cache(cur)
        if not args.dry_run:
            conn.commit()  # release additive schema locks before network work
        with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            stats = enrich(cur, dry_run=args.dry_run,
                           retry_missing=args.retry_missing, limit=args.limit)
            # --limit is a first-look switch for the DOI corpus; the work-id set is
            # a couple of dozen rows, so it always runs in full.
            id_stats = enrich_work_ids(cur, dry_run=args.dry_run,
                                       retry_missing=args.retry_missing)
            stats["fetched"] += id_stats["fetched"]
            stats["missing"] += id_stats["missing"]
            stats["work_ids"] = id_stats["wanted"]
            ref_stats = enrich_references(cur, dry_run=args.dry_run,
                                         retry_missing=args.retry_missing, limit=args.limit)
            stats["references"] = ref_stats
            if not ref_stats["osf_deferred"]:
                # Include newly stored keys on a complete pass. On deferral,
                # commit completed work before making any further requests.
                stats["work_id_refresh"] = refresh_work_ids(cur, dry_run=args.dry_run)
        if not args.dry_run:
            conn.commit()
        if ref_stats["osf_deferred"]:
            print(f"  FAILED - {ref_stats['osf_deferred']} OSF reference lookup(s) pending. "
                  "Completed metadata committed. Retry enrichment before preparing a release.")
            return 1
        # Advisory type discovery cannot roll back successful bibliography or
        # prevent publication. The daily network check reads this shared cache.
        if args.type_minutes:
            try:
                with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                    type_stats = original_work_types.refresh(
                        cur, minutes=args.type_minutes, limit=args.limit, dry_run=args.dry_run)
                if not args.dry_run:
                    conn.commit()
                print(f"  original types: {type_stats['updated']} refreshed, "
                      f"{type_stats['deferred']} deferred, {len(type_stats['errors'])} lookup failures")
            except Exception as exc:
                conn.rollback()
                print(f"  original type refresh unavailable ({type(exc).__name__}); "
                      "bibliographic enrichment retained")
    except (EnrichmentError, references.ReferenceLookupError) as exc:
        conn.rollback()
        print(f"  FAILED - {exc}")
        return 1
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    print(f"\n  fetched {stats['fetched']} work(s); "
          f"{stats['missing']} DOI(s) not held by OpenAlex")
    print("=== done ===")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
