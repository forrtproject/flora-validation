"""Record preprint versions of FLoRA's journal articles as alt_identifier aliases.

    python3 preprint_aliases.py                 # preview from output/flora.csv
    python3 preprint_aliases.py --apply         # live database: add verified aliases

OpenAlex merges a preprint and its journal article into one work and lists each
copy, with its DOI, as a location. For every journal DOI in FLoRA (either side)
this looks up that work and takes the preprint-server DOIs it lists. An alias is a
claim that two DOIs name one paper, so one is added automatically only when the
preprint's own registered bibliography (Crossref, else DataCite) matches the
record: title similarity >= .90 and the same first-author surname. Renamed or
unconfirmed preprints stay in the review CSV, as do rows whose original and
replication OpenAlex lists as versions of one paper. A preprint that another
record cites as its DOI is left to published_versions.py, which merges the pair.

OSF's _v1, _v2 DOIs name versions of one preprint. Reference lists cite them
individually, so every version DOI OpenAlex lists is recorded once one version of
that preprint matches the record (or is already recorded).

New lookups are capped per run (--max-lookups), so the first pass over FLoRA
spreads over several nightly runs. Journal articles published more than three
years ago are looked up once and not refreshed: a new preprint version is then
unlikely. More recent ones are refreshed after 30 days. A failed lookup only skips its
DOI; nothing is written from incomplete evidence. Aliases go through the FLoRA
editor's change log (actor automation:preprint-aliases), so they can be undone
there.
"""
import argparse
import csv
import datetime
import json
import os
import re
import sys
from pathlib import Path

import pandas as pd

import preprint_dedup as dedup
from preprint_identifiers import is_preprint_identifier
from published_versions import Client, author_key, openalex_dois, openalex_request, openalex_work

ACTOR = 'automation:preprint-aliases'
ROOT = Path(__file__).parent
TITLE_THRESHOLD = .90
CACHE_DAYS = 30
SETTLED_AFTER_YEARS = 3
COLUMNS = ['record_id', 'flora_id', 'side', 'doi', 'alias', 'status', 'reason',
           'title_sim', 'first_author', 'alias_first_author', 'title', 'alias_title',
           'evidence_url']
_OSF = re.compile(r'^(10\.\d{4,9}/osf\.io/[a-z0-9]{5})(?:_v(\d+))?$')


def osf_version(doi):
    """(base DOI, version) for OSF preprint DOIs; other DOIs are their own base.

    OSF's _v1, _v2 DOIs and the unversioned DOI name one preprint, so one
    matching version verifies them all.
    """
    match = _OSF.match(doi)
    return (match[1], int(match[2] or 0)) if match else (doi, 0)


def is_journal_doi(doi):
    """DOIs that can have preprint versions: not preprints or repository records."""
    return (bool(re.fullmatch(r'10\.\d{4,9}/\S+', doi)) and not is_preprint_identifier(doi)
            and not dedup.is_repository_doi(doi))


def recorded(record, side):
    """The record's normalised DOI and aliases on one side."""
    values = [record.get('doi_' + side)] + str(record.get('alt_identifier_' + side) or '').split(',')
    return {dedup.normalize_doi(v) for v in values} - {''}


def settled(years, this_year=None):
    """Whether a journal article is old enough not to gain new preprint versions."""
    this_year = this_year or datetime.date.today().year
    known = [int(y) for y in years if re.fullmatch(r'\d{4}', str(y).strip())]
    return bool(known) and this_year - max(known) > SETTLED_AFTER_YEARS


def preprint_bibliography(doi, client):
    """Title, first-author key and source URL from the preprint's registration."""
    work = client.work(doi)
    if work:
        authors = work.get('author') or []
        return ('; '.join(work.get('title') or []),
                author_key(dedup.extract_first_author(json.dumps(authors))) if authors else '',
                'https://api.crossref.org/works/' + doi)
    url = 'https://api.datacite.org/dois/' + doi
    attrs = client.get(url).get('data', {}).get('attributes', {})
    creators = attrs.get('creators') or [{}]
    family = creators[0].get('familyName') or dedup.extract_first_author(creators[0].get('name', ''))
    return ('; '.join(t['title'] for t in attrs.get('titles', []) if t.get('title')),
            author_key(family), url)


