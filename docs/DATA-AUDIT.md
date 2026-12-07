# UNR Simulator — Building Data Audit

Audit of the campus building data in `public/data/world.json` against public information.
Written 2026-12-01 by the research sub-agent for the lead. Nothing outside this file was changed.

- Data audited: `public/data/world.json` generated `2026-12-01T05:19:09Z`; `pipeline/report.json`.
- **Lidar is not final.** The pipeline is still running tile by tile, so every `h: "none"` below is "pending" or "failed so far", not a final verdict. Re-run the coverage script (bottom of this file) after the 01:30 PST run.
- Lidar source per `pipeline/config.py`: USGS 3DEP project `NV_USFSR4_D23` (2025). I could not verify its flight date, so whether it saw the 2025 Tulloch building complete is **unverified**.
- Public facts come from unr.edu pages (building directory, facilities "completed/under construction/in design" pages, Nevada Today news), Wikipedia, and trade pages. "Unverified" means I found no source.
- Heights below are `eave − base` and `top − base` in metres. "Storey" tests use a typical floor-to-floor range: 3.0–3.5 m dorms/offices, 4–5 m classrooms/labs/library/gym.

## 0. Ten-line summary

1. 154 buildings are flagged `campus: true`: 99 named, 55 unnamed. 114 have lidar heights, 40 have `h: "none"` (23 of them named). No campus building uses `h: "osm"`.
2. All 40 `none` buildings sit in two clusters: the north medical/health-science area (z ≈ −500…−935) and the south Quad edge (z ≈ +580…+640). The south cluster includes **Morrill Hall** (a landmark); the north cluster holds the other 20 named buildings (medical school, health sciences, Redfield).
3. The campus outline is 97.9 ha (242 acres); UNR says the campus is 290 acres. It cuts off the south "Mathewson Gateway" district: Gateway Parking Complex, John Tulloch Business Building and the Ozmen Center are all just outside (`campus: false`) and the first two use `h: "osm"`.
4. Missing: Eric and Linda Lannes Basketball Building (2024), the new Indoor Fieldhouse (due Fall 2026) and Tusher Gate (due Fall 2026) are not in OSM, so not in the data.
5. About 14 OSM name issues: misspelled or out of date (e.g. "Artemesia", "Distinguised", "Heath Sciences", "Neil J. Redfield" for Nell, "Reno KNPB" now PBS Reno, "Equestrain"). Listed in section 2.
6. Height spot-check (20 buildings): 11 agree, 4 borderline/unverified, 3 disagree: Pennington Engineering (25 m for 4 storeys), Wiegand (24.8 m, stepped building extruded uniformly), Tulloch (osm 18 m, probably low). Morrill Hall has no height yet; the Planetarium roof shape is wrong.
7. Lidar tops of towers/plants can inflate `top` (Argenta top 36.3 m on an 8-storey building); `eave` is the safer wall height.
8. Plain extrusion will draw these wrong: Church Fine Arts (12 m body + ~23 m fly tower), Argenta/Nye towers, historic brick halls (Lincoln, Manzanita, Mackay Science, Frandsen, Palmer) all mapped as "flat" or "complex", Reynolds atrium, University Arts Building, Gateway garage with Ninth Street bridge.
9. "Yellow 2" (w354410242) is probably a parking-permit lot label on a building footprint (1,918 m²); nine unnamed 2-level `apartments` buildings east of the stadium are unidentified.
10. Naming: the data and UNR's directory both say "Mackay Mines"; the landmark list says "Mackay School of Mines". Make search accept both.

## 1. Coverage: campus buildings (campus = true)

Counts: **154** total, **99 named** (76 lidar, 23 none), **55 unnamed** (38 lidar, 17 none). By `h`: lidar 114, none 40, osm 0. Pipeline stats say `campusBuildings: 154`, matches.

Landmark ids for reference: Morrill Hall `w354410145` (h none), Mackay Mines `w354410110`, Knowledge Center `w354410128`, Student Union `w354410080`, Lawlor `w354410094`, Planetarium `w354410066`, Pennington SAC `w404106339`, Wiegand `w499407239`. Non-building landmarks: Mackay Stadium area `w354410114` (kind `stadium`), The Quad lawn `w354410223`, Manzanita Lake `r3750573`.

### 1a. Named campus buildings (99)

