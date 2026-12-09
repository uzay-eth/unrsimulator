// MMO shell server tests: off by default, invite round trips, sender identity, target checks, block secrecy,
// rate limits, one open invite, answer ownership, expiry, disconnect, bot answers, bounded lists, frame limits.
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { PROTOCOL_VERSION, NEAR_RADIUS } from '../../shared/protocol.js';
import { attachMmo, isMmoEnabled } from './index.js';

const LOOK = {
  skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short',
  top: 0x003366, bottom: 0x2b394a, shoes: 0xebe8e0, hat: 'none',
};

async function startTestServer(mmoOpts = {}) {
  let clock = 1_000_000;
  const cfg = loadConfig({ PORT: '0', QUIET: '1', ALLOWED_ORIGINS: 'http://127.0.0.1:4173' });
  const srv = await createPresenceServer(cfg, {
    chatModule: false, huntModule: false, ambientModule: false, simModule: false,
    now: () => clock,
  });
  clearInterval(srv.hub._tickTimer);
  hubsByUrl.set(srv.url, srv.hub);
  const mmo = mmoOpts === false ? null : attachMmo(srv.hub, { MMO_ENABLED: '1' }, { now: () => clock, botSilentP: 0, realInvites: true, ...mmoOpts });
  return {
    srv, mmo, hub: srv.hub,
    advance(ms) { clock += ms; },
    // one hub tick at the fake time; advance first so invite timers fire
    tick(ms = 0) { clock += ms; srv.hub.tickOnce(); },
    async close() { mmo?.close(); await srv.stop(); },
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
    let closedCode = null;
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const m = JSON.parse(data.toString('utf8'));
      msgs.push(m);
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].pred(m)) { const w = waiters.splice(i, 1)[0]; clearTimeout(w.timer); w.resolve(m); }
      }
    });
    ws.on('close', (code) => { closedCode = code; });
    ws.on('error', reject);
    ws.on('open', () => {
      const client = {
      ws, msgs, id: null, url, sentBytes: 0,
      get closedCode() { return closedCode; },
      send(obj) { client.sendRaw(JSON.stringify(obj)); },
      sendRaw(s) { client.sentBytes += Buffer.byteLength(s); ws.send(s); },
      waitFor(pred, timeoutMs = WAIT_MS) {
        const existing = msgs.find(pred);
        if (existing) return Promise.resolve(existing);
        return new Promise((res, rej) => {
          const timer = setTimeout(() => rej(new Error('timeout waiting for message')), timeoutMs);
          waiters.push({ pred, resolve: res, timer });
        });
      },
      drain() { msgs.length = 0; },
      async close() { if (ws.readyState === WebSocket.OPEN) ws.close(); await new Promise((r) => setTimeout(r, 20)); },
      };
      liveClients.add(client);
      ws.on('close', () => liveClients.delete(client));
      resolve(client);
    });
  });
}

// flush(): wait until the server has taken in every frame the test's clients sent (each connection's bytesIn, which
// the hub counts as it handles a frame, reaches the bytes its client sent), then 40 ms for the server's answers to
// arrive. Tests send a frame, flush, then move the fake clock or read what came back; a fixed 40 ms alone was a race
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
  await new Promise((r) => setTimeout(r, 40));
}
const mmoMsgs = (c) => c.msgs.filter((m) => typeof m.t === 'string' && m.t.startsWith('mmo_') && m.t !== 'mmo_cfg');

// An MMO client: like src/mmo it sends its (here empty) block list on join; `list: false` joins without it.
async function join(env, x, z, { list = [] } = {}) {
  const c = await connectClient(env.srv.url);
  c.send({ t: 'hello', v: PROTOCOL_VERSION, look: LOOK, level: 3 });
  const w = await c.waitFor((m) => m.t === 'welcome');
  c.id = w.id;
  c.send({ t: 's', p: [x, 18, z, 0, 0, 0x04], seq: 1 });
  await flush();
  c.conn = env.hub.conns.get(c.id);
  if (list) {
    c.send({ t: 'mmo_hello', blocks: list, sync: 0 });
    await c.waitFor((m) => m.t === 'mmo_blocks' && m.sync === 0);
    c.msgs.splice(0, c.msgs.length, ...c.msgs.filter((m) => m.t !== 'mmo_blocks'));
  }
  return c;
}

// Make `viewer` know every listed entity (what a snapshot join frame would do) so the "known" rule is explicit.
function see(viewer, ...others) { for (const o of others) viewer.conn.known.add(o.id); }

test('MMO_ENABLED defaults to off and attachMmo returns null', async () => {
  assert.equal(isMmoEnabled({}), false);
  assert.equal(isMmoEnabled({ MMO_ENABLED: '0' }), false);
  assert.equal(isMmoEnabled({ MMO_ENABLED: 'yes' }), true);
  assert.equal(isMmoEnabled({ MMO_ENABLED: '1' }), true);
  const env = await startTestServer(false);
  try {
    assert.equal(attachMmo(env.hub, {}), null);
    assert.equal(attachMmo(env.hub, { MMO_ENABLED: '0' }), null);
    const a = await join(env, 100, 100, { list: false }); // no module: nothing answers a block list
    a.drain();
    a.send({ t: 'mmo_invite', kind: 'duel', to: 5 });
    const err = await a.waitFor((m) => m.t === 'err');
    assert.equal(err.m, 'unknown'); // identical to main: the module is not loaded
    await a.close();
  } finally { await env.close(); }
  const forced = await startTestServer(false);
  try {
    const m = attachMmo(forced.hub, {}, { force: true });
    assert.ok(m);
    m.close();
  } finally { await forced.close(); }
});

test('join announces mmo_cfg; invite is delivered to a real target; accept round trip tells both sides', async () => {
  const env = await startTestServer();
  try {
    const a = await join(env, 100, 100);
    const b = await join(env, 110, 100);
    see(a, b); see(b, a);
    await a.waitFor((m) => m.t === 'mmo_cfg' && m.on === true);
    a.drain(); b.drain();
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    const inv = await b.waitFor((m) => m.t === 'mmo_invite');
    assert.equal(inv.kind, 'duel');
    assert.deepEqual(inv.from, { id: a.id, name: a.conn.name, level: 3 });
    const sent = await a.waitFor((m) => m.t === 'mmo_sent');
    assert.equal(sent.inv, inv.inv);
    assert.equal(sent.to, b.id);
    a.drain(); b.drain();
    const duels = [];
    env.hub.snow = { startDuel: (x, y, o) => { duels.push([x, y, o.snowballs]); return true; } }; // lane S's server hook
    b.send({ t: 'mmo_answer', inv: inv.inv, ok: true });
    const ra = await a.waitFor((m) => m.t === 'mmo_result');
    const rb = await b.waitFor((m) => m.t === 'mmo_result');
    assert.deepEqual(ra, { t: 'mmo_result', inv: inv.inv, to: b.id, state: 'accepted' });
    assert.deepEqual(rb, { t: 'mmo_result', inv: inv.inv, to: a.id, state: 'accepted' });
    assert.deepEqual(duels, [[a.id, b.id, 3]]);
    delete env.hub.snow;
    assert.equal(env.mmo.openInvites(), 0);
    // the invite is closed: a second answer does nothing
    a.drain(); b.drain();
    b.send({ t: 'mmo_answer', inv: inv.inv, ok: false });
    await flush();
    assert.equal(mmoMsgs(a).length + mmoMsgs(b).length, 0);
    await Promise.all([a.close(), b.close()]);
  } finally { await env.close(); }
});

