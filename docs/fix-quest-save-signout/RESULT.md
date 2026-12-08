# fix/quest-save-signout: a shared browser keeps nobody else's quest line

Base: `origin/main` = live release 70 = `cc7d1079d4f8b235647f1c94fa2e8f9a77a83e1f` (release 69's ECON v1, STATS, 120
credits and LIGHT, then ECON polish). No switch changes: this is live behaviour, fixed in the player build and the
server as they ship. Rounds 1-9 were reviewed on release 64 (`7225888c`); see "Rebased onto release 69, then 70" below.

## Rebased onto release 69, then 70

- **The history.** The 24 commits of rounds 1-9 (tip `48eb1c9a`, approved in round 9) are one commit here, `46f01553`
  on `cc7d1079`. The commit after it changes only QA results and this file.
  - It was first rebased onto release 69 (`125a3c86`, two conflicts, below), then onto release 70 with no conflict.
    Release 70's only file in common with this PR is `src/mmo/index.js`: its Esc menu ECON entries, apart from this
    PR's lines.
  - The old tip is kept on branch `fix/quest-save-signout-r64-tip` (`48eb1c9a`).
  - The same tree squashed onto release 64 is on `fix/quest-save-signout-r64-squash` (`58b0dfb5`).
  - `git range-diff 7225888c..58b0dfb5 cc7d1079..46f01553` shows only the changes the rebase made.
- **Two conflicts** (with release 69):
  - `src/main.js`: main added the awaited fly module and a second replaced-session check after the first one.
    `watchOwner` stays right after the first `if (sessionReplaced) … return;`, and main's lines follow it unchanged.
  - `server/year/index.js`: main has its own `footCheckSt(st, place, r)`, shared with ECON study tasks.
    - This PR's place claims use it. A claim it refuses (far, teleported, flying) is kept as a walk deed, as before
      (`must_walk_to_quest`, pending), and paid once the player walks there.
    - A claim on foot at the place runs main's code unchanged: ECON's one-transaction grant
      (`grantDeed(…, {completeCourses: true})`) and the STATS `quest_deed` event.
- **ECON and STATS on this PR's late paths.** The deeds this PR pays later go through `grantLateQuest`, by the same
  rule as main's grant: a walk deed paid by `payWalkedQuests`, and a held quest paid on declaring by `payHeldQuests`.
  - The grant is one transaction when ECON is installed and the quest is not a collect.
  - A grant that ECON rolls back records nothing and stays kept. It is paid on the next walk or declare.
  - Each deed granted emits one `quest_deed`.
  - Course completions come from the grant when ECON is installed, and from `checkCourseCompletions` otherwise.
- **Tests:**
  - New in `server/year/year.test.js`: "with ECON installed, a walk deed and a held quest are paid through the
    one-transaction grant; one rolled back stays kept, and is paid next time".
  - Release 69's `server/year/econ-hooks.test.js` "footCheck agrees with onYearQuest" keeps its `footCheck` checks.
    Its `onYearQuest` steps now expect this PR's rule: a far, teleported or flying claim is kept and not paid; it is
    paid once walked there; on foot at the place it is paid at once.
- **Not changed:** main's credit amounts and catalog (with and without `CREDITS_120`), ECON's study tasks and
  market, release 70's Esc menu entries, and STATS counting (one `quest_deed` per deed, as on main).
- The tests and the Studio QA below were run again on release 70, with the live switches.

## What was wrong (live, with STORY off)

