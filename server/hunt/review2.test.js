// Regression tests for the second Neon review of 41b6b65 (docs/hunt/review-hunt-neon-2.md, N2-N5; N1 is in
// spots.test.js, the vertical rules on their own and honest play with the real controller in vertical.test.js). Each
// test replays the attack against a real server and fails on 41b6b65.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { huntServer, player, signIn, walkTo, spots, sleep, POLICY_MODES, modeOpts, lastPick, showsFlaggedPath } from './testkit.js';
import { campus } from '../ambient/sim/index.js';
import { stadiumSurface } from './stadium.js';
import { accountReport } from './report.js';
import { openHuntStore } from './store.js';
import { PathLog } from './path.js';
import { seasonConfig } from './index.js';
import { runHunt } from '../admin/cli.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const world = JSON.parse(readFileSync(path.join(ROOT, 'public/data/world.json'), 'utf8'));
const T = spots();
const C = campus();
const common = T.spots.filter((s) => s.tier === 'common');
const lonely = common.filter((s) => T.spots.every((o) => o === s || Math.hypot(o.x - s.x, o.z - s.z) > 60));
const far = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const near = (f, s) => Math.abs(f.x - s.x) < 0.11 && Math.abs(f.z - s.z) < 0.11;
const active = () => ({ id: 's1', start: Date.now() - 3600000, end: Date.now() + 86400000, rule: 'points', text: '' });
// a hunt clock that runs with real time and can be moved on (the hub keeps the real one)
const shiftClock = () => { const c = { off: 0, now: () => Date.now() + c.off, add(ms) { c.off += ms; } }; return c; };
const S = stadiumSurface(world, C.heightAt);
function worldOf(lx, lz) {
  const o = S.toLocal(0, 0), ex = S.toLocal(1, 0), ez = S.toLocal(0, 1);
  const a = ex[0] - o[0], b = ez[0] - o[0], c = ex[1] - o[1], d = ez[1] - o[1];
  const det = a * d - b * c, rx = lx - o[0], rz = lz - o[1];
  return [(d * rx - b * rz) / det, (-c * rx + a * rz) / det];
}
const feathers = T.spots.filter((s) => s.kind === 'feather');
const westF = feathers.filter((s) => s.stand === 'west');
const waitFind = async (c, s, ms = 3000) => c.findAt(s) || (await c.next((m) => m.t === 'finds' && m.add.some((x) => near(x, s)), ms), c.findAt(s));
const pickAnswer = async (c, k) => {
  const n = c.frames.length;
  c.send({ t: 'pick', k });
  return c.nextAfter(n, (m) => m.t === 'got' || (m.t === 'err' && m.code === 'pick' && m.k === k), 3000);
};
const withdrawn = (c, k) => c.frames.some((m) => m.t === 'finds' && m.del.includes(k));
async function line(c, from, to, yAt, { step = 1.6, everyMs = 100, mode = 0 } = {}) {
  const n = Math.max(1, Math.ceil(far(from, to) / step));
  for (let i = 1; i <= n; i++) {
    const x = from.x + (to.x - from.x) * (i / n), z = from.z + (to.z - from.z) * (i / n);
    c.state(x, yAt(x, z), z, mode);
    await sleep(everyMs);
  }
}
async function account(srv, email) {
  const c0 = await player(srv);
  const ok = await signIn(c0, email);
  await c0.close();
  return ok;
}
const reportOf = (srv, pid) => {
  const st = srv.hub.hunt.store;
  return accountReport(st, st.q.byPid.get(pid), {});
};
const lastRowFlags = (r) => (r.lines.filter((l) => /^\s+\d{4}-\d\d-\d\d /.test(l)).at(-1) || '').trim().split(/\s+/);

