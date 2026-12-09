# Quad Attractions (Photo Booth, Claw Machine, Food Truck & Busker)

Status: spec v2 (revised after cold reviews by Claude Opus 5.5 and Mistral Large 4; all blocking and non-blocking findings addressed).
Switches: server `QUAD_FUN=1`, build `VITE_QUAD_FUN=1` (both default off; `?quadfun=0` disables for one page; when off, `vite.config.js` strips `// @quadfun` lines so `src/quadfun/` is `0 B` in `dist/`, `src/net/index.js` blocks `qf_*` sends, and `server/core/hub.js` answers any `qf_*` frame with `{ t: 'err', code: 'disabled', m: type }` and zero violation score).
Active in `deploy/public-build.env`: `VITE_QUAD_FUN=1` (header intact, `<= 4096 B`; `deploy/pack.sh` `ALLOWED` includes `[VITE_QUAD_FUN]='0 1'`).
Rebase dependency: coordinates with Professor Errands (`feat/professor-errands`, commit `0b3978a5`, about to land on `origin/main`). `shared/quad-hub.js` carries `HUB_FREE_SPOTS`, `quadStalls`, `quadPeople`, `quadStrings`, and `HUB_CENTRE_RESERVED_R` with matching signatures so this branch rebases cleanly onto `origin/main` as soon as errands lands.

## 1. Purpose

Fill the Quad (campus centre) with playful, social gathering spots so students linger, emote, snap group keepsake photos, grab snacks, and spend small amounts of Wolf Bucks (WB) on cosmetic fun—in the same warm, busy town-square spirit as Madame Sierra the fortune reader.

Two attractions occupy the ring spots vacated when Professor Errands (`PROF_ERRANDS=1`) moves the five professors out to their department buildings (`HUB_FREE_SPOTS` in `shared/quad-hub.js`). The other two sit on open south-flank edges of the Quad lawn, keeping the open middle of the Quad (`HUB_CENTRE_RESERVED_R = 10.5 m` around the holiday tree) free for the parallel Snow Golem lane and keeping every archway, lane, and walking path clear.

## 2. Layout & Placement (`shared/quad-hub.js`, `shared/quadfun.js`)

All coordinates live in Quad local metres (`lx` east, `lz` south, tree at `(0, 38)`, ring `r = 12.6 m`, `HUB_NORTH_EDGE = 24.5`, `faceDeg`: 0 south, 90 west, 180 north, 270 east) and transform through `quadFrame(ring)`.

| Attraction | ID | Primary Spot (`profErrands: true`) | Fallback Spot (`profErrands: false`) | Size (`w × d`) | Primary / Fallback Facing |
|---|---|---|---|---|---|
| **Claw Machine** | `claw` | `HUB_FREE_SPOTS[0]` (`faculty-west`, `deg 249`, `lx -11.76, lz 33.48`) | `lx -13.2, lz 61.5` | `3.6 × 2.0 m` | `291°` (tree) / `270°` (east) |
| **Photo Booth** | `photo` | `HUB_FREE_SPOTS[1]` (`faculty-south`, `deg 291`, `lx -11.76, lz 42.52`) | `lx 13.2, lz 63.2` | `4.6 × 2.0 m` | `249°` (tree) / `90°` (west) |
| **Reno Food Truck** | `truck` | South-East Quad edge (`lx 12.2, lz 55.2`) | *(same)* | `5.0 × 2.4 m` | `120°` (NW toward South Arch) |
| **Street Busker** | `busker` | South-West Quad edge (`lx -9.8, lz 55.0`) | *(same)* | `3.0 × 2.0 m` | `220°` (NE toward South Arch) |

### Safety, Spot Sync & Compatibility Invariants
- **No server/client spot mismatch**:
  - `qf_cfg` sends `{ on, v: 1, profErrands }`.
  - The client renders primary (`ring`) spots iff the client actually removed the two `FACULTY` stalls (`profErrands` active on the client); otherwise it renders the clean fallback spots (`claw` at `(-13.2, 61.5)`, `photo` at `(13.2, 63.2)`) so attractions never collide with standing `FACULTY` stalls.
  - The server's proximity check `atQuadFunSpot(conn, id)` accepts on-foot proximity (`<= 16 m` horizontal + `year.footCheck(conn, 'The Quad', Infinity)`) to **either** the primary or fallback spot of that attraction (both are strictly inside The Quad). Thus a `?errands=0` page or staggered rollout never soft-locks.
