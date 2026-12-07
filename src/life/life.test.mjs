// Wildlife logic tests (node --test). The simulations are pure, so they run here against the real lake outline,
// the real lidar trees and the real building footprints from public/data, on flat ground.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import * as THREE from 'three';
import { buildWaterField, pointInRing } from './field.js';
import { createFowl, groupWish, FOWL_LEVELS } from './fowl.js';
import { createSquirrels, SQUIRREL_LEVELS, treeShape } from './squirrels.js';
import { createBirds, BIRD_LEVELS } from './birds.js';
import { weatherOf, pinnedClock } from './cond.js';
import { takeOverOlderWildlife, OLDER_WILDLIFE } from './npclayers.js';
import * as config from '../config.js';
import { lifeOn } from './switch.js';
import { buildFowl, buildSquirrel, buildBird, buildWake, lifeColors } from './geo.js';
import { PALETTE } from '../atmosphere/palette.js';
import { strSeed } from './rng.js';

const world = JSON.parse(readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));
const lake = world.areas.find((a) => a.id === 'r3750573');
const quad = world.areas.find((a) => a.id === 'w354410223');
const field = buildWaterField(lake.ring, lake.holes || [], 10, 1);
const WATER_Y = 15;
const heightAt = () => WATER_Y + 0.3;
const tb = readFileSync(new URL('../../public/data/trees.bin', import.meta.url));
const nT = Math.floor(tb.byteLength / 8);
const trees = { X: new Float32Array(nT), Z: new Float32Array(nT), Hh: new Float32Array(nT), R: new Float32Array(nT), T: new Uint8Array(nT) };
for (let i = 0; i < nT; i++) { const o = i * 8; trees.X[i] = tb.readInt16LE(o) / 10; trees.Z[i] = tb.readInt16LE(o + 2) / 10; trees.Hh[i] = tb.readUInt8(o + 4) * 0.25; trees.R[i] = tb.readUInt8(o + 5) * 0.1; trees.T[i] = tb.readUInt8(o + 6); }

const T0 = 1796200000; // a fixed "Reno clock" second
const fowlEnv = (finds = null) => ({ field, waterY: WATER_Y, heightAt, solid: () => false, fountains: [{ x: field.deep.x, z: field.deep.z, r: 4.4 }], finds: finds ? () => finds : null });
const run = (sim, from, seconds, threats = [], cond = { night: 0 }, each = null, dt = 0.1) => {
  let t = from;
  for (let i = 0; i < Math.round(seconds / dt); i++) { t += dt; sim.update(dt, t, typeof threats === 'function' ? threats(t) : threats, cond); if (each) each(t); }
  return t;
};

test('water field: inside the lake is positive, the island and the bank are negative', () => {
  assert.ok(field.dist(field.deep.x, field.deep.z) > 8);
  const island = lake.holes[0];
  const ix = island.reduce((s, p) => s + p[0], 0) / island.length, iz = island.reduce((s, p) => s + p[1], 0) / island.length;
  assert.ok(field.dist(ix, iz) < 0, 'island is land');
  assert.ok(field.dist(field.bb[0] - 5, field.bb[1] - 5) < 0);
  for (let i = 0; i < 400; i++) { // the field agrees with the outline itself
    const x = field.bb[0] + ((field.bb[2] - field.bb[0]) * ((i * 37) % 400)) / 400, z = field.bb[1] + ((field.bb[3] - field.bb[1]) * ((i * 91) % 400)) / 400;
    const wet = pointInRing(lake.ring, x, z) && !lake.holes.some((h) => pointInRing(h, x, z));
    const d = field.dist(x, z);
    if (Math.abs(d) > 1.5) assert.equal(d > 0, wet, `(${x.toFixed(1)}, ${z.toFixed(1)}) d=${d.toFixed(2)}`);
  }
});

test('waterfowl: every group has a tour on the water and a spot on the bank', () => {
  const f = createFowl(fowlEnv(), { quality: 'high' });
  assert.equal(f.groups.length, FOWL_LEVELS.high.duckGroups + FOWL_LEVELS.high.gooseGroups);
  for (const G of f.groups) {
    assert.ok(G.shore, 'bank spot');
    assert.ok(field.dist(G.shore.x, G.shore.z) < -3 && field.dist(G.shore.x, G.shore.z) > -6.5);
    for (const p of G.way) assert.ok(field.dist(p.x, p.z) >= 3.9, 'waypoint in open water');
    assert.ok(G.T > 200 && G.T < 1500, `cycle ${G.T}`);
  }
});