1. **The quest line outlived sign-out (found in #351 review round 31, Codex; gate d).**
   - The quest save (`unr.mmo.quests.v1`), the local experience (`unr.progress.v1`, `unr.progress.parts.v1`) and
     the First Year saves (`unr.year.v1`, `unr.year.september.v1`, `unr.year.october.v1`) are plain browser keys,
     tied to no account.
   - Nothing cleared or checked them at sign-out or at sign-in, and the page never reloaded.
   - So on a shared browser the next person, visitor or student, got the previous student's quests done, collect
     counts and turn-ins, and could finish the previous person's quests. The merge with the server deeds only adds.
2. **A quest finished while a major is due was lost on the account (found during the owner's review; gate b).**
   - Live has the Academic Advisor on (`VITE_ADVISOR=1`), so nothing stops an undeclared Level 5 student from playing on.
   - The server refused every quest claim until a major was declared (`refuseStudy`, `must_declare_major`).
   - The browser still marked the quest done for good, on every path that finishes one: an errand reached, a collect
     filled by a pickup, August's first stop (NevadaFIT). Its deed, its experience and any course fieldwork that needs it
     were never recorded, and it was never claimed again.
   - In the live chain a new student reaches Level 5 at Devon's keck hand-in, and the next quest is "Find the Advising
     Center" at PSAC, where Miriam stands. Reproduced on live main below.
3. **An errand reached by a jump was lost on the account (found in the #351 QA, 2026-12-08; gate b).**
   - The server counts an errand only once the player has gone 8 m on foot from where they last landed
     (`WALK_AFTER_TP_M`). Landing can be a map jump, the land-here jump that puts a mounted player beside the quest's
     spot, or the start of the connection. A claim made sooner is refused (`must_walk_to_quest`).
   - The page finished the errand the moment the player stood at its place, sent the claim once and never again.
   - So a player who jumped onto the place, or loaded the page standing there, had the quest done in the browser and
     missing on the account: its deed, its experience and any course fieldwork. Reproduced on live main below.
4. **A quest finished while the connection was down for a moment was lost on the account (found in #351 review round 32,
   Codex and Neon; gate b).**
   - A network switch, a laptop waking or a server restart drops the socket; the page retries.
   - Meanwhile the page still finished an errand at its place or a collect at its last find. Its claim is dropped while
     offline (`src/year/academics/client.js` `send` needs the year server on), and it was never sent again.
   - So the quest was done in the browser and missing on the account. Reproduced on live main below.
   - The same happened on a page just loaded while the connection could not be made (before any answer from the
     year server), and to August's NevadaFIT and lake steps, which the First Year engine counts on arrival (found in
     review round 3 and #351 review round 33, Codex).
5. **A jump's landing could be skipped on a congested connection (review round 3, Codex; gate b).** The page skipped
   position frames while the socket's buffer was full, the landing after a jump included; a claim sent then found the
   server still waiting for the landing and was refused, not kept.
6. **A walk on a congested connection could finish an errand the server never saw (review round 4, Codex; gate b).**
   With position frames skipped, the page counted the walk and the arrival on its own positions while the server
   still had the player 42 m away; the claim was refused (`must_walk_to_quest`) and not kept, and NevadaFIT was lost.
7. **August's lake could be finished where the server does not count it (review round 4, Codex; gate b).** The First
   Year engine counts the lake within 30 m of its water; the server counted 60 m from the lake's centre. On dry ground
   by the shore, 82 m from the centre, the chapter finished in the page and the server answered `not_at_place`.

## What changed

### `src/onboard/owner.js` (new): whose keys these are

Round 5 replaced the earlier design (keys moved aside at each hand-over) with one where nothing ever moves.

- **A slot per person.** Everyone who plays on this browser gets a slot of their own:
  - `guest`: progress made here without an account. A visitor keeps it across visits.
  - `a:<hash of the account pid>`: one per account. The pid itself is never stored.
  The game still uses the plain key names (`src/mmo`, `src/progress`, `src/year`). The storage's `getItem`, `setItem`
  and `removeItem` send each of the six person keys to the page's slot. Slot `''` is the plain keys themselves; any
  other slot `s` keeps key `i` under `~<i><s>`.
- **The record `unr.owner.v2`** is `{ o, g, m }`: whose the page is (`o`), how many times that changed on this browser
  (`g`), and each person's slot (`m`).
- **A change of hands only writes the record.** Nothing in a slot is moved or removed. So when storage refuses a step
  (full, or read-only), nobody's progress is lost or shown to someone else.
  - The record is always padded to the same length, whatever `o` and `g` are, so switching between people who already
    have a slot needs no extra room and fits in a full storage. Only a person new to this browser makes the map longer.
  - The record is read back after each write. If it cannot be written, the keys stay where they were, and the page
    writes none of them and shows none of them.
- **When the page changes hands:**
  - **Sign-out:** the account signed out (chat menu), was deleted, or the server refused its stored session. Also a
    page that starts with no session over an account's record. The page becomes the guest's again (the guest always
    has a slot).
  - **Sign-in over the guest's page:** an account with a slot here gets its own slot back, and the guest keeps theirs.
    An account with no slot here takes the guest's slot (the guest's progress goes into the account, as the server
    merges the guest's record), and the guest gets a new, empty slot. This adoption does not reload the page.
  - **Sign-in over another account's page:** the account gets its own slot back, or a new, empty one.
  - When its slot changed, the page then starts again, so nothing of the previous person stays in memory.
- **Every write of a person key reads the record first.** A page whose owner or `g` changed writes nothing more, even
  before the storage event reaches it. Other open pages see the record change and stop writing (`watchOtherPages`).
  That includes a page replaced by one session per account that is still running.
- **A save from release 64** (plain keys, no record):
  - With a session, it stays pending until the server answers the sign-in. If the server confirms the account, the save
    is that account's (slot `''`).
  - With no session, or when the server refuses the session, it belongs to no one. It is never read again, and it is
    emptied when storage allows. A visitor's quests come back from their guest record on the server.
  - The records of earlier heads of this fix (never released) are removed.
- **A record write that fails** leaves the page hidden and frozen: it reads and writes no person key. A sign-in whose
  record cannot be written restarts the page, at most once a minute. The restart is noted in sessionStorage, or else in
  the address (`#owner-reload=<ms>`).
  - When the record's own owner signs in again and storage takes writes again, the page starts again and shows their
    slot.
  - An adoption into this page's own slot that cannot be written waits: the page writes nothing until it can.
- **A session token with no room** (full storage) is kept in the tab's sessionStorage (`src/net/link.js`), so the
  sign-in still holds when the page starts again in that tab.
- **A sign-out made on this page** stops its writes at once. It then waits for the server's answer (or 4.5 s) before the
  page starts again, so the sign-out reaches the server.
- **A build without a presence server** touches nothing, because it cannot tell sessions apart.
- **Returning accounts:**
  - On this browser, an account finds its slot as it left it, every First Year step included.
  - On a browser where it has no slot, it gets its quests back from its server deeds (`mergeServerQuestsDone`,
    unchanged): the server wins. The deeds go into the keys only once the server says the page belongs to that account
    (`ownerFitsAccount`).
- **The fault model** is the browser's:
  - A full storage refuses any write that needs more room, and takes removals and same-size writes.
  - Storage that is turned off throws on every call.
  - No browser has storage that reads but refuses both writes and removals. If it happens, a page that starts with a
    session over an account's record writes nothing and shows none of the keys.

### Other changes

- **`src/net/link.js`:**
  - `hasStoredSession(url)` is the same per-origin token check that `createLink` uses.
  - A token that storage has no room for goes into the tab's sessionStorage (round 5).
- **`server/year/index.js`: a quest claimed while a major is due is held, not lost.**
  - The claim is checked exactly as any claim is: the place on foot, or the finds in the bag. Then it is kept as a held
    deed `p:<id>`, which pays nothing and is not in the state.
  - The reply is still `must_declare_major`, now with the quest's id and `held: true`.
  - Declaring a major pays every held quest once, with its XP, credits and course completions. So does a guest's held
    quest that merges into an account that has already declared.
  - A claim that fails its own check is refused as before and not held. An unknown quest still gets
    `must_declare_major` without an id.
  - This covers every path that finishes a quest in the page (errand, pickup, August).
- **`src/mmo/quests.js` `mustDeclareFirst`, `src/mmo/index.js` `checkErrands`:** an errand or collect whose goal is met
  while a major is due waits, and the player is told once: "<quest>: declare your major first, then come back here to
  finish it" (for a collect: "…the quest finishes as soon as you have"). It finishes after the declaration. STORY's
  turn-in path is not touched here; it belongs to #351.
- **`src/mmo/quests.js` `createWalkMeter`, `src/mmo/index.js` `walkHold`: an errand waits for the walk the server
  asks for.**
  - The page measures what the server measures: the farthest point reached on foot (not on a broom, not in the air)
    from where the player last landed. A move of more than 25 m between two checks counts as a jump.
  - The walk starts again on a jump (the engine's `teleport` event, which the map jump and the land-here jump both
    raise), on a server correction, and on a new connection (`welcome`).
  - An errand finishes only after 10 m (the server asks for 8; the margin covers the server seeing fewer positions).
    Until then the player is told once: "<quest>: walk a few steps on foot here to count it."
  - Only with the year server on; a build without it is unchanged.
- **`server/year/index.js`: walk deeds.** A place claim the server cannot pay yet is kept as a walk deed `w:<id>`, with
  no XP, not in the state.
  - It cannot pay yet when the walk after a landing is missing, the player is in the air, or the server does not have
    the player at the place. That last case happens because the server's position can lag behind the page's (frames
    reaching it together, or a landing the claim overtook).
  - The reply is `must_walk_to_quest` with the id and `pending: true`.
  - It is counted once, on the first state where the player has walked 8 m on foot and the server has them within
    25 m of the place's edge. While a major is due it is held instead.
  - A kept claim pays nothing until the server sees the player there, so it cannot skip the place and cannot be paid
    twice. This covers the August NevadaFIT step reached by a jump too.
  - Before round 6, a claim made farther than 25 m out was refused and lost.
- **`src/mmo/quests.js` `serverAway`, `src/mmo/index.js` `awayHold` / `connAway`: a quest waits for the connection.**
  - When it applies: on a page with a presence server and the year client, until this connection has the year server's
    answer (its `year_state`). That covers a connection that is down, and one that is up but has not been answered yet.
  - There is no time limit (round 5). The answer clears when the connection drops.
  - Meanwhile an errand or collect whose goal is met waits, and the player is told once:
    - offline: "<quest>: reconnecting to the campus server. It finishes once you are back online.";
    - online but not yet answered: "<quest>: waiting for the campus server. It finishes in a moment."
  - Once the answer comes, the usual walk and declaration holds apply.
- **`src/mmo/quests.js` `augustStepHeld`, `src/mmo/index.js` `augustAwayHold`: the August steps wait for the
  connection too.** NevadaFIT (August ticks 0) and the lake (ticks 3) are the August steps the server pays; the First
  Year engine counts them on arrival from its samples (`src/year/runtime.js`), which it takes only while
  `engine._visitorNoQuests()` is false. That function now also says true while such a step is current and the
  connection is down, so the step is not counted until the page is back online. The player is told once: "Reconnecting
  to the campus server. Your August step counts once you are back online." `src/year` is not changed.
- **`src/net/link.js`: the landing after a jump is always sent**, also when the socket's buffer is congested (other
  positions are still skipped then). **`server/year/index.js`:** a place claim that overtakes its jump's landing (the
  landing position not in yet) is kept as a walk deed when the jump lands on the place, and paid as above.
- **`src/net/link.js` / `src/net/index.js`: what the server got.** `net.sent` is the last position this connection sent
  the server, and `net.sentJumps` counts sent positions more than 25 m from the one before (a jump to the server).
  **`src/mmo/index.js`:** the walk after a landing is measured on those positions (`walkSample`), and an errand finishes
  only once the server has the player's position within 3 m of the page's (`serverSees`); the August steps wait the
  same way (and are told "Walk a few steps on foot here to count your August step").
- **`server/year/campus.js`:** a place that is a lake (Manzanita Lake) also counts within 34 m of its water (the First
  Year engine's 30 m, plus a margin); the walk-deed band (25 m) applies around a place's radius too, not only a
  building's footprint.
- **`src/onboard/owner.js` `personEvent` (round 6):** the game's storage handlers (`src/mmo`, `src/progress`) take in
  another tab's save only for the page's own slot, under the plain key name. Another person's slot, and a page whose
  keys changed hands, are never taken in from the event.
- **Round 7:**
  - **`server/chat/auth.js` `sessionEnds`, `server/chat/index.js` `welcomeAccount`:** every `signed_in` frame says when
    its session ends, on the server's clock (`sessionEnds`, `serverNow`).
  - **`src/net/link.js`:** the page keeps that end with the token, moved onto the browser's clock. `hasStoredSession`
    does not count a session past its end, so a session that ended while the browser was closed never shows its
    account's slot. A token stored without an end still counts.
  - **`src/onboard/owner.js`:**
    - a page that cannot store its person keys (writes stopped, keys hidden, a sign-in's record owed) reads its own
      writes back from memory, never from the storage;
    - (round 8) a sign-in stopped for want of room (no room to keep its session) never stores what was played meanwhile
      in any slot. At the sign-out, or at the next change of whose the keys are, the page starts again on what is
      stored;
    - (round 8) once a sign-in's owed record is written, everything the page wrote meanwhile is stored with it; a
      removal waits for the record as a write does;
    - (round 8) a restart that the reload guard held back (a record that cannot be written, twice within the minute)
      no longer leaves the page stuck. The sign-out, the server refusing the session, or another account signing in
      starts it again. That follows a person's act or the server's answer, never the page start, so it cannot loop;
    - a release-64 save the server named the account's while no record could say so stays the account's at the
      sign-out.
  - **`server/year/index.js` `payWalkedQuests`:** whether a major is due is read again after each payment, so a walk
    deed paid after another reached Lv 5 is held, not recorded for 0 XP.
  - **`src/mmo/quests.js` `watchYearClaims`, `src/mmo/index.js` `bindAcademics`:** a quest claim with no answer from
    the server is sent again on the next connection's first year state. It is settled by the server's answer for its
    id, or by a state with the quest done.
- **`src/mmo/index.js`:** the server's deeds go into the keys only once `ownerFitsAccount` says the page belongs to them,
  that is, the page's own account, or a visitor with no session. They are merged again after each sign-in answer.
- **Tests:**
  - `src/onboard/owner.test.mjs` (35, rewritten for the slot design in round 5, three cases and `personEvent` added in
    round 6, four cases added in round 7).
  - `src/mmo/declare-hold.test.mjs` (9; `serverAway` with no time limit; claims sent again on the next connection,
    over the real year client).
  - `server/chat/e2e.test.js`: a sign-in says when its session ends.
  - `src/net/net.test.mjs`: what the server got under a congested socket; the game's net shows it.
  - `server/year/year.test.js`: a held-quest test and four walk-deed tests (kept, paid once near the place, not far
    away; a claim that overtakes its jump's landing; held while a major is due and paid on declaring; the lake by its
    water and the band around a radius), and a claim the server does not have at the place (kept, paid only once the
    server has the player near it, never far from it). The Level-5 test now expects the held quest to be paid on
    declaring. Round 7: two walk deeds paid by one walk, the second held once the first reached Lv 5.
- **`tools/qa/signout-qa.mjs`:** the Studio QA described below.

Not touched: `deploy/**`, `src/year/**`, `src/mmo/guide/**`, `src/ui/**`.

## Tests

Run at `46f01553` on release 70 (the game and server code of this head; the commit after it changes only docs):
- `CREDITS_120=1 npm test`: exit 0, ALL PASS. tests 2545, pass 2545, fail 0.
- `npm test` (defaults): exit 0, ALL PASS. tests 2545, pass 2545, fail 0.
- On release 69, before the second rebase, the first runs had one failure each (2488/2489): release 69's
  `econ-hooks.test.js` "footCheck agrees with onYearQuest" expected a far, teleported or flying claim to be refused.
  It is adapted to this PR's kept claim (see "Rebased onto release 69, then 70"), and passes 3/3 alone.
- Player build with every line of release 70's `deploy/public-build.env` (the QA stack's build): exit 0.

Run at `0126c395` (round 8, on release 64):
- `npm test`: exit 0, ALL PASS. tests 1684, pass 1684, fail 0. (A first full run, made while the QA stack was building,
  had 3 timing failures in files this PR does not touch: `server/chat/issue267.test.js`, `server/core/profiles.test.js`
  and `tools/perf/precompile.test.mjs`. Each passed alone, 4/4, 4/4 and 10/10, and the run above is the one after.)
- `node --test src/onboard/owner.test.mjs`: 35/35. The four round-8 owner tests fail on `4ae66366`'s `owner.js`
  (31 pass, 4 fail there).
- Round 7 (`9732d826`): `npm test` 1682/1682; `src/mmo/declare-hold.test.mjs` 9/9, `server/year/year.test.js` 23/23,
  `server/chat/e2e.test.js` 3/3 (round 8 changes none of their code).
- Checked against round 6's code (`a24eba42`) by running the round-7 test files on it: 9 fail there, 51 pass.
  - The failures are: the four new owner tests, and the two owner tests whose stopped-writes expectations changed.
  - Also the new year test (the second walk deed was recorded paid for 0 XP).
  - Also the e2e sign-in test (no session end in the frame), and `declare-hold.test.mjs`, which does not load because
    `watchYearClaims` is new.
- Player build with every line of `deploy/public-build.env` (the stack's own build below): exit 0.

## Studio QA (Metal, M2 Ultra, `ws://127.0.0.1:9335..9336`)

**The stack** (`tools/qa/stack.sh` from #351, run in this checkout, which it builds):
- page 9194, presence 9195, host `<qa-host>` (the QA machine's private address);
- the build: every line of `deploy/public-build.env` at `46f01553` (release 70's, with `VITE_ECON=1` and
  `VITE_CREDITS_120=1`);
- the server: `SNOW_ENABLED=1 BROOM_ENABLED=1 MMO_ENABLED=1 YEAR_ENABLED=1 ONBOARD_ENABLED=1 CLASS_GAMES=1 CHAT_ENABLED=1 PM_ENABLED=1 VERIFIED_BADGE=1 STUDENT_GATE=1 OPEN_SIGNUP=1 ADVISOR_ENABLED=1 NO_DAILY_CAP=1 HUNT_ENABLED=1 PAINTN=1 AUTH_ENABLED=1 ECON_ENABLED=1 CREDITS_120=1 STATS_ENABLED=1`.
  The server log said `econ_loaded on`, `stats_loaded on` and `year_loaded … credits120: true`;
- for the QA only: `MAIL_MODE=dev EXTRA_SAFE_HOSTS=<qa-host>`.

The accounts are written into the stack's own databases; nothing signs in through mail. A "sign-in" puts a session token
in the page's storage and loads the page, which is what a stored session does on the next visit. Every check that a
quest counted reads the server's own record (`year.sqlite` deeds).

**share: one browser, page by page**
1. Student A (Gmail-style) plays NevadaFIT and "Where it all began" on foot. The server records both.
2. A signs out from the chat menu (real clicks). The page starts again.
   - The save the game reads has none of A's keys; A's stay in A's own slot.
   - The visitor who plays next has no quest of A's on screen or in storage.
3. Student B signs in on that browser and starts at NevadaFIT with nothing of A's: no done quests, experience,
   turn-ins or counts.
4. A signs in again (a new session of the same account) over B's page, with no sign-out. The page starts again with A's
   own progress back (B's stays in B's slot), and A is at "Minerals and silver" (not moved back).
5. A's ended session (the one A signed out of) is what the browser holds on the next visit. The server says signed out,
   the page starts again, and the visitor gets nothing of A's.
   - 5b. The browser holds a session past the end the server gave for it. The page starts as the visitor's at once:
     one navigation, the record says guest before any answer, and nothing of A's is shown before or after.
6. A signs in again and gets A's own progress back. A then opens a second page: one session per account, so the first
   page is replaced, but it stays open with A's quest line in memory. A signs out on the second page. Five seconds
   later the save the game reads still has nothing of A's: the first page wrote nothing back.

**declare:** student C, Level 5 with no major, on "Find the Advising Center":
1. C walks to PSAC's entrance (the quest's spot). The quest waits, the toast says why, and the server has no advising
   deed yet.
2. A claim sent then through the page's own socket stands for the pickup and August paths, which send one at once.
   The server holds it (`p:advising`) and does not pay it.
3. C declares Computer Science and Engineering with Miriam. The server pays the held claim at once (`q:advising`).
4. C walks back into PSAC. The quest finishes in the page, and the server's record stays `q:advising`, paid once.

**jump:** student D, a major declared, on "A first meal on campus":
1. D jumps with the map straight onto the errand's spot (Argenta Hall's entrance). The quest waits, and the toast says to
   walk a few steps. The server refused nothing and has no first-meal deed.
2. D walks 12 m and back onto the spot. The quest finishes in the page, the server records `q:first-meal`, and no claim
   was refused at any point.

**offline:** student E, a major declared, on "A first meal on campus":
1. E jumps 30 m short of Argenta Hall. The connection then drops and stays down: every new socket the page opens is
   closed before it connects, as a failing connection is. The page shows `retrying`.
2. E walks onto the errand's spot. The quest waits, and the toast says the page is reconnecting.
3. The connection comes back (`online`, the year server answers). E walks 12 m and back. The quest finishes in the
   page, the server records `q:first-meal`, and no claim was refused.

**cold:** student G, a major declared, on "A first meal on campus", opens the page while no connection can be made
(every socket fails from the first one; the page never connected and has no answer from the year server):
1. G walks onto the errand's spot. The quest waits, and the toast says the page is reconnecting.
2. The connection comes up and the year server answers. G walks 12 m and back. The quest finishes in the page, the
   server records `q:first-meal`, and no claim was refused.

**august:** a new student on NevadaFIT, twice: one whose First Year has not begun, and one with an August save at its
first stop (ticks 0):
1. The student stands 40 m from the John Mackay statue. The connection drops and stays down.
2. The student walks onto the statue. NevadaFIT waits (not done in the page, the August save still at ticks 0 or
   none), and the toast says the page is reconnecting.
3. The connection comes back. The student walks 12 m and back. NevadaFIT finishes in the page, the server records
   `q:nevadafit`, and no claim was refused.
- In both runs the page finished NevadaFIT as the quest line's errand (the August save stayed at ticks 0): the First
  Year engine's own count on arrival, held by `augustAwayHold`, is covered by the unit tests, not in the browser.

**Outcome** (script sha256 `be788384504ef33b6556b806402bae6ba92dc31f9d8fccf6e6648f7264eb4f4a`, game and server build of
`46f01553` on release 70 with the live switches; the commit after it changes only docs; run 2026-12-08 10:07–10:16Z,
both sizes at once, both exit 0). On release 69 (`ec6c3e8e`, the same code before the second rebase) it passed 48/48
at both sizes too (09:55–10:03Z). The same script passed 48/48 at both sizes on round 8's build `0126c395` on release
64 (09:15–09:23Z) and on round 7's build `ffa2b5f2` (08:24–08:33Z):

| size | checks | passed | share | declare | jump | offline | cold | august | page errors | console errors |
|---|---|---|---|---|---|---|---|---|---|---|
| 1440x900 | 48 | 48 | 18 | 7 | 4 | 5 | 4 | 10 | 0 | 0 |
| 390x844 | 48 | 48 | 18 | 7 | 4 | 5 | 4 | 10 | 0 | 0 |

- Against round 8's run on release 64, every check, record and server deed list reads the same at phone size, apart
  from the new accounts' ids. At desktop size two details differ, both the visitor's own saves written sooner:
  - when A signs in over the visitor's page, the visitor's slot already holds keys;
  - at step 6, the slot the game reads holds one key, `unr.mmo.quests.v1`, with no quest done and no First Year trace.
    It is the restarted visitor page's own new save; nothing of A's is in it.
- Results: `docs/fix-quest-save-signout/qa/<size>/`, with the JSON (every check and its detail), the log and the
  stills, halved in size.
- The run starts from a v2 record that says A owns the plain keys (slot `''`) and that the guest has slot `0`.
- After A's sign-out:
  - the slot the game reads (the guest's) held none of the six keys;
  - the record was `o: guest`, `g: 2`, A still at slot `''`;
  - there was no session, and the visitor had no quest in hand.
- B signed in over the visitor's empty page and took the guest's slot (`0`); the guest got a new slot (`1`). B's
  tracker read "NevadaFIT · Go to the John Mackay statue".
- Returning A got slot `''` back (`g: 4`). A's tracker read "Minerals and silver · Go to Mackay Mines", and B's slot
  was kept.
- Step 5 (A's ended session on the next visit): the page started again as the guest's (`g: 5`), showing nothing of A's.
- Step 5b (a session past its end): one navigation; the record was `o: guest` (`g: 5`) before the server's answer;
  nothing of A's was shown.
- Step 6: the first page was replaced (`session_replaced`) and stayed open. After A signed out on the second page:
  - the slot the game reads held nothing of A's (no key at phone size; at desktop size the visitor's own new quest
    save, with nothing done), and the record was `o: guest`, `g: 7`;
  - A's and B's slots were both kept.
- D (the jump):
  - the toast after the jump read "A first meal on campus: walk a few steps on foot here to count it.";
  - D's server record gained `q:first-meal` after the walk;
  - the page saw no `year_err`.
- C (the declaration): C's server record went from `q:first-building, q:keck, q:nevadafit` to `…, p:advising` after
  the claim (no `q:advising`), and to `…, q:advising` the moment C declared.
- E (offline): the toast read "A first meal on campus: reconnecting to the campus server. It finishes once you are
  back online." The quest was not done in the page. Back online, E's server record gained `q:first-meal`.
- G (cold): before the page ever connected, the toast read the same. Once online, G's server record gained
  `q:first-meal`.
- The two August students: the toast at the statue read "NevadaFIT: reconnecting to the campus server. It finishes
  once you are back online." Back online, their server record gained `q:nevadafit`.

## Before (live main `7225888c`, same stack switches, the previous version of the script)

The round-3 parts (cold, august) were not run against main. On main they meet the same drop as the offline part
below (a claim sent while the connection is down is not sent again), whose before-run shows the loss.

Run with the script of the first round (sha256 `17c436b2…d753e`, desktop, steps 1–5 and the declare part without the
held claim), against a stack of live main built and run with the same switches (2026-12-07 23:28–23:32Z;
`docs/fix-quest-save-signout/qa/before-main/`).

**declare:**
- At PSAC, before declaring, "Find the Advising Center" was **done in the browser** (`done: …, keck, advising`) and no
  toast came. The server had no advising deed.
- After C declared, the server **still had no `q:advising`** (`first-building, keck, nevadafit`): lost for good.
- 3 of 5 checks passed: the setup, "no advising deed yet" and the declaration; the two outcome checks failed.

**share:**
- After A's sign-out the page did not start again, and the browser still held `unr.mmo.quests.v1` with
  `done: nevadafit, first-building`, plus A's paid quest keys in `unr.progress.parts.v1`.
- B, who had done nothing, was shown **"Minerals and silver · Go to Mackay Mines"**, A's next quest, with A's two
  quests done.
- 5 of 13 checks passed: A's own play and its deeds, the sign-out click, and the account check.

**jump** (a later version of the script, sha256 `53d80afb…5d20d592`, the round-2 one, desktop, 2026-12-08 00:29–00:30Z, against a stack of live
main built and run with the same switches; `before-main/signout-jump-*` and the two `before-jump-*` stills):
- The jump onto Argenta Hall's entrance **finished the quest in the browser** at once, with no toast.
- The server refused the claim (`year_err must_walk_to_quest`, id `first-meal`).
- After D walked 12 m and back, the server **still had no `q:first-meal`**: lost for good. 1 of 4 checks passed: the setup check; the three outcome checks failed.

**offline** (a later version of the script, sha256 `3d7f0c12…d54c1faf`, the round-2 one, desktop, 2026-12-08 02:44–02:45Z, against a stack
of live main built and run with the same switches; `before-main/signout-offline-*` and the two `before-offline-*`
stills):
- With the connection down, the errand **finished in the browser** at Argenta Hall's entrance, with no toast.
- Back online and after the walk, the server **still had no `q:first-meal`**: lost for good. 3 of 5 checks passed:
  the three setup checks (the student, the connection down, the connection back); the two outcome checks failed.

Rounds 1 to 4 below describe fixes to the earlier owner design, in which keys were moved aside. Round 5 replaced that
design with slots (above), so their owner fixes now hold by construction.

## Review round 1 (on `65fe5f05`)

- **Codex `gpt-6.2-astra` high** requested changes on six gate findings. Each is fixed here:
  1. (d) A replaced page wrote A's save back. Fixed by the write stop and `watchOtherPages`; QA share step 6.
  2. (d) A release-64 save with no record. Fixed: emptied when its session ends, and a refused record write no longer
     opens the gap (the page keeps its account in memory).
  3. (a) A reload loop with full storage. Fixed: the keys go first, and at most one reload a minute.
  4. (b) Sign-out lost First Year steps. Fixed: the keys are put aside under their owner and come back for that owner.
  5. (b) The pickup path bypassed the hold. Fixed: the server holds the claim.
  6. (b) The August path bypassed the hold. Fixed: the server holds the claim.
- **Mistral `mistral-large-4-0`** requested changes on one gate finding: the pickup path, the same as Codex's 5.
- Receipts: PR comments 7499773280 and 7499846393.

## Review round 2 (on `66cd7ee4`)

- **Codex `gpt-6.2-astra` high** requested changes on six gate findings. Each is fixed here:
  1. (d) A release-64 save with no record and no session was taken for a visitor's; so was the save after a failed
     account mark. Fixed: such a save is emptied at page start, and a failed mark removes the record.
  2. (d) A replaced page's last write could land after the hand-over and before the storage event. Fixed: every write
     of a person key reads the record first.
  3. (b) Keys put aside could be lost in full storage, and the fifth owner evicted the first. Fixed: one entry per key,
     never longer than the key, and no limit on owners.
  4. (a) A reload loop with no sessionStorage. Fixed: the guard falls back to the address, and no reload is made when it
     cannot be noted.
  5. (b) The August NevadaFIT step reached by a jump. 6. (b) The page's walk could disagree with the server's (a
     landing in the air, fewer positions). Both fixed on the server: walk deeds.
- **Mistral `mistral-large-4-0`** requested changes on one gate finding: (b)+(d) a page left open after another page
  handed the keys over could put the next person's keys aside as the old owner's. Fixed: such a page hands nothing
  over and starts again; a test plays the three ways it can hear of it.
- **#351 review round 32 (Codex and Neon)** found that a quest finished while the connection is down is lost. That is
  live with STORY off, so its fix is here (the offline hold) at the owner's request.
- Receipts: PR comments 7502775642 and 7503241806.

## Review round 3 (on `1cebac11`)

- **Codex `gpt-6.2-astra` high** requested changes on five gate findings. Each is fixed in `610ab724`:
  1. (b) A restore that did not fit, then a write once room came: the next sign-out dropped the only copy aside.
     Fixed: an entry aside is only replaced by a newer copy of its key, and a page whose keys cannot come back writes
     no person key.
  2. (b) A refused account mark, then room: the account's September was discarded at sign-out. Fixed: the mark is
     written before the next person-key write (which waits for it), and a sign-out puts the keys aside as the account's.
  3. (d) Read-only storage, no session: the previous account's save was read. Fixed: keys that cannot be handed over
     are not read (or written) by the page.
  4. (b) NevadaFIT finished while the connection was down, and was never claimed. Fixed: the August steps the server
     pays wait for the connection (`augustAwayHold`). The same hold now also covers a page just loaded with no answer
     from the year server yet (#351 review round 33).
  5. (b) A congested socket skipped the landing after a jump; the claim found the landing pending and was not kept.
     Fixed: the landing is always sent, and the server keeps a claim that overtakes its landing when the jump lands on
     the place.
  - The reviewer's own replay script, run against `610ab724`: September kept after the failed restore and after the
    refused mark; the read-only page loads nothing; the jump sends `tp,s,year_quest` and the server keeps `w:nevadafit`.
    (Its August line drives the engine directly, past the page's gate, so the browser QA's `august` part checks that.)
- **Mistral `mistral-large-4-0`** approved, with three follow-ups. One of them (a different account signing in after a
  refused mark) is handled by the same fix as Codex's 2: the page hands the keys over from the account it owes the
  mark for.
- Receipts: PR comments 7505277429 and 7505559783.

## Review round 4 (on `4b2012cf`)

- **Codex `gpt-6.2-astra` high** requested changes on six gate findings. Each is fixed in `da63841e`:
  1. (b) Storage exactly full at a sign-in over guest progress: the session token and the longer account mark were
     both refused, and the next visit emptied the unmarked save (September lost). Fixed: the record is written at one
     length, so the mark always fits where the guest record was; the next visit puts the keys aside as the account's.
  2. (b) A storage that removes but takes no write: sign-out removed September before its copy aside failed. Fixed: a
     key leaves only once its copy is written; with no write taken at all nothing moves and the record stays A's.
  3. (b) A congested walk: the page counted the walk and the arrival on positions the server never got (bug 6). Fixed:
     both are checked on what the server got (`net.sent`, `net.sentJumps`).
  4. (b) August's lake by the shore, 82 m from its centre: done in the page, `not_at_place` on the server (bug 7).
     Fixed on the server: the lake counts within reach of its water.
  5. (d) Storage that refuses removal: the signed-out session stayed, and the next page read A's keys before the
     server refused it. Fixed: a key that cannot leave fails the hand-over (the record stays A's, never a guest's), and
     a page with a stored session over an account's keys in such a storage reads none of them.
  6. (d) A returning account's deeds merged into the previous person's keys before the sign-in was answered. Fixed:
     the server's deeds go into the keys only once the server says the page is their owner (`ownerFitsAccount`).
  - Follow-ups taken: the walk-deed band around a radius (NevadaFIT); the before-main counts and script names
    (corrected above). The August runtime is still checked through its gate, not in the browser (below).
- **Mistral `mistral-large-4-0`** approved `4b2012cf` with no gate finding (every earlier finding resolved, every
  property holding). Its one follow-up: timing tests outside this diff that fail under a loaded full run and pass
  alone (`tools/perf/precompile.test.mjs`, `server/chat/issue267.test.js`, `server/hunt/review5.test.js`).
- Receipts: PR comments 7507573660 (Mistral) and 7507574197 (Codex).

## Review round 5 (on `f623e919`)

- **Codex `gpt-6.2-astra` high** requested changes on eight gate findings. They are fixed in `8354d7b0`:
  1. (b) The year server answered late after a reconnect, and at 11 s the page saved NevadaFIT as done with no claim
     sent. Fixed: quests wait for this connection's year answer, with no time limit (`serverAway`).
  2. (b) 32 position frames arrived together: the page finished NevadaFIT at 2.4 m while the server had the player
     38.9 m from a 24 m place. Fixed on the server: a claim within the walk-deed band is kept as a walk deed and paid
     after the walk.
  3. (b) Full storage during sign-in and sign-out: the mark was removed, and the next visit emptied September.
  4. (b) A restore in the same storage removed the entry aside, then both writes failed, leaving no copy.
  5. (b) After a failed hand-over with no session, storage recovered and the same owner signed in, but writes stayed
     stopped.
  6. (c) Full storage: a returning student's session could not be kept, so every sign-in went back to guest.
  7. (d) A release-64 save with no session, whose keys could not be removed, was labelled guest and read.
  8. (d) A stale stored session over an account's keys passed the check, and the keys were read before the server
     refused it.
  - How 3–8 were fixed:
    - 3, 4, 5 and 7 cannot happen in the slot design: nothing is moved or removed, a record that cannot be written
      leaves the page hidden, a legacy save with no session is never read, and the record's own owner signing in
      again once storage takes writes reloads the page.
    - 6 is fixed by keeping the token in the tab's sessionStorage.
    - 8: a read-only storage is outside the browser fault model, and there the page shows none of the keys. In a full
      or recovered storage, a sign-out removes the token (removals always work) and makes the page the guest's with
      one same-size write, so no stale session stays over an account's slot.
  - Each case has a test in `owner.test.mjs`. Follow-up taken: the August chapter tick in the browser is still checked
    through its gate (below).
- **Mistral `mistral-large-4-0`** approved `f623e919` with no gate finding. Its one follow-up: timing tests outside this
  diff (`tools/perf/precompile.test.mjs`, `server/snow/snow.test.js`) fail under a loaded full run and pass alone.
- Receipts: PR comments 7508011163 (Mistral) and 7508011572 (Codex).

## Review round 6 (on `8aed67a7`)

- **Codex `gpt-6.2-astra` high** requested changes on five gate findings. Three are fixed in `a24eba42`. For the other
  two, the response is below.
  1. **(b) A release-64 save whose first record did not fit, with room back before the sign-in was answered.** The
     map was rebuilt from empty and the chapters were left with no owner.
     - Fixed: the page remembers that it started over a legacy save. The sign-in gives that save (slot `''`) to the
       account, even when no record could be written at start.
  2. **(b) Buffered movement.** The server had the player 39.5 m or 57.5 m from the statue when the claim came, and
     kept no deed.
     - Fixed on the server: any place claim it cannot pay yet is kept as a walk deed. It is paid once the server has
       the player within the band of the place after a walk, never farther out.
  3. **(d) A stored session that the server has ended:** the page shows that account's slot until the server's answer.
     - Not changed. This is the same as an account that stayed signed in on a shared browser: the browser holds that
       account's sign-in, and a page with a stored session shows its progress, as any site does.
     - An ended session shows no more than a live one would. The server's refusal then starts the page again as the
       guest's.
     - A sign-out made here removes the token. Removals always work in the browser fault model, so after a sign-out no
       session is left over the account's slot.
     - The legacy case is the same: release 64 showed the plain keys to that session too.
     - Hiding the slot until the server answers would restart every returning player's page on every visit.
  4. **(d) A sign-out while a sign-in's record is still owed:** the page kept the account's merged quests in memory.
     - Fixed: that sign-out starts the page again on the guest's slot.
  5. **(c) Full localStorage and no sessionStorage:** each sign-in restarted the page as the guest's.
     - Fixed so the player is never sent round in circles: a sign-in whose session cannot be kept anywhere does not
       restart the page. The page writes nothing more, so nothing of the account goes into the guest's slot.
     - The player is told: "Your browser storage is full, so this sign-in cannot be kept here. Free up some site
       storage, then sign in again."
  - Follow-up taken: storage events are taken in only for the page's own slot (`personEvent`).
- **Mistral `mistral-large-4-0`** approved `8aed67a7` with no gate finding.
- Receipts: PR comments 7510053240 (Codex) and 7510078927 (Mistral).

## Review round 7 (on `865eec09`)

- **Codex `gpt-6.2-astra` high** requested changes on five gate findings. All five are fixed in `cf1636b6` and
  `9732d826`:
  1. **(d) A session that ended while the browser was closed** showed its account's quest until the server's answer.
     - Fixed (`9732d826`). Every sign-in now says when its session ends, on the server's clock (`sessionEnds`,
       `serverNow` in the `signed_in` frame, `server/chat/auth.js` `sessionEnds`).
     - The page keeps that end with the token, moved onto the browser's clock (`src/net/link.js`). A stored session
       past its end does not count at the next start (`hasStoredSession`), so the page starts as the visitor's at once
       and never opens the account's slot.
     - A token stored before this change still counts, as before.
     - QA share step 5b checks it in the browser: one navigation, nothing of A's before or after the server's answer.
     - A session the server ends early is a different case: an account deleted on another device still shows its own
       slot until the answer, as a still-valid session does.
  2. **(b) A release-64 save confirmed as the account's while no record could be written** (storage exactly full on
     every start), then a sign-out. The next start without a session dropped it as no one's.
     - Fixed: the page remembers that the server named the save's owner. At the sign-out it writes the record that
       keeps the save as the account's (slot `''`) and gives the guest a slot of its own.
     - The sign-out has just removed the session token (`logout`), and that frees the room for the record.
  3. **(c) Stopped writes read back as missing.** With writes stopped (no room, or a sign-in's record still owed), the
     First Year engine read its own save back as missing and took that for a chapter reset (August `null` at its first
     arrival).
     - Fixed: a page that cannot store its person keys reads its own writes back from memory. Nothing of it reaches
       the storage or any other page.
     - Writes that stopped for want of room started again once the page was left on its own slot, with what it wrote
       in the meantime stored first. Round 8 replaced this (Neon finding 2): that play was the signed-in account's.
  4. **(b) Two walk deeds paid by one walk.** The first payment reached Lv 5 while undeclared, and the second deed was
     recorded paid for 0 XP.
     - Fixed: `payWalkedQuests` reads again after each payment whether a major is due. The second deed is held (`p:`)
       and paid in full on declaring.
  5. **(b) A claim frame lost with its connection** after the page counted the quest was never sent again.
     - Fixed: `watchYearClaims` (`src/mmo/quests.js`) keeps every quest claim this page sent until the server answers
       for its id, or a year state has it done.
     - On the first year state of the next connection, each claim still unanswered is sent again.
     - It lives in memory, for the page.
  - Each fix has a test that fails on round 6's code. The tests are in `owner.test.mjs`, `year.test.js`,
    `declare-hold.test.mjs` and `server/chat/e2e.test.js`.
  - Follow-up taken: the browser QA now covers the interval before the first answer for a session past its end.
- **Mistral `mistral-large-4-0`** approved `865eec09` with no gate finding. On item 1 it judged the earlier design
  not to be a (d) leak. Item 1 is fixed regardless. Mistral's two follow-ups are listed below.
- Receipts: PR comments 7510584550 (Codex) and 7510809598 (Mistral).
- Codex is not available for later rounds (its quota is spent until 2026-12-10). Round 8 is reviewed by Neon and
  Mistral.

## Review round 8 (on `4ae66366`)

- **Mistral `mistral-large-4-0`** approved `4ae66366` with no gate finding. It judged finding 35's remaining case (a
  session the server ends early) not a gate: only that account's own slot shows until the server's answer.
- **Gemini 4 Neon (`gemini-4-neon`, thought_level xhigh)** requested changes on three gate findings, all with a full
  localStorage. Each came with a Node probe. All three are fixed in `0126c395` (`src/onboard/owner.js`):
  1. **(d) A restart the reload guard held back left the page stuck.**
     - With the record unwritable, the first sign-in restarts the page. At the next start within the minute, the
       guard holds the restart back.
     - The page stayed `leaving` with no restart coming, showing none of the keys but holding A's quests in memory
       (the server's deeds go into a page that shows none of the keys).
     - A's sign-out returned without a restart, and B's sign-in was ignored, so B saw A's quests.
     - Fixed: the page remembers that its restart was held back. The sign-out, the server refusing the session, or
       another account signing in starts it again, past the guard, with its read-back memory cleared.
     - The same account signing in again (a reconnect) changes nothing. These follow a person's act or the server's
       answer, never the page start, so they cannot loop: the restart clears the guard, so the next start may restart
       once more, and the one after is held back again.
  2. **(d) A sign-in stopped for want of room stored its play in another person's slot.**
     - A signs in on the guest's page with no room to keep the session. The page stops writing (round 6), and A
       plays on.
     - Round 7 stored that play in the guest's slot at the sign-out, or in the slot of a new account taking the
       guest's slot.
     - Fixed: that play is never stored. At the sign-out, or at any later change of whose the keys are (with or
       without a record written), the page clears it from memory and starts again on what is stored. It is the
       signed-in account's play, and there was no room to keep it. Its quests are on the server.
  3. **(b) Writes made while a sign-in's record was owed were lost.**
     - Once room came back, the next write stored the record and that one key, but never the other writes kept in
       memory (a First Year chapter lost at the next start).
     - A removal went straight to the slot before the record named its owner.
     - Fixed: when the owed record is written, everything the page wrote meanwhile is stored into the slot, now the
       account's. A removal waits for the record as a write does. A write that still does not fit stays in memory,
       and the next write of that key tries again.
  - Tests in `owner.test.mjs`:
    - a held-back restart, then the sign-out, another account, and the server's refusal;
    - a sign-in with no room, then the sign-out, and a new account with and without room;
    - an owed record, with the writes and a removal made meanwhile;
    - the release-64 test of round 7, which now keeps one sessionStorage across its starts, as a browser tab does.
  - Each of the four fails on `4ae66366`'s `owner.js`.
- Receipts: PR comments 7511739327 (Mistral) and 7511934774 (Neon).
- Neon's follow-ups are listed below. The comment that said the read-back also covers a write that threw is
  corrected: it does not, and the First Year engine already handles a throw.

## Review round 9 (on `48eb1c9a`, release 64)

- **Mistral `mistral-large-4-0`** (thinking high) approved, with no gate finding and no new follow-up. Its own probe
  passed 52/52 at the head and 34/52 on `4ae66366`'s `owner.js`; the 18 failures there reproduce round 8's three
  findings.
- **Gemini 4 Neon (`gemini-4-neon`, thought_level xhigh)** approved, with no gate finding. Its follow-ups are listed
  below. The owner test count in "What changed" was 33; it is 35, now corrected.
- Receipts: PR comments 7512719724 (Mistral) and 7512789044 (Neon).
- Then the PR was rebased onto release 69, then 70 (section at the top). That rebase is re-checked separately.

## Follow-ups (not in this PR)

- (Neon, round 9) In full storage with two tabs, `settleOwnerAtStart` does not look at the reload guard's note. This
  is pre-existing and the same on `4ae66366`.
  - New student B's record is still owed in tab 1. A signs in on tab 2, which turns the record to A's with a
    same-size write, then closes tab 2.
  - B's tab 1 restarts twice within the minute. The second start reads A's keys before the server answers.
  - Suggested fix: hide the keys at start while a reload-guard note is fresh.
- (Neon, round 9) The `err auth` sub-case of the held-back restart test passes on the reload just before it.
- (Neon, round 9) `hidePersonKeys` does not clear the shadow (pre-existing). The `signedOut` legacy branches leave
  `leavingFor` as it was.
- (Neon, round 9) In `settlePending`, a shadowed write that still does not fit is tried again only on the next write
  of that key.

- Accounts that already lost a quest (while undeclared, for example `advising`, or after a jump) keep it as done in
  their browser and missing on the server. Restoring those deeds needs a server-side decision (owner).
- On a browser with nothing of its own, a returning account gets back only what the server records. The server has
  no `year-september` or `year-october` quest, and First Year steps are not on the server at all. That is older and
  separate from sign-out.
- A page stopped by a hand-over goes on running with its progress unsaved until it starts again. It is either the
  replaced page or a visitor's page in a second tab.
- Other per-browser keys that are not quest-line state stay as they were: the Christmas gift and reindeer, the daily
  Paint-the-N, and look and banner (look and body are already cleared at sign-out by `clearStoredProfile`).
- Errands, collects and the August steps now wait for the connection. The September and October chapter claims
  (`year-september`, `year-october`) are not in the server's table, so nothing is lost there.
- A person new to this browser needs room for one more map entry in the record. In a full storage that sign-in
  leaves the page hidden (it writes and shows nothing) until there is room. Its quests are on the server.
- Slots are never removed. Each person who has played here keeps up to six keys on this browser, as before this fix
  (one person's keys). Clearing site data removes them all.
- A collect finished by a pickup is claimed by the pickup path at once. With the connection down, the pickup itself
  needs the server, so it cannot happen offline; not checked separately.
- QA: the pickup and August paths are checked through a protocol probe (the same claim frame) and the server tests,
  not by picking up a real pebble while undeclared.
- QA: the walk frames are sent grounded; landing in the air is covered by the server's walk-deed tests, not in the
  browser.
- QA: a congested socket, frames arriving together, storage that refuses writes or removals, and the lake by the shore
  are covered by the unit and server tests (`net.test.mjs`, `owner.test.mjs`, `year.test.js`), not in the browser.
- In a storage that takes no write or no removal, a signed-in page reads none of its keys (it cannot save them either);
  its quests come from the server.
- (Neon, round 8) `src/main.js` passes `localStorage` itself: where reading `window.localStorage` throws, the owner
  record is not settled at start and `sessionKept` throws in the sign-in handler (caught by the net handler).
- (Neon, round 8) The session end is written with the token in a second write, so in a storage with room for the token
  alone the end is dropped, and that session counts as a token stored before the change.
- (Neon, round 8) `year-september` and `year-october` claims are not in the server's table: they stay unanswered and
  go again on each new connection of the page. Nothing is paid.
- (Neon, round 8) The August walk toast can show before the player reaches the spot.
- (Neon, round 8) QA share step 5b starts from step 5's guest record, not from A's; the unit test covers A's record.
- (Mistral, round 8) `tools/perf/precompile.test.mjs` timing assertions fail on a loaded machine (2 of 1682 in one full
  run; 10/10 alone). The file is outside this PR.
- While a walk deed's place is out of reach, the 500 ms walk check keeps looking at the open walk deeds. Their number
  is bounded by the quest table and the claim rate limit (Mistral, round 7).
- A session the server ends early (an account deleted on another device) still shows that account's own slot on this
  browser until the server's answer, as a still-valid session does.
