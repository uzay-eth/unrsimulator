# The Broom Master: broom woods and +0..+9 upgrades

Status: revised after the cold review (`broom-master-REVIEW.md`), 2026-12-08; brought in line with the code at the
drift check (`broom-master-DRIFT.md`), 2026-12-09.
Switches: server `BROOM_UPGRADES=1`, client build `VITE_BROOM_UPGRADES=1`.

## 1. Problem

Every player rides the same broom, and it never changes. Wolf Bucks (WB), the game's only money, are earned but never
spent on anything a player keeps wanting: on the live server 500 WB have been paid out and 0 burned. Hunt finds (leaves,
pebbles, cones, cranes and four rare kinds) pile up in the Collection with nothing to do after a quest.

This feature gives the broom a long, visible road: six brooms of Nevada woods, each of which can be upgraded from +0 to
+9 by a Broom Master on the Quad. Each press of "+" costs WB and finds, has a chance shown before the press, and may
fail. At +4, +7 and +9 the broom glows more. It is the game's main WB sink and gives the Collection a purpose.

Out of scope for this version: trading brooms between players, selling a broom back, any real-money path (there is
none: WB cannot be bought or cashed out), and any race, quest, reward or score that reads a broom's level. The only
things a level changes are the glow and the two small flight numbers of section 3.3.

Words used below:

- **Holder**: the server's record of one player's progress and wallet: an account (signed in) or a guest (a browser
  that has not signed in). Holder ids are never reused.
- **The economy**: the existing server module that owns the wallet and its append-only ledger. Its code calls WB
  "silver", which is why one refusal code is `not_enough_silver`.
- **Held**: the economy starts only after its start-up checks pass; until then it is "held" and answers nothing.
- **The hunt**: the existing module that places finds on campus and keeps each player's finds (its own database).
- **Simulated students**: characters the server moves around campus so it never looks empty. Some of them fly.
- **Release 73**: the build that is live today, the baseline for every before/after number here.

## 2. Player loop

1. The player walks to the Broom Master on the Quad and presses E (on a phone: the Talk button). A panel opens. It
   cannot open while flying ("Land first"), and it closes by itself when the player takes off and when the sign-in
   changes. While it is open the game's "talk to" hint and Talk button are hidden.
2. The panel shows the player's brooms, their WB and the finds they hold. For the selected broom it shows the next
   step: the price in WB, the finds it takes, and the chances, which add up to 100%: **goes up**, **stays**, and from
   +7 **drops one level** (below +7 the panel says "cannot drop at this level" instead of a third number). A link
   opens the full odds table (every row of section 3.2).
3. The player presses **+**. The server charges the price, rolls, and answers. The panel plays a short strike at the
   workbench and shows the result with the numbers rolled ("Needed 40.00 or less, rolled 61.28").
   - Up: the broom is one level higher.
   - Stays: nothing changes, and the next try at this level is 2 points likelier ("the Master's patience").
   - Drops: only possible at +7 and +8; the broom loses one level. A broom is never destroyed and never loses more
     than one level per press.
   The + button is disabled from the press until its answer arrives.
4. The player can buy another wood from the Master (WB plus finds), and choose which owned broom to ride: in the
   panel, and from the Bag's broom slot.
5. In the air, everyone nearby sees the wood and its glow.

Everyone owns the starter broom (Ponderosa Pine, +0) without doing anything.

**Signed-in players only.** A guest can open the panel and read every price and chance, but buying, pressing + and
choosing a broom need a sign-in ("Sign in and the Master will work for you"). Guests ride the plain starter. Reason: a
guest's WB is capped when it is moved to an account at sign-in; broom levels bought as a guest would carry that
value past the cap, once per guest browser. With accounts only there is nothing to carry and nothing to merge.

## 3. Numbers

All numbers live in one file, `shared/broom.js`; the server charges and rolls from it, the panel shows from it and the
sim reads it. Chances are stored in basis points (10000 = 100%).

### 3.1 Woods

Looks only: a wood changes no flight number. Each owned broom has its own level.