test('waterfowl stay inside the lake outline or on its bank for 25 minutes, never in the fountain', () => {
  const f = createFowl(fowlEnv(), { quality: 'high' });
  let worst = 1e9, n = 0, ashore = 0;
  run(f, T0, 1500, [], { night: 0 }, () => {
    for (const m of f.active) {
      assert.ok(Number.isFinite(m.x + m.y + m.z + m.heading), 'finite');
      const d = field.dist(m.x, m.z);
      worst = Math.min(worst, d); n++;
      if (d < -1) ashore++;
      if (m.swim) assert.ok(d > -0.5, `swimming on land d=${d}`);
      if (d > 0) assert.ok(Math.hypot(m.x - field.deep.x, m.z - field.deep.z) > 4.4 - 0.4, 'in the fountain');
    }
  });
  assert.ok(worst > -8.2, `left the bank: ${worst}`);
  assert.ok(ashore > n * 0.02, 'some time is spent ashore');
  assert.ok(ashore < n * 0.8, 'most time is not ashore');
});

function ashoreTime(G, from) { // a clock second at which this group is grazing, settled, with over a minute still to go
  for (let t = from; t < from + 5000; t += 5) if (groupWish(G, t).mode === 'ashore' && groupWish(G, t - 30).mode === 'ashore' && groupWish(G, t + 40).mode === 'ashore') return t;
  return null;
}

test('a player running at grazing ducks scatters the whole group into the water; a slow walker does not', () => {
  const f = createFowl(fowlEnv(), { quality: 'high' });
  const G = f.groups[0], t1 = ashoreTime(G, T0);
  assert.ok(t1, 'group 0 goes ashore at some point');
  run(f, t1 - 140, 140);
  const on = G.members.slice(0, G.active);
  assert.ok(on.every((m) => field.dist(m.x, m.z) < 0), 'all grazing on the bank');
  // a walker strolling past 7 m away
  const g = { x: 0, z: 0 }; field.grad(G.shore.x, G.shore.z, g);
  const wx = G.shore.x - g.x * 7, wz = G.shore.z - g.z * 7;
  run(f, t1, 6, [{ x: wx, z: wz, vx: g.z * 1.2, vz: -g.x * 1.2, speed: 1.2, ride: false }]);
  assert.ok(on.every((m) => m.panic <= 0 && field.dist(m.x, m.z) < 0), 'nobody bolts for a walker');
  // the game's ordinary walk is 3.6 m/s: someone walking straight at them from 13 m to 6 m is still only a walker
  const stride = (t) => { const k = Math.min(7, (t - (t1 + 6)) * 3.6); return [{ x: G.shore.x - g.x * (13 - k), z: G.shore.z - g.z * (13 - k), vx: g.x * 3.6, vz: g.z * 3.6, speed: 3.6, ride: false }]; };
  run(f, t1 + 6, 2.2, stride);
  assert.ok(on.every((m) => m.panic <= 0 && m.flap < 0.05 && field.dist(m.x, m.z) < 0), 'nobody bolts for someone walking at 3.6 m/s');
  run(f, t1 + 8.2, 12, []); // and they settle again
  // a runner coming straight in from the lawn
  const t2 = t1 + 20.2;
  let rx = G.shore.x - g.x * 12, rz = G.shore.z - g.z * 12;
  const runner = (t) => { const k = Math.min(1, (t - t2) / 1.6); return [{ x: rx + g.x * 9 * k, z: rz + g.z * 9 * k, vx: g.x * 5.6, vz: g.z * 5.6, speed: 5.6, ride: false }]; };
  let flapped = 0;
  run(f, t2, 7, runner, { night: 0 }, () => { for (const m of on) if (m.flap > 0.5) flapped++; });
  assert.ok(flapped > 0, 'wings beat');
  for (const m of on) assert.ok(field.dist(m.x, m.z) > 0, `still on the bank: d=${field.dist(m.x, m.z).toFixed(2)}`);
  // the runner stays: they keep to the water; the runner leaves: they come back to graze
  run(f, t2 + 7, 10, runner(t2 + 30));
  assert.ok(on.every((m) => field.dist(m.x, m.z) > 0), 'they stay out while someone stands there');
});

