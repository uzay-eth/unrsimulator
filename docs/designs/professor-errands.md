# Professor Errands Across Campus

Status: spec v2 (revised after cold reviews by two independent model families and owner decisions).
Switches: server `PROF_ERRANDS=1`, build `VITE_PROF_ERRANDS=1` (both default off; with the switches off, the five professors, the Quad market square, and the economy behave identically to release 82).

## 1. Problem

The five faculty characters (`Prof. Ada`, `Prof. Stellan`, `Prof. Marisol`, `Prof. Whit`, `Prof. Noor` in `src/quadhub/people.js`) currently stand behind two `FACULTY` stalls on the Quad market square and only display department directions and flavour lines. Moving them out to five real campus buildings and turning them into classic RPG-style daily quest givers gives students a clear reason to travel across the UNR campus, rewards campus exploration with player XP and course-progress flavour, and clears the two unused faculty stalls off the Quad square while keeping Rosa, Madame Sierra, Holly, and Elda on the square.

## 2. Player Loop

1. **Find professors at their department buildings.** With `VITE_PROF_ERRANDS=1` (alongside `VITE_QUADHUB=1` and `VITE_ECON=1`), the five professors stand outside the doors of five real UNR buildings across campus (Section 3.1). Both empty `FACULTY` stalls and the bulb strings anchored to them are removed from the Quad square, leaving those two ring spots empty and walkable (`HUB_FREE_SPOTS` in `shared/quad-hub.js` for future Quad attractions). Rosa, Madame Sierra, Holly, Elda, Sam, the Academic Advisor, and the eight campus circle givers remain on the square untouched.
2. **Spot markers in 3D and on the map.** Each professor has a floating quest marker above their head (one instanced draw call) and a matching badge on the minimap and full map:
   - **Gold `!`**: this professor has an available errand for you today (and you hold fewer than 3 active errands, with none active from this professor).
   - **Bright gold `?`**: you have an active errand ready to hand in to this professor (server-computed `ready: true`: incoming delivery addressed to them, or their own `deliver_place`/`check` with `arrived_at` set, or their own `bring` with `findHave >= findNeed`).
   - **Silver `?`**: you have an active errand from this professor still in progress.
   - **Blue faculty badge**: all three daily errands for this professor are done today, or you already hold 3 active errands elsewhere, or the errands server is offline.
3. **Talk and accept.** Approach on foot (land if on a broom) and press `E` / tap Talk / click the professor. The existing conversation box (`src/npcdialog`) opens in that professor's voice, listing:
   - Each eligible **Hand in** choice first (if you hold multiple ready hand-ins for this professor—e.g. two incoming deliveries plus their own ready errand—each appears as its own choice).
   - Your active errand status for this professor (with **Show me the way** and **Abandon errand**).
   - Available daily errands (up to 3 per professor per Reno day), each opening a compact card showing route, distance, quest item (for deliveries), and rewards, with **Accept** and **Show me the way** (pins destination via `api.questGuide.setPin`).
   - Existing **Lessons: ...** department directions and **Talk** lines.
4. **Carry out the errand.** Travel between stops **on foot or on a broom**; land on foot to talk or confirm arrival at a building door:
   - **Professor-to-Professor Delivery (`deliver_prof`)**: accepting atomically places a **bound quest item** in the Bag (e.g. *Graded Midterms for Prof. Noor*). Carry it to the recipient professor (`?` marker) and hand it in directly there.
   - **Building Delivery (`deliver_place`)**: accepting atomically places a **bound quest item** in the Bag (e.g. *Lab Samples for Paul Laxalt Mineral Engineering*). Carry it to the destination building and stand on foot by its entrance (`<= 22 m` of its footprint, grounded, not flying, walked after any teleport, sustained for `>= 2 s`); the server writes `arrived_at` on the active errand (the parcel stays in the Bag until hand-in), pushes `errand_state`, and sends a confirmation toast. Return to the giving professor (`?`) to hand in the parcel and collect your reward.
   - **Campus Check (`check`)**: travel to the destination building or landmark and stand on foot there (`<= 22 m` for `>= 2 s`); the server writes `arrived_at` and sends a toast. Return to the giving professor (`?`) to report and collect your reward.
   - **Bring Campus Finds (`bring`)**: gather `2` of one common campus find kind (`leaf`, `pebble`, `cone`, or `crane`, reusing the existing campus hunt) and hand them in to the giving professor (`?`).
