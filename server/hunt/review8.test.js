// Regression tests for the seventh Neon review and the ninth Codex review of the hunt server, both at 5da8ca3
// (docs/hunt/review-hunt-neon-7.md N7-1..N7-3, docs/hunt/review-hunt-codex-9.md: the narrow-deck false positive and
// the two low notes), fixed by HF8: vertical motion obeys energy conservation from the last real support. Each attack
// test replays the reviewer's case (live against a real server, or against the path checks with the shipped
// geometry) and fails on 5da8ca3; the honest-play tests drive the real client controller.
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
import { createGeometry, defaultGeometry, JUMP_H } from './geometry.js';
import { MAX_SPEED } from '../../shared/protocol.js';

// imported as a namespace so the file also loads against 5da8ca3 (where these tests must fail, not crash)
const { VerticalGuard } = V;
const HOVER_MS = V.HOVER_MS ?? 1200;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const world = JSON.parse(readFileSync(path.join(ROOT, 'public/data/world.json'), 'utf8'));
const T = spots();
const C = campus();
const S = stadiumSurface(world, C.heightAt);
const geo = await defaultGeometry();
const near = (f, s) => Math.abs(f.x - s.x) < 0.11 && Math.abs(f.z - s.z) < 0.11;
const active = () => ({ id: 's1', start: Date.now() - 3600000, end: Date.now() + 86400000, rule: 'points', text: '' });
const pickAnswer = async (c, k) => {
  const n = c.frames.length;
  c.send({ t: 'pick', k });
  return c.nextAfter(n, (m) => m.t === 'got' || (m.t === 'err' && (m.code === 'pick' || m.code === 'server')), 3000);
};
const hsOf = (srv, c) => srv.hub.conns.get(c.w.id)?.meta?.hunt;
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
const loc = (s) => S.toLocal(s.x, s.z);
const feathers = T.spots.filter((s) => s.kind === 'feather');
const fouls = (rs) => rs.filter((r) => r.foul).map((r) => r.foul);
function guardRun(g, states, { resume = null } = {}) {
  const [t0, x0, y0, z0] = states[0];
  g.anchor(t0, { x: x0, y: y0, z: z0 }, resume);
  return states.slice(1).map(([t, x, y, z]) => g.step(t, { x, y, z }));
}
// the path checks as server/hunt/index.js runs them: every foul is a jump (a fresh anchor, the support at the spawn
// floor). -> {rs, fouls, earned: states from time `after` on that counted as supported on a floor at least `high`}
function serverRun(G, states, { resume = null, high = Infinity, after = -Infinity } = {}) {
  const g = new VerticalGuard(G);
  const [t0, x0, y0, z0] = states[0];
  g.anchor(t0, { x: x0, y: y0, z: z0 }, resume);
  const rs = [];
  let earned = 0;
  for (const [t, x, y, z] of states.slice(1)) {
    const r = g.step(t, { x, y, z });
    rs.push(r);
    if (r.foul) g.anchor(t, { x, y, z });
    else if (r.supported && y >= high && t >= after) earned++;
  }
  return { rs, fouls: rs.filter((r) => r.foul).length, earned, g };
}
const box = (cx, cz, hw, hd, y0, y1) => ({ pts: [[cx - hw, cz - hd], [cx + hw, cz - hd], [cx + hw, cz + hd], [cx - hw, cz + hd]], y0, y1 });
const supportedAt = (x, y, z, t = 0) => ({ sup: { t, y, floor: y }, prev: { t, x, y, z, above: 0, supported: true } });