test('two clients on the same clock see the same undisturbed lake (one joined 37 s later)', () => {
  const a = createFowl(fowlEnv(), { quality: 'high' }), b = createFowl(fowlEnv(), { quality: 'high' });
  run(a, T0, 240);
  run(b, T0 + 37, 203);
  let worst = 0;
  a.active.forEach((m, i) => { worst = Math.max(worst, Math.hypot(m.x - b.active[i].x, m.z - b.active[i].z)); });
  assert.ok(worst < 1.5, `worst gap ${worst.toFixed(2)} m`);
  if (process.env.LIFE_VERBOSE) console.log(`two clients, 37 s apart: worst gap ${worst.toFixed(2)} m over ${a.active.length} birds`);
  // and a phone on low quality sees a subset of the same birds in the same places
  const c = createFowl(fowlEnv(), { quality: 'low' });
  run(c, T0, 240);
  assert.ok(c.active.length < a.active.length);
  for (const m of c.active) {
    const twin = a.groups.find((G) => G.kind === m.group.kind && G.index === m.group.index).members[m.rank];
    assert.ok(Math.hypot(twin.x - m.x, twin.z - m.z) < 2.5, 'low-quality bird is where the high-quality client sees it');
  }
});

test('at night the waterfowl sleep on the bank, and never on a hunt pickup circle', () => {
  const probe = createFowl(fowlEnv(), { quality: 'high' });
  const finds = probe.groups.map((G) => ({ x: G.shore.x, z: G.shore.z })); // a pickup right on every sleeping spot
  const f = createFowl(fowlEnv(finds), { quality: 'high' });
  run(f, T0, 400, [], { night: 1 });
  for (const m of f.active) {
    assert.ok(field.dist(m.x, m.z) < 0, 'on the bank');
    assert.ok(m.sleep > 0.9, `asleep (${m.sleep.toFixed(2)})`);
    for (const p of finds) assert.ok(Math.hypot(m.x - p.x, m.z - p.z) >= 2.5, 'off the pickup circle');
  }
  // a pickup further up the bank, where the straight push out of the circle would leave the bank altogether
  const gr = { x: 0, z: 0 };
  const inland = probe.groups.map((G) => { field.grad(G.shore.x, G.shore.z, gr); return { x: G.shore.x - gr.x * 1.2, z: G.shore.z - gr.z * 1.2 }; });
  const h = createFowl(fowlEnv(inland), { quality: 'high' });
  run(h, T0, 400, [], { night: 1 });
  for (const m of h.active) {
    assert.ok(field.dist(m.x, m.z) > -8, 'on the bank');
    if (m.speed < 0.05) for (const p of inland) assert.ok(Math.hypot(m.x - p.x, m.z - p.z) >= 2.5, `resting ${Math.hypot(m.x - p.x, m.z - p.z).toFixed(2)} m from a pickup up the bank`);
  }
  // by day, grazing: still never inside a circle
  const g = createFowl(fowlEnv(finds), { quality: 'high' });
  run(g, T0, 1200, [], { night: 0 }, () => {
    for (const m of g.active) if (!m.swim && m.speed < 0.05) for (const p of finds) assert.ok(Math.hypot(m.x - p.x, m.z - p.z) >= 2.5, 'standing on a pickup circle');
  });
});

test('quality levels: fewer birds on phones', () => {
  const n = (q) => createFowl(fowlEnv(), { quality: q }).active.length;
  assert.equal(n('high'), 5 * 7 + 2 * 6);
  assert.ok(n('medium') < n('high') && n('low') < n('medium'));
  assert.equal(n('low'), 3 * 4 + 4);
});

const sqEnv = (finds = null) => ({ trees, heightAt, solid: () => false, waterAt: (x, z) => field.dist(x, z) > 0, quad: quad.ring, campus: world.meta.campus, finds: finds ? () => finds : null });
const QUAD = { x: 139.9, z: 507.3 };

