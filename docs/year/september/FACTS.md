# September: facts, read on the day

Chapter two ("Up at dawn", `docs/designs/first-year.md` section 3, chapter 2) re-read on **2026-12-03, about 12:57 to
13:03 UTC**. Every source below was fetched with `curl -sL` (desktop browser user agent). The raw HTML was saved, the
text was extracted with a small HTML-to-text script, and each passage was found with `grep`. No summarizer sat between
the page and this table. The HTTP status is the final one after redirects. Where a URL redirected, the address that
answered is given.

**Status:** everything the preview text (`TEXT-NEW.md`) and `balloonFact` state is quoted below. One detail of the design's
source row S20 is **not supported** and was removed (B2). One fact (P3, park hours) changes how the chapter may frame the
dawn visit. Nothing here is approved player text.

The organizer’s schedule was read again with curl on 2026-12-03 for the visual revision. It lists a Super Glow Show followed by Dawn Patrol. Visit Reno Tahoe was also re-read with curl on the same date: its event description says visitors see “a handful of balloons light” before sunrise (B4). Rendered patterns, heights and burner timing are illustrative.

## The race (B) and the park (P)

| row | used for | page that answered (HTTP) | passage on the page (quoted) | verdict |
|---|---|---|---|---|
| B1 | race is at Rancho San Rafael Regional Park | https://renoballoon.com/event-info/schedule-of-events/ (200; redirect from /schedule-of-events/) and https://www.visitrenotahoe.com/iconic-events/great-reno-balloon-race (200) and https://www.washoecounty.gov/parks/parks/park_directory_pages/north_region/rancho_san_rafael_regional_park.php (200) | race site: "EVENT LOCATION Rancho San Rafael Regional Park 1595 N. Sierra St. Reno, Nevada". Visit Reno Tahoe: "Each year, the Great Reno Balloon Race is held at Rancho San Rafael Park, located just 1.5 miles north of downtown Reno." County: "Rancho San Rafael Park is probably most well known for hosting the Great Reno Balloon Race" | confirmed by three sites |
| B2 | "each September", "balloon race week" | race site schedule page (above) and https://renoballoon.com/ (200) and Visit Reno Tahoe (above) | race site: "The event is always scheduled to take place the Thursday through Sunday after Labor Day." "The Great Reno Balloon Race 2027 September 9th-12th". Home page: "SEPTEMBER 9-12, 2027"; "During four days in early September". Visit Reno Tahoe: "The 2026 event is September 10th through 13th." | confirmed: Labor Day is the first Monday of September (2026: Sept 7, the academic calendar row "Labor Day … Monday, 9/7/26"), so Thursday to Sunday after it is always in September. 2026-09-10 is a Thursday and 2027-09-09 is a Thursday. **Conflict, removed:** Visit Reno Tahoe also says "the first Friday through Sunday after Labor Day", and design row S20 copied that. The organiser says Thursday, and Visit Reno Tahoe's own 2026 dates start on a Thursday. The game states no weekday rule. |
| B3 | "on race mornings the gates open before dawn"; "race mornings start in the dark" | race site schedule page (above) | the same for each of the four 2027 days: "3:30 a.m. – Gates open to Rancho San Rafael Regional Park", "5:00 a.m. – Super Glow Show", "5:30 a.m. – Dawn Patrol", "7:00 a.m. – Mass Ascension Launch & Pilot Competition", "4:30 a.m. – 11:00 a.m – Shopping along Balloon Boulevard" | confirmed for 2027 (the page no longer shows the 2026 times). "Before dawn" is computed: with the game's own sun (`src/atmosphere/solar.js`), civil dawn (sun 6° below the horizon) in Reno is at 6:08 to 6:12 a.m. on the 2026 and 2027 race days. 3:30 a.m. is well before that. The test `the dawn window is east …` checks it. |
| B4 | "the Dawn Patrol balloons rise into the dark sky" | Visit Reno Tahoe (above) | "Following the Glow Show is the Dawn Patrol, during which a group of balloons that are qualified to fly in the dark rise into the predawn sky, creating an unforgettable experience." "Most of the events that The Great Reno Balloon Race offers happen before dawn" | confirmed |
| B5 | **not used** | race home page (above) | "From its humble beginnings in 1982 with just 20 balloons"; "the world's largest free hot-air ballooning event" | not used. 1982 is on one page only; "largest" is the organiser's own claim. |
| B6 | **not used**; it limits the text | https://renoballoon.com/ada-accessibility/ (200) | "Due to uneven terrain and the lack of paved pathways, the field/pasture is not wheelchair accessible." "The designated viewing area is situated on the west side of the park along Balloon Boulevard." | No line calls the park spot accessible or the launch field. The marker is a mapped lawn; the launch field's exact place is not on any page read, so the game does not claim it. |
| P1 | the park's name, that it is public and has lawns | Washoe County park page (above) | "Rancho San Rafael Regional Park 1595 North Sierra St., Reno, NV 89503"; "At 580 acres, Rancho San Rafael Regional Park is Washoe County's largest and most dynamic park."; "The diverse landscape includes everything from manicured lawn to native pasture grasses, and wetland habitat to dusty sagebrush." "We invite you to come explore!" | confirmed |
| P2 | the park in the game | `public/data/world.json` (OpenStreetMap) | area `w250905407` "Rancho San Rafael Regional Park" (kind lawn), lawn `w1383083590` inside it, place point (-1099.94, -451.39) | the map, not a fact shown to players |
| P3 | **park hours: why dawn is a race morning** | https://www.washoecounty.gov/parks/parks/park_hours.php (200) | "Per Washoe County Code Chapter 95.060: 1. Unless otherwise posted, parks and trailheads are open from sunrise to sunset. 2. Anyone in a park outside of normal operating hours without a special use permit (building reservation, field use permit, or other) is trespassing." "Fall: 8:00 a.m. - 7:00 p.m. (Day after Labor Day to Fall time change)" for parks with posted hours; "*Rancho San Rafael Regional Park and Hidden Valley Regional Park extend hours as the days grow longer during the winter season." The Rancho San Rafael page itself gives no hours. | confirmed. **Consequence:** the dawn window starts before sunrise. On an ordinary day that may be outside the park's hours, which the design forbids suggesting (section 10, "no trespass"). The text therefore ties the dawn visit to race mornings, when the gates open at 3:30 a.m. (B3), and never invites a dawn visit on another day. |