// ================================================================= N7-1 (HIGH, BLOCKING): no rocket after a drop
// Neon's live case: on the north-campus bank (48.1 m, above the west top row), a reconnect within legal travel at the
// foot of the stadium's sheer 12.6 m north end, then ten 50 ms steps of +1.25 m straight up the wall onto the row
const A1 = { x: -140, z: -645 };
const [FOOT_X, FOOT_Z] = worldOf(-44.5, -58.25), [ROW_X, ROW_Z] = worldOf(-44.5, -58);
const ROW_Y = geo.floorAt(ROW_X, ROW_Z, 48), FOOT_Y = geo.floorAt(FOOT_X, FOOT_Z, 40);
function wallRocket(t0) {
  const st = [];
  let t = t0, y = FOOT_Y + 0.51;
  st.push([t, FOOT_X, y, FOOT_Z]);
  for (let i = 0; i < 9; i++) { y += 1.25; st.push([(t += 50), FOOT_X, y, FOOT_Z]); }
  st.push([(t += 50), ROW_X, ROW_Y, ROW_Z]);
  return st;
}
test('N7-1 (stadium): a drop from the north bank to the foot of the stand\'s 12.6 m north end, then 50 ms steps straight up it: fouls, no support on the top row', () => {
  const y0 = geo.groundFloor(A1.x, A1.z);
  assert.ok(y0 > ROW_Y + 0.5 && ROW_Y - FOOT_Y > 12, `the bank (${y0}) is above the top row (${ROW_Y}), the wall ${(ROW_Y - FOOT_Y).toFixed(2)} m`);
  const st = [[0, A1.x, y0, A1.z], [1000, A1.x + 0.5, y0, A1.z], ...wallRocket(12000)];
  // then along the top row
  const t1 = st.at(-1)[0];
  for (let i = 1; i <= 8; i++) { const [x, z] = worldOf(-44.5, -58 + i); st.push([t1 + i * 100, x, geo.floorAt(x, z, ROW_Y + 0.2), z]); }
  const r = serverRun(geo, st, { high: ROW_Y - 0.5, after: 12000 });
  assert.ok(r.fouls > 0, 'the climb is a foul (5da8ca3: none)');
  assert.equal(r.earned, 0, 'no state on the top row is supported (5da8ca3: the climb earned 47.15 m)');
});

test('N7-1 (stadium, live): the same reconnect at the wall foot and climb, then the walk to the west top row\'s feathers: no feather is scored', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'n71a@unr.edu');
  let a = await player(srv, { auth: ok.token });
  const y0 = geo.groundFloor(A1.x, A1.z);
  a.state(A1.x, y0, A1.z); await sleep(100);
  a.state(A1.x + 0.3, y0, A1.z); await sleep(100);
  await a.close();
  // legal travel to the foot (190 m) takes 10.6 s
  await sleep(Math.ceil((Math.hypot(FOOT_X - A1.x, FOOT_Z - A1.z) / MAX_SPEED) * 1000) + 900);
  a = await player(srv, { auth: ok.token });
  const rocket = wallRocket(0);
  for (const [, x, y, z] of rocket) { a.state(x, y, z); await sleep(50); }
  await sleep(150);
  const west = feathers.filter((f) => loc(f)[0] < 0).sort((p, q) => loc(p)[1] - loc(q)[1]);
  assert.ok(west.length >= 1, 'feathers on the west top row');
  let [lx, lz] = [-44.5, -58];
  const got = [];
  for (const f of west) {
    const [flx, flz] = loc(f);
    const n = Math.max(1, Math.ceil(Math.hypot(flx - lx, flz - lz) / 1.4));
    for (let i = 1; i <= n; i++) {
      const [x, z] = worldOf(lx + (flx - lx) * (i / n), lz + (flz - lz) * (i / n));
      a.state(x, i === n ? f.y : geo.floorAt(x, z, ROW_Y + 0.2), z); await sleep(100);
    }
    [lx, lz] = [flx, flz];
    await sleep(150);
    const fd = a.findAt(f);
    if (fd && (await pickAnswer(a, fd.k)).t === 'got') got.push(f.id);
  }
  assert.deepEqual(got, [], `scored ${got.join(', ')} (5da8ca3: 3/3 feathers)`);
  assert.ok(hsOf(srv, a).path.fouls.rise > 0, 'the climb is on the path as a failed check');
  await a.close();
});

