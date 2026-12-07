// Regression tests for the sixth Neon review and the eighth Codex review of the hunt server, both at e18e801
// (docs/hunt/review-hunt-neon-6.md N6-1..N6-4, docs/hunt/review-hunt-codex-8.md B1, B2 and the low notes), fixed by
// HF7. Each attack test replays the reviewer's case (live against a real server, or against the path checks with the
// shipped geometry) and fails on e18e801; the honest-play tests drive the real client controller.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { huntServer, player, signIn, spots, sleep, walkTo } from './testkit.js';
import { campus } from '../ambient/sim/index.js';
import { stadiumSurface } from './stadium.js';
import { accountReport } from './report.js';
import * as V from './vertical.js';
import { createGeometry, defaultGeometry } from './geometry.js';

// imported as a namespace so the file also loads against e18e801 (where these tests must fail, not crash)
const { VerticalGuard } = V;
const DETOUR_PROBES = V.DETOUR_PROBES ?? 1500;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const world = JSON.parse(readFileSync(path.join(ROOT, 'public/data/world.json'), 'utf8'));
const T = spots();
const C = campus();
const S = stadiumSurface(world, C.heightAt);
const geo = await defaultGeometry();
const common = T.spots.filter((s) => s.tier === 'common');
const lonely = common.filter((s) => T.spots.every((o) => o === s || Math.hypot(o.x - s.x, o.z - s.z) > 60));
const far = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const near = (f, s) => Math.abs(f.x - s.x) < 0.11 && Math.abs(f.z - s.z) < 0.11;
const active = () => ({ id: 's1', start: Date.now() - 3600000, end: Date.now() + 86400000, rule: 'points', text: '' });
const waitFind = async (c, s, ms = 3000) => c.findAt(s) || (await c.next((m) => m.t === 'finds' && m.add.some((x) => near(x, s)), ms).catch(() => null), c.findAt(s));
const pickAnswer = async (c, k) => {
  const n = c.frames.length;
  c.send({ t: 'pick', k });
  return c.nextAfter(n, (m) => m.t === 'got' || (m.t === 'err' && (m.code === 'pick' || m.code === 'server')), 3000);
};
const accepted = (srv, c) => srv.hub.conns.get(c.w.id)?.pos;
const hsOf = (srv, c) => srv.hub.conns.get(c.w.id)?.meta?.hunt;
const holderOf = (srv, pid) => srv.hub.hunt._internals.holders.get(`a:${pid}`);
const holderPathOf = (srv, pid) => srv.hub.hunt._internals.holderPath(holderOf(srv, pid));
const rows = (r) => r.lines.filter((l) => /^\s+\d{4}-\d\d-\d\d /.test(l));
const reportOf = (srv, pid) => { const st = srv.hub.hunt.store; return accountReport(st, st.q.byPid.get(pid), {}); };
const storedRows = (srv, pid) => srv.hub.hunt.store.db.prepare('SELECT * FROM pickups WHERE holder = (SELECT id FROM holders WHERE pid = ?) ORDER BY id').all(pid).map((r) => ({ ...r, p: JSON.parse(r.path) }));
async function account(srv, email) {
  const c0 = await player(srv);
  const ok = await signIn(c0, email);
  await c0.close();
  return ok;
}
function worldOf(lx, lz) {
  const o = S.toLocal(0, 0), ex = S.toLocal(1, 0), ez = S.toLocal(0, 1);
  const a = ex[0] - o[0], b = ez[0] - o[0], c = ex[1] - o[1], d = ez[1] - o[1];
  const det = a * d - b * c, rx = lx - o[0], rz = lz - o[1];
  return [(d * rx - b * rz) / det, (-c * rx + a * rz) / det];
}
// a clear approach of `from` metres to spot s
function approach(s, from = 24) {
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]) {
    const x = s.x + dx * from, z = s.z + dz * from;
    if (!C.inside(x, z) && C.segmentClear(x, z, s.x, s.z, 0.5)) return { x, z };
  }
  return null;
}
async function line(c, from, to, yAt, { step = 1.6, everyMs = 100 } = {}) {
  const n = Math.max(1, Math.ceil(far(from, to) / step));
  for (let i = 1; i <= n; i++) {
    const x = from.x + (to.x - from.x) * (i / n), z = from.z + (to.z - from.z) * (i / n);
    c.state(x, yAt(x, z, i === n), z);
    await sleep(everyMs);
  }
}
const fouls = (rs) => rs.filter((r) => r.foul).map((r) => r.foul);
function guardRun(g, states, { resume = null } = {}) {
  const [t0, x0, y0, z0] = states[0];
  g.anchor(t0, { x: x0, y: y0, z: z0 }, resume);
  return states.slice(1).map(([t, x, y, z]) => g.step(t, { x, y, z }));
}
const box = (cx, cz, hw, hd, y0, y1) => ({ pts: [[cx - hw, cz - hd], [cx + hw, cz - hd], [cx + hw, cz + hd], [cx - hw, cz + hd]], y0, y1 });
// a solid box along direction (ux, uz) (its long side), centred at (cx, cz)
function rotBox(cx, cz, ux, uz, halfLen, halfW, y0, y1) {
  const vx = -uz, vz = ux;
  return { pts: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [cx + ux * halfLen * a + vx * halfW * b, cz + uz * halfLen * a + vz * halfW * b]), y0, y1 };
}

// ---------------------------------------------------------------- client world (the real controller)
async function clientParts() {
  const { Collision } = await import(path.join(ROOT, 'src/engine/collision.js'));
  const { Controller } = await import(path.join(ROOT, 'src/player/controller.js'));
  return { Collision, Controller };
}
let cw = null;
async function clientWorld() {
  if (cw) return cw;
  const { LANDMARKS } = await import(path.join(ROOT, 'src/landmarks/index.js'));
  const { roofModel } = await import(path.join(ROOT, 'src/world/buildings.js'));
  const { Collision, Controller } = await clientParts();
  const byId = new Map(world.buildings.map((b) => [b.id, b]));
  const col = new Collision();
  const ctx = {
    world, heightAt: C.heightAt, building: (id) => byId.get(id) || null, addCollider: (c) => col.add(c), palette: {}, materials: {},
    findPlace: (q) => world.places.find((p) => p.name.toLowerCase().includes(String(q).toLowerCase())) || null,
    normalAt: () => ({ x: 0, y: 1, z: 0 }), quality: 'high', isMobile: false, config: {}, events: new EventTarget(),
  };
  const hidden = new Set(), keep = new Set();
  for (const L of LANDMARKS) {
    const ids = new Set((L.replaces || []).filter((id) => byId.has(id)));
    if (L.find?.name) for (const b of world.buildings) if (b.name && b.name.toLowerCase() === L.find.name.toLowerCase()) ids.add(b.id);
    L.build(ctx);
    for (const id of ids) { hidden.add(id); if (L.keepCollider !== false) keep.add(id); }
  }
  for (const b of world.buildings) {
    if (hidden.has(b.id) && !keep.has(b.id)) continue;
    const pitched = roofModel(b).regions != null;
    col.add({ type: 'poly', pts: b.fp, y0: b.base - 2, y1: pitched ? (b.eave + b.top) / 2 : b.eave, id: b.id });
  }
  return (cw = { ctx, col, Controller });
}

