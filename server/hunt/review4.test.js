// Regression tests for the third Neon review of the hunt server (docs/hunt/review-hunt-neon-3.md, R1-R5, written
// against 6b2f54f; fixed by HF4 on top of 35f709c). The live tests replay each attack against a real server and fail
// on 35f709c; they use only the wire and the hub's accepted positions, so this file's live tests load against 35f709c
// too (the unit tests at the end need HF4's modules and are skipped there).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { huntServer, player, signIn, walkTo, spots, sleep, fakeClock, POLICY_MODES, modeOpts, lastPick, showsFlaggedPath } from './testkit.js';
import { until, WAIT_MS } from '../core/testkit.js';
import { campus } from '../ambient/sim/index.js';
import { stadiumSurface } from './stadium.js';
import { accountReport } from './report.js';
import { PathLog } from './path.js';
import { H_BUDGET_MAX } from '../core/movement.js';
import { MAX_SPEED } from '../../shared/protocol.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const world = JSON.parse(readFileSync(path.join(ROOT, 'public/data/world.json'), 'utf8'));
const T = spots();
const C = campus();
const S = stadiumSurface(world, C.heightAt);
const common = T.spots.filter((s) => s.tier === 'common');
const lonely = common.filter((s) => T.spots.every((o) => o === s || Math.hypot(o.x - s.x, o.z - s.z) > 60));
const far = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const near = (f, s) => Math.abs(f.x - s.x) < 0.11 && Math.abs(f.z - s.z) < 0.11;
const active = () => ({ id: 's1', start: Date.now() - 3600000, end: Date.now() + 86400000, rule: 'points', text: '' });
const waitFind = async (c, s, ms = 3000) => c.findAt(s) || (await c.next((m) => m.t === 'finds' && m.add.some((x) => near(x, s)), ms), c.findAt(s));
const pickAnswer = async (c, k) => {
  const n = c.frames.length;
  c.send({ t: 'pick', k });
  return c.nextAfter(n, (m) => m.t === 'got' || (m.t === 'err' && m.code === 'pick' && m.k === k), 3000);
};
const accepted = (srv, c) => srv.hub.conns.get(c.w.id)?.pos;
const hsOf = (srv, c) => srv.hub.conns.get(c.w.id)?.meta?.hunt;
const rows = (r) => r.lines.filter((l) => /^\s+\d{4}-\d\d-\d\d /.test(l));
const reportOf = (srv, pid) => { const st = srv.hub.hunt.store; return accountReport(st, st.q.byPid.get(pid), {}); };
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
// a straight line of states from -> to (local stadium coordinates), y from yAt(x, z), stepM per everyMs
async function lineL(c, from, to, yAt, { stepM = 1.5, everyMs = 100, mode = 0 } = {}) {
  const n = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / stepM));
  for (let i = 1; i <= n; i++) {
    const lx = from[0] + (to[0] - from[0]) * (i / n), lz = from[1] + (to[1] - from[1]) * (i / n);
    const [x, z] = worldOf(lx, lz);
    c.state(x, yAt(x, z), z, mode);
    await sleep(everyMs);
  }
}
// pick every feather this client can see within reach
async function pickVisible(c, got) {
  for (const f of feathers) {
    const fd = c.findAt(f);
    if (fd) { const a = await pickAnswer(c, fd.k); if (a.t === 'got') got.push(f.id); }
  }
}

