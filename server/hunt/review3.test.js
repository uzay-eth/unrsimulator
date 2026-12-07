// Regression tests for the third independent review of the hunt server (Codex at 6b2f54f,
// docs/hunt/review-hunt-codex-5.md). Each one replays the finding and fails on 6b2f54f. The module imports go through
// namespaces where an export is new, so this file also loads against 6b2f54f (to show the failures there).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { huntServer, player, signIn, spots, sleep, tmpDir, HUNT_MODULE } from './testkit.js';
import { startServer, client } from '../core/testkit.js';
import { campus } from '../ambient/sim/index.js';
import { accountReport } from './report.js';
import { PathLog } from './path.js';
import * as solidsMod from './solids.js';
import { H_BUDGET_MAX } from '../core/movement.js';
import { MAX_SPEED } from '../../shared/protocol.js';

const T = spots();
const C = campus();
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
async function account(srv, email) {
  const c0 = await player(srv);
  const ok = await signIn(c0, email);
  await c0.close();
  return ok;
}
// the server's accepted position of a client (the movement authority's, never the claim)
const accepted = (srv, c) => srv.hub.conns.get(c.w.id)?.pos;
const lastRowFlags = (r) => (r.lines.filter((l) => /^\s+\d{4}-\d\d-\d\d /.test(l)).at(-1) || '').trim().split(/\s+/);
const reportOf = (srv, pid) => { const st = srv.hub.hunt.store; return accountReport(st, st.q.byPid.get(pid), {}); };

// ---------------------------------------------------------------- High: distance credit renewed at a socket boundary
test('High: N reconnects within one cooldown cover no more ground than one connection that stayed (the credit carries over)', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'renew@unr.edu');
  const P0 = lonely[2];
  const start = lonely.find((q) => far(q, P0) > 300);
  const y = P0.y;
  let c = await player(srv, { auth: ok.token });
  for (let i = 0; i < 2; i++) { c.state(start.x + i, start.y, start.z); await sleep(60); }
  // a map search lands at P0: the holder's teleport cooldown runs from here (a continuously connected holder could not
  // teleport again inside it either), and the mover has a full burst
  c.send({ t: 'tp', to: [P0.x, P0.z] });
  await sleep(40);
  c.state(P0.x, y, P0.z);
  await sleep(40);
  assert.ok(far(accepted(srv, c), P0) < 0.5, 'landed');
  const t0 = Date.now();
  // each reconnect claims 20 m further on, then 40 m: on 6b2f54f the new mover started full every time (~40 m a cycle)
  let x = P0.x;
  for (let i = 0; i < 6; i++) {
    await c.close();
    c = await player(srv, { auth: ok.token });
    c.state(x + 20, y, P0.z);
    await sleep(20);
    c.state(x + 40, y, P0.z);
    await sleep(40);
    x = accepted(srv, c).x;
  }
  const elapsed = (Date.now() - t0) / 1000;
  const covered = Math.hypot(accepted(srv, c).x - P0.x, accepted(srv, c).z - P0.z);
  const bound = H_BUDGET_MAX + MAX_SPEED * elapsed + 0.5; // one connection that stayed: a full burst + MAX_SPEED x time
  assert.ok(covered <= bound, `6 reconnects in ${elapsed.toFixed(2)} s covered ${covered.toFixed(1)} m; one connection: <= ${bound.toFixed(1)} m`);
  assert.ok(elapsed < 2, `inside one teleport cooldown (${elapsed} s)`);
  await c.close();
});

test('High: an honest reconnect where the player was keeps going without a correction; two tabs opened at once share one credit (the second one past it is the holder\'s teleport)', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'honest-re@unr.edu');
  const P0 = lonely[3];
  const a = await player(srv, { auth: ok.token });
  for (let i = 0; i < 3; i++) { a.state(P0.x + i, P0.y, P0.z); await sleep(100); }
  await a.close();
  const b = await player(srv, { auth: ok.token });
  b.state(P0.x + 2.5, P0.y, P0.z);
  await sleep(100);
  b.state(P0.x + 4, P0.y, P0.z);
  await sleep(150);
  assert.equal(b.count((m) => m.t === 'you'), 0, 'no correction for an honest reconnect');
  await b.close();
  // two new tabs at once, 15 m and 19 m from where the holder was, in opposite directions: they share one reach (one
  // burst plus MAX_SPEED x the time since). The first takes it; the second is past what refilled since, so it is the
  // holder's teleport (on 6b2f54f each got a fresh reach of its own: no teleport, tp allowed)
  await sleep(50);
  const c1 = await player(srv, { auth: ok.token });
  const c2 = await player(srv, { auth: ok.token });
  c1.state(P0.x + 4 + 15, P0.y, P0.z);
  await sleep(30);
  c2.state(P0.x + 4 - 19, P0.y, P0.z);
  await sleep(60);
  assert.ok(far(accepted(srv, c1), { x: P0.x + 19, z: P0.z }) < 0.5, 'the first tab starts where it says');
  c2.send({ t: 'tp', to: [P0.x, P0.z] });
  assert.equal((await c2.next((m) => m.t === 'err' && m.m === 'tp', 2000)).code, 'rate', 'the second start used the holder\'s teleport');
  await c1.close(); await c2.close();
});

