// UNR Verification Chest end-to-end tests over real sockets, real chat.sqlite, and real year.sqlite:
// - UNR_CHEST=1 switch (off grants nothing; on grants once per UNR e-mail hash)
// - verified account gets one chest.unr once (also after delete + re-register)
// - unverified (guest + open-signup non-UNR) gets none and cannot open or wear UNR items (including crafted frames)
// - retroactive grant for an already-verified account from a pre-release chat.sqlite (including full-bag Pending)
// - late UNR verification delivers the chest live without double-granting
// - opening chest.unr -> 4 bound wear items in Bag, wearable & broadcast to viewers; cannot list/sell on Market or counter
// - legacy look.outfit = 'unr' keeps working for verified accounts and stays clamped for unverified accounts
// - crash/fault resilience on pending/redeem; econ invariants stay clean everywhere
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import WebSocket from 'ws';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';
import { FLAG_GROUNDED, PROTOCOL_VERSION } from '../../shared/protocol.js';
import { MARKET_PLACE, OWNER_ANSWERS, SLOTS_PER_PAGE } from '../../shared/econ.js';
import { UNR_ACC_IDS, UNR_CHEST_ID, UNR_COLORS, UNR_WEAR } from '../../shared/econ-unr.js';
import { loadYearCampus } from '../year/campus.js';
import { bootYearEcon } from '../econ/boot.js';
import { isUnrChestEnabled } from './index.js';
import { LEDGER_KINDS } from './store.js';
import { run as runAdminCli } from '../admin/cli.js';

const campus = loadYearCampus();
const T0 = 1_765_000_000_000;
const LOOK = {
  skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0xa63a2b, bottom: 0x465a73,
  shoes: 0x242830, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let reqSeq = 0;
const newReq = () => `uc${String(++reqSeq).padStart(8, '0')}`;

async function until(fn, timeoutMs = 8000, msg = 'condition') {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(10);
  }
  throw new Error(`timeout waiting for ${msg}`);
}

function connectClient(url, opts = {}) {
  const { look = LOOK, auth, tabId } = opts;
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const inbox = [];
    const client = {
      ws, inbox, id: null, seq: 1, yearState: null, econ: null, authAccount: null,
      send(obj) { ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj)); },
      all(pred) { return inbox.filter(pred); },
      result(req) { return until(() => inbox.find((m) => m.t === 'econ_result' && m.req === req), 8000, `econ_result ${req}`); },
      close() { return new Promise((r) => { if (ws.readyState === 3) return r(); ws.once('close', r); ws.close(); }); },
    };
    ws.on('open', () => ws.send(JSON.stringify({
      t: 'hello', v: PROTOCOL_VERSION, look, level: 1,
      ...(auth ? { auth } : {}),
      ...(tabId ? { tabId } : {}),
    })));
    ws.on('message', (data, isBin) => {
      if (isBin) return;
      const m = JSON.parse(data.toString('utf8'));
      inbox.push(m);
      if (m.t === 'welcome') { client.id = m.id; resolve(client); }
      if (m.t === 'year_state') client.yearState = m;
      if (m.t === 'econ_state') client.econ = m;
      if (m.t === 'auth' && m.state === 'signed_in') client.authAccount = m.account;
      if (m.t === 'auth' && m.state === 'signed_out') client.authAccount = null;
    });
    ws.on('error', reject);
  });
}

