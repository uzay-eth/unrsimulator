// Chapter one (August) for src/year: halls, colleges, the four targets, the hall door, the player's text, and the
// marker / edge arrow / minimap dot. Contract: docs/year/CONTRACT.md. Facts: docs/year/FACTS-RECHECK.md.
// Loaded only in the FIRST_YEAR build. No server calls, no storage.
import august from './august.json' with { type: 'json' };
import { bbox, doorPoint, dryGround, groundSpot, makeMeasure, pointInRing } from './geometry.js';
import { text, fill } from './text.js';
import { createMarker } from './marker.js';

export { text, fill };
export const chapterData = august;

/** Chips for "Who are you?": {id, label} plus `name`, the hall's full name for {hall} in ch1.body. */
export const halls = Object.freeze(august.halls.map(({ id, label, name }) => Object.freeze({ id, label, name })));
/** Chips for "What did you come to study?": {id, label} plus `building`, the university's name for {building}. */
export const colleges = Object.freeze(august.colleges.map(({ id, label, building }) => Object.freeze({ id, label, building })));
/** The sun's elevation window for the lake tick, in degrees, west sky (first-year.md section 3). */
export const sunsetWindow = Object.freeze({ min: august.sun.minDeg, max: august.sun.maxDeg });

const findPlace = (world, name) => world.places.find((p) => p.name === name) || null;

/**
 * Everything chapter one needs from world.json, without three.js or the DOM.
 * @param world  world.json
 * @param state  {hall, college}
 * @param blocked (x, z) => true where a spawn is not walkable (default: inside any building footprint)
 */
export function resolveChapter(world, state, blocked, preferredDoor) {
  const hall = august.halls.find((h) => h.id === state?.hall) || null;
  const college = august.colleges.find((c) => c.id === state?.college) || null;
  if (!hall || !college) throw new Error(`year chapter: unknown hall "${state?.hall}" or college "${state?.college}"`);
  const byId = new Map(world.buildings.map((b) => [b.id, b]));
  const footprint = (placeName) => {
    const p = findPlace(world, placeName);
    const b = p?.ref ? byId.get(p.ref) : null;
    if (!b) throw new Error(`year chapter: no building for place "${placeName}"`);
    return { place: p, building: b };
  };
  blocked ||= defaultBlocked(world);

  const targets = august.ticks.map((tk) => {
    if (tk.id === 'college') {
      const { building: b } = footprint(college.place);
      const box = bbox(b.fp);
      const spot = groundSpot(world, college.place);
      return { id: tk.id, x: spot.x, z: spot.z, top: null, label: college.building, building: college.building, line: college.line,
        say: college.say, ref: b.id, measure: makeMeasure(tk.rule, { box }) };
    }
    if (tk.rule.type === 'box') {
      const { building: b } = footprint(tk.place);
      const box = bbox(b.fp);
      const spot = groundSpot(world, tk.place);
      return { id: tk.id, x: spot.x, z: spot.z, top: null, label: tk.label, building: tk.building, line: tk.line, say: tk.say, ref: b.id,
        measure: makeMeasure(tk.rule, { box }) };
    }
    const p = findPlace(world, tk.place);
    if (!p) throw new Error(`year chapter: no place "${tk.place}"`);
    if (tk.rule.type === 'circle') {
      return { id: tk.id, x: p.x, z: p.z, top: null, label: tk.label, building: null, line: tk.line, say: tk.say, ref: null,
        measure: makeMeasure(tk.rule, { point: p }) };
    }
    const areas = world.areas.filter((a) => a.kind === 'water' && (a.id === p.ref || a.name === tk.place));
    if (!areas.length) throw new Error(`year chapter: no water area for "${tk.place}"`);
    const shore = dryGround(world, p.x, p.z);
    return { id: tk.id, x: shore.x, z: shore.z, top: null, label: tk.label, building: null, line: tk.line, say: tk.say, ref: p.ref,
      measure: makeMeasure(tk.rule, { areas }) };
  });
  // The hall door never starts inside the lake's sunset radius (plus a margin): a reload at the lake tick would
  // otherwise begin the sunset wait at the door. Juniper Hall's nearest edge faces the lake.
  const margin = august.door.lakeMargin ?? 0;
  const lakes = targets.filter((t, i) => august.ticks[i].rule.type === 'water');
  const nearLake = (x, z) => lakes.some((t) => t.measure(x, z).distance <= margin);
  const home = footprint(hall.place);
  const door = doorPoint(home.building.fp, home.place, (x, z) => nearLake(x, z) || blocked(x, z), august.door,
    preferredDoor && ((x, z) => !nearLake(x, z) && preferredDoor(x, z)));
  return { hall, college, door, targets };
}

