// Server-side snowball fight tests: switch off, server-authoritative carry count, pile proximity/depletion/regrowth,
// duel confirmation, relay radius, validation, opt-out enforcement, anti-forge ballistics, immediate teleport history
// invalidation, authoritative interest-set anti-oracle checks, bot gather-then-throw rules, and 40-player byte budget.
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { PROTOCOL_VERSION, NEAR_MAX } from '../../shared/protocol.js';
import { attachSnow, isSnowEnabled } from './index.js';
import {
  SNOW_LIMITS,
  SNOW_PILES,
  THROW_ORIGIN_OFFSET,
  computeThrowOrigin,
  solveBallisticThrow,
  evalSnowArc,
  minDistToSnowArc,
  round1,
} from './protocol.js';

const LOOK = {
  skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short',
  top: 0x003366, bottom: 0x2b394a, shoes: 0xebe8e0, hat: 'none',
};

// Pile right next to the Quad spawn (136.0, 511.2)
const SPAWN_PILE = SNOW_PILES.find((p) => p.id === 'quad-spawn-edge');

async function startTestServer(snowOpts = {}) {
  let clock = 1_000_000; // Jan 1 1970 (winter month = snow season active by default)
  const cfg = loadConfig({ PORT: '0', QUIET: '1', ALLOWED_ORIGINS: 'http://127.0.0.1:4173' });
  const srv = await createPresenceServer(cfg, {
    chatModule: false,
    huntModule: false,
    ambientModule: false,
    simModule: false,
    now: () => clock,
  });
  clearInterval(srv.hub._tickTimer);
  hubsByUrl.set(srv.url, srv.hub);
  const snow = snowOpts === false ? null : attachSnow(srv.hub, { SNOW_ENABLED: '1' }, { now: () => clock, ...snowOpts });
  return {
    srv,
    snow,
    now: () => clock,
    advance(ms) { clock += ms; },
    async close() { snow?.close(); await srv.stop(); },
  };
}

// How long a test waits for a frame that must come; only a failing test waits this long. A loaded machine (load 45 to
// 120 on 16 cores, many test files at once) delivers frames seconds late, so the old 1.5 s went red with nothing wrong
// (issue #44; server/core/testkit.js WAIT_MS is the same 15 s).
const WAIT_MS = 15_000;
function connectClient(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const msgs = [];
    const waiters = [];
    const closeWaiters = [];
    let closedCode = null;
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const m = JSON.parse(data.toString('utf8'));
      msgs.push(m);
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].pred(m)) {
          const w = waiters.splice(i, 1)[0];
          clearTimeout(w.timer);
          w.resolve(m);
        }
      }
    });
    ws.on('close', (code) => {
      closedCode = code;
      while (closeWaiters.length) {
        const w = closeWaiters.pop();
        clearTimeout(w.timer);
        w.resolve(code);
      }
    });
    ws.on('error', reject);
    ws.on('open', () => {
      const client = {
        ws,
        msgs,
        id: null,
        url,
        sentBytes: 0,
        get closedCode() { return closedCode; },
        send(obj) { const str = JSON.stringify(obj); client.sentBytes += Buffer.byteLength(str); ws.send(str); },
        waitFor(pred, timeoutMs = WAIT_MS) {
          const existing = msgs.find(pred);
          if (existing) return Promise.resolve(existing);
          return new Promise((res, rej) => {
            const timer = setTimeout(() => rej(new Error('timeout waiting for message')), timeoutMs);
            waiters.push({ pred, resolve: res, timer });
          });
        },
        waitClose(timeoutMs = WAIT_MS) {
          if (closedCode !== null) return Promise.resolve(closedCode);
          return new Promise((res, rej) => {
            const timer = setTimeout(() => rej(new Error('timeout waiting for close')), timeoutMs);
            closeWaiters.push({ resolve: res, timer });
          });
        },
        drain() { msgs.length = 0; },
        async close() {
          if (ws.readyState === WebSocket.OPEN) ws.close();
          await new Promise((r) => setTimeout(r, 20));
        },
      };
      liveClients.add(client);
      ws.on('close', () => liveClients.delete(client));
      resolve(client);
    });
  });
}

async function joinAt(url, x, y, z, srv, { optIn = true } = {}) {
  const c = await connectClient(url);
  c.send({ t: 'hello', v: PROTOCOL_VERSION, look: LOOK, level: 1 });
  const w = await c.waitFor((m) => m.t === 'welcome');
  c.id = w.id;
  c.send({ t: 's', p: [x, y, z, 0, 0, 0x04], seq: 1 });
  await new Promise((r) => setTimeout(r, 25));
  if (optIn) {
    c.send({ t: 'snow_opt', on: true, seq: 1 });
    await c.waitFor((m) => m.t === 'snow_opt' && m.id === c.id && m.on === true);
  }
  srv.hub.tickOnce();
  return c;
}

// Helper: gather `count` snowballs legitimately through the real snow_gather start -> done server protocol
async function gatherBalls(client, env, count = 1, pid = SPAWN_PILE.id) {
  const conn = env.srv.hub.conns.get(client.id);
  const pile = SNOW_PILES.find((p) => p.id === pid);
  const prevPos = { x: conn.pos.x, y: conn.pos.y, z: conn.pos.z };
  const needMove = Math.hypot(prevPos.x - pile.x, prevPos.z - pile.z) > SNOW_LIMITS.gatherRadius;
  if (needMove) {
    conn.pos.x = pile.x;
    conn.pos.z = pile.z;
  }
  for (let i = 0; i < count; i++) {
    const before = env.snow.getCarry(client.id);
    client.drain();
    client.send({ t: 'snow_gather', op: 'start', pid });
    await flush();
    env.advance(SNOW_LIMITS.gatherDurationMs);
    client.send({ t: 'snow_gather', op: 'done', pid });
    await client.waitFor((m) => m.t === 'snow_carry' && m.n === Math.min(SNOW_LIMITS.maxCarry, before + 1));
    env.advance(200);
  }
  if (needMove) {
    conn.pos.x = prevPos.x;
    conn.pos.z = prevPos.z;
  }
  // Keep every connected client fresh after clock advance
  for (const c of env.srv.hub.conns.values()) c.lastMsgAt = env.now();
}

// flush(): wait until the server has taken in every frame the test's clients sent (each connection's bytesIn, which
// the hub counts as it handles a frame, reaches the bytes its client sent), then 35 ms for the server's answers to
// arrive. Tests send a frame, flush, then move the fake clock or read what came back; a fixed 35 ms alone was a race
// on a loaded machine (load 45 to 120 on 16 cores): the server handled the frame after the clock had moved (issue #44).
const hubsByUrl = new Map(); // a test server's url -> its hub
const liveClients = new Set(); // every open client of this file: { url, id, sentBytes }
async function flush() {
  const end = Date.now() + WAIT_MS;
  for (;;) {
    const behind = [...liveClients].filter((c) => {
      const conn = c.id ? hubsByUrl.get(c.url)?.conns.get(c.id) : null;
      return conn && !conn.closing && !conn.closed && conn.bytesIn < c.sentBytes;
    });
    if (!behind.length) break;
    if (Date.now() > end) throw new Error(`flush: the server has not taken in what ${behind.length} client(s) sent`);
    await new Promise((r) => setTimeout(r, 5));
  }
  await new Promise((r) => setTimeout(r, 35));
}

test('SNOW_ENABLED defaults to off and leaves server identical to main', async () => {
  assert.equal(isSnowEnabled({}), false);
  assert.equal(isSnowEnabled({ SNOW_ENABLED: '0' }), false);
  assert.equal(isSnowEnabled({ SNOW_ENABLED: '1' }), true);

  const env = await startTestServer(false);
  try {
    const a = await joinAt(env.srv.url, 140, 18, 507, env.srv, { optIn: false });
    a.drain();
    a.send({ t: 'snow_throw', s: 1, o: [140, 19.3, 507], v: [0, 6, 14] });
    const err = await a.waitFor((m) => m.t === 'err');
    assert.equal(err.code, 'invalid');
    assert.equal(err.m, 'unknown');
    await a.close();
  } finally {
    await env.close();
  }
});

test('server checks carry count, pile proximity, scoop timing, max 5 cap, depletion, regrowth, and duel confirmation', async () => {
  const env = await startTestServer();
  try {
    const alice = await joinAt(env.srv.url, SPAWN_PILE.x + 1, 18, SPAWN_PILE.z, env.srv);
    const bob = await joinAt(env.srv.url, SPAWN_PILE.x + 1, 18, SPAWN_PILE.z + 10, env.srv);
    const far = await joinAt(env.srv.url, 240, 18, 500, env.srv); // > 80 m from any pile
    env.srv.hub.tickOnce();
    await flush();

    // 1. Fresh player starts with 0 snowballs; throwing at 0 is REJECTED by the server!
    assert.equal(env.snow.getCarry(alice.id), 0);
    alice.drain(); bob.drain();
    const oA = [SPAWN_PILE.x + 1, 19.35, SPAWN_PILE.z];
    const vToBob = solveBallisticThrow(oA, [SPAWN_PILE.x + 1, 19.1, SPAWN_PILE.z + 10], 16);
    alice.send({ t: 'snow_throw', s: 1, o: oA, v: vToBob });
    const sync0 = await alice.waitFor((m) => m.t === 'snow_carry' && m.n === 0);
    assert.equal(sync0.n, 0);
    await flush();
    assert.equal(bob.msgs.some((m) => m.t === 'snow_throw'), false, 'throw with 0 snowballs must never relay');
    assert.equal(env.snow.stats.throwsAccepted, 0);
    assert.equal(env.snow.stats.throwsDropped, 1);

    // 2. Gathering far away from any pile is REJECTED!
    far.drain();
    far.send({ t: 'snow_gather', op: 'start', pid: SPAWN_PILE.id });
    await flush();
    env.advance(1600);
    far.send({ t: 'snow_gather', op: 'done', pid: SPAWN_PILE.id });
    await flush();
    assert.equal(env.snow.getCarry(far.id), 0, 'far player must not gather from distant pile');

    // 3. Gathering faster than minGatherMs (1200ms) is REJECTED!
    alice.drain();
    alice.send({ t: 'snow_gather', op: 'start', pid: SPAWN_PILE.id });
    await flush();
    env.advance(400); // way too fast!
    alice.send({ t: 'snow_gather', op: 'done', pid: SPAWN_PILE.id });
    await flush();
    assert.equal(env.snow.getCarry(alice.id), 0, 'too-fast gather must be rejected');

    // 4. Moving away mid-gather cancels gather and rejects done!
    env.advance(2000);
    alice.send({ t: 'snow_gather', op: 'start', pid: SPAWN_PILE.id });
    await flush();
    // Advance 1s so hub.js accepts walking 5m east legally (> gatherMaxDriftM = 3.0m)
    env.advance(1000);
    alice.send({ t: 's', p: [SPAWN_PILE.x + 6, 18, SPAWN_PILE.z, 0, 3.6, 0x04], seq: 2 });
    await flush();
    env.srv.hub.tickOnce();
    env.advance(600);
    alice.send({ t: 'snow_gather', op: 'done', pid: SPAWN_PILE.id });
    await flush();
    assert.equal(env.snow.getCarry(alice.id), 0, 'walking away mid-gather must reject done');

    // Return next to pile
    env.advance(1000);
    alice.send({ t: 's', p: [SPAWN_PILE.x + 1, 18, SPAWN_PILE.z, 0, 0, 0x04], seq: 3 });
    await flush();

    // 5. Legitimate gathering increments carry up to max 5 and depletes the pile; 6th gather rejected!
    await gatherBalls(alice, env, 5, SPAWN_PILE.id);
    assert.equal(env.snow.getCarry(alice.id), 5);
    assert.equal(env.snow.getPile(SPAWN_PILE.id).stock, 3); // 8 - 5 = 3 left

    alice.send({ t: 'snow_gather', op: 'start', pid: SPAWN_PILE.id });
    await flush();
    env.advance(1600);
    alice.send({ t: 'snow_gather', op: 'done', pid: SPAWN_PILE.id });
    await flush();
    assert.equal(env.snow.getCarry(alice.id), 5, 'carry must never exceed max 5');
    assert.equal(env.snow.getPile(SPAWN_PILE.id).stock, 3, 'failed gather over max carry must not deplete pile');

    // 6. Bob depletes remaining stock from the same pile -> stock reaches 0 -> next gather rejected -> regrows after 12s!
    const remBeforeBob = env.snow.getPile(SPAWN_PILE.id).stock;
    await gatherBalls(bob, env, remBeforeBob, SPAWN_PILE.id);
    // If 1 snowball regrew during the 15s of sequential gathers, scoop that final snowball too so pile hits 0
    while (env.snow.getPile(SPAWN_PILE.id).stock > 0 && env.snow.getCarry(bob.id) < SNOW_LIMITS.maxCarry) {
      await gatherBalls(bob, env, 1, SPAWN_PILE.id);
    }
    const carryAtEmpty = env.snow.getCarry(bob.id);
    assert.equal(env.snow.getPile(SPAWN_PILE.id).stock, 0);

    env.srv.hub.conns.get(bob.id).pos.x = SPAWN_PILE.x;
    env.srv.hub.conns.get(bob.id).pos.z = SPAWN_PILE.z;
    bob.send({ t: 'snow_gather', op: 'start', pid: SPAWN_PILE.id });
    await flush();
    env.advance(1600);
    bob.send({ t: 'snow_gather', op: 'done', pid: SPAWN_PILE.id });
    await flush();
    assert.equal(env.snow.getCarry(bob.id), carryAtEmpty, 'depleted pile must not grant snowballs');

    // Advance past pileRegrowMs (12s) -> pile regrows at least 1 snowball -> Bob can gather again!
    env.advance(SNOW_LIMITS.pileRegrowMs);
    env.srv.hub.tickOnce();
    assert.ok(env.snow.getPile(SPAWN_PILE.id).stock >= 1, 'pile must regrow after pileRegrowMs');
    if (env.snow.getCarry(bob.id) < SNOW_LIMITS.maxCarry) {
      await gatherBalls(bob, env, 1, SPAWN_PILE.id);
      assert.equal(env.snow.getCarry(bob.id), carryAtEmpty + 1);
    }

    // 7. Spending all 5 snowballs decrements server carry each time, then 6th throw is rejected!
    env.srv.hub.conns.get(bob.id).pos.x = SPAWN_PILE.x + 1;
    env.srv.hub.conns.get(bob.id).pos.z = SPAWN_PILE.z + 10;
    for (let i = 1; i <= 5; i++) {
      env.advance(1000);
      for (const c of env.srv.hub.conns.values()) c.lastMsgAt = env.now();
      bob.drain();
      alice.send({ t: 'snow_throw', s: 10 + i, o: oA, v: vToBob });
      await bob.waitFor((m) => m.t === 'snow_throw' && m.s === 10 + i);
      assert.equal(env.snow.getCarry(alice.id), 5 - i);
    }
    env.advance(1000);
    bob.drain();
    alice.send({ t: 'snow_throw', s: 99, o: oA, v: vToBob });
    await flush();
    assert.equal(bob.msgs.some((m) => m.t === 'snow_throw' && m.s === 99), false, '6th throw with 0 carry must be rejected');

    // 8. Mutual duel confirmation: unilateral snow_duel grants NOTHING; mutual confirmation grants 3 each!
    env.advance(2000);
    for (const c of env.srv.hub.conns.values()) c.lastMsgAt = env.now();
    alice.send({ t: 'snow_duel', opp: bob.id });
    await flush();
    assert.equal(env.snow.getCarry(alice.id), 0, 'unilateral snow_duel must never mint snowballs');

    alice.drain(); bob.drain();
    bob.send({ t: 'snow_duel', opp: alice.id });
    await alice.waitFor((m) => m.t === 'snow_carry' && m.n === 3);
    assert.equal(env.snow.getCarry(alice.id), 3);
    assert.equal(env.snow.getCarry(bob.id), 3);

    await Promise.all([alice.close(), bob.close(), far.close()]);
  } finally {
    await env.close();
  }
});

