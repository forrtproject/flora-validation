import pandas as pd

from preprint_aliases import osf_guid, osf_version, planned_alias, scan

JOURNAL = '10.1037/xge0001467'
ORIGINAL = '10.1111/original'
PREPRINT = '10.31234/osf.io/8fkpy'
TITLE = 'Conscientiousness does not moderate the association between political ideology'
EZP = '10.31234/osf.io/ezp6d'  # VAL-000385 cites _v1; OSF also lists _v2


def key(url):
    """The DOI of an OpenAlex lookup, or the GUID of an OSF version list."""
    return url.split('/preprints/')[1].split('/')[0] if 'api.osf.io' in url else url.rsplit('doi.org/', 1)[-1]


class FakeClient:
    """OpenAlex works by DOI, registered preprint bibliographies by DOI and OSF
    version lists by GUID; failing GUIDs fail like a refused request."""
    def __init__(self, works, bibliographies, cached=(), expired=(), osf=None, failing=()):
        self.works, self.bibliographies, self.cached = works, bibliographies, set(cached)
        self.expired, self.osf, self.failing = set(expired), osf or {}, set(failing)
        self.errors, self.requested, self.params = {}, [], None

    def fresh(self, url, params=None):
        return key(url) in self.cached

    def stored(self, url, params=None):
        doi = url.rsplit('doi.org/', 1)[-1]
        return self.works.get(doi, {}) if doi in self.cached or doi in self.expired else None

    def get(self, url, params=None):
        if 'api.osf.io' in url:
            guid = key(url)
            if guid not in self.cached:
                self.requested.append(guid)
                self.params = params
                if guid in self.failing:
                    self.errors[url] = 'Retry-After exceeds 60s budget'
                    return {}
            return self.osf.get(guid, {})  # an unknown GUID: OSF's 404 is cached as {}
        if 'api.openalex.org' in url:
            doi = url.rsplit('doi.org/', 1)[-1]
            self.requested.append(doi)
            return self.works.get(doi, {})
        return {}  # DataCite: nothing registered

    def work(self, doi):
        title, family = self.bibliographies.get(doi, ('', ''))
        return {'title': [title], 'author': [{'family': family}]} if title else {}


def work(*dois):
    """An OpenAlex work whose first DOI is primary and every DOI is a location."""
    return {'doi': 'https://doi.org/' + dois[0],
            'locations': [{'id': 'doi:' + d} for d in dois] + [{'id': 'pmid:1'}]}


def frame(**changes):
    row = {'id': 'FLORA-000001', 'flora_id': 'REPL-1', 'doi_o': ORIGINAL, 'doi_r': JOURNAL,
           'alt_identifier_o': '', 'alt_identifier_r': '', 'title_o': 'Original',
           'title_r': TITLE, 'author_o': 'Ann Old', 'author_r': 'Lin, Hause',
           'year_o': '2010', 'year_r': '2026', **changes}
    return pd.DataFrame([row])


def versions(*dois, changes=None, next_page=None):
    """An OSF version list; each DOI is an accepted, registered version unless changed.
    attributes.doi is the journal article's DOI, as OSF serves it."""
    changes = changes or {}
    return {'data': [{'id': doi.rsplit('/', 1)[1],
                      'attributes': {'title': TITLE, 'version': n + 1, 'reviews_state': 'accepted',
                                     'preprint_doi_created': '2025-05-07T16:53:42', 'date_withdrawn': None,
                                     'doi': JOURNAL, **changes.get(doi, {})},
                      'links': {'preprint_doi': 'https://doi.org/' + doi}} for n, doi in enumerate(dois)],
            'links': {'next': next_page}}


def osf_rows(f, osf, **options):
    """(record_id, side, alias, status) for each row a scan with OSF lists gives."""
    client = FakeClient({}, {}, osf=osf, **options)
    return [(r['record_id'], r['side'], r['alias'], r['status']) for r in scan(f, client, osf_client=client)[0]]


def records(*changes):
    """One frame with a record per change set, numbered FLORA-000001 on."""
    return pd.concat([frame(id=f'FLORA-{n + 1:06d}', **c) for n, c in enumerate(changes)], ignore_index=True)