// ---------------------------------------------------------------- Medium: secondary tab overwrites the holder position
test('Medium: a map teleport in a secondary tab does not move the scoring place: the scoring tab reconnects where it was, uncorrected', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'twotabs@unr.edu');
  const P = lonely[4];
  const R = lonely.find((s) => far(s, P) > 500);
  const a = await player(srv, { auth: ok.token });
  for (let i = 0; i < 3; i++) { a.state(P.x, P.y, P.z + i * 0.5); await sleep(80); }
  const b = await player(srv, { auth: ok.token }); // the most recent tab: it holds the scoring lease
  const Q = { x: P.x + 10, y: P.y, z: P.z };
  for (let i = 0; i <= 5; i++) { b.state(P.x + i * 2, P.y, P.z); await sleep(100); }
  assert.ok(far(accepted(srv, b), Q) < 0.5);
  // the secondary tab searches the map and lands 500+ m away (an ordinary teleport)
  a.send({ t: 'tp', to: [R.x, R.z] });
  await sleep(50);
  a.state(R.x, R.y, R.z);
  await sleep(80);
  assert.ok(far(accepted(srv, a), R) < 0.5, 'the secondary tab landed');
  // the scoring tab reloads: it leaves first (the lease passes to the secondary tab, which moves once), then comes
  // back where it was. HF5 (review N4-2): the holder has one place and its teleport cooldown is checked first, so a
  // reload inside the cooldown of the secondary tab's landing starts at the holder's place (the secondary tab's, once
  // the lease passed to it); a page load takes longer than the 2 s cooldown, and then the scoring tab is not pulled
  await b.close();
  await sleep(50);
  a.state(R.x + 0.5, R.y, R.z);
  await sleep(2100);
  const b2 = await player(srv, { auth: ok.token });
  b2.state(Q.x, Q.y, Q.z);
  await sleep(150);
  assert.equal(b2.count((m) => m.t === 'you'), 0, `the scoring tab is not pulled to the secondary tab's landing: ${JSON.stringify(b2.frames.filter((m) => m.t === 'you'))}`);
  assert.ok(far(accepted(srv, b2), Q) < 0.5);
  await a.close(); await b2.close();
});

// ---------------------------------------------------------------- Medium: sibling teleport reservations
test('Medium: teleport reservations are per holder: overlapping ones in two tabs land once, a request after a landing is refused, a new tab\'s early request is void', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'tptabs@unr.edu');
  const P = lonely[5];
  const R1 = lonely.find((s) => far(s, P) > 400);
  const R2 = lonely.find((s) => far(s, P) > 400 && far(s, R1) > 400);
  const R3 = lonely.find((s) => far(s, P) > 300 && far(s, R1) > 300 && far(s, R2) > 300);
  assert.ok(R1 && R2 && R3);
  const a = await player(srv, { auth: ok.token });
  for (let i = 0; i < 2; i++) { a.state(P.x + i, P.y, P.z); await sleep(80); }
  const b = await player(srv, { auth: ok.token });
  for (let i = 0; i < 2; i++) { b.state(P.x + i, P.y, P.z + 2); await sleep(80); }
  // overlapping map searches in both tabs, both accepted as requests
  a.send({ t: 'tp', to: [R1.x, R1.z] });
  b.send({ t: 'tp', to: [R2.x, R2.z] });
  await sleep(60);
  assert.equal(a.count((m) => m.t === 'err' && m.m === 'tp') + b.count((m) => m.t === 'err' && m.m === 'tp'), 0);
  a.state(R1.x, R1.y, R1.z);
  await sleep(80);
  assert.ok(far(accepted(srv, a), R1) < 0.5, 'the first landing is the holder\'s teleport');
  b.state(R2.x, R2.y, R2.z);
  await sleep(120);
  assert.ok(far(accepted(srv, b), R2) > 300, `the sibling's reservation is void after the first landing: at ${JSON.stringify(accepted(srv, b))}`);
  assert.ok(b.count((m) => m.t === 'you') >= 1, 'the sibling is corrected');
  // a request after the landing, in the other tab: the holder's cooldown
  b.send({ t: 'tp', to: [R3.x, R3.z] });
  assert.equal((await b.next((m) => m.t === 'err' && m.m === 'tp', 2000)).code, 'rate');
  // a new tab asks for a teleport before its first state (its own mover has no cooldown yet): void inside the holder's
  const c = await player(srv, { auth: ok.token });
  c.send({ t: 'tp', to: [R3.x, R3.z] });
  await sleep(40);
  c.state(R1.x + 1, R1.y, R1.z);
  await sleep(60);
  c.state(R3.x, R3.y, R3.z);
  await sleep(120);
  assert.ok(far(accepted(srv, c), R3) > 200, `the early reservation is void inside the holder's cooldown: at ${JSON.stringify(accepted(srv, c))}`);
  await a.close(); await b.close(); await c.close();
});