// ================================================================= N6-1 (BLOCKING): no flight from a slope bounce
// Neon's synthetic case: a hill at 85 m sloping down to a cliff edge at 35 m (x = 100), a chasm, a roof beyond it
const hill = (x) => (x <= 0 ? 85 : x <= 100 ? 85 - 0.5 * x : 0);
function slopeFlight(farX, farY) {
  const G = createGeometry({ heightAt: hill, solids: [{ pts: [[farX, -10], [farX + 20, -10], [farX + 20, 10], [farX, 10]], y0: 0, y1: farY }] });
  const g = new VerticalGuard(G);
  g.anchor(0, { x: -2, y: 85, z: 0 });
  let t = 0, n = 0, x = 0;
  const step = (tt, q) => { const r = g.step(tt, q); if (r.foul) { n++; g.anchor(tt, q); } return r; };
  // down the slope at floor + 0.51 (in the air: no support), each step followed by a 0.02 m bounce up
  while (x < 99.5) {
    x = Math.min(99.5, x + 1.5);
    step((t += 100), { x, y: hill(x) + 0.51, z: 0 });
    if (x < 99.5) step((t += 100), { x: x + 0.01, y: hill(x) + 0.53, z: 0 });
  }
  step((t += 100), { x: 100, y: 35.51, z: 0 });
  const supAtEdge = g.sup.y;
  let rLand;
  const dTotal = farX + 1 - 100;
  if (dTotal <= 20.4) rLand = step((t += 100), { x: farX + 1, y: farY, z: 0 });
  else {
    step((t += 100), { x: 120, y: 35.52, z: 0 });
    const rem = farX + 1 - 120;
    if (rem <= 20.4) rLand = step((t += Math.ceil((rem / 18) * 1000) + 20), { x: farX + 1, y: farY, z: 0 });
    else {
      step((t += Math.ceil((rem / 2 / 18) * 1000) + 10), { x: 120 + rem / 2, y: 36.2, z: 0 });
      rLand = step((t += Math.ceil((rem / 2 / 18) * 1000) + 10), { x: farX + 1, y: farY, z: 0 });
    }
  }
  return { fouls: n, landed: !rLand.foul && rLand.supported, supAtEdge, supY: g.sup.y };
}

test('N6-1: a bounce down a slope keeps no support from the hilltop; a 20..45 m flight off its foot onto a roof level with it or above earns nothing', () => {
  const won = [];
  let edge = -Infinity;
  for (const farX of [120, 130, 138, 140, 142, 145]) for (const farY of [35.0, 35.5, 36.0, 36.5]) {
    const r = slopeFlight(farX, farY);
    edge = Math.max(edge, r.supAtEdge);
    if (r.fouls === 0 && r.landed) won.push(`${farX - 100} m -> ${farY}`);
  }
  assert.deepEqual(won, [], 'no flight lands with no foul (e18e801: 42 m, +1.5 m uphill)');
  assert.ok(edge <= hill(99.5) + 1.5, `at the cliff edge the support is the slope's foot, not the hilltop: ${edge.toFixed(2)} (e18e801: 85)`);
  // honest control: a bike jump from the edge down onto a roof 4 m lower across a 8 m gap lands, no foul
  const G = createGeometry({ heightAt: hill, solids: [{ pts: [[108, -10], [128, -10], [128, 10], [108, 10]], y0: 0, y1: 31 }] });
  const st = [[0, 99.5, hill(99.5), 0], [100, 100.5, 35.4, 0], [200, 101.5, 35.9, 0], [300, 102.5, 36.0, 0], [400, 103.5, 35.7, 0], [500, 104.5, 35.0, 0], [600, 105.5, 33.9, 0], [700, 106.5, 32.4, 0], [800, 108.5, 31.0, 0], [900, 109.5, 31.0, 0]];
  const rs = guardRun(new VerticalGuard(G), st, { resume: { sup: { t: 0, y: hill(99.5), floor: hill(99.5) }, prev: { t: 0, x: 99.5, y: hill(99.5), z: 0, above: 0, supported: true } } });
  assert.deepEqual(fouls(rs), []);
  assert.ok(rs.at(-1).supported, 'the landing below is a support');
});

