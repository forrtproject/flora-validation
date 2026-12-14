# FLoRA preparation report

Generated: 2026-12-14T03:21:31+00:00

Status: **needs review**

Mode: built from the database

Rows: 3,086

## Stages

- build flora.csv and check IDs: passed
- structural validation: needs review — 26 problems and 11 possible problems
- network validation: needs review
- release files and history: passed
- store dataset: passed — 3,086 rows in flora_data
- write output files: passed

## Warnings

- 63 records left out for a missing title; see flora_export_log.csv.
- 66 merged records whose duplicates gave different outcomes; see dup_outcome_conflicts.csv.
- 23 preprint duplicate pairs awaiting a decision (FLoRA tab, Preprint duplicates); see preprint_dedup_candidates.csv.
- Structural validation found 26 problems and 11 possible problems.
- Network validation needs review: 20 problems and 73 possible problems. Original work types unavailable for 226 DOI(s); previous review decisions retained. This screening is advisory..

## Stored dataset

- 3,086 rows stored in `flora_data`, which Download full CSV and the public API serve.

## Diagnostic files

- flora_export_log.csv: 63 records left out for a missing title.
- dup_outcome_conflicts.csv: 66 merged records whose duplicates gave different outcomes.
- preprint_dedup_candidates.csv: 23 preprint duplicate pairs awaiting a decision (FLoRA tab, Preprint duplicates).

The JSON report lists the affected records.

## FLoRA structural validation

_Generated: 2026-12-14 03:32:44 UTC | Dataset: 3,086 rows_

Each item names the FLoRA record by its FLoRA ID and `doi_o | doi_r` (or `url_r`), says what is wrong and, after the dash, gives the value.

### Problems (26)

**Invalid URLs** (3 findings):

_A url column holds something other than one complete http(s) link._

- VAL-000640 (`10.1086/265467 | 10.1027/1864-9335/a000178`): url_r holds a DOI, not a link — `10.1027/1864-9335/a000178`
- VAL-000643 (`10.1080/00224545.1936.9919891 | 10.1027/1864-9335/a000178`): url_r holds a DOI, not a link — `10.1027/1864-9335/a000178`
- VAL-000649 (`10.1016/j.jesp.2009.03.009 | 10.1027/1864-9335/a000178`): url_r holds a DOI, not a link — `10.1027/1864-9335/a000178`

**Duplicate records** (8 findings):

_Rows the build would have made one record: the same type, doi_o, doi_r and url_r, or the same DOIs with one url_r between them._

- FRED-000283, REPL-000361 (`10.1111/j.1467-9280.2008.02227.x | 10.1027/1864-9335/a000186`): 2 rows the build would make one record — `replication|10.1111/j.1467-9280.2008.02227.x|10.1027/1864-9335/a000186|`
- REPL-000933, REPL-001497 (`10.1007/s10683-015-9437-0 | 10.1007/s40881-022-00118-y`): 2 rows the build would make one record — `replication|10.1007/s10683-015-9437-0|10.1007/s40881-022-00118-y|`
- REPL-001150, VAL-000111 (`10.1073/pnas.1421435112 | 10.1111/ejn.14347`): 2 rows the build would make one record — `replication|10.1073/pnas.1421435112|10.1111/ejn.14347|`
- FRED-000199, FRED-000200 (`10.1037/0096-3445.135.4.641 | 10.1037/pspa0000214`): 2 rows the build would make one record — `replication|10.1037/0096-3445.135.4.641|10.1037/pspa0000214|`
- VAL-000207, VAL-000591 (`10.1162/jocn.2008.21154 | 10.3389/fnhum.2021.680885`): 2 rows the build would make one record — `replication|10.1162/jocn.2008.21154|10.3389/fnhum.2021.680885|`
- VAL-000260, VAL-000345 (`10.1073/pnas.0804388105 | 10.1016/j.infbeh.2019.03.005`): 2 rows the build would make one record — `replication|10.1073/pnas.0804388105|10.1016/j.infbeh.2019.03.005|doi.org/10.31234/osf.io/fs2ez`
- VAL-000285, VAL-000607 (`10.1027/1618-3169/a000414 | 10.1027/1618-3169/a000486`): 2 rows the build would make one record — `replication|10.1027/1618-3169/a000414|10.1027/1618-3169/a000486|osf.io/tj4sh`
- VAL-000293, VAL-000549 (`10.1111/puar.12401 | 10.1080/14719037.2016.1195009`): 2 rows the build would make one record — `replication|10.1111/puar.12401|10.1080/14719037.2016.1195009|`

<details><summary><b>Missing required fields</b> (15 findings)</summary>

_title_o, title_r, doi_r or url_r, and an identifier for the original: doi_o, a url_o that is a link or DOI (not a title), alt_identifier_o or oa_work_id_o._

- REPL-000077 (`| 10.1016/j.lindif.2015.03.029`): the original has no identifier: no doi_o, url_o, alt_identifier_o or oa_work_id_o
- REPL-000091 (`| 10.1177/2053168016652420`): the original has no identifier: no doi_o, url_o, alt_identifier_o or oa_work_id_o
- REPL-000141 (`| 10.1177/0016986220932533`): the original has no identifier: no doi_o, url_o, alt_identifier_o or oa_work_id_o
- REPL-000146 (`| 10.1002/aur.2496`): the original has no identifier: no doi_o, url_o, alt_identifier_o or oa_work_id_o
- REPL-000234 (`| 10.18148/srm/2012.v6i1.5092`): the original has no identifier: no doi_o, url_o, alt_identifier_o or oa_work_id_o
- REPL-000241 (`| 10.1103/physrevstper.10.010110`): the original has no identifier: no doi_o, url_o, alt_identifier_o or oa_work_id_o
- REPL-000244 (`| 10.1080/22243534.2015.11828344`): the original has no identifier: no doi_o, url_o, alt_identifier_o or oa_work_id_o
- REPL-000306 (`| 10.1017/cnj.2023.13`): the original has no identifier: no doi_o, url_o, alt_identifier_o or oa_work_id_o
- REPL-000356 (`| 10.1177/0958928712471227`): the original has no identifier: no doi_o, url_o, alt_identifier_o or oa_work_id_o
- REPL-000448 (`| 10.1371/journal.pone.0120644`): the original has no identifier: no doi_o, url_o, alt_identifier_o or oa_work_id_o
- REPL-000621 (`| 10.5539/ibr.v5n4p71`): the original has no identifier: no doi_o, url_o, alt_identifier_o or oa_work_id_o
- REPL-000167 (`| 10.1177/0098628311421328`): the original has no identifier: no doi_o, url_o, alt_identifier_o or oa_work_id_o
- REPL-000357 (`| 10.1177/1029864913489703`): the original has no identifier: no doi_o, url_o, alt_identifier_o or oa_work_id_o
- REPL-001403 (`| 10.17885/heiup.1157.c19369`): the original has no identifier: no doi_o, url_o, alt_identifier_o or oa_work_id_o
- VAL-000394 (`| 10.5406/bulcouresmusedu.193.0045`): the original has no identifier: no doi_o, url_o, alt_identifier_o or oa_work_id_o