test('squirrels: forage under real trees, freeze, dash to a trunk, climb the far side, come back down', () => {
  const s = createSquirrels(sqEnv(), { quality: 'high' });
  const step = (from, seconds, threats) => { let t = from; for (let i = 0; i < seconds * 20; i++) { t += 0.05; s.update(0.05, t, QUAD, typeof threats === 'function' ? threats(t) : threats, {}); } return t; };
  let t = step(T0, 40, []);
  assert.ok(s.active.length > 3 && s.active.length <= SQUIRREL_LEVELS.high, `${s.active.length} squirrels at the Quad`);
  for (const q of s.active) { assert.equal(q.state, 'ground'); assert.ok(Math.abs(q.y - heightAt()) < 1e-6); assert.ok(Math.hypot(q.x - trees.X[q.home], q.z - trees.Z[q.home]) < 12, 'near its tree'); }
  const q = s.active[0];
  // someone standing 7.5 m away: it sits up and watches, it does not run
  const stand = [{ x: q.x + 7.5, z: q.z, vx: 0, vz: 0, speed: 0 }];
  t = step(t, 1.5, stand);
  assert.equal(q.state, 'ground'); assert.ok(q.pose > 0.8, 'sitting up'); assert.ok(q.speed < 0.05, 'frozen');
  // the game's ordinary walk (3.6 m/s) from 9 m to 6 m: still watched, not fled from
  { const xs = q.x, zs = q.z, ts = t;
    for (let i = 0; i < 16; i++) { t += 0.05; s.update(0.05, t, QUAD, [{ x: xs + 9 - (t - ts) * 3.6, z: zs, vx: -3.6, vz: 0, speed: 3.6 }], {}); }
    assert.equal(q.state, 'ground', 'a walker at 3.6 m/s does not make it bolt from 6 m'); assert.ok(q.pose > 0.8, 'it watches'); }
  // the same person walks up to it
  const x0 = q.x + 7.5, z0 = q.z, t1 = t;
  let top = 0;
  const walkIn = (now) => [{ x: x0 - Math.min(6.5, (now - t1) * 1.4), z: z0, vx: -1.4, vz: 0, speed: 1.4 }];
  for (let i = 0; i < 9 * 20; i++) { t += 0.05; s.update(0.05, t, QUAD, walkIn(t), {}); top = Math.max(top, q.y - heightAt()); }
  assert.ok(['cling', 'climb'].includes(q.state), `up a tree (${q.state})`);
  assert.ok(top > 1.5, `climbed ${top.toFixed(2)} m`);
  const tr = q.tree, sh = treeShape(trees.Hh[tr], trees.R[tr], trees.T[tr]);
  assert.ok(Math.hypot(q.x - trees.X[tr], q.z - trees.Z[tr]) <= sh.trunkR + 1e-6, 'paws on the bark, not hovering beside it');
  const p = walkIn(t)[0];
  assert.ok((q.x - trees.X[tr]) * (p.x - trees.X[tr]) + (q.z - trees.Z[tr]) * (p.z - trees.Z[tr]) <= 0.02, 'on the far side of the trunk');
  t = step(t, 20, []);
  assert.equal(q.state, 'ground', 'came back down');
  assert.ok(Math.abs(q.pitch) < 0.05);
});

test('squirrels: two clients agree, phones get fewer, pickups are left clear', () => {
  const a = createSquirrels(sqEnv(), { quality: 'high' }), b = createSquirrels(sqEnv(), { quality: 'high' }), c = createSquirrels(sqEnv(), { quality: 'low' });
  for (let i = 0; i < 60 * 20; i++) a.update(0.05, T0 + i * 0.05, QUAD, [], {});
  for (let i = 0; i < 35 * 20; i++) b.update(0.05, T0 + 25 + i * 0.05, QUAD, [], {});
  c.update(0.05, T0, QUAD, [], {});
  assert.equal(a.active.length, b.active.length);
  a.active.forEach((q, i) => assert.ok(Math.hypot(q.x - b.active[i].x, q.z - b.active[i].z) < 1, 'same squirrel, same place'));
  assert.ok(c.active.length <= SQUIRREL_LEVELS.low && c.active.length < a.active.length);
  const finds = a.active.map((q) => ({ x: q.spots[0].x, z: q.spots[0].z })); // a pickup on every squirrel's first forage spot
  const d = createSquirrels(sqEnv(finds), { quality: 'high' });
  for (let i = 0; i < 90 * 20; i++) {
    d.update(0.05, T0 + i * 0.05, QUAD, [], {});
    if (i > 200) for (const q of d.active) if (q.speed < 0.05) for (const f of finds) assert.ok(Math.hypot(q.x - f.x, q.z - f.z) >= 2.5, 'sitting on a pickup circle');
  }
});

