# src/world (Milestone 2 notes)

Exports the engine imports are unchanged: `createBuildings`, `roofModel`, `buildGroundTexture`, `createTerrain`, `createRoads`,
`createWater`, `createTrees`, `createLabels`, `createBackdrop`, `Grid`/`makeHeightAt`/`loadWorld`, `setOrigin`.

## Night (night.js, lamps.js, shaderpatch.js, buildings.js)
- `night.js` holds three shared uniform objects: `NIGHT` (the engine writes it through `buildings.nightUniform`, which is the same
  object), `HOUR` (Reno clock, refreshed twice a second from the buildings mesh `onBeforeRender`) and `LAMPLIGHT` (ground light map).
- `createLamps(ctx) -> { update(dt), count, shown(), adopted, dispose() }`. Call it once after the landmarks are in the scene (it
  gives the Quad landmark's own lamp globes a ground pool instead of placing posts next to them). Idempotent: `createBuildings`
  also calls it, and a second call returns the same object (`ctx.__lamps`). Reacts to `ctx.events` `'quality'`
  (high 100 %, medium 65 %, low 40 % of the lamps; the light map is repainted). Two instanced draw calls, no real lights.
- Lamp placement is **stylised**: OSM has no lamp points here. Posts every 25 m on campus footpaths (w >= 2.2 m), every 35 m on
  primary/secondary/tertiary roads, every 42 m on residential streets and campus service roads, alternating sides at the edge,
  never inside a building or water, at least 13 m apart.
- Terrain (near + mid) and roads add the light map as emission (`patchWorldMaterial(..., { lamps: true })`); buildings add it to
  their lower walls.
- Windows: class per building (`buildingClass`: dorm / apartments / house / academic / other) and a table of lit-window share by
  clock hour in the building fragment shader (`LIT[]`, knots at 17, 19, 21, 23, 1, 3, 5, 7 h). Lit windows are clumped, not
  white noise, and come on progressively at dusk.

## Buildings
One merged mesh. Flat-roof buildings (not houses/sheds/garages, wall >= 4.2 m, footprint >= 110 m2) get a parapet; footprints of
260 m2 or more get rooftop units (HVAC boxes, vents, a stair penthouse when tall). Named campus buildings with a footpath within
26 m get a glazed door and a canopy on the side facing it. Base course, belt line and brick / panel / ashlar texture are drawn in the
shader (faded out when a texel is smaller than a pixel).

## Labels
Priority (landmarks > named campus buildings > other places > parking), collision avoidance, HUD rectangles read from the DOM,
fade in/out, clamped to the screen, fewer at phone width. `ctx.landmarkIds` (array or Set of building/area ids) may add landmarks.
`?shot` makes labels appear instantly (no fade) so screenshots are deterministic.
