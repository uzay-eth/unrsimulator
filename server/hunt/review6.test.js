// Regression tests for the fifth Neon review and the seventh Codex review of the hunt server, both at c29d579
// (docs/hunt/review-hunt-neon-5.md N5-1..N5-6, docs/hunt/review-hunt-codex-7.md B1..B4 and the non-blocking note),
// fixed by HF6. Each attack test replays the reviewer's case (live against a real server, or against the path checks
// with the shipped geometry) and fails on c29d579; the honest-play tests drive the real client controller.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { huntServer, player, signIn, spots, sleep, walkTo, fakeClock } from './testkit.js';
import { until } from '../core/testkit.js';
import { campus } from '../ambient/sim/index.js';
import { stadiumSurface } from './stadium.js';
import { accountReport } from './report.js';
import * as V from './vertical.js';
import { createGeometry, defaultGeometry } from './geometry.js';
import { H_BUDGET_MAX } from '../core/movement.js';
import { MAX_SPEED, TELEPORT_COOLDOWN_MS } from '../../shared/protocol.js';

// imported as a namespace so the file also loads against c29d579 (where these tests must fail, not crash)
const { VerticalGuard } = V;
const DETOUR_PROBES = V.DETOUR_PROBES ?? 0, DETOUR_POOL_RATE = V.DETOUR_POOL_RATE ?? 0;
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
const holderOf = (srv, pid) => srv.hub.hunt._internals.holders.get(`a:${pid}`);
const holderPathOf = (srv, pid) => srv.hub.hunt._internals.holderPath(holderOf(srv, pid));
const rows = (r) => r.lines.filter((l) => /^\s+\d{4}-\d\d-\d\d /.test(l));
const storedRows = (srv, pid) => srv.hub.hunt.store.db.prepare('SELECT * FROM pickups WHERE holder = (SELECT id FROM holders WHERE pid = ?) ORDER BY id').all(pid).map((r) => ({ ...r, p: JSON.parse(r.path) }));
const youCount = (c) => c.count((m) => m.t === 'you');
async function account(srv, email) {
  const c0 = await player(srv);
  const ok = await signIn(c0, email);
  await c0.close();
  return ok;
}
// the two halves of a sign-in (the dev code echo), so a test can time the second
async function authStart(c, email) {
  const n = c.frames.length;
  c.send({ t: 'auth_start', email });
  const f = await c.nextAfter(n, (m) => m.t === 'auth' && (m.state === 'code_sent' || m.state === 'error'));
  assert.equal(f.state, 'code_sent');
  return f.code;
}
async function authCode(c, email, code) {
  const n = c.frames.length;
  c.send({ t: 'auth_code', email, code });
  const f = await c.nextAfter(n, (m) => m.t === 'auth' && (m.state === 'signed_in' || m.state === 'error'));
  assert.equal(f.state, 'signed_in');
  return f;
}
function worldOf(lx, lz) {
  const o = S.toLocal(0, 0), ex = S.toLocal(1, 0), ez = S.toLocal(0, 1);
  const a = ex[0] - o[0], b = ez[0] - o[0], c = ex[1] - o[1], d = ez[1] - o[1];
  const det = a * d - b * c, rx = lx - o[0], rz = lz - o[1];
  return [(d * rx - b * rz) / det, (-c * rx + a * rz) / det];
}
const loc = (s) => S.toLocal(s.x, s.z);
const feathers = T.spots.filter((s) => s.kind === 'feather');
// a clear approach of `from` metres to spot s
function approach(s, from = 24) {
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]) {
    const x = s.x + dx * from, z = s.z + dz * from;
    if (!C.inside(x, z) && C.segmentClear(x, z, s.x, s.z, 0.5)) return { x, z, dx, dz };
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
const terr = (x, z) => geo.groundFloor(x, z);
// the states of a glide from a to b at `over` metres above the floor under it, `step` metres every 100 ms
function glide(a, b, { over = 0.6, step = 1.4, t0 = 0, yAt = null } = {}) {
  const n = Math.max(1, Math.ceil(far(a, b) / step)), out = [];
  for (let i = 1; i <= n; i++) {
    const x = a.x + (b.x - a.x) * (i / n), z = a.z + (b.z - a.z) * (i / n);
    out.push([t0 + i * 100, x, (yAt ? yAt(x, z) : geo.floorAt(x, z, C.heightAt(x, z) + 0.1)) + over, z]);
  }
  return out;
}
// the path checks as server/hunt/index.js runs them: every foul is a jump (a fresh anchor, the support at the spawn
// floor). -> {rs, fouls, earned: states on a floor at least `high` that counted as supported}
function serverRun(G, states, { resume = null, high = Infinity } = {}) {
  const g = new VerticalGuard(G);
  const [t0, x0, y0, z0] = states[0];
  g.anchor(t0, { x: x0, y: y0, z: z0 }, resume);
  const rs = [];
  let earned = 0;
  for (const [t, x, y, z] of states.slice(1)) {
    const r = g.step(t, { x, y, z });
    rs.push(r);
    if (r.foul) g.anchor(t, { x, y, z });
    else if (r.supported && y >= high) earned++;
  }
  return { rs, fouls: rs.filter((r) => r.foul).length, earned, g };
}
const fouls = (rs) => rs.filter((r) => r.foul).map((r) => r.foul);
function guardRun(g, states, { resume = null } = {}) {
  const [t0, x0, y0, z0] = states[0];
  g.anchor(t0, { x: x0, y: y0, z: z0 }, resume);
  return states.slice(1).map(([t, x, y, z]) => g.step(t, { x, y, z }));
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
async function flatWorld(colliders) {
  const { Collision, Controller } = await clientParts();
  const col = new Collision();
  for (const c of colliders) col.add(c);
  const ctx = { world: { meta: { bounds: { minX: -500, maxX: 500, minZ: -500, maxZ: 500 } } }, heightAt: () => 0, events: new EventTarget() };
  const solids = colliders.map((c) => ({ pts: boxPts(c), y0: c.y0, y1: c.y1 }));
  return { ctx, col, Controller, geo: createGeometry({ heightAt: () => 0, solids }) };
}
function boxPts(c) {
  const hw = c.w / 2, hd = c.d / 2;
  return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([u, v]) => [c.x + u, c.z + v]);
}
// drive the controller through waypoints at 60 fps -> every frame [t ms, x, y, z]
function frames(c, pts, { run = false, jumpEvery = 0, maxMs = 20000, local = false } = {}) {
  let wi = 0, n = 0;
  const out = [[0, c.x, c.y, c.z]];
  const inp = { move: () => ({ x: 0, y: 1, analog: 1 }), running: () => run, consumeJump: () => jumpEvery > 0 && ++n % jumpEvery === 0, consumeBike: () => false, consumeHorse: () => false };
  for (let f = 0; f <= Math.round(maxMs / (1000 / 60)) && wi < pts.length; f++) {
    const [tx, tz] = local ? worldOf(...pts[wi]) : pts[wi];
    if (Math.hypot(tx - c.x, tz - c.z) < 0.5) { wi++; f--; continue; }
    c.update(1 / 60, inp, Math.atan2(-(tz - c.z), tx - c.x));
    out.push([(f + 1) * (1000 / 60), c.x, c.y, c.z]);
  }
  return out;
}

// ================================================================= N5-1 (HIGH): no altitude carried
const A1 = { x: -140, z: -645 }; // Neon's start on the north-campus bank, 48.1 m
test('N5-1 (1A): a glide 0.6 m over the ground from the north-campus bank, then straight up the stadium\'s sheer north end onto the west top row: fouls, no support up there', () => {
  const [wx, wz] = worldOf(-44.5, -60), [tx, tz] = worldOf(-44.5, -58);
  const top = geo.floorAt(tx, tz, 48);
  const y0 = geo.groundFloor(A1.x, A1.z);
  assert.ok(y0 > top + 0.5 && C.heightAt(wx, wz) < top - 10, `the bank (${y0}) is above the top row (${top}), the wall foot 12 m below it`);
  const st = [[0, A1.x, y0, A1.z], ...glide(A1, { x: wx, z: wz })];
  const tEnd = st.at(-1)[0];
  st.push([tEnd + 220, tx, top, tz], [tEnd + 320, tx, top, tz + 0.5], [tEnd + 420, tx, top, tz + 1]);
  const r = serverRun(geo, st, { high: top - 1 });
  assert.ok(r.fouls > 0, 'the glide and the pop are fouls (c29d579: none)');
  assert.equal(r.earned, 0, 'no state on the top row is supported (c29d579: the pop earned 47.15 m)');
});

test('N5-1 (1A, live): the same glide and pop, then the walk to the west top row\'s feathers: no feather is sent or scored', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'n51a@unr.edu');
  const a = await player(srv, { auth: ok.token });
  const [wx, wz] = worldOf(-44.5, -60);
  a.state(A1.x, geo.groundFloor(A1.x, A1.z), A1.z); await sleep(60);
  for (const [, x, y, z] of glide(A1, { x: wx, z: wz })) { a.state(x, y, z); await sleep(100); }
  const west = feathers.filter((f) => loc(f)[0] < 0).sort((p, q) => loc(p)[1] - loc(q)[1]);
  assert.ok(west.length >= 1, 'feathers on the west top row');
  const top = (x, z) => geo.floorAt(x, z, 48);
  let [lx, lz] = [-44.5, -58];
  { const [x, z] = worldOf(lx, lz); a.state(x, top(x, z), z); await sleep(220); }
  const got = [], seen = [];
  for (const f of west) {
    const [flx, flz] = loc(f);
    const n = Math.max(1, Math.ceil(Math.hypot(flx - lx, flz - lz) / 1.4));
    for (let i = 1; i <= n; i++) {
      const [x, z] = worldOf(lx + (flx - lx) * (i / n), lz + (flz - lz) * (i / n));
      a.state(x, i === n ? f.y : top(x, z), z); await sleep(100);
    }
    [lx, lz] = [flx, flz];
    await sleep(150);
    const fd = a.findAt(f);
    if (fd) { seen.push(f.id); if ((await pickAnswer(a, fd.k)).t === 'got') got.push(f.id); }
  }
  assert.deepEqual(got, [], `scored ${got.join(', ')} (c29d579: 3/3 feathers)`);
  assert.deepEqual(seen, [], 'no feather was even sent');
  await a.close();
});

