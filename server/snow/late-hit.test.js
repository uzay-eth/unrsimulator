// A hit claim that arrives late (issue #155). A client that draws a frame every 0.3 s or slower sees its ball meet
// the target up to a frame after it did, and the server, which checks a claim for the time it arrives, refused it.
// A claim may now say how long its ball had flown (`f`); when the check at the arrival fails, the same check is made
// for the moment the claim names. These tests hold the two ends: such a hit counts, and nothing counts that would
// not have counted from a client that claimed at that moment.
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { PROTOCOL_VERSION } from '../../shared/protocol.js';
import { attachSnow } from './index.js';
import { SNOW_LIMITS, SNOW_PILES, THROW_ORIGIN_OFFSET, solveBallisticThrow, evalSnowArc, validSnowHit, hitClaimLateS } from './protocol.js';

const LOOK = { skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x003366, bottom: 0x2b394a, shoes: 0xebe8e0, hat: 'none' };
const PILE = SNOW_PILES.find((p) => p.id === 'quad-spawn-edge'); // (136.0, 511.2)
// The server has read everything this socket sent so far: an opt-in that is already on is answered at once and
// changes nothing, and a socket's frames are read in order. (No fixed wait: the machine may be busy.)
async function settle(c) {
  const seq = (c.optSeq = (c.optSeq || 1) + 1);
  c.send({ t: 'snow_opt', on: true, seq });
  await c.waitFor((m) => m.t === 'snow_opt' && m.seq === seq);
}

// the harness of server/snow/snow.test.js, as small as this file needs it: the clock and the ticks are the test's
async function startTestServer() {
  let clock = 1_000_000; // January: the snow season
  const cfg = loadConfig({ PORT: '0', QUIET: '1', ALLOWED_ORIGINS: 'http://127.0.0.1:4173' });
  const srv = await createPresenceServer(cfg, { chatModule: false, huntModule: false, ambientModule: false, simModule: false, now: () => clock });
  clearInterval(srv.hub._tickTimer);
  const snow = attachSnow(srv.hub, { SNOW_ENABLED: '1' }, { now: () => clock });
  const asleep = new Set(); // ids of players who send nothing while the time runs
  const fresh = () => { for (const c of srv.hub.conns.values()) if (!asleep.has(c.id)) c.lastMsgAt = clock; };
  const env = {
    srv, snow, asleep, now: () => clock,
    // time passes, with a server tick every 100 ms (a tick records where everybody stands)
    run(ms) { while (ms > 0) { const step = Math.min(100, ms); clock += step; ms -= step; fresh(); srv.hub.tickOnce(); } },
    // time passes and no tick falls into it (the server's ticks are 100 ms apart; a claim can arrive between two)
    wait(ms) { clock += ms; fresh(); },
    conn: (c) => srv.hub.conns.get(c.id),
    async close() { snow.close(); await srv.stop(); },
  };
  return env;
}
function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const msgs = [], waiters = [];
    ws.on('message', (data, bin) => {
      if (bin) return;
      const m = JSON.parse(data.toString('utf8'));
      msgs.push(m);
      for (let i = waiters.length - 1; i >= 0; i--) if (waiters[i].pred(m)) { const w = waiters.splice(i, 1)[0]; clearTimeout(w.timer); w.resolve(m); }
    });
    ws.on('error', reject);
    ws.on('open', () => resolve({
      msgs, id: null,
      send(o) { ws.send(JSON.stringify(o)); },
      waitFor(pred, ms = 8000, from = 0) {
        const have = msgs.slice(from).find(pred);
        if (have) return Promise.resolve(have);
        return new Promise((res, rej) => { const timer = setTimeout(() => rej(new Error('timeout waiting for a message; got ' + JSON.stringify(msgs.slice(-6)))), ms); waiters.push({ pred, resolve: res, timer }); });
      },
      async close() { if (ws.readyState === WebSocket.OPEN) ws.close(); await new Promise((r) => setTimeout(r, 20)); },
    }));
  });
}
async function join(env, x, z) {
  const c = await connect(env.srv.url);
  c.send({ t: 'hello', v: PROTOCOL_VERSION, look: LOOK, level: 1 });
  c.id = (await c.waitFor((m) => m.t === 'welcome')).id;
  c.cfg = await c.waitFor((m) => m.t === 'snow_cfg');
  c.send({ t: 's', p: [x, 18, z, 0, 0, 0x04], seq: 1 });
  await new Promise((r) => setTimeout(r, 25));
  c.send({ t: 'snow_opt', on: true, seq: 1 });
  await c.waitFor((m) => m.t === 'snow_opt' && m.id === c.id && m.on === true);
  env.srv.hub.tickOnce();
  return c;
}
async function scoop(env, c, n = 1) {
  const conn = env.conn(c);
  const was = { x: conn.pos.x, z: conn.pos.z };
  conn.pos.x = PILE.x; conn.pos.z = PILE.z;
  for (let i = 0; i < n; i++) {
    const before = env.snow.getCarry(c.id);
    c.send({ t: 'snow_gather', op: 'start', pid: PILE.id });
    await settle(c);
    env.run(SNOW_LIMITS.gatherDurationMs);
    c.send({ t: 'snow_gather', op: 'done', pid: PILE.id });
    await c.waitFor((m) => m.t === 'snow_carry' && m.gather === true && m.n === before + 1);
    env.run(1200);
  }
  conn.pos.x = was.x; conn.pos.z = was.z;
  env.run(600); // (and the position history holds only where they stand now)
}
// `from` throws at the point `aim` (feet height); resolves when the server took the throw.
// -> { origin, vel, flightS, at: the point of the arc at flightS, f: the flight time as a client sends it }
async function throwAt(env, from, seq, aim) {
  const a = env.conn(from);
  const origin = [a.pos.x, a.pos.y + THROW_ORIGIN_OFFSET.height, a.pos.z];
  const target = [aim.x, aim.y + 1.1, aim.z];
  const vel = solveBallisticThrow(origin, target, 16);
  const n0 = from.msgs.length, had = env.snow.getCarry(from.id);
  from.send({ t: 'snow_throw', s: seq, o: origin, v: vel });
  await from.waitFor((m) => m.t === 'snow_carry' && m.n === had - 1, 8000, n0);
  const flightS = Math.hypot(target[0] - origin[0], target[2] - origin[2]) / Math.hypot(vel[0], vel[2]);
  return { origin, vel, flightS, at: evalSnowArc(origin, vel, flightS), f: Math.round(flightS * 100) / 100 };
}
// the claim goes out; was it accepted (the server relays an accepted hit to the thrower)?
async function claim(from, frame) {
  const n0 = from.msgs.length;
  from.send(frame);
  await settle(from);
  return from.msgs.slice(n0).some((m) => m.t === 'snow_hit' && m.s === frame.s);
}
const spot = (conn) => ({ x: conn.pos.x, y: conn.pos.y, z: conn.pos.z });