</details>

### Possible problems (11)

_Heuristics: a person decides whether each one is a problem._

**Replication year before original year** (5 findings):

_Could be swapped entries or a data-entry error. Not reported when the original has a preprint or other earlier version._

- REPL-000014 (`10.1080/13639080.2011.573776 | 10.1007/s12186-012-9090-0`): year_r is before year_o (2013) — `2012`
- REPL-000476 (`10.1002/bin.1836 | 10.1002/jaba.659`): year_r is before year_o (2021) — `2019`
- REPL-001689 (`10.1177/1042258719892987 | 10.1111/apps.12247`): year_r is before year_o (2021) — `2020`
- VAL-000528 (`10.1007/s10389-020-01338-4 | 10.3389/fpubh.2021.620264`): year_r is before year_o (2022) — `2021`
- VAL-000557 (`10.1080/21670811.2021.1969974 | 10.1037/tmb0000083`): year_r is before year_o (2023) — `2022`

**Same paper pair as replication and reproduction** (5 findings):

_The same doi_o and doi_r (or url_r, without a doi_r) as a replication and as a reproduction: possibly one coding entered in both sheets._

- REPL-000312, REPRO-000378 (`10.1086/669122 | 10.31235/osf.io/2nwft`): the same paper pair is published as a replication and as a reproduction — `replication, reproduction`
- REPL-000748, REPRO-000376 (`10.1016/s0883-9026(02)00097-6 | 10.1177/10422587251322409`): the same paper pair is published as a replication and as a reproduction — `replication, reproduction`
- REPL-001309, REPRO-000305 (`10.1086/511995 | 10.5018/economics-ejournal.ja.2017-13`): the same paper pair is published as a replication and as a reproduction — `replication, reproduction`
- REPRO-000340, VAL-000127 (`10.1257/0002828054201242 | 10.1002/jae.2922`): the same paper pair is published as a replication and as a reproduction — `replication, reproduction`
- REPL-001633, REPRO-000018 (`10.1257/aer.20201550 | https://shs.hal.science/hal-05474766/`): the same paper pair is published as a replication and as a reproduction — `replication, reproduction`

**Pair entered both ways round** (1 finding):

_One row's doi_o and doi_r are another row's doi_r and doi_o._

- REPL-000476, REPL-000529: the paper pair is entered both ways round: one row's original is the other's replication — `10.1002/bin.1836 | 10.1002/jaba.659`

---

**Checks passed:**

- Outcome values valid
- Text fields hold text
- Type values valid
- Source values valid
- Year ranges reasonable
- DOI format valid
- Identifier lists use one separator
- DOI mapped to conflicting references
- No title_r marks a retraction, no title_o is a notice of one
- No 'NA'/'N/A' strings
- No mis-decoded characters
- References name their authors
- Report links lead to the report
- Replication titles look like titles


## FLoRA network validation

_Generated: 2026-12-14 03:32:44 UTC | Dataset: 3,086 rows_

**Original work types unavailable for 226 DOI(s); previous review decisions retained. This screening is advisory..**

Each item names the FLoRA records carrying the DOI or link by FLoRA ID, says what is wrong and, after the dash, gives the DOI or link.

### Problems (20)

**Retracted papers:** none

**DOIs not registered at doi.org** (8 findings):

- VAL-000005 (`10.1016/j.im.2015.06.009 | 10.17705/1atrr.00068`): doi_r is not registered at doi.org — `10.17705/1atrr.00068`
- VAL-000107 (`10.25300/misq/2018/13853 | 10.17705/1atrr.00067`): doi_r is not registered at doi.org — `10.17705/1atrr.00067`
- VAL-000125 (`10.1287/isre.1040.0032 | 10.17705/1atrr.00046`): doi_r is not registered at doi.org — `10.17705/1atrr.00046`
- VAL-000138 (`10.5465/amj.2010.51468978 | 10.17705/1atrr.00066`): doi_r is not registered at doi.org — `10.17705/1atrr.00066`
- VAL-000185 (`10.1080/07421222.2017.1394083 | 10.17705/1atrr.00055`): doi_r is not registered at doi.org — `10.17705/1atrr.00055`
- VAL-000215 (`10.2307/249754 | 10.17705/1atrr.00064`): doi_r is not registered at doi.org — `10.17705/1atrr.00064`
- VAL-000427 (`10.1287/isre.1040.0032 | 10.17705/1atrr.00061`): doi_r is not registered at doi.org — `10.17705/1atrr.00061`
- VAL-000617 (`10.1023/a:1009986821907 | 10.17705/1atrr.00045`): doi_r is not registered at doi.org — `10.17705/1atrr.00045`

<details><summary><b>Dead links</b> (12 findings)</summary>