| name | id | eave−base (m) | top−base (m) | roof | h | footprint m² |
|---|---|---|---|---|---|---|
| Anderson Health Science | `w354410016` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 2555 |
| Ansari Business Building | `w354410021` | 27.8 | 27.8 | flat | lidar | 1732 |
| Applied Research Facility | `w354410023` | 16.3 | 16.9 | flat | lidar | 1453 |
| Argenta Hall | `w354410026` | 30.7 | 36.3 | complex | lidar | 3804 |
| Artemesia Building | `w354410028` | 4.5 | 6.1 | gabled | lidar | 1179 |
| Brian J. Whalen Parking Complex | `w354410033` | 14.0 | 18.0 | flat | lidar | 6066 |
| Brigham Building - Family Medicine Center | `w354410034` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 1130 |
| Canada Hall | `w354410035` | 17.6 | 20.0 | flat | lidar | 1805 |
| Center for Bioinformatics | `w354410036` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 124 |
| Center for Molecular Medicine | `w354410037` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 2231 |
| Central Heat Plant | `w354410038` | 8.8 | 8.9 | flat | lidar | 824 |
| Central Services | `w354410039` | 9.6 | 9.8 | flat | lidar | 1042 |
| Chemistry Building | `w354410040` | 22.0 | 22.1 | flat | lidar | 1699 |
| Children's Behavior Center | `w354410041` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 1690 |
| Church Fine Arts | `r5295041` | 12.4 | 23.0 | flat | lidar | 6391 |
| Clark Administration | `w354410043` | 12.2 | 16.3 | hipped | lidar | 750 |
| Claude Howard System Administration (NSHE) | `w354410044` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 1319 |
| Computer Center | `w354410045` | 4.6 | 4.6 | flat | lidar | 1920 |
| Continuing Education Building | `w354410046` | 13.6 | 16.5 | flat | lidar | 1083 |
| Custodial Building | `w354410047` | 6.7 | 7.0 | flat | lidar | 454 |
| Davidson Mathematics and Science Center | `w354410048` | 28.6 | 29.1 | complex | lidar | 3312 |
| Department of Pediatrics | `w354410049` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 134 |
| Distinguised Nevadans Memorial | `w354410266` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 48 |
| E. L. Wiegand Fitness Center | `w499407239` | 24.8 | 25.1 | flat | lidar | 4562 |
| Earthquake Engineering Laboratory | `w354410053` | 15.2 | 17.8 | flat | lidar | 1719 |
| Edmund J. Cain Hall | `w354410060` | 9.8 | 10.5 | flat | lidar | 5378 |
| Environmental Research Facility | `w354410062` | 3.7 | 3.7 | flat | lidar | 156 |
| FMS Receiving Warehouse | `w354410276` | 8.5 | 8.6 | flat | lidar | 720 |
| Facilities Services | `w354410063` | 8.7 | 10.4 | hipped | lidar | 251 |
| Fitzgerald Student Services | `w354410064` | 13.2 | 17.5 | complex | lidar | 1889 |
| Fleischmann Agriculture | `w354410065` | 12.4 | 16.1 | flat | lidar | 4048 |
| Fleischmann Planetarium | `w354410066` | 10.5 | 12.9 | flat | lidar | 802 |
| Frandsen Humanities | `w354410067` | 13.7 | 16.1 | hipped | lidar | 1051 |
| Great Basin Hall | `w667066378` | 21.3 | 24.8 | complex | lidar | 2569 |
| Grounds | `w354410269` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 137 |
| Harry Reid Engineering Laboratory | `w354410074` | 15.2 | 18.9 | flat | lidar | 2343 |
| Howard Medical Sciences | `w354410078` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 2092 |
| Joe Crowley Student Union | `w354410080` | 23.6 | 25.9 | complex | lidar | 5084 |
| Jones Center | `w354410085` | 7.2 | 7.9 | flat | lidar | 438 |
| Jot Travis Building | `w354410087` | 11.1 | 13.9 | complex | lidar | 5396 |
| Juniper Hall | `w354410092` | 11.9 | 12.0 | flat | lidar | 1027 |
| Lawlor Events Center | `w354410094` | 21.9 | 22.3 | flat | lidar | 8702 |
| Legacy Hall | `w354410097` | 12.0 | 17.0 | complex | lidar | 2245 |
| Leifson Physics | `w354410099` | 21.5 | 21.5 | flat | lidar | 1249 |
| Lincoln Hall | `w354410104` | 12.9 | 13.6 | flat | lidar | 651 |
| Lombardi Recreation Center | `w354410106` | 10.9 | 12.6 | flat | lidar | 7077 |
| Mack Social Science | `w354410108` | 16.3 | 16.3 | flat | lidar | 1251 |
| Mackay Mines | `w354410110` | 11.1 | 11.8 | flat | lidar | 1264 |
| Mackay Science | `w354410112` | 14.4 | 15.7 | complex | lidar | 1323 |
| Manville Health Science | `w354410118` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 2109 |
| Manzanita Hall | `w354410123` | 13.2 | 14.0 | flat | lidar | 784 |
| Marguerite W. Peterson Athletic Academic Center | `w354410126` | 8.2 | 8.9 | flat | lidar | 673 |
| Mathewson-IGT Knowledge Center | `w354410128` | 25.0 | 30.0 | complex | lidar | 7561 |
| Morrill Hall | `w354410145` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 432 |
| Motor Pool | `w354410146` | 5.7 | 5.8 | flat | lidar | 722 |
| National Judicial College | `w354410147` | 10.2 | 14.6 | flat | lidar | 4873 |
| Neil J. Redfield Building | `w354410148` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 1473 |
| Nellor Biomedical Sciences | `w354410149` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 795 |
| Nevada Historical Society | `w354410152` | 5.3 | 5.4 | flat | lidar | 2130 |
| Nevada Living Learning Community | `w354410155` | 21.1 | 26.1 | complex | lidar | 2499 |
| Nevada State Health Laboratory | `w354410156` | 4.6 | 4.7 | flat | lidar | 1853 |
| Nye Hall | `w354410158` | 25.1 | 30.4 | flat | lidar | 1738 |
| Operations and Maintenance | `w354410159` | 6.4 | 6.8 | flat | lidar | 1734 |
| Orvis Building | `w354410161` | 8.7 | 8.7 | flat | lidar | 1018 |
| Our Lady of Wisdom Catholic Church | `w354410247` | 8.1 | 8.4 | complex | lidar | 888 |
| Palmer Engineering | `w354410162` | 14.5 | 15.4 | flat | lidar | 1197 |
| Parking Services | `w354410163` | 6.7 | 7.5 | flat | lidar | 479 |
| Paul Laxalt Mineral Engineering | `w354410164` | 18.1 | 21.0 | complex | lidar | 2498 |
| Paul Laxalt Mineral Research | `w354410165` | 16.9 | 21.4 | hipped | lidar | 1866 |
| Peavine Hall | `w384119009` | 21.7 | 23.6 | complex | lidar | 2562 |
| Pennington Annex | `w354410166` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 276 |
| Pennington Medical Education | `w354410167` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 1830 |
| Purchasing Department | `w354410178` | 4.5 | 4.5 | flat | lidar | 268 |
| Reno KNPB | `w354410183` | 9.1 | 9.4 | flat | lidar | 1869 |
| Reynolds School of Journalism | `w354410184` | 15.8 | 19.0 | complex | lidar | 1815 |
| Robert Cashell Fieldhouse | `w354410185` | 8.2 | 10.1 | complex | lidar | 2791 |
| Ross Hall | `w354410186` | 7.5 | 7.5 | flat | lidar | 1263 |
| Sarah H. Fleischmann Building | `w354410187` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 1939 |
| Savitt Medical Science | `w354410188` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 806 |
| Schulich Lecture Hall | `w354410189` | 5.7 | 10.2 | pyramid | lidar | 1100 |
| Scrugham Engineering/Mines | `w354410190` | 15.6 | 15.7 | flat | lidar | 3637 |
| Sierra Hall | `w354410192` | 8.5 | 8.7 | flat | lidar | 1575 |
| Sierra Street Parking Complex | `w354410193` | 12.2 | 12.9 | flat | lidar | 4175 |
| Special Children's Clinic | `w354410220` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 2202 |
| Sports Medicine Complex | `w354410221` | 4.8 | 6.3 | flat | lidar | 851 |
| Thompson Building | `w354410224` | 9.7 | 12.7 | hipped | lidar | 975 |
| U.S. Post Office | `w354410226` | 4.2 | 7.5 | gabled | lidar | 659 |
| Unit A | `w354410227` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 420 |
| Unit B | `w354410228` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 425 |
| University Arts Building | `w666979366` | 16.0 | 17.8 | complex | lidar | 2588 |
| Virginia Street Gym | `w34047396` | 13.0 | 19.6 | hipped | lidar | 2022 |
| Visitors' Locker Room | `w354410230` | 5.3 | 5.4 | flat | lidar | 288 |
| West Stadium Parking Complex | `w354410232` | 17.5 | 17.7 | flat | lidar | 9619 |
| Whittemore Peterson Institute | `w354410237` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 2392 |
| William J. Raggio Building | `w354410238` | 23.0 | 26.3 | flat | lidar | 3337 |
| William N Pennington Student Achievement Center | `w404106339` | 23.1 | 24.4 | flat | lidar | 2717 |
| William N. Pennington Heath Sciences Education | `w354410239` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 2377 |
| William Pennington Engineering Building | `w960774288` | 25.2 | 26.6 | flat | lidar | 2370 |
| Yellow 2 | `w354410242` | 4.3 | 10.3 | gabled | lidar | 1918 |