// the shipped campus: Neon's from-the-ground walk down a hillside (a 2 m grid, uphill first), bouncing, then a flight
// from its foot onto a roof 16..38 m away (w1328303089, w1328304952, w1328304841 among them)
function downhillPath(tx, tz, wantGain = 24) {
  const startH = geo.groundFloor(tx, tz);
  const q = [{ ix: 0, iz: 0, x: tx, z: tz, h: startH, parent: null }];
  const seen = new Set(['0,0']);
  let best = q[0];
  while (q.length && seen.size < 4000) {
    let bi = 0;
    for (let i = 1; i < q.length; i++) if (q[i].h > q[bi].h) bi = i;
    const cur = q.splice(bi, 1)[0];
    if (cur.h > best.h) best = cur;
    if (cur.h - startH >= wantGain) break;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const nix = cur.ix + dx, niz = cur.iz + dz, k = `${nix},${niz}`;
      if (seen.has(k)) continue;
      const nx = tx + nix * 2, nz = tz + niz * 2, nh = geo.groundFloor(nx, nz);
      if (nh <= cur.h + 0.05 || geo.insideAt(nx, nz, nh) || geo.insideAt(nx, nz, nh + 0.52)) continue;
      seen.add(k);
      q.push({ ix: nix, iz: niz, x: nx, z: nz, h: nh, parent: cur });
    }
  }
  const out = [];
  for (let n = best; n; n = n.parent) out.push(n);
  return out; // from the highest point down to the launch pad
}
function roofTargets() {
  const out = [];
  for (const s of geo.list) {
    if (s.kind !== 'building' || !s.pts) continue;
    const cx = (s.bb[0] + s.bb[2]) / 2, cz = (s.bb[1] + s.bb[3]) / 2;
    const above = s.y1 - C.heightAt(cx, cz);
    if (above < 5) continue;
    for (let k = 0; k < 12; k++) {
      const a = (k * Math.PI * 2) / 12, dx = Math.cos(a), dz = Math.sin(a);
      let e = 0;
      while (e < 80 && geo.solidsAt(cx + dx * e, cz + dz * e).includes(s)) e += 0.5;
      const lx = cx + dx * Math.max(0, e - 1.2), lz = cz + dz * Math.max(0, e - 1.2);
      if (Math.abs(geo.floorAt(lx, lz, s.y1 + 0.1) - s.y1) > 0.2) continue;
      for (let dist = 16; dist <= 38; dist += 3) {
        const tx = lx + dx * dist, tz = lz + dz * dist, tf = geo.groundFloor(tx, tz);
        if (tf >= s.y1 - 1 && tf <= s.y1 + 3 && !geo.insideAt(tx, tz, tf)) {
          let blocked = false;
          for (let m = 1; m < dist && !blocked; m++) blocked = !!geo.blocksAt(tx - dx * m, tz - dz * m, Math.min(tf, s.y1), Math.max(tf, s.y1));
          if (!blocked) { out.push({ id: s.id, y1: s.y1, above, dist, tx, tz, lx, lz }); break; }
        }
      }
    }
  }
  return out.sort((a, b) => b.dist - a.dist || b.above - a.above);
}
test('N6-1 (campus): from the ground, down a hillside bouncing, then 16..38 m over a gap onto a roof 5+ m above its foot: never a landing with no foul', () => {
  const NAMED = ['w1328303089', 'w1328304952', 'w1328304841'];
  const all = roofTargets();
  const targets = [...all.filter((x) => NAMED.includes(x.id)), ...all.filter((x) => !NAMED.includes(x.id)).slice(0, 30)];
  const won = [], tried = new Set();
  for (const tgt of targets) {
    const down = downhillPath(tgt.tx, tgt.tz, 24);
    if (down[0].h - down.at(-1).h < 14) continue;
    const g = new VerticalGuard(geo);
    g.anchor(0, { x: down[0].x, y: down[0].h, z: down[0].z });
    let t = 0, fouls = 0;
    for (let i = 1; i < down.length && !fouls; i++) {
      const pt = down[i];
      if (g.step((t += 120), { x: pt.x, y: pt.h + 0.51, z: pt.z }).foul) fouls++;
      else if (i < down.length - 1 && g.step((t += 100), { x: pt.x, y: pt.h + 0.525, z: pt.z }).foul) fouls++;
    }
    if (fouls) continue; // the walk down itself failed: no flight to judge
    tried.add(tgt.id);
    const dx = (tgt.lx - tgt.tx) / tgt.dist, dz = (tgt.lz - tgt.tz) / tgt.dist, padH = down.at(-1).h;
    let r;
    if (tgt.dist <= 20) r = g.step((t += 100), { x: tgt.lx, y: tgt.y1, z: tgt.lz });
    else {
      const r1 = g.step((t += 100), { x: tgt.tx + dx * 19.5, y: padH + 0.53, z: tgt.tz + dz * 19.5 });
      r = r1.foul ? r1 : g.step((t += Math.ceil(((tgt.dist - 19.5) / 18) * 1000) + 30), { x: tgt.lx, y: tgt.y1, z: tgt.lz });
    }
    if (!r.foul && r.supported) won.push(`${tgt.id} (+${tgt.above.toFixed(1)} m over ${tgt.dist} m)`);
  }
  for (const id of NAMED) assert.ok(tried.has(id), `Neon's roof ${id} is tried`);
  assert.ok(tried.size >= 5, `${tried.size} roofs tried`);
  assert.deepEqual(won, [], `${won.length} of ${tried.size} roofs landed (e18e801: Neon's three and more)`);
});

test('N6-1 (campus, carried support): a support 45 m above a hillside pad and a flight onto ten hillside-adjacent roofs earn nothing', () => {
  const tall = geo.list.filter((s) => { const cx = (s.bb[0] + s.bb[2]) / 2, cz = (s.bb[1] + s.bb[3]) / 2; return s.y1 - C.heightAt(cx, cz) > 2.5; });
  const hits = [];
  for (const s of tall) {
    const cx = (s.bb[0] + s.bb[2]) / 2, cz = (s.bb[1] + s.bb[3]) / 2;
    let best = null;
    for (let k = 0; k < 16; k++) {
      const ang = (k * Math.PI) / 8, dx = Math.cos(ang), dz = Math.sin(ang);
      let e = 0;
      while (e < 120 && geo.solidsAt(cx + dx * e, cz + dz * e).includes(s)) e += 0.5;
      const lx = cx + dx * Math.max(0, e - 1), lz = cz + dz * Math.max(0, e - 1);
      if (Math.abs(geo.floorAt(lx, lz, s.y1 + 0.1) - s.y1) > 0.2) continue;
      for (let dist = 14; dist <= 42; dist += 2) {
        const tx = lx + dx * dist, tz = lz + dz * dist, tf = geo.groundFloor(tx, tz);
        if (tf >= s.y1 - 1 && tf <= s.y1 + 4 && !geo.insideAt(tx, tz, tf)) {
          let blocked = false;
          for (let m = 1; m < dist && !blocked; m++) blocked = !!geo.blocksAt(tx - dx * m, tz - dz * m, Math.min(tf, s.y1), Math.max(tf, s.y1));
          if (!blocked) { if (!best || dist < best.dist) best = { id: s.id || s.kind, y1: s.y1, dist, tf, tx, tz, lx, lz }; break; }
        }
      }
    }
    if (best) hits.push({ ...best, above: s.y1 - C.heightAt(cx, cz) });
  }
  const beyond = hits.filter((x) => x.dist >= 14).sort((a, b) => b.above - a.above).slice(0, 10);
  assert.equal(beyond.length, 10);
  const won = [];
  for (const b of beyond) {
    const g = new VerticalGuard(geo);
    const supY = Math.max(b.tf + 45, 95), dirX = (b.lx - b.tx) / b.dist, dirZ = (b.lz - b.tz) / b.dist;
    g.anchor(0, null, {
      sup: { t: 0, y: supY, floor: supY },
      prev: { t: 10000, x: b.tx, y: b.tf + 0.51, z: b.tz, above: 0.51, supported: false, dy: -0.1, px: b.tx - dirX * 1.5, pz: b.tz - dirZ * 1.5 },
      reachF: b.tf, takeoff: 0, gapRun: 0, liftMs: 0, unseenMs: 0, land: null,
    });
    let t = 10000, r;
    if (b.dist <= 20) r = g.step((t += 100), { x: b.lx, y: b.y1, z: b.lz });
    else {
      const r1 = g.step((t += 100), { x: b.tx + dirX * 19.5, y: b.tf + 0.53, z: b.tz + dirZ * 19.5 });
      r = r1.foul ? r1 : g.step((t += Math.ceil(((b.dist - 19.5) / 18) * 1000) + 30), { x: b.lx, y: b.y1, z: b.lz });
    }
    if (!r.foul && r.supported) won.push(b.id);
  }
  assert.deepEqual(won, [], 'e18e801: 10 of 10 landed');
});