test('the pure parts: a claim may name a flight time; how late a claim says it is', () => {
  const base = { t: 'snow_hit', tid: 2, s: 1, p: [140, 19, 507] };
  assert.deepEqual(validSnowHit(base), { tid: 2, s: 1, p: [140, 19, 507] }, 'without f: as before');
  assert.deepEqual(validSnowHit({ ...base, f: 0.62 }), { tid: 2, s: 1, p: [140, 19, 507], f: 0.62 });
  for (const f of [-0.01, SNOW_LIMITS.maxFlightS + 0.01, NaN, Infinity, '0.6', null, [0.6], {}]) assert.equal(validSnowHit({ ...base, f }), null, 'f = ' + JSON.stringify(f));
  assert.equal(validSnowHit({ ...base, f: 0.6, late: 1 }), null, 'a key nobody knows is still refused');

  assert.equal(hitClaimLateS(undefined, 1.0), null, 'no flight time: the arrival decides');
  assert.equal(hitClaimLateS(1.0, 1.0), null, 'not late');
  assert.equal(hitClaimLateS(1.2, 1.0), null, 'a ball cannot have flown longer than the server has known of it');
  assert.ok(Math.abs(hitClaimLateS(0.6, 1.5) - 0.9) < 1e-9);
  assert.ok(Math.abs(hitClaimLateS(0.6, 0.6 + SNOW_LIMITS.maxHitLateS) - SNOW_LIMITS.maxHitLateS) < 1e-9, 'the bound itself');
  assert.equal(hitClaimLateS(0.6, 0.6 + SNOW_LIMITS.maxHitLateS + 0.01), null, 'more than the bound: not checked for then');
  assert.equal(hitClaimLateS(SNOW_LIMITS.minFlightS - 0.01, 0.5), null, 'not before the minimum flight');
  assert.equal(hitClaimLateS(NaN, 1), null);
  assert.equal(hitClaimLateS('0.6', 1.5), null);
});

