// A duel tells each side how many snowballs the other one holds (issue #157): a `carry` frame after the start and
// each time the opponent packs or throws one. Only the two duelists get it; outside a duel nobody is told anything.
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { PROTOCOL_VERSION } from '../../shared/protocol.js';
import { attachSnow } from './index.js';
import { SNOW_LIMITS, SNOW_PILES, THROW_ORIGIN_OFFSET, solveBallisticThrow, evalSnowArc } from './protocol.js';

const LOOK = { skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x003366, bottom: 0x2b394a, shoes: 0xebe8e0, hat: 'none' };
const PILE = SNOW_PILES.find((p) => p.id === 'quad-spawn-edge'); // (136.0, 511.2)
const flush = () => new Promise((r) => setTimeout(r, 35));

// the harness of server/snow/snow.test.js, as small as this file needs it
async function startTestServer() {
  let clock = 1_000_000; // January: the snow season
  const cfg = loadConfig({ PORT: '0', QUIET: '1', ALLOWED_ORIGINS: 'http://127.0.0.1:4173' });
  const srv = await createPresenceServer(cfg, { chatModule: false, huntModule: false, ambientModule: false, simModule: false, now: () => clock });
  clearInterval(srv.hub._tickTimer);
  const snow = attachSnow(srv.hub, { SNOW_ENABLED: '1' }, { now: () => clock });
  const fresh = () => { for (const c of srv.hub.conns.values()) c.lastMsgAt = clock; };
  return { srv, snow, now: () => clock, advance(ms) { clock += ms; fresh(); }, async close() { snow.close(); await srv.stop(); } };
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
      // `from`: only messages from that index of `msgs` on count (msgs.length before a send: only what answers it)
      waitFor(pred, ms = 1500, from = 0) {
        const have = msgs.slice(from).find(pred);
        if (have) return Promise.resolve(have);
        return new Promise((res, rej) => { const timer = setTimeout(() => rej(new Error('timeout waiting for a message; got ' + JSON.stringify(msgs.slice(-6)))), ms); waiters.push({ pred, resolve: res, timer }); });
      },
      drain() { msgs.length = 0; },
      async close() { if (ws.readyState === WebSocket.OPEN) ws.close(); await new Promise((r) => setTimeout(r, 20)); },
    }));
  });
}
async function join(env, x, z) {
  const c = await connect(env.srv.url);
  c.send({ t: 'hello', v: PROTOCOL_VERSION, look: LOOK, level: 1 });
  c.id = (await c.waitFor((m) => m.t === 'welcome')).id;
  c.send({ t: 's', p: [x, 18, z, 0, 0, 0x04], seq: 1 });
  await new Promise((r) => setTimeout(r, 25));
  c.send({ t: 'snow_opt', on: true, seq: 1 });
  await c.waitFor((m) => m.t === 'snow_opt' && m.id === c.id && m.on === true);
  env.srv.hub.tickOnce();
  return c;
}
const carryFrames = (c) => c.msgs.filter((m) => m.t === 'snow_duel' && m.ev === 'carry');
async function throwOne(env, from, seq, at = null) {
  const a = env.srv.hub.conns.get(from.id);
  const origin = [a.pos.x, a.pos.y + THROW_ORIGIN_OFFSET.height, a.pos.z];
  const aim = at ? [at.pos.x, at.pos.y + 1.1, at.pos.z] : [a.pos.x + 12, a.pos.y, a.pos.z];
  const vel = solveBallisticThrow(origin, aim, 16);
  const n0 = from.msgs.length, had = env.snow.getCarry(from.id);
  from.send({ t: 'snow_throw', s: seq, o: origin, v: vel });
  await from.waitFor((m) => m.t === 'snow_carry' && m.n === had - 1, 1500, n0); // the server took the throw
  if (at) {
    const flightS = Math.hypot(aim[0] - origin[0], aim[2] - origin[2]) / Math.hypot(vel[0], vel[2]);
    env.advance(Math.round(flightS * 1000));
    from.send({ t: 'snow_hit', tid: at.id, s: seq, p: evalSnowArc(origin, vel, flightS) });
    await from.waitFor((m) => m.t === 'snow_hit' && m.tid === at.id && m.s === seq);
  }
  env.advance(SNOW_LIMITS.cooldownMs + 50);
}
async function scoopOne(env, c) {
  const conn = env.srv.hub.conns.get(c.id);
  const was = { x: conn.pos.x, z: conn.pos.z };
  conn.pos.x = PILE.x; conn.pos.z = PILE.z;
  const before = env.snow.getCarry(c.id);
  c.send({ t: 'snow_gather', op: 'start', pid: PILE.id });
  await flush();
  env.advance(SNOW_LIMITS.gatherDurationMs);
  c.send({ t: 'snow_gather', op: 'done', pid: PILE.id });
  await c.waitFor((m) => m.t === 'snow_carry' && m.gather === true && m.n === before + 1);
  conn.pos.x = was.x; conn.pos.z = was.z;
  env.advance(1200);
}