// ---------------------------------------------------------------- N2
test('N2: the stadium elevator (+2.6 m per 100 ms from turf height inside the stand) is a jump: the feather goes, the pick fails; after the travel rule the pickup is flagged', async (t) => {
  // HF4: walking into the stand at turf height is already INSIDE-SOLID, and on the top row after the elevator every
  // state rises higher than a jump from the spawn floor (UNSUPPORTED-RISE), so there is no pickup to flag at all
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'elevator@unr.edu');
  const a = await player(srv, { auth: ok.token });
  const f = westF[1], f2 = westF.find((x) => x !== f);
  const [flx, flz] = S.toLocal(f.x, f.z);
  const turfY = T.groundAt(...worldOf(0, flz));
  const [sx, sz] = worldOf(flx - Math.sign(flx) * 30, flz);
  a.state(sx, turfY, sz);
  await sleep(50);
  await line(a, { x: sx, z: sz }, f, () => turfY);
  for (let i = 1; i <= 5; i++) { a.state(f.x, Math.min(f.y, turfY + 2.6 * i), f.z); await sleep(100); }
  const u = { x: (f2.x - f.x) / far(f, f2), z: (f2.z - f.z) / far(f, f2) };
  const away = { x: f.x + u.x * 22, z: f.z + u.z * 22 };
  await line(a, f, away, () => f.y);
  await line(a, away, f, () => f.y);
  await sleep(200);
  assert.equal(a.findAt(f), null, 'no feather for the elevator');
  assert.equal(a.count((m) => m.t === 'got'), 0);
  const fouls = srv.hub.conns.get(a.w.id).meta.hunt.path.fouls;
  assert.ok(fouls.inside > 0 && fouls.rise > 0, JSON.stringify(fouls));
});

for (const mode of POLICY_MODES) test(mode === 'season' ? 'N2: on the top row, -12.8 m in one packet is a jump; 2.8 m above the ground answers air [season active]' : 'N2: on the top row, -12.8 m in one packet is a jump; no season: a pick 2.8 m above the ground scores, flagged with its path', async (t) => {
  const srv = await huntServer(t, modeOpts(mode));
  const a = await player(srv);
  const f = westF[0];
  // up the middle aisle at a run from the turf (HF4: a spawn on the top row is not on a floor reached from the ground)
  const [flx] = S.toLocal(f.x, f.z);
  const g = (x, z) => T.groundAt(x, z);
  const [x0, z0] = worldOf(Math.sign(flx) * 8, 0), [x1, z1] = worldOf(flx, 0);
  a.state(x0, g(x0, z0), z0);
  await sleep(50);
  await line(a, { x: x0, z: z0 }, { x: x1, z: z1 }, g, { step: 0.72, mode: 1 });
  await line(a, { x: x1, z: z1 }, f, () => f.y, { step: 1.2, mode: 1 });
  const k = (await waitFind(a, f)).k;
  a.state(f.x, f.y - 12.8, f.z);
  await a.next((m) => m.t === 'finds' && m.del.includes(k), 2000);
  const fo = srv.hub.conns.get(a.w.id).meta.hunt.path.fouls;
  assert.ok(fo.inside > 0, `12.8 m under the top row is inside the stand: ${JSON.stringify(fo)}`);
  // the turf skim: 2.8 m over the ground, a common find within reach
  const s = lonely[4];
  const b = await player(srv);
  await walkTo(b, s);
  const kb = (await waitFind(b, s)).k;
  for (const dy of [1, 2, 2.8]) { b.state(s.x, s.y + dy, s.z); await sleep(60); }
  const ans = await pickAnswer(b, kb);
  if (mode === 'flag') {
    // fix round (review Neon 87 Q1-4): with no season a pick from up there is flagged, not refused
    assert.equal(ans.t, 'got', JSON.stringify(ans));
    const { path, report } = lastPick(srv);
    assert.ok(path.checks.air > 0 && report.flags.airborne > 0 && showsFlaggedPath(report), report.lines.join('\n'));
    return;
  }
  assert.ok(ans.why === 'air' || ans.why === 'gone', JSON.stringify(ans));
});

test('N2: a legitimate climb up the stand aisle at a run, with a normal jump on the way, keeps the finds and picks the feather; no LEAP or AIRBORNE', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'climber@unr.edu');
  const a = await player(srv, { auth: ok.token });
  // the west feather nearest the middle aisle (local z 0)
  const f = westF.reduce((m, x) => (Math.abs(S.toLocal(x.x, x.z)[1]) < Math.abs(S.toLocal(m.x, m.z)[1]) ? x : m));
  const [flx, flz] = S.toLocal(f.x, f.z);
  const g = (x, z) => T.groundAt(x, z);
  const [x0, z0] = worldOf(0, 0), [x1, z1] = worldOf(flx, 0);
  a.state(x0, g(x0, z0), z0);
  await sleep(50);
  // 20 m across the turf at a run, then a jump on the spot (7.4 m/s, g 24, sampled every 100 ms)
  const [xm, zm] = worldOf(Math.sign(flx) * 20, 0);
  const RUN = 1; // the reported mode: running (7.2 m/s)
  await line(a, { x: x0, z: z0 }, { x: xm, z: zm }, g, { step: 0.72, mode: RUN });
  for (const dy of [0.62, 1.0, 1.14, 1.0, 0.62, 0]) { a.state(xm, g(xm, zm) + dy, zm, RUN); await sleep(100); }
  // up the aisle row by row (the server's surface, which matches the client's colliders) and along the top row
  await line(a, { x: xm, z: zm }, { x: x1, z: z1 }, g, { step: 0.72, mode: RUN });
  await line(a, { x: x1, z: z1 }, f, () => f.y, { step: 0.72, mode: RUN });
  const fd = await waitFind(a, f);
  assert.ok(fd, 'the feather is there');
  assert.equal(a.count((m) => m.t === 'finds' && m.del.length > 0), 0, 'nothing withdrawn on the way');
  assert.equal((await pickAnswer(a, fd.k)).t, 'got');
  const row = lastRowFlags(reportOf(srv, ok.account.pid));
  for (const fl of ['LEAP', 'AIRBORNE', 'THROUGH-BUILDING', 'SPEED', 'OVER-MODE-SPEED']) assert.ok(!row.includes(fl), `${fl} on an honest climb: ${row.join(' ')}`);
});