// ---------------------------------------------------------------- Medium: false LEAP from congestion
test('Medium: a bike at 10 m/s with a 400 ms send gap is a SAMPLING-GAP, not a LEAP; a 20 m step in 100 ms is a LEAP; bunched packets after a gap are not', () => {
  const ride = (gapStep) => {
    const L = new PathLog(0);
    L.jump(0, { x: 0, y: 0, z: 0 }, 'spawn');
    let x = 0, t = 0;
    for (let i = 0; i < 20; i++) { t += 100; x += 1; L.step(t, { x, y: 0, z: 0 }, 1, { mode: 2 }); }
    gapStep(L, () => [t, x], (nt, nx) => { t = nt; x = nx; });
    for (let i = 0; i < 20; i++) { t += 100; x += 1; L.step(t, { x, y: 0, z: 0 }, 1, { mode: 2 }); }
    return L.cut(t + 50, { x, y: 0, z: 0 });
  };
  // the client skipped sends for 400 ms (congested socket): one 4 m step after 400 ms
  const gap = ride((L, get, set) => { const [t, x] = get(); L.step(t + 400, { x: x + 4, y: 0, z: 0 }, 4, { mode: 2 }); set(t + 400, x + 4); });
  assert.equal(gap.leaps, 0, 'no LEAP for a gap the bike covers in its time');
  assert.equal(gap.gaps, 1);
  assert.deepEqual(gap.steps.map((q) => [q[1], q[2], q[3], q[4]]), [[4, 400, 2, 'gap']], 'the raw step and its elapsed time are kept');
  // a real 20 m step in 100 ms out of the same ride
  const leap = ride((L, get, set) => { const [t, x] = get(); L.step(t + 100, { x: x + 20, y: 0, z: 0 }, 20, { mode: 2 }); set(t + 100, x + 20); });
  assert.equal(leap.leaps, 1);
  assert.deepEqual(leap.steps.map((q) => [q[1], q[2], q[4]]), [[20, 100, 'leap']]);
  // the network bunched it: the last packet before the gap arrived late, the gap packet right behind it
  const bunched = ride((L, get, set) => {
    const [t, x] = get();
    L.step(t + 380, { x: x + 0.1, y: 0, z: 0 }, 0.1, { mode: 2 });
    L.step(t + 382, { x: x + 4.1, y: 0, z: 0 }, 4, { mode: 2 });
    set(t + 382, x + 4.1);
  });
  assert.equal(bunched.leaps, 0);
  // walking 7.9 m every 650 ms stays a LEAP (review N5)
  const W = new PathLog(0);
  W.jump(0, { x: 0, y: 0, z: 0 }, 'spawn');
  for (let i = 1; i <= 9; i++) W.step(i * 650, { x: 7.9 * i, y: 0, z: 0 }, 7.9);
  assert.equal(W.cut(9 * 650 + 50, { x: 71.1, y: 0, z: 0 }).leaps, 9);
});

