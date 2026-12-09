// Chapter two (September, "Up at dawn") for src/year: geometry and data only. Facts: docs/year/september/FACTS.md.
// Player text here is PREVIEW ONLY (docs/year/september/TEXT-NEW.md): Can has not approved it, and nothing public
// reads this file. No switch, no server calls, no storage, no DOM except through the shared marker.
//
// Three stops, in order (docs/designs/first-year.md section 3, chapter 2):
//   0 college  your college's building (the same footprint and box rule as August's tick 2)
//   1 kc       the Mathewson-IGT Knowledge Center (box rule)
//   2 park     a spot inside Rancho San Rafael Regional Park, during the dawn window (presence, like August's lake)
// The hall, the college and the hall door come from August's createChapter / resolveChapter, unchanged, so a player
// starts September at the same door with the same choices.
import { chapterData as august, createChapter, resolveChapter } from '../chapter/index.js';
import { bbox, groundSpot, makeMeasure, pointInRing } from '../chapter/geometry.js';
import { createBalloons } from './balloons.js';
import { createMarker } from '../chapter/marker.js';

/**
 * Checked on 2026-12-03 (docs/year/september/FACTS.md, rows B1 to B4). Every clause has a quoted source there.
 * Preview only, like previewText below.
 */
export const balloonFact = 'The Great Reno Balloon Race is held at Rancho San Rafael Regional Park each September. '
  + 'On race mornings the gates open before dawn, and the Dawn Patrol balloons rise into the dark sky.';

/**
 * Every line chapter two would show, keyed like docs/designs/first-year-TEXT.md. PREVIEW ONLY: chapter.test.mjs
 * keeps this word for word equal to docs/year/september/TEXT-NEW.md, which is the inventory Can approves or edits.
 */
export const previewText = Object.freeze({
  'ch2.kicker': 'September · 2 of 10',
  'ch2.title': 'Up at dawn',
  'ch2.body': 'Class starts when the bell rings. Arrive on foot before then or retry from your hall. Then visit the library and catch the Dawn Patrol at the park.',
  'ch2.t1': 'Walk to {building}',
  'ch2.t1.unsure': 'Walk to the Advising Center in the Pennington Student Achievement Center',
  'ch2.t2': 'Find the Mathewson-IGT Knowledge Center',
  'ch2.t3': 'Be in Rancho San Rafael Regional Park at dawn',
  'ch2.t3.wait': 'Dawn is in {m} min.',
  'ch2.t3.skip': 'Skip to dawn',
  'ch2.say.building': 'You know the way now.',
  'ch2.say.advising': 'The Advising Center is still in here, for when you choose.',
  'ch2.say.kc': 'The Knowledge Center was completed in 2008. It has five stories.',
  'ch2.say.park': balloonFact,
  'ch2.done': "That's September.",
});

/** The line for `id` with its {placeholders} filled. An unknown id throws; a missing value stays visible. */
export function fillPreview(id, vars = {}) {
  const s = previewText[id];
  if (s === undefined) throw new Error(`september text: no line "${id}"`);
  return s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined || vars[k] === null ? m : String(vars[k])));
}

/**
 * The sun window for the park tick, in degrees, east sky. A game rule, not a fact: from civil dawn (-6) to just after
 * sunrise (+4). FACTS.md row P3 shows why it is tied to race mornings: Washoe County parks are open sunrise to sunset
 * unless posted, but on race mornings the park's gates open at 3:30 a.m., hours before this window.
 */
export const dawnWindow = Object.freeze({ side: 'east', min: -6, max: 4, checkMs: 1000 });

/** True when the game's sky (src/atmosphere: sunDir, sunElevationDeg) is inside the dawn window. */
export function isDawn(sky) {
  if (!sky || !sky.sunDir || !Number.isFinite(sky.sunElevationDeg)) return false;
  return sky.sunDir.x > 0 && sky.sunElevationDeg >= dawnWindow.min && sky.sunElevationDeg <= dawnWindow.max;
}