// Neon's single-connection flights: a hilltop at 50 m, a drop onto a pad 15 m lower, then 55..70 ms steps up and over
// a chasm onto a roof up to 12.5 m above the pad; and "(D) alone": a jump, a drop 450 ms later, a 23.8 m flight
function chasm(padY, roofX, roofY) {
  const h = (x) => (x < 0 ? 50 : x <= 10 ? padY : 0);
  return createGeometry({ heightAt: h, solids: [box(roofX + 15, 0, 15, 15, 0, roofY)] });
}
function rocketFlight(G, { padY, roofX, roofY, dropAt = 2000, stepMs = 60 }) {
  const st = [[0, -1, 50, 0], [dropAt - 1500, -0.8, 50, 0], [dropAt, 5, padY + 0.51, 0]];
  let t = dropAt, x = 5, y = padY + 0.51;
  // straight up over the pad, then level over the chasm onto the roof
  while (y < roofY + 0.3) { y = Math.min(roofY + 0.3, y + 1.3); st.push([(t += stepMs), x, y, 0]); }
  while (x < roofX + 1) { x = Math.min(roofX + 1, x + 0.9 * MAX_SPEED * (stepMs / 1000)); st.push([(t += stepMs), x, x >= roofX + 1 ? roofY : y, 0]); }
  st.push([(t += 100), roofX + 2, roofY, 0], [(t += 100), roofX + 3, roofY, 0]);
  return serverRun(G, st, { high: roofY - 0.2, after: dropAt });
}
test('N7-1 (synthetic): a drop off a hilltop, then a rocket up and over a 28..37 m chasm onto a roof up to 12.5 m above the pad, and "(D) alone": no landing', () => {
  const cases = [
    { padY: 35, roofX: 47, roofY: 47.5 }, // 37 m, +12.5 m
    { padY: 35, roofX: 38, roofY: 44.5 }, // 28 m, +9.5 m
    { padY: 35, roofX: 30, roofY: 35.5 }, // 20 m, +0.5 m
    { padY: 35, roofX: 12, roofY: 47.5 }, // a 12.5 m wall 2 m from the pad
  ];
  for (const c of cases) for (const stepMs of [50, 55, 70]) {
    const r = rocketFlight(chasm(c.padY, c.roofX, c.roofY), { ...c, stepMs });
    assert.ok(r.fouls > 0 && r.earned === 0, `${JSON.stringify(c)} every ${stepMs} ms: fouls ${r.fouls}, supported on the roof ${r.earned} (5da8ca3: none, a landing)`);
  }
  // (D) alone: a jump off the hilltop at t = 100, a 13.5 m drop at t = 550 (no reset of the jump's clock), then 23.8 m
  // over the chasm onto a roof 0.5 m above the drop's end
  const G = chasm(35, 28.8, 37.9);
  const st = [[0, -1, 50, 0], [100, -0.5, 50.9, 0], [550, 5, 37.4, 0]];
  for (let x = 5, t = 550; x < 29.8;) { x = Math.min(29.8, x + 1.75); st.push([(t += 100), x, x >= 29.8 ? 37.9 : 37.6, 0]); }
  st.push([st.at(-1)[0] + 100, 31, 37.9, 0]);
  const r = serverRun(G, st, { high: 37.7, after: 550 });
  assert.ok(r.fouls > 0 && r.earned === 0, `(D) alone: fouls ${r.fouls}, supported on the roof ${r.earned} (5da8ca3: a landing)`);
});

// every tall roof or landmark top on the campus with a pad 2..42 m from its edge, 2.2..12.6 m below it, a clear line
// over to it and no floor on the way a jump reaches it from: a support up to 15 m above the pad, a drop onto it, then
// a rocket up and over
function campusTargets() {
  const out = [];
  for (const s of geo.list) {
    const cx = (s.bb[0] + s.bb[2]) / 2, cz = (s.bb[1] + s.bb[3]) / 2;
    if (s.y1 - C.heightAt(cx, cz) <= 2.5) continue;
    let best = null;
    for (let k = 0; k < 16 && !best; k++) {
      const ang = (k * Math.PI) / 8, dx = Math.cos(ang), dz = Math.sin(ang);
      let e = 0;
      while (e < 120 && geo.solidsAt(cx + dx * e, cz + dz * e).includes(s)) e += 0.5;
      const lx = cx + dx * Math.max(0, e - 1), lz = cz + dz * Math.max(0, e - 1);
      if (Math.abs(geo.floorAt(lx, lz, s.y1 + 0.1) - s.y1) > 0.2) continue;
      for (let dist = 2; dist <= 42; dist += 2) {
        const tx = lx + dx * dist, tz = lz + dz * dist, tf = geo.groundFloor(tx, tz);
        if (tf < s.y1 - 12.6 || tf > s.y1 + 0.5 || geo.insideAt(tx, tz, tf + 0.51)) continue;
        // a clear line over, and no floor on the way (or at the pad) within a jump onto a ledge of the top: a roof
        // the ground reaches by a step or a jump is no target
        let blocked = tf > s.y1 - 2.2;
        for (let m = 0; m < dist + 0.5 && !blocked; m += 0.5) {
          const x = tx - dx * m, z = tz - dz * m;
          blocked = !!geo.blocksAt(x, z, s.y1 + 0.2, s.y1 + 0.4) || (m < dist - 0.5 && geo.floorAt(x, z, s.y1 - 0.1) > s.y1 - 2.2);
        }
        if (!blocked) { best = { id: s.id || s.kind, y1: s.y1, dist, tf, tx, tz, lx, lz, dx, dz }; break; }
      }
    }
    if (best) out.push(best);
  }
  return out;
}
function campusRocket(b, drop, stepMs) {
  const S0 = b.tf + drop, st = [];
  let t = 0, y = b.tf + 0.51, x = b.tx, z = b.tz;
  const resume = supportedAt(b.tx + b.dx * 1, S0, b.tz + b.dz * 1);
  st.push([0, b.tx + b.dx * 1, S0, b.tz + b.dz * 1], [(t = 2000), x, y, z]);
  while (y < b.y1 + 0.3) { y = Math.min(b.y1 + 0.3, y + 1.3); st.push([(t += stepMs), x, y, z]); }
  let gone = 0;
  const v = 0.9 * MAX_SPEED * (stepMs / 1000);
  while (gone < b.dist + 1) { gone = Math.min(b.dist + 1, gone + v); x = b.tx - b.dx * gone; z = b.tz - b.dz * gone; st.push([(t += stepMs), x, gone >= b.dist + 1 ? b.y1 : y, z]); }
  st.push([(t += 100), x - b.dx, b.y1, z - b.dz]);
  return serverRun(geo, st, { resume, high: b.y1 - 0.2, after: 2000 });
}
test('N7-1 (campus): a drop onto a pad by every tall roof and landmark top, then a rocket up and over onto it (16 roofs, the N5-1 landmarks, the Student Union sign): no landing', () => {
  const targets = campusTargets();
  assert.ok(targets.length >= 30, `${targets.length} roofs and tops with a pad`);
  const won = new Set();
  let runs = 0;
  for (const b of targets) for (const drop of [3.5, 15]) for (const stepMs of [55, 70]) {
    runs++;
    const r = campusRocket(b, drop, stepMs);
    if (r.earned > 0) won.add(`${b.id} (+${(b.y1 - b.tf).toFixed(1)} m over ${b.dist} m)`);
  }
  assert.deepEqual([...won], [], `${won.size} of ${targets.length} tops landed on (5da8ca3: Neon's 16 roofs and the landmarks)`);
  console.log(`N7-1 campus: ${targets.length} roofs and tops, ${runs} drop-and-rocket runs, no landing`);
});

