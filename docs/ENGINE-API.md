# Engine API (v1, FROZEN 2026-11-30 21:00 PST)

The contract between the engine (owner: lead) and the modules other writers own. Plain ES modules, Three.js
`0.170.0` imported as `import * as THREE from 'three'`. No other runtime dependency without asking the lead.
Additive changes only; anything else goes through the lead.

Ownership (one writer per directory):

| path | owner |
|---|---|
| `pipeline/`, `public/data/`, `src/engine/`, `src/world/`, `src/player/`, `src/main.js`, `src/config.js`, `index.html`, `tools/`, root files | lead (Opus) |
| `src/atmosphere/`, `src/avatar/` | Neon A (atmosphere, light, sky, weather, palette, avatar and bike) |
| `src/landmarks/` | Neon B (hand-made landmarks) |
| `src/ui/` | Sonnet (title screen, customiser, HUD, minimap, search, credits, loading, errors) |

Children never run `git commit`, `git push`, `git checkout` or `git stash`; the lead commits. Children never edit
files outside their directories; ask the lead instead.

## The context object `ctx`

Built by `src/engine/` and passed to every module. Read-only for modules unless stated.

```js
ctx = {
  THREE,                     // the three module
  config,                    // src/config.js: { TITLE, ... }
  renderer,                  // THREE.WebGLRenderer (WebGL 2). Atmosphere may set toneMapping, toneMappingExposure, shadowMap.type.
  scene,                     // THREE.Scene
  camera,                    // THREE.PerspectiveCamera (engine moves it)
  world,                     // parsed world.json (docs/WORLD-FORMAT.md) - do not mutate
  heightAt(x, z),            // ground y (bare earth) at local x,z; works outside the box too (uses far grid)
  normalAt(x, z),            // THREE.Vector3 ground normal (new object each call)
  building(id),              // Building record by id ("w123"), or null
  findPlace(text),           // first Place whose name contains text (case-insensitive), or null
  addCollider(c),            // see Colliders
  materials,                 // shared materials made by the engine from the palette: { brick, concrete, glass, roofFlat, roofTile, metal, ... }
  palette,                   // src/atmosphere/palette.js PALETTE (the same object)
  quality,                   // 'high' | 'low' (low on phones / small screens)
  isMobile,                  // boolean
  events,                    // EventTarget. Events listed below.
  getPlayer(),               // { x, y, z, heading, mode, speed } heading in frame angle convention
  teleport(x, z, heading?),  // move the player (engine resolves y)
  renoNow(),                 // Date for "now" (respects time override); use renoHours() for clock
  renoHours(),               // float hours 0..24 in America/Los_Angeles, after override
}
```

Events on `ctx.events` (`CustomEvent`, payload in `detail`): `ready`, `progress {fraction, label}`, `teleport {x,z}`,
`modechange {mode}`, `weather {state}` (fired by atmosphere), `timeoverride {hours|null}`.

### Colliders
```js
ctx.addCollider({ type: 'box', x, z, w, d, rot, y0, y1 })     // oriented box: centre x,z, width along local x', depth along z', rot radians (frame convention)
ctx.addCollider({ type: 'cyl', x, z, r, y0, y1 })
ctx.addCollider({ type: 'poly', pts: [[x,z],...], y0, y1 })   // vertical prism, CCW ring
```
The player can stand on the top (`y1`) of any collider. Building footprints are colliders automatically.

## Atmosphere: `src/atmosphere/index.js` (Neon A)

