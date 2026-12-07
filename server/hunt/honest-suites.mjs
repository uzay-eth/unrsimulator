// The honest-play suites (fix/hunt-flags), as data: every trace is a list of accepted states [t ms, x, y, z] that the
// real client controller (src/player/controller.js) produced on every client collider, turned into what a server sees
// by a sampler. Used by flags.test.js (no honest trace may lose a find under the flag policy) and by
// tools/hunt-flags-suites.mjs (the counts in docs/hunt/FLAGS.md).
//  - standard (332): the 83 routes of the honest matrix (review7 N6-4 13, review8 HF8 8, Neon 8's 19, review6's 43
//    sweep), 4 samplers each (sampled(6) without drops and with drops at offsets 0, 2, 4; review6 routes: strided
//    5/0, 6/0, 6/3, 7/2).
//  - mixed (1,328): the same 83 routes, 16 traces each: a state every 100 ms, and with probability 0.15 a report gap of
//    100 ms to 6 s instead (seed 1200, the generator of server/hunt/round12-honest.mjs on PR #6).
//  - jitter (800): 8 routes x 20 trials x 5 arrival profiles (Neon's comparison of 2026-12-02, test_jitter_realistic):
//    a 100 ms send cadence, arrival times = send + delay, in order (TCP), seed 777 per profile.
// Routes on the stand (top) start with the support at the frame-0 floor (a resume); the others anchor at frame 0.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const R = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
import { readFileSync } from 'node:fs';
const { campus } = await import(R + '/server/ambient/sim/index.js');
const { stadiumSurface } = await import(R + '/server/hunt/stadium.js');
const { defaultGeometry } = await import(R + '/server/hunt/geometry.js');
const world = JSON.parse(readFileSync(R + '/public/data/world.json', 'utf8'));
const C = campus(); const S = stadiumSurface(world, C.heightAt); const geo = await defaultGeometry();
function worldOf(lx, lz) { const o = S.toLocal(0, 0), ex = S.toLocal(1, 0), ez = S.toLocal(0, 1); const a = ex[0] - o[0], b = ez[0] - o[0], c = ex[1] - o[1], d = ez[1] - o[1]; const det = a * d - b * c, rx = lx - o[0], rz = lz - o[1]; return [(d * rx - b * rz) / det, (-c * rx + a * rz) / det]; }
const { LANDMARKS } = await import(R + '/src/landmarks/index.js');
const { roofModel } = await import(R + '/src/world/buildings.js');
const { Collision } = await import(R + '/src/engine/collision.js');
const { Controller } = await import(R + '/src/player/controller.js');
const byId = new Map(world.buildings.map((b) => [b.id, b]));
const col = new Collision();
const ctx = { world, heightAt: C.heightAt, building: (id) => byId.get(id) || null, addCollider: (c) => col.add(c), palette: {}, materials: {}, findPlace: (q) => world.places.find((p) => p.name.toLowerCase().includes(String(q).toLowerCase())) || null, normalAt: () => ({ x: 0, y: 1, z: 0 }), quality: 'high', isMobile: false, config: {}, events: new EventTarget() };
const hidden = new Set(), keep = new Set();
for (const L of LANDMARKS) { const ids = new Set((L.replaces || []).filter((id) => byId.has(id))); if (L.find?.name) for (const b of world.buildings) if (b.name && b.name.toLowerCase() === L.find.name.toLowerCase()) ids.add(b.id); L.build(ctx); for (const id of ids) { hidden.add(id); if (L.keepCollider !== false) keep.add(id); } }
for (const b of world.buildings) { if (hidden.has(b.id) && !keep.has(b.id)) continue; const pitched = roofModel(b).regions != null; col.add({ type: 'poly', pts: b.fp, y0: b.base - 2, y1: pitched ? (b.eave + b.top) / 2 : b.eave, id: b.id }); }
const OLD_SAMPLER = false;

