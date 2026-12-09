# Quad Attractions — Spec-to-Code Drift Log

Spec: `docs/designs/quad-attractions.md` (v2, revised after cold reviews by Claude Opus 5.5 and Mistral Large 4).
Branch: `feat/quad-attractions` (originally branched from `a49a41c4`, rebased cleanly onto `origin/main` `74eeb3bd` after release 84 / Professor Errands landed).

## Intentional Refinements During Implementation & QA

1. **Food menu object shape (`shared/quadfun.js` vs `src/quadfun/truck-ui.js` / `buff-hud.js`)**
   - `shared/quadfun.js` defines `FOOD_MENU` entries with `{ id, name, cost, buffId, durationMs, label, effect }`.
   - `src/quadfun/truck-ui.js` and `src/quadfun/buff-hud.js` read `shortLabel || label || buffLabel` and `blurb || effect` cleanly so UI copy matches the shared catalogue without duplicating strings.

2. **Churro `+5%` Study XP callback contract (`server/econ/store.js`, `server/econ/index.js`, `server/quadfun/store.js`)**
   - Instead of letting `quadfun` write YEAR deed keys directly, `server/econ/store.js` and `server/econ/index.js` invoke the `onTaskClaimInTx` / `onCourseSessionInTx` hook inside a SQLite `SAVEPOINT` and supply a bounded `grantXp(xp)` callback that locks the exact deed key (`qf:xp:t:<holder>:<seq>` and `qf:xp:s:<holder>:<courseId>:<sessionN>`), caps bonus XP at `Math.max(1, Math.ceil(baseXp * 5 / 100))`, allows at most one grant per paid claim or counted lesson, and refuses unpaid claims.

3. **Visitor & student bag visibility + catalog test adjustment (`shared/econ.test.mjs`, `src/econ/model.js`, `src/econ/inventory.js`)**
   - Because the 3 wearable Claw hats (`wear.hat.claw-crown`, `wear.hat.claw-propeller`, `wear.hat.claw-beret`) have `category: 'wear'` and `rarity: 'keepsake'`, `shared/econ.test.mjs`'s "eighteen wear pieces" catalog count excludes `rarity === 'keepsake'` so the core Box wear pool invariant stays exact.
   - `src/econ/model.js` `visibleItems` allows `wear` and `keepsake` items for visitors (`student === false`), so a visitor never pays WB into an invisible keepsake.
   - `src/econ/inventory.js` adds `setKeepsakeIconProvider(fn)` (mirroring `setPetIconProvider`) so all 12 Claw keepsakes show inline SVG art in the Bag without importing `src/quadfun/` into the core ECON chunk.

4. **Shared modal layering & lazy-chunk `qf_cfg` / `qf_hello` handshake (`src/quadfun/client.js`, `src/quadfun/index.js`, `src/main.js`)**
   - `src/quadfun/index.js` shares `api.econ?._?.layers` (falling back to `api.mmo?.layers` or a local `createLayers`) so Esc ordering and class-minigame/Declare-Major auto-close coordinate seamlessly with ECON windows.
   - `src/quadfun/client.js` tracks `helloSent` to avoid `qf_cfg <-> qf_hello` ping-pong on boot and retries `qf_hello` once when `qf_state` returns `why: 'wait'` (holder not yet attached) or when `econ_state`/`year_state` arrives.
   - `src/main.js` splits the `// @quadfun` lazy import across 3 lines (matching `profErrandsUI`/`petsUI`/`wardrobeUI`) so `tools/perf/gl-gate.test.mjs` passes while `vite.config.js`'s `omit-quadfun` strips `src/quadfun/` to `0 B` when `VITE_QUAD_FUN` is off.

5. **Real-GPU Metal QA fixes & visual polish (desktop `1440×900` & phone `390×844`)**
   - **SVG path syntax typo (`src/quadfun/icons.js`)**: fixed stray space `- .4` -> `-.4` in the plushie SVG `<path>` caught by Chromium console checks (0 console/page errors after fix).
   - **Photo Booth live viewfinder (`src/quadfun/photobooth.js`, `src/quadfun/photobooth.css`, `src/quadfun/markers.js`)**:
     - Fixed frame banner headline to read `meta.header || meta.name` (replacing an earlier `meta.subtitle` read).
     - Added explicit `html.photo-on` / `.unr-ui.photo-on` HUD-hiding rules in `photobooth.css` (since `src/photo/photo.css` only loads when Photo Mode is opened) and hid QuadFun's floating 3D overhead markers while `photoBooth.active` so saved PNGs frame pure campus scenery and posing players.
     - Adapted `aimBoothCamera()` distance smoothly on narrow portrait viewports (`aspect < 1`) and shifted `.qf-photo-guide-top` below the top pill row on `<= 700 px` viewports so portrait `390×844` frames the entire booth and multi-player poses with zero overlap or horizontal clipping.
     - Adjusted the 3D `BIGGEST LITTLE CITY` booth sign panel from `2.8 × 0.28` to `2.6 × 0.34` (`src/quadfun/build.js`) for crisper lettering proportions.
   - **Gold CTA contrast & phone HUD placement (`src/quadfun/quadfun.css`)**:
     - Raised selector specificity (`.qf-win button.qf-btn-gold`, `.qf-busker-pill button.qf-pill-btn-gold`) so primary gold actions (`Drop the Claw · 15 WB`, `Dance with Juno!`, `Tip`) always render dark `#161108` bold ink over `.mmo-win button`.
     - Widened `.qf-tip-custom` (`96 px -> 112 px`) so `1–500 WB` never truncates.
     - On phone portrait (`390×844`), placed `.qf-busker-pill` as a compact single-row pill at `top: calc(var(--sat, 0px) + 178px)` (below the clock/LV/quest/minimap header band) and `.qf-buff-hud` at `top: calc(var(--sat, 0px) + 224px); right: 10px;` so neither overlaps the clock, LV strip, quest tracker, minimap, `.pet-hud-badge`, Talk button, Chat, or touch controls—even when both are active simultaneously.