def check(record, side, group, client, bibliographies, verified=False):
    """Rows for one preprint's unrecorded version DOIs: all automatic once any
    version matches the record (or one is already recorded), else all for review."""
    title = str(record.get('title_' + side) or '')
    author = author_key(dedup.extract_first_author(record.get('author_' + side)))
    results = {}
    for alias in sorted(group, key=lambda d: osf_version(d)[1], reverse=True):
        if alias not in bibliographies:
            errors = len(client.errors)
            bibliographies[alias] = preprint_bibliography(alias, client) + (len(client.errors) > errors,)
        alias_title, alias_author, url, failed = bibliographies[alias]
        similarity = round(dedup.title_similarity(title, alias_title), 4)
        matched = bool(author) and author == alias_author and similarity >= TITLE_THRESHOLD
        results[alias] = {'alias': alias, 'title_sim': similarity, 'first_author': author or '',
                          'alias_first_author': alias_author or '', 'title': title,
                          'alias_title': alias_title, 'evidence_url': url, 'status': 'review',
                          'reason': 'lookup failed' if failed
                          else 'OpenAlex version; title or first author differs', 'matched': matched}
    match = next((r['alias'] for r in results.values() if r.pop('matched')), None)
    if match or verified:
        for result in results.values():
            result['status'] = 'auto'
            result['reason'] = ('OpenAlex version; title and first author match'
                                if result['alias'] == match else
                                'OpenAlex version of a preprint whose version ' + (match or 'already recorded')
                                + ' matches')
    return list(results.values())


def scan(frame, client, max_lookups=None, this_year=None):
    """Alias candidates for every journal DOI, one OpenAlex lookup per DOI."""
    cited = {side: set(frame['doi_' + side].map(dedup.normalize_doi)) for side in ('o', 'r')}
    by_doi = {}
    for side in ('o', 'r'):
        for index, doi in frame['doi_' + side].map(dedup.normalize_doi).items():
            if is_journal_doi(doi):
                by_doi.setdefault(doi, []).append((index, side))
    rows, bibliographies = [], {}
    stats = {'journal_dois': len(by_doi), 'lookups': 0, 'deferred_lookups': 0, 'settled': 0}
    for doi in sorted(by_doi):
        years = [frame.loc[index].get('year_' + side) for index, side in by_doi[doi]]
        work = client.stored(*openalex_request(doi)) if settled(years, this_year) else None
        if work is not None:
            stats['settled'] += 1
        else:
            if max_lookups is not None and not client.fresh(*openalex_request(doi)):
                if stats['lookups'] >= max_lookups:
                    stats['deferred_lookups'] += 1
                    continue
                stats['lookups'] += 1
            work = openalex_work(doi, client)[1]
        versions = openalex_dois(work) - {doi}
        if not versions:
            continue
        for index, side in by_doi[doi]:
            record = frame.loc[index]
            # The other side's DOI, its aliases and their OSF versions name one paper.
            others = {osf_version(d)[0] for d in recorded(record, 'o' if side == 'r' else 'r')}
            base = {'record_id': record.get('id', ''), 'flora_id': record.get('flora_id', ''),
                    'side': side, 'doi': doi}
            clash = sorted(v for v in versions if osf_version(v)[0] in others)
            if clash:
                rows.append({**base, 'alias': clash[0], 'status': 'self_pair',
                             'reason': 'OpenAlex lists original and replication as versions of one paper'})
                continue
            known = recorded(record, side)
            known_bases = {osf_version(d)[0] for d in known if _OSF.match(d)}
            groups = {}
            for alias in sorted(versions):
                if not is_preprint_identifier(alias) or alias in known:
                    continue
                if alias in cited['o'] or alias in cited['r']:
                    rows.append({**base, 'alias': alias, 'status': 'deferred',
                                 'reason': 'another record cites this preprint; published_versions.py merges the pair'})
                    continue
                groups.setdefault(osf_version(alias)[0], []).append(alias)
            for key, group in groups.items():
                rows.extend({**base, **result} for result in
                            check(record, side, group, client, bibliographies, key in known_bases))
    return rows, stats