### 1b. Unnamed campus buildings (55)

27 have a footprint ≥ 150 m² (listed); 28 are smaller (sheds, kiosks, pump houses) and are omitted. Of the 55, 17 are `none`.

| name | id | eave−base (m) | top−base (m) | roof | h | footprint m² |
|---|---|---|---|---|---|---|
| — | `w482785049` | 9.6 | 13.7 | gabled | lidar | 792 |
| — | `w482785048` | 9.6 | 13.7 | gabled | lidar | 776 |
| — | `w354410282` | 4.7 | 4.8 | flat | lidar | 714 |
| — | `w354410243` | 22.2 | 23.1 | flat | lidar | 638 |
| — | `w482785057` | 12.4 | 13.7 | complex | lidar | 528 |
| — | `w482785056` | 13.3 | 13.8 | flat | lidar | 480 |
| — | `w354410275` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 453 |
| — | `w482785055` | 9.3 | 13.6 | gabled | lidar | 442 |
| — | `w354410274` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 436 |
| — | `w354410290` | 5.4 | 5.8 | flat | lidar | 415 |
| — | `w501287733` | 4.2 | 5.8 | flat | lidar | 410 |
| — | `w482785050` | 9.1 | 13.6 | gabled | lidar | 394 |
| — | `w482785051` | 9.3 | 13.7 | gabled | lidar | 391 |
| — | `w354410292` | 10.4 | 11.4 | flat | lidar | 379 |
| — | `w482785052` | 9.3 | 13.7 | gabled | lidar | 350 |
| — | `w482785054` | 9.4 | 13.7 | gabled | lidar | 347 |
| — | `w354410255` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 317 |
| — | `w354410285` | 3.8 | 3.9 | flat | lidar | 312 |
| — | `w354410288` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 304 |
| — | `w1430715275` | 18.3 | 18.9 | complex | lidar | 287 |
| — | `w354410289` | 10.7 | 11.0 | flat | lidar | 260 |
| — | `w354410283` | 3.6 | 3.6 | flat | lidar | 194 |
| — | `w354410295` | 13.1 | 14.5 | flat | lidar | 190 |
| — | `r5295043` | 4.8 | 4.9 | flat | lidar | 172 |
| — | `w354410291` | 5.5 | 5.5 | flat | lidar | 170 |
| — | `w354410259` | 7.0 | 7.0 | flat | none *(placeholder 7 m; pending lidar tile)* | 167 |
| — | `w354410258` | 2.3 | 3.4 | gabled | lidar | 164 |

