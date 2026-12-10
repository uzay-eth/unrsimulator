# First class: a new student can find and finish a class in the first session

Owner: Can Uzay, 2026-12-09. Source: `first-10-min-REPORT.md` section 6, row 5. Base: release 88 (`5c7afa11`).
Lane FIRSTCLASS, branch `feat/first-class`. Drift from this text is listed in `first-class-DRIFT.md`.

## The switch

Server switch `FIRST_CLASS=1`, default off. It takes effect only when YEAR and ECON's books rule are both on
(otherwise one startup notice and it stays off). While it is on the server sends
`year_cfg.firstClass = { courseId: 'geology-1', deptId: 'geology', books: 3 }`; the client follows that field and
nothing else (no `VITE_` line). Constants and pure rules live in `shared/first-class.js`.

Not behind the switch (a plain copy fix): every text that names the Academic Advisor's location now takes it from
`advisorWhere()`, so it says one thing everywhere. In the public build that is "the Advising stall on the Quad", which
is where she stands and where declaring works.

With `FIRST_CLASS` off everything else is as today: same Menu, same quest line, same screens, same pass rule.

## The rule change (economy)

One course, GEOL 101 (`geology-1`, no prerequisite; from the NevadaFIT statue it is 57 m to the building's door and
64 m to its map point), is passed at
**3 Skill Books read** instead of 20 while the switch is on. Every other course stays at 20. A course is passed once
per player, so the lower number is used once per player. 3 is what one counted lesson hands out (`LESSON_BOOKS`), so
the guided class itself gives the player everything needed and **no new item, Wolf Bucks or XP grant is added
anywhere**. Passing it pays what passing any course pays today: +3 credits, +60 XP, 100 Wolf Bucks and one clothing
box, once.

- Server: YEAR's completion check asks ECON for the number (`booksToPass(courseId)`), default 20. ECON's attach-time
  catch-up (`completeDue`) uses the same number, so a student who already has 3 or more GEOL 101 books read passes it
  when the switch is first turned on. Nothing else in ECON changes: caps, chest weights, merge and the ledger keep 20
  as the nominal top of a course's bar.
- The course reward's own test for "a new completion reached by books inside a merge" uses the same number, so a
  GEOL 101 pass that a merge completes (guest 2 + account 2) is paid like any other pass, once.
- Switched off again: a passed course stays passed; a student at 2 of 3 is back at 2 of 20.
- Once per player: completions and course rewards are unique per holder and per course. A guest save cannot study
  while the student gate is on (the live setting), so the lower number cannot be farmed through guest saves there;
  with the gate off a guest's pass merges into the account as one pass of the same course, as at 20 today.
- Not changed: economy schema id, prices, daily caps, the repeatable Wolf Bucks sources, lesson limits, the level 5
  major gate.

Numbers to state in review, measured with `server/golem/supply-gate.test.js` (200 seeds a row) with the switch off and
on: repeatable WB per day (now 170), diligent four-course median and p90 (now 6 and 7 days). Stop rule: if the
four-course median falls below 5 days, no tuning; the numbers go to the release owner instead.

Measured (200 seeds, with and without `CREDITS_120=1`, same result): repeatable WB per day 170 off and on; diligent
four-course 6 / 7 days off and on; diligent first course 4 / 5 days off, 1 / 2 on; light four-course 10 / 11 off,
9 / 11 on. The switch moves the first course only.

## What the player sees (phone 390x844 and desktop 1440x900, same steps)