const buildings = world.buildings.filter((b) => b.eave - b.base >= 3.5).map((b) => {
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const [x, z] of b.fp) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  return { seed: strSeed(b.id), fp: b.fp, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, r: Math.hypot(x1 - x0, z1 - z0) / 2, perchY: b.eave + 0.03 };
});
const lampsNear = []; for (let i = 0; i < 40; i++) lampsNear.push({ x: QUAD.x - 60 + (i % 8) * 16, y: 22, z: QUAD.z - 40 + Math.floor(i / 8) * 18 });
const birdEnv = () => ({ buildings, lamps: () => lampsNear, lampSig: () => 1, heightAt });
const small = (out) => out.filter((b) => b.variant === 0), big = (out) => out.filter((b) => b.variant === 1), bat = (out) => out.filter((b) => b.variant === 2);

test('birds: perched by day, lift off as a flock when someone passes, settle again', () => {
  const s = createBirds(birdEnv(), { quality: 'high' });
  let out = s.update(0.05, T0, QUAD, [], { night: 0 });
  const flocks = s.flocks().filter((f) => f.kind === 'roof');
  assert.ok(flocks.length > 0 && flocks.length <= BIRD_LEVELS.high.flocks);
  const f = flocks.find((q) => q.state === 'perched');
  assert.ok(f, 'a flock is perched on a roof edge');
  assert.ok(f.birds.every((b) => b.s === 0 && b.pose < 0.01 && Math.abs(b.y - f.y) < 1e-6), 'sitting on the edge, wings folded');
  assert.ok(big(out).length >= 1 && big(out).length <= BIRD_LEVELS.high.soarers, 'large birds circle by day');
  assert.equal(bat(out).length, 0, 'no bats by day');
  let t = T0;
  const passer = [{ x: f.x + 4, z: f.z + 4, vx: 1.4, vz: 0, speed: 1.4 }];
  for (let i = 0; i < 4 * 20; i++) { t += 0.05; s.update(0.05, t, QUAD, passer, { night: 0 }); }
  assert.equal(f.state, 'flushed');
  assert.ok(f.birds.every((b) => b.s > 0.9 && b.pose > 0.9 && b.y > f.y + 2), 'the whole flock is in the air');
  assert.ok(f.birds.every((b) => Math.hypot(b.x - f.x, b.z - f.z) < 30), 'circling close by');
  for (let i = 0; i < 16 * 20; i++) { t += 0.05; s.update(0.05, t, QUAD, [], { night: 0 }); }
  assert.ok(['perched', 'landing', 'leaving', 'away'].includes(f.state), `settling (${f.state})`);
});

test('high birds fly a smooth circle that depends on the clock alone', () => {
  const a = createBirds(birdEnv(), { quality: 'high' }), b = createBirds(birdEnv(), { quality: 'high' });
  let prev = null, far = 0;
  for (let i = 0; i < 30 * 20; i++) {
    const s = big(a.update(0.05, T0 + i * 0.05, QUAD, [], { night: 0 }))[0];
    if (prev) far = Math.max(far, Math.hypot(s.x - prev.x, s.y - prev.y, s.z - prev.z));
    prev = { x: s.x, y: s.y, z: s.z };
  }
  assert.ok(far < 0.6, `largest step in one 50 ms frame ${far.toFixed(2)} m (8.5 m/s is 0.43 m)`);
  // a client that has been running for 30 s and one that just arrived put it in the same place
  const fresh = big(b.update(0.05, T0 + (30 * 20 - 1) * 0.05, QUAD, [], { night: 0 }))[0];
  assert.ok(Math.hypot(fresh.x - prev.x, fresh.z - prev.z) < 1e-6 && Math.abs(fresh.y - prev.y) < 1e-6, 'same place on both clients');
});