// ================================================================= N6-4 and honest play: the real controller
function drive(ctx, col, Controller, start, wps, { mode = 'walk', run = false, jumpEvery = 0, maxMs = 18000, local = false, pauseAt = null, pauseMs = 0 } = {}) {
  const c = new Controller(ctx, col);
  const [sx, sz] = local ? worldOf(...start) : start;
  c.place(sx, sz, 0);
  if (mode !== 'walk') c.setMode(mode);
  let wi = 0, n = 0, paused = 0;
  const out = [[0, c.x, c.y, c.z]];
  for (let f = 0; f < Math.round(maxMs / (1000 / 60)) && wi < wps.length; f++) {
    if (pauseAt !== null && f === pauseAt && paused === 0) paused = Math.round(pauseMs / (1000 / 60));
    if (paused > 0) {
      paused--;
      c.update(1 / 60, { move: () => ({ x: 0, y: 0, analog: 0 }), running: () => false, consumeJump: () => paused === 0, consumeBike: () => false, consumeHorse: () => false }, 0);
      out.push([(f + 1) * (1000 / 60), c.x, c.y, c.z]);
      continue;
    }
    const [tx, tz] = local ? worldOf(...wps[wi]) : wps[wi];
    if (Math.hypot(tx - c.x, tz - c.z) < 0.7) { wi++; f--; continue; }
    c.update(1 / 60, { move: () => ({ x: 0, y: 1, analog: 1 }), running: () => run, consumeJump: () => jumpEvery > 0 && ++n % jumpEvery === 0, consumeBike: () => false, consumeHorse: () => false }, Math.atan2(-(tz - c.z), tx - c.x));
    out.push([(f + 1) * (1000 / 60), c.x, c.y, c.z]);
  }
  return out;
}
// every `stride` frames (100 ms); with drops: three strides (300 ms) at every 42nd frame (Neon's jitter)
function sampled(fr, stride, drops, offset = 0) {
  const s = [fr[0]];
  let i = stride + offset;
  while (i < fr.length) { s.push(fr[i]); i += drops && i % 42 === 0 ? stride * 3 : stride; }
  if (s.at(-1) !== fr.at(-1)) s.push(fr.at(-1));
  return s;
}
test('N6-4 / honest: Neon\'s 13 controller routes (Quad, stadium aisles with bunny hops, Lawlor, Knowledge Center), every 100 ms and with 300 ms drops: no foul', async () => {
  const { ctx, col, Controller } = await clientWorld();
  const place = (q) => world.places.find((p) => p.name.toLowerCase().includes(q));
  const quad = place('the quad'), lawlor = place('lawlor'), kc = place('knowledge');
  const routes = [
    ['walk across the Quad', [quad.x, quad.z], [[quad.x, quad.z + 60], [quad.x + 40, quad.z + 60]], {}],
    ['run + jumps across the Quad', [quad.x, quad.z], [[quad.x, quad.z + 90], [quad.x - 50, quad.z + 90]], { run: true, jumpEvery: 20 }],
    ['run + jumps + 850 ms pause', [quad.x, quad.z], [[quad.x + 80, quad.z + 40]], { run: true, jumpEvery: 25, pauseAt: 180, pauseMs: 850 }],
    ['bike sprint + jumps', [quad.x, quad.z], [[quad.x + 120, quad.z + 80], [quad.x + 120, quad.z - 80]], { mode: 'bike', run: true, jumpEvery: 35 }],
    ['horse gallop + jumps', [quad.x, quad.z], [[quad.x - 100, quad.z - 60], [quad.x - 100, quad.z + 60]], { mode: 'horse', run: true, jumpEvery: 30 }],
    ['Mackay west aisle: walk up', [-6, 0], [[-44.5, 0]], { local: true }],
    ['Mackay west aisle: run + jumps up', [-6, 0], [[-44.5, 0], [-44.5, -20]], { run: true, jumpEvery: 18, local: true }],
    ['Mackay west aisle: bike + jumps up', [-6, 0], [[-44.5, 0], [-44.5, 20]], { mode: 'bike', run: true, jumpEvery: 25, local: true, maxMs: 15000 }],
    ['Mackay west aisle: horse + jumps up', [-6, 0], [[-44.5, 0], [-44.5, 15]], { mode: 'horse', run: true, jumpEvery: 25, local: true, maxMs: 15000 }],
    ['Mackay east aisle: run + jumps up', [6, 0], [[44.5, 0], [44.5, 20]], { run: true, jumpEvery: 18, local: true }],
    ['Mackay west: climb, 850 ms pause, jump on the top row', [-6, 0], [[-44.5, 0], [-44.5, 25]], { run: true, pauseAt: 420, pauseMs: 850, local: true, maxMs: 15000 }],
    ['Lawlor stairs and terrace (run + jumps)', [lawlor.x - 55, lawlor.z + 40], [[lawlor.x - 32, lawlor.z + 30], [lawlor.x - 15, lawlor.z + 35], [lawlor.x + 15, lawlor.z + 35]], { run: true, jumpEvery: 25 }],
    ['Knowledge Center arcade steps (run + jumps)', [kc.x - 35, kc.z + 35], [[kc.x - 15, kc.z + 25], [kc.x, kc.z + 22], [kc.x + 20, kc.z + 25]], { run: true, jumpEvery: 25 }],
  ];
  const bad = [];
  let n = 0;
  for (const [name, start, wps, o] of routes) {
    const fr = drive(ctx, col, Controller, start, wps, o);
    for (const [drops, offset] of [[false, 0], [true, 0], [true, 2], [true, 4]]) {
      const s = sampled(fr, 6, drops, offset);
      const g = new VerticalGuard(geo);
      g.anchor(s[0][0], { x: s[0][1], y: s[0][2], z: s[0][3] });
      n++;
      for (const [t, x, y, z] of s.slice(1)) {
        const r = g.step(t, { x, y, z });
        if (r.foul) { bad.push(`${name}${drops ? ` (drops, offset ${offset})` : ''}: ${r.foul} at ${t.toFixed(0)} ms (rise ${r.rise.toFixed(2)}, arc ${r.arc.toFixed(2)})`); break; }
      }
    }
  }
  assert.deepEqual(bad, [], `${bad.length} of ${n} honest traces fouled (e18e801: the bunny hops with drops)`);
  console.log(`honest (N6-4): ${n} traces (${routes.length} routes, every 100 ms and with 300 ms drops at three offsets), no foul`);
});