1. **Menu.** A new top tile **Classes** next to Character, Bag, Quests and Map. It opens the course list ("UNR
   Departments & Courses").
2. **Course list, top.** For a student under level 5 the gold button reads **Go to my first class** (after GEOL 101 is
   passed: **Go to my next class**). It closes the list and points the tracker, the ground path and the map pin at the
   Laxalt Mineral Engineering door. From level 5 the Advisor button is there as today. The chip that said `0 / 120 cr`
   reads **Next +3 cr: GEOL 101 0/3 books** (course code, books read, books needed for the nearest open course);
   the total stays visible in the same card as `1 / 120 credits`. The intro sentence says "GEOL 101, your first
   class: 3 books. Every other course: 20 books."
3. **Quest.** Right after NevadaFIT the next quest offered is **Attend your first class**. It comes before the August
   stops and the Morrill Hall errand. The tracker shows one line at each step:
   - *Walk to Laxalt Mineral Engineering* with the distance; path and pin lead to the door.
   - On a broom near the building: *Land to check in*. Flying over or past it does nothing.
   - On foot at the door: *Start the GEOL 101 lesson* (the building's own lesson button is on screen).
   - Lesson finished (+3 GEOL 101 Skill Books, as today): *Read your 3 GEOL 101 Skill Books (Bag)* with `1/3`, `2/3`.
   - Third book read: GEOL 101 passed, +3 credits. The quest is done and the next quest is offered as usual.
   The quest pays nothing of its own. It is finished when the server says GEOL 101 is passed, so it cannot be completed
   by standing somewhere, and a returning player who already passed GEOL 101 never sees it.
4. **Character page.** The credits line keeps the standing total and adds the same "Next +3 cr" line. GEOL 101's bar
   in the Bag and on the Character page reads `x/3`.

The server already refuses a lesson start unless the player is on the ground, not flying, has walked 8 m since a
teleport and is within 18 m of the building; that check is unchanged and is what makes flying over not count.

**A visitor** (no account) sees the Classes tile and the course list. "Go to my first class" leads a visitor to the
building too; there the existing note says to sign up for classes. A visitor is offered no quest, as today. If the
PLAYFIRST lane lets visitors hold quests, this quest follows the same gate: it appears for whoever the server lets
start a lesson.

**Existing players.** Passed GEOL 101: nothing new. Not passed: the quest is the current quest unless a September or
October chapter run is in progress; it steps aside for those and for nothing else. A player with a declared major
gets the quest only when GEOL 101 is on the degree plan (books are read only for plan courses), so it can never hold
a quest line it cannot finish. Books sitting in Pending (a full Bag) show as "Claim your Skill Books in the Bag".

## Files

New: `shared/first-class.js`, `src/firstclass/*`, `server/firstclass/*` (tests), this spec and its drift file.
Seam (one commit, smallest additions): `src/mmo/index.js` (quest line, Menu tile, one advisor sentence),
`src/year/academics/{client,index,declare-ui,character-slot}.js`, `src/econ/books.js`, `server/year/{index,store}.js`,
`server/econ/{index,store}.js`, `server/golem/supply-gate.test.js` (passes the switch into the gate), `package.json`
(test glob), `shared/advisor.js`. The quest tracker and chain-advance code are the QUICKWINS lane's and are not edited.

## Acceptance (cold, fresh account, ordinary play, no admin grants, no clock jumps)

1. Menu -> Classes exists and opens the course list (phone and desktop).
2. After NevadaFIT the first-class quest is offered and the tracker leads to the Laxalt door.
3. Flying a broom over the building: no lesson, quest unchanged. Walking in and taking the lesson: 3 books.
4. Reading the 3 books gives +3 credits in the first session; the time from page open is reported.
5. A second course still needs 20 (the chip then reads `.../20 books`).
6. Advisor location: the same place on the Character page, the course list and the quest-line end text.
7. `FIRST_CLASS` off: no Classes tile, no quest, the Advisor button and `0 / 120 cr` as today, GEOL 101 needs 20.
8. Supply gate and all invariants clean with the switch on; numbers stated next to today's.
9. Server tests: switch turned off after progress (a pass stays, 2 of 3 is 2 of 20 again); attach-time catch-up runs
   once; a guest-to-account merge gives one pass and one reward; the dormant book gate keeps the switch off.
10. The time in row 4 is the playthrough script's own clock: milliseconds from the first page request to the frame
    in which the credits read 4 (1 from NevadaFIT + 3), on each profile.