```js
export function createAtmosphere(ctx) -> {
  update(dt, focus),         // called every frame; focus = THREE.Vector3 (player position) for shadow camera and particles
  setTimeOverride(hours),    // null = follow Reno's real clock
  setWeatherOverride(w),     // null = live; else { code } with a WMO weather code (0 clear, 3 overcast, 61 rain, 71 snow, 45 fog)
  getState(),                // { hours, sunDir: Vector3, isNight, weather: { code, label, tempC, windKmh, cloud, source: 'live'|'fallback'|'override' } }
  sun,                       // THREE.DirectionalLight (casts shadows)
  dispose()
}
```
Owns: sky (background), fog, sun/moon and hemisphere/ambient light, shadows (one shadow-casting light, cascade or
follow-camera frustum), tone mapping and exposure, weather particles, stars/night, and the Open-Meteo fetch
(`https://api.open-meteo.com/v1/forecast?latitude=39.54&longitude=-119.82&current=...`, timeout 4 s, falls back
to clear-weather defaults when offline; never blocks loading). No other network calls.
Time of day follows `ctx.renoHours()`. Sun position from date and lat/lon (real solar geometry).

`src/atmosphere/palette.js` exports `PALETTE`, a flat object of hex numbers. Keys the engine uses (Neon A may add more):
`brick, brickDark, sandstone, concrete, concreteWarm, stucco, glass, glassDark, roofFlat, roofTile, roofMetal, metal,
trim, grass, grassDry, sage, dirt, asphalt, asphaltLine, path, parking, water, waterDeep, treeLeaf, treeLeafDry,
conifer, trunk, pitch, track, unrBlue, unrSilver, labelText, labelBg`.

## Avatar and bike: `src/avatar/index.js` (Neon A)

```js
export const LOOK_OPTIONS = { skin: [hex...], hair: [hex...], hairStyle: ['short','long','bun','none',...], top: [hex...], bottom: [hex...], shoes: [hex...], hat: ['none','cap','beanie'] };
export const DEFAULT_LOOK = { skin, hair, hairStyle, top, bottom, shoes, hat };
export function createAvatar(ctx, look) -> {
  object,                    // THREE.Object3D, origin at the feet, facing -z (north) when rotation.y = 0
  setLook(look),
  update(dt, state),         // state = { speed (m/s horizontal), vy, grounded, mode: 'walk'|'bike', running, t }
  height                     // metres, about 1.75
}
```
Low-poly, a few draw calls (merge geometry per material), procedural animation (walk/run cycle, jump, idle,
riding pose with pedalling). The bike is part of the avatar in `mode: 'bike'`. The engine rotates and positions `object`.

## Landmarks: `src/landmarks/index.js` (Neon B)

```js
export const LANDMARKS = [
  {
    id: 'morrill-hall',
    name: 'Morrill Hall',
    replaces: ['w123456'],      // building ids whose generic extrusion the engine hides (also removes their auto collider unless keepCollider)
    keepCollider: true,         // default true: keep the footprint prism collider of the replaced buildings
    find: { name: 'Morrill Hall' },  // optional: engine resolves replaces by OSM name when ids are unknown/changed
    build(ctx) -> THREE.Object3D,    // positioned in the local frame (use ctx.building(id).fp/base/eave/top and ctx.heightAt)
    photo: 'https://...'        // URL of the real photo checked against (for RESULT.md)
  }, ...
]
```
Rules: build from the building's real footprint, base and lidar heights (do not invent a size); merge geometry per
material (target at most 6 draw calls per landmark, 40 for all landmarks); use `ctx.materials`/`ctx.palette` or
own `MeshStandardMaterial`s; set `castShadow`/`receiveShadow`; add colliders with `ctx.addCollider` for parts the
footprint prism does not cover (statue plinth, stadium bowl). Non-building landmarks (the Quad, Manzanita Lake,
the John Mackay statue) use `replaces: []`.

## UI: `src/ui/index.js` (Sonnet)