- REPL-000073 (`10.3102/0002831211419649 | 10.1037/a0036307`): oa_url_r is dead (connection refused; an open-access link from enrichment, not from the source record) — `http://orbilu.uni.lu/handle/10993/18672`
- REPL-001099 (`10.1037/edu0000115 | 10.1037/edu0000433`): oa_url_r is dead (connection refused; an open-access link from enrichment, not from the source record) — `http://orbilu.uni.lu/handle/10993/45413`
- REPL-001213 (`10.1123/jmld.2015-0036 | 10.51224/cik.v1i2.39`): oa_url_r is dead (HTTP 404; an open-access link from enrichment, not from the source record) — `https://storkjournals.org/index.php/cik/article/download/39/23`
- FRED-000772 (`10.1177/0956797611434748 | 10.1016/j.cognition.2014.09.003`): oa_url_r is dead (connection refused; an open-access link from enrichment, not from the source record) — `http://orbilu.uni.lu/handle/10993/17967`
- VAL-000534 (`10.2147/ott.s136006 | 10.1016/j.tranon.2017.09.008`): oa_url_o is dead (HTTP 404; an open-access link from enrichment, not from the source record) — `https://www.dovepress.com/getfile.php?fileID=35846`
- VAL-000535 (`10.2147/ott.s129042 | 10.1016/j.tranon.2017.09.008`): oa_url_o is dead (HTTP 404; an open-access link from enrichment, not from the source record) — `https://www.dovepress.com/getfile.php?fileID=34813`
- VAL-000571 (`10.2147/ppa.s30763 | 10.2147/ppa.s96880`): url_r is dead (HTTP 404) — `https://www.dovepress.com/getfile.php?fileID=29102`
- VAL-000571 (`10.2147/ppa.s30763 | 10.2147/ppa.s96880`): oa_url_r is dead (HTTP 404; an open-access link from enrichment, not from the source record) — `https://www.dovepress.com/getfile.php?fileID=29102`
- VAL-000571 (`10.2147/ppa.s30763 | 10.2147/ppa.s96880`): oa_url_o is dead (HTTP 404; an open-access link from enrichment, not from the source record) — `https://www.dovepress.com/getfile.php?fileID=13146`
- VAL-000595 (`10.1016/j.cub.2012.05.054 | 10.1016/j.brainres.2018.06.031`): url_o is dead (the DOI is not registered at doi.org) — `https://doi.org/10.1523/jneurosci.1915-12.2012`
- VAL-000620 (`10.1163/9789004270848_008 | 10.5117/tvt2017.1.jans`): url_o is dead (the DOI is not registered at doi.org) — `https://doi.org/10.5117/tvt2015.1.graa`
- VAL-000711 (`10.1177/0731948718821091 | 10.1177/07419325211016048`): url_o is dead (the DOI is not registered at doi.org) — `https://doi.org/10.1177/0014402916663612`

</details>

### Possible problems (73)

_Heuristics: a person decides whether each one is a problem._

**Expressions of concern** (3 findings):

- FRED-000510 (`10.1111/j.0956-7976.2004.00757.x | 10.1525/collabra.32572`): doi_o has an expression of concern (Retraction Watch) — `10.1111/j.0956-7976.2004.00757.x`
- FRED-000906 (`10.1509/jmkr.45.6.633 | 10.1177/2515245918781032`): doi_o has an expression of concern (Retraction Watch) — `10.1509/jmkr.45.6.633`
- FRED-000187 (`10.1177/0956797611432497 | 10.1027/1864-9335/a000191`): doi_o has an expression of concern (Retraction Watch) — `10.1177/0956797611432497`

**Original probably has a DOI** (3 findings):

- REPL-000409 (`| 10.1111/jpr.12599`): doi_o is blank; Crossref lists this paper with a DOI: 'Assimilation and Contrast Effects of Culture Priming Among Hong Kong Chinese' (2016, Ng) — `10.1177/0022022116631826`
- REPL-000412 (`| 10.36948/ijfmr.2025.v07i06.61995`): doi_o is blank; Crossref lists this paper with a DOI: 'Retro-cue benefits in working memory without sustained focal attention' (2014, Rerko) — `10.3758/s13421-013-0392-8`
- REPL-001445 (`| 10.1525/collabra.163080`): doi_o is blank; Crossref lists this paper with a DOI: 'The dark side of self- and social perception: Black uniforms and aggression in …' (1988, Frank) — `10.1037/0022-3514.54.1.74`

**Original target needs review (higher priority):** none

<details><summary><b>Original publication format needs review</b> (67 findings)</summary>