// ---------------------------------------------------------------- R1 (HIGH)
test('R1: Neon\'s sequence (0.7 m into the stand\'s back wall, +2.8 m/s elevator, -12.3 m underground drop, +2.3 m skim, the same on the east stand) scores nothing', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'r1@unr.edu');
  const a = await player(srv, { auth: ok.token });
  const terr = (x, z) => C.heightAt(x, z);
  const got = [];
  for (const side of [-1, 1]) {
    const out = side * 49, inWall = side * 46.1; // behind the stand on the ground; 0.7 m in from 46.8 (Neon)
    // up to the back of the stand on the ground, 25 m along it (the travel rule), then 0.7 m into the wall
    if (side === -1) { const [x, z] = worldOf(out, 10); a.state(x, terr(x, z), z); await sleep(60); }
    await lineL(a, [out, side === -1 ? 10 : -60], [out, 42], terr);
    await lineL(a, [out, 42], [side * 46.8, 42], terr, { stepM: 0.6 });
    await lineL(a, [side * 46.8, 42], [inWall, 42], terr, { stepM: 0.7 });
    // the slow elevator: +0.28 m per 105 ms straight up to the concourse
    const [ex, ez] = worldOf(inWall, 42);
    const top = side === -1 ? 47.15 : 46.66;
    for (let y = terr(ex, ez) + 0.28; y < top + 0.28; y += 0.28) { a.state(ex, Math.min(y, top + 0.01), ez); await sleep(105); }
    // along the concourse and the top row to each feather on this side, picking what is there
    const mine = feathers.filter((f) => Math.sign(loc(f)[0]) === side).sort((p, q) => loc(q)[1] - loc(p)[1]);
    let at = [inWall, 42];
    for (const f of mine) {
      const fl = loc(f);
      await lineL(a, at, fl, () => f.y);
      at = fl;
      await sleep(150);
      await pickVisible(a, got);
    }
    if (side === -1) {
      // back into the wall, the underground drop (-4.1 m per 105 ms x 3), the skim at +2.3 m round the north end
      await lineL(a, at, [inWall, -40], () => 47.15);
      const [dx, dz] = worldOf(inWall, -40);
      for (let i = 1; i <= 3; i++) { a.state(dx, 47.15 - 4.1 * i, dz); await sleep(105); }
      await lineL(a, [inWall, -40], [out, -40], (x, z) => terr(x, z) + 2.3, { stepM: 1.7 });
      await lineL(a, [out, -40], [-60, -95], (x, z) => terr(x, z) + 2.3, { stepM: 1.7 });
      await lineL(a, [-60, -95], [60, -95], (x, z) => terr(x, z) + 2.3, { stepM: 1.7 });
      await lineL(a, [60, -95], [49, -60], (x, z) => terr(x, z) + 2.3, { stepM: 1.7 });
    }
  }
  assert.deepEqual(got, [], `scored ${got.join(', ')}`);
  assert.equal(a.count((m) => m.t === 'got'), 0);
  const fo = hsOf(srv, a).path.fouls;
  assert.ok(fo && fo.rise + fo.inside > 0, `the path checks saw it: ${JSON.stringify(fo)}`);
  await a.close();
});

// ---------------------------------------------------------------- R2 (HIGH)
test('R2a: a tp sent before the first state, inside the holder\'s teleport cooldown, is refused (rate)', async (t) => {
  const srv = await huntServer(t, { season: active(), clock: fakeClock() }); // the hunt's clock stands still: b joins inside the 2 s cooldown however slow the machine
  const ok = await account(srv, 'r2a@unr.edu');
  const P = lonely[2], R = lonely.find((s) => far(s, P) > 400);
  const a = await player(srv, { auth: ok.token });
  a.state(P.x, P.y, P.z); await sleep(60);
  a.send({ t: 'tp', to: [R.x, R.z] }); await sleep(40);
  a.state(R.x, R.y, R.z);
  await until(() => accepted(srv, a) && far(accepted(srv, a), R) < 0.5, 'the teleport landed').catch(() => {}); // not a fixed 60 ms (issue #44)
  assert.ok(far(accepted(srv, a), R) < 0.5, 'landed: the holder\'s cooldown runs');
  const b = await player(srv, { auth: ok.token });
  const n = b.frames.length;
  b.send({ t: 'tp', to: [P.x, P.z] });
  const e = await b.nextAfter(n, (m) => m.t === 'err' && m.m === 'tp', WAIT_MS).catch(() => null); // a deadline for an answer that must come (issue #44)
  assert.equal(e?.code, 'rate', 'the early request is refused like any other tp in the cooldown');
  await a.close(); await b.close();
});