test('server honors warm-month availability (including Great Basin pile) and explicit seasonActive=false override', async () => {
  // 1. In August warm clear weather with SNOW_ENABLED=1, gathering at Great Basin Courtyard pile succeeds
  const augDate = () => new Date('2026-08-24T19:00:00Z');
  const augEnv = await startTestServer({ seasonActive: undefined, date: augDate, weatherCode: () => 0 });
  try {
    const gbPile = SNOW_PILES.find((p) => p.id === 'great-basin-court');
    assert.ok(gbPile, 'great-basin-court pile must be registered on server');
    const alice = await joinAt(augEnv.srv.url, gbPile.x, 18, gbPile.z + 1.0, augEnv.srv);
    alice.send({ t: 'snow_gather', op: 'start', pid: gbPile.id });
    await flush();
    augEnv.advance(1600);
    alice.send({ t: 'snow_gather', op: 'done', pid: gbPile.id });
    await alice.waitFor((m) => m.t === 'snow_carry' && m.gather === true && m.pid === gbPile.id);
    assert.equal(augEnv.snow.getCarry(alice.id), 1);
    await alice.close();
  } finally {
    await augEnv.close();
  }

  // 2. Explicit seasonActive=false override still rejects gathers cleanly
  const env = await startTestServer({ seasonActive: false });
  try {
    const alice = await joinAt(env.srv.url, SPAWN_PILE.x, 18, SPAWN_PILE.z, env.srv);
    alice.send({ t: 'snow_gather', op: 'start', pid: SPAWN_PILE.id });
    await flush();
    env.advance(1600);
    alice.send({ t: 'snow_gather', op: 'done', pid: SPAWN_PILE.id });
    await flush();
    assert.equal(env.snow.getCarry(alice.id), 0);
    assert.equal(env.snow.stats.gathersAccepted, 0);
    await alice.close();
  } finally {
    await env.close();
  }
});

test('valid guest throw & hit relays only to nearby players and validates ballistics', async () => {
  const env = await startTestServer();
  try {
    const alice = await joinAt(env.srv.url, 140, 18, 507, env.srv);
    const bob = await joinAt(env.srv.url, 140, 18, 521, env.srv);
    const carol = await joinAt(env.srv.url, 148, 18, 515, env.srv);
    const far = await joinAt(env.srv.url, 140, 18, 620, env.srv);
    env.srv.hub.tickOnce();
    await flush();

    assert.ok(alice.msgs.some((m) => m.t === 'snow_cfg' && m.on === true));
    await gatherBalls(alice, env, 2);
    alice.drain(); bob.drain(); carol.drain(); far.drain();

    const origin = [140, 19.35, 507];
    const target = [140, 19.1, 521];
    const vel = solveBallisticThrow(origin, target, 18);
    alice.send({ t: 'snow_throw', s: 1, o: origin, v: vel });

    const bobThrow = await bob.waitFor((m) => m.t === 'snow_throw');
    const carolThrow = await carol.waitFor((m) => m.t === 'snow_throw');
    assert.equal(bobThrow.id, alice.id);
    assert.equal(bobThrow.s, 1);
    assert.equal(carolThrow.id, alice.id);
    assert.equal(alice.msgs.some((m) => m.t === 'snow_throw'), false);
    assert.equal(far.msgs.some((m) => m.t === 'snow_throw'), false);

    const flightS = 14 / Math.hypot(vel[0], vel[2]);
    const impact = evalSnowArc(origin, vel, flightS);
    assert.ok(minDistToSnowArc(origin, vel, impact, flightS - 0.1, flightS + 0.1) < 0.01);
    env.advance(Math.round(flightS * 1000));
    alice.send({ t: 'snow_hit', tid: bob.id, s: 1, p: impact });

    const aliceHit = await alice.waitFor((m) => m.t === 'snow_hit');
    const bobHit = await bob.waitFor((m) => m.t === 'snow_hit');
    const carolHit = await carol.waitFor((m) => m.t === 'snow_hit');
    assert.equal(aliceHit.from, alice.id);
    assert.equal(aliceHit.tid, bob.id);
    assert.equal(bobHit.tid, bob.id);
    assert.equal(carolHit.tid, bob.id);
    assert.equal(far.msgs.some((m) => m.t === 'snow_hit'), false);
    assert.equal(env.snow.stats.throwsAccepted, 1);
    assert.equal(env.snow.stats.hitsAccepted, 1);

    await Promise.all([alice.close(), bob.close(), carol.close(), far.close()]);
  } finally {
    await env.close();
  }
});

test('opt-out enforcement: non-snow clients start immune and rapid off-on-off withdrawal is never rate-dropped', async () => {
  const env = await startTestServer();
  try {
    const alice = await joinAt(env.srv.url, 140, 18, 507, env.srv);
    const bob = await joinAt(env.srv.url, 140, 18, 517, env.srv);
    const plain = await joinAt(env.srv.url, 143, 18, 514, env.srv, { optIn: false });
    env.srv.hub.tickOnce();
    await flush();

    await gatherBalls(alice, env, 4);

    // 1. Plain non-snow client cannot be hit
    assert.equal(env.snow.getOptIn(plain.id), false);
    alice.drain(); plain.drain();
    const oA = [140, 19.35, 507];
    const vPlain = solveBallisticThrow(oA, [143, 19.1, 514], 16);
    const fPlain = Math.hypot(3, 7) / Math.hypot(vPlain[0], vPlain[2]);
    alice.send({ t: 'snow_throw', s: 1, o: oA, v: vPlain });
    await flush();
    env.advance(Math.round(fPlain * 1000));
    alice.drain();
    alice.send({ t: 'snow_hit', tid: plain.id, s: 1, p: evalSnowArc(oA, vPlain, fPlain) });
    await flush();
    assert.equal(alice.msgs.some((m) => m.t === 'snow_hit'), false);
    assert.equal(plain.msgs.some((m) => m.t === 'snow_hit'), false);

    // 2. Rapid off -> on -> off: final OFF is ALWAYS honored
    env.advance(2000);
    alice.drain(); bob.drain();
    bob.send({ t: 'snow_opt', on: false, seq: 2 });
    bob.send({ t: 'snow_opt', on: true, seq: 3 });
    bob.send({ t: 'snow_opt', on: false, seq: 4 });
    const finalAck = await bob.waitFor((m) => m.t === 'snow_opt' && m.seq === 4);
    assert.equal(finalAck.on, false);
    assert.equal(env.snow.getOptIn(bob.id), false);
    await flush();
    alice.drain(); bob.drain();

    bob.send({ t: 'snow_throw', s: 1, o: [140, 19.35, 517], v: [0, 5, -14] });
    await flush();
    assert.equal(alice.msgs.some((m) => m.t === 'snow_throw'), false);

    const vel = solveBallisticThrow(oA, [140, 19.1, 517], 16);
    const flightS = 10 / Math.hypot(vel[0], vel[2]);
    alice.send({ t: 'snow_throw', s: 2, o: oA, v: vel });
    await flush();
    env.advance(Math.round(flightS * 1000));
    alice.drain(); bob.drain();
    alice.send({ t: 'snow_hit', tid: bob.id, s: 2, p: evalSnowArc(oA, vel, flightS) });
    await flush();
    assert.equal(alice.msgs.some((m) => m.t === 'snow_hit'), false);
    assert.equal(bob.msgs.some((m) => m.t === 'snow_hit'), false);

    // 3. Opting out clears in-flight throws immediately
    env.advance(5000);
    for (const c of env.srv.hub.conns.values()) c.lastMsgAt = env.now();
    bob.send({ t: 'snow_opt', on: true, seq: 5 });
    await bob.waitFor((m) => m.t === 'snow_opt' && m.seq === 5 && m.on === true);
    alice.drain(); bob.drain();
    alice.send({ t: 'snow_throw', s: 3, o: oA, v: vel });
    await flush();
    alice.send({ t: 'snow_opt', on: false, seq: 2 });
    await alice.waitFor((m) => m.t === 'snow_opt' && m.seq === 2 && m.on === false);
    await flush();
    assert.equal(bob.msgs.some((m) => m.t === 'snow_opt'), false);
    env.advance(Math.round(flightS * 1000));
    alice.drain(); bob.drain();
    alice.send({ t: 'snow_hit', tid: bob.id, s: 3, p: evalSnowArc(oA, vel, flightS) });
    await flush();
    assert.equal(alice.msgs.some((m) => m.t === 'snow_hit'), false);
    assert.equal(bob.msgs.some((m) => m.t === 'snow_hit'), false);
    assert.equal(env.snow.stats.hitsAccepted, 0);

    // 4. Mid-flight target withdrawal + re-enable invalidates earlier throws launched at them
    env.advance(5000);
    for (const c of env.srv.hub.conns.values()) c.lastMsgAt = env.now();
    alice.send({ t: 'snow_opt', on: true, seq: 3 });
    await alice.waitFor((m) => m.t === 'snow_opt' && m.seq === 3 && m.on === true);
    await gatherBalls(alice, env, 1);
    alice.drain(); bob.drain();
    alice.send({ t: 'snow_throw', s: 4, o: oA, v: vel });
    await bob.waitFor((m) => m.t === 'snow_throw' && m.s === 4);
    bob.send({ t: 'snow_opt', on: false, seq: 6 });
    await bob.waitFor((m) => m.t === 'snow_opt' && m.seq === 6 && m.on === false);
    bob.send({ t: 'snow_opt', on: true, seq: 7 });
    await bob.waitFor((m) => m.t === 'snow_opt' && m.seq === 7 && m.on === true);
    await flush();
    env.advance(Math.round(flightS * 1000));
    alice.drain(); bob.drain();
    alice.send({ t: 'snow_hit', tid: bob.id, s: 4, p: evalSnowArc(oA, vel, flightS) });
    await flush();
    assert.equal(alice.msgs.some((m) => m.t === 'snow_hit'), false);
    assert.equal(bob.msgs.some((m) => m.t === 'snow_hit'), false);
    assert.equal(env.snow.stats.hitsAccepted, 0);

    await Promise.all([alice.close(), bob.close(), plain.close()]);
  } finally {
    await env.close();
  }
});