test('declined and cancelled invites end on both sides', async () => {
  const env = await startTestServer();
  try {
    const a = await join(env, 100, 100);
    const b = await join(env, 110, 100);
    see(a, b); see(b, a);
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    const inv = await b.waitFor((m) => m.t === 'mmo_invite');
    b.send({ t: 'mmo_answer', inv: inv.inv, ok: false });
    assert.equal((await a.waitFor((m) => m.t === 'mmo_result')).state, 'declined');
    await b.waitFor((m) => m.t === 'mmo_result');
    a.drain(); b.drain();
    env.advance(31_000); // past the per-target cooldown
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    const inv2 = await b.waitFor((m) => m.t === 'mmo_invite');
    a.send({ t: 'mmo_cancel', inv: inv2.inv });
    const ca = await a.waitFor((m) => m.t === 'mmo_result');
    const cb = await b.waitFor((m) => m.t === 'mmo_result');
    assert.equal(ca.state, 'cancelled');
    assert.equal(cb.state, 'cancelled');
    assert.equal(cb.inv, inv2.inv);
    // the target cannot cancel the inviter's invite
    env.advance(31_000);
    a.drain(); b.drain();
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    const inv3 = await b.waitFor((m) => m.t === 'mmo_invite');
    b.send({ t: 'mmo_cancel', inv: inv3.inv });
    await flush();
    assert.equal(a.msgs.some((m) => m.t === 'mmo_result'), false);
    assert.equal(env.mmo.openInvites(), 1);
    await Promise.all([a.close(), b.close()]);
  } finally { await env.close(); }
});

test('the sender is always the socket: a forged from field is ignored', async () => {
  const env = await startTestServer();
  try {
    const a = await join(env, 100, 100);
    const b = await join(env, 110, 100);
    const c = await join(env, 105, 100);
    see(a, b, c); see(b, a, c); see(c, a, b);
    b.drain();
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id, from: c.id, sender: c.id });
    const inv = await b.waitFor((m) => m.t === 'mmo_invite');
    assert.equal(inv.from.id, a.id);
    assert.equal(inv.from.name, a.conn.name);
    await Promise.all([a.close(), b.close(), c.close()]);
  } finally { await env.close(); }
});

test('unknown, far, self, unready, not-yet-known, fractional and malformed targets all answer unavailable', async () => {
  const env = await startTestServer();
  try {
    const a = await join(env, 100, 100);
    const near = await join(env, 120, 100);
    const far = await join(env, 100 + NEAR_RADIUS + 50, 100);
    see(a, far); // known, but beyond NEAR_RADIUS
    // `near` is within range but a has not been told about it yet (not known)
    a.drain();
    for (const to of [99999, a.id, far.id, near.id]) {
      env.advance(16_000); // refill the invite bucket; every attempt must answer
      a.send({ t: 'mmo_invite', kind: 'duel', to });
      const r = await a.waitFor((m) => m.t === 'mmo_result' && m.to === to);
      assert.deepEqual(r, { t: 'mmo_result', inv: null, to, state: 'unavailable' }, `to ${to}`);
    }
    assert.equal(near.msgs.some((m) => m.t === 'mmo_invite'), false);
    // a bad kind or a target that is not an integer id answers unavailable too (and counts as an attempt);
    // a bad answer or an unknown mmo_ type answers nothing; none of them can crash the server
    for (const bad of [{ kind: 'trade', to: near.id }, { kind: 'duel', to: 'x' }, { kind: 'duel', to: 1.5 }, {}]) {
      env.advance(16_000);
      a.drain();
      a.send({ t: 'mmo_invite', ...bad });
      const r = await a.waitFor((m) => m.t === 'mmo_result');
      assert.deepEqual(r, { t: 'mmo_result', inv: null, to: Number.isInteger(bad.to) ? bad.to : null, state: 'unavailable' }, JSON.stringify(bad));
    }
    assert.equal(near.msgs.some((m) => m.t === 'mmo_invite'), false);
    a.drain();
    a.send({ t: 'mmo_answer', inv: 5, ok: 'yes' });
    a.send({ t: 'mmo_nonsense' });
    a.sendRaw('{"t":"mmo_invite","kind":"duel","to":');
    await flush();
    assert.equal(mmoMsgs(a).length, 0);
    assert.ok(env.mmo.stats.malformed >= 6);
    assert.equal(a.closedCode, null);
    await Promise.all([a.close(), near.close(), far.close()]);
  } finally { await env.close(); }
});

test('target that blocked the sender by name answers unavailable and receives nothing', async () => {
  const env = await startTestServer();
  try {
    const a = await join(env, 100, 100);
    const b = await join(env, 110, 100);
    const ghost = await join(env, 112, 100); // an absent-style control: unknown to the sender
    see(a, b, ghost); see(b, a);
    b.send({ t: 'mmo_block', key: a.conn.name });
    await flush();
    a.drain(); b.drain();
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    const blocked = await a.waitFor((m) => m.t === 'mmo_result');
    env.advance(31_000);
    a.drain();
    a.send({ t: 'mmo_invite', kind: 'duel', to: 99999 });
    const absent = await a.waitFor((m) => m.t === 'mmo_result');
    // same shape, same state, nothing that tells the two apart except the echoed target id
    assert.deepEqual({ ...blocked, to: 0 }, { ...absent, to: 0 });
    assert.equal(blocked.state, 'unavailable');
    assert.equal(blocked.inv, null);
    await flush();
    assert.equal(b.msgs.some((m) => m.t === 'mmo_invite'), false);
    assert.equal(env.mmo.openInvites(), 0);
    // unblock: the next invite (past the cooldown, none was set by the refused one) is delivered
    b.send({ t: 'mmo_unblock', key: a.conn.name });
    await flush();
    env.advance(31_000);
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    await b.waitFor((m) => m.t === 'mmo_invite');
    await Promise.all([a.close(), b.close(), ghost.close()]);
  } finally { await env.close(); }
});

test('target that blocked the sender by pid (account pid) answers unavailable', async () => {
  const env = await startTestServer();
  try {
    const a = await join(env, 100, 100);
    const b = await join(env, 110, 100);
    see(a, b); see(b, a);
    a.conn.account = { pid: 'pid-of-a-0001' }; // what the chat module sets for a signed-in player
    b.send({ t: 'mmo_hello', blocks: ['somebody-else', 'pid-of-a-0001'] });
    await flush();
    b.drain(); a.drain();
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    const r = await a.waitFor((m) => m.t === 'mmo_result');
    assert.equal(r.state, 'unavailable');
    assert.equal(b.msgs.some((m) => m.t === 'mmo_invite'), false);
    await Promise.all([a.close(), b.close()]);
  } finally { await env.close(); }
});

test('sender who blocked the target gets blocked (by name and by pid)', async () => {
  const env = await startTestServer();
  try {
    const a = await join(env, 100, 100);
    const b = await join(env, 110, 100);
    see(a, b); see(b, a);
    b.conn.account = { pid: 'pid-of-b-0002' };
    a.send({ t: 'mmo_block', key: b.conn.name });
    await flush();
    a.drain(); b.drain();
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    assert.deepEqual(await a.waitFor((m) => m.t === 'mmo_result'), { t: 'mmo_result', inv: null, to: b.id, state: 'blocked' });
    a.send({ t: 'mmo_unblock', key: b.conn.name });
    a.send({ t: 'mmo_block', key: 'pid-of-b-0002' });
    await flush();
    a.drain();
    env.advance(10_000);
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    assert.equal((await a.waitFor((m) => m.t === 'mmo_result')).state, 'blocked');
    assert.equal(b.msgs.some((m) => m.t === 'mmo_invite'), false);
    await Promise.all([a.close(), b.close()]);
  } finally { await env.close(); }
});

