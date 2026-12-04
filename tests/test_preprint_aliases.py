import pandas as pd

from preprint_aliases import osf_version, planned_alias, scan

JOURNAL = '10.1037/xge0001467'
ORIGINAL = '10.1111/original'
PREPRINT = '10.31234/osf.io/8fkpy'
TITLE = 'Conscientiousness does not moderate the association between political ideology'


class FakeClient:
    """OpenAlex works by DOI and registered preprint bibliographies by DOI."""
    def __init__(self, works, bibliographies, cached=(), expired=()):
        self.works, self.bibliographies, self.cached = works, bibliographies, set(cached)
        self.expired = set(expired)
        self.errors, self.requested = {}, []

    def fresh(self, url, params=None):
        return url.rsplit('doi.org/', 1)[-1] in self.cached

    def stored(self, url, params=None):
        doi = url.rsplit('doi.org/', 1)[-1]
        return self.works.get(doi, {}) if doi in self.cached or doi in self.expired else None

    def get(self, url, params=None):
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
    monkeypatch.setattr(flora_service, 'get_record', lambda cur, rid: records.get(rid))
    monkeypatch.setattr(flora_edits, 'version', lambda cur, rid: 5)
    save = Mock(return_value={'change_id': 6})
    monkeypatch.setattr(flora_service, 'update_record', save)
    rows = [{'record_id': rid, 'side': 'r', 'doi': JOURNAL, 'alias': PREPRINT, 'status': 'auto'}
            for rid in records] + [{'record_id': 'FLORA-000001', 'side': 'r', 'doi': JOURNAL,
                                    'alias': '10.2139/ssrn.9', 'status': 'review'}]
    apply_aliases(Mock(), rows)
    assert save.call_count == 1
    args = save.call_args.args
    assert args[1] == 'FLORA-000001' and args[2] == {'alt_identifier_r': '10.1/a, ' + PREPRINT}
    assert args[4] == 5 and args[5] == {'handle': ACTOR}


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