test('a claim that arrives 0.9 s (and 1.4 s) after its ball met the target: refused without the flight time, a hit with it', async () => {
  const env = await startTestServer();
  try {
    const alice = await join(env, 140, 507), bob = await join(env, 150, 507);
    assert.equal(alice.cfg.lateS, SNOW_LIMITS.maxHitLateS, 'the server says in snow_cfg that it reads the flight time');
    await scoop(env, alice, 4);
    const b = env.conn(bob);

    // as today: the claim arrives when the ball does
    let th = await throwAt(env, alice, 1, spot(b));
    env.run(Math.round(th.flightS * 1000));
    assert.equal(await claim(alice, { t: 'snow_hit', tid: bob.id, s: 1, p: th.at }), true, 'on time, no flight time: a hit as before');
    assert.equal(env.snow.stats.hitsLate, 0);
    env.run(SNOW_LIMITS.cooldownMs + 50);

    // 0.9 s late, as an older client sends it: refused (this is the issue)
    th = await throwAt(env, alice, 2, spot(b));
    env.run(Math.round(th.flightS * 1000) + 900);
    assert.equal(await claim(alice, { t: 'snow_hit', tid: bob.id, s: 2, p: th.at }), false, 'late without a flight time: refused');
    env.run(SNOW_LIMITS.cooldownMs + 50);

    // 0.9 s late with the flight time: a hit
    th = await throwAt(env, alice, 3, spot(b));
    env.run(Math.round(th.flightS * 1000) + 900);
    const n0 = bob.msgs.length;
    assert.equal(await claim(alice, { t: 'snow_hit', tid: bob.id, s: 3, p: th.at, f: th.f }), true, '0.9 s late with the flight time: a hit');
    const told = await bob.waitFor((m) => m.t === 'snow_hit' && m.tid === bob.id && m.from === alice.id, 8000, n0); // the target is told
    assert.deepEqual(Object.keys(told).sort(), ['from', 'p', 's', 't', 'tid'], 'the relayed hit is the frame it always was');
    assert.equal(env.snow.stats.hitsLate, 1);
    env.run(SNOW_LIMITS.cooldownMs + 50);

    // 1.4 s late (near the bound): still a hit; the same throw cannot be claimed twice
    th = await throwAt(env, alice, 4, spot(b));
    env.run(Math.round(th.flightS * 1000) + 1400);
    assert.equal(await claim(alice, { t: 'snow_hit', tid: bob.id, s: 4, p: th.at, f: th.f }), true, '1.4 s late: a hit');
    assert.equal(await claim(alice, { t: 'snow_hit', tid: bob.id, s: 4, p: th.at, f: th.f }), false, 'one claim a throw');
    assert.equal(env.snow.stats.hitsLate, 2);
    await alice.close(); await bob.close();
  } finally { await env.close(); }
});