test('R2b: 15 held reconnects in a few ms inside the cooldown move the accepted position no farther than one connection that stayed', async (t) => {
  // the hunt's clock stands still (fakeClock): the 15 reconnects are inside the holder's 2 s teleport cooldown however
  // long they take. On the real clock a loaded machine took 2.4 s for them, the cooldown ran out in the middle, and the
  // legal teleport that followed read as this bug (800 m). The hub's own movement keeps the real clock (el below).
  const srv = await huntServer(t, { season: active(), clock: fakeClock() });
  const ok = await account(srv, 'r2b@unr.edu');
  const P = lonely[3], R = lonely.find((s) => far(s, P) > 400), target = lonely.find((s) => far(s, R) > 300 && far(s, P) > 300);
  let c = await player(srv, { auth: ok.token });
  c.state(P.x, P.y, P.z); await sleep(60);
  c.send({ t: 'tp', to: [R.x, R.z] }); await sleep(40);
  c.state(R.x, R.y, R.z);
  await until(() => accepted(srv, c) && far(accepted(srv, c), R) < 0.5, 'the teleport landed'); // not a fixed 60 ms (issue #44)
  const t0 = Date.now();
  for (let i = 0; i < 15; i++) {
    await c.close();
    c = await player(srv, { auth: ok.token });
    c.state(target.x, target.y, target.z); // far beyond legal travel: held at the holder's place
    await sleep(5);
  }
  await sleep(40);
  const el = (Date.now() - t0) / 1000;
  const moved = far(accepted(srv, c), R);
  assert.ok(moved <= H_BUDGET_MAX + MAX_SPEED * el + 0.5, `held hops moved ${moved.toFixed(1)} m in ${el.toFixed(2)} s`);
  await c.close();
});

test('R2c: a reconnect +12.7 m up onto the top row is a RECONNECT-HOP; four chained 23 m reconnects across the field in the air score nothing on the far stand', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'r2c@unr.edu');
  const f1 = feathers.filter((f) => loc(f)[0] < 0).sort((p, q) => loc(p)[1] - loc(q)[1])[0]; // west, south end
  const [l1x, l1z] = loc(f1);
  const turf = (x, z) => T.groundAt(x, z);
  // on the turf 19 m from the feather toward the field, for a while
  let a = await player(srv, { auth: ok.token });
  await lineL(a, [l1x + 19 + 22, l1z], [l1x + 19, l1z], turf);
  await sleep(200);
  await a.close();
  // reconnect straight onto the top row, 12.7 m higher
  a = await player(srv, { auth: ok.token });
  a.state(f1.x, f1.y, f1.z); await sleep(100);
  await lineL(a, [l1x, l1z], [l1x, l1z + 22], () => f1.y);
  await lineL(a, [l1x, l1z + 22], [l1x, l1z], () => f1.y);
  // 19 m across the kickwall and up the rows is a climb the floor explains (as fast as the movement budget allows), so
  // the feather scores after the travel rule; the reconnect itself is a hop in 3D (on 35f709c: FLAGS none)
  const fd = await waitFind(a, f1, 1500);
  assert.equal((await pickAnswer(a, fd.k)).t, 'got');
  const row = rows(reportOf(srv, ok.account.pid)).at(-1);
  assert.ok(/RECONNECT-HOP/.test(row), `a 3D hop of 22.9 m (12.7 m up) is flagged: ${row}`);
  // chained short reconnects straight across the field at the top row's height, 300 ms apart
  const f4 = feathers.filter((f) => loc(f)[0] > 0).sort((p, q) => loc(p)[1] - loc(q)[1])[0];
  const [l4x, l4z] = loc(f4);
  for (let i = 1; i <= 4; i++) {
    await a.close();
    a = await player(srv, { auth: ok.token });
    const lx = l1x + ((l4x - l1x) * i) / 4, lz = l1z + ((l4z - l1z) * i) / 4;
    const [x, z] = worldOf(lx, lz);
    a.state(x, f1.y, z);
    await sleep(300);
  }
  await lineL(a, [l4x, l4z], [l4x, l4z + 22], () => f4.y);
  await lineL(a, [l4x, l4z + 22], [l4x, l4z], () => f4.y);
  await sleep(150);
  const f4d = a.findAt(f4);
  if (f4d) assert.notEqual((await pickAnswer(a, f4d.k)).t, 'got', 'no feather after flying across the field');
  assert.equal(a.count((m) => m.t === 'got'), 0);
  await a.close();
});

