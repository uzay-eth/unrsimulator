# Giant Snow Golem World Event

Version 2.3 (2026-12-09), updated after two independent cold spec reviews (`snow-golem-REVIEW.md`), release-85 rebase (`PROF_ERRANDS=1` and `QUAD_FUN=1` live), and final visual boss-scale polish (3.9× player height, articulated arms, active label/beam clearing; drift audit in `snow-golem-DRIFT.md`).
Switches: server `SNOW_GOLEM=1` (needs `SNOW_ENABLED=1`; rewards use `YEAR_ENABLED=1` and `ECON_ENABLED=1`; worn cosmetic drops render with `WARDROBE_ENABLED=1`), client `VITE_SNOW_GOLEM=1` (needs `VITE_SNOWBALL=1`; wear drops render through `VITE_WARDROBE=1` + `VITE_ECON=1`). Both default off in code; release enables `VITE_SNOW_GOLEM=1` in `deploy/public-build.env`.
Baseline: release 85 (`origin/main` commit `38150eb911fc7345c7013a6c7708ea119c5b7b72`, Professor Errands & Quad Attractions live).

Words used here:
- **Quad arena spot**: the open middle of The Quad lawn north of the arrival spot (`lx = 0, lz = -12` in `shared/quad-hub.js`'s Quad frame, world `(137.43, 18.55, 495.51)`), clear of all Quad Market stalls (`lz >= 24.5`), all four Quad Attractions in `shared/quadfun.js` (Photo Booth, Claw Machine, Food Truck, Busker + music/dance radii: all `>= 42 m` south of the Golem and `> 30 m` clear of the `9.2 m` shockwave ring), snow fort colliders (`lz = 8.4..15.5`, nearest block `22.1 m`), snowmen, trees (`>= 18.3 m`), and buildings (`>= 34.1 m`, Paul Laxalt Mineral Engineering). `shared/quad-hub.js` is read-only and never modified.
- **Wolf Bucks (WB)**: the game's only currency (`silver` in server/economy code). Cannot be bought for real money or cashed out.
- **Holder**: the server's owner of a Bag and academic save (a signed-in account, or a guest before sign-in).
- **Event ID**: a unique string naming one Snow Golem spawn — `reno-YYYY-MM-DD-HH` for scheduled daily spawns, `admin-<epochMs>-<seq>` for operator `golem spawn-now` runs.

---

## 1. Problem & Goals

The Quad is the social centre of UNR Simulator, with stalls, snow forts, and campus characters, but no scheduled server-wide gathering event that draws players across campus to fight together in a shared cooperative moment.

Goals:
1. Deliver a timed, campus-wide cooperative **Giant Snow Golem** world event on The Quad at fixed Reno times (**12:00, 18:00, 21:00** `America/Los_Angeles` daily) with a 10-minute server-announced warning in chat and HUD, a live countdown, and a dedicated minimap + full-map marker.
2. Let every player on campus fight the Golem using the existing snowball throw (`F` / `THROW`, 0/5 ammo, existing snow piles) with a shared server-authoritative HP bar, dynamic HP scaling based on active attackers (1–50), an 8-minute despawn timer if unbeaten, and server-authoritative anti-cheat (snow throw consumption, rate limits, range, exact ballistic closest-approach hitbox + server-computed crits, and building line-of-sight).
3. Make the Golem fight back in a harmless, readable, playful way: a telegraphed **Snow Shockwave** ground ring (`9.2 m` radius) that knocks nearby on-foot players outward (~4.5–5.5 m through wall collision) and briefly chills (slows) them without killing anyone.
4. Award every qualifying contributor (`damage >= 30`) once per event per holder via durable per-holder atomic transactions: guaranteed player XP, small daily-capped WB, a chance at a Book Chest, and a chance at two rare tradeable cosmetic wear drops (**Golem Scarf** and **Frost Crown**). Guests are included with all item drops bound. Announce the Top 3 damage dealers in campus chat (respecting viewer block lists).
5. Pass the 200-seed economy supply gate (run with active Lv 10 pet + professor errands assumptions: 150 WB/day baseline -> **170 WB/day** new repeatable ceiling) and all economy, pet, and golem invariants.
6. Render an original low-poly 3D Giant Snow Golem and instanced snow/shockwave VFX within a hard `<= 5` draw-call budget (including shadows: `castShadow = false`) so 30 simultaneous players remain smooth on both desktop (`1440x900`) and phone (`390x844`), with zero-overlap HUD layout verified across breakpoints.
7. Ship operator CLI commands `golem spawn-now` (triggers an immediate event on the live server via SQLite polling) and `golem report` (event & reward telemetry + invariants).

---

## 2. Player Loop & Event Lifecycle

### 2.1 Daily Schedule & State Machine

Events run on the server wall clock in Reno local time (`America/Los_Angeles`, DST-aware via `Intl.DateTimeFormat`):
- **Scheduled landing times**: **12:00**, **18:00**, **21:00** Reno time daily (3 events/day).
- **Phases**:
  1. `idle`: no event pending within 10 minutes.
  2. `warning` (**10 minutes**, `GOLEM_WARN_MS = 600_000 ms`, starting at 11:50 / 17:50 / 20:50 Reno):
     - Server broadcasts campus chat `{ t: 'sys', text: 'A Giant Snow Golem will land on The Quad in 10 minutes! Gather snowballs!' }` via `hub.broadcast` (ephemeral system line rendered at the client net layer).
     - Reminder chat lines at T-5 min and T-1 min.
     - HUD shows a compact icy warning banner with live countdown (`Snow Golem on The Quad in 09:42`).
     - Minimap and full map show a pulsing icy-cyan Snow Golem marker at The Quad (and rim edge arrow with distance when far away), independent of the player's quest guide or map pin.
  3. `active` (**8 minutes**, `GOLEM_DURATION_MS = 480_000 ms`):
     - At `landsAt`, the Golem drops onto The Quad (`lx = 0, lz = -12`), persists its `golem_events` row (`outcome = 'active'`), triggers a meteoric landing impact animation + snow burst, and broadcasts: `'The Giant Snow Golem has landed on The Quad! Throw snowballs to defeat it!'`.
     - HUD switches to the shared **Giant Snow Golem HP bar** (`HP / maxHP`, remaining fight timer, fighter count, and the player's own damage / qualification badge). If a player has manually toggled snowball fights off, the HUD shows a subtle hint: `'Enable Snowball Fights to throw'`.
     - Players scoop snowballs at nearby Quad snow piles (0/5 carry) and pelt the Golem using the existing `F` / `THROW` aim & throw controls (requires snowball opt-in, which is ON by default for `VITE_SNOWBALL=1` clients). While the Golem is active, Quad snow piles within `45 m` of the Golem stay stocked (never decrementing below `1` stock so 30 players never run dry while still keeping the 1.5 s scoop rhythm).
     - Every 16–22 s (first at ~12 s), the Golem telegraphs a **Snow Shockwave** (`2.2 s` expanding frost ring on the ground, radius `9.2 m` — placing the Quad North Drift at `9.7 m` and arrival spot at `12.0 m` cleanly outside the hazard ring), then slams the ground, pushing on-foot players inside the ring outward (`~4.5–5.5 m` low-friction knockback slide resolved through normal wall collision) and applying a `3.5 s` frost chill (`0.55×` walk/run speed). Nobody dies or loses items.
     - A soft cylindrical body collider (`r = 2.45 m`) prevents players from standing inside the scaled `~6.8 m` Golem mesh while active and clears immediately on defeat or escape.
     - While the Golem is active, `ctx.eventFocus` suppresses nearby world labels (`<= 25 m`) and any background building label or quest route beam/pin along the Golem's foreground sightline (such as `Mackay Mines` / `John Mackay`), restoring them immediately on defeat or escape.
  4. `defeated` (brief **8 s** celebration display, then `idle`):
     - When `hp` reaches `0`, the Golem shatters in a snow-and-ice particle burst.
     - Server writes the event outcome + durable `golem_damage` snapshot first, then pays each qualifying holder in its own atomic SQLite transaction, pushes refreshed Bag + XP state + personal `golem_reward` toast, and broadcasts the Top 3 chat line (per-viewer block-list filtered): `'The Giant Snow Golem has fallen! Top damage: 1. Name (dmg), 2. Name (dmg), 3. Name (dmg).'`.
  5. `escaped` (brief **6 s** farewell display, then `idle`):
     - If `hp > 0` when `t >= endsAt`, the Golem melts back into snow with no defeat rewards, updates `golem_events` (`outcome = 'escaped'`), and broadcasts: `'The Giant Snow Golem melted back into the sierra wind before it could be defeated.'`.

### 2.2 Restart Safety & `spawn_req` Expiry

- At startup (`attachGolem`), any leftover `golem_events` row with `outcome = 'active'` is marked `outcome = 'aborted', ended_at = now()` so a prior crash never blocks future spawns or `spawn-now`.
- A scheduled slot (`reno-YYYY-MM-DD-HH`) that already has ANY row in `golem_events` is **never** re-run. If the server starts after `landsAt` with no row for that slot yet, it may start the slot only if `now < landsAt + 120_000`; otherwise it waits for the next scheduled slot.
- Unpaid `golem_damage` rows (`paid = 0`) from an event defeated just before a crash or while ECON was held are swept and paid automatically once `econOk()` is true.
- `spawn_req` in `golem_meta` carries `{ id, requestedAt, warnSec, force, by }`, is polled every `1 s` inside `server/golem`'s `onTick` handler, expires if `now - requestedAt > 60_000 ms`, and records `last_spawn_req_id` in `golem_meta` once consumed so it never double-fires or triggers hours later on restart.

### 2.3 Dynamic HP Scaling (Anti-AFK)

- `computeGolemMaxHp(attackers) = 300 + (clamp(attackers, 1, 50) - 1) * 220`:
  - 1 attacker: **300 HP** (~30 normal hits, fewer with crits, ~1.5–2 min solo)
  - 3 attackers: **740 HP** (~25 hits/player, ~1.5 min)
  - 10 attackers: **2,280 HP** (~23 hits/player, ~1.5–2 min)
  - 30 attackers: **6,680 HP** (~22 hits/player, ~2 min)
- At landing, `peakPlayers = 1` (`maxHp = 300`).
- `peakPlayers` grows **strictly on distinct holders with at least 1 accepted snowball hit** (never on AFK bystanders standing near the Quad!), while `hp / maxHp > 0.20` and capped at `50`.
- When `newMaxHp > maxHp`, `hp` scales proportionally (`Math.max(1, Math.round(hp * (newMaxHp / maxHp)))`) so the visible HP percentage bar never jumps backward. `maxHp` never shrinks if players leave.

---

## 3. Exact Numbers & Economy Balance

### 3.1 Combat Numbers

| Constant | Value | Note |
|---|---|---|
| `GOLEM_BASE_HP` | `300` | Solo fight (~30 hits, fewer with crits) |
| `GOLEM_HP_PER_PLAYER` | `220` | Up to 50 attackers (`11,080` max HP) |
| `GOLEM_HIT_DAMAGE` | `10` | Base server-authoritative snowball damage |
| `GOLEM_CRIT_DAMAGE` | `15` | Head/crown hit (`serverArcY >= golemY + 4.9 m`), strictly computed from the server's own parabola |
| `GOLEM_MIN_DAMAGE` | `30` | Meaningful damage threshold (3 normal hits or 2 crits) |
| `GOLEM_HEIGHT` / `TARGET_DY` | `6.8 m` / `3.45 m` | Giant boss height (`~3.9×` a `1.75 m` player) and chest aim center |
| `GOLEM_HIT_RADIUS` | `3.75 m` | Max horizontal miss distance from server's ballistic parabola to Golem axis (`GOLEM_CLIENT_HIT_RADIUS = 3.35 m`) |
| `GOLEM_HIT_MIN_DY` / `MAX_DY` | `-0.35 m` / `7.2 m` | Valid vertical bounds of server-computed arc height relative to Golem ground `y` |
| `GOLEM_MAX_RANGE` | `38.0 m` | Matches `SNOW_LIMITS.maxRange` |
| `GOLEM_WAVE_RADIUS` | `9.2 m` | Snow Shockwave hazard ring (clear of Quad North Drift at 9.7 m & spawn at 12 m) |
| `GOLEM_WAVE_TELEGRAPH_MS` | `2,200 ms` | Wind-up warning before slam |
| `GOLEM_WAVE_SLOW_MS` | `3,500 ms` | Frost Chill slow duration (`0.55×` speed) |
| `GOLEM_WAVE_PUSH_SPEED` | `11.5 m/s` | Radial outward velocity + `3.6 m/s` hop + `0.42 s` low-damping slide (~4.5–5.5 m, walk mode only, wall-collided) |
| `GOLEM_DURATION_MS` | `480,000 ms` | 8-minute combat timeout |
| `GOLEM_WARN_MS` | `600,000 ms` | 10-minute advance warning |

### 3.2 Rewards & Daily Caps (per Holder, per Reno Day)

Rewards run on a **dedicated `golemRng` stream** (never touching `econStore`'s `rng` or `petRng`) so existing Book Chest, Clothing Box, and Pet supply-gate tests remain bit-identical.

When the Golem is defeated, every qualifying holder (`damage >= GOLEM_MIN_DAMAGE`, resolved through `merged_into`, not already in `golem_rewards` for that `eventId`) receives one atomic per-holder payout:

| Reward | Per-Event Roll | Per-Reno-Day Hard Cap | Guest Rule |
|---|---|---|---|
| Player XP (`yearStore.grantDeedInTx`, key `g:<eventId>`) | **+40 XP** (guaranteed while under daily event cap) | **120 XP/day** (max 3 rewarded events/day) | Same (YEAR guest holder) |
| Wolf Bucks (`econ_ledger` kind `golem_reward`) | **+10 WB** (clamped to remaining daily cap and `MAX_SILVER` room; never fails the payout) | **20 WB/day** | Same (subject to `MERGE_SILVER_CAP` on sign-in) |
| Book Chest (`chest.book`) | **35%** (`3,500 / 10,000`) for `1× chest.book` (`system: true`, Bag or Pending even if >= 10 Pending rows) | **1 chest/day** | **Bound** (`bound = 1, bind_contents = 1`) |
| Rare Cosmetic Wear (`wear.top.golem-scarf` or `wear.hat.frost-crown`) | **8% total** (`400 / 10,000` Golem Scarf, `400 / 10,000` Frost Crown; `system: true`, Bag or Pending) | **1 cosmetic/day** | **Bound** (`bound = 1`); signed-in accounts receive **unbound tradeable** (`bound = 0`) |

### 3.3 Rare Cosmetic Wear Drops (`GOLEM_WEAR`)

Defined in `shared/golem.js` (zero import from `shared/econ.js`), spread into `ITEMS` in `shared/econ.js` and `ACC_WEAR` in `shared/econ-season.js`:

| Item id (`kind`) | Display name | `wearSlot` | `rarity` | `tradeable` | Market band (WB) | Main color | `acc` id | `eventOnly` |
|---|---|---|---|---|---|---|---|---|
| `wear.top.golem-scarf` | Golem Scarf | `top` | `rare` | `true` | `200–20,000` | `0x3b76a8` (glacial cobalt) | `golem-scarf` | `true` |
| `wear.hat.frost-crown` | Frost Crown | `hat` | `rare` | `true` | `200–20,000` | `0x7ec8e3` (glacier ice) | `frost-crown` | `true` |

Isolation & mounting:
- `shared/econ.js`'s `WEAR_BY_RARITY` filters `!item.eventOnly` (new filter added in Part 1), so neither **Golem Scarf** nor **Frost Crown** ever drops from `rollClothingBox`, `rollBookChest`, `storeRack`, or the seasonal stall, while still carrying `rarity: 'rare'` and `band: { min: 200, max: 20000 }` in Bag, Wardrobe, and Player Market. `shared/econ.test.mjs` and `shared/econ-season.test.mjs` are updated in Part 1 to recognize `eventOnly` alongside `season` and `exclusive`.
- Both main hex colors (`0x3b76a8`, `0x7ec8e3`) are verified unique against creator palettes and all existing wear items.
- Mounting on realistic People (`src/wardrobe/meshes.js`, `src/wardrobe/mount.js`, `src/real/people/hats.js`):
  - `frost-crown` (`HAT_IDS`): faceted glacier-crystal circlet with 5 peaked ice spires on `head` bone (<= 350 tris, 1 draw group, no hair press).
  - `golem-scarf` (`SCARF_IDS`): chunky glacial-cobalt & silver knit scarf on `spine2` (<= 550 tris, 1 draw group, rear collar kept compact to clear the backpack on `spine2`, front draped tails clear of chest). Both registered in `COLOR_BY_ACC`, `BUILDERS`, `KNOWN_ACC`, and `ACCESSORY_BUDGET`.

### 3.4 Repeatable Daily WB Ceiling & Supply Gate Proof

| Permanent repeatable daily WB source | Max WB / Reno day |
|---|---|
| Baseline study tasks (`3 × 25 WB`) + counter book sales (`6 × 8 WB`) | **123 WB** |
| Companion Pets (Lv 10 active pet, `3 × +4 WB`) | **+12 WB** (135 WB) |
| Professor Errands (`PROF_ERRANDS=1`, live in release 84, `3 × 5 WB`) | **+15 WB** (150 WB) |
| **Giant Snow Golem World Event** (`10 WB/defeat`, hard cap `20 WB/day`) | **+20 WB** |
| **New permanent repeatable daily WB maximum** | **170 WB / Reno day** (+13.3% over 150 WB) |

*(Note: temporary seasonal Santa Gift under `SEASON_SANTA=1`, up to 25 WB/day through 2026-12-26, is a bounded seasonal promotion excluded from the permanent repeatable ceiling.)*

Supply gate safety:
- `server/golem/supply-gate.test.js` runs **200 seeds per player profile** (diligent, light, every-other-day, plus a heavy 15-task + 15-errand + 5-golem/day 30-day grinder) with real `YEAR + ECON + PETS (Lv 10) + real professor errands (errandRewardInTx / chooseErrandBookInTx) + SNOW_GOLEM`, asserting:
  - diligent FOUR p90 <= day 10
  - light FOUR median <= 2× diligent FOUR median
  - 0 stall days
  - daily Golem WB strictly <= `20 WB/day`, combined permanent repeatable WB strictly <= `170 WB/day`
  - daily Golem Book Chests strictly <= `1/day`, daily Golem cosmetics strictly <= `1/day`, daily Golem XP strictly <= `120/day`
  - `econStore.checkInvariants() === []`, `petStore.checkPetInvariants() === []`, and `golemStore.checkGolemInvariants() === []`.

---

## 4. Data Model (`year.sqlite`, `GOLEM_SCHEMA_ID = 'golem-1'`)

Zero changes to `econ_*` tables (`ECON_SCHEMA_ID = 'econ-released-1'` untouched). Golem tables live in `year.sqlite` through `yearStore.db` and `yearStore.tx()`.

```sql
CREATE TABLE golem_meta (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE golem_events (
  event_id      TEXT PRIMARY KEY,
  source        TEXT NOT NULL CHECK (source IN ('schedule', 'admin')),
  day_key       TEXT NOT NULL,
  started_at    INTEGER NOT NULL,
  ended_at      INTEGER,
  outcome       TEXT NOT NULL CHECK (outcome IN ('active', 'defeated', 'escaped', 'aborted')),
  max_hp        INTEGER NOT NULL CHECK (max_hp > 0),
  peak_players  INTEGER NOT NULL CHECK (peak_players >= 1),
  participants  INTEGER NOT NULL DEFAULT 0 CHECK (participants >= 0),
  qualifiers    INTEGER NOT NULL DEFAULT 0 CHECK (qualifiers >= 0),
  total_damage  INTEGER NOT NULL DEFAULT 0 CHECK (total_damage >= 0),
  top3_json     TEXT NOT NULL DEFAULT '[]'
) WITHOUT ROWID;

CREATE TABLE golem_damage (
  event_id    TEXT    NOT NULL,
  holder      INTEGER NOT NULL,
  day_key     TEXT    NOT NULL,
  damage      INTEGER NOT NULL CHECK (damage >= 0),
  paid        INTEGER NOT NULL DEFAULT 0 CHECK (paid IN (0, 1)),
  recorded_at INTEGER NOT NULL,
  PRIMARY KEY (event_id, holder)
) WITHOUT ROWID;

CREATE TABLE golem_rewards (
  event_id   TEXT    NOT NULL,
  holder     INTEGER NOT NULL,
  day_key    TEXT    NOT NULL,
  damage     INTEGER NOT NULL CHECK (damage >= 0),
  xp         INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0 AND xp <= 10000),
  silver     INTEGER NOT NULL DEFAULT 0 CHECK (silver >= 0 AND silver <= 10000),
  chest      INTEGER NOT NULL DEFAULT 0 CHECK (chest IN (0, 1)),
  cosmetic   TEXT    NOT NULL DEFAULT '',
  bound      INTEGER NOT NULL DEFAULT 0 CHECK (bound IN (0, 1)),
  granted_at INTEGER NOT NULL,
  PRIMARY KEY (event_id, holder)
) WITHOUT ROWID;

CREATE TABLE golem_daily (
  holder      INTEGER NOT NULL,
  day_key     TEXT    NOT NULL,
  events_paid INTEGER NOT NULL DEFAULT 0 CHECK (events_paid >= 0 AND events_paid <= 100),
  xp_paid     INTEGER NOT NULL DEFAULT 0 CHECK (xp_paid >= 0 AND xp_paid <= 100000),
  silver_paid INTEGER NOT NULL DEFAULT 0 CHECK (silver_paid >= 0 AND silver_paid <= 100000),
  chests_paid INTEGER NOT NULL DEFAULT 0 CHECK (chests_paid >= 0 AND chests_paid <= 100),
  cosmetics   INTEGER NOT NULL DEFAULT 0 CHECK (cosmetics >= 0 AND cosmetics <= 100),
  PRIMARY KEY (holder, day_key)
) WITHOUT ROWID;
```

- **Fail-closed schema guard**: `golemSchemaStatus(db)` checks `sqlite_master` for `golem_*` objects. Empty -> creates the 5 tables and writes `golem_meta('schema_id') = 'golem-1'`. Exact match -> opens. Mismatch -> throws `GolemSchemaError` and leaves Snow Golem closed without writing a byte.
- **Economy seam (`server/econ/store.js` & `server/econ/index.js`)**:
  - Adds `'golem_reward'` to `LEDGER_KINDS` + invariant check in `checkInvariants()` (non-null note `'<dayKey>#<eventId>'`, non-negative silver/qty, valid item kind in `{null, 'chest.book', 'wear.top.golem-scarf', 'wear.hat.frost-crown'}`).
  - Adds a **dedicated `golemHooks` slot** (`setGolemHooks`, separate from `petHooks` so Pets is NEVER unhooked!) invoked from all merge paths (`mergeBody` and `replayMergeBody`) and `forgetBody`.
  - Exports `golemRewardInTx(holderId, { silver, items, note, at })` using `system: true` for `addItem` (never fails `pending_full`), clamping silver to `silverRoom` (never fails `MAX_SILVER`).
  - `server/golem` checks `econOk()` (`hub.econ && !hub.econHeld && hub.econ.store && typeof hub.econ.setGolemHooks === 'function'`) before paying out; while held, `golem_damage` rows wait durably with `paid = 0`.
- **Merge & Forget**:
  - `onMergeInTx(guestId, accountId)`: merges `golem_daily` per `day_key` using **capped SUM** (`Math.min(SCHEMA_MAX, guestVal + acctVal)` — NEVER `MAX`, so guest 10 WB + account 10 WB = 20 WB and never circumvents the 20 WB/day cap!), migrates `golem_rewards` and `golem_damage` rows where the account does not already hold a row for that `event_id` (and folds in-memory active damage if an event is live), then deletes all `golem_*` rows of `guestId`.
  - `onForgetInTx(holderId)`: deletes `golem_daily`, `golem_damage`, and `golem_rewards` rows for `holderId` (preserving anonymous aggregate `golem_events` history).
- **Attach order (`server/index.js`)**: `server/golem` attaches AFTER `snow`, `year`, `econ`, `pets`, `errands`, and `quadfun`, and closes first on shutdown.
- **Safe rollback**: setting `SNOW_GOLEM=0` and `VITE_SNOW_GOLEM=0` disables the event cleanly while keeping `GOLEM_WEAR` in `shared/econ.js` so existing scarves/crowns pass `checkInvariants()` and stay tradeable. Deploy client before enabling `SNOW_GOLEM=1` on the server.

---

## 5. Server Authority, Anti-Cheat, Protocol & Admin CLI

### 5.1 Wire Protocol (`golem_*`)

Frames are intercepted via the `conn.onMsg` wrapper. Off-switch safety: when `SNOW_GOLEM` is off, server sends no `golem_*` frames; client sends zero `golem_*` frames until `golem_cfg { on: true }` arrives. `src/net/index.js:sendExt` adds `GOLEM_EXT && obj.t.startsWith('golem_')`.

- **Server -> Client**:
  - `golem_cfg { on: boolean, v: 1, spot: [x, y, z], schedule: [12, 18, 21] }` (pushed on join)
  - `golem_state { phase, eventId?, now, landsAt?, endsAt?, hp?, maxHp?, players?, pos?, myDamage?, minDamage?, wave? }` (on join/hello, phase changes, throttled <= 4 Hz during combat, immediately on defeat/escape)
  - `golem_hit_ack { eventId, s, ok, dmg?, crit?, hp?, maxHp?, myDamage?, code? }`
  - `golem_wave { eventId, waveId, phase: 'telegraph' | 'impact', at, impactAt?, radius, slowMs?, slowFactor?, pushSpeed? }`
  - `golem_defeat { eventId, participants, totalDamage, top3: [{ rank, name, damage }], durationMs }` (per-viewer block-list filtered)
  - `golem_reward { eventId, damage, xp, silver, chest, cosmetic, bound, cappedWb?, pending? }` (followed by `econ.pushState(holderId)` + `econ.syncYear(holderId, 'golem_reward')`)
  - Campus chat `{ t: 'sys', text }` broadcast via per-connection send loop (block-list filtered for Top 3).
- **Client -> Server**:
  - `golem_hello {}`
  - `golem_hit { s: int, p: [x, y, z], f?: number }`

### 5.2 Anti-Cheat Verification on `golem_hit`

1. Frame size <= `512 B`, strict key allow-list (`t, s, p, f`), finite world coordinates, `golem_hit` frame rate bucket (`3/s`, burst `5`; effective hit rate is bounded tighter by `SNOW_LIMITS.hitRate = 2.0/s`, burst `3` and `cooldownMs = 600 ms`).
2. Event must be `'active'` with `hp > 0`.
3. Player must be `live`, `ready`, not hidden, not riding/flying on a broom, and fresh (`t - conn.lastMsgAt <= SNOW_LIMITS.targetStaleMs`).
4. Calls `hub.snow.consumeThrowForGolem(conn.id, v.s, t)`:
   - Verifies `st.optIn === true`, checks `st.hitBucket.take(t)`, and **atomically consumes** `st.throws.get(v.s)`.
5. **Range**: `hypot(th.o[0] - spot.x, th.o[2] - spot.z) <= 38.0 m` AND `hypot(conn.pos.x - spot.x, conn.pos.z - spot.z) <= 42.0 m`.
6. **Exact Ballistic Hitbox & Anti-Crit-Spoofing**:
   - Computes flight window `[tLo, tHi]` around `dtS` (or `dtS - lateS` via `hitClaimLateS(v.f, dtS)`).
   - Evaluates the server's own parabola `P(tau)` to find the time `tauBest` in `[tLo, tHi]` minimizing horizontal distance to `(spot.x, spot.z)`:
     - Horizontal miss distance at `tauBest` must be `<= GOLEM_HIT_RADIUS` (`3.75 m`).
     - Server-computed height `arcY = P(tauBest)[1]` must lie in `[spot.y - 0.35, spot.y + 7.2]`.
     - Claimed `v.p` must also agree with the parabola (`minDistToSnowArc <= SNOW_LIMITS.trajTol`).
   - **Damage**: `crit = arcY >= spot.y + 4.9` (`15` dmg if crit, else `10` dmg) — derived strictly from the server's parabola `arcY`, never trusting `v.p[1]`.
7. **Building Line of Sight**: checks 2D segment `(th.o -> impact)` against building footprints in `public/data/world.json` whose world elevation `top > Math.max(th.o[1], arcY) - 0.5`.

### 5.3 Admin CLI (`server/admin/cli.js`)

Works against `DATA_DIR/year.sqlite`:
- `node server/admin/cli.js golem spawn-now [--warn <seconds>] [--force]`:
  - Refuses cleanly if `year.sqlite` is missing, lacks `golem_*` tables, or has a schema mismatch (never creates tables from CLI).
  - Writes `{ id, requestedAt, warnSec, force, by }` to `golem_meta('spawn_req')` (default `--warn 0` lands within 1 s; `--warn 10` runs a 10 s warning countdown) and audits to `chat.sqlite`.
- `node server/admin/cli.js golem report [--days N] [--json]`:
  - Prints event counts by outcome, peak players, participants, qualifiers, total WB/chests/cosmetics/XP granted, recent events, and `checkGolemInvariants()` + `econStore.checkInvariants()`.

---

## 6. Client 3D Art, VFX, Snowball Integration & HUD

### 6.1 Original Low-Poly Giant Snow Golem (`src/golem/model.js`)

- Grounded at `spot = (x, heightAt(x, z), z)` facing south (`rotY` aligned with Quad frame), scaled to `~6.8 m` tall (`~3.9×` a `1.75 m` student) with baked ground contact shadow + jagged frost-ice base ring and wide articulated arms (shoulder deltoid → outward upper arm → ice-spurred elbow → bent bracered forearm → blocky fist with fingers & opposable thumb).
- **Draw-call budget**: 1 merged vertex-colored body/head/crown/scarf/shadow-ice-ring mesh + 2 pivoted articulated arm meshes + 1 shockwave ground ring mesh (originating cleanly outside the scaled frost base rim) + 1 `InstancedMesh` particle pool (`96` snow/ice shards) = **<= 5 draw calls total**, `castShadow = false` on all meshes (0 shadow-pass draw calls), zero extra scene lights.
- Harmonized with scene tint & night factor so snow and ice crystals read crisply day and night.
- Animations: meteoric landing drop + impact burst, idle breathing sway, hit recoil wobble + icy emissive flash, crack/frost progression at <60% and <25% HP, shockwave arm-raise telegraph + fist slam + expanding frost ring, and defeat shatter burst.

### 6.2 Snowball Throw & Player Knockback Seams

- `src/snow/system.js`: adds `api.snow.setExternalTarget(getTargetFn)` so the active Snow Golem joins `collectAimCandidates` and `stepBall` collision (sending `golem_hit` via `onHit`).
- `src/player/controller.js`: adds `applyKnockback(vx, vy, vz, slideS)` and `applySlow(factor, durationS)`. Applies only in `'walk'` mode; during `slideS` (`0.42 s`) horizontal ground damping drops to `0.8` so radial velocity smoothly carries the player `~4.5–5.5 m` through `this.col.resolve(...)` wall checks without clipping; slow scales target walk/run speed by `0.55×` for `3.5 s`, composing multiplicatively with Food Truck `speedMultiplier` (`[0.5, 1.15]`) without clobbering the buff when chill expires.

### 6.3 Collision-Free HUD & Minimap Marker (`1440x900` & `390x844`)

- **Desktop (`1440x900`)**:
  - `.golem-hud` sits centered at `top: calc(var(--sat, 0px) + 64px)`, `width: min(400px, calc(100vw - 380px))` (`y = 64..144px`), cleanly below `.calm-clock` (`16..56px`) and far clear of top-right minimap.
  - While `.golem-hud-active` is on `#ui.unr-ui` / `.ui-hud`, `.snow-pop`, `.snow-duel-bar`, and `.toast` shift cleanly to `top: calc(var(--sat, 0px) + 154px)` (zero overlap during combat).
  - `.golem-toast` (reward toast) shows at `top: calc(var(--sat, 0px) + 154px)` centered.
- **Phone (`390x844`, `.compact`)**:
  - `.calm-clock` occupies `top: 12..56px`; `.mmo-abar` (slim Level/XP pill) occupies `top: 62..106px`; `.minimap` occupies right `x = 266..378px`.
  - `.golem-hud` sits at `top: calc(var(--sat, 0px) + 114px)`, `left: calc(var(--sal, 0px) + 12px)`, `width: min(236px, calc(100vw - var(--mm, 112px) - 42px))` (`y = 114..180px`, `x = 12..248px`) — 8 px below `.mmo-abar`, 18 px left of `.minimap`, >180 px above the bottom snow/touch clusters.
  - While `.golem-hud-active` is active on `.compact`, `.mmo-tracker`, `.mmo-scroll`, and `.mmo-qnote` hide cleanly (matching `.compact .mmo-in-duel .mmo-tracker` at `src/mmo/mmo.css:269`) and reappear immediately when the event ends.
  - `.golem-toast` shows at `top: calc(var(--sat, 0px) + 190px)` centered (`width: min(350px, calc(100vw - 24px))`).
- Auto-hides `.golem-hud` and `.golem-toast` behind open `.mmo-win:not([hidden])`, `.fullmap:not([hidden])`, `.has-modal`, `.has-dlg`, `.calm-menu-open`, or `.yr-has-modal`.
- **Minimap & Full Map Marker** (`src/ui/mapdraw.js`, `src/ui/minimap.js`, `src/ui/fullmap.js`):
  - Adds `golemSig = api.golemMarker?.sig?.() || ''` to `minimap.js`'s forced-redraw check AND adds a dedicated `.minimap-golem-pulse` element (separate from `.minimap-pulse`) so the icy-cyan snowflake boss crest pulses continuously even when standing still without touching quest guide pulses.

---

## 7. Build Switches, Budgets & File Ownership

- **Client switch**: `VITE_SNOW_GOLEM=1` (top-level constant in `src/main.js`, so `src/golem/**` is 0 B in dist when `VITE_SNOW_GOLEM=0`; small inert seam hooks remain in shared HUD/snow/controller/net files). Enabled in `deploy/public-build.env` (<= 4,096 B, header intact) and allow-listed in `deploy/pack.sh`.
- **Server switch**: `SNOW_GOLEM=1` (default off).
- **Release budget**: total packed tarball strictly `< 40 MiB`.
- **File ownership (one writer per part)**:
  - **Part 1 (Shared + Server + Econ/Snow/CLI seams)**: `shared/golem.js`, `shared/golem.test.mjs`, `server/golem/{store,index,admin}.js`, `server/golem/{golem,supply-gate}.test.js`, plus minimal seams in `shared/econ.js`, `shared/econ.test.mjs`, `shared/econ-season.js`, `shared/econ-season.test.mjs`, `server/econ/{store,index}.js`, `server/snow/index.js`, `server/index.js`, `server/admin/cli.js`.
  - **Part 2 (Client 3D + VFX + HUD + Minimap + Wardrobe meshes)**: `src/golem/**`, plus minimal seams in `src/main.js`, `src/net/index.js`, `src/snow/system.js`, `src/player/controller.js`, `src/ui/{mapdraw,minimap,fullmap}.js`, `src/wardrobe/{meshes,mount}.js`, `src/wardrobe/meshes.test.mjs`, `src/real/people/hats.js`.
  - **Part 3 (Packaging + Integration Tests + Metal QA harness)**: `deploy/pack.sh`, `deploy/public-build.env`, `package.json`, `server/golem/integration.test.js`, `tools/qa/golem-qa.mjs`.
  - **Untouched**: `shared/quad-hub.js` and Quad stall spots.

---

## 8. Verification Plan

1. Full test suite (`npm test`) twice:
   - Default env (0 fail)
   - Live set (`CREDITS_120=1 STORY_ENABLED=1 BROOM_UPGRADES=1 ECON_MARKET=1 SEASON_SANTA=1 WARDROBE_ENABLED=1 UNR_CHEST=1 PETS_ENABLED=1 PROF_ERRANDS=1 QUAD_FUN=1 SNOW_GOLEM=1`, 0 fail)
2. Economy supply gate (`server/golem/supply-gate.test.js`, 200 seeds + Lv 10 pet + real professor errands + Snow Golem + 30-day grinder) and `econ` + `pet` + `golem` invariants clean.
3. Real `deploy/pack.sh <head>` verifying size `< 40 MiB` and kit output (keeping `release-out`).
4. Local `docs/oss/export.sh` passing 6/6 gates.
5. Real-GPU Metal QA (`tools/qa/golem-qa.mjs`) at both `1440x900` desktop and `390x844` phone capturing all 7 required views + automated HUD bounding-box overlap check:
   - Warning banner + countdown
   - Golem landing on The Quad
   - 3+ clients fighting the Golem (shared HP bar + snowballs)
   - Snow Shockwave telegraph/impact + knockback/chill
   - Defeat shatter + reward toast
   - Top-3 damage dealers line in chat
   - Minimap marker
6. Drift audit recorded in `docs/designs/snow-golem-DRIFT.md` (0 open discrepancies) and read-only two-family reviews per part on the exact final head.