/**
 * The stops as data. The park spot was chosen by a clearance search over world.json (FACTS.md "The park spot"):
 * on the mapped lawn w1383083590 inside the park area w250905407, about 55 m from every building, parking lot,
 * pitch, road and from the lawn's edge, 59 m inside the player's west clamp (bounds.minX + 3), ground slope about 2 %.
 * chapter.test.mjs proves the whole 30 m circle is inside the park and the lawn and is reached on foot from every hall.
 */
export const septemberData = Object.freeze({
  id: 'september', chapter: 2, month: 'September', mon: 'Sep', title: 'Up at dawn',
  facts: 'docs/year/september/FACTS.md', text: 'docs/year/september/TEXT-NEW.md',
  ticks: Object.freeze([
    Object.freeze({ id: 'college', kind: 'arrival', place: '{college}', rule: Object.freeze({ type: 'box', grow: 8 }), source: 'S3 (re-read: FACTS.md C1-C8)' }),
    Object.freeze({ id: 'kc', kind: 'arrival', place: 'Mathewson-IGT Knowledge Center', ref: 'w354410128', label: 'Mathewson-IGT Knowledge Center',
      building: 'Mathewson-IGT Knowledge Center', line: 'ch2.t2', say: 'ch2.say.kc', rule: Object.freeze({ type: 'box', grow: 8 }), source: 'K1, K2' }),
    Object.freeze({ id: 'park', kind: 'presence', place: 'Rancho San Rafael Regional Park', ref: 'w250905407', lawn: 'w1383083590',
      label: 'Rancho San Rafael Regional Park', line: 'ch2.t3', say: 'ch2.say.park', x: -1088, z: -522,
      rule: Object.freeze({ type: 'circle', inside: 30, outside: 45 }), source: 'P1, P2, P3, B1-B4' }),
  ]),
  done: 'ch2.done',
});

const findPlace = (world, name) => world.places.find((p) => p.name === name) || null;

/** The three stops for a college, from world.json. Throws on a missing place or a park spot outside the park. */
export function septemberTargets(world, collegeId) {
  const college = august.colleges.find((c) => c.id === collegeId);
  if (!college) throw new Error(`september: unknown college "${collegeId}"`);
  const byId = new Map(world.buildings.map((b) => [b.id, b]));
  const footprint = (placeName) => {
    const p = findPlace(world, placeName);
    const b = p?.ref ? byId.get(p.ref) : null;
    if (!b) throw new Error(`september: no building for place "${placeName}"`);
    return b;
  };
  const [tc, tk, tp] = septemberData.ticks;
  const unsure = college.id === 'unsure';
  const boxTarget = (tick, b, placeName, fields) => {
    const box = bbox(b.fp);
    const spot = groundSpot(world, placeName);
    return { id: tick.id, kind: tick.kind, x: spot.x, z: spot.z, top: null, ref: b.id, ...fields, measure: makeMeasure(tick.rule, { box }) };
  };
  const cb = footprint(college.place);
  const kb = footprint(tk.place);
  if (kb.id !== tk.ref) throw new Error(`september: the Knowledge Center is ${kb.id}, expected ${tk.ref}`);
  const park = world.areas.find((a) => a.id === tp.ref);
  if (!park || !pointInRing(park.ring, tp.x, tp.z)) throw new Error('september: the park spot is not inside the park');
  return [
    boxTarget(tc, cb, college.place, { label: college.building, building: college.building,
      line: unsure ? 'ch2.t1.unsure' : 'ch2.t1', say: unsure ? 'ch2.say.advising' : 'ch2.say.building' }),
    boxTarget(tk, kb, tk.place, { label: tk.label, building: tk.building, line: tk.line, say: tk.say }),
    { id: tp.id, kind: tp.kind, x: tp.x, z: tp.z, top: null, ref: park.id, label: tp.label, building: null, line: tp.line,
      say: tp.say, window: dawnWindow, measure: makeMeasure(tp.rule, { point: { x: tp.x, z: tp.z } }) },
  ];
}