def test_matching_preprint_is_automatic_and_recorded_alias_is_skipped():
    """A preprint OpenAlex merges with a matching bibliography is added once."""
    client = FakeClient({JOURNAL: work(JOURNAL, PREPRINT)}, {PREPRINT: (TITLE + '.', 'Lin')})
    rows, stats = scan(frame(), client)
    assert [(r['alias'], r['status'], r['side']) for r in rows] == [(PREPRINT, 'auto', 'r')]
    assert stats['journal_dois'] == 2
    rows, _ = scan(frame(alt_identifier_r='https://doi.org/' + PREPRINT.upper()), client)
    assert rows == []


def test_renamed_or_other_author_preprint_needs_review():
    """Without a title and first-author match an alias is only proposed."""
    for bibliography in [('The everyday belief bias', 'Lin'), (TITLE, 'Jones'), ('', '')]:
        client = FakeClient({JOURNAL: work(JOURNAL, PREPRINT)}, {PREPRINT: bibliography})
        rows, _ = scan(frame(), client)
        assert [r['status'] for r in rows] == ['review']


def test_osf_versions_are_all_recorded_once_one_version_matches():
    """Reference lists cite specific OSF versions, so every listed version is kept."""
    v1, v2 = PREPRINT + '_v1', PREPRINT + '_v2'
    assert osf_version(v2) == (PREPRINT, 2) and osf_version(PREPRINT) == (PREPRINT, 0)
    client = FakeClient({JOURNAL: work(JOURNAL, v1, v2)},
                        {v1: ('The everyday belief bias', 'Lin'), v2: (TITLE, 'Lin')})
    rows, _ = scan(frame(), client)
    assert sorted((r['alias'], r['status']) for r in rows) == [(v1, 'auto'), (v2, 'auto')]
    # An already recorded version verifies the others; recorded DOIs are not repeated.
    rows, _ = scan(frame(alt_identifier_r=v2), client)
    assert [(r['alias'], r['status']) for r in rows] == [(v1, 'auto')]
    # No version matches: every version is held for review.
    client = FakeClient({JOURNAL: work(JOURNAL, v1, v2)}, {v1: ('Other', 'Lin'), v2: ('Other', 'Lin')})
    assert [r['status'] for r in scan(frame(), client)[0]] == ['review', 'review']


def test_repositories_journals_and_cshl_journals_are_not_aliases():
    """Only preprint-server DOIs become aliases; other merged copies are ignored."""
    client = FakeClient({JOURNAL: work(JOURNAL, '10.17605/osf.io/abcde', '10.1101/lm.035493.114',
                                       '10.5167/uzh-1', '10.9999/other-journal')}, {})
    assert scan(frame(), client)[0] == []


def test_self_pair_is_reported_not_aliased():
    """OpenAlex merging a row's original and replication flags the row (FLORA-000430)."""
    client = FakeClient({JOURNAL: work(JOURNAL, ORIGINAL, PREPRINT)}, {PREPRINT: (TITLE, 'Lin')})
    rows, _ = scan(frame(), client)
    assert [(r['status'], r['alias']) for r in rows] == [('self_pair', ORIGINAL)]
    preprint_original = frame(doi_o='10.31235/osf.io/3ye4b')
    client = FakeClient({JOURNAL: work(JOURNAL, '10.31235/osf.io/3ye4b')}, {})
    assert [r['status'] for r in scan(preprint_original, client)[0]] == ['self_pair']
    # Through the other side's aliases, and through another OSF version.
    client = FakeClient({JOURNAL: work(JOURNAL, PREPRINT)}, {PREPRINT: (TITLE, 'Lin')})
    assert [r['status'] for r in scan(frame(alt_identifier_o=PREPRINT), client)[0]] == ['self_pair']
    client = FakeClient({JOURNAL: work(JOURNAL, PREPRINT + '_v2')}, {PREPRINT + '_v2': (TITLE, 'Lin')})
    assert [r['status'] for r in scan(frame(doi_o=PREPRINT + '_v1'), client)[0]] == ['self_pair']