| wood | to buy | finds for presses from +0..+5 | look |
|---|---|---|---|
| Ponderosa Pine | owned by everyone | Pine Cone | honey-amber shaft, straw bristles (today's broom) |
| Quaking Aspen | 150 WB + 12 Autumn Leaf | Autumn Leaf | chalk-white bark with dark eyes, golden-leaf bristles |
| Utah Juniper | 200 WB + 12 Lake Pebble | Lake Pebble | red-brown shaggy bark, grey-green bristles |
| Big Sagebrush | 250 WB + 12 Paper Crane | Paper Crane | silver-grey twisted stem, pale sage bristles |
| Curl-leaf Mountain Mahogany | 500 WB + 3 Brass Compass | Pine Cone | very dark red-brown, short stiff dark bristles |
| Great Basin Bristlecone Pine (rare) | 900 WB + 6 Stargazer Lens | Lake Pebble | pale gold weathered wood with a spiral grain, short bottle-brush bristles |

- A press from +0..+5 takes common finds of the wood's own kind (the third column).
- A press from +6, +7 or +8 takes **rare finds of any one kind**, the player's choice among Silver Feather, Stargazer
  Lens, Brass Compass and Old Postcard. The panel preselects the kind the player holds most of.
- A purchase or a press always takes finds of exactly one kind.

How many finds exist: about 40 spots of each common kind, each pickable once a day; 6 spots of each rare kind (24 in
all), each pickable once a week.

### 3.2 Upgrade steps

| press from | WB per press | finds per press | goes up | a miss drops one level |
|---|---|---|---|---|
| +0 | 15 | 2 common | 95% | never |
| +1 | 20 | 2 common | 90% | never |
| +2 | 30 | 3 common | 80% | never |
| +3 | 45 | 3 common | 70% | never |
| +4 | 60 | 4 common | 60% | never |
| +5 | 80 | 5 common | 50% | never |
| +6 | 110 | 1 rare | 40% | never |
| +7 | 150 | 1 rare | 30% | 1 in 3 misses |
| +8 | 220 | 2 rare | 25% | 1 in 2 misses |

- **Patience.** Each miss in a row at the same level adds 2 percentage points to "goes up" for the next press, up to
  +10. The counter (`fails`, 0..5) is stored per broom, stops at 5, and goes back to 0 whenever the broom's level
  changes (up or down). The chance never exceeds 100%: `ok = min(10000, base + 200 x fails)` (at +0 with 3 or more
  misses it is exactly 100%).
- **What the panel shows** for a broom at +8 with 0 misses: up 25.00%, stays 37.50%, drops 37.50%. With `ok` the
  chance to go up and `drop` the table's last column: drops = (1 - ok) x drop, stays = (1 - ok) x (1 - drop).
- **The roll.** The server draws two independent whole numbers r1, r2 in 0..9999 from `node:crypto`. Up when
  `r1 < ok`. Otherwise drop when the step has a drop chance and `r2 < drop`. Otherwise stay. This is the pure function
  `resolveAttempt(level, fails, r1, r2)`.
- **The roll as shown.** The panel shows `(r1 + 1) / 100` against `ok / 100`: "Needed 40.00 or less, rolled 40.00" is
  a success (r1 = 3999) and "rolled 40.01" a miss (r1 = 4000), so the sentence and the rule agree at the boundary.
- The price is charged on every press, whatever the result.

### 3.3 What a level does

| level | glow | top speed | reaches top speed |
|---|---|---|---|
| +0..+3 | none | +0% | +0% to +6% faster |
| +4..+6 | faint glow on the bristles and bands | +1%, +1%, +2% | +8% to +12% |
| +7, +8 | glow and a soft trail in flight | +3%, +4% | +14%, +16% |
| +9 | bright glow and a sparkle trail | +5% | +18% |

- Flight has no stamina or flight-time limit today, so "comfort" is acceleration only: `accelMul = 1 + 0.02 x level`.
- Speed: `speedMul = 1 + SPEED_BONUS_PCT[level] / 100`, applied to the client's cruise (11.2 m/s) and dash
  (16.5 m/s) targets. The one named line is `SPEED_BONUS_MAX_PCT = 5` in `shared/broom.js`.
- **No server speed number changes.** Dash at +9 is 16.5 x 1.05 = 17.325 m/s. The flight model's existing hard cap
  (`FLY.MAX_H_SPEED` = 17.4 m/s) and the server's movement budget (`MAX_SPEED` = 18 m/s in `shared/protocol.js`,
  enforced by `server/core/movement.js`) stay exactly as they are. A test pins
  `DASH_SPEED x (1 + SPEED_BONUS_MAX_PCT/100) <= MAX_H_SPEED < MAX_SPEED`, and flies a +9 broom through the server's
  mover with zero corrections. The server allows every player 18 m/s whatever broom they ride, so an upgrade can never
  go faster than the anti-cheat already permits anyone.

