# FLoRA preparation report

Generated: 2026-12-13T03:26:51+00:00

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
- Network validation needs review: 20 problems and 72 possible problems. Original work types unavailable for 221 DOI(s); previous review decisions retained. This screening is advisory..

## Stored dataset

- 3,086 rows stored in `flora_data`, which Download full CSV and the public API serve.

## Diagnostic files

- flora_export_log.csv: 63 records left out for a missing title.
- dup_outcome_conflicts.csv: 66 merged records whose duplicates gave different outcomes.
- preprint_dedup_candidates.csv: 23 preprint duplicate pairs awaiting a decision (FLoRA tab, Preprint duplicates).

The JSON report lists the affected records.

## FLoRA structural validation

_Generated: 2026-12-13 03:32:50 UTC | Dataset: 3,086 rows_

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

_Generated: 2026-12-13 03:32:50 UTC | Dataset: 3,086 rows_

**Original work types unavailable for 221 DOI(s); previous review decisions retained. This screening is advisory..**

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

### Possible problems (72)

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

<details><summary><b>Original publication format needs review</b> (66 findings)</summary>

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

<details><summary><b>Could not check</b> (221 original work types, 8 links)</summary>

_Not findings: no answer could be had for these 229, and they are checked again on the next run._

**Original work types (advisory)** (221):