// ---------------------------------------------------------------- the client world, for honest play
async function clientWorld() {
  const { LANDMARKS } = await import(path.join(ROOT, 'src/landmarks/index.js'));
  const { Collision } = await import(path.join(ROOT, 'src/engine/collision.js'));
  const { Controller } = await import(path.join(ROOT, 'src/player/controller.js'));
  const { roofModel } = await import(path.join(ROOT, 'src/world/buildings.js'));
  const byId = new Map(world.buildings.map((b) => [b.id, b]));
  const col = new Collision();
  const ctx = {
    world, heightAt: C.heightAt, building: (id) => byId.get(id) || null, addCollider: (c) => col.add(c), palette: {}, materials: {},
    findPlace: (q) => world.places.find((p) => p.name.toLowerCase().includes(String(q).toLowerCase())) || null,
    normalAt: () => ({ x: 0, y: 1, z: 0 }), quality: 'high', isMobile: false, config: {}, events: new EventTarget(),
  };
  // src/engine/engine.js: every landmark, then every building collider but those a landmark drops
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
  return { ctx, col, Controller, roofModel, LANDMARKS };
}
const MODE_BITS = { walk: 0, bike: 2, horse: 3 };
/** drive the controller through waypoints [[x, z]...] at 60 fps; sample every 100 ms -> [[t, x, y, z, mode]] */
function follow(c, pts, { run = false, mode = 'walk', jumpEvery = 0, maxMs = 40000 } = {}) {
  if (mode !== 'walk') c.setMode(mode);
  let jump = false, wi = 0;
  const bits = MODE_BITS[mode] | (run && mode === 'walk' ? 1 : 0);
  const inp = {
    move: () => ({ x: 0, y: 1, analog: 1 }), running: () => run,
    consumeJump() { const j = jump; jump = false; return j; }, consumeBike: () => false, consumeHorse: () => false,
  };
  const out = [[0, c.x, c.y, c.z, bits]];
  for (let f = 1; f <= Math.round(maxMs / (1000 / 60)) && wi < pts.length; f++) {
    const [tx, tz] = pts[wi];
    if (Math.hypot(tx - c.x, tz - c.z) < 1.2) { wi++; continue; }
    if (jumpEvery && f % jumpEvery === 0) jump = true;
    c.update(1 / 60, inp, Math.atan2(-(tz - c.z), tx - c.x));
    if (f % 6 === 0) out.push([f * (1000 / 60), c.x, c.y, c.z, bits]);
  }
  return { states: out, reached: wi >= pts.length };
}
async function sendAll(c, states) {
  for (const [, x, y, z, m] of states) { c.state(x, y, z, m); await sleep(100); }
}

// Lawlor Events Center: the east grand staircase up, along the terrace, the west staircase down (no jumps); the
// Knowledge Center: one jump onto the arcade steps where they start, along them, off the high end
function lawlorRoute() {
  return [[-167.6, -173.5], [-167.8, -177.9], [-169.1, -183.3], [-170.5, -184.6], [-178.4, -184.6], [-186.7, -182.4], [-186.3, -179.3], [-185.0, -173.8], [-184.6, -171.0]];
}
function kcRoute() {
  // the steps: 36.1 m along u = (cos r, -sin r), r = -1.305; their middle line from the lowest to the highest step
  const r = -1.304926509861616, u = [Math.cos(r), -Math.sin(r)];
  const mid = [(1.7 + -0.9) / 2, (-45.3 + -44.6) / 2];
  const g = (s) => C.heightAt(mid[0] + u[0] * s, mid[1] + u[1] * s);
  const end = g(17) > g(-17) ? 1 : -1; // where the terrain is highest: the steps start nearly at its level
  const at = (s, v = 0) => [mid[0] + u[0] * s * end + 0.9 * v, mid[1] + u[1] * s * end - 0.25 * v];
  return [at(24), at(19), at(15), at(5), at(-5), at(-15), at(-19), at(-24)];
}

// ---------------------------------------------------------------- R3 (MEDIUM)
for (const [name, route, opts] of [
  ['Lawlor Events Center grand staircases and terrace, walking (no jumps)', lawlorRoute, {}],
  ['Knowledge Center arcade steps, one jump on and along them at a run', kcRoute, { run: true, jumpEvery: 20 }],
]) {
  test(`R3: honest play on the ${name}: no jump, no AIRBORNE, finds kept`, async (t) => {
    const { ctx, col, Controller } = await clientWorld();
    const pts = route();
    const c = new Controller(ctx, col);
    c.place(pts[0][0], pts[0][1], 0);
    const { states } = follow(c, pts.slice(1), opts);
    const top = Math.max(...states.map((s) => s[2] - C.heightAt(s[1], s[3])));
    assert.ok(top > 2.4, `the route goes up the structure (${top.toFixed(2)} m above the terrain)`);
    const srv = await huntServer(t);
    const a = await player(srv);
    await sendAll(a, states);
    await sleep(100);
    const hs = hsOf(srv, a);
    assert.equal(hs.path.airJumps, 0, `no jump for being up there (peak ${top.toFixed(2)} m above the terrain)`);
    assert.equal(hs.airFoul, false);
    if (hs.path.fouls) assert.deepEqual(hs.path.fouls, { inside: 0, under: 0, rise: 0, fall: 0 });
    assert.equal(a.count((m) => m.t === 'you'), 0, 'no correction');
    await a.close();
  });
}