`balloonFact` = "The Great Reno Balloon Race is held at Rancho San Rafael Regional Park each September. On race mornings the gates open before dawn, and the Dawn Patrol balloons rise into the dark sky."
Clause by clause: "held at Rancho San Rafael Regional Park" B1; "each September" B2; "gates open before dawn" B3;
"Dawn Patrol balloons rise into the dark sky" B4 ("qualified to fly in the dark rise into the predawn sky"). It names no
year, so it stays true each September.

## The Knowledge Center (K)

| row | used for | page that answered (HTTP) | passage (quoted) | verdict |
|---|---|---|---|---|
| K1 | `ch2.t2`, `ch2.say.kc`, "the library" in `ch2.body` | https://www.unr.edu/building-directory/mathewson-igt-knowledge-center (200; redirect from the design's https://www.unr.edu/around-campus/mathewson-igt-knowledge-center) | "Mathewson-IGT Knowledge Center Building Code: MIKC Building Number: 085"; "Completed in 2008, the Mathewson-IGT Knowledge Center is one of the most technologically advanced libraries in the country."; "The $75.3 million, 295,000-square-foot, five-story building represents the University's most ambitious capital project." | confirmed (S18 and more). `ch2.say.kc` = "The Knowledge Center was completed in 2008. It has five stories." |
| K2 | map check | the same page's map pin: latitude "39.5433916198639", longitude "-119.815739840269" | converted with the game's projection (`src/world/geo.js`, origin from `world.json`): (23.4, -43.1), **inside** `Mathewson-IGT Knowledge Center` `w354410128` | one building; the marker is that footprint's box centre (57.1, -64.9) |

## The college buildings (C), re-read

The September college stop is August's college footprint, and the text shows the university's name for it
(`august.json`). Each page was fetched again, and each directory pin was tested again against the footprint.

