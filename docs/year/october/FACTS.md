# October: facts, read on the day

Chapter three ("The N", `docs/designs/first-year.md` section 3, chapter 3) re-read on **2026-12-03, about 20:04 UTC**.
Every source below was fetched directly with `curl -sL` (desktop browser user agent). The raw HTML was saved, text was
extracted locally with a small HTML-to-text script, and every quoted passage below was verified verbatim against the
downloaded page. Excerpts are kept concise (at most 25 quoted words per source). HTTP status is the final status after
redirects.

**Status:** preview only, not approved. Every factual sentence in `docs/year/october/TEXT-NEW.md`, `previewText`, and
`nFact` is cited below. Conflicts and unsupported claims found during re-reading are noted and omitted from player text.

## The hillside N (N) and trailhead (T)

| row | used for | page that answered (HTTP) | concise passage (quoted, <= 25 words per source) | verdict |
|---|---|---|---|---|
| N1 | 1913 origin, whitewashed rocks, Peavine Peak overlooking campus, first-year participation (`ch3.say.n`, `ch3.say.trail`, `ch3.body`) | https://library.unr.edu/library150/exhibits/paint-the-n (200) | "In 1913, students placed and whitewashed thousands of rocks ... overlooking the campus on Peavine Peak." / "first-year students were required to participate." | confirmed (same wording also appears on `unr.edu/celebrate150/traditions`) |
| N1b | ongoing refreshes (`ch3.say.n`) | https://www.unr.edu/celebrate150/traditions (200) | "Now ASUN recruits students each summer who refresh the site" | confirmed |
| N2 | white block N, fresh coat of white paint on Peavine Peak (`ch3.say.trail`, `ch3.body`, `ch3.say.n`) | https://www.unr.edu/nevada-today/news/2013/university-anniversaries (200) | "hike up Peavine Peak ... to add a fresh coat of white paint to the 150-foot high, 140-foot wide block \"N.\"" | confirmed for block N and fresh white paint. **Season conflict handled:** this 2013 article mentions fall whereas N1b says summer; following `first-year-SOURCES.md` S23b, player text says "Students still refresh it." with no season. **Calendar note (omitted):** the article gives a Sunday date for March 13, 1913 (a Thursday); no month/day is claimed. |
| N3 | **not used**; named individuals omitted | `library150/exhibits/paint-the-n` and `2013/university-anniversaries` (above) | *(paraphrase: pages name diorama creators and two 1913 students)* | Per `docs/designs/first-year.md` section 10, no living real people are named and builder names are omitted from short player lines. |
| T1 | authentic N outside walkable world box, and trailhead launch spot | `public/data/world.json` (OpenStreetMap) and `server/paintn/rules.js` | Map data (not external prose): `world.meta.backdrop` node `n6263140784` ("The N") at `(-2262.64, -1813.78)`, 1,168.7 m WNW of `TRAILHEAD = (-1138, -1496)`; world clamp ends at `minX + 3 = -1147, minZ + 3 = -1597`. | Walkable trailhead by Moraine Way has direct unobstructed sightline (bearing 164.2 deg, elevation +4.37 deg) to Peavine Peak. Per design section 10, no line suggests hiking at night. |

`nFact` (`ch3.say.n`) = "Students built the hillside N on Peavine Peak in 1913 by placing and whitewashing thousands of rocks, and first-year students were required to take part. Students still refresh it."
Clause by clause: 1913, Peavine Peak, placing and whitewashing thousands of rocks, first-year students required (N1); ongoing refreshes without naming a season (N1b, N2).

## Church Fine Arts (C) and Homecoming (H)