test('rate limit: the 5th invite in a minute is limited, and the same target within 30 s is limited', async () => {
  const env = await startTestServer();
  try {
    const a = await join(env, 100, 100);
    const targets = [];
    for (let i = 0; i < 5; i++) targets.push(await join(env, 110 + i, 100));
    see(a, ...targets);
    a.drain();
    const answers = [];
    const gaps = [1_000, 15_000, 15_000, 14_000, 0]; // attempts at 0, 1, 16, 31 and 45 s
    for (let i = 0; i < 5; i++) {
      a.drain();
      a.send({ t: 'mmo_invite', kind: 'duel', to: targets[i].id });
      // the server's answer (sent, or a result), not a fixed 40 ms: the clock must not move before the server has
      // handled the frame, and on a loaded machine 40 ms was not enough (issue #44)
      const ans = await a.waitFor((m) => m.t === 'mmo_sent' || m.t === 'mmo_result');
      const sent = ans.t === 'mmo_sent' ? ans : null;
      answers.push(sent ? 'sent' : ans.state);
      if (sent) { a.send({ t: 'mmo_cancel', inv: sent.inv }); await a.waitFor((m) => m.t === 'mmo_result' && m.inv === sent.inv); } // free the "one open" slot
      env.advance(gaps[i]); // all five attempts land inside one minute
    }
    assert.deepEqual(answers, ['sent', 'sent', 'sent', 'sent', 'limited']);
    assert.ok(env.mmo.stats.limited >= 1);

    // same target within 30 s of an earlier invite -> limited even with tokens to spare
    const env2 = await startTestServer();
    try {
      const x = await join(env2, 100, 100);
      const y = await join(env2, 110, 100);
      see(x, y);
      x.send({ t: 'mmo_invite', kind: 'duel', to: y.id });
      const first = await x.waitFor((m) => m.t === 'mmo_sent');
      x.send({ t: 'mmo_cancel', inv: first.inv });
      await x.waitFor((m) => m.t === 'mmo_result' && m.inv === first.inv); // handled before the clock moves (not a fixed 40 ms)
      env2.advance(20_000); // bucket has refilled one token; cooldown still holds
      x.drain();
      x.send({ t: 'mmo_invite', kind: 'duel', to: y.id });
      assert.equal((await x.waitFor((m) => m.t === 'mmo_result')).state, 'limited');
      env2.advance(11_000);
      x.drain();
      x.send({ t: 'mmo_invite', kind: 'duel', to: y.id });
      await x.waitFor((m) => m.t === 'mmo_sent');
      await Promise.all([x.close(), y.close()]);
    } finally { await env2.close(); }
    await Promise.all([a.close(), ...targets.map((t) => t.close())]);
  } finally { await env.close(); }
});

test('one open invite at a time per sender', async () => {
  const env = await startTestServer();
  try {
    const a = await join(env, 100, 100);
    const b = await join(env, 110, 100);
    const c = await join(env, 115, 100);
    see(a, b, c);
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    await b.waitFor((m) => m.t === 'mmo_invite');
    a.drain();
    a.send({ t: 'mmo_invite', kind: 'duel', to: c.id });
    const r = await a.waitFor((m) => m.t === 'mmo_result');
    assert.deepEqual(r, { t: 'mmo_result', inv: null, to: c.id, state: 'limited' });
    assert.equal(c.msgs.some((m) => m.t === 'mmo_invite'), false);
    await Promise.all([a.close(), b.close(), c.close()]);
  } finally { await env.close(); }
});

test('only the invited connection can answer; a third client and the inviter are ignored', async () => {
  const env = await startTestServer();
  try {
    const a = await join(env, 100, 100);
    const b = await join(env, 110, 100);
    const c = await join(env, 115, 100);
    see(a, b, c);
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    const inv = await b.waitFor((m) => m.t === 'mmo_invite');
    a.drain(); b.drain(); c.drain();
    c.send({ t: 'mmo_answer', inv: inv.inv, ok: true });
    a.send({ t: 'mmo_answer', inv: inv.inv, ok: true }); // inviter answering their own invite
    await flush();
    assert.equal(mmoMsgs(a).length + mmoMsgs(b).length + mmoMsgs(c).length, 0);
    assert.equal(env.mmo.openInvites(), 1);
    b.send({ t: 'mmo_answer', inv: inv.inv, ok: true });
    assert.equal((await a.waitFor((m) => m.t === 'mmo_result')).state, 'accepted');
    await Promise.all([a.close(), b.close(), c.close()]);
  } finally { await env.close(); }
});

test('an unanswered invite to a person expires after inviteTtlMs, on both sides', async () => {
  const env = await startTestServer({ inviteTtlMs: 30_000 });
  try {
    const a = await join(env, 100, 100);
    const b = await join(env, 110, 100);
    see(a, b);
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    const inv = await b.waitFor((m) => m.t === 'mmo_invite');
    a.drain(); b.drain();
    env.tick(29_000);
    await flush();
    assert.equal(mmoMsgs(a).length, 0);
    env.tick(1_500);
    assert.deepEqual(await a.waitFor((m) => m.t === 'mmo_result'), { t: 'mmo_result', inv: inv.inv, to: b.id, state: 'expired' });
    assert.equal((await b.waitFor((m) => m.t === 'mmo_result')).state, 'expired');
    assert.equal(env.mmo.openInvites(), 0);
    // a late answer does nothing and the sender has their slot back
    b.drain(); a.drain();
    b.send({ t: 'mmo_answer', inv: inv.inv, ok: true });
    await flush();
    assert.equal(mmoMsgs(a).length, 0);
    await Promise.all([a.close(), b.close()]);
  } finally { await env.close(); }
});

test('disconnect cancels: the other side hears cancelled and no state leaks', async () => {
  const env = await startTestServer();
  try {
    const a = await join(env, 100, 100);
    const b = await join(env, 110, 100);
    const c = await join(env, 115, 100);
    see(a, b, c);
    // inviter leaves
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    const inv = await b.waitFor((m) => m.t === 'mmo_invite');
    b.drain();
    await a.close();
    const r = await b.waitFor((m) => m.t === 'mmo_result');
    assert.equal(r.state, 'cancelled');
    assert.equal(r.inv, inv.inv);
    assert.equal(env.mmo.openInvites(), 0);
    // target leaves
    c.conn.known.add(b.id); see(b, c);
    b.send({ t: 'mmo_invite', kind: 'duel', to: c.id });
    await c.waitFor((m) => m.t === 'mmo_invite');
    b.drain();
    await c.close();
    const r2 = await b.waitFor((m) => m.t === 'mmo_result');
    assert.equal(r2.state, 'cancelled');
    assert.equal(env.mmo.openInvites(), 0);
    env.tick();
    assert.equal(env.mmo.blocksOf(a.id), null);
    assert.equal(env.mmo.blocksOf(c.id), null);
    await b.close();
  } finally { await env.close(); }
});

// Two servers on the same seed and the same bot identity must answer the same way after the same delay.
async function botRun(seed, answerCount) {
  const env = await startTestServer({ botSeed: seed, botDelayRange: [1200, 3500] });
  try {
    const a = await join(env, 100, 100);
    const bot = env.hub.addAmbient({ look: LOOK, x: 110, y: 18, z: 100 });
    bot.name = 'FixedBotName'; bot.pid = 'fixedbotpid1';
    env.hub.tickOnce();
    see(a, bot);
    const out = [];
    for (let i = 0; i < answerCount; i++) {
      a.drain();
      a.send({ t: 'mmo_invite', kind: 'duel', to: bot.id });
      await a.waitFor((m) => m.t === 'mmo_sent');
      // nothing happens before the minimum delay
      env.tick(1_100);
      await flush();
      assert.equal(a.msgs.some((m) => m.t === 'mmo_result'), false, 'bot answered before its delay');
      let waited = 1_100;
      while (!a.msgs.some((m) => m.t === 'mmo_result')) {
        env.tick(100); waited += 100;
        await new Promise((r) => setTimeout(r, 15));
        assert.ok(waited <= 3_700, 'bot never answered');
      }
      const r = a.msgs.find((m) => m.t === 'mmo_result');
      assert.deepEqual(Object.keys(r).sort(), ['inv', 'state', 't', 'to']); // same shape a person's answer has
      assert.equal(r.to, bot.id);
      out.push({ state: r.state, waited });
      env.advance(31_000); // clear the per-target cooldown and refill the bucket
    }
    await a.close();
    return out;
  } finally { await env.close(); }
}