test('a late claim is bound: not more than 1.5 s back, not a flight longer than the server knows, and a wrong flight time buys nothing', async () => {
  const env = await startTestServer();
  try {
    const alice = await join(env, 140, 507), bob = await join(env, 150, 507);
    await scoop(env, alice, 4);
    const b = env.conn(bob);

    // 1.7 s late: outside the bound, refused though the flight time is true
    let th = await throwAt(env, alice, 1, spot(b));
    env.run(Math.round(th.flightS * 1000) + 1700);
    assert.equal(await claim(alice, { t: 'snow_hit', tid: bob.id, s: 1, p: th.at, f: th.f }), false, '1.7 s late: refused');
    env.run(SNOW_LIMITS.cooldownMs + 50);

    // on time, with a flight time longer than the server's own count: checked at the arrival, as today
    th = await throwAt(env, alice, 2, spot(b));
    env.run(Math.round(th.flightS * 1000));
    assert.equal(await claim(alice, { t: 'snow_hit', tid: bob.id, s: 2, p: th.at, f: Math.round((th.flightS + 0.2) * 100) / 100 }), true, 'f ahead of the server: the arrival decides');
    assert.equal(env.snow.stats.hitsLate, 0, 'and it is not counted as a late one');
    env.run(SNOW_LIMITS.cooldownMs + 50);

    // 0.6 s late, naming a moment at which the ball was nowhere near the claimed point (0.2 s after the throw; the
    // point is where the ball was at its true flight time, about 0.7 s): refused
    th = await throwAt(env, alice, 3, spot(b));
    assert.ok(th.flightS > 0.65, 'this throw flies long enough for the case: ' + th.flightS);
    env.run(Math.round(th.flightS * 1000) + 600);
    assert.equal(await claim(alice, { t: 'snow_hit', tid: bob.id, s: 3, p: th.at, f: 0.2 }), false, 'the ball was not there at the time named');
    env.run(SNOW_LIMITS.cooldownMs + 50);

    // a flight time that is no number: the frame is dropped whole
    th = await throwAt(env, alice, 4, spot(b));
    env.run(Math.round(th.flightS * 1000));
    assert.equal(await claim(alice, { t: 'snow_hit', tid: bob.id, s: 4, p: th.at, f: 'soon' }), false);
    await alice.close(); await bob.close();
  } finally { await env.close(); }
});

test('the late check asks where the target was THEN: one who has walked on since is hit, one who came to the spot only later is not', async () => {
  const env = await startTestServer();
  try {
    const alice = await join(env, 140, 507), bob = await join(env, 150, 507);
    await scoop(env, alice, 3);
    const b = env.conn(bob);

    // the ball meets bob; in the 0.9 s until the claim arrives he walks 6.3 m on (0.7 m a tick)
    let th = await throwAt(env, alice, 1, spot(b));
    env.run(Math.round(th.flightS * 1000));
    for (let i = 0; i < 9; i++) { b.pos.z += 0.7; env.run(100); }
    assert.ok(Math.hypot(b.pos.x - th.at[0], b.pos.z - th.at[2]) > SNOW_LIMITS.hitRadiusH + 4, 'he is well away from the spot now');
    assert.equal(await claim(alice, { t: 'snow_hit', tid: bob.id, s: 1, p: th.at, f: th.f }), true, 'he stood there when the ball came');
    b.pos.z = 507; env.run(SNOW_LIMITS.cooldownMs + 600);

    // the other way round: the ball passes an empty spot 6.3 m from bob; he walks there and stands on it when the
    // claim arrives 0.9 s later. No hit: not with the flight time (he was not there then), not without (too late).
    const empty = { x: 150, y: 18, z: 513.3 };
    th = await throwAt(env, alice, 2, empty);
    env.run(Math.round(th.flightS * 1000));
    for (let i = 0; i < 9; i++) { b.pos.z += 0.7; env.run(100); }
    assert.ok(Math.hypot(b.pos.x - th.at[0], b.pos.z - th.at[2]) < 0.2, 'he stands on the spot now');
    assert.equal(await claim(alice, { t: 'snow_hit', tid: bob.id, s: 2, p: th.at, f: th.f }), false, 'he came to the spot after the ball had passed');
    env.run(SNOW_LIMITS.cooldownMs + 50);
    th = await throwAt(env, alice, 3, spot(b));
    env.run(Math.round(th.flightS * 1000) + 900);
    assert.equal(await claim(alice, { t: 'snow_hit', tid: bob.id, s: 3, p: th.at }), false, 'and a late claim without a flight time is refused wherever he stands');
    await alice.close(); await bob.close();
  } finally { await env.close(); }
});