// ================================================================= Codex 8 B1 (BLOCKING): a narrow deck
// Codex's trace: a 20 x 2.9 m deck at 10 m, a 1 x 2 m wall on it to 18 m; the controller walks round the wall along
// the deck's edge (0.06 m from it), at 60 Hz steering at each waypoint until within 0.02 m
function preciseWalk(c, wps) {
  const inp = (a) => ({ move: () => ({ x: 0, y: 1, analog: a }), running: () => false, consumeJump: () => false, consumeBike: () => false, consumeHorse: () => false });
  const out = [[0, c.x, c.y, c.z]];
  let wi = 0, f = 0;
  while (wi < wps.length && f < 3000) {
    const [tx, tz] = wps[wi], d = Math.hypot(tx - c.x, tz - c.z);
    if (d < 0.02) { wi++; continue; }
    c.update(1 / 60, inp(Math.min(1, 1.1 * d)), Math.atan2(-(tz - c.z), tx - c.x));
    out.push([++f * (1000 / 60), c.x, c.y, c.z]);
  }
  return out;
}
test('Codex 8 B1: a controller walk round a wall along a narrow deck\'s edge is no foul, every 100 ms or at its ends only; too fast for the way round still is', async () => {
  const { Collision, Controller } = await clientParts();
  const col = new Collision();
  const deck = { type: 'box', x: 0, z: 0, w: 20, d: 2.9, y0: 9, y1: 10 }, wall = { type: 'box', x: 0, z: 0, w: 1, d: 2, y0: 10, y1: 18 };
  col.add(deck); col.add(wall);
  const ctx = { world: { meta: { bounds: { minX: -500, maxX: 500, minZ: -500, maxZ: 500 } } }, heightAt: () => 0, events: new EventTarget() };
  const G = createGeometry({ heightAt: () => 0, solids: [box(0, 0, 10, 1.45, 9, 10), box(0, 0, 0.5, 1, 10, 18)] });
  const c = new Controller(ctx, col);
  c.place(-1.5, 0, 0); c.x = -1.5; c.z = 0; c.y = 10;
  const fr = preciseWalk(c, [[-1.5, 1.39], [1.5, 1.39], [1.5, 0]]);
  const end = fr.at(-1);
  assert.ok(Math.hypot(end[1] - 1.5, end[3]) < 0.05, `arrived: ${end}`);
  assert.ok(fr.every((q) => Math.abs(q[2] - 10) < 0.01), 'the body stayed on the deck');
  const res = { sup: { t: 0, y: 10, floor: 10 }, prev: { t: 0, x: -1.5, y: 10, z: 0, above: 0, supported: true } };
  const dense = fr.filter((_, i) => i % 6 === 0).concat([end]);
  assert.deepEqual(fouls(guardRun(new VerticalGuard(G), dense, { resume: res })), [], 'every 100 ms');
  const sparse = guardRun(new VerticalGuard(G), [fr[0], end], { resume: res });
  assert.deepEqual(fouls(sparse), [], `the ends only, ${end[0].toFixed(0)} ms apart (e18e801: inside)`);
  assert.equal(sparse[0].unsure, false, 'settled: a way round was found');
  // the same ends 160 ms apart (2.9 m of travel; the way round is 4.7 m), and the full-width wall on a 2 m bridge
  assert.deepEqual(fouls(guardRun(new VerticalGuard(G), [fr[0], [160, end[1], end[2], end[3]]], { resume: res })), ['inside']);
  const B = createGeometry({ heightAt: () => 0, solids: [box(0, 0, 20, 1, 9, 10), box(0, 0, 0.5, 1, 10, 18)] });
  assert.deepEqual(fouls(guardRun(new VerticalGuard(B), [[0, -1.5, 10, 0], [2430, 1.5, 10, 0]], { resume: res })), ['inside']);
});