test('birds follow the conditions: fewer in rain, none flying in a storm, none at night but bats at the lamps', () => {
  const count = (cond) => { const s = createBirds(birdEnv(), { quality: 'high' }); let o = []; for (let i = 0; i < 20 * 20; i++) o = s.update(0.05, T0 + i * 0.05, QUAD, [], cond); return { o: [...o], s }; };
  let dry = 0, wet = 0;
  for (let k = 0; k < 12; k++) { // over twelve two-minute slots
    const a = createBirds(birdEnv(), { quality: 'high' }), b = createBirds(birdEnv(), { quality: 'high' });
    dry += small(a.update(0.05, T0 + k * 120, QUAD, [], { night: 0 })).length;
    wet += small(b.update(0.05, T0 + k * 120, QUAD, [], { night: 0, rain: true })).length;
  }
  assert.ok(wet < dry * 0.75, `rain ${wet} vs dry ${dry}`);
  const rain = count({ night: 0, rain: true });
  assert.equal(big(rain.o).length, 0, 'no high birds in rain');
  // storm: someone walks right under a perched flock and nothing takes off
  const s = createBirds(birdEnv(), { quality: 'high' });
  s.update(0.05, T0, QUAD, [], { night: 0 });
  const f = s.flocks().find((q) => q.state === 'perched');
  let flying = 0;
  for (let i = 0; i < 10 * 20; i++) for (const b of s.update(0.05, T0 + i * 0.05, QUAD, [{ x: f.x + 2, z: f.z + 2, vx: 1.4, vz: 0, speed: 1.4 }], { night: 0, rain: true, storm: true })) if (b.pose > 0.05 || b.variant !== 0) flying++;
  assert.equal(flying, 0, 'nothing flies in a storm');
  const night = count({ night: 1 });
  assert.equal(small(night.o).length, 0, 'no small birds at night');
  assert.equal(big(night.o).length, 0);
  assert.ok(bat(night.o).length >= 1 && bat(night.o).length <= BIRD_LEVELS.high.bats, 'bats at the lamps');
  for (const b of bat(night.o)) assert.ok(lampsNear.some((l) => Math.hypot(b.x - l.x, b.z - l.z) < 5.5 && Math.abs(b.y - l.y) < 2.5), 'near a lamp head');
  assert.equal(bat(count({ night: 1, rain: true }).o).length, 0, 'no bats in rain');
  const low = createBirds(birdEnv(), { quality: 'low' }); low.update(0.05, T0, QUAD, [], { night: 0 });
  assert.ok(low.flocks().length <= BIRD_LEVELS.low.flocks + BIRD_LEVELS.low.singles);
});

test('weather codes and the switch', () => {
  assert.deepEqual(weatherOf(0), { rain: false, storm: false });
  assert.deepEqual(weatherOf(3), { rain: false, storm: false });
  assert.deepEqual(weatherOf(61), { rain: true, storm: false });
  assert.deepEqual(weatherOf(71), { rain: true, storm: false });
  assert.deepEqual(weatherOf(95), { rain: true, storm: true });
  const P = (q) => new URLSearchParams(q);
  assert.equal(lifeOn(P('life=0')), false);
  assert.equal(lifeOn(P('life=1')), true);
  assert.equal(typeof lifeOn(P('')), 'boolean');
});

test('budget: under 25k triangles with every animal of the high level in view, phones under half of that', () => {
  const C = lifeColors(PALETTE);
  const tris = (g) => g.attributes.position.count / 3;
  const duck = tris(buildFowl(C, false)), goose = tris(buildFowl(C, true)), sq = tris(buildSquirrel(C)), bird = tris(buildBird());
  const H = FOWL_LEVELS.high, B = BIRD_LEVELS.high;
  const total = H.duckGroups * H.duckSize * duck + H.gooseGroups * H.gooseSize * goose + SQUIRREL_LEVELS.high * sq + (B.flocks * 7 + B.singles + B.soarers + B.bats) * bird
    + (H.duckGroups * H.duckSize + H.gooseGroups * H.gooseSize) * tris(buildWake(C));
  assert.ok(total < 25000, `worst case ${total} triangles (duck ${duck}, goose ${goose}, squirrel ${sq}, bird ${bird})`);
  const L = FOWL_LEVELS.low, b = BIRD_LEVELS.low;
  const low = L.duckGroups * L.duckSize * duck + L.gooseGroups * L.gooseSize * goose + SQUIRREL_LEVELS.low * sq + (b.flocks * 7 + b.singles + b.soarers + b.bats) * bird
    + (L.duckGroups * L.duckSize + L.gooseGroups * L.gooseSize) * tris(buildWake(C));
  assert.ok(low < total * 0.5, `low level ${low} triangles`);
});

