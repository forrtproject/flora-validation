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

OSF itself lists a preprint's versions. For every OSF preprint DOI a record side
already has (doi_o/r or alt_identifier_o/r), the other version DOIs OSF reports
(api.osf.io/v2/preprints/{guid}/versions/) are added. DOIs are never built from
the _vN pattern, so the unversioned DOI, which OSF does not report, is not added.
A version is automatic only when OSF reports it accepted (every published version
checked on PsyArXiv, SocArXiv and the unmoderated OSF Preprints is "accepted"),
not withdrawn, with a registered DOI (preprint_doi_created), under a DOI prefix the
record side already uses. Anything else is held for review. Versions that another
record cites as its DOI, and preprints that records cite in different versions,
are deferred. Version lists are refreshed after 7 days; at most 30 new ones are
requested per run (--max-osf-lookups), and none after one fails.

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
OSF_CACHE_DAYS = 7
OSF_MAX_LOOKUPS = 30
OSF_FIELDS = 'title,preprint_doi_created,date_withdrawn,reviews_state'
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


def osf_guid(doi):
    """The base GUID of an OSF preprint DOI, any version; None for other DOIs."""
    match = _OSF.match(doi)
    return match[1].rsplit('/', 1)[1] if match and is_preprint_identifier(doi) else None


def osf_request(guid):
    """URL and parameters of one preprint's OSF version list; also its cache key."""
    return (f'https://api.osf.io/v2/preprints/{guid}/versions/',
            {'fields[preprints]': OSF_FIELDS, 'page[size]': 100})


def osf_versions(data):
    """The version DOIs OSF reports (first page), each with the reason it needs
    review: withdrawn, not accepted, or no registered DOI. attributes.doi is the
    journal article's DOI and never an alias."""
    versions = []
    for item in data.get('data') or []:
        attributes = item.get('attributes') or {}
        state = attributes.get('reviews_state')
        problem = ('OSF reports this version withdrawn' if attributes.get('date_withdrawn') or state == 'withdrawn'
                   else f'OSF review state is {state}, not accepted' if state != 'accepted'
                   else '' if attributes.get('preprint_doi_created')
                   else 'OSF reports no registered DOI (withdrawn or not yet registered)')
        doi = dedup.normalize_doi((item.get('links') or {}).get('preprint_doi'))
        if doi:
            versions.append({'doi': doi, 'title': attributes.get('title') or '', 'problem': problem})
    return sorted(versions, key=lambda v: v['doi'])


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


def scan(frame, client, max_lookups=None, this_year=None, osf_client=None, max_osf_lookups=None):
    """Alias candidates for every journal DOI, one OpenAlex lookup per DOI, then
    for every recorded OSF preprint when osf_client is given."""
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
    if osf_client is not None:
        osf_rows, osf_stats = osf_scan(frame, osf_client, rows, max_osf_lookups)
        rows, stats = rows + osf_rows, {**stats, **osf_stats}
    return rows, stats