test('N5-1 (1B): five "unreachable" roofs (w354410023 and the landmark tops at 45.5, 56.2, 59.6, 60.7 m): a glide in from a higher support and a pop onto the roof earn nothing', () => {
  const picks = [geo.list.find((s) => s.id === 'w354410023'), ...[45.5, 56.2, 59.6, 60.7].map((y) => geo.list.find((s) => s.kind === 'landmark' && Math.abs(s.y1 - y) < 0.06 && s.pts))];
  let tested = 0;
  for (const roof of picks) {
    assert.ok(roof, 'the roof is in the shipped geometry');
    const cx = roof.pts.reduce((v, p) => v + p[0], 0) / roof.pts.length, cz = roof.pts.reduce((v, p) => v + p[1], 0) / roof.pts.length;
    // a direction where the roof's foot is open ground and a 30 m glide toward it is clear
    let done = false;
    for (let k = 0; k < 16 && !done; k++) {
      const a = (k * Math.PI) / 8, dx = Math.cos(a), dz = Math.sin(a);
      let e = 0;
      while (e < 200 && geo.solidsAt(cx + dx * e, cz + dz * e).includes(roof)) e += 0.25;
      const foot = { x: cx + dx * (e + 1.2), z: cz + dz * (e + 1.2) }, start = { x: cx + dx * (e + 31), z: cz + dz * (e + 31) };
      const on = { x: cx + dx * Math.max(0, e - 1.5), z: cz + dz * Math.max(0, e - 1.5) };
      if (geo.floorAt(on.x, on.z, roof.y1 + 0.1) !== roof.y1) continue;
      const path = glide(start, foot, { t0: 2000 });
      if (path.some(([, x, y, z]) => geo.insideAt(x, z, y) || y > roof.y1 - 4)) continue;
      // the support carried in: a floor 1 m above the roof, left 2 s before the glide began (a hill, a stand)
      const sy = roof.y1 + 1;
      const resume = { sup: { t: 0, y: sy, floor: sy }, prev: { t: 2000, x: start.x, y: path[0][2], z: start.z, above: 0.6, supported: false } };
      const tEnd = path.at(-1)[0];
      const st = [[2000, start.x, path[0][2], start.z], ...path, [tEnd + 220, on.x, roof.y1, on.z], [tEnd + 320, on.x + dx * -0.3, roof.y1, on.z + dz * -0.3]];
      const r = serverRun(geo, st, { resume, high: roof.y1 - 0.5 });
      assert.ok(r.fouls > 0 && r.earned === 0, `${roof.id || roof.y1}: fouls ${r.fouls}, supported on the roof ${r.earned} (c29d579: none and earned)`);
      done = true; tested++;
    }
    assert.ok(done, `a clear approach to ${roof.id || roof.y1}`);
  }
  assert.equal(tested, 5);
});