test('in a duel each side is told what the other holds: after the start, after each throw and each scoop', async () => {
  const env = await startTestServer();
  try {
    const alice = await join(env, 140, 507), bob = await join(env, 150, 507);
    alice.drain(); bob.drain();
    assert.equal(env.snow.startDuel(alice.id, bob.id, { snowballs: 3, firstTo: 3, seconds: 60, countdownMs: 0 }), true);
    // the first count comes right after the start frame, for both
    const a0 = await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'carry');
    const b0 = await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'carry');
    assert.deepEqual(a0, { t: 'snow_duel', opp: bob.id, me: 0, them: 0, ev: 'carry', n: 3 });
    assert.deepEqual(b0, { t: 'snow_duel', opp: alice.id, me: 0, them: 0, ev: 'carry', n: 3 });
    const order = alice.msgs.filter((m) => m.t === 'snow_duel').map((m) => m.ev);
    assert.deepEqual(order, ['start', 'carry'], 'the count follows the start');

    // alice throws twice (one of them a hit): bob reads 2, then 1; alice is told nothing about herself this way
    await throwOne(env, alice, 1);
    await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'carry' && m.n === 2);
    await throwOne(env, alice, 2, env.srv.hub.conns.get(bob.id));
    const afterHit = await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'carry' && m.n === 1);
    assert.deepEqual(afterHit, { t: 'snow_duel', opp: alice.id, me: 0, them: 0, ev: 'carry', n: 1 }, 'the count frame carries the score as it stood when the ball left the hand');
    assert.deepEqual(carryFrames(bob).map((m) => m.n), [3, 2, 1]);
    assert.deepEqual(carryFrames(alice).map((m) => m.n), [3], 'her own throws are not her opponent\'s count');

    // bob packs one: alice reads 4
    await scoopOne(env, bob);
    const up = await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'carry' && m.n === 4);
    assert.equal(up.opp, bob.id);
    assert.equal(env.snow.getCarry(bob.id), 4);
    assert.deepEqual(carryFrames(alice).map((m) => m.n), [3, 4]);

    // a throw the server refuses (thrown again inside the cooldown) changes nothing and tells nothing
    const n0 = carryFrames(bob).length;
    const a = env.srv.hub.conns.get(alice.id);
    const origin = [a.pos.x, a.pos.y + THROW_ORIGIN_OFFSET.height, a.pos.z];
    alice.send({ t: 'snow_throw', s: 3, o: origin, v: solveBallisticThrow(origin, [a.pos.x + 12, a.pos.y, a.pos.z], 16) });
    await flush();
    alice.send({ t: 'snow_throw', s: 4, o: origin, v: solveBallisticThrow(origin, [a.pos.x + 12, a.pos.y, a.pos.z], 16) });
    await flush();
    assert.equal(env.snow.getCarry(alice.id), 0, 'the first of the two was her last snowball');
    assert.deepEqual(carryFrames(bob).slice(n0).map((m) => m.n), [0], 'one accepted throw, one frame');
    await Promise.all([alice.close(), bob.close()]);
  } finally { await env.close(); }
});

