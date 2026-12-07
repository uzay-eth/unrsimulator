// node --test src/year/september/chapter.test.mjs  (no browser; three.js only for the marker and the sun)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  balloonFact, previewText, fillPreview, dawnWindow, isDawn, septemberData, septemberTargets, resolveSeptember,
  septemberChecklist, createSeptemberChapter,
} from './chapter.js';
import { halls, colleges, chapterData as august, createChapter, resolveChapter } from '../chapter/index.js';
import { bbox, edgeDistance, pointInRing, segmentDistance } from '../chapter/geometry.js';
import { Grid, makeHeightAt } from '../../world/data.js';
import { computeSolarPosition } from '../../atmosphere/solar.js';

const root = (p) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const world = JSON.parse(readFileSync(root('public/data/world.json'), 'utf8'));
const B = world.meta.bounds;
const CAPSULE = 0.34; // src/player/controller.js R
const CLAMP = { minX: B.minX + 3, maxX: B.maxX - 3, minZ: B.minZ + 3, maxZ: B.maxZ - 3 }; // controller.js clamp
const area = (id) => world.areas.find((a) => a.id === id);
const PARK = septemberData.ticks[2];
const allStates = halls.flatMap((h) => colleges.map((c) => ({ hall: h.id, college: c.id, ticks: 0, doneDate: null })));

// ---- text: the preview inventory and the facts file agree with the code

function tableText(file) {
  const out = {};
  for (const line of readFileSync(root(file), 'utf8').split('\n')) {
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length < 2 || !/^`?ch2\.[a-z0-9.]+`?$/.test(cells[0])) continue;
    out[cells[0].replace(/`/g, '')] = cells[1];
  }
  return out;
}

test('previewText is TEXT-NEW.md word for word, and the race fact is the park line', () => {
  const doc = tableText('docs/year/september/TEXT-NEW.md');
  assert.deepEqual(Object.keys(previewText).sort(), Object.keys(doc).sort());
  for (const [id, s] of Object.entries(doc)) assert.equal(previewText[id], s, id);
  assert.equal(previewText['ch2.say.park'], balloonFact);
  assert.equal(fillPreview('ch2.t3.wait', { m: 12 }), 'Dawn is in 12 min.');
  assert.throws(() => fillPreview('nope'));
});

test('balloonFact and every fact-bearing preview line are recorded in FACTS.md', () => {
  const facts = readFileSync(root('docs/year/september/FACTS.md'), 'utf8');
  for (const id of ['ch2.say.park', 'ch2.say.kc', 'ch2.say.advising', 'ch2.body']) assert.ok(facts.includes(previewText[id]), id);
  // the claims a first draft could make and the sources do not support
  assert.ok(!/first Friday/i.test(balloonFact), 'the official schedule says Thursday through Sunday');
  assert.ok(!/largest|world/i.test(balloonFact), 'organiser superlatives are not repeated as fact');
  assert.ok(!/launch field|wheelchair|accessible/i.test(Object.values(previewText).join(' ')));
  assert.ok(!/\b(19|20)\d\d\b/.test(balloonFact), 'no year in the race fact');
});

// ---- every hall and college choice

test('every hall x college resolves: August door, three stops in order, checklist filled', () => {
  for (const s of allStates) {
    const p = resolveSeptember(world, s);
    const a = resolveChapter(world, s);
    assert.deepEqual(p.door, a.door, `${s.hall}: September starts at August's door`);
    assert.deepEqual(p.targets.map((t) => t.id), ['college', 'kc', 'park']);
    assert.deepEqual(p.targets.map((t) => t.kind), ['arrival', 'arrival', 'presence']);
    const ac = a.targets.find((t) => t.id === 'college');
    assert.equal(p.targets[0].ref, ac.ref, `${s.college}: same footprint as August`);
    assert.equal(p.targets[0].label, ac.label);
    assert.equal(p.targets[1].ref, 'w354410128');
    assert.equal(p.targets[2].ref, 'w250905407');
    const lines = septemberChecklist(s.college);
    assert.equal(lines.length, 3);
    for (const l of lines) assert.ok(!/[{}]/.test(l), l);
  }
  assert.equal(septemberChecklist('unsure')[0], previewText['ch2.t1.unsure']);
  assert.equal(septemberChecklist('liberal-arts')[0], 'Walk to Ansari Building');
  assert.equal(septemberChecklist('nursing')[0], 'Walk to William N. Pennington Health Sciences Building');
  assert.ok(!/Heath|Ansari Business/.test(JSON.stringify(colleges.map((c) => septemberChecklist(c.id)))));
  assert.throws(() => resolveSeptember(world, { hall: 'canada', college: 'science' }));
  assert.throws(() => septemberTargets(world, 'medicine'));
});

