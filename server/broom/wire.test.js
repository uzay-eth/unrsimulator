// The Broom Master over a real socket, with the real server and the real year, economy and hunt modules on a scratch
// folder (docs/designs/broom-master.md section 11). The other tests in this folder stand in for the hunt by its
// contract; this one proves the seam itself: a purchase and a press take the finds from the hunt's own bag, charge
// the wallet through the economy's ledger, and a refusal leaves all three as they were.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { LOOK } from '../core/testkit.js';
import { bootYearEcon } from '../econ/boot.js';
import { adjust } from '../econ/admin.js';
import { attachBroom } from './index.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';
import { attemptOf, priceOf } from '../../shared/broom.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A signed-in socket made without mail: this scratch server echoes the sign-in code (AUTH_DEV_ECHO). */
function signIn(url, origin, email, name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers: { Origin: origin } });
    const inbox = [];
    const timer = setTimeout(() => { try { ws.close(); } catch { /* closing */ } reject(new Error(`sign-in of ${email}: no answer in 15 s`)); }, 15000);
    const fail = (e) => { clearTimeout(timer); try { ws.close(); } catch { /* closing */ } reject(e); };
    ws.on('error', fail);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', v: 1, name, look: LOOK })));
    ws.on('message', (raw, isBinary) => {
      if (isBinary) return;
      let m;
      try { m = JSON.parse(raw.toString('utf8')); } catch { return; }
      inbox.push(m);
      if (m.t === 'welcome') ws.send(JSON.stringify({ t: 'auth_start', email, terms: TERMS_VERSION, age: true }));
      else if (m.t === 'auth' && m.state === 'code_sent' && m.code) ws.send(JSON.stringify({ t: 'auth_code', email, code: m.code, terms: TERMS_VERSION, age: true }));
      else if (m.t === 'auth' && m.state === 'signed_in' && m.token) { clearTimeout(timer); resolve({ ws, inbox, pid: m.account.pid, send: (o) => ws.send(JSON.stringify(o)) }); }
      else if (m.t === 'auth' && m.state === 'error') fail(new Error(`sign-in of ${email}: ${m.error}`));
    });
  });
}
async function frame(sock, pred, label, ms = 8000) {
  const t0 = Date.now();
  let i = 0;
  while (Date.now() - t0 < ms) {
    for (; i < sock.inbox.length; i++) if (pred(sock.inbox[i])) return sock.inbox[i];
    await sleep(20);
  }
  assert.fail(`no ${label} in ${ms} ms`);
}