test('an ambient bot answers accepted/declined after a delay; same seed gives the same answers', async () => {
  const run1 = await botRun(12345, 4);
  const run2 = await botRun(12345, 4);
  assert.deepEqual(run1, run2);
  for (const r of run1) assert.ok(r.state === 'accepted' || r.state === 'declined');
  // across seeds the outcomes are not all one value (temperament is a seeded hash, not a constant)
  const seen = new Set();
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) for (const r of await botRun(seed, 1)) seen.add(r.state);
  assert.deepEqual([...seen].sort(), ['accepted', 'declined']);
});

test('a bot never expires on its own, and removing the bot cancels the invite', async () => {
  const env = await startTestServer({ botDelayRange: [100_000, 100_000], inviteTtlMs: 5_000 });
  try {
    const a = await join(env, 100, 100);
    const bot = env.hub.addAmbient({ look: LOOK, x: 110, y: 18, z: 100 });
    env.hub.tickOnce();
    see(a, bot);
    a.send({ t: 'mmo_invite', kind: 'duel', to: bot.id });
    await a.waitFor((m) => m.t === 'mmo_sent');
    a.drain();
    env.tick(20_000); // well past inviteTtlMs
    await flush();
    assert.equal(a.msgs.some((m) => m.t === 'mmo_result'), false);
    env.hub.removeAmbient(bot);
    env.tick();
    assert.equal((await a.waitFor((m) => m.t === 'mmo_result')).state, 'cancelled');
    await a.close();
  } finally { await env.close(); }
});

test('a bot with the sender blocked by name is refused as blocked; bots cannot have blocked the sender', async () => {
  const env = await startTestServer();
  try {
    const a = await join(env, 100, 100);
    const bot = env.hub.addAmbient({ look: LOOK, x: 110, y: 18, z: 100 });
    env.hub.tickOnce();
    see(a, bot);
    a.send({ t: 'mmo_block', key: bot.name });
    await flush();
    a.drain();
    a.send({ t: 'mmo_invite', kind: 'duel', to: bot.id });
    assert.equal((await a.waitFor((m) => m.t === 'mmo_result')).state, 'blocked');
    await a.close();
  } finally { await env.close(); }
});

test('hello block lists are bounded: >400 entries, overlong and non-string keys are dropped; the list is acknowledged', async () => {
  const env = await startTestServer();
  try {
    const a = await join(env, 100, 100);
    const keys = [];
    for (let i = 0; i < 500; i++) keys.push(`k${i}`);
    keys.push('x'.repeat(33), '', 7, null, { k: 1 });
    // 500 keys do not fit one 4096-byte frame: they come in two parts
    a.send({ t: 'mmo_hello', blocks: keys.slice(0, 300), part: 0, of: 2, sync: 7 });
    a.send({ t: 'mmo_hello', blocks: keys.slice(300), part: 1, of: 2, sync: 7 });
    const ackd = await a.waitFor((m) => m.t === 'mmo_blocks');
    assert.deepEqual(ackd, { t: 'mmo_blocks', n: 400, sync: 7 });
    const set = env.mmo.blocksOf(a.id);
    assert.equal(set.length, 400);
    assert.ok(!set.includes('x'.repeat(33)));
    assert.ok(set.includes('k0') && set.includes('k399') && !set.includes('k400'));
    // a hello replaces the set rather than adding to it (wait out the 2/s list bucket first)
    env.advance(5_000);
    a.send({ t: 'mmo_hello', blocks: ['only'] });
    await flush();
    assert.deepEqual(env.mmo.blocksOf(a.id), ['only']);
    // block/unblock: single keys, the cap holds, bad keys are ignored
    env.advance(5_000);
    a.send({ t: 'mmo_block', key: 'two' });
    a.send({ t: 'mmo_block', key: 'y'.repeat(33) });
    a.send({ t: 'mmo_block', key: 5 });
    await flush();
    assert.deepEqual(env.mmo.blocksOf(a.id).sort(), ['only', 'two']);
    a.send({ t: 'mmo_unblock', key: 'only' });
    await flush();
    assert.deepEqual(env.mmo.blocksOf(a.id), ['two']);
    assert.equal(a.closedCode, null);
    await a.close();
  } finally { await env.close(); }
});

test('hello/block changes are rate limited', async () => {
  const env = await startTestServer();
  try {
    const a = await join(env, 100, 100);
    for (let i = 0; i < 30; i++) a.send({ t: 'mmo_block', key: `r${i}` });
    await flush();
    const n = env.mmo.blocksOf(a.id).length;
    assert.ok(n >= 1 && n <= 12, `accepted ${n}`); // burst 10 plus a little refill
    await a.close();
  } finally { await env.close(); }
});

test('mmo frames over 512 bytes are ignored without an error; other types still reach hub.js', async () => {
  const env = await startTestServer();
  try {
    const a = await join(env, 100, 100);
    const b = await join(env, 110, 100);
    see(a, b);
    a.drain(); b.drain();
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id, pad: 'p'.repeat(600) });
    await flush();
    assert.equal(b.msgs.some((m) => m.t === 'mmo_invite'), false);
    assert.equal(a.msgs.some((m) => m.t === 'err'), false);
    assert.equal(a.closedCode, null);
    assert.ok(env.mmo.stats.oversize >= 1);
    // not an mmo type: untouched, so hub.js answers its usual unknown-type error
    a.send({ t: 'nope' });
    assert.equal((await a.waitFor((m) => m.t === 'err')).m, 'unknown');
    // and the same frame at normal size still works
    a.drain();
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    await b.waitFor((m) => m.t === 'mmo_invite');
    await Promise.all([a.close(), b.close()]);
  } finally { await env.close(); }
});

test('a silent ambient player expires like a person who does not answer (same answer a person gives)', async () => {
  const env = await startTestServer({ botSilentP: 1, inviteTtlMs: 5_000 });
  try {
    const a = await join(env, 100, 100);
    const bot = env.hub.addAmbient({ look: LOOK, x: 110, y: 18, z: 100 });
    env.hub.tickOnce();
    see(a, bot);
    a.send({ t: 'mmo_invite', kind: 'duel', to: bot.id });
    await a.waitFor((m) => m.t === 'mmo_sent');
    env.tick(4_000); await flush();
    assert.equal(a.msgs.some((m) => m.t === 'mmo_result'), false);
    env.tick(1_500);
    const r = await a.waitFor((m) => m.t === 'mmo_result');
    assert.deepEqual(Object.keys(r).sort(), ['inv', 'state', 't', 'to']);
    assert.equal(r.state, 'expired');
    await a.close();
  } finally { await env.close(); }
});

test('the invite limit and the per-target cooldown survive a reconnect from the same address', async () => {
  const env = await startTestServer();
  try {
    const b = await join(env, 110, 100);
    let a = await join(env, 100, 100);
    see(a, b);
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    await a.waitFor((m) => m.t === 'mmo_sent');
    await a.close(); env.tick(); await flush();
    // a fresh connection from the same address: the target cooldown is still running
    a = await join(env, 100, 100);
    see(a, b);
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    assert.equal((await a.waitFor((m) => m.t === 'mmo_result')).state, 'limited');
    await a.close(); env.tick(); await flush();
    // eight attempts a minute per address, whatever the number of connections
    let limited = 0, total = 1;
    for (let i = 0; i < 6; i++) {
      const c = await join(env, 100, 100);
      see(c, b);
      for (let k = 0; k < 2; k++) { c.send({ t: 'mmo_invite', kind: 'duel', to: 999 }); total++; }
      await flush(); env.tick();
      limited += c.msgs.filter((m) => m.t === 'mmo_result' && m.state === 'limited').length;
      await c.close(); env.tick(); await flush();
    }
    assert.ok(total - limited <= 8 + 1, `at most 8 attempts counted per minute, got ${total - limited}`);
    assert.ok(limited >= 3);
    env.advance(61_000); env.tick();
    const d = await join(env, 100, 100);
    see(d, b);
    d.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    assert.equal((await d.waitFor((m) => m.t === 'mmo_sent' || m.t === 'mmo_result')).t, 'mmo_sent');
    await d.close(); await b.close();
  } finally { await env.close(); }
});