test('N5-1 (1C, 1D): a 500 m skim over a chasm at 1.95 m (and at 1.4 m) and a glide up a sheer 3.0 m wall in two 1.2 m steps are fouls', () => {
  // 1C: an 8.2 m roof, the chasm (terrain 0), an 8.49 m roof 500 m on
  const G = createGeometry({ heightAt: () => 0, solids: [{ pts: [[-20, -10], [0, -10], [0, 10], [-20, 10]], y0: 0, y1: 8.2 }, { pts: [[501, -10], [530, -10], [530, 10], [501, 10]], y0: 0, y1: 8.49 }] });
  for (const over of [1.95, 1.4]) {
    // off the roof at 15 m/s, down at gravity to the skim height (no faster: not a FAST-FALL), then level
    const st = [[0, -1, 8.2, 0]];
    for (let x = 0.5, t = 100; x <= 500; x += 1.5, t += 100) st.push([t, x, Math.max(over, 8.2 - 12 * (t / 1000) ** 2), 0]);
    st.push([st.at(-1)[0] + 100, 502, 8.49, 0]);
    const r = serverRun(G, st, { resume: { sup: { t: 0, y: 8.2, floor: 8.2 }, prev: { t: 0, x: -1, y: 8.2, z: 0, above: 0, supported: true } }, high: 8 });
    const first = r.rs.findIndex((x) => x.foul);
    assert.ok(first >= 0 && st[first + 1][1] < 60, `skim at ${over} m: the first foul ${first >= 0 ? `at x ${st[first + 1][1]}` : 'never'} (c29d579: none in 500 m)`);
    assert.ok(r.rs[first].foul === 'rise', `a rise no jump explains, not a fast fall: ${r.rs[first].foul}`);
    assert.equal(r.earned, 0, 'the far roof is no support');
  }
  // 1D: a 4 m hill falling to flat ground, a sheer 3.0 m solid 40 m on; glide at +0.6, then up in two 1.2 m steps
  const hill = (x) => (x < 0 ? 4 : x < 20 ? 4 - x * 0.2 : 0);
  const W = createGeometry({ heightAt: (x) => hill(x), solids: [{ pts: [[40, -5], [46, -5], [46, 5], [40, 5]], y0: 0, y1: 3.0 }] });
  const st = [[0, -2, 4, 0]];
  for (let x = -0.6, t = 100; x <= 39.5; x += 1.4, t += 100) st.push([t, x, hill(x) + 0.6, 0]);
  const tE = st.at(-1)[0];
  st.push([tE + 100, 39.7, 1.8, 0], [tE + 200, 40.6, 3.0, 0], [tE + 300, 41.2, 3.0, 0]);
  const r = serverRun(W, st, { high: 2.9 });
  assert.ok(r.fouls > 0 && r.earned === 0, `the 3.0 m wall: fouls ${r.fouls}, supported on it ${r.earned} (c29d579: 0 fouls, support at 3 m)`);
});