- **Verified numerical clearances**:
  - All 6 footprints (4 primary + 2 fallback) stay strictly inside the Quad lawn polygon (`QUAD_AREA_ID = 'w354410223'`), south of `HUB_NORTH_EDGE` (`lz >= 24.5`), outside `HUB_CENTRE_RESERVED_R = 10.5 m` from `(0, 38)`, clear of all walkways (`|lx| >= 3.4` for `lz 51..68`, `|lx| >= 2.4` for `lz 24.8..31` & `45..51.2`), `>= 2.4 m` from each other (including `photo_fb` to `truck` = `2.60 m`), and `>= 2.0 m` from every active stall, prop, and NPC.
  - Busker dance lawn begins at `lz >= 52` (clear of Fortunes tent corner at `(-6.3, 51.1)`).
- **Minimap & Full Map markers**:
  - `src/ui/minimap.js` and `src/ui/fullmap.js` support additive marker providers (`api.addMinimapMarkers(provider)` + backward-compatible fallback to `api.minimapMarkers`) so Professor Errands and Quad Attractions never overwrite each other regardless of boot order.
  - Custom minimap/fullmap badge glyphs (`cam`, `claw`, `food`, `music`) render cleanly beside `! ? p b`. Fullmap skips `api.places` entries carrying `quadFunId` when their marker is already drawn so labels never double-draw.
- **Overhead 3D markers & Interaction**:
  - One instanced draw call (`src/quadfun/markers.js`, 4-cell canvas atlas, bobbing billboard visible within `75 m`).
  - Food Truck Chef **Mateo** (`qf-truck`, role `'Food Truck Chef'`) and Quad Busker **Juno** (`qf-busker`, role `'Quad Busker'`) are registered as hub talkables (`npcs.addHubPerson`).
  - Photo Booth (`qf-photo`) and Claw Machine (`qf-claw`) are clickable 3D kiosks with matching proximity `E` / tap prompts (`<= 4.5 m` reach on foot; pressing `E`, clicking the kiosk, or tapping the mobile action pill opens their UI).

## 3. The Four Attractions

### 3.1 Photo Booth (Free, Client-Side Only)
- **Cost**: **Free (0 WB)**. Works for students, visitors, and offline/guest players; zero server writes.
- **Stepping in**: Walk within `4.5 m` and open the Photo Booth. The camera locks to a curated portrait angle (`engine.follow.fixed`, restored on exit, matching `src/photo/mode.js`) framing the Photo Booth deck and miniature Reno Arch topper.
- **Group posing (up to 4 players)**: Detects up to **4** players within `5.5 m` of the booth centre (local player + up to 3 nearest live remote players) and displays `In frame: N / 4`. Inline one-tap emote bar (`Wave`, `Cheer`, `Dance`, `Clap`, `Laugh`, `Point`, `Shrug`, `Sit`) calls `api.emote(name)` so nearby players pose together live. Optional `3 s` countdown timer lets friends time their poses.
- **Three Frames** (live overlay preview + composited onto output PNG):
  1. `reno-arch` — **Reno Arch**: midnight navy border, illuminated gold arch header `THE BIGGEST LITTLE CITY`, marquee bulbs, footer `unrsimulator.com · The Quad, Reno NV`.
  2. `unr-pride` — **UNR Blue & Silver**: Nevada navy (`#003366`) & brushed silver (`#c9ced6`) varsity double border, corner chevrons, header `NEVADA · THE QUAD`, footer `unrsimulator.com`.
  3. `winter` — **Sierra Winter**: frosted ice-blue & snow-white border with geometric snowflakes and warm twinkle accents, header `WINTER ON THE QUAD`, footer `unrsimulator.com`.