async function startStack(t, { dir = null, env = {}, t0 = T0 } = {}) {
  const ownDir = !dir;
  const dataDir = dir || mkdtempSync(path.join(tmpdir(), 'unr-chest-'));
  if (ownDir) t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  let clock = t0;
  const fullEnv = {
    PORT: '0', HOST: '127.0.0.1', QUIET: '1', DATA_DIR: dataDir,
    AUTH_ENABLED: '1', AUTH_DEV_ECHO: '1', MAIL_MODE: 'dev', AMBIENT_CHAT: '0',
    OPEN_SIGNUP: '1', VERIFIED_BADGE: '1', STUDENT_GATE: '1', ONBOARD_ENABLED: '1',
    YEAR_ENABLED: '1', ECON_ENABLED: '1', ECON_MARKET: '1', WARDROBE_ENABLED: '1', UNR_CHEST: '1',
    ...env,
  };
  const cfg = loadConfig(fullEnv);
  const srv = await createPresenceServer(cfg, { huntModule: false, ambientModule: false, simModule: false, now: () => clock });
  clearInterval(srv.hub._tickTimer);
  const { year, econ } = bootYearEcon(srv.hub, fullEnv, {
    yearOpts: { force: true, dbFile: path.join(dataDir, 'year.sqlite'), campus, now: () => clock, classDurationMs: 0, classCooldownMs: 0 },
    econOpts: { now: () => clock },
  });
  const ctx = {
    dir: dataDir, srv, hub: srv.hub, year, econ, clients: [],
    get clock() { return clock; },
    advance(ms) { clock += ms; for (const c of srv.hub.conns.values()) c.lastMsgAt = clock; },
    conn(c) { return srv.hub.conns.get(c.id); },
    chatStore() { return srv.hub.chat._internals.store; },
    async client(opts) { const c = await connectClient(srv.url, opts); ctx.clients.push(c); return c; },
    async stop() {
      for (const c of ctx.clients) await c.close();
      srv.hub.econHeld?.stop?.();
      econ?.close();
      year?.close();
      await srv.stop();
    },
  };
  return ctx;
}

async function hello(ctx, c) {
  c.send({ t: 'year_hello' });
  await until(() => c.yearState, 8000, 'year_state');
  const h = await until(() => ctx.year.holderIdOf(ctx.conn(c)), 8000, 'holder');
  const prev = c.econ;
  c.send({ t: 'econ_hello' });
  await until(() => c.econ && c.econ !== prev, 8000, 'econ_state');
  return h;
}

async function signIn(ctx, c, email) {
  c.send({ t: 'auth_start', email, terms: TERMS_VERSION, age: true });
  const sent = await until(() => c.inbox.findLast((m) => m.t === 'auth' && m.state === 'code_sent'), 8000, 'code_sent');
  c.send({ t: 'auth_code', email, code: sent.code, terms: TERMS_VERSION, age: true });
  const ok = await until(() => c.inbox.findLast((m) => m.t === 'auth' && m.state === 'signed_in'), 8000, 'signed_in');
  ctx.hub.tickOnce();
  const prevRev = c.econ?.rev ?? -1;
  c.send({ t: 'year_hello' });
  await until(() => ctx.year.store.holderOfPid?.(ok.account.pid) || ctx.year.holderIdOf(ctx.conn(c)), 8000, 'account holder');
  const h = Number(ctx.year.store.account(ok.account.pid).id);
  await until(() => ctx.year.holderIdOf(ctx.conn(c)) === h, 8000, 'bound to account');
  c.send({ t: 'econ_hello' });
  await until(() => c.econ && (c.econ.rev !== prevRev || c.inbox.filter((m) => m.t === 'econ_state').length > 0), 8000, 'econ_state after sign-in');
  // wait for fresh econ_state matching account holder
  const afterMark = c.inbox.length;
  c.send({ t: 'econ_hello' });
  await until(() => c.inbox.slice(afterMark).some((m) => m.t === 'econ_state'), 8000, 'fresh econ_state');
  return { pid: ok.account.pid, token: ok.token, holderId: h };
}

async function sendEcon(ctx, c, msg) {
  ctx.advance(250);
  const req = msg.req || newReq();
  c.send({ ...msg, req });
  return c.result(req);
}

async function walkTo(ctx, c, x, z) {
  ctx.advance(2500);
  c.send({ t: 'tp', to: [x - 10, z] });
  await sleep(20);
  c.send({ t: 's', p: [x - 10, 0, z, 0, 0, FLAG_GROUNDED], seq: ++c.seq });
  await sleep(20);
  ctx.hub.tickOnce();
  for (let i = 1; i <= 5; i++) {
    ctx.advance(400);
    c.send({ t: 's', p: [x - 10 + i * 2, 0, z, 0, 3.6, FLAG_GROUNDED], seq: ++c.seq });
    await sleep(15);
    ctx.hub.tickOnce();
  }
}

