# Santa's sleigh over campus

Status: spec, approved to start; revised after two cold reads (`santa-sleigh-REVIEW.md`). Switches: `SEASON_SANTA=1`
(server), `VITE_SEASON_SANTA=1` (build). Must be live by 2026-12-19 (Reno); stops by itself on 2027-01-07 00:00 Reno.

## 1. Problem

The campus has Christmas decorations that stand still (`src/xmas`). Nothing in the sky moves, nothing is shared by
everyone at the same moment, and there is no reason to come back each day of the holidays. The idea: Santa keeps
flying over the campus with his reindeer, everybody sees him in the same place, and once a day he drops a gift for
each player.

## 2. What the player gets (the loop)

1. **See him.** Santa in a sleigh pulled by nine reindeer flies one fixed loop over the campus, day and night,
   without stopping. Every player sees him at the same spot at the same moment. At night the sleigh has a soft glow
   and a short trail. Within 130 m you hear soft sleigh bells.
2. **Greet him.** A player on a broom within 45 m clicks or taps the sleigh (anywhere within 18 m of it counts):
   Santa answers with one line ("Ho ho ho! Merry Christmas, Wolf Pack!"). Nothing is sent to the server and nothing
   is earned.
3. **The daily gift.** Once per Reno calendar day, for each signed-in player, Santa drops one gift box as he passes
   the player's drop point of the day (never in the last 30 minutes of the day). The player (only that player) sees
   the box fall on a small parachute for 12 s and reads "Santa dropped a gift near the Quad!". The box then waits on
   the ground until the Reno day ends.
4. **Catch it.** Walk to the box, or fly the broom into it while it falls or after it lands. The box becomes a
   **Christmas Gift** that belongs to that account ("bound": it cannot be traded, sold, given or moved). The player
   reads "You caught a Christmas Gift! Stand still on the ground to open it."
5. **Open it.** When a player who holds a gift stands still on foot, the game's own dialogue box comes up:
   "Christmas Gift, from Santa", "Open it by Jan 13.", the list of what it can hold, and a button "Open gift"
   ("Open 1 of 3" when three are held). One press opens one gift. It holds exactly one of: a **Sleigh Bell**,
   10 Wolf Bucks, 15 Wolf Bucks or 25 Wolf Bucks. The player is told what came out and how many Sleigh Bells they
   now have. "Done" keeps the gift for later; the box comes back after five minutes, at the next standstill.
6. **Visitors** (connections that are not signed in) see Santa, hear the bells, can greet him and see one box drop
   per connection. Touching the box says "Santa's gifts are for signed-in players. Sign up to keep it!" and the box
   goes away. Nothing is stored for a visitor, and nothing carries over when the visitor later signs in.

A **Sleigh Bell** is a count kept for this season: the player sees it grow when a gift holds one. It ends with the
season's data (section 7). What, if anything, bells turn into is an open question for the owner (section 16).

What a player is told about the contents, everywhere: the plain list "A Christmas Gift holds one of: a Sleigh Bell,
10 Wolf Bucks, 15 Wolf Bucks or 25 Wolf Bucks." No chances, no percentages, no "rare" wording, no animation that
teases a better result. A gift is never bought, sold or traded, and Wolf Bucks cannot be bought or cashed out.

## 3. Exact numbers

All of these are constants in `shared/season.js`; the server and the client read the same file.