// ---------------------------------------------------------------- N3
// fix/hunt-flags: each N3 attack runs twice: with a season active, the foul as before (finds withdrawn); with no season,
// the flag policy (server/hunt/index.js verdictAction): nothing withdrawn, the pickup flagged with its path
for (const mode of POLICY_MODES) test(mode === 'season' ? 'N3: rising 2.5 m per 100 ms to +15 m, 4 s silent, landing in one packet: finds withdrawn, no pick [season active]' : 'N3: rising 2.5 m per 100 ms to +15 m, 4 s silent, landing in one packet: no season, the find stays and the pickup is flagged with its path', async (t) => {
  const clk = shiftClock();
  const srv = await huntServer(t, { clock: clk, ...modeOpts(mode) });
  const a = await player(srv);
  const s = lonely[5];
  await walkTo(a, s);
  const k = (await waitFind(a, s)).k;
  for (let i = 1; i <= 6; i++) { a.state(s.x, s.y + 2.5 * i, s.z); await sleep(100); }
  clk.add(4000);
  a.state(s.x, s.y, s.z);
  await sleep(150);
  if (mode === 'flag') {
    assert.ok(!withdrawn(a, k), 'no season: nothing withdrawn');
    assert.equal((await pickAnswer(a, k)).t, 'got');
    const { path, report } = lastPick(srv);
    assert.ok(path.checks.rise + path.checks.air + path.checks.fall > 0, JSON.stringify(path.checks));
    assert.ok(['unsupported-rise', 'airborne', 'fast-fall'].some((f) => report.flags[f] > 0), report.lines.join('\n'));
    assert.ok(showsFlaggedPath(report), report.lines.join('\n'));
    return;
  }
  assert.ok(withdrawn(a, k));
  assert.notEqual((await pickAnswer(a, k)).t, 'got');
  assert.equal(a.findAt(s), null);
});

for (const mode of POLICY_MODES) test(mode === 'season' ? 'N3: a teleport landing 15 m up, a 4 s silent glide of 20.4 m and a one-packet landing next to a find: a jump, no find [season active]' : 'N3: a teleport landing 15 m up, a 4 s silent glide of 20.4 m and a one-packet landing next to a find: no season, the teleport is still a jump; the glide is flagged on the path', async (t) => {
  const clk = shiftClock();
  const srv = await huntServer(t, { clock: clk, ...modeOpts(mode) });
  const a = await player(srv);
  const s = lonely[6];
  const dir = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dz]) => !C.inside(s.x + dx * 20.4, s.z + dz * 20.4));
  const P = { x: s.x + dir[0] * 20.4, z: s.z + dir[1] * 20.4 };
  // start somewhere else and clear the travel rule there
  const o = lonely.find((x) => far(x, s) > 300);
  await walkTo(a, o);
  a.send({ t: 'tp', to: [P.x, P.z] });
  await sleep(50);
  a.state(P.x, C.heightAt(P.x, P.z) + 15, P.z);
  await sleep(100);
  clk.add(4000);
  a.state(s.x, s.y, s.z);
  await sleep(300);
  if (mode === 'flag') {
    // the travel rule after the teleport stands (a hard refusal); the 4 s up there is only flagged
    const f = a.findAt(s);
    if (f) {
      assert.equal((await pickAnswer(a, f.k)).t, 'got');
      const { path, report } = lastPick(srv);
      assert.ok(path.checks.air + path.checks.rise + path.checks.fall > 0, JSON.stringify(path.checks));
      assert.ok(report.flags['after-teleport'] > 0 && showsFlaggedPath(report), report.lines.join('\n'));
    }
    return;
  }
  assert.equal(a.findAt(s), null, 'no finds after landing from a 4 s hover');
  const fr = a.frames.filter((m) => m.t === 'finds' && m.add.some((x) => near(x, s)));
  assert.equal(fr.length, 0);
});