// ---------------- closing round: the switch, and main's own wildlife ----------------

// a scene with the layers src/npc/meshes.js makes (names, instanced meshes, counts), plus two bystanders
function npcScene() {
  const scene = new THREE.Scene();
  const add = (name, count, mask = 1) => {
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial(), 24);
    m.name = name; m.count = count; m.layers.mask = mask;
    for (let i = 0; i < count; i++) m.setMatrixAt(i, new THREE.Matrix4().makeTranslation(i, 0, name.length));
    scene.add(m);
    return m;
  };
  add('npc:walkersA', 20); add('npc:sitters', 6);
  add('npc:ducks', 13); add('npc:geese', 9); add('npc:squirrels', 7);
  add('trees-near', 11); add('lamp-posts', 5);
  return scene;
}
// everything a renderer or src/npc could tell apart: identity, order, counts, visibility, layers, buffers
const sceneState = (scene) => scene.children.map((o) => ({
  uuid: o.uuid, name: o.name, type: o.type, visible: o.visible, mask: o.layers.mask, count: o.count, parent: o.parent === scene,
  geometry: o.geometry.uuid, material: o.material.uuid, matrices: Array.from(o.instanceMatrix.array.subarray(0, o.count * 16)).join(),
}));

test('switch off: main\'s own ducks, geese and squirrels are the same objects with the same counts; switched on and stopped, they come back exactly', () => {
  const scene = npcScene();
  const before = sceneState(scene), objects = [...scene.children];
  // off: the wildlife is never started, so nothing is called at all; the scene is what src/npc made
  assert.equal(lifeOn(new URLSearchParams('life=0')), false);
  assert.deepEqual(sceneState(scene), before);
  // on: only the render layer mask of the three older animal layers changes
  const older = takeOverOlderWildlife(scene, { waterfowl: true, squirrels: true });
  assert.equal(older.count, 3);
  assert.equal(scene.children.length, objects.length);
  scene.children.forEach((o, i) => assert.equal(o, objects[i], 'same object, same place in the scene'));
  const during = sceneState(scene);
  during.forEach((o, i) => {
    const was = before[i];
    if (OLDER_WILDLIFE.includes(o.name)) { assert.equal(o.mask, 0, `${o.name} steps aside`); assert.deepEqual({ ...o, mask: was.mask }, was, `${o.name}: nothing but the layer mask changed`); }
    else assert.deepEqual(o, was, `${o.name} is not touched`);
  });
  older.show(true); assert.deepEqual(sceneState(scene), before, 'shown again for a cost measurement: identical to off');
  older.show(false); assert.equal(scene.getObjectByName('npc:ducks').layers.mask, 0);
  // stopped (dispose, or a failure inside the wildlife): exactly as before, and the handle is dead
  older.release();
  assert.deepEqual(sceneState(scene), before, 'identical after the wildlife stops');
  older.show(false); older.release();
  assert.deepEqual(sceneState(scene), before, 'a released handle changes nothing');
});

test('older wildlife: a layer is only hidden when the new wildlife replaces it, and gets back the mask it had', () => {
  const scene = npcScene();
  scene.getObjectByName('npc:geese').layers.mask = 5; // somebody else's layer setup is respected
  const before = sceneState(scene);
  const noLake = takeOverOlderWildlife(scene, { waterfowl: false, squirrels: true });
  assert.equal(noLake.count, 1);
  assert.equal(scene.getObjectByName('npc:ducks').layers.mask, 1, 'no lake wildlife: the old ducks stay');
  assert.equal(scene.getObjectByName('npc:geese').layers.mask, 5);
  assert.equal(scene.getObjectByName('npc:squirrels').layers.mask, 0);
  noLake.release();
  assert.deepEqual(sceneState(scene), before);
  const all = takeOverOlderWildlife(scene, { waterfowl: true, squirrels: true });
  all.release();
  assert.equal(scene.getObjectByName('npc:geese').layers.mask, 5, 'the mask it had, not a default');
  // a scene without those layers (another skin, a renamed mesh): nothing to do, nothing thrown
  assert.equal(takeOverOlderWildlife(new THREE.Scene(), { waterfowl: true, squirrels: true }).count, 0);
});