### 3.4 What the sim says

`node tools/broom-sim.mjs --runs 200000 --seed 1` (the server's own tables and roll, a seeded generator).

One broom from +0, with nothing else limiting the player:

| to | presses: mean / median / 90% / 99% | WB: mean / median / 90% / 99% | common finds (mean) | rare finds (mean / median / 90%) |
|---|---|---|---|---|
| +4 | 4.8 / 5 / 6 / 8 | 139 / 125 / 200 / 265 | 12 | 0 |
| +7 | 10.7 / 10 / 14 / 18 | 652 / 610 / 945 / 1,340 | 29 | 2.4 / 2 / 5 |
| +9 | 26.4 / 22 / 45 / 79 | 3,098 / 2,455 / 5,880 / 10,845 | 29 | 21.8 / 17 / 44 |

Three players over 12 weeks, finds counted per kind as the server counts them. What each earns is an assumption
(nobody has played this yet): WB from 150 a week up to today's ceiling of about 860 a week; finds as listed. Each
presses + whenever they can pay. Two ways to play: take one broom to +9 before buying the next wood, or buy the next
wood once a broom is at +7.

| player (a week: WB, each common kind, rare finds) | plan | WB burned a week | first +4 / +7 / +9 (median week) | reached +9 in 12 weeks | woods owned (median) |
|---|---|---|---|---|---|
| casual (150, 15, 2) | one broom to +9 first | 144 | 1 / 4 / not in 12 | 33% | 1 |
| casual (150, 15, 2) | next wood at +7 | 146 | 1 / 5 / not in 12 | 0% | 3 |
| regular (400, 40, 5) | one broom to +9 first | 394 | 1 / 2 / 7 | 83% | 2 |
| regular (400, 40, 5) | next wood at +7 | 373 | 1 / 2 / not in 12 | 0% | 5 |
| dedicated (860, 100, 12) | one broom to +9 first | 852 | 1 / 1 / 3 | 99% | 4 |
| dedicated (860, 100, 12) | next wood at +7 | 853 | 1 / 1 / 10 | 85% | 6 |

Reading:

- The feature mints **0 WB**. It can absorb nearly everything a player earns (93% to 99% in the sim, where players
  spend on nothing else): 144 to 853 WB burned per player per week across these players.
- The first glow (+4) comes in the first week for everyone. The trail (+7) takes a casual player about a month and a
  regular player two weeks. +9 is a goal of weeks to a semester, and is paced by WB and by rare finds together (about
  22 rare finds on average, 44 for 1 broom in 10).
- The tail is long by design: 1 broom in 100 needs more than 10,845 WB to reach +9.

## 4. Data model

Two tables and a marker, in the database that already holds the wallet (`year.sqlite`; despite its name nothing in it
rolls over or expires with a school year), so a charge, its roll and the new level commit in one transaction. Created
by this module on its first start. The feature has never been released, so there is one schema and no upgrade chain: a
stored `schema_id` other than `broom-1`, or a `broom_*` table that does not match, makes the module log one line, stay
closed and write nothing.

```sql
CREATE TABLE broom_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;      -- ('schema_id', 'broom-1')
CREATE TABLE broom_owned (
  holder INTEGER NOT NULL,                 -- holders.id of an account (ids are never reused)
  wood   TEXT NOT NULL,                    -- a WOODS id
  level  INTEGER NOT NULL DEFAULT 0 CHECK (level BETWEEN 0 AND 9),
  fails  INTEGER NOT NULL DEFAULT 0 CHECK (fails BETWEEN 0 AND 5),
  at     INTEGER NOT NULL,                 -- last change, ms
  PRIMARY KEY (holder, wood)) WITHOUT ROWID;
CREATE TABLE broom_equipped (holder INTEGER PRIMARY KEY, wood TEXT NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID;
```

- Brooms are kept until the account is deleted. Nothing resets them.
- The starter (pine +0) needs no row: a holder without a `pine` row owns pine at +0, and a holder without a
  `broom_equipped` row rides pine. The pine row appears with its first press.
- Only account holders ever get rows (section 2), so a guest signing in has nothing to carry or merge.
- There is no attempt log of our own. Every press and purchase burns WB, so each one is a row of the economy's
  append-only ledger with kind `broom` and a note that records the whole event, for example
  `up aspen 7 stay 6127/3000 8120/3333 lens` (wood, level before, result, r1/needed, r2/drop chance, find kind) or
  `buy aspen`.
- No names, emails, addresses or message text are stored or logged.

**Forgetting.** When an account is deleted, its holder row goes and this module's rows for that id can no longer be
reached by anyone. A sweep deletes them: `DELETE ... WHERE holder NOT IN (SELECT id FROM holders)`. It runs only while
the module is open (section 5), 10 minutes after start and every 10 minutes, and does nothing when `holders` has no
rows at all (a database that is not there yet must not look like "everyone was deleted").

## 5. Server authority

The module is `server/broom/` (attached when `BROOM_UPGRADES=1`). It hooks the connection like the other feature
modules do and owns the `broom_*` message family.

**Open or closed.** The Master is open only when all of these are true, checked at every message: the year and economy
modules are attached and the economy is not held, the hunt module is attached (it is what takes finds), and the store
opened with schema `broom-1`. `broom_cfg {on}` says which, at join and again within 5 s of a change. Closed changes
nothing: every action answers `closed`, no table is written, everyone is drawn on the plain starter broom.

**Whose brooms.** The holder of a connection is the economy's own answer (`holderFor(conn)`: the holder the player's
progress is under, only while it matches the connection's current sign-in; right after a sign-in or sign-out it is
null until the server has re-bound the connection). Each socket that has sent a broom message (a page says
`broom_hello` once per socket, as soon as its code has loaded) remembers what its last state was for. Before handling
any broom message, after every holder change the server announces, and once a second, such a socket whose holder
differs gets a fresh full state first. A socket that never sent a broom message (an old page, another client) is sent
no state at all. The client keeps no broom state of its own: each `broom_state` replaces everything it knew, and it
forgets the state when its socket goes or its sign-in changes.