- **Client-side PNG render & Save / Native Share**:
  - Synchronously renders the WebGL scene (`renderer.render(scene, camera)` copied immediately to a 2D canvas, capped at `1600 px` max edge, never requiring `preserveDrawingBuffer`), optionally composites `#net-overlay` name tags when `Names` is toggled on, paints the chosen frame + `unrsimulator.com` URL, and encodes strictly as `image/png` (`toBlob(..., 'image/png')`).
  - **Zero upload / zero server storage**: preview states `"Made on your device. Never uploaded."`
  - **Save PNG** triggers `<a download="unr-quad-booth-YYYYMMDD-HHMMSS.png">`. When `navigator.canShare({ files: [pngFile] })` is true, displays a primary **Share** button using WebKit's single-file payload workaround (matching `src/photo/mode.js`).

### 3.2 Claw Machine (Cosmetic WB Sink, Server-Authoritative RNG, 100% Prize)
- **Cost & Daily Cap**: `CLAW_COST = 15 WB` per play; `CLAW_DAILY_CAP = 10` plays per Reno calendar day (`renoDayKey(nowMs)`), enforced atomically server-side in SQLite (`quadfun_claw_daily`).
- **Non-gambling guarantee & copy**:
  - **Every play awards a bound cosmetic keepsake (`100.0%` prize rate — zero empty outcomes, zero near-miss copy).**
  - Cheerful campus arcade / keepsake wording (`Wolf Pack Claw`, `Drop the Claw`, `15 WB per play`, `Souvenir Odds`, `Every play drops a bound campus keepsake — no Wolf Bucks prizes, not tradeable`, `Plays left today: X / 10`).
  - Dedicated copy hygiene test forbids gambling terms (`gamble`, `bet`, `wager`, `jackpot`, `casino`, `slot machine`, `payout`, `lootbox`, `win big`, `almost had it`, `try again for`).
  - Zero WB payouts, zero tradeable value (`tradeable: false`, `bound: true`, `0 WB` resale). Exact percentage odds for every item are shown directly on the machine UI.
- **Prize Table** (integer weights summing to `10000`, server-authoritative `crypto.randomInt(10000)`, injectable `rng` for deterministic tests):

| Group | Item ID | Display Name | Category / Wear Slot | Weight / Odds |
|---|---|---|---|---|
| Small Hat (`18%`) | `wear.hat.claw-crown` | Tiny Paper Crown | `wear` / `hat` (`acc: 'claw-crown'`) | `600` (`6.0%`) |
| Small Hat | `wear.hat.claw-propeller` | Quad Propeller Cap | `wear` / `hat` (`acc: 'claw-propeller'`) | `600` (`6.0%`) |
| Small Hat | `wear.hat.claw-beret` | Reno Artist Beret | `wear` / `hat` (`acc: 'claw-beret'`) | `600` (`6.0%`) |
| Pet Plushie (`48%`) | `plush.wolf-pup` | Wolf Pup Plushie | `keepsake` (`stack: 10`) | `800` (`8.0%`) |
| Pet Plushie | `plush.jackrabbit` | Desert Jackrabbit Plushie | `keepsake` (`stack: 10`) | `800` (`8.0%`) |
| Pet Plushie | `plush.sage-grouse` | Sage Grouse Plushie | `keepsake` (`stack: 10`) | `800` (`8.0%`) |
| Pet Plushie | `plush.tahoe-trout` | Tahoe Trout Plushie | `keepsake` (`stack: 10`) | `800` (`8.0%`) |
| Pet Plushie | `plush.raven` | Campus Raven Plushie | `keepsake` (`stack: 10`) | `800` (`8.0%`) |
| Pet Plushie | `plush.bighorn-lamb` | Bighorn Lamb Plushie | `keepsake` (`stack: 10`) | `800` (`8.0%`) |
| Keychain (`34%`) | `keychain.arch` | Reno Arch Keychain | `keepsake` (`stack: 20`) | `1200` (`12.0%`) |
| Keychain | `keychain.morrill` | Morrill Bell Keychain | `keepsake` (`stack: 20`) | `1100` (`11.0%`) |
| Keychain | `keychain.wolf-paw` | Silver Paw Keychain | `keepsake` (`stack: 20`) | `1100` (`11.0%`) |