test('a hello part out of order drops the half-built list (no ack); the old list stays until a whole hello arrives', async () => {
  const env = await startTestServer();
  try {
    const a = await join(env, 100, 100);
    a.send({ t: 'mmo_hello', blocks: ['old'], sync: 1 });
    assert.equal((await a.waitFor((m) => m.t === 'mmo_blocks')).n, 1);
    a.drain();
    a.send({ t: 'mmo_hello', blocks: ['a'], part: 0, of: 3, sync: 2 });
    a.send({ t: 'mmo_hello', blocks: ['c'], part: 2, of: 3, sync: 2 }); // part 1 missing
    await flush();
    assert.equal(a.msgs.some((m) => m.t === 'mmo_blocks'), false);
    assert.deepEqual(env.mmo.blocksOf(a.id), ['old']);
    a.send({ t: 'mmo_hello', blocks: ['x'], part: 5, of: 2, sync: 3 }); // malformed part number
    a.send({ t: 'mmo_block', key: 'tap', sync: 4 });
    assert.deepEqual(await a.waitFor((m) => m.t === 'mmo_blocks'), { t: 'mmo_blocks', n: 2, sync: 4 });
    await a.close();
  } finally { await env.close(); }
});

test('one invite per target per 30 s from anyone: a second sender on another address sees an absent target', async () => {
  const env = await startTestServer();
  try {
    const t = await join(env, 110, 100);
    const a = await join(env, 100, 100);
    const b = await join(env, 105, 100);
    b.conn.capKey = 'other-address'; // a second address
    see(a, t); see(b, t);
    a.send({ t: 'mmo_invite', kind: 'duel', to: t.id });
    await a.waitFor((m) => m.t === 'mmo_sent');
    b.send({ t: 'mmo_invite', kind: 'duel', to: t.id });
    assert.deepEqual(await b.waitFor((m) => m.t === 'mmo_result'), { t: 'mmo_result', inv: null, to: t.id, state: 'unavailable' });
    assert.equal(t.msgs.filter((m) => m.t === 'mmo_invite').length, 1);
    env.advance(31_000); env.tick(); b.drain();
    b.send({ t: 'mmo_invite', kind: 'duel', to: t.id });
    assert.equal((await b.waitFor((m) => m.t === 'mmo_sent' || m.t === 'mmo_result')).t, 'mmo_sent');
    await Promise.all([a.close(), b.close(), t.close()]);
  } finally { await env.close(); }
});

test('refused attempts count: a sender hammering past the limit stays limited until it stops for a minute', async () => {
  const env = await startTestServer();
  try {
    const a = await join(env, 100, 100);
    let limited = 0;
    for (let i = 0; i < 12; i++) { a.send({ t: 'mmo_invite', kind: 'duel', to: 99990 + i }); env.advance(10_000); }
    await flush();
    limited = a.msgs.filter((m) => m.t === 'mmo_result' && m.state === 'limited').length;
    // 12 attempts 10 s apart: never 6 minutes' rest, so the one-minute window always holds 4 or more after the start
    assert.ok(limited >= 8, `limited ${limited}`);
    env.advance(61_000); a.drain();
    a.send({ t: 'mmo_invite', kind: 'duel', to: 99999 });
    assert.equal((await a.waitFor((m) => m.t === 'mmo_result')).state, 'unavailable');
    await a.close();
  } finally { await env.close(); }
});

// ---------- review round 2 (Codex) ----------
test('fail closed: before a connection\'s whole list has arrived it neither receives nor sends invites', async () => {
  const env = await startTestServer();
  try {
    const a = await join(env, 100, 100);
    const b = await join(env, 110, 100, { list: false }); // b has just (re)connected: its list is not in yet
    see(a, b); see(b, a);
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    assert.deepEqual(await a.waitFor((m) => m.t === 'mmo_result'), { t: 'mmo_result', inv: null, to: b.id, state: 'unavailable' });
    b.send({ t: 'mmo_invite', kind: 'duel', to: a.id });
    assert.equal((await b.waitFor((m) => m.t === 'mmo_result')).state, 'unavailable');
    // b's list (blocking a) arrives in two parts; between them a's invite is still refused
    env.advance(31_000); env.tick(); a.drain(); b.drain();
    b.send({ t: 'mmo_hello', blocks: ['someone'], part: 0, of: 2, sync: 5 });
    await flush();
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    assert.equal((await a.waitFor((m) => m.t === 'mmo_result')).state, 'unavailable');
    b.send({ t: 'mmo_hello', blocks: [a.conn.name], part: 1, of: 2, sync: 5 });
    assert.deepEqual(await b.waitFor((m) => m.t === 'mmo_blocks'), { t: 'mmo_blocks', n: 2, sync: 5 });
    assert.equal(b.msgs.some((m) => m.t === 'mmo_invite'), false);
    // with the list complete, the block itself still refuses a; another sender now gets through
    env.advance(31_000); env.tick(); a.drain();
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    assert.equal((await a.waitFor((m) => m.t === 'mmo_result')).state, 'unavailable');
    const c = await join(env, 105, 100);
    see(c, b);
    c.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    await b.waitFor((m) => m.t === 'mmo_invite');
    await Promise.all([a.close(), b.close(), c.close()]);
  } finally { await env.close(); }
});

test('hello parts are bound to their sync: halves of two revisions are not merged', async () => {
  const env = await startTestServer();
  try {
    const a = await join(env, 100, 100, { list: ['old'] });
    a.drain();
    a.send({ t: 'mmo_hello', blocks: ['r1a'], part: 0, of: 2, sync: 1 });
    a.send({ t: 'mmo_hello', blocks: ['r2b'], part: 1, of: 2, sync: 2 });
    await flush();
    assert.equal(a.msgs.some((m) => m.t === 'mmo_blocks'), false);
    assert.deepEqual(env.mmo.blocksOf(a.id), ['old']);
    a.send({ t: 'mmo_hello', blocks: ['r3a'], part: 0, of: 2, sync: 3 });
    a.send({ t: 'mmo_hello', blocks: ['r3b'], part: 1, of: 2, sync: 3 });
    assert.deepEqual(await a.waitFor((m) => m.t === 'mmo_blocks'), { t: 'mmo_blocks', n: 2, sync: 3 });
    assert.deepEqual(env.mmo.blocksOf(a.id).sort(), ['r3a', 'r3b']);
    await a.close();
  } finally { await env.close(); }
});

test('the bounded attempt history keeps the newest attempts: refusals after a long burst still count', async () => {
  const env = await startTestServer();
  try {
    const a = await join(env, 100, 100);
    for (let i = 0; i < 64; i++) { a.send({ t: 'mmo_invite', kind: 'duel', to: 90000 + i }); env.advance(200); await flush(); }
    env.advance(27_200); // t0 + 40 s
    for (let i = 0; i < 6; i++) { a.send({ t: 'mmo_invite', kind: 'duel', to: 91000 + i }); env.advance(200); await flush(); }
    env.advance(32_000); // t0 + 73 s: the burst (t0 .. t0 + 12.8 s) has left the window, the six later refusals have not
    a.drain();
    a.send({ t: 'mmo_invite', kind: 'duel', to: 92000 });
    assert.equal((await a.waitFor((m) => m.t === 'mmo_result')).state, 'limited');
    await a.close();
  } finally { await env.close(); }
});