def planned_alias(existing, aliases):
    """The alt_identifier value with new aliases appended, or None if unchanged."""
    value = existing or ''
    known = {dedup.normalize_doi(p) for p in value.split(',')}
    for alias in aliases:
        if dedup.normalize_doi(alias) not in known:
            value = dedup.append_alt_identifier(value, alias)
            known.add(dedup.normalize_doi(alias))
    return value if value != (existing or '') else None


def apply_aliases(cur, rows):
    """Add the automatic aliases through the editor's log, one entry per record side."""
    import flora_edits
    import flora_service
    wanted = {}
    for row in rows:
        if row['status'] == 'auto':
            wanted.setdefault((row['record_id'], row['side'], row['doi']), []).append(row['alias'])
    for record_id in sorted({key[0] for key in wanted}):
        cur.execute("SELECT pg_advisory_xact_lock(hashtext('flora_record_changes'), hashtext(%s))", (record_id,))
    results = []
    for record_id in sorted({key[0] for key in wanted}):
        record = flora_service.get_record(cur, record_id)
        if record is None:
            continue
        fields, notes = {}, {}
        for (rid, side, doi), aliases in wanted.items():
            # Never alias a record whose DOI changed since discovery.
            if rid != record_id or dedup.normalize_doi(record.get('doi_' + side)) != doi:
                continue
            field = 'alt_identifier_' + side
            value = planned_alias(record.get(field), aliases)
            if value:
                fields[field] = value
                notes[field] = ('Preprint version listed by OpenAlex; preprint title and first '
                                'author match: ' + ', '.join(aliases))[:flora_edits.NOTE_LIMIT]
        if fields:
            version = flora_edits.version(cur, record['export_id'])
            results.append(flora_service.update_record(cur, record['export_id'], fields, [],
                                                       version, {'handle': ACTOR}, notes))
    return results


def write(rows, stats, output, errors):
    """The review CSV and a status summary next to it."""
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open('w', newline='', encoding='utf-8') as handle:
        writer = csv.DictWriter(handle, fieldnames=COLUMNS, extrasaction='ignore', lineterminator='\n')
        writer.writeheader()
        writer.writerows(rows)
    counts = {status: sum(r['status'] == status for r in rows)
              for status in ('auto', 'review', 'self_pair', 'deferred')}
    status = {**stats, **counts, 'errors': errors}
    output.with_suffix('.status.json').write_text(json.dumps(status, indent=2))
    return status


def main():
    """Preview from the release CSV, or add verified aliases in the live database."""
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--apply', action='store_true', help='write automatic aliases to the database')
    parser.add_argument('--input', type=Path, default=ROOT / 'output/flora.csv', help='preview input')
    parser.add_argument('--output', type=Path, default=ROOT / 'output/preprint_alias_candidates.csv')
    parser.add_argument('--cache', type=Path, default=ROOT / 'cache/preprint_aliases')
    parser.add_argument('--max-lookups', type=int, default=1000,
                        help='uncached OpenAlex lookups per run; the rest wait for a later run')
    args = parser.parse_args()
    client = Client(args.cache, ttl_days=CACHE_DAYS)
    if not args.apply:
        frame = pd.read_csv(args.input, dtype=str).fillna('')
        rows, stats = scan(frame, client, args.max_lookups)
        print(json.dumps(write(rows, stats, args.output, client.errors), indent=2))
        return 0
    from dotenv import load_dotenv
    import psycopg2
    from psycopg2.extras import RealDictCursor
    from resolve_publication_versions import live_frame
    load_dotenv()
    conn = psycopg2.connect(os.environ['DATABASE_URL'], connect_timeout=15)
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            frame = live_frame(cur)
        conn.rollback()  # no open transaction during external lookups
        rows, stats = scan(frame, client, args.max_lookups)
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            results = apply_aliases(cur, rows)
        conn.commit()
        status = write(rows, {**stats, 'records_updated': len(results)}, args.output, client.errors)
        print(json.dumps(status, indent=2))
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    # Failed lookups skip only their DOIs; flag them without discarding verified aliases.
    return 1 if client.errors else 0


if __name__ == '__main__':
    sys.exit(main())