```js
export function createUI(root, api) -> {
  showTitle(),               // title screen: Play button, character customiser, credits/disclaimer
  setProgress(fraction, label),  // loading bar, never silent: label changes on each stage
  showError(html),           // fatal (e.g. no WebGL 2) full-screen message
  showHUD(),                 // in-game: minimap, search, mode/time/weather chips, help, credits link
  update(dt),                // every frame while playing (minimap)
}
```
`api` (provided by the engine):
```js
api = {
  title,                     // config.TITLE
  lookOptions, defaultLook,  // from src/avatar
  onPlay(look),              // call when the player presses Play
  onLookChange(look),        // live preview while customising
  world,                     // parsed world.json (for the minimap drawing and the search list)
  places,                    // world.places sorted by name
  getPlayer(),               // { x, z, heading }
  teleportToPlace(place),    // engine moves the player in front of it
  setMode(mode),             // 'walk' | 'bike'
  setTimeOverride(hours|null), setWeatherOverride(w|null), getAtmosphere(),   // atmosphere getState()
  credits,                   // array of strings (OSM, USGS 3DEP, Open-Meteo, Three.js) + disclaimer
  isMobile,
  input,                     // { setJoystick(x, y), setLook(dx, dy), jump(), toggleRun(on) } for the touch controls
}
```
UI is DOM + CSS over the canvas (`root` is a full-screen div above it). No frameworks. Touch controls (joystick
bottom-left, drag-look anywhere else, jump and bike buttons bottom-right) are part of the UI and call `api.input`.

---

# Milestone 2 additions (FROZEN 2026-12-01 01:15 PST; additive to everything above)

Ownership for M2 is in `docs/PROTOCOL.md`. Wire protocol and the client net API are there too.

## ctx additions (engine)
- `ctx.nightFactor()` → 0 (day) … 1 (night), from the sun elevation (the same value that lights building windows).
- `ctx.getAtmosphere()` → atmosphere `getState()` (weather code, hours, sunDir).
- `ctx.quality` is one of `'high' | 'medium' | 'low'` and **may change at run time** (automatic step-down when frame time
  stays above 33 ms for 3 s, or `?quality=`). The engine fires `ctx.events` `'quality' {quality}`; modules that scale
  (trees, NPCs, remote avatars, lamps, labels) listen and adapt. What each level drops is listed in RESULT-M2.md.
- `ctx.net` → the C1 net object (or a stub with `state: 'off'` when offline). `ctx.npcs` → the NPC module.
- `ctx.collision` → read-only access to `solidAt(x, y, z)` and `topUnder(x, z, maxY)` (NPC path checks).
- `ctx.waterAt(x, z)` → true inside an OSM water polygon (NPC and animal placement).

## Avatar (Neon A) additions
- `update(dt, state)`: `state.emote` (one of `EMOTES` in `shared/protocol.js` or null) and `state.emoteT` (seconds since
  start). Every emote has a pose or loop; `sit` sits on the ground (feet forward), `dance` loops until movement.
- The same `createAvatar(ctx, look)` is used for remote players (up to 24 at once) and, optionally, NPCs: keep it at
  ≤ 2 draw calls walking, ≤ 4 on the bike, and `dispose()` must free geometry and materials.
- Bike from behind: thicker tyres, handlebars, hands on the bars, shadow under the wheels.

## Landmarks (Neon B) additions
- Optional per landmark: `entrance(ctx) → {x, z, heading}`: where a search teleport puts the player (standing outside,
  heading = frame angle facing the main entrance or best-known side). The engine uses it for `teleportToPlace`.
- Walkable Mackay Stadium stands (step heights ≤ 0.5 m for the controller; colliders as `box` steps).
- "Hall" entries for historic buildings with pitched roofs that the lidar fit left flat (see `docs/DATA-AUDIT.md` §4):
  same entry shape as landmarks (`replaces`, `find`, `build`), lighter detail, each with a `photo` URL.

## World (W) additions
- Keep every existing export and signature in `src/world/*` (the engine imports them). New:
  `createLamps(ctx) → { update(dt), count }` in `src/world/lamps.js` (lamp posts along footpaths and roads, pools of light
  on the ground by shader, not by real lights; strength from `ctx.nightFactor()`).
