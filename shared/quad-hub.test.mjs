// The plan of the Quad market against the real map file: the frame, the clearances, the limits of the lawn.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeFootprint } from '../src/landmarks/lib.js';
import {
  HUB_CENTRE_RESERVED_R, HUB_FREE_SPOTS, HUB_MARKET, HUB_MOVED_IDS, HUB_NORTH_EDGE, HUB_PEOPLE, HUB_PROPS, HUB_STALLS, HUB_STRINGS,
  HUB_TREE, QUAD_AREA_ID, distToStall, hubMarketPlace, hubSpots, isHubLocalId, quadFrame, quadOutline, quadPeople, quadStalls,
  quadStrings, stallCorners,
} from './quad-hub.js';

const world = JSON.parse(readFileSync(new URL('../public/data/world.json', import.meta.url), 'utf8'));
const ring = quadOutline(world);
const frame = quadFrame(ring);

const GIVERS = ['morrill-tour-guide', 'mackay-geology-student', 'lake-groundskeeper', 'psac-peer-tutor', 'kc-librarian', 'jcsu-barista',
  'wiegand-fitness-instructor', 'lawlor-ticket-taker', 'planetarium-volunteer', 'stadium-coach'];
const ADVISOR = 'psac-academic-advisor';
const LOCAL = ['hub-market', 'hub-reader', 'hub-outfits', 'hub-brooms', 'hub-prof-eng', 'hub-prof-sci', 'hub-prof-biz', 'hub-prof-arts', 'hub-prof-life'];

function inside(poly, x, z) {
  let on = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) on = !on;
  }
  return on;
}
const archPosts = (p) => { const a = (p.faceDeg * Math.PI) / 180; return [-1, 1].map((s) => [p.lx + s * p.posts * Math.cos(a), p.lz + s * p.posts * Math.sin(a)]); };

test('the map has the lawn, and the frame starts at the place called The Quad', () => {
  assert.ok(ring && ring.length >= 3, `the map has no outline for ${QUAD_AREA_ID}`);
  assert.ok(frame);
  const place = world.places.find((p) => p.name === 'The Quad');
  const [x, z] = frame.toWorld(0, 0);
  assert.ok(Math.hypot(x - place.x, z - place.z) <= 0.1, `origin (${x.toFixed(2)}, ${z.toFixed(2)}) is not the place (${place.x}, ${place.z})`);
});

test('the pure frame agrees with the one the client builds scenery with', () => {
  const client = analyzeFootprint(ring, [0.21, 0.98]);
  for (const [lx, lz] of [[0, 0], [0, 38], [-12.6, 38], [7.3, 51.2], [-20, -70]]) {
    const a = frame.toWorld(lx, lz), b = client.toWorld(lx, lz);
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) <= 0.01, `(${lx}, ${lz}) differs`);
    const back = frame.toLocal(a[0], a[1]);
    assert.ok(Math.hypot(back[0] - lx, back[1] - lz) <= 1e-6);
  }
  assert.ok(Math.abs(frame.rotY - client.rotY) <= 1e-9, 'the turn of the frame differs');
  assert.ok(Math.abs(frame.w - client.w) <= 0.01 && Math.abs(frame.d - client.d) <= 0.01);
});

test('who stands on the square: nine campus characters, the advisor and nine new characters', () => {
  const ids = Object.keys(HUB_PEOPLE);
  assert.equal(ids.length, 19);
  assert.deepEqual([...HUB_MOVED_IDS].sort(), [...GIVERS.filter((id) => id !== 'morrill-tour-guide'), ADVISOR].sort());
  assert.deepEqual(ids.filter(isHubLocalId).sort(), [...LOCAL].sort());
  assert.ok(!('morrill-tour-guide' in HUB_PEOPLE), 'the tour guide stays at Morrill Hall');
  for (const id of LOCAL) assert.equal(isHubLocalId(id), true, id);
  for (const id of [...GIVERS, ADVISOR, '', 'hub-', 'hub', null, undefined, 7, 'xhub-market']) assert.equal(isHubLocalId(id), false, String(id));
  // every stall's people are in the plan, and everyone with a stall is listed by it
  for (const s of HUB_STALLS) for (const id of s.people) assert.equal(HUB_PEOPLE[id]?.stall, s.id, id);
  assert.equal(HUB_STALLS.reduce((n, s) => n + s.people.length, 0), ids.filter((id) => HUB_PEOPLE[id].stall).length);
});

test('nobody stands in a stall that is not theirs, on another person, on a prop, or in the tree', () => {
  const people = Object.entries(HUB_PEOPLE);
  for (const [id, p] of people) {
    for (const s of HUB_STALLS) {
      if (s.id === p.stall) { assert.ok(distToStall(s, p.lx, p.lz) === 0, `${id} is not at its stall ${s.id}`); continue; }
      const d = distToStall(s, p.lx, p.lz);
      assert.ok(d >= 1.0, `${id} is ${d.toFixed(2)} m from the stall ${s.id}`);
    }
    for (const [other, q] of people) {
      if (other === id) continue;
      const d = Math.hypot(p.lx - q.lx, p.lz - q.lz);
      assert.ok(d >= 1.2, `${id} is ${d.toFixed(2)} m from ${other}`);
    }
    for (const q of HUB_PROPS) {
      const pts = q.kind === 'arch' ? archPosts(q) : [[q.lx, q.lz]];
      for (const [x, z] of pts) { const d = Math.hypot(p.lx - x, p.lz - z); assert.ok(d >= 1.2, `${id} is ${d.toFixed(2)} m from a ${q.kind}`); }
    }
    assert.ok(Math.hypot(p.lx - HUB_TREE.lx, p.lz - HUB_TREE.lz) >= 4, `${id} stands in the tree`);
  }
});

