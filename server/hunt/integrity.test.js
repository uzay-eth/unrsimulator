// Regression tests for the hunt integrity reviews of 42976f4 (docs/hunt/review-hunt-codex.md, review-hunt-neon.md).
// Each test reproduces the attack or the defect against the code that failed it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { huntServer, player, signIn, walkTo, spots, sleep, tmpDir, LOOK, POLICY_MODES, modeOpts, lastPick, showsFlaggedPath } from './testkit.js';
import { campus } from '../ambient/sim/index.js';
import { run, runHunt } from '../admin/cli.js';
import { openHuntStore } from './store.js';
import { createHunt } from './index.js';
import { buildSpots, DEFAULT_SEED } from './spots.js';
import * as pathMod from './path.js'; // namespace: this file also loads against older code (replay of the review)
const { PathLog, PATH_POINTS_MAX } = pathMod;
const RAW_MAX = pathMod.RAW_MAX ?? 2000;
import { accountReport } from './report.js';
import { HUNT_SEE_M, SET_IDS, SET_BONUS, EVERYTHING_BONUS, EVERYTHING_UNLOCK, setById } from '../../shared/hunt.js';
import { TELEPORT_COOLDOWN_MS } from '../../shared/protocol.js';

const T = spots();
const C = campus();
const common = T.spots.filter((s) => s.tier === 'common');
const lonely = common.filter((s) => T.spots.every((o) => o === s || Math.hypot(o.x - s.x, o.z - s.z) > 60));
const far = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const pickErr = (c, k) => c.next((f) => f.t === 'err' && f.code === 'pick' && f.k === k, 3000);
const active = () => ({ id: 's1', start: Date.now() - 3600000, end: Date.now() + 86400000, rule: 'points', text: '' });
const near = (f, s) => Math.abs(f.x - s.x) < 0.11 && Math.abs(f.z - s.z) < 0.11;
const waitFind = async (c, s, ms = 3000) => c.findAt(s) || (await c.next((m) => m.t === 'finds' && m.add.some((x) => near(x, s)), ms), c.findAt(s));
async function walkPick(c, s) {
  await walkTo(c, s);
  const f = await waitFind(c, s);
  const n = c.frames.length;
  c.send({ t: 'pick', k: f.k });
  return c.nextAfter(n, (m) => m.t === 'got' || (m.t === 'err' && m.code === 'pick'), 3000);
}
// walk in 1.6 m steps from where the client is to (x, z) (heights from the terrain, the last at y)
async function walkLine(c, from, to, y) {
  const n = Math.ceil(far(from, to) / 1.6);
  for (let i = 1; i <= n; i++) {
    const x = from.x + (to.x - from.x) * (i / n), z = from.z + (to.z - from.z) * (i / n);
    c.state(x, i === n && y !== undefined ? y : C.heightAt(x, z), z);
    await sleep(100);
  }
}