Notes on the unnamed ones:
- Nine `apartments` (OSM levels=2, gabled, 9.1–13.3 m eave) at x 120…211, z −396…−295 east of the stadium: `w482785048`…`w482785057` (no `…053`). Identity not verified (UNR housing pages I read do not list them). They will look like a townhouse cluster.
- `w354410243`: 638 m², 22 m tall, between Lawlor and Mackay Stadium at (−180, −396). Unidentified (possibly an athletics or stadium-side building; unverified); worth a look in the first screenshot.
- `w1430715275` (287 m², 18.3 m, "roof" kind) at (29, 372) is probably a stair/atrium add-on of a neighbouring building (unverified).

### 1c. `h: "none"` right now (not final)

Named (23): Anderson Health Science, Brigham Building - Family Medicine Center, Center for Bioinformatics, Center for Molecular Medicine, Children's Behavior Center, Claude Howard System Administration (NSHE), Department of Pediatrics, Distinguised Nevadans Memorial, Grounds, Howard Medical Sciences, Manville Health Science, Morrill Hall, Neil J. Redfield Building, Nellor Biomedical Sciences, Pennington Annex, Pennington Medical Education, Sarah H. Fleischmann Building, Savitt Medical Science, Special Children's Clinic, Unit A, Unit B, Whittemore Peterson Institute, William N. Pennington Heath Sciences Education.

Reasons from `pipeline/report.json`: 38 of the 40 are "outside lidar coverage" (tiles not processed yet); 2 unnamed (`w354410263` at (−139,−819) and `w354410286` at (211,194)) are "few roof returns" and may stay `none`.
Visible effect now: every `none` building is a 7 m flat box. Morrill Hall, on the Quad, is the one a student will notice first.

## 2. Missing or misnamed