test('nobody outside the duel is told, and after the duel nobody is', async () => {
  const env = await startTestServer();
  try {
    const alice = await join(env, 140, 507), bob = await join(env, 150, 507), carol = await join(env, 145, 510);
    assert.equal(env.snow.startDuel(alice.id, bob.id, { snowballs: 3, seconds: 20, countdownMs: 0 }), true);
    await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'carry');
    await throwOne(env, alice, 1);
    await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'carry' && m.n === 2);
    await flush();
    assert.deepEqual(carol.msgs.filter((m) => m.t === 'snow_duel'), [], 'a bystander gets no duel frame at all');
    assert.ok(carol.msgs.some((m) => m.t === 'snow_throw' && m.id === alice.id), 'though she sees the throw itself');
    // carol packs and throws next to them: no duelist is told a count of hers
    await scoopOne(env, carol);
    await throwOne(env, carol, 1);
    await flush();
    assert.deepEqual(carryFrames(alice).map((m) => m.opp), [bob.id]);
    assert.deepEqual(carryFrames(bob).map((m) => m.opp), [alice.id, alice.id]);
    // the duel ends on time; a throw after it is no longer reported to the former opponent
    env.advance(21000); env.srv.hub.tickOnce();
    await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end');
    const n0 = carryFrames(bob).length;
    await throwOne(env, alice, 2);
    await flush();
    assert.equal(carryFrames(bob).length, n0);
    await Promise.all([alice.close(), bob.close(), carol.close()]);
  } finally { await env.close(); }
});

test('a duel that is over in all but name tells nothing more: time is up and the ending tick has not run, or the other side is hidden now', async () => {
  const env = await startTestServer();
  try {
    const alice = await join(env, 140, 507), bob = await join(env, 150, 507), carol = await join(env, 145, 510);
    assert.equal(env.snow.startDuel(alice.id, bob.id, { snowballs: 3, seconds: 20, countdownMs: 0 }), true);
    await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'carry');
    // time is up; no tick has run yet. Alice throws in that moment: the server takes the throw, bob is told no count
    env.advance(20_050);
    await throwOne(env, alice, 1);
    await flush();
    assert.equal(env.snow.getCarry(alice.id), 2, 'the throw itself counted');
    assert.deepEqual(carryFrames(bob).map((m) => m.n), [3], 'no count after time is up');
    env.srv.hub.tickOnce();
    await bob.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end');
    assert.deepEqual(bob.msgs.filter((m) => m.t === 'snow_duel').map((m) => m.ev), ['start', 'carry', 'end']);

    // a new duel; carol becomes hidden between two ticks; alice throws before the tick that ends the duel
    assert.equal(env.snow.startDuel(alice.id, carol.id, { snowballs: 3, seconds: 20, countdownMs: 0 }), true);
    await carol.waitFor((m) => m.t === 'snow_duel' && m.ev === 'carry' && m.n === 3);
    env.srv.hub.conns.get(carol.id).hidden = true;
    await throwOne(env, alice, 2);
    await flush();
    assert.deepEqual(carryFrames(carol).map((m) => m.n), [3], 'a hidden duelist is told no count');
    await Promise.all([alice.close(), bob.close(), carol.close()]);
  } finally { await env.close(); }
});

test('a simulated opponent is counted the same way: its throws lower what the player is told', async () => {
  const env = await startTestServer();
  try {
    const pile = SNOW_PILES[0];
    const alice = await join(env, pile.x + 1, pile.z + 1);
    const bot = env.srv.hub.addAmbient({ look: LOOK, x: pile.x + 9, y: 18, z: pile.z + 1 });
    env.srv.hub.tickOnce();
    await flush();
    alice.drain();
    assert.equal(env.snow.startDuel(alice.id, bot.id, { snowballs: 3, countdownMs: 0 }), true);
    const first = await alice.waitFor((m) => m.t === 'snow_duel' && m.ev === 'carry');
    assert.deepEqual(first, { t: 'snow_duel', opp: bot.id, me: 0, them: 0, ev: 'carry', n: 3 }, 'the same frame as against a person');
    // the simulated duelist throws at its own pace: tick the server through ten seconds
    for (let i = 0; i < 100 && env.snow.stats.botThrows < 1; i++) { env.advance(100); env.srv.hub.tickOnce(); await new Promise((r) => setTimeout(r, 2)); }
    assert.ok(env.snow.stats.botThrows >= 1, 'it threw');
    await flush();
    const counts = carryFrames(alice).map((m) => m.n);
    assert.equal(counts[1], 2, 'its first throw is told: ' + JSON.stringify(counts));
    assert.equal(counts.at(-1), env.snow.getCarry(bot.id), 'the last count told is what it holds');
    // the player's own throw tells the simulated side nothing and breaks nothing (it has no connection)
    await throwOne(env, alice, 1);
    assert.equal(env.snow.getCarry(alice.id), 2);
    await alice.close();
  } finally { await env.close(); }
});