test('stalls do not touch each other, and no prop stands inside a stall', () => {
  for (const s of HUB_STALLS) {
    for (const t of HUB_STALLS) {
      if (t === s) continue;
      for (const [x, z] of stallCorners(s)) assert.ok(distToStall(t, x, z) >= 0.6, `${s.id} is too close to ${t.id}`);
    }
    for (const q of HUB_PROPS) {
      const pts = q.kind === 'arch' ? archPosts(q) : [[q.lx, q.lz]];
      for (const [x, z] of pts) { const d = distToStall(s, x, z); assert.ok(d >= 0.5, `a ${q.kind} is ${d.toFixed(2)} m from the stall ${s.id}`); }
    }
  }
});

test('everything is on the lawn and south of the snowball arena', () => {
  const check = (what, lx, lz) => {
    const [x, z] = frame.toWorld(lx, lz);
    assert.ok(inside(ring, x, z), `${what} (${lx.toFixed(2)}, ${lz.toFixed(2)}) is off the lawn`);
    assert.ok(lz >= HUB_NORTH_EDGE, `${what} (${lx.toFixed(2)}, ${lz.toFixed(2)}) is north of ${HUB_NORTH_EDGE}`);
  };
  for (const [id, p] of Object.entries(HUB_PEOPLE)) check(id, p.lx, p.lz);
  for (const s of HUB_STALLS) for (const [x, z] of stallCorners(s, 0.35)) check(`the stall ${s.id} with its roof edge`, x, z);
  for (const q of HUB_PROPS) for (const [x, z] of (q.kind === 'arch' ? archPosts(q) : [[q.lx, q.lz]])) check(`a ${q.kind}`, x, z);
  for (const st of HUB_STRINGS) for (const [x, z] of [st.from, st.to]) check('a string of bulbs', x, z);
});

test('the decorative snow stays out of the ring, and the ways in are open', () => {
  for (const q of HUB_PROPS.filter((p) => p.kind === 'snowpile')) {
    assert.ok(Math.hypot(q.lx - HUB_TREE.lx, q.lz - HUB_TREE.lz) >= 15, 'a snow pile is inside the ring');
  }
  // the lane from each arch to the tree circle: nothing within 1.2 m of its centre line
  const lanes = [[24.8, 31], [45, 51.2]];
  const things = [...Object.entries(HUB_PEOPLE).filter(([id]) => id !== 'stadium-coach').map(([id, p]) => [id, p.lx, p.lz]),
    ...HUB_PROPS.filter((p) => p.kind !== 'arch').map((p) => [p.kind, p.lx, p.lz])];
  for (const [what, lx, lz] of things) for (const [a, b] of lanes) assert.ok(!(lz >= a && lz <= b && Math.abs(lx) < 1.2), `${what} blocks a way in`);
  for (const s of HUB_STALLS) for (const [x, z] of stallCorners(s)) for (const [a, b] of lanes) assert.ok(!(z >= a && z <= b && Math.abs(x) < 2.4), `${s.id} blocks a way in`);
});

test('people at a stall face the tree; the circle faces away from it', () => {
  const spots = hubSpots(ring), [tx, tz] = frame.toWorld(HUB_TREE.lx, HUB_TREE.lz);
  assert.equal(spots.size, 19);
  for (const [id, p] of Object.entries(HUB_PEOPLE)) {
    const s = spots.get(id), [x, z] = frame.toWorld(p.lx, p.lz);
    assert.ok(Math.hypot(s.x - x, s.z - z) < 1e-9);
    const fx = Math.cos(s.heading), fz = -Math.sin(s.heading), d = Math.hypot(tx - x, tz - z);
    const toward = (fx * (tx - x) + fz * (tz - z)) / d;
    if (p.stall) assert.ok(toward > 0.9, `${id} does not face the tree (${toward.toFixed(2)})`);
    else if (id !== 'mackay-geology-student') assert.ok(toward < -0.9, `${id} does not face out (${toward.toFixed(2)})`);
  }
  // the greeter by the board faces the arrival point
  const dv = spots.get('mackay-geology-student'), [ax, az] = frame.toWorld(0, 0);
  const north = (Math.cos(dv.heading) * (ax - dv.x) - Math.sin(dv.heading) * (az - dv.z)) / Math.hypot(ax - dv.x, az - dv.z);
  assert.ok(north > 0.9, `the greeter faces ${north.toFixed(2)} of north`);
});