test('the game reaches the wildlife only through the switch: one guarded import() in main.js, nothing else outside src/life', () => {
  const root = new URL('../', import.meta.url);
  const main = readFileSync(new URL('main.js', root), 'utf8');
  const lines = main.split('\n').filter((l) => l.includes('life/'));
  assert.equal(lines.length, 2, 'two lines in main.js mention src/life');
  assert.match(lines[0], /^import \{ lifeOn \} from '\.\/life\/switch\.js';$/);
  assert.match(lines[1].trim(), /^if \(lifeOn\(params\)\) import\('\.\/life\/index\.js'\)/, 'the wildlife is loaded lazily and only when the switch says so');
  // the switch itself pulls in nothing but the config
  const sw = readFileSync(new URL('life/switch.js', root), 'utf8');
  assert.deepEqual([...sw.matchAll(/from '([^']+)'/g)].map((m) => m[1]), ['../config.js']);
  // no other file outside src/life imports from it
  const offenders = [];
  (function walk(dir) {
    for (const f of readdirSync(dir)) {
      const u = new URL(f, dir);
      if (statSync(u).isDirectory()) { if (f !== 'life') walk(new URL(f + '/', dir)); continue; }
      if (!/\.(js|mjs)$/.test(f) || u.href === new URL('main.js', root).href) continue;
      if (/from\s+'[^']*\/life\/|import\(\s*'[^']*\/life\//.test(readFileSync(u, 'utf8'))) offenders.push(u.pathname);
    }
  })(root);
  assert.deepEqual(offenders, []);
  // and the switch follows the config line, with ?life= as the only override
  const P = (q) => new URLSearchParams(q);
  assert.equal(typeof config.LIFE, 'boolean');
  assert.equal(lifeOn(P('')), config.LIFE);
  assert.equal(lifeOn(P('life=0')), false); assert.equal(lifeOn(P('life=off')), false);
  assert.equal(lifeOn(P('life=1')), true); assert.equal(lifeOn(P('life=on')), true);
  assert.equal(lifeOn(P('life=banana')), config.LIFE);
});

test('review leftovers: moving the clock clears the frightened group\'s refuge; a blank ?lifeclock= does not pin the clock', () => {
  const f = createFowl(fowlEnv(), { quality: 'high' });
  const G = f.groups[0], t1 = ashoreTime(G, T0);
  run(f, t1 - 140, 140);
  const g = { x: 0, z: 0 }; field.grad(G.shore.x, G.shore.z, g);
  const runner = [{ x: G.shore.x - g.x * 4, z: G.shore.z - g.z * 4, vx: g.x * 6, vz: g.z * 6, speed: 6, ride: false }];
  run(f, t1, 3, runner);
  assert.ok(G.refuge && G.refugeAt > t1, 'frightened: a refuge on the water was chosen');
  f.reset(); // what the time slider does (index.js, timeoverride)
  assert.equal(G.refuge, null);
  assert.ok(G.refugeAt < 0 && G.spookUntil < 0, 'no timer in clock seconds survives');
  // an hour earlier on the clock, a new scare picks a refuge straight away instead of waiting for the clock to catch up
  const early = t1 - 3600;
  run(f, early, 1, runner);
  if (G.members.some((m) => m.panic > 0) || early < G.spookUntil) assert.ok(G.refuge && G.refugeAt >= early && G.refugeAt <= early + 1.01, 'a fresh refuge at the new clock time');
  const P = (q) => new URLSearchParams(q);
  assert.equal(pinnedClock(P('')), null);
  assert.equal(pinnedClock(P('lifeclock=')), null);
  assert.equal(pinnedClock(P('lifeclock=%20')), null, 'whitespace is not zero');
  assert.equal(pinnedClock(P('lifeclock=abc')), null);
  assert.equal(pinnedClock(P('lifeclock=Infinity')), null);
  assert.equal(pinnedClock(P('lifeclock=1796250000')), 1796250000);
  assert.equal(pinnedClock(P('lifeclock=0')), 0);
});