def test_preprint_cited_by_another_record_is_left_to_dedup():
    """A preprint that is another row's DOI is a duplicate, not an alias."""
    client = FakeClient({JOURNAL: work(JOURNAL, PREPRINT)}, {PREPRINT: (TITLE, 'Lin')})
    for cited in ({'doi_r': PREPRINT}, {'doi_o': PREPRINT, 'doi_r': '10.9999/another-replication'}):
        f = pd.concat([frame(), frame(id='FLORA-000002', **cited)], ignore_index=True)
        assert [r['status'] for r in scan(f, client)[0]] == ['deferred'], cited


def test_lookup_budget_defers_uncached_dois_only():
    """Cached DOIs are always read; new lookups stop at the per-run budget."""
    client = FakeClient({JOURNAL: work(JOURNAL, PREPRINT)}, {PREPRINT: (TITLE, 'Lin')}, cached=[JOURNAL])
    rows, stats = scan(frame(), client, max_lookups=0)
    assert [r['status'] for r in rows] == ['auto']
    assert client.requested == [JOURNAL]
    assert stats == {'journal_dois': 2, 'lookups': 0, 'deferred_lookups': 1, 'settled': 0}


def test_settled_articles_reuse_expired_lookups():
    """Articles over three years old are not looked up again once cached."""
    from preprint_aliases import settled
    assert settled(['2022'], this_year=2026) and not settled(['2023'], this_year=2026)
    assert not settled(['', 'NA'], this_year=2026)
    client = FakeClient({JOURNAL: work(JOURNAL, PREPRINT)}, {PREPRINT: (TITLE, 'Lin')}, expired=[JOURNAL])
    rows, stats = scan(frame(year_r='2020'), client, max_lookups=0, this_year=2026)
    assert [r['status'] for r in rows] == ['auto'] and client.requested == []
    assert stats['settled'] == 1 and stats['lookups'] == 0
    rows, stats = scan(frame(), client, max_lookups=0, this_year=2026)  # 2026: refresh is due
    assert rows == [] and stats['deferred_lookups'] == 2


def test_planned_alias_appends_without_duplicates():
    """Aliases append in order and an unchanged value plans no edit."""
    assert planned_alias('', [PREPRINT]) == PREPRINT
    assert planned_alias('10.1/a', [PREPRINT, PREPRINT]) == '10.1/a, ' + PREPRINT
    assert planned_alias('https://doi.org/' + PREPRINT, [PREPRINT]) is None


def test_apply_writes_only_current_records_through_editor_log(monkeypatch):
    """Automatic aliases use the editor save with its version guard; stale DOIs are skipped."""
    from unittest.mock import Mock
    import flora_edits
    import flora_service
    from preprint_aliases import ACTOR, apply_aliases
    records = {'FLORA-000001': {'export_id': 'FLORA-000001', 'doi_r': JOURNAL, 'alt_identifier_r': '10.1/a'},
               'FLORA-000002': {'export_id': 'FLORA-000002', 'doi_r': '10.1/changed', 'alt_identifier_r': ''}}
    frame = pd.DataFrame(records.values()).assign(flora_id=None)
    monkeypatch.setattr(flora_service, 'dataset', lambda cur: frame)
    monkeypatch.setattr(flora_edits, 'version', lambda cur, rid: 5)
    save = Mock(return_value={'change_id': 6})
    monkeypatch.setattr(flora_edits, 'save', save)
    monkeypatch.setattr(flora_edits, 'publish', Mock())
    rows = [{'record_id': rid, 'side': 'r', 'doi': JOURNAL, 'alias': PREPRINT, 'status': 'auto'}
            for rid in records] + [{'record_id': 'FLORA-000001', 'side': 'r', 'doi': JOURNAL,
                                    'alias': '10.2139/ssrn.9', 'status': 'review'}]
    apply_aliases(Mock(), rows)
    assert save.call_count == 1
    args = save.call_args.args
    assert args[1]['export_id'] == 'FLORA-000001'
    assert args[3] == {'alt_identifier_r': '10.1/a, ' + PREPRINT}
    assert args[5] == 5 and args[6] == {'handle': ACTOR}