/** Everything chapter two needs from world.json, without three.js or the DOM. Hall, college and door are August's. */
export function resolveSeptember(world, state, blocked) {
  const { hall, college, door } = resolveChapter(world, state, blocked);
  return { hall, college, door, targets: septemberTargets(world, college.id) };
}

/** The three checklist lines for a college, filled, in tick order. */
export function septemberChecklist(collegeId) {
  const college = august.colleges.find((c) => c.id === collegeId);
  if (!college) throw new Error(`september: unknown college "${collegeId}"`);
  return [
    college.id === 'unsure' ? fillPreview('ch2.t1.unsure') : fillPreview('ch2.t1', { building: college.building }),
    fillPreview('ch2.t2'),
    fillPreview('ch2.t3'),
  ];
}

/**
 * The chapter adapter, the same shape as August's createChapter (docs/year/CONTRACT.md), for three ticks.
 * @param engine the game Engine: ctx, scene, camera, player, collision
 * @param state  the year state {hall, college, ...}
 */
export function createSeptemberChapter(engine, state) {
  const world = engine.ctx?.world || engine.world;
  // August's adapter gives the hall door with the live collision check, and validates hall and college.
  const base = createChapter(engine, state);
  const door = { x: base.door.x, z: base.door.z, heading: base.door.heading };
  const hall = { ...base.hall }, college = { ...base.college };
  base.dispose();
  const targets = septemberTargets(world, college.id);
  let marker = null, balloons = null, balloonsEast = null;
  const at = (ticks) => (Number.isInteger(ticks) && ticks >= 0 && ticks < targets.length ? targets[ticks] : null);

  return {
    door,
    /** {x, z, label, building} for the next place, or null when September is finished. Also id, kind, line, say, window. */
    target(ticks) {
      const t = at(ticks);
      if (!t) return null;
      const out = { x: t.x, z: t.z, label: t.label, building: t.building, id: t.id, kind: t.kind, line: t.line, say: t.say };
      if (t.window) out.window = t.window;
      return out;
    },
    /** {inside, outside, distance} in metres for the target `ticks` points at; distance is 0 once inside. */
    measure(ticks, x, z) {
      const t = at(ticks);
      return t ? t.measure(x, z) : { inside: false, outside: true, distance: 0 };
    },
    // Glance across the launch field once when the final stop is earned.
    // The player keeps the normal orbit controls, including while the card is open.
    facePatrol() {
      if (!engine.follow || engine.follow.fixed) return;
      const park = targets[2];
      const portrait = engine.camera.aspect < 1;
      const aimX = park.x + (portrait ? -76 : 150);
      const aimZ = park.z - (portrait ? 62 : 8);
      const yaw = Math.atan2(engine.player.z - aimZ, aimX - engine.player.x);
      engine.follow.yaw = yaw;
      engine.follow.pitch = portrait ? 0.08 : 0.05;
      if (!portrait) engine.player.heading = yaw;
    },
    /** marker, edge arrow and minimap dot for the next place (August's marker); call every frame. */
    draw(ticks, parkDawn = false, dt = 0) {
      if (parkDawn) {
        const east = (engine.camera?.aspect ?? 1) >= 1;
        if (balloons && balloonsEast !== east) {
          if (ticks === 3) this.facePatrol();
          balloons.dispose();
          balloons = null;
        }
        if (!balloons) {
          balloons = createBalloons(engine, targets[2], { east });
          balloonsEast = east;
        }
        balloons.update(dt);
      } else if (balloons) {
        balloons.dispose();
        balloons = null;
        balloonsEast = null;
      }
      const t = at(ticks);
      if (!t) { marker?.hide(); return; }
      marker ||= createMarker(engine);
      marker.draw({ x: t.x, z: t.z, top: t.top, id: t.id, building: t.building });
    },
    dispose() { marker?.dispose(); balloons?.dispose(); marker = balloons = null; },
    lines: septemberChecklist(college.id),
    hall,
    college,
    dawnWindow,
    isDawn,
    stats: () => marker?.stats() || { visible: false, drawCalls: 0 },
  };
}