// ---------------------------------------------------------------- H1 / F7 eligibility
test('H1/F7: banned and excluded accounts are out of the public standing, hunt-standing, --all-top and --pid ranks', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const env = { DATA_DIR: srv.dataDir };
  const accts = {};
  for (const [i, who] of ['good', 'banned', 'excluded'].entries()) {
    const c0 = await player(srv);
    const ok = await signIn(c0, `${who}@unr.edu`);
    await c0.close();
    const c = await player(srv, { auth: ok.token });
    const got = await walkPick(c, lonely[i]);
    assert.equal(got.t, 'got'); assert.equal(got.bag.seasonPoints, 1);
    accts[who] = ok.account.pid;
    await c.close();
  }
  // before: all three ranked (same points: earlier first)
  const before = srv.hub.hunt.store.standing('s1', 'points', { isBanned: () => null }).all.map((r) => r.pid);
  assert.deepEqual(before, [accts.good, accts.banned, accts.excluded]);
  const quiet = [];
  assert.equal(await run(['ban', accts.banned, 'perm', 'cheating'], { env, out: (l) => quiet.push(l) }), 0);
  assert.equal(await runHunt('hunt-exclude', [accts.excluded, 'review'], { env, out: (l) => quiet.push(l) }), 0);
  // the public standing (from a guest)
  const g = await player(srv);
  g.send({ t: 'standing' });
  const st = await g.type('standing');
  assert.deepEqual(st.top.map((r) => [r.rank, r.points]), [[1, 1]], 'only the eligible account');
  const names = st.top.map((r) => r.name);
  // the CLI, the same fixtures
  const cli = async (cmd, args) => { const o = []; const code = await runHunt(cmd, args, { env, out: (l) => o.push(l) }); return { code, text: o.join('\n') }; };
  const hs = await cli('hunt-standing', ['--season', 's1']);
  assert.equal(hs.code, 0);
  assert.ok(hs.text.includes(accts.good) && hs.text.includes('  1. '), hs.text);
  assert.ok(!hs.text.includes(accts.banned) && !hs.text.includes(accts.excluded), hs.text);
  assert.ok(hs.text.includes(names[0]));
  const top = await cli('hunt-report', ['--all-top', '5', '--season', 's1']);
  assert.equal(top.code, 0);
  assert.ok(top.text.includes(accts.good) && top.text.includes('rank 1'), top.text);
  assert.ok(!top.text.includes(accts.banned) && !top.text.includes(accts.excluded), 'ineligible accounts are never finalists');
  // --pid: any account's history, marked, never ranked
  for (const [who, why] of [['banned', 'banned until'], ['excluded', 'excluded (review)']]) {
    const r = await cli('hunt-report', ['--pid', accts[who], '--season', 's1']);
    assert.equal(r.code, 0);
    assert.ok(r.text.includes(`INELIGIBLE: ${why}`), r.text);
    assert.ok(!/rank \d/.test(r.text), r.text);
    assert.ok(r.text.includes('pickups 1'), 'the history is shown');
  }
  assert.ok((await cli('hunt-report', ['--pid', accts.good, '--season', 's1'])).text.includes('rank 1'));
  // L: finalist selection needs an explicit season
  const noSeason = await cli('hunt-standing', []);
  assert.equal(noSeason.code, 2); assert.match(noSeason.text, /explicit season/);
  assert.equal((await cli('hunt-report', ['--all-top', '3'])).code, 2);
  assert.equal((await cli('hunt-report', ['--all-top', '3', '--season', 'nope'])).code, 2);
  // the season from the environment works the same as --season
  const s = srv.hub.hunt.season;
  const envS = { ...env, SEASON_ID: 's1', SEASON_START: new Date(s.start).toISOString(), SEASON_END: new Date(s.end).toISOString() };
  const o = [];
  assert.equal(await runHunt('hunt-standing', [], { env: envS, out: (l) => o.push(l) }), 0);
  assert.ok(o.join('\n').includes(accts.good) && !o.join('\n').includes(accts.banned));
});

test('first rule: only accounts that completed everything are ranked; nobody is rank 1 while nobody has completed', () => {
  const store = openHuntStore({ file: ':memory:' });
  const A = store.account('AAAAAAAAAAAA', 'Calm Otter 11'), B = store.account('BBBBBBBBBBBB', 'Bold Hawk 22');
  store.q.scorePut.run('s1', A.id, 40, 1000, 3, null);
  store.q.scorePut.run('s1', B.id, 10, 2000, 1, null);
  const st = store.standing('s1', 'first', { isBanned: () => null });
  assert.deepEqual(st.top.map((r) => [r.name, r.rank]), [['Calm Otter 11', null], ['Bold Hawk 22', null]]);
  assert.ok(st.all.every((r) => r.rank !== 1));
  store.q.scorePut.run('s1', B.id, 12, 3000, 5, 3000);
  assert.deepEqual(store.standing('s1', 'first', { isBanned: () => null }).top.map((r) => [r.name, r.rank]), [['Bold Hawk 22', 1], ['Calm Otter 11', null]]);
  // no ban check given: nobody is ranked (fails closed)
  assert.equal(store.standing('s1', 'points').all.length, 0);
  store.close();
});