def test_failed_bibliography_lookup_is_never_automatic():
    """A preprint whose registration could not be read is held as a failed lookup."""
    client = FakeClient({JOURNAL: work(JOURNAL, PREPRINT)}, {})
    def failing(doi):
        client.errors['https://api.crossref.org/works/' + doi] = 'timeout'
        return {}
    client.work = failing
    rows, _ = scan(frame(), client)
    assert [(r['status'], r['reason']) for r in rows] == [('review', 'lookup failed')]


def test_stored_ignores_malformed_cache_entries(tmp_path):
    """A corrupt cache envelope is treated as absent, not as a crash."""
    from published_versions import Client
    client = Client(tmp_path)
    path = client._path('https://example.org/a')[0]
    for text in ['null', '[]', '{"at": 1}', 'not json']:
        path.write_text(text)
        assert client.stored('https://example.org/a') is None


def test_osf_guid_is_the_base_of_osf_preprint_dois_only():
    """Versioned and unversioned preprint DOIs share a GUID; generic OSF and journals have none."""
    assert osf_guid(EZP + '_v1') == osf_guid(EZP) == 'ezp6d'
    assert osf_guid('10.31235/osf.io/3ye4b_v2') == '3ye4b'
    assert osf_guid('10.17605/osf.io/abcde') is None and osf_guid(JOURNAL) is None


def test_osf_versions_of_a_recorded_preprint_are_automatic():
    """VAL-000385 cites _v1 and OSF lists _v2: one automatic alias, never the journal
    DOI OSF serves as attributes.doi. Records citing one DOI share one request."""
    f = frame(doi_o='10.1073/pnas.1211286109', doi_r=EZP + '_v1')
    client = FakeClient({}, {}, osf={'ezp6d': versions(EZP + '_v2', EZP + '_v1')})
    rows, _ = scan(f, client, osf_client=client)
    assert [(r['side'], r['doi'], r['alias'], r['status']) for r in rows] == [('r', EZP + '_v1', EZP + '_v2', 'auto')]
    assert rows[0]['reason'] == 'OSF version of recorded preprint ' + EZP + '_v1'
    assert rows[0]['evidence_url'] == 'https://api.osf.io/v2/preprints/ezp6d/versions/'
    assert rows[0]['alias_title'] == TITLE
    assert client.params == {'fields[preprints]': 'title,preprint_doi_created,date_withdrawn,reviews_state',
                             'page[size]': 100}
    client.requested = []
    rows, _ = scan(pd.concat([f, f.assign(id='FLORA-000002')], ignore_index=True), client, osf_client=client)
    assert [(r['record_id'], r['status']) for r in rows] == [('FLORA-000001', 'auto'), ('FLORA-000002', 'auto')]
    assert client.requested.count('ezp6d') == 1
    assert osf_rows(f, {}) == []  # an unknown GUID: OSF's 404


def test_only_versions_osf_reports_are_added():
    """A recorded alias counts as the record's preprint; the unversioned DOI and eu9cj's
    _v1, which OSF does not report, are never constructed."""
    osf = {'ezp6d': versions(EZP + '_v1', EZP + '_v2'), 'eu9cj': versions('10.31234/osf.io/eu9cj')}
    assert osf_rows(frame(alt_identifier_r=EZP + '_v1'), osf) == [('FLORA-000001', 'r', EZP + '_v2', 'auto')]
    assert osf_rows(frame(doi_r=EZP), osf) == [('FLORA-000001', 'r', EZP + '_v1', 'auto'),
                                               ('FLORA-000001', 'r', EZP + '_v2', 'auto')]
    assert osf_rows(frame(doi_r='10.31234/osf.io/eu9cj'), osf) == []
    assert osf_rows(frame(doi_r=EZP + '_v2'), {'ezp6d': versions(EZP + '_v2')}) == []