test('box stops: inside the footprint box grown by 8 m, a centre marker, and nobody spawns inside a stop', () => {
  for (const c of colleges) {
    const [col, kc, park] = septemberTargets(world, c.id);
    for (const t of [col, kc]) {
      const b = world.buildings.find((x) => x.id === t.ref);
      const box = bbox(b.fp);
      assert.equal(t.measure(t.x, t.z).inside, true);
      assert.equal(t.measure(box.maxx + 7.9, t.z).inside, true);
      assert.equal(t.measure(box.maxx + 8.1, t.z).inside, false);
      assert.ok(Math.abs(t.measure(box.maxx + 20, t.z).distance - 12) < 1e-9);
    }
    assert.equal(park.measure(park.x + 29.9, park.z).inside, true);
    assert.equal(park.measure(park.x + 30.1, park.z).inside, false);
    assert.equal(park.measure(park.x + 46, park.z).outside, true);
    for (const h of halls) {
      const { door } = resolveSeptember(world, { hall: h.id, college: c.id });
      assert.equal(kc.measure(door.x, door.z).inside, false, `${h.id} door inside the Knowledge Center box`);
      assert.ok(park.measure(door.x, door.z).distance > 500, `${h.id} door near the park`);
    }
  }
});

// ---- the park spot is safe: inside the park, on the lawn, clear of everything, flat, inside the playable world

test('the whole 30 m park circle is inside the park and its lawn, clear of buildings, water, lots and roads', () => {
  const park = area(PARK.ref), lawn = area(PARK.lawn);
  assert.equal(park.name, 'Rancho San Rafael Regional Park');
  assert.equal(lawn.kind, 'lawn');
  const R = PARK.rule.inside;
  const hard = [
    ...world.buildings.map((b) => b.fp),
    ...world.areas.filter((a) => ['water', 'parking', 'pitch', 'playground', 'construction'].includes(a.kind)).map((a) => a.ring),
    area('w483144756').ring, // the fenced off-leash dog park: not part of the stop
  ].map((ring) => ({ ring, box: bbox(ring) }))
    .filter(({ box }) => box.maxx > PARK.x - 200 && box.minx < PARK.x + 200 && box.maxz > PARK.z - 200 && box.minz < PARK.z + 200);
  const roads = world.roads.filter((r) => !['footway', 'path', 'steps', 'track', 'cycleway', 'pedestrian'].includes(r.kind));
  const MARGIN = 10;
  let minClear = Infinity;
  for (let dx = -R; dx <= R; dx += 2) for (let dz = -R; dz <= R; dz += 2) {
    if (Math.hypot(dx, dz) > R) continue;
    const x = PARK.x + dx, z = PARK.z + dz;
    assert.ok(pointInRing(park.ring, x, z) && pointInRing(lawn.ring, x, z), `${x},${z}`);
    for (const { ring } of hard) { assert.ok(!pointInRing(ring, x, z)); minClear = Math.min(minClear, edgeDistance(ring, x, z)); }
    for (const r of roads) for (let i = 1; i < r.pts.length; i++) {
      minClear = Math.min(minClear, segmentDistance(...r.pts[i - 1], ...r.pts[i], x, z) - (r.w || 0) / 2);
    }
    minClear = Math.min(minClear, edgeDistance(park.ring, x, z), edgeDistance(lawn.ring, x, z));
  }
  assert.ok(minClear >= MARGIN, `nearest hazard ${minClear.toFixed(1)} m from the circle`);
  assert.ok(PARK.x - R - CLAMP.minX >= 25, 'the circle is well inside the player clamp');
  // the circle is also clear of the world.json place point and buildings of the park itself (pavilion, museum)
  for (const name of ['Chinese Pagoda Picnic Pavilion', 'Wilbur D. May Museum', "Herman's Pond", 'Rancho San Rafael Dog Park']) {
    const p = world.places.find((q) => q.name === name);
    assert.ok(Math.hypot(p.x - PARK.x, p.z - PARK.z) > R + 30, name);
  }
});

