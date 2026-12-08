# FLoRA preparation report

Generated: 2026-12-08T03:51:43+00:00

Status: **needs review**

Mode: built from the database

Rows: 3,077

## Stages

- build flora.csv and check IDs: passed
- structural validation: needs review — 34 problems and 11 possible problems
- network validation: needs review
- release files and history: passed
- store dataset: passed — 3,077 rows in flora_data
- write output files: passed

## Warnings

- 63 records left out for a missing title; see flora_export_log.csv.
- 66 merged records whose duplicates gave different outcomes; see dup_outcome_conflicts.csv.
- 24 preprint duplicate pairs awaiting a decision (FLoRA tab, Preprint duplicates); see preprint_dedup_candidates.csv.
- Structural validation found 34 problems and 11 possible problems.
- Network validation needs review: 20 problems and 72 possible problems. Original work types unavailable for 228 DOI(s); previous review decisions retained. This screening is advisory..

## Stored dataset

- 3,077 rows stored in `flora_data`, which Download full CSV and the public API serve.

## Diagnostic files

- flora_export_log.csv: 63 records left out for a missing title.
- dup_outcome_conflicts.csv: 66 merged records whose duplicates gave different outcomes.
- preprint_dedup_candidates.csv: 24 preprint duplicate pairs awaiting a decision (FLoRA tab, Preprint duplicates).

The JSON report lists the affected records.

## FLoRA structural validation

_Generated: 2026-12-08 04:01:22 UTC | Dataset: 3,077 rows_

Each item names the FLoRA record by its FLoRA ID and `doi_o | doi_r` (or `url_r`), says what is wrong and, after the dash, gives the value.

### Problems (34)

<details><summary><b>Invalid URLs</b> (11 findings)</summary>

_A url column holds something other than one complete http(s) link._

- VAL-000639 (`10.1126/science.7455683 | 10.1027/1864-9335/a000178`): url_r holds a DOI, not a link — `10.1027/1864-9335/a000178`
- VAL-000640 (`10.1086/265467 | 10.1027/1864-9335/a000178`): url_r holds a DOI, not a link — `10.1027/1864-9335/a000178`
- VAL-000641 (`10.1016/j.jesp.2010.05.014 | 10.1027/1864-9335/a000178`): url_r holds a DOI, not a link — `10.1027/1864-9335/a000178`
- VAL-000642 (`10.1086/268936 | 10.1027/1864-9335/a000178`): url_r holds a DOI, not a link — `10.1027/1864-9335/a000178`
- VAL-000643 (`10.1080/00224545.1936.9919891 | 10.1027/1864-9335/a000178`): url_r holds a DOI, not a link — `10.1027/1864-9335/a000178`
- VAL-000644 (`10.1017/s1930297500001170 | 10.1027/1864-9335/a000178`): url_r holds a DOI, not a link — `10.1027/1864-9335/a000178`
- VAL-000645 (`10.1177/01461672952111004 | 10.1027/1864-9335/a000178`): url_r holds a DOI, not a link — `10.1027/1864-9335/a000178`
- VAL-000646 (`10.1177/0956797611414726 | 10.1027/1864-9335/a000178`): url_r holds a DOI, not a link — `10.1027/1864-9335/a000178`
- VAL-000647 (`10.1037/0022-3514.83.1.44 | 10.1027/1864-9335/a000178`): url_r holds a DOI, not a link — `10.1027/1864-9335/a000178`
- VAL-000648 (`10.1037/a0029288 | 10.1027/1864-9335/a000178`): url_r holds a DOI, not a link — `10.1027/1864-9335/a000178`
- VAL-000649 (`10.1016/j.jesp.2009.03.009 | 10.1027/1864-9335/a000178`): url_r holds a DOI, not a link — `10.1027/1864-9335/a000178`

</details>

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

_Generated: 2026-12-08 04:01:22 UTC | Dataset: 3,077 rows_

**Original work types unavailable for 228 DOI(s); previous review decisions retained. This screening is advisory..**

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