- Lit windows: residence halls (OSM `building=dormitory|residential` or names containing Hall that are dorms in
  `docs/DATA-AUDIT.md`) mostly lit at night, academic buildings almost dark after midnight; the engine keeps driving the
  `nightUniform`; W may add uniforms (e.g. hour) and read `ctx.renoHours()`.
- Labels: priority (landmarks > named campus buildings > other places), collision avoidance, fade instead of overlap,
  never clipped at the screen edge, fewer at phone width. Same `createLabels(ctx, canvas)` signature.

## NPC (`src/npc/index.js`)
```js
export function createNPCs(ctx) -> {
  update(dt, camera, player),          // player = ctx.getPlayer()
  talkableNear(x, z, radius = 3.5) -> { id, name, role, lines: [string, string, string?] } | null,
  count(),                             // NPCs currently simulated (for RESULT/debug)
  dispose(),
}
```
Deterministic from `ctx.renoNow()` and a fixed seed. No network, no model calls. Draw calls: ≤ 12 for the whole crowd
(instanced bodies); talkable characters may use `createAvatar`.

## UI additions (`api` grows; all fields may be null when a feature is off)
- `api.net` (C1 net object; listen with `api.net.on`), `api.emotes` (= EMOTES), `api.phrases` (= PHRASES),
  `api.emote(name)`, `api.phrase(index)`.
- `ui.showDialogue({ name, role, lines })` and `ui.setTalkHint(text | null)` (e.g. "Press E to talk to the tour guide";
  on phones a Talk button). `ui.showToast(text)`.
- Player counter chip, other players on the minimap (`api.net.players`), emote/phrase wheel (desktop key `G`, phone button),
  chat panel per `docs/SAFETY.md` §Protocol (hidden completely when `api.net.features.chat/pm` are false).
- Places have an optional `aka: string[]`; search matches `name` and `aka` and shows one row per place.

# Part E additions (2026-12-01 02:05 PST; docs/BRIEF-M2-E.md)

Ownership: `src/costume/` → Neon C (Adventurer class outfits, colourways, pennant, horse). `src/progress/` → lead.
Everything else as before (avatar Neon A, UI, net C1, NPC, server S1).

- **Look** (validLook): `{...student fields, style: 'student'|'adventurer', cls, colorway, banner}`.
- **createAvatar(ctx, look)** (Neon A) keeps its interface. When `look.style === 'adventurer'` it delegates to
  `createAdventurer(ctx, look)` from `src/costume/index.js` (Neon C; same return shape: `object, setLook, update, height,
  dispose`). `setLook` switching style rebuilds internally. Both looks support `state.mode` `'walk'|'run'|'bike'|'horse'`.
- **Horse** (Neon C): `createHorse(ctx, { banner })` → `{ object, seat: Object3D (rider hip point), update(dt, state), dispose }`
  with a canter loop scaled by speed, lean into turns (`state.turnRate`, rad/s, signed), a slight rear on hard stops
  (`state.braking` true for 0.6 s). The student avatar (Neon A) and the adventurer (Neon C) both mount it: the avatar
  owns the horse instance while `mode === 'horse'` and poses the rider astride. Pennant on the horse or the avatar in
  the banner colour (`BANNERS[banner].color`), none when `banner === NO_BANNER`.
- **No weapons**: props allowed are a walking staff, a banner pole, a lantern, a book, charms. Nothing drawn or sheathed.
- **Controller** (lead): mode `'horse'` toggled with `H` (and a UI button), speeds walk 3.6 / canter 8 / gallop 12 m/s
  (Shift), turn rate between walk and bike, state gains `turnRate` and `braking`.