test('the park circle is nearly flat ground (terrain.bin)', () => {
  const buf = (f) => { const b = readFileSync(root(`public/data/${f}`)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
  const h = makeHeightAt(new Grid(world.meta.terrain, buf(world.meta.terrain.file)), new Grid(world.meta.far, buf(world.meta.far.file)));
  let maxSlope = 0;
  for (let dx = -30; dx <= 30; dx += 3) for (let dz = -30; dz <= 30; dz += 3) {
    if (Math.hypot(dx, dz) > 30) continue;
    const x = PARK.x + dx, z = PARK.z + dz, e = 3;
    maxSlope = Math.max(maxSlope, Math.hypot(h(x + e, z) - h(x - e, z), h(x, z + e) - h(x, z - e)) / (2 * e));
  }
  assert.ok(maxSlope < 0.08, `max slope ${(maxSlope * 100).toFixed(1)} %`);
});

// ---- reachable on foot: a conservative grid proof

// A 1 m grid. A cell is free only if its whole square stays clear of every building footprint grown by the player's
// capsule radius, of water, and of motorway and rail corridors: centre distance > capsule + half diagonal. Two
// 4-neighbour free cells are joined by a segment inside their two squares, so any chain of free cells is a path the
// capsule can walk. Landmark props (a lake deck, statues) are on campus, not on any chain this test needs, and are
// ignored; trees have no colliders (src/engine/engine.js).
function walkGrid(region) {
  const C = 1, nx = Math.ceil((region.maxX - region.minX) / C), nz = Math.ceil((region.maxZ - region.minZ) / C);
  const blocked = new Uint8Array(nx * nz);
  const reach = CAPSULE + C * Math.SQRT1_2 + 0.01;
  const cellOf = (x, z) => [Math.floor((x - region.minX) / C), Math.floor((z - region.minZ) / C)];
  const cx = (i) => region.minX + (i + 0.5) * C, cz = (j) => region.minZ + (j + 0.5) * C;
  // every cell whose centre is within `pad` of the segment
  const segment = (ax, az, bx, bz, pad) => {
    const [i0, j0] = cellOf(Math.min(ax, bx) - pad, Math.min(az, bz) - pad), [i1, j1] = cellOf(Math.max(ax, bx) + pad, Math.max(az, bz) + pad);
    for (let j = Math.max(0, j0); j <= Math.min(nz - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(nx - 1, i1); i++) {
      const k = j * nx + i;
      if (!blocked[k] && segmentDistance(ax, az, bx, bz, cx(i), cz(j)) < pad) blocked[k] = 1;
    }
  };
  // every cell whose centre is inside the rings (even-odd, so holes stay open), by scanline, plus its edge buffer
  const shape = (rings) => {
    const rows = new Map();
    for (const ring of rings) for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
      const [x0, z0] = ring[b], [x1, z1] = ring[a];
      segment(x0, z0, x1, z1, reach);
      if (z0 === z1) continue;
      const lo = Math.min(z0, z1), hi = Math.max(z0, z1);
      for (let j = Math.max(0, Math.ceil((lo - region.minZ) / C - 0.5)); j < nz && cz(j) < hi; j++) {
        if (cz(j) < lo) continue;
        const x = x0 + ((cz(j) - z0) * (x1 - x0)) / (z1 - z0);
        if (!rows.has(j)) rows.set(j, []);
        rows.get(j).push(x);
      }
    }
    for (const [j, xs] of rows) {
      xs.sort((p, q) => p - q);
      for (let t = 0; t + 1 < xs.length; t += 2) {
        for (let i = Math.max(0, Math.ceil((xs[t] - region.minX) / C - 0.5)); i < nx && cx(i) <= xs[t + 1]; i++) blocked[j * nx + i] = 1;
      }
    }
  };
  const overlaps = (box) => box.maxx > region.minX - 5 && box.minx < region.maxX + 5 && box.maxz > region.minZ - 5 && box.minz < region.maxZ + 5;
  for (const b of world.buildings) if (overlaps(bbox(b.fp))) shape([b.fp]);
  for (const a of world.areas.filter((q) => q.kind === 'water')) if (overlaps(bbox(a.ring))) shape([a.ring, ...(a.holes || [])]);
  for (const r of world.roads.filter((q) => q.kind === 'motorway' || q.kind === 'rail')) {
    for (let s = 1; s < r.pts.length; s++) segment(...r.pts[s - 1], ...r.pts[s], (r.w || 4) / 2 + reach);
  }
  return { region, C, nx, nz, blocked, cellOf, centre: (i, j) => [region.minX + (i + 0.5) * C, region.minZ + (j + 0.5) * C] };
}

function flood(g, [si, sj]) {
  const seen = new Uint8Array(g.nx * g.nz), q = new Int32Array(g.nx * g.nz);
  let head = 0, tail = 0;
  const start = sj * g.nx + si;
  assert.equal(g.blocked[start], 0, 'the start cell is free');
  seen[start] = 1; q[tail++] = start;
  while (head < tail) {
    const k = q[head++], i = k % g.nx, j = (k - i) / g.nx;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = i + di, b = j + dj;
      if (a < 0 || b < 0 || a >= g.nx || b >= g.nz) continue;
      const n = b * g.nx + a;
      if (!seen[n] && !g.blocked[n]) { seen[n] = 1; q[tail++] = n; }
    }
  }
  return seen;
}

// Building footprints as the game's poly colliders (src/engine/engine.js adds one per footprint), so the hall door
// comes from August's live path in createChapter: solidAt for the door's spot, resolve for the capsule's first steps.
const nearBuildings = (x, z, r) => world.buildings.filter((b) => {
  const q = b._box || (b._box = bbox(b.fp));
  return q.maxx > x - r && q.minx < x + r && q.maxz > z - r && q.minz < z + r;
});
const clearance = (x, z, r = 15) => {
  let d = r;
  for (const b of nearBuildings(x, z, r)) { if (pointInRing(b.fp, x, z)) return 0; d = Math.min(d, edgeDistance(b.fp, x, z)); }
  return d;
};
function collisionEngine() {
  const e = fakeEngine();
  e.collision = {
    solidAt: (x, y, z) => clearance(x, z, 1) === 0,
    resolve: (x, z, r) => ({ x, z, hit: clearance(x, z, r + 1) <= r }),
  };
  return e;
}

// The door sits about 1.5 m off its wall, closer than a conservative 1 m cell allows. Join it to a reached cell by a
// local flood on a 0.2 m lattice: a lattice point is free when its clearance is over capsule + 0.1 m, so the 0.2 m
// step between two free points never comes within the capsule radius of a wall. Done when a free lattice point lies
// in a reached cell's square (the square is clear by construction, so the walk to its centre is too).
function doorJoins(g, seen, door) {
  const S = 0.2, N = 60, need = CAPSULE + S / 2 + 1e-6; // a 24 m by 24 m window around the door
  const free = (a, b) => clearance(door.x + a * S, door.z + b * S) > need;
  if (!free(0, 0)) return false;
  const key = (a, b) => (a + N) * (2 * N + 1) + (b + N);
  const seenL = new Set([key(0, 0)]), q = [[0, 0]];
  while (q.length) {
    const [a, b] = q.shift();
    const [i, j] = g.cellOf(door.x + a * S, door.z + b * S);
    if (i >= 0 && j >= 0 && i < g.nx && j < g.nz && seen[j * g.nx + i]) return true;
    for (const [da, db] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const na = a + da, nb = b + db;
      if (Math.abs(na) > N || Math.abs(nb) > N || seenL.has(key(na, nb)) || !free(na, nb)) continue;
      seenL.add(key(na, nb)); q.push([na, nb]);
    }
  }
  return false;
}

test('on foot: every hall door reaches every college stop, the Knowledge Center and the park spot', { timeout: 120000 }, () => {
  const doors = halls.map((h) => ({ id: h.id, ...createSeptemberChapter(collisionEngine(), { hall: h.id, college: 'unsure', ticks: 0, doneDate: null }).door }));
  for (const d of doors) assert.ok(clearance(d.x, d.z) > CAPSULE, `${d.id} door is ${clearance(d.x, d.z).toFixed(2)} m from a wall`);
  const stops = colleges.flatMap((c) => septemberTargets(world, c.id).map((t) => ({ college: c.id, ...t })));
  const xs = [...doors.map((d) => d.x), ...stops.map((s) => s.x)], zs = [...doors.map((d) => d.z), ...stops.map((s) => s.z)];
  const region = {
    minX: Math.max(CLAMP.minX, Math.min(...xs) - 120), maxX: Math.min(CLAMP.maxX, Math.max(...xs) + 120),
    minZ: Math.max(CLAMP.minZ, Math.min(...zs) - 120), maxZ: Math.min(CLAMP.maxZ, Math.max(...zs) + 120),
  };
  const g = walkGrid(region);
  const seen = flood(g, g.cellOf(PARK.x, PARK.z)); // one flood from the park: the grid is undirected
  for (const d of doors) assert.ok(doorJoins(g, seen, d), `${d.id} hall door does not reach the park on foot`);
  for (const s of stops) {
    if (s.id === 'park') continue;
    // some reached cell is inside the stop's grown box
    const box = { minx: s.x - 400, maxx: s.x + 400, minz: s.z - 400, maxz: s.z + 400 };
    const [i0, j0] = g.cellOf(box.minx, box.minz), [i1, j1] = g.cellOf(box.maxx, box.maxz);
    let hit = false;
    for (let j = Math.max(0, j0); j <= Math.min(g.nz - 1, j1) && !hit; j++) for (let i = Math.max(0, i0); i <= Math.min(g.nx - 1, i1) && !hit; i++) {
      if (seen[j * g.nx + i]) { const [x, z] = g.centre(i, j); hit = s.measure(x, z).inside; }
    }
    assert.ok(hit, `${s.college}/${s.id} (${s.label}) not reached on foot`);
  }
});

// ---- dawn

const renoHourAt = (date, test) => { // first quarter-minute of the morning where test(position) holds, in Reno hours
  for (let m = 0; m < 12 * 60 * 4; m++) { const h = m / 240; if (test(computeSolarPosition(date, h))) return h; }
  return null;
};

test('the dawn window is east, before and after sunrise, and inside every race morning (gates 3:30 a.m.)', () => {
  assert.deepEqual({ ...dawnWindow }, { side: 'east', min: -6, max: 4, checkMs: 1000 });
  // race days: 2026 per Visit Reno Tahoe, 2027 per the race's own schedule (FACTS.md B2, B3)
  for (const day of ['2026-09-10', '2026-09-13', '2027-09-09', '2027-09-12']) {
    const date = new Date(`${day}T12:00:00-07:00`);
    const sky = (p) => ({ sunDir: p.sunDir, sunElevationDeg: p.elevationDeg });
    const start = renoHourAt(date, (p) => isDawn(sky(p)));
    const end = renoHourAt(date, (p) => p.sunDir.x > 0 && p.elevationDeg > dawnWindow.max);
    assert.ok(start !== null && end !== null, day);
    assert.ok(start > 3.5, `${day}: dawn starts after the gates open (${start.toFixed(2)} h)`);
    assert.ok(end < 11, `${day}: dawn ends before the race morning does (${end.toFixed(2)} h)`);
    assert.ok(end - start > 0.5 && end - start < 1.5, `${day}: window ${((end - start) * 60).toFixed(0)} min`);
  }
  assert.equal(isDawn({ sunDir: { x: -0.5 }, sunElevationDeg: 0 }), false, 'sunset is not dawn');
  assert.equal(isDawn({ sunDir: { x: 0.5 }, sunElevationDeg: 0 }), true);
  assert.equal(isDawn({ sunDir: { x: 0.5 }, sunElevationDeg: 10 }), false);
  assert.equal(isDawn(null), false);
});

// ---- the adapter

function fakeEngine() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.3, 30000);
  camera.position.set(0, 50, 0); camera.lookAt(0, 0, -10); camera.updateMatrixWorld();
  const player = { x: 0, z: 0, heading: 0, mode: 'walk' };
  return { scene, camera, player, playing: true, ctx: { THREE, world, heightAt: () => 0, waterAt: () => false },
    collision: { solidAt: () => false } };
}