| What | Value |
|---|---|
| Santa flies and drops until | 2027-01-07 00:00 Reno = 2027-01-07T08:00:00Z (`SEASON_END_MS`) |
| A caught gift can be opened until | 2027-01-14 00:00 Reno (`SEASON_OPEN_END_MS`) |
| The season's file is emptied and removed from | 2027-02-07 00:00 Reno (`SEASON_PURGE_MS`) |
| Start | the moment a release with the two switches on is running (no start date; it may be before Dec 19) |
| Loop | closed curve through 15 fixed points over the campus core, 2,963 m long |
| Loop time | 300 s (`SANTA_PERIOD_MS`), so 9.9 m/s; a cruising broom flies 11.2 m/s |
| Path time zero | 2026-12-01T08:00:00Z (`SANTA_EPOCH_MS`) |
| Sleigh height | 75 m above the smoothed ground under it (client; the broom ceiling is 150 m) |
| Drop points | 8 fixed points on open ground, each at most 120 m from the loop |
| An account's drop point of a day | `hash32(pid + "|" + dayKey + "|santa") mod 8` |
| A visitor's drop point | `hash32("visitor|" + connection id + "|" + dayKey + "|santa") mod 8`; one box per connection, ever |
| Wait before a drop | 45 s from the first once-a-second pass that sees the connection with a position |
| No drop | in the last 30 minutes of a Reno day |
| Fall time | 12 s, in a straight line on the map from the sleigh to the drop point |
| Catch radius | 8 m on the map from where the box is when the request arrives (server) |
| Client catch test | 4 times a second, locally; a request is sent only within 6 m on the map and 6 m in height, one at a time, at most one per second |
| Greeting | on a broom, within 45 m in 3D; the click's ray within 18 m of the sleigh; one per 8 s |
| Bells | heard inside 130 m in 3D; peak gain 0.035; one jingle per 1.1 s |
| The offer to open | after 0.8 s standing on foot; not while a dialogue, a conversation box, a window, chat typing, the Talk prompt or the Christmas prompt is up; closed without opening, it returns after 5 minutes; after an opened gift the next one is offered after 1.5 s; after a refusal after 60 s |
| Gift contents (weight) | Sleigh Bell (50), 10 WB (25), 15 WB (15), 25 WB (10); total 100 |
| Wolf Bucks minted per gift | mean 7.25 WB, at most 25 WB |
| Per player | one gift per Reno day of flights, so mean 50.75 WB and at most 175 WB for a week of gifts; 0 WB burned |
| Opened late | gifts can be kept and opened together (until Jan 13), so the WB of several days can land on one day; over the whole season a player can get at most 25 WB times the days Santa flew (19 days from Dec 19: 475 WB) |

For scale: three paid study-task claims a day already mint 75 WB per player per day. 1 Wolf Buck is 1 unit of the
ledger's `silver_delta` (the ledger keeps the older internal name).

"Reno day" is `renoDayKey(ms)` of `shared/academics.js` (the calendar day in America/Los_Angeles), the same function
ECON and the academic year use.

## 4. Same place for everyone (no per-frame network)

`santaAt(serverMs)` in `shared/season.js` is a pure function: loop fraction
`u = ((serverMs - SANTA_EPOCH_MS) mod 300000) / 300000`, then a lookup in a table of 720 points spaced at equal
distances along the loop. The server never sends Santa's position.

The client learns the server clock from the season's own frames: every `season_cfg` carries `now` (the server's
`Date.now()`), and the client keeps `offset = now - Date.now()` from the most recent one. An error of 100 ms moves
Santa by 1 m. The client asks again (one `season_hello`) after every reconnect, after every sign-in or sign-out,
when the page becomes visible again after being hidden for more than 60 s, and when a hello got no answer for 5 s.

The sleigh's height is not known to the server (it keeps no terrain). The client samples its terrain under the 720
path points once at install, smooths them with a 41-point moving average that wraps around the closed loop, and adds
75 m. Terrain data is the same file for everybody, so the height is the same for everybody.

## 5. Frames

Old clients and builds without the switch never see any of this: the server sends season frames only to a connection
that has sent `season_hello`.

Client to server (each at most 96 bytes, exactly these keys):

| Frame | Meaning |
|---|---|
| `{t:"season_hello"}` | "I draw Santa." The server answers `season_cfg`, then `season_state` (no state once the season is over). |
| `{t:"season_catch", req}` | "I am at my box." |
| `{t:"season_open", req}` | "Open one gift I hold." |

`req` matches `^[A-Za-z0-9_-]{8,32}$` and is only echoed back so the client can pair the answer; nothing is stored
under it. The truth is always the next `season_state`, which follows every answer.

Server to client:

| Frame | Fields |
|---|---|
| `season_cfg` | `phase` (`"fly"`, `"open"` or `"over"`), `now` (server ms), `ends` (`SEASON_END_MS`) |
| `season_state` | `who` (`"account"` or `"visitor"`), `day`, `box` (`null` or `{point, at}`: drop point number and drop time), `held` (gifts caught and not opened), `bells`, `last` (`null` or `{day, id}`: the Reno day and the contents, as a row id of the gift table, of the gift opened most recently) |
| `season_result` | `req`, `ok`, and on refusal `code`; for an opened gift `got` (the contents, a row id of the gift table) and `bells` |

