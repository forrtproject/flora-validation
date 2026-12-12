# FLoRA preparation report

Generated: 2026-12-12T03:28:05+00:00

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
- Network validation needs review: 21 problems and 73 possible problems. Original work types unavailable for 210 DOI(s); previous review decisions retained. This screening is advisory..

## Stored dataset

- 3,086 rows stored in `flora_data`, which Download full CSV and the public API serve.

## Diagnostic files

- flora_export_log.csv: 63 records left out for a missing title.
- dup_outcome_conflicts.csv: 66 merged records whose duplicates gave different outcomes.
- preprint_dedup_candidates.csv: 23 preprint duplicate pairs awaiting a decision (FLoRA tab, Preprint duplicates).

The JSON report lists the affected records.

## FLoRA structural validation

_Generated: 2026-12-12 03:37:44 UTC | Dataset: 3,086 rows_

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

_Generated: 2026-12-12 03:37:44 UTC | Dataset: 3,086 rows_

**Original work types unavailable for 210 DOI(s); previous review decisions retained. This screening is advisory..**

Each item names the FLoRA records carrying the DOI or link by FLoRA ID, says what is wrong and, after the dash, gives the DOI or link.

### Problems (21)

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

<details><summary><b>Dead links</b> (13 findings)</summary>

- REPL-000073 (`10.3102/0002831211419649 | 10.1037/a0036307`): oa_url_r is dead (connection refused; an open-access link from enrichment, not from the source record) — `http://orbilu.uni.lu/handle/10993/18672`
- REPL-001099 (`10.1037/edu0000115 | 10.1037/edu0000433`): oa_url_r is dead (connection refused; an open-access link from enrichment, not from the source record) — `http://orbilu.uni.lu/handle/10993/45413`
- REPL-001213 (`10.1123/jmld.2015-0036 | 10.51224/cik.v1i2.39`): oa_url_r is dead (HTTP 404; an open-access link from enrichment, not from the source record) — `https://storkjournals.org/index.php/cik/article/download/39/23`
- FRED-000772 (`10.1177/0956797611434748 | 10.1016/j.cognition.2014.09.003`): oa_url_r is dead (connection refused; an open-access link from enrichment, not from the source record) — `http://orbilu.uni.lu/handle/10993/17967`
- VAL-000122 (`10.1093/qje/qjr029 | 10.1086/695137`): oa_url_r is dead (HTTP 404; an open-access link from enrichment, not from the source record) — `https://ore.exeter.ac.uk/repository/bitstream/10871/36409/2/Son%20preference%20and%20gender%20biased%20breastfeeding.pdf`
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

<details><summary><b>Could not check</b> (210 original work types, 9 links)</summary>

_Not findings: no answer could be had for these 219, and they are checked again on the next run._

**Original work types (advisory)** (210):