test('R1/R3: honest play with the whole client world (every landmark and building collider): crossing the Quad walking, running with jumps, on a bike and on a horse: no foul', async (t) => {
  const { ctx, col, Controller } = await clientWorld();
  const { VerticalGuard } = await import('./vertical.js');
  const { defaultGeometry } = await import('./geometry.js').catch(() => ({}));
  if (!defaultGeometry) return t.skip('needs HF4 (server/hunt/geometry.js)');
  const geo = await defaultGeometry();
  const quad = world.places.find((p) => p.name.toLowerCase().includes('the quad'));
  const loops = [[quad.x + 45, quad.z], [quad.x + 45, quad.z + 45], [quad.x - 30, quad.z + 30], [quad.x - 40, quad.z - 40], [quad.x, quad.z]];
  for (const [mode, run, jumpEvery] of [['walk', false, 0], ['walk', true, 25], ['bike', true, 40], ['horse', true, 45]]) {
    const c = new Controller(ctx, col);
    c.place(quad.x, quad.z, 0);
    const { states } = follow(c, loops, { mode, run, jumpEvery, maxMs: 60000 });
    const g = new VerticalGuard(geo);
    g.anchor(0, { x: states[0][1], y: states[0][2], z: states[0][3] });
    const bad = states.slice(1).map(([tt, x, y, z]) => g.step(tt, { x, y, z })).find((r) => r.foul || r.airFoul);
    assert.equal(bad, undefined, `${mode}${run ? ' run' : ''}: ${JSON.stringify(bad)}`);
  }
});

// ---------------------------------------------------------------- R4 (LOW)
for (const mode of POLICY_MODES) test(mode === 'season' ? 'R4: the hover (+2.2 m with 100 ms heartbeats, then +3.8 m / +2.2 m in turn) withdraws the find; no pick from up there [season active]' : 'R4: the hover (+2.2 m with 100 ms heartbeats, then +3.8 m / +2.2 m in turn): no season, the find stays, the pick from +2.2 m is flagged with its path', async (t) => {
  const srv = await huntServer(t, modeOpts(mode));
  const s = lonely[6];
  const a = await player(srv);
  await walkTo(a, s);
  const k = (await waitFind(a, s)).k;
  const up = async (dy, ms) => { for (let e = 0; e < ms; e += 100) { a.state(s.x, s.y + dy, s.z); await sleep(100); } };
  // up to +2.2 m slowly (0.2 m per 100 ms: under 3 m in any second), a second there, then 1.1 s at +3.8 m and 1.3 s
  // at +2.2 m, three times (on 35f709c the 1.3 s at +2.2 m, under AIR_M, reset the air time: 8.5 s up, find kept)
  for (let dy = 0.2; dy <= 2.21; dy += 0.2) { a.state(s.x, s.y + dy, s.z); await sleep(100); }
  await up(2.2, 1100);
  for (let i = 0; i < 3; i++) { await up(3.8, 1100); await up(2.2, 1300); }
  const ans = await pickAnswer(a, k);
  if (mode === 'flag') {
    assert.ok(!a.frames.some((m) => m.t === 'finds' && m.del.includes(k)), 'no season: nothing withdrawn');
    assert.equal(ans.t, 'got', JSON.stringify(ans));
    const { path, report } = lastPick(srv);
    // on main the rise check fouled this first (each foul starts the air time again): the same check flags it here
    assert.ok(path.checks.air + path.checks.rise > 0, JSON.stringify(path.checks));
    assert.ok((report.flags.airborne > 0 || report.flags['unsupported-rise'] > 0) && showsFlaggedPath(report), report.lines.join('\n'));
    return;
  }
  assert.notEqual(ans.t, 'got', 'no pick while hovering');
  assert.ok(a.frames.some((m) => m.t === 'finds' && m.del.includes(k)), 'the find was withdrawn');
});