// ================================================================= N7-2 (MEDIUM, BLOCKING): no hover on implied landings
function hover({ bobDown, downMs, upMs, at, secs = 32.5 }) {
  const G = createGeometry({ heightAt: () => 0, solids: [] });
  const g = new VerticalGuard(G);
  g.anchor(0, { x: 0, y: 0, z: 0 });
  let t = 0, x = 0, y = 0;
  const step = (dt, ny) => { t += dt; x += 0.8 * (dt / 1000) * 3.6; y = ny; return g.step(t, { x, y, z: 0 }); };
  for (const [dt, ny] of [[100, 0.6], [100, 1.0], [100, at]]) { const r = step(dt, ny); if (r.foul) return { t, start: 300, early: r.foul }; }
  const start = t;
  while (t - start < secs * 1000) {
    let r = step(downMs, at - bobDown);
    if (r.foul) return { t, start, foul: r.foul, hoverFoul: r.hoverFoul };
    r = step(upMs, at);
    if (r.foul) return { t, start, foul: r.foul, hoverFoul: r.hoverFoul };
  }
  return { t, start, foul: null };
}
test('N7-2: Neon\'s 32.5 s hover at +1.34..1.42 m with 1..8 cm bobs (100/520 ms, 600/320 ms, 100/500 ms) is a foul within the hover limit', () => {
  const cases = [
    { bobDown: 0.08, downMs: 100, upMs: 520, at: 1.42 },
    { bobDown: 0.01, downMs: 600, upMs: 320, at: 1.43 },
    { bobDown: 0.01, downMs: 100, upMs: 500, at: 1.43 },
    { bobDown: 0.05, downMs: 100, upMs: 520, at: 1.39 },
    { bobDown: 0.04, downMs: 100, upMs: 640, at: 1.2 },
  ];
  const out = [];
  for (const c of cases) {
    const r = hover(c);
    out.push(`${c.downMs}/${c.upMs} ms at +${c.at}: ${r.foul ? `${r.foul} after ${r.t - r.start} ms` : 'no foul'}`);
    assert.ok(r.foul && r.hoverFoul, `${JSON.stringify(c)}: ${JSON.stringify(r)} (5da8ca3: 32.5 s, no foul)`);
    // the limit is HOVER_MS of time up there; a bob counts the least time a body that landed in it spent up there
    // (0.42 s of a 0.62 s cycle at +1.42 m), so the hover lasts at most two cycles past it
    assert.ok(r.t - r.start <= HOVER_MS + 2 * (c.downMs + c.upMs), `${JSON.stringify(c)} hovered ${r.t - r.start} ms`);
  }
  // held at one height (no bob) at any cadence: a foul within 3 s (a landing in a long interval counts only the
  // least time up there, the unseen air time catches the rest)
  const G = createGeometry({ heightAt: () => 0, solids: [] });
  let worst = 0;
  for (const h of [0.72, 0.75, 0.9, 1.2, 1.43]) for (const dt of [50, 100, 150, 250, 400, 600]) {
    const g = new VerticalGuard(G);
    g.anchor(0, { x: 0, y: 0, z: 0 });
    g.step(100, { x: 0.3, y: 0.5, z: 0 });
    let t = 100, x = 0.3, at = null;
    while (t < 20000 && at === null) { t += dt; x += (3 * dt) / 1000; if (g.step(t, { x, y: h, z: 0 }).foul) at = t - 100; }
    assert.ok(at !== null && at <= 3000, `held at +${h} m every ${dt} ms: ${at ?? 'no foul'}`);
    worst = Math.max(worst, at);
  }
  console.log(`N7-2: ${out.join('; ')}; held at one height +0.72..1.43 m every 50..600 ms: a foul within ${worst} ms`);
});