test('a dodge is not undone by naming an earlier moment: the BALL must have been at the point at the moment named, not only the target', async () => {
  const env = await startTestServer();
  try {
    const alice = await join(env, 140, 507), bob = await join(env, 150, 507);
    await scoop(env, alice, 2);
    const b = env.conn(bob);
    // alice throws at where bob stands; he walks off at once (0.7 m a tick) and is 4.9 m away when the ball comes
    const walkOff = async (seq) => {
      const th = await throwAt(env, alice, seq, spot(b));
      const ms = Math.round(th.flightS * 1000);
      for (let i = 0; i < Math.floor(ms / 100); i++) { b.pos.z += 0.7; env.run(100); }
      env.run(ms % 100);
      assert.ok(Math.hypot(b.pos.x - th.at[0], b.pos.z - th.at[2]) > SNOW_LIMITS.hitRadiusH + 2, 'he is well clear of the spot when the ball lands');
      return th;
    };
    // claimed when the ball lands, naming a moment just after the throw (he still stood there then): the ball was
    // nowhere near the point at that moment. Refused.
    let th = await walkOff(1);
    assert.ok(hitClaimLateS(0.05, th.flightS) > 0.5, 'the claim does name an earlier moment');
    assert.equal(await claim(alice, { t: 'snow_hit', tid: bob.id, s: 1, p: th.at, f: 0.05 }), false, 'the target was there then, the ball was not: no hit');
    b.pos.z = 507; env.run(SNOW_LIMITS.cooldownMs + 600);
    // and the plain claim of the same dodge, as before
    th = await walkOff(2);
    assert.equal(await claim(alice, { t: 'snow_hit', tid: bob.id, s: 2, p: th.at }), false, 'he dodged: no hit');
    await alice.close(); await bob.close();
  } finally { await env.close(); }
});

test('a late claim does not reach back into a time the target was hidden', async () => {
  const env = await startTestServer();
  try {
    const alice = await join(env, 140, 507), bob = await join(env, 150, 507);
    await scoop(env, alice, 2);
    const b = env.conn(bob);
    const th = await throwAt(env, alice, 1, spot(b));
    b.hidden = true; // hidden while the ball flies and when it comes
    env.run(Math.round(th.flightS * 1000));
    b.hidden = false; // in sight again when the claim arrives 0.9 s later
    env.run(900);
    assert.equal(await claim(alice, { t: 'snow_hit', tid: bob.id, s: 1, p: th.at, f: th.f }), false, 'hidden then: no hit');
    await alice.close(); await bob.close();
  } finally { await env.close(); }
});

test('in a duel a late claim scores only when its BALL landed after the start count, and a hit during the last second and a half may come too late for the clock', async () => {
  const env = await startTestServer();
  try {
    const alice = await join(env, 140, 507), bob = await join(env, 150, 507);
    const b = env.conn(bob);
    assert.equal(env.snow.startDuel(alice.id, bob.id, { snowballs: 5, firstTo: 3, seconds: 5, countdownMs: 3000 }), true);
    const d0 = env.snow.activeDuel(alice.id);

    // thrown in the count; the ball lands 0.2 s before "go", the claim arrives 0.7 s after it
    let th = await throwAt(env, alice, 1, spot(b));
    const landMs = Math.round(th.flightS * 1000);
    env.run(3000 - 200 - landMs); // (the throw was taken at the duel's start: the count is 3 s)
    th = await throwAt(env, alice, 2, spot(b));
    env.run(landMs);
    assert.ok(env.now() < d0.startsAt, 'the ball lands inside the count');
    env.run(900);
    assert.ok(env.now() > d0.startsAt, 'the claim arrives after it');
    assert.equal(await claim(alice, { t: 'snow_hit', tid: bob.id, s: 2, p: th.at, f: th.f }), true, 'the hit itself is real (a splat)');
    assert.deepEqual([env.snow.activeDuel(alice.id).hitsA, env.snow.activeDuel(alice.id).hitsB], [0, 0], 'but a ball that landed in the count scores nothing');

    // thrown after "go", claimed 0.9 s late: a point
    env.run(SNOW_LIMITS.cooldownMs + 50);
    th = await throwAt(env, alice, 3, spot(b));
    env.run(landMs + 900);
    assert.equal(await claim(alice, { t: 'snow_hit', tid: bob.id, s: 3, p: th.at, f: th.f }), true);
    assert.deepEqual([env.snow.activeDuel(alice.id).hitsA, env.snow.activeDuel(alice.id).hitsB], [1, 0], 'a late claim of a ball that landed in the fight scores');

    // the ball lands before time is up, the claim arrives after: the duel ended on the score as it stood
    const left = env.snow.activeDuel(alice.id).endsAt - env.now();
    env.run(Math.max(0, left - landMs - 300));
    th = await throwAt(env, alice, 4, spot(b));
    env.run(landMs);
    assert.ok(env.snow.activeDuel(alice.id), 'the duel still runs when the ball lands');
    const n0 = alice.msgs.length;
    env.run(900);
    await claim(alice, { t: 'snow_hit', tid: bob.id, s: 4, p: th.at, f: th.f });
    assert.equal(env.snow.activeDuel(alice.id), null, 'time was up before the claim arrived');
    const end = alice.msgs.slice(n0).find((m) => m.t === 'snow_duel' && m.ev === 'end');
    assert.ok(end, 'the duel ended');
    assert.deepEqual([end.me, end.them, end.reason], [1, 0, 'time'], 'on the score as it stood: the late claim decided nothing');
    await alice.close(); await bob.close();
  } finally { await env.close(); }
});