test('an ambient player that leaves takes its invite counter with it', async () => {
  const env = await startTestServer();
  try {
    const a = await join(env, 100, 100);
    const bot = env.hub.addAmbient({ look: LOOK, x: 110, y: 18, z: 100 });
    env.hub.tickOnce();
    see(a, bot);
    a.send({ t: 'mmo_invite', kind: 'duel', to: bot.id });
    await a.waitFor((m) => m.t === 'mmo_sent');
    assert.equal(env.mmo.botCounters(), 1);
    env.hub.removeAmbient(bot);
    env.tick();
    assert.equal(env.mmo.botCounters(), 0);
    await a.close();
  } finally { await env.close(); }
});

// ---------- MMO_REAL_INVITES and request numbers ----------
test('MMO_REAL_INVITES off (the default): an invite between two real players answers off, ambient players still answer', async () => {
  const env = await startTestServer({ realInvites: undefined }); // no override: the env decides, and it has no MMO_REAL_INVITES
  try {
    const a = await join(env, 100, 100);
    const b = await join(env, 110, 100);
    see(a, b);
    assert.equal(a.msgs.find((m) => m.t === 'mmo_cfg')?.realInvites, false);
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id, req: 7 });
    assert.deepEqual(await a.waitFor((m) => m.t === 'mmo_result'), { t: 'mmo_result', inv: null, to: b.id, state: 'off', req: 7 });
    assert.equal(b.msgs.some((m) => m.t === 'mmo_invite'), false);
    const bot = env.hub.addAmbient({ look: LOOK, x: 105, y: 18, z: 100 });
    env.hub.tickOnce(); see(a, bot); a.drain();
    env.advance(31_000);
    a.send({ t: 'mmo_invite', kind: 'duel', to: bot.id, req: 8 });
    const sent = await a.waitFor((m) => m.t === 'mmo_sent');
    assert.equal(sent.req, 8);
    env.advance(6_000); env.tick();
    const r = await a.waitFor((m) => m.t === 'mmo_result');
    assert.ok(['accepted', 'declined'].includes(r.state));
    await Promise.all([a.close(), b.close()]);
  } finally { await env.close(); }
});

test('MMO_REAL_INVITES=1 lets real players invite each other; the env value is read', async () => {
  const env = await startTestServer(false);
  try {
    const m = attachMmo(env.hub, { MMO_ENABLED: '1', MMO_REAL_INVITES: '1' }, { now: env.now, botSilentP: 0 });
    const a = await join(env, 100, 100);
    const b = await join(env, 110, 100);
    see(a, b);
    assert.equal(a.msgs.find((x) => x.t === 'mmo_cfg')?.realInvites, true);
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id, req: 1 });
    await b.waitFor((x) => x.t === 'mmo_invite');
    assert.equal((await a.waitFor((x) => x.t === 'mmo_sent')).req, 1);
    m.close();
    await Promise.all([a.close(), b.close()]);
  } finally { await env.close(); }
});

// ---- the duel is a snowball fight the snow module starts (fix job, part A) ----

test('every ambient player answers by default: nobody is silent unless botSilentP says so', async () => {
  let clock = 1_000_000;
  const cfg = loadConfig({ PORT: '0', QUIET: '1', ALLOWED_ORIGINS: 'http://127.0.0.1:4173' });
  const srv = await createPresenceServer(cfg, { chatModule: false, huntModule: false, ambientModule: false, simModule: false, now: () => clock });
  clearInterval(srv.hub._tickTimer);
  hubsByUrl.set(srv.url, srv.hub);
  const mmo = attachMmo(srv.hub, { MMO_ENABLED: '1' }, { now: () => clock }); // the defaults, as on the box
  const env = { srv, hub: srv.hub, mmo };
  try {
    const answers = [];
    for (let i = 0; i < 24; i++) {
      const a = await join(env, 100, 100 + i * 0.01);
      const bot = env.hub.addAmbient({ look: LOOK, x: 110, y: 18, z: 100 });
      bot.name = 'Sim ' + i; bot.pid = 'simpid' + i;
      env.hub.tickOnce(); see(a, bot);
      a.send({ t: 'mmo_invite', kind: 'duel', to: bot.id });
      await a.waitFor((m) => m.t === 'mmo_sent');
      // within the answer window (2 to 5 s) every one of them has answered
      for (let k = 0; k < 11 && !a.msgs.some((m) => m.t === 'mmo_result'); k++) { clock += 500; env.hub.tickOnce(); await new Promise((r) => setTimeout(r, 8)); }
      const r = a.msgs.find((m) => m.t === 'mmo_result');
      assert.ok(r, 'simulated player ' + i + ' did not answer within 5.5 s');
      answers.push(r.state);
      await a.close();
      env.hub.removeAmbient(bot);
      clock += 61_000; // the address limit of 8 a minute is not what is being tested
    }
    assert.ok(answers.every((s) => s === 'accepted' || s === 'declined'), answers.join(','));
    assert.ok(answers.includes('accepted') && answers.includes('declined'));
  } finally { mmo.close(); await srv.stop(); }
});

test('an accepted invite starts the snow duel with first to 3 and 60 s; when snow cannot start it both sides read nostart', async () => {
  const env = await startTestServer();
  try {
    const a = await join(env, 100, 100);
    const b = await join(env, 110, 100);
    see(a, b); see(b, a);
    const calls = [];
    let ok = true;
    env.hub.snow = { canDuel: () => '', startDuel: (x, y, o) => { calls.push([x, y, o]); return ok; } };
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    const inv = await b.waitFor((m) => m.t === 'mmo_invite');
    b.send({ t: 'mmo_answer', inv: inv.inv, ok: true });
    assert.equal((await a.waitFor((m) => m.t === 'mmo_result')).state, 'accepted');
    assert.deepEqual(calls, [[a.id, b.id, { snowballs: 3, firstTo: 3, seconds: 60, inv: inv.inv }]]);
    // the fight could not start (someone mounted a bike after the invite went out)
    env.advance(31_000);
    a.drain(); b.drain();
    ok = false;
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id });
    const inv2 = await b.waitFor((m) => m.t === 'mmo_invite' && m.inv !== inv.inv);
    b.send({ t: 'mmo_answer', inv: inv2.inv, ok: true });
    assert.deepEqual(await a.waitFor((m) => m.t === 'mmo_result' && m.inv === inv2.inv), { t: 'mmo_result', inv: inv2.inv, to: b.id, state: 'nostart' });
    assert.deepEqual(await b.waitFor((m) => m.t === 'mmo_result' && m.inv === inv2.inv), { t: 'mmo_result', inv: inv2.inv, to: a.id, state: 'nostart' });
    assert.equal(env.mmo.openInvites(), 0);
    delete env.hub.snow;
    await Promise.all([a.close(), b.close()]);
  } finally { await env.close(); }
});

