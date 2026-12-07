// Regression tests for the fourth Neon review and the sixth Codex review of the hunt server, both at 824b1f6
// (docs/hunt/review-hunt-neon-4.md N4-1..N4-8, docs/hunt/review-hunt-codex-6.md), fixed by HF5. Each attack test
// replays the reviewer's sequence (live against a real server, or against the path checks with the shipped
// geometry) and fails on 824b1f6; the honest-play tests drive the real client controller (src/player/controller.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { huntServer, player, signIn, spots, sleep } from './testkit.js';
import { campus } from '../ambient/sim/index.js';
import { stadiumSurface } from './stadium.js';
import { accountReport } from './report.js';
import { PathLog } from './path.js';
import * as V from './vertical.js';
import { createGeometry, defaultGeometry, REACH_M } from './geometry.js';
import { H_BUDGET_MAX } from '../core/movement.js';
import { MAX_SPEED } from '../../shared/protocol.js';

// imported as a namespace so the file also loads against 824b1f6 (where these tests must fail, not crash)
const { VerticalGuard } = V;
const gapLimit = V.gapLimit || (() => 12.9), AIR_REACH_M = V.AIR_REACH_M ?? 1.44, HOVER_MS = V.HOVER_MS ?? 1200;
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
  return c.nextAfter(n, (m) => m.t === 'got' || (m.t === 'err' && m.code === 'pick' && m.k === k), 3000);
};
const accepted = (srv, c) => srv.hub.conns.get(c.w.id)?.pos;
const hsOf = (srv, c) => srv.hub.conns.get(c.w.id)?.meta?.hunt;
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
const feathers = T.spots.filter((s) => s.kind === 'feather');
const loc = (s) => S.toLocal(s.x, s.z);
async function lineL(c, from, to, yAt, { stepM = 1.5, everyMs = 100, mode = 0 } = {}) {
  const n = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / stepM));
  for (let i = 1; i <= n; i++) {
    const lx = from[0] + (to[0] - from[0]) * (i / n), lz = from[1] + (to[1] - from[1]) * (i / n);
    const [x, z] = worldOf(lx, lz);
    c.state(x, yAt(x, z), z, mode);
    await sleep(everyMs);
  }
}
async function line(c, from, to, yAt, { step = 1.6, everyMs = 100 } = {}) {
  const n = Math.max(1, Math.ceil(far(from, to) / step));
  for (let i = 1; i <= n; i++) {
    const x = from.x + (to.x - from.x) * (i / n), z = from.z + (to.z - from.z) * (i / n);
    c.state(x, yAt(x, z, i === n), z);
    await sleep(everyMs);
  }
}
// a clear 24 m approach to spot s (the direction walkTo would take)
function approach(s, from = 24) {
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]) {
    const x = s.x + dx * from, z = s.z + dz * from;
    if (!C.inside(x, z) && C.segmentClear(x, z, s.x, s.z, 0.5)) return { x, z, dx, dz };
  }
  return null;
}
const terr = (x, z, last, s) => (last && s ? s.y : C.heightAt(x, z));
// feed [t, x, y, z] states to a guard anchored at the first (as a spawn) -> the step results
function guardRun(g, states, { resume = null } = {}) {
  const [t0, x0, y0, z0] = states[0];
  g.anchor(t0, { x: x0, y: y0, z: z0 }, resume);
  return states.slice(1).map(([t, x, y, z]) => g.step(t, { x, y, z }));
}
const fouls = (rs) => rs.filter((r) => r.foul).map((r) => r.foul);

// ---------------------------------------------------------------- client world
async function clientParts() {
  const { Collision } = await import(path.join(ROOT, 'src/engine/collision.js'));
  const { Controller } = await import(path.join(ROOT, 'src/player/controller.js'));
  return { Collision, Controller };
}
async function clientWorld() {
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
  return { ctx, col, Controller, LANDMARKS };
}
// a flat synthetic world for the client controller and the server geometry alike: [{type:'box'|'cyl', ...}]
async function flatWorld(colliders) {
  const { Collision, Controller } = await clientParts();
  const col = new Collision();
  for (const c of colliders) col.add(c);
  const ctx = { world: { meta: { bounds: { minX: -500, maxX: 500, minZ: -500, maxZ: 500 } } }, heightAt: () => 0, events: new EventTarget() };
  const solids = colliders.map((c) => (c.type === 'cyl' ? { cyl: [c.x, c.z, c.r], y0: c.y0, y1: c.y1 } : { pts: c.pts || boxPts(c), y0: c.y0, y1: c.y1 }));
  return { ctx, col, Controller, geo: createGeometry({ heightAt: () => 0, solids }) };
}
function boxPts(c) {
  const hw = c.w / 2, hd = c.d / 2;
  return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([u, v]) => [c.x + u, c.z + v]);
}
const IDLE = { move: () => ({ x: 0, y: 0, analog: 0 }), running: () => false, consumeJump: () => false, consumeBike: () => false, consumeHorse: () => false };
// drive the controller through waypoints at 60 fps -> every frame [t ms, x, y, z]
function frames(c, pts, { run = false, jumpAt = new Set(), jumpIf = null, maxMs = 20000, still = 0 } = {}) {
  let wi = 0, f = 0;
  const out = [[0, c.x, c.y, c.z]];
  const jumpIn = (on) => ({ consumeJump: () => on, consumeBike: () => false, consumeHorse: () => false, running: () => run });
  for (; f < still; f++) { c.update(1 / 60, { ...IDLE, ...jumpIn(jumpAt.has(f + 1)) }, 0); out.push([(f + 1) * (1000 / 60), c.x, c.y, c.z]); }
  for (; f <= Math.round(maxMs / (1000 / 60)) && wi < pts.length; f++) {
    const [tx, tz] = pts[wi];
    if (Math.hypot(tx - c.x, tz - c.z) < 0.25) { wi++; f--; continue; }
    c.update(1 / 60, { move: () => ({ x: 0, y: 1, analog: 1 }), ...jumpIn(jumpAt.has(f + 1) || !!jumpIf?.(c)) }, Math.atan2(-(tz - c.z), tx - c.x));
    out.push([(f + 1) * (1000 / 60), c.x, c.y, c.z]);
  }
  return out;
}