`broom_state` is one of:

| state | when | the panel |
|---|---|---|
| `{ok:true, eq, owned:{<wood>:{lv,f}}, wb, finds:{<kind>:n}}` | an account holder, open | everything works |
| `{ok:false, why:'guest'}` | a guest holder | prices and chances readable, actions say "sign in" |
| `{ok:false, why:'wait'}` | no holder yet (sign-in or sign-out being applied) | "Still loading your save" and asks again |
| `{ok:false, why:'closed'}` | the Master is closed | "The Broom Master is away" |

**Messages** (JSON, at most 256 bytes, 2 a second per connection with a burst of 4; `req` is 8..29 of `[A-Za-z0-9_-]`):

| client sends | server does |
|---|---|
| `broom_hello {}` | answers `broom_cfg` and then `broom_state`, always (sent once per socket when the client's code has loaded, and when the panel opens) |
| `broom_buy {req, wood}` | charges the wood's price, adds the broom at +0 |
| `broom_up {req, wood, lv, fails, kind}` | one press; `lv` and `fails` are what the player was shown, `kind` the find kind to pay with |
| `broom_equip {req, wood}` | rides an owned wood (free; `req` only labels the answer) |

| server sends | when |
|---|---|
| `broom_cfg {on, v:1}` | at join; when open/closed changes |
| `broom_state ...` | on hello, after every action (to every tab of the holder), on a holder change |
| `broom_result {req, ok:true, act, wood, from, to, outcome, r1, need, r2, drop, kind}` or `{req, ok:false, code, ...}` | the answer to buy, up, equip |

Refusal codes: `closed`, `wait`, `guest`, `rate`, `bad_args`, `flying`, `not_owned`, `owned`, `max_level`, `stale`
(the level or misses the player was shown are not the stored ones; nothing is charged and a fresh state follows),
`not_enough_silver`, `no_finds` (with `kind`, `need`, `have`), `stale_req`, `internal`.

**One press, in order** (all synchronous; Node runs no other message in between):

1. Checks that read no broom state: open, an account holder, the connection's rate, the shape of the message.
2. The economy's `spendFor(conn, "bm_" + req, fn)` is called. It applies what every economy action gets: the holder
   rule above; the economy's own per-holder start-up step (it settles anything the holder is still owed before the
   holder may act, and refuses if it cannot); the holder's rate bucket; and the request replay: **a request id that
   already committed returns its stored result here and `fn` does not run**, so a retry after a lost answer gets the
   same result whatever the broom looks like now, with no second charge and no second roll.