test('server rejects spam, forged origins, extra fields, forged arcs, replay, self-hit, and pre-tick teleport ghosts', async () => {
  const env = await startTestServer();
  try {
    const alice = await joinAt(env.srv.url, 140, 18, 507, env.srv);
    const bob = await joinAt(env.srv.url, 140, 18, 520, env.srv);
    const carol = await joinAt(env.srv.url, 140, 18, 495, env.srv);
    env.srv.hub.tickOnce();
    await flush();
    await gatherBalls(alice, env, 5);
    await flush();
    alice.drain(); bob.drain(); carol.drain();

    // 1. Forged origin, forged speed, extra free-text field -> dropped (carry stays 5!)
    alice.send({ t: 'snow_throw', s: 1, o: [150, 19.35, 507], v: [0, 6, 15] });
    alice.send({ t: 'snow_throw', s: 2, o: [140, 19.35, 507], v: [0, 5, 60] });
    await flush();
    assert.equal(bob.msgs.some((m) => m.t === 'snow_throw'), false);
    env.advance(2500);

    alice.send({ t: 'snow_throw', s: 3, o: [140, 19.35, 507], v: [0, 6, 14], txt: 'hello' });
    await flush();
    assert.equal(bob.msgs.some((m) => m.t === 'snow_throw'), false);
    assert.equal(env.snow.getCarry(alice.id), 5);
    env.advance(2500);

    // 2. Rate limit: two throws 100ms apart -> second dropped
    const velSouth = solveBallisticThrow([140, 19.35, 507], [140, 19.1, 520], 18);
    alice.send({ t: 'snow_throw', s: 4, o: [140, 19.35, 507], v: velSouth });
    env.advance(100);
    alice.send({ t: 'snow_throw', s: 5, o: [140, 19.35, 507], v: velSouth });
    await flush();
    assert.equal(bob.msgs.filter((m) => m.t === 'snow_throw').length, 1);

    // 3. Instant hit consumes throw 4 and rejects; replay after flight time also fails
    alice.drain(); bob.drain();
    alice.send({ t: 'snow_hit', tid: bob.id, s: 4, p: [140, 19.1, 520] });
    await flush();
    const flightS = 13 / Math.hypot(velSouth[0], velSouth[2]);
    env.advance(Math.round(flightS * 1000));
    alice.send({ t: 'snow_hit', tid: bob.id, s: 4, p: evalSnowArc([140, 19.35, 507], velSouth, flightS) });
    await flush();
    assert.equal(alice.msgs.some((m) => m.t === 'snow_hit'), false);

    // 4. Off-parabola hit -> rejected
    env.advance(1500);
    alice.send({ t: 'snow_throw', s: 6, o: [140, 19.35, 507], v: velSouth });
    await flush();
    env.advance(Math.round(flightS * 1000));
    alice.drain(); carol.drain();
    alice.send({ t: 'snow_hit', tid: carol.id, s: 6, p: [140, 19.1, 495] });
    await flush();
    assert.equal(alice.msgs.some((m) => m.t === 'snow_hit'), false);
    assert.equal(carol.msgs.some((m) => m.t === 'snow_hit'), false);

    // 5. Self-hit & hit without throw -> rejected
    env.advance(1500);
    alice.send({ t: 'snow_throw', s: 7, o: [140, 19.35, 507], v: [0, 8, 1] });
    await flush();
    env.advance(400);
    alice.drain();
    alice.send({ t: 'snow_hit', tid: alice.id, s: 7, p: [140, 19.1, 507] });
    alice.send({ t: 'snow_hit', tid: bob.id, s: 999, p: [140, 19.1, 520] });
    await flush();
    assert.equal(alice.msgs.some((m) => m.t === 'snow_hit'), false);

    // 6. Immediate teleport ghost check WITHOUT running hub.tickOnce() after Bob's teleport
    env.advance(1500);
    bob.send({ t: 's', p: [140, 18, 520, 0, 0, 0x04], seq: 2 });
    await flush();
    alice.send({ t: 'snow_throw', s: 8, o: [140, 19.35, 507], v: velSouth });
    await flush();
    const flightMs = Math.round(flightS * 1000);
    env.advance(Math.max(50, flightMs - 150));
    bob.send({ t: 's', p: [140, 18, 520, 0, 0, 0x04], seq: 3 });
    await flush();
    env.srv.hub.tickOnce();
    env.advance(150);
    bob.send({ t: 'tp', to: [180, 520] });
    await flush();
    bob.send({ t: 's', p: [180, 18, 520, 0, 0, 0x04], seq: 4 });
    await flush();
    assert.equal(env.srv.hub.conns.get(bob.id).pos.x, 180);
    alice.drain(); bob.drain();
    alice.send({ t: 'snow_hit', tid: bob.id, s: 8, p: evalSnowArc([140, 19.35, 507], velSouth, flightS) });
    await flush();
    assert.equal(alice.msgs.some((m) => m.t === 'snow_hit'), false);
    assert.equal(bob.msgs.some((m) => m.t === 'snow_hit'), false);

    // 7. Oversized frame dropped; raw WS flood trips violation close (1008)
    env.advance(1500);
    alice.drain(); bob.drain();
    alice.send({ t: 'snow_throw', s: 9, o: [140, 19.35, 507], v: velSouth, note: 'x'.repeat(300) });
    await flush();
    assert.equal(bob.msgs.length, 0);

    const closePromise = alice.waitClose(3000);
    for (let i = 0; i < 120; i++) {
      if (alice.ws.readyState !== WebSocket.OPEN) break;
      alice.send({ t: 'snow_throw', s: 10 + i, o: [140, 19.35, 507], v: velSouth });
    }
    const closeCode = await closePromise;
    assert.equal(closeCode, 1008);
    assert.equal(env.snow.stats.hitsAccepted, 0);

    await Promise.all([alice.close(), bob.close(), carol.close()]);
  } finally {
    await env.close();
  }
});

test('anti-oracle: relays & hits strictly honor current per-recipient NEAR_MAX interest set (no historical known leak)', async () => {
  const env = await startTestServer({
    botOptInShare: 1.0,
    botThrowBackP: 1.0,
    botThrowDelayRange: [200, 200],
    botScatterM: 0,
    botInitiateP: 0,
  });
  try {
    const alice = await joinAt(env.srv.url, 140, 18, 507, env.srv);
    const bob = await joinAt(env.srv.url, 140, 18, 517, env.srv);
    const observer = await joinAt(env.srv.url, 140, 18, 537, env.srv);
    env.srv.hub.tickOnce();
    await flush();
    await gatherBalls(alice, env, 5);

    const obsConn = env.srv.hub.conns.get(observer.id);
    assert.equal(obsConn.known.has(alice.id), true);
    assert.equal(obsConn.known.has(bob.id), true);

    const crowd = [];
    for (let i = 0; i < NEAR_MAX; i++) {
      crowd.push(env.srv.hub.addAmbient({
        look: LOOK, x: 140 + (i % 6) * 0.4, y: 18, z: 536 + Math.floor(i / 6) * 0.4,
      }));
    }
    env.srv.hub.tickOnce();
    await flush();
    alice.drain(); bob.drain(); observer.drain();

    // 1. Alice throws at Bob: Bob receives throw, crowded-out observer receives NOTHING
    const origin = [140, 19.35, 507];
    const vel = solveBallisticThrow(origin, [140, 19.1, 517], 16);
    const flightS = 10 / Math.hypot(vel[0], vel[2]);
    alice.send({ t: 'snow_throw', s: 1, o: origin, v: vel });
    await bob.waitFor((m) => m.t === 'snow_throw');
    await flush();
    assert.equal(observer.msgs.some((m) => m.t === 'snow_throw'), false);

    // 2. Alice hits Bob: Bob & Alice get snow_hit, crowded-out observer receives NOTHING
    env.advance(Math.round(flightS * 1000));
    alice.send({ t: 'snow_hit', tid: bob.id, s: 1, p: evalSnowArc(origin, vel, flightS) });
    await bob.waitFor((m) => m.t === 'snow_hit');
    await flush();
    assert.equal(observer.msgs.some((m) => m.t === 'snow_hit'), false);

    // 3. Hidden, unready, and unknown checks for Alice probing Bob
    const bobConn = env.srv.hub.conns.get(bob.id);
    const aliceConn = env.srv.hub.conns.get(alice.id);

    bobConn.hidden = true;
    env.advance(1500);
    alice.drain(); bob.drain();
    alice.send({ t: 'snow_throw', s: 2, o: origin, v: vel });
    await flush();
    env.advance(Math.round(flightS * 1000));
    alice.drain();
    alice.send({ t: 'snow_hit', tid: bob.id, s: 2, p: evalSnowArc(origin, vel, flightS) });
    await flush();
    assert.equal(alice.msgs.some((m) => m.t === 'snow_hit'), false);
    assert.equal(bob.msgs.some((m) => m.t === 'snow_hit'), false);
    bobConn.hidden = false;

    bobConn.ready = false;
    env.advance(1500);
    alice.drain(); bob.drain();
    alice.send({ t: 'snow_throw', s: 20, o: origin, v: vel });
    await flush();
    env.advance(Math.round(flightS * 1000));
    alice.drain();
    alice.send({ t: 'snow_hit', tid: bob.id, s: 20, p: evalSnowArc(origin, vel, flightS) });
    await flush();
    assert.equal(alice.msgs.some((m) => m.t === 'snow_hit'), false);
    assert.equal(bob.msgs.some((m) => m.t === 'snow_hit'), false);
    bobConn.ready = true;

    aliceConn.known.delete(bob.id);
    env.advance(1500);
    alice.drain(); bob.drain();
    alice.send({ t: 'snow_throw', s: 21, o: origin, v: vel });
    await flush();
    bob.drain();
    env.advance(Math.round(flightS * 1000));
    alice.drain();
    alice.send({ t: 'snow_hit', tid: bob.id, s: 21, p: evalSnowArc(origin, vel, flightS) });
    await flush();
    assert.equal(alice.msgs.some((m) => m.t === 'snow_hit'), false);
    assert.equal(bob.msgs.some((m) => m.t === 'snow_hit'), false);
    aliceConn.known.add(bob.id);

    for (const b of crowd) env.srv.hub.removeAmbient(b);

    // 4. Closer hidden competitor occupies 48th NEAR_MAX slot
    const crowd46 = [];
    for (let i = 0; i < NEAR_MAX - 2; i++) {
      crowd46.push(env.srv.hub.addAmbient({
        look: LOOK, x: 140 + (i % 6) * 0.4, y: 18, z: 536 + Math.floor(i / 6) * 0.4,
      }));
    }
    await gatherBalls(alice, env, 3);
    env.advance(1500);
    alice.send({ t: 's', p: [140, 18, 507, 0, 0, 0x04], seq: 2 });
    bob.send({ t: 's', p: [140, 18, 517, 0, 0, 0x04], seq: 2 });
    observer.send({ t: 's', p: [140, 18, 537, 0, 0, 0x04], seq: 2 });
    await flush();
    alice.drain(); bob.drain(); observer.drain();
    alice.send({ t: 'snow_throw', s: 40, o: origin, v: vel });
    await bob.waitFor((m) => m.t === 'snow_throw' && m.s === 40);
    await observer.waitFor((m) => m.t === 'snow_throw' && m.s === 40);

    const hiddenBlocker = await joinAt(env.srv.url, 140, 18, 535, env.srv);
    env.srv.hub.conns.get(hiddenBlocker.id).hidden = true;
    env.advance(1500);
    alice.drain(); bob.drain(); observer.drain();
    alice.send({ t: 'snow_throw', s: 41, o: origin, v: vel });
    await bob.waitFor((m) => m.t === 'snow_throw' && m.s === 41);
    await flush();
    assert.equal(observer.msgs.some((m) => m.t === 'snow_throw' && m.s === 41), false);
    for (const b of crowd46) env.srv.hub.removeAmbient(b);

    // 5. Stale viewer receives no relay
    env.advance(SNOW_LIMITS.targetStaleMs + 500);
    alice.send({ t: 's', p: [140, 18, 507, 0, 0, 0x04], seq: 3 });
    bob.send({ t: 's', p: [140, 18, 517, 0, 0, 0x04], seq: 3 });
    await flush();
    alice.drain(); bob.drain(); observer.drain();
    alice.send({ t: 'snow_throw', s: 50, o: origin, v: vel });
    await bob.waitFor((m) => m.t === 'snow_throw' && m.s === 50);
    await flush();
    assert.equal(observer.msgs.some((m) => m.t === 'snow_throw' && m.s === 50), false);

    await Promise.all([alice.close(), bob.close(), observer.close(), hiddenBlocker.close()]);
  } finally {
    await env.close();
  }
});