// ================================================================= Codex 9 (BLOCKING): a 2.718 m deck
// Codex's trace: the 20 m deck of Codex 8 B1 narrowed to 2.718 m round a 1 x 2 m wall (0.359 m of deck beyond each
// face), the controller walking round it via z = 1.35 to 0.001 m, analog input min(0.16, 0.9 x distance)
function preciseWalk(c, wps, tol = 0.001, an = (d) => Math.min(0.16, 0.9 * d)) {
  const inp = (a) => ({ move: () => ({ x: 0, y: 1, analog: a }), running: () => false, consumeJump: () => false, consumeBike: () => false, consumeHorse: () => false });
  const out = [[0, c.x, c.y, c.z]];
  let wi = 0, f = 0;
  while (wi < wps.length && f < 6000) {
    const [tx, tz] = wps[wi], d = Math.hypot(tx - c.x, tz - c.z);
    if (d < tol) { wi++; continue; }
    c.update(1 / 60, inp(an(d)), Math.atan2(-(tz - c.z), tx - c.x));
    out.push([++f * (1000 / 60), c.x, c.y, c.z]);
  }
  return out;
}
test('Codex 9: a controller walk round a wall on a 2.718 m deck is no foul at its ends only (a fresh budget) or every 100 ms; too fast and a full-width wall still are', async () => {
  const { Collision } = await import(path.join(ROOT, 'src/engine/collision.js'));
  const { Controller } = await import(path.join(ROOT, 'src/player/controller.js'));
  const col = new Collision();
  col.add({ type: 'box', x: 0, z: 0, w: 20, d: 2.718, y0: 9, y1: 10 }); col.add({ type: 'box', x: 0, z: 0, w: 1, d: 2, y0: 10, y1: 18 });
  const ctx = { world: { meta: { bounds: { minX: -500, maxX: 500, minZ: -500, maxZ: 500 } } }, heightAt: () => 0, events: new EventTarget() };
  const G = createGeometry({ heightAt: () => 0, solids: [box(0, 0, 10, 1.359, 9, 10), box(0, 0, 0.5, 1, 10, 18)] });
  const c = new Controller(ctx, col);
  c.place(-1.5, 0, 0); c.x = -1.5; c.z = 0; c.y = 10;
  const fr = preciseWalk(c, [[-1.5, 1.35], [1.5, 1.35], [1.5, 0]]);
  const end = fr.at(-1);
  assert.ok(Math.hypot(end[1] - 1.5, end[3]) < 0.01, `arrived: ${end}`);
  assert.ok(fr.every((q) => Math.abs(q[2] - 10) < 0.01), 'the body stayed on the deck');
  assert.ok(Math.max(...fr.map((q) => q[3])) > 1.35, 'along the deck\'s edge');
  const res = supportedAt(-1.5, 10, 0);
  const sparse = guardRun(new VerticalGuard(G), [fr[0], end], { resume: res });
  assert.deepEqual(fouls(sparse), [], `the ends only, ${end[0].toFixed(0)} ms apart (5da8ca3: inside)`);
  assert.equal(sparse[0].unsure, false, 'settled: a way round was found');
  // Codex's frames 6..378, the second check
  const part = guardRun(new VerticalGuard(G), [fr[6], fr[Math.min(378, fr.length - 1)]], { resume: supportedAt(fr[6][1], 10, fr[6][3], fr[6][0]) });
  assert.deepEqual(fouls(part), [], 'frames 6..378 (5da8ca3: inside)');
  const dense = fr.filter((_, i) => i % 6 === 0).concat([end]);
  assert.deepEqual(fouls(guardRun(new VerticalGuard(G), dense, { resume: res })), [], 'every 100 ms');
  // too fast for the way round (2.9 m of travel in 160 ms; it is 4.7 m), and the full-width wall on a 2 m bridge
  assert.deepEqual(fouls(guardRun(new VerticalGuard(G), [fr[0], [160, end[1], end[2], end[3]]], { resume: res })), ['inside']);
  const B = createGeometry({ heightAt: () => 0, solids: [box(0, 0, 20, 1, 9, 10), box(0, 0, 0.5, 1, 10, 18)] });
  for (const dt of [2430, 6000]) assert.deepEqual(fouls(guardRun(new VerticalGuard(B), [[0, -1.5, 10, 0], [dt, 1.5, 10, 0]], { resume: res })), ['inside'], `the full-width wall after ${dt} ms`);
  // a deck too narrow for the body (0.3 m beyond each face, less than its 0.34 m radius): no way round
  const N = createGeometry({ heightAt: () => 0, solids: [box(0, 0, 10, 1.3, 9, 10), box(0, 0, 0.5, 1, 10, 18)] });
  assert.deepEqual(fouls(guardRun(new VerticalGuard(N), [[0, -1.5, 10, 0], [6000, 1.5, 10, 0]], { resume: res })), ['inside'], 'a deck 0.3 m beyond the wall');
});