def osf_scan(frame, client, prior, max_lookups=None):
    """Rows for the version DOIs OSF lists for each recorded OSF preprint, one
    lookup per preprint. OpenAlex rows (prior) win: OSF adds no second row."""
    cited = set(frame['doi_o'].map(dedup.normalize_doi)) | set(frame['doi_r'].map(dedup.normalize_doi))
    proposed = {(r['record_id'], r['side'], r['alias']) for r in prior}
    flagged = {(r['record_id'], r['side']) for r in prior if r['status'] == 'self_pair'}
    by_guid = {}
    for index, record in frame.iterrows():
        for side in ('o', 'r'):
            for doi in recorded(record, side):
                if osf_guid(doi):
                    by_guid.setdefault(osf_guid(doi), {}).setdefault((index, side), set()).add(doi)
    rows, failed = [], False
    stats = {'osf_preprints': len(by_guid), 'osf_lookups': 0, 'deferred_osf_lookups': 0, 'osf_truncated': 0}
    for guid, sides in sorted(by_guid.items()):
        request = osf_request(guid)
        if not client.fresh(*request):
            if failed or (max_lookups is not None and stats['osf_lookups'] >= max_lookups):
                stats['deferred_osf_lookups'] += 1
                continue
            stats['osf_lookups'] += 1
        errors = len(client.errors)
        data = client.get(*request)
        if len(client.errors) > errors:
            failed = True  # e.g. a Retry-After beyond the budget: ask OSF again next run
            continue
        stats['osf_truncated'] += bool((data.get('links') or {}).get('next'))
        versions = [v for v in osf_versions(data) if osf_guid(v['doi']) == guid]
        # Records citing different versions of one preprint as their DOI may be duplicates.
        own = {d for d in (dedup.normalize_doi(frame.loc[i].get('doi_' + s)) for i, s in sides)
               if osf_guid(d) == guid}
        for (index, side), dois in sides.items():
            record = frame.loc[index]
            rid, doi = record.get('id', ''), dedup.normalize_doi(record.get('doi_' + side))
            if not versions or (rid, side) in flagged:
                continue
            via = doi if doi in dois else min(dois)
            base = {'record_id': rid, 'flora_id': record.get('flora_id', ''), 'side': side, 'doi': doi,
                    'evidence_url': request[0], 'origin': 'osf:' + via}
            other = recorded(record, 'o' if side == 'r' else 'r')
            clash = sorted(d for d in other if osf_guid(d) == guid)
            if clash:
                rows.append({**base, 'alias': clash[0], 'status': 'self_pair',
                             'reason': 'OSF lists the original and replication as versions of one preprint'})
                continue
            if {osf_guid(d) for d in other} & ({osf_guid(d) for d in recorded(record, side)} - {None}):
                continue  # another preprint pairs this side with the other: held, as OpenAlex holds it
            known, prefixes = recorded(record, side), {d.split('/')[0] for d in dois}
            title = str(record.get('title_' + side) or '')
            for version in versions:
                alias = version['doi']
                if alias in known or (rid, side, alias) in proposed:
                    continue
                status, reason = (
                    ('deferred', 'records cite different versions of this preprint; check for a duplicate')
                    if len(own) > 1 and doi in own
                    else ('deferred', 'another record cites this OSF version as its DOI') if alias in cited
                    else ('review', version['problem']) if version['problem']
                    else ('review', 'OSF lists this preprint under another DOI prefix')
                    if alias.split('/')[0] not in prefixes
                    else ('auto', 'OSF version of recorded preprint ' + via))
                rows.append({**base, 'alias': alias, 'status': status, 'reason': reason, 'title': title,
                             'alias_title': version['title'],
                             'title_sim': round(dedup.title_similarity(title, version['title']), 4)})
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
    """Log the automatic aliases and publish the batch from one rebuilt dataset."""
    import flora_edits
    import flora_service
    wanted = {}
    for row in rows:
        if row['status'] == 'auto':
            groups = wanted.setdefault(row['record_id'], {})
            groups.setdefault((row['side'], row['doi']), []).append(row)
    if not wanted:
        return []
    record_ids = sorted(wanted)
    for record_id in record_ids:
        cur.execute("SELECT pg_advisory_xact_lock(hashtext('flora_record_changes'), hashtext(%s))", (record_id,))
    before = flora_service.dataset(cur)
    saved = []
    for record_id in record_ids:
        found = flora_service.find_record(before, record_id)
        if found is None:
            continue
        record, derived = found
        fields, notes = {}, {}
        for (side, doi), group in wanted[record_id].items():
            # Never alias a record whose DOI changed since discovery, nor add OSF
            # versions of a preprint the live record no longer records.
            if dedup.normalize_doi(record.get('doi_' + side)) != doi:
                continue
            live = recorded(record, side)
            group = [r for r in group if not r.get('origin', '').startswith('osf:') or r['origin'][4:] in live]
            openalex = [r['alias'] for r in group if not r.get('origin')]
            osf = [r['alias'] for r in group if r.get('origin')]
            field = 'alt_identifier_' + side
            value = planned_alias(record.get(field), openalex + osf)
            if value:
                fields[field] = value
                notes[field] = '; '.join(
                    (['Preprint version listed by OpenAlex; preprint title and first author match: '
                      + ', '.join(openalex)] if openalex else [])
                    + (['Versions OSF lists for the recorded preprint: ' + ', '.join(osf)] if osf else [])
                )[:flora_edits.NOTE_LIMIT]
        if fields:
            version = flora_edits.version(cur, record['export_id'])
            result = flora_edits.save(cur, record, derived, fields, [], version, {'handle': ACTOR}, notes)
            if result['change_id']:
                saved.append((record, result))
    if not saved:
        return []
    # Rebuild once after the log writes. Per-record editor updates each rebuild
    # the entire dataset while holding the locks from every preceding save.
    after = flora_service.dataset(cur)
    for record, result in saved:
        found = flora_service.find_record(after, record['export_id'])
        result['published'] = bool(found) and flora_edits.publish(cur, record, found[0])
    return [result for _, result in saved]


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
    parser.add_argument('--max-osf-lookups', type=int, default=OSF_MAX_LOOKUPS,
                        help='uncached OSF version lists per run; the rest wait for a later run')
    args = parser.parse_args()
    # One cache directory: entries are keyed by request URL, and the TTL applies on read.
    client, osf = Client(args.cache, ttl_days=CACHE_DAYS), Client(args.cache, ttl_days=OSF_CACHE_DAYS)
    lookups = {'max_lookups': args.max_lookups, 'osf_client': osf, 'max_osf_lookups': args.max_osf_lookups}
    if not args.apply:
        frame = pd.read_csv(args.input, dtype=str).fillna('')
        rows, stats = scan(frame, client, **lookups)
        print(json.dumps(write(rows, stats, args.output, {**client.errors, **osf.errors}), indent=2))
        return 0
    from dotenv import load_dotenv
    import psycopg2
    from psycopg2.extras import RealDictCursor
    from resolve_publication_versions import live_frame
    load_dotenv()
    conn = psycopg2.connect(os.environ['DATABASE_URL'], connect_timeout=15,
                            application_name='flora-preprint-aliases')
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            frame = live_frame(cur)
        conn.rollback()  # no open transaction during external lookups
        print(f'Discovering preprint aliases for {len(frame)} records', flush=True)
        rows, stats = scan(frame, client, **lookups)
        automatic = sum(row['status'] == 'auto' for row in rows)
        print(f'Discovery complete: applying {automatic} automatic alias candidates', flush=True)
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            results = apply_aliases(cur, rows)
        conn.commit()
        errors = {**client.errors, **osf.errors}
        status = write(rows, {**stats, 'records_updated': len(results)}, args.output, errors)
        print(json.dumps(status, indent=2))
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    # Failed lookups skip only their DOIs; flag them without discarding verified aliases.
    return 1 if errors else 0


if __name__ == '__main__':
    sys.exit(main())
