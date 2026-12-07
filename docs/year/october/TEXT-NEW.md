# October · preview text (preview only, not approved)

**Status: preview only, not approved.** Can has not reviewed or approved these strings yet. `src/year/october/chapter.test.mjs`
keeps `previewText` in `src/year/october/chapter.js` word for word equal to the `ch3.*` table below.

Every line that states a fact has its source row in `docs/year/october/FACTS.md` (column "facts"). Lines marked "none"
state no external fact. Style matches `docs/designs/first-year-TEXT.md`: short, second person, plain words, no
exclamation marks, no hype words, no university marks, no living people named.

## Chapter preview strings (`previewText` in `src/year/october/chapter.js`)

| id | text | facts | where |
|---|---|---|---|
| `ch3.kicker` | October · 3 of 10 | none | title card, checklist header |
| `ch3.brush.keys` | You can also paint with the arrow keys. | none | brush instructions |
| `ch3.title` | The N | none (the design's title) | title card, checklist header, year page |
| `ch3.body` | Homecoming brings campus together in October. Stop by Church Fine Arts, follow the path to the N trailhead, and climb up to put fresh white paint on the hillside N. | H1, H2, C1, N1, N2 | title card |
| `ch3.t1` | Find Church Fine Arts | C1, C2 | checklist, chip |
| `ch3.t2` | Reach the N trailhead | N1, T1 | checklist, chip |
| `ch3.t3` | Paint the N with whoever is on the hill | N1, N2 | checklist, chip |
| `ch3.say.cfa` | Church Fine Arts opened in 1962 and houses music, art, dance and theatre. UNR chose this building for the finish of its 2026 Homecoming parade. | C1, H2 | on reaching Church Fine Arts |
| `ch3.say.trail` | The white block N overlooks campus from Peavine Peak. Step into the trailhead to climb up and paint. | N1, N2 | on reaching the N trailhead |
| `ch3.say.n` | Students built the hillside N on Peavine Peak in 1913 by placing and whitewashing thousands of rocks, and first-year students were required to take part. Students still refresh it. | N1, N2 | on completing the paint (this is `nFact`, completion card) |
| `ch3.done` | That's October. | none | completion card heading |

## Church Fine Arts caption for Can’s choice

| Option | Caption | Sources |
|---|---|---|
| Current preview | Church Fine Arts opened in 1962 and houses music, art, dance and theatre. UNR chose this building for the finish of its 2026 Homecoming parade. | C1 and H2 in [FACTS.md](FACTS.md) |
| Undated alternative (docs only, pending approval) | Music, art, dance and theatre share this building. Nightingale Concert Hall is here too. | C1 in [FACTS.md](FACTS.md) |

## Optional ride · preview only, not approved

| Key | New visible text | Where |
|---|---|---|
| `oct.ride` | Ride to the foothills | Optional action after the Church Fine Arts caption |

## Interface strings · preview only, not approved

- `ch3.view` — View the hillside N
- `ch3.local` — Group painting is off. You can still visit the N.
- `oct.start` — Start October
- `oct.mon` — Oct
- `ch3.chip.cfa` — Church Fine Arts
- `ch3.chip.trail` — N trailhead
- `ch3.chip.n` — The N
- `ch3.chip.foot` — Paint on foot.
- `ch3.paint` — Paint the N
- `next.nov.soon` — November opens soon.

The opening screen also fills the existing templates with “Continue: October” and “October · done”. The checklist fallbacks are “Walk to Church Fine Arts”, “Walk to the N trailhead” and “Paint the N”.

## Existing Paint the N interaction strings reused verbatim

October reuses the existing `src/paintn/game.js` and `src/paintn/index.js` painting interaction (climb bar, 2D brush canvas,
intro card, and result card):

- Climb bar: `Climbing to the N…`, `Skip`
- Painting canvas & cards: `Paint the N`, `Today’s N, shared with everyone on campus`, `Practice round: this coat will not be counted`, `Offline: this N is only on your device`, `Bucket`, `Done`, `Start painting`, `Not now`, `Back to campus`, `Too fast: the coat goes thin`, `Off the letter: that paint is wasted`, `The bucket is empty`, `Time is up`, `Brush down`

## Rules for this text (from `docs/year/october/FACTS.md`)

- No single season is claimed for repainting the N: UNR's 2013 article says fall while UNR's current pages say ASUN recruits students each summer (`FACTS.md` N1, N2). The text states only that students still refresh it.
- The Homecoming parade finish at Church Fine Arts is explicitly scoped to 2026 (`FACTS.md` H2).
- No line suggests hiking Peavine Peak at night (`docs/designs/first-year.md` section 10).
- No living real person is named, no player count is invented or shown for simulated hikers, and no university logos, seals, or Wolf Pack artwork appear in the chapter or its procedural 3D payoff.
- Procedural hillside rock texture, trailhead props, October flora, and fellow hiker silhouettes are illustrative.