test('Medium: the finalist report shows a congested ride as a SAMPLING-GAP note, with no LEAP flag', async (t) => {
  const srv = await huntServer(t, { season: active() });
  const ok = await account(srv, 'congested@unr.edu');
  const s = lonely.find((q) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => !C.inside(q.x + dx * 30, q.z + dz * 30) && C.segmentClear(q.x + dx * 30, q.z + dz * 30, q.x, q.z, 0.5)));
  const [dx, dz] = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([ex, ez]) => !C.inside(s.x + ex * 30, s.z + ez * 30) && C.segmentClear(s.x + ex * 30, s.z + ez * 30, s.x, s.z, 0.5));
  const c = await player(srv, { auth: ok.token });
  // ride in from 30 m at 10 m/s (1 m per 100 ms), with one 400 ms send gap (4 m) half way
  let d = 30;
  const at = (dd) => [s.x + dx * dd, s.z + dz * dd];
  let [x, z] = at(d);
  c.state(x, C.heightAt(x, z), z, 2);
  await sleep(100);
  while (d > 0) {
    const gapNow = Math.abs(d - 15) < 0.01;
    if (gapNow) await sleep(300);
    d = Math.max(0, d - (gapNow ? 4 : 1));
    [x, z] = at(d);
    c.state(x, d === 0 ? s.y : C.heightAt(x, z), z, 2);
    await sleep(100);
  }
  assert.equal((await pickAnswer(c, (await waitFind(c, s)).k)).t, 'got');
  const r = reportOf(srv, ok.account.pid);
  const row = lastRowFlags(r);
  assert.ok(!row.includes('LEAP'), r.lines.join('\n'));
  assert.ok(r.lines.some((l) => /SAMPLING-GAP x1, not a flag: .*4 m in \d+ ms \(bike\)/.test(l)), r.lines.join('\n'));
  await c.close();
});

// ---------------------------------------------------------------- Low: peak height
test('Low: a spawn or a teleport landing high above the surface counts for the reported peak', () => {
  const L = new PathLog(0);
  L.jump(0, { x: 0, y: 6, z: 0 }, 'spawn', { above: 6 });
  L.step(100, { x: 1, y: 0, z: 0 }, 1, { above: 0 });
  assert.equal(L.cut(200, { x: 1, y: 0, z: 0 }).maxAboveM, 6);
  const M = new PathLog(0);
  M.jump(0, { x: 0, y: 0, z: 0 }, 'spawn', { above: 0 });
  M.step(100, { x: 1, y: 0, z: 0 }, 1, { above: 0 });
  M.jump(200, { x: 500, y: 9, z: 0 }, 'teleport', { above: 9 });
  assert.equal(M.cut(300, { x: 500, y: 0, z: 0 }).maxAboveM, 9);
});

// ---------------------------------------------------------------- Low: landmark-solids file
test('Low: a missing, malformed or empty landmark-solids file is refused with its own reason', (t) => {
  const d = tmpDir(t);
  const reason = (file) => { try { solidsMod.loadSolids(file); return 'loaded'; } catch (e) { return e.reason || 'threw without a reason'; } };
  assert.equal(reason(path.join(d, 'none.json')), 'solids_missing');
  const bad = (name, text) => { const f = path.join(d, name); writeFileSync(f, text); return f; };
  assert.equal(reason(bad('notjson.json', '{"v":1,"solids":[')), 'solids_malformed');
  assert.equal(reason(bad('shape.json', '{"v":1,"solids":{}}')), 'solids_malformed');
  assert.equal(reason(bad('entry.json', '{"v":1,"solids":[{"pts":[[0,0],[1,0]],"y0":0,"y1":1}]}')), 'solids_malformed');
  assert.equal(reason(bad('nan.json', '{"v":1,"solids":[{"cyl":[0,0,"r"],"y0":0,"y1":1}]}')), 'solids_malformed');
  assert.equal(reason(bad('empty.json', '{"v":1,"solids":[]}')), 'solids_empty');
  assert.equal(solidsMod.loadSolids().count > 0, true, 'the shipped file loads');
});

for (const [kind, write, want] of [
  ['missing', null, 'solids_missing'],
  ['malformed', '{"v":1,"solids":[{"pts":"x"}]}', 'solids_malformed'],
]) {
  test(`Low: with a ${kind} landmark-solids file the hunt does not open, hunt_error says ${want}, and the server keeps running`, async (t) => {
    const d = tmpDir(t);
    mkdirSync(d, { recursive: true });
    const file = path.join(d, 'landmark-solids.json');
    if (write) writeFileSync(file, write);
    const lines = [];
    const orig = console.error;
    console.error = (l) => { lines.push(String(l)); };
    let srv;
    try {
      srv = await startServer(t, { env: { DATA_DIR: d } }, { huntModule: HUNT_MODULE, huntOpts: { solidsFile: file, timers: false } });
    } finally { console.error = orig; }
    assert.equal(srv.hub.hunt, null, 'no hunt');
    const ev = lines.map((l) => { try { return JSON.parse(l); } catch { return {}; } }).find((e) => e.ev === 'hunt_error');
    assert.ok(ev, `hunt_error logged: ${lines.join('\n')}`);
    assert.equal(ev.where, 'assets');
    assert.equal(ev.reason, want);
    const c = client(srv);
    const w = await c.welcome;
    assert.ok(w.id, 'the presence server still welcomes players');
    await c.close();
  });
}