def test_unregistered_unaccepted_or_other_prefix_versions_need_review():
    """Only accepted, unwithdrawn versions with a registered DOI under a prefix the
    side records are automatic."""
    f = frame(doi_r=EZP + '_v1')
    for change in ({'preprint_doi_created': None}, {'date_withdrawn': '2025-06-01', 'preprint_doi_created': None},
                   {'reviews_state': 'withdrawn'}, {'reviews_state': 'pending'}, {'reviews_state': 'initial'}):
        assert osf_rows(f, {'ezp6d': versions(EZP + '_v2', changes={EZP + '_v2': change})})[0][3] == 'review', change
    other = '10.31219/osf.io/ezp6d_v2'
    assert osf_rows(f, {'ezp6d': versions(other)})[0][3] == 'review'
    # Any prefix the side records counts, not only its DOI's.
    both = frame(doi_r=EZP + '_v1', alt_identifier_r='10.31219/osf.io/ezp6d_v1')
    assert osf_rows(both, {'ezp6d': versions(other)})[0][3] == 'auto'


def test_osf_self_pair_is_reported_not_aliased():
    """A preprint recorded on both sides, directly or as an alias, flags each side;
    a side OpenAlex already flagged gets no OSF rows."""
    osf = {'ezp6d': versions(EZP, EZP + '_v1', EZP + '_v2')}
    assert osf_rows(frame(doi_o=EZP + '_v1', doi_r=EZP + '_v2'), osf) == [
        ('FLORA-000001', 'o', EZP + '_v2', 'self_pair'), ('FLORA-000001', 'r', EZP + '_v1', 'self_pair')]
    assert osf_rows(frame(alt_identifier_o=EZP, doi_r=EZP + '_v1'), osf) == [
        ('FLORA-000001', 'o', EZP + '_v1', 'self_pair'), ('FLORA-000001', 'r', EZP, 'self_pair')]
    # A paired side gets no automatic aliases for another preprint either.
    other = '10.31234/osf.io/abcde'
    both = {**osf, 'abcde': versions(other + '_v1', other + '_v2')}
    assert osf_rows(frame(doi_o=EZP + '_v1', doi_r=EZP + '_v2', alt_identifier_r=other + '_v1'), both) == [
        ('FLORA-000001', 'o', EZP + '_v2', 'self_pair'), ('FLORA-000001', 'r', EZP + '_v1', 'self_pair')]
    client = FakeClient({JOURNAL: work(JOURNAL, ORIGINAL)}, {}, osf=osf)
    rows, _ = scan(frame(alt_identifier_r=EZP + '_v1'), client, osf_client=client)
    assert [(r['alias'], r['status']) for r in rows] == [(ORIGINAL, 'self_pair')]


def test_osf_versions_cited_by_other_records_are_deferred():
    """A version that is another record's DOI is a duplicate; records citing different
    versions of one preprint are all held, while identical DOIs are not."""
    osf = {'ezp6d': versions(EZP + '_v1', EZP + '_v2')}
    f = records({'alt_identifier_r': EZP + '_v1'}, {'doi_r': EZP + '_v2'})
    assert osf_rows(f, osf) == [('FLORA-000001', 'r', EZP + '_v2', 'deferred'),
                                ('FLORA-000002', 'r', EZP + '_v1', 'auto')]
    f = records({'doi_r': EZP + '_v1'}, {'doi_r': EZP}, {'doi_r': EZP + '_v1'})
    rows = osf_rows(f, osf)
    assert len(rows) == 4 and {status for *_, status in rows} == {'deferred'}


def test_osf_budget_and_failure_defer_only_uncached_lists():
    """Cached lists are always read. New requests stop at the budget, and after a
    failure, which skips only its own preprint; OpenAlex rows are unaffected."""
    guids = ['2j9hr', 'ezp6d', 'zk2ar']
    osf = {g: versions(f'10.31235/osf.io/{g}_v1', f'10.31235/osf.io/{g}_v2') for g in guids}
    f = records(*({'doi_r': f'10.31235/osf.io/{g}_v1'} for g in guids))
    client = FakeClient({}, {}, cached=['zk2ar'], osf=osf)
    rows, stats = scan(f, client, osf_client=client, max_osf_lookups=1)
    assert [osf_guid(r['alias']) for r in rows] == ['2j9hr', 'zk2ar'] and client.requested == [ORIGINAL, '2j9hr']
    assert (stats['osf_lookups'], stats['deferred_osf_lookups']) == (1, 1)
    client = FakeClient({ORIGINAL: work(ORIGINAL, PREPRINT)}, {}, cached=['zk2ar'], osf=osf, failing=['2j9hr'])
    rows, stats = scan(f, client, osf_client=client)
    assert sorted({(r['alias'], r['status']) for r in rows}) == [(PREPRINT, 'review'),
                                                                ('10.31235/osf.io/zk2ar_v2', 'auto')]
    assert client.requested == [ORIGINAL, '2j9hr'] and len(client.errors) == 1
    assert (stats['osf_lookups'], stats['deferred_osf_lookups']) == (1, 1)