5. **Receive rewards.** On hand-in, the server removes the bound quest item (in-transaction) or takes the `2` hunt finds (with explicit rollback on error, Section 4.4) and grants:
   - **Player XP**: `30`, `40`, or `50` XP by route distance tier (`0` academic credits).
   - **25% bound Skill Book roll** (cut to `15%` if combined diligent 4-course supply-gate pace falls below 6 days): `1` bound course Skill Book from the giving professor's department(s).
   - **+5 Wolf Bucks** small stipend for the **first 3 completed errands per Reno day** across all five professors (**+15 WB/day maximum**). Errands #4–#15 that day still pay XP and the bound Skill Book chance (`0 WB`).
6. **Visitors** (`canStudy === false` when `STUDENT_GATE=1`): still see the five professors at their buildings and can use department lesson directions and Talk lines. Trying to accept an errand returns `visitor` with a sign-up prompt and writes nothing. If a former student becomes a visitor while holding active errands, `errand_abandon` remains permitted so parcels are never stranded.

## 3. Exact Numbers & Campus Placement

### 3.1 Professor Standing Spots (verified against `public/data/world.json`)

Every standing spot lies on an existing `footway`/`steps` walkway beside a `campus: true`, LiDAR-height real building (`3.70–4.51 m` from its own building footprint, `>= 21.27 m` from every other building, clear of water and tree trunks (`>= 2.34 m`), and reachable on foot from The Quad via `findWalkRoute(..., { strictWalkable: true })`).

| Id | Name | Role | Depts | Building (`buildingRef`) | `world.json` Place Name | Standing `[x, z]` | Heading (rad) |
|---|---|---|---|---|---|---|---|
| `hub-prof-eng` | Prof. Ada | Professor · Engineering | `cse` | William N. Pennington Engineering Building (`w960774288`) | `William Pennington Engineering Building` | `[340.55, 345.33]` | `1.30` |
| `hub-prof-sci` | Prof. Stellan | Professor · Science | `math`, `geology` | Davidson Mathematics and Science Center (`w354410048`) | `Davidson Mathematics and Science Center` | `[254.11, 447.11]` | `3.00` |
| `hub-prof-biz` | Prof. Marisol | Professor · Business | `econ` | Ansari Business Building (`w354410021`) | `Ansari Business Building` | `[118.92, 308.00]` | `1.01` |
| `hub-prof-arts` | Prof. Whit | Professor · Arts & Media | `english`, `journalism` | Donald W. Reynolds School of Journalism (`w354410184`) | `Reynolds School of Journalism` | `[30.36, 167.16]` | `2.97` |
| `hub-prof-life` | Prof. Noor | Professor · Health & Nature | `nursing`, `ed-studies`, `nres` | William N. Pennington Health Sciences Building (`w354410239`) | `William N. Pennington Heath Sciences Education` | `[163.29, -633.10]` | `-2.34` |

Notes:
- **Prof. Marisol** stands at Ansari Business Building (`w354410021`, `campus: true`, LiDAR height, inside the core campus walkway network); her `Lessons: Economics` directions continue pointing to `John Tulloch Business Building` (`w1424521873`, `shared/academics.js`), and her errands route students to John Tulloch Business Building as a delivery/check destination.
- **Prof. Noor's** building retains OpenStreetMap's `William N. Pennington Heath Sciences Education` string in `world.json`; player-facing copy uses `William N. Pennington Health Sciences Building`, while geometry/place lookups use `buildingRef` / `placeName`.
- **Pairwise professor distances**: all 9 non-adjacent pairs are `169–1,084 m`; Ada–Stellan is `133.5 m` and is excluded from `deliver_prof` routes by the `>= 150 m` minimum route rule.
- **Quad Hub vacated spots (`HUB_FREE_SPOTS` in `shared/quad-hub.js`)**: when `profErrands: true`, `quadStalls`, `quadPeople`, `quadStrings`, and `hubSpots` omit `faculty-west` (`deg: 249`), `faculty-south` (`deg: 291`), the five `hub-prof-*` entries, and the five bulb strings attached to those two stalls (`213-249`, `249-291`, `291-327`, tree->249, tree->291). Both vacated ring footprints are exported as `HUB_FREE_SPOTS` and remain empty and walkable. When `profErrands: false` (default), the helpers return the exact frozen `HUB_STALLS`, `HUB_PEOPLE`, and `HUB_STRINGS` objects unchanged.
- **Server professor positions**: owned directly by `server/errands/` from `shared/prof-errands.js` (`PROF_CAMPUS_SPOTS`), leaving `server/year/campus.js` untouched (`hub-prof-*` are hub-local IDs and never trigger `year_talk` landmark deeds).

