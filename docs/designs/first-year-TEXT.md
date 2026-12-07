# A first year at Nevada: every line a player reads in cut one

For Can to approve, line by line. Nothing in cut one shows text that is not on this page. `{hall}`, `{building}`,
`{m}` and `{n}` are filled in by the game. **[fiction]** marks invented details; everything else is in
`first-year-SOURCES.md` (S-number given). English only, as the app is.

Style: short, second person, plain words. No exclamation marks. No "epic", no "legendary".

## Start screen (on the calm start screen of `feat/calm-ui`)

| id | text |
|---|---|
| door.year | Start your year |
| door.year.continue | Continue: {month} |
| door.walk | Just walk around |
| door.year.sub | August to May, one month at a time. |
| door.walk.sub | The whole campus, no plan. |
| disclaimer | Independent fan project. Not affiliated with or endorsed by the University of Nevada, Reno. *(unchanged from today)* |

## Who are you?

| id | text |
|---|---|
| who.title | Who are you? |
| who.hall | Where do you live? |
| who.hall.note | First-year halls, from the university's housing page. (S1) |
| who.hall.chips | Argenta · Great Basin · Juniper · Manzanita · Nevada LLC · Nye · Peavine · Sierra |
| who.college | What did you come to study? |
| who.college.chips | Agriculture, Biotechnology and Natural Resources · Business · Education and Human Development · Engineering · Liberal Arts · Science · Nursing · Not sure yet (S2) |
| who.look | How do you look? *(the picker below is today's, unchanged)* |
| who.go | Move in |
| who.back | Back |
| who.later | To change these later, start the year over. |

## The chapter title card (August)

| id | text |
|---|---|
| ch1.kicker | August · 1 of 10 |
| ch1.title | Move-in |
| ch1.body | Your boxes are in {hall}. NevadaFIT starts in the morning, and classes start a week after it. Learn the way first. |

"NevadaFIT starts in the morning" is a simplification: NevadaFIT is the required week before fall classes (S10). The
real 2027 move-in is Aug 12 to 14 and NevadaFIT Aug 14 to 19 (S10); the card names no date. "Your boxes" is **[fiction]**.

## Chapter one's checklist

| id | text | done when |
|---|---|---|
| ch1.t1 | Find the Quad and the John Mackay statue | arrive at the statue on foot |
| ch1.t2 | Find {building} | arrive at the college's building |
| ch1.t2.unsure | Find the Advising Center in the Pennington Student Achievement Center | for "Not sure yet" (S4) |
| ch1.t3 | Eat at Pack Place, inside Argenta Hall | arrive at Argenta Hall (S5) |
| ch1.t4 | Watch the sun go down at Manzanita Lake | at the lake while the game's sky shows sunset |
| ch1.t4.wait | Sunset is in {m} min. | when the sky is far from sunset |
| ch1.t4.skip | Skip to sunset | a button beside the line; moves only this player's clock |

## What the game says along the way

One line each, shown once, at the moment it is true. Each fades after 4 seconds.

| id | when | text |
|---|---|---|
| ch1.say.statue | at the statue | John Mackay's statue was unveiled here in 1908, the day the mining school beside it was dedicated. (S15) |
| ch1.say.building | at the college's building | Your college's offices are here. Remember the way back. (S3; "remember the way" is **[fiction]**) |
| ch1.say.advising | at the Advising Center, for "Not sure yet" | The Advising Center is in here, for when you start choosing. (S4) |
| ch1.say.pack | at Argenta Hall | Pack Place is all-you-care-to-eat. You take a tray. (S5; the tray is **[fiction]**) |
| ch1.say.lake | at the lake at sunset | The lake was an irrigation ditch until it was dammed in 1911. (S7) |
| ch1.done | all four ticked | That's August. |

## The chip and the year page

| id | text |
|---|---|
| chip | {mon} · {place} · {n} m |
| chip.done | {month} · done |
| chip.open | Tap for the list |
| year.title | Your year |
| year.row.done | {month}: {title}, done on {date} |
| year.row.now | {month}: {title}, now |
| year.row.soon | {month}: opens soon |
| year.reset | Start over |
| year.reset.ask | Start the year again from August? Your look and the things in your bag stay. |
| year.reset.yes | Start over |
| year.reset.no | Keep going |
| year.saved | Saved on this device only. |

## After August, in cut one

| id | text |
|---|---|
| next.soon | September opens soon. Until then, the campus is yours. |
| next.walk | Keep walking |

## Off and missing

| id | when | text |
|---|---|---|
| off.storage | the browser keeps nothing (private window) | This browser won't keep your year after you close it. |
| off.edge | the next place is off screen | *(an arrow, no text)* |

That is all of it.