// ---------------------------------------------------------------- H2 / F1 one scoring connection per account
test('H2/F1: two tabs of one account at distant spots: only the newest scores, also after a reconnect; a handoff must travel', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const s1 = lonely[0];
  // p, q: two common finds 22-34 m apart on a clear line, far from s1
  let p = null, q = null;
  for (const a of common) {
    if (far(a, s1) < 300) continue;
    q = common.find((b) => b !== a && far(a, b) >= 22 && far(a, b) <= 34 && C.segmentClear(a.x, a.z, b.x, b.z, 0.5));
    if (q) { p = a; break; }
  }
  assert.ok(p && q);
  const c0 = await player(srv);
  const { token, account } = await signIn(c0, 'twotabs@unr.edu');
  await c0.close();
  const A = await player(srv, { auth: token });
  await walkTo(A, s1);
  const kA = (await waitFind(A, s1)).k;
  // the newest tab takes the scoring lease at its first state (HF5, review N4-3: not at hello)
  const B = await player(srv, { auth: token });
  const gBp = walkPick(B, p);
  await A.next((m) => m.t === 'finds' && m.del.includes(kA), 2000); // A's finds are withdrawn at once
  const gB = await gBp;
  assert.equal(gB.t, 'got'); assert.equal(gB.bag.seasonPoints, 1);
  A.state(s1.x, s1.y, s1.z);
  A.send({ t: 'pick', k: kA });
  assert.equal((await pickErr(A, kA)).why, 'tab', 'the older tab cannot score');
  assert.equal(A.findAt(s1), null, 'and gets no finds');
  // A reconnects (a reload): the new connection takes the lease; B, still open, can no longer score
  const kBq = B.findAt(q)?.k || 'B'.repeat(12);
  await A.close();
  // B's first state was a reconnect 300 m from where the account was: a teleport for the account. A2 hops back 300 m:
  // held where the account is unless the teleport cooldown has passed (review N4, server/hunt/index.js firstState)
  await sleep(TELEPORT_COOLDOWN_MS);
  const A2 = await player(srv, { auth: token });
  const gAp = walkPick(A2, s1); // its first state takes the lease (HF5)
  await sleep(100);
  B.send({ t: 'pick', k: kBq });
  assert.equal((await pickErr(B, kBq)).why, 'tab');
  assert.equal(B.finds().size, 0, 'the tab without the lease holds no finds');
  const gA = await gAp;
  assert.equal(gA.t, 'got'); assert.equal(gA.bag.seasonPoints, 2);
  // A2 leaves: the lease goes back to B, as a jump at B's position (p): no finds, no pick until 20 m net. A2's first
  // state was the holder's teleport (300 m from B's place); a handoff inside its cooldown would move B back to where
  // A2 was (HF6, review N5-2), so this one waits for the cooldown to end
  await sleep(TELEPORT_COOLDOWN_MS);
  await A2.close();
  await sleep(150);
  B.state(p.x, p.y, p.z);
  await sleep(150);
  assert.equal(B.findAt(q), null, 'no finds right after the handoff');
  B.send({ t: 'pick', k: 'Q'.repeat(12) });
  assert.equal((await pickErr(B, 'Q'.repeat(12))).why, 'gone');
  await walkLine(B, p, q, q.y);
  const fq = await waitFind(B, q);
  const n = B.frames.length;
  B.send({ t: 'pick', k: fq.k });
  const gq = await B.nextAfter(n, (m) => m.t === 'got' || m.t === 'err');
  assert.equal(gq.t, 'got', JSON.stringify(gq)); assert.equal(gq.bag.seasonPoints, 3);
  const db = srv.hub.hunt.store.db;
  const rows = db.prepare('SELECT * FROM pickups WHERE holder = (SELECT id FROM holders WHERE pid = ?) ORDER BY id').all(account.pid);
  assert.equal(rows.length, 3); assert.ok(rows.every((r) => r.scored === 1));
  assert.equal(new Set(rows.map((r) => r.conn)).size, 2);
  assert.equal(JSON.parse(rows[2].path).handoffs, 1, 'the handoff is on the path');
});

test('F1a/F3: a guest swarm never scores; at most HUNT_GUESTS_PER_IP guests per address get finds', async (t) => {
  const srv = await huntServer(t, { season: active(), env: { HUNT_GUESTS_PER_IP: '2' } });
  const s = lonely[1];
  const [g1, g2, g3] = [await player(srv), await player(srv), await player(srv)];
  const r1 = await walkPick(g1, s), r2 = await walkPick(g2, s);
  assert.equal(r1.t, 'got'); assert.equal(r2.t, 'got');
  assert.equal(r1.bag.seasonPoints, 0); assert.equal(r2.bag.seasonPoints, 0);
  await walkTo(g3, s);
  await sleep(200);
  assert.equal(g3.finds().size, 0, 'the third guest from this address gets no finds');
  const db = srv.hub.hunt.store.db;
  assert.equal(Number(db.prepare('SELECT COUNT(*) n FROM scores').get().n), 0);
  assert.equal(Number(db.prepare('SELECT COUNT(*) n FROM pickups WHERE scored = 1').get().n), 0);
  await g1.close();
  await sleep(100);
  g3.state(s.x + 0.5, s.y, s.z);
  assert.ok(await waitFind(g3, s), 'a slot freed: the next guest gets its finds');
});