- **Progress** (lead, `src/progress/index.js`): XP from distance (1 XP per 25 m on foot, per 60 m mounted), first visit
  to a named building (+15), a landmark (+60), a talkable NPC (+30), time on campus (+2 per minute while active). Level
  curve: XP to go from level L to L+1 = 40 + 20·L. Stored in localStorage: `unr.progress.v1` holds the plain record
  (level, xp, discoveries), `unr.progress.parts.v1` the parts several tabs merge (see the head of the module). API on `ctx.progress`:
  `{ level, xp, xpToNext, discovered: {buildings, landmarks, npcs}, totals, cls, banner, on(event, cb) }`, events
  `'xp' {amount, reason}` and `'levelup' {level}`. The engine sends `lv` to the server on level-up.
  For several tabs: `pay(key, amount, reason, detail)` pays something that can be done once (a quest: `quest:<id>`),
  true if it was paid now and false if any tab has paid that key before; `paid(key)`; `save()` writes now. What
  another tab earned arrives without an `'xp'` event: `'sync' {level, xp}` (a bar follows it), and a level reached in
  another tab as `'levelup' {level, synced: true}` (no light, no sound for it). In `'xp'` and `'levelup'` listeners
  `level` and `xp` already read the new values, as before.
- **UI**: both looks in the customiser (style toggle; class + colourway for adventurer), banner pick on first entry
  (stored; changeable in the character sheet), mount buttons (bike, horse), character sheet (class, banner, level,
  XP bar, places discovered / total), level-up toast with a light flourish (no audio), adventurer-only MMORPG tone for
  chat panel, tags, toasts and the sheet (ornate frame, serif numerals, "CH1" chat header); counter by banner.
- **Name tags** (C1, on `#net-overlay`): "Lv 12 Silver Fox 27" in the banner colour for remote players and for talkable
  NPCs (`ctx.npcs.talkables()` → `[{x, y, z, name, role, level?}]`, NPC writer adds it); own tag optional (setting).

# Part E2 additions: classic controls (2026-12-01 02:30 PST)

Engine (lead) provides, active only when `look.style === 'adventurer'` and the matching setting is on:
- **Settings store** (engine, localStorage `unr.settings.v1`): `api.getSettings()` → `{ clickToMove, classicCamera, quickBar, targetSelect }`
  (all default `true`), `api.setSetting(key, bool)`; the engine fires `ctx.events` `'settings' {settings}`.
- **Click/tap to move**: desktop left click without drag on the canvas is handled by the engine, for every look (the rules
  are in `src/engine/mouse.js`; the click is marked `mouse: true`; `engine.worldClick(x, y)`, set by the MMO shell, is asked
  first and takes the click when a person's menu opens). On phones the UI forwards a
  short tap (no drag, < 250 ms) from its look layer with `api.input.tapAt(clientX, clientY)`. The engine first tries to select
  a player/NPC near the tap (within 44 px of its tag position), otherwise picks the ground, plans a path (2 m grid A*
  around building colliders and water, max 400 m) and walks it; a ring marker shows the target; any key, joystick or
  mouse-look input cancels it. Events: `'moveto' {x, z}` / `'moveto' null`.
- **Classic camera**: higher and further back (about 14 m, pitch ~40°), no auto-rotate; desktop right-drag orbits (in every look and
  camera; a left drag does nothing), wheel zooms; phones: one-finger drag orbits (look layer, as now), pinch zooms via
  `api.input.zoom(delta)` (positive = out).
- **Target selection**: `ctx.events` `'select' {kind: 'player'|'npc', id, name, level, banner, role?}` and `'select' null`;
  `api.select(null)` clears; `api.follow(target)` walks after a selected player/NPC until cancelled (`'follow' {id}|null`);
  actions: wave = `api.emote('wave')`; message/block/report through `api.net.chat` only when `api.net.features` allow.
UI (Sonnet): quick bar (slots 1–8: emotes, the phrase wheel, mount/dismount; keys 1–8 on desktop), the target frame with
its actions, the four settings toggles, tap forwarding and pinch on phones; nothing of this shows for the student look.