// ================================================================= N6-2c (BLOCKING): no pass from a stopped search
const bridge = () => createGeometry({ heightAt: () => 0, solids: [box(0, 0, 20, 1, 9, 10), box(0, 0, 0.5, 1, 10, 18)] });
const onDeck = (x) => ({ sup: { t: 0, y: 10, floor: 10 }, prev: { t: 0, x, y: 10, z: 0, above: 0, supported: true } });
test('N6-2c: a sealed box and a full-width wall on a bridge are fouls after any wait, and with no budget left; an exhausted budget does no work', () => {
  // the length cap (more than 80 m of allowance after 4.4 s) left nothing untried: a foul
  for (const dt of [4400, 6000, 12000]) {
    assert.deepEqual(fouls(guardRun(new VerticalGuard(bridge()), [[0, -3, 10, 0], [dt, 3, 10, 0]], { resume: onDeck(-3) })), ['inside'], `bridge after ${dt} ms (e18e801: unsure, no foul)`);
    const prison = createGeometry({ heightAt: () => 0, solids: [box(0, -4.5, 5, 0.5, 0, 10), box(0, 4.5, 5, 0.5, 0, 10), box(-4.5, 0, 0.5, 5, 0, 10), box(4.5, 0, 0.5, 5, 0, 10)] });
    assert.deepEqual(fouls(guardRun(new VerticalGuard(prison), [[0, 0, 0, 0], [dt, 8, 0, 0]])), ['inside'], `out of a sealed box after ${dt} ms`);
  }
  // a wall whose way round (84.8 m) is longer than the cap but within the time: unsure (a real candidate untried)
  const long = createGeometry({ heightAt: () => 0, solids: [box(0, 0, 0.5, 42, 0, 10)] });
  const lr = guardRun(new VerticalGuard(long), [[0, -2, 0, 0], [4720, 2, 0, 0]]);
  assert.deepEqual([lr[0].foul, lr[0].unsure], [null, true], 'the way round is within the time but past the cap: unsure');
  assert.deepEqual(fouls(guardRun(new VerticalGuard(long), [[0, -2, 0, 0], [4400, 2, 0, 0]])), ['inside'], 'the way round is longer than the time allows');
  // no budget left (a starved pool, or the connection's own): the straight line stands, at once
  for (const dt of [160, 250, 450]) {
    const pool = V.detourPool(); pool.budget = 0; pool.at = dt;
    const g = new VerticalGuard(bridge(), pool);
    const r = guardRun(g, [[0, -1.5, 10, 0], [dt, 1.5, 10, 0]], { resume: onDeck(-1.5) })[0];
    assert.deepEqual([r.foul, r.unsure], ['inside', false], `a starved pool at ${dt} ms (e18e801: unsure, no foul)`);
  }
  // a budget a little short of one search never starts one (a budget run low on purpose)
  const low = V.detourPool(); low.budget = DETOUR_PROBES - 1; low.at = 300;
  assert.deepEqual(fouls(guardRun(new VerticalGuard(bridge(), low), [[0, -1.5, 10, 0], [300, 1.5, 10, 0]], { resume: onDeck(-1.5) })), ['inside']);
  // the search looks at the budget before any work: no solids looked up, no corners made
  const G = bridge(), real = G.solidsIn;
  let calls = 0;
  G.solidsIn = (...a) => { calls++; return real(...a); };
  const empty = V.detourPool(); empty.budget = 0; empty.at = 10000;
  const [ax, az] = worldOf(-30, -10), [bx, bz] = worldOf(-30, 8);
  const ya = C.heightAt(ax, az), yb = C.heightAt(bx, bz);
  const t0 = performance.now();
  for (let i = 0; i < 120; i++) {
    const g = new VerticalGuard(geo, empty);
    g.anchor(0, null, { sup: { t: 0, y: ya, floor: ya }, prev: { t: 8000, x: ax, y: ya, z: az, above: 0, supported: true } });
    const r = g.step(10000, { x: bx, y: yb, z: bz });
    assert.equal(r.probes, 0);
  }
  const ms = performance.now() - t0;
  for (let i = 0; i < 20; i++) guardRun(new VerticalGuard(G, empty), [[0, -1.5, 10, 0], [10000 + i, 1.5, 10, 0]], { resume: onDeck(-1.5) });
  assert.equal(calls, 0, 'no solids looked up with no budget (e18e801: every time)');
  console.log(`starved: 120 blocked stadium steps with no budget in ${ms.toFixed(2)} ms (${((ms / 120) * 1000).toFixed(0)} us each)`);
});

// ================================================================= N6-2a / Codex 8 B2 (BLOCKING): the resumed state's audit
// a lonely spot s, a place P2 30 m from it (a clear line, no building), and P1 20 m from P2 across a real building
function resumeLayout() {
  const inLen = (a, b) => { const d = far(a, b), n = Math.ceil(d); let k = 0; for (let i = 1; i <= n; i++) if (C.inBuilding(a.x + ((b.x - a.x) * i) / n, a.z + ((b.z - a.z) * i) / n)) k++; return (d * k) / n; };
  for (const s of lonely) for (let k = 0; k < 16; k++) {
    const a = (k * Math.PI) / 8, P2 = { x: s.x + Math.cos(a) * 30, z: s.z + Math.sin(a) * 30 };
    if (C.inBuilding(P2.x, P2.z) || inLen(P2, s) > 0) continue;
    for (let q = 0; q < 16; q++) {
      const b = (q * Math.PI) / 8, P1 = { x: P2.x + Math.cos(b) * 20, z: P2.z + Math.sin(b) * 20 };
      if (C.inBuilding(P1.x, P1.z) || far(P1, s) < 30 || Math.abs(C.heightAt(P1.x, P1.z) - C.heightAt(P2.x, P2.z)) > 1.5) continue;
      if (inLen(P1, P2) >= 8) return { s, P1, P2 };
    }
  }
  return null;
}
test('N6-2a / Codex 8 B2: a reconnect\'s first state through a solid whose way round is not settled, across a building: the stored pickup and the report keep UNVERIFIED-DETOUR and THROUGH-BUILDING', async (t) => {
  const L = resumeLayout();
  assert.ok(L, 'a layout');
  const { s, P1, P2 } = L;
  const ux = (P2.x - P1.x) / 20, uz = (P2.z - P1.z) / 20, mx = (P1.x + P2.x) / 2, mz = (P1.z + P2.z) / 2, h = C.heightAt(mx, mz);
  // the solid world here: a wall across P1 -> P2, and more pillars beside it than a search looks at (DETOUR_SOLIDS)
  const solids = [rotBox(mx, mz, -uz, ux, 3, 0.5, h - 2, h + 12)];
  const side = (s.x - mx) * -uz + (s.z - mz) * ux > 0 ? -1 : 1; // away from the spot
  for (let i = 0; i < 18; i++) for (let j = 0; j < 18; j++) {
    const along = -6 + i * 0.7, off = side * (4 + j * 0.7);
    const px = mx + ux * along - uz * off, pz = mz + uz * along + ux * off;
    solids.push(box(px, pz, 0.15, 0.15, C.heightAt(px, pz) - 2, C.heightAt(px, pz) + 12));
  }
  const G = createGeometry({ heightAt: C.heightAt, solids });
  const srv = await huntServer(t, { season: active(), huntOpts: { geometry: G } });
  const ok = await account(srv, 'resume7@unr.edu');
  const a = await player(srv, { auth: ok.token });
  const y1 = C.heightAt(P1.x, P1.z);
  a.state(P1.x, y1, P1.z); await sleep(100);
  a.state(P1.x + ux * 0.5, y1, P1.z + uz * 0.5); await sleep(100);
  a.state(P1.x, y1, P1.z); await sleep(100);
  await a.close();
  await sleep(2500); // a long gap: the search's box takes in the pillars
  const b = await player(srv, { auth: ok.token });
  b.state(P2.x, C.heightAt(P2.x, P2.z), P2.z); await sleep(100);
  assert.ok(far(accepted(srv, b), P2) < 0.5, 'resumed where it asked (within reach)');
  const Lg = holderPathOf(srv, ok.account.pid);
  assert.equal(Lg.fouls.inside, 0, 'not a foul');
  assert.ok(Lg.unsure >= 1, `the unsure detour is in the holder's path log (e18e801: ${Lg.unsure})`);
  await line(b, P2, s, (x, z, last) => (last ? s.y : C.heightAt(x, z)));
  const f = await waitFind(b, s);
  assert.ok(f, 'the find after the travel rule');
  assert.equal((await pickAnswer(b, f.k)).t, 'got');
  const row = storedRows(srv, ok.account.pid).at(-1).p;
  assert.ok(row.unsure >= 1, `stored: unsure ${row.unsure}`);
  assert.ok(row.bldgM >= 4, `stored: ${row.bldgM} m inside building footprints (e18e801: 0)`);
  assert.equal(row.distM < 40, true, `the hop is not path distance: ${row.distM} m`);
  const line1 = rows(reportOf(srv, ok.account.pid)).at(-1);
  assert.ok(/UNVERIFIED-DETOUR/.test(line1) && /THROUGH-BUILDING/.test(line1), line1);
  await b.close();
});