- **Catalogue, Bag & Wardrobe Integration**:
  - `shared/quadfun.js` imports **nothing** from `shared/econ.js` (preventing circular imports). `shared/econ.js` spreads `...CLAW_ITEMS` (`CLAW_WEAR` + `CLAW_KEEPSAKES`) into `ITEMS`. With `rarity: 'keepsake'` and `tradeable: false`, no Book Chest, Clothing Box, weekly rack, or Player Market listing can draw or trade them.
  - `shared/econ-season.js` includes `...CLAW_WEAR` in `ACC_WEAR` (and therefore `ACC_IDS` / `accOf`), and `src/wardrobe/meshes.js` + `mount.js` + `src/real/people/hats.js` render the 3 low-poly hats in 3D when worn (requires `WARDROBE_ENABLED=1` for `look.acc` sync).
  - `src/econ/model.js` adds `category: 'keepsake'` to `itemInfo` (label `"Bound campus keepsake"`, `usable: false`, destroyable) and updates `visibleItems` so visitors (`student === false`) see `wear` and `keepsake` items (never hiding a paid keepsake in a visitor's Bag).
  - `src/econ/inventory.js` adds a `setKeepsakeIconProvider(fn)` hook (mirroring `setPetIconProvider`) so plushies & keychains display custom inline SVG art in the Bag.
  - Server verifies `>= 1` free Bag slot before charging `15 WB` (returns `bag_full` cleanly without charging). Tracks distinct keepsakes ever won in `quadfun_claw_collection` for the `Collection (N / 12)` shelf in the Claw UI.

### 3.3 Reno Food Truck — "Sierra Bites" (Timed Non-Stacking Buffs, WB Sink)
- **NPC**: Chef **Mateo** (`qf-truck`), standing at the serving window of the low-poly `"SIERRA BITES"` Reno food truck.
- **Menu & Effects** (pure WB sink; buffs **never** mint WB; max **1** of each buff active; re-buying refreshes duration without stacking magnitude):

| Item ID | Name | Cost | Buff ID | Duration | Effect |
|---|---|---|---|---|---|
| `hot-cocoa` | Sierra Hot Cocoa | `12 WB` | `warm_hands` | `10 min` | **Warm Hands in Snow**: cozy amber hand-warmth aura & rising steam in snow (cosmetic + snow comfort; 0 WB). |
| `street-tacos` | Reno Street Tacos | `18 WB` | `run_speed` | `5 min` | **`+10%` Run Speed**: `1.10×` on-foot walk/run target speed (`7.2 × 1.10 = 7.92 m/s`, under server `9.0` mode slack & `MAX_SPEED = 18`). Suppressed during active snowball duels and class mini-games so it is never pay-to-win. |
| `churro` | Cinnamon Churro | `20 WB` | `study_xp` | `15 min` | **`+5%` Study XP**: server-authoritative `+5%` bonus XP (`Math.max(1, Math.ceil(baseXp * 5 / 100))`) on paid study tasks & counted course lessons. **Strictly XP only — 0 WB.** |
| `apple-cider` | Truckee Apple Cider | `10 WB` | `cider_glow` | `8 min` | **Cider Sparkle**: warm golden footstep sparkle trail on the Quad (cosmetic; 0 WB). |

- **Server-authoritative non-stacking & XP deed safety**:
  - Stored in `quadfun_buffs(holder, buff_id, expires_at)` with `PRIMARY KEY (holder, buff_id)`. Re-buying executes `ON CONFLICT(holder, buff_id) DO UPDATE SET expires_at = excluded.expires_at`.
  - Study XP hook runs inside a `SAVEPOINT` in `claimTaskInTx` and `onCourseSessionInTx` via `econ.setQuadFunHooks(...)` (mirroring `setPetHooks`), using unique YEAR deed keys `qf:xp:t:${holderId}:${seq}` (task) and `qf:xp:s:${holderId}:${courseId}:${sessionN}` (course session) with `0` WB and `0` credits.
- **HUD display**:
  - `src/quadfun/buff-hud.js` displays compact active-buff chips (icon, short label, live `MM:SS` countdown), positioned clear of `.pet-hud-badge`, minimap, clock, chat box, and phone touch controls on both `1440×900` desktop and `390×844` phone; hidden while modals/sheets are open; visually verified in Metal QA stills.

### 3.4 Street Busker — "Juno" (Spatial Music, Tip Sink, Daily Leaderboard & Synced Group Dance)
- **NPC & 3D Art**: **Juno** (`qf-busker`) on a woven street rug with a low-poly wooden acoustic guitar, strumming sway animation, open guitar case / brass tip jar, warm crate lantern, floating music notes, golden ground beat rings when dancers gather, and a **live 3D chalkboard sign** (`CanvasTexture` painted client-side from the viewer's own filtered `qf_board` frame).
- **Spatial Looping Music (`src/quadfun/busker-audio.js`)**:
  - 100% WebAudio synthesized warm acoustic folk fingerpicking loop (8-bar G-major progression at `108 BPM`, `~17.78 s` loop, plucked triangle/sine chords + gentle bass). Zero audio files fetched.
  - Audible only within `BUSKER_MUSIC_RADIUS = 16 m` of Juno (full gentle volume within `4 m`, smooth quadratic rolloff to `0` at `16 m`).
  - **Real Mute & Volume Controls**:
    - Respects existing MMO sound pref `unr.mmo.prefs.v1` (`sound === false` mutes) AND `engine?.settings?.sound === false` AND a dedicated persisted preference `unr.quadfun.audio.v1` (`{ muted: false, volume: 0.7 }`, safely falling back to in-memory defaults if `localStorage` throws).
    - While within `16 m` of Juno, shows a compact **Busker Audio pill** with one-tap Mute/Unmute & volume slider reachable **without opening Juno's panel** (also mirrored in Juno's panel and MMO `Settings -> Sound`).
    - Strictly creates/resumes `AudioContext` ONLY inside trusted user gestures (`pointerdown`, `keydown`, `touchend`), and silences immediately on `visibilitychange` (hidden), `pagehide`, mute, out-of-range, or `dispose()`.
- **Tipping WB (Pure Sink) & Privacy-Safe Daily Leaderboard**:
  - Quick presets: `5`, `15`, `50`, `100 WB` (server accepts integer `1..500 WB`, capped at `BUSKER_TIP_DAILY_CAP = 2000 WB` per holder per Reno day).
  - Pure sink: debits wallet via `quadfun_tip` ledger row (`silver_delta = -amount < 0`, `qty_delta = 0`), grants zero items and zero WB.
  - `quadfun_tips_daily(day_key, holder, total_wb, updated_at)` stores **no display names** in SQLite. Display names are resolved live when rendering `qf_board`.
  - **Per-socket block filtering**: `qf_board` is rendered **per recipient socket** on the server. For each tipper holder, the server resolves its `pid` (account `pid` or live guest `guestPid`) and checks the viewer's block list (`chatStore.q.blockHas` for signed-in viewers, `viewer.meta.s2.guestBlocks` for guests; fail-closed if unreadable, and masking until block state is known). Blocked tippers appear as `"A generous student"`. Each client paints Juno's 3D chalkboard sign from its own filtered `qf_board`.
- **Synced Group Dance**:
  - Triggering `'dance'` within `BUSKER_DANCE_RADIUS = 10 m` of Juno (detected automatically via `hub.onExpression` for `'dance'` OR via rate-limited `qf_dance_join`) registers the connection in the live busker dance set.
  - Server evicts dancers on disconnect, non-dance emote, moving `> 12 m` from Juno, or `35 s` idle timeout.
  - Broadcasts `{ t: 'qf_dance', bpm: 108, epochMs, dancers: [{ id }] }` (connection `id`s ONLY — no names on the wire; clients look up display info locally respecting blocks).
  - Local and remote avatars dancing within `10 m` of Juno smoothly align `emoteT` to the shared beat phase (`((syncedNowMs - epochMs) / 1000) % loopSec`), pulsing golden concentric beat rings around Juno's rug and displaying `"Group Dance · N dancing"` when `>= 2` players dance together.

## 4. Wire Protocol (`shared/quadfun.js`, `server/quadfun/index.js`)

Frames travel over `net.sendExt` (`qf_` prefix enabled by `QUADFUN_EXT` in `src/net/index.js`) and are intercepted via `conn.onMsg` before the hub sees them (max client frame `512 B`). When `QUAD_FUN` is off, `server/core/hub.js` checks `QF_TYPES_FALLBACK` and replies `{ t: 'err', code: 'disabled', m: type }` with zero violation score.
Client request ids match `QF_REQ_RE = /^[A-Za-z0-9_-]{8,28}$/` and are stored in `econ_requests` as `'qf_' + req` (`11..31` chars, strictly valid under `REQ_RE`).

- **Server → Client**:
  - `qf_cfg`: `{ on: boolean, v: 1, profErrands: boolean }`
  - `qf_state`: `{ ok: true, day, profErrands, clawLeft, clawCap, clawCost, collection: string[], buffs: [{ id, expiresAt }], tippedToday, tipDailyCap, board: [{ rank, name, total }], dance: { bpm, epochMs, dancers: [{ id }] } }`
  - `qf_result`: `{ req, action: 'claw'|'food'|'tip', ok, code?, prize?, buff?, amount?, silver?, clawLeft?, tippedToday? }`
  - `qf_board`: `{ day, board: [{ rank, name, total }] }` (rendered per recipient socket with live names & block masking)
  - `qf_dance`: `{ bpm, epochMs, dancers: [{ id }] }`
- **Client → Server**:
  - `qf_hello`: `{}`
  - `qf_claw`: `{ req }`
  - `qf_food`: `{ req, itemId }`
  - `qf_tip`: `{ req, amount }`
  - `qf_dance_join`: `{ active: boolean }` (rate-limited `4/s`, burst `6`)

## 5. Server Storage, Economy Integration & Invariants (`server/quadfun/store.js`, `server/econ/store.js`)

### SQLite Tables (in YEAR's SQLite DB, created only when `QUAD_FUN=1`)
- `quadfun_claw_daily(holder INTEGER, day_key TEXT, tries INTEGER NOT NULL, PRIMARY KEY(holder, day_key))`
- `quadfun_claw_collection(holder INTEGER, item_kind TEXT, first_at INTEGER NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(holder, item_kind))`
- `quadfun_buffs(holder INTEGER, buff_id TEXT, expires_at INTEGER NOT NULL, PRIMARY KEY(holder, buff_id))`
- `quadfun_tips_daily(day_key TEXT, holder INTEGER, total_wb INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(day_key, holder))` *(no display names stored)*
- `quadfun_meta(k TEXT PRIMARY KEY, v TEXT NOT NULL)` (`schema_version = '1'`)

### Ledger Kinds & Economy Invariants
- Three new append-only kinds in `LEDGER_KINDS` (`server/econ/store.js`):
  - `'quadfun_claw'`: `silver_delta = -CLAW_COST`, `qty_delta = 1`, `item_kind` in `CLAW_ITEMS`, `pass_delta = 0`, `note = '<dayKey>#<tryN>|<itemId>'`.
  - `'quadfun_food'`: `silver_delta = -price < 0`, `qty_delta = 0`, `item_kind IS NULL`, `pass_delta = 0`, `note = 'food:<itemId>'`.
  - `'quadfun_tip'`: `silver_delta = -amount < 0` (`1..500`), `qty_delta = 0`, `item_kind IS NULL`, `pass_delta = 0`, `note = 'tip:<dayKey>'`.
- `econStore.checkInvariants()` enforces wallet/item/ledger conservation AND rejects any `quadfun_claw`/`quadfun_food`/`quadfun_tip` ledger row with `silver_delta >= 0` or invalid `qty_delta`.
- `quadfunStore.checkQuadFunInvariants()` (kept separate so QuadFun issues never lock the Player Market) verifies: `0 <= tries <= CLAW_DAILY_CAP`, `0 < total_wb <= BUSKER_TIP_DAILY_CAP`, valid `buff_id`s, no duplicate `(holder, buff_id)` rows, no orphaned rows for retired (`merged_into IS NOT NULL`) or deleted holders.
- All WB-spending actions refuse cleanly with `quadfun_off` while `hub.econHeld` is set.

### Guest-to-Account Merge, Forget, Off-Period Replay & Retention
- `onMergeInTx(guestId, accountId, at)`:
  - `quadfun_claw_daily`: sums tries clamped to `CLAW_DAILY_CAP`, deletes guest row.
  - `quadfun_claw_collection`: unions distinct keepsakes and sums counts, deletes guest row.
  - `quadfun_buffs`: keeps `MAX(expires_at)` per `buff_id` (never stacks), deletes guest row.
  - `quadfun_tips_daily`: sums daily tip total clamped to `BUSKER_TIP_DAILY_CAP`, deletes guest row.
- `onForgetInTx(holderId)`: deletes all rows of `holderId` across all four `quadfun_*` tables.
- **Startup + Hourly Sweep (`sweepAndReplay(nowMs)`)**:
  - Replays any `quadfun_*` rows left on retired holders (`merged_into IS NOT NULL`) along the `merged_into` chain into their live root holder (handles merges that occurred while `QUAD_FUN=0`).
  - Deletes rows whose `holder` no longer exists in `holders` (handles account deletions that occurred while `QUAD_FUN=0`).
  - Prunes expired `quadfun_buffs` (`expires_at <= nowMs`) and old daily rows (`day_key` older than `14` Reno days) from `quadfun_claw_daily` and `quadfun_tips_daily`.

## 6. Performance, Visual & Release Budgets
- Static low-poly scenery merges through `Collector` into `<= 4` static draw calls (`qf_matte`, `qf_glow`, `qf_signs`, `qf_pools`) + `<= 4` dynamic meshes (crane gantry, busker guitar/notes, chalkboard sign, beat rings) + `1` instanced marker mesh = `<= 9` draw calls, `0` point lights, `0` fetched texture/audio files, `< 4,500` triangles on `high`.
- Pure procedural JS/CSS/SVG; release tarball strictly `< 40 MiB`; `deploy/public-build.env` strictly `<= 4096 B`.

## 7. Verification & Acceptance Criteria
1. Full `npm test` suite passes with **0 failures** under **defaults** AND under the **live set** (`CREDITS_120=1 STORY_ENABLED=1 BROOM_UPGRADES=1 ECON_MARKET=1 SEASON_SANTA=1 WARDROBE_ENABLED=1 UNR_CHEST=1 PETS_ENABLED=1 PROF_ERRANDS=1 QUAD_FUN=1`).
2. Supply gate (`server/quadfun/supply-gate.test.js`) + `econStore.checkInvariants()` + `quadfunStore.checkQuadFunInvariants()` prove **0 new WB income**, non-stacking buffs, strict daily caps, off-period merge/forget cleanup, and unchanged course-book pacing.
3. Real `deploy/pack.sh` succeeds (`release-out` kept, tarball `< 40 MiB`, `deploy/public-build.env` valid & `<= 4096 B` with `VITE_QUAD_FUN=1` active).
4. `docs/oss/export.sh` passes **6/6** locally on the final commit.
5. Real-GPU Metal QA (`ws://127.0.0.1:9333-9336`) captures desktop (`1440×900`) and phone (`390×844`) stills of:
   - full Quad showing all 4 attractions + remaining NPCs,
   - each attraction's UI,
   - an actual client-side saved Photo Booth PNG,
   - a Claw Machine win,
   - a Food Truck buff active on the HUD,
   - a synced group dance at the Busker with the daily tip leaderboard on his sign.
6. Read-only code review approvals from **two non-author model families** per part on the exact final head.
7. Drift record written to `docs/designs/quad-attractions-DRIFT.md`.
