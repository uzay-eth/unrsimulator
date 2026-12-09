# Professor Errands — Spec-to-Code Drift Log

Spec: `docs/designs/professor-errands.md` (v2).
Branch: `feat/professor-errands` (originally branched from `fb06fd40`, rebased cleanly onto `origin/main` `a49a41c4` after Companion Pets landed).

## Intentional Refinements During Implementation & QA

1. **Quest item count (Spec §3.5: 16 -> Code: 28)**
   - Every `deliver_prof` (18 routes across 5 professors) and `deliver_place` (10 routes) has its own uniquely named bound quest parcel in `shared/econ-errands.js` (28 frozen items total, all `category: 'quest'`, `stack: 1`, `tradeable: false`). Spec §3.5 was updated to match.

2. **Request-id prefix compatibility (`server/econ/store.js`)**
   - `shared/prof-errands.js` defines `ERRAND_REQ_PREFIX = 'pe:'` (`pe:<req>`). Because ECON's legacy `REQ_RE` does not allow `:`, `server/econ/store.js` `withRequestInTx` accepts `validReq(req) || isErrandRequestId(req)` without relaxing validation for non-errand request IDs.

3. **Talk & arrival proximity checks (`server/errands/index.js`)**
   - `hub.year.footCheck(conn, place, r)` is called to share YEAR's exact live/grounded/not-flying/`WALK_AFTER_TP_M` (8 m) anti-teleport gate; horizontal distance to the professor (`<= 16 m`) or destination (`campus.isAtPlace(..., ERRAND_PLACE_PAD_M)` with direct-distance fallback) is evaluated directly so large building footprints never cause false refusals.
   - Two specific refusal codes beyond the spec's initial list were added and mapped to plain English in `src/errands/client.js`: `too_far` (`> 16 m` from professor) and `must_walk` (not grounded / flying / walked `< 8 m` since teleport).

4. **Guest-to-account merge paid-day cap invariant (`server/errands/store.js`)**
   - When both a retiring guest and the target account already completed paid errands on the same Reno `paid_day`, `moveRows()` copies every guest `errand_done` row (`INSERT OR IGNORE`) oldest-first while clamping carried `silver` to `0` once the target account reaches `ERRAND_PAID_WB_PER_DAY` (3) paid rows for that day. This keeps all completed offers marked done, blocks further WB earnings that day, and preserves `checkErrandInvariants() === []`.
   - On a merge collision where the account already holds a completed `errand_done` row for `(day, prof_id, slot)`, hand-in completes with `0 XP`, `0 WB`, and no Skill Book roll, avoiding duplicate rewards.

5. **Hunt `bring` rollback on commit failure (`server/errands/index.js`)**
   - In addition to returning the 2 hunt finds on refusal or exception inside the request callback, `onHandin` also calls `hub.hunt.returnItems` if the enclosing SQLite commit itself fails.

6. **Visual QA adjustments (Metal real-GPU stills, desktop `1440×900` & phone `390×844`)**
   - **Prof. Whit placement (`shared/prof-errands.js`)**: moved from `[61.79, 148.59]` (partially behind a tree canopy in Metal stills) to `[30.36, 167.16], heading: 2.97` (`3.76 m` from Donald W. Reynolds School of Journalism, `21.95 m` from other buildings, `5.09 m` clear of trees, directly inside the Journalism department banner zone).
   - **3D marker vertical lift (`src/errands/markers.js`)**: raised `LIFT_M` from `0.62` to `1.28` (`MARKER_SIZE_M` `0.80 -> 0.84`) after initial stills showed the `!` badge partially occluded behind the professor nameplate pill; markers now float cleanly above the nameplate.
   - **`bring` dialog copy (`src/errands/dialog.js`)**: replaced `(0 m)` / `Route: ... · 0 m` on gather errands with `(2× <Find Name>)` and `Hand in: <Professor>`.
   - **Minimap edge pips (`src/ui/minimap.js`)**: clamped rim pips show only for off-range `available`/`ready` (`priority >= 2`) professors as clean colored dots without cramped text inside the 3.6 px dot.

7. **Supply-gate outcome (`server/errands/supply-gate.test.js`)**
   - With `+5 WB` capped at 3 paid errands/day (`+15 WB/day`, `138 WB/day` alone, `150 WB/day` combined with Companion Pets Lv 10) and `25%` bound department Skill Books, diligent 4-course pace is **7 d median / 8 d p90** (`0` stalls), and light pace is **12 d median / 14 d p90** (`0` stalls). Because diligent pace did not drop below 6 days (even an all-15-errands grinder stays at `6 / 7`), `ERRAND_BOOK_CHANCE_BPS` remains at `2500` (`25%`).

8. **Release Switch & Scope**
   - Release commit enables `VITE_PROF_ERRANDS=1` in `deploy/public-build.env` (3,811 bytes <= 4,096 byte cap, header sentence preserved) per owner ship decision; `VITE_PROF_ERRANDS=0` (and `?errands=0`) still drops `src/errands/` to 0 bytes, and server `PROF_ERRANDS` remains off by default unless enabled in server env.
   - `server/admin/cli.js` was intentionally left untouched.

9. **Release Visual Polish (Desktop `1440×900` & Phone `390×844`)**
   - **Opaque NPC dialog & hidden course card (`src/npcdialog/npcdialog.css`)**: `.npcdlg` uses solid opaque `#0b121e` background on desktop and phone, and `.npcdlg-open .yr-bldg-bar` hides the department proximity card while a conversation dialog is open so nothing bleeds through.
   - **Unclipped phone errand card (`src/npcdialog/npcdialog.css`)**: compact phone spacing + capping `.npcdlg-choices` height when `.npcdlg-card:not([hidden])` is present ensures `Route`, `Quest item`, and `Reward` fit completely unclipped at `390×844` while choices remain `>= 44 px` tall and scrollable.
   - **Fullmap professor label priority (`src/ui/fullmap.js`)**: professor badges and labels reserve their screen rectangles in `taken` before ordinary building labels are drawn (so professor labels win over colliding building labels such as Davidson and Journalism) and flip left when near the right map edge.

## Module File Map

| Part | Scope | Files |
|---|---|---|
| Part 1: Shared data, Quad Hub switch, deploy config, docs & QA harness | Shared / Config / Docs | `shared/econ-errands.js`, `shared/prof-errands.js`, `shared/prof-errands.test.mjs`, `shared/econ.js`, `shared/quad-hub.js`, `deploy/pack.sh`, `deploy/public-build.env`, `docs/PROTOCOL.md`, `docs/night/integration/SWITCHES.md`, `docs/designs/professor-errands.md`, `docs/designs/professor-errands-DRIFT.md`, `tools/qa/professor-errands-qa.mjs` |
| Part 2: Server authority, SQLite store & ECON money seam | Server | `server/errands/store.js`, `server/errands/index.js`, `server/errands/errands.test.js`, `server/errands/supply-gate.test.js`, `server/econ/store.js`, `server/econ/index.js`, `server/econ/admin.js`, `server/core/hub.js`, `server/index.js` |
| Part 3: Client NPCs, 3D markers, dialog, Bag & map UI | Client | `src/errands/*`, `src/npc/talkables.js`, `src/npc/index.js`, `src/quadhub/index.js`, `src/quadhub/build.js`, `src/quadhub/talk.js`, `src/config.js`, `src/net/index.js`, `src/econ/model.js`, `src/econ/inventory.js`, `src/econ/errors.js`, `src/ui/chat.js`, `src/ui/minimap.js`, `src/ui/fullmap.js`, `src/main.js`, `vite.config.js`, `package.json` |