const clean = (ctx) => assert.deepEqual(ctx.econ.store.checkInvariants(), [], 'econ invariants must be clean');
const unrChestLedger = (ctx, h) => ctx.year.store.db
  .prepare("SELECT item_kind, qty_delta, silver_delta, pass_delta FROM econ_ledger WHERE holder = ? AND kind = 'unr_chest'")
  .all(h)
  .map((r) => ({ itemKind: r.item_kind, qty: Number(r.qty_delta), silver: Number(r.silver_delta), pass: Number(r.pass_delta) }));

test('switch: UNR_CHEST is off by default; when off, verified account gets no chest while pending flag waits for UNR_CHEST=1', async (t) => {
  assert.equal(isUnrChestEnabled({}), false);
  assert.equal(isUnrChestEnabled({ UNR_CHEST: '0' }), false);
  assert.equal(isUnrChestEnabled({ UNR_CHEST: '1' }), true);
  assert.ok(LEDGER_KINDS.includes('unr_chest'));

  const dir = mkdtempSync(path.join(tmpdir(), 'unr-chest-sw-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const off = await startStack(t, { dir, env: { UNR_CHEST: '0' } });
  let pid;
  try {
    const c = await off.client();
    await hello(off, c);
    const s = await signIn(off, c, 'switch-user@unr.edu');
    pid = s.pid;
    assert.equal(c.econ.items.some((i) => i.kind === UNR_CHEST_ID), false, 'UNR_CHEST=0 grants no chest');
    assert.equal(unrChestLedger(off, s.holderId).length, 0);
    assert.equal(off.chatStore().hasUnrChestPending(pid), true, 'flag stays pending while switch is off');
    clean(off);
  } finally { await off.stop(); }

  // Flip UNR_CHEST=1: next sign-in delivers the chest once.
  const on = await startStack(t, { dir, env: { UNR_CHEST: '1' } });
  try {
    const c = await on.client();
    await hello(on, c);
    const s = await signIn(on, c, 'switch-user@unr.edu');
    assert.equal(s.pid, pid);
    const chests = c.econ.items.filter((i) => i.kind === UNR_CHEST_ID);
    assert.equal(chests.length, 1);
    assert.equal(chests[0].bound, true);
    assert.equal(chests[0].qty, 1);
    assert.deepEqual(unrChestLedger(on, s.holderId), [{ itemKind: UNR_CHEST_ID, qty: 1, silver: 0, pass: 0 }]);
    assert.equal(on.chatStore().hasUnrChestPending(pid), false);
    clean(on);
  } finally { await on.stop(); }
});

test('verified account gets one chest once, also after delete + re-register with the same UNR e-mail', async (t) => {
  const ctx = await startStack(t);
  try {
    const c1 = await ctx.client();
    await hello(ctx, c1);
    const s1 = await signIn(ctx, c1, 'wolfpack@nevada.unr.edu');
    assert.equal(c1.econ.items.filter((i) => i.kind === UNR_CHEST_ID).length, 1);
    assert.equal(unrChestLedger(ctx, s1.holderId).length, 1);
    assert.equal(ctx.chatStore().hasUnrChestPending(s1.pid), false);

    // Repeat econ_hello: still exactly 1 chest.
    c1.send({ t: 'econ_hello' });
    await sleep(40);
    assert.equal(ctx.econ.store.stateOf(s1.holderId).items.filter((i) => i.kind === UNR_CHEST_ID).length, 1);
    assert.equal(unrChestLedger(ctx, s1.holderId).length, 1);
    clean(ctx);

    // Delete account + forget in YEAR/ECON, then re-register with the exact same UNR email.
    await c1.close();
    ctx.chatStore().deleteAccount(s1.pid, 'self');
    ctx.year.forget(s1.pid);

    const c2 = await ctx.client();
    await hello(ctx, c2);
    const s2 = await signIn(ctx, c2, 'wolfpack@nevada.unr.edu');
    assert.notEqual(s2.pid, s1.pid, 'fresh account created');
    assert.equal(ctx.chatStore().hasUnrChestPending(s2.pid), false, 'unr_chest_claims prevents second grant');
    assert.equal(c2.econ.items.filter((i) => i.kind === UNR_CHEST_ID).length, 0, 'no second chest after re-register');
    assert.equal(unrChestLedger(ctx, s2.holderId).length, 0);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('retroactive grant: an account verified before this release (pre-migration chat.sqlite) gets chest.unr once on next sign-in, and Pending works on a full Bag', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'unr-chest-retro-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // First boot once to establish hash salt, sign in as a UNR user, then roll chat.sqlite back to pre-release schema
  // (account already has unr=1, unr_welcome_granted=1, unr_welcome_pending=0, and NO unr_chest_* columns or table).
  let existingPid;
  let existingToken;
  const boot1 = await startStack(t, { dir, env: { UNR_CHEST: '0' } });
  try {
    const c = await boot1.client();
    await hello(boot1, c);
    const s = await signIn(boot1, c, 'can@unr.edu');
    existingPid = s.pid;
    existingToken = s.token;
    // Fill all 45 slots of page I so we also verify full-Bag Pending delivery.
    for (let i = 0; i < SLOTS_PER_PAGE; i++) {
      boot1.econ.store.grant(s.holderId, 'wear.top.sierra-dusk', 1, { ledgerKind: 'admin', system: true });
    }
    assert.equal(boot1.econ.store.stateOf(s.holderId).items.filter((x) => x.place === 'bag').length, SLOTS_PER_PAGE);
    clean(boot1);
  } finally { await boot1.stop(); }

  // Strip the new columns/table from chat.sqlite so it matches a live release-81 database verbatim.
  {
    const db = new DatabaseSync(path.join(dir, 'chat.sqlite'));
    db.exec('DROP TABLE IF EXISTS unr_chest_claims');
    db.exec('ALTER TABLE accounts DROP COLUMN unr_chest_pending');
    db.exec('ALTER TABLE accounts DROP COLUMN unr_chest_granted');
    db.prepare('UPDATE accounts SET unr = 1, unr_welcome_pending = 0, unr_welcome_granted = 1 WHERE pid = ?').run(existingPid);
    db.close();
  }

  // Boot the new release with UNR_CHEST=1: startup backfill flags existingPid; reconnecting with existing token delivers it!
  const boot2 = await startStack(t, { dir, env: { UNR_CHEST: '1' } });
  try {
    assert.equal(boot2.chatStore().hasUnrChestPending(existingPid), true, 'backfillUnrChest flagged pre-existing UNR account');
    const c = await boot2.client({ auth: existingToken });
    await until(() => c.authAccount?.pid === existingPid, 8000, 'resumed session');
    const h = await hello(boot2, c);
    const chests = c.econ.items.filter((i) => i.kind === UNR_CHEST_ID);
    assert.equal(chests.length, 1, 'retroactive chest delivered on next sign-in/settle');
    assert.equal(chests[0].place, 'pending', 'full Bag falls back safely to Pending');
    assert.equal(chests[0].bound, true);
    assert.deepEqual(unrChestLedger(boot2, h), [{ itemKind: UNR_CHEST_ID, qty: 1, silver: 0, pass: 0 }]);
    assert.equal(boot2.chatStore().hasUnrChestPending(existingPid), false);
    clean(boot2);
  } finally { await boot2.stop(); }

  // Restart a third time: never double-granted.
  const boot3 = await startStack(t, { dir, env: { UNR_CHEST: '1' } });
  try {
    assert.equal(boot3.chatStore().hasUnrChestPending(existingPid), false);
    const c = await boot3.client({ auth: existingToken });
    await until(() => c.authAccount?.pid === existingPid, 8000, 'resumed session 3');
    const h = await hello(boot3, c);
    assert.equal(c.econ.items.filter((i) => i.kind === UNR_CHEST_ID).length, 1);
    assert.equal(unrChestLedger(boot3, h).length, 1);
    clean(boot3);
  } finally { await boot3.stop(); }
});

test('open chest -> 4 bound wear items in Bag, wearable & broadcast to everyone, cannot list on Market or sell at counter', async (t) => {
  const ctx = await startStack(t);
  try {
    const viewer = await ctx.client();
    await hello(ctx, viewer);

    const c = await ctx.client();
    await hello(ctx, c);
    const { holderId } = await signIn(ctx, c, 'varsity@unr.edu');

    // Make account eligible to list on Market (level >= 5, age >= 48h, >= 10 tasks, Wolf Bucks for fees) so we prove
    // refusal is strictly not_tradeable, not an account-eligibility gate.
    ctx.year.store.db.prepare('UPDATE holders SET total_xp = 10000, created = ? WHERE id = ?').run(T0 - 10 * 86_400_000, holderId);
    ctx.year.store.db.prepare('UPDATE econ_wallet SET tasks_done = 20 WHERE holder = ?').run(holderId);
    ctx.econ.store.grant(holderId, 'book.math', 1, { ledgerKind: 'admin', silver: 5000, system: true });

    const chest = ctx.econ.store.stateOf(holderId).items.find((i) => i.kind === UNR_CHEST_ID);
    assert.ok(chest, 'chest.unr present in Bag');
    assert.equal(chest.place, 'bag');
    assert.equal(chest.bound, true);

    // Cannot list chest.unr on Market or sell at counter.
    await walkTo(ctx, c, MARKET_PLACE.x, MARKET_PLACE.z);
    const listChest = await sendEcon(ctx, c, { t: 'econ_mkt_list', itemId: chest.id, qty: 1, unit: 100 });
    assert.deepEqual([listChest.ok, listChest.code], [false, 'not_tradeable']);

    // Open chest.unr -> 4 bound wear items in Bag.
    const opened = await sendEcon(ctx, c, { t: 'econ_use', itemId: chest.id });
    assert.equal(opened.ok, true, opened.code);
    assert.equal(opened.bound, true);
    assert.deepEqual(opened.opened, UNR_WEAR.map((w) => ({ kind: w.id, qty: 1 })));

    const bagUnr = ctx.econ.store.stateOf(holderId).items.filter((i) => UNR_WEAR.some((w) => w.id === i.kind));
    assert.equal(bagUnr.length, 4);
    for (const it of bagUnr) {
      assert.equal(it.place, 'bag');
      assert.equal(it.bound, true, `${it.kind} must be bound`);
      assert.equal(it.qty, 1);
      // Cannot list any of the 4 wear items on Market.
      const rList = await sendEcon(ctx, c, { t: 'econ_mkt_list', itemId: it.id, qty: 1, unit: 500 });
      assert.deepEqual([rList.ok, rList.code], [false, 'not_tradeable'], `${it.kind} not listable`);
    }

    // Cannot browse Market filtered by UNR wear kinds.
    const rBrowse = await sendEcon(ctx, c, { t: 'econ_mkt_query', kinds: [UNR_WEAR[0].id] });
    assert.deepEqual([rBrowse.ok, rBrowse.code], [false, 'bad_args']);

    // Walk to the Joe bookstore counter: cannot sell any UNR wear item or chest.unr there.
    const joe = campus.placeByName.get(OWNER_ANSWERS.marketPlace.toLowerCase());
    await walkTo(ctx, c, joe.x, joe.z);
    // Position viewer nearby so interest management marks `c` as known to `viewer`.
    await walkTo(ctx, viewer, joe.x + 1, joe.z);
    await until(
      () => viewer.inbox.some((m) => m.t === 'join' && m.id === c.id),
      8000,
      'viewer initially discovers c',
    );
    for (const kind of [UNR_CHEST_ID, ...UNR_WEAR.map((w) => w.id)]) {
      const rSell = await sendEcon(ctx, c, { t: 'econ_counter_sell', kind, qty: 1 });
      assert.deepEqual([rSell.ok, rSell.code], [false, 'bad_args'], `${kind} cannot be sold at counter`);
    }

    // Equip all 4 UNR wear items from Bag -> worn + look colours + look.acc broadcast to viewer.
    viewer.inbox.length = 0;
    for (const it of bagUnr) {
      const wRes = await sendEcon(ctx, c, { t: 'econ_use', itemId: it.id });
      assert.equal(wRes.ok, true, `wear ${it.kind}: ${wRes.code}`);
    }
    const conn = ctx.conn(c);
    assert.equal(conn.look.top, UNR_COLORS.blue);
    assert.equal(conn.look.bottom, UNR_COLORS.navy);
    assert.equal(conn.look.shoes, UNR_COLORS.white);
    assert.deepEqual(conn.look.acc, [...UNR_ACC_IDS].sort());

    const viewerJoin = await until(
      () => viewer.inbox.findLast((m) => m.t === 'join' && m.id === c.id && Array.isArray(m.look?.acc) && m.look.acc.length === 4),
      8000,
      'viewer sees full UNR outfit',
    );
    assert.deepEqual(viewerJoin.look.acc, [...UNR_ACC_IDS].sort());
    assert.equal(viewerJoin.look.top, UNR_COLORS.blue);
    assert.equal(viewerJoin.look.bottom, UNR_COLORS.navy);
    assert.equal(viewerJoin.look.shoes, UNR_COLORS.white);

    // Sign out immediately strips UNR accessories from conn.look.
    c.send({ t: 'auth_logout' });
    await until(() => c.authAccount === null, 8000, 'signed out');
    assert.equal(conn.look.acc, undefined, 'sign-out strips UNR look.acc immediately');
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('unverified accounts and guests get no chest, cannot open/wear UNR items, crafted look frames are clamped, and legacy look.outfit=unr still works', async (t) => {
  const ctx = await startStack(t);
  try {
    // 1. Guest sends crafted hello + look with outfit:'unr' and acc:['unr-cap','unr-top']: clamped!
    const guest = await ctx.client({ look: { ...LOOK, outfit: 'unr', acc: [...UNR_ACC_IDS] } });
    const gHolder = await hello(ctx, guest);
    assert.equal(ctx.conn(guest).look.outfit, undefined);
    assert.equal(ctx.conn(guest).look.acc, undefined);
    assert.equal(guest.econ.items.filter((i) => i.kind === UNR_CHEST_ID).length, 0);

    guest.send({ t: 'look', look: { ...LOOK, outfit: 'unr', acc: ['unr-cap', 'unr-top'] } });
    await sleep(40);
    assert.equal(ctx.conn(guest).look.outfit, undefined);
    assert.equal(ctx.conn(guest).look.acc, undefined);

    // 2. Non-UNR open-signup account gets NO chest, cannot open or wear admin-granted UNR items.
    const nonUnr = await ctx.client();
    await hello(ctx, nonUnr);
    const nu = await signIn(ctx, nonUnr, 'student@gmail.com');
    assert.equal(nonUnr.econ.items.filter((i) => i.kind === UNR_CHEST_ID).length, 0);
    assert.equal(unrChestLedger(ctx, nu.holderId).length, 0);

    // Crafted look from non-UNR account is clamped.
    nonUnr.send({ t: 'look', look: { ...LOOK, outfit: 'unr', acc: [...UNR_ACC_IDS] } });
    await sleep(40);
    assert.equal(ctx.conn(nonUnr).look.outfit, undefined);
    assert.equal(ctx.conn(nonUnr).look.acc, undefined);

    // Even if admin-granted chest.unr and all 4 wear pieces, non-UNR cannot open or wear any of them!
    ctx.econ.store.grant(nu.holderId, UNR_CHEST_ID, 1, { bound: true, bindContents: true, ledgerKind: 'admin', system: true });
    for (const w of UNR_WEAR) {
      ctx.econ.store.grant(nu.holderId, w.id, 1, { bound: true, ledgerKind: 'admin', system: true });
    }
    const granted = ctx.econ.store.stateOf(nu.holderId).items;
    const nuChest = granted.find((i) => i.kind === UNR_CHEST_ID);
    const openRefused = await sendEcon(ctx, nonUnr, { t: 'econ_use', itemId: nuChest.id });
    assert.deepEqual([openRefused.ok, openRefused.code, openRefused.reason], [false, 'no_use', 'unr_only']);

    for (const w of UNR_WEAR) {
      const it = granted.find((i) => i.kind === w.id);
      const wearRefused = await sendEcon(ctx, nonUnr, { t: 'econ_use', itemId: it.id });
      assert.deepEqual([wearRefused.ok, wearRefused.code, wearRefused.reason], [false, 'no_use', 'unr_only'], `${w.id} refused`);
    }
    assert.equal(ctx.conn(nonUnr).look.acc, undefined);

    // Defense in depth: even if a DB row were forced to place='worn' for a non-UNR holder, relook/hello clamps it!
    const capRow = granted.find((i) => i.kind === 'wear.hat.unr-cap');
    ctx.year.store.db.prepare("UPDATE econ_items SET place = 'worn', slot = NULL, wear_slot = 'hat' WHERE id = ?").run(capRow.id);
    nonUnr.send({ t: 'econ_hello' });
    await sleep(40);
    assert.equal(ctx.conn(nonUnr).look.acc, undefined, 'DB-forced worn UNR item still clamped for non-UNR');

    // Guest also refused if given UNR wear item.
    ctx.econ.store.grant(gHolder, 'wear.top.unr-varsity', 1, { bound: true, ledgerKind: 'admin', system: true });
    const gTop = ctx.econ.store.stateOf(gHolder).items.find((i) => i.kind === 'wear.top.unr-varsity');
    const gRefused = await sendEcon(ctx, guest, { t: 'econ_use', itemId: gTop.id });
    assert.deepEqual([gRefused.ok, gRefused.code, gRefused.reason], [false, 'no_use', 'unr_only']);

    // 3. Late UNR verification on nonUnr delivers chest.unr live!
    nonUnr.send({ t: 'unr_verify_start', email: 'late-verify@unr.edu' });
    const vSent = await until(() => nonUnr.inbox.findLast((m) => m.t === 'unr_verify' && m.state === 'code_sent'), 8000, 'unr_verify code_sent');
    nonUnr.send({ t: 'unr_verify_code', email: 'late-verify@unr.edu', code: vSent.code });
    await until(() => nonUnr.inbox.findLast((m) => m.t === 'unr_verify' && m.state === 'verified'), 8000, 'unr_verify verified');
    await until(() => nonUnr.econ.items.filter((i) => i.kind === UNR_CHEST_ID).length === 2, 8000, 'live chest delivered alongside admin chest');
    assert.equal(unrChestLedger(ctx, nu.holderId).length, 1);

    // 4. Legacy look.outfit = 'unr' still works for UNR-verified accounts without regression!
    ctx.advance(2500); // look rate limit is 1 per 2s
    nonUnr.send({ t: 'look', look: { ...LOOK, outfit: 'unr' } });
    await until(() => ctx.conn(nonUnr).look.outfit === 'unr', 8000, 'legacy outfit:unr still works for verified');
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('fault recovery: redeem failure after commit still writes ECON marker and retries without double-granting', async (t) => {
  const ctx = await startStack(t);
  try {
    const origRedeem = ctx.hub.auth.redeemUnrChest;
    let failRedeem = true;
    ctx.hub.auth.redeemUnrChest = (pid) => {
      if (failRedeem) throw new Error('chat.sqlite busy');
      return origRedeem(pid);
    };
    const c = await ctx.client();
    await hello(ctx, c);
    const s = await signIn(ctx, c, 'fault@unr.edu');
    assert.equal(c.econ.items.filter((i) => i.kind === UNR_CHEST_ID).length, 1, 'chest granted despite redeem error');
    assert.equal(unrChestLedger(ctx, s.holderId).length, 1);
    assert.equal(ctx.chatStore().hasUnrChestPending(s.pid), true, 'flag stayed pending after redeem throw');

    failRedeem = false;
    c.send({ t: 'econ_hello' });
    await until(() => !ctx.chatStore().hasUnrChestPending(s.pid), 8000, 'flag redeemed on retry');
    assert.equal(ctx.econ.store.stateOf(s.holderId).items.filter((i) => i.kind === UNR_CHEST_ID).length, 1, 'no second chest on retry');
    assert.equal(unrChestLedger(ctx, s.holderId).length, 1);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('admin CLI `econ unr-chest report` counts verified, got_chest, opened, unopened, pending, wearing with zero PII', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'unr-chest-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cliEnv = { DATA_DIR: dir, USER: 'tester' };
  const cli = (argv) => {
    const out = [];
    const code = runAdminCli(argv, { env: cliEnv, out: (l) => out.push(l) });
    return { code, text: out.join('\n') };
  };

  // Seed one pre-existing UNR account with UNR_CHEST=0 so it sits pending on the next boot.
  let pendingPid;
  const pre = await startStack(t, { dir, env: { UNR_CHEST: '0' } });
  try {
    const c = await pre.client();
    await hello(pre, c);
    pendingPid = (await signIn(pre, c, 'pending-unr@unr.edu')).pid;
  } finally { await pre.stop(); }

  const ctx = await startStack(t, { dir, env: { UNR_CHEST: '1' } });
  let openedPid, unopenedPid, gmailPid;
  try {
    // 1. Non-UNR account (never counted in verified).
    const cG = await ctx.client();
    await hello(ctx, cG);
    gmailPid = (await signIn(ctx, cG, 'outsider@gmail.com')).pid;

    // 2. Verified account that gets the chest and leaves it unopened in Bag.
    const cU = await ctx.client();
    await hello(ctx, cU);
    unopenedPid = (await signIn(ctx, cU, 'unopened@unr.edu')).pid;

    // 3. Verified account that gets the chest, opens it -> 4 bound wear items in Bag, and equips one.
    const cO = await ctx.client();
    await hello(ctx, cO);
    const sO = await signIn(ctx, cO, 'opened@unr.edu');
    openedPid = sO.pid;
    const chest = ctx.econ.store.stateOf(sO.holderId).items.find((i) => i.kind === UNR_CHEST_ID);
    const opened = await sendEcon(ctx, cO, { t: 'econ_use', itemId: chest.id });
    assert.equal(opened.ok, true);
    const cap = ctx.econ.store.stateOf(sO.holderId).items.find((i) => i.kind === 'wear.hat.unr-cap');
    const worn = await sendEcon(ctx, cO, { t: 'econ_use', itemId: cap.id });
    assert.equal(worn.ok, true);

    // Run CLI while server is LIVE (real post-deploy verification path).
    const rLive = cli(['econ', 'unr-chest', 'report']);
    assert.equal(rLive.code, 0, rLive.text);
    assert.match(rLive.text, /^unr-chest: verified=3 got_chest=2 opened=1 unopened=1 pending=1 claims=3$/m);
    assert.match(rLive.text, /^unr-outfit: complete=1 wearing=1$/m);
    assert.match(rLive.text, /^invariants: clean$/m);
    for (const secret of [pendingPid, openedPid, unopenedPid, gmailPid, 'unr.edu', 'gmail.com']) {
      assert.ok(!rLive.text.includes(secret), `report must not leak ${secret}`);
    }
    assert.doesNotMatch(rLive.text, /pid|ip_hash|email/i);

    const rJson = cli(['econ', 'unr-chest', 'report', '--json']);
    assert.equal(rJson.code, 0, rJson.text);
    assert.deepEqual(JSON.parse(rJson.text), {
      verified: 3, gotChest: 2, opened: 1, unopened: 1, pending: 1, claims: 3,
      completeOutfit: 1, wearing: 1, invariantsClean: true, problems: 0,
    });

    // Usage errors return code 2.
    assert.equal(cli(['econ', 'unr-chest']).code, 2);
    assert.equal(cli(['econ', 'unr-chest', 'bogus']).code, 2);
    assert.equal(cli(['econ', 'unr-chest', 'report', '--extra']).code, 2);
    clean(ctx);
  } finally { await ctx.stop(); }

  // Also works with the server stopped.
  const rStopped = cli(['econ', 'unr-chest', 'report']);
  assert.equal(rStopped.code, 0, rStopped.text);
  assert.match(rStopped.text, /^unr-chest: verified=3 got_chest=2 opened=1 unopened=1 pending=1 claims=3$/m);
});