def test_alias_proposed_by_openalex_and_osf_gets_one_row():
    """The OpenAlex row wins, whatever its status."""
    osf = {'ezp6d': versions(EZP + '_v1', EZP + '_v2')}
    client = FakeClient({JOURNAL: work(JOURNAL, EZP + '_v1', EZP + '_v2')}, {}, osf=osf)
    rows, _ = scan(frame(alt_identifier_r=EZP + '_v1'), client, osf_client=client)
    assert [(r['alias'], r['status'], 'origin' in r) for r in rows] == [(EZP + '_v2', 'auto', False)]
    f = records({'alt_identifier_r': EZP + '_v1'}, {'doi_r': EZP + '_v2'})
    rows, _ = scan(f, client, osf_client=client)
    assert [(r['alias'], r['status'], 'origin' in r) for r in rows if r['record_id'] == 'FLORA-000001'] == [
        (EZP + '_v2', 'deferred', False)]


def test_osf_stats_appear_only_with_an_osf_client():
    """OSF counters, truncated lists included, are added only when OSF is scanned."""
    page = 'https://api.osf.io/v2/preprints/ezp6d/versions/?page=2'
    client = FakeClient({}, {}, osf={'ezp6d': versions(EZP + '_v2', next_page=page)})
    assert 'osf_preprints' not in scan(frame(doi_r=EZP + '_v1'), client)[1]
    stats = scan(frame(doi_r=EZP + '_v1'), client, osf_client=client)[1]
    assert {k: stats[k] for k in ('osf_preprints', 'osf_lookups', 'deferred_osf_lookups', 'osf_truncated')} == {
        'osf_preprints': 1, 'osf_lookups': 1, 'deferred_osf_lookups': 0, 'osf_truncated': 1}


def test_apply_notes_osf_versions_and_skips_removed_preprints(monkeypatch):
    """OSF aliases get their own note, joined to OpenAlex's on one side; a row whose
    preprint the live record no longer records is skipped."""
    from unittest.mock import Mock
    import flora_edits
    import flora_service
    from preprint_aliases import apply_aliases
    live = {'FLORA-000001': {'export_id': 'FLORA-000001', 'doi_r': JOURNAL, 'alt_identifier_r': EZP + '_v1'},
            'FLORA-000002': {'export_id': 'FLORA-000002', 'doi_r': JOURNAL, 'alt_identifier_r': ''}}
    frame = pd.DataFrame(live.values()).assign(flora_id=None)
    monkeypatch.setattr(flora_service, 'dataset', lambda cur: frame)
    monkeypatch.setattr(flora_edits, 'version', lambda cur, rid: 5)
    save = Mock(return_value={'change_id': 6})
    monkeypatch.setattr(flora_edits, 'save', save)
    monkeypatch.setattr(flora_edits, 'publish', Mock())
    osf = {'side': 'r', 'doi': JOURNAL, 'alias': EZP + '_v2', 'status': 'auto', 'origin': 'osf:' + EZP + '_v1'}
    rows = [{**osf, 'record_id': rid} for rid in live] + [
        {'record_id': 'FLORA-000001', 'side': 'r', 'doi': JOURNAL, 'alias': PREPRINT, 'status': 'auto'}]
    apply_aliases(Mock(), rows)
    assert save.call_count == 1
    args = save.call_args.args
    assert args[1]['export_id'] == 'FLORA-000001'
    assert args[3] == {'alt_identifier_r': f'{EZP}_v1, {PREPRINT}, {EZP}_v2'}
    assert args[7] == {'alt_identifier_r': 'Preprint version listed by OpenAlex; preprint title and first author '
                       f'match: {PREPRINT}; Versions OSF lists for the recorded preprint: {EZP}_v2'}
