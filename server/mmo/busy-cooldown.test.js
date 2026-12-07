// The 30 s "one invite per target, whoever sends it" cooldown and an invite the target never saw (issue #165, point 2).
// A person who cannot duel (riding, flying, in a duel, snowball fights off) is not shown an invite: the sender reads
// "declined" a few seconds later. That invite used to keep everybody else from inviting the person for 30 s, also
// when they were free again a second later, and could be repeated without the person ever seeing who does it.
// Now such a cooldown holds only while the person still cannot duel.
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { PROTOCOL_VERSION } from '../../shared/protocol.js';
import { attachMmo } from './index.js';
import { attachSnow } from '../snow/index.js';

const LOOK = { skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x003366, bottom: 0x2b394a, shoes: 0xebe8e0, hat: 'none' };

// the harness of server/mmo/mmo.test.js ("startBoth"), as small as this file needs it
async function startBoth() {
  let clock = 1_000_000; // January 1970: winter, the snow season is on
  const cfg = loadConfig({ PORT: '0', QUIET: '1', ALLOWED_ORIGINS: 'http://127.0.0.1:4173' });
  const srv = await createPresenceServer(cfg, { chatModule: false, huntModule: false, ambientModule: false, simModule: false, now: () => clock });
  clearInterval(srv.hub._tickTimer);
  const snow = attachSnow(srv.hub, { SNOW_ENABLED: '1' }, { now: () => clock, botThrowBackP: 0, botInitiateP: 0 });
  const mmo = attachMmo(srv.hub, { MMO_ENABLED: '1' }, { now: () => clock, realInvites: true });
  const env = {
    srv, hub: srv.hub, mmo, snow,
    advance(ms) { clock += ms; for (const c of srv.hub.conns.values()) c.lastMsgAt = clock; },
    tick(ms = 0) { env.advance(ms); srv.hub.tickOnce(); },
    async close() { mmo.close(); snow.close(); await srv.stop(); },
  };
  return env;
}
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
    ws.on('open', () => resolve({
      ws, msgs, id: null,
      get closedCode() { return closedCode; },
      send(obj) { ws.send(JSON.stringify(obj)); },
      sendRaw(s) { ws.send(s); },
      waitFor(pred, timeoutMs = 8000) {
        const existing = msgs.find(pred);
        if (existing) return Promise.resolve(existing);
        return new Promise((res, rej) => {
          const timer = setTimeout(() => rej(new Error('timeout waiting for message')), timeoutMs);
          waiters.push({ pred, resolve: res, timer });
        });
      },
      drain() { msgs.length = 0; },
      async close() { if (ws.readyState === WebSocket.OPEN) ws.close(); await new Promise((r) => setTimeout(r, 20)); },
    }));
  });
}


let addresses = 0;
// An MMO client with its (empty) block list sent, on an address of its own; `snow`: snowball fights on
async function join(env, x, z, { snow = true } = {}) {
  const c = await connectClient(env.srv.url);
  c.send({ t: 'hello', v: PROTOCOL_VERSION, look: LOOK, level: 3 });
  c.id = (await c.waitFor((m) => m.t === 'welcome')).id;
  c.send({ t: 's', p: [x, 18, z, 0, 0, 0x04], seq: 1 });
  c.send({ t: 'mmo_hello', blocks: [], sync: 0 });
  await c.waitFor((m) => m.t === 'mmo_blocks' && m.sync === 0);
  c.conn = env.hub.conns.get(c.id);
  c.conn.capKey = 'address-' + (++addresses);
  if (snow) { c.send({ t: 'snow_opt', on: true, seq: 1 }); await c.waitFor((m) => m.t === 'snow_opt' && m.on === true); }
  return c;
}
function see(viewer, ...others) { for (const o of others) viewer.conn.known.add(o.id); }
// the answer to the invite with request number `req`: its mmo_sent, or the refusal
const answerTo = (c, req) => c.waitFor((m) => (m.t === 'mmo_sent' || m.t === 'mmo_result') && m.req === req);
// how many invites this client was shown, counted after the server has read and answered everything up to now (a
// block list sent again is answered in order, after any invite that was on its way)
async function shown(c) {
  const sync = (c.sync = (c.sync || 0) + 1);
  c.send({ t: 'mmo_hello', blocks: [], sync });
  await c.waitFor((m) => m.t === 'mmo_blocks' && m.sync === sync);
  return c.msgs.filter((m) => m.t === 'mmo_invite').length;
}