test('N5-1 honest: the real controller on the stands and the campus, at the client\'s cadence (83, 100, 116 ms): no foul', async () => {
  const { ctx, col, Controller } = await clientWorld();
  const [fxw, fzw] = worldOf(-44.5, 0);
  const side = -1, flx = -44.5;
  void fxw; void fzw;
  const onTop = (lx, lz) => { const c = new Controller(ctx, col); const [x, z] = worldOf(lx, lz); c.place(x, z, 0); c.x = x; c.z = z; c.y = Math.max(C.heightAt(x, z), col.topUnder(x, z, 1e9)); return c; };
  const scen = [];
  for (const mode of ['walk', 'bike', 'horse']) for (const je of [2, 7, 0]) {
    scen.push([`hop down the rows (${mode}, jump ${je})`, () => { const c = onTop(flx + side * 2.5, 0); if (mode !== 'walk') c.setMode(mode); return frames(c, [[side * 3, 0]], { run: true, jumpEvery: je, maxMs: 6000, local: true }); }, true]);
    scen.push([`down the rows across (${mode}, jump ${je})`, () => { const c = onTop(flx + side * 2.5, -20); if (mode !== 'walk') c.setMode(mode); return frames(c, [[side * 3, 10]], { run: true, jumpEvery: je, maxMs: 8000, local: true }); }, true]);
    scen.push([`up the aisle (${mode}, jump ${je})`, () => { const c = new Controller(ctx, col); const [x, z] = worldOf(side * 6, 0); c.place(x, z, 0); if (mode !== 'walk') c.setMode(mode); return frames(c, [[flx, 0]], { run: true, jumpEvery: je, maxMs: 12000, local: true }); }, false]);
  }
  const quad = world.places.find((p) => p.name.toLowerCase().includes('the quad'));
  for (let k = 0; k < 8; k++) for (const mode of ['walk', 'bike']) {
    const a = (k * Math.PI) / 4;
    scen.push([`from the Quad ${k} (${mode})`, () => { const c = new Controller(ctx, col); c.place(quad.x, quad.z, 0); if (mode !== 'walk') c.setMode(mode); return frames(c, [[quad.x + Math.cos(a) * 120, quad.z + Math.sin(a) * 120]], { run: true, jumpEvery: 2, maxMs: 15000 }); }, false]);
  }
  const bad = [];
  let n = 0;
  for (const [name, mk, onSurf] of scen) {
    const fr = mk();
    for (const [st, off] of [[5, 0], [6, 0], [6, 3], [7, 2]]) {
      const s = [fr[0]];
      for (let i = 1 + off; i < fr.length; i += st) s.push(fr[i]);
      const g = new VerticalGuard(geo);
      const [t0, x0, y0, z0] = s[0];
      if (onSurf) g.anchor(t0, null, { sup: { t: t0, y: y0, floor: geo.floorAt(x0, z0, y0) }, prev: { t: t0, x: x0, y: y0, z: z0, above: 0, supported: true } });
      else g.anchor(t0, { x: x0, y: y0, z: z0 });
      n++;
      for (const [tt, x, y, z] of s.slice(1)) { const r = g.step(tt, { x, y, z }); if (r.foul) { bad.push(`${name} every ${st} frames: ${r.foul} at ${tt.toFixed(0)} ms`); break; } }
    }
  }
  assert.deepEqual(bad, [], `${bad.length} of ${n} honest traces fouled`);
  console.log(`honest: ${n} traces (${scen.length} routes x 4 samplings), no foul`);
});

// ================================================================= N5-2 / Codex B1 (HIGH): session replacements conserve credit
test('N5-2 (2A) / Codex B1: replacing tabs renews no burst: sprints chained through replacing tabs stay within one connection\'s legal travel', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'n52a@unr.edu');
  const s = lonely.find((x) => approach(x, 80));
  const ap = approach(s, 80);
  const along = (k) => ({ x: s.x + ap.dx * k, z: s.z + ap.dz * k });
  const Q = [along(80), along(61), along(42), along(23)];
  const T0 = await player(srv, { auth: ok.token });
  T0.state(Q[0].x, terr(Q[0].x, Q[0].z), Q[0].z); await sleep(60);
  await sleep(1300); // burst full
  const sprint = async (c, a, b) => { for (let i = 1; i <= 8; i++) { const x = a.x + (b.x - a.x) * (i / 8), z = a.z + (b.z - a.z) * (i / 8); c.state(x, terr(x, z), z); await sleep(2); } await sleep(25); };
  const t0 = Date.now();
  await sprint(T0, Q[0], Q[1]);
  const p1 = accepted(srv, T0);
  const T2 = await player(srv, { auth: ok.token }); // replaces T0 where T0 ended (no hop)
  assert.deepEqual(await T0.next((m) => m.t === 'session_replaced', 2000), { t: 'session_replaced' });
  assert.equal(await T0.closedP, 4001);
  T2.state(p1.x, terr(p1.x, p1.z), p1.z); await sleep(20);
  await sprint(T2, p1, Q[2]);
  const p2 = accepted(srv, T2);
  const T1 = await player(srv, { auth: ok.token }); // replaces T2 where T2 ended
  assert.deepEqual(await T2.next((m) => m.t === 'session_replaced', 2000), { t: 'session_replaced' });
  assert.equal(await T2.closedP, 4001);
  T1.state(p2.x, terr(p2.x, p2.z), p2.z); await sleep(20);
  await sprint(T1, p2, Q[3]);
  const el = (Date.now() - t0) / 1000;
  const end = accepted(srv, T1);
  const moved = far(end, Q[0]);
  assert.ok(moved <= H_BUDGET_MAX + MAX_SPEED * el + 1, `the holder moved ${moved.toFixed(1)} m in ${el.toFixed(2)} s (c29d579: ~57 m, one fresh burst per tab)`);
  assert.ok(youCount(T1) >= 1, 'the last tab\'s sprint was corrected');
  await T1.close();
});