| row | used for | page that answered (HTTP) | concise passage (quoted, <= 25 words per source) | verdict |
|---|---|---|---|---|
| C1 | Church Fine Arts name, 1962 opening, arts departments (`ch3.t1`, `ch3.say.cfa`, `ch3.body`) | https://www.unr.edu/building-directory/church-fine-arts (200) | "The Church Fine Arts building, opened in 1962, houses the departments of music, art, dance and theatre." / "and Nightingale Concert Hall." | The same directory entry identifies the concert hall for Can’s undated alternative. Confirmed (Building Code CFA, Number 078). Follows UNR's official 1962 opening year rather than the 1960 code comment in `src/landmarks/church-fine-arts.js`. |
| C2 | map check for Church Fine Arts | map pin on `building-directory/church-fine-arts`: lat `39.5412425545764`, lon `-119.8168797791` | Projected via `src/world/geo.js` (`world.json` origin): `(-82.02, 192.38)`, inside `Church Fine Arts` footprint `r5295041` (1.73 m inside its west edge; bbox `x: -89.09..-18.75`, `z: 125.31..247.69`, centre `(-53.92, 186.50)`). | confirmed: exact building match to `r5295041` |
| H1 | Homecoming tradition and October timing (`ch3.body`) | https://www.unr.edu/celebrate150/traditions (200) and https://www.unr.edu/homecoming (200) | Traditions: "Homecoming, which dates back to the early years of the University". Homecoming page: "Homecoming 2026" / "Oct 18 ASUN Homecoming Parade" / "Saturday, October 24". | confirmed (total quoted words on `celebrate150/traditions` across N1b + H1: 21 words) |
| H2 | 2026 Homecoming parade finishing at Church Fine Arts (`ch3.say.cfa`, `ch3.body`) | https://www.unr.edu/nevada-today/news/2026/homecoming (200) | "The ASUN Homecoming Parade on Sunday, Oct. 18 ... will make its way through campus ... and finish at the Church Fine Arts building." | confirmed. Player text scopes the parade finish explicitly to 2026 ("UNR chose this building for the finish of its 2026 Homecoming parade."). No living person quoted in the article is named. |

## Preview lines verified against this table

- `ch3.body` = "Homecoming brings campus together in October. Stop by Church Fine Arts, follow the path to the N trailhead, and climb up to put fresh white paint on the hillside N." (H1, H2, C1, N1, N2)
- `ch3.say.cfa` = "Church Fine Arts opened in 1962 and houses music, art, dance and theatre. UNR chose this building for the finish of its 2026 Homecoming parade." (C1, H2)
- `ch3.say.trail` = "The white block N overlooks campus from Peavine Peak. Step into the trailhead to climb up and paint." (N1, N2)
- `ch3.say.n` = "Students built the hillside N on Peavine Peak in 1913 by placing and whitewashing thousands of rocks, and first-year students were required to take part. Students still refresh it." (N1, N1b, N2)

## Geometry and procedural payoff notes (not player facts)

- **Stop 1 (`cfa`)**: `Church Fine Arts` (`r5295041`), footprint bbox grown by 8 m. All 8 residence hall doors sit at least 80 m outside the grown box.
- **Stop 2 (`trailhead`)**: `TRAILHEAD = { x: -1138, z: -1496 }` (`server/paintn/rules.js`), circle inside 10 m, outside 22 m. Reachable on foot on the 1 m capsule-clearance grid from every residence hall door and from Church Fine Arts.
- **Stop 3 (`n`)**: launch zone at `TRAILHEAD = { x: -1138, z: -1496 }` (inside 18 m, outside 30 m, well within the server's 90 m `TRAILHEAD_R`), with the authentic hillside N at `(-2262.64, -1813.78)` on Peavine Peak reached via the trailhead climb and 12-patch brush painting interaction (`src/paintn/game.js`, `server/paintn/rules.js`).
- **Procedural 3D payoff (`src/year/october/payoff.js`)**: original procedural whitewashed-rock hillside N on Peavine Peak (12-patch shader synced with live/offline paint freshness), trailhead block-N signpost (no university logos or seals), whitewashed-rock cairn, painting station with limewash buckets and brushes, October rabbitbrush/sagebrush and boulders, and unnamed stylized fellow hillside painters. Trailhead props sit off Moraine Way asphalt and clear of building footprints and the player's standing spot. Visual details are illustrative.