test('who cannot fight a snowball duel: the sender is told (notready), a person looks absent, a simulated player declines', async () => {
  const env = await startTestServer({ botAcceptP: 0.95, botSeed: 7 });
  try {
    const a = await join(env, 100, 100);
    const b = await join(env, 110, 100);
    const bot = env.hub.addAmbient({ look: LOOK, x: 105, y: 18, z: 100 });
    env.hub.tickOnce();
    see(a, b, bot); see(b, a);
    let bar = 'self';
    let started = 0;
    env.hub.snow = { canDuel: () => bar, startDuel: () => { started++; return true; } };
    // the sender is on a bike / has snowball fights off / is in a duel
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id, req: 1 });
    assert.deepEqual(await a.waitFor((m) => m.t === 'mmo_result' && m.req === 1), { t: 'mmo_result', inv: null, to: b.id, state: 'notready', req: 1 });
    assert.equal(mmoMsgs(b).length, 0, 'the target hears nothing');
    // the other person cannot (on a bike, snowball fights off, in a duel): the sender's first answer is the same
    // mmo_sent a simulated player in that state gives, the person is never shown the invite, and a few seconds
    // later it is declined for them
    bar = 'other';
    env.advance(31_000);
    a.drain();
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id, req: 2 });
    const sentP = await a.waitFor((m) => m.t === 'mmo_sent' && m.req === 2);
    env.tick(1_000); await flush();
    assert.equal(a.msgs.some((m) => m.t === 'mmo_result'), false, 'not answered at once');
    env.tick(4_200);
    assert.deepEqual(await a.waitFor((m) => m.t === 'mmo_result'), { t: 'mmo_result', inv: sentP.inv, to: b.id, state: 'declined' });
    await flush();
    assert.equal(mmoMsgs(b).length, 0, 'the person who could not duel heard nothing at all');
    assert.equal(env.mmo.openInvites(), 0);
    // a simulated player that cannot (riding, already in a duel): the very same two frames, with the same keys
    env.advance(31_000);
    a.drain();
    a.send({ t: 'mmo_invite', kind: 'duel', to: bot.id, req: 3 });
    const sentB = await a.waitFor((m) => m.t === 'mmo_sent' && m.req === 3);
    assert.deepEqual(Object.keys(sentB).sort(), Object.keys(sentP).sort());
    env.tick(5_100);
    const resB = await a.waitFor((m) => m.t === 'mmo_result');
    assert.deepEqual(resB, { t: 'mmo_result', inv: sentB.inv, to: bot.id, state: 'declined' });
    assert.equal(started, 0);
    // the sender cancelling an invite to a person who could not duel: the sender is told, that person still hears nothing
    env.advance(31_000);
    a.drain(); b.drain();
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id, req: 5 });
    const sent5 = await a.waitFor((m) => m.t === 'mmo_sent' && m.req === 5);
    a.send({ t: 'mmo_cancel', inv: sent5.inv });
    assert.equal((await a.waitFor((m) => m.t === 'mmo_result')).state, 'cancelled');
    await flush();
    assert.equal(mmoMsgs(b).length, 0);
    // once it can, the same simulated player accepts (botAcceptP 0.95) and the duel starts
    bar = '';
    env.advance(31_000);
    a.drain();
    a.send({ t: 'mmo_invite', kind: 'duel', to: bot.id, req: 4 });
    await a.waitFor((m) => m.t === 'mmo_sent' && m.req === 4);
    env.tick(5_100);
    const r = await a.waitFor((m) => m.t === 'mmo_result');
    if (r.state === 'accepted') assert.equal(started, 1); else assert.equal(r.state, 'declined');
    delete env.hub.snow;
    await Promise.all([a.close(), b.close()]);
  } finally { await env.close(); }
});

// ---- both modules on one server, as on the box: the invite and the snowball fight end to end ----
import { attachSnow } from '../snow/index.js';
import { SNOW_LIMITS, THROW_ORIGIN_OFFSET, solveBallisticThrow, evalSnowArc } from '../snow/protocol.js';

async function startBoth(mmoOpts = {}, snowOpts = {}) {
  let clock = 1_000_000; // January 1970: winter, the snow season is on
  const cfg = loadConfig({ PORT: '0', QUIET: '1', ALLOWED_ORIGINS: 'http://127.0.0.1:4173' });
  const srv = await createPresenceServer(cfg, { chatModule: false, huntModule: false, ambientModule: false, simModule: false, now: () => clock });
  clearInterval(srv.hub._tickTimer);
  hubsByUrl.set(srv.url, srv.hub);
  const snow = attachSnow(srv.hub, { SNOW_ENABLED: '1' }, { now: () => clock, botThrowBackP: 0, botInitiateP: 0, ...snowOpts });
  const mmo = attachMmo(srv.hub, { MMO_ENABLED: '1' }, { now: () => clock, realInvites: true, ...mmoOpts });
  const env = {
    srv, hub: srv.hub, mmo, snow,
    advance(ms) { clock += ms; for (const c of srv.hub.conns.values()) c.lastMsgAt = clock; },
    tick(ms = 0) { env.advance(ms); srv.hub.tickOnce(); },
    async close() { mmo.close(); snow.close(); await srv.stop(); },
  };
  return env;
}
async function joinSnow(env, x, z) {
  const c = await join(env, x, z);
  c.send({ t: 'snow_opt', on: true, seq: 1 });
  await c.waitFor((m) => m.t === 'snow_opt' && m.on === true);
  return c;
}
async function hit(env, from, to, seq) {
  from.msgs.splice(0, from.msgs.length, ...from.msgs.filter((m) => m.t !== 'snow_hit'));
  const a = env.hub.conns.get(from.id), b = env.hub.entity(to.id);
  const origin = [a.pos.x, a.pos.y + THROW_ORIGIN_OFFSET.height, a.pos.z];
  const vel = solveBallisticThrow(origin, [b.pos.x, b.pos.y + 1.1, b.pos.z], 16);
  const flightS = Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z) / Math.hypot(vel[0], vel[2]);
  from.send({ t: 'snow_throw', s: seq, o: origin, v: vel });
  await flush();
  env.advance(Math.round(flightS * 1000));
  from.send({ t: 'snow_hit', tid: to.id, s: seq, p: evalSnowArc(origin, vel, flightS) });
  await from.waitFor((m) => m.t === 'snow_hit' && m.s === seq);
  env.advance(SNOW_LIMITS.cooldownMs + 50);
}

test('end to end, two real players: invite, accept, one snowball fight both sides read, first to 3 wins', async () => {
  const env = await startBoth();
  try {
    const a = await joinSnow(env, 100, 100);
    const b = await joinSnow(env, 110, 100);
    see(a, b); see(b, a);
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id, req: 1 });
    const inv = await b.waitFor((m) => m.t === 'mmo_invite');
    b.send({ t: 'mmo_answer', inv: inv.inv, ok: true });
    // each side: its snowballs, the duel's start, what the other side holds, then the invite's result, in that order
    for (const [c, other] of [[a, b], [b, a]]) {
      await c.waitFor((m) => m.t === 'mmo_result' && m.inv === inv.inv);
      const order = c.msgs.filter((m) => (m.t === 'snow_carry' && m.n === 3) || m.t === 'snow_duel' || (m.t === 'mmo_result' && m.inv === inv.inv)).map((m) => m.t + (m.ev ? ':' + m.ev : '') + (m.state ? ':' + m.state : ''));
      assert.deepEqual(order, ['snow_carry', 'snow_duel:start', 'snow_duel:carry', 'mmo_result:accepted']);
      const start = c.msgs.find((m) => m.t === 'snow_duel');
      assert.ok(Number.isInteger(start.id) && start.id > 0, 'the duel has a number');
      assert.deepEqual(start, { t: 'snow_duel', opp: other.id, me: 0, them: 0, ev: 'start', id: start.id, firstTo: 3, ms: 60000, go: SNOW_LIMITS.duelCountdownMs, n: 3, inv: inv.inv });
    }
    // while it runs neither can be invited by, or invite, anyone else
    const c3 = await joinSnow(env, 105, 104);
    see(c3, a, b); see(a, c3);
    c3.send({ t: 'mmo_invite', kind: 'duel', to: a.id, req: 1 });
    await c3.waitFor((m) => m.t === 'mmo_sent');
    a.drain();
    env.tick(5_100);
    assert.equal((await c3.waitFor((m) => m.t === 'mmo_result')).state, 'declined', 'someone in a duel is busy: declined for them');
    await flush();
    assert.equal(mmoMsgs(a).length, 0, 'and is not disturbed by the invite');
    env.advance(26_000); // past the start count and the invite cooldowns (the duel has 60 s)
    a.send({ t: 'mmo_invite', kind: 'duel', to: c3.id, req: 2 });
    assert.equal((await a.waitFor((m) => m.t === 'mmo_result' && m.req === 2)).state, 'notready');
    // b hits a once, a hits b three times
    await hit(env, b, a, 1);
    assert.deepEqual((await a.waitFor((m) => m.t === 'snow_duel' && m.ev === 'score')).them, 1);
    a.drain(); b.drain();
    await hit(env, a, b, 1); await hit(env, a, b, 2);
    const sc = await b.waitFor((m) => m.t === 'snow_duel' && m.ev === 'score' && m.them === 2);
    assert.equal(sc.me, 1);
    assert.equal((await a.waitFor((m) => m.t === 'snow_duel' && m.ev === 'score' && m.me === 2)).them, 1);
    // the third of a's three start snowballs
    await hit(env, a, b, 3);
    assert.deepEqual(await a.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end'), { t: 'snow_duel', opp: b.id, me: 3, them: 1, ev: 'end', result: 'win', reason: 'score' });
    assert.deepEqual(await b.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end'), { t: 'snow_duel', opp: a.id, me: 1, them: 3, ev: 'end', result: 'lose', reason: 'score' });
    assert.equal(env.snow.activeDuel(a.id), null);
    await Promise.all([a.close(), b.close(), c3.close()]);
  } finally { await env.close(); }
});