<details><summary><b>Could not check</b> (228 original work types, 9 links)</summary>

_Not findings: no answer could be had for these 237, and they are checked again on the next run._

**Original work types (advisory)** (228):

- FRED-000405, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/(sici)1099-0771(200001/03)13:1<1::aid-bdm333>3.0.co;2-s`
- REPL-000943, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/ab.21544`
- REPL-000419, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/j.2164-585x.1979.tb00097.x`
- REPL-000750, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/jaba.86`
- REPL-000460, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/jcop.21511`
- REPL-000352, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/jip.55`
- REPRO-000096, SCORE-000044, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/per.2062`
- REPL-001408, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/tesq.3137`
- FRED-000272, doi_o: Original work type unavailable or stale; previous review retained — `10.1006/jesp.1996.1314`
- REPL-000872, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/bf00299299`
- VAL-000324, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/bf00381927`
- REPL-001118, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/bf00431763`
- REPL-000871, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s10508-007-9175-2`
- REPL-000691, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s10683-008-9210-8`
- FRED-000996, FRED-000997, REPRO-000144, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s10683-011-9295-3`
- REPRO-000060, REPRO-000121, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s10683-012-9342-8`
- REPL-000933, REPL-001497, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s10683-015-9437-0`
- FRED-000198, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s10802-020-00712-w`
- FRED-000950, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s11145-010-9282-7`
- REPL-000903, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s11575-008-0022-z`
- REPL-000164, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s11606-021-06676-x`
- REPL-000968, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s12369-023-01076-z`
- REPL-000427, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/0148-2963(95)00125-5`
- REPL-000795, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.brainres.2009.05.079`
- REPL-001310, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.brs.2012.03.006`
- REPL-000995, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.brs.2021.02.002`
- REPL-000253, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cell.2012.08.026`
- FRED-000763, FRED-000813, REPL-000670, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cogdev.2010.09.001`
- REPL-000682, REPRO-000140, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cognition.2016.03.003`
- REPL-001053, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.concog.2009.08.009`
- VAL-000489, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.concog.2013.04.014`
- FRED-000372, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cortex.2014.02.013`
- FRED-000865, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.drugalcdep.2021.108610`
- REPL-000304, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.evolhumbehav.2005.01.002`
- FRED-000668, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.ijresmar.2012.03.002`
- REPL-000961, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jad.2020.07.068`
- REPL-000037, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jbusres.2019.08.002`
- REPL-000024, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jecp.2016.11.008`
- FRED-000290, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jesp.2011.11.012`
- FRED-000141, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jesp.2018.05.006`
- REPL-000893, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jfineco.2018.01.009`
- VAL-000303, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jss.2016.07.016`
- SCORE-000064, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.leaqua.2010.03.005`
- FRED-000614, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.learninstruc.2014.08.004`
- REPL-001200, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.media.2013.06.003`
- REPL-000911, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.neulet.2011.02.024`
- FRED-000742, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.obhdp.2004.12.002`
- SCORE-000003, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.obhdp.2015.07.006`
- FRED-000609, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.paid.2021.111472`
- REPL-000445, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.socscimed.2017.03.035`
- VAL-000181, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.visres.2008.09.025`
- REPL-001359, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/s0034-4257(03)00145-7`
- REPL-000069, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/s0092-6566(02)00529-9`
- FRED-000793, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/s0272-6963(97)00033-8`
- REPL-000748, REPRO-000376, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/s0883-9026(02)00097-6`
- REPL-000544, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/s0899-8256(03)00119-2`
- REPRO-000108, REPRO-000154, doi_o: Original work type unavailable or stale; previous review retained — `10.1017/s0003055418000485`
- SCORE-000033, doi_o: Original work type unavailable or stale; previous review retained — `10.1017/s0033291713000202`
- FRED-000018, REPRO-000050, SCORE-000078, doi_o: Original work type unavailable or stale; previous review retained — `10.1017/xps.2017.21`
- FRED-000270, doi_o: Original work type unavailable or stale; previous review retained — `10.1023/a:1015044207315`
- REPL-000806, doi_o: Original work type unavailable or stale; previous review retained — `10.1026/0949-3946.48.2.94`
- REPL-000447, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0012-1649.43.6.1428`
- FRED-000676, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0021-843x.108.3.511`
- VAL-000157, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-006x.50.5.624`
- REPL-000013, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-006x.64.5.927`
- VAL-000187, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.37.3.433`
- FRED-000394, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.45.4.805`
- VAL-000212, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.50.1.205`
- REPL-000920, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.69.4.603`
- VAL-000155, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.72.5.1202`
- FRED-000426, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.76.6.893`
- REPL-000385, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.78.6.1038`
- FRED-000437, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.94.1.1`
- FRED-000064, FRED-000746, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.94.2.94.2.231`
- FRED-000079, FRED-000583, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.94.3.396`
- REPL-000092, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0033-295x.114.2.245`
- REPL-001121, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0096-1523.25.4.1005`
- REPL-001246, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0096-3445.130.3.427`
- FRED-000509, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0278-7393.34.2.343`
- FRED-000659, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0278-7393.34.2.369`
- FRED-000675, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0278-7393.34.3.439`
- FRED-000752, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0278-7393.34.3.546`
- FRED-000036, FRED-000373, FRED-000432, FRED-000914, REPL-001145, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/a0012833`
- REPL-000191, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/a0017094`
- REPL-001348, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/a0025391`
- FRED-000890, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/a0025883`
- VAL-000296, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/a0026942`
- FRED-000140, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/a0028216`
- REPL-000257, REPL-000365, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/a0031337`
- REPRO-000117, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/a0035615`
- FRED-000462, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/a0036477`
- REPL-000051, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/cou0000131`
- REPL-001384, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/h0032236`
- REPL-000958, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/h0042026`
- REPL-000277, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/pspp0000047`
- VAL-000019, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/tps0000068`
- REPRO-000056, SCORE-000046, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/xge0000157`
- REPL-000561, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/xge0000182`
- REPL-001363, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/xge0001120`
- VAL-000480, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/mp.2014.90`
- REPL-000367, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/nature01930`
- REPL-000174, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/ng.663`
- REPL-000819, REPL-000826, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/ng.974`
- REPL-000384, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/nm.2284`
- VAL-000141, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/s41467-019-12048-1`
- REPL-001132, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/s41593-021-00908-3`
- FRED-000101, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/s41598-019-57204-1`
- REPL-000137, doi_o: Original work type unavailable or stale; previous review retained — `10.1039/c7rp00238f`
- REPL-000836, doi_o: Original work type unavailable or stale; previous review retained — `10.1056/nejmoa0903753`
- VAL-000280, doi_o: Original work type unavailable or stale; previous review retained — `10.1068/p7663`
- REPL-000083, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.1015493108`
- REPL-000873, VAL-000508, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.1211645109`
- REPL-000913, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.1506076112`
- FRED-000500, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.1508932113`
- FRED-000499, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.1517662112`
- REPL-001177, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.1520027113`
- VAL-000415, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.1700712114`
- FRED-000498, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.1707040114`
- FRED-000692, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/00224545.2016.1270892`
- REPL-001401, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/00224545.2020.1796567`
- FRED-000625, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/02699931.2015.1059317`
- REPL-000839, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/03004430215103`
- REPL-000800, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/09084282.2010.523365`
- FRED-000322, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/09515080500177309`
- FRED-000522, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/10503307.2012.731088`
- FRED-000616, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/10584609.1994.9963030`
- VAL-000615, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/13811118.2021.1922110`
- VAL-000080, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/17461391.2018.1431311`
- REPL-001088, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/17470910701563681`
- REPL-000692, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/668417`
- REPRO-000141, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/684032`
- REPRO-000072, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/691703`
- REPRO-000151, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/700235`
- REPRO-000179, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/719277`
- FRED-000775, doi_o: Original work type unavailable or stale; previous review retained — `10.1089/cyber.2015.0311`
- FRED-000312, FRED-000552, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/analys/63.3.190`
- REPL-000994, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/applin/amp016`
- VAL-000380, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/chemse/25.5.493`
- REPRO-000184, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/ej/ueab076`
- SCORE-000011, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/esr/jcx078`
- FRED-000690, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/jcr/ucv007`
- FRED-000684, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/jcr/ucv023`
- FRED-000688, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/jcr/ucx066`
- FRED-000800, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/jcr/ucz031`
- REPL-000892, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/jopart/muw063`
- REPL-000539, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/pan/mpr057`
- REPL-001268, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/ptj/85.6.515`
- REPL-000109, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/scan/nsw113`
- VAL-000012, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/ser/mwm006`
- REPL-000778, doi_o: Original work type unavailable or stale; previous review retained — `10.1097/00005053-198011000-00008`
- REPL-000741, doi_o: Original work type unavailable or stale; previous review retained — `10.1097/00054725-200008000-00016`
- VAL-000126, doi_o: Original work type unavailable or stale; previous review retained — `10.1097/ajp.0b013e3181cd1710`
- VAL-000381, doi_o: Original work type unavailable or stale; previous review retained — `10.1098/rsbl.2004.0174`
- REPL-000604, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/1540-6237.8402002`
- REPL-000600, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/1745-9125.12151`
- REPL-001172, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/add.14071`
- REPRO-000089, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/ajps.12394`
- REPRO-000363, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/ajps.12594`
- REPL-000769, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/bjop.12239`
- REPL-000891, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/camh.12052`
- REPL-001667, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/etap.12110`
- VAL-000384, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-6486.2009.00879.x`
- REPL-001350, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-7687.2009.00946.x`
- FRED-000729, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-7687.2011.01098.x`
- REPL-000140, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-8624.2012.01748.x`
- FRED-000961, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.1992.tb00678.x`
- REPL-000695, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2006.01698.x`
- FRED-000827, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2008.02050.x`
- FRED-000591, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2008.02085.x`
- VAL-000192, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2008.02124.x`
- FRED-000127, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2008.02157.x`
- VAL-000109, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1468-2958.2001.tb00792.x`
- FRED-000058, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1551-6709.2010.01164.x`
- REPL-001339, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1933-1592.2007.00118.x`
- REPL-001151, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/jofi.12698`
- REPL-001241, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/jopy.12690`
- REPL-001440, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/lang.12278`
- REPL-000488, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/modl.12315`
- FRED-000242, REPL-001722, doi_o: Original work type unavailable or stale; previous review retained — `10.1126/science.1207745`
- REPL-000737, doi_o: Original work type unavailable or stale; previous review retained — `10.1136/jmedgenet-2013-101705`
- VAL-000469, doi_o: Original work type unavailable or stale; previous review retained — `10.1158/1055-9965.epi-09-1317`
- FRED-000962, doi_o: Original work type unavailable or stale; previous review retained — `10.1162/003355397555208`
- FRED-000068, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0001839219840022`
- VAL-000490, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0003122412450573`
- REPL-000896, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0014402917708216`
- VAL-000123, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0022243719851490`
- VAL-000424, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0022427812444274`
- VAL-000075, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0091552108322631`
- REPL-001024, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0098628311401591`
- FRED-000109, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0146167207309195`
- VAL-000043, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0146167215580775`
- FRED-000979, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797610395393`
- FRED-000046, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797610397956`
- FRED-000531, VAL-000646, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797611414726`
- REPL-000382, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797611431465`
- REPL-001291, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797612465878`
- VAL-000068, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797613482943`
- VAL-000443, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797613482944`
- FRED-000001, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/09567976221082637`
- REPL-001689, REPL-001691, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/1042258719892987`
- REPRO-000374, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/104225878701200203`
- REPL-000246, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/1049731509359187`
- FRED-000016, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/1077559513483002`
- VAL-000403, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/1948550616660159`
- VAL-000353, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/2041669517728944`
- VAL-000371, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/2167479517713152`
- REPL-000221, doi_o: Original work type unavailable or stale; previous review retained — `10.1186/s41155-024-00291-5`
- REPL-000557, doi_o: Original work type unavailable or stale; previous review retained — `10.1191/0969733002ne512oa`
- REPL-001097, doi_o: Original work type unavailable or stale; previous review retained — `10.1207/s15326985ep3902_1`
- REPL-000802, doi_o: Original work type unavailable or stale; previous review retained — `10.1207/s15327809jls1302_1`
- VAL-000143, doi_o: Original work type unavailable or stale; previous review retained — `10.1207/s15327906mbr0502_2`
- REPL-000667, doi_o: Original work type unavailable or stale; previous review retained — `10.1249/mss.0000000000002323`
- REPRO-000188, doi_o: Original work type unavailable or stale; previous review retained — `10.1257/aer.20191927`
- REPL-000483, doi_o: Original work type unavailable or stale; previous review retained — `10.1257/aer.98.3.924`
- REPL-001055, doi_o: Original work type unavailable or stale; previous review retained — `10.1350/ijps.2013.15.2.306`
- REPL-000302, doi_o: Original work type unavailable or stale; previous review retained — `10.1371/journal.pone.0026828`
- VAL-000299, doi_o: Original work type unavailable or stale; previous review retained — `10.1371/journal.pone.0077661`
- REPL-000597, doi_o: Original work type unavailable or stale; previous review retained — `10.1371/journal.pone.0163051`
- REPL-000322, doi_o: Original work type unavailable or stale; previous review retained — `10.1371/journal.pone.0175799`
- FRED-000906, doi_o: Original work type unavailable or stale; previous review retained — `10.1509/jmkr.45.6.633`
- REPL-000656, doi_o: Original work type unavailable or stale; previous review retained — `10.1519/jsc.0000000000001122`
- REPRO-000013, doi_o: Original work type unavailable or stale; previous review retained — `10.15195/v11.a32`
- VAL-000379, doi_o: Original work type unavailable or stale; previous review retained — `10.1523/jneurosci.1777-12.2012`
- VAL-000473, doi_o: Original work type unavailable or stale; previous review retained — `10.1523/jneurosci.3575-10.2011`
- REPL-000730, doi_o: Original work type unavailable or stale; previous review retained — `10.15763/issn.1936-9298.2024.1.1.15-35`
- REPL-000743, doi_o: Original work type unavailable or stale; previous review retained — `10.1682/jrrd.2013.05.0104`
- REPL-000874, doi_o: Original work type unavailable or stale; previous review retained — `10.1901/jeab.1981.36-141`
- REPL-000025, doi_o: Original work type unavailable or stale; previous review retained — `10.6129/cjp.2003.4501.07`

**Links** (9):

- REPL-000722, oa_url_r: HTTP 502 — `https://www.mdpi.com/2071-1050/9/7/1286/pdf?version=1500971936`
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

- Original work types (advisory): 2,751 distinct; 2,523 cached, 2,751 checked (228 could not be checked), 0 deferred.
- DOIs: 5,174 distinct; 5,073 cached, 101 checked, 0 deferred.
- Links: 3,624 distinct; 3,303 cached, 321 checked (9 could not be checked), 0 deferred.
- Originals without a DOI: 32 distinct; 32 cached, 0 checked, 0 deferred.


## Release files

- flora.csv: 3,077 rows, SHA-256 `c8b3ffafc506434ea112c63d4cb89471e71e0410e28c4ec22f4600a08ea36601`.
- Also written: the release manifest and notes, and today's counts in flora_history.csv and flora_dataset_summary.md.
- Publication: The repository copy (`output/` on GitHub) is committed by two workflows, each when flora.csv changed: the nightly job, with its own run's files, and Publish FLoRA, with the stored dataset. Website and local command-line runs commit nothing. Nothing is uploaded to OSF.