test('over a real socket with the real hunt: a purchase and presses take finds and Wolf Bucks; refusals take nothing', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'broom-wire-'));
  const env = {
    PORT: '0', HOST: '127.0.0.1', QUIET: '1', DATA_DIR: dir, ALLOWED_ORIGINS: 'http://127.0.0.1:5173',
    AMBIENT: '0', AMBIENT_CHAT: '0', AMBIENT_WEATHER: '0',
    AUTH_ENABLED: '1', AUTH_DEV_ECHO: '1', CHAT_ENABLED: '1', HUNT_ENABLED: '1', BROOM_ENABLED: '1',
    YEAR_ENABLED: '1', ECON_ENABLED: '1', STATS_ENABLED: '1', CREDITS_120: '1', STORY_ENABLED: '1', BROOM_UPGRADES: '1',
  };
  const cfg = loadConfig(env);
  const srv = await createPresenceServer(cfg, { ambientModule: false, simModule: false });
  const hub = srv.hub;
  const { year, econ } = bootYearEcon(hub, cfg.env);
  const rolls = []; // the numbers of the next presses; with nothing queued a press goes up
  const broom = attachBroom(hub, cfg.env, { roll: () => (rolls.length ? rolls.shift() : 0) });
  let sock = null;
  t.after(async () => {
    try { sock?.ws.close(); } catch { /* closing */ }
    try { broom?.close?.(); } catch { /* closed */ }
    hub.econHeld?.stop?.();
    try { econ?.close(); } catch { /* closed */ }
    try { year?.close(); } catch { /* closed */ }
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  assert.ok(year && econ && broom, 'year, economy and the Broom Master are attached');
  assert.equal(typeof hub.hunt?.takeItems, 'function', 'the real hunt module is attached');

  sock = await signIn(`ws://127.0.0.1:${srv.port}/ws`, 'http://127.0.0.1:5173', 'robin@unr.edu', 'Robin Vale');
  sock.send({ t: 's', p: [150, 0, 500, 1.5, 0, 4], seq: 1 });
  await sleep(300);
  const db = year.store.db;
  const holder = year.store.account(sock.pid).id;
  const conn = [...hub.conns.values()].find((c) => c.account?.pid === sock.pid && c.phase === 'live');
  assert.ok(conn, 'the account has a live connection');
  const wb = () => Number(econ.store.stateOf(holder).silver);
  const finds = (kind) => Number(hub.hunt.itemCount(conn, kind)) || 0;
  const rows = () => Object.fromEntries(db.prepare('SELECT wood, level, fails FROM broom_owned WHERE holder = ?').all(holder).map((r) => [r.wood, [Number(r.level), Number(r.fails)]]));
  const ledger = () => db.prepare("SELECT silver_delta AS s, note FROM econ_ledger WHERE holder = ? AND kind = 'broom' ORDER BY id").all(holder).map((r) => [Number(r.s), String(r.note)]);
  let n = 0;
  const ask = async (msg) => {
    const req = `wire-test-${String(++n).padStart(4, '0')}`;
    await sleep(550); // the server takes 2 broom frames a second from one connection
    sock.send({ ...msg, req });
    return frame(sock, (m) => m.t === 'broom_result' && m.req === req, `answer to ${msg.t}`);
  };

  // the hello: cfg, then the state of an account with nothing but the starter
  sock.send({ t: 'broom_hello' });
  const first = await frame(sock, (m) => m.t === 'broom_state', 'the first state');
  assert.equal(first.ok, true);
  assert.equal(first.eq, 'pine');
  assert.deepEqual(first.owned, {});

  // without the finds: refused, nothing charged (the account's welcome Wolf Bucks would cover the 15)
  const start = wb();
  assert.ok(start >= 15, `a new account starts with Wolf Bucks (${start})`);
  const noFinds = await ask({ t: 'broom_up', wood: 'pine', lv: 0, fails: 0, kind: 'cone' });
  assert.equal(noFinds.ok, false);
  assert.equal(noFinds.code, 'no_finds');
  assert.equal(wb(), start);
  assert.deepEqual(ledger(), []);

  // finds into the hunt's own bag, Wolf Bucks through the economy's admin grant
  assert.ok(hub.hunt.returnItems(conn, 'leaf', 20) && hub.hunt.returnItems(conn, 'cone', 10), 'the hunt bag took the seed');
  assert.equal(adjust(year.store, econ.store, holder, { silver: 400 }, 'test seed').ok, true);
  const seeded = wb();

  // a purchase: 150 Wolf Bucks and 12 leaves
  const aspen = priceOf('aspen');
  const buy = await ask({ t: 'broom_buy', wood: 'aspen' });
  assert.equal(buy.ok, true, JSON.stringify(buy));
  assert.equal(wb(), seeded - aspen.wb);
  assert.equal(finds('leaf'), 20 - aspen.finds);
  assert.deepEqual(rows().aspen, [0, 0]);

  // a press that goes up: the step's price and finds, one ledger row whose note carries the roll
  const a0 = attemptOf('aspen', 0, 0);
  const up = await ask({ t: 'broom_up', wood: 'aspen', lv: 0, fails: 0, kind: a0.kind });
  assert.equal(up.ok, true, JSON.stringify(up));
  assert.equal(up.outcome, 'up');
  assert.equal(wb(), seeded - aspen.wb - a0.wb);
  assert.equal(finds('leaf'), 20 - aspen.finds - a0.finds);
  assert.deepEqual(rows().aspen, [1, 0]);

  // a press that misses: charged all the same, the level stays, one miss counted
  rolls.push(9999, 9999);
  const a1 = attemptOf('aspen', 1, 0);
  const stay = await ask({ t: 'broom_up', wood: 'aspen', lv: 1, fails: 0, kind: a1.kind });
  assert.equal(stay.ok, true, JSON.stringify(stay));
  assert.equal(stay.outcome, 'stay');
  assert.equal(wb(), seeded - aspen.wb - a0.wb - a1.wb);
  assert.equal(finds('leaf'), 20 - aspen.finds - a0.finds - a1.finds);
  assert.deepEqual(rows().aspen, [1, 1]);

  // what the player was shown is no longer true: refused, nothing taken
  const before = { wb: wb(), leaf: finds('leaf') };
  const stale = await ask({ t: 'broom_up', wood: 'aspen', lv: 1, fails: 0, kind: a1.kind });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'stale');
  assert.deepEqual({ wb: wb(), leaf: finds('leaf') }, before);

  // the ledger: one row per charge, each negative, the notes name what happened; the wallet equals its ledger
  const led = ledger();
  assert.deepEqual(led.map((r) => r[0]), [-aspen.wb, -a0.wb, -a1.wb]);
  assert.equal(led[0][1], 'buy aspen');
  assert.match(led[1][1], /^up aspen 0 up /);
  assert.match(led[2][1], /^up aspen 1 stay /);
  assert.deepEqual(econ.store.checkInvariants(), []);
});
