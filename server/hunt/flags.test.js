// fix/hunt-flags: the flag policy (server/hunt/index.js verdictAction, docs/hunt/FLAGS.md). With no season active a
// failed path check flags the pickup and nothing else; inside-solid and underground stay refusals (teleports and the
// speed budget are not path checks and are unchanged); with a season active every failed check is a foul, as on main.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verdictAction, HARD_FOULS, createHunt, AIR_M } from './index.js';
import { createMover, applyState } from '../core/movement.js';
import { VerticalGuard } from './vertical.js';
import { PathLog } from './path.js';
import { accountReport, bySeverity, SEVERITY } from './report.js';
import { openHuntStore } from './store.js';
import { honestTraces, startGuard, geo } from './honest-suites.mjs';
import { huntServer, player, spots, sleep, modeOpts, activeSeason, walkTo } from './testkit.js';

test('the policy table: what each path-check verdict does with and without a season', () => {
  const V = (o) => ({ foul: null, airFoul: false, starved: false, inPoint: false, under: false, ...o });
  const rows = [
    // [verdict, moved by the speed budget, no season, season active, kind]
    [V({ foul: 'inside', inPoint: true }), false, 'jump', 'jump', 'inside'],     // the state itself inside a solid
    [V({ foul: 'inside', inPoint: true }), true, 'flag', 'jump', 'inside'],      // ... where the speed budget put it
    [V({ foul: 'inside' }), false, 'flag', 'jump', 'inside'],                    // a segment through a solid (Neon 87 Q1-1, Q1-3)
    [V({ foul: 'inside', starved: true }), false, 'flag', 'jump', 'inside'],
    [V({ foul: 'inside', under: true }), false, 'jump', 'jump', 'under'],        // a segment hiding feet underground (Q2 edge 1)
    [V({ foul: 'under', under: true }), false, 'jump', 'jump', 'under'],
    [V({ foul: 'under', under: true }), true, 'flag', 'jump', 'under'],          // the clamp put the feet under a slope (Q1-2)
    [V({ foul: 'rise' }), false, 'flag', 'jump', 'rise'],
    [V({ foul: 'fall' }), false, 'flag', 'jump', 'fall'],
    [V({ airFoul: true }), false, 'flag', 'air', 'air'],
    [V({ foul: 'rise', airFoul: true }), false, 'flag', 'jump', 'rise'],
    [V({}), false, null, null, undefined],
  ];
  for (const [v, moved, off, on, kind] of rows) {
    assert.equal(verdictAction(v, false, { moved })?.act ?? null, off, JSON.stringify([v, moved]));
    assert.equal(verdictAction(v, true, { moved })?.act ?? null, on, JSON.stringify([v, moved]));
    assert.equal(verdictAction(v, false, { moved })?.kind, kind);
  }
  assert.deepEqual(HARD_FOULS, ['inside', 'under']);
});

// the server's handling of one connection's verdicts (index.js applyVerdict), on the guard alone. -> {lost, flags, first}
// mover: the states go through the movement authority first (server/core/movement.js, as server/core/hub.js does),
// so a long step after a report gap is shortened to the 20.5 m burst (review Neon 87 Q1-2)
function replay(tr, fouling, { mover = false } = {}) {
  const g = new VerticalGuard(geo);
  startGuard(g, tr);
  let airFoul = false, airFlag = false, soft = false;
  const mv = mover ? createMover() : null;
  if (mv) applyState(mv, { x: tr.states[0][1], y: tr.states[0][2], z: tr.states[0][3] }, tr.states[0][0]);
  const out = { lost: 0, flags: {}, first: null, moved: 0 };
  const fl = (k) => { out.flags[k] = (out.flags[k] || 0) + 1; };
  for (const [t, x, y, z] of tr.states.slice(1)) {
    const r = mv ? applyState(mv, { x, y, z }, t) : { x, y, z, corrected: false };
    if (r.corrected) out.moved++;
    const p = { x: r.x, y: r.y, z: r.z }, v = g.step(t, p), moved = !!r.corrected;
    const a = verdictAction(v, fouling, { moved: moved || soft });
    soft = false;
    if (!a) continue;
    if (a.act === 'jump') { out.lost++; out.first ??= [Math.round(t), a.kind]; g.anchor(t, p); airFoul = airFlag = false; continue; }
    if (a.act === 'air' || airFoul) {
      if (!airFoul) { airFoul = true; out.lost++; out.first ??= [Math.round(t), 'air']; }
      if (v.foul || v.above <= AIR_M) { g.anchor(t, p); airFoul = airFlag = false; }
      continue;
    }
    if (a.kind === 'air') { if (!airFlag) { airFlag = true; fl('air'); } if (v.above <= AIR_M) { g.anchor(t, p); airFlag = false; soft = moved; } continue; }
    fl(a.kind); g.anchor(t, p); airFlag = false; soft = moved;
  }
  return out;
}