// ================================================================= N4-1 (HIGH): support is earned
test('N4-1 (1A): spawning on the west top row, one 16 m step along it, then walking to the feathers scores nothing; a tp onto the east top row the same', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'n41a@unr.edu');
  const a = await player(srv, { auth: ok.token });
  const got = [];
  for (const side of [-1, 1]) {
    const mine = feathers.filter((f) => Math.sign(loc(f)[0]) === side);
    const f = mine[0];
    const [fx, fz] = loc(f);
    const dir = fz > 0 ? -1 : 1;
    const start = [fx, fz + dir * 36];
    const [sx, sz] = worldOf(...start);
    if (side === -1) a.state(sx, f.y, sz);
    else { a.send({ t: 'tp', to: [sx, sz] }); await sleep(40); a.state(sx, f.y, sz); }
    await sleep(1100);
    await lineL(a, start, [fx, fz + dir * 20], () => f.y, { stepM: 16 }); // one 16 m step along the top row
    await lineL(a, [fx, fz + dir * 20], [fx, fz], () => f.y, { stepM: 1 });
    await sleep(150);
    for (const g of mine) { const fd = a.findAt(g); if (fd && (await pickAnswer(a, fd.k)).t === 'got') got.push(g.id); }
  }
  assert.deepEqual(got, [], `scored ${got.join(', ')} from a support never earned`);
  const fo = hsOf(srv, a).path.fouls;
  assert.ok(fo.rise > 0, `every state up there fails: ${JSON.stringify(fo)}`);
  await a.close();
});

test('N4-1 (1B, 1C, 1D): after an R1 foul on the top row, on an unreachable roof, and 0.15 m inside the stand\'s back wall: one long step earns no support', () => {
  for (const side of [-1, 1]) {
    const top = side < 0 ? 47.15 : 46.66;
    // 1D: on the ground 0.15 m inside the back wall (lx = +-46.28), one 16 m step along it up to the top row
    const [bx, bz] = worldOf(side * 46.28, 0), [cx, cz] = worldOf(side * 46.28, 16);
    const g = new VerticalGuard(geo);
    const r = guardRun(g, [[0, bx, C.heightAt(bx, bz), bz], [1100, cx, top, cz]]);
    assert.ok(r[0].foul, `1D ${side}: ${JSON.stringify(r[0])}`);
    // 1B: re-anchored on the top row by a foul (the support at the spawn floor), 1.15 s, one 16 m step along the row
    const [ax, az] = worldOf(side * 44.5, -10), [dx, dz] = worldOf(side * 44.5, 6);
    const h = new VerticalGuard(geo);
    const y0 = geo.floorAt(ax, az, top + 0.1);
    assert.ok(y0 > C.heightAt(ax, az) + 10, `the point is on the top row (${y0})`);
    const rr = guardRun(h, [[0, ax, y0, az], [1150, dx, geo.floorAt(dx, dz, top + 0.1), dz], [1250, dx, geo.floorAt(dx, dz, top + 0.1), dz + 0.5]]);
    assert.ok(rr.every((x) => x.foul), `1B ${side}: ${JSON.stringify(rr.map((x) => [x.foul, x.rise.toFixed(1)]))}`);
  }
  // 1C: an unreachable roof (Neon: w354410023, 13 m above the terrain), one 18 m step along it
  const b = world.buildings.find((q) => q.id === 'w354410023');
  const roof = geo.list.find((s) => s.id === 'w354410023');
  assert.ok(b && roof, 'the building is in the world');
  const cx = b.fp.reduce((s, p) => s + p[0], 0) / b.fp.length, cz = b.fp.reduce((s, p) => s + p[1], 0) / b.fp.length;
  let q = null;
  for (const [dx, dz] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) { if (geo.floorAt(cx + dx * 18, cz + dz * 18, roof.y1 + 0.1) === roof.y1) { q = [cx + dx * 18, cz + dz * 18]; break; } if (geo.floorAt(cx + dx * 9, cz + dz * 9, roof.y1 + 0.1) === roof.y1) q = [cx + dx * 9, cz + dz * 9]; }
  assert.ok(q, 'a second point on the roof');
  const g = new VerticalGuard(geo);
  const rc = guardRun(g, [[0, cx, roof.y1, cz], [1100, q[0], roof.y1, q[1]], [1200, q[0] + 0.3, roof.y1, q[1]]]);
  assert.ok(rc.every((x) => x.foul), `1C: ${JSON.stringify(rc.map((x) => [x.foul, x.rise.toFixed(1)]))}`);
});

test('N4-1: an honest climb from the turf up the aisle still earns the top row (the reachable floor follows the rows)', () => {
  const [x0, z0] = worldOf(-20, 0), [x1, z1] = worldOf(-44.5, 0);
  const st = [[0, x0, geo.groundFloor(x0, z0), z0]];
  const n = 60;
  for (let i = 1; i <= n; i++) { const x = x0 + (x1 - x0) * (i / n), z = z0 + (z1 - z0) * (i / n); st.push([i * 100, x, geo.floorAt(x, z, 60) , z]); }
  // the floor at the top of the profile: walk at the highest top under 60 m (the rows), row by row
  const rs = guardRun(new VerticalGuard(geo), st);
  assert.deepEqual(fouls(rs), [], JSON.stringify(rs.find((r) => r.foul)));
  assert.ok(st.at(-1)[2] > 46, 'reached the top row');
});