Refusal codes: `bad_args`, `rate`, `over` (the season phase does not allow it), `visitor`, `no_box` (there is no
box to catch, also when another tab caught it first), `too_far`, `no_gift`, `try_later` (a Wolf Bucks gift whose
payment could not be made right now; the gift stays held with the same contents).

Rate limit: 2 season frames per second, burst 4, per connection, on top of the connection's general limit. A frame
over the limit is answered `rate` (a `season_hello` over the limit is dropped silently; the client asks again after
5 s without an answer).

## 6. Server authority

Module `server/season/index.js`, attached from `server/index.js` only when `SEASON_SANTA=1`. It wraps each
connection's message handler the way ECON and the academic year do, and takes only `season_*` frames.

Words used below. A connection is **live** when its handshake is done and its socket is open. Its **position** is
the last one the server's movement check accepted from it (the same one other players are shown). The **settle
time** is the 45 s wait before a drop.

**Who is the player.** The identity of a connection is read at the moment of every frame and every once-a-second
pass: `conn.account.pid` (a signed-in account), otherwise a visitor. The module remembers the identity it last saw on
the connection only to notice a change: when the identity differs, everything remembered for that connection is
dropped (a visitor's box, the settle time, the cached answer "this account has today's row") and a fresh
`season_state` for the new identity is sent. One thing stays: that the connection already had its one visitor box.
A request is always judged against the identity at that instant.

**The drop (signed-in).** Once per second the server looks at every live connection that said hello, has a position,
has finished its settle time, and whose account has no row for today. The sleigh has **passed** a drop point when
the point's place on the loop lies on the stretch the sleigh flew since the previous pass (so a point between two
passes is never missed). After a short stall the box still drops, late, from where the sleigh is by then; a stretch
longer than 60 s on the clock (a server that stood still that long, or a clock that jumped), or a clock that went
back, counts as no pass and the next loop serves the point; a clock set back to before a connection was first seen
starts that connection's settle time again. On a pass the server inserts the row `(pid, day, point, dropped_at)` and sends
`season_state` to every connection of that account. The primary key `(pid, day)` is what makes it once per account
per Reno day: a second tab, a reconnect or a restart cannot produce a second row. No row is inserted in the last 30
minutes of a Reno day, so a box always has at least half an hour on the ground.

**The drop (visitor).** The same pass, with the visitor's drop point (section 3). The box lives only in the
connection's memory entry: at most one per connection, ever. It is gone when the connection closes, signs in, or the
Reno day changes.

**The catch.** The server takes the connection's position, computes where the box is now (`giftAt`), and requires at
most 8 m on the map. A visitor is answered `visitor` and the visitor's box is removed. For an account:
`UPDATE santa_gift SET caught_at = ? WHERE pid = ? AND day = <today> AND caught_at IS NULL`; one changed row is
success, none is `no_box`. Height is not checked (the server has no terrain): see abuse case A3.

**The open.** The server goes through the account's held gifts, oldest first, and opens the first one it can:

1. If the row has no contents yet, draw them (`rollGift` with the server's `crypto.randomInt`) and write them to the
   row. The Wolf Bucks rows of the gift table are left out of the draw while ECON is not attached. The contents never
   change afterwards.
2. Sleigh Bell: set `opened_at`. Done.
3. Wolf Bucks: call ECON, `hub.econ.seasonGift(conn, pid, n, "santa <day>")`. ECON pays only if the connection's
   ECON holder is the signed-in account `pid`, and at most once per holder and note, in its own ledger, kind
   `season_gift`. Its answer carries the amount the ledger holds for that note. If ECON answers paid or
   already-paid, set `opened_at` and tell the player that amount. If ECON refuses or throws, leave this gift held
   with its contents and go on to the next held gift.
4. If no gift could be opened and at least one was left unpaid, the answer is `try_later`.

So a gift that cannot be paid right now never blocks the gifts behind it. A crash between ECON's payment and
`opened_at` is healed by the next open: ECON answers already-paid with the amount on its ledger, the row is marked
opened, the player is told that amount. Nothing is ever paid twice and nothing is drawn twice. A wallet at the
ledger's maximum (100,000,000 WB) is paid what fits; that still counts as paid.

**Season phases** come from the server clock at every frame and pass: `fly` (drops, catches, opens), `open` (no
Santa, no drops, no catches; opens still work), `over` (every request is refused `over`; a hello is answered with
the phase and nothing else). When the phase changes while players are connected, the server sends them a new
`season_cfg`; the client removes Santa at once.

**Sleigh Bells.** A player's count is the number of that account's opened rows whose contents are `bell`. There is
no separate counter to drift.

## 7. Data model

One SQLite file, `DATA_DIR/season.sqlite`, opened only when `SEASON_SANTA=1`. One schema, never shipped before, so
no upgrade path: the file is used only if it is empty (then the schema is created) or `season_meta.schema_id =
'season-santa-1'` and the objects are exactly the ones below. Any other content is refused before a single write,
with one log line, and the feature stays off (an operator removes the file).

```sql
CREATE TABLE season_meta (k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID;
CREATE TABLE santa_gift (
  pid        TEXT    NOT NULL,          -- account id
  day        TEXT    NOT NULL,          -- Reno day key, 'YYYY-MM-DD'
  point      INTEGER NOT NULL,          -- drop point number, 0..7
  dropped_at INTEGER NOT NULL,          -- server ms
  caught_at  INTEGER,                   -- null: still on the ground
  outcome    TEXT,                      -- null until the first open: 'bell' | 'wb10' | 'wb15' | 'wb25'
  opened_at  INTEGER,                   -- null: not opened
  PRIMARY KEY (pid, day),
  CHECK (opened_at IS NULL OR (caught_at IS NOT NULL AND outcome IS NOT NULL))
) WITHOUT ROWID;
```

A row is in exactly one of three states: on the ground (`caught_at` null), held (`caught_at` set, `opened_at`
null), opened. Lifetimes of the rows in this file, applied by one function `sweep(now)` that runs at start, every
60 s and before the store closes, and by every read (a read never returns a row whose lifetime has ended):

| Row | Ends | Then |
|---|---|---|
| on the ground | when its Reno day ends | deleted |
| held | `SEASON_OPEN_END_MS` | deleted (the gift is void; the player was told "Open it by Jan 13") |
| opened (this is also where the Sleigh Bell count lives) | `SEASON_PURGE_MS` | deleted |
| any row of an account that is no longer live | next sweep | deleted |

Account deletion: the sweep asks the account store (the chat module's `accountStatus(pid)`, which answers `live`,
`held` or `gone`; there is no "suspended" state) for every distinct `pid` it holds, and deletes the rows of every
account whose answer is not `live`. So a deleted account's rows are gone within 60 s, and the deletion survives a
restart because it is derived again from the account store each time. If the account store cannot be asked (chat
module absent, or any one answer throws), no row is deleted on that ground in that sweep and one line is logged;
drops and opens go on.

The lifetimes do not depend on the switch staying on for ever: from `SEASON_PURGE_MS` on, every server start removes
`season.sqlite` and its two side files, with or without `SEASON_SANTA` (`server/season/purge.js`, file system only).
Before that date the account sweep needs the module, so the release note says: keep `SEASON_SANTA=1` until
2027-02-07 (after Jan 14 the module does nothing but sweep).

What is stored about a person: the account id and one row per day. No name, email, address, position or message.
Nothing new is logged about a person: log lines carry counts and error text only.

ECON's side is ECON's own data, not part of the lifetimes above: one ledger row per paid gift
(`kind = 'season_gift'`, `silver_delta` = 10, 15 or 25, `note = 'santa <day>'`), append-only, counted by ECON's
invariant check and removed by ECON's own account deletion, like every other ledger row.

## 8. Abuse and failure cases

| # | Case | Answer |
|---|---|---|
| A1 | Two tabs, a reconnect or a server restart to get a second gift on one day | The row's primary key `(pid, day)`; a second insert fails. |
| A2 | Sending `season_catch` from far away | The server measures from the connection's position; `too_far`. |
| A3 | A modified client catches from any height above the box | Accepted. The gain is not having to fly down; the gift is the player's own daily gift either way. |
| A4 | Teleporting next to the box | Allowed on purpose: the game's own teleport is legal movement, and the box is the player's own. |
| A5 | Opening the same gift twice, or opening again to get a better result | The contents are written before anything is paid and never redrawn; `opened_at` is set once; ECON pays once per holder and note. |
| A6 | Many accounts to farm Wolf Bucks | Each account gets at most 25 WB per day of flights; sign-up already needs a real mailbox. Reported as minted WB (section 3). |
| A7 | A visitor signs in after seeing a box | The visitor's box is dropped at the identity change; the account gets its own drop under its own key. |
| A8 | Signing out with a box on the ground or a gift held | The rows stay with the account; the connection is told the visitor's state. |
| A9 | Flooding season frames | 2 per second per connection, then `rate`; frames over 96 bytes or with extra keys are `bad_args`. |
| A10 | The server clock is set back | There is still at most one row per account and Reno day, and nothing is paid twice for a day. A clock set back to a day on which an account had no gift can produce that day's gift. |
| A11 | ECON off, restarted or refusing while a Wolf Bucks gift is being opened | That gift stays held with its fixed contents (`try_later`) until `SEASON_OPEN_END_MS`; the gifts behind it still open. With ECON not attached at a gift's first open, only a Sleigh Bell can be drawn. |
| A12 | A script predicts the contents | The draw uses the server's `crypto.randomInt` at the first open; nothing about it is sent before. |
| A13 | Pretending to be near Santa to farm greetings | Greetings are client-only text and give nothing. |
| A14 | The payment lands in another wallet | ECON refuses unless its holder for that connection is the account `pid` the gift row belongs to. |
| A15 | The ledger already holds another amount for that day (a row lost and drawn again) | Nothing more is paid; the player is told the amount on the ledger. |

## 9. Frame cost budget

One lazy chunk (`src/season`), fetched only when the build switch is on and only after the first playable frame,
like `src/xmas`. A build without the switch has no reference to the chunk in the page and never fetches it; the
bundler still writes the chunk's file (37 kB) to the output folder, where nothing points at it. Budget, measured against release 73 on the Quad and on a campus fly-over, desktop 1440x900 and
phone 390x844 with CPU throttling:

| What | Budget |
|---|---|
| Draw calls, sleigh nearer than 300 m | at most 4: sleigh and Santa (one merged mesh), nine reindeer (one instanced mesh), glow (one sprite), night trail (one mesh) |
| Draw calls, sleigh farther than 300 m | at most 2: one merged low-detail silhouette, glow |
| Triangles | at most 7,000 near, at most 500 far |
| Gift box while one exists | at most 2 more draw calls, at most 400 triangles |
| Lights, shadow casters, fetched textures, fetched models | 0 (one 64 px glow texture drawn on a canvas at install) |
| Work per frame | one path lookup, nine instance matrices, no allocation; the catch test and the offer's check 4 times a second |
| Chunk size | at most 40 kB minified (16 kB gzip), no style sheet; the model is geometry written in code, with no fetched file |
| p95 frame time | not worse than release 73 beyond run-to-run noise, phone and desktop |

The far silhouette and the glow are drawn with fog off, so Santa stays visible from anywhere on campus with open
sky; the near model takes the scene's fog like everything else. The model is drawn 1.5 times life size for the same
reason, and past 300 m the silhouette grows with distance (up to 2.5 times from 750 m on), so it stays a shape one
can find in the day sky. At night the glow is a soft halo near (opacity 0.28) and a brighter dot far away (0.70);
the trail is 0.8 m wide and 25 m long.

Server: one pass over the connections that said hello per second; one database read per connection per Reno day
(the answer "has today's row" is kept per connection, dropped when the day or the identity changes); one insert per
account per day.

## 10. Sound

Sleigh bells are synthesised with WebAudio (no sound file). The game has no mute setting today, so the rules are:

- no sound before a real (trusted) tap, click or key press on the page;
- no sound while the page is hidden (`visibilitychange` and `pagehide`), and none after Santa is removed;
- the audio context is only used while its state is `running`; `suspended` and `interrupted` are silence;
- silence whenever `engine.settings.sound === false` (read at every jingle; this is the seam a future mute setting
  uses);
- the season keeps nothing in browser storage, for sound or anything else.

## 11. Client pieces

| File | Does |
|---|---|
| `src/season/switch.js` | `VITE_SEASON_SANTA === '1'`, and `?santa=0` to switch it off for before/after frames |
| `src/season/core.js` | what the browser knows (clock, phase, box, gifts held) and what it asks; no drawing, no storage |
| `src/season/index.js` | install: frames in, pose each frame, the box, the greeting click, dispose |
| `src/season/model.js` | the sleigh, Santa, reindeer, far silhouette, glow, trail, gift box and parachute |
| `src/season/bells.js` | the bells and the rules of section 10 |
| `src/season/offer.js` | when a held gift is offered for opening, and what the offer says |
| `src/season/dev/preview.html`, `preview.js` | a page that shows the model alone (dev server only; not in the build) |

Everything the client holds is dropped when the connection is lost and at every sign-in or sign-out, and asked for
again; answers to requests made under the previous identity are ignored.

The offer to open a gift is the HUD's own dialogue box (`ui.showDialogue` with an action button), not a part of
this feature's own: that box has a place at every page size, and the rest of the HUD already makes room for it. The
feature adds no element and no style sheet to the page. (A first build had a floating pill at the place of the
Christmas prompt; a sweep over page sizes showed it over the quest card, the chat lines, the snowball button and
the broom's key hints, so it was replaced; see the drift record.) The offer comes up only when the player holds a
gift, plays, is on foot, has stood still for 0.8 s, and the HUD shows no dialogue, conversation box, modal, game
window, chat typing, Talk prompt or Christmas prompt. Its button asks the server to open one gift and closes the box; the answer is a
toast. The box's own "Done", Esc, or walking 9 m away keep the gift; the offer returns after five minutes. An offer
on screen is closed when nothing is held any more or the sign-in changes, and never closes another talk's box.
Limits that are the dialogue box's own: in a desktop window narrower than 749 px it has no room for any talk, and
on a small phone held sideways (640 px wide) it is 156 px wide, so the card reaches over the top of the page while
its buttons stay reachable.

The greeting is a toast. The shared conversation box (`src/npcdialog`, on main since this work was rebased) closes
when the player moves 7 m, and a rider beside the sleigh moves 10 m every second, so a box would vanish at once.
Moving the offer to open a gift from the HUD's dialogue box to that conversation box is a follow-up; while a
conversation box is open no offer comes up.

## 12. Files touched

New: `shared/season.js`, `shared/season.test.mjs`, `server/season/index.js`, `store.js`, `purge.js`, their tests,
`src/season/*` (section 11) and tests, `tools/qa/santa-qa.mjs`, `tools/qa/santa-offer-sweep.mjs`, this file, its REVIEW and DRIFT files and the QA
stills and numbers in `docs/designs/santa-sleigh/`.

Lines in files this change does not own (each named in the pull request):

| File | Change |
|---|---|
| `server/index.js` | the start-up purge; attach the module when `SEASON_SANTA=1`; close it at shutdown |
| `server/econ/store.js` | `'season_gift'` added to `LEDGER_KINDS`; one prepared statement; one function `seasonGiftInTx(holderId, silver, note)` (pays once per holder and note, at most 25) and its export; one import |
| `server/econ/index.js` | one API method `seasonGift(conn, pid, silver, note)`: the connection's current holder must be the account `pid`, then the store call, then the usual state push |
| `src/net/index.js` | `season_` added to the frame prefixes `sendExt` lets through (only in a build with the switch) |
| `src/main.js` | the lazy import, after `src/xmas` |
| `deploy/public-build.env`, `deploy/pack.sh` | `VITE_SEASON_SANTA=1`, and the key in the allowed list |
| `package.json` | the new test files in `npm test` |
| `server/README.md`, `docs/night/integration/SWITCHES.md` | the two switches |
| `docs/oss/public-exclude.txt` | the review record, the drift record and the QA stills stay out of the public export |

## 13. Phases

1. Shared maths and data (`shared/season.js`) with tests.
2. Server: store, module, ECON seam, tests.
3. Client: model, bells, the offer to open, core, install; unit tests.
4. QA on a real GPU: stills day and night, desktop and phone; frame-time table against release 73; a scripted
   catch and open against a test server.
5. Reviews, drift check against this file, pull request.

## 14. Test plan

Unit (`npm test`, with defaults and with `CREDITS_120=1 STORY_ENABLED=1 SEASON_SANTA=1`):

- path: closed, one speed within 1 %, same answer for the same time, period wrap, times before the path epoch;
- every drop point is outside every building footprint by at least 5 m, outside water and at most 120 m from the
  loop; a real-browser walk reaches a box (below);
- `rollGift`: each rng value maps to the documented row; never more than 25 WB; with `wb: false` only the bell;
- frame checks: extra keys, wrong types, long frames;
- store: the schema refusal (file untouched); each state change; each lifetime row of section 7 on the sweep and on
  read; the account sweep, including an account store that throws; the start-up purge;
- module, with a stand-in hub and clock: one drop per account per day over two tabs, a reconnect and a restart; a
  point between two passes; a stalled server; the last half hour of a day; visitor flow; identity change in both
  directions with a box on the ground; catch too far, during the fall, twice; open for each outcome; ECON absent,
  refusing, throwing, and already-paid after a simulated crash; a stuck gift not blocking the next; phase changes at
  `SEASON_END_MS` and `SEASON_OPEN_END_MS`; rate limit; nothing sent to a connection that never said hello; no
  account id in any log line;
- ECON seam: `season_gift` pays once per holder and note, at most 25, what fits under the wallet maximum, keeps
  ECON's invariant check clean, and the existing ECON suites stay green;
- client: clock offset, state handling across reconnect and identity change, the catch and open requests, the
  bells' rules of section 10 one test per rule, the offer's rules (when it comes up, what its button does, when it goes away), budgets of section 9 counted from the
  built scene.

Real browser (Metal GPU, desktop 1440x900 and phone 390x844; `tools/qa/santa-qa.mjs`): no page or console errors;
stills of Santa by day and by night from beside the sleigh, from the ground under the loop and from the far end of
campus; the greeting with a real click or tap on the sleigh; the box falling, on the ground and the offer; a catch
and an open with a real click (desktop) and a real tap (phone) on the offer's button, then the gift row and the
ledger row read back from the test server's files; p95 frame time before and after on the Quad and on a fly-over.
`tools/qa/santa-offer-sweep.mjs` sets every page width and height the HUD's style sheets switch at, for a mouse page
and a touch page, in the calm HUD and the older one, and checks at each that the offer's card and button are inside
the page with nothing over the button.

## 15. Implementation plan

| Step | Owner | Output |
|---|---|---|
| 1 | lead | `shared/season.js` + tests |
| 2 | lead | `server/season/**` + tests, the ECON seam lines, `server/index.js` |
| 3 | first builder | `src/season/model.js` + test: `createSantaVisual({quality})` -> `{root, update(pose, timeSec, night, camPos), stats, dispose}`; `createGiftVisual()` -> `{root, update(pos, fall, timeSec, night), stats, dispose}` |
| 4 | second builder | `src/season/bells.js` + test: `createBells({engine, doc, win})` -> `{update(distance), stop(), dispose}`; (its pill, `prompt.js` and `season.css`, was replaced by `offer.js`, written by the lead) |
| 5 | lead | `src/season/core.js`, `index.js`, `switch.js`, `src/net/index.js`, `src/main.js`, deploy switch files, docs |
| 6 | lead | QA tools, stills, frame-time table |
| 7 | reviewers | two model families that did not write the part, per part |
| 8 | lead | drift file, export dry run, pull request |

Steps 3 and 4 start as soon as step 1 exists; their files are disjoint from everything else.

## 16. Open questions for the owner

Built as written above; each answer can change it without touching the rest.

1. **Random contents or the same for everyone?** The contents are drawn by weight and only the plain list is shown
   (the brief's rule). Both cold readers said a hidden-weight draw can read as a loot box even though nothing is
   bought. Alternatives that cost one constant each: every gift holds the same thing; or the exact chances are shown.
2. **What is a Sleigh Bell for?** Today it is a count that ends with the season's data on 2027-02-07. If bells
   should become pieces of the Christmas clothing set, that set has to read the count before that date, or the
   bells need a lasting home.
3. **Sound without a mute.** The game has no mute setting. The bells are quiet, stop when the page is hidden and
   obey a future `settings.sound`; the alternative is to ship them off until a mute exists.