- REPL-000821, doi_o: Original work type unavailable or stale; previous review retained — `10.1001/archgenpsychiatry.2009.153`
- REPL-000144, doi_o: Original work type unavailable or stale; previous review retained — `10.1001/jama.2015.8950`
- REPL-000956, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/acp.3442`
- FRED-000026, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/ajmg.b.31028`
- FRED-000542, FRED-000789, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/bdm.586`
- REPL-000202, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/bin.70004`
- VAL-000001, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/clc.22410`
- REPL-001628, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/ejsp.127`
- REPL-001182, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/hbm.20939`
- REPL-000118, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/imhj.21653`
- REPL-000531, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/jaba.975`
- REPL-000997, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/jae.1118`
- FRED-000686, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/jcpy.1028`
- FRED-000428, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/jeab.432`
- SCORE-000040, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/per.758`
- REPL-000282, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/smr.1838`
- FRED-000911, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/soej.12223`
- REPL-000278, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/stvr.1594`
- VAL-000389, doi_o: Original work type unavailable or stale; previous review retained — `10.1006/jmla.2000.2757`
- REPL-000863, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/bf00402312`
- SCORE-000036, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s10683-011-9281-9`
- REPL-001687, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s10902-011-9269-3`
- VAL-000180, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s10943-006-9075-0`
- REPL-000854, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s11055-011-9545-z`
- FRED-000319, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s11098-010-9651-8`
- REPL-000690, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s11747-009-0140-6`
- SCORE-000085, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s13524-011-0026-3`
- REPL-000939, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s40617-018-00314-5`
- REPL-000001, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/0010-0285(72)90003-5`
- REPL-000462, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/0010-0285(90)90003-m`
- REPL-000178, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/0010-0285(92)90013-r`
- REPL-000500, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.aos.2007.01.001`
- REPL-001223, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.beproc.2008.04.003`
- REPL-000905, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.beth.2012.02.002`
- REPL-000936, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.chb.2016.08.047`
- REPL-001180, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cogbrainres.2005.02.020`
- REPL-001231, REPL-001232, VAL-000228, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cognition.2008.04.002`
- FRED-000921, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cognition.2009.10.008`
- FRED-000992, FRED-000993, REPRO-000085, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cognition.2012.11.003`
- REPL-001315, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cognition.2017.02.010`
- VAL-000329, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cogpsych.2016.04.002`
- REPL-001360, SCORE-000081, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.compedu.2014.04.009`
- REPL-001153, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.ebiom.2021.103246`
- FRED-000831, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.euroecorev.2004.01.004`
- REPL-001168, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.heares.2013.12.003`
- REPL-001668, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jbusres.2019.07.037`
- REPL-001602, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jcorpfin.2007.03.004`
- REPL-001242, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jesp.2009.03.013`
- REPRO-000081, SCORE-000075, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jesp.2010.11.006`
- REPRO-000020, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jesp.2014.05.002`
- FRED-000362, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jesp.2017.02.005`
- REPL-000929, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jfbs.2016.08.001`
- REPL-001426, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jfbs.2017.04.001`
- REPL-001629, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.joep.2006.12.001`
- REPL-001195, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jsams.2016.12.076`
- REPL-000902, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jsp.2008.09.003`
- VAL-000016, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.neuron.2004.12.006`
- REPL-001638, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.neuropsychologia.2021.107965`
- REPL-001370, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.psyneuen.2009.12.010`
- VAL-000060, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/s0022-5371(74)80011-3`
- VAL-000301, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/s0896-6273(00)80855-7`
- REPRO-000026, doi_o: Original work type unavailable or stale; previous review retained — `10.1017/s0003055413000415`
- REPRO-000028, doi_o: Original work type unavailable or stale; previous review retained — `10.1017/s0003055413000567`
- REPL-001234, doi_o: Original work type unavailable or stale; previous review retained — `10.1017/s0272263100015047`
- REPL-000457, doi_o: Original work type unavailable or stale; previous review retained — `10.1017/s0272263197001034`
- VAL-000071, doi_o: Original work type unavailable or stale; previous review retained — `10.1017/s1366728916000547`
- REPL-000806, doi_o: Original work type unavailable or stale; previous review retained — `10.1026/0949-3946.48.2.94`
- VAL-000285, VAL-000607, VAL-000657, doi_o: Original work type unavailable or stale; previous review retained — `10.1027/1618-3169/a000414`
- VAL-000218, doi_o: Original work type unavailable or stale; previous review retained — `10.1027/1864-9335/a000292`
- REPL-000151, VAL-000101, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.32.6.951`
- FRED-000963, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.49.6.1621`
- FRED-000674, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.74.3.774`
- REPL-000608, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.74.4.865`
- VAL-000475, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.92.6.957`
- VAL-000478, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0096-3445.109.1.75`
- REPL-001001, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0278-7393.33.2.431`
- REPL-000686, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/a0019973`
- FRED-000406, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/a0020757`
- FRED-000458, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/a0038647`
- REPL-000962, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/amp0001079`
- SCORE-000045, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/apl0000082`
- REPL-000517, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/apl0000281`
- REPL-001432, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/dev0001689`
- REPL-001626, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/h0037031`
- FRED-000398, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/h0054651`
- FRED-000722, REPL-000194, REPL-000301, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/h0055756`
- FRED-000444, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/h0076284`
- REPL-001142, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/pspa0000306`
- REPL-000932, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/pspi0000348`
- REPL-000948, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/pspi0000402`
- FRED-000121, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/xge0000064`
- REPL-000408, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/xge0000232`
- REPL-000315, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/xhp0000399`
- VAL-000151, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/xlm0000479`
- REPL-000796, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/365611a0`
- VAL-000337, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/nature02169`
- REPL-000803, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/nature06014`
- FRED-000240, REPL-000635, REPL-001277, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/nature11467`
- REPL-000229, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/ng.485`
- REPL-000053, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/ng1732`
- FRED-000010, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/s41467-018-06785-y`
- FRED-000867, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/s41598-017-10669-4`
- REPL-001002, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/sj.mp.4001753`
- VAL-000237, doi_o: Original work type unavailable or stale; previous review retained — `10.1044/jshd.4301.47`
- REPL-000493, doi_o: Original work type unavailable or stale; previous review retained — `10.1056/nejm199801223380401`
- REPL-001373, doi_o: Original work type unavailable or stale; previous review retained — `10.1068/p6254`
- REPL-000189, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.0805867105`
- REPL-001150, VAL-000111, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.1421435112`
- FRED-000476, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.1501592112`
- FRED-000123, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.1523698113`
- FRED-000479, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.1717092115`
- REPL-000195, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.2022819118`
- REPL-000239, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/01411926.2010.538468`
- REPL-000122, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/1045988x.2012.701252`
- VAL-000266, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/10508619.2019.1591140`
- REPL-000533, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/13674676.2023.2293831`
- SCORE-000025, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/597176`
- REPRO-000058, REPRO-000078, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/605604`
- VAL-000082, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/673256`
- REPRO-000047, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/689189`
- VAL-000462, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/720465`
- REPL-000087, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/carcin/bgr100`
- REPRO-000165, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/ej/uead061`
- REPL-000003, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/hmg/ddp542`
- REPL-000363, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/hmg/ddr268`
- FRED-000808, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/jcr/ucaa019`
- FRED-000760, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/poq/nfx042`
- REPRO-000181, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/qje/qjac037`
- FRED-000155, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/workar/waac024`
- REPL-000227, doi_o: Original work type unavailable or stale; previous review retained — `10.1097/fpc.0b013e32800ffbb4`
- FRED-000935, doi_o: Original work type unavailable or stale; previous review retained — `10.1098/rspb.2011.1959`
- REPL-000550, doi_o: Original work type unavailable or stale; previous review retained — `10.1108/ijpsm-08-2020-0218`
- REPL-001091, doi_o: Original work type unavailable or stale; previous review retained — `10.1108/jpbm-09-2013-0393`
- VAL-000130, doi_o: Original work type unavailable or stale; previous review retained — `10.1109/tvcg.2016.2518137`
- VAL-000321, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/1529-1006.00008`
- REPL-001672, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/1540-8520.t01-1-00003`
- SCORE-000037, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/1745-9125.12008`
- REPRO-000094, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/ajps.12074`
- REPL-001444, REPL-001712, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-1770.1995.tb00963.x`
- REPL-000318, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-7687.2005.00441.x`
- REPL-001190, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-7687.2011.01127.x`
- FRED-000605, REPL-000311, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-8624.2007.00995.x`
- REPL-000128, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-8624.2010.01557.x`
- VAL-000105, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9221.2005.00416.x`
- REPL-001391, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.1995.tb00312.x`
- FRED-000057, FRED-000434, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2008.02039.x`
- FRED-000196, FRED-000391, FRED-000454, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2008.02045.x`
- FRED-000768, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2008.02049.x`
- FRED-000603, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2008.02053.x`
- FRED-000423, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2008.02066.x`
- FRED-000377, FRED-000517, VAL-000274, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2008.02072.x`
- VAL-000430, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2008.02112.x`
- FRED-000407, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2008.02159.x`
- VAL-000238, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2009.02457.x`
- REPL-001410, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9922.2012.00729.x`
- REPL-000289, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1551-6709.2009.01092.x`
- VAL-000441, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/jcpp.12093`
- FRED-000504, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/lang.12161`
- REPL-000429, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/puar.12406`
- REPL-000320, REPL-000321, REPL-001206, doi_o: Original work type unavailable or stale; previous review retained — `10.1126/science.1128317`
- REPL-001114, doi_o: Original work type unavailable or stale; previous review retained — `10.1126/science.1168450`
- REPL-000094, doi_o: Original work type unavailable or stale; previous review retained — `10.1126/science.1177067`
- REPL-001047, REPRO-000017, doi_o: Original work type unavailable or stale; previous review retained — `10.1126/science.1195996`
- REPL-000380, doi_o: Original work type unavailable or stale; previous review retained — `10.1126/science.aaa3841`
- REPL-000043, doi_o: Original work type unavailable or stale; previous review retained — `10.1126/science.abb6591`
- REPL-000248, doi_o: Original work type unavailable or stale; previous review retained — `10.1126/scitranslmed.3001318`
- REPL-000811, doi_o: Original work type unavailable or stale; previous review retained — `10.1128/jvi.00741-11`
- REPL-000975, doi_o: Original work type unavailable or stale; previous review retained — `10.1162/003355302320935025`
- REPL-000886, doi_o: Original work type unavailable or stale; previous review retained — `10.1162/089892998563121`
- REPL-001049, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0003122410378232`
- REPL-000394, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/001440291107700203`
- REPRO-000075, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0022002710371671`
- REPRO-000055, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0022002716680266`
- VAL-000444, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0146167208320556`
- FRED-000469, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0146167210386238`
- VAL-000023, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0146167212442394`
- REPL-000492, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0146167213508791`
- VAL-000048, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0265407596131004`
- REPL-001266, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0267658307076546`
- FRED-000584, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797609358096`
- VAL-000270, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797613476045`
- VAL-000425, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797613480186`
- FRED-000095, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797614553009`
- FRED-000162, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797614559285`
- REPL-001353, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797615576533`
- REPL-000120, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797615623770`
- FRED-000158, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797616662271`
- FRED-000984, REPL-000536, REPRO-000022, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797618756862`
- FRED-000177, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797618779061`
- FRED-000103, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797618788882`
- FRED-000037, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797620927967`
- REPL-001041, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/106169340301200205`
- REPL-000085, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/1098300711398935`
- REPL-000089, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/1098300712440453`
- REPL-000864, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/1098300714565244`
- REPL-001228, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/1948550612447114`
- REPL-000860, doi_o: Original work type unavailable or stale; previous review retained — `10.1186/1471-2318-14-29`
- REPL-001003, doi_o: Original work type unavailable or stale; previous review retained — `10.1198/073500102317352029`
- FRED-000734, FRED-000735, doi_o: Original work type unavailable or stale; previous review retained — `10.1207/s15324834basp2504_5`
- REPL-001622, doi_o: Original work type unavailable or stale; previous review retained — `10.1227/neu.0000000000003032`
- FRED-000216, doi_o: Original work type unavailable or stale; previous review retained — `10.1257/aer.102.2.720`
- FRED-000207, doi_o: Original work type unavailable or stale; previous review retained — `10.1257/aer.102.2.834`
- FRED-000214, doi_o: Original work type unavailable or stale; previous review retained — `10.1257/aer.103.4.1325`
- REPL-001186, doi_o: Original work type unavailable or stale; previous review retained — `10.1257/aer.104.1.123`
- REPRO-000054, doi_o: Original work type unavailable or stale; previous review retained — `10.1257/aer.99.4.1384`
- FRED-000113, doi_o: Original work type unavailable or stale; previous review retained — `10.1287/mnsc.2019.3362`
- REPL-001412, doi_o: Original work type unavailable or stale; previous review retained — `10.1287/orsc.2017.1146`
- REPL-001624, doi_o: Original work type unavailable or stale; previous review retained — `10.1348/014466607x238751`
- REPL-001046, doi_o: Original work type unavailable or stale; previous review retained — `10.1353/aad.0.0113`
- REPL-000157, doi_o: Original work type unavailable or stale; previous review retained — `10.1371/journal.pone.0226284`
- SCORE-000007, doi_o: Original work type unavailable or stale; previous review retained — `10.1509/jmr.14.0130`
- REPL-000598, doi_o: Original work type unavailable or stale; previous review retained — `10.1519/jsc.0000000000001280`
- REPL-000542, doi_o: Original work type unavailable or stale; previous review retained — `10.1521/pedi.2010.24.4.516`
- REPL-001390, doi_o: Original work type unavailable or stale; previous review retained — `10.1523/jneurosci.0411-11.2011`
- REPL-000895, doi_o: Original work type unavailable or stale; previous review retained — `10.1523/jneurosci.5538-09.2010`
- REPL-001336, doi_o: Original work type unavailable or stale; previous review retained — `10.1523/jneurosci.5996-10.2012`
- VAL-000008, doi_o: Original work type unavailable or stale; previous review retained — `10.18148/srm/2013.v7i3.5458`
- REPL-000267, doi_o: Original work type unavailable or stale; previous review retained — `10.18420/muc2017-up-0002`
- VAL-000102, doi_o: Original work type unavailable or stale; previous review retained — `10.1901/jaba.1996.29-231`
- REPL-000358, doi_o: Original work type unavailable or stale; previous review retained — `10.1901/jaba.2011.44-327`
- REPL-000025, doi_o: Original work type unavailable or stale; previous review retained — `10.6129/cjp.2003.4501.07`

**Links** (8):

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

- Original work types (advisory): 2,765 distinct; 2,544 cached, 2,765 checked (221 could not be checked), 0 deferred.
- DOIs: 5,204 distinct; 5,155 cached, 49 checked, 0 deferred.
- Links: 3,639 distinct; 3,588 cached, 51 checked (8 could not be checked), 0 deferred.
- Originals without a DOI: 32 distinct; 32 cached, 0 checked, 0 deferred.


## Release files

- flora.csv: 3,086 rows, SHA-256 `ffaad6bf4cdd2baf8c0003835e714a76f8a3496bd2ab72cabb784b0206e35675`.
- Also written: the release manifest and notes, and today's counts in flora_history.csv and flora_dataset_summary.md.
- Publication: The repository copy (`output/` on GitHub) is committed by two workflows, each when flora.csv changed: the nightly job, with its own run's files, and Publish FLoRA, with the stored dataset. Website and local command-line runs commit nothing. Nothing is uploaded to OSF.