6. **Final Cross-Family Review Polish (`src/quadfun/*`, `src/net/index.js`, `server/quadfun/index.js`, `server/quadfun/supply-gate.test.js`)**
   - Fixed snowball duel speed-buff suppression to check `api.snow?.activeDuel` (matching `src/snow/system.js:2648`, via pure `isCompetitiveMode` in `src/quadfun/switch.js` with a dedicated regression test).
   - Forwarded `net._dancePhaseFor` onto the inner `link` in `src/net/index.js` so `src/net/render.js` beat-syncs remote avatars dancing near Juno.
   - Included server `now` on `qf_state` frames (`server/quadfun/index.js`) and wired `client.syncedNow()` across `client.js`, `buff-hud.js`, and `truck-ui.js` so skewed client clocks never drop fresh buffs early.
   - Mapped `claw_cap`, `tip_cap`, `not_at_place`, and `rate` error codes cleanly in `claw-ui.js`, `truck-ui.js`, and `busker-ui.js`, removed duplicate refusal toasts from `onResult`, cached MMO sound-pref reads in `busker-audio.js` during 60 Hz `update()`, and passed `CREDITS_120` into `server/quadfun/supply-gate.test.js`.

7. **Release Switch & Packaging**
   - `deploy/public-build.env` ships with `VITE_QUAD_FUN=1` active (`3,895 B <= 4,096 B`, header intact); `deploy/pack.sh` `ALLOWED` includes `[VITE_QUAD_FUN]='0 1'`.
   - `VITE_QUAD_FUN=0` drops `src/quadfun/` to `0 B` in `dist/`; server `QUAD_FUN` defaults off unless enabled in server env.

## Module File Map & Ownership

| Part | Author | Scope | Files |
|---|---|---|---|
| Part 1: Shared contract & server sinks | Claude Opus 5.5 | Shared / Server / Econ / Supply Gate | `shared/quad-hub.js`, `shared/quad-hub.test.mjs`, `shared/quadfun.js`, `shared/quadfun.test.mjs`, `shared/econ.js`, `shared/econ.test.mjs`, `shared/econ-season.js`, `shared/econ-season.test.mjs`, `server/econ/store.js`, `server/econ/index.js`, `server/core/hub.js`, `server/index.js`, `server/quadfun/store.js`, `server/quadfun/index.js`, `server/quadfun/quadfun.test.js`, `server/quadfun/supply-gate.test.js` |
| Part 2 & Integration: 3D scenery, Photo Booth, Busker audio, Wardrobe hats, Client/Build/Deploy/QA wiring | Gemini 4 Neon | Client 3D / Audio / Photo / Build / QA / Docs | `src/quadfun/{switch,build,markers,busker-audio,photobooth,client,index}.js`, `src/quadfun/photobooth.css`, `src/quadfun/3d-audio.test.mjs`, `src/wardrobe/{meshes,mount}.js`, `src/wardrobe/meshes.test.mjs`, `src/real/people/hats.js`, `src/player/controller.js`, `src/net/{index,render}.js`, `src/config.js`, `src/econ/{model,inventory,errors}.js`, `src/ui/{minimap,fullmap}.js`, `src/mmo/index.js`, `src/main.js`, `vite.config.js`, `package.json`, `deploy/{pack.sh,public-build.env}`, `docs/night/integration/SWITCHES.md`, `docs/designs/quad-attractions*.md`, `tools/qa/quadfun-qa.mjs` |
| Part 3: Client attraction UIs & CSS | Mistral Large 4 | Client UI / Icons / Styles / UI Tests | `src/quadfun/{icons,claw-ui,truck-ui,busker-ui,buff-hud}.js`, `src/quadfun/quadfun.css`, `src/quadfun/ui.test.mjs` *(plus lead QA polish fixes in `icons.js:73` & `quadfun.css`)* |