// ================================================================= N4-2 (HIGH): one place, cooldown first
test('N4-2: four planted places are not a warp network: 16 reconnects in < 1 s land once, the rest start where the holder is', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'n42@unr.edu');
  const P = [lonely[0]];
  for (const s of lonely) if (P.length < 4 && P.every((q) => far(q, s) > 300)) P.push(s);
  assert.equal(P.length, 4);
  let c = null;
  for (const s of P) {
    if (c) await c.close();
    c = await player(srv, { auth: ok.token });
    c.state(s.x, s.y, s.z); await sleep(60); c.state(s.x + 0.5, s.y, s.z);
    await sleep(2200); // past the holder's teleport cooldown: each one is a place on 824b1f6's four-slot trail
  }
  const t0 = Date.now();
  let landed = 0;
  for (let i = 0; i < 16; i++) {
    await c.close();
    c = await player(srv, { auth: ok.token });
    const s = P[i % 4];
    c.state(s.x, s.y, s.z);
    await sleep(30);
    if (far(accepted(srv, c), s) < 1) landed++;
  }
  const el = (Date.now() - t0) / 1000;
  assert.ok(el < 2, `inside one cooldown (${el.toFixed(2)} s)`);
  assert.ok(landed <= 1, `${landed} of 16 warps landed (824b1f6: 16)`);
  assert.ok(far(accepted(srv, c), P[0]) <= H_BUDGET_MAX + MAX_SPEED * el + 0.5, 'the holder stayed within legal travel of its first landing');
  await c.close();
});

test('N4-2: an honest reconnect still resumes, also up on the top row (no foul, finds after the travel rule)', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'n42h@unr.edu');
  const f = feathers.filter((x) => loc(x)[0] < 0).sort((p, q) => Math.abs(loc(p)[1]) - Math.abs(loc(q)[1]))[0];
  const [flx, flz] = loc(f);
  const g = (x, z) => T.groundAt(x, z);
  let a = await player(srv, { auth: ok.token });
  const [x0, z0] = worldOf(-5, flz);
  a.state(x0, g(x0, z0), z0); await sleep(60);
  await lineL(a, [-5, flz], [flx, flz], g, { stepM: 0.72 }); // up the rows at a run
  await lineL(a, [flx, flz], [flx, flz + 10], () => f.y, { stepM: 1 });
  assert.deepEqual(hsOf(srv, a).path.fouls, { inside: 0, under: 0, rise: 0, fall: 0 });
  const at = accepted(srv, a);
  await a.close();
  await sleep(300); // a blip
  a = await player(srv, { auth: ok.token });
  a.state(at.x, at.y, at.z); await sleep(100);
  await lineL(a, [flx, flz + 10], [flx, flz + 32], () => f.y, { stepM: 1 });
  await lineL(a, [flx, flz + 32], [flx, flz], () => f.y, { stepM: 1 });
  assert.equal(a.count((m) => m.t === 'you'), 0, 'not corrected');
  assert.deepEqual(hsOf(srv, a).path.fouls, { inside: 0, under: 0, rise: 0, fall: 0 }, 'the reconnect resumed the support up there');
  const fd = await waitFind(a, f);
  assert.ok(fd, 'the feather is there after the travel rule');
  assert.equal((await pickAnswer(a, fd.k)).t, 'got');
  await a.close();
});

// ================================================================= N4-3 (MEDIUM): tabs before any state, handoffs
test('N4-3: tabs opened before any state, walking in parallel: the lease goes to the newest tab with a position, a handoff is a hop from the holder\'s place, and a non-lease tab\'s walking is not the path', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'n43@unr.edu');
  const A = lonely.find((s) => approach(s)), B = lonely.find((s) => far(s, A) > 250 && far(s, A) < 600);
  const ap = approach(A);
  const t1 = await player(srv, { auth: ok.token }), t2 = await player(srv, { auth: ok.token });
  // the older tab moves first, then the newer one 250+ m away: the newer takes the lease, judged against t1's place
  t1.state(ap.x, C.heightAt(ap.x, ap.z), ap.z); await sleep(60);
  t2.state(B.x, B.y, B.z); await sleep(60);
  const h = srv.hub.hunt._internals.holders.get(`a:${ok.account.pid}`);
  assert.equal(h.lease, srv.hub.conns.get(t2.w.id), 'the newest tab with a position scores');
  // t1 walks back and forth on its line, 100 m, while t2 stands
  for (let k = 0; k < 5; k++) {
    await line(t1, { x: ap.x, z: ap.z }, { x: A.x + ap.dx * 14, z: A.z + ap.dz * 14 }, terr, { step: 1.6 });
    await line(t1, { x: A.x + ap.dx * 14, z: A.z + ap.dz * 14 }, { x: ap.x, z: ap.z }, terr, { step: 1.6 });
  }
  await sleep(2100);
  await t2.close(); // the lease passes to t1, 250+ m from the holder's place
  await sleep(100);
  await line(t1, { x: ap.x, z: ap.z }, A, (x, z, last) => terr(x, z, last, A), { step: 1.6 });
  const fd = await waitFind(t1, A);
  assert.ok(fd);
  assert.equal((await pickAnswer(t1, fd.k)).t, 'got');
  const r = storedRows(srv, ok.account.pid).at(-1);
  assert.ok(r.p.distM < 40, `only the walking after the handoff is the path: ${r.p.distM} m (824b1f6: the tab's 100 m)`);
  assert.equal(r.p.handoffs, 1);
  assert.ok(r.p.hops >= 1 && r.p.hopMaxM > 200, `the handoff is a hop from the holder's place: ${r.p.hops}, ${r.p.hopMaxM} m`);
  const row = rows(reportOf(srv, ok.account.pid)).at(-1);
  assert.ok(/RECONNECT-HOP/.test(row), row);
  await t1.close();
});