test('N5-2 (2B): rapid replacing tabs across campus inside the holder\'s cooldown warp nobody: each successor is moved back to the holder\'s place', async (t) => {
  // the hunt's clock stands still (fakeClock): the six replacements are inside the holder's 2 s teleport cooldown
  // however long a loaded machine takes for them (it took 2060 ms at load 100, and the test went red on its premise).
  // The hub's movement keeps the real clock: el below still bounds how far a tab may legally walk.
  const clock = fakeClock();
  const srv = await huntServer(t, { season: active(), clock });
  const ok = await account(srv, 'n52b@unr.edu');
  const P = [lonely[0]];
  for (const s of lonely) if (P.length < 7 && P.every((q) => far(q, s) > 200)) P.push(s);
  assert.equal(P.length, 7);
  let cur = await player(srv, { auth: ok.token });
  cur.state(P[0].x, P[0].y, P[0].z); await sleep(60);
  const t0 = Date.now(), h0 = clock.now();
  let first = null;
  for (let i = 1; i < 7; i++) {
    const next = await player(srv, { auth: ok.token });
    assert.deepEqual(await cur.next((m) => m.t === 'session_replaced', 2000), { t: 'session_replaced' });
    assert.equal(await cur.closedP, 4001);
    next.state(P[i].x, P[i].y, P[i].z); await sleep(40);
    // first jump starts the holder's cooldown: read where it landed once the server has it, not after a fixed 40 ms
    if (i === 1) first = await until(() => { const p = accepted(srv, next); return p && far(p, P[1]) < 1 && { ...p }; }, 'the first jump landed');
    cur = next;
  }
  const el = Date.now() - t0;
  assert.ok(clock.now() - h0 < TELEPORT_COOLDOWN_MS, `all inside one cooldown on the hunt's clock (${clock.now() - h0} ms)`);
  const end = accepted(srv, cur);
  const maxLegal = H_BUDGET_MAX + MAX_SPEED * (el / 1000) + 1;
  assert.ok(far(end, first) <= maxLegal, `no warps across 6 replacements: moved ${far(end, first).toFixed(1)} m (legal <= ${maxLegal.toFixed(1)} m)`);
  assert.ok(far(end, P[6]) > 150, `not warped to P[6] (${far(end, P[6]).toFixed(0)} m away)`);
  assert.ok(youCount(cur) >= 1, 'moved back (a correction)');
  await cur.close();
});

// ================================================================= N5-4 (MEDIUM): no stale time, no surviving tp
test('N5-4 (a): a sign-in writes the place at the time of the sign-in: a second guest 60 m away signing in inside the cooldown is moved back too', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'n54a@unr.edu');
  const P = lonely[0], Q = lonely.find((s) => far(s, P) > 400 && approach(s, 60));
  const R1 = lonely.find((s) => far(s, P) > 300 && far(s, Q) > 300);
  const q60 = approach(Q, 60);
  const a = await player(srv, { auth: ok.token });
  a.state(P.x, P.y, P.z); await sleep(60);
  const g1 = await player(srv), g2 = await player(srv);
  g1.state(R1.x, R1.y, R1.z); g2.state(q60.x, terr(q60.x, q60.z), q60.z);
  const c1 = await authStart(g1, 'n54a@unr.edu');
  await sleep(3000); // both guests stand idle
  a.send({ t: 'tp', to: [Q.x, Q.z] }); await sleep(20);
  a.state(Q.x, Q.y, Q.z); await sleep(30);
  const t0 = Date.now();
  await authCode(g1, 'n54a@unr.edu', c1); await sleep(20);
  assert.ok(far(accepted(srv, g1), Q) < 1, 'the first guest is moved to the account\'s place');
  await authCode(g2, 'n54a@unr.edu', await authStart(g2, 'n54a@unr.edu')); await sleep(30); // (one code per address at a time)
  assert.ok(Date.now() - t0 < TELEPORT_COOLDOWN_MS - 300, 'inside the cooldown');
  assert.ok(far(accepted(srv, g2), Q) < 1, `the second guest, 60 m away, is moved back too: ${far(accepted(srv, g2), Q).toFixed(1)} m (c29d579: 3 s of phantom reach kept it there)`);
  assert.ok(youCount(g2) >= 1);
  await a.close(); await g1.close(); await g2.close();
});