for (const mode of POLICY_MODES) test(mode === 'season' ? 'N3: hovering at +4 m with a one-packet dip to +2.4 m every 1.5 s: the air time keeps counting, finds withdrawn, no pick from a dip [season active]' : 'N3: hovering at +4 m with a one-packet dip to +2.4 m every 1.5 s: no season, nothing withdrawn, a pick from a dip is flagged with its path', async (t) => {
  const srv = await huntServer(t, modeOpts(mode));
  const a = await player(srv);
  const s = lonely[7];
  await walkTo(a, s);
  const k = (await waitFind(a, s)).k;
  for (const dy of [1.2, 2.4]) { a.state(s.x, s.y + dy, s.z); await sleep(100); }
  await sleep(1000); // the climb is out of the 1 s rise window
  let picked = null;
  for (let i = 1; i <= 36; i++) {
    const dip = i % 15 === 0;
    a.state(s.x + (i % 2) * 0.3, s.y + (dip ? 2.4 : 4), s.z);
    await sleep(100);
    if (dip && !picked) picked = await pickAnswer(a, k);
  }
  if (mode === 'flag') {
    assert.ok(!withdrawn(a, k), 'no season: nothing withdrawn');
    assert.equal(picked?.t, 'got', JSON.stringify(picked));
    const { path, report } = lastPick(srv);
    // on main the rise check fouled this first (each foul starts the air time again): the same check flags it here
    assert.ok(path.checks.air + path.checks.rise > 0, JSON.stringify(path.checks));
    assert.ok((report.flags.airborne > 0 || report.flags['unsupported-rise'] > 0) && showsFlaggedPath(report), report.lines.join('\n'));
    return;
  }
  assert.ok(withdrawn(a, k), 'withdrawn after 2 s in the air in all');
  assert.notEqual(picked?.t, 'got', JSON.stringify(picked));
});

test('N3: the report: the gap after an airborne state counts as air, and any state more than 4 m up flags AIRBORNE', () => {
  const L = new PathLog(0);
  L.jump(0, { x: 0, y: 0, z: 0 }, 'spawn');
  for (let i = 1; i <= 5; i++) L.step(i * 100, { x: 0, y: 3 * i, z: 0 }, 0, { above: 3 * i, dy: 3 });
  L.step(4500, { x: 0, y: 0, z: 0 }, 0, { above: 0, dy: -15 });
  const p = L.cut(4600, { x: 0, y: 0, z: 0 });
  assert.ok(p.airMs >= 4000, `air ${p.airMs}`);
  assert.equal(p.maxAboveM, 15);
  const short = new PathLog(0);
  short.jump(0, { x: 0, y: 0, z: 0 }, 'spawn');
  short.step(100, { x: 0, y: 5, z: 0 }, 0, { above: 5 });
  short.step(200, { x: 0, y: 0, z: 0 }, 0, { above: 0 });
  const q = short.cut(300, { x: 0, y: 0, z: 0 });
  assert.ok(q.airMs < 1600 && q.maxAboveM === 5);
  const store = openHuntStore({ file: ':memory:' });
  const h = store.account('AAAAAAAAAAAA', 'Air Owl 1');
  const s = common[0];
  store.q.pickAdd.run(h.id, Date.parse('2026-12-02T20:00:00Z'), s.id, s.kind, null, null, s.x, s.y, s.z, 's1', 1, 1, 1, 'aa#1', 'ip1', 's', JSON.stringify(q));
  const r = accountReport(store, store.q.byPid.get('AAAAAAAAAAAA'), {});
  assert.ok(r.flags.airborne === 1, r.lines.join('\n'));
  store.close();
});