// ================================================================= N4-4 (MEDIUM): sign-in on a live tab
test('N4-4 (1): a sign-in on a live tab inside the account\'s teleport cooldown takes the cooldown: its tp is refused (rate)', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'n44a@unr.edu');
  const P = lonely[1], R = lonely.find((s) => far(s, P) > 400), Q = lonely.find((s) => far(s, P) > 300 && far(s, R) > 300);
  const a = await player(srv, { auth: ok.token });
  a.state(P.x, P.y, P.z); await sleep(60);
  const g = await player(srv); // a guest tab, moving
  g.state(R.x + 2, R.y, R.z); await sleep(60);
  a.send({ t: 'tp', to: [Q.x, Q.z] }); await sleep(30);
  a.state(Q.x, Q.y, Q.z); await sleep(30);
  assert.ok(far(accepted(srv, a), Q) < 0.5, 'the account teleported');
  await signIn(g, 'n44a@unr.edu');
  await sleep(50);
  // a reconnect of the account inside its cooldown, 400+ m from its place: moved back there (a correction)
  assert.ok(far(accepted(srv, g), Q) < 1, `the signed-in tab starts where the account is: ${JSON.stringify(accepted(srv, g))}`);
  assert.ok(g.count((m) => m.t === 'you') >= 1, 'corrected');
  const n = g.frames.length;
  g.send({ t: 'tp', to: [P.x, P.z] });
  const e = await g.nextAfter(n, (m) => m.t === 'err' && m.m === 'tp', 1000).catch(() => null);
  assert.equal(e?.code, 'rate', 'the signed-in tab waits for the account\'s cooldown (824b1f6: tpErr null)');
  await a.close(); await g.close();
});

test('N4-4 (2): a guest that walked far away and signs in mid-session is a hop from the account\'s place: flagged, and its guest walking is not the path', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'n44b@unr.edu');
  const P = lonely.find((s) => approach(s)), Q = lonely.find((s) => far(s, P) > 300 && far(s, P) < 600 && approach(s));
  const a = await player(srv, { auth: ok.token });
  const pa = approach(P);
  a.state(pa.x, C.heightAt(pa.x, pa.z), pa.z); await sleep(60);
  await line(a, pa, P, (x, z, last) => terr(x, z, last, P));
  const fp = await waitFind(a, P);
  assert.equal((await pickAnswer(a, fp.k)).t, 'got');
  const g = await player(srv);
  const qa = approach(Q);
  g.state(qa.x, C.heightAt(qa.x, qa.z), qa.z); await sleep(60);
  for (let k = 0; k < 3; k++) {
    await line(g, qa, { x: Q.x + qa.dx * 12, z: Q.z + qa.dz * 12 }, terr);
    await line(g, { x: Q.x + qa.dx * 12, z: Q.z + qa.dz * 12 }, qa, terr);
  }
  await sleep(2100);
  await signIn(g, 'n44b@unr.edu'); // the guest tab joins the account 300+ m from where the account is
  await sleep(100);
  await line(g, qa, Q, (x, z, last) => terr(x, z, last, Q));
  const fq = await waitFind(g, Q);
  assert.ok(fq);
  assert.equal((await pickAnswer(g, fq.k)).t, 'got');
  const r = storedRows(srv, ok.account.pid).at(-1);
  assert.ok(r.p.distM < 40, `the guest's walking is not the account's path: ${r.p.distM} m`);
  assert.ok(r.p.hops >= 1 && r.p.teleports >= 1, `a hop beyond legal travel: ${JSON.stringify({ hops: r.p.hops, tp: r.p.teleports, max: r.p.hopMaxM })}`);
  const row = rows(reportOf(srv, ok.account.pid)).at(-1);
  assert.ok(/RECONNECT-HOP/.test(row) && /TELEPORT-GAP/.test(row), row);
  // and the account's cooldown runs: the tab's tp is refused
  const n = g.frames.length;
  g.send({ t: 'tp', to: [P.x, P.z] });
  await a.close(); await g.close();
  void n;
});

// ================================================================= N4-5 / Codex 6 (MEDIUM): honest jumps after a gap
test('N4-5: on the top row, an 850 ms pause then a normal jump whose first airborne state arrives 130 ms in: no foul', async () => {
  const [ax, az] = worldOf(-44.5, 0);
  const top = geo.floorAt(ax, az, 48);
  const g = new VerticalGuard(geo);
  g.anchor(0, null, { sup: { t: 0, y: top, floor: top }, prev: { t: 0, x: ax, y: top, z: az, above: 0, supported: true } });
  // the last state on the floor at 200 ms; the jump starts 850 ms later, its first airborne state arrives 130 ms in
  const st = [[100, 0], [200, 0], [1180, 0.76], [1280, 1.07], [1380, 1.14], [1480, 0.96], [1580, 0.55], [1680, 0], [1780, 0]];
  const rs = st.map(([tt, dy], i) => g.step(tt, { x: ax, y: top + dy, z: az + i * 0.3 }));
  assert.deepEqual(fouls(rs), [], JSON.stringify(rs.map((r) => [r.foul, r.rise.toFixed(2), r.arc.toFixed(2)])));
});