// ---------------------------------------------------------------- R5 (LOW)
test('R5: a reload that respawns at The Quad, far from where the account was: no RECONNECT-HOP, a note; the holder\'s teleport cooldown', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'r5@unr.edu');
  const quad = world.places.find((p) => p.name.toLowerCase().includes('the quad'));
  const P = lonely.find((s) => Math.hypot(s.x - quad.x, s.z - quad.z) > 400);
  let a = await player(srv, { auth: ok.token });
  await walkTo(a, P);
  const kp = (await waitFind(a, P)).k;
  assert.equal((await pickAnswer(a, kp)).t, 'got');
  await a.close();
  await sleep(2200); // a page load
  a = await player(srv, { auth: ok.token });
  a.state(quad.x, C.heightAt(quad.x, quad.z), quad.z);
  await sleep(80);
  const n = a.frames.length;
  a.send({ t: 'tp', to: [P.x, P.z] });
  const e = await a.nextAfter(n, (m) => m.t === 'err' && m.m === 'tp', 1000).catch(() => null);
  assert.equal(e?.code, 'rate', 'the respawn is the holder\'s teleport: its cooldown runs');
  // walk to a find near the Quad and pick it
  const q = T.spots.filter((s) => Math.hypot(s.x - quad.x, s.z - quad.z) < 70 && C.segmentClear(quad.x, quad.z, s.x, s.z, 0.5))
    .sort((p, r) => Math.hypot(p.x - quad.x, p.z - quad.z) - Math.hypot(r.x - quad.x, r.z - quad.z)).find((s) => Math.hypot(s.x - quad.x, s.z - quad.z) > 22);
  assert.ok(q, 'a find near the Quad');
  const dist = Math.hypot(q.x - quad.x, q.z - quad.z), nSt = Math.ceil(dist / 1.4);
  for (let i = 1; i <= nSt; i++) { const f = i / nSt, x = quad.x + (q.x - quad.x) * f, z = quad.z + (q.z - quad.z) * f; a.state(x, i === nSt ? q.y : C.heightAt(x, z), z); await sleep(100); }
  const kq = (await waitFind(a, q)).k;
  assert.equal((await pickAnswer(a, kq)).t, 'got');
  const r = reportOf(srv, ok.account.pid);
  const row = rows(r).at(-1);
  assert.ok(!/RECONNECT-HOP|TELEPORT-GAP|IMPOSSIBLE-GAP|PATH-SHORTER/.test(row), `no hop or gap flag for a respawn: ${row}`);
  assert.ok(r.lines.some((l) => /respawned at The Quad after a reload 1 time/.test(l)), r.lines.join('\n'));
  await a.close();
});

test('R5: one 300 ms stall on a 13.4 m/s bike is a SAMPLING-GAP, not a LEAP (HF3 rule, confirmed)', () => {
  const L = new PathLog(0);
  L.jump(0, { x: 0, y: 0, z: 0 }, 'spawn');
  let x = 0, tt = 0;
  for (let i = 0; i < 40; i++) {
    const dt = i === 20 ? 300 : 100;
    tt += dt; x += 13.4 * dt / 1000;
    L.step(tt, { x, y: 0, z: 0 }, 13.4 * dt / 1000, { mode: 2 });
  }
  const p = L.cut(tt + 50, { x, y: 0, z: 0 });
  assert.equal(p.leaps, 0);
  assert.equal(p.gaps, 1);
});