// ================================================================= N7-3 (LOW): what the caps leave untried is settled
const prisonWalls = (cx = 0, cz = 0, y0 = 0, y1 = 10) => [box(cx, cz - 4.5, 5, 0.5, y0, y1), box(cx, cz + 4.5, 5, 0.5, y0, y1), box(cx - 4.5, cz, 0.5, 5, y0, y1), box(cx + 4.5, cz, 0.5, 5, y0, y1)];
test('N7-3: a sealed box and a full-width bridge wall with a distant solid in the search box are fouls, not UNVERIFIED-DETOUR; a wall whose way round is past the cap stays unsure', () => {
  // a sealed box and one unrelated solid 35 m away
  const prison = createGeometry({ heightAt: () => 0, solids: [...prisonWalls(), box(35, 25, 2, 2, 0, 10)] });
  for (const dt of [4400, 5000, 6000, 12000]) {
    const r = guardRun(new VerticalGuard(prison), [[0, 0, 0, 0], [dt, 8, 0, 0]])[0];
    assert.deepEqual([r.foul, r.unsure], ['inside', false], `out of a sealed box after ${dt} ms with a solid 35 m off (5da8ca3: unsure, no foul)`);
  }
  // a full-width wall on a 2 m bridge, and a solid floating 35 m off the bridge (no floor under it)
  const bridge = createGeometry({ heightAt: () => 0, solids: [box(0, 0, 40, 1, 9, 10), box(0, 0, 0.5, 1, 10, 18), box(20, 30, 2, 2, 9, 30)] });
  for (const dt of [5200, 6000, 12000]) {
    const r = guardRun(new VerticalGuard(bridge), [[0, -3, 10, 0], [dt, 3, 10, 0]], { resume: supportedAt(-3, 10, 0) })[0];
    assert.deepEqual([r.foul, r.unsure], ['inside', false], `across the bridge wall after ${dt} ms (5da8ca3: unsure, no foul)`);
  }
  // a sealed box on the campus (the Quad), after 4.4 and 6 s
  const quad = world.places.find((p) => p.name.toLowerCase().includes('the quad'));
  const qy = C.heightAt(quad.x, quad.z);
  const Q = createGeometry({ heightAt: C.heightAt, solids: [...geo.list.map((s) => ({ pts: s.pts, cyl: s.cyl, y0: s.y0, y1: s.y1, kind: s.kind, id: s.id })), ...prisonWalls(quad.x, quad.z, qy - 2, qy + 10)] });
  for (const dt of [4400, 6000]) {
    const r = guardRun(new VerticalGuard(Q), [[0, quad.x, C.heightAt(quad.x, quad.z), quad.z], [dt, quad.x + 8, C.heightAt(quad.x + 8, quad.z), quad.z]])[0];
    assert.deepEqual([r.foul, r.unsure], ['inside', false], `out of a sealed box on the Quad after ${dt} ms (5da8ca3: unsure, no foul)`);
  }
  // the long wall: its way round (84.8 m) is within the time and past the cap: unsure; longer than the time: a foul
  const long = createGeometry({ heightAt: () => 0, solids: [box(0, 0, 0.5, 42, 0, 10)] });
  const lr = guardRun(new VerticalGuard(long), [[0, -2, 0, 0], [4720, 2, 0, 0]])[0];
  assert.deepEqual([lr.foul, lr.unsure], [null, true], 'the way round is within the time but past the cap: unsure');
  assert.deepEqual(fouls(guardRun(new VerticalGuard(long), [[0, -2, 0, 0], [4400, 2, 0, 0]])), ['inside']);
});