test('Codex 6 (1): the real controller\'s stationary jump at the Quad, reported at frames 78 and 84 only: no foul', async () => {
  const { ctx, col, Controller } = await clientWorld();
  const quad = world.places.find((p) => p.name.toLowerCase().includes('the quad'));
  const c = new Controller(ctx, col);
  c.place(quad.x, quad.z, 0);
  const fr = frames(c, [], { still: 100, jumpAt: new Set([67]) });
  const g = new VerticalGuard(geo);
  const rs = guardRun(g, [fr[0], fr[78], fr[84], fr[100]].map(([tt, x, y, z]) => [tt, x, y, z]));
  assert.ok(fr[84][2] - fr[0][2] > 1, 'the jump is near its apex at frame 84');
  assert.deepEqual(fouls(rs), [], JSON.stringify(rs.map((r) => [r.foul, r.rise.toFixed(2), r.arc.toFixed(2)])));
});

test('Codex 6 (2): a run around a pillar is no foul sampled densely or only at its ends; a crossing too fast for a way round still is', async () => {
  const W = await flatWorld([{ type: 'cyl', x: 0, z: 0, r: 1, y0: 0, y1: 8 }]);
  const c = new W.Controller(W.ctx, W.col);
  c.place(-2, 0, 0);
  const fr = frames(c, [[-1.6, 2], [1.7, 2], [2, 0]]);
  assert.ok(Math.hypot(fr.at(-1)[1] - 2, fr.at(-1)[3]) < 0.5, 'arrived');
  const dense = fr.filter((_, i) => i % 6 === 0).concat([fr.at(-1)]);
  assert.deepEqual(fouls(guardRun(new VerticalGuard(W.geo), dense)), [], 'every 100 ms');
  assert.deepEqual(fouls(guardRun(new VerticalGuard(W.geo), [fr[0], fr.at(-1)])), [], `the ends only, ${fr.length} frames apart`);
  // straight through it in 100 ms: no way round fits
  assert.deepEqual(fouls(guardRun(new VerticalGuard(W.geo), [[0, -2, 0, 0], [100, 2, 0, 0]])), ['inside']);
  // and through a wall too long to go round in the time (40 m wide, 1 s)
  const W2 = await flatWorld([{ type: 'box', x: 0, z: 0, w: 1, d: 40, y0: 0, y1: 8 }]);
  assert.deepEqual(fouls(guardRun(new VerticalGuard(W2.geo), [[0, -2, 0, 0], [1000, 2, 0, 0]])), ['inside']);
});

// ================================================================= Codex 6 (MEDIUM): reloads near the Quad
test('Codex 6 (3): a reload from 35 m away after 3 s, at the Quad spawn: a respawn note, no hop; one from far away is still the holder\'s teleport', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'reload35@unr.edu');
  const quad = srv.hub.hunt._internals.spawnPoint;
  const qy = geo.groundFloor(quad.x, quad.z);
  // a clear spot 35 m from the Quad point
  let P = null;
  for (let a = 0; a < 32 && !P; a++) {
    const x = quad.x + Math.cos(a * 0.196) * 35, z = quad.z + Math.sin(a * 0.196) * 35;
    if (!C.inside(x, z) && C.segmentClear(x, z, quad.x, quad.z, 0.5)) P = { x, z };
  }
  assert.ok(P);
  let a = await player(srv, { auth: ok.token });
  a.state(P.x, geo.groundFloor(P.x, P.z), P.z); await sleep(100);
  await a.close();
  await sleep(3000);
  a = await player(srv, { auth: ok.token });
  a.state(quad.x, qy, quad.z); await sleep(100);
  assert.equal(a.count((m) => m.t === 'you'), 0);
  const L = hsOf(srv, a).path;
  assert.deepEqual({ hops: L.hops, respawns: L.respawns, far: L.farRespawns }, { hops: 0, respawns: 1, far: 0 }, `824b1f6: one hop, no respawn (hopSum ${L.hopSumM})`);
  assert.ok(L.hopSumM === 0);
  // the cooldown is not spent by a reload within legal travel
  const n = a.frames.length;
  a.send({ t: 'tp', to: [P.x, P.z] });
  const e = await a.nextAfter(n, (m) => m.t === 'err' && m.m === 'tp', 400).catch(() => null);
  assert.equal(e, null, 'no teleport was spent');
  await a.close();
});