test('simulated bots obey the exact same rules: zero instant return fire when empty; gather at pile then throw at human pace', async () => {
  const env = await startTestServer({
    botOptInShare: 1.0,
    botThrowBackP: 1.0,
    botThrowDelayRange: [500, 500],
    botScatterM: 0,
    botInitiateP: 0,
    botGatherMs: 1500,
  });
  try {
    const alice = await joinAt(env.srv.url, 140, 18, 507, env.srv);
    // Place bot right next to the south fort snowbank pile (147.6, 520.2)
    const pile = SNOW_PILES.find((p) => p.id === 'quad-fort-south');
    const bot = env.srv.hub.addAmbient({ look: LOOK, x: pile.x - 1.2, y: 18, z: pile.z - 1.0 });
    env.srv.hub.tickOnce();
    await flush();

    // 1. Bot starts with 0 snowballs; when Alice hits it, it MUST NOT fire instant return fire!
    await gatherBalls(alice, env, 4);
    alice.drain();
    const origin = [140, 19.35, 507];
    const vel = solveBallisticThrow(origin, [bot.pos.x, 19.1, bot.pos.z], 16);
    const dist = Math.hypot(bot.pos.x - origin[0], bot.pos.z - origin[2]);
    const flightS = dist / Math.hypot(vel[0], vel[2]);
    alice.send({ t: 'snow_throw', s: 1, o: origin, v: vel });
    await flush();
    env.advance(Math.round(flightS * 1000));
    alice.send({ t: 'snow_hit', tid: bot.id, s: 1, p: evalSnowArc(origin, vel, flightS) });
    await alice.waitFor((m) => m.t === 'snow_hit' && m.tid === bot.id);

    // Immediately after hit: bot begins GATHERING from the pile instead of firing out of nowhere!
    const gatherStart = await alice.waitFor((m) => m.t === 'snow_gather' && m.id === bot.id && m.op === 'start');
    assert.equal(gatherStart.pid, pile.id);
    env.advance(600);
    env.srv.hub.tickOnce();
    await flush();
    assert.equal(alice.msgs.some((m) => m.t === 'snow_throw' && m.id === bot.id), false, 'empty bot must NOT instant-return fire before finishing gather');

    // After 1.5s gather completes: pile stock drops, bot carry increments, then bot throws!
    const stockBefore = env.snow.getPile(pile.id).stock;
    env.advance(1000);
    env.srv.hub.tickOnce();
    await alice.waitFor((m) => m.t === 'snow_gather' && m.id === bot.id && m.op === 'done');
    assert.equal(env.snow.getPile(pile.id).stock, stockBefore - 1, 'bot gather must deplete the real pile');
    assert.ok(env.snow.getCarry(bot.id) >= 1, 'bot now holds gathered snowball');

    // Wait out any second gather + human aim delay -> bot throws and hits Alice when she stands still
    for (let step = 0; step < 6; step++) {
      env.advance(1600);
      for (const c of env.srv.hub.conns.values()) c.lastMsgAt = env.now();
      env.srv.hub.tickOnce();
      await flush();
      if (alice.msgs.some((m) => m.t === 'snow_throw' && m.id === bot.id)) break;
    }
    const botThrow = alice.msgs.find((m) => m.t === 'snow_throw' && m.id === bot.id);
    assert.ok(botThrow, 'bot throws after gathering snowballs from pile');

    const botHorizSpd = Math.hypot(botThrow.v[0], botThrow.v[2]);
    const botFlightMs = Math.round((Math.hypot(alice.msgs ? 140 - botThrow.o[0] : 0, 507 - botThrow.o[2]) / botHorizSpd) * 1000);
    env.advance(botFlightMs + 40);
    env.srv.hub.tickOnce();
    const botHit = await alice.waitFor((m) => m.t === 'snow_hit' && m.from === bot.id && m.tid === alice.id);
    assert.equal(botHit.from, bot.id);
    assert.equal(env.snow.stats.botHits, 1);

    await alice.close();
  } finally {
    await env.close();
  }
});

test('ambient indistinguishability & crowded observer parity: identical observer throw bytes for human vs bot', async () => {
  const env = await startTestServer({
    botOptInShare: 1.0,
    botThrowBackP: 1.0,
    botThrowDelayRange: [400, 400],
    botScatterM: 0,
    botInitiateP: 1.0,
    botInitiateIntervalRange: [500, 500],
  });
  try {
    const heading = 0.5;
    const observer = await joinAt(env.srv.url, 140, 18, 537, env.srv, { optIn: false });
    const humanThrower = await joinAt(env.srv.url, 140, 18, 535.5, env.srv, { optIn: true });
    const hiddenTarget = await joinAt(env.srv.url, 144.5, 18, 535.5, env.srv, { optIn: true });
    const bob = await joinAt(env.srv.url, 135.5, 18, 535.5, env.srv, { optIn: true });
    const alice = await joinAt(env.srv.url, 140, 18, 517, env.srv, { optIn: true });

    const botThrower = env.srv.hub.addAmbient({ look: LOOK, x: 140, y: 18, z: 535.5, heading });
    const crowd = [];
    for (let i = 0; i < NEAR_MAX - 4; i++) {
      crowd.push(env.srv.hub.addAmbient({
        look: LOOK,
        x: 139.2 + (i % 6) * 0.35,
        y: 18,
        z: 533.5 + Math.floor(i / 6) * 0.25,
        state: 0x06, // bike -> occupies NEAR_MAX slots without playing snowballs
      }));
    }
    env.srv.hub.conns.get(hiddenTarget.id).hidden = true;
    env.srv.hub.tickOnce();
    await flush();

    // Grant snowballs to humanThrower & botThrower via authoritative duel hook against bob
    assert.equal(env.snow.startDuel(botThrower.id, bob.id, { snowballs: 3 }), true);
    await gatherBalls(humanThrower, env, 3);

    const obsConn = env.srv.hub.conns.get(observer.id);
    obsConn.known.add(alice.id);
    obsConn.known.add(bob.id);
    obsConn.known.add(botThrower.id);
    obsConn.known.add(humanThrower.id);
    env.srv.hub.conns.get(bob.id).known.add(botThrower.id);

    env.advance(3000);
    for (const c of env.srv.hub.conns.values()) c.lastMsgAt = env.now();
    observer.drain();
    env.srv.hub.tickOnce();
    const obsBotThrow = await observer.waitFor((m) => m.t === 'snow_throw' && m.id === botThrower.id);
    assert.ok(obsBotThrow.v[0] < -3, 'bot aims at visible bob, never hidden or crowded-out targets');

    const oHuman = computeThrowOrigin({ x: 140, y: 18, z: 535.5 }, heading);
    humanThrower.send({ t: 'snow_throw', s: obsBotThrow.s, o: oHuman, v: obsBotThrow.v });
    const obsHumanThrow = await observer.waitFor((m) => m.t === 'snow_throw' && m.id === humanThrower.id);

    const botBytesNormalized = JSON.stringify({ ...obsBotThrow, id: 0 });
    const humanBytesNormalized = JSON.stringify({ ...obsHumanThrow, id: 0 });
    assert.equal(botBytesNormalized, humanBytesNormalized, 'observer receives identical throw bytes for bot vs human');
    assert.equal(observer.msgs.some((m) => m.t === 'snow_opt'), false);

    for (const b of crowd) env.srv.hub.removeAmbient(b);
    env.srv.hub.removeAmbient(botThrower);
    await Promise.all([observer.close(), humanThrower.close(), hiddenTarget.close(), bob.close(), alice.close()]);
  } finally {
    await env.close();
  }
});

test('message byte budget: single throw/hit and 40-player Quad throw + hit waves', async () => {
  const env = await startTestServer();
  try {
    const N = 40;
    const clients = [];
    for (let i = 0; i < N; i++) {
      const ang = (i / N) * Math.PI * 2;
      const x = 140 + Math.cos(ang) * 12;
      const z = 515 + Math.sin(ang) * 12;
      clients.push(await joinAt(env.srv.url, x, 18, z, env.srv));
    }
    env.srv.hub.tickOnce();
    await flush();

    // Give every pair 3 snowballs via authoritative duel grant so all 40 can throw simultaneously
    for (let i = 0; i < N; i += 2) {
      env.snow.startDuel(clients[i].id, clients[i + 1].id, { snowballs: 3 });
    }
    await flush();
    for (const c of clients) c.drain();

    const throwBefore = env.snow.stats.bytesRelayed;
    const throwsMeta = [];
    for (let i = 0; i < N; i++) {
      const pos = env.srv.hub.conns.get(clients[i].id).pos;
      const tgt = env.srv.hub.conns.get(clients[(i + 1) % N].id);
      const o = [pos.x, pos.y + 1.35, pos.z];
      const v = solveBallisticThrow(o, [tgt.pos.x, tgt.pos.y + 1.15, tgt.pos.z], 16);
      const d = Math.hypot(tgt.pos.x - pos.x, tgt.pos.z - pos.z);
      const fS = d / Math.hypot(v[0], v[2]);
      throwsMeta.push({ i, tid: tgt.id, o, v, fS });
      clients[i].send({ t: 'snow_throw', s: 1, o, v });
    }
    await new Promise((r) => setTimeout(r, 90));
    const throwWaveBytes = env.snow.stats.bytesRelayed - throwBefore;
    assert.equal(env.snow.stats.throwsAccepted, N);
    assert.equal(env.snow.stats.relaysSent, N * (N - 1));
    const avgThrowBytes = throwWaveBytes / (N * (N - 1));
    assert.ok(avgThrowBytes <= 96, `avg throw relay frame too large: ${avgThrowBytes} B`);

    const hitBefore = env.snow.stats.bytesRelayed;
    const hitRelaysBefore = env.snow.stats.relaysSent;
    env.advance(Math.round(throwsMeta[0].fS * 1000));
    for (const m of throwsMeta) {
      clients[m.i].send({ t: 'snow_hit', tid: m.tid, s: 1, p: evalSnowArc(m.o, m.v, m.fS) });
    }
    await new Promise((r) => setTimeout(r, 90));
    const hitWaveBytes = env.snow.stats.bytesRelayed - hitBefore;
    const hitRelays = env.snow.stats.relaysSent - hitRelaysBefore;
    assert.equal(env.snow.stats.hitsAccepted, N);
    assert.equal(hitRelays, N * N);
    const avgHitBytes = hitWaveBytes / hitRelays;
    assert.ok(avgHitBytes <= 92, `avg hit relay frame too large: ${avgHitBytes} B`);

    const combinedPerClientPerSec = ((throwWaveBytes + hitWaveBytes) / N) * SNOW_LIMITS.throwRate;
    assert.ok(combinedPerClientPerSec < 11_000, `combined 40-player payload rate too high: ${combinedPerClientPerSec} B/s`);

    await Promise.all(clients.map((c) => c.close()));
  } finally {
    await env.close();
  }
});