// ================================================================= N6-2b (BLOCKING): guests cannot starve accounts
// near spot s: a 2 x 2 m pillar on the honest account's way; 150 m away, a 70 m wall with 40 pillars beside it (a
// search there tries many corners and finds no way round)
test('N6-2b: thirty guest sockets searching at once drain nothing an account draws on: an honest account\'s legal turn is settled, an account\'s clip through a wall is a foul', async (t) => {
  const s = lonely.find((q) => { for (const r of [1, -1]) { const x = q.x + r * 30; if (Math.abs(C.heightAt(x, q.z) - C.heightAt(q.x, q.z)) < 2) return true; } return false; });
  const dir = Math.abs(C.heightAt(s.x + 30, s.z) - C.heightAt(s.x, s.z)) < 2 ? 1 : -1;
  const A = { x: s.x + dir * 30, z: s.z };
  const pil = { x: s.x + dir * 15, z: s.z };
  const W = { x: s.x, z: s.z + 150 };
  const hw = C.heightAt(W.x, W.z);
  const solids = [box(pil.x, pil.z, 1, 1, C.heightAt(pil.x, pil.z) - 2, C.heightAt(pil.x, pil.z) + 12), box(W.x, W.z, 0.5, 35, hw - 3, hw + 15)];
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < 40; i++) {
    const px = W.x + (rnd() < 0.5 ? -1 : 1) * (1.5 + rnd() * 3), pz = W.z - 4 + rnd() * 8;
    solids.push(box(px, pz, 0.3, 0.3, hw - 3, hw + 15));
  }
  const G = createGeometry({ heightAt: C.heightAt, solids });
  const srv = await huntServer(t, { season: active(), huntOpts: { geometry: G } });
  const I = srv.hub.hunt._internals;
  const okH = await account(srv, 'honest7@unr.edu'), okX = await account(srv, 'clip7@unr.edu');
  const H = await player(srv, { auth: okH.token }), X = await player(srv, { auth: okX.token });
  // the guests stand west of the wall
  const guests = [];
  for (let i = 0; i < 30; i++) guests.push(await player(srv));
  for (const [i, g] of guests.entries()) { const z = W.z - 3 + (i % 10) * 0.6; g.state(W.x - 2, C.heightAt(W.x - 2, z), z); }
  const XZ = W.z + 25; // far from the pillars: a search there has no corner in reach
  X.state(W.x - 2, C.heightAt(W.x - 2, XZ), XZ);
  H.state(A.x, C.heightAt(A.x, A.z), A.z); await sleep(60);
  // the honest account walks toward the pillar, to 2.5 m before it
  const before = { x: pil.x + dir * 3.5, z: pil.z }, after = { x: pil.x - dir * 3.5, z: pil.z };
  await line(H, A, before, (x, z) => C.heightAt(x, z));
  X.state(W.x - 2.1, C.heightAt(W.x - 2.1, XZ), XZ);
  await sleep(380);
  const poolBefore = I.accountPool ? I.accountPool.budget : null;
  // all the guests step through the wall at once (450 ms and more after their first state)
  for (const [i, g] of guests.entries()) { const z = W.z - 3 + (i % 10) * 0.6; g.state(W.x + 2, C.heightAt(W.x + 2, z), z); }
  await sleep(4); // (the old single pool refilled 30 samples per ms: the steps below follow at once)
  // the clip: straight through the wall, 450+ ms after the previous state (a way round is 70 m)
  X.state(W.x + 2, C.heightAt(W.x + 2, XZ), XZ);
  // the honest turn round the pillar, 450 ms after the state before it (7 m; the way round is 7.5 m)
  H.state(after.x, C.heightAt(after.x, after.z), after.z);
  await sleep(100);
  if (I.accountPool) assert.ok(I.accountPool.budget >= poolBefore - 2 * DETOUR_PROBES, `the accounts' pool: ${poolBefore} -> ${I.accountPool.budget}`);
  const LX = holderPathOf(srv, okX.account.pid), LH = holderPathOf(srv, okH.account.pid);
  assert.equal(LX.fouls.inside, 1, `the clip is a foul (e18e801: unsure ${LX.unsure}, no foul)`);
  assert.deepEqual({ inside: LH.fouls.inside, unsure: LH.unsure }, { inside: 0, unsure: 0 }, 'the honest turn is settled (e18e801: UNVERIFIED-DETOUR)');
  await line(H, after, s, (x, z, last) => (last ? s.y : C.heightAt(x, z)));
  const f = await waitFind(H, s);
  assert.ok(f);
  assert.equal((await pickAnswer(H, f.k)).t, 'got');
  const line1 = rows(reportOf(srv, okH.account.pid)).at(-1);
  assert.ok(!/UNVERIFIED-DETOUR|INSIDE-SOLID/.test(line1), line1);
  // only the scoring connection of a holder searches, a guest only within its address's cap
  const activeSet = [...([...I.guestsByAddr.values()][0] || [])].slice(0, 8);
  const inactive = guests.filter((g) => !activeSet.includes(srv.hub.conns.get(g.w.id)));
  assert.ok(inactive.length >= 22, `${inactive.length} guests past the address's cap`);
  if (I.detourBuckets) for (const g of inactive) assert.equal(I.detourBuckets(srv.hub.conns.get(g.w.id)), null);
  for (const g of guests) await g.close();
  await H.close(); await X.close();
});