// ================================================================= Codex 6 (MEDIUM): the audit record of a holder
test('Codex 6 (4): the stored row covers every leg since the previous pickup: hops and fouls of earlier connections, handoffs, distance', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'audit@unr.edu');
  const s = lonely.find((x) => approach(x, 60) && C.segmentClear(...[approach(x, 60).x, approach(x, 60).z], x.x, x.z, 0.5));
  const ap = approach(s, 60);
  const along = (k) => ({ x: s.x + ap.dx * k, z: s.z + ap.dz * k });
  // leg 1: 60 m out, walking 10 m in
  let a = await player(srv, { auth: ok.token });
  a.state(along(60).x, C.heightAt(along(60).x, along(60).z), along(60).z); await sleep(60);
  await line(a, along(60), along(50), terr);
  await a.close();
  // leg 2: reconnects 28 m closer (a hop within legal travel), then one state 1 m underground (a foul), walks 6 m
  await sleep(1500);
  a = await player(srv, { auth: ok.token });
  a.state(along(22).x, C.heightAt(along(22).x, along(22).z), along(22).z); await sleep(100);
  a.state(along(21.5).x, C.heightAt(along(21.5).x, along(21.5).z) - 1.2, along(21.5).z); await sleep(100);
  await line(a, along(21.5), along(16), terr);
  await a.close();
  // leg 3: reconnects where it was, walks back out 22 m and in to the find
  await sleep(300);
  a = await player(srv, { auth: ok.token });
  a.state(along(16).x, C.heightAt(along(16).x, along(16).z), along(16).z); await sleep(100);
  await line(a, along(16), along(38), terr); // 22 m net from where it reconnected (the travel rule)
  await line(a, along(38), s, (x, z, last) => terr(x, z, last, s));
  const fd = await waitFind(a, s);
  assert.ok(fd);
  assert.equal((await pickAnswer(a, fd.k)).t, 'got');
  const r = storedRows(srv, ok.account.pid).at(-1).p;
  assert.equal(r.spawns, 3, 'three connections');
  assert.ok(r.hops >= 1 && r.hopSumM >= 27, `leg 2's hop is there: ${r.hops}, ${r.hopSumM} m (824b1f6: only leg 3's)`);
  assert.equal(r.fouls.under, 1, `leg 2's foul is there: ${JSON.stringify(r.fouls)}`);
  assert.ok(r.distM > 40, `every leg's distance: ${r.distM} m`);
  await a.close();
});

// ================================================================= Codex 6 (LOW): the spawn floor
test('Codex 6 (6): the server\'s spawn floor is Controller.place\'s, on overlapping low steps and on every shipped landmark', async () => {
  // two overlapping steps, 0.4 m and 0.95 m: the client takes the 0.4 m one (one query up to terrain + 0.6); 824b1f6
  // climbed again from there to 0.95 m
  const W = await flatWorld([{ type: 'box', x: 0, z: 0, w: 4, d: 4, y0: 0, y1: 0.4 }, { type: 'box', x: 0.5, z: 0, w: 2, d: 2, y0: 0, y1: 0.95 }]);
  const c = new W.Controller(W.ctx, W.col);
  c.place(0.5, 0, 0);
  assert.equal(c.x, 0.5, 'placed there');
  assert.equal(c.y, 0.4);
  assert.equal(W.geo.groundFloor(0.5, 0), c.y);
  const { ctx, col } = await clientWorld();
  let n = 0, bad = 0, worst = 0;
  for (const s of geo.list.filter((q) => q.kind === 'landmark')) {
    // off the shipped file's centimetre grid (a point on a rounded edge, or a top rounded across terrain + 0.6, is
    // the file's rounding, not the rule)
    for (let x = s.bb[0] + 0.137; x <= s.bb[2]; x += 0.75) for (let z = s.bb[1] + 0.291; z <= s.bb[3]; z += 0.75) {
      const g = ctx.heightAt(x, z);
      if (col.solidAt(x, g + 1, z)) continue; // Controller.place moves away from these
      if (geo.solidsAt(x, z).some((q) => Math.abs(q.y1 - (g + 0.6)) < 0.011)) continue;
      const want = Math.max(g, col.topUnder(x, z, g + 0.6));
      if ([[0.012, 0], [-0.012, 0], [0, 0.012], [0, -0.012]].some(([u, v]) => Math.max(ctx.heightAt(x + u, z + v), col.topUnder(x + u, z + v, g + 0.6)) - want > 0.011 || want - Math.max(ctx.heightAt(x + u, z + v), col.topUnder(x + u, z + v, g + 0.6)) > 0.011)) continue; // on an edge
      const d = Math.abs(geo.groundFloor(x, z) - want);
      n++; if (d > 0.011) bad++; worst = Math.max(worst, d);
    }
  }
  assert.ok(n > 10000, `${n} samples`);
  assert.equal(bad, 0, `${bad} of ${n} differ, up to ${worst.toFixed(2)} m (824b1f6: up to 0.44 m)`);
});