test('duel security & pile sync: no unilateral bot oracle, finite grant check, duel end stops bot, pile regrow reconciles on approach', async () => {
  const env = await startTestServer({
    botOptInShare: 1.0,
    botThrowBackP: 0,
    botInitiateP: 0,
  });
  try {
    const pile = SNOW_PILES[0];
    const alice = await joinAt(env.srv.url, pile.x + 1, 18, pile.z + 1, env.srv);
    const bot = env.srv.hub.addAmbient({ look: LOOK, x: pile.x + 4, y: 18, z: pile.z + 4 });
    env.srv.hub.tickOnce();
    await flush();
    alice.drain();

    // 1. Unilateral snow_duel against an ambient bot must NOT grant carry (identical to human -> zero bot oracle)
    alice.send({ t: 'snow_duel', opp: bot.id });
    await flush();
    assert.equal(env.snow.getCarry(alice.id), 0);
    assert.equal(alice.msgs.some((m) => m.t === 'snow_carry'), false);

    // 2. Non-finite snowballs grant in startDuel is rejected without corrupting carry counters
    assert.equal(env.snow.startDuel(alice.id, bot.id, { snowballs: NaN }), false);
    assert.equal(env.snow.startDuel(alice.id, bot.id, { snowballs: Infinity }), false);
    assert.equal(env.snow.startDuel(alice.id, bot.id, { snowballs: '3' }), false);
    assert.equal(env.snow.getCarry(alice.id), 0);
    assert.equal(env.snow.getCarry(bot.id), 0);

    // 3. Authoritative startDuel starts bot duel; client snow_duel op:'end' stops the server bot at once. The one
    //    reply is the duel's own end frame, the same whether the other side is a person or a simulated player.
    assert.equal(env.snow.startDuel(alice.id, bot.id, { snowballs: 3 }), true);
    await alice.waitFor((m) => m.t === 'snow_carry' && m.n === 3);
    await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start');
    await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'carry'); // (the opponent's first count follows the start)
    alice.drain();
    alice.send({ t: 'snow_duel', opp: bot.id, op: 'end' });
    await flush();
    assert.deepEqual(alice.msgs, [{ t: 'snow_duel', opp: bot.id, me: 0, them: 0, ev: 'end', result: 'quit', reason: 'quit' }], 'leaving a duel is answered by its end frame and nothing else');
    // Advance well past bot's initial throw delay -> bot must NOT throw after duel ended
    env.advance(5000);
    env.srv.hub.tickOnce();
    await flush();
    assert.equal(env.snow.stats.botThrows, 0, 'ended duel must stop bot targeting immediately');

    // 4. Pile regrow reconciliation on approach: deplete pile, leave >45m while it regrows, return -> receives fresh stock
    // Throw alice's 3 duel balls away first so she can gather
    for (let s = 1; s <= 3; s++) {
      env.advance(1200);
      alice.send({ t: 'snow_throw', s, o: [pile.x + 1, 19.35, pile.z + 1], v: [0, 5, 10] });
      await flush();
    }
    assert.equal(env.snow.getCarry(alice.id), 0);
    await gatherBalls(alice, env, 1, pile.id);
    assert.equal(env.snow.getPile(pile.id).stock, pile.maxStock - 1);

    // Move Alice far away (>100m from pile) so she misses the live regrowth broadcast
    alice.send({ t: 'tp', to: [pile.x + 120, pile.z + 120] });
    await flush();
    alice.send({ t: 's', p: [pile.x + 120, 18, pile.z + 120, 0, 0, 0x04], seq: 2 });
    await flush();
    env.srv.hub.tickOnce();
    alice.drain();

    // Advance past pile regrowth while Alice is far away
    env.advance(SNOW_LIMITS.pileRegrowMs + 500);
    env.srv.hub.tickOnce();
    await flush();
    assert.equal(env.snow.getPile(pile.id).stock, pile.maxStock);
    assert.equal(alice.msgs.some((m) => m.t === 'snow_pile' && m.pid === pile.id), false);

    // Return Alice near the pile -> next tick reconciles fresh pile stock automatically!
    alice.send({ t: 'tp', to: [pile.x + 2, pile.z + 2] });
    await flush();
    alice.send({ t: 's', p: [pile.x + 2, 18, pile.z + 2, 0, 0, 0x04], seq: 3 });
    await flush();
    env.srv.hub.tickOnce();
    const synced = await alice.waitFor((m) => m.t === 'snow_pile' && m.pid === pile.id && m.stock === pile.maxStock);
    assert.equal(synced.stock, pile.maxStock);

    env.srv.hub.removeAmbient(bot);
    await alice.close();
  } finally {
    await env.close();
  }
});

test('winning duel hit suppresses retaliation, non-duel op:end cannot cancel bot retaliation, and gather/pile sync survives backpressure', async () => {
  const env = await startTestServer({
    botOptInShare: 1.0,
    botThrowBackP: 1.0,
    botThrowDelayRange: [200, 200],
    botThrowCooldownMs: 200,
    botInitiateP: 0,
  });
  try {
    const pile = SNOW_PILES[0];
    const alice = await joinAt(env.srv.url, pile.x + 1, 18, pile.z + 1, env.srv);
    const bot = env.srv.hub.addAmbient({ look: LOOK, x: pile.x + 1, y: 18, z: pile.z + 11 });
    env.srv.hub.tickOnce();
    await flush();

    // 1. Winning hit (firstTo: 1) ends duel and must NOT trigger onBotGotHit retaliation even with botThrowBackP=1.0
    assert.equal(env.snow.startDuel(alice.id, bot.id, { snowballs: 2, firstTo: 1, countdownMs: 0 }), true);
    await alice.waitFor((m) => m.t === 'snow_carry' && m.n === 2 && m.gather === undefined);
    alice.drain();

    const origin = [pile.x + 1, 19.35, pile.z + 1];
    const vel = solveBallisticThrow(origin, [pile.x + 1, 19.1, pile.z + 11], 16);
    const flightS = 10 / Math.hypot(vel[0], vel[2]);
    alice.send({ t: 'snow_throw', s: 1, o: origin, v: vel });
    await flush();
    env.advance(Math.round(flightS * 1000));
    alice.send({ t: 'snow_hit', tid: bot.id, s: 1, p: evalSnowArc(origin, vel, flightS) });
    await alice.waitFor((m) => m.t === 'snow_hit' && m.tid === bot.id);

    env.advance(5000);
    env.srv.hub.tickOnce();
    await flush();
    assert.equal(env.snow.stats.botThrows, 0, 'terminal winning duel hit must not restart bot retaliation');

    // 2. Outside any duel, snow_duel op:'end' must NOT cancel a bot's ordinary retaliation
    env.advance(1500);
    alice.send({ t: 'snow_throw', s: 2, o: origin, v: vel });
    await flush();
    env.advance(Math.round(flightS * 1000));
    alice.send({ t: 'snow_hit', tid: bot.id, s: 2, p: evalSnowArc(origin, vel, flightS) });
    await alice.waitFor((m) => m.t === 'snow_hit' && m.tid === bot.id && m.s === 2);

    // Try cancelling with op:'end' when NO duel is active
    alice.drain();
    alice.send({ t: 'snow_duel', opp: bot.id, op: 'end' });
    await flush();
    assert.equal(alice.msgs.length, 0);

    // Bot still has its 2 duel snowballs -> ordinary retaliation proceeds!
    env.advance(1500);
    env.srv.hub.tickOnce();
    await flush();
    assert.ok(env.snow.stats.botThrows >= 1, 'op:end with no active duel must not suppress ordinary bot retaliation');

    // 3. Successful gather sends snow_pile BEFORE identifiable snow_carry { gather: true, pid, stock }
    const aliceConn = env.srv.hub.conns.get(alice.id);
    env.advance(1500);
    alice.drain();
    alice.send({ t: 'snow_gather', op: 'start', pid: pile.id });
    await flush();
    env.advance(SNOW_LIMITS.gatherDurationMs);
    alice.send({ t: 'snow_gather', op: 'done', pid: pile.id });
    const carryMsg = await alice.waitFor((m) => m.t === 'snow_carry' && m.gather === true);
    assert.equal(carryMsg.pid, pile.id);
    assert.equal(carryMsg.stock, pile.maxStock - 1);
    const pileIdx = alice.msgs.findIndex((m) => m.t === 'snow_pile' && m.pid === pile.id && m.stock === pile.maxStock - 1);
    const carryIdx = alice.msgs.findIndex((m) => m === carryMsg);
    assert.ok(pileIdx >= 0 && pileIdx < carryIdx, 'snow_pile must precede snow_carry confirmation');

    // 4. Backpressure skipping a pile regrowth broadcast retries on next tick after backpressure clears
    alice.drain();
    const origDesc = Object.getOwnPropertyDescriptor(aliceConn.ws, 'bufferedAmount');
    Object.defineProperty(aliceConn.ws, 'bufferedAmount', { configurable: true, get: () => 300 * 1024 });
    env.advance(SNOW_LIMITS.pileRegrowMs + 200);
    env.srv.hub.tickOnce();
    await flush();
    assert.equal(alice.msgs.some((m) => m.t === 'snow_pile' && m.pid === pile.id), false, 'backpressured socket skipped broadcast');

    // Clear backpressure -> next tick reconciles missed pile regrowth!
    if (origDesc) Object.defineProperty(aliceConn.ws, 'bufferedAmount', origDesc);
    else delete aliceConn.ws.bufferedAmount;
    env.srv.hub.tickOnce();
    const retryMsg = await alice.waitFor((m) => m.t === 'snow_pile' && m.pid === pile.id && m.stock === pile.maxStock);
    assert.equal(retryMsg.stock, pile.maxStock);

    // 5. Eligibility changing mid-scoop (e.g. mounting bike/broom before 'done') replies with gather:false and pid
    env.advance(1500);
    alice.drain();
    alice.send({ t: 'snow_gather', op: 'start', pid: pile.id });
    await flush();
    env.advance(SNOW_LIMITS.gatherDurationMs);
    const prevMode = aliceConn.mode;
    aliceConn.mode = 'bike';
    alice.send({ t: 'snow_gather', op: 'done', pid: pile.id });
    const rejMsg = await alice.waitFor((m) => m.t === 'snow_carry' && m.gather === false && m.pid === pile.id);
    assert.equal(rejMsg.n, env.snow.getCarry(alice.id));
    aliceConn.mode = prevMode;

    env.srv.hub.removeAmbient(bot);
    await alice.close();
  } finally {
    await env.close();
  }
});

test('all campus snow piles (including Great Basin & First Year route) are clear of buildings, water, vehicular roads, hunt finds, restored trees, soil circles, and planting wells', async () => {
  const fs = await import('node:fs');
  const { buildSpots } = await import('../hunt/spots.js');
  const { pointInRing, edgeDistance, areaDistance } = await import('../../src/year/chapter/geometry.js');
  const { renderableTrees } = await import('../../src/world/placement.js');

  const world = JSON.parse(fs.readFileSync('public/data/world.json', 'utf8'));
  const rawTrees = fs.readFileSync('public/data/trees.bin');
  const ab = rawTrees.buffer.slice(rawTrees.byteOffset, rawTrees.byteOffset + rawTrees.byteLength);
  const placedBuf = renderableTrees(world, ab);
  const dv = new DataView(placedBuf);
  const stride = world.meta.trees.stride;
  const trees = [];
  for (let o = 0; o < placedBuf.byteLength; o += stride) {
    const x = dv.getInt16(o, true) / 10;
    const z = dv.getInt16(o + 2, true) / 10;
    const r = dv.getUint8(o + 5) / 10;
    const rad = Math.max(2.2, Math.min(10.5, r * 1.18));
    trees.push({ x, z, soilR: 0.46 * rad });
  }
  const wells = world.treeWells || [];
  const huntSpots = buildSpots(world).spots || buildSpots(world);
  const water = world.areas.filter((a) => a.kind === 'water');
  const vehRoads = world.roads.filter((r) => !['footway', 'path', 'pedestrian', 'cycleway', 'steps'].includes(r.kind));

  const distToSeg = (px, pz, ax, az, bx, bz) => {
    const dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)));
    return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
  };

  assert.ok(SNOW_PILES.length >= 22, 'campus pile catalog includes Quad + First Year path piles');
  for (const p of SNOW_PILES) {
    let minBld = Infinity;
    for (const b of world.buildings) {
      assert.equal(pointInRing(b.fp, p.x, p.z), false, `pile ${p.id} inside building ${b.name || b.id}`);
      const d = edgeDistance(b.fp, p.x, p.z);
      if (d < minBld) minBld = d;
    }
    assert.ok(minBld >= 4.5, `pile ${p.id} too close to building (${minBld.toFixed(1)}m)`);

    let minWater = Infinity;
    for (const a of water) minWater = Math.min(minWater, areaDistance(a, p.x, p.z));
    assert.ok(minWater >= 14.0, `pile ${p.id} too close to water (${minWater.toFixed(1)}m)`);

    let minRoad = Infinity;
    for (const r of vehRoads) {
      const hw = (r.w || 6) * 0.5;
      for (let i = 0; i < r.pts.length - 1; i++) {
        minRoad = Math.min(minRoad, distToSeg(p.x, p.z, r.pts[i][0], r.pts[i][1], r.pts[i + 1][0], r.pts[i + 1][1]) - hw);
      }
    }
    assert.ok(minRoad >= 15.0, `pile ${p.id} too close to vehicular road (${minRoad.toFixed(1)}m)`);

    let minHunt = Infinity;
    for (const s of huntSpots) minHunt = Math.min(minHunt, Math.hypot(p.x - s.x, p.z - s.z));
    assert.ok(minHunt >= 10.0, `pile ${p.id} too close to hunt find (${minHunt.toFixed(1)}m)`);

    let worstTreeMargin = Infinity;
    for (const tr of trees) {
      const margin = Math.hypot(p.x - tr.x, p.z - tr.z) - (tr.soilR + p.radius);
      if (margin < worstTreeMargin) worstTreeMargin = margin;
    }
    assert.ok(worstTreeMargin >= 0.5, `pile ${p.id} overlaps restored tree trunk/soil circle (margin=${worstTreeMargin.toFixed(2)}m)`);

    let worstWellMargin = Infinity;
    for (const w of wells) {
      const margin = Math.hypot(p.x - w.x, p.z - w.z) - (w.radius + p.radius);
      if (margin < worstWellMargin) worstWellMargin = margin;
    }
    assert.ok(worstWellMargin >= 0.5, `pile ${p.id} overlaps planting well (margin=${worstWellMargin.toFixed(2)}m)`);
  }
});

