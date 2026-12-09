# Companion Pet System

Version 3 (2026-12-09), reconciled against implementation and rebased onto release 82 (drift gate: `pets-DRIFT.md`; spec reviews: `pets-REVIEW.md`).
Switches: client `VITE_PETS=1` (needs `VITE_ECON=1`), server `PETS_ENABLED=1` (needs `YEAR_ENABLED=1` and `ECON_ENABLED=1`). Both default off.
Baseline: release 82 (`origin/main` commit `fb06fd401230c6628604add3f53b5d00934b7c1d`).

Words used here:
- **Bag**: the Inventory window (key `I`).
- **Wolf Bucks (WB)**: the game's only currency, earned through play (`silver` in server/economy code). Cannot be bought for real money or cashed out.
- **Pet seal**: a Bag item (`category: 'pet'`, `stack: 1`) representing one companion species. A **sealed** (`bound = 0`) tradeable pet seal can be listed and sold on the Player Market. Unsealing it bonds the companion to the holder (`bound = 1`, irreversible).
- **Active pet**: the single companion currently summoned beside the player in the 3D world. Valid only while the holder has a bound (`bound = 1`) Bag seal of that species. At most one active pet per holder at a time.
- **Holder**: the server's owner of a Bag and academic save (a signed-in account, or a guest before sign-in).
- **Economy module**: `server/econ/**`, `src/econ/**`, and `shared/econ.js` (Bag, Wolf Bucks wallet, append-only `econ_ledger`, Player Market, study tasks, Book Chests, Clothing Boxes).

---

## 1. Problem & Goals

UNR Simulator has campus exploration, academic study loops, Skill Books, the Player Market, broom flight, and Bag-based clothing, but no persistent creature companion walking beside the player across campus.