test('N5-4 (b): a guest\'s tp reserved before any state is void after it signs in inside the account\'s cooldown', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'n54b@unr.edu');
  const P = lonely[0], Q = lonely.find((s) => far(s, P) > 400), R = lonely.find((s) => far(s, P) > 300 && far(s, Q) > 300);
  const Sx = lonely.find((s) => far(s, R) > 200 && far(s, Q) > 200 && far(s, P) > 200);
  const a = await player(srv, { auth: ok.token });
  a.state(P.x, P.y, P.z); await sleep(60);
  const g = await player(srv);
  const code = await authStart(g, 'n54b@unr.edu');
  const n = g.frames.length;
  g.send({ t: 'tp', to: [R.x, R.z] }); // a guest tp before any state: accepted (no cooldown yet)
  await sleep(40);
  assert.equal(g.frames.slice(n).filter((m) => m.t === 'err').length, 0);
  a.send({ t: 'tp', to: [Q.x, Q.z] }); await sleep(20);
  a.state(Q.x, Q.y, Q.z); await sleep(30); // the account's teleport: its cooldown runs
  const t0 = Date.now();
  await authCode(g, 'n54b@unr.edu', code); // replaces a (single-session newest-wins)
  assert.deepEqual(await a.next((m) => m.t === 'session_replaced', 2000), { t: 'session_replaced' });
  assert.equal(await a.closedP, 4001);
  g.state(Sx.x, Sx.y, Sx.z); await sleep(40); // g's first state after sign-in: held back at Q
  g.state(R.x, R.y, R.z); await sleep(40); // ... and the reserved landing is void
  assert.ok(Date.now() - t0 < TELEPORT_COOLDOWN_MS, 'inside the account\'s cooldown');
  assert.ok(far(accepted(srv, g), R) > 25, `the reservation did not land: ${far(accepted(srv, g), R).toFixed(0)} m from it (c29d579: landed)`);
  await g.close();
});

// ================================================================= N5-3 (MEDIUM) and Codex (low): respawns and tab teleports
test('N5-3: a reload at the Quad held back inside the cooldown is no respawn; a landing starts the holder\'s teleport cooldown; the gap is flagged', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'n53@unr.edu');
  const quad = srv.hub.hunt._internals.spawnPoint;
  const s1 = lonely.find((s) => far(s, quad) > 300 && approach(s));
  const F = lonely.find((s) => far(s, s1) > 300 && far(s, quad) > 200);
  const A = await player(srv, { auth: ok.token });
  await walkTo(A, s1);
  const fd = await waitFind(A, s1);
  assert.equal((await pickAnswer(A, fd.k)).t, 'got');
  A.send({ t: 'tp', to: [F.x, F.z] }); await sleep(20);
  A.state(F.x, F.y, F.z); await sleep(40); // the holder's teleport landing: cooldown starts
  const Cn = await player(srv, { auth: ok.token }); // replaces A
  assert.deepEqual(await A.next((m) => m.t === 'session_replaced', 2000), { t: 'session_replaced' });
  assert.equal(await A.closedP, 4001);
  Cn.state(quad.x, geo.groundFloor(quad.x, quad.z), quad.z); await sleep(60); // a reload inside the cooldown
  assert.ok(far(accepted(srv, Cn), quad) > 100, 'held back where the account is');
  const L = holderPathOf(srv, ok.account.pid);
  assert.deepEqual({ respawns: L.respawns, far: L.farRespawns, tps: L.tps }, { respawns: 0, far: 0, tps: 1 }, 'no respawn; the teleport landing counted');
  // the row a pickup now would store, after a gap from the previous pickup no legal travel covers: flagged
  const p = (L.snap || L.cut).call(L, Date.now(), accepted(srv, Cn));
  const fake = { db: { prepare: () => ({ all: () => [
    { id: 1, ts: 1000, spot: 'a', kind: 'leaf', points: 1, scored: 1, path: JSON.stringify({ distM: 0, ms: 0 }), conn: 'c#1', x: 0, z: 0 },
    { id: 2, ts: 3000, spot: 'b', kind: 'leaf', points: 1, scored: 1, path: JSON.stringify(p), conn: 'c#2', x: 300, z: 0 },
  ] }) }, q: { score: { get: () => null } } };
  const row = rows(accountReport(fake, { id: 1, pid: 'p', name: 'n', created: 0, last_seen: 0, points: 2 })).at(-1);
  assert.ok(/TELEPORT-GAP|IMPOSSIBLE-GAP/.test(row), row);
  await Cn.close();
});

test('Codex 7 (low): a first-ever spawn at the Quad is a spawn, not a reload', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'firstquad@unr.edu');
  const quad = srv.hub.hunt._internals.spawnPoint;
  const a = await player(srv, { auth: ok.token });
  a.state(quad.x, geo.groundFloor(quad.x, quad.z), quad.z); await sleep(80);
  const L = holderPathOf(srv, ok.account.pid);
  assert.equal(L.spawns, 1);
  assert.equal(L.respawns, 0, 'no reload (c29d579: one)');
  await a.close();
});