function drive(start, wps, { mode = 'walk', run = false, jumpEvery = 0, maxMs = 18000, local = false, onTop = false, pauseAt = null, pauseMs = 0, tol = 0.7 } = {}) {
  const c = new Controller(ctx, col);
  const [sx, sz] = local ? worldOf(...start) : start;
  c.place(sx, sz, 0);
  if (onTop) { c.x = sx; c.z = sz; c.y = Math.max(C.heightAt(sx, sz), col.topUnder(sx, sz, 1e9)); }
  if (mode !== 'walk') c.setMode(mode);
  let wi = 0, n = 0, paused = 0;
  const out = [[0, c.x, c.y, c.z]];
  for (let f = 0; f < Math.round(maxMs / (1000 / 60)) && wi < wps.length; f++) {
    if (pauseAt !== null && f === pauseAt && paused === 0) paused = Math.round(pauseMs / (1000 / 60));
    if (paused > 0) { paused--; c.update(1 / 60, { move: () => ({ x: 0, y: 0, analog: 0 }), running: () => false, consumeJump: () => paused === 0, consumeBike: () => false, consumeHorse: () => false }, 0); out.push([(f + 1) * (1000 / 60), c.x, c.y, c.z]); continue; }
    const [tx, tz] = local ? worldOf(...wps[wi]) : wps[wi];
    if (Math.hypot(tx - c.x, tz - c.z) < tol) { wi++; f--; continue; }
    c.update(1 / 60, { move: () => ({ x: 0, y: 1, analog: 1 }), running: () => run, consumeJump: () => jumpEvery > 0 && ++n % jumpEvery === 0, consumeBike: () => false, consumeHorse: () => false }, Math.atan2(-(tz - c.z), tx - c.x));
    out.push([(f + 1) * (1000 / 60), c.x, c.y, c.z]);
  }
  return out;
}
function sampled(fr, stride, drops, offset = 0) { const s = [fr[0]]; let i = stride + offset, k = 0; while (i < fr.length) { s.push(fr[i]); i += drops && (OLD_SAMPLER ? i % 42 === 0 : ++k % 7 === 0) ? stride * 3 : stride; } if (s.at(-1) !== fr.at(-1)) s.push(fr.at(-1)); return s; }
function strided(fr, st, off) { const s = [fr[0]]; for (let i = 1 + off; i < fr.length; i += st) s.push(fr[i]); return s; }