3. Otherwise `fn` runs inside the economy's transaction, in a savepoint that is rolled back on any refusal:
   a. not flying; the wood is owned (pine always is); the level is below +9; `lv` and `fails` equal the stored ones
      (else `stale`); `kind` may pay for this press; the hunt bag holds enough of it (else `no_finds`); the wallet
      holds the price (else `not_enough_silver`), so a press that cannot be paid draws no numbers;
   b. draw r1 and r2 and apply `resolveAttempt` (nothing of the roll leaves the server unless step 4 commits);
   c. `spend(wb, note)`: it checks the wallet again and refuses `not_enough_silver`; otherwise writes the ledger row
      (the note carries the roll) and lowers the wallet;
   d. write the broom row; return the result.
4. The transaction commits. Only then are the finds taken from the hunt bag (`hunt.takeItems`, all or none, in the
   hunt's own database). No other message can run between step 3a's count and this take.
5. `broom_result` to the sender, `broom_state` to every tab of the holder; the economy pushes its own state.

A purchase is the same with "add the broom at +0" in place of the roll. Equip is one write with no charge; it is
refused while flying and is not stored for replay (doing it twice changes nothing).

**Failure table.**

| what fails | WB | finds | broom |
|---|---|---|---|
| any refusal, a throw inside the transaction, a failed commit | unchanged | unchanged | unchanged |
| the process dies after the commit, before the finds are taken | charged | kept by the player (at most one press's finds) | changed as rolled |
| the take fails after the commit (the hunt's database cannot be written) | charged | kept by the player; logged with kind and count | changed as rolled |
| the answer is lost; the client retries the same `req` within 7 days | charged once | taken once | the stored result is replayed |
| the same `req` between 7 and 400 days later | nothing: refused `stale_req` (the economy keeps a marker for 400 days) | | |

A client never re-sends an id after it got an answer; ids are random (16 characters) and made per press. The client
allows one action at a time. An action with no answer after 6 s is sent once more with the same id on the same socket;
after 12 s, or when the socket goes, the client stops waiting and shows `timeout` (a code of the client only, the
server never sends it), then asks for a fresh state. It never sends an id again on another socket: whether that press
happened is read from the fresh state.

**What others see.** The existing broom relay tells nearby players that someone is flying. With this feature its
"on" frame gains two optional fields, `{t:'broom', id, on:true, w, lv}` (wood index 0..5 and level), left out for the
plain starter at +0, so frames for plain brooms and for a server with the switch off are byte-identical to today's.
Old clients ignore the fields. The skin is the equipped broom of the connection's holder at that moment; if the holder
changes in the air the frame is sent again. Simulated students ride pine, aspen, juniper or sagebrush at +0 (chosen
by their id), never the two costly woods and never a glow.

**The economy seam** (the only lines outside this module's own folders that touch money):

- `server/econ/store.js`: `'broom'` added to `LEDGER_KINDS`; a new `spendInTx(holderId, silver, { note })` that
  refuses a retired holder, a non-positive or non-integer amount and `not_enough_silver`, and otherwise writes one
  ledger row of kind `broom` with a negative amount. It accepts no other kind.
- `server/econ/index.js`: the api gains `holderFor(conn)` and `spendFor(conn, req, fn)` as described above.

Every WB this feature moves is one such ledger row, so the economy's hourly invariant check (wallet equals the sum of
its ledger rows) covers it, and its admin report lists the burns under `broom`. This feature never grants WB or items.
`node server/broom/report.js <year.sqlite> [--weeks 8]` reads the same rows (the database opened read-only) and prints,
per week, the WB burned, the presses by result, the purchases and what one spending player burned (mean, median, most),
then how many brooms stand at each level; counts only, no holder ids.
The economy's request table is one table for all holders; an id stored for another holder is refused (`wait`), and a
stored result that is not a broom result (an economy request that used a `bm_` id) is answered `bad_args`.

## 6. Abuse cases

| attempt | what stops it |
|---|---|
| Edit the client to claim a level, a wood or a cheaper price | The client sends only a wood id, a find kind and what it was shown; prices, odds, the roll and the level are the server's. Others see the server's skin, not the client's claim. |
| Replay or double-send a winning or losing press | Request ids are stored with their result in the economy's request table; a repeat returns the same result and charges nothing. |
| Retry until the roll is good | The charge and the roll are in one transaction; the roll is only ever sent after its charge committed. |
| Two tabs pressing at once | One process, synchronous handlers: the presses run one after the other. The second is refused `stale` if the first changed the level or the misses. If the first changed neither (a "stay" at 5 misses), the second is an honest press on exactly what it was shown, and is charged like any other. |
| Press without the finds, or pay twice with the same finds | The count is checked inside the press and the take follows its commit with nothing in between; the hunt's take is all-or-none. |
| Fly faster with a +9 | The server's speed budget is unchanged and the same for everyone (section 3.3). |
| Farm on many guest browsers and pour it into one account | Guests cannot buy or press. Guest WB moved to an account at sign-in stays under the economy's existing cap. Finds are different: the hunt moves a guest's finds into the account at sign-in with no cap of its own (its existing rule, not changed here), so several guest browsers can gather finds faster than section 3.4 assumes. Every press and purchase still costs WB, which only the account earns, so WB stays the limit on how fast a broom rises. |
| Upgrade from far away with a scripted client | Allowed: the server does not check the distance to the Master. No money rule depends on it, and a position check that goes wrong when the Master is moved would refuse honest players. Decided, and pinned by a test, not an oversight. |
| Flood the server | 256-byte frames, 2 messages a second per connection, plus the economy's per-holder bucket for anything that spends. |
| Read another player's brooms | State goes only to the holder's own sockets; others get the wood and level of flyers within the existing 150 m relay radius, nothing else. |

Safety note: this is a chance mechanic, so it stays inside these fences: WB cannot be bought with real money or cashed
out, every chance is shown before the press and in a full table, the numbers rolled are shown after, a broom is never
destroyed, and patience bounds a bad streak.

## 7. Frame-cost budget

Measured on the Quad and on campus, phone-throttled and desktop, against release 73 with the same script: p95 frame
time after must be no worse than before (three runs each, compare medians; a difference inside 3% or 0.3 ms is noise).

| item | budget |
|---|---|
| A plain broom (+0..+3), any wood | 2 draw calls, as today. Each wood's geometry is built once, on first sight (lazily), and shared. |
| Glow at +4 and up | 0 extra draw calls for the glow itself: a shared material per glow tier with a stronger emissive colour. No lights, no post-processing, no shadows from effects. |
| Trails and sparkles (+7, +9) | Instanced like today's wind streaks: at most 2 extra draw calls for all flyers together, 0 when no such broom is in view. At most 8 trails drawn at once (nearest first). |
| Textures | None new, or one generated in code of at most 64 x 64. No fetch, no new asset file. |
| The Master and his workbench | The NPC uses the existing character system; the workbench is at most 3 draw calls and under 3,000 triangles, drawn only near the Quad. |
| The panel | DOM only, built on first open, no work per frame while closed. |
| Network | Nothing per frame. 2 small fields on a frame that already exists; one state frame per action. |
| Bundle | `src/broom` is a lazy chunk, absent from a build without `VITE_BROOM_UPGRADES=1` (51.7 kB, 19.5 kB gzip, plus 23.4 kB of CSS, when present). One file of it, the table of wood looks (`woods-look.js`, 10.3 kB, 3.7 kB gzip), is read by the broom's drawing code and so travels with the flight code in every build that has broom flight; with the switch off nothing is drawn from it. |

## 8. Client

- `src/broom/` (lazy chunk): `client.js` (the state from the server, requests), `panel.js`, `panel-model.js` and
  `broom.css` (the Master's panel and what it says), `picker.js` (the list of owned brooms; mounts in the panel and
  in the Bag's broom slot), `bag-slot.js` and `slot.css` (the Bag's slot), `npc.js` and `stall.js` (the Master and
  his workbench at the fallback spot), `woods-look.js` (colours and shape numbers per wood), `install.js` (wiring),
  `hud.css` (hides the talk hint under the open panel), `index.js` (the entry), `dev/` (two pages for stills, not
  part of any build).
- The engine api gains `api.broom`:
  - `openBroomMaster()`: opens the panel (or says "Land first" / "The Broom Master is away"). This is the generic
    hook for whoever places the Master in the world.
  - `setExternalMaster(true)`: tells this module that another module has placed the Master; the fallback NPC is
    removed. A module that loads first may set `api.broomMasterExternal = true` instead.
  - `mountBagSlot(element)`: draws the equipped broom as a slot that opens the picker; returns `{ dispose }`.
  - `skin()`: the local player's `{ wood, level }`.
  - `closeBroomMaster()`, and the read-only `panelOpen`, `active` (the server says the Master is open) and `state`.
- The Bag seam: the Bag has one empty, hidden row after Joe's (`.econ-inv-extras`) and announces each opening with a
  DOM event, `econ-bag-open` (bubbling, `detail.extras` is the row). This module listens for it and mounts the slot
  there. A build or a server without the Broom Master leaves the row empty and hidden.
- While the Master stands at his fallback spot, the map's place search lists "Broom Master" (also found as "Broom
  upgrades", "Broom workbench", "Brooms").
- The client reaches the server through the existing extension sender, which now also lets `broom_` messages pass in
  a build with the switch on (`src/net/index.js`).
- The fallback spot is on the Quad lawn, within 25 m of its centre, on walkable ground clear of the snow forts.
- `src/fly/`: `createBroomVisual(look, skin)` and `visual.setSkin(skin)` draw a wood and its glow tier; the flight
  model takes `speedMul` and `accelMul`; remote flyers are drawn with the skin from the relay frame.
- With the server closed or the build switch off, nothing of this exists on screen and flight is exactly today's.

## 9. Files touched

New: `shared/broom.js`, `shared/broom.test.mjs`, `tools/broom-sim.mjs`, `server/broom/{index,store,report}.js`,
their tests and `testkit.js`, `src/broom/*`, `tools/qa/broom-*.mjs` (stills, the in-game check, frame times),
`docs/designs/broom-master*.md`.

Changed, own area: `src/fly/{broom,vfx,index,physics}.js`, `src/fly/fly.test.mjs`.

Changed, shared or another area (each kept to the lines named in the pull request): `server/econ/store.js` and
`server/econ/index.js` (the seam in section 5), `server/fly/index.js` (the two skin fields), `server/index.js` (attach),
`src/main.js` (lazy import), `src/config.js`, `src/net/index.js` (the `broom_` prefix), `src/econ/inventory.js` (the
Bag's empty row and its opening event), `package.json` (test glob), `deploy/pack.sh`, `deploy/public-build.env`,
`docs/PROTOCOL.md`, `docs/night/integration/SWITCHES.md`. The preload list (`tools/perf/preload.mjs`) and
`deploy/test/*` needed no change: the chunk is fetched only with broom flight, which a URL can switch, so it gets no
early hint, and the build's own hint and settings checks pass as they are.

## 10. Phases

1. Rules and sim (`shared/broom.js`, the sim, their tests).
2. Server: store, messages, the economy seam, the skin relay, tests.
3. Client state and flight hookup (speed, acceleration, skins for local and remote flyers).
4. Looks: six woods, three glow tiers, trail and sparkle.
5. The panel and the picker.
6. The Master, his workbench, the fallback spot, the Bag slot.
7. Integration, real-GPU QA stills and frame times, reviews, drift check.

Each phase leaves `npm test` green with the switch off and on.

## 11. Test plan

- **Rules** (`shared/broom.test.mjs`): the shown chances add up to 10000 for every level and miss count, including
  +0 with 5 misses (exactly 100% up); the roll's boundaries (r1 = ok - 1 and ok; r2 = drop - 1 and drop) and the
  shown roll at the same boundaries; a broom never leaves 0..9, never drops from below +7, never drops more than one;
  patience caps at +10 points and resets on a level change; which find kinds may pay for which press; the speed line
  (section 3.3); the sim's seeded tables match the numbers in section 3.4.
- **Store**: schema creation, the refusal of another schema id or a changed table, the starter without rows, the
  sweep (deleted holder: rows go; closed module or empty `holders`: nothing is deleted).
- **Server, with the real year and economy modules on a temp database and the hunt's two calls stood in by their
  contract** (`server/broom/broom.test.js`), **and once over a real socket with the real hunt module**
  (`server/broom/wire.test.js`: a purchase, a press up, a miss, `no_finds` and `stale`, each against the hunt's own
  bag, the wallet and the ledger): every refusal code; a press with a
  fixed generator for up, stay and drop; the ledger row and note of each; wallet = sum of ledger after a seeded storm
  of 2,000 mixed actions (the economy's `checkInvariants` returns no problem); **a retry of the same `req` after an
  up, after a stay, after a drop, after reaching +9 and after a purchase returns the stored result and charges
  nothing**; `stale` on a second tab; `no_finds` and `not_enough_silver` leave WB, finds and broom unchanged; a throw
  inside the transaction and a failed commit take no finds; a guest gets `guest` and no rows; closed when the economy
  is absent or held, with nothing written; sign-in, sign-out and account switch in every order against the state a
  socket is sent (a socket never gets another holder's brooms); no press, purchase or equip while flying; a press far
  from the Master is accepted (the decision of section 6); `broom_cfg` follows open/closed within 5 s and a changed
  holder gets its state within 1 s (driven by an injected clock).
- **Relay**: frames are byte-identical to main with the switch off and for plain brooms; skin fields for an upgraded
  flyer; re-sent on a holder change in the air; simulated students never show the two costly woods or a level.
- **Movement**: a +9 flight at dash for 60 s through `applyState` at 10 Hz is never corrected.
- **Client** (DOM tests): the panel shows exactly the server's numbers for every step and miss count; two chance rows
  below +7 and three from +7; the + button is disabled without WB or finds and says which is missing, and while a
  press is in flight; state replaced whole on every frame; nothing shown before the first state; the guest, wait,
  closed and "land first" texts.
- **Switch off**: with `BROOM_UPGRADES` unset the server answers no `broom_*` frame and creates no table; a build
  without `VITE_BROOM_UPGRADES` contains no `src/broom` chunk (`src/broom/chunk.test.mjs` pins the one guarded way
  into the folder; the build itself is checked by hand for the pull request).
- **Report** (`server/broom/report.test.js`): WB burned per week and per player, presses by result, purchases and the
  brooms as they stand, read from the ledger; nothing minted; no holder id in the output.
- **Browser, real GPU**: desktop 1440x900 and phone 390x844: buy a wood, press + through a scripted generator to +4,
  +7 and +9, equip from the Bag, fly; 0 page or console errors; stills of the six woods side by side and of
  +0/+4/+7/+9; the frame-time table of section 7. Real pointer and key input, not `element.click()`.
- `npm test` with defaults, and with `CREDITS_120=1 STORY_ENABLED=1 BROOM_UPGRADES=1`; the public build.

## 12. Implementation plan

| part | files | writer |
|---|---|---|
| Rules, sim, server, economy seam, relay, client state, flight hookup, switches, docs | everything not listed below | the lead |
| Woods and glow | `src/fly/broom.js`, `src/fly/vfx.js`, `src/broom/woods-look.js` | builder 1 |
| Panel and picker | `src/broom/panel.js`, `src/broom/picker.js`, `src/broom/broom.css` and their tests | builder 2 |
| The Master and his workbench | `src/broom/npc.js`, `src/broom/stall.js` and their tests | builder 3 |

Frozen interfaces between the parts:

- `createBroomVisual(look, skin) -> { group, setLook, setSkin(skin), update(dt, state), dispose }`, with
  `skin = { wood, level }`; the visual derives its glow tier with `glowTier(level)`.
- `createFlightVFX(ctx).update(dt, flight, isFlying, remoteFlyers, localSkin)`, each remote flyer carrying `skin`.
- `createBroomPanel({ root, client, layers }) -> { open(), close(), isOpen, dispose }` (it also takes `doc`, `win`
  and timers, for tests) and `createBroomPicker({ client }) -> { el, refresh(), dispose }`, where `client` is
  `{ state, cfg, busy, flying(), skin(), on(ev, fn), hello(), buy(wood), up(wood, kind), equip(wood), dispose() }`,
  actions returning a promise of the `broom_result`.
- `createBroomMaster({ engine, api, onTalk }) -> { setVisible(on), update(dt), dispose, pos }`. He joins the game's
  own talk system (the same hint, key and Talk button as any campus character) and calls `onTalk` instead of opening
  a dialogue.

Reviews: each part is read by two reviewers from model families other than its writer's, on the exact final commit.