// ================================================================= N5-5 / Codex B3: sign-out and merge
test('N5-5 / Codex B3: after a sign-out, and on a sibling tab after a guest bag merges, finds come back after the travel rule (no reload)', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'n55@unr.edu');
  const [s1, s2, s3] = lonely.filter((s) => approach(s));
  // sign-out
  const a = await player(srv, { auth: ok.token });
  await walkTo(a, s1);
  assert.ok(await waitFind(a, s1), 'signed in, the find is there');
  const n = a.frames.length;
  a.send({ t: 'auth_logout' });
  await a.nextAfter(n, (m) => m.t === 'hunt' && m.bagToken, 2000);
  const ap = approach(s1);
  await line(a, s1, ap, terr); await line(a, ap, s1, (x, z, last) => (last ? s1.y : terr(x, z)));
  const f1 = await waitFind(a, s1);
  assert.ok(f1, 'the guest bag gets finds again after 24 m (c29d579: never, until a reload)');
  assert.equal((await pickAnswer(a, f1.k)).t, 'got');
  await a.close();
  // a guest bag in two tabs; one signs in (the bag merges), the other gets a new bag of its own and keeps playing
  const g1 = await player(srv);
  const tok = g1.w.bagToken;
  assert.ok(tok, 'a guest bag token');
  g1.state(s3.x + 30, terr(s3.x + 30, s3.z), s3.z); await sleep(60);
  const g2 = await player(srv, { bag: tok });
  await walkTo(g2, s2);
  const f2 = await waitFind(g2, s2);
  assert.equal((await pickAnswer(g2, f2.k)).t, 'got'); // the bag exists in the store now
  const m = g2.frames.length;
  await signIn(g1, 'n55@unr.edu');
  await g2.nextAfter(m, (x) => x.t === 'hunt' && x.bagToken, 2000);
  // its new bag has not taken s2: 24 m out and back (the travel rule from where it is)
  const ap2 = approach(s2);
  await line(g2, s2, ap2, terr); await line(g2, ap2, s2, (x, z, last) => (last ? s2.y : terr(x, z)));
  let f3 = null;
  for (const f of g2.frames.slice(m)) if (f.t === 'finds') for (const x of f.add) if (near(x, s2)) f3 = x;
  assert.ok(f3, 'the sibling tab gets finds on its new bag (c29d579: never)');
  assert.equal((await pickAnswer(g2, f3.k)).t, 'got');
  await g1.close(); await g2.close();
});

// ================================================================= Codex B2: two corners
test('Codex B2: a run round two corners of a building, reported at its ends only, is no foul; too fast for the way round still is', async () => {
  const W = await flatWorld([{ type: 'box', x: 0, z: 0, w: 18, d: 12, y0: 0, y1: 8 }]);
  const c = new W.Controller(W.ctx, W.col);
  c.place(-9.6, 0, 0);
  const fr = frames(c, [[-9.6, 6.7], [9.6, 6.7], [9.6, 0]]);
  assert.ok(Math.hypot(fr.at(-1)[1] - 9.6, fr.at(-1)[3]) < 0.6, 'arrived');
  const dense = fr.filter((_, i) => i % 6 === 0).concat([fr.at(-1)]);
  assert.deepEqual(fouls(guardRun(new VerticalGuard(W.geo), dense)), [], 'every 100 ms');
  assert.deepEqual(fouls(guardRun(new VerticalGuard(W.geo), [fr[0], fr.at(-1)])), [], `the ends only, ${fr.at(-1)[0].toFixed(0)} ms apart (c29d579: inside)`);
  // the same ends 1.2 s apart: 21.6 m of travel, the way round is 31 m
  assert.deepEqual(fouls(guardRun(new VerticalGuard(W.geo), [[0, -9.6, 0, 0], [1200, 9.6, 0, 0]])), ['inside']);
  // through it in 100 ms, and a wall too long to go round in the time
  assert.deepEqual(fouls(guardRun(new VerticalGuard(W.geo), [[0, -9.6, 0, 0], [100, 9.6, 0, 0]])), ['inside']);
  const W2 = createGeometry({ heightAt: () => 0, solids: [{ pts: [[-0.5, -20], [0.5, -20], [0.5, 20], [-0.5, 20]], y0: 0, y1: 8 }] });
  assert.deepEqual(fouls(guardRun(new VerticalGuard(W2), [[0, -2, 0, 0], [1000, 2, 0, 0]])), ['inside']);
});