Source for "official" names: [UNR building directory](https://www.unr.edu/building-directory) (full A–Z list fetched 2026-12-01).

### 2a. Not in the data

| building | why it matters | evidence |
|---|---|---|
| **Eric and Linda Lannes Basketball Building** | 2-storey, 10,675 ft², "adjacent to the Lombardi Recreation Center", done Summer 2024 | [UNR completed projects](https://www.unr.edu/facilities/planning-and-construction/campus-construction/completed). No building near Lombardi (38, −265) matches in the data |
| **Indoor Fieldhouse** | ~72,000–73,700 ft², 110-yard indoor turf, next to Mackay Stadium; construction began Summer 2025, completion due Fall 2026 | [UNR under construction](https://www.unr.edu/facilities/planning-and-construction/campus-construction/under-construction), [2News](https://www.2news.com/news/local/nevada-system-of-higher-education-board-of-regents-approves-new-fieldhouse-for-university-of-nevada/article_e5f3ae84-c71b-4cd7-81bf-becd3907d4a3.html). Whether it is finished today: unverified. The data has no building there |
| **Tusher Gate** | New arch over the Wolf Pack Way corridor between Frandsen Humanities (36, 523) and Jones Center (96, 526); target Fall 2026 | [UNR under construction](https://www.unr.edu/facilities/planning-and-construction/campus-construction/under-construction). Finished or not: unverified. It is a structure, not an OSM building |
| Tom Dolan Locker Room (Peccole Park), Main Station Farm Science Center | Athletics/farm, off the main campus | [UNR completed projects](https://www.unr.edu/facilities/planning-and-construction/campus-construction/completed). Low priority |
| Building 058 (Physical Plant, 1921, now School of Social Work) | NRHP contributing building | [UNR completed projects](https://www.unr.edu/facilities/planning-and-construction/campus-construction/completed); [NRHP district](https://en.wikipedia.org/wiki/University_of_Nevada_Reno_Historic_District). I could not tell which unnamed footprint it is (unverified) |
| Veterinary Building (1914, NRHP contributing) | Historic district | same NRHP page; not found by name in the data (unverified which footprint) |
| Wolf Pack Athletics East (UNR code WPAE) | Listed in UNR directory | no location found (unverified); not in data |

### 2b. In the data, but outside the campus polygon (`campus: false`)

| building | id | `h` | note |
|---|---|---|---|
| Gateway Parking Complex | `w1309906131` | osm, 21.4 m | 7-storey garage, opened Jan 2023, with a pedestrian bridge over 9th St. [UNR](https://www.unr.edu/gateway) |
| John Tulloch Business Building | `w1424521873` | osm, 18.0 m | 5-storey, completed Fall 2025, College of Business home. [UNR](https://www.unr.edu/facilities/planning-and-construction/campus-construction/completed) |
| Ozmen Center for Entrepreneurship | `w1526497941` | none | inside the Tulloch building complex per UNR |
| Agricultural Education Building | `w258933153` | none | UNR directory building, east at (735, 595) |
| Valley Road Research / Greenhouse Complex, Knudtsen Resource Center, Equestrian ("Equestrain") Center, Renewable Resource Center | `w258933128`, `w258933171`, `w258933137`/`w258933146`, `w499739622` | none/lidar | UNR directory facilities on the east farm side |

### 2c. Name differences and OSM typos (list only, do not edit OSM here)

| OSM name in data | id | official / correct | evidence |
|---|---|---|---|
| Artemesia Building | `w354410028` | Artemisia Building | [directory](https://www.unr.edu/building-directory) |
| Distinguised Nevadans Memorial | `w354410266` | Distinguished | spelling |
| William N. Pennington Heath Sciences Education | `w354410239` | William N. Pennington Health Sciences Building (PHS) | [directory](https://www.unr.edu/building-directory) |
| William N Pennington Student Achievement Center | `w404106339` | William N. Pennington Student Achievement Center (missing period) | directory |
| William Pennington Engineering Building | `w960774288` | William N. Pennington Engineering Building (missing "N.") | [UNR](https://www.unr.edu/engineering/wpeb) |
| Marguerite W. Peterson Athletic Academic Center | `w354410126` | Marguerite W. Petersen Athletic Academic Center | directory; the Wolf Pack site says "Marguerite Wattis Petersen" |
| Neil J. Redfield Building | `w354410148` | Nell J. Redfield (directory: "Nell J. Redfield (Student Health Center)", code NJR). Not the Redfield *campus* building RC-A | directory |
| Reno KNPB | `w354410183` | PBS Reno | directory (the station's rebrand date: unverified) |
| Central Heat Plant | `w354410038` | Utility Plant (UNR name) | [completed projects: "Utility Plant"](https://www.unr.edu/facilities/planning-and-construction/campus-construction/completed) |
| Parking Services | `w354410163` | Parking and Transportation Services | directory |
| Nevada Living Learning Community | `w354410155` | Nevada Living Learning Community Hall | directory |
| Equestrain Center (×2) | `w258933137`, `w258933146` | Equestrian Center | spelling |
| `Yellow 2` | `w354410242` | probably not a UNR building name: it matches the permit-lot labels ("Yellow 1", "Silver 7", …); footprint 1,918 m², gabled 4.3/10.3 m, 768 lidar points. What the object really is: unverified | name pattern |
| Other typos in areas/POIs | — | "Cemetary" (Knights of Pythias, Hillside), "Rememberance #3" | spelling |
| Mackay Mines | `w354410110` | UNR directory also says "Mackay Mines"; the landmark brief says "Mackay School of Mines". Same building | directory |

Also in the polygon but not UNR: Our Lady of Wisdom Catholic Church (UNR Newman Center), U.S. Post Office, Nevada Historical Society, Nevada State Health Laboratory, National Judicial College, NSHE system administration. Fine as scenery; label them so that a student does not think they are UNR halls.

2019 history that explains one item: Argenta and Nye Halls were damaged by an explosion on 5 Jul 2019 ([Nevada Today](https://www.unr.edu/nevada-today/news/2019/wolf-pack-tower-proposed-plan)); Argenta reopened in Aug 2022 ([Nevada Today](https://www.unr.edu/nevada-today/about/news-releases/2022-08-11-argenta-reopening)). The 2025 lidar sees the repaired buildings.

## 3. Height sanity (20 buildings checked)

Rule: flag when lidar disagrees with public info by more than ~25 % or one storey. Public height for most buildings is only a storey count or gross area, so the test is floors × typical floor height and, where gross floor area is public, footprint × floors ≈ gross area.

| building | id | eave / top − base (m) (h) | public info | verdict | source |
|---|---|---|---|---|---|
| Nye Hall | `w354410158` | 25.1 / 30.4 (lidar) | 8 floors; OSM levels=8 → 3.1 m/floor | OK (eave 25.1 ≈ 8 × 3.1) | [unr.edu housing](https://www.unr.edu/housing/residence-halls/nye-hall) |
| Argenta Hall | `w354410026` | 30.7 / 36.3 (lidar) | 8 stories | OK, slightly tall: 3.8 m/floor (+20 %); top 36.3 is probably rooftop plant | [unr.edu directory](https://www.unr.edu/building-directory/argenta-hall) |
| Peavine Hall | `w384119009` | 21.7 / 23.6 (lidar) | 5 stories (OSM levels=5) | Borderline: 4.3 m/floor (+30 % vs 3.3 m typical dorm); about one storey of difference | [unr.edu directory](https://www.unr.edu/building-directory/peavine-hall) |
| Great Basin Hall | `w667066378` | 21.3 / 24.8 (lidar) | OSM levels=5; opened Aug 2018, 400 beds; storey count not on a UNR page I could read (unverified) | Probably OK (4.3 m/floor); unverified | [unr.edu news](https://www.unr.edu/nevada-today/news/2018/great-basin-hall-opening) |
| Mathewson-IGT Knowledge Center | `w354410128` | 25.0 / 30.0 (lidar) | 5 stories, ~295,000 ft², opened 2008 | OK: 5.0 m/floor for a library; top 30 includes rotunda/dome | [unr.edu search result, floor maps](https://library.unr.edu/about/directions/knowledge-center-floor-maps) |
| Joe Crowley Student Union | `w354410080` | 23.6 / 25.9 (lidar) | 4 stories, 167,000 ft² | OK-ish: 5.9 m/floor (+40 % vs 4.2 m) but it holds a two-storey bookstore and a 1,200-seat grand space; footprint 54,700 ft² × 3.1 floors ≈ 167,000 ft² agrees | [unr.edu news 2007](https://www.unr.edu/nevada-today/news/2007/not-your-average-joe) |
| Ansari Business Building | `w354410021` | 27.8 / 27.8 (lidar) | 6 stories, ~110,000 ft², 1982 | OK: 4.6 m/floor (note: the UNR directory entry "Ansari Building", 30,460 ft², is only the part of this tower, so do not use it for height) | [UNR Future of Business page](https://www.unr.edu/future-of-business) |
| William N. Pennington Engineering Building | `w960774288` | 25.2 / 26.6 (lidar) | 4 stories (Core Construction); 100,000 ft²; opened Aug 2020 | **DISAGREES**: 6.3 m/floor; a 4-storey lab building would be ~18–22 m, lidar says 25.2/26.6 (+15 % to +40 %). Footprint check (25,500 ft² × 3.9 = 100,000 ft²) confirms 4 floors. Cause not verified (high-bay labs or roof plant) | [Core Construction](https://coreconstruction.com/projects/5-18-01-003/), [UNR facts](https://www.unr.edu/engineering/wpeb) |
| E. L. Wiegand Fitness Center | `w499407239` | 24.8 / 25.1 (lidar) | 4 floors, 108,000 ft², opened Feb 2017 | **Questionable**: 6.2 m/floor. Three basketball courts + stadium-stairs hall make tall volumes, but footprint 49,100 ft² × 2.2 = 108,000 ft² suggests a stepped building; one uniform 24.8 m eave probably over-extrudes the low parts | [Wikipedia: UNR](https://en.wikipedia.org/wiki/University_of_Nevada,_Reno) |
| Chemistry Building | `w354410040` | 22.0 / 22.1 (lidar) | 4 stories | OK for a lab building: 5.5 m/floor (+25 % vs 4.4 m) | [unr.edu directory](https://www.unr.edu/building-directory/chemistry-building) |
| Davidson Math & Science Center | `w354410048` | 28.6 / 29.1 (lidar) | At least 5 floors (5th-floor plant lifted by helicopter), 100,000 ft², 2008 | OK: 5.7 m/floor; footprint 35,600 ft² × 2.8 ≈ 100,000 ft² suggests wings of different height (the single eave 28.6 is the tower) | [ENR](https://enr.com/articles/23669-university-of-nevada-reno-davidson-mathematics-and-science-center) |
| Fitzgerald Student Services | `w354410064` | 13.2 / 17.5 (lidar) | 3 stories, 51,000 ft² | OK: 4.4 m/floor | [unr.edu directory](https://www.unr.edu/building-directory/fitzgerald-student-services-building) |
| William J. Raggio Building | `w354410238` | 23.0 / 26.3 (lidar) | OSM levels=4; 118,000 ft², 1997 | Borderline: 5.8 m/floor (+30–40 %). Floors not confirmed on a UNR page (unverified) | [unr.edu directory](https://www.unr.edu/building-directory/william-j-raggio) |
| Paul Laxalt Mineral Engineering | `w354410164` | 18.1 / 21.0 (lidar) | 60,000 ft², 1983; floors not found (unverified) | Cannot judge: footprint 26,900 ft² × 2.2 floors; 18.1 m eave plausible only if floors are tall | [unr.edu directory](https://www.unr.edu/building-directory/paul-laxalt-mineral-engineering) |
| Lawlor Events Center | `w354410094` | 21.9 / 22.3 (lidar) | Arena, 12,000 capacity, 1983; no published roof height found (unverified) | Plausible (21.9 m ≈ 72 ft for an arena roof); unverified | [Wikipedia](https://en.wikipedia.org/wiki/Lawlor_Events_Center) |
| Pennington Student Achievement Center | `w404106339` | 23.1 / 24.4 (lidar) | OSM levels=5; UNR page gives no storey count (unverified) | Plausible: 4.6 m/floor; unverified | [unr.edu directory](https://www.unr.edu/building-directory/william-n-pennington-student-achievement-center) |
| Gateway Parking Complex (not in campus polygon) | `w1309906131` | 21.4 / 21.4 (osm) | 7 stories, ~287,000 ft², 800–814 spaces, opened Jan 2023 | Height plausible (osm 21.4 m ≈ 7 × 3.1) but OSM tag says levels=6, and h = "osm" not lidar; footprint 44,400 ft² × 6.5 = 287,000 ft² agrees with 7 | [unr.edu completed projects](https://www.unr.edu/facilities/planning-and-construction/campus-construction/completed) |
| John Tulloch Business Building (not in campus polygon) | `w1424521873` | 18.0 / 18.0 (osm) | 5 stories, 128,000–136,000 ft², completed Fall 2025 | **Likely too low**: osm placeholder 18.0 m = 5 × 3.6; a modern 5-storey academic building with 300-seat auditorium is typically 22–26 m (unverified). Footprint 26,200 ft² × 5.2 = 136,000 ft² agrees with 5 floors | [unr.edu completed projects](https://www.unr.edu/facilities/planning-and-construction/campus-construction/completed) |
| Fleischmann Planetarium | `w354410066` | 10.5 / 12.9 (lidar) | Hyperbolic-paraboloid concrete roof (1963/64); height not published | Roof "flat" at 10.5/12.9 m is wrong in shape (landmark replaces it) | [SAH Archipedia result / UNR](https://www.unr.edu/building-directory/fleischmann-planetarium) |
| Morrill Hall | `w354410145` | 7.0 / 7.0 (none) | Built 1885–86; storeys/height not on the UNR page (the landmark notes describe two storeys, mansard roof, cupola) | **No height**: h = none (7 m placeholder, almost certainly too low for a two-storey building with mansard roof and cupola). Pending lidar tile; the landmark must not trust `eave`/`top` until the final run | [unr.edu directory](https://www.unr.edu/building-directory/morrill-hall) |

Summary: agrees 11 (Nye, Argenta, Knowledge Center, Student Union, Ansari, Chemistry, Davidson, Fitzgerald, Lawlor, Gateway, PSAC), borderline/unverified 4 (Peavine, Great Basin, Raggio, Paul Laxalt), disagree/questionable 3 (Pennington Engineering, Wiegand, Tulloch), no value yet 1 (Morrill Hall), shape wrong 1 (Planetarium).

Other height observations from the data (no public figure found, so unverified):
- Sierra Hall, `w354410192`: 8.5 m from only 1,026 lidar points; it is a former hotel (University Inn) and may be taller. Environmental Research Facility (3.7 m, 1,296 pts) is similar.
- Argenta `top` 36.3 vs `eave` 30.7: 5.6 m of rooftop gap. If the engine uses `top` for flat roofs, it will look like a 12-floor building.
- Several "hipped" buildings have large eave→top gaps (Virginia Street Gym 13.0→19.6, Paul Laxalt Mineral Research 16.9→21.4): check that the engine treats the gap as a real pitched roof.
- Lidar/OSM mix: Gateway Parking and Tulloch rely on OSM tags until their lidar tile lands; use measured values when present.

## 4. Distinctive buildings a plain extrusion will draw wrong (not in the landmark list)

Candidates for Milestone 2, in suggested order (what a student would notice first):

1. **Church Fine Arts** (`r5295041`, 6,138 m², eave 12.4 / top 23.0, roof "flat"). Two-height building: a ~10 m taller fly tower over the Redfield Proscenium Theatre. A single extrusion to either number is wrong. [UNR directory](https://www.unr.edu/building-directory/church-fine-arts) (theatres, Nightingale Concert Hall). Tower location from data only.
2. **Argenta Hall** (`w354410026`, "complex", 30.7/36.3) **and Nye Hall** (`w354410158`, 25.1/30.4, 8 storeys each): the tallest residence towers, connected by a walkway. [Argenta](https://www.unr.edu/building-directory/argenta-hall). They dominate the skyline from Virginia Street; add a stepped/setback massing and balconies.
3. **Historic brick halls on the Quad side** — Lincoln Hall (`w354410104`, 1896) and Manzanita Hall (`w354410123`, 1896) are mapped "flat"; Mackay Science (`w354410112`, 1930, Georgian with Ionic pilasters, 3 levels), Frandsen Humanities (`w354410067`, 1918, hipped), Clark Administration (`w354410043`, hipped), Palmer Engineering (`w354410162`, 1941 Jeffersonian Revival), Jones Center (`w354410085`, 1914), Thompson Building (`w354410224`), Virginia Street Gym (`w34047396`, 1945). All are in the NRHP historic district ([Wikipedia list](https://en.wikipedia.org/wiki/University_of_Nevada_Reno_Historic_District)). One shared "historic red brick + cornice + hipped slate roof" kit would cover all of them cheaply; the Quad is where students walk first. Roof shapes in the data for Lincoln/Manzanita are almost certainly not flat (unverified).
4. **University Arts Building** (`w666979366`, 16.0/17.8, "complex", 3 levels): a 2019, award-winning design ([Nevada Today 2019](https://www.unr.edu/nevada-today/news/2019/university-arts-building-opens), [awards](https://www.unr.edu/nevada-today/news/2020/uab-awards)); a flat box loses its identity.
5. **Reynolds School of Journalism** (`w354410184`, 15.8/19.0, "complex"): a distinctive glass atrium ([directory](https://www.unr.edu/building-directory/reynolds-school-of-journalism)).
6. **Gateway Parking Complex** (`w1309906131`) with the pedestrian bridge over Ninth Street: the south gateway a student sees from downtown; 7 open decks. Also **John Tulloch Business Building** (`w1424521873`): newest, most visible building, 5 storeys, glass. Both are outside the campus polygon (section 5).
7. **Open-deck parking structures**: West Stadium (`w354410232`, 9,619 m², 17.5 m), Brian J. Whalen (`w354410033`, 6,066 m²), Sierra Street (`w354410193`). Extruded lidar boxes read as solid blocks; an open-deck look (floor slabs and parapets) is a cheap material trick.
8. **Lombardi Recreation Center** (`w354410106`, 7,077 m², 10.9/12.6 "flat"): large pool hall with a long-span roof; plain box is acceptable but flat for a heavily used building (shape unverified).
9. **Davidson Mathematics and Science Center** (`w354410048`, 28.6, "complex"): 464-seat auditorium wing plus a ≥5-floor tower; footprint/floor ratio says two heights.
10. **Our Lady of Wisdom Catholic Church** (`w354410247`, "complex" roof 8.1/8.4): pitched church roof; not UNR but on the Virginia Street front.
11. New, not-yet-in-data structures to hand-place if the lead wants them: Tusher Gate arch, Indoor Fieldhouse, Lannes Basketball Building (section 2a).
12. Utility Plant (`w354410038`): stack/chiller height unverified; skip unless a screenshot shows a flat 8.8 m box in a prominent spot.

## 5. Campus outline (`meta.campus`)

Geometry: 228 points; x −447…+410 m, z −1000…+743 m (north edge ≈ lat 39.552, south edge ≈ lat 39.536); area 97.9 ha = 242 acres. UNR describes a **290-acre** campus ([building directory](https://www.unr.edu/building-directory)), so the outline is ~83 % of that figure (the rest is the farm side and the Gateway district).

Checks run on the data:
- Every building with `campus: true` has its centroid inside the polygon, and no building inside the polygon is flagged false (0 mismatches). The flag is purely geometric.
- Included, as a student expects: the Quad (Morrill Hall to Mackay Mines), Virginia Street frontage, Lawlor, Mackay Stadium and the Wolf Pack Way corridor, Lombardi/Wiegand, the north medical/health-science cluster up to Whittemore Peterson Institute and the Children's Behavior Center (z −935).
- **Cut off at the south (Ninth Street)**: Gateway Parking Complex (68 m outside), John Tulloch Business Building (94 m), Ozmen Center (39 m), Laughing Planet Cafe UNR (23 m), Buzzed Coffee (26 m), Jacksons. These are the "University Mathewson Gateway" district, which UNR calls the south end of campus ([UNR](https://www.unr.edu/gateway)). Tulloch and the garage are where College of Business students now go. The Life Sciences Building (90,000 ft², planned 2028–2030) will be in the same district ([UNR in-design](https://www.unr.edu/facilities/planning-and-construction/campus-construction/in-design)).
- **Cut off at the east**: the farm side — Agricultural Education Building (735, 595), Valley Road greenhouses, Knudtsen Resource Center, Equestrian Center, Renewable Resource Center. These are listed in UNR's building directory but are not "main campus" to a student. Skip unless the world box is widened; the box edge is x = +1150.
- Not in the polygon and correctly so: fraternity/sorority houses and private apartments along Virginia/Sierra Streets (Park Place, Uncommon, The Dean, Fifteen51, Oak Manor, Taylor Park Commons), Taylor Park, cemeteries.
- Redfield: the Redfield *campus* (south Reno, directory code RC-A) is not in the world box and should not be. The data's "Neil J. Redfield Building" (`w354410148`, lat 39.548) is on main campus; per the directory the Nell J. Redfield Student Health Center has code NJR. That the OSM object is the NJR is unverified.
- Non-UNR parcels inside the polygon (flagged `campus: true` by geometry): Newman Center church, US Post Office, Nevada Historical Society, National Judicial College, the NSHE system administration building.

Suggested lead decision: extend the "campus" flag (not the outline) to the Gateway district so the Gateway garage and Tulloch building get campus treatment (lidar priority, landmark hooks, labels).

## 6. Re-run coverage after the final lidar pass

```
python3 -I - <<'EOF'
import json
w=json.load(open('public/data/world.json'))
c=[b for b in w['buildings'] if b.get('campus')]
from collections import Counter
print(len(c), Counter(b['h'] for b in c), sum(1 for b in c if b['name']))
print([b['name'] or b['id'] for b in c if b['h']=='none'])
EOF
```

## 7. Sources

- UNR building directory: https://www.unr.edu/building-directory (and per-building pages under /building-directory/…)
- UNR facilities, completed / under construction / in design: https://www.unr.edu/facilities/planning-and-construction/campus-construction/completed, …/under-construction, …/in-design
- UNR Gateway: https://www.unr.edu/gateway
- Nevada Today: Great Basin Hall https://www.unr.edu/nevada-today/news/2018/great-basin-hall-opening; University Arts Building https://www.unr.edu/nevada-today/news/2019/university-arts-building-opens; Tulloch https://www.unr.edu/nevada-today/news/2025/tulloch-ribbon-cutting; Joe Crowley Student Union https://www.unr.edu/nevada-today/news/2007/not-your-average-joe
- UNR engineering: https://www.unr.edu/engineering/wpeb; Core Construction https://coreconstruction.com/projects/5-18-01-003/
- Wikipedia: https://en.wikipedia.org/wiki/University_of_Nevada,_Reno, https://en.wikipedia.org/wiki/University_of_Nevada_Reno_Historic_District, https://en.wikipedia.org/wiki/Lawlor_Events_Center, https://en.wikipedia.org/wiki/Mackay_Stadium
- ENR Davidson: https://enr.com/articles/23669-university-of-nevada-reno-davidson-mathematics-and-science-center