const TRACES = honestTraces();

test('honest suites (332 standard, 1,328 mixed-gap, 800 jitter): no season, no trace loses a find; with a season, main\'s fouls', () => {
  const sets = {};
  for (const tr of TRACES) {
    const s = sets[tr.set] ??= { n: 0, lostOff: 0, flagged: 0, lostOn: 0, kinds: {}, moved: 0 };
    s.n++;
    const off = replay(tr, false), on = replay(tr, true), offM = replay(tr, false, { mover: true });
    assert.equal(off.lost, 0, `${tr.set} ${tr.suite} / ${tr.name} #${tr.trial} loses a find with no season: ${JSON.stringify(off)}`);
    assert.equal(offM.lost, 0, `${tr.set} ${tr.suite} / ${tr.name} #${tr.trial} loses a find with no season through the movement authority: ${JSON.stringify(offM)}`);
    if (offM.moved) s.moved++;
    if (Object.keys(off.flags).length) s.flagged++;
    for (const [k, n] of Object.entries(off.flags)) s.kinds[k] = (s.kinds[k] || 0) + n;
    if (on.lost) s.lostOn++;
  }
  assert.deepEqual(Object.fromEntries(Object.entries(sets).map(([k, s]) => [k, s.n])), { standard: 332, mixed: 1328, jitter: 800 });
  // main's own counts on the same traces (a season keeps main's behaviour): what the flag policy no longer withdraws
  assert.ok(sets.mixed.lostOn > 700, JSON.stringify(sets.mixed));
  console.log('honest suites', JSON.stringify(sets));
});

// two honest mixed-gap traces that main fouls, sent to a live server in real time: no season, the travel rule never
// starts again and nothing is withdrawn (the checks flag); with a season, the same states make a jump (control)
const LIVE = TRACES.filter((tr) => tr.set === 'mixed' && tr.name.includes('Quad')).map((tr) => ({ tr, on: replay(tr, true) }))
  .filter((x) => x.on.first && x.on.first[1] === 'rise' && x.on.first[0] < 4000).slice(0, 2);
for (const mode of ['flag', 'season']) test(`live: honest mixed-gap traces main fouls: ${mode === 'flag' ? 'no season, no restart, nothing withdrawn, flagged' : 'season active, a jump (control)'}`, async (t) => {
  assert.equal(LIVE.length, 2, 'two honest Quad traces main fouls within 4 s');
  const srv = await huntServer(t, modeOpts(mode));
  for (const { tr, on } of LIVE) {
    const a = await player(srv);
    const states = tr.states.filter(([tt]) => tt <= on.first[0] + 2000);
    let hs = null, jumpAt = null, prevT = states[0][0];
    for (const [tt, x, y, z] of states) {
      await sleep(Math.max(0, tt - prevT)); prevT = tt;
      a.state(x, y, z, 1);
      if (!hs) {
        await sleep(30);
        hs = [...srv.hub.conns.values()].filter((c) => c.meta?.hunt?.lastPos && !c.closed).at(-1)?.meta.hunt; // the newest
        assert.ok(hs, 'the connection');
        jumpAt = hs.jumpAt;
      }
    }
    await sleep(150);
    if (mode === 'flag') {
      assert.equal(hs.jumpAt, jumpAt, `${tr.name} #${tr.trial}: the travel rule started again`);
      assert.ok(Object.values(hs.path.checks).reduce((x, y) => x + y, 0) > 0, `${tr.name} #${tr.trial}: flagged ${JSON.stringify(hs.path.checks)}`);
      assert.equal(hs.path.foulJumps, 0);
      assert.equal(hs.airFoul, false, 'never held by the air rule (no withdrawal)');
    } else assert.ok(hs.jumpAt > jumpAt && hs.path.foulJumps > 0, `${tr.name} #${tr.trial}: a season fouls it`);
    await a.close();
  }
});