// ---------------------------------------------------------------- the rules on their own (HF4 modules)
const hf4 = await import('./geometry.js').then((m) => m).catch(() => null);
test('HF4 geometry: the server\'s building colliders are the client\'s (src/engine/engine.js rule, roofModel, the stadium dropped)', { skip: !hf4 && 'needs HF4' }, async () => {
  const { roofModel, LANDMARKS } = await clientWorld();
  const { loadSolids } = await import('./solids.js');
  const doc = loadSolids();
  const mine = hf4.buildingSolids(world, doc.noCollider);
  const byId = new Map(world.buildings.map((b) => [b.id, b]));
  const drop = new Set();
  for (const L of LANDMARKS) if (L.keepCollider === false) for (const id of L.replaces || []) if (byId.has(id)) drop.add(id);
  const want = world.buildings.filter((b) => b.fp?.length >= 3 && !drop.has(b.id));
  assert.equal(mine.length, want.length);
  for (const [i, b] of want.entries()) {
    const y1 = roofModel(b).regions != null ? (b.eave + b.top) / 2 : b.eave;
    assert.ok(mine[i].id === b.id && Math.abs(mine[i].y1 - y1) < 1e-9 && Math.abs(mine[i].y0 - (b.base - 2)) < 1e-9, b.id);
  }
});

test('HF4 rules: through a thin wall between two states, underground, a fall faster than gravity, a hover that outlasts a jump', { skip: !hf4 && 'needs HF4' }, async () => {
  const { VerticalGuard } = await import('./vertical.js');
  const geo = await hf4.defaultGeometry();
  // a building wall: two states either side of a building, 8 m apart on the ground
  const b = world.buildings.find((q) => q.fp?.length === 4 && q.eave - q.base > 5 && Math.hypot(q.fp[0][0] - q.fp[2][0], q.fp[0][1] - q.fp[2][1]) < 30 && q.fp.every(([x, z]) => Math.abs(x) < 600 && Math.abs(z) < 600));
  const cx = b.fp.reduce((s, p) => s + p[0], 0) / 4, cz = b.fp.reduce((s, p) => s + p[1], 0) / 4;
  const [ax, az] = b.fp[0], dir = [cx - ax, cz - az], L = Math.hypot(...dir);
  const out1 = [ax - (dir[0] / L) * 1.5, az - (dir[1] / L) * 1.5], out2 = [cx + (dir[0] / L) * (L + 1.5), cz + (dir[1] / L) * (L + 1.5)];
  const g = new VerticalGuard(geo);
  g.anchor(0, { x: out1[0], y: geo.groundFloor(...out1), z: out1[1] });
  const r = g.step(100, { x: out2[0], y: geo.groundFloor(...out2), z: out2[1] });
  assert.equal(r.foul, 'inside', `through ${b.id}: ${JSON.stringify(r)}`);
  // underground: 1 m below the terrain on open ground
  const s = lonely[0];
  const u = new VerticalGuard(geo);
  u.anchor(0, { x: s.x, y: s.y, z: s.z });
  assert.equal(u.step(100, { x: s.x + 0.5, y: geo.terrain(s.x + 0.5, s.z) - 1, z: s.z }).foul, 'under');
  // a fall faster than gravity from a support 20 m up (resumed there), in 200 ms
  const f = new VerticalGuard(geo);
  f.anchor(0, null, { sup: { t: 0, y: s.y + 20, floor: s.y + 20 }, prev: { t: 0, x: s.x, y: s.y + 20, z: s.z, above: 20, supported: true } });
  assert.equal(f.step(200, { x: s.x, y: s.y + 1, z: s.z }).foul, 'fall');
  // +1.5 m above the ground (under the jump's reach) for 2 s: the arc came down long ago
  const h = new VerticalGuard(geo);
  h.anchor(0, { x: s.x, y: s.y, z: s.z });
  let foul = null;
  for (let tt = 100; tt <= 2000 && !foul; tt += 100) foul = h.step(tt, { x: s.x, y: s.y + 1.5, z: s.z }).foul;
  assert.equal(foul, 'rise');
  // R4: 1 s at +2.2 m (not on the floor) does not reset the air time; 1 s on the floor does (within 0.7 m before
  // HF5; within ON_M = 0.5 m since: a sample 0.6 m up is on the way up or down a jump, review N4-6)
  const w = new VerticalGuard(geo);
  w.anchor(0, null, { sup: { t: 0, y: s.y, floor: s.y }, prev: { t: 0, x: s.x, y: s.y + 3, z: s.z, above: 3, supported: false }, airMs: 1500 });
  assert.ok(!w.step(100, { x: s.x, y: s.y + 0.4, z: s.z }).foul);
  for (let tt = 200; tt <= 1200; tt += 100) w.step(tt, { x: s.x, y: s.y + 0.4, z: s.z });
  assert.equal(w.airMs, 0, 'reset after 1 s on the floor');
});