test('an invite the target never saw holds others off only while the target still cannot duel', async () => {
  const env = await startBoth();
  try {
    const busy = await join(env, 110, 100);
    const a = await join(env, 100, 100), b = await join(env, 105, 100), c = await join(env, 104, 102), off = await join(env, 103, 98, { snow: false });
    for (const s of [a, b, c, off]) see(s, busy);
    // she is in a duel with a campus character: busy
    busy.send({ t: 'snow_duel', op: 'solo' });
    await busy.waitFor((m) => m.t === 'snow_carry' && m.duel === true);

    // a invites her: it looks sent, and is declined for her a few seconds later; she is shown nothing
    a.send({ t: 'mmo_invite', kind: 'duel', to: busy.id, req: 1 });
    assert.equal((await answerTo(a, 1)).t, 'mmo_sent');
    env.tick(5_100);
    assert.equal((await a.waitFor((m) => m.t === 'mmo_result' && m.inv != null)).state, 'declined');
    assert.equal(await shown(busy), 0, 'she was not shown the invite');

    // while she is still busy the cooldown holds, as before: to another sender she looks absent
    b.send({ t: 'mmo_invite', kind: 'duel', to: busy.id, req: 1 });
    assert.deepEqual(await answerTo(b, 1), { t: 'mmo_result', inv: null, to: busy.id, state: 'unavailable', req: 1 });

    // her duel ends 6 s after that invite: she can duel again
    busy.send({ t: 'snow_duel', op: 'end' });
    busy.send({ t: 'snow_opt', on: true, seq: 2 }); // (answered at once and changes nothing: the server has read the line above)
    await busy.waitFor((m) => m.t === 'snow_opt' && m.seq === 2);
    env.tick(1_000);
    assert.equal(env.snow.canDuel(c.id, busy.id), '', 'she is free again');

    // a sender who cannot duel themselves (snowball fights off) learns nothing new: still "unavailable", as before
    off.send({ t: 'mmo_invite', kind: 'duel', to: busy.id, req: 1 });
    assert.deepEqual(await answerTo(off, 1), { t: 'mmo_result', inv: null, to: busy.id, state: 'unavailable', req: 1 });

    // the one who invited her while she was busy still has their own 30 s for the same person
    a.send({ t: 'mmo_invite', kind: 'duel', to: busy.id, req: 2 });
    assert.equal((await answerTo(a, 2)).state, 'limited');

    // anybody else can invite her now, 7 s after the invite she never saw (before: nobody for 30 s)
    c.send({ t: 'mmo_invite', kind: 'duel', to: busy.id, req: 1 });
    assert.equal((await answerTo(c, 1)).t, 'mmo_sent', 'the invite goes through');
    const inv = await busy.waitFor((m) => m.t === 'mmo_invite');
    assert.equal(inv.from.id, c.id, 'and she sees it');

    // an invite she DID see keeps the next sender off for 30 s, as it always did, free or not
    env.advance(1_000);
    b.send({ t: 'mmo_invite', kind: 'duel', to: busy.id, req: 2 });
    assert.deepEqual(await answerTo(b, 2), { t: 'mmo_result', inv: null, to: busy.id, state: 'unavailable', req: 2 });
    assert.equal(await shown(busy), 1);
    await Promise.all([a, b, c, off, busy].map((x) => x.close()));
  } finally { await env.close(); }
});

test('a target who still cannot duel when the next sender comes is still covered by the unseen invite\'s cooldown; it ends after 30 s like any other, and nothing is kept of it', async () => {
  const env = await startBoth();
  try {
    const busy = await join(env, 110, 100);
    const a = await join(env, 100, 100), b = await join(env, 105, 100);
    see(a, busy); see(b, busy);
    busy.send({ t: 'snow_opt', on: false, seq: 2 }); // snowball fights off: she cannot duel
    await busy.waitFor((m) => m.t === 'snow_opt' && m.on === false);
    a.send({ t: 'mmo_invite', kind: 'duel', to: busy.id, req: 1 });
    assert.equal((await answerTo(a, 1)).t, 'mmo_sent');
    env.tick(5_100);
    assert.equal((await a.waitFor((m) => m.t === 'mmo_result' && m.inv != null)).state, 'declined');
    assert.equal(env.mmo.stats.unseenHeld, 1, 'one such cooldown runs');
    // still off 10 s later: absent to b
    env.tick(5_000);
    b.send({ t: 'mmo_invite', kind: 'duel', to: busy.id, req: 1 });
    assert.equal((await answerTo(b, 1)).state, 'unavailable');
    // 31 s after the unseen invite the cooldown is over (and its mark is gone with it); she is still off, so b's
    // invite is answered for as well
    env.tick(21_000);
    assert.equal(env.mmo.stats.unseenHeld, 0, 'the mark went with the cooldown');
    b.send({ t: 'mmo_invite', kind: 'duel', to: busy.id, req: 2 });
    assert.equal((await answerTo(b, 2)).t, 'mmo_sent');
    env.tick(5_100);
    assert.equal((await b.waitFor((m) => m.t === 'mmo_result' && m.inv != null)).state, 'declined');
    assert.equal(await shown(busy), 0, 'she was never shown an invite');
    await Promise.all([a, b, busy].map((x) => x.close()));
  } finally { await env.close(); }
});