// ---- Duels run by the server (fix job, part A): one fight both sides read ----

// throw from `from` at `to` and claim the hit after the flight time; resolves when the server relayed the hit
async function throwAndHit(env, from, to, seq, { expectHit = true } = {}) {
  const a = env.srv.hub.conns.get(from.id), b = env.srv.hub.entity(to.id);
  const origin = [a.pos.x, a.pos.y + THROW_ORIGIN_OFFSET.height, a.pos.z];
  const aim = [b.pos.x, b.pos.y + 1.1, b.pos.z];
  const vel = solveBallisticThrow(origin, aim, 16);
  const dist = Math.hypot(aim[0] - origin[0], aim[2] - origin[2]);
  const flightS = dist / Math.hypot(vel[0], vel[2]);
  from.drain();
  from.send({ t: 'snow_throw', s: seq, o: origin, v: vel });
  await flush();
  env.advance(Math.round(flightS * 1000));
  from.send({ t: 'snow_hit', tid: to.id, s: seq, p: evalSnowArc(origin, vel, flightS) });
  if (expectHit) await from.waitFor((m) => m.t === 'snow_hit' && m.tid === to.id);
  else await flush();
  env.advance(SNOW_LIMITS.cooldownMs + 50);
  for (const c of env.srv.hub.conns.values()) c.lastMsgAt = env.now();
}
const duelFrames = (c) => c.msgs.filter((m) => m.t === 'snow_duel');

test('a duel between two real players: both get the same start, the same score after each hit and the same end', async () => {
  const env = await startTestServer();
  try {
    const alice = await joinAt(env.srv.url, 140, 18, 507, env.srv);
    const bob = await joinAt(env.srv.url, 150, 18, 507, env.srv);
    alice.drain(); bob.drain();
    assert.equal(env.snow.canDuel(alice.id, bob.id), '');
    assert.equal(env.snow.startDuel(alice.id, bob.id, { snowballs: 3, firstTo: 2, seconds: 60 }), true);
    const sa = await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start');
    const sb = await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start');
    assert.deepEqual(sa, { t: 'snow_duel', opp: bob.id, me: 0, them: 0, ev: 'start', id: sa.id, firstTo: 2, ms: 60000, go: SNOW_LIMITS.duelCountdownMs, n: 3 });
    assert.deepEqual(sb, { t: 'snow_duel', opp: alice.id, me: 0, them: 0, ev: 'start', id: sa.id, firstTo: 2, ms: 60000, go: SNOW_LIMITS.duelCountdownMs, n: 3 });
    assert.ok(Number.isInteger(sa.id) && sa.id > 0);
    assert.equal(env.snow.getCarry(alice.id), 3); assert.equal(env.snow.getCarry(bob.id), 3);
    // a second duel for either side is refused while this one runs
    assert.equal(env.snow.canDuel(alice.id, bob.id), 'self');
    assert.equal(env.snow.startDuel(bob.id, alice.id), false);

    // a hit during the start count is a hit, but it does not score
    await throwAndHit(env, alice, bob, 1);
    assert.deepEqual(env.snow.activeDuel(alice.id).hitsA, 0);
    assert.equal(duelFrames(alice).filter((m) => m.ev === 'score').length, 0);

    env.advance(SNOW_LIMITS.duelCountdownMs);
    alice.drain(); bob.drain();
    await throwAndHit(env, alice, bob, 2);
    const scA = await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'score');
    const scB = await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'score');
    assert.equal(scA.me, 1); assert.equal(scA.them, 0); assert.equal(scB.me, 0); assert.equal(scB.them, 1);
    assert.ok(scA.left > 0 && scA.left <= 60000 && scA.left === scB.left, 'both read the same clock');

    bob.drain();
    await throwAndHit(env, alice, bob, 3);
    const endA = await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end');
    const endB = await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end');
    assert.deepEqual(endA, { t: 'snow_duel', opp: bob.id, me: 2, them: 0, ev: 'end', result: 'win', reason: 'score' });
    assert.deepEqual(endB, { t: 'snow_duel', opp: alice.id, me: 0, them: 2, ev: 'end', result: 'lose', reason: 'score' });
    assert.equal(env.snow.activeDuel(alice.id), null);
    assert.equal(env.snow.canDuel(alice.id, bob.id), '', 'after it they can duel again');
    await Promise.all([alice.close(), bob.close()]);
  } finally { await env.close(); }
});