// ================================================================= Codex 9 (low): starvation and the work ceiling
test('Codex 9 (low): a foul from a search that never ran (budget spent) says so in hunt-report', () => {
  const log = new PathLog(0);
  log.step(100, { x: 0, y: 0, z: 0 }, 0, { v: { rise: 0 } });
  log.step(400, { x: 3, y: 0, z: 0 }, 3, { v: { rise: 0, foul: 'inside', starved: true } });
  log.jump(400, { x: 3, y: 0, z: 0 }, 'foul', { foul: 'inside' });
  const snap = log.snap(500, { x: 3, y: 0, z: 0 });
  assert.equal(snap.starved, 1);
  const rows = [{ id: 1, ts: Date.now(), spot: 'leaf-01', kind: 'leaf', points: 1, scored: 1, signed_in: 1, conn: 'c#1', ip_hash: 'ab', session: 's', path: JSON.stringify(snap) }];
  const store = { db: { prepare: () => ({ all: () => rows }) }, q: { score: { get: () => null } } };
  const out = [];
  accountReport(store, { id: 1, pid: 'p', name: 'n', created: Date.now(), last_seen: Date.now(), points: 1 }, { out });
  const txt = out.join('\n');
  assert.match(txt, /INSIDE-SOLID/);
  assert.match(txt, /1 of the segments through a solid after a reporting gap had no way-round search: the server's detour budget was spent/);
});

test('detour work: the samples and grid entries a search looks at stay within its budget (a ceiling, measured on the campus)', () => {
  // count the geometry calls the searches make, around the stadium and the campus's tall solids
  let calls = 0;
  const W = { ...geo };
  for (const k of ['blocksAt', 'floorAt']) W[k] = (...a) => { calls++; return geo[k](...a); };
  let entries = 0;
  W.solidsIn = (x0, z0, x1, z1, rel, max, meter) => { const r = geo.solidsIn(x0, z0, x1, z1, rel, max, meter); entries = Math.max(entries, meter?.n ?? 0); return r; };
  const tall = geo.list.filter((s) => s.y1 - s.y0 > 6).slice(0, 400);
  let worst = 0, worstMs = 0, n = 0;
  for (const s of tall) {
    const cx = (s.bb[0] + s.bb[2]) / 2, cz = (s.bb[1] + s.bb[3]) / 2, w = (s.bb[2] - s.bb[0]) / 2 + 3;
    const ax = cx - w, bx = cx + w, ya = C.heightAt(ax, cz), yb = C.heightAt(bx, cz);
    for (const dt of [1200, 3000, 6000]) {
      const g = new VerticalGuard(W);
      g.anchor(0, null, supportedAt(ax, ya, cz));
      const c0 = calls, t0 = performance.now();
      const r = g.step(dt, { x: bx, y: yb, z: cz });
      const ms = performance.now() - t0, used = calls - c0;
      n++;
      // the step's own checks (the segment, the floors under it) are not the search's: at most a few hundred calls
      assert.ok(used <= (V.DETOUR_PROBES ?? 1500) + 4 * Math.ceil((2 * w) / 0.02) + 64, `${s.id}: ${used} geometry calls (probes ${r.probes})`);
      worst = Math.max(worst, r.probes); worstMs = Math.max(worstMs, ms);
    }
  }
  assert.ok(entries <= (V.DETOUR_PROBES ?? 1500) / (V.DETOUR_ENTRY_COST ?? 1 / 16) + 1, `grid entries ${entries}`);
  console.log(`detour work: ${n} blocked steps round the campus's tall solids, worst ${worst} probes, ${worstMs.toFixed(2)} ms, most grid entries in one search ${entries}`);
});

// ================================================================= honest play stays clean (the real controller)
let cw = null;
async function clientWorld() {
  if (cw) return cw;
  const { LANDMARKS } = await import(path.join(ROOT, 'src/landmarks/index.js'));
  const { roofModel } = await import(path.join(ROOT, 'src/world/buildings.js'));
  const { Collision } = await import(path.join(ROOT, 'src/engine/collision.js'));
  const { Controller } = await import(path.join(ROOT, 'src/player/controller.js'));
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
function drive(ctx, col, Controller, start, wps, { mode = 'walk', run = false, jumpEvery = 0, maxMs = 18000, local = false, onTop = false } = {}) {
  const c = new Controller(ctx, col);
  const [sx, sz] = local ? worldOf(...start) : start;
  c.place(sx, sz, 0);
  if (onTop) { c.x = sx; c.z = sz; c.y = Math.max(C.heightAt(sx, sz), col.topUnder(sx, sz, 1e9)); }
  if (mode !== 'walk') c.setMode(mode);
  let wi = 0, n = 0;
  const out = [[0, c.x, c.y, c.z]];
  for (let f = 0; f < Math.round(maxMs / (1000 / 60)) && wi < wps.length; f++) {
    const [tx, tz] = local ? worldOf(...wps[wi]) : wps[wi];
    if (Math.hypot(tx - c.x, tz - c.z) < 0.6) { wi++; f--; continue; }
    c.update(1 / 60, { move: () => ({ x: 0, y: 1, analog: 1 }), running: () => run, consumeJump: () => jumpEvery > 0 && ++n % jumpEvery === 0, consumeBike: () => false, consumeHorse: () => false }, Math.atan2(-(tz - c.z), tx - c.x));
    out.push([(f + 1) * (1000 / 60), c.x, c.y, c.z]);
  }
  return out;
}
function sampled(fr, stride, drops, offset = 0) {
  const s = [fr[0]];
  let i = stride + offset;
  while (i < fr.length) { s.push(fr[i]); i += drops && i % 42 === 0 ? stride * 3 : stride; }
  if (s.at(-1) !== fr.at(-1)) s.push(fr.at(-1));
  return s;
}
test('HF8 honest: continuous bunny hops (Quad, both stadium aisles), hopping down the rows, a walk off the stand\'s end, every 100 ms and with 300 ms drops: no foul', async () => {
  const { ctx, col, Controller } = await clientWorld();
  const quad = world.places.find((p) => p.name.toLowerCase().includes('the quad'));
  const routes = [
    ['Quad: run + continuous hops', [quad.x, quad.z], [[quad.x, quad.z + 90], [quad.x - 50, quad.z + 90]], { run: true, jumpEvery: 1 }],
    ['Quad: walk + continuous hops', [quad.x, quad.z], [[quad.x + 60, quad.z]], { jumpEvery: 1 }],
    ['Mackay west aisle: run + continuous hops up', [-6, 0], [[-44.5, 0], [-44.5, -20]], { run: true, jumpEvery: 1, local: true }],
    ['Mackay east aisle: run + continuous hops up', [6, 0], [[44.5, 0], [44.5, 20]], { run: true, jumpEvery: 1, local: true }],
    ['Mackay west: hop down the rows', [-45, 0], [[-3, 0]], { run: true, jumpEvery: 2, local: true, onTop: true, maxMs: 6000 }],
    ['Mackay west: down the rows across, hopping', [-45, -20], [[-3, 10]], { run: true, jumpEvery: 7, local: true, onTop: true, maxMs: 8000 }],
    ['Mackay west: bike down the rows', [-45, 0], [[-3, 0]], { mode: 'bike', run: true, jumpEvery: 2, local: true, onTop: true, maxMs: 6000 }],
    ['Mackay west: run along the top row and off its end', [-44.5, 20], [[-44.5, 90]], { run: true, local: true, onTop: true, maxMs: 9000 }],
  ];
  const bad = [];
  let n = 0;
  for (const [name, start, wps, o] of routes) {
    const fr = drive(ctx, col, Controller, start, wps, o);
    for (const [drops, offset] of [[false, 0], [true, 0], [true, 2], [true, 4]]) {
      const s = sampled(fr, 6, drops, offset);
      const g = new VerticalGuard(geo);
      const [t0, x0, y0, z0] = s[0];
      if (o.onTop) g.anchor(t0, null, { sup: { t: t0, y: y0, floor: geo.floorAt(x0, z0, y0) }, prev: { t: t0, x: x0, y: y0, z: z0, above: 0, supported: true } });
      else g.anchor(t0, { x: x0, y: y0, z: z0 });
      n++;
      for (const [t, x, y, z] of s.slice(1)) {
        const r = g.step(t, { x, y, z });
        if (r.foul) { bad.push(`${name}${drops ? ` (drops, offset ${offset})` : ''}: ${r.foul} at ${t.toFixed(0)} ms (rise ${r.rise.toFixed(2)}, arc ${r.arc.toFixed(2)}, hover ${r.liftMs.toFixed(0)} ms)`); break; }
      }
    }
  }
  assert.deepEqual(bad, [], `${bad.length} of ${n} honest traces fouled`);
  console.log(`HF8 honest: ${n} traces (${routes.length} routes, every 100 ms and with 300 ms drops at three offsets), no foul; jump height ${JUMP_H.toFixed(2)} m`);
});