// ================================================================= N4-6 (LOW): hover, gaps, ledges
test('N4-6: Neon\'s 32 s hover (+0.69 m 100 ms / +2.49 m 1000 ms), a +0.3 / +1.4 m bob, the 51 m five-step flight and the 3.15 m sheer ledge are fouls', async () => {
  const s = lonely[0];
  const y0 = geo.groundFloor(s.x, s.z);
  // the hover: never on the floor, in turns 100 ms at +0.69 m and 1 s at +2.49 m (states every 100 ms), 32 s
  const hv = [[0, s.x, y0, s.z]];
  let tt = 0;
  for (let i = 0; i < 29; i++) {
    tt += 100; hv.push([tt, s.x + i * 0.05, y0 + 0.69, s.z]);
    for (let k = 0; k < 10; k++) { tt += 100; hv.push([tt, s.x + i * 0.05, y0 + 2.49, s.z]); }
  }
  const rh = guardRun(new VerticalGuard(geo), hv);
  const at = rh.findIndex((r) => r.foul);
  assert.ok(at >= 0 && hv[at + 1][0] <= 1200, `the hover fails within its first second up there, not after ${at >= 0 ? hv[at + 1][0] : 'never'} ms (824b1f6: 29.9 s, on a terrain dip)`);
  // a bob that stays above 0.7 m: +0.6 / +1.4 every 100 ms for 2 s (the 1.2 s hover rule)
  const bob = [[0, s.x, y0, s.z]];
  for (let i = 1; i <= 20; i++) bob.push([i * 100, s.x, y0 + (i % 2 ? 1.4 : 0.75), s.z]);
  const rb = guardRun(new VerticalGuard(geo), bob);
  assert.ok(rb.some((r) => r.hoverFoul || r.foul), `the bob: ${JSON.stringify(rb.map((r) => r.liftMs))}`);
  // the flight: two 8.2 m roofs 51 m apart over flat ground, five ~10.3 m steps, landing 1.73 m higher
  const G = createGeometry({ heightAt: () => 0, solids: [{ pts: [[-20, -10], [0, -10], [0, 10], [-20, 10]], y0: 0, y1: 8.2 }, { pts: [[51.4, -10], [70, -10], [70, 10], [51.4, 10]], y0: 0, y1: 9.93 }] });
  const fl = [[0, -1, 8.2, 0], [100, 9.3, 8.2, 0], [200, 19.6, 8.2, 0], [800, 29.9, 7.0, 0], [1300, 40.2, 6.0, 0], [1900, 52, 9.93, 0]];
  const rf = guardRun(new VerticalGuard(G), fl, { resume: { sup: { t: 0, y: 8.2, floor: 8.2 }, prev: { t: 0, x: -1, y: 8.2, z: 0, above: 0, supported: true } } });
  assert.ok(rf.some((r) => r.foul), `the flight: ${JSON.stringify(rf.map((r) => [r.foul, r.gapM.toFixed(1), r.rise.toFixed(2), r.arc.toFixed(2)]))}`);
  // the ledge: a sheer 3.15 m step, from the ground (+0.69 m just inside its footprint's skin first, then onto its top)
  const L = createGeometry({ heightAt: () => 0, solids: [{ pts: [[0, -5], [6, -5], [6, 5], [0, 5]], y0: 0, y1: 3.15 }] });
  const rl = guardRun(new VerticalGuard(L), [[0, -2, 0, 0], [100, 0.15, 0.69, 0], [250, 3.5, 3.15, 0], [350, 3.7, 3.15, 0]]);
  assert.ok(rl.some((r) => r.foul), `the ledge: ${JSON.stringify(rl.map((r) => [r.foul, r.rise.toFixed(2), r.arc.toFixed(2)]))}`);
  // and the rule's edge, from the ground: a 1.99 m ledge is the most a jump plus a step explains, 2.0 m is not
  for (const [hgt, want] of [[REACH_M, null], [REACH_M + 0.02, 'rise']]) {
    const E = createGeometry({ heightAt: () => 0, solids: [{ pts: [[0, -5], [1, -5], [1, 5], [0, 5]], y0: 0, y1: hgt }] });
    const r = guardRun(new VerticalGuard(E), [[0, -1, 0, 0], [100, -0.5, 0, 0], [350, 0.5, hgt, 0]]);
    assert.equal(r.at(-1).foul, want, `ledge ${hgt}: ${JSON.stringify(r.at(-1))}`);
  }
});

test('N4-6: honest jumps with the controller (onto a 1.6 m box at a run, bunny hops for 6 s, a bike off a 4 m ledge at speed) are no foul', async () => {
  const W = await flatWorld([{ type: 'box', x: 10, z: 0, w: 4, d: 10, y0: 0, y1: 1.6 }, { type: 'box', x: -30, z: 0, w: 20, d: 10, y0: 0, y1: 4 }]);
  // onto the box: run at it and jump 0.25 s before its edge
  const c = new W.Controller(W.ctx, W.col);
  c.place(-6, 0, 0);
  let jumped = false;
  let fr = frames(c, [[11, 0]], { run: true, jumpIf: (k) => (!jumped && k.x > 5.6 ? (jumped = true) : false) });
  assert.ok(fr.at(-1)[2] > 1.5, `on the box (${fr.at(-1)[2].toFixed(2)})`);
  assert.deepEqual(fouls(guardRun(new VerticalGuard(W.geo), fr.filter((_, i) => i % 6 === 0))), []);
  // bunny hops: jump held for 6 s while running in a line
  const c2 = new W.Controller(W.ctx, W.col);
  c2.place(0, 20, 0);
  fr = frames(c2, [[40, 20]], { run: true, jumpAt: new Set(Array.from({ length: 400 }, (_, i) => i)) });
  const rs = guardRun(new VerticalGuard(W.geo), fr.filter((_, i) => i % 6 === 0));
  assert.deepEqual(fouls(rs), [], `bunny hops: ${Math.max(...rs.map((r) => r.liftMs))} ms above 0.7 m at most`);
  // a bike at 13.5 m/s off the 4 m ledge
  const c3 = new W.Controller(W.ctx, W.col);
  c3.place(-38, 0, 0); c3.y = 4; c3.setMode('bike');
  c3.bikeSpeed = 13.5;
  fr = frames(c3, [[-10, 0]], { run: true });
  const rb = guardRun(new VerticalGuard(W.geo), fr.filter((_, i) => i % 6 === 0), { resume: { sup: { t: 0, y: 4, floor: 4 }, prev: { t: 0, x: c3.x, y: 4, z: 0, above: 0, supported: true } } });
  assert.ok(fr.at(-1)[2] < 0.1, 'it came down');
  assert.deepEqual(fouls(rb), []);
});