test('a target that ran or fell more than a teleport\'s reach in under 0.4 s is not hit where it stood before, also not by a claim that names an earlier moment', async () => {
  const env = await startTestServer();
  try {
    const alice = await join(env, 140, 507), bob = await join(env, 150, 507);
    await scoop(env, alice, 5);
    const b = env.conn(bob);
    // Several fast steps in a row, each under the 8 m that empties the list of places, together more: 15 m in 0.2 s.
    // The claim comes 0.51 s after the throw. At its arrival the check ends at the first place more than 8 m from
    // where the target is; the check for the moment named (10 ms earlier) must end there too.
    const fastSteps = async (seq, stepM, late) => {
      const from = spot(b);
      const th = await throwAt(env, alice, seq, from);
      assert.ok(th.flightS < 0.75, 'the ball is at the spot inside the lag window of a claim 0.5 s after the throw: ' + th.flightS);
      env.run(100);
      b.pos.x += stepM; env.run(100);
      b.pos.x += stepM; env.run(100);
      env.run(200); env.run(10);
      const ok = await claim(alice, late ? { t: 'snow_hit', tid: bob.id, s: seq, p: th.at, f: 0.5 } : { t: 'snow_hit', tid: bob.id, s: seq, p: th.at });
      b.pos.x = from.x; env.run(100); b.pos.x = from.x; env.run(SNOW_LIMITS.cooldownMs + 600); // back, for the next case
      return ok;
    };
    assert.equal(await fastSteps(1, 7.5, false), false, 'at its arrival: refused, as it always was');
    assert.equal(await fastSteps(2, 7.5, true), false, 'naming a moment 10 ms earlier does not get around that');
    assert.equal(env.snow.stats.hitsLate, 0);
    // (the guard is for such steps only: one who ran 5 m in that time is hit where they were at the moment named)
    assert.equal(await fastSteps(3, 2.5, true), true, 'a runner within reach: a hit');
    assert.equal(env.snow.stats.hitsLate, 1);

    // The moment named lies between two of the server's samples (0.45 s; the samples are 0.1 s apart), and the target
    // took its second fast step somewhere in between: where it was at that moment is not known, so the place 15 m
    // behind the later sample is out of reach as well.
    {
      const from = spot(b);
      const th = await throwAt(env, alice, 4, from);
      env.run(300);
      b.pos.x += 7.5; env.run(100);
      b.pos.x += 7.5; env.run(100);
      env.run(60);
      assert.equal(await claim(alice, { t: 'snow_hit', tid: bob.id, s: 4, p: th.at, f: 0.45 }), false, 'between two samples: the later one counts too');
      b.pos.x = from.x; env.run(100); b.pos.x = from.x; env.run(SNOW_LIMITS.cooldownMs + 600);
    }

    // the same for a fall: 9 m down in three steps of 3 m
    const from = spot(b);
    const th = await throwAt(env, alice, 5, from);
    env.run(100);
    for (let i = 0; i < 3; i++) { b.pos.y -= 3; env.run(100); }
    env.run(100); env.run(10);
    assert.equal(await claim(alice, { t: 'snow_hit', tid: bob.id, s: 5, p: th.at, f: 0.5 }), false, 'a fall of 9 m: not hit where they stood');
    await alice.close(); await bob.close();
  } finally { await env.close(); }
});