test('the Market place is one entry, at the Market stall', () => {
  const m = hubMarketPlace(ring), market = HUB_STALLS.find((s) => s.id === 'market');
  assert.equal(m.radius, 14);
  assert.ok(distToStall(market, HUB_MARKET.lx, HUB_MARKET.lz) <= 3);
  const board = HUB_PROPS.find((p) => p.kind === 'board');
  assert.ok(Math.hypot(board.lx - HUB_MARKET.lx, board.lz - HUB_MARKET.lz) <= 3);
  const [x, z] = frame.toWorld(HUB_MARKET.lx, HUB_MARKET.lz);
  assert.ok(Math.hypot(m.x - x, m.z - z) < 1e-9);
});

test('no outline, no square', () => {
  for (const bad of [null, undefined, [], [[0, 0], [1, 1]], [[0, 0], [1, 0], [2, 0]], [[0, 0], [NaN, 1], [2, 2]], 'ring', [[0, 0], [0, 0], [0, 0]]]) {
    assert.equal(quadFrame(bad), null);
    assert.equal(hubSpots(bad).size, 0);
    assert.equal(hubMarketPlace(bad), null);
  }
  assert.equal(quadOutline({}), null);
  assert.equal(quadOutline({ areas: [{ id: QUAD_AREA_ID, ring: [[0, 0]] }] }), null);
});

test('the defaults are the square as it was: quadStalls/quadPeople/quadStrings/hubSpots without errands', () => {
  assert.equal(quadStalls(), HUB_STALLS);
  assert.equal(quadStalls({}), HUB_STALLS);
  assert.equal(quadStalls({ profErrands: false }), HUB_STALLS);
  assert.equal(quadPeople(), HUB_PEOPLE);
  assert.equal(quadPeople({ profErrands: false }), HUB_PEOPLE);
  assert.equal(quadStrings(), HUB_STRINGS);
  assert.equal(quadStrings({ profErrands: false }), HUB_STRINGS);
  assert.equal(HUB_STALLS.length, 8);
  assert.equal(HUB_STRINGS.length, 14);
  const a = hubSpots(ring), b = hubSpots(ring, { profErrands: false });
  assert.equal(a.size, 19);
  assert.deepEqual([...a.entries()], [...b.entries()]);
});

test('with errands the two FACULTY stalls, their five professors and their strings leave the square', () => {
  const stalls = quadStalls({ profErrands: true });
  assert.equal(stalls.length, 6);
  assert.ok(stalls.every((s) => s.kind !== 'faculty'));
  const people = quadPeople({ profErrands: true });
  for (const id of ['hub-prof-eng', 'hub-prof-sci', 'hub-prof-biz', 'hub-prof-arts', 'hub-prof-life']) assert.ok(!(id in people), id);
  assert.equal(Object.keys(people).length, 14);
  const spots = hubSpots(ring, { profErrands: true });
  assert.equal(spots.size, 14);
  assert.ok(!spots.has('hub-prof-eng'));
  const strings = quadStrings({ profErrands: true });
  assert.ok(strings.length < HUB_STRINGS.length);
  const freeRidges = HUB_FREE_SPOTS.map((s) => [HUB_TREE.lx + 11.5 * Math.sin((s.deg * Math.PI) / 180), HUB_TREE.lz + 11.5 * Math.cos((s.deg * Math.PI) / 180)]);
  for (const st of strings) for (const [x, z] of [st.from, st.to]) for (const [fx, fz] of freeRidges) {
    assert.ok(Math.hypot(x - fx, z - fz) > 0.5, 'a string still hangs from a removed FACULTY stall');
  }
});

test('HUB_FREE_SPOTS are the two FACULTY ring spots, frozen', () => {
  assert.equal(HUB_FREE_SPOTS.length, 2);
  assert.ok(Object.isFrozen(HUB_FREE_SPOTS));
  assert.deepEqual(HUB_FREE_SPOTS.map((s) => s.id), ['faculty-west', 'faculty-south']);
  const [w, s] = HUB_FREE_SPOTS;
  assert.deepEqual({ deg: w.deg, lx: w.lx, lz: w.lz, faceDeg: w.faceDeg }, { deg: 249, lx: -11.76, lz: 33.48, faceDeg: 291 });
  assert.deepEqual({ deg: s.deg, lx: s.lx, lz: s.lz, faceDeg: s.faceDeg }, { deg: 291, lx: -11.76, lz: 42.52, faceDeg: 249 });
  for (const f of HUB_FREE_SPOTS) assert.ok(Object.isFrozen(f));
});

test('the open middle around the tree is reserved, and nothing of the square stands in it but the circle', () => {
  assert.equal(HUB_CENTRE_RESERVED_R, 10.5);
  assert.ok(HUB_CENTRE_RESERVED_R < 12.6, 'the reserve must end inside the stall ring');
  for (const s of HUB_STALLS) for (const [x, z] of stallCorners(s)) {
    assert.ok(Math.hypot(x - HUB_TREE.lx, z - HUB_TREE.lz) >= HUB_CENTRE_RESERVED_R - 1.0, `${s.id} reaches into the open middle`);
  }
});