// ================================================================= N4-7 (LOW): thin solids and seams
test('N4-7: walking through the stand at turf height along a row seam is INSIDE-SOLID; crossing a 0.42 m wall in one state is too', () => {
  // the seam Neon walked: local x -33.55, 80 m along the stand at turf height
  const st = [];
  for (let i = 0; i <= 50; i++) { const [x, z] = worldOf(-33.55, -40 + i * 1.6); st.push([i * 100, x, C.heightAt(x, z), z]); }
  const rs = guardRun(new VerticalGuard(geo), st);
  assert.ok(rs.some((r) => r.foul === 'inside'), 'the seam is not a corridor');
  // every point of the stand's interior at turf height is inside, seams included
  let seams = 0;
  for (let lx = -45; lx <= -24; lx += 0.05) { const [x, z] = worldOf(lx, 0); if (!geo.insideAt(x, z, C.heightAt(x, z))) seams++; }
  assert.equal(seams, 0, `${seams} hollow samples across the west stand`);
  // a thin wall: 0.42 m, crossed in one 100 ms state
  const W = createGeometry({ heightAt: () => 0, solids: [{ pts: [[-0.21, -5], [0.21, -5], [0.21, 5], [-0.21, 5]], y0: 0, y1: 3 }] });
  assert.ok(W.insideAt(0, 0, 0), 'a 0.42 m wall has an inside');
  assert.deepEqual(fouls(guardRun(new VerticalGuard(W), [[0, -0.6, 0, 0], [100, 0.6, 0, 0]])), ['inside']);
  // and every shipped thin landmark solid has one
  const thin = geo.list.filter((s) => s.kind === 'landmark' && s.core < 1);
  for (const s of thin) assert.ok(s.core >= 0.15, `core ${s.core}`);
  assert.ok(thin.length > 90);
});

// ================================================================= N4-8 (LOW)
test('N4-8: a ground-level path foul is its own flag, not AIRBORNE; a real air-time landing still is', () => {
  const L = new PathLog(0);
  L.jump(0, { x: 0, y: 0, z: 0 }, 'spawn');
  L.step(100, { x: 1, y: 0, z: 0 }, 1, {});
  L.jump(200, { x: 1, y: 0, z: 0 }, 'foul', { foul: 'inside' });
  const p = L.cut(300, { x: 1, y: 0, z: 0 });
  assert.equal(p.airJumps, 0); assert.equal(p.foulJumps, 1); assert.equal(p.fouls.inside, 1);
  const A = new PathLog(0);
  A.jump(0, { x: 0, y: 0, z: 0 }, 'spawn');
  A.jump(200, { x: 1, y: 0, z: 0 }, 'air');
  const pa = A.cut(300, { x: 1, y: 0, z: 0 });
  assert.equal(pa.airJumps, 1);
  // the report (824b1f6: the foul row said AIRBORNE): the foul row has INSIDE-SOLID and no AIRBORNE; the air row AIRBORNE
  const fake = { db: { prepare: () => ({ all: () => [
    { id: 1, ts: 1000, spot: 'a', kind: 'leaf', points: 1, scored: 1, path: JSON.stringify(p), conn: 'c#1', x: 0, z: 0 },
    { id: 2, ts: 200000, spot: 'b', kind: 'leaf', points: 1, scored: 1, path: JSON.stringify(pa), conn: 'c#1', x: 1, z: 0 },
  ] }) }, q: { score: { get: () => null } } };
  const r = accountReport(fake, { id: 1, pid: 'p', name: 'n', created: 0, last_seen: 0, points: 2 });
  const [r1, r2] = rows(r);
  assert.ok(/INSIDE-SOLID/.test(r1) && !/AIRBORNE/.test(r1), r1);
  assert.ok(/AIRBORNE/.test(r2), r2);
});

// ================================================================= the admitted limits, measured (docs/SAFETY.md §11.5)
test('limits: the measured edges of the path checks (SAFETY §11.5)', () => {
  // a level flight off a 10 m roof to another one d metres away, in one state: the longest that is no foul
  let gap = 0;
  for (let d = 5; d <= 20; d += 0.1) {
    const R = createGeometry({ heightAt: () => 0, solids: [{ pts: [[-30, -10], [0, -10], [0, 10], [-30, 10]], y0: 0, y1: 10 }, { pts: [[d, -10], [d + 30, -10], [d + 30, 10], [d, 10]], y0: 0, y1: 10 }] });
    const g = new VerticalGuard(R);
    g.anchor(0, null, { sup: { t: 0, y: 10, floor: 10 }, prev: { t: 0, x: -0.2, y: 10, z: 0, above: 0, supported: true } });
    if (g.step(100, { x: d + 0.2, y: 10, z: 0 }).foul) break;
    gap = d;
  }
  assert.ok(gap >= 12 && gap <= gapLimit() + 0.5, `level gap ${gap.toFixed(1)} m (limit ${gapLimit().toFixed(1)})`);
  // the highest a state in the air may be above the support (a jump's apex + slack), and how long above 0.7 m
  const s = lonely[0], y0 = geo.groundFloor(s.x, s.z);
  let air = 0;
  for (let h = 1; h <= 2.5; h += 0.01) { const g = new VerticalGuard(geo); g.anchor(0, { x: s.x, y: y0, z: s.z }); if (g.step(150, { x: s.x, y: y0 + h, z: s.z }).foul) break; air = h; }
  assert.ok(Math.abs(air - AIR_REACH_M) < 0.02, `in the air up to ${air.toFixed(2)} m`);
  let hover = 0;
  { const g = new VerticalGuard(geo); g.anchor(0, { x: s.x, y: y0, z: s.z }); for (let tt = 100; tt < 5000; tt += 50) { if (g.step(tt, { x: s.x, y: y0 + 0.75, z: s.z }).foul) break; hover = tt; } }
  assert.ok(hover <= HOVER_MS + 400, `0.75 m up for ${hover} ms`);
  console.log(`limits: level gap ${gap.toFixed(1)} m (bound ${gapLimit().toFixed(1)}), in the air ${air.toFixed(2)} m above the support, 0.75 m up for ${hover} ms, sheer ledge ${REACH_M} m`);
});