test('a duel ends on time with the lead, or as a tie; leaving or disconnecting tells the other side', async () => {
  const env = await startTestServer();
  try {
    const alice = await joinAt(env.srv.url, 140, 18, 507, env.srv);
    const bob = await joinAt(env.srv.url, 150, 18, 507, env.srv);
    // 1. time with a lead
    assert.equal(env.snow.startDuel(alice.id, bob.id, { seconds: 20, countdownMs: 0 }), true);
    await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start');
    await throwAndHit(env, bob, alice, 1);
    alice.drain(); bob.drain();
    env.advance(21000); env.srv.hub.tickOnce();
    assert.deepEqual(await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end'), { t: 'snow_duel', opp: alice.id, me: 1, them: 0, ev: 'end', result: 'win', reason: 'time' });
    assert.deepEqual(await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end'), { t: 'snow_duel', opp: bob.id, me: 0, them: 1, ev: 'end', result: 'lose', reason: 'time' });
    // 2. time without a lead: a tie for both
    for (const c of env.srv.hub.conns.values()) c.lastMsgAt = env.now();
    alice.drain(); bob.drain();
    assert.equal(env.snow.startDuel(alice.id, bob.id, { seconds: 20 }), true);
    env.advance(20000 + SNOW_LIMITS.duelCountdownMs + 100); env.srv.hub.tickOnce();
    assert.equal((await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end')).result, 'tie');
    assert.equal((await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end')).result, 'tie');
    // 3. one side leaves the duel: it reads 'quit', the other 'left'
    for (const c of env.srv.hub.conns.values()) c.lastMsgAt = env.now();
    alice.drain(); bob.drain();
    assert.equal(env.snow.startDuel(alice.id, bob.id), true);
    await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start');
    alice.send({ t: 'snow_duel', opp: bob.id, op: 'end' });
    assert.deepEqual(await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end'), { t: 'snow_duel', opp: bob.id, me: 0, them: 0, ev: 'end', result: 'quit', reason: 'quit' });
    assert.deepEqual(await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end'), { t: 'snow_duel', opp: alice.id, me: 0, them: 0, ev: 'end', result: 'left', reason: 'quit' });
    // 4. switching snowball fights off in a duel is leaving it
    bob.drain();
    assert.equal(env.snow.startDuel(alice.id, bob.id), true);
    alice.send({ t: 'snow_opt', on: false, seq: 5 });
    assert.equal((await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end')).result, 'left');
    assert.equal(env.snow.canDuel(bob.id, alice.id), 'other', 'someone with snowball fights off cannot be duelled');
    assert.equal(env.snow.canDuel(alice.id, bob.id), 'self');
    alice.send({ t: 'snow_opt', on: true, seq: 6 });
    await alice.waitFor((m) => m.t === 'snow_opt' && m.on === true && m.seq === 6);
    // 5. a disconnect ends it for the one who stays
    bob.drain();
    assert.equal(env.snow.startDuel(alice.id, bob.id), true);
    await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start');
    await alice.close();
    await flush(); env.srv.hub.tickOnce();
    assert.deepEqual(await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end'), { t: 'snow_duel', opp: alice.id, me: 0, them: 0, ev: 'end', result: 'left', reason: 'left' });
    assert.equal(env.snow.activeDuel(bob.id), null);
    await bob.close();
  } finally { await env.close(); }
});

test('nobody duels from a bike, a horse or a broom; a duel with a simulated player frames the same as one with a person', async () => {
  const env = await startTestServer({ botOptInShare: 0, botThrowBackP: 0, botInitiateP: 0 });
  try {
    const alice = await joinAt(env.srv.url, 140, 18, 507, env.srv);
    const bot = env.srv.hub.addAmbient({ look: LOOK, x: 150, y: 18, z: 507 });
    env.srv.hub.tickOnce(); await flush();
    assert.equal(env.snow.isOptedIn(bot.id), false, 'this simulated player keeps out of the campus fight');
    // riding: mode bits 2 (bike) in the state byte
    const conn = env.srv.hub.conns.get(alice.id);
    const st0 = conn.entry.state;
    conn.entry.state = (st0 & ~0x03) | 0x02;
    assert.equal(env.snow.canDuel(alice.id, bot.id), 'self');
    assert.equal(env.snow.canDuel(bot.id, alice.id), 'other');
    assert.equal(env.snow.startDuel(alice.id, bot.id), false);
    conn.entry.state = st0;
    // a simulated player that accepted plays that duel whatever its own setting, and only for its length
    alice.drain();
    assert.equal(env.snow.canDuel(alice.id, bot.id), '');
    assert.equal(env.snow.startDuel(alice.id, bot.id, { countdownMs: 0, firstTo: 1 }), true);
    const start = await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start');
    assert.deepEqual(Object.keys(start).sort(), ['ev', 'firstTo', 'go', 'id', 'me', 'ms', 'n', 'opp', 't', 'them']);
    assert.equal(env.snow.isOptedIn(bot.id), true);
    assert.equal(env.snow.getCarry(bot.id), 3);
    await throwAndHit(env, alice, bot, 1);
    const end = await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end');
    assert.deepEqual(end, { t: 'snow_duel', opp: bot.id, me: 1, them: 0, ev: 'end', result: 'win', reason: 'score' });
    assert.equal(env.snow.isOptedIn(bot.id), false, 'after the duel it keeps out again');
    assert.equal(env.snow.getCarry(bot.id), 0);
    // a simulated duelist that leaves the campus ends the duel as "left"
    alice.drain();
    for (const c of env.srv.hub.conns.values()) c.lastMsgAt = env.now();
    assert.equal(env.snow.startDuel(alice.id, bot.id), true);
    env.srv.hub.removeAmbient(bot);
    env.srv.hub.tickOnce();
    assert.equal((await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end')).result, 'left');
    await alice.close();
  } finally { await env.close(); }
});

test('a simulated duelist throws at its opponent at a human pace after the start count, and stops when the duel ends', async () => {
  const env = await startTestServer({ botOptInShare: 1, botThrowBackP: 0, botInitiateP: 0, botDuelThrowRange: [2000, 2000], rand: () => 0.5 });
  // (rand 0.5 puts every throw exactly on its aim point; the duelist's real hit rate is the next test)
  try {
    const alice = await joinAt(env.srv.url, 140, 18, 507, env.srv);
    const bot = env.srv.hub.addAmbient({ look: LOOK, x: 150, y: 18, z: 507 });
    env.srv.hub.tickOnce(); await flush();
    assert.equal(env.snow.startDuel(alice.id, bot.id, { seconds: 30 }), true);
    await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start');
    const step = (ms) => { env.advance(ms); for (const c of env.srv.hub.conns.values()) c.lastMsgAt = env.now(); env.srv.hub.tickOnce(); };
    // nothing during the start count
    step(SNOW_LIMITS.duelCountdownMs - 200);
    assert.equal(env.snow.stats.botThrows, 0, 'no throw before go');
    // then one throw every 2 s (botDuelThrowRange) while it has snowballs: 3 start snowballs
    for (let i = 0; i < 40; i++) step(250);
    await flush();
    assert.equal(env.snow.stats.botThrows, 3, 'it threw its three start snowballs');
    assert.equal(env.snow.getCarry(bot.id), 0);
    assert.ok(alice.msgs.filter((m) => m.t === 'snow_throw' && m.id === bot.id).length === 3, 'the opponent sees each throw');
    // alice stood still: the balls landed, and the server scored them
    assert.ok(env.snow.activeDuel(alice.id) === null || env.snow.activeDuel(alice.id).hitsB >= 1, 'standing still gets you hit');
    const before = env.snow.stats.botThrows;
    env.snow.endDuel(alice.id, bot.id);
    for (let i = 0; i < 20; i++) step(500);
    assert.equal(env.snow.stats.botThrows, before, 'no throw after the duel');
    await alice.close();
  } finally { await env.close(); }
});

test('a duel with a campus character: the server gives the start snowballs once per 20 s and never takes any away', async () => {
  const env = await startTestServer();
  try {
    const alice = await joinAt(env.srv.url, 140, 18, 507, env.srv);
    alice.drain();
    alice.send({ t: 'snow_duel', op: 'solo' });
    assert.deepEqual(await alice.waitFor((m) => m.t === 'snow_carry'), { t: 'snow_carry', n: 3, duel: true });
    assert.equal(env.snow.getCarry(alice.id), 3);
    // the throws of that duel are real throws: the count goes down on the server too
    const conn = env.srv.hub.conns.get(alice.id);
    alice.drain();
    alice.send({ t: 'snow_throw', s: 1, o: [conn.pos.x, conn.pos.y + THROW_ORIGIN_OFFSET.height, conn.pos.z], v: [0, 6, 14] });
    assert.deepEqual(await alice.waitFor((m) => m.t === 'snow_carry'), { t: 'snow_carry', n: 2 });
    // asked again at once: refused, the count is untouched
    alice.drain();
    alice.send({ t: 'snow_duel', op: 'solo' });
    assert.deepEqual(await alice.waitFor((m) => m.t === 'snow_carry'), { t: 'snow_carry', n: 2, duel: false });
    // after the cooldown: topped up to 3, never above what is carried
    env.advance(SNOW_LIMITS.soloDuelCooldownMs + 10);
    conn.lastMsgAt = env.now();
    await gatherBalls(alice, env, 3);
    assert.equal(env.snow.getCarry(alice.id), 5);
    alice.drain();
    alice.send({ t: 'snow_duel', op: 'solo' });
    assert.deepEqual(await alice.waitFor((m) => m.t === 'snow_carry'), { t: 'snow_carry', n: 5, duel: true });
    // not while snowball fights are off, and a malformed solo frame is dropped
    alice.send({ t: 'snow_duel', op: 'solo', opp: 5 });
    alice.send({ t: 'snow_duel', op: 'end' });
    await flush();
    await alice.close();
  } finally { await env.close(); }
});

test('simulated players do not open on someone who has not joined in; a thrown ball joins them in for a while', async () => {
  const env = await startTestServer({ botOptInShare: 1, botThrowBackP: 0, botInitiateP: 1, botInitiateIntervalRange: [1000, 1000], botThrowDelayRange: [200, 200], botThrowCooldownMs: 300, botRestRange: [500, 500] });
  try {
    const pile = SNOW_PILES.find((p) => p.id === 'quad-spawn-edge');
    const alice = await joinAt(env.srv.url, pile.x + 9, 18, pile.z, env.srv);
    const bots = [];
    for (let i = 0; i < 4; i++) bots.push(env.srv.hub.addAmbient({ look: LOOK, x: pile.x + 1 + i * 0.4, y: 18, z: pile.z + 1 }));
    env.srv.hub.tickOnce(); await flush();
    const step = (ms) => { env.advance(ms); for (const c of env.srv.hub.conns.values()) c.lastMsgAt = env.now(); env.srv.hub.tickOnce(); };
    // two minutes of the bots gathering and throwing next to an opted-in player who does nothing
    for (let i = 0; i < 480; i++) step(250);
    await flush();
    assert.ok(env.snow.stats.botGathers > 0, 'the simulated players did gather');
    assert.equal(env.snow.isEngaged(alice.id), false);
    assert.equal(alice.msgs.filter((m) => m.t === 'snow_hit' && m.tid === alice.id).length, 0, 'nobody hit the bystander');
    assert.equal(env.snow.stats.botHits === 0 || alice.msgs.every((m) => m.t !== 'snow_hit' || m.tid !== alice.id), true);
    // she gathers one and throws it: now she is in
    await gatherBalls(alice, env, 1);
    const conn = env.srv.hub.conns.get(alice.id);
    alice.send({ t: 'snow_throw', s: 1, o: [conn.pos.x, conn.pos.y + THROW_ORIGIN_OFFSET.height, conn.pos.z], v: [0, 6, 14] });
    await flush();
    assert.equal(env.snow.isEngaged(alice.id), true);
    alice.drain();
    for (let i = 0; i < 480 && !alice.msgs.some((m) => m.t === 'snow_throw'); i++) { step(250); if (i % 40 === 0) await flush(); }
    await flush();
    assert.ok(alice.msgs.some((m) => m.t === 'snow_throw' && bots.some((b) => b.id === m.id)), 'now a simulated player throws her way');
    // and after the window she is left alone again
    env.advance(SNOW_LIMITS.engageWindowMs + 1000);
    assert.equal(env.snow.isEngaged(alice.id), false);
    await alice.close();
  } finally { await env.close(); }
});

test('a simulated duelist lands about two throws in three on someone standing still: its aim wanders', async () => {
  // the aim's scatter against the server's own hit radius, over many seeded throws (no sockets needed)
  let seed = 12345;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const scatter = 1.75; // botDuelScatterM
  let hits = 0;
  const N = 4000;
  for (let i = 0; i < N; i++) {
    const dx = (rnd() - 0.5) * 2 * scatter, dz = (rnd() - 0.5) * 2 * scatter;
    if (Math.hypot(dx, dz) <= SNOW_LIMITS.hitRadiusH) hits++;
  }
  const rate = hits / N;
  assert.ok(rate > 0.58 && rate < 0.72, `hit rate on a standing opponent ${rate.toFixed(2)}`);
  // and the server really uses that scatter in a duel: with the default options a standing player is missed sometimes
  const env = await startTestServer({ botOptInShare: 1, botThrowBackP: 0, botInitiateP: 0, botDuelThrowRange: [1000, 1000], rand: rnd });
  try {
    const alice = await joinAt(env.srv.url, 140, 18, 507, env.srv);
    const bot = env.srv.hub.addAmbient({ look: LOOK, x: 152, y: 18, z: 507 });
    env.srv.hub.tickOnce(); await flush();
    let thrown = 0, landed = 0;
    for (let round = 0; round < 6; round++) {
      assert.equal(env.snow.startDuel(alice.id, bot.id, { seconds: 30, firstTo: 10, snowballs: 5, countdownMs: 0 }), true);
      for (let i = 0; i < 60; i++) { env.advance(250); for (const c of env.srv.hub.conns.values()) c.lastMsgAt = env.now(); env.srv.hub.tickOnce(); }
      await flush();
      const d = env.snow.activeDuel(alice.id);
      landed += d ? d.hitsB : 0;
      env.snow.endDuel(alice.id, bot.id);
      env.advance(1000);
    }
    thrown = env.snow.stats.botThrows;
    assert.ok(thrown >= 20, 'threw ' + thrown);
    assert.ok(landed > thrown * 0.35 && landed < thrown * 0.92, `${landed} of ${thrown} landed on a standing opponent`);
    await alice.close();
  } finally { await env.close(); }
});

test('time is time: a hit that arrives after the duel\'s clock ran out decides nothing, on the deadline or after it', async () => {
  for (const late of [0, 40]) { // exactly at the deadline, and between the deadline and the next tick
    const env = await startTestServer();
    try {
      const alice = await joinAt(env.srv.url, 140, 18, 507, env.srv);
      const bob = await joinAt(env.srv.url, 150, 18, 507, env.srv);
      assert.equal(env.snow.startDuel(alice.id, bob.id, { seconds: 20, firstTo: 1, countdownMs: 0 }), true);
      await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start');
      const d = env.snow.activeDuel(alice.id);
      // alice throws just before time is up; her hit claim reaches the server at the deadline (+late ms), before any tick
      const a = env.srv.hub.conns.get(alice.id), b = env.srv.hub.conns.get(bob.id);
      const origin = [a.pos.x, a.pos.y + THROW_ORIGIN_OFFSET.height, a.pos.z];
      const vel = solveBallisticThrow(origin, [b.pos.x, b.pos.y + 1.1, b.pos.z], 16);
      const flightS = 10 / Math.hypot(vel[0], vel[2]);
      env.advance(d.endsAt - env.now() - Math.round(flightS * 1000));
      for (const c of env.srv.hub.conns.values()) c.lastMsgAt = env.now();
      alice.drain(); bob.drain();
      alice.send({ t: 'snow_throw', s: 1, o: origin, v: vel });
      await flush();
      env.advance(d.endsAt - env.now() + late);
      alice.send({ t: 'snow_hit', tid: bob.id, s: 1, p: evalSnowArc(origin, vel, flightS) });
      const endA = await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end');
      const endB = await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end');
      assert.deepEqual([endA.result, endA.reason, endA.me, endA.them], ['tie', 'time', 0, 0], 'late by ' + late + ' ms');
      assert.deepEqual([endB.result, endB.reason, endB.me, endB.them], ['tie', 'time', 0, 0]);
      assert.equal(alice.msgs.some((m) => m.t === 'snow_duel' && m.ev === 'score'), false);
      // the snowball still landed: the hit itself is relayed as any hit is
      assert.ok(alice.msgs.some((m) => m.t === 'snow_hit' && m.tid === bob.id));
      await Promise.all([alice.close(), bob.close()]);
    } finally { await env.close(); }
  }
});

test('a simulated player the simulation cannot hand over does not duel: nothing is granted, nothing is announced', async () => {
  const env = await startTestServer({ botOptInShare: 1, botThrowBackP: 0, botInitiateP: 0 });
  try {
    const alice = await joinAt(env.srv.url, 140, 18, 507, env.srv);
    const bot = env.srv.hub.addAmbient({ look: LOOK, x: 150, y: 18, z: 507 });
    env.srv.hub.tickOnce(); await flush();
    // a simulation that knows this bot is on a hunt errand (or logging off)
    let busy = true, engaged = 0, released = 0;
    env.srv.hub.sim = { canEngage: () => !busy, engage: () => { if (busy) return false; engaged++; return true; }, disengage: () => { released++; return true; } };
    alice.drain();
    assert.equal(env.snow.canDuel(alice.id, bot.id), 'other');
    assert.equal(env.snow.startDuel(alice.id, bot.id), false);
    // canEngage said yes but engage itself refuses (a race): still nothing changes
    env.srv.hub.sim.canEngage = () => true;
    assert.equal(env.snow.canDuel(alice.id, bot.id), '');
    assert.equal(env.snow.startDuel(alice.id, bot.id), false);
    await flush();
    assert.equal(env.snow.getCarry(alice.id), 0); assert.equal(env.snow.getCarry(bot.id), 0);
    assert.equal(env.snow.activeDuel(alice.id), null);
    assert.equal(alice.msgs.some((m) => m.t === 'snow_duel' || m.t === 'snow_carry'), false);
    // free again: the duel starts, the bot is handed over once and released once at the end
    busy = false;
    assert.equal(env.snow.startDuel(alice.id, bot.id), true);
    assert.equal(engaged, 1);
    env.snow.endDuel(alice.id, bot.id);
    assert.equal(released, 1);
    env.srv.hub.sim = null;
    await alice.close();
  } finally { await env.close(); }
});

// ---- review round 2 ----
test('someone in a duel with a campus character is busy: no second duel starts on top of it, in either order', async () => {
  const env = await startTestServer();
  try {
    const alice = await joinAt(env.srv.url, 140, 18, 507, env.srv);
    const bob = await joinAt(env.srv.url, 150, 18, 507, env.srv);
    // alice starts a duel with a campus character: the server gave her its start snowballs
    alice.send({ t: 'snow_duel', op: 'solo' });
    await alice.waitFor((m) => m.t === 'snow_carry' && m.duel === true);
    assert.equal(env.snow.canDuel(bob.id, alice.id), 'other', 'she cannot be duelled while that fight is on');
    assert.equal(env.snow.canDuel(alice.id, bob.id), 'self');
    alice.drain(); bob.drain();
    assert.equal(env.snow.startDuel(bob.id, alice.id), false, 'an invite accepted now starts nothing');
    await flush();
    assert.equal(alice.msgs.some((m) => m.t === 'snow_duel'), false);
    assert.equal(bob.msgs.some((m) => m.t === 'snow_duel' || m.t === 'snow_carry'), false);
    // she tells the server that fight is over: free again
    alice.send({ t: 'snow_duel', op: 'end' });
    await flush();
    assert.equal(env.snow.canDuel(bob.id, alice.id), '');
    // and without that message it ends by itself after its length
    env.advance(SNOW_LIMITS.soloDuelCooldownMs + 10);
    for (const c of env.srv.hub.conns.values()) c.lastMsgAt = env.now();
    alice.drain();
    alice.send({ t: 'snow_duel', op: 'solo' });
    await alice.waitFor((m) => m.t === 'snow_carry' && m.duel === true);
    assert.equal(env.snow.canDuel(bob.id, alice.id), 'other');
    env.advance(SNOW_LIMITS.soloDuelMs + 10);
    assert.equal(env.snow.canDuel(bob.id, alice.id), '');
    await Promise.all([alice.close(), bob.close()]);
  } finally { await env.close(); }
});

test('a duel joins nobody in to the free fight: left without a throw, simulated players still leave that player alone', async () => {
  const env = await startTestServer({ botOptInShare: 1, botThrowBackP: 0, botInitiateP: 1, botInitiateIntervalRange: [1000, 1000], botThrowDelayRange: [200, 200], botThrowCooldownMs: 300, botRestRange: [500, 500] });
  try {
    const pile = SNOW_PILES.find((p) => p.id === 'quad-spawn-edge');
    const alice = await joinAt(env.srv.url, pile.x + 9, 18, pile.z, env.srv);
    const bob = await joinAt(env.srv.url, pile.x + 60, 18, pile.z, env.srv); // far from the simulated players
    for (let i = 0; i < 4; i++) env.srv.hub.addAmbient({ look: LOOK, x: pile.x + 1 + i * 0.4, y: 18, z: pile.z + 1 });
    env.srv.hub.tickOnce(); await flush();
    assert.equal(env.snow.startDuel(alice.id, bob.id), true);
    assert.equal(env.snow.isEngaged(alice.id), false, 'accepting a duel is not joining the free fight');
    // she leaves during the start count without having thrown
    alice.send({ t: 'snow_duel', opp: bob.id, op: 'end' });
    await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end');
    assert.equal(env.snow.isEngaged(alice.id), false);
    alice.drain();
    // the simulated players next to her gather and throw for two minutes: never at her
    for (let i = 0; i < 480; i++) { env.advance(250); for (const c of env.srv.hub.conns.values()) c.lastMsgAt = env.now(); env.srv.hub.tickOnce(); }
    await flush();
    assert.ok(env.snow.stats.botGathers > 0);
    assert.equal(alice.msgs.filter((m) => m.t === 'snow_hit' && m.tid === alice.id).length, 0, 'nobody hit her');
    // while a duel runs, the duelists are not fair game for others either, thrown or not
    assert.equal(env.snow.startDuel(alice.id, bob.id, { countdownMs: 0 }), true);
    const conn = env.srv.hub.conns.get(alice.id);
    alice.send({ t: 'snow_throw', s: 1, o: [conn.pos.x, conn.pos.y + THROW_ORIGIN_OFFSET.height, conn.pos.z], v: [0, 6, 14] });
    await flush();
    assert.equal(env.snow.isEngaged(alice.id), true, 'her own throw joins her in for afterwards');
    alice.drain();
    for (let i = 0; i < 120; i++) { env.advance(250); for (const c of env.srv.hub.conns.values()) c.lastMsgAt = env.now(); env.srv.hub.tickOnce(); }
    await flush();
    assert.equal(alice.msgs.filter((m) => m.t === 'snow_hit' && m.tid === alice.id).length, 0, 'not during her duel');
    await Promise.all([alice.close(), bob.close()]);
  } finally { await env.close(); }
});

// ---- going live: the final review's finding 1 ----
test('a duel started from an invite names that invite in both start frames; one started without names none', async () => {
  const env = await startTestServer();
  try {
    const alice = await joinAt(env.srv.url, 140, 18, 507, env.srv);
    const bob = await joinAt(env.srv.url, 150, 18, 507, env.srv);
    alice.drain(); bob.drain();
    assert.equal(env.snow.startDuel(alice.id, bob.id, { countdownMs: 0, inv: '1zgc' }), true);
    const sa = await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start');
    const sb = await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start');
    assert.equal(sa.inv, '1zgc'); assert.equal(sb.inv, '1zgc');
    assert.equal(sa.opp, bob.id); assert.equal(sb.opp, alice.id);
    env.snow.endDuel(alice.id, bob.id);
    await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end');
    alice.drain(); bob.drain();
    // no invite, or something that is not a short string: the frame has no `inv` key at all
    for (const inv of [undefined, null, '', 42, 'x'.repeat(33), { a: 1 }]) {
      assert.equal(env.snow.startDuel(alice.id, bob.id, { countdownMs: 0, inv }), true);
      const s2 = await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start');
      assert.equal('inv' in s2, false, 'inv ' + JSON.stringify(inv));
      env.snow.endDuel(alice.id, bob.id);
      await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end');
      alice.drain(); bob.drain();
    }
    await Promise.all([alice.close(), bob.close()]);
  } finally { await env.close(); }
});

// ---- going live, last round: a Leave names the duel it means ----
test('every duel has a number in its start frames, and a Leave that names an earlier duel does not end the rematch', async () => {
  const env = await startTestServer();
  try {
    const alice = await joinAt(env.srv.url, 140, 18, 507, env.srv);
    const bob = await joinAt(env.srv.url, 150, 18, 507, env.srv);
    alice.drain(); bob.drain();
    assert.equal(env.snow.startDuel(alice.id, bob.id, { countdownMs: 0, inv: 'i1' }), true);
    const s1a = await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start');
    const s1b = await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start');
    assert.ok(Number.isInteger(s1a.id) && s1a.id > 0);
    assert.equal(s1b.id, s1a.id, 'both sides read the same number');
    // the first duel ends (bob leaves; the clock, a score: any way), and a rematch begins
    bob.send({ t: 'snow_duel', opp: alice.id, op: 'end', id: s1b.id });
    const e1 = await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end');
    assert.equal(e1.result, 'left', 'a Leave with the right number ends its duel');
    alice.drain(); bob.drain();
    assert.equal(env.snow.startDuel(alice.id, bob.id, { countdownMs: 0, inv: 'i2' }), true);
    const s2a = await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start');
    await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start');
    assert.notEqual(s2a.id, s1a.id, 'the rematch has its own number');
    alice.drain(); bob.drain();
    // alice's Leave of the FIRST duel arrives only now (it waited in a full socket): the rematch goes on
    alice.send({ t: 'snow_duel', opp: bob.id, op: 'end', id: s1a.id });
    await flush(); env.srv.hub.tickOnce(); await flush();
    assert.equal(alice.msgs.some((m) => m.t === 'snow_duel' && m.ev === 'end'), false, 'the late Leave ended nothing');
    assert.equal(bob.msgs.some((m) => m.t === 'snow_duel' && m.ev === 'end'), false);
    assert.equal(env.snow.canDuel(alice.id, bob.id), 'self', 'the rematch is still on: she is busy');
    // a Leave that names the rematch ends it
    alice.send({ t: 'snow_duel', opp: bob.id, op: 'end', id: s2a.id });
    const e2 = await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end');
    assert.equal(e2.result, 'left');
    alice.drain(); bob.drain();
    // a Leave without a number (an older client) still ends the duel that is on with that opponent
    assert.equal(env.snow.startDuel(alice.id, bob.id, { countdownMs: 0 }), true);
    await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start');
    alice.send({ t: 'snow_duel', opp: bob.id, op: 'end' });
    const e3 = await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end');
    assert.equal(e3.result, 'left');
    await Promise.all([alice.close(), bob.close()]);
  } finally { await env.close(); }
});

test('snow_duel: a duel number is accepted with an end only, and only a positive integer', async () => {
  const { validSnowDuel } = await import('./protocol.js');
  assert.deepEqual(validSnowDuel({ t: 'snow_duel', opp: 7, op: 'end', id: 41 }), { opp: 7, op: 'end', id: 41 });
  assert.deepEqual(validSnowDuel({ t: 'snow_duel', opp: 7, op: 'end' }), { opp: 7, op: 'end' });
  assert.deepEqual(validSnowDuel({ t: 'snow_duel', op: 'end' }), { opp: null, op: 'end' });
  assert.deepEqual(validSnowDuel({ t: 'snow_duel', op: 'solo' }), { opp: null, op: 'solo' });
  for (const bad of [
    { t: 'snow_duel', opp: 7, op: 'end', id: 0 }, { t: 'snow_duel', opp: 7, op: 'end', id: -1 }, { t: 'snow_duel', opp: 7, op: 'end', id: 1.5 },
    { t: 'snow_duel', opp: 7, op: 'end', id: '41' }, { t: 'snow_duel', opp: 7, op: 'end', id: null }, { t: 'snow_duel', opp: 7, op: 'end', id: 2 ** 31 },
    { t: 'snow_duel', opp: 7, op: 'start', id: 41 }, { t: 'snow_duel', opp: 7, id: 41 }, { t: 'snow_duel', op: 'solo', id: 41 }, { t: 'snow_duel', op: 'end', id: 41 },
  ]) assert.equal(validSnowDuel(bad), null, JSON.stringify(bad));
});

// ---- going live: the review of 032aaf47 ----
test('a tab from before the release: its own 60 s clock running out is the clock, not that player leaving', async () => {
  const env = await startTestServer();
  try {
    const alice = await joinAt(env.srv.url, 140, 18, 507, env.srv);
    const bob = await joinAt(env.srv.url, 150, 18, 507, env.srv);
    alice.drain(); bob.drain();
    // the server's duel: 3 s of start count, then 60 s
    assert.equal(env.snow.startDuel(alice.id, bob.id, { seconds: 60 }), true);
    await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start');
    alice.drain(); bob.drain();
    // alice's old client counts 60 s from the accept and then sends an end without a number
    env.advance(60000); for (const c of env.srv.hub.conns.values()) c.lastMsgAt = env.now();
    alice.send({ t: 'snow_duel', opp: bob.id, op: 'end' });
    const eb = await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end');
    const ea = await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end');
    assert.deepEqual([eb.result, eb.reason], ['tie', 'time'], 'bob does not read that she left');
    assert.deepEqual([ea.result, ea.reason], ['tie', 'time']);
    alice.drain(); bob.drain();
    // earlier than that it is a leave, as before
    assert.equal(env.snow.startDuel(alice.id, bob.id, { seconds: 60 }), true);
    await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start');
    alice.drain(); bob.drain();
    env.advance(30000); for (const c of env.srv.hub.conns.values()) c.lastMsgAt = env.now();
    alice.send({ t: 'snow_duel', opp: bob.id, op: 'end' });
    const e2 = await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end');
    assert.deepEqual([e2.result, e2.reason], ['left', 'quit']);
    alice.drain(); bob.drain();
    // and a numbered leave (a current client) is a leave at any moment, also in the last seconds
    assert.equal(env.snow.startDuel(alice.id, bob.id, { seconds: 60 }), true);
    const s3 = await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start');
    alice.drain(); bob.drain();
    env.advance(61000); for (const c of env.srv.hub.conns.values()) c.lastMsgAt = env.now();
    alice.send({ t: 'snow_duel', opp: bob.id, op: 'end', id: s3.id });
    const e3 = await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end');
    assert.deepEqual([e3.result, e3.reason], ['left', 'quit']);
    await Promise.all([alice.close(), bob.close()]);
  } finally { await env.close(); }
});