// ---------------------------------------------------------------- N4
test('N4: a 31 s reconnect hop of <= 400 m scores (legal travel) but the report flags RECONNECT-HOP and PATH-SHORTER-THAN-GAP', async (t) => {
  const clk = shiftClock();
  const srv = await huntServer(t, { season: active(), clock: clk });
  const ok = await account(srv, 'hopper@unr.edu');
  const s1 = lonely[0];
  const s2 = common.find((x) => far(x, s1) > 290 && far(x, s1) < 370);
  assert.ok(s2, 'a find 290-370 m away (the hop: <= 400 m with the 24 m walk-in)');
  const a = await player(srv, { auth: ok.token });
  await walkTo(a, s1);
  assert.equal((await pickAnswer(a, (await waitFind(a, s1)).k)).t, 'got');
  await a.close();
  clk.add(31500);
  const b = await player(srv, { auth: ok.token });
  await walkTo(b, s2);
  assert.equal((await pickAnswer(b, (await waitFind(b, s2)).k)).t, 'got');
  const r = reportOf(srv, ok.account.pid);
  const row = lastRowFlags(r);
  assert.ok(row.includes('RECONNECT-HOP'), r.lines.join('\n'));
  assert.ok(row.includes('PATH-SHORTER-THAN-GAP'), r.lines.join('\n'));
  assert.ok(r.lines.some((l) => /reconnected 1 time\(s\) away from where the account was, up to \d+/.test(l)));
});

test('N4: a reconnect farther than legal travel is a teleport for the holder: tp refused for 2 s, and a second hop within 2 s starts where the holder was', async (t) => {
  const clk = shiftClock();
  const srv = await huntServer(t, { season: active(), clock: clk });
  const ok = await account(srv, 'hops@unr.edu');
  const s1 = lonely[1];
  const far1 = lonely.find((x) => far(x, s1) > 800);
  const far2 = lonely.find((x) => far(x, s1) > 500 && far(x, far1) > 500);
  const a = await player(srv, { auth: ok.token });
  await walkTo(a, s1);
  await a.close();
  // 800+ m away a moment later: a teleport for the account
  const b = await player(srv, { auth: ok.token });
  b.state(far1.x, far1.y, far1.z);
  await sleep(80);
  assert.equal(b.count((m) => m.t === 'you'), 0, 'the first hop is allowed (no teleport for 2 s before it)');
  b.send({ t: 'tp', to: [s1.x, s1.z] });
  const e = await b.next((m) => m.t === 'err' && m.m === 'tp', 2000);
  assert.equal(e.code, 'rate', 'the holder\'s teleport cooldown covers the new connection');
  await b.close();
  // a second hop within the cooldown: held where the account was (the hub budgets the state from there)
  const c = await player(srv, { auth: ok.token });
  c.state(far2.x, far2.y, far2.z);
  const you = await c.type('you');
  assert.ok(Math.hypot(you.p[0] - far1.x, you.p[2] - far1.z) <= 21, `held near the last position: ${you.p}`);
  await c.close();
  // after the cooldown, a hop is a teleport again
  clk.add(2100);
  const d = await player(srv, { auth: ok.token });
  d.state(far2.x, far2.y, far2.z);
  await sleep(100);
  assert.equal(d.count((m) => m.t === 'you'), 0);
  assert.ok(srv.hub.hunt._internals.trails.size >= 1);
});

// ---------------------------------------------------------------- N5
test('N5: one accepted step longer than the per-state limit (2.7 m) is a LEAP: 7.9 m hops every 650 ms are flagged', () => {
  const L = new PathLog(0);
  L.jump(0, { x: 0, y: 0, z: 0 }, 'spawn');
  for (let i = 1; i <= 9; i++) L.step(i * 650, { x: 7.9 * i, y: 0, z: 0 }, 7.9);
  const p = L.cut(9 * 650 + 50, { x: 71.1, y: 0, z: 0 });
  assert.equal(p.leaps, 9);
  const ok = new PathLog(0);
  ok.jump(0, { x: 0, y: 0, z: 0 }, 'spawn');
  for (let i = 1; i <= 30; i++) ok.step(i * 100, { x: 1.7 * i, y: 0, z: 0 }, 1.7, { mode: 2 }); // downhill top, 17 m/s
  assert.equal(ok.cut(3100, { x: 51, y: 0, z: 0 }).leaps, 0);
});

test('N5: hunt-report --all-top under the first rule says it lists ranked accounts only', async () => {
  const env = { SEASON_ID: 'f1', SEASON_START: '2026-01-01T00:00:00Z', SEASON_END: '2027-01-01T00:00:00Z', SEASON_RULE: 'first' };
  const store = openHuntStore({ file: ':memory:' });
  store.seasonPut(seasonConfig(env));
  const out = [];
  await runHunt('hunt-report', ['--all-top', '3'], { env, out: (l) => out.push(l), huntStore: store });
  const text = out.join('\n');
  assert.ok(/top 3 eligible ranked accounts/.test(text), text);
  assert.ok(!text.includes('the rest follow unranked'), text);
  store.close();
});