// ---------------------------------------------------------------- M fx disclosure (F10)
test('M/F10: a pickup effect reaches observers within 40 m of the spot only (40-60 m: nothing), real and ambient', async (t) => {
  const srv = await huntServer(t);
  const s = lonely[2];
  const dir = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dz]) => !C.inside(s.x + dx * 50, s.z + dz * 50) && !C.inside(s.x + dx * 30, s.z + dz * 30));
  const at = (d) => ({ x: s.x + dir[0] * d, z: s.z + dir[1] * d });
  const o30 = await player(srv), o50 = await player(srv), o58 = await player(srv);
  for (const [o, d] of [[o30, 30], [o50, 50], [o58, 58]]) { const q = at(d); o.state(q.x, C.heightAt(q.x, q.z), q.z); }
  const a = await player(srv);
  const got = await walkPick(a, s);
  assert.equal(got.t, 'got');
  const fx = await o30.type('fx');
  assert.equal(fx.kind, s.kind);
  await sleep(150);
  assert.equal(o50.count((f) => f.t === 'fx'), 0, '50 m from the spot: no effect');
  assert.equal(o58.count((f) => f.t === 'fx'), 0, '58 m from the spot: no effect');
  // an ambient pickup goes through the same filter (measured from the spot, not the bot)
  const n = srv.hub.hunt._internals.fx({ id: 64999 }, s.kind, { x: s.x + 2, y: s.y, z: s.z }, s);
  assert.equal(n, 2, 'o30 and the picker a, within 40 m of the spot');
  await o30.next((f) => f.t === 'fx' && f.id === 64999);
  await sleep(100);
  assert.equal(o50.count((f) => f.t === 'fx'), 0);
});