| row | chip | page that answered (HTTP) | passage (quoted) | directory pin → `world.json` |
|---|---|---|---|---|
| C1 | Agriculture, Biotechnology and Natural Resources | https://www.unr.edu/cabnr/contact-info (200) | "Building: Max C. Fleischmann Agriculture Building" / "Office: 201" | https://www.unr.edu/building-directory/max-c-fleischmann-college-of-agriculture-building (39.53769455521393, -119.81207996606827) → inside `Fleischmann Agriculture` `w354410065` |
| C2 | Business | https://www.unr.edu/business/faculty-and-staff (200; redirect from /business/people) | "The College of Business 1664 N. Virginia Street, Reno, NV 89557 John Tulloch Business Building, Mail stop: 0024"; the page lists a "Dean's Office" | https://www.unr.edu/building-directory/john-tulloch-business-building (39.535861, -119.815111) → inside `w1424521873` |
| C3 | Education and Human Development | https://www.unr.edu/education/about/faculty-and-staff/deans-office-and-advising (200; redirect) | "College of Education & Human Development 1664 N. Virginia Street, Reno, NV 89557 William J. Raggio, Mail stop: 0278" | https://www.unr.edu/building-directory/william-j-raggio (39.5420223482299, -119.815093427896) → inside `w354410238` |
| C4 | Engineering | https://www.unr.edu/engineering/about/deans-office (200; redirect from /engineering/about/contact) | "College of Engineering … William Pennington Engineering Building, Suite 441 \| Mail stop: 0256" | https://www.unr.edu/building-directory/william-n-pennington-engineering-building (200) has no coordinates, as in August; the map name matches the college page word for word |
| C5 | Liberal Arts | https://www.unr.edu/liberal-arts/about/deans-office-staff (200) | "College of Liberal Arts 1664 N. Virginia Street, Reno, NV 89557 Ansari Building, Mail stop: 0086" | https://www.unr.edu/building-directory/ansari-building (39.5400539, -119.8147023) → inside `Ansari Business Building` `w354410021` (August's M1) |
| C6 | Science | https://www.unr.edu/science/people (200; redirect from /science/contact-us) | "College of Science 1664 N. Virginia Street, Reno, NV 89557 Davidson Math and Science Center, Mail stop: 0424" | https://www.unr.edu/building-directory/davidson-math-and-science-center (39.539005, -119.812382) → inside `w354410048` |
| C7 | Nursing | https://www.unr.edu/nursing/about (200) | "Orvis School of Nursing 1664 N. Virginia Street, Reno, NV 89557 William N. Pennington Health Sciences Building" | https://www.unr.edu/building-directory/william-n-pennington-health-sciences-building (39.54915853549352, -119.81369733810425) → inside `William N. Pennington Heath Sciences Education` `w354410239` (August's M2) |
| C8 | Not sure yet (`ch2.t1.unsure`, `ch2.say.advising`) | https://www.unr.edu/exploratory-professional (200) and https://www.unr.edu/nevada-today/news/2016/student-achievement-center-opening (200, March 23, 2016) | today: "Exploratory & Pre-Professional Advising Center 1664 N. Virginia Street, Reno, NV 89557 Pennington Student Achievement Center". 2016: "Services relocated to the William N. Pennington Student Achievement Center include the Writing Center, Math Center, Tutoring Center, Career Studio, Advising Center, …" | https://www.unr.edu/building-directory/william-n-pennington-student-achievement-center (39.539490572424, -119.815248996019) → (52.1, 391.3): 26.3 m outside `w404106339` (as August found). The nearest structure is an unnamed `roof` footprint `w1430715275` (22.2 m), and the Achievement Center is the nearest named building (a pin at an entrance canopy). |
| S2 | the chips' college names | https://www.unr.edu/about/colleges-schools (200; redirect from /academics/colleges-schools) | "College of Agriculture, Biotechnology and Natural Resources", "College of Business", "College of Education and Human Development", "College of Engineering", "College of Liberal Arts", "College of Science", … | unchanged |
| S11 | School is in session (chapter context) | https://www.unr.edu/admissions/records/academic-calendar (200) | "First day of classes \| Monday, 8/24/26"; "Labor Day (campus closed; no classes) \| Monday, 9/7/26" | confirmed: race week (B2) comes after the first day of classes |

`ch2.body` = "Class starts when the bell rings. Arrive on foot before then or retry from your hall. Then visit the library and catch the Dawn Patrol at the park."
"Classes have started": S11. "the library": K1. "balloon race week": B2. "race mornings start in the dark": B3.

`ch2.say.advising` = "The Advising Center is still in here, for when you choose." "Still in here" rests on today's page
(C8). The office's full name is now "Exploratory & Pre-Professional Advising Center", as August noted.

## The park spot (geometry, not a fact)

Chosen by a clearance search over `world.json`, then fixed in `septemberData.ticks[2]`:

- **Marker (-1088, -522)**. Presence circle radius 30 m; `outside` beyond 45 m.
- It is on lawn `w1383083590` inside park `w250905407`. The whole circle is inside both (checked every 2 m).
- Nearest building, water, parking lot, pitch, playground, construction area, the off-leash dog park `w483144756`,
  non-foot road, park edge or lawn edge: **26.2 m from the circle's rim** (about 56 m from the marker). Not near the
  Chinese Pagoda Picnic Pavilion, the Wilbur D. May Museum or Herman's Pond (each more than 60 m away).
- The player's west clamp is `bounds.minX + 3 = -1147` (`src/player/controller.js`). The circle's west rim is 29 m
  inside it; the marker is 59 m inside it.
- Ground: steepest slope inside the circle **4.3 %** (`terrain.bin`, 3 m samples).
- **On foot from every hall**: hall doors come from August's collision-aware path (`createChapter`), with footprints
  standing in for the game's poly colliders. Every door is at least 0.99 m from a wall (Sierra; the others 1.50 m).
  A 1 m grid marks a cell free only when its whole square is farther than the capsule radius (0.34 m) from every
  footprint, from water (the same even-odd fill as `Engine.buildWaterMask`), and from motorway and rail corridors.
  One flood from the park marker reaches all eight doors (each joined by a 0.2 m local flood), all seven college
  buildings, the Achievement Center and the Knowledge Center. Not modelled: landmark props such as the lake deck.
  Trees have no colliders.
- **Dawn window** (a game rule): sun in the east, from 6° below to 4° above the horizon. With the game's sun on the
  race days that is 6:08–6:12 a.m. to 7:00–7:04 a.m. Reno time (2026-09-10: 6:09 to 7:01). It is inside the race
  mornings: gates at 3:30 a.m., Balloon Boulevard until 11:00 a.m. (B3).

## Not re-read here

August's rows that September does not use: S1 halls (the door is August's), S5, S7, S10, S15.