/** The four checklist lines for a college, filled (`{building}` included), in tick order. */
export function checklist(collegeId) {
  const college = august.colleges.find((c) => c.id === collegeId);
  if (!college) throw new Error(`year chapter: unknown college "${collegeId}"`);
  return august.ticks.map((tk) => (tk.id === 'college' ? fill(college.line, { building: college.building }) : fill(tk.line)));
}

function defaultBlocked(world) {
  // only footprints whose box is near the asking point are tested
  const shapes = [...world.buildings.map((b) => ({ ring: b.fp, holes: [] })),
    ...world.areas.filter((a) => a.kind === 'water').map((a) => ({ ring: a.ring, holes: a.holes || [] }))]
    .map((s) => ({ ...s, box: bbox(s.ring) }));
  return (x, z) => shapes.some(({ ring, holes, box }) => x >= box.minx && x <= box.maxx && z >= box.minz && z <= box.maxz
    && pointInRing(ring, x, z) && !holes.some((h) => pointInRing(h, x, z)));
}

/**
 * The chapter adapter for the year engine (docs/year/CONTRACT.md).
 * @param engine the game Engine (src/engine/engine.js): ctx, scene, camera, player, collision
 * @param state  the year state {hall, college, ticks, doneDate}
 */
export function createChapter(engine, state) {
  const ctx = engine.ctx;
  const world = ctx?.world || engine.world;
  const solid = engine.collision?.solidAt?.bind(engine.collision);
  const blocked = solid
    ? (x, z) => { const y = ctx.heightAt(x, z); return solid(x, y + 0.4, z) || solid(x, y + 1.5, z) || !!ctx.waterAt?.(x, z); }
    : null;
  // The controller occupies a capsule. Leave room for the first few steps
  // toward the statue so the camera does not start against a concave wall.
  const statue = findPlace(world, august.ticks[0].place);
  const preferredDoor = blocked && engine.collision?.resolve && statue ? (x, z) => {
    const dx = statue.x - x, dz = statue.z - z, length = Math.hypot(dx, dz);
    // Nye's facing wings can leave a clear first step but fill the opening view
    // with brick. Include the follow camera and the courtyard in its door check.
    const nye = state.hall === 'nye';
    for (let step = nye ? -7 : 0; step <= (nye ? 25 : 6); step++) {
      const px = x + step * dx / length, pz = z + step * dz / length;
      const ground = ctx.heightAt(px, pz);
      if (blocked(px, pz) || engine.collision.resolve(px, pz, 0.34, ground + 0.55, ground + 1.75).hit) return false;
    }
    return true;
  } : null;
  const plan = resolveChapter(world, state, blocked, preferredDoor);
  let marker = null;
  const at = (ticks) => (Number.isInteger(ticks) && ticks >= 0 && ticks < plan.targets.length ? plan.targets[ticks] : null);

  return {
    door: { x: plan.door.x, z: plan.door.z, heading: plan.door.heading },
    /** {x, z, label, building} for the next place, or null when August is finished. Also: id, line, say (text ids). */
    target(ticks) {
      const t = at(ticks);
      return t ? { x: t.x, z: t.z, label: t.label, building: t.building, id: t.id, line: t.line, say: t.say } : null;
    },
    /** {inside, outside, distance} in metres for the target `ticks` points at; distance is 0 once inside. */
    measure(ticks, x, z) {
      const t = at(ticks);
      return t ? t.measure(x, z) : { inside: false, outside: true, distance: 0 };
    },
    /** marker, edge arrow and minimap dot for the next place; call every frame. */
    draw(ticks) {
      const t = at(ticks);
      if (!t) { marker?.hide(); return; }
      marker ||= createMarker(engine);
      marker.draw({ x: t.x, z: t.z, top: t.top, id: t.id, building: t.building });
    },
    dispose() { marker?.dispose(); marker = null; },
    lines: checklist(plan.college.id),
    hall: { id: plan.hall.id, label: plan.hall.label, name: plan.hall.name },
    college: { id: plan.college.id, label: plan.college.label, building: plan.college.building },
    sunsetWindow,
    stats: () => marker?.stats() || { visible: false, drawCalls: 0 },
  };
}