// ---------------------------------------------------------------- M private seed
test('M: a season without HUNT_SEED gets a private random seed, kept in hunt.sqlite across restarts, never logged', async (t) => {
  const dir = tmpDir(t);
  const env = { DATA_DIR: dir, SEASON_ID: 'fall-1', SEASON_START: '2026-12-01T08:00:00Z', SEASON_END: '2026-12-20T08:00:00Z' };
  const logs = [];
  const hub = { log: (ev, d) => logs.push(JSON.stringify({ ev, d })), conns: new Map(), bots: new Map(), broadcast() {}, send() {} };
  const h1 = createHunt(hub, env, { timers: false, campus: C });
  const seed = h1.store.seasonGet('fall-1').seed;
  assert.match(seed, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(h1._internals.seedFrom, 'season');
  const pos1 = h1.spots.spots.map((s) => [s.id, s.x, s.z]);
  h1.close();
  const h2 = createHunt(hub, env, { timers: false, campus: C }); // a restart
  assert.equal(h2.store.seasonGet('fall-1').seed, seed);
  assert.deepEqual(h2.spots.spots.map((s) => [s.id, s.x, s.z]), pos1, 'the same placements after a restart');
  h2.close();
  const def = buildSpots({ seed: DEFAULT_SEED, campus: C });
  assert.notDeepEqual(def.spots.map((s) => [s.id, s.x, s.z]), pos1, 'not the documented default layout');
  assert.ok(logs.length >= 2 && logs.every((l) => !l.includes(seed)), 'no log line holds the seed');
  assert.ok(logs.some((l) => l.includes('"seedFrom":"season"')));
  // the operator's table uses the same stored seed
  const out = [];
  assert.equal(await runHunt('hunt-spots', [], { env, out: (l) => out.push(l) }), 0);
  assert.ok(!out.join('\n').includes(seed));
  const s0 = h2.spots.spots[0];
  assert.ok(out.some((l) => l.startsWith(s0.id) && l.includes(s0.x.toFixed(1)) && l.includes(s0.z.toFixed(1))));
  // HUNT_SEED, when set, wins (and is not stored)
  const h3 = createHunt(hub, { ...env, HUNT_SEED: DEFAULT_SEED }, { timers: false, campus: C });
  assert.equal(h3._internals.seedFrom, 'env');
  assert.deepEqual(h3.spots.spots.map((s) => [s.id, s.x, s.z]), def.spots.map((s) => [s.id, s.x, s.z]));
  assert.equal(h3.store.seasonGet('fall-1').seed, seed);
  h3.close();
});

// ---------------------------------------------------------------- M bag shape (F5)
test('M/F5: got carries the whole bag (the bag message shape), with earlier kinds and unlocks', async (t) => {
  const srv = await huntServer(t);
  const c0 = await player(srv);
  const ok = await signIn(c0, 'bagshape@unr.edu');
  await c0.close();
  await sleep(50);
  const st = srv.hub.hunt.store;
  const h = st.account(ok.account.pid, ok.account.name);
  const s = lonely.find((x) => x.kind !== 'leaf');
  st.q.itemAdd.run(h.id, 'leaf', 3);
  st.q.unlockAdd.run(h.id, 'colorway:4', Date.now());
  const c = await player(srv, { auth: ok.token });
  const got = await walkPick(c, s);
  assert.equal(got.t, 'got');
  assert.equal(got.bag.items.leaf, 3, 'an earlier kind is still there');
  assert.equal(got.bag.items[s.kind], 1);
  assert.deepEqual(got.bag.unlocked, ['colorway:4']);
  assert.deepEqual(Object.keys(got.bag.sets).sort(), [...SET_IDS].sort());
  c.send({ t: 'bag' });
  const bag = await c.type('bag');
  assert.deepEqual(got.bag, bag.bag, 'one representation');
});

// ---------------------------------------------------------------- M path log cap
test('M: path log: 2,050 jumps keep <= 200 stored points, the pickup endpoint and the counts', () => {
  const pl = new PathLog(0);
  pl.jump(0, { x: 0, y: 0, z: 0 }, 'spawn');
  let t = 0, maxRaw = 0;
  for (let i = 0; i < 2050; i++) {
    t += 60000;
    pl.step(t - 1000, { x: i + 1, y: 0, z: 0 }, 1);
    pl.jump(t, { x: i + 100, y: 0, z: 0 }, 'teleport');
    maxRaw = Math.max(maxRaw, pl.pts.length);
  }
  const end = t + 60000;
  const out = pl.cut(end, { x: 5, y: 1, z: 7 });
  assert.ok(maxRaw <= RAW_MAX, `raw buffer ${maxRaw}`);
  assert.ok(out.poly.length <= PATH_POINTS_MAX, `${out.poly.length} stored points`);
  assert.deepEqual(out.poly.at(-1), [end, 5, 1, 7, 3], 'the pickup endpoint is last');
  assert.deepEqual(out.poly[0], [0, 0, 0, 0, 2], 'the start is first');
  assert.equal(out.teleports, 2050); assert.equal(out.spawns, 1); assert.equal(out.jumps, 2051);
  assert.equal(out.states, 2050); assert.equal(out.flagged, 2051);
  assert.ok(out.dropped > 0);
  for (let i = 1; i < out.poly.length; i++) assert.ok(out.poly[i][0] >= out.poly[i - 1][0], 'in time order');
});

// ---------------------------------------------------------------- M geometry, F6 speed, F4 airborne: report flags
function reportOf(paths) {
  const store = openHuntStore({ file: ':memory:' });
  const h = store.account('RRRRRRRRRRRR', 'Report Fox 1');
  const sp = common.slice(0, paths.length);
  let ts = Date.parse('2026-12-02T20:00:00Z');
  for (const [i, p] of paths.entries()) {
    ts += 120000;
    const s = sp[i];
    store.q.pickAdd.run(h.id, ts, s.id, s.kind, null, null, s.x, s.y, s.z, 's1', 1, 1, 1, 'aa#1', 'ip1', 'sess', JSON.stringify(p));
  }
  const r = accountReport(store, store.q.byPid.get('RRRRRRRRRRRR'), {});
  store.close();
  return r;
}
test('M/F6/F4: LEAP (3 x 20 m instant leaps), sliding speed over a trailing burst, OVER-MODE-SPEED, THROUGH-BUILDING, AIRBORNE', () => {
  // three instantaneous 20 m leaps 1.55 s apart, the pick 51 ms after the last
  const L = new PathLog(0);
  L.jump(0, { x: 0, y: 0, z: 0 }, 'spawn');
  for (let i = 1; i <= 3; i++) L.step(i * 1550, { x: 20 * i, y: 0, z: 0 }, 20);
  const leaps = L.cut(3 * 1550 + 51, { x: 60, y: 0, z: 0 });
  assert.equal(leaps.leaps, 3); assert.equal(leaps.maxStepM, 20);
  // a burst right before the pick is not skipped: 1.5 m per 100 ms, then 20 m in one state 51 ms before the pick
  const B = new PathLog(0);
  B.jump(0, { x: 0, y: 0, z: 0 }, 'spawn');
  let x = 0;
  for (let i = 1; i <= 20; i++) { x += 1.5; B.step(i * 100, { x, y: 0, z: 0 }, 1.5, { mode: 2 }); }
  x += 20; B.step(2051, { x, y: 0, z: 0 }, 20, { mode: 2 });
  const burst = B.cut(2102, { x, y: 0, z: 0 });
  assert.ok(burst.maxSpeed > 17, `max ${burst.maxSpeed}`);
  // walking mode at 7 m/s for 6 s
  const W = new PathLog(0);
  W.jump(0, { x: 0, y: 0, z: 0 }, 'spawn');
  for (let i = 1; i <= 60; i++) W.step(i * 100, { x: i * 0.7, y: 0, z: 0 }, 0.7, { mode: 0 });
  const walk = W.cut(6000, { x: 42, y: 0, z: 0 });
  assert.ok(walk.overModeMs >= 5000, `${walk.overModeMs}`);
  // straight through a building footprint (the sim's campus model)
  let inside = null;
  for (const pl of C.places.values ? C.places.values() : C.places) {
    for (let dx = -40; dx <= 40 && !inside; dx += 2) for (let dz = -40; dz <= 40 && !inside; dz += 2) if (C.inBuilding(pl.x + dx, pl.z + dz)) inside = { x: pl.x + dx, z: pl.z + dz };
    if (inside) break;
  }
  assert.ok(inside, 'a building on campus');
  const Bd = new PathLog(0, { inBuilding: (a, b) => C.inBuilding(a, b) });
  Bd.jump(0, { x: inside.x - 30, y: 0, z: inside.z }, 'spawn');
  for (let i = 1; i <= 60; i++) Bd.step(i * 300, { x: inside.x - 30 + i, y: 0, z: inside.z }, 1);
  const bld = Bd.cut(18100, { x: inside.x + 30, y: 0, z: inside.z });
  assert.ok(bld.bldgM >= 4, `${bld.bldgM} m inside`);
  // 2.5 s more than 3 m above the surface
  const Ai = new PathLog(0);
  Ai.jump(0, { x: 0, y: 0, z: 0 }, 'spawn');
  for (let i = 1; i <= 25; i++) Ai.step(i * 100, { x: i, y: 13, z: 0 }, 1, { above: 13 });
  const air = Ai.cut(2600, { x: 25, y: 0, z: 0 });
  assert.ok(air.airMs >= 2000 && air.maxAboveM === 13);
  const { flags, lines } = reportOf([leaps, burst, walk, bld, air]);
  for (const f of ['leap', 'speed', 'over-mode-speed', 'through-building', 'airborne']) assert.ok(flags[f] >= 1, `${f} in ${JSON.stringify(flags)}\n${lines.join('\n')}`);
});

test('F1c/F11/F9: IMPOSSIBLE-GAP across connections and at dt = 0; regular timing per session despite a night gap', () => {
  const base = { distM: 22, ms: 31000, teleports: 0, spawns: 1, handoffs: 0, maxSpeed: 0.7, meanSpeed: 0.7, sinceJumpMs: 31000, lastJump: 'spawn' };
  const store = openHuntStore({ file: ':memory:' });
  const h = store.account('GGGGGGGGGGGG', 'Gap Owl 2');
  const [a, b] = [common[0], common.find((s) => far(s, common[0]) > 600)];
  const t0 = Date.parse('2026-12-02T20:00:00Z');
  store.q.pickAdd.run(h.id, t0, a.id, a.kind, null, null, a.x, a.y, a.z, 's1', 1, 1, 1, 'aa#1', 'ip1', 's', JSON.stringify(base));
  store.q.pickAdd.run(h.id, t0, b.id, b.kind, null, null, b.x, b.y, b.z, 's1', 1, 1, 1, 'bb#2', 'ip1', 's', JSON.stringify(base)); // another conn, same ms
  let r = accountReport(store, store.q.byPid.get('GGGGGGGGGGGG'), {});
  assert.equal(r.flags['impossible-gap'], 1, r.lines.join('\n'));
  // a metronome: 25 pickups 20 s apart, a 12 h night, 25 more: per session it is flagged
  const h2 = store.account('MMMMMMMMMMMM', 'Metro Elk 3');
  let ts = t0;
  for (let i = 0; i < 50; i++) {
    ts += i === 25 ? 12 * 3600000 : 20000 + (i % 2) * 300;
    const s = common[i % common.length];
    store.q.pickAdd.run(h2.id, ts, s.id, s.kind, null, null, s.x, s.y, s.z, 's1', 1, 1, 1, 'cc#3', 'ip1', 's', JSON.stringify({ ...base, spawns: 0, sinceJumpMs: null }));
  }
  r = accountReport(store, store.q.byPid.get('MMMMMMMMMMMM'), {});
  assert.ok(r.flags['regular-timing'] >= 1, r.lines.slice(0, 6).join('\n'));
  store.close();
});

// ---------------------------------------------------------------- F4 air (network)
for (const mode of POLICY_MODES) test(mode === 'season' ? 'F4: picking from the air answers air; 2 s up there or a vertical leap withdraws the finds; flying over the stadium field is up there [season active]' : 'F4: picking from the air answers air; no season: 2 s up there or a vertical leap keeps the finds and flags the pickup with its path; flying over the stadium field is up there', async (t) => {
  const srv = await huntServer(t, modeOpts(mode));
  const gone = (c, k) => c.frames.some((m) => m.t === 'finds' && m.del.includes(k));
  const s = lonely[3];
  const a = await player(srv);
  await walkTo(a, s);
  const k = (await waitFind(a, s)).k;
  for (const dy of [1, 2, 2.9]) { a.state(s.x, s.y + dy, s.z); await sleep(60); }
  // 2.9 m above the ground, risen from it: higher than a jump, so a foul that withdrew the find (HF4); 'air' is for a
  // body above a floor that dropped away under it (jumping down the stand). No season: such a pick scores flagged
  // (hunt.test.js "cheat: pick from 3 m away, from above"), so it is not tried here
  if (mode === 'season') { a.send({ t: 'pick', k }); assert.ok(['air', 'gone'].includes((await pickErr(a, k)).why), '2.9 m above the ground: no pick'); }
  await sleep(1000);
  for (let i = 0; i < 25; i++) { a.state(s.x + (i % 2) * 0.5, s.y + 5, s.z); await sleep(100); }
  if (mode === 'season') await a.next((m) => m.t === 'finds' && m.del.includes(k), 2000);
  for (const dy of [3, 1.5, 0]) { a.state(s.x, s.y + dy, s.z); await sleep(60); }
  await sleep(150);
  if (mode === 'season') assert.equal(a.findAt(s), null, 'landing is a jump: travel again');
  else {
    assert.ok(!gone(a, k) && a.findAt(s), 'no season: the find stays');
    a.send({ t: 'pick', k });
    assert.equal((await a.type('got')).k, k);
    const { path, report } = lastPick(srv);
    assert.ok(path.checks.rise > 0, JSON.stringify(path.checks));
    assert.ok(report.flags['unsupported-rise'] > 0 && showsFlaggedPath(report), report.lines.join('\n'));
  }
  // +12.9 m in one state (the levitation onto the stands): a jump
  const b = await player(srv);
  const s2 = mode === 'season' ? s : lonely[4];
  await walkTo(b, s2);
  const kb = (await waitFind(b, s2)).k;
  b.state(s2.x, s2.y + 12.9, s2.z);
  if (mode === 'season') await b.next((m) => m.t === 'finds' && m.del.includes(kb), 2000);
  else await sleep(150);
  b.state(s2.x, s2.y, s2.z);
  b.send({ t: 'pick', k: kb });
  if (mode === 'season') assert.equal((await pickErr(b, kb)).why, 'gone');
  else {
    assert.ok(!gone(b, kb), 'no season: the find stays');
    assert.equal((await b.type('got')).k, kb);
    const { path, report } = lastPick(srv);
    assert.ok(path.checks.rise > 0 && report.flags['unsupported-rise'] > 0 && showsFlaggedPath(report), report.lines.join('\n'));
  }
  // the stadium: a feather's height over the middle of the field is far above the surface; on the stands it is not
  const feathers = T.spots.filter((x) => x.kind === 'feather');
  const g = srv.hub.hunt._internals.groundAt;
  const f0 = feathers[0], f1 = feathers.reduce((m, x) => (far(x, f0) > far(m, f0) ? x : m), f0);
  const mid = { x: (f0.x + f1.x) / 2, z: (f0.z + f1.z) / 2 };
  assert.ok(f0.y - g(mid.x, mid.z) > 10, 'midair over the field');
  for (const f of feathers) assert.ok(Math.abs(f.y - g(f.x, f.z)) < 0.5, 'a feather stands on the stand surface');
});

// ---------------------------------------------------------------- F8 merge lockout
test('F8: a guest\'s 6/6 feathers, or an account\'s pre-season ones, never lock the account out in the season', () => {
  const store = openHuntStore({ file: ':memory:' });
  const season = { id: 's1', start: Date.parse('2026-12-01T08:00:00Z'), end: Date.parse('2026-12-20T08:00:00Z'), rule: 'first', text: '' };
  let now = Date.parse('2026-12-02T20:00:00Z'); // Wednesday, in the season
  const hub = { log() {}, conns: new Map(), bots: new Map(), broadcast() {}, send() {} };
  const h = createHunt(hub, {}, { spots: T, store, timers: false, season, now: () => now });
  const { available, mergeInto } = h._internals;
  const feathers = T.spots.filter((s) => s.kind === 'feather');
  assert.equal(feathers.length, 6);
  const pick = (holder, s, at, scoring, avail) => store.pickup({
    holder, signedIn: scoring, spot: s, at, pos: s, season: { id: 's1', key: 's1', scoring }, conn: 't#1', ipHash: 'ip', session: null,
    path: { ms: 0 }, points: 5, bonus: { set: SET_BONUS, everything: EVERYTHING_BONUS }, setIds: SET_IDS, rareKinds: ['feather', 'lens', 'compass', 'postcard'],
    unlockOf: (id) => setById(id)?.unlock, everythingUnlock: EVERYTHING_UNLOCK, available: avail,
  });
  const g = store.createGuest('e'.repeat(64));
  for (const s of feathers) assert.equal(pick(g.id, s, now - 60000, false, () => true).ok, true);
  const row = store.account('FFFFFFFFFFFF', 'Feather Fan 6');
  const acct = { id: Number(row.id), kind: 'account', pid: 'FFFFFFFFFFFF', key: 'a:FFFFFFFFFFFF', conns: new Set(), taken: new Map(), unlocked: new Set() };
  mergeInto({ id: Number(g.id), kind: 'guest', key: 'g:x', conns: new Set() }, acct);
  assert.equal(feathers.filter((s) => acct.taken.has(s.id)).length, 0, 'rare taken times do not move with the bag');
  assert.equal(Number(store.q.items.all(acct.id).find((r) => r.kind === 'feather').n), 6, 'the feathers themselves do');
  for (const s of feathers) {
    assert.equal(available(s, acct.taken.get(s.id), now, acct), true);
    const r = pick(acct.id, s, now, true, (at) => available(s, at, now, acct));
    assert.equal(r.ok, true); assert.equal(r.scorePts >= 5, true);
  }
  // pre-season: an account's own pickup before the start of this week's season is available again in the season
  const row2 = store.account('PPPPPPPPPPPP', 'Early Bird 7');
  const acct2 = { id: Number(row2.id), kind: 'account', pid: 'PPPPPPPPPPPP', conns: new Set(), taken: new Map(), unlocked: new Set() };
  const before = season.start - 3600000; // Monday 2026-11-30 23:00 Reno: same Reno week as the season's first days
  pick(acct2.id, feathers[0], before, false, () => true);
  assert.equal(available(feathers[0], before, now, acct2), true, 'clean slate for the account in the season');
  assert.equal(available(feathers[0], before, now, { kind: 'guest' }), false, 'a guest bag keeps the weekly rule');
  h.close();
  store.close();
});

// ---------------------------------------------------------------- F11 a hello closed at no_name
test('F11: a connection closed at no_name after the hunt attached it leaves its holder', async (t) => {
  const srv = await huntServer(t);
  const bots = srv.hub.bots;
  bots.has = () => true; // every id taken: hello closes with no_name
  const { client } = await import('../core/testkit.js');
  const c = client(srv, { hello: false });
  await c.open;
  c.send({ t: 'hello', v: 1, look: LOOK });
  await c.closedP;
  delete bots.has;
  await sleep(50);
  assert.equal(srv.hub.hunt._internals.holders.size, 0, 'no holder keeps the closed connection');
  assert.equal(srv.hub.hunt._internals.guestsByAddr.size, 0);
});

test('M: a season seed that cannot place every find is drawn again while nothing was picked (never a crash loop)', () => {
  const store = openHuntStore({ file: ':memory:' });
  const season = { id: 'sx', start: 1, end: 2, rule: 'points', text: '' };
  const first = store.seasonPut(season).seed;
  assert.equal(store.seasonReseed('sx'), true);
  assert.notEqual(store.seasonGet('sx').seed, first);
  store.db.prepare("INSERT INTO pickups (holder, ts, spot, kind, x, y, z, season, signed_in, conn, path) VALUES (1, 1, 'a', 'leaf', 0, 0, 0, 'sx', 1, 'c', '{}')").run();
  assert.equal(store.seasonReseed('sx'), false, 'never once the season has pickups');
  store.close();
});