### 3.2 Verified Building/Landmark Destinations (`deliver_place` & `check`)

Every non-professor destination exists in `public/data/world.json` and `server/year/campus.js` (`campus.placeByName`):

| Label (UI copy) | `world.json` Place Name | `buildingRef` | Coords `(x, z)` |
|---|---|---|---|
| Paul Laxalt Mineral Engineering | `Paul Laxalt Mineral Engineering` | `w354410164` | `(182, 458)` |
| Harry Reid Engineering Laboratory | `Harry Reid Engineering Laboratory` | `w354410074` | `(235, 278)` |
| Mathewson-IGT Knowledge Center | `Mathewson-IGT Knowledge Center` | `w354410128` | `(60, -63)` |
| Church Fine Arts | `Church Fine Arts` | `r5295041` | `(-54, 178)` |
| Fleischmann Agriculture | `Fleischmann Agriculture` | `w354410065` | `(348, 562)` |
| Orvis Building | `Orvis Building` | `w354410161` | `(246, 538)` |
| Mackay Mines | `Mackay Mines` | `w354410110` | `(116, 391)` |
| Manzanita Lake | `Manzanita Lake` | — (water area) | `(11, 582)` |
| Morrill Hall | `Morrill Hall` | `w354410145` | `(158, 594)` |
| John Tulloch Business Building | `John Tulloch Business Building` | `w1424521873` | `(56, 796)` |
| Joe Crowley Student Union | `Joe Crowley Student Union` | `w354410080` | `(3, -177)` |
| Fleischmann Planetarium | `Fleischmann Planetarium` | `w354410066` | `(-282, -329)` |
| Frandsen Humanities | `Frandsen Humanities` | `w354410067` | `(39, 523)` |
| E. L. Wiegand Fitness Center | `E. L. Wiegand Fitness Center` | `w499407239` | `(-121, -64)` |
| Savitt Medical Science | `Savitt Medical Science` | `w354410188` | `(-28, -659)` |

### 3.3 Errand Rotation, Caps & Timing

| Rule | Value |
|---|---|
| Daily calendar | Reno time via `renoDayKey(nowMs)` (`America/Los_Angeles`) |
| Daily offers per professor | `3` (slots `0`, `1`, `2`), deterministic from `hash32(profId + '|' + dayKey + '|pe')` |
| Slot composition | Slot `0`: `deliver_prof` (`>= 150 m`). Slot `1`: alternates daily between `deliver_place` (`>= 150 m`) and `check` (`>= 150 m`). Slot `2`: `bring` (`2` of one common hunt find: `leaf`, `pebble`, `cone`, or `crane`); if hunt is disabled on the server, falls back to a distinct `deliver_prof` (`>= 150 m`). |
| Max simultaneous active errands | `3` across all five professors; at most `1` active per giving professor. |
| Talk proximity (server) | Grounded, not flying, walked since teleport (`hub.year.footCheck(conn, prof.placeName, 24)`), AND `<= 16 m` horizontal to the professor's standing spot (`client` talk reach `4.5 m`). |
| Building arrival (server) | Checked on `hub.onTick` across any live tab of the holder: grounded, not flying, walked since teleport (`footCheck` state), AND `campus.isAtPlace(place, 22, x, z, 22)` sustained for `>= 2,000 ms` (dwell timer resets if the player leaves the zone). `onTick` writes only `arrived_at` in `errand_active` (zero ECON writes outside a request). |
| Midnight rollover | Active errands persist until handed in or abandoned (keyed to acceptance `(day, prof_id, slot)`). At Reno midnight, the server pushes fresh `errand_state` to connected clients. Daily WB cap is always counted on the **hand-in Reno day** (`paid_day`). |
| Abandon | Allowed via the giving professor's dialog (even if the player became a visitor or an `errand_id` was retired in a newer release). Atomically deletes `errand_active` and removes the bound quest item from `econ_items` (`errand_item`, `qty_delta = -1`). |