- REPL-000015 (`10.1037/bar0000276 | 10.1002/bin.70067`): Publication-format review. OpenAlex type: letter. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1037/bar0000276 — `10.1037/bar0000276`
- REPL-000019 (`10.1145/3328778.3366948 | 10.1080/08993408.2022.2071543`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1145/3328778.3366948 — `10.1145/3328778.3366948`
- REPL-000045 (`10.1002/ana.22403 | 10.1161/strokeaha.111.623090`): Publication-format review. OpenAlex type: review. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1002/ana.22403 — `10.1002/ana.22403`
- REPL-000060 (`10.1017/cbo9781139524575.009 | 10.1111/j.1540-4781.2011.01236.x`): Publication-format review. OpenAlex type: book-chapter. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1017/cbo9781139524575.009 — `10.1017/cbo9781139524575.009`
- REPL-000099 (`10.18653/v1/p16-2067 | 10.18653/v1/d17-1076`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.18653/v1/p16-2067 — `10.18653/v1/p16-2067`
- REPL-000107 (`10.1073/pnas.0905267106 | 10.1038/s41598-018-35209-6`): Publication-format review. OpenAlex type: letter. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1073/pnas.0905267106 — `10.1073/pnas.0905267106`
- REPL-000153 (`10.1093/acprof:oso/9780190205782.001.0001 | 10.1017/s0003055422000946`): Publication-format review. OpenAlex type: book. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1093/acprof:oso/9780190205782.001.0001 — `10.1093/acprof:oso/9780190205782.001.0001`
- REPL-000225 (`10.1038/ng.3598 | 10.1371/journal.pone.0261477`): Publication-format review. OpenAlex type: review. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1038/ng.3598 — `10.1038/ng.3598`
- REPL-000233 (`10.1145/1368088.1368161 | 10.1109/esem.2011.30`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1145/1368088.1368161 — `10.1145/1368088.1368161`
- REPL-000242 (`10.1109/icse.2007.32 | 10.1145/2652524.2652556`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1109/icse.2007.32 — `10.1109/icse.2007.32`
- REPL-000267 (`10.18420/muc2017-up-0002 | 10.1016/j.heliyon.2019.e02434`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.18420/muc2017-up-0002 — `10.18420/muc2017-up-0002`
- REPL-000285 (`10.1145/3517745.3561436 | 10.1145/3618257.3624820`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1145/3517745.3561436 — `10.1145/3517745.3561436`
- REPL-000313 (`10.7551/mitpress/4117.003.0010 | 10.1515/gcla-2014-0004`): Publication-format review. OpenAlex type: book-chapter. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.7551/mitpress/4117.003.0010 — `10.7551/mitpress/4117.003.0010`
- REPL-000327 (`10.1016/b978-0-12-205050-3.50008-7 | 10.1007/s11205-005-5074-x`): Publication-format review. OpenAlex type: book-chapter. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1016/b978-0-12-205050-3.50008-7 — `10.1016/b978-0-12-205050-3.50008-7`
- REPL-000520 (`10.1145/3180155.3180192 | 10.48550/arxiv.2603.15935`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1145/3180155.3180192 — `10.1145/3180155.3180192`
- REPL-000534 (`10.1007/978-3-031-76332-8_21 | 10.57229/2834-2267.1072`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1007/978-3-031-76332-8_21 — `10.1007/978-3-031-76332-8_21`
- REPL-000623 (`10.1093/acprof:osobl/9780199927418.003.0013 | 10.1080/09515089.2014.893288`): Publication-format review. OpenAlex type: book-chapter. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1093/acprof:osobl/9780199927418.003.0013 — `10.1093/acprof:osobl/9780199927418.003.0013`
- REPL-000646 (`10.3998/mpub.9946611 | 10.1017/xps.2020.18`): Publication-format review. OpenAlex type: book. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.3998/mpub.9946611 — `10.3998/mpub.9946611`
- REPL-000704 (`10.1145/2025113.2025141 | 10.1109/esem.2015.7321191`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1145/2025113.2025141 — `10.1145/2025113.2025141`
- REPL-000709 (`10.1145/1449715.1449724 | 10.1109/tvcg.2021.3101854`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1145/1449715.1449724 — `10.1145/1449715.1449724`
- REPL-000724 (`10.1075/sibil.9.05bre | 10.1111/j.1944-9720.2010.01057.x`): Publication-format review. OpenAlex type: book-chapter. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1075/sibil.9.05bre — `10.1075/sibil.9.05bre`
- REPL-000758 (`10.1177/0022219421997103 | 10.1177/00222194231215031`): Publication-format review. OpenAlex type: review. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1177/0022219421997103 — `10.1177/0022219421997103`
- REPL-000850 (`10.1038/ng.2802 | 10.18632/oncotarget.7945`): Publication-format review. OpenAlex type: review. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1038/ng.2802 — `10.1038/ng.2802`
- REPL-000881 (`10.1145/2380718.2380739 | 10.1017/s1930297500002941`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1145/2380718.2380739 — `10.1145/2380718.2380739`
- REPL-000898 (`10.1017/s0140525x07001185 | 10.1093/cercor/bhaa282`): Publication-format review. OpenAlex type: review. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1017/s0140525x07001185 — `10.1017/s0140525x07001185`
- REPL-000917 (`10.1145/985692.985709 | 10.1093/hcr/hqab019`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1145/985692.985709 — `10.1145/985692.985709`
- REPL-000922 (`10.1145/3379597.3387482 | 10.1109/icpc52881.2021.00052`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1145/3379597.3387482 — `10.1145/3379597.3387482`
- REPL-000966 (`10.4324/9780203865972-24 | 10.1098/rsos.250290`): Publication-format review. OpenAlex type: book-chapter. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.4324/9780203865972-24 — `10.4324/9780203865972-24`
- REPL-000977 (`10.1109/vis54172.2023.00016 | 10.1109/vis60296.2025.00070`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1109/vis54172.2023.00016 — `10.1109/vis54172.2023.00016`
- REPL-001019 (`10.18653/v1/2020.findings-emnlp.139 | 10.1109/iwsc55060.2022.00015`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.18653/v1/2020.findings-emnlp.139 — `10.18653/v1/2020.findings-emnlp.139`
- REPL-001038 (`10.2307/3512141 | 10.1111/j.1468-5906.2009.01499.x`): Publication-format review. OpenAlex type: book-review. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.2307/3512141 — `10.2307/3512141`
- REPL-001071 (`10.4159/9780674369542 | 10.1017/ssh.2017.27`): Publication-format review. OpenAlex type: book. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.4159/9780674369542 — `10.4159/9780674369542`
- REPL-001117 (`10.1145/1404520.1404531 | 10.1080/08993408.2022.2079866`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1145/1404520.1404531 — `10.1145/1404520.1404531`
- REPL-001141 (`10.48550/arxiv.2103.01209 | 10.48550/arxiv.2303.08577`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.48550/arxiv.2103.01209 — `10.48550/arxiv.2103.01209`
- REPL-001181 (`10.1093/acprof:osobl/9780199927418.003.0013 | 10.1080/09515089.2013.878834`): Publication-format review. OpenAlex type: book-chapter. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1093/acprof:osobl/9780199927418.003.0013 — `10.1093/acprof:osobl/9780199927418.003.0013`
- REPL-001248 (`10.4324/9780203718087-5 | 10.3390/jintelligence7010006`): Publication-format review. OpenAlex type: book-chapter. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.4324/9780203718087-5 — `10.4324/9780203718087-5`
- REPL-001269 (`10.1017/cbo9780511667268.005 | 10.1017/s0261444813000049`): Publication-format review. OpenAlex type: book-chapter. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1017/cbo9780511667268.005 — `10.1017/cbo9780511667268.005`
- REPL-001273 (`10.1038/ng.2390 | 10.1155/2013/641596`): Publication-format review. OpenAlex type: review. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1038/ng.2390 — `10.1038/ng.2390`
- REPL-001275 (`10.1038/ng.2520 | 10.1371/journal.pone.0102100`): Publication-format review. OpenAlex type: review. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1038/ng.2520 — `10.1038/ng.2520`
- REPL-001278 (`10.1007/978-3-642-20677-1_13 | 10.1145/2593868.2593874`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1007/978-3-642-20677-1_13 — `10.1007/978-3-642-20677-1_13`
- REPL-001296 (`10.1038/ng.2802 | 10.18632/oncotarget.12648`): Publication-format review. OpenAlex type: review. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1038/ng.2802 — `10.1038/ng.2802`
- REPL-001297 (`10.1038/ng.2802 | 10.18632/oncotarget.9819`): Publication-format review. OpenAlex type: review. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1038/ng.2802 — `10.1038/ng.2802`
- REPL-001392 (`10.1145/2702123.2702593 | 10.1007/s10664-025-10739-6`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1145/2702123.2702593 — `10.1145/2702123.2702593`
- REPL-001632 (`10.1145/3545945.3569766 | 10.1145/3770762.3772568`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1145/3545945.3569766 — `10.1145/3545945.3569766`
- REPL-001634 (`10.1038/s41467-022-28252-5 | 10.1016/j.xjidi.2026.100490`): Publication-format review. OpenAlex type: review. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1038/s41467-022-28252-5 — `10.1038/s41467-022-28252-5`
- FRED-000269 (`10.1126/science.1091721 | 10.15626/mp.2022.3108`): Publication-format review. OpenAlex type: editorial. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1126/science.1091721 — `10.1126/science.1091721`
- FRED-000608 (`10.1145/3105726.3106182 | 10.1145/3649217.3653545`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1145/3105726.3106182 — `10.1145/3105726.3106182`
- FRED-000112 (`10.1145/3173574.3174188 | 10.1098/rsos.231240`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1145/3173574.3174188 — `10.1145/3173574.3174188`
- FRED-000085 (`10.1145/3290605.3300469 | 10.1098/rsos.231240`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1145/3290605.3300469 — `10.1145/3290605.3300469`
- FRED-000561 (`10.4324/9781032633275-7 | 10.1177/2515245918810225`): Publication-format review. OpenAlex type: book-chapter. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.4324/9781032633275-7 — `10.4324/9781032633275-7`
- VAL-000072 (`10.1037/1082-989x.6.2.161 | 10.1037/a0014697`): Publication-format review. OpenAlex type: review. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1037/1082-989x.6.2.161 — `10.1037/1082-989x.6.2.161`
- VAL-000139 (`10.36019/9781978817111 | 10.1111/j.1747-4469.2011.01256.x`): Publication-format review. OpenAlex type: book. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.36019/9781978817111 — `10.36019/9781978817111`
- VAL-000166 (`10.1145/3196398.3196421 | 10.7717/peerj-cs.245`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1145/3196398.3196421 — `10.1145/3196398.3196421`
- REPL-000501 (`10.1016/j.jenvp.2013.09.003 | 10.17605/osf.io/hz97d`): Publication-format review. OpenAlex type: review. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1016/j.jenvp.2013.09.003 — `10.1016/j.jenvp.2013.09.003`
- REPL-001425 (`10.1093/acprof:oso/9780199580866.003.0010 | 10.1142/s1084946721500084`): Publication-format review. OpenAlex type: book-chapter. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1093/acprof:oso/9780199580866.003.0010 — `10.1093/acprof:oso/9780199580866.003.0010`
- REPRO-000163 (`10.1038/s41562-023-01712-8 | https://osf.io/9y47b/`): Publication-format review. OpenAlex type: review. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1038/s41562-023-01712-8 — `10.1038/s41562-023-01712-8`
- VAL-000282 (`10.1145/3173574.3174066 | 10.1145/3334480.3381435`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1145/3173574.3174066 — `10.1145/3173574.3174066`
- REPL-001674 (`10.1111/jsbm.12240 | 10.1016/j.jbvi.2022.e00342`): Publication-format review. OpenAlex type: review. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1111/jsbm.12240 — `10.1111/jsbm.12240`
- REPL-001675 (`10.1016/j.jbusvent.2011.09.002 | 10.1016/j.jbvi.2020.e00158`): Publication-format review. OpenAlex type: review. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1016/j.jbusvent.2011.09.002 — `10.1016/j.jbusvent.2011.09.002`
- REPRO-000375 (`10.5465/ambpp.1987.17533767 | 10.1177/104225879301700303`): Publication-format review. OpenAlex type: conference-abstract. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.5465/ambpp.1987.17533767 — `10.5465/ambpp.1987.17533767`
- VAL-000417 (`10.1109/icse.2017.24 | 10.1109/icpc.2019.00050`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1109/icse.2017.24 — `10.1109/icse.2017.24`
- VAL-000450 (`10.21437/interspeech.2005-275 | 10.31274/psllt.17573`): Publication-format review. OpenAlex type: conference-paper. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.21437/interspeech.2005-275 — `10.21437/interspeech.2005-275`
- VAL-000455 (`10.1161/circresaha.117.310628 | 10.7554/elife.91498`): Publication-format review. OpenAlex type: review. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1161/circresaha.117.310628 — `10.1161/circresaha.117.310628`
- VAL-000459 (`10.1038/ng.2397 | 10.1038/s41598-017-07404-4`): Publication-format review. OpenAlex type: review. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1038/ng.2397 — `10.1038/ng.2397`
- VAL-000545 (`10.1016/j.ejpoleco.2003.10.001 | 10.1177/1091142114568659`): Publication-format review. OpenAlex type: review. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1016/j.ejpoleco.2003.10.001 — `10.1016/j.ejpoleco.2003.10.001`
- VAL-000620 (`10.1163/9789004270848_008 | 10.5117/tvt2017.1.jans`): Publication-format review. OpenAlex type: book-chapter. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1163/9789004270848_008 — `10.1163/9789004270848_008`
- VAL-000633 (`10.1038/ng.175 | 10.1097/mib.0b013e3182a3eaeb`): Publication-format review. OpenAlex type: review. Check that this original is the study the replication tests. If valid, mark Not a problem with a reason; otherwise correct the identifier or review an extraneous original row. This warning changes no record. https://openalex.org/works/doi:10.1038/ng.175 — `10.1038/ng.175`

</details>

<details><summary><b>Could not check</b> (226 original work types, 9 links)</summary>

_Not findings: no answer could be had for these 235, and they are checked again on the next run._

**Original work types (advisory)** (226):

- REPL-001082, doi_o: Original work type unavailable or stale; previous review retained — `10.1001/jamapsychiatry.2015.1977`
- FRED-000649, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/acp.2874`
- REPL-001219, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/ajhb.20823`
- REPL-000790, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/hrm.10029`
- REPL-000882, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/jaba.394`
- REPL-001105, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/smj.807`
- VAL-000351, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s10508-009-9559-6`
- REPL-000145, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s10864-005-2703-z`
- REPL-000532, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s10926-019-09849-y`
- REPL-000119, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s11109-016-9383-3`
- REPL-001483, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s11187-010-9264-9`
- FRED-000442, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s11858-016-0819-3`
- FRED-000515, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/0022-1031(91)90011-t`
- REPL-001423, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/0883-9026(94)90013-2`
- FRED-000681, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/0920-9964(93)90019-f`
- VAL-000100, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.bandl.2010.07.003`
- REPL-000475, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.brat.2009.11.008`
- REPL-000468, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.ccr.2010.01.020`
- REPL-000528, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cedpsych.2014.03.004`
- REPL-000212, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cell.2008.05.048`
- FRED-000318, VAL-000186, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cognition.2003.10.003`
- FRED-000310, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cognition.2007.11.004`
- REPL-001217, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cognition.2010.09.012`
- SCORE-000084, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cognition.2010.11.011`
- FRED-000604, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cognition.2010.12.009`
- VAL-000010, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cognition.2012.04.008`
- REPL-001104, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cognition.2013.09.001`
- FRED-000107, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cognition.2017.06.025`
- REPL-001115, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cortex.2007.08.010`
- VAL-000052, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.evolhumbehav.2010.04.004`
- FRED-000988, FRED-000989, REPRO-000035, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.evolhumbehav.2014.02.004`
- REPL-001636, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.foodpol.2021.102214`
- REPL-000017, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.ijgo.2006.07.013`
- REPL-001666, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jbusres.2020.04.060`
- REPL-001669, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jbusvent.2016.11.001`
- REPL-000490, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jebo.2019.03.020`
- VAL-000066, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jenvp.2008.11.001`
- REPRO-000033, REPRO-000074, SCORE-000080, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jenvp.2014.10.008`
- REPL-001098, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jenvp.2018.02.001`
- FRED-000533, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jesp.2010.05.014`
- REPL-000076, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jml.2007.02.001`
- REPL-000857, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jocrd.2014.08.002`
- FRED-000197, REPL-000159, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jsams.2017.06.007`
- FRED-000139, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.neuropsychologia.2009.05.011`
- REPL-001013, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.nicl.2018.02.020`
- SCORE-000004, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.obhdp.2017.01.005`
- REPL-000674, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.obhdp.2018.08.002`
- REPL-000171, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.paid.2007.11.003`
- REPL-001650, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.paid.2009.10.016`
- REPL-001276, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.paid.2009.11.029`
- REPL-001651, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.paid.2011.07.028`
- VAL-000235, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.paid.2020.110232`
- REPL-001018, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.ridd.2011.07.018`
- SCORE-000012, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.socscimed.2017.03.014`
- REPL-000974, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.tate.2015.08.004`
- VAL-000289, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.visres.2009.01.006`
- FRED-000393, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/s0010-0277(99)00073-6`
- SCORE-000022, doi_o: Original work type unavailable or stale; previous review retained — `10.1017/s0007123411000421`
- REPRO-000037, doi_o: Original work type unavailable or stale; previous review retained — `10.1017/s0007123413000070`
- REPRO-000059, doi_o: Original work type unavailable or stale; previous review retained — `10.1017/s0007123414000520`
- REPL-001027, doi_o: Original work type unavailable or stale; previous review retained — `10.1017/s0033291705005441`
- REPRO-000025, doi_o: Original work type unavailable or stale; previous review retained — `10.1017/s0043887110000286`
- REPL-001054, doi_o: Original work type unavailable or stale; previous review retained — `10.1017/s0272263102004023`
- FRED-000665, doi_o: Original work type unavailable or stale; previous review retained — `10.1023/a:1008184423824`
- REPL-000806, doi_o: Original work type unavailable or stale; previous review retained — `10.1026/0949-3946.48.2.94`
- REPL-001161, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0021-843x.112.2.228`
- VAL-000322, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0021-9010.64.4.435`
- REPL-001261, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-0663.91.2.358`
- REPL-000390, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-0663.93.2.390`
- FRED-000093, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.77.4.785`
- FRED-000535, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.83.1.44`
- FRED-000004, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.90.2.197`
- FRED-000525, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.94.1.91`
- FRED-000773, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.94.4.615`
- FRED-000700, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0278-7393.34.1.128`
- FRED-000566, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0278-7393.34.1.219`
- FRED-000582, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0278-7393.34.1.237`
- FRED-000753, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0278-7393.34.1.243`
- FRED-000519, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0278-7393.34.2.302`
- FRED-000896, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0278-7393.34.2.353`
- FRED-000286, VAL-000681, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0278-7393.34.3.514`
- REPL-000058, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/a0018915`
- REPL-000458, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/a0022406`
- VAL-000244, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/a0025253`
- REPL-000294, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/a0035826`
- REPL-000181, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/edu0000701`
- REPL-001648, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/h0083296`
- REPL-000026, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/pspa0000319`
- REPL-000519, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/pspp0000031`
- REPL-001014, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/ng.520`
- REPL-000377, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/nm.2753`
- REPL-001222, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/nm.4246`
- REPL-000938, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/s41380-020-0754-0`
- VAL-000495, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/s41537-021-00184-x`
- REPL-001625, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/s41562-023-01594-w`
- REPL-000700, VAL-000703, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/s41586-021-03380-y`
- VAL-000194, doi_o: Original work type unavailable or stale; previous review retained — `10.1057/ejis.2009.6`
- REPL-001295, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.0505454102`
- VAL-000374, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.0811879106`
- VAL-000385, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.1211286109`
- FRED-000070, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.1216438110`
- REPL-000957, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.2202700119`
- REPL-000046, doi_o: Original work type unavailable or stale; previous review retained — `10.1079/hai.2018.0021`
- REPL-000027, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/02701367.2005.10599260`
- FRED-000326, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/09515080500264180`
- FRED-000332, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/09515080902802769`
- FRED-000306, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/09515089.2014.894431`
- REPL-000858, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/09602010500145620`
- REPL-000812, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/13638490400024036`
- REPL-000965, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/15475441.2019.1676751`
- REPL-000498, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/17461391.2017.1308560`
- REPL-001051, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/209200`
- VAL-000164, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/269138`
- FRED-000662, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/661531`
- REPRO-000093, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/666746`
- VAL-000294, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/678484`
- REPRO-000180, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/714924`
- SCORE-000010, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/esr/jcs057`
- FRED-000667, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/jcr/ucw008`
- REPL-000435, REPRO-000031, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/jcr/ucw044`
- REPRO-000157, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/qje/qjac001`
- REPRO-000156, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/restud/rdab043`
- SCORE-000013, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/rfs/hhp008`
- REPL-001089, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/scan/nsw175`
- REPL-000050, REPL-000451, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/sf/soy014`
- REPL-001254, doi_o: Original work type unavailable or stale; previous review retained — `10.1097/00001756-200002070-00038`
- FRED-000919, doi_o: Original work type unavailable or stale; previous review retained — `10.1097/00004703-200604002-00013`
- REPL-000889, doi_o: Original work type unavailable or stale; previous review retained — `10.1103/physrevphyseducres.14.020109`
- FRED-000726, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/0023-8333.00112`
- FRED-000557, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/1467-9280.00334`
- REPL-001616, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/1467-9280.00441`
- REPRO-000168, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/ajps.12833`
- REPL-000272, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/bjhp.12430`
- FRED-000084, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/ecin.12470`
- REPL-001080, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/gbb.12129`
- REPL-001173, VAL-000160, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.0956-7976.2005.01556.x`
- VAL-000377, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1365-2702.1997.tb00307.x`
- REPL-000131, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-6486.2012.01062.x`
- FRED-000313, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-8284.2004.00481.x`
- FRED-000895, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-8624.2009.01312.x`
- FRED-000574, FRED-000575, REPL-000650, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2007.01944.x`
- FRED-000756, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2007.01961.x`
- FRED-000292, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2008.02042.x`
- FRED-000750, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2008.02064.x`
- REPL-000173, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9922.2007.00400.x`
- FRED-000304, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1468-0017.2010.01398.x`
- FRED-000301, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1468-0017.2011.01428.x`
- REPL-000801, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1468-0408.2006.00428.x`
- REPL-000543, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/jofi.12619`
- REPL-000655, doi_o: Original work type unavailable or stale; previous review retained — `10.1123/jsep.2016-0272`
- VAL-000416, doi_o: Original work type unavailable or stale; previous review retained — `10.1123/pes.2016-0130`
- VAL-000488, doi_o: Original work type unavailable or stale; previous review retained — `10.1126/science.1088477`
- FRED-000227, doi_o: Original work type unavailable or stale; previous review retained — `10.1126/science.1221936`
- REPL-001006, doi_o: Original work type unavailable or stale; previous review retained — `10.1126/science.aau8712`
- REPL-001418, doi_o: Original work type unavailable or stale; previous review retained — `10.1142/s1363919608001947`
- FRED-000245, REPL-001754, doi_o: Original work type unavailable or stale; previous review retained — `10.1162/qjec.122.3.1067`
- VAL-000182, doi_o: Original work type unavailable or stale; previous review retained — `10.1172/jci.insight.89376`
- REPL-000609, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/000312240406900501`
- REPRO-000103, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0010414009332147`
- FRED-000806, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0022243720904758`
- REPL-000188, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/00224669070410010201`
- REPL-000031, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0022487118761860`
- REPL-001067, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/002248715901000129`
- REPL-000068, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0146167205279905`
- REPL-000415, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/016502547800100203`
- REPL-001323, REPL-001358, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0265407512453827`
- REPL-000671, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0267658311432200`
- REPL-001146, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0305735606067168`
- REPL-001191, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797610389187`
- FRED-000452, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797611398497`
- REPL-000900, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797611406445`
- FRED-000156, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797611418350`
- REPL-001347, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797612443835`
- FRED-000048, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797616674999`
- REPL-000222, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797618764621`
- REPL-000090, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/1053815112471990`
- REPL-000220, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/1098300717693568`
- FRED-000122, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/1747021817744546`
- REPL-000865, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/1754073908100432`
- VAL-000314, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/1948550610393312`
- REPL-001183, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/1948550612452014`
- FRED-000151, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/1948550619849426`
- REPL-000288, doi_o: Original work type unavailable or stale; previous review retained — `10.1186/s12913-021-06708-6`
- REPL-001035, doi_o: Original work type unavailable or stale; previous review retained — `10.1192/s0007125000283001`
- REPL-000765, doi_o: Original work type unavailable or stale; previous review retained — `10.1207/s15328023top2704_02`
- VAL-000027, doi_o: Original work type unavailable or stale; previous review retained — `10.1257/aer.103.1.1`
- REPRO-000070, SCORE-000042, doi_o: Original work type unavailable or stale; previous review retained — `10.1257/app.20150517`
- REPRO-000366, doi_o: Original work type unavailable or stale; previous review retained — `10.1257/pol.20200008`
- VAL-000115, doi_o: Original work type unavailable or stale; previous review retained — `10.1287/isre.1050.0073`
- REPL-001203, doi_o: Original work type unavailable or stale; previous review retained — `10.1348/000709909x466479`
- REPL-000877, doi_o: Original work type unavailable or stale; previous review retained — `10.1348/014466609x473956`
- REPL-000136, doi_o: Original work type unavailable or stale; previous review retained — `10.1352/1934-9556-56.6.442`
- REPL-001294, doi_o: Original work type unavailable or stale; previous review retained — `10.1371/journal.pgen.1002656`
- FRED-000065, doi_o: Original work type unavailable or stale; previous review retained — `10.1371/journal.pone.0071475`
- VAL-000083, doi_o: Original work type unavailable or stale; previous review retained — `10.1371/journal.pone.0072626`
- VAL-000190, doi_o: Original work type unavailable or stale; previous review retained — `10.1371/journal.pone.0144228`
- REPL-001108, doi_o: Original work type unavailable or stale; previous review retained — `10.1371/journal.pone.0205903`
- FRED-000168, doi_o: Original work type unavailable or stale; previous review retained — `10.1515/ling.2011.016`
- REPL-000838, doi_o: Original work type unavailable or stale; previous review retained — `10.1521/jsyt.2012.31.2.21`
- REPL-000029, doi_o: Original work type unavailable or stale; previous review retained — `10.1521/pedi.17.2.152.23990`
- REPL-000088, doi_o: Original work type unavailable or stale; previous review retained — `10.15288/jsa.2006.67.169`
- VAL-000170, doi_o: Original work type unavailable or stale; previous review retained — `10.1556/jep.7.2009.1.3`
- REPL-000215, doi_o: Original work type unavailable or stale; previous review retained — `10.1901/jaba.1999.32-107`
- REPL-000823, doi_o: Original work type unavailable or stale; previous review retained — `10.1901/jaba.2004.37-11`
- REPRO-000348, doi_o: Original work type unavailable or stale; previous review retained — `10.2307/1392187`
- REPL-001364, doi_o: Original work type unavailable or stale; previous review retained — `10.2307/255897`
- VAL-000214, doi_o: Original work type unavailable or stale; previous review retained — `10.2307/41703463`
- VAL-000198, doi_o: Original work type unavailable or stale; previous review retained — `10.25300/misq/2013/37.4.01`
- VAL-000099, doi_o: Original work type unavailable or stale; previous review retained — `10.25300/misq/2014/38.1.14`
- VAL-000107, doi_o: Original work type unavailable or stale; previous review retained — `10.25300/misq/2018/13853`
- REPL-000422, doi_o: Original work type unavailable or stale; previous review retained — `10.31234/osf.io/7tm3s`
- FRED-000578, doi_o: Original work type unavailable or stale; previous review retained — `10.3233/jad-2009-1163`
- REPL-000079, doi_o: Original work type unavailable or stale; previous review retained — `10.3389/fpsyg.2014.01518`
- VAL-000085, doi_o: Original work type unavailable or stale; previous review retained — `10.3389/fpsyg.2017.01508`
- REPL-000693, REPL-001308, doi_o: Original work type unavailable or stale; previous review retained — `10.3389/fpsyt.2012.00045`
- REPL-000972, doi_o: Original work type unavailable or stale; previous review retained — `10.3389/fpsyt.2024.1432679`
- FRED-000401, doi_o: Original work type unavailable or stale; previous review retained — `10.3758/bf03194043`
- REPL-001439, doi_o: Original work type unavailable or stale; previous review retained — `10.3758/bf03196335`
- REPL-000411, doi_o: Original work type unavailable or stale; previous review retained — `10.3758/bf03214286`
- FRED-000246, FRED-000872, doi_o: Original work type unavailable or stale; previous review retained — `10.3758/s13414-019-01723-6`
- REPL-001214, doi_o: Original work type unavailable or stale; previous review retained — `10.3758/s13423-015-0923-3`
- REPL-000768, doi_o: Original work type unavailable or stale; previous review retained — `10.3758/s13423-017-1306-8`
- VAL-000117, doi_o: Original work type unavailable or stale; previous review retained — `10.3758/s13428-020-01440-1`
- REPL-000949, doi_o: Original work type unavailable or stale; previous review retained — `10.3928/0048-5713-19951201-07`
- FRED-000311, doi_o: Original work type unavailable or stale; previous review retained — `10.5840/jphil20091061128`
- REPL-000025, doi_o: Original work type unavailable or stale; previous review retained — `10.6129/cjp.2003.4501.07`

**Links** (9):

- REPL-001026, oa_url_r: timed out — `https://lebs.hbesj.org/index.php/lebs/article/download/lebs.2024.118/361`
- REPL-001176, oa_url_r: timed out — `https://cdr.lib.unc.edu/downloads/7w62fg56x`
- REPL-001436, oa_url_o: timed out — `http://hdl.handle.net/2328/35450`
- VAL-000159, oa_url_r: TLS: unable to get local issuer certificate — `https://polipapers.upv.es/index.php/MUSE/article/download/10390/11334`
- REPL-001417, url_r: redirect loop — `https://www.proquest.com/docview/221001969?pq-origsite=gscholar&fromopenview=true&sourcetype=Scholarly%20Journals`
- REPL-001618, url_o: redirect loop — `https://www.proquest.com/docview/1470800730`
- FRED-000798, oa_url_o: ConnectionResetError: \[Errno 104\] Connection reset by peer — `http://ira.lib.polyu.edu.hk/bitstream/10397/97105/1/Huang_Influence_Product_Anthropomorphism.pdf`
- VAL-000666, oa_url_o: timed out — `http://hdl.handle.net/20.500.11940/813`
- VAL-000676, oa_url_o: redirect loop — `https://clutejournals.com/index.php/IBER/article/download/7150/7223`

</details>


**Network validation status: needs review**

- Original work types (advisory): 2,765 distinct; 2,539 cached, 2,765 checked (226 could not be checked), 0 deferred.
- DOIs: 5,204 distinct; 4,908 cached, 296 checked, 0 deferred.
- Links: 3,639 distinct; 3,362 cached, 277 checked (9 could not be checked), 0 deferred.
- Originals without a DOI: 32 distinct; 32 cached, 0 checked, 0 deferred.


## Release files

- flora.csv: 3,086 rows, SHA-256 `a4cb12313751d686eef4817a0adff34c516c26354908b7b3dc51e65e41f3b10e`.
- Also written: the release manifest and notes, and today's counts in flora_history.csv and flora_dataset_summary.md.
- Publication: The repository copy (`output/` on GitHub) is committed by two workflows, each when flora.csv changed: the nightly job, with its own run's files, and Publish FLoRA, with the stored dataset. Website and local command-line runs commit nothing. Nothing is uploaded to OSF.