Goals:
1. Give players classic RPG companion pets rooted in Nevada and UNR campus life (starting with the Nevada Wolf Pack's Wolf Pup plus Great Basin and Lake Tahoe fauna).
2. Store pets naturally as Bag items (`category: 'pet'`) showing each pet's name and level directly on the item tile, with familiar gestures (right-click / long-press / tap) to summon, dismiss, unseal, and name, plus a dedicated Companion Pets window reachable from the Bag header without squeezing or pushing down the Bag grid.
3. Show a compact active pet badge with level and XP bar on the HUD while a pet is summoned (hiding behind open windows and modals, collision-free on desktop and phone).
4. Make every active pet visible to nearby players across the campus with smooth client-side following, species-distinct single-mesh low-poly 3D art that matches the existing world and reads cleanly day and night, and subtle pet nameplates respecting the player block list.
5. Let active pets earn XP as their owner plays, level up from Lv 1 to Lv 10 with a visible celebration, and grant a small, strictly capped Wolf Bucks and study-XP bonus that cannot destabilize the economy or Skill Book supply gate.
6. Keep starter-tier pets bound as a steady Wolf Bucks sink while making uncommon/rare pets tradeable (while sealed) through the existing Player Market.
7. Provide an operator CLI (`pets grant <pid> <kind> [level]` and `pets clear-name <pid> <kind>`) that writes clean `admin` ledger rows and keeps all economy and pet invariants clean.
8. Gate the feature behind `PETS_ENABLED=1` and `VITE_PETS=1` (default off).

---

## 2. Player Loop

1. **Acquiring a pet:**
   - **Pet Stall** (opened from the `Pets` button in the Bag header -> `Pet Stall` tab): sells three starter-tier bound companions (**Wolf Pup**, **Desert Jackrabbit**, **Sage Grouse**) and one uncommon tradeable companion (**Lake Tahoe Trout**) for Wolf Bucks while standing on foot at **The Quad Market** (same 14 m on-foot check as `atMarket`) or **Joe Crowley Student Union** (bookstore counter, 40 m `atJoe`). Away from both places, the Stall tab explains where to walk and offers a **Show the way** guide pin. Buying asks for one confirmation ("Adopt Wolf Pup for 250 Wolf Bucks?"). Purchased pets land directly in the Bag (never Pending; refused `bag_full` if no free slot exists). Starter purchases are refused with `pet_already_owned` if the holder already has a bound Bag seal of that starter species, preventing wasted Wolf Bucks.
   - **Rare Campus Drops**: opening a **Book Chest** (first 3 chests opened per Reno day) or **passing a course** (`course_reward` paid, never on merge) independently rolls a small bonus chance (on a dedicated pet RNG stream, capped at 1 pet drop per Reno day) to award a sealed **Campus Raven** or **Bighorn Lamb** (Bag, or Pending on overflow so a drop is never lost). These drops never replace Skill Books or Clothing Boxes.
   - **Player Market**: sealed (`bound = 0`) tradeable pets (**Lake Tahoe Trout**, **Campus Raven**, **Bighorn Lamb**) can be bought and sold under the **Pets** category filter at the Quad Market board under all existing Market eligibility (signed-in, Level 5+, age/task rules), fee (1%), tax (8%), price band, and block/ban rules. Note: rare drops earned while playing as a guest become permanently bound on guest-to-account merge (existing economy merge rule), so guests collect pets for personal use only.
2. **Summoning, Dismissing & Lifecycle:**
   - A starter pet bought at the stall arrives bonded (`bound = 1`). Using it in the Bag (right-click on desktop, 450 ms long-press on phone, Enter on keyboard, or selecting it and pressing **Summon**) immediately summons it beside the player.
   - A tradeable pet acquired from the stall, a drop, or the Market arrives **sealed** (`bound = 0`). Using it opens a one-time confirmation dialog: *"Unseal and bond [Pet Name] to you? Once unsealed, this pet is bound to you and cannot be sold on the Market."* Confirming binds that Bag item (`bound = 1`), ensures a roster row in `pet_owned`, and summons it.
   - If the holder already holds a **bound** (`bound = 1`) Bag seal of that same species, trying to unseal a second sealed copy is refused (`pet_already_owned`) so players never waste a tradeable duplicate; extra sealed copies remain tradeable on the Market.
   - Using an already-summoned pet dismisses it. Summoning a different bonded pet automatically dismisses the previous active pet (strictly one active pet at a time).
   - **Destroy**: an actively summoned pet cannot be destroyed (`pet_active`) if it is the holder's only bound Bag seal for that species; the player must dismiss it first. If the player dismisses and destroys their last seal of a species, the `pet_owned` progression row (XP/name) is preserved so re-acquiring/unsealing that species later restores their companion's progress rather than locking them out.
3. **Naming:**
   - Any bonded pet with a bound Bag seal can be named from the **Companion** tab of the Companion Pets window or via the **Name** button in the Bag action bar.
   - Names are 2–16 code points, filtered server-side by `checkPetNameShape` + `validateCustomName(raw, { allowGuestTag: true })` (blocks profanity, slurs, links, phone numbers, staff/NPC/real-people impersonation, and confusable homoglyphs across all readings while permitting playful animal combinations like "Silver Fox"). Clearing the name (`""`) reverts to the species display name.
   - Pet names are not globally unique across players. If a viewer has blocked a pet's owner (`chat` block list), the viewer sees only the pet's species display name, never the custom name.
4. **Following, XP, HUD Badge & Level-Up:**
   - While summoned, the pet follows its owner across campus with smooth heel-offset movement, terrain grounding, solid/water avoidance, and species-specific gaits. Nearby players see the pet following its owner with its name and level.
   - While summoned, a small **HUD pet badge** shows the active pet's icon, name, level, and XP progress bar; clicking/tapping it opens the Companion Pets window.
   - While summoned, the pet gains XP from the owner's real campus play (active on-foot exploring minutes, study task claims, counted class lessons, Skill Books read, and courses passed), up to 300 pet XP per Reno day.
   - Crossing a level threshold (Lv 2..10) triggers a non-blocking **Pet Level-Up** banner for the owner and a brief golden-blue 3D ring/sparkle burst around the pet visible to both the owner and nearby players.

---

## 3. Exact Numbers & Economy Balance

### 3.1 The Six Companion Species

| Item id (`kind`) | Species id | Display name | Rarity | Source | Stall price (WB) | Initial bound | Tradeable while sealed | Market band (WB) | Accent colour | Locomotion |
|---|---|---|---|---|---|---|---|---|---|---|
| `pet.wolf-pup` | `wolf-pup` | Wolf Pup | `common` | Pet Stall | 250 | Yes (`bound=1`) | No | — | `#7b93b0` | Trotting canine at heel, wagging tail |
| `pet.jackrabbit` | `jackrabbit` | Desert Jackrabbit | `common` | Pet Stall | 320 | Yes (`bound=1`) | No | — | `#c9a87a` | Bounding desert hops, tall ears |
| `pet.sage-grouse` | `sage-grouse` | Sage Grouse | `common` | Pet Stall | 400 | Yes (`bound=1`) | No | — | `#8b9d77` | Strutting waddle, fanned tail |
| `pet.tahoe-trout` | `tahoe-trout` | Lake Tahoe Trout | `uncommon` | Pet Stall | 750 | No (`bound=0`) | Yes | 200–20,000 | `#3da8c4` | Floating clear water bowl with swimming trout |
| `pet.raven` | `raven` | Campus Raven | `uncommon` | Rare drop | — | No (`bound=0`) | Yes | 200–20,000 | `#5e5285` | Shoulder-height fluttering/gliding bird |
| `pet.bighorn-lamb` | `bighorn-lamb` | Bighorn Lamb | `rare` | Rare drop | — | No (`bound=0`) | Yes | 500–20,000 | `#dfb968` | Nimble mountain prance, curved gold horns |

All six items have `category: 'pet'` and `stack: 1`. Market bands cap at 20,000 WB (matching rare clothing's existing ceiling).
Total Pet Stall purchase sink (one of each stall species): **1,720 WB** (mints 0 WB).

### 3.2 Rare Drop Rates & Daily Roll Caps (`PETS_ENABLED=1` only)

Drops use a **dedicated pet RNG stream** (`petRng`, independent of `econStore`'s `rng`) so the existing Book Chest / Clothing Box RNG streams and the 200-seed supply gate reproduce identically. Existing `rollBookChest`, `rollCourseChest`, and `rollClothingBox` are untouched.

Because Book Chests are uncapped per day, chest pet drop rolls are capped at the **first 3 Book Chests opened per Reno day** (`PET_DAILY_CHEST_ROLLS = 3`), and every holder is capped at **at most 1 pet drop per Reno day** (`PET_DAILY_DROPS_MAX = 1`) across both chests and course completions:

| Trigger | Bighorn Lamb (`rare`) | Campus Raven (`uncommon`) | Nothing | Daily guard |
|---|---|---|---|---|
| Book Chest opened (`openContainerBody`) | 50 / 10,000 (0.5%) | 200 / 10,000 (2.0%) | 97.5% | First 3 chests / Reno day; max 1 drop / day |
| Course passed (`courseRewardBody`, `granted: true` only) | 300 / 10,000 (3.0%) | 800 / 10,000 (8.0%) | 89.0% | Max 1 drop / day; never on guest-merge completions |

`openContainerBody` runs the pet drop hook strictly for Book Chests (`row.kind === 'chest.book'`, never `chest.unr` or `box.wear`) after its existing roll and `takeFrom`, using the already-read `bindOut` (`bind_contents`) flag and appending any drop to `opened[]` so the Bag chest-open toast reports it.

Expected drop rate for a diligent player (3 roll-eligible chests/day + ~0.4 courses passed/day), and upper bound for a heavy grinder (still capped at 3 chest rolls/day):
- Campus Raven: ~1 drop every 10–12 days of diligent play.
- Bighorn Lamb: ~1 drop every 35–40 days of diligent play.

### 3.3 Pet Level Curve (Lv 1 to Lv 10)

Level is always derived from stored `xp` via one pure function `petLevelOfXp(xp)` (never stored in a separate column that could drift).

| Level | Cumulative XP | XP for this level | Daily Paid Study Task WB Bonus (first 3 paid tasks/day) | Study XP Bonus (`+L%`, min +1 XP) |
|---|---|---|---|---|
| 1 | 0 | — | +1 WB | +1% (min +1 XP) |
| 2 | 60 | 60 | +1 WB | +2% (min +1 XP) |
| 3 | 160 | 100 | +1 WB | +3% (min +1 XP) |
| 4 | 310 | 150 | +1 WB | +4% (min +1 XP) |
| 5 | 520 | 210 | +2 WB | +5% (min +1 XP) |
| 6 | 800 | 280 | +2 WB | +6% (min +1 XP) |
| 7 | 1,160 | 360 | +2 WB | +7% (min +1 XP) |
| 8 | 1,620 | 460 | +3 WB | +8% (min +1 XP) |
| 9 | 2,200 | 580 | +3 WB | +9% (min +1 XP) |
| 10 (Max) | 2,920 | 720 | +4 WB | +10% (min +1 XP) |

All six species share the exact same bonus table: rarer pets are prestige and visual flair, never stronger than a student's starter Wolf Pup.

### 3.4 Pet XP Sources & Daily Cap

XP is awarded **only** to the holder's currently valid active summoned pet, **only** on the server, capped before write at **300 pet XP per Reno day** per holder across all species (and 0 once the active pet reaches Lv 10 = 2,920 XP):

| Activity | Pet XP | Anti-abuse guard |
|---|---|---|
| Active on-foot exploration minute | +4 XP / min | Triggered by YEAR's per-holder movement lease (`onPetFlow`) when >= 5 m walked on foot (never broom flight) during the minute; max 30 min (120 XP) / Reno day |
| Study task claimed (`econ_task`) | +25 XP | Existing arrival + 3 s dwell + 20 s gap; bounded by 300/day cap |
| Counted class lesson (`recordCourseSession`) | +35 XP | Existing YEAR server-authoritative class completion |
| Skill Book read (`econ_read`) | +10 XP | Existing ECON book consumption |
| Course passed (`course_reward`) | +60 XP | Once per paid course completion |

Time to reach Lv 10 for a diligent player (~200 pet XP/day): ~14–15 Reno days. Hard floor at daily cap (300 XP/day): 10 Reno days.

### 3.5 Wolf Bucks, Study XP & Supply Gate Safety Proof

Baseline repeatable daily Wolf Bucks income (`shared/econ.js`):
- 3 paid study tasks/day × 25 WB = **75 WB/day**
- Counter book sales: max 6/day × 8 WB = **48 WB/day**
- Maximum repeatable daily WB income: **123 WB/day**

With an active pet:
- **WB bonus (`pet_bonus` ledger row)**: applies **only** on the first `TASK_BONUS_PER_DAY = 3` paid study tasks per Reno day (`1..4 WB` per paid task). Never applies to 4th+ unpaid tasks, counter sales, market trades, quests, or course rewards. If the holder is at `MAX_SILVER` (`silverRoom === 0`), the bonus cleanly skips rather than failing the task claim.
- Maximum extra WB per day: **+3 WB/day** at Lv 1–4 (+2.4% of 123 WB ceiling), scaling to a hard ceiling of **+12 WB/day** at Lv 10 (+9.75% of 123 WB ceiling).
- **Net sink check**: Buying the starter Wolf Pup (250 WB) takes **83 days** at Lv 1–4 (+3 WB/day) or **21+ days at Lv 10** (after 10–15 days of leveling) to pay back; buying all 4 stall pets (1,720 WB) takes **>143 days** at max level. Even for a player who receives a free dropped pet, the permanent faucet is strictly bounded at <= +12 WB/day (<10% of the daily repeatable ceiling).
- **Study XP bonus**: `Math.max(1, Math.ceil(baseXp * level / 100))` on paid study tasks (`baseXp = 20` -> `+1..+2 XP`, committed in the same transaction via deed key `p:t:<holder>:<seq>`) and counted class lessons (`baseXp = 25` -> `+1..+3 XP`, committed in the same session transaction via `p:c:<holder>:<courseId>:<n>`). Player XP never mints Wolf Bucks, Skill Books, passes, or credits (though reaching Lv 5 slightly faster unlocks Market eligibility sooner, by at most ~5–10%).
- **Supply gate & grinder verification**: `server/econ/sim.test.js` (200 seeds) and `server/pets/supply-gate.test.js` (200 seeds + active Lv 10 pet + heavy task-grinder profile) verify: diligent FOUR p90 <= day 10, light FOUR median <= 2× diligent median, 0 stall days, daily chest drops strictly <= 1/day, daily WB bonus strictly <= 12/day, and 0 invariant problems.

---

## 4. Data Model

Zero changes to `econ_*` tables (`ECON_SCHEMA_ID = 'econ-released-1'` stays untouched). Pet state lives in `year.sqlite` alongside `broom_*` tables through `yearStore.db` and `yearStore.tx()`, so Wolf Bucks charges, Bag item writes, and pet state commit in one atomic SQLite transaction.

### 4.1 New Tables (`PET_SCHEMA_ID = 'pets-1'`)

All `CHECK` constraints use generous fixed structural bounds (matching `PASS_SCHEMA_MAX` in `server/econ/store.js`); exact tuning caps (`2920`, `300`, `30`, `3`, `1`) are enforced in code before every write so future retunes never require a schema migration or trigger `PetSchemaError`.

```sql
CREATE TABLE pet_meta (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE pet_owned (
  holder     INTEGER NOT NULL,
  kind       TEXT    NOT NULL,
  name       TEXT    NOT NULL DEFAULT '',
  xp         INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0 AND xp <= 1000000),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (holder, kind)
) WITHOUT ROWID;

CREATE TABLE pet_active (
  holder     INTEGER PRIMARY KEY,
  kind       TEXT    NOT NULL,
  updated_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE pet_daily (
  holder       INTEGER NOT NULL,
  day_key      TEXT    NOT NULL,
  xp_earned    INTEGER NOT NULL DEFAULT 0 CHECK (xp_earned >= 0 AND xp_earned <= 100000),
  walk_minutes INTEGER NOT NULL DEFAULT 0 CHECK (walk_minutes >= 0 AND walk_minutes <= 1440),
  chest_rolls  INTEGER NOT NULL DEFAULT 0 CHECK (chest_rolls >= 0 AND chest_rolls <= 1000),
  drops_today  INTEGER NOT NULL DEFAULT 0 CHECK (drops_today >= 0 AND drops_today <= 100),
  PRIMARY KEY (holder, day_key)
) WITHOUT ROWID;
```

Schema guard (same fail-closed rule as `server/broom/store.js`): `petSchemaStatus(db)` inspects `sqlite_master` for `pet_*` objects (`name LIKE 'pet\\_%' ESCAPE '\\' OR tbl_name LIKE 'pet\\_%' ESCAPE '\\'`). Empty -> creates the 4 tables and writes `pet_meta('schema_id') = 'pets-1'`. Exact match -> uses it. Any mismatch -> throws `PetSchemaError` before writing a byte and pets stay closed.

### 4.2 Economy Catalogue, Ledger, Merge, Forget & Rollback

- `shared/pets.js` exports frozen `PET_ITEMS` (no import from `shared/econ.js`). `shared/econ.js` adds one import and one spread line (`...PET_ITEMS`) in `ITEMS`.
- `server/econ/store.js` adds three `LEDGER_KINDS`:
  - `pet_buy`: `silver_delta = -price`, `item_kind = kind`, `qty_delta = +1`, `req_id`
  - `pet_drop`: `item_kind = kind`, `qty_delta = +1`, `note = 'chest' | 'course:<courseId>'`
  - `pet_bonus`: `silver_delta = +bonus` (1..4), `note = '<dayKey>#<seq> <kind> lv<L>'`
- **Market server filter**: `marketWhere` and `validFilter` in `server/econ/store.js` accept `cat === 'pet'` (`l.kind LIKE 'pet.%'`).
- **Merge** (called from inside ECON's `mergeBody` / `replayMergeBody` — never replacing `year.econHooks`):
  - Always merges `pet_daily` taking `MAX(...)` per `day_key` (so a same-day sign-in never doubles daily caps).
  - When `carried === true`: for each `pet_owned` row of the guest, upserts into the account keeping `MAX(xp)` (and keeping the guest's custom name only if the account had no non-empty name for that species); if the account has no valid `pet_active` and the guest had one, adopts it (provided the account now holds a bound Bag seal for it).
  - Always deletes all `pet_*` rows of `guestId`.
- **Forget & Sweep**: called from inside ECON's `forgetInTx` (covering account deletion and stale-guest prune), plus a periodic `sweep()` that deletes rows for holders no longer in `holders` (never sweeping when `holders` is empty).
- **Non-throwing hooks**: every pet XP / bonus / drop hook called from an ECON or YEAR transaction computes capped values before writing and catches internal errors so a pet hook failure is logged and skipped rather than rolling back the player's study task, book read, class session, or course completion.
- **Rollback plan**: once `PETS_ENABLED=1` has been enabled on a live database and `pet.*` rows exist in `econ_items`, rolling back is done by setting `PETS_ENABLED=0` and `VITE_PETS=0` on this release (which keeps `PET_ITEMS` in `shared/econ.js` so `checkInvariants()` stays clean and the Market stays open while pets are inert). Rolling back to a pre-pet commit (`102dab3f`) after `pet.*` items were written requires either keeping `shared/pets.js` + `ITEMS` spread or removing `pet.*` test data first, because pre-pet `checkInvariants()` flags unknown item kinds and puts the Market into read-only mode.

---

## 5. Server Authority, Protocol & Admin CLI

Client frames use the `pet_` prefix (`net.sendExt`, allowed only when `VITE_PETS=1`, max frame 512 bytes). Server intercepts `pet_*` frames via `conn.onMsg` wrapper in `server/pets/index.js` when `PETS_ENABLED=1` (zero changes to `server/core/hub.js` or `shared/protocol.js`).

### 5.1 Mixed Rollout & Off-Server Safety

- Following `server/broom/index.js`: on `hub.onJoin`, when `PETS_ENABLED=1` (and YEAR + ECON attached and schema open), the server pushes `pet_cfg { on: true, v: 1 }`.
- A `VITE_PETS=1` client starts with `cfg.on = false` and **sends ZERO `pet_*` frames until it receives `pet_cfg { on: true }`** from the server. Against a pets-off server, zero `pet_*` frames are ever sent and zero hub violations can occur.
- Incoming `pet_*` frames on a pets-on server consume the hub's shared per-connection rate bucket first (`conn.buckets['*']`), then the per-holder pet rate limit (4 actions/s, burst 8). Unknown `pet_*` frame types answer `{ t: 'pet_result', ok: false, code: 'bad_args' }` without passing to `hub.js`.
- If ECON did not attach, is held (`hub.econHeld`), or refused its schema, pets remain closed (`pet_cfg { on: false, v: 1 }`) and all actions refuse `pets_off`.

### 5.2 Wire Frames

**Client -> Server** (every mutating action carries `req` matching `/^[A-Za-z0-9_-]{8,28}$/`, prefixed `pet:` in `server/pets/index.js` and normalized to `pet_<req>` inside `server/econ/index.js` `runPetRequest` so `econ_requests` `REQ_RE` stays untouched and every action replays idempotently):

| Frame | Fields | Purpose |
|---|---|---|
| `pet_hello` | `{}` | Request fresh `pet_state` and nearby `pet_near` |
| `pet_buy` | `{ req, kind }` | Adopt a stall pet for WB |
| `pet_summon` | `{ req, itemId, unseal?: boolean, mode?: 'toggle'\|'summon'\|'dismiss' }` | Summon or dismiss a Bag pet item; `unseal: true` required on first summon of an unbound tradeable pet; stored result in `econ_requests` prevents toggle flip on retry |
| `pet_dismiss` | `{ req }` | Dismiss currently active pet (idempotent no-op if none active) |
| `pet_rename` | `{ req, kind, name }` | Set or clear (`""`) custom name on a bonded pet |

**Server -> Client:**

| Frame | Fields | Purpose |
|---|---|---|
| `pet_cfg` | `{ on: boolean, v: 1 }` | Pushed on join and state transitions |
| `pet_state` | `{ ok, active: { kind, species, name, display, xp, level, curLevelXp, nextLevelXp, wbBonus, xpBonusPct } \| null, owned: { [kind]: { name, xp, level } }, dailyXp, dailyCap, atStall }` | Authoritative pet roster & active companion for holder (`active.name` is raw custom name `''` when unset; `active.display` is the shown name) |
| `pet_result` | `{ req, ok, act?, code?, ... }` | Answer to mutating request |
| `pet_levelup` | `{ kind, species, name, level, wbBonus, xpBonusPct }` | Sent to holder's live tabs on level-up |
| `pet_near` | `{ entries: [{ id, sp, lv, name, fx? }] }` | Interest-filtered active pets of nearby players in `conn.known`; `sp: null` means dismissed |

### 5.3 Server Checks & Refusal Codes

- **`pet_buy`**: `pets_off`, `retired`, `rate`, `not_for_sale`, `pet_already_owned` (for starter bound species when holder already has a bound Bag seal of that species), `not_at_place` (on foot within 14 m of Quad Market `atMarket` or 40 m of Joe Crowley Student Union `atJoe`), `not_enough_silver`, `bag_full` (explicit free-slot check; never lands in Pending). Starter purchases insert `pet_owned` with `ON CONFLICT(holder, kind) DO NOTHING`.
- **`pet_summon`**: `pets_off`, `retired`, `rate`, `bad_args`, `no_item` (`itemId` must belong to holder in `place = 'bag'` with `category === 'pet'`; listed or pending items refuse `no_item`).
  - Bound (`bound = 1`): ensures `pet_owned` (`ON CONFLICT DO NOTHING`); dismisses if `mode === 'dismiss'` or (`mode !== 'summon'` and already active), otherwise sets `pet_active`.
  - Unbound (`bound = 0`): refuses `pet_already_owned` if holder already holds a `bound = 1` Bag seal of `row.kind`; refuses `confirm_unseal` unless `msg.unseal === true`; otherwise binds `econ_items.bound = 1`, ensures `pet_owned`, sets `pet_active`, bumps wallet `rev`, and pushes `econ_state` + `pet_state` + `pet_near`.
- **`pet_rename`**: `pets_off`, `retired`, `rate`, `rename_cooldown` (5 s per holder), `not_owned` (must hold a bound Bag seal + `pet_owned` row of `kind`), `bad_name` (non-empty name fails `checkPetNameShape` or `validateCustomName(raw, { allowGuestTag: true })`).
- **Active validity**: `validActive(holderId)` verifies a `bound = 1` Bag seal exists for `pet_active.kind` on hello, summon, tick, and after destroy/merge/admin. If missing, clears `pet_active` and broadcasts `sp: null`.
- **Multi-tab & holder changes**: every live connection of a holder shares the holder's active pet; `onHolderChange` immediately pushes refreshed `pet_state` and broadcasts `pet_near` (`sp: null` if new holder has no active pet, or new pet info). Socket close prunes per-recipient sent maps.

### 5.4 Admin CLI (`server/admin/cli.js` + `server/pets/admin.js`)

- `node server/admin/cli.js pets grant <pid|holder=<id>> <kind> [level]`
  - Validates `<kind>` (`petByKind`), optional `[level]` integer `1..10` (default `1`), checks `writeRefusal` (launched, no pending merges), settles holder, grants 1 bound Bag seal (`ledgerKind: 'admin'`, `note: '<actor>: pets grant <kind> lv<level>'`, system placement), ensures `pet_owned` row, and sets `xp = Math.max(curXp, PET_XP_TABLE[level])` inside one transaction. Prints invariant status (`clean`) and writes chat audit log.
- `node server/admin/cli.js pets clear-name <pid|holder=<id>> <kind>`
  - Clears `pet_owned.name = ''` for moderation, writes audit log.

---

## 6. 3D Art, Animation & Follow Physics

### 6.1 Single-Mesh Low-Poly Procedural Models (`src/pets/geo.js`)

All 6 pets are built purely procedurally with Three.js `BufferGeometry` + `aRig` / `aPivot` vertex animation (exact same technique as `src/life/geo.js` and `src/life/render.js`, zero external assets, zero texture downloads):
- Model frame: forward `+x`, up `+y`, right `+z`, feet on `y = 0`, metres.
- **Triangle budget**: **<= 450 triangles per pet**.
- **Draw calls**: **1 draw call per active visible pet** (single merged vertex-animated mesh per pet; 2 for Lake Tahoe Trout: opaque animated fish + translucent floating bowl).
- **Lighting**: shared flat-shaded vertex-colored `MeshStandardMaterial` patched with `patchCharacterNightMaterial` (`src/avatar/nightMat.js`), giving crisp moonlit rim and warm campus bounce at night with **zero extra lights** and `castShadow = false`.

### 6.2 Follow Controller (`src/pets/follow.js`)

Pure JS module (no Three.js) shared by local and remote pets:
- Target anchor: `1.35 m` behind-right of owner's heading, nudged smoothly off `solid(x, z)` / `waterAt(x, z)`.
- Smooth damped chase matching owner speed up to `12 m/s`; idles gracefully within `0.45 m` facing owner; teleports beside owner if distance exceeds `18 m`.
- Terrain grounding via `heightAt(x, z)` for ground pets; hover height (`0.85 m` Trout bowl, `1.20 m` Raven) above ground for aerial/floating pets.
- Broom flight: when owner is airborne, pets glide softly beside/behind the rider and return cleanly to terrain on landing.
- Culling & caps: draws up to 16 (high) / 12 (medium) / 10 (low) nearest visible pets within 75 m; a remote player's pet is only drawn while that player has a visible live position in `link.players` (never stranded when an avatar is culled or disconnected).
- Level-up VFX: pooled golden-blue expanding ring + rising low-poly star motes for `2.2 s` (zero per-frame allocations; simplified under `prefers-reduced-motion`).

### 6.3 Pet Nameplates (`src/net/overlay.js`)

Active pets within 22 m show a subtle tag on the existing `#net-overlay` 2D canvas: `Lv N Name`, placed after student and NPC tags in the collision list so pet tags never cover player/NPC names. For any remote owner on the local player's chat block list, the tag displays the species display name only.

---

## 7. UI & Responsive Layout (Desktop 1440×900 & Phone 390×844)

### 7.1 Bag Integration (`src/econ/inventory.js` + `src/pets/install.js`)

- **Bag header button**: when `pet_cfg.on === true`, a compact `Pets` button (`Pets` or `Pets · Lv N`) appears in `.econ-inv-head` between the title and `×`. Adds **0 px** of vertical height to the Bag body, preserving `econ-fit` row-1 visibility on every screen including `375×667`, `360×740`, `390×844`, and `844×390`.
- **Bag grid slots (pet name + level on item)**: `category: 'pet'` tiles render their species SVG icon with accent colour and light outline, a crisp top-left `Lv N` badge (or `SEAL` for unbound tradeable seals), and a clean 1-line truncated pet name strip at the bottom of the tile (`Luna` / `Wolf Pup`), plus an active accent border when summoned.
- **Bag tooltip & action bar**: show full pet name, species, level, XP progress, bonus text, bound/tradeable state, `Summon` / `Dismiss` / `Unseal` button, `Name` button (for bonded pets), and `Destroy` (disabled while active).

### 7.2 HUD Small Pet Badge (`src/pets/hud-badge.js`, `src/pets/pets.css`)

- Compact clickable pill shown on the HUD **only while a pet is actively summoned** (opens the Companion Pets window on click/tap).
- Contents: mini species icon, pet name (truncated cleanly), `Lv N`, and a sleek horizontal XP bar (`role="progressbar"`).
- Placement:
  - Desktop (`>= 1161px`): bottom-center cleanly to the right of `.mmo-abar` (`bottom: calc(var(--sab, 0px) + 12px); left: calc(50% + 128px)`). Narrow desktop (`701–1160px`): top-left clear of clock/chat/econ-col.
  - Phone (`390×844` portrait & `844×390` landscape): on portrait phones (`<= 700px`), compact pill positioned at bottom-left cleanly above the `Chat` pill (`bottom: calc(var(--sab, 0px) + 226px); left: calc(var(--sal, 0px) + 10px)`); on short landscape phones (`max-height: 500px`), centered under the top edge between clock and minimap — verified zero-overlap in `tools/econ-fit.mjs --pets`.
- Auto-hides whenever any window, modal, menu, or typing state is open (`.has-modal`, `.mmo-has-win`, `.yr-has-modal`, `.calm-menu-open`, `.chat-typing`, `:has(.mmo-win:not([hidden]))`).

### 7.3 Companion Pets Window (`src/pets/panel.js`, `src/pets/pets.css`)

- Own `mmo-win pet-win` layer on the shared layer stack (Esc closes it; opaque flat panel on phones above the 236 px touch-control safe zone; hides `.toast` behind it on `.compact` phones).
- Two tabs: **Companion** (active pet card, XP bar, daily XP counter, active bonus line, Rename form with live character counter and server feedback, Dismiss button, plus owned Bag pets list) and **Pet Stall** (4 adoptable pets with bound/tradeable pills, Adopt confirm dialog, away banner + "Show the way" guide pin to Quad Market / Joe's Bookstore, and Rare Campus Drops card).
- Unseal confirmation modal (`alertdialog`, Esc closes) before binding a tradeable pet for the first time.

### 7.4 Player Market Integration (`src/econ/market.js` + `server/econ/store.js`)

- Server accepts `cat: 'pet'` in `marketPage` / `marketSellers` (`l.kind LIKE 'pet.%'`).
- In `VITE_PETS=1` builds, Market Buy adds a **Pets** category chip beside **Books** and **Clothes**, and Market Sell lists `category: 'pet'` Bag items (unbound tradeable seals selectable; starter/bonded pets shown with `"Bound to you: cannot be sold"`).
- In `VITE_PETS=0` builds, Market UI is unchanged.

### 7.5 Pet Level-Up Flourish (`src/pets/levelup.js`)

- Non-blocking compact card near top-center (`pointer-events: none`, `aria-live="polite"`): species icon, `"Luna reached Pet Lv 2!"`, and new bonus line. Auto-dismisses after 3.2 s. Respects `prefers-reduced-motion`.

---

## 8. Performance, Size & Compatibility Budgets

- **Bundle size (`VITE_PETS=0`)**: the entire `src/pets/**` lazy chunk is omitted by Rollup (0 bytes); `shared/pets.js` (~3 KiB raw / ~1.3 KiB gzipped) is included via `shared/econ.js` so `VITE_PETS=0` builds still recognize `pet.*` item kinds cleanly.
- **Bundle size (`VITE_PETS=1`)**: `src/pets/**` chunk < 40 KiB gzipped; zero external binary/texture assets -> release pack stays well under the 40 MiB cap.
- **Per-frame GPU cost**: <= 450 triangles and 1 draw call per visible pet (2 for Trout bowl), zero extra lights, zero shadow casting, zero per-frame allocations, capped at 16/12/10 pets.
- **`deploy/pack.sh` & `deploy/public-build.env`**: `[VITE_PETS]='0 1'` added to `ALLOWED` in `deploy/pack.sh`; 1 comment line added in `deploy/public-build.env` (default off, <= 4,096 bytes, header sentence preserved verbatim).

---

## 9. File Ownership & Integration Plan

No two writers edit the same file:

| Part | Files owned | Summary |
|---|---|---|
| **Part 1 — Shared rules** | `shared/pets.js`, `shared/pets.test.mjs` | Species catalogue, XP/level/bonus math, name shape check, stall & drop constants, tests |
| **Part 2 — Server authority & admin** | `server/pets/store.js`, `server/pets/index.js`, `server/pets/admin.js`, `server/pets/pets.test.js` | SQLite `pet_*` schema, handlers, idempotency, XP/bonus/drop hooks, `pet_near` sync, admin grant/clear-name, tests |
| **Part 3 — 3D pets & follow** | `src/pets/geo.js`, `src/pets/follow.js`, `src/pets/render.js`, `src/pets/pets-3d.test.mjs` | Single-mesh vertex-animated low-poly models, day/night shader patch, follow physics, level-up VFX, tests |
| **Part 4 — Client UI, Bag tiles & HUD badge** | `src/pets/client.js`, `src/pets/icons.js`, `src/pets/panel.js`, `src/pets/hud-badge.js`, `src/pets/levelup.js`, `src/pets/pets.css`, `src/pets/install.js`, `src/pets/index.js`, `src/pets/client.test.mjs`, `src/pets/panel.test.mjs` | Wire client, Companion/Naming/Stall window, HUD pet badge, Bag tile & header hooks, responsive CSS, tests |
| **Part 5 — Seams, Market, CLI, Build & QA** | `shared/econ.js`, `server/core/names.js`, `server/year/index.js`, `server/econ/store.js`, `server/econ/index.js`, `server/index.js`, `server/admin/cli.js`, `src/net/index.js`, `src/net/overlay.js`, `src/econ/model.js`, `src/econ/inventory.js`, `src/econ/client.js`, `src/econ/market.js`, `src/main.js`, `package.json`, `deploy/pack.sh`, `deploy/public-build.env`, `tools/econ-fit.mjs`, `tools/pets-fit/harness.js`, `tools/qa/pets-qa.mjs`, `server/pets/supply-gate.test.js` | Minimal hooks, `allowGuestTag` in `names.js`, YEAR flow/session hooks, Market `pet` category, CLI wiring, switches, layout fit harness, supply gate, GPU QA script |

---

## 10. Verification & Acceptance Criteria

1. Full `npm test` twice with 0 failures:
   - Default env (switches off)
   - Full feature env: `CREDITS_120=1 STORY_ENABLED=1 BROOM_UPGRADES=1 ECON_MARKET=1 SEASON_SANTA=1 WARDROBE_ENABLED=1 PETS_ENABLED=1`
2. Economy invariants (`checkInvariants()` + `checkPetInvariants()` clean) + `server/econ/sim.test.js` & `server/pets/supply-gate.test.js` (200-seed supply gate + active Lv 10 pet + grinder profile) + `tools/econ-fit.mjs` layout sweep with pets on.
3. Real `deploy/pack.sh <head> release-out` run verifying release tarball < 40 MiB and `deploy/public-build.env` <= 4,096 bytes.
4. `docs/oss/export.sh` passing 6/6 gates cleanly.
5. Real GPU browser QA (`tools/qa/pets-qa.mjs`) on desktop `1440×900` and phone `390×844` capturing stills of:
   - Pet following the avatar (day and night) with HUD pet badge visible
   - Pet in the Bag (showing pet name + level on item)
   - Summon / naming UI (and Pet Stall)
   - Pet level-up celebration
   - Another player's pet seen from a second client
6. Two independent cross-family read-only code reviews per part on the exact final commit SHA, plus drift gate (`docs/designs/pets-DRIFT.md`) with zero open discrepancies.

---

## 11. Stated Limits

- Guests may adopt, summon, level, and name pets (stored on their guest holder, carried on first guest-to-account merge as bound items, swept on guest expiry); Player Market trading remains signed-in Level 5+ only per existing Market rules.
- At most one pet is active per player at a time; there are no pet battles, pet inventory bags, or pet feeding/hunger timers in v1.
- Pets are drawn in the realistic campus look (`real`) and classic/realm looks alike (pure Three.js meshes in `engine.scene`), with no external model or texture downloads.
- Ambient simulated students do not spawn pets in v1, so player companions stand out cleanly on campus.
- `docs/night/integration/SWITCHES.md` is not edited (it stops at broom flight and omits later switches; switches are documented in this spec and `deploy/public-build.env`).