### 3.4 Rewards, XP Pacing & Supply-Gate Math

| Reward | Value | Notes |
|---|---|---|
| Player XP (`< 350 m` or `bring`) | `30 XP` | `0` academic credits; server YEAR deed `pe:<day>:<profId>:<slot>` |
| Player XP (`350–699 m`) | `40 XP` | `0` academic credits |
| Player XP (`>= 700 m`) | `50 XP` | `0` academic credits |
| Department Skill Book bonus | `25%` (`2500 / 10000`, `crypto.randomInt`) | `1` **bound** course Skill Book from giving professor's `depts` (enrolled unfinished course first, else unlocked unfinished course in those depts, else Tier 1 course in those depts). System placement (Pending if Bag full). Cut to `15%` (`1500 / 10000`) if combined diligent 4-course supply-gate pace falls below 6 days. |
| Wolf Bucks stipend | `+5 WB` per completion | Only the **first 3 completed errands per Reno day** across all five professors pay WB = **+15 WB/day max**. Clamped to `MAX_SILVER`. Errands #4–#15 that day still grant XP and the bound Skill Book chance (`0 WB`). |

**Wolf Bucks repeatable daily ceiling:**
- Baseline permanent daily ceiling (release 82): `75 WB` (3 study tasks × 25) + `48 WB` (6 counter books × 8) = **123 WB/day**.
- With `PROF_ERRANDS=1` alone: `123 + 15` = **138 WB/day** (`+15 WB/day`, `+12.2%`).
- Combined with Companion Pets at Lv 10 (`+12 WB/day` on 3 paid study tasks): `123 + 12 + 15` = **150 WB/day** (`+27 WB/day` combined; `175 WB/day` while Santa's seasonal daily gift is active).
- Bound Skill Books from errands cannot be sold at the bookstore counter or listed on the Market (`0` WB leak, `0` market supply distortion).
- **XP pacing note**: running 3 errands/day pays `~105–130 XP/day` (comparable to 3–4 class sessions); running all 15 errands across all five buildings pays up to `~570 XP/day` (undeclared holders remain bounded by YEAR's `payableXp` cap; errands grant `0` academic credits).
- **Supply gate check**: `server/errands/supply-gate.test.js` runs 200 seeds/row for diligent (`3` tasks + `2` lessons + errands) and light (`3` tasks + errands) players alongside Lv 10 pet WB (`+12 WB/day`), verifying `diligent FOUR p90 <= day 10`, `diligent FOUR >= day 6` (else Skill Book chance drops to `15%`), `light FOUR median <= 2x diligent`, `0` stall days, and clean `checkInvariants()`.

### 3.5 Bound Quest Items (`shared/econ-errands.js`)

Standalone file importing nothing from `shared/econ.js` (`shared/econ.js` adds 1 import line + 1 spread line in `ITEMS`).
Each quest item has `category: 'quest'`, `stack: 1`, `tradeable: false`, `errandItem: true`, warm parchment-gold `color`, and a concise `desc` naming its recipient/building (28 items covering every `deliver_prof` and `deliver_place` route).

Bag rules:
- Accepting a delivery errand requires a free Bag slot (`bag_full` refusal; never silently placed into Pending).
- Quest items render with a sealed-scroll SVG icon in `src/econ/inventory.js` (compiled unconditionally so rolled-back clients still render and clean up any leftover quest item).
- `server/econ/store.js` `destroyBody` refuses `category === 'quest'` with `code: 'quest_item'` **only while** the errands module is attached AND an `errand_active` row for that holder references that `item_kind`; otherwise normal `destroy` is permitted so quest items can never be stranded after a flag rollback.
- `server/econ/admin.js` refuses `category === 'quest'` on positive admin grants.

## 4. Protocol, Switches & Server Authority

### 4.1 Switch Matrix & Mismatch Behaviour

| Switch | Requirement | When off |
|---|---|---|
| Server `PROF_ERRANDS=1` | Requires `YEAR_ENABLED=1` and `ECON_ENABLED=1` (tolerates `hub.econ` held/null at frame time -> `who: 'closed'` / `try_later`). | Module does not attach; no `errand_*` tables created; `server/core/hub.js` answers `ERRAND_TYPES_FALLBACK` with `{ t: 'err', code: 'disabled', m: type }` (zero violation score). |
| Client `VITE_PROF_ERRANDS=1` | Takes effect with `VITE_ECON=1`, `VITE_QUADHUB=1`, `hubOn(params)`, and `?errands` not `0`. | `src/errands/` is dropped from the bundle (0 bytes); `src/net/index.js` blocks `errand_*` in `sendExt`; Quad Hub keeps all 5 professors and both `FACULTY` stalls untouched. |
| Client on / Server off | Release order: deploy server `PROF_ERRANDS=1` before enabling `VITE_PROF_ERRANDS=1`. | On `{ t: 'err', code: 'disabled', m: 'errand_hello' }` or `errand_cfg { on: false }`, client stops retrying, displays calm blue faculty badges (no `!`), and professors at their buildings continue offering department `Lessons:` directions, `Talk`, and a clear offline notice. |

### 4.2 Frames (`errand_*`, max 256 bytes, strict key allowlist)

Enforced in `server/errands/index.js`'s own `conn.onMsg` wrapper (`ERRAND_MAX_FRAME = 256`, `Bucket(2, 4)` per connection, plus ECON holder rate bucket on mutating requests). `req` matches `ERRAND_REQ_RE = /^[A-Za-z0-9_-]{8,28}$/` and is prefixed `pe:` (`ERRAND_REQ_PREFIX`) in `econ_requests`.

| Direction | Frame | Fields |
|---|---|---|
| C -> S | `errand_hello` | `{ t: 'errand_hello' }` |
| C -> S | `errand_accept` | `{ t: 'errand_accept', req, profId, slot, day, errandId }` |
| C -> S | `errand_handin` | `{ t: 'errand_handin', req, profId, giverId, errandId }` |
| C -> S | `errand_abandon` | `{ t: 'errand_abandon', req, profId }` |
| S -> C | `errand_cfg` | `{ t: 'errand_cfg', on, v: 1, now, day }` |
| S -> C | `errand_state` | `{ t: 'errand_state', who: 'student'\|'visitor'\|'closed', day, paidToday, paidCap: 3, offers: { [profId]: [...] }, active: [{ errandId, giverId, profId, day, slot, kind, title, destLabel, destPlace, targetProfId, itemKind, findKind, findNeed, findHave, arrived, ready, xp, distanceM }], doneToday: [{ profId, slot, errandId }] }` |
| S -> C | `errand_result` | `{ t: 'errand_result', req, ok, code?, act?, errandId?, giverId?, itemKind?, xp?, silver?, bookKind?, bookPending? }` |
| S -> C | `errand_event` | `{ t: 'errand_event', kind: 'arrived', giverId, errandId, place }` |

Server re-pushes `errand_state` on `errand_hello`, after any mutation (to all live tabs of the holder), on `hub.year.onHolderChange` / `hub.auth.onChange`, on building arrival, and when `renoDayKey(now)` advances across Reno midnight.

### 4.3 Data Model (`server/errands/store.js`, inside `year.sqlite`)

Lives in `yearStore.db` (same pattern as `server/broom/store.js`, zero touch to `ECON_SCHEMA_OBJECTS`), validated on open by exact DDL + `errand_meta.schema_id = 'errand-1'`:

```sql
CREATE TABLE errand_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE errand_active (
  holder INTEGER NOT NULL,
  prof_id TEXT NOT NULL,
  day TEXT NOT NULL,
  slot INTEGER NOT NULL CHECK (slot BETWEEN 0 AND 2),
  errand_id TEXT NOT NULL,
  accepted_at INTEGER NOT NULL,
  arrived_at INTEGER,
  item_kind TEXT,
  PRIMARY KEY (holder, prof_id)
) WITHOUT ROWID;
CREATE TABLE errand_done (
  holder INTEGER NOT NULL,
  day TEXT NOT NULL,
  prof_id TEXT NOT NULL,
  slot INTEGER NOT NULL CHECK (slot BETWEEN 0 AND 2),
  completed_at INTEGER NOT NULL,
  paid_day TEXT NOT NULL,
  silver INTEGER NOT NULL DEFAULT 0 CHECK (silver >= 0 AND silver <= 5),
  xp INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0 AND xp <= 100),
  book_kind TEXT,
  PRIMARY KEY (holder, day, prof_id, slot)
) WITHOUT ROWID;
```

Retention: `sweep()` deletes rows for holders no longer in `holders` (only when `holders` is non-empty) and prunes `errand_done` rows older than 60 days.

### 4.4 ECON Seam, Guest Merge & Hunt Hand-In Order

- `LEDGER_KINDS` (`server/econ/store.js`): add `'errand_item'` and `'errand_reward'`.
- `hub.econ.errandAction(conn, req, fn, opts)` (`server/econ/index.js`): validates live holder, `entered`, `canStudy(conn)` (skipped only when `opts.allowVisitor === true` for `errand_abandon`), holder rate limit, and executes `store.withRequest(holderId, 'pe:' + req, () => fn(ctx))` inside `yearStore.tx` + `SAVEPOINT`. On `ok`, pushes `econ_state` to all live tabs and calls `hub.year.syncHolder(holderId, 'errand')` when XP was granted.
- **Guest -> Account merge** (inside YEAR/ECON's merge transaction):
  - `server/econ/store.js` `mergeBody` drops any `category === 'quest'` items in the retiring guest with a `merge_drop` ledger row on carried, dropped, and empty merges alike, excluding quest items from `arriving`.
  - Registered `onMergeInTx(guestId, accountId)` hook copies guest `errand_done` rows into `accountId` via `INSERT OR IGNORE` (preserving `paid_day` and `silver` so the daily `3`-paid / `+15 WB` cap carries across merges!) and deletes guest `errand_active` rows.
  - On `attachErrands`, settle any `errand_done`/`errand_active` rows belonging to already-merged guests (`holders.merged_into IS NOT NULL`) inside one transaction.
  - On YEAR XP deed collision (`grantDeedInTx` returns `{ granted: false }` because the deed key `pe:<day>:<profId>:<slot>` already exists on a non-retired holder): complete the errand with `xp: 0` instead of failing.
- **Hunt-finds hand-in (`bring`)** (non-atomic across `hunt.sqlite` and `year.sqlite`, following YEAR's story pattern):
  - Inside the `withRequest` callback (never runs on replay):
    1. Read-only validation: active row matches, `kind === 'bring'`, `hub.hunt` live & holder eligible (else `hunt_off`), `hub.hunt.itemCount(conn, findKind) >= 2` (else `need_finds`).
    2. Call `hub.hunt.takeItems(conn, findKind, 2)` (always 2 of ONE common kind); if `< 2`, refuse `need_finds` before writing `year.sqlite`.
    3. Execute `year.sqlite` writes (`errand_done`, delete `errand_active`, `errand_reward` ledger row, YEAR XP deed).
    4. If step 3 refuses or throws, immediately call `hub.hunt.returnItems(conn, findKind, 2)` before returning refusal / rethrowing.
- **Invariants (`checkInvariants()` + `errandStore.checkErrandInvariants()`)**:
  - `errand_reward` rows: `silver_delta` in `0..5`, `qty_delta` in `0..1`, `pass_delta == 0`, `note` matches `<paidDay>|<day>|<profId>|<slot>`, no duplicate `(holder, note)`, and at most `3` rows with `silver_delta > 0` per `(holder, paidDay)`.
  - `errand_item` rows: `silver_delta == 0`, `pass_delta == 0`, `qty_delta IN (-1, 1)`, valid errand quest item kind.
  - Every `errand_active` row with `item_kind IS NOT NULL` has `>= 1` matching item in `econ_items` for that holder.

## 5. Client Architecture & Cost Budget

- **Lazy chunk `src/errands/`**: loaded via top-level constant in `src/main.js` only when `import.meta.env.VITE_PROF_ERRANDS === '1'`; 0 bytes bundled when off. `src/net/index.js` gates `errand_*` in `sendExt` behind `VITE_PROF_ERRANDS === '1'`.
- **Quad Hub**: when `VITE_PROF_ERRANDS=1` and `?errands` is not `0`, `src/quadhub/index.js` and `src/quadhub/build.js` use `quadStalls`/`quadPeople`/`quadStrings`/`hubSpots` with `{ profErrands: true }` to omit the 5 professors, both `FACULTY` stalls, and their 5 bulb strings, leaving `HUB_FREE_SPOTS` empty and walkable. `src/quadhub/talk.js` routes `hub-prof-*` to `api.profErrands.conversationFor(npc.id, env)` when present.
- **Campus NPCs**: `TalkableManager.addCampusPerson(spec)` spawns the 5 professors at `PROF_CAMPUS_SPOTS` with full realistic 3D avatars, normal 175 m culling, and bone rest (`restBody`), without Quad-ring carding or tag throttling.
- **3D markers (`src/errands/markers.js`)**: strictly **1 instanced draw call**, single `512×128` CanvasTexture atlas (gold `!`, gold `?`, silver `?`, blue faculty badge), visible up to `110 m`, `0` lights, `0` fetched textures, `0` per-frame allocations.
- **Minimap & Full Map**: optional `api.minimapMarkers` provider (`list()`, `sig()`) read by `src/ui/minimap.js` and `src/ui/fullmap.js` (no-op when absent). Draws crisp professor pins (`!`, `?`, silver `?`, blue dot) inside the minimap circle and on the full map; professors also register in `api.places` for Map search and "Show me the way" pins (`api.questGuide.setPin`).
- **Dialog & Bag**: uses `src/npcdialog` (responsive on desktop `1440×900` and phone `390×844`, zero new persistent HUD chrome) and `src/econ/inventory.js` (`case 'quest'` sealed-scroll icon + tooltip).

## 6. File Ownership & Review Plan

One file owner per part; each part reviewed read-only on the exact final head by two independent model families other than its writer.

| Part | Role | Files |
|---|---|---|
| Part 1: Shared data, Quad Hub switch & deploy config | Lead | `shared/econ-errands.js`, `shared/prof-errands.js`, `shared/prof-errands.test.mjs`, `shared/econ.js`, `shared/quad-hub.js`, `deploy/pack.sh`, `deploy/public-build.env`, `docs/PROTOCOL.md`, `docs/night/integration/SWITCHES.md`, `docs/designs/professor-errands.md`, `docs/designs/professor-errands-DRIFT.md`, `tools/qa/professor-errands-qa.mjs` |
| Part 2: Server authority, SQLite store & ECON money seam | Server builder | `server/errands/store.js`, `server/errands/index.js`, `server/errands/errands.test.js`, `server/errands/supply-gate.test.js`, `server/econ/store.js`, `server/econ/index.js`, `server/econ/admin.js`, `server/core/hub.js`, `server/index.js` |
| Part 3: Client NPCs, 3D markers, dialog, Bag & minimap | Client builder | `src/errands/*`, `src/npc/talkables.js`, `src/npc/index.js`, `src/quadhub/index.js`, `src/quadhub/build.js`, `src/quadhub/talk.js`, `src/config.js`, `src/net/index.js`, `src/econ/model.js`, `src/econ/inventory.js`, `src/econ/errors.js`, `src/ui/minimap.js`, `src/ui/fullmap.js`, `src/main.js`, `vite.config.js`, `package.json` |