function routes() {
  const place = (q) => world.places.find((p) => p.name.toLowerCase().includes(q));
  const quad = place('the quad'), lawlor = place('lawlor'), kc = place('knowledge');
  const R4 = [[false, 0], [true, 0], [true, 2], [true, 4]].map(([d, o]) => (fr) => sampled(fr, 6, d, o));
  const RS = [[5, 0], [6, 0], [6, 3], [7, 2]].map(([st, o]) => (fr) => strided(fr, st, o));
  const out = []; // [suite, name, framesFn, onTop, samplers]
  // review7 N6-4 (13)
  for (const [n, s, w, o] of [
    ['walk across the Quad', [quad.x, quad.z], [[quad.x, quad.z + 60], [quad.x + 40, quad.z + 60]], {}],
    ['run + jumps across the Quad', [quad.x, quad.z], [[quad.x, quad.z + 90], [quad.x - 50, quad.z + 90]], { run: true, jumpEvery: 20 }],
    ['run + jumps + 850 ms pause', [quad.x, quad.z], [[quad.x + 80, quad.z + 40]], { run: true, jumpEvery: 25, pauseAt: 180, pauseMs: 850 }],
    ['bike sprint + jumps', [quad.x, quad.z], [[quad.x + 120, quad.z + 80], [quad.x + 120, quad.z - 80]], { mode: 'bike', run: true, jumpEvery: 35 }],
    ['horse gallop + jumps', [quad.x, quad.z], [[quad.x - 100, quad.z - 60], [quad.x - 100, quad.z + 60]], { mode: 'horse', run: true, jumpEvery: 30 }],
    ['MW aisle: walk up', [-6, 0], [[-44.5, 0]], { local: true }],
    ['MW aisle: run + jumps up', [-6, 0], [[-44.5, 0], [-44.5, -20]], { run: true, jumpEvery: 18, local: true }],
    ['MW aisle: bike + jumps up', [-6, 0], [[-44.5, 0], [-44.5, 20]], { mode: 'bike', run: true, jumpEvery: 25, local: true, maxMs: 15000 }],
    ['MW aisle: horse + jumps up', [-6, 0], [[-44.5, 0], [-44.5, 15]], { mode: 'horse', run: true, jumpEvery: 25, local: true, maxMs: 15000 }],
    ['ME aisle: run + jumps up', [6, 0], [[44.5, 0], [44.5, 20]], { run: true, jumpEvery: 18, local: true }],
    ['MW: climb, pause, jump top row', [-6, 0], [[-44.5, 0], [-44.5, 25]], { run: true, pauseAt: 420, pauseMs: 850, local: true, maxMs: 15000 }],
    ['Lawlor stairs (run + jumps)', [lawlor.x - 55, lawlor.z + 40], [[lawlor.x - 32, lawlor.z + 30], [lawlor.x - 15, lawlor.z + 35], [lawlor.x + 15, lawlor.z + 35]], { run: true, jumpEvery: 25 }],
    ['KC arcade (run + jumps)', [kc.x - 35, kc.z + 35], [[kc.x - 15, kc.z + 25], [kc.x, kc.z + 22], [kc.x + 20, kc.z + 25]], { run: true, jumpEvery: 25 }],
  ]) out.push(['N6-4', n, () => drive(s, w, o), false, R4]);
  // review8 HF8 (8)
  for (const [n, s, w, o] of [
    ['Quad: run + continuous hops', [quad.x, quad.z], [[quad.x, quad.z + 90], [quad.x - 50, quad.z + 90]], { run: true, jumpEvery: 1 }],
    ['Quad: walk + continuous hops', [quad.x, quad.z], [[quad.x + 60, quad.z]], { jumpEvery: 1 }],
    ['MW aisle: run + continuous hops up', [-6, 0], [[-44.5, 0], [-44.5, -20]], { run: true, jumpEvery: 1, local: true }],
    ['ME aisle: run + continuous hops up', [6, 0], [[44.5, 0], [44.5, 20]], { run: true, jumpEvery: 1, local: true }],
    ['MW: hop down the rows', [-45, 0], [[-3, 0]], { run: true, jumpEvery: 2, local: true, onTop: true, maxMs: 6000 }],
    ['MW: down the rows across, hopping', [-45, -20], [[-3, 10]], { run: true, jumpEvery: 7, local: true, onTop: true, maxMs: 8000 }],
    ['MW: bike down the rows', [-45, 0], [[-3, 0]], { mode: 'bike', run: true, jumpEvery: 2, local: true, onTop: true, maxMs: 6000 }],
    ['MW: top row and off its end', [-44.5, 20], [[-44.5, 90]], { run: true, local: true, onTop: true, maxMs: 9000 }],
  ]) out.push(['HF8', n, () => drive(s, w, o), !!o.onTop, R4]);
  // Neon 8's 19 routes
  for (const [n, s, w, o] of [
    ['Quad walk', [quad.x, quad.z], [[quad.x + 50, quad.z + 30]], {}],
    ['Quad run + 1f hops', [quad.x, quad.z], [[quad.x - 40, quad.z + 70]], { run: true, jumpEvery: 1 }],
    ['Quad run + 18f hops', [quad.x, quad.z], [[quad.x + 70, quad.z - 40]], { run: true, jumpEvery: 18 }],
    ['Quad run + 850 ms pause + jump', [quad.x, quad.z], [[quad.x + 60, quad.z + 60]], { run: true, pauseAt: 150, pauseMs: 850 }],
    ['Quad bike sprint + jumps', [quad.x, quad.z], [[quad.x - 120, quad.z - 50]], { mode: 'bike', run: true, jumpEvery: 20 }],
    ['Quad horse gallop + jumps', [quad.x, quad.z], [[quad.x + 100, quad.z + 90]], { mode: 'horse', run: true, jumpEvery: 20 }],
    ['MW walk up', [-6, 5], [[-44.5, 5]], { local: true }],
    ['MW run + 1f hops up', [-6, 5], [[-44.5, 5], [-44.5, 25]], { run: true, jumpEvery: 1, local: true }],
    ['MW 18f hops + pause + jump', [-6, -5], [[-44.5, -5], [-44.5, -25]], { run: true, jumpEvery: 18, local: true, pauseAt: 400, pauseMs: 850 }],
    ['MW bike + jumps', [-6, -5], [[-44.5, -5]], { mode: 'bike', run: true, jumpEvery: 20, local: true, maxMs: 15000 }],
    ['MW horse + jumps', [-6, 5], [[-44.5, 5]], { mode: 'horse', run: true, jumpEvery: 20, local: true, maxMs: 15000 }],
    ['MW hop down rows', [-45, 10], [[-3, 10]], { run: true, jumpEvery: 1, local: true, onTop: true, maxMs: 6000 }],
    ['MW bike down rows', [-45, -10], [[-3, -10]], { mode: 'bike', run: true, jumpEvery: 1, local: true, onTop: true, maxMs: 6000 }],
    ['ME run + 1f hops up', [6, -5], [[44.5, -5], [44.5, -25]], { run: true, jumpEvery: 1, local: true }],
    ['ME 18f hops + pause + jump', [6, 5], [[44.5, 5], [44.5, 25]], { run: true, jumpEvery: 18, local: true, pauseAt: 400, pauseMs: 850 }],
    ['Lawlor run + jumps', [lawlor.x - 55, lawlor.z + 40], [[lawlor.x - 32, lawlor.z + 30], [lawlor.x - 15, lawlor.z + 35], [lawlor.x + 15, lawlor.z + 35]], { run: true, jumpEvery: 18 }],
    ['Lawlor 1f hops', [lawlor.x - 55, lawlor.z + 40], [[lawlor.x - 32, lawlor.z + 30], [lawlor.x - 15, lawlor.z + 35], [lawlor.x + 15, lawlor.z + 35]], { run: true, jumpEvery: 1 }],
    ['KC run + jumps', [kc.x - 35, kc.z + 35], [[kc.x - 15, kc.z + 25], [kc.x, kc.z + 22], [kc.x + 20, kc.z + 25]], { run: true, jumpEvery: 18 }],
    ['KC 1f hops', [kc.x - 35, kc.z + 35], [[kc.x - 15, kc.z + 25], [kc.x, kc.z + 22], [kc.x + 20, kc.z + 25]], { run: true, jumpEvery: 1 }],
  ]) out.push(['Neon19', n, () => drive(s, w, o), !!o.onTop, R4]);
  // review6 sweep (43)
  const flx = -44.5, side = -1;
  const onTopC = (lx, lz) => { const c = new Controller(ctx, col); const [x, z] = worldOf(lx, lz); c.place(x, z, 0); c.x = x; c.z = z; c.y = Math.max(C.heightAt(x, z), col.topUnder(x, z, 1e9)); return c; };
  const frames = (c, pts, { run = false, jumpEvery = 0, maxMs = 20000, local = false } = {}) => { let wi = 0, n = 0; const o = [[0, c.x, c.y, c.z]]; const inp = { move: () => ({ x: 0, y: 1, analog: 1 }), running: () => run, consumeJump: () => jumpEvery > 0 && ++n % jumpEvery === 0, consumeBike: () => false, consumeHorse: () => false }; for (let f = 0; f <= Math.round(maxMs / (1000 / 60)) && wi < pts.length; f++) { const [tx, tz] = local ? worldOf(...pts[wi]) : pts[wi]; if (Math.hypot(tx - c.x, tz - c.z) < 0.5) { wi++; f--; continue; } c.update(1 / 60, inp, Math.atan2(-(tz - c.z), tx - c.x)); o.push([(f + 1) * (1000 / 60), c.x, c.y, c.z]); } return o; };
  for (const mode of ['walk', 'bike', 'horse']) for (const je of [2, 7, 0]) {
    out.push(['R6', `hop down the rows (${mode}, jump ${je})`, () => { const c = onTopC(flx + side * 2.5, 0); if (mode !== 'walk') c.setMode(mode); return frames(c, [[side * 3, 0]], { run: true, jumpEvery: je, maxMs: 6000, local: true }); }, true, RS]);
    out.push(['R6', `down the rows across (${mode}, jump ${je})`, () => { const c = onTopC(flx + side * 2.5, -20); if (mode !== 'walk') c.setMode(mode); return frames(c, [[side * 3, 10]], { run: true, jumpEvery: je, maxMs: 8000, local: true }); }, true, RS]);
    out.push(['R6', `up the aisle (${mode}, jump ${je})`, () => { const c = new Controller(ctx, col); const [x, z] = worldOf(side * 6, 0); c.place(x, z, 0); if (mode !== 'walk') c.setMode(mode); return frames(c, [[flx, 0]], { run: true, jumpEvery: je, maxMs: 12000, local: true }); }, false, RS]);
  }
  for (let k = 0; k < 8; k++) for (const mode of ['walk', 'bike']) { const a = (k * Math.PI) / 4; out.push(['R6', `from the Quad ${k} (${mode})`, () => { const c = new Controller(ctx, col); c.place(quad.x, quad.z, 0); if (mode !== 'walk') c.setMode(mode); return frames(c, [[quad.x + Math.cos(a) * 120, quad.z + Math.sin(a) * 120]], { run: true, jumpEvery: 2, maxMs: 15000 }); }, false, RS]); }
  return out;
}


