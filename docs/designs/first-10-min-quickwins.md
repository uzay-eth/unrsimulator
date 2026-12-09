# First-10-Minutes Quick Wins — Implementation Spec

**Owner:** Can Uzay (`2026-12-09`)
**Base commit:** `5c7afa116b843c3a4fc9e9562bbbaf0422cd08fa` (release 88, LIVE with `FUNNEL_STATS=1`)
**Source report:** [`docs/designs/first-10-min-REPORT.md`](first-10-min-REPORT.md) (Section 6)
**Scope:** Implement **ONLY** items **#3**, **#4**, **#6**, **#9**, and **#10**.

## Explicit Non-Goals (Do Not Touch)
- Welcome screen layout, CTA order, or Visitor entry flow (#1)
- Sign-up / email OTP / consent / legal text (`TERMS.md`, `PRIVACY.md`, `chatmodals.js`) (#2)
- Tutorial step count (keep all 7 steps intact)
- Classes, Skill Book rules, credit formulas, Advisor locations, or Menu entries (#5)
- Ambient chat reply rates, bot personalities, or greeter NPCs (#7)
- Phone HUD chrome pruning / snowball ring hiding (#8)

---

## Item #3 — NevadaFIT & On-Foot Arrival Quests (Lane B — Gemini 4 Neon)

### Root Cause
`src/mmo/guide/land.js` hardcodes `QUEST_RING_M = 3` and `QUEST_SPOT_M = 3`, and `src/mmo/guide/marker.js` draws a fixed `RingGeometry(2.2, 3.0, 36)`. Every MMO errand (`src/mmo/index.js:1312, 2061`) and First Year chapter arrival stop (`src/year/runtime.js:288`, `src/year/september/runtime.js:135`, `src/year/october/runtime.js:19`) inherits this 3 m bullseye even when server / quest data specifies 8–64 m.

### Exact Behavior
1. **Per-quest client arrival radius (`questArrivalRadius`)**:
   - **NevadaFIT (`nevadafit`)**: uses the quest's own `r = 14 m` (never above server `QUEST_REWARDS.nevadafit.r = 24 m`).
   - **All other MMO on-foot place errands** (`ERRANDS` in `src/mmo/quests.js`): `groundSpot` places building markers 1.5 m outside the footprint wall; server `campus.isAtPlace` accepts `distToFootprint <= 14 m` OR `distToCenter <= serverR`. Verified against `public/data/world.json`:
     - Non-building open spots (`nevadafit`, `stadium`): `min(q.r, serverR, 14)` → `14 m` (every point inside the ring is within server acceptance).
     - Building entrance door spots (`first-building`, `keck`, `advising`, `first-meal`, `library`, `the-joe`, `workout`, `lawlor`, `planetarium`): safe radius around the door spot is `11 m` (verified: all 9 building spots have `maxSafeAroundSpot` between `11 m` and `17 m`, so `11 m` guarantees 100% immediate `campus.isAtPlace` acceptance from every point on/inside the visible ring without ever tripping `not_at_place`).
   - **First Year chapter arrival stops** (full on-foot audit):
     - August (`src/year/runtime.js`): statue uses its `rule.inside = 12 m`; building box stops (`college`, `pack-place`) use `rule.grow = 8 m` (matching `august.json` and `makeMeasure`, no longer overridden to `3 m` by `atQuestEntrance`).
     - September (`src/year/september/runtime.js`): building box stops (`college`, `kc`) use `rule.grow = 8 m`.
     - October (`src/year/october/runtime.js`): building box stop (`cfa`) uses `8 m`, `trailhead` uses `rule.inside = 10 m`.
   - `atQuestSpot` / `errandReached` still strictly require on-foot (`!mountedMode(pos.mode)`).
2. **Visible ground ring at exact arrival radius**:
   - `src/mmo/guide/marker.js`: scales the ground ring mesh dynamically to `target.arrivalRadius` (e.g., outer radius `14 m` for NevadaFIT, `11 m` for building door errands, keeping ring band crisp and visible at ground level with zero extra draw calls — still ≤ 4).
   - `src/year/chapter/marker.js`: scales its chapter ground ring to the stop's arrival radius as well.
3. **Proximity & broom prompts**:
   - **On foot, outside the ring, under 25 m (`arrivalRadius < dist <= 25 m`)**: show non-blocking guidance `'Almost there, step into the ring'` (in the proximity prompt / tracker action cue so both phone and desktop players see it clearly).
   - **On a broom (or horse/bike) within the land zone (`inLandZone`)**: show `'Land to check in'` (both in the land prompt banner/button and tracker hint).

---

## Item #4 — Quest Chain Stall Fix (Lane B — Gemini 4 Neon)

### Root Cause
After completing a quest, `holdNext()` sets `pendingNext = true` and opens `completeCard`. Closing (`×`) or walking >12 m away (`away`) calls `stepQuestText(..., 'close'|'away')`, which returned `{ done: false, open: false }` — leaving `pendingNext = true` forever so `acknowledgeHeld()` never ran and `renderTracker()` rendered only a bare button `'Read'` (`src/mmo/index.js:989`).

### Exact Behavior
1. Closing (`×`) or walking away (>12 m) from the Quest Complete card **always** advances and activates/offers the next quest (`acknowledgeHeld()` fires cleanly on `close` and `away`, just as on `next` at the last page; `stepQuestText` reports `done: true` on `close` and `away` or `completeCard`'s `onHide` resolves `pendingNext` immediately).
2. **Never render the bare verb `'Read'`** anywhere in the tracker. If a completion step is momentarily pending, show a clear next action (e.g., `'Next quest →'` / `'✓ <Title> done — next quest'`) or immediately auto-activate the next quest with its full title, action line, and distance.
3. Completing NevadaFIT immediately offers/activates the next quest (`Where it all began` / Morrill Hall, or the active First Year stop) whether the player clicks `Next`, clicks `×`, or simply walks away.

---

## Item #6 — Spawn & Tutorial Polish (Lane C — Mistral Large 4)

### Exact Behavior
1. **Clear-arc spawn jitter (`src/engine/spawn.js`, `src/engine/engine.js`)**:
   - Normal default Quad spawns (when `?at=`, `?shot`, `?cam`, `?view` are not specified) pick a jittered position on a clear arc `3.2–5.4 m` from `The Quad` origin `(139.88, 507.26)`, facing north (`-Math.PI / 2`) toward Morrill Hall / John Mackay.
   - Candidate filtering enforces clearance from:
     - exact `QUAD_SPAWN` bot origin (`>= 2.4 m`, keeping players out of ambient bots spawning at `(139.88, 507.26)` without breaking `server/ambient/sim/sim.test.js`!),
     - all `SNOW_PILES` (including `quad-spawn-edge` at `(136.0, 511.2)`, `>= 2.6 m`),
     - Snow Golem spot (`resolveGolemSpot(world)`, `>= 10.5 m`),
     - all Quad Attractions (`quadFunSpots`, `>= 5.0 m`),
     - placed NPCs (`>= 2.2 m`),
     - solid colliders (`!collision.solidAt`), and
     - staying strictly within `<= 6.5 m` of `The Quad` (inside `server/hunt/index.js` `RESPAWN_M = 8`).
   - Deterministic open-lawn fallback `(143.2, 506.6)` if every sampled point is occupied.
2. **Tutorial `broom-land` rooftop guard (`src/onboard/tutorial-ui.js`)**:
   - When the player dismounts during tutorial step `broom-land` (and during the post-dismount landing window until grounded), detect whether `(player.x, player.z)` is over a building footprint (`buildingAt(world, x, z)`) or landing elevated on a roof (`player.y > heightAt(x, z) + 1.6` when grounded, or `collision.topUnder > heightAt + 1.5`).
   - Smoothly place the player onto the nearest clear walkable ground beside that building (outside every building footprint & water & solid collider, falling back to clear Quad ground) so tutorial `broom-land` **never** strands a player on a walled rooftop.
3. **Hide `'Loading campus details…'` once ready (`src/real/core/loader.js`, `src/real/skin.js`)**:
   - Ensure `createLoader` guards every queued job with a per-job safety timeout (`jobTimeoutMs`, default `20000 ms`) so a stalled or slow asset can never wedge `is-streaming-campus` indefinitely.
   - Track busy state on the loader and reliably remove `is-streaming-campus` from `#ui` (and `.unr-ui`) as soon as queued streaming jobs finish, plus sync state when `#ui` mounts or becomes available.
4. **Suppress non-onboarding toasts during tutorial (`src/ui/dialogue.js`, `src/onboard/controller.js`, `src/paintn/index.js`)**:
   - Gate `ui.showToast(msg, opts)` in `src/ui/dialogue.js`: while `api.onboard?.tutorial?.active` or `.unr-ui.onb-tut-active` is active, drop non-onboarding toasts unless `opts?.onboarding === true` or `opts?.force === true`.
   - In `src/onboard/controller.js`: do not emit `"Name updated to …"` during initial auto-sync / spawn when the player kept the default name (only announce after an explicit rename, and pass `{ onboarding: true }` for name rejection/error guidance).
   - In `src/paintn/index.js`: pause the N-on-the-hill daily hint timer while the tutorial is active so `state.takeHint()` is neither shown nor consumed during onboarding.
   - The tutorial finish toast (`"You're all set!…"`) fires right after `cleanup()` clears `onb-tut-active`, so it remains visible.

---

## Item #9 — Full Map Polish (Lane C — Mistral Large 4)

### Exact Behavior
1. **Campus-first place ordering & collapsed off-campus POIs (`src/ui/places.js`, `src/ui/search.js`, `src/ui/fullmap.js`, `src/ui/ui.css`)**:
   - Classify each place as **on-campus** vs **off-campus**:
     - **Priority 0 (Active Quest)**: active quest destination (from `api.questGuide?.get?.()`) pinned at the very top when present.
     - **Priority 1 (Campus Landmarks & Class Buildings)**: UNR department/class buildings (`DEPARTMENTS` — explicitly including `John Tulloch Business Building` which sits just outside the `meta.campus` polygon!), Quad attractions/professors (`quadFunId` / `profId`), and key UNR campus landmarks (`The Quad`, `John Mackay`, `Morrill Hall`, `Mackay Mines`, `Mathewson-IGT Knowledge Center`, `Joe Crowley Student Union`, `Manzanita Lake`, `Argenta Hall`, `Mackay Stadium`, `Lawlor Events Center`, `Fleischmann Planetarium`, `E. L. Wiegand Fitness Center`, `William N Pennington Student Achievement Center`, `Church Fine Arts`).
     - **Priority 2 (Other On-Campus Places)**: inside `model.campus` polygon or referencing a `b.campus` building.
     - **Priority 3 (Off-Campus POIs)**: outside campus (e.g. `7-Eleven`, `Abby's Highway 40`, `Walgreens`, `Circus Circus Reno`).
   - When the search box is empty, render **on-campus** entries first and **collapse off-campus POIs by default** behind an interactive toggle row (e.g. `Off-campus places (242)`). Clicking expands/collapses them; typing ANY search query searches ALL places (on- and off-campus) immediately with campus ties broken first.
2. **Tighter initial phone zoom on campus (`src/ui/fullmap.js`)**:
   - In `defaultScale()` / `open()`: on small/mobile viewports (`W < 700 || api.isMobile`), use a tighter campus-focused zoom (e.g., `clamp(Math.min(W, H) / 360, 0.95, 1.35)` instead of `W / 700 = 0.557` on `390×844`) centered on the player/campus so campus fills the screen rather than off-campus Reno blocks.
3. **Ambient bot names hidden on map by default (`src/ui/fullmap.js`)**:
   - Remote players with `q.academic?.sim === true` (ambient simulated students) do NOT draw name labels on the full map by default (real players still show names when zoomed in). Keep ambient dots subtle/unlabeled so the map stays clean.
4. **Scale bar never collides with labels (`src/ui/fullmap.js`)**:
   - Compute the scale bar's exact bounding rect `[bx - 6, by - 18, bx + bw + labW + 14, by + 8]` **before** laying out professor, place, or player labels and push it into `taken` (and the remote-player label `seen` list).
   - Draw a subtle translucent pill backing behind the scale bar so it remains crisp and completely collision-free on both phone and desktop.

---

## Item #10 — Starter WB (+30 WB on First NevadaFIT) & 0-WB Paid Attraction Guard (Lane A — Claude Opus 5.5)

### Exact Behavior
1. **One-time `+30 WB` on first NevadaFIT completion**:
   - Constants in `shared/econ.js`: `NEVADAFIT_STARTER_WB = 30`, `NEVADAFIT_QUEST_ID = 'nevadafit'`.
   - **Ledger kind**: `'quest_reward'` added to `LEDGER_KINDS` in `server/econ/store.js` (consistent with `'course_reward'`, `'task_reward'`, `'errand_reward'`, `'golem_reward'`; note `'nevadafit'`, `silver_delta = 30`, `qty_delta = 0`, `pass_delta = 0`). Zero DDL / SQLite schema changes (`econSchemaStatus` stays `econ-released-1`).
   - **Atomic in-tx grant**: `server/year/store.js` calls `econ?.onQuestDeedInTx?.(holderId, deedKey, at)` inside `grantDeed`'s transaction right when `deedKey === 'q:nevadafit'` is newly inserted. If ECON is attached and launched, `econ.questRewardInTx(holderId, 'nevadafit', at)` settles/ensures wallet, checks `q.ledgerHasKindNote.get(holderId, 'quest_reward', 'nevadafit')`, and mints `+30 WB` (clamped by `silverRoom`) with ledger kind `'quest_reward'`, note `'nevadafit'`. Returns `{ silver }` so `grantDeed` returns `silver` alongside `xp` and `credits`.
   - Covers ALL NevadaFIT grant paths: direct `onYearQuest`, `payWalkedQuests`, and `payHeldQuests` in `server/year/index.js`. All emit `{ t: 'year_reward', kind: 'quest', id: q.id, title: q.title, xp: res.xp, credits, ...(res.silver > 0 ? { silver: res.silver } : {}) }` and mark the holder dirty so `econ_state` pushes immediately after commit.
   - **Idempotency & Guest-Merge Safety**:
     - Include `'quest_reward'` in `q.grantMark` (`server/econ/store.js`) so a guest holding a NevadaFIT `+30 WB` reward counts as carrying.
     - On first carrying merge (`mergeBody`), copy zero-delta `'quest_reward'` note markers (`note: r.note, counterparty: guestId`) from guest to account (just like `'course_reward'` and `'starter'`). The guest's `+30 WB` moves once via `merge_in` (subject to `MERGE_SILVER_CAP`), and the zero-delta marker guarantees the account can NEVER claim a second `+30 WB` even if `q:nevadafit` is re-attempted or after guest deletion.
     - If the account ALREADY received `'quest_reward'` for `'nevadafit'` before merge, a second guest merge NEVER double-mints; dropped/second merges write no extra marker and drop the guest's wallet per existing ECON merge rules.
   - **Invariants & Supply Gate**:
     - Add an invariant check in `server/econ/store.js` `checkInvariants()` confirming every `'quest_reward'` row has `qty_delta = 0`, `pass_delta = 0`, `silver_delta` in `0..NEVADAFIT_STARTER_WB`, and at most one `'quest_reward'` row per `(holder, note)`.
     - Verify all 4 supply-gate & sim tests (`server/econ/sim.test.js`, `server/errands/supply-gate.test.js`, `server/quadfun/supply-gate.test.js`, `server/golem/supply-gate.test.js`) pass and record the numbers (one-time `+30 WB` does not increase daily repeatable income caps).
   - **Client `+30 WB` toast**:
     - `src/year/academics/index.js` listens to `client.on('reward', ...)` (forwarding `silver` from `year_reward` in `src/year/academics/client.js`) and shows a clear toast when `m.kind === 'quest' && m.silver > 0`: e.g. `NevadaFIT complete! +1 credit · +30 WB` (or `+${m.silver} WB`).
2. **Paid attraction modals do not auto-open at 0 WB (`src/quadfun/index.js`)**:
   - Paid attractions are `'claw'` (Wolf Pack Claw, 15 WB) and `'truck'` (Sierra Bites Food Truck, 10–20 WB). Free attractions (`'photo'` Photo Booth, and `'busker'` Juno which has free Music/Dance) remain freely accessible.
   - When the player is online / ECON is active and current balance `silver <= 0`:
     - Walking near / pressing `E` (`wrappedTalk`) / clicking the proximity prompt (`promptBtn`) for `'claw'`, or talking to Chef Mateo (`wrappedShowDialogue` for `'truck'`), does **NOT** open the dead-end paid modal.
     - Instead, it shows a non-blocking hint/toast: **`'Earn WB from quests & errands'`** (and the proximity prompt pill for Claw at 0 WB displays a non-blocking cue `'Wolf Pack Claw · Earn WB from quests & errands'` rather than opening the modal).
     - Direct programmatic API methods (`openClaw()`, `openTruck()`, `createClawUi().open()`, `createTruckUi().open()`) keep working for explicit UI/QA inspection when called directly without the interaction guard.

---

## Disjoint File Ownership

| Lane | Builder Model | Owned Files |
|---|---|---|
| **A (#10)** | Claude Opus 5.5 | `shared/econ.js`, `server/year/store.js`, `server/year/index.js`, `server/econ/store.js`, `server/econ/index.js`, `src/year/academics/client.js`, `src/year/academics/index.js`, `src/quadfun/index.js`, `src/quadfun/quadfun.css`, `server/econ/nevadafit-starter-wb.test.js`, `src/quadfun/zero-wb-guard.test.mjs` |
| **B (#3, #4)** | Gemini 4 Neon (Lead) | `src/mmo/guide/land.js`, `src/mmo/guide/marker.js`, `src/mmo/guide/nevadafit.js`, `src/mmo/guide/target.js`, `src/mmo/guide/guide.css`, `src/mmo/quests.js`, `src/mmo/index.js`, `src/mmo/mmo.css`, `src/year/runtime.js`, `src/year/september/runtime.js`, `src/year/october/runtime.js`, `src/year/chapter/marker.js`, `src/mmo/guide-land.test.mjs`, `src/mmo/guide-nevadafit.test.mjs`, `src/mmo/quest-stall.test.mjs`, `src/mmo/quickwins-arrival-chain.test.mjs` |
| **C (#6, #9)** | Mistral Large 4 | `src/engine/spawn.js`, `src/engine/engine.js`, `src/onboard/tutorial-ui.js`, `src/onboard/controller.js`, `src/paintn/index.js`, `src/ui/dialogue.js`, `src/real/core/loader.js`, `src/real/skin.js`, `src/ui/places.js`, `src/ui/search.js`, `src/ui/fullmap.js`, `src/ui/ui.css`, `src/engine/spawn.test.mjs`, `src/onboard/quickwins-polish.test.mjs`, `src/ui/fullmap-quickwins.test.mjs` |

## Review & Verification Plan
- **Read-only two-family review on exact final HEAD** (every lane reviewed by the two model families other than its writer; Lane A #10 money code ALSO gets an independent clean-copy test replay by a non-writer family).
- **Test suites**: `npm test` with default env AND with full live env set (`CREDITS_120=1 STORY_ENABLED=1 BROOM_UPGRADES=1 ECON_MARKET=1 SEASON_SANTA=1 WARDROBE_ENABLED=1 UNR_CHEST=1 PETS_ENABLED=1 PROF_ERRANDS=1 QUAD_FUN=1 SNOW_GOLEM=1 STATS_ENABLED=1 FUNNEL_STATS=1`) — 0 fail.
- **Econ supply gates & invariants**: `ECON_SUPPLY_TABLE=1` across `server/econ/sim.test.js`, `server/errands/supply-gate.test.js`, `server/quadfun/supply-gate.test.js`, `server/golem/supply-gate.test.js`.
- **Packaging & OSS**: `deploy/pack.sh` (< 40 MiB, keep `release-out`), `docs/oss/export.sh` 6/6 (local, never push).
- **Metal QA**: Cold 10-minute first-time playthrough on phone (`390×844` touch) and desktop (`1440×900`) via `ws://127.0.0.1:9333-9336` (stills outside repo).