test('the report: flags most severe first, and every flagged pickup shows its path with the flagged checks on it', () => {
  const L = new PathLog(0);
  L.jump(0, { x: 0, y: 0, z: 0 }, 'spawn');
  for (let i = 1; i <= 40; i++) L.step(i * 100, { x: i * 0.7, y: 0, z: 0 }, 0.7, { mode: 1, above: 0 });
  L.flag(2100, { x: 14.7, y: 1.9, z: 0 }, 'rise');
  L.flag(3300, { x: 23.1, y: 0.2, z: 0 }, 'fall');
  const p1 = L.cut(4200, { x: 28, y: 0, z: 0 });
  assert.deepEqual(p1.checks, { inside: 0, under: 0, rise: 1, fall: 1, air: 0 });
  assert.equal(p1.checkAt.length, 2);
  assert.equal(p1.jumps, 1, 'a flag is no jump');
  const store = openHuntStore({ file: ':memory:' });
  const h = store.account('FFFFFFFFFFFF', 'Flag Owl 1');
  const s = spots().spots[0], t0 = Date.parse('2026-12-02T20:00:00Z');
  store.q.pickAdd.run(h.id, t0, s.id, s.kind, null, null, 0, 0, 0, null, 1, 1, 0, 'aa#1', 'ip1', 's', JSON.stringify({ ...p1, sinceJumpMs: 4200, lastJump: 'spawn' }));
  // the next pickup 900 m away 10 s later with no teleport: IMPOSSIBLE-GAP (3) before the path checks (2), context last
  store.q.pickAdd.run(h.id, t0 + 10000, s.id, s.kind, null, null, 900, 0, 0, null, 1, 1, 0, 'aa#1', 'ip1', 's', JSON.stringify({ ...p1, sinceJumpMs: 4200, lastJump: 'spawn' }));
  const r = accountReport(store, store.q.byPid.get('FFFFFFFFFFFF'), {});
  const rowFlags = r.lines.filter((l) => /AFTER-CONNECT/.test(l)).at(-1).trim().split(/\s+/).filter((w) => /^[A-Z-]{4,}$/.test(w));
  assert.deepEqual(rowFlags, bySeverity(rowFlags), rowFlags.join(' '));
  assert.equal(rowFlags[0], 'IMPOSSIBLE-GAP', rowFlags.join(' '));
  assert.ok(rowFlags.indexOf('UNSUPPORTED-RISE') < rowFlags.indexOf('AFTER-CONNECT'));
  const sum = r.lines.find((l) => l.startsWith('    FLAGS'));
  const names = sum.replace(/^.*: /, '').split(' ').map((x) => x.split('=')[0]);
  assert.deepEqual(names, bySeverity(names), sum);
  assert.equal(SEVERITY[names[0]], 3, sum);
  const paths = r.lines.filter((l) => /^\s+path: /.test(l));
  assert.equal(paths.length, 2, r.lines.join('\n'));
  assert.ok(/\[flagged check\]/.test(paths[0]) && /2\.1s \(14\.7, 1\.9, 0\)/.test(paths[0]), paths[0]);
  assert.ok(r.lines.some((l) => /only flagged, no season running: rise no jump explains 1, faster than a fall 1/.test(l)), r.lines.join('\n'));
  store.close();
});

test('a configured season logs that the flag policy is not enough for it; no season logs nothing of the kind', () => {
  for (const season of [activeSeason(), null]) {
    const logs = [];
    const hub = { log: (ev, d) => logs.push([ev, d]), conns: new Map(), bots: new Map(), broadcast() {}, send() {} };
    const store = openHuntStore({ file: ':memory:' });
    const h = createHunt(hub, {}, { spots: spots(), store, timers: false, season });
    assert.equal(logs.some(([ev]) => ev === 'hunt_warn_policy'), !!season);
    h.close(); store.close();
  }
});

// fix round (review Neon 87, Q2 edge 2): a rise flagged before a season starts must not carry into a scoring pick
test('a check flagged before a season starts is a foul once the season runs: the pick answers teleport (travel again)', async (t) => {
  const clk = { off: 0, now: () => Date.now() + clk.off, add(ms) { clk.off += ms; } };
  const season = { id: 's1', start: Date.now() + 60000, end: Date.now() + 86400000, rule: 'points', text: '' };
  const srv = await huntServer(t, { clock: clk, season });
  const T = spots(), common = T.spots.filter((s) => s.tier === 'common');
  const lonely = common.filter((s) => T.spots.every((o) => o === s || Math.hypot(o.x - s.x, o.z - s.z) > 60));
  const a = await player(srv);
  const s = lonely[5];
  await walkTo(a, s);
  const k = (await a.findWait(s, 3000)).k;
  for (let i = 1; i <= 6; i++) { a.state(s.x, s.y + 2.5 * i, s.z); await sleep(100); }
  clk.add(4000);
  a.state(s.x, s.y, s.z);
  await sleep(150);
  assert.ok(!a.frames.some((m) => m.t === 'finds' && m.del.includes(k)), 'before the season: flagged, nothing withdrawn');
  clk.add(60000); // the season runs now
  a.send({ t: 'pick', k });
  const r = await a.next((m) => m.t === 'got' || (m.t === 'err' && m.code === 'pick' && m.k === k));
  assert.equal(r.why, 'teleport', JSON.stringify(r));
});