const JITTER_PROFILES = [
  ['wifi 0..60 ms', (rnd) => rnd() * 60],
  ['wifi 0..100 ms', (rnd) => rnd() * 100],
  ['2% retransmit 150 ms', (rnd) => (rnd() < 0.02 ? 150 : rnd() * 15)],
  ['5% retransmit 120..220 ms', (rnd) => (rnd() < 0.05 ? 120 + rnd() * 100 : rnd() * 20)],
  ['10% retransmit 100..250 ms', (rnd) => (rnd() < 0.1 ? 100 + rnd() * 150 : rnd() * 30)],
];
function jitterRoutes() {
  const place = (q) => world.places.find((p) => p.name.toLowerCase().includes(q));
  const quad = place('the quad'), lawlor = place('lawlor'), kc = place('knowledge');
  const L = [[lawlor.x - 32, lawlor.z + 30], [lawlor.x - 15, lawlor.z + 35], [lawlor.x + 15, lawlor.z + 35]];
  const K = [[kc.x - 15, kc.z + 25], [kc.x, kc.z + 22], [kc.x + 20, kc.z + 25]];
  return [
    ['Quad run + 20f jumps', () => drive([quad.x, quad.z], [[quad.x, quad.z + 90], [quad.x - 50, quad.z + 90]], { run: true, jumpEvery: 20 })],
    ['Quad run + 35f jumps', () => drive([quad.x, quad.z], [[quad.x, quad.z + 90], [quad.x - 50, quad.z + 90]], { run: true, jumpEvery: 35 })],
    ['Quad run + 1f hops', () => drive([quad.x, quad.z], [[quad.x - 40, quad.z + 70]], { run: true, jumpEvery: 1 })],
    ['Quad horse + 25f jumps', () => drive([quad.x, quad.z], [[quad.x - 100, quad.z - 60]], { mode: 'horse', run: true, jumpEvery: 25 })],
    ['Quad bike + 25f jumps', () => drive([quad.x, quad.z], [[quad.x + 120, quad.z + 80]], { mode: 'bike', run: true, jumpEvery: 25 })],
    ['MW aisle run + 18f jumps', () => drive([-6, 0], [[-44.5, 0], [-44.5, -20]], { run: true, jumpEvery: 18, local: true })],
    ['Lawlor stairs run + 25f jumps', () => drive([lawlor.x - 55, lawlor.z + 40], L, { run: true, jumpEvery: 25 })],
    ['KC arcade run + 25f jumps', () => drive([kc.x - 35, kc.z + 35], K, { run: true, jumpEvery: 25 })],
  ];
}