// ================================================================= N6-3 / Codex 8 (low): a held reload is no hop
test('N6-3: a reload at the Quad held back inside the cooldown is no hop and no respawn (a note); RECONNECT-HOP is not raised', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'n63@unr.edu');
  const quad = srv.hub.hunt._internals.spawnPoint;
  const s1 = lonely.find((s) => far(s, quad) > 300);
  const F = lonely.find((s) => far(s, s1) > 300 && far(s, quad) > 200);
  const A = await player(srv, { auth: ok.token });
  await walkTo(A, s1);
  const fd = await waitFind(A, s1);
  assert.equal((await pickAnswer(A, fd.k)).t, 'got');
  // a teleport, then a reload 250 ms later: the browser respawns at the Quad, held back at the landing
  A.send({ t: 'tp', to: [F.x, F.z] }); await sleep(20);
  A.state(F.x, F.y, F.z); await sleep(60);
  const land = accepted(srv, A);
  await A.close();
  const B = await player(srv, { auth: ok.token });
  B.state(quad.x, geo.groundFloor(quad.x, quad.z), quad.z); await sleep(80);
  assert.ok(far(accepted(srv, B), quad) > 100 && far(accepted(srv, B), land) < 30, 'held back where the account was, not at the Quad');
  const L = holderPathOf(srv, ok.account.pid);
  assert.deepEqual({ hops: L.hops, respawns: L.respawns, held: L.heldRespawns }, { hops: 0, respawns: 0, held: 1 }, `no hop (e18e801: one of ${L.hopMaxM.toFixed(0)} m)`);
  assert.ok(L.hopSumM < 1, `no hop distance: ${L.hopSumM}`);
  // walk out 26 m and back to F, and pick it: the row carries the note, not RECONNECT-HOP
  const ap = approach(F, 26);
  await line(B, accepted(srv, B), F, (x, z) => geo.groundFloor(x, z));
  await line(B, F, ap, (x, z) => geo.groundFloor(x, z));
  await line(B, ap, F, (x, z, last) => (last ? F.y : geo.groundFloor(x, z)));
  const f2 = await waitFind(B, F);
  assert.ok(f2, 'the find after the travel rule');
  assert.equal((await pickAnswer(B, f2.k)).t, 'got');
  const row = rows(reportOf(srv, ok.account.pid)).at(-1);
  assert.ok(!/RECONNECT-HOP/.test(row), row);
  assert.ok(reportOf(srv, ok.account.pid).lines.some((l) => /held back where the account was/.test(l)));
  await B.close();
});

// ================================================================= Codex 8 (low): a merged guest bag keeps no trail
test('Codex 8 (low): a guest bag merged at a sign-in while a sibling tab plays it leaves no trail behind (its path buffer goes)', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const [s1, s2] = lonely.filter((s) => s);
  const g1 = await player(srv);
  const tok = g1.w.bagToken;
  g1.state(s2.x + 30, C.heightAt(s2.x + 30, s2.z), s2.z); await sleep(60);
  const g2 = await player(srv, { bag: tok });
  await walkTo(g2, s1);
  const f = await waitFind(g2, s1);
  assert.equal((await pickAnswer(g2, f.k)).t, 'got'); // the bag is in the store now
  // more walking on the sibling: its path log holds the points
  for (let i = 0; i < 40; i++) { g2.state(s1.x + (i % 2) * 1.2, s1.y, s1.z); await sleep(40); }
  const key = hsOf(srv, g2).holder.key;
  const tr = srv.hub.hunt._internals.trails;
  assert.ok(tr.get(key)?.path?.pts.length >= 30, 'the guest trail holds the walk');
  const m = g2.frames.length;
  await signIn(g1, 'merge7@unr.edu');
  await g2.nextAfter(m, (x) => x.t === 'hunt' && x.bagToken, 2000);
  assert.equal(tr.has(key), false, `the retired bag's trail is gone (e18e801: ${tr.get(key)?.path?.pts.length} points kept)`);
  await g1.close(); await g2.close();
});

// ================================================================= the detour's cost (measured, SAFETY §11.5)
test('detour cost: one search is at most DETOUR_PROBES samples and a few ms; the pools bound the server\'s share (measured)', () => {
  let seed = 11;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const tall = geo.list.filter((s) => { const [x0, z0, x1, z1] = s.bb; return s.y1 - C.heightAt((x0 + x1) / 2, (z0 + z1) / 2) > 3; });
  let worst = 0, worstMs = 0, n = 0, totalMs = 0, totalProbes = 0, unsure = 0, found = 0, none = 0;
  const DTS = [450, 1200, 3000, 6000], byDt = DTS.map(() => ({ n: 0, unsure: 0 }));
  for (const s of tall) for (let k = 0; k < 4; k++) {
    const [x0, z0, x1, z1] = s.bb, cx = x0 + (x1 - x0) * rnd(), cz = z0 + (z1 - z0) * rnd(), a = rnd() * Math.PI * 2;
    const ax = cx - Math.cos(a) * 9, az = cz - Math.sin(a) * 9, bx = cx + Math.cos(a) * 9, bz = cz + Math.sin(a) * 9;
    const ya = geo.floorAt(ax, az, C.heightAt(ax, az) + 0.1), yb = geo.floorAt(bx, bz, C.heightAt(bx, bz) + 0.1);
    if (geo.insideAt(ax, az, ya) || geo.insideAt(bx, bz, yb)) continue;
    const g = new VerticalGuard(geo);
    g.anchor(0, null, { sup: { t: 0, y: ya, floor: ya }, prev: { t: 0, x: ax, y: ya, z: az, above: 0, supported: true } });
    const t1 = performance.now();
    const r = g.step(DTS[k], { x: bx, y: yb, z: bz });
    const ms = performance.now() - t1;
    if (!r.probes) continue;
    n++; totalMs += ms; totalProbes += r.probes;
    worstMs = Math.max(worstMs, ms); worst = Math.max(worst, r.probes);
    if (r.unsure) unsure++; else if (r.foul) none++; else found++;
    byDt[k].n++; if (r.unsure) byDt[k].unsure++;
  }
  assert.ok(worst <= DETOUR_PROBES, `at most ${DETOUR_PROBES} samples per state: ${worst}`);
  const usPer = (totalMs * 1000) / totalProbes;
  const rate = (V.DETOUR_ACCOUNT_RATE ?? 0) + (V.DETOUR_GUEST_RATE ?? 0);
  console.log(`detour cost: ${n} searches (blocked one-burst steps through the campus's tall solids after 0.45..6 s): worst ${worst} samples, ${worstMs.toFixed(2)} ms; mean ${(totalMs / n).toFixed(2)} ms, ${usPer.toFixed(2)} us per sample; found ${found}, none ${none}, unsure ${unsure}; pools ${rate} samples/s -> ${((rate * usPer) / 1e4).toFixed(1)}% of one core at the mean cost, ${((rate * worstMs) / worst / 10).toFixed(1)}% at the worst search's; unsure by gap: ${DTS.map((dt, k) => `${dt} ms ${byDt[k].unsure}/${byDt[k].n}`).join(', ')}`);
});