test('createSeptemberChapter: the August adapter shape for three ticks, August door, marker cleans up', () => {
  for (const c of colleges) {
    const engine = fakeEngine();
    const state = { hall: 'nye', college: c.id, ticks: 0, doneDate: null };
    const ch = createSeptemberChapter(engine, state);
    const aug = createChapter(engine, state);
    assert.deepEqual(ch.door, aug.door);
    assert.deepEqual(ch.hall, aug.hall);
    assert.deepEqual(ch.college, aug.college);
    for (const k of ['door', 'target', 'measure', 'draw', 'dispose', 'lines', 'hall', 'college']) assert.ok(k in ch, k);
    assert.deepEqual([0, 1, 2].map((t) => ch.target(t).id), ['college', 'kc', 'park']);
    assert.equal(ch.target(0).label, august.colleges.find((x) => x.id === c.id).building);
    assert.equal(ch.target(1).label, 'Mathewson-IGT Knowledge Center');
    assert.equal(ch.target(2).label, 'Rancho San Rafael Regional Park');
    assert.deepEqual(ch.target(2).window, dawnWindow);
    for (let t = 0; t < 3; t++) {
      const g = ch.target(t);
      for (const k of ['x', 'z', 'label', 'building']) assert.ok(k in g, k);
      assert.deepEqual(Object.keys(ch.measure(t, 0, 0)).sort(), ['distance', 'inside', 'outside']);
    }
    assert.equal(ch.target(3), null);
    assert.equal(ch.target(-1), null);
    assert.equal(ch.measure(3, 0, 0).inside, false);
    assert.deepEqual(ch.lines, septemberChecklist(c.id));
    const before = engine.scene.children.length;
    ch.draw(2);
    assert.equal(engine.scene.children.length, before + 1);
    assert.equal(ch.stats().visible, true);
    ch.draw(3);
    assert.equal(ch.stats().visible, false);
    ch.dispose();
    assert.equal(engine.scene.children.length, before);
    aug.dispose();
  }
  assert.throws(() => createSeptemberChapter(fakeEngine(), { hall: 'canada', college: 'science' }));
});