export { geo, world };
/** -> [{set, suite, name, trial, top, states: [[t, x, y, z], ...]}] for the sets asked ('standard', 'mixed', 'jitter') */
export function honestTraces(sets = ['standard', 'mixed', 'jitter']) {
  const want = new Set(sets), out = [];
  if (want.has('standard') || want.has('mixed')) {
    let seed = 1200;
    const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    for (const [suite, name, mk, top, samplers] of routes()) {
      const fr = mk();
      if (want.has('standard')) samplers.forEach((s, i) => out.push({ set: 'standard', suite, name, trial: i, top, states: s(fr) }));
      for (let trial = 0; trial < 16; trial++) {
        const arr = [fr[0]];
        let i = 0;
        while (i < fr.length - 1) { i = Math.min(fr.length - 1, i + (rand() < 0.15 ? 6 + Math.floor(rand() * 355) : 6)); arr.push(fr[i]); }
        if (want.has('mixed')) out.push({ set: 'mixed', suite, name, trial, top, states: arr });
      }
    }
  }
  if (want.has('jitter')) {
    const frs = jitterRoutes().map(([name, mk]) => [name, mk()]);
    for (const [pname, delay] of JITTER_PROFILES) {
      let seed = 777;
      const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
      for (const [name, fr] of frs) for (let trial = 0; trial < 20; trial++) {
        const arr = [fr[0]];
        let last = 0;
        for (let i = 6; i < fr.length; i += 6) { const r = Math.max(last + 1, fr[i][0] + delay(rnd)); last = r; arr.push([r, fr[i][1], fr[i][2], fr[i][3]]); }
        out.push({ set: 'jitter', suite: pname, name, trial, top: false, states: arr });
      }
    }
  }
  return out;
}
/** the guard's start for a trace, as server/hunt/round12-honest.mjs had it */
export function startGuard(g, tr) {
  const [, x, y, z] = tr.states[0];
  if (tr.top) g.anchor(0, null, { sup: { t: 0, y, floor: geo.floorAt(x, z, y) }, prev: { t: 0, x, y, z, above: 0, supported: true } });
  else g.anchor(tr.states[0][0], { x, y, z });
}