// ================================================================= N5-6 (LOW): detours over floor only, bounded work
test('N5-6: a detour never passes over empty space; the work per state and per server is bounded (measured)', async () => {
  // a 2 m bridge at 10 m over empty ground, a wall across its full width: no way round over a floor
  const deck = { pts: [[-20, -1], [20, -1], [20, 1], [-20, 1]], y0: 9, y1: 10 };
  const wall = { pts: [[-0.5, -1], [0.5, -1], [0.5, 1], [-0.5, 1]], y0: 10, y1: 18 };
  const B = createGeometry({ heightAt: () => 0, solids: [deck, wall] });
  const res = { sup: { t: 0, y: 10, floor: 10 }, prev: { t: 0, x: -3, y: 10, z: 0, above: 0, supported: true } };
  assert.deepEqual(fouls(guardRun(new VerticalGuard(B), [[0, -3, 10, 0], [450, 3, 10, 0]], { resume: res })), ['inside'], 'c29d579: a waypoint 3 m out in the air');
  // a 6 m wide bridge with the same 2 m wall: round its end, on the deck, is no foul
  const B6 = createGeometry({ heightAt: () => 0, solids: [{ ...deck, pts: [[-20, -3], [20, -3], [20, 3], [-20, 3]] }, wall] });
  assert.deepEqual(fouls(guardRun(new VerticalGuard(B6), [[0, -3, 10, 0], [450, 3, 10, 0]], { resume: res })), []);
  // the cost: one-burst steps through the stadium stands and other tall solids after 450 ms .. 3 s gaps
  let seed = 3;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const tall = geo.list.filter((s) => { const [x0, z0, x1, z1] = s.bb; return s.y1 - C.heightAt((x0 + x1) / 2, (z0 + z1) / 2) > 3; });
  let worst = 0, worstMs = 0, n = 0;
  for (const s of tall) for (let k = 0; k < 2; k++) {
    const [x0, z0, x1, z1] = s.bb, cx = x0 + (x1 - x0) * rnd(), cz = z0 + (z1 - z0) * rnd(), a = rnd() * Math.PI * 2;
    const ax = cx - Math.cos(a) * 9, az = cz - Math.sin(a) * 9, bx = cx + Math.cos(a) * 9, bz = cz + Math.sin(a) * 9;
    const ya = geo.floorAt(ax, az, C.heightAt(ax, az) + 0.1), yb = geo.floorAt(bx, bz, C.heightAt(bx, bz) + 0.1);
    if (geo.insideAt(ax, az, ya) || geo.insideAt(bx, bz, yb)) continue;
    const g = new VerticalGuard(geo);
    g.anchor(0, null, { sup: { t: 0, y: ya, floor: ya }, prev: { t: 0, x: ax, y: ya, z: az, above: 0, supported: true } });
    const t1 = performance.now();
    const r = g.step([450, 1200, 3000][k % 3], { x: bx, y: yb, z: bz });
    worstMs = Math.max(worstMs, performance.now() - t1);
    worst = Math.max(worst, r.probes ?? Infinity);
    n++;
  }
  assert.ok(DETOUR_PROBES > 0 && worst <= DETOUR_PROBES, `at most ${DETOUR_PROBES} probes per state: ${worst} (c29d579: unbounded)`);
  // a burst of many connections sharing the server's pool: together no more than the pool
  const pool = V.detourPool ? V.detourPool() : null;
  let total = 0;
  for (let i = 0; i < 60; i++) {
    const [ax, az] = worldOf(-30, -10 + i * 0.1), [bx, bz] = worldOf(-30, 8 + i * 0.1); // along the stand, through it
    const g = new VerticalGuard(geo, pool);
    const ya = C.heightAt(ax, az);
    g.anchor(0, null, { sup: { t: 0, y: ya, floor: ya }, prev: { t: 0, x: ax, y: ya, z: az, above: 0, supported: true } });
    total += g.step(1500, { x: bx, y: C.heightAt(bx, bz), z: bz }).probes ?? Infinity;
  }
  assert.ok(pool && total <= DETOUR_POOL_RATE + DETOUR_PROBES, `60 connections at once used ${total} probes (pool ${DETOUR_POOL_RATE})`);
  // a reconnect's 100 m first step through the stand (Neon: 38.9 ms) is a hop: its line is not searched
  const [hx, hz] = worldOf(-30, -50), [kx, kz] = worldOf(-30, 50);
  const g = new VerticalGuard(geo);
  g.anchor(0, null, { sup: { t: 0, y: C.heightAt(hx, hz), floor: C.heightAt(hx, hz) }, prev: { t: 0, x: hx, y: C.heightAt(hx, hz), z: hz, above: 0, supported: true } });
  const t2 = performance.now();
  const r = g.step(10000, { x: kx, y: C.heightAt(kx, kz), z: kz });
  const longMs = performance.now() - t2;
  assert.equal(r.probes, 0);
  console.log(`detour cost: ${n} blocked one-burst steps, worst ${worst} probes, ${worstMs.toFixed(2)} ms; 60 at once ${total} probes; a 100 m reconnect step ${longMs.toFixed(2)} ms`);
});

// ================================================================= Codex B4: the audit survives a failed write
test('Codex B4: a pickup the store refuses or fails to write keeps the path; the next stored pickup covers it', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'audit6@unr.edu');
  const s1 = lonely.find((s) => approach(s, 60));
  const ap = approach(s1, 60);
  const a = await player(srv, { auth: ok.token });
  // the newest token sent for s1 (a refused pickup forgets the old one; the next look sends a new one)
  const newest = (after) => { let k = null; for (const f of a.frames.slice(after)) if (f.t === 'finds') for (const x of f.add) if (near(x, s1)) k = x.k; return k; };
  const fresh = async (after) => {
    for (let i = 0; i < 3 && !newest(after); i++) { a.state(s1.x + 0.3, s1.y, s1.z); await sleep(1100); a.state(s1.x, s1.y, s1.z); await sleep(100); }
    return newest(after);
  };
  a.state(ap.x, terr(ap.x, ap.z), ap.z); await sleep(60);
  await line(a, ap, s1, (x, z, last) => (last ? s1.y : terr(x, z)));
  const k1 = (await waitFind(a, s1))?.k;
  assert.ok(k1);
  const st = srv.hub.hunt.store, orig = st.pickup;
  // a refusal (the store's answer), then a write error (it throws)
  st.pickup = () => ({ ok: false });
  let n = a.frames.length;
  const r1 = await pickAnswer(a, k1);
  assert.deepEqual([r1.t, r1.why], ['err', 'gone']);
  const k2 = await fresh(n);
  assert.ok(k2, 'the find is sent again');
  st.pickup = () => { throw new Error('disk I/O error'); };
  await sleep(600);
  const r2 = await pickAnswer(a, k2);
  assert.deepEqual([r2.t, r2.code], ['err', 'server']);
  st.pickup = orig;
  await sleep(1100); // the holder's pick rate (2 per second)
  const ans = await pickAnswer(a, k2); // still sent: the failed write forgot nothing
  assert.equal(ans.t, 'got', JSON.stringify(ans));
  const r = storedRows(srv, ok.account.pid).at(-1).p;
  assert.ok(r.distM >= 55, `the stored path keeps the 60 m walk: ${r.distM} m (c29d579: cut at the refused write)`);
  assert.equal(r.spawns, 1);
  assert.equal(storedRows(srv, ok.account.pid).length, 1);
  await a.close();
  void n;
});