- VAL-000343, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/(sici)1097-0266(199610)17:8<587::aid-smj834>3.0.co;2-1`
- VAL-000150, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/(sici)1099-0836(199909/10)8:5<296::aid-bse212>3.0.co;2-n`
- VAL-000413, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/1520-6629(198907)17:3<214::aid-jcop2290170303>3.0.co;2-f`
- VAL-000472, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/bem.2250070402`
- VAL-000460, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/cncr.28799`
- REPL-000713, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/jaba.431`
- REPL-000503, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/jaba.863`
- REPL-000150, doi_o: Original work type unavailable or stale; previous review retained — `10.1002/smj.2108`
- REPL-001377, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s00784-013-1054-8`
- REPL-000240, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s10803-008-0608-0`
- FRED-000745, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s10803-013-1829-4`
- REPL-001614, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s10803-024-06383-6`
- FRED-000020, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s11150-021-09593-4`
- FRED-000978, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s11199-011-0036-z`
- REPL-000055, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s11251-009-9093-x`
- REPL-000522, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s13524-012-0091-2`
- REPL-000511, doi_o: Original work type unavailable or stale; previous review retained — `10.1007/s13524-013-0261-x`
- REPL-000165, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/0010-0277(90)90035-i`
- FRED-000400, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/0010-0285(73)90033-9`
- VAL-000242, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/0042-6989(86)90090-8`
- REPL-000999, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/0145-2134(88)90073-7`
- VAL-000325, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.annepidem.2020.08.012`
- FRED-000034, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.biopsycho.2018.08.007`
- REPL-001322, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.brainres.2009.07.042`
- VAL-000088, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.brat.2020.103798`
- REPL-000505, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.brs.2024.05.004`
- REPL-000573, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cell.2009.12.040`
- VAL-000268, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cognition.2004.01.007`
- REPL-001185, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cognition.2021.104939`
- REPL-001395, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cognition.2024.105843`
- VAL-000221, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.cognition.2025.106257`
- FRED-000748, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.econedurev.2005.05.008`
- REPL-001743, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.evolhumbehav.2012.02.004`
- REPRO-000116, SCORE-000082, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.evolhumbehav.2016.06.001`
- VAL-000438, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.homp.2005.10.002`
- REPL-001415, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jbusvent.2008.04.003`
- REPL-001077, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jecp.2012.06.013`
- REPL-000907, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jesp.2017.01.006`
- SCORE-000087, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jfineco.2014.05.008`
- REPL-000284, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jom.2007.08.002`
- VAL-000318, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jpsychores.2020.110264`
- REPL-000978, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.jue.2008.02.004`
- REPL-000132, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.learninstruc.2018.04.010`
- FRED-000044, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.neuroimage.2006.11.048`
- REPL-000952, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.neuroimage.2020.117005`
- VAL-000121, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.neuron.2015.08.026`
- FRED-000720, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.nlm.2017.09.009`
- FRED-000990, FRED-000991, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.obhdp.2009.06.003`
- REPL-000747, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.obhdp.2016.12.005`
- FRED-000951, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.paid.2009.11.002`
- VAL-000177, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.paid.2012.04.002`
- VAL-000062, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.paid.2023.112102`
- REPL-001686, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/j.respol.2023.104762`
- FRED-000974, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/s0022-1031(03)00065-9`
- VAL-000113, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/s0165-4101(97)00017-7`
- REPL-000845, doi_o: Original work type unavailable or stale; previous review retained — `10.1016/s0749-596x(02)00515-6`
- REPRO-000361, doi_o: Original work type unavailable or stale; previous review retained — `10.1017/s0003055421000691`
- REPRO-000041, doi_o: Original work type unavailable or stale; previous review retained — `10.1017/s0007123416000144`
- REPL-000444, doi_o: Original work type unavailable or stale; previous review retained — `10.1017/s0008423922000749`
- REPL-000559, doi_o: Original work type unavailable or stale; previous review retained — `10.1017/s0022381608080456`
- SCORE-000020, SCORE-000076, doi_o: Original work type unavailable or stale; previous review retained — `10.1017/s0043887112000032`
- FRED-000936, doi_o: Original work type unavailable or stale; previous review retained — `10.1017/s1930297500005064`
- REPL-000806, doi_o: Original work type unavailable or stale; previous review retained — `10.1026/0949-3946.48.2.94`
- REPL-000323, REPL-000558, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0003-066x.60.5.410`
- REPL-000047, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-0663.97.3.493`
- REPL-000569, REPL-000631, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.54.5.768`
- FRED-000530, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.67.4.627`
- FRED-000397, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.82.5.792`
- VAL-000011, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.86.1.57`
- FRED-000592, FRED-000626, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.94.1.48`
- FRED-000439, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.94.3.382`
- FRED-000812, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.94.3.429`
- FRED-000062, FRED-000606, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.94.3.495`
- FRED-000876, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.94.3.516`
- FRED-000115, FRED-000430, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0022-3514.95.1.76`
- FRED-000116, FRED-000464, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/0278-7393.34.1.146`
- REPL-001050, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/1076-8998.5.3.347`
- REPRO-000090, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/a0019432`
- REPL-000990, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/a0022834`
- REPL-000437, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/a0033009`
- REPL-000527, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/a0037294`
- REPL-000406, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/apl0000347`
- FRED-000631, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/ebs0000028`
- REPL-000112, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/edu0000039`
- REPL-000833, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/h0062326`
- REPL-000008, REPL-000009, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/h0093718`
- FRED-000884, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/h0093929`
- REPL-000497, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/h0100577`
- FRED-000119, doi_o: Original work type unavailable or stale; previous review retained — `10.1037/xge0000263`
- REPL-000572, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/nature09144`
- REPL-000479, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/nature09208`
- REPL-001207, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/nature13977`
- REPL-000266, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/ncb2048`
- REPL-000247, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/ng.3246`
- FRED-000698, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/ng1808`
- REPL-000793, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/ng2121`
- FRED-000617, doi_o: Original work type unavailable or stale; previous review retained — `10.1038/oby.2005.12`
- REPL-001270, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.0803768105`
- FRED-000061, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.0908963106`
- REPL-001349, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.1209746109`
- VAL-000468, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.1304437110`
- FRED-000492, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.1805327115`
- REPL-000495, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.2026447118`
- REPL-000742, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.2120668119`
- REPRO-000012, doi_o: Original work type unavailable or stale; previous review retained — `10.1073/pnas.2216614120`
- REPL-000186, doi_o: Original work type unavailable or stale; previous review retained — `10.1074/jbc.m111.275990`
- REPL-001015, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/016396299266524`
- REPL-000738, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/03634520109379232`
- VAL-000388, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/09602011.2012.656460`
- REPL-000160, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/14659891.2019.1642405`
- REPL-000441, doi_o: Original work type unavailable or stale; previous review retained — `10.1080/17461391.2017.1333159`
- REPL-000349, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/298261`
- FRED-000736, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/598971`
- FRED-000970, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/670020`
- REPRO-000080, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/675910`
- REPL-000510, REPRO-000063, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/676333`
- REPL-001379, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/678193`
- VAL-000078, doi_o: Original work type unavailable or stale; previous review retained — `10.1086/716952`
- REPL-000883, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/ageing/afx128`
- SCORE-000069, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/esr/jcw008`
- REPL-000727, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/hmg/ddm352`
- FRED-000801, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/jcr/ucaa006`
- REPRO-000161, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/qje/qjab036`
- REPRO-000359, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/restud/rdab087`
- REPL-000653, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/rfs/hhy109`
- SCORE-000015, doi_o: Original work type unavailable or stale; previous review retained — `10.1093/sf/sou074`
- REPL-000773, doi_o: Original work type unavailable or stale; previous review retained — `10.1097/00005053-198810000-00006`
- REPL-001264, doi_o: Original work type unavailable or stale; previous review retained — `10.1097/01.naq.0000305943.46440.77`
- REPL-000393, doi_o: Original work type unavailable or stale; previous review retained — `10.1097/acm.0b013e31823b55fa`
- VAL-000017, doi_o: Original work type unavailable or stale; previous review retained — `10.1097/psy.0000000000000479`
- REPL-001154, doi_o: Original work type unavailable or stale; previous review retained — `10.1098/rsta.2014.0464`
- REPRO-000131, doi_o: Original work type unavailable or stale; previous review retained — `10.1101/2020.05.14.20093633`
- REPL-000262, doi_o: Original work type unavailable or stale; previous review retained — `10.1108/et-04-2015-0026`
- REPL-000319, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/1467-9280.00168`
- VAL-000046, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/1467-9280.00415`
- VAL-000167, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/1467-9280.02431`
- REPRO-000067, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/1745-9125.12035`
- SCORE-000065, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/ajps.12252`
- REPL-000314, VAL-000433, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/bjc.12069`
- REPL-001127, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/cogs.13254`
- REPL-001171, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/ejn.15049`
- FRED-000641, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/flan.12063`
- FRED-000510, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.0956-7976.2004.00757.x`
- VAL-000253, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.0956-7976.2005.00810.x`
- REPL-000214, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1083-6101.2007.00367.x`
- REPL-000627, REPL-001709, VAL-000152, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2007.01983.x`
- FRED-000644, REPL-001737, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2008.02070.x`
- FRED-000602, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2008.02080.x`
- FRED-000780, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2008.02095.x`
- FRED-000885, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2008.02100.x`
- FRED-000864, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2008.02136.x`
- FRED-000014, FRED-000032, FRED-000148, FRED-000283, FRED-000503 and 4 more, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1467-9280.2008.02227.x`
- VAL-000267, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1469-7610.2010.02225.x`
- REPL-000208, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1530-0277.2006.00265.x`
- FRED-000039, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1551-6709.2010.01161.x`
- FRED-000320, doi_o: Original work type unavailable or stale; previous review retained — `10.1111/j.1933-1592.2012.00609.x`
- FRED-000172, doi_o: Original work type unavailable or stale; previous review retained — `10.1126/science.1132491`
- REPL-001344, doi_o: Original work type unavailable or stale; previous review retained — `10.1126/science.1157627`
- FRED-000238, doi_o: Original work type unavailable or stale; previous review retained — `10.1126/science.1191465`
- FRED-000225, doi_o: Original work type unavailable or stale; previous review retained — `10.1126/science.1211180`
- REPL-000355, doi_o: Original work type unavailable or stale; previous review retained — `10.1126/science.1217697`
- REPL-001224, doi_o: Original work type unavailable or stale; previous review retained — `10.1126/science.151.3712.837`
- REPL-000346, doi_o: Original work type unavailable or stale; previous review retained — `10.1126/science.198.4312.75`
- VAL-000135, doi_o: Original work type unavailable or stale; previous review retained — `10.1126/science.288.5467.850`
- REPL-000753, doi_o: Original work type unavailable or stale; previous review retained — `10.1136/jnnp.2004.047357`
- FRED-000474, doi_o: Original work type unavailable or stale; previous review retained — `10.1152/japplphysiol.91324.2008`
- REPL-001329, doi_o: Original work type unavailable or stale; previous review retained — `10.1158/0008-5472.can-13-2876`
- REPL-000853, doi_o: Original work type unavailable or stale; previous review retained — `10.1162/jocn.2009.21282`
- VAL-000118, doi_o: Original work type unavailable or stale; previous review retained — `10.1167/16.13.4`
- REPL-001682, doi_o: Original work type unavailable or stale; previous review retained — `10.1167/17.11.5`
- REPL-000969, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0011128720940953`
- REPL-000115, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0017896915610144`
- REPRO-000100, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0022002708330289`
- REPRO-000098, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0022002715612575`
- REPL-001683, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/002224299005400403`
- FRED-000804, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0022243720932532`
- REPL-000387, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0022487108328155`
- REPL-000100, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0267658310395851`
- FRED-000194, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797611402514`
- REPL-000455, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797611427045`
- FRED-000145, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797611434540`
- FRED-000094, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797614536739`
- FRED-000050, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797615569889`
- FRED-000164, VAL-000050, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797616667459`
- REPL-001428, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797617690277`
- REPL-000884, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797617702699`
- FRED-000106, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797617705399`
- REPL-000113, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797617710785`
- FRED-000120, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/0956797618780643`
- REPL-001685, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/1042258718796074`
- REPL-000477, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/107939179803300105`
- REPL-001100, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/1545968317746781`
- REPL-000861, doi_o: Original work type unavailable or stale; previous review retained — `10.1177/2167702616677312`
- REPL-000040, doi_o: Original work type unavailable or stale; previous review retained — `10.1187/cbe.16-10-0294`
- REPRO-000340, VAL-000127, doi_o: Original work type unavailable or stale; previous review retained — `10.1257/0002828054201242`
- REPL-000595, doi_o: Original work type unavailable or stale; previous review retained — `10.1257/aer.100.4.1913`
- REPRO-000172, doi_o: Original work type unavailable or stale; previous review retained — `10.1257/aer.103.4.1507`
- REPL-000739, doi_o: Original work type unavailable or stale; previous review retained — `10.1257/aer.104.9.2593`
- REPRO-000177, doi_o: Original work type unavailable or stale; previous review retained — `10.1257/app.20210571`
- REPRO-000174, doi_o: Original work type unavailable or stale; previous review retained — `10.1257/pol.20200559`
- VAL-000125, VAL-000427, doi_o: Original work type unavailable or stale; previous review retained — `10.1287/isre.1040.0032`
- VAL-000399, doi_o: Original work type unavailable or stale; previous review retained — `10.1287/isre.2015.0602`
- REPL-000485, doi_o: Original work type unavailable or stale; previous review retained — `10.1287/mnsc.1110.1365`
- REPL-000684, doi_o: Original work type unavailable or stale; previous review retained — `10.1287/mnsc.1120.1650`
- SCORE-000006, doi_o: Original work type unavailable or stale; previous review retained — `10.1509/jmkr.46.2.247`
- REPRO-000079, SCORE-000060, doi_o: Original work type unavailable or stale; previous review retained — `10.1509/jmr.12.0430`
- REPL-001138, doi_o: Original work type unavailable or stale; previous review retained — `10.1515/lingvan-2020-0040`
- REPL-000615, doi_o: Original work type unavailable or stale; previous review retained — `10.1519/jsc.0000000000002198`
- VAL-000065, doi_o: Original work type unavailable or stale; previous review retained — `10.17705/1cais.02729`
- REPL-000025, doi_o: Original work type unavailable or stale; previous review retained — `10.6129/cjp.2003.4501.07`

**Links** (9):

- REPL-001176, oa_url_r: timed out — `https://cdr.lib.unc.edu/downloads/7w62fg56x`
- REPL-001436, oa_url_o: timed out — `http://hdl.handle.net/2328/35450`
- FRED-000219, oa_url_o: timed out — `http://www.nber.org/papers/w17324.pdf`
- VAL-000159, oa_url_r: TLS: unable to get local issuer certificate — `https://polipapers.upv.es/index.php/MUSE/article/download/10390/11334`
- REPL-001417, url_r: redirect loop — `https://www.proquest.com/docview/221001969?pq-origsite=gscholar&fromopenview=true&sourcetype=Scholarly%20Journals`
- REPL-001618, url_o: redirect loop — `https://www.proquest.com/docview/1470800730`
- FRED-000798, oa_url_o: ConnectionResetError: \[Errno 104\] Connection reset by peer — `http://ira.lib.polyu.edu.hk/bitstream/10397/97105/1/Huang_Influence_Product_Anthropomorphism.pdf`
- VAL-000666, oa_url_o: timed out — `http://hdl.handle.net/20.500.11940/813`
- VAL-000676, oa_url_o: redirect loop — `https://clutejournals.com/index.php/IBER/article/download/7150/7223`

</details>


**Network validation status: needs review**

- Original work types (advisory): 2,765 distinct; 2,555 cached, 2,765 checked (210 could not be checked), 0 deferred.
- DOIs: 5,204 distinct; 5,156 cached, 48 checked, 0 deferred.
- Links: 3,639 distinct; 3,386 cached, 253 checked (9 could not be checked), 0 deferred.
- Originals without a DOI: 32 distinct; 31 cached, 1 checked, 0 deferred.


## Release files

- flora.csv: 3,086 rows, SHA-256 `a4a2ae314bf000b21122cdcc0ea393a8be0bd8102797dd89918cd88804c17ba4`.
- Also written: the release manifest and notes, and today's counts in flora_history.csv and flora_dataset_summary.md.
- Publication: The repository copy (`output/` on GitHub) is committed by two workflows, each when flora.csv changed: the nightly job, with its own run's files, and Publish FLoRA, with the stored dataset. Website and local command-line runs commit nothing. Nothing is uploaded to OSF.