test('a claim for a moment when the target had sent nothing for a long while is refused, as a claim made then would have been', async () => {
  const env = await startTestServer();
  try {
    const alice = await join(env, 140, 507), bob = await join(env, 150, 507);
    await scoop(env, alice, 2);
    const b = env.conn(bob);
    env.asleep.add(bob.id);
    env.run(SNOW_LIMITS.targetStaleMs + 500); // bob's tab sleeps: to the server he is no target now
    // a claim made on time while he sleeps: refused (as it always was)
    let th = await throwAt(env, alice, 1, spot(b));
    env.run(Math.round(th.flightS * 1000));
    assert.equal(await claim(alice, { t: 'snow_hit', tid: bob.id, s: 1, p: th.at }), false, 'a sleeping target is not hit');
    env.run(SNOW_LIMITS.cooldownMs + 50);
    // the ball passes him while he sleeps; then he wakes and walks on; then the claim comes, naming the sleeping moment
    th = await throwAt(env, alice, 2, spot(b));
    env.run(Math.round(th.flightS * 1000) + 100);
    env.asleep.delete(bob.id);
    b.pos.x += 5; env.run(100);
    env.run(600);
    assert.equal(await claim(alice, { t: 'snow_hit', tid: bob.id, s: 2, p: th.at, f: th.f }), false, 'not hit for the time he slept');
    assert.equal(env.snow.stats.hitsLate, 0);
    await alice.close(); await bob.close();
  } finally { await env.close(); }
});

test('the 8 m rule is held against both neighbours of the moment named: the sample before it, and the sample after it or, when no tick has come since, the place the target is at now', async () => {
  const env = await startTestServer();
  try {
    const alice = await join(env, 140, 507), bob = await join(env, 150, 507);
    await scoop(env, alice, 3);
    const b = env.conn(bob);

    // The sample BEFORE. The target goes 15 m in two fast steps and comes 7.4 m back, all before the moment named
    // (0.45 s after the throw; the samples: the spot at 0.1 and 0.2 s, 7.5 m off at 0.3 s, 15 m off at 0.4 s, 7.6 m
    // off from 0.5 s on). The sample after that moment is within 8 m of the spot, the one before it is 15 m away:
    // at that moment a claim would have found the target 15 m away and stopped there.
    {
      const from = spot(b);
      const th = await throwAt(env, alice, 1, from);
      assert.ok(th.flightS < 0.75, 'the ball is at the spot inside the lag window of a claim 0.45 s after the throw: ' + th.flightS);
      env.run(200);
      b.pos.x += 7.5; env.run(100);
      b.pos.x += 7.5; env.run(100);
      b.pos.x -= 7.4; env.run(100);
      env.run(900);
      assert.equal(await claim(alice, { t: 'snow_hit', tid: bob.id, s: 1, p: th.at, f: 0.45 }), false, 'the sample before the moment named is 15 m from the spot: no hit there');
      assert.equal(env.snow.stats.hitsLate, 0);
      b.pos.x = from.x; env.run(100); b.pos.x = from.x; env.run(SNOW_LIMITS.cooldownMs + 600);
    }

    // The place NOW, when no tick has come since the moment named. The target takes one fast step before the last
    // tick and one after it (the server has its new place from its own frames, no sample of it yet); the claim comes
    // 60 ms after that tick and names a moment 10 ms after it. Where the target was at that moment lies between the
    // last sample (7.5 m from the spot) and the place now (15 m from it): out of reach, as it is at the arrival.
    const lastStep = async (seq, stepM) => {
      const from = spot(b);
      const th = await throwAt(env, alice, seq, from);
      env.run(500);
      b.pos.x += stepM; env.run(100);
      b.pos.x += stepM; env.wait(60);
      const ok = await claim(alice, { t: 'snow_hit', tid: bob.id, s: seq, p: th.at, f: 0.61 });
      b.pos.x = from.x; env.run(100); b.pos.x = from.x; env.run(SNOW_LIMITS.cooldownMs + 600);
      return ok;
    };
    assert.equal(await lastStep(2, 7.5), false, 'the place now is 15 m from the spot: no hit there');
    assert.equal(env.snow.stats.hitsLate, 0);
    // (one who walked 2 m in that time is hit, by the check at the arrival as always: the case is the fast steps)
    assert.equal(await lastStep(3, 1.0), true, 'a walker: a hit');
    await alice.close(); await bob.close();
  } finally { await env.close(); }
});