test('end to end, a simulated player: it answers in a few seconds, and an accepted duel is the same fight', async () => {
  const env = await startBoth({ botAcceptP: 0.95, botSeed: 3 }, { botOptInShare: 0, botDuelScatterM: 0 }); // a sure aim: the test is not a dice roll
  try {
    const a = await joinSnow(env, 100, 100);
    let accepted = null;
    for (let i = 0; i < 6 && !accepted; i++) {
      const bot = env.hub.addAmbient({ look: LOOK, x: 108, y: 18, z: 100 + i });
      bot.name = 'Sim ' + i; bot.pid = 'sim' + i;
      env.hub.tickOnce(); see(a, bot);
      a.drain();
      a.send({ t: 'mmo_invite', kind: 'duel', to: bot.id, req: i });
      await a.waitFor((m) => m.t === 'mmo_sent');
      let waited = 0;
      while (!a.msgs.some((m) => m.t === 'mmo_result') && waited < 5500) { env.tick(250); waited += 250; await new Promise((r) => setTimeout(r, 6)); }
      const r = a.msgs.find((m) => m.t === 'mmo_result');
      assert.ok(r && waited <= 5250, 'answered within the answer window');
      if (r.state === 'accepted') accepted = bot; else { assert.equal(r.state, 'declined'); env.hub.removeAmbient(bot); env.advance(31_000); }
    }
    assert.ok(accepted, 'one of six simulated players accepted');
    // the same start frame a person's duel has; this simulated player keeps out of the campus fight otherwise
    const start = a.msgs.find((m) => m.t === 'snow_duel' && m.ev === 'start');
    const sentInv = a.msgs.find((m) => m.t === 'mmo_sent').inv; // the invite the simulated player accepted
    assert.deepEqual(start, { t: 'snow_duel', opp: accepted.id, me: 0, them: 0, ev: 'start', id: start.id, firstTo: 3, ms: 60000, go: SNOW_LIMITS.duelCountdownMs, n: 3, inv: sentInv });
    assert.equal(env.snow.getCarry(accepted.id), 3);
    // it throws after the start count; the player stands still and is hit: the score arrives
    for (let i = 0; i < 60 && !a.msgs.some((m) => m.t === 'snow_duel' && (m.ev === 'score' || m.ev === 'end')); i++) { env.tick(250); await new Promise((r) => setTimeout(r, 6)); }
    assert.ok(a.msgs.some((m) => m.t === 'snow_throw' && m.id === accepted.id), 'the simulated duelist threw');
    const first = a.msgs.find((m) => m.t === 'snow_duel' && (m.ev === 'score' || m.ev === 'end'));
    assert.ok(first && first.them >= 1, 'its hit on a standing player scored: ' + JSON.stringify(first));
    // the clock ends it if nobody reaches 3
    for (let i = 0; i < 300 && !a.msgs.some((m) => m.t === 'snow_duel' && m.ev === 'end'); i++) { env.tick(250); await new Promise((r) => setTimeout(r, 4)); }
    const end = a.msgs.find((m) => m.t === 'snow_duel' && m.ev === 'end');
    assert.ok(end && ['lose', 'tie', 'win'].includes(end.result) && ['score', 'time'].includes(end.reason), JSON.stringify(end));
    assert.equal(env.snow.isOptedIn(accepted.id), false, 'afterwards it keeps out again');
    await a.close();
  } finally { await env.close(); }
});

test('end to end: an invite to someone in a duel with a campus character is answered for (declined), and one that was already on their screen cannot start', async () => {
  const env = await startBoth();
  try {
    const a = await joinSnow(env, 100, 100);
    const b = await joinSnow(env, 110, 100);
    see(a, b); see(b, a);
    // order 1: b is already in a campus-character duel when a invites
    b.send({ t: 'snow_duel', op: 'solo' });
    await b.waitFor((m) => m.t === 'snow_carry' && m.duel === true);
    b.drain();
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id, req: 1 });
    await a.waitFor((m) => m.t === 'mmo_sent' && m.req === 1);
    env.tick(5_100);
    assert.equal((await a.waitFor((m) => m.t === 'mmo_result')).state, 'declined');
    await flush();
    assert.equal(mmoMsgs(b).length, 0, 'she was not shown the invite');
    b.send({ t: 'snow_duel', op: 'end' });
    await flush();
    // order 2: the invite is on b's screen, then b starts a campus-character duel, then presses Accept
    env.advance(31_000);
    a.drain(); b.drain();
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id, req: 2 });
    const inv = await b.waitFor((m) => m.t === 'mmo_invite');
    b.send({ t: 'snow_duel', op: 'solo' });
    await b.waitFor((m) => m.t === 'snow_carry' && m.duel === true);
    b.send({ t: 'mmo_answer', inv: inv.inv, ok: true });
    assert.equal((await a.waitFor((m) => m.t === 'mmo_result' && m.inv === inv.inv)).state, 'nostart');
    assert.equal((await b.waitFor((m) => m.t === 'mmo_result' && m.inv === inv.inv)).state, 'nostart');
    assert.equal(env.snow.activeDuel(a.id), null);
    assert.equal(b.msgs.some((m) => m.t === 'snow_duel'), false, 'no second fight was started on top of hers');
    await Promise.all([a.close(), b.close()]);
  } finally { await env.close(); }
});

test('end to end: the duel start both players get names the accepted invite, and a second invite gets its own', async () => {
  const env = await startBoth();
  try {
    const a = await joinSnow(env, 100, 100);
    const b = await joinSnow(env, 110, 100);
    see(a, b); see(b, a);
    a.send({ t: 'mmo_invite', kind: 'duel', to: b.id, req: 1 });
    const inv1 = await b.waitFor((m) => m.t === 'mmo_invite');
    b.send({ t: 'mmo_answer', inv: inv1.inv, ok: true });
    const sa = await a.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start');
    const sb = await b.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start');
    assert.equal(sa.inv, inv1.inv); assert.equal(sb.inv, inv1.inv);
    // the start is on the wire before the result, so a client still holds its record of a cancelled invite when the start arrives
    const ia = a.msgs.findIndex((m) => m.t === 'snow_duel' && m.ev === 'start');
    const ra = a.msgs.findIndex((m) => m.t === 'mmo_result' && m.inv === inv1.inv);
    assert.ok(ia >= 0 && ra > ia, 'start before result for the sender');
    // a leaves; later they duel again: the new start names the new invite
    a.send({ t: 'snow_duel', opp: b.id, op: 'end' });
    await b.waitFor((m) => m.t === 'snow_duel' && m.ev === 'end');
    env.advance(31_000);
    a.drain(); b.drain();
    b.send({ t: 'mmo_invite', kind: 'duel', to: a.id, req: 1 });
    const inv2 = await a.waitFor((m) => m.t === 'mmo_invite');
    assert.notEqual(inv2.inv, inv1.inv);
    a.send({ t: 'mmo_answer', inv: inv2.inv, ok: true });
    assert.equal((await a.waitFor((m) => m.t === 'snow_duel' && m.ev === 'start')).inv, inv2.inv);
    await Promise.all([a.close(), b.close()]);
  } finally { await env.close(); }
});
