// ECON player market (server/econ/market.js) over real sockets: the switch, eligibility, every 7.2 rule and code, the 13 race list (two
// tabs, two buyers in one tick, cancel against buy, a resent req after reconnect, sign-in merge, deletion and guest
// prune, ban, expiry into a full bag and Pending), blocks either way, no pid in any frame, readonly and the invariant
// flag, read rate. Every test ends with checkInvariants() empty.
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { FLAG_GROUNDED, PROTOCOL_VERSION } from '../../shared/protocol.js';
import { renoDayKey } from '../../shared/academics.js';
import { COURSE_BOOK_ITEMS, ITEMS, MARKET, MARKET_PLACE, MAX_SILVER, OWNER_ANSWERS, atMarketPlace, listingFee, salesTax } from '../../shared/econ.js';
import { loadYearCampus } from '../year/campus.js';
import { attachYear } from '../year/index.js';
import { attachEcon } from './index.js';
import { marketSection, report, setMarketMode } from './admin.js';

const yearCampus = loadYearCampus();
const HOUR = 3_600_000;
const T0 = 1_700_000_000_000;
const LOOK = {
  skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x1e5288, bottom: 0x465a73,
  shoes: 0x242830, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let reqSeq = 0;
const newReq = () => `mk${String(++reqSeq).padStart(8, '0')}`;

async function until(fn, timeoutMs = 8000, msg = 'condition') {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(10);
  }
  throw new Error(`timeout waiting for ${msg}`);
}

function connectClient(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const inbox = [];
    const client = {
      ws, inbox, id: null, seq: 1, yearState: null, econ: null, cfg: null,
      send(obj) { ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj)); },
      find(pred) { return inbox.find(pred); },
      all(pred) { return inbox.filter(pred); },
      clear() { inbox.length = 0; },
      result(req) { return until(() => inbox.find((m) => m.t === 'econ_result' && m.req === req), 8000, `econ_result ${req}`); },
      next(t, after) {
        const start = after ?? inbox.length;
        return until(() => inbox.slice(start).find((m) => m.t === t), 8000, t);
      },
      close() { return new Promise((r) => { if (ws.readyState === 3) return r(); ws.once('close', r); ws.close(); }); },
    };
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, look: LOOK, level: 1 })));
    ws.on('message', (data, isBin) => {
      if (isBin) return;
      const m = JSON.parse(data.toString('utf8'));
      inbox.push(m);
      if (m.t === 'welcome') { client.id = m.id; resolve(client); }
      if (m.t === 'year_state') client.yearState = m;
      if (m.t === 'econ_state') client.econ = m;
      if (m.t === 'econ_cfg') client.cfg = m;
    });
    ws.on('error', reject);
  });
}

/** A chat store stand-in with the parts the market reads: blocks (owner|target) and bans. */
function fakeChat() {
  const blocks = new Set();
  const bans = new Set();
  return {
    blocks,
    bans,
    throwBan: false,
    accountStatus: () => 'live',
    activeSanction(kind, pid) {
      if (this.throwBan) throw new Error('chat store down');
      return kind === 'ban' && bans.has(pid) ? { until: T0 + 1e12, reason: 'test' } : null;
    },
    q: {
      blockList: { all: (pid) => [...blocks].filter((k) => k.startsWith(`${pid}|`)).map((k) => ({ target: k.split('|')[1] })) },
      blockHas: { get: (a, b) => (blocks.has(`${a}|${b}`) ? { x: 1 } : undefined) },
    },
  };
}

async function startServer({ env = { ECON_MARKET: '1' }, chat = fakeChat() } = {}) {
  let clock = T0;
  const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', QUIET: '1' });
  const srv = await createPresenceServer(cfg, {
    chatModule: false, huntModule: false, ambientModule: false, simModule: false, now: () => clock,
  });
  const year = attachYear(srv.hub, { YEAR_ENABLED: '1', ...env }, {
    force: true, dbFile: ':memory:', campus: yearCampus, now: () => clock, classDurationMs: 0, classCooldownMs: 0,
  });
  const ctx = {
    srv, hub: srv.hub, year, econ: null, chat, clients: [],
    get clock() { return clock; },
    advance(ms) { clock += ms; },
    attach(extraEnv = {}) {
      ctx.econ = attachEcon(srv.hub, { ECON_ENABLED: '1', ...env, ...extraEnv }, { now: () => clock, chatStore: ctx.chat });
      return ctx.econ;
    },
    async client() { const c = await connectClient(srv.url); ctx.clients.push(c); return c; },
    async stop() {
      for (const c of ctx.clients) await c.close();
      srv.hub.econHeld?.stop?.();
      ctx.econ?.close();
      year?.close();
      await srv.stop();
    },
  };
  ctx.attach();
  sendCtx = ctx;
  return ctx;
}

let sendCtx = null;
/**
 * Move the test clock by hours or days. The hub's idle sweep runs on a real timer and compares lastMsgAt with this
 * clock, so a jump would close every tab as idle if a sweep ran before the next frame: refresh lastMsgAt in the same
 * synchronous step.
 */
function jump(ctx, ms) {
  ctx.advance(ms);
  for (const c of ctx.hub.conns.values()) c.lastMsgAt = ctx.clock;
}
async function send(c, msg) {
  sendCtx?.advance(250);
  const req = msg.req || newReq();
  c.send({ ...msg, req });
  return c.result(req);
}

/** A read frame and its answer (econ_mkt_page / _mine / _hist, or an econ_result refusal). */
async function read(c, msg, answer) {
  sendCtx?.advance(600); // reads refill at 2/s
  const start = c.inbox.length;
  c.send(msg);
  return until(() => c.inbox.slice(start).find((m) => m.t === answer || (m.t === 'econ_result' && m.req == null)), 8000, answer);
}

async function hello(ctx, c) {
  c.send({ t: 'year_hello' });
  await until(() => c.yearState, 8000, 'year_state');
  const conn = ctx.hub.conns.get(c.id);
  const holderId = await until(() => ctx.year.holderIdOf(conn), 8000, 'holder');
  const before = c.econ;
  c.send({ t: 'econ_hello' });
  await until(() => c.econ && c.econ !== before, 8000, 'econ_state after hello');
  return holderId;
}

async function moveAndWalk(client, ctx, x, z) {
  ctx.advance(2500);
  client.send({ t: 'tp', to: [x - 10, z] });
  await sleep(25);
  client.send({ t: 's', p: [x - 10, 0, z, 0, 0, FLAG_GROUNDED], seq: ++client.seq });
  await sleep(25);
  ctx.hub.tickOnce();
  for (let i = 1; i <= 5; i++) {
    ctx.advance(400);
    client.send({ t: 's', p: [x - 10 + i * 2, 0, z, 0, 3.6, FLAG_GROUNDED], seq: ++client.seq });
    await sleep(15);
    ctx.hub.tickOnce();
  }
}

const joe = yearCampus.placeByName.get(OWNER_ANSWERS.marketPlace.toLowerCase());
/** Walk on foot to the Market board (MARKET_PLACE), where listing and buying are allowed. */
async function toMarket(ctx, c) {
  await moveAndWalk(c, ctx, MARKET_PLACE.x, MARKET_PLACE.z);
  ctx.advance(1100);
  ctx.hub.tickOnce();
  await until(() => { const p = ctx.hub.conns.get(c.id)?.pos; return p && atMarketPlace(p.x, p.z); }, 8000, 'at the Market board');
}

const db = (ctx) => ctx.year.store.db;
const count = (ctx, sql, ...args) => Number(db(ctx).prepare(sql).get(...args).n);
const store = (ctx) => ctx.econ.store;
const itemsOf = (ctx, h, kind, place) => store(ctx).stateOf(h).items.filter((i) => (!kind || i.kind === kind) && (!place || i.place === place));
const qtyOf = (ctx, h, kind, place) => itemsOf(ctx, h, kind, place).reduce((s, i) => s + i.qty, 0);
const silverOf = (ctx, h) => store(ctx).stateOf(h).silver;
const listing = (ctx, id) => store(ctx).listingById(id);
function clean(ctx) { assert.deepEqual(store(ctx).checkInvariants(), [], 'invariants'); }
function give(ctx, h, kind, qty, silver = 0) {
  const r = store(ctx).grant(h, kind, qty, { ledgerKind: 'admin', silver, system: true });
  assert.equal(r.ok, true, r.code);
}
function makeEligible(ctx, h) {
  // ECON launched before these 48 h old accounts were made, so no welcome Silver muddles the sums.
  db(ctx).prepare("UPDATE econ_meta SET v = ? WHERE k = 'econ_launch_at'").run(String(ctx.clock - 100 * HOUR));
  ctx.year.store.grantDeed(h, 'q:test-level', 5000, 0, ctx.clock);
  db(ctx).prepare('UPDATE holders SET created = ? WHERE id = ?').run(ctx.clock - 49 * HOUR, h);
  db(ctx).prepare('UPDATE econ_wallet SET tasks_done = 10 WHERE holder = ?').run(h);
}

/** A signed-in tab: account pid, eligible to list (unless opts.eligible is false), standing at the Market board. */
async function account(ctx, pid, name, { eligible = true, market: atMarket = true } = {}) {
  const c = await ctx.client();
  const conn = ctx.hub.conns.get(c.id);
  conn.account = { id: pid, pid, displayName: name };
  const h = await hello(ctx, c);
  assert.equal(ctx.year.store.stateOf(h).kind, 'account');
  if (eligible) makeEligible(ctx, h);
  if (atMarket) await toMarket(ctx, c);
  c.send({ t: 'econ_hello' });
  await sleep(30);
  return { c, h, conn, pid, name };
}

/** A second tab of the same account. */
async function secondTab(ctx, a) {
  const c = await ctx.client();
  const conn = ctx.hub.conns.get(c.id);
  conn.account = { id: a.pid, pid: a.pid, displayName: a.name };
  const h = await hello(ctx, c);
  assert.equal(h, a.h);
  return { c, h, conn };
}

/** List qty of the first unbound bag row of a kind through the socket. */
async function listKind(ctx, s, kind, qty, unit) {
  const row = itemsOf(ctx, s.h, kind, 'bag').find((i) => !i.bound);
  assert.ok(row, `a ${kind} row in the bag`);
  return send(s.c, { t: 'econ_mkt_list', itemId: row.id, qty, unit });
}

test('switch: unset/0 keeps the plain ECON answer (bad_args, market false, no market fields); readonly and 1 announce themselves', async () => {
  for (const env of [{}, { ECON_MARKET: '0' }]) {
    const ctx = await startServer({ env });
    try {
      assert.equal(ctx.econ.market, null);
      const c = await ctx.client();
      const h = await hello(ctx, c);
      assert.equal(c.cfg.market, false);
      for (const k of ['mkt', 'soldWhileAway']) assert.equal(Object.hasOwn(c.econ, k), false, k);
      assert.deepEqual(Object.keys(c.econ.caps).sort(), ['bonusLeft', 'counterLeft', 'taskReadyAt']);
      const r = await send(c, { t: 'econ_mkt_list', itemId: 1, qty: 1, unit: 10 });
      assert.deepEqual(r, { t: 'econ_result', req: r.req, ok: false, code: 'bad_args' });
      const before = c.inbox.length;
      c.send({ t: 'econ_mkt_query', page: 0 });
      const q = await until(() => c.inbox.slice(before).find((m) => m.t === 'econ_result'), 8000, 'query refusal');
      assert.deepEqual(q, { t: 'econ_result', req: null, ok: false, code: 'bad_args' });
      assert.ok(h);
      clean(ctx);
    } finally {
      await ctx.stop();
    }
  }
  for (const [v, want] of [['readonly', 'readonly'], ['1', 'on']]) {
    const ctx = await startServer({ env: { ECON_MARKET: v } });
    try {
      const c = await ctx.client();
      await hello(ctx, c);
      assert.equal(c.cfg.market, want);
      assert.equal(ctx.econ.market.mode(), want);
      for (const k of ['mkt', 'soldWhileAway']) assert.ok(Object.hasOwn(c.econ, k), k);
      assert.equal(c.econ.caps.listingsLeft, MARKET.maxOpen);
      assert.deepEqual(c.econ.mkt, { canList: false, why: 'signed_in_only' });
    } finally {
      await ctx.stop();
    }
  }
});

test('eligibility: signed_in_only, level_required, account_too_new, tasks_required, visitor, in that order; a guest cannot trade', async () => {
  const ctx = await startServer();
  try {
    const g = await ctx.client();
    const gh = await hello(ctx, g);
    give(ctx, gh, 'book.nursing', 3, 500);
    await toMarket(ctx, g);
    const gb = itemsOf(ctx, gh, 'book.nursing', 'bag')[0];
    assert.equal((await send(g, { t: 'econ_mkt_list', itemId: gb.id, qty: 1, unit: 20 })).code, 'signed_in_only');

    const s = await account(ctx, 'pid_mk_elig', 'Lark', { eligible: false });
    give(ctx, s.h, 'book.nursing', 3, 500);
    const row = () => itemsOf(ctx, s.h, 'book.nursing', 'bag')[0];
    const tryList = () => send(s.c, { t: 'econ_mkt_list', itemId: row().id, qty: 1, unit: 20 });
    const stateWhy = async () => {
      const before = s.c.econ;
      s.c.send({ t: 'econ_hello' });
      await until(() => s.c.econ !== before, 8000, 'econ_state after hello');
      return s.c.econ.mkt;
    };
    assert.equal((await tryList()).code, 'level_required');
    assert.deepEqual(await stateWhy(), { canList: false, why: 'level_required' });
    ctx.year.store.grantDeed(s.h, 'q:test-level', 5000, 0, ctx.clock);
    assert.equal((await tryList()).code, 'account_too_new');
    assert.deepEqual(await stateWhy(), { canList: false, why: 'account_too_new' });
    db(ctx).prepare('UPDATE holders SET created = ? WHERE id = ?').run(ctx.clock - MARKET.accountAgeMs, s.h);
    assert.equal((await tryList()).code, 'tasks_required');
    db(ctx).prepare('UPDATE econ_wallet SET tasks_done = 9 WHERE holder = ?').run(s.h);
    assert.equal((await tryList()).code, 'tasks_required');
    db(ctx).prepare('UPDATE econ_wallet SET tasks_done = 10 WHERE holder = ?').run(s.h);
    ctx.hub.auth = { canStudy: () => false };
    assert.equal((await tryList()).code, 'visitor');
    assert.deepEqual(await stateWhy(), { canList: false, why: 'visitor' });
    delete ctx.hub.auth;
    assert.deepEqual(await stateWhy(), { canList: true });
    const ok = await tryList();
    assert.equal(ok.ok, true, ok.code);
    assert.deepEqual(Object.keys(ok).sort(), ['fee', 'listingId', 'ok', 'req', 't']);

    // Buying: the guest is refused; a level 4 account too (no age or task rule for buying).
    assert.equal((await send(g, { t: 'econ_mkt_buy', listingId: ok.listingId, qty: 1, expectUnit: 20 })).code, 'signed_in_only');
    const b = await account(ctx, 'pid_mk_elig_b', 'Wren', { eligible: false });
    give(ctx, b.h, 'chest.book', 1, 500);
    assert.equal((await send(b.c, { t: 'econ_mkt_buy', listingId: ok.listingId, qty: 1, expectUnit: 20 })).code, 'level_required');
    ctx.year.store.grantDeed(b.h, 'q:test-level', 5000, 0, ctx.clock);
    const bought = await send(b.c, { t: 'econ_mkt_buy', listingId: ok.listingId, qty: 1, expectUnit: 20 });
    assert.equal(bought.ok, true, bought.code);
    assert.deepEqual(bought.bought, { kind: 'book.nursing', qty: 1, total: 20 });
    clean(ctx);
  } finally {
    delete ctx.hub.auth;
    await ctx.stop();
  }
});

test('list rules: the Market board, worn, bound, chests, quantity, bands at both edges, fee rounding, split rows, Silver for the fee', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_list', 'Heron', { market: false });
    give(ctx, s.h, 'book.nursing', 50, 1000);
    const book = itemsOf(ctx, s.h, 'book.nursing', 'bag')[0];
    // A tab that has not walked yet is refused (must_walk); on foot away from the board, not_at_place.
    const r0 = await send(s.c, { t: 'econ_mkt_list', itemId: book.id, qty: 1, unit: 20 });
    assert.equal(r0.code, 'must_walk');
    assert.equal(r0.place, MARKET_PLACE.id);
    await moveAndWalk(s.c, ctx, joe.x, joe.z);
    const r00 = await send(s.c, { t: 'econ_mkt_list', itemId: book.id, qty: 1, unit: 20 });
    assert.equal(r00.code, 'not_at_place');
    assert.equal(r00.place, MARKET_PLACE.id);
    await toMarket(ctx, s.c);

    // Band edges (books 10..400, common 50..1000, rare 200..20000) and quantity.
    for (const [unit, code] of [[9, 'price_band'], [401, 'price_band'], [0, 'bad_args'], [10.5, 'bad_args'], ['20', 'bad_args']]) {
      const r = await send(s.c, { t: 'econ_mkt_list', itemId: book.id, qty: 1, unit });
      assert.equal(r.code, code, `unit ${unit}`);
    }
    const band = await send(s.c, { t: 'econ_mkt_list', itemId: book.id, qty: 1, unit: 9 });
    assert.deepEqual([band.min, band.max], [10, 400]);
    for (const qty of [0, 51, -1, 1.5, null]) {
      assert.equal((await send(s.c, { t: 'econ_mkt_list', itemId: book.id, qty, unit: 20 })).code, 'bad_args', `qty ${qty}`);
    }
    assert.equal((await send(s.c, { t: 'econ_mkt_list', itemId: 999999, qty: 1, unit: 20 })).code, 'no_item');

    // Fee at the minimum and rounding up: 1 x 10 -> 1; 3 x 34 = 102 -> 2; 50 x 400 = 20000 -> 200.
    const silver0 = silverOf(ctx, s.h);
    const a = await send(s.c, { t: 'econ_mkt_list', itemId: book.id, qty: 1, unit: 10 });
    assert.equal(a.ok, true, a.code);
    assert.equal(a.fee, 1);
    const b = await send(s.c, { t: 'econ_mkt_list', itemId: book.id, qty: 3, unit: 34 });
    assert.equal(b.fee, 2);
    assert.equal(listingFee(3, 34), 2);
    assert.equal(silverOf(ctx, s.h), silver0 - 3);
    // Split: 46 left in the bag row, two listed rows of 1 and 3.
    assert.equal(qtyOf(ctx, s.h, 'book.nursing', 'bag'), 46);
    assert.deepEqual(itemsOf(ctx, s.h, 'book.nursing', 'listed').map((i) => i.qty).sort(), [1, 3]);
    assert.equal(listing(ctx, a.listingId).sellerName, 'Heron');
    assert.equal(listing(ctx, b.listingId).expires, listing(ctx, b.listingId).created + MARKET.expiryMs);
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'list' AND note = ?", s.h, renoDayKey(ctx.clock)), 2);
    // A listed row cannot be listed again, used, destroyed or moved.
    const listedRow = itemsOf(ctx, s.h, 'book.nursing', 'listed')[0];
    assert.equal((await send(s.c, { t: 'econ_mkt_list', itemId: listedRow.id, qty: 1, unit: 20 })).code, 'no_item');
    assert.equal((await send(s.c, { t: 'econ_destroy', itemId: listedRow.id, qty: 1 })).code, 'no_item');
    assert.equal((await send(s.c, { t: 'econ_use', itemId: listedRow.id })).ok, false);

    // Whole row at the band top: 46 x 400 -> fee 184; not enough Silver first.
    const big = itemsOf(ctx, s.h, 'book.nursing', 'bag')[0];
    db(ctx).prepare('UPDATE econ_wallet SET silver = 0 WHERE holder = ?').run(s.h);
    db(ctx).prepare("INSERT INTO econ_ledger (holder, at, kind, silver_delta, note) VALUES (?, ?, 'admin', ?, 'test')").run(s.h, ctx.clock, -(silver0 - 3));
    assert.equal((await send(s.c, { t: 'econ_mkt_list', itemId: big.id, qty: 46, unit: 400 })).code, 'not_enough_silver');
    give(ctx, s.h, 'chest.book', 1, 184);
    const whole = await send(s.c, { t: 'econ_mkt_list', itemId: big.id, qty: 46, unit: 400 });
    assert.equal(whole.ok, true, whole.code);
    assert.equal(whole.fee, 184);
    assert.equal(silverOf(ctx, s.h), 0);
    assert.equal(store(ctx).stateOf(s.h).items.find((i) => i.id === big.id).place, 'listed', 'a whole-row list moves the row');

    // Chests, bound and worn pieces; clothing bands.
    const chest = itemsOf(ctx, s.h, 'chest.book', 'bag')[0];
    assert.equal((await send(s.c, { t: 'econ_mkt_list', itemId: chest.id, qty: 1, unit: 50 })).code, 'not_tradeable');
    store(ctx).grant(s.h, 'book.cse', 2, { ledgerKind: 'admin', bound: true, silver: 1000, system: true });
    const bound = itemsOf(ctx, s.h, 'book.cse', 'bag')[0];
    assert.equal((await send(s.c, { t: 'econ_mkt_list', itemId: bound.id, qty: 1, unit: 50 })).code, 'bound');
    give(ctx, s.h, 'wear.top.sierra-dusk', 2);
    const [w1, w2] = itemsOf(ctx, s.h, 'wear.top.sierra-dusk', 'bag');
    assert.equal((await send(s.c, { t: 'econ_use', itemId: w1.id })).ok, true);
    assert.equal((await send(s.c, { t: 'econ_mkt_list', itemId: w1.id, qty: 1, unit: 100 })).code, 'worn');
    assert.equal((await send(s.c, { t: 'econ_mkt_list', itemId: w2.id, qty: 1, unit: 49 })).code, 'price_band');
    assert.equal((await send(s.c, { t: 'econ_mkt_list', itemId: w2.id, qty: 1, unit: 1001 })).code, 'price_band');
    assert.equal((await send(s.c, { t: 'econ_mkt_list', itemId: w2.id, qty: 2, unit: 50 })).code, 'bad_args');
    assert.equal((await send(s.c, { t: 'econ_mkt_list', itemId: w2.id, qty: 1, unit: 1000 })).ok, true);
    give(ctx, s.h, 'wear.top.tahoe-ember', 1);
    const rare = itemsOf(ctx, s.h, 'wear.top.tahoe-ember', 'bag')[0];
    assert.equal((await send(s.c, { t: 'econ_mkt_list', itemId: rare.id, qty: 1, unit: 20001 })).code, 'price_band');
    assert.equal((await send(s.c, { t: 'econ_mkt_list', itemId: rare.id, qty: 1, unit: 20000 })).fee, 200);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('market place: listing and buying need the player on foot at the Market board; the Joe is not the market; a mounted or just-teleported player is refused; browsing works anywhere; the counter stays at the Joe', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_place_s', 'Plover');
    const b = await account(ctx, 'pid_mk_place_b', 'Godwit');
    give(ctx, s.h, 'book.math-5', 6, 1000);
    give(ctx, b.h, 'chest.book', 1, 1000);
    const book = itemsOf(ctx, s.h, 'book.math-5', 'bag')[0];
    // A course book has the Skill Book band (10..400), the 1 % fee and the 8 % tax.
    for (const unit of [9, 401]) assert.equal((await send(s.c, { t: 'econ_mkt_list', itemId: book.id, qty: 1, unit })).code, 'price_band', `unit ${unit}`);
    const sellerSilver0 = silverOf(ctx, s.h);
    const listed = await send(s.c, { t: 'econ_mkt_list', itemId: book.id, qty: 2, unit: 30 });
    assert.equal(listed.ok, true, listed.code);
    assert.equal(listed.fee, listingFee(2, 30));
    assert.equal(silverOf(ctx, s.h), sellerSilver0 - listingFee(2, 30));

    // At the Joe, on foot: the market is not there (list and buy), the counter is.
    await moveAndWalk(b.c, ctx, joe.x, joe.z);
    await moveAndWalk(s.c, ctx, joe.x, joe.z);
    ctx.advance(1100);
    ctx.hub.tickOnce();
    await until(() => s.c.econ?.atJoe === true, 8000, 'atJoe');
    const atJoeBuy = await send(b.c, { t: 'econ_mkt_buy', listingId: listed.listingId, qty: 1, expectUnit: 30 });
    assert.deepEqual([atJoeBuy.ok, atJoeBuy.code, atJoeBuy.place], [false, 'not_at_place', MARKET_PLACE.id]);
    const atJoeList = await send(s.c, { t: 'econ_mkt_list', itemId: book.id, qty: 1, unit: 30 });
    assert.deepEqual([atJoeList.ok, atJoeList.code, atJoeList.place], [false, 'not_at_place', MARKET_PLACE.id]);
    const sold = await send(s.c, { t: 'econ_counter_sell', kind: 'book.math-5', qty: 1 });
    assert.equal(sold.ok, true, sold.code);
    // Browsing from the Joe (anywhere) still works.
    const q = newReq();
    b.c.send({ t: 'econ_mkt_query', req: q, kinds: ['book.math-5'] });
    const page = await b.c.next('econ_mkt_page', 0);
    assert.equal(page.total, 1);

    // Just outside the board's radius: refused; on its edge: allowed.
    await moveAndWalk(b.c, ctx, MARKET_PLACE.x + MARKET_PLACE.r + 3, MARKET_PLACE.z);
    const out = await send(b.c, { t: 'econ_mkt_buy', listingId: listed.listingId, qty: 1, expectUnit: 30 });
    assert.equal(out.code, 'not_at_place');
    await moveAndWalk(b.c, ctx, MARKET_PLACE.x + MARKET_PLACE.r - 1, MARKET_PLACE.z);
    const buyerSilver0 = silverOf(ctx, b.h);
    const sellerSilver1 = silverOf(ctx, s.h);
    const edge = await send(b.c, { t: 'econ_mkt_buy', listingId: listed.listingId, qty: 1, expectUnit: 30 });
    assert.equal(edge.ok, true, edge.code);
    assert.equal(silverOf(ctx, b.h), buyerSilver0 - 30);
    assert.equal(silverOf(ctx, s.h), sellerSilver1 + 30 - salesTax(1, 30));
    assert.equal(qtyOf(ctx, b.h, 'book.math-5', 'bag'), 1, 'the buyer has the course book, unbound and tradeable');

    // Mounted (on a broom) at the board: must_walk.
    b.conn.meta = { ...(b.conn.meta || {}), broom: true };
    const mounted = await send(b.c, { t: 'econ_mkt_buy', listingId: listed.listingId, qty: 1, expectUnit: 30 });
    assert.deepEqual([mounted.ok, mounted.code, mounted.place], [false, 'must_walk', MARKET_PLACE.id]);
    delete b.conn.meta.broom;

    // Teleported straight onto the board: must_walk until the player has walked.
    ctx.advance(2500);
    s.c.send({ t: 'tp', to: [MARKET_PLACE.x, MARKET_PLACE.z] });
    await sleep(25);
    s.c.send({ t: 's', p: [MARKET_PLACE.x, 0, MARKET_PLACE.z, 0, 0, FLAG_GROUNDED], seq: ++s.c.seq });
    await sleep(25);
    ctx.hub.tickOnce();
    await until(() => { const p = s.conn.pos; return p && atMarketPlace(p.x, p.z); }, 8000, 'teleported onto the board');
    const tp = await send(s.c, { t: 'econ_mkt_list', itemId: book.id, qty: 1, unit: 30 });
    assert.deepEqual([tp.ok, tp.code, tp.place], [false, 'must_walk', MARKET_PLACE.id]);
    await toMarket(ctx, s.c);
    const walked = await send(s.c, { t: 'econ_mkt_list', itemId: book.id, qty: 1, unit: 30 });
    assert.equal(walked.ok, true, walked.code);

    // Cancel works anywhere, as before.
    await moveAndWalk(s.c, ctx, joe.x, joe.z);
    const cancel = await send(s.c, { t: 'econ_mkt_cancel', listingId: walked.listingId });
    assert.equal(cancel.ok, true, cancel.code);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('market browse kinds: exact item ids, ANDed with the other filters, echoed; empty, too many, duplicates, unknown, untradeable or non-array answer bad_args', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_kinds_s', 'Stilt');
    const v = await account(ctx, 'pid_mk_kinds_v', 'Avocet', { market: false });
    give(ctx, s.h, 'book.math-5', 5, 2000);
    give(ctx, s.h, 'book.math', 5, 0);
    give(ctx, s.h, 'book.cse-1', 5, 0);
    for (const [kind, unit] of [['book.math-5', 40], ['book.math', 20], ['book.cse-1', 30]]) {
      const it = itemsOf(ctx, s.h, kind, 'bag')[0];
      const r = await send(s.c, { t: 'econ_mkt_list', itemId: it.id, qty: 2, unit });
      assert.equal(r.ok, true, r.code);
    }
    const query = async (extra) => {
      ctx.advance(600); // browse reads: 2 a second per holder
      const req = newReq();
      const start = v.c.inbox.length;
      v.c.send({ t: 'econ_mkt_query', req, ...extra });
      return until(() => v.c.inbox.slice(start).find((m) => m.t === 'econ_mkt_page' || (m.t === 'econ_result' && m.req === req)), 8000, 'page');
    };
    const two = await query({ kinds: ['book.math-5', 'book.math'] });
    assert.equal(two.t, 'econ_mkt_page');
    assert.deepEqual(two.rows.map((r) => r.kind), ['book.math', 'book.math-5']);
    assert.deepEqual(two.kinds, ['book.math-5', 'book.math']);
    assert.equal(two.total, 2);
    const anded = await query({ kinds: ['book.math-5', 'book.cse-1'], kind: 'book.cse-1' });
    assert.deepEqual(anded.rows.map((r) => r.kind), ['book.cse-1']);
    const none = await query({ kinds: ['book.nres-1'] });
    assert.deepEqual([none.total, none.rows.length], [0, 0]);
    const all = await query({});
    assert.deepEqual([all.total, all.kinds], [3, null]);
    // One more distinct, valid, tradeable id than the bound allows.
    const tooMany = ITEMS.filter((i) => i.tradeable).map((i) => i.id).slice(0, MARKET.maxKinds + 1);
    assert.equal(tooMany.length, MARKET.maxKinds + 1);
    for (const bad of [[], ['book.math', 'book.math'], ['book.nope'], ['chest.book'], ['BOOK.MATH'], 'book.math', { 0: 'book.math' }, [7], tooMany]) {
      const r = await query({ kinds: bad });
      assert.deepEqual([r.t, r.ok, r.code], ['econ_result', false, 'bad_args'], JSON.stringify(bad));
    }
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('market browse frame size: 60 longest tradeable kinds and all 56 course books answer a page; 61 kinds fail kinds validation under 2048 bytes; non-query frames stay capped at 512 bytes', async (t) => {
  const ctx = await startServer({ env: { ECON_MARKET: '1', CREDITS_120: '1' } });
  try {
    assert.equal(ctx.year.store.credits120, true);
    const s = await account(ctx, 'pid_mk_qcap_s', 'Curlew');
    const v = await account(ctx, 'pid_mk_qcap_v', 'Whimbrel', { market: false });
    give(ctx, s.h, 'book.journalism-5', 2, 1000);
    give(ctx, s.h, 'book.math-5', 2, 0);
    for (const [kind, unit] of [['book.journalism-5', 25], ['book.math-5', 35]]) {
      const r = await listKind(ctx, s, kind, 1, unit);
      assert.equal(r.ok, true, r.code);
    }

    const tradeableByLen = ITEMS.filter((i) => i.tradeable).map((i) => i.id)
      .sort((a, b) => b.length - a.length || (a < b ? -1 : 1));
    const longest60 = tradeableByLen.slice(0, MARKET.maxKinds);
    const longest61 = tradeableByLen.slice(0, MARKET.maxKinds + 1);
    const allCourseBooks = COURSE_BOOK_ITEMS.map((i) => i.id);
    assert.equal(longest60.length, 60);
    assert.equal(longest61.length, 61);
    assert.equal(allCourseBooks.length, 56);

    const queryFrame = async (frame) => {
      jump(ctx, 600);
      const start = v.c.inbox.length;
      const raw = JSON.stringify(frame);
      v.c.send(raw);
      const ans = await until(
        () => v.c.inbox.slice(start).find((m) => m.t === 'econ_mkt_page' || (m.t === 'econ_result' && m.req === frame.req)),
        8000,
        'query answer',
      );
      return { ans, bytes: Buffer.byteLength(raw, 'utf8') };
    };

    await t.test('60 longest valid tradeable ids with a 32-char req answer econ_mkt_page with kinds echoed', async () => {
      const req = 'q'.repeat(30) + '60';
      assert.equal(req.length, 32);
      const { ans, bytes } = await queryFrame({ t: 'econ_mkt_query', req, cat: 'book', page: 0, kinds: longest60 });
      assert.ok(bytes > 512 && bytes < 2048, `60-kind query size ${bytes}`);
      assert.equal(ans.t, 'econ_mkt_page');
      assert.deepEqual(ans.kinds, longest60);
      assert.equal(ans.cat, 'book');
      assert.equal(ans.page, 0);
      assert.equal(ans.total, 1);
      assert.deepEqual(ans.rows.map((r) => r.kind), ['book.journalism-5']);
    });

    await t.test('all 56 course books answer a page', async () => {
      const req = 'q'.repeat(30) + '56';
      assert.equal(req.length, 32);
      const { ans, bytes } = await queryFrame({ t: 'econ_mkt_query', req, cat: 'book', page: 0, kinds: allCourseBooks });
      assert.ok(bytes > 512 && bytes < 2048, `56-course-book query size ${bytes}`);
      assert.equal(ans.t, 'econ_mkt_page');
      assert.deepEqual(ans.kinds, allCourseBooks);
      assert.equal(ans.total, 2);
      assert.deepEqual(ans.rows.map((r) => r.kind), ['book.journalism-5', 'book.math-5']);
    });

    await t.test('61 tradeable ids under 2048 bytes reach market validation and answer bad_args', async () => {
      const req = 'q'.repeat(30) + '61';
      assert.equal(req.length, 32);
      const readsBefore = ctx.econ.market.stats.reads;
      const { ans, bytes } = await queryFrame({ t: 'econ_mkt_query', req, cat: 'book', page: 0, kinds: longest61 });
      assert.ok(bytes > 512 && bytes < 2048, `61-kind query size ${bytes}`);
      assert.deepEqual(ans, { t: 'econ_result', req, ok: false, code: 'bad_args' });
      assert.equal(ctx.econ.market.stats.reads, readsBefore + 1, 'refused by validMarketKinds, not frame size');
    });

    await t.test('non-query econ_ frames over 512 bytes and queries over 2048 bytes are refused bad_args', async () => {
      const reqList = newReq();
      const rawList = JSON.stringify({ t: 'econ_mkt_list', req: reqList, itemId: 1, qty: 1, unit: 20, pad: 'x'.repeat(520) });
      assert.ok(Buffer.byteLength(rawList, 'utf8') > 512 && Buffer.byteLength(rawList, 'utf8') < 2048);
      const mktRejBefore = ctx.econ.market.stats.rejected;
      jump(ctx, 600);
      v.c.send(rawList);
      assert.deepEqual(await v.c.result(reqList), { t: 'econ_result', req: reqList, ok: false, code: 'bad_args' });
      assert.equal(ctx.econ.market.stats.rejected, mktRejBefore, 'non-query market frame refused before market handler');

      const reqSort = newReq();
      const rawSort = JSON.stringify({ t: 'econ_sort', req: reqSort, pad: 'x'.repeat(520) });
      assert.ok(Buffer.byteLength(rawSort, 'utf8') > 512 && Buffer.byteLength(rawSort, 'utf8') < 2048);
      jump(ctx, 600);
      v.c.send(rawSort);
      assert.deepEqual(await v.c.result(reqSort), { t: 'econ_result', req: reqSort, ok: false, code: 'bad_args' });

      const reqOver = newReq();
      const rawOver = JSON.stringify({ t: 'econ_mkt_query', req: reqOver, kinds: ['book.math-5'], pad: 'x'.repeat(2050) });
      assert.ok(Buffer.byteLength(rawOver, 'utf8') > 2048 && Buffer.byteLength(rawOver, 'utf8') < 4096);
      const readsBefore = ctx.econ.market.stats.reads;
      jump(ctx, 600);
      v.c.send(rawOver);
      assert.deepEqual(await v.c.result(reqOver), { t: 'econ_result', req: reqOver, ok: false, code: 'bad_args' });
      assert.equal(ctx.econ.market.stats.reads, readsBefore, 'oversized query refused before market handler');
    });

    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('listing_cap: 10 open, then 20 new per Reno day; listingsLeft follows both; a new day resets the daily count', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_cap', 'Ibis');
    give(ctx, s.h, 'book.math', 50, 5000);
    const ids = [];
    const list1 = async () => {
      const r = await listKind(ctx, s, 'book.math', 1, 15);
      if (r.ok) ids.push(r.listingId);
      return r;
    };
    for (let i = 0; i < 10; i++) assert.equal((await list1()).ok, true);
    await until(() => s.c.econ.caps.listingsLeft === 0, 8000, 'listingsLeft 0 at 10 open');
    let r = await list1();
    assert.deepEqual([r.code, r.reason], ['listing_cap', 'open']);
    for (let i = 0; i < 10; i++) assert.equal((await send(s.c, { t: 'econ_mkt_cancel', listingId: ids.shift() })).ok, true);
    await until(() => s.c.econ.caps.listingsLeft === 10, 8000, 'listingsLeft 10 after cancels');
    for (let i = 0; i < 10; i++) assert.equal((await list1()).ok, true, `listing ${11 + i}`);
    for (let i = 0; i < 5; i++) assert.equal((await send(s.c, { t: 'econ_mkt_cancel', listingId: ids.shift() })).ok, true);
    await until(() => s.c.econ.caps.listingsLeft === 0, 8000, 'listingsLeft 0 at 20 today');
    r = await list1();
    assert.deepEqual([r.code, r.reason], ['listing_cap', 'daily']);
    // Fees were never refunded: 20 listings x 1.
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'list_fee'", s.h), 20);
    assert.equal(silverOf(ctx, s.h), 5000 - 20);
    // The next Reno day: 5 open slots left.
    jump(ctx, 24 * HOUR);
    s.c.send({ t: 'econ_hello' });
    await until(() => s.c.econ.caps.listingsLeft === 5, 8000, 'listingsLeft 5 next day');
    await toMarket(ctx, s.c);
    assert.equal((await list1()).ok, true);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('buy: self_buy, price_changed, listing_gone, not_enough_silver, partial buy, tax at the minimum, sold; mine, history, median, sold frame', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_sell', 'Osprey');
    const b = await account(ctx, 'pid_mk_buy', 'Plover');
    give(ctx, s.h, 'book.nursing', 10, 100);
    give(ctx, b.h, 'chest.book', 1, 40);
    const l = await listKind(ctx, s, 'book.nursing', 5, 10);
    assert.equal(l.ok, true, l.code);
    assert.equal((await send(s.c, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 1, expectUnit: 10 })).code, 'self_buy');
    const pc = await send(b.c, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 1, expectUnit: 11 });
    assert.deepEqual([pc.code, pc.unit], ['price_changed', 10]);
    const lg = await send(b.c, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 6, expectUnit: 10 });
    assert.deepEqual([lg.code, lg.qtyLeft], ['listing_gone', 5]);
    assert.equal((await send(b.c, { t: 'econ_mkt_buy', listingId: 987654, qty: 1, expectUnit: 10 })).code, 'listing_gone');
    assert.equal((await send(b.c, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 0, expectUnit: 10 })).code, 'bad_args');
    assert.equal((await send(b.c, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 5, expectUnit: 10 })).code, 'not_enough_silver');

    // Partial buy of 1 at 10: tax max(1, ceil(0.8)) = 1, the seller nets 9.
    const sellerSilver = silverOf(ctx, s.h);
    const sold0 = s.c.inbox.length;
    const p = await send(b.c, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 1, expectUnit: 10 });
    assert.equal(p.ok, true, p.code);
    assert.deepEqual(Object.keys(p).sort(), ['bought', 'ok', 'req', 't']);
    assert.deepEqual(p.bought, { kind: 'book.nursing', qty: 1, total: 10 });
    assert.equal(salesTax(1, 10), 1);
    const frame = await s.c.next('econ_mkt_sold', sold0);
    assert.deepEqual(frame, { t: 'econ_mkt_sold', listingId: l.listingId, kind: 'book.nursing', qty: 1, gross: 10, tax: 1 });
    await until(() => s.c.econ.silver === sellerSilver + 9, 8000, 'seller state after the sale');
    assert.deepEqual(s.c.econ.soldWhileAway, [], 'a sale seen live is not repeated as sold-while-away');
    assert.equal(silverOf(ctx, b.h), 30);
    assert.equal(qtyOf(ctx, b.h, 'book.nursing', 'bag'), 1);
    assert.equal(listing(ctx, l.listingId).qtyLeft, 4);
    assert.equal(itemsOf(ctx, s.h, 'book.nursing', 'listed')[0].qty, 4, 'the listed row shrinks with qty_left');
    // Bought books are unbound and can be listed again by the buyer (with Silver for the fee).
    assert.equal(itemsOf(ctx, b.h, 'book.nursing', 'bag')[0].bound, false);

    // Rest: 3 more at 10 = 30, tax ceil(2.4) = 3; then 1 left -> buy it out: state sold.
    const p2 = await send(b.c, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 3, expectUnit: 10 });
    assert.equal(p2.ok, true, p2.code);
    give(ctx, b.h, 'chest.book', 1, 10);
    const p3 = await send(b.c, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 1, expectUnit: 10 });
    assert.equal(p3.ok, true, p3.code);
    assert.equal(listing(ctx, l.listingId).state, 'sold');
    assert.equal(itemsOf(ctx, s.h, 'book.nursing', 'listed').length, 0);
    assert.equal((await send(b.c, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 1, expectUnit: 10 })).code, 'listing_gone');
    assert.equal((await send(s.c, { t: 'econ_mkt_cancel', listingId: l.listingId })).code, 'listing_gone');
    assert.equal(silverOf(ctx, s.h), sellerSilver + 9 + 27 + 9);

    // Ledger rows (8.1): 3 buy rows on the buyer, 3 sale + 3 sale_tax rows on the seller.
    for (const [h, kind, n] of [[b.h, 'buy', 3], [s.h, 'sale', 3], [s.h, 'sale_tax', 3]]) {
      assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = ? AND listing = ?', h, kind, l.listingId), n, kind);
    }

    const mine = await read(s.c, { t: 'econ_mkt_mine' }, 'econ_mkt_mine');
    assert.deepEqual(mine.open, []);
    assert.deepEqual(mine.recent[0], { id: l.listingId, kind: 'book.nursing', qty: 5, unit: 10, state: 'sold', closedAt: listing(ctx, l.listingId).closedAt });
    const hs = await read(s.c, { t: 'econ_mkt_history', page: 0 }, 'econ_mkt_hist');
    assert.equal(hs.total, 3);
    assert.deepEqual(hs.rows.map((r) => [r.side, r.qty, r.unit, r.tax, r.kind]), [
      ['sale', 1, 10, 1, 'book.nursing'], ['sale', 3, 10, 3, 'book.nursing'], ['sale', 1, 10, 1, 'book.nursing']]);
    const hb = await read(b.c, { t: 'econ_mkt_history' }, 'econ_mkt_hist');
    assert.deepEqual(hb.rows.map((r) => [r.side, r.qty, r.tax]), [['buy', 1, 0], ['buy', 3, 0], ['buy', 1, 0]]);

    // Median of the last sales per kind, on the page.
    const l2 = await listKind(ctx, s, 'book.nursing', 2, 30);
    const page = await read(b.c, { t: 'econ_mkt_query', kind: 'book.nursing', page: 0 }, 'econ_mkt_page');
    assert.equal(page.total, 1);
    assert.deepEqual(page.median, { 'book.nursing': 10 });
    assert.deepEqual(page.rows, [{ id: l2.listingId, kind: 'book.nursing', qty: 2, unit: 30, sellerName: 'Osprey', expires: listing(ctx, l2.listingId).expires, own: false }]);
    const own = await read(s.c, { t: 'econ_mkt_query', cat: 'book', page: 0 }, 'econ_mkt_page');
    assert.equal(own.rows[0].own, true);
    assert.equal((await read(b.c, { t: 'econ_mkt_query', cat: 'hat' }, 'econ_mkt_page')).code, 'bad_args');
    assert.equal((await read(b.c, { t: 'econ_mkt_query', kind: 'chest.book' }, 'econ_mkt_page')).code, 'bad_args');
    assert.equal((await read(b.c, { t: 'econ_mkt_query', page: -1 }, 'econ_mkt_page')).code, 'bad_args');
    ctx.advance(1000);
    const dept = await read(b.c, { t: 'econ_mkt_query', dept: 'nursing', page: 0 }, 'econ_mkt_page');
    assert.equal(dept.total, 1);
    ctx.advance(1000);
    const wear = await read(b.c, { t: 'econ_mkt_query', cat: 'wear', page: 0 }, 'econ_mkt_page');
    assert.equal(wear.total, 0);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('sort and paging: by unit then oldest, 20 per page; expired-but-unswept rows are not shown', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_page', 'Rail', { market: false });
    const t = await account(ctx, 'pid_mk_page2', 'Snipe', { market: false });
    give(ctx, s.h, 'book.math', 50, 1000);
    give(ctx, t.h, 'book.math', 50, 1000);
    const u = await account(ctx, 'pid_mk_page3', 'Scoter', { market: false });
    give(ctx, u.h, 'book.math', 50, 1000);
    const units = [30, 12, 30, 12, 50, 11, 400, 10, 10, 99, 12];
    for (let i = 0; i < 25; i++) {
      const who = [s, t, u][i % 3];
      ctx.advance(10);
      const row = itemsOf(ctx, who.h, 'book.math', 'bag')[0];
      const r = store(ctx).list(who.h, row.id, 1, units[i % units.length], { sellerName: who.name, at: ctx.clock });
      assert.equal(r.ok, true, r.code);
    }
    const viewer = await account(ctx, 'pid_mk_page_v', 'Teal', { market: false });
    const all = store(ctx).marketPage({ page: 0, at: ctx.clock, exclude: [] });
    const p0 = await read(viewer.c, { t: 'econ_mkt_query', page: 0 }, 'econ_mkt_page');
    const p1 = await read(viewer.c, { t: 'econ_mkt_query', page: 1 }, 'econ_mkt_page');
    // total is a row count (25 listings over 2 pages), the same on every page; the filters come back, null when unset.
    assert.equal(all.total, 25);
    assert.equal(p0.total, 25);
    assert.equal(p1.total, 25);
    assert.deepEqual([p0.page, p0.cat, p0.kind, p0.dept], [0, null, null, null]);
    assert.deepEqual([p1.page, p1.cat, p1.kind, p1.dept], [1, null, null, null]);
    const pk = await read(viewer.c, { t: 'econ_mkt_query', cat: 'book', kind: 'book.math', dept: 'math', page: 0 }, 'econ_mkt_page');
    assert.deepEqual([pk.page, pk.cat, pk.kind, pk.dept, pk.total], [0, 'book', 'book.math', 'math', 25]);
    const pw = await read(viewer.c, { t: 'econ_mkt_query', cat: 'wear' }, 'econ_mkt_page');
    assert.deepEqual([pw.page, pw.cat, pw.kind, pw.dept, pw.total, pw.rows], [0, 'wear', null, null, 0, []]);
    assert.equal(p0.rows.length, 20);
    assert.equal(p1.rows.length, all.total - 20);
    const seen = [...p0.rows, ...p1.rows];
    for (let i = 1; i < seen.length; i++) {
      const a = listing(ctx, seen[i - 1].id);
      const b = listing(ctx, seen[i].id);
      assert.ok(a.unit < b.unit || (a.unit === b.unit && a.created <= b.created), `order at ${i}`);
    }
    // History: 21 purchases are 21 rows over 2 pages; total counts rows, not pages.
    give(ctx, viewer.h, 'chest.book', 1, 20000);
    for (const r of [...p0.rows, ...p1.rows].slice(0, 21)) {
      const b = store(ctx).buy(viewer.h, r.id, 1, r.unit, { at: ctx.clock });
      assert.equal(b.ok, true, b.code);
    }
    const h0 = await read(viewer.c, { t: 'econ_mkt_history', page: 0 }, 'econ_mkt_hist');
    const h1 = await read(viewer.c, { t: 'econ_mkt_history', page: 1 }, 'econ_mkt_hist');
    assert.deepEqual([h0.page, h0.total, h0.rows.length], [0, 21, 20]);
    assert.deepEqual([h1.page, h1.total, h1.rows.length], [1, 21, 1]);
    assert.equal(h0.rows[0].at >= h1.rows[0].at, true, 'newest first');
    const after = await read(viewer.c, { t: 'econ_mkt_query', page: 0 }, 'econ_mkt_page');
    assert.equal(after.total, 4, '25 listings of 1, 21 sold');
    // Past expiry, before the sweep: hidden from the page, and a buy answers listing_gone.
    jump(ctx, MARKET.expiryMs + 1);
    const p2 = await read(viewer.c, { t: 'econ_mkt_query', page: 0 }, 'econ_mkt_page');
    assert.equal(p2.total, 0);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('races: two buyers in one tick (one wins, one listing_gone); cancel against buy; two tabs of one holder; a resent req after reconnect', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_race_s', 'Stilt');
    const b1 = await account(ctx, 'pid_mk_race_1', 'Tern');
    const b2 = await account(ctx, 'pid_mk_race_2', 'Knot');
    give(ctx, s.h, 'book.cse', 10, 100);
    give(ctx, b1.h, 'chest.book', 1, 1000);
    give(ctx, b2.h, 'chest.book', 1, 1000);

    // Two buyers, one listing of 3: both ask for 2 in the same tick (frozen clock, back-to-back frames).
    const l = await listKind(ctx, s, 'book.cse', 3, 20);
    ctx.advance(1000);
    const r1 = newReq();
    const r2 = newReq();
    b1.c.send({ t: 'econ_mkt_buy', req: r1, listingId: l.listingId, qty: 2, expectUnit: 20 });
    b2.c.send({ t: 'econ_mkt_buy', req: r2, listingId: l.listingId, qty: 2, expectUnit: 20 });
    const [x, y] = [await b1.c.result(r1), await b2.c.result(r2)];
    assert.deepEqual([x.ok, y.ok].sort(), [false, true]);
    assert.equal((x.ok ? y : x).code, 'listing_gone');
    assert.equal(listing(ctx, l.listingId).qtyLeft, 1);
    clean(ctx);

    // Cancel against buy: whichever lands first wins, the other answers listing_gone.
    const l2 = await listKind(ctx, s, 'book.cse', 2, 20);
    ctx.advance(1000);
    const rc = newReq();
    const rb = newReq();
    s.c.send({ t: 'econ_mkt_cancel', req: rc, listingId: l2.listingId });
    b1.c.send({ t: 'econ_mkt_buy', req: rb, listingId: l2.listingId, qty: 2, expectUnit: 20 });
    const [c1, c2] = [await s.c.result(rc), await b1.c.result(rb)];
    assert.deepEqual([c1.ok, c2.ok].sort(), [false, true]);
    assert.equal((c1.ok ? c2 : c1).code, 'listing_gone');
    assert.ok(['cancelled', 'sold'].includes(listing(ctx, l2.listingId).state));
    clean(ctx);

    // Two tabs of the buyer send the same req: one effect, both get the stored result; the seller's two tabs both
    // get the sold frame.
    const s2 = await secondTab(ctx, s);
    const b1b = await secondTab(ctx, b1);
    const l3 = await listKind(ctx, s, 'book.cse', 2, 25);
    const before = count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'buy' AND listing = ?", l3.listingId);
    assert.equal(before, 0);
    ctx.advance(1000);
    const req = newReq();
    const sa = s.c.inbox.length;
    const sb = s2.c.inbox.length;
    b1.c.send({ t: 'econ_mkt_buy', req, listingId: l3.listingId, qty: 1, expectUnit: 25 });
    b1b.c.send({ t: 'econ_mkt_buy', req, listingId: l3.listingId, qty: 1, expectUnit: 25 });
    const ta = await b1.c.result(req);
    const tb = await b1b.c.result(req);
    assert.equal(ta.ok, true, ta.code);
    assert.deepEqual(tb, ta);
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'buy' AND listing = ?", l3.listingId), 1);
    await s.c.next('econ_mkt_sold', sa);
    await s2.c.next('econ_mkt_sold', sb);
    await sleep(40);
    assert.equal(s.c.all((m) => m.t === 'econ_mkt_sold' && m.listingId === l3.listingId).length, 1, 'one sold frame per tab');

    // Reconnect: the buyer's socket drops before the answer; the same req on a new socket returns the stored result.
    const req2 = newReq();
    b1.c.send({ t: 'econ_mkt_buy', req: req2, listingId: l3.listingId, qty: 1, expectUnit: 25 });
    const first = await b1.c.result(req2);
    assert.equal(first.ok, true);
    await b1.c.close();
    await b1b.c.close();
    const again = await secondTab(ctx, b1);
    again.c.send({ t: 'econ_mkt_buy', req: req2, listingId: l3.listingId, qty: 1, expectUnit: 25 });
    assert.deepEqual(await again.c.result(req2), first);
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'buy' AND listing = ?", l3.listingId), 2);
    assert.equal(listing(ctx, l3.listingId).state, 'sold');
    // A listing resent after a refusal is retried for real (refusals store nothing).
    const rq = newReq();
    const big = itemsOf(ctx, s.h, 'book.cse', 'bag')[0];
    s.c.send({ t: 'econ_mkt_list', req: rq, itemId: big.id, qty: 1, unit: 5 });
    assert.equal((await s.c.result(rq)).code, 'price_band');
    s.c.clear();
    s.c.send({ t: 'econ_mkt_list', req: rq, itemId: big.id, qty: 1, unit: 15 });
    assert.equal((await s.c.result(rq)).ok, true);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('sold while away: an offline seller gets the sales in the next econ_state once, then the list is empty', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_away', 'Gull');
    const b = await account(ctx, 'pid_mk_away_b', 'Avocet');
    give(ctx, s.h, 'book.math', 10, 100);
    give(ctx, b.h, 'chest.book', 1, 500);
    const l = await listKind(ctx, s, 'book.math', 4, 40);
    await s.c.close();
    await until(() => ctx.year.connsOfHolder(s.h).length === 0, 8000, 'seller offline on the server');
    const p1 = await send(b.c, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 1, expectUnit: 40 });
    const p2 = await send(b.c, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 2, expectUnit: 40 });
    assert.equal(p1.ok && p2.ok, true);
    const back = await secondTab(ctx, s);
    const carried = back.c.all((m) => m.t === 'econ_state' && m.soldWhileAway.length);
    assert.equal(carried.length, 1, 'one state carries the sales');
    const st = carried[0];
    assert.deepEqual(st.soldWhileAway.map((r) => [r.listingId, r.kind, r.qty, r.gross, r.tax]), [
      [l.listingId, 'book.math', 1, 40, 4], [l.listingId, 'book.math', 2, 80, 7]]);
    assert.ok(st.soldWhileAway.every((r) => Number.isFinite(r.at)));
    const last = back.c.econ;
    back.c.send({ t: 'econ_hello' });
    await until(() => back.c.econ !== last, 8000, 'next state');
    assert.deepEqual(back.c.econ.soldWhileAway, []);
    assert.equal(back.c.all((m) => m.t === 'econ_state' && m.soldWhileAway.length).length, 1);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('sign-in merge with open listings: the listing stays, merged items arrive bound and cannot be listed', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_merge', 'Curlew');
    give(ctx, s.h, 'book.math', 5, 100);
    const l = await listKind(ctx, s, 'book.math', 2, 30);
    assert.equal(l.ok, true);
    const g = await ctx.client();
    const gh = await hello(ctx, g);
    give(ctx, gh, 'book.cse', 3, 50);
    const conn = ctx.hub.conns.get(g.id);
    conn.account = { id: s.pid, pid: s.pid, displayName: s.name };
    ctx.hub.tickOnce();
    await until(() => ctx.year.holderIdOf(conn) === s.h, 8000, 'merged into the account');
    assert.equal(listing(ctx, l.listingId).state, 'open');
    assert.equal(itemsOf(ctx, s.h, 'book.math', 'listed')[0].qty, 2);
    const merged = itemsOf(ctx, s.h, 'book.cse', 'bag');
    assert.equal(merged.reduce((n, i) => n + i.qty, 0), 3);
    assert.ok(merged.every((i) => i.bound));
    assert.equal((await send(s.c, { t: 'econ_mkt_list', itemId: merged[0].id, qty: 1, unit: 20 })).code, 'bound');
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_listings WHERE seller = ?", gh), 0);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('account deletion and guest prune with open listings: listings removed, items gone, counterparties keep their rows', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_del_s', 'Dunlin');
    const b = await account(ctx, 'pid_mk_del_b', 'Eider');
    give(ctx, s.h, 'book.math', 10, 100);
    give(ctx, b.h, 'chest.book', 1, 500);
    const l = await listKind(ctx, s, 'book.math', 5, 20);
    assert.equal((await send(b.c, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 2, expectUnit: 20 })).ok, true);
    const l2 = await listKind(ctx, s, 'book.math', 1, 20);
    assert.equal((await send(b.c, { t: 'econ_mkt_buy', listingId: l2.listingId, qty: 1, expectUnit: 20 })).ok, true);

    // The buyer is deleted first: the seller's sale rows name a holder that no longer resolves.
    b.conn.account = null;
    ctx.hub.tickOnce();
    assert.equal(ctx.year.forget(b.pid), true);
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ?', b.h), 0);
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'sale'", s.h), 2);
    clean(ctx);

    // Then the seller, with an open listing of 3 left.
    s.conn.account = null;
    ctx.hub.tickOnce();
    assert.equal(ctx.year.forget(s.pid), true);
    const gone = listing(ctx, l.listingId);
    assert.equal(gone.state, 'removed');
    assert.equal(gone.qtyLeft, 3);
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_items WHERE holder = ?', s.h), 0);
    clean(ctx);

    // A guest holding a listing (only possible from the store; the socket refuses guests) is pruned after 60 days.
    const guest = ctx.year.store.createGuest('mk-prune-guest');
    give(ctx, Number(guest.id), 'book.cse', 2, 10);
    const row = itemsOf(ctx, Number(guest.id), 'book.cse', 'bag')[0];
    const gl = store(ctx).list(Number(guest.id), row.id, 2, 15, { sellerName: 'guest', at: ctx.clock });
    assert.equal(gl.ok, true, gl.code);
    ctx.advance(1000);
    assert.ok(ctx.year.store.pruneGuests(ctx.clock) >= 1);
    assert.equal(listing(ctx, gl.listingId).state, 'removed');
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_items WHERE place = 'listed' AND listing = ?", gl.listingId), 0);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('ban: rows hidden at once, buy answers listing_gone, the sweep removes the listings and the items come back', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_ban_s', 'Shag');
    const b = await account(ctx, 'pid_mk_ban_b', 'Smew');
    give(ctx, s.h, 'book.math', 6, 100);
    give(ctx, b.h, 'chest.book', 1, 500);
    const l = await listKind(ctx, s, 'book.math', 3, 20);
    const l2 = await listKind(ctx, s, 'book.math', 2, 25);
    assert.equal((await read(b.c, { t: 'econ_mkt_query', page: 0 }, 'econ_mkt_page')).total, 2);
    ctx.chat.bans.add(s.pid);
    ctx.advance(1000);
    assert.equal((await read(b.c, { t: 'econ_mkt_query', page: 0 }, 'econ_mkt_page')).total, 0);
    assert.equal((await send(b.c, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 1, expectUnit: 20 })).code, 'listing_gone');
    // A ban check that throws hides rows too (fail closed) and the sweep removes nothing on it.
    ctx.chat.bans.delete(s.pid);
    ctx.chat.throwBan = true;
    ctx.advance(1000);
    assert.equal((await read(b.c, { t: 'econ_mkt_query', page: 0 }, 'econ_mkt_page')).total, 0);
    assert.deepEqual(ctx.econ.market.sweep(), { expired: 0, removed: 0 });
    ctx.chat.throwBan = false;
    ctx.chat.bans.add(s.pid);
    const r = ctx.econ.market.sweep();
    assert.deepEqual(r, { expired: 0, removed: 2 });
    for (const id of [l.listingId, l2.listingId]) assert.equal(listing(ctx, id).state, 'removed');
    assert.equal(qtyOf(ctx, s.h, 'book.math', 'bag'), 6);
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'admin' AND note = 'market_removed: ban'", s.h), 2);
    const mine = await read(s.c, { t: 'econ_mkt_mine' }, 'econ_mkt_mine');
    assert.deepEqual(mine.recent.map((x) => x.state), ['removed', 'removed']);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('expiry after 72 h into a full bag and a full Pending; cancel into a full bag; no fee back', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_exp', 'Coot');
    give(ctx, s.h, 'book.math', 7, 100);
    const l = await listKind(ctx, s, 'book.math', 7, 20); // whole row: the bag is empty again
    assert.equal(itemsOf(ctx, s.h, 'book.math', 'bag').length, 0, 'the whole row is listed');
    // Fill the 45 bag slots and more than the 10-row Pending soft cap with single wear pieces.
    give(ctx, s.h, 'wear.top.sierra-dusk', 45 + 12);
    assert.equal(itemsOf(ctx, s.h, null, 'bag').length, 45);
    assert.equal(itemsOf(ctx, s.h, null, 'pending').length, 12);
    jump(ctx, MARKET.expiryMs - 1000);
    assert.deepEqual(ctx.econ.market.sweep(), { expired: 0, removed: 0 });
    ctx.advance(1000);
    const silver = silverOf(ctx, s.h);
    assert.deepEqual(ctx.econ.market.sweep(), { expired: 1, removed: 0 });
    assert.equal(listing(ctx, l.listingId).state, 'expired');
    assert.equal(qtyOf(ctx, s.h, 'book.math', 'pending'), 7, 'into Pending past the soft cap');
    assert.equal(silverOf(ctx, s.h), silver, 'the fee stays spent');
    await until(() => s.c.econ.items.some((i) => i.kind === 'book.math' && i.place === 'pending'), 8000, 'seller state after expiry');
    // Cancel into the full bag: the same.
    const pend = itemsOf(ctx, s.h, 'book.math', 'pending')[0];
    const row = store(ctx).stateOf(s.h).items.find((i) => i.place === 'bag');
    assert.equal((await send(s.c, { t: 'econ_destroy', itemId: row.id, qty: 1 })).ok, true);
    assert.equal((await send(s.c, { t: 'econ_claim_pending', itemId: pend.id })).ok, true);
    const l3 = await listKind(ctx, s, 'book.math', 7, 20);
    assert.equal(l3.ok, true, l3.code);
    give(ctx, s.h, 'wear.top.sierra-dusk', 1);
    assert.equal(itemsOf(ctx, s.h, null, 'bag').length, 45);
    const c = await send(s.c, { t: 'econ_mkt_cancel', listingId: l3.listingId });
    assert.equal(c.ok, true, c.code);
    assert.equal(qtyOf(ctx, s.h, 'book.math', 'pending'), 7);
    assert.equal(listing(ctx, l3.listingId).state, 'cancelled');
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('blocks either way hide rows and stop a buy; no pid or holder id in any market frame', async () => {
  const ctx = await startServer();
  try {
    const v = await account(ctx, 'pid_mk_blk_v', 'Ruff');
    const s1 = await account(ctx, 'pid_mk_blk_1', 'Sora', { market: false });
    const s2 = await account(ctx, 'pid_mk_blk_2', 'Rhea', { market: false });
    const s3 = await account(ctx, 'pid_mk_blk_3', 'Veery', { market: false });
    give(ctx, v.h, 'chest.book', 1, 500);
    const ids = {};
    for (const s of [s1, s2, s3]) {
      give(ctx, s.h, 'book.math', 2, 100);
      const row = itemsOf(ctx, s.h, 'book.math', 'bag')[0];
      ids[s.pid] = store(ctx).list(s.h, row.id, 1, 20, { sellerName: s.name, at: ctx.clock }).listingId;
    }
    ctx.chat.blocks.add(`${v.pid}|${s1.pid}`); // the viewer blocked s1
    ctx.chat.blocks.add(`${s2.pid}|${v.pid}`); // s2 blocked the viewer
    const page = await read(v.c, { t: 'econ_mkt_query', page: 0 }, 'econ_mkt_page');
    assert.deepEqual(page.rows.map((r) => r.sellerName), ['Veery']);
    assert.equal(page.total, 1);
    // s1 and s2 do not see the viewer's listing either.
    give(ctx, v.h, 'book.cse', 1);
    const vrow = itemsOf(ctx, v.h, 'book.cse', 'bag')[0];
    assert.equal((await send(v.c, { t: 'econ_mkt_list', itemId: vrow.id, qty: 1, unit: 30 })).ok, true);
    for (const s of [s1, s2]) {
      ctx.advance(1000);
      const p = await read(s.c, { t: 'econ_mkt_query', page: 0 }, 'econ_mkt_page');
      assert.ok(!p.rows.some((r) => r.sellerName === 'Ruff'), `${s.name} does not see Ruff`);
    }
    for (const s of [s1, s2]) {
      assert.equal((await send(v.c, { t: 'econ_mkt_buy', listingId: ids[s.pid], qty: 1, expectUnit: 20 })).code, 'listing_gone');
    }
    const ok = await send(v.c, { t: 'econ_mkt_buy', listingId: ids[s3.pid], qty: 1, expectUnit: 20 });
    assert.equal(ok.ok, true, ok.code);
    await read(v.c, { t: 'econ_mkt_mine' }, 'econ_mkt_mine');
    ctx.advance(1000);
    await read(v.c, { t: 'econ_mkt_history' }, 'econ_mkt_hist');
    await s3.c.next('econ_mkt_sold', 0);
    // No pid and no holder id field in any econ_* frame any client got.
    const pids = [v, s1, s2, s3].map((x) => x.pid);
    for (const c of ctx.clients) {
      for (const m of c.inbox.filter((x) => typeof x.t === 'string' && x.t.startsWith('econ_'))) {
        const text = JSON.stringify(m);
        for (const p of pids) assert.ok(!text.includes(p), `${m.t} carries a pid`);
        assert.ok(!/"(seller|buyer|holder|holderId|pid|counterparty)"/.test(text), `${m.t} carries an id field: ${text.slice(0, 200)}`);
      }
    }
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('no chat store: no filter and no ban sweep', async () => {
  const ctx = await startServer({ chat: null });
  try {
    const v = await account(ctx, 'pid_mk_nochat_v', 'Pipit', { market: false });
    const s = await account(ctx, 'pid_mk_nochat_s', 'Twite', { market: false });
    give(ctx, s.h, 'book.math', 2, 100);
    const row = itemsOf(ctx, s.h, 'book.math', 'bag')[0];
    assert.equal(store(ctx).list(s.h, row.id, 1, 20, { sellerName: s.name, at: ctx.clock }).ok, true);
    assert.equal((await read(v.c, { t: 'econ_mkt_query', page: 0 }, 'econ_mkt_page')).total, 1);
    assert.deepEqual(ctx.econ.market.sweep(), { expired: 0, removed: 0 });
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('readonly: list and buy answer market_readonly; browse, mine, history and cancel work', async () => {
  const ctx = await startServer({ env: { ECON_MARKET: 'readonly' } });
  try {
    const s = await account(ctx, 'pid_mk_ro_s', 'Brant');
    const b = await account(ctx, 'pid_mk_ro_b', 'Scaup');
    give(ctx, s.h, 'book.math', 4, 100);
    give(ctx, b.h, 'chest.book', 1, 500);
    assert.equal((await listKind(ctx, s, 'book.math', 1, 20)).code, 'market_readonly');
    const row = itemsOf(ctx, s.h, 'book.math', 'bag')[0];
    const l = store(ctx).list(s.h, row.id, 2, 20, { sellerName: s.name, at: ctx.clock });
    assert.equal((await send(b.c, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 1, expectUnit: 20 })).code, 'market_readonly');
    assert.equal((await read(b.c, { t: 'econ_mkt_query', page: 0 }, 'econ_mkt_page')).total, 1);
    assert.equal((await read(s.c, { t: 'econ_mkt_mine' }, 'econ_mkt_mine')).open.length, 1);
    ctx.advance(1000);
    assert.equal((await read(s.c, { t: 'econ_mkt_history' }, 'econ_mkt_hist')).total, 0);
    assert.equal((await send(s.c, { t: 'econ_mkt_cancel', listingId: l.listingId })).ok, true);
    assert.equal(qtyOf(ctx, s.h, 'book.math', 'bag'), 4);
    // The admin's `econ market on` cannot lift the server switch.
    setMarketMode(ctx.year.store, 'on');
    ctx.econ.market.sweep();
    assert.equal(ctx.econ.market.mode(), 'readonly');
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('invariant flag and admin mode force readonly; econ market on after a clean check lifts the flag; cfg follows', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_flag', 'Stint');
    give(ctx, s.h, 'book.math', 4, 100);
    ctx.econ.marketReadonly = true;
    assert.equal((await listKind(ctx, s, 'book.math', 1, 20)).code, 'market_readonly');
    const c0 = s.c.inbox.length;
    ctx.econ.market.sweep();
    await until(() => s.c.inbox.slice(c0).some((f) => f.t === 'econ_cfg' && f.market === 'readonly'), 8000, 'econ_cfg readonly');
    ctx.econ.market.sweep();
    assert.equal(ctx.econ.marketReadonly, true, 'no admin step yet');
    setMarketMode(ctx.year.store, 'on');
    const c1 = s.c.inbox.length;
    ctx.econ.market.sweep();
    assert.equal(ctx.econ.marketReadonly, false);
    await until(() => s.c.inbox.slice(c1).some((f) => f.t === 'econ_cfg' && f.market === 'on'), 8000, 'econ_cfg on');
    assert.equal((await listKind(ctx, s, 'book.math', 1, 20)).ok, true);
    // `econ market readonly` from the admin tool.
    setMarketMode(ctx.year.store, 'readonly');
    assert.equal((await listKind(ctx, s, 'book.math', 1, 20)).code, 'market_readonly');
    setMarketMode(ctx.year.store, 'on');
    // A real invariant break at the hourly check keeps readonly even after `econ market on` until it is clean.
    db(ctx).prepare('UPDATE econ_wallet SET silver = silver + 1 WHERE holder = ?').run(s.h);
    assert.ok(ctx.econ.checkInvariants().length > 0);
    ctx.econ.market.sweep();
    setMarketMode(ctx.year.store, 'on');
    ctx.econ.market.sweep();
    assert.equal(ctx.econ.marketReadonly, true, 'still readonly: invariants not clean');
    db(ctx).prepare('UPDATE econ_wallet SET silver = silver - 1 WHERE holder = ?').run(s.h);
    setMarketMode(ctx.year.store, 'on');
    ctx.econ.market.sweep();
    assert.equal(ctx.econ.marketReadonly, false);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('rates: market reads 2/s per holder (burst 4, shared by tabs); actions share the ECON action bucket', async () => {
  const ctx = await startServer();
  try {
    const a = await account(ctx, 'pid_mk_rate', 'Shrike', { market: false });
    const b = await secondTab(ctx, a);
    ctx.advance(10_000);
    const start = [a.c.inbox.length, b.c.inbox.length];
    for (let i = 0; i < 3; i++) { a.c.send({ t: 'econ_mkt_mine' }); b.c.send({ t: 'econ_mkt_mine' }); }
    const got = (c, i) => c.inbox.slice(start[i]);
    const answersNow = () => [...got(a.c, 0), ...got(b.c, 1)].filter((m) => m.t === 'econ_mkt_mine' || (m.t === 'econ_result' && m.req == null));
    const answers = await until(() => answersNow().length >= 6 && answersNow(), 8000, 'six read answers');
    assert.equal(answers.filter((m) => m.t === 'econ_mkt_mine').length, 4);
    assert.equal(answers.filter((m) => m.code === 'rate').length, 2);
    // Actions: 12 of burst for list/cancel/sort together.
    ctx.advance(10_000);
    const reqs = [];
    for (let i = 0; i < 7; i++) {
      for (const t of ['econ_sort', 'econ_mkt_cancel']) {
        const req = newReq();
        reqs.push(req);
        a.c.send({ t, req, listingId: 1 });
      }
    }
    const results = [];
    for (const req of reqs) results.push(await a.c.result(req));
    assert.equal(results.filter((r) => r.code === 'rate').length, 2);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('shared IP hash: the trade is allowed and flagged; the admin report shows counts and display names, never hashes or pids', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_ip_s', 'Gannet');
    const b = await account(ctx, 'pid_mk_ip_b', 'Booby');
    const o = await account(ctx, 'pid_mk_ip_o', 'Fulmar');
    for (const [x, hash] of [[s, 'hash-campus-wifi'], [b, 'hash-campus-wifi'], [o, 'hash-elsewhere']]) {
      x.conn.meta = x.conn.meta || {};
      x.conn.meta.s2 = { ipHash: hash };
      x.c.send({ t: 'econ_hello' });
    }
    await until(() => count(ctx, 'SELECT COUNT(*) AS n FROM econ_ip') === 3, 8000, 'three IP rows');
    give(ctx, s.h, 'book.math', 10, 100);
    give(ctx, b.h, 'chest.book', 1, 500);
    give(ctx, o.h, 'chest.book', 1, 500);
    const l = await listKind(ctx, s, 'book.math', 4, 20);
    const r1 = await send(b.c, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 1, expectUnit: 20 });
    assert.equal(r1.ok, true, r1.code);
    const r2 = await send(o.c, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 1, expectUnit: 20 });
    assert.equal(r2.ok, true, r2.code);
    // The next Reno day still counts as within a day of the shared address.
    jump(ctx, 20 * HOUR);
    await toMarket(ctx, b.c);
    const r3 = await send(b.c, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 1, expectUnit: 20 });
    assert.equal(r3.ok, true, r3.code);
    const notes = db(ctx).prepare("SELECT holder, note FROM econ_ledger WHERE kind = 'buy' ORDER BY id").all().map((r) => [Number(r.holder), r.note]);
    assert.deepEqual(notes, [[b.h, 'ip_shared'], [o.h, null], [b.h, 'ip_shared']]);
    // One report: the ECON sections plus the market section (as the CLI runs it), with and without chat's names.
    const full = (nameOfPid) => report(ctx.year.store, store(ctx), { days: 14, now: ctx.clock, nameOfPid, sections: [marketSection] }).lines.join('\n');
    const text = full(null);
    assert.match(text, /market listings \(all time\): open=1 \(qty 1\) sold=0/);
    assert.match(text, /trades=3 items=3 volume=60 fees=1 taxes=6/);
    // Without chat's names: index.js's holder label, plus the name on the holder's latest listing when there is one.
    assert.ok(text.includes(`buyer holder=${b.h} account seller holder=${s.h} account "Gannet" trades=2 silver=40`), text);
    assert.ok(!/buyer [^\n]*Fulmar/.test(text), 'the unflagged buyer is not listed as flagged');
    const named = full((pid) => (pid === b.pid ? 'Booby B.' : null));
    assert.ok(named.includes(`buyer holder=${b.h} account "Booby B." seller holder=${s.h} account "Gannet" trades=2`), named);
    // The whole merged report, both variants: never an IP hash or a pid.
    for (const out of [text, named]) {
      for (const secret of ['hash-campus-wifi', 'hash-elsewhere', s.pid, b.pid, o.pid]) assert.ok(!out.includes(secret), secret);
      assert.ok(!/pid/i.test(out), 'no pid label anywhere');
    }
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('invariant flag latches when raised: fix + `econ market on` before any sweep lifts it; an earlier `on` does not', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_latch', 'Wigeon');
    give(ctx, s.h, 'book.math', 4, 100);
    // An `econ market on` from before the problem must not count as the admin step for it.
    setMarketMode(ctx.year.store, 'on');
    const c0 = s.c.inbox.length;
    db(ctx).prepare('UPDATE econ_wallet SET silver = silver + 1 WHERE holder = ?').run(s.h);
    assert.ok(ctx.econ.checkInvariants().length > 0); // what hourly() runs
    assert.equal(ctx.econ.marketReadonly, true);
    await until(() => s.c.inbox.slice(c0).some((f) => f.t === 'econ_cfg' && f.market === 'readonly'), 8000, 'econ_cfg readonly');
    db(ctx).prepare('UPDATE econ_wallet SET silver = silver - 1 WHERE holder = ?').run(s.h);
    for (let i = 0; i < 3; i++) ctx.econ.market.sweep();
    assert.equal(ctx.econ.marketReadonly, true, 'no admin step after the flag');
    // Problem raised, DB fixed, `econ market on`, and only then sweeps.
    setMarketMode(ctx.year.store, 'on');
    const c1 = s.c.inbox.length;
    ctx.econ.market.sweep();
    assert.equal(ctx.econ.marketReadonly, false);
    await until(() => s.c.inbox.slice(c1).some((f) => f.t === 'econ_cfg' && f.market === 'on'), 8000, 'econ_cfg on');
    // Again with no sweep at all between the flag and the admin step.
    db(ctx).prepare('UPDATE econ_wallet SET silver = silver + 1 WHERE holder = ?').run(s.h);
    assert.ok(ctx.econ.checkInvariants().length > 0);
    db(ctx).prepare('UPDATE econ_wallet SET silver = silver - 1 WHERE holder = ?').run(s.h);
    setMarketMode(ctx.year.store, 'on');
    for (let i = 0; i < 5; i++) ctx.econ.market.sweep();
    assert.equal(ctx.econ.marketReadonly, false, 'cleared: checkInvariants -> fix -> on -> 5 sweeps');
    assert.equal((await listKind(ctx, s, 'book.math', 1, 20)).ok, true);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('malformed fields answer bad_args (socket and store), before any listing is read; opts may be null', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_bad_s', 'Garganey');
    const b = await account(ctx, 'pid_mk_bad_b', 'Pintail');
    give(ctx, s.h, 'book.math', 6, 100);
    give(ctx, b.h, 'chest.book', 1, 500);
    const l = await listKind(ctx, s, 'book.math', 2, 20);
    const book = itemsOf(ctx, s.h, 'book.math', 'bag')[0];
    const BAD = ['abc', null, -1, 0, 1.5, '1', true, [1], { n: 1 }, undefined];
    for (const itemId of BAD) {
      const r = await send(s.c, { t: 'econ_mkt_list', itemId, qty: 1, unit: 20 });
      assert.equal(r.code, 'bad_args', `list itemId ${JSON.stringify(itemId)}`);
    }
    for (const field of ['listingId', 'qty', 'expectUnit']) {
      for (const v of BAD) {
        const msg = { t: 'econ_mkt_buy', listingId: l.listingId, qty: 1, expectUnit: 20, [field]: v };
        const r = await send(b.c, msg);
        assert.equal(r.code, 'bad_args', `buy ${field} ${JSON.stringify(v)}`);
        assert.equal(r.unit, undefined, 'the unit is not revealed');
        assert.equal(r.qtyLeft, undefined);
      }
    }
    for (const listingId of BAD) {
      assert.equal((await send(s.c, { t: 'econ_mkt_cancel', listingId })).code, 'bad_args', `cancel ${JSON.stringify(listingId)}`);
    }
    assert.equal(listing(ctx, l.listingId).qtyLeft, 2, 'nothing moved');
    // Store level, opts null or missing.
    const e = store(ctx);
    for (const v of BAD) {
      assert.equal(e.list(s.h, v, 1, 20, { sellerName: 'x' }).code, 'bad_args', `store list ${JSON.stringify(v)}`);
      assert.equal(e.buy(b.h, v, 1, 20).code, 'bad_args');
      assert.equal(e.buy(b.h, l.listingId, v, 20).code, 'bad_args');
      assert.equal(e.buy(b.h, l.listingId, 1, v).code, 'bad_args');
      assert.equal(e.cancel(s.h, v).code, 'bad_args');
    }
    for (const at of [-1, '1', NaN, null, 8.64e15 + 1]) {
      assert.equal(e.buy(b.h, l.listingId, 1, 20, { at }).code, 'bad_args', `buy at ${at}`);
      assert.equal(e.cancel(s.h, l.listingId, { at }).code, 'bad_args', `cancel at ${at}`);
      assert.equal(e.list(s.h, book.id, 1, 20, { sellerName: 'x', at }).code, 'bad_args', `list at ${at}`);
    }
    assert.equal(e.list(s.h, book.id, 1, 20, null).code, 'bad_args', 'null opts: no seller name');
    assert.equal(e.buy(b.h, l.listingId, 1, 20, null).ok, true, 'null opts');
    assert.equal(e.cancel(s.h, l.listingId, null).ok, true, 'null opts');
    assert.equal(e.removeSellerListings(s.h, 'x', null).ok, true, 'null opts');
    assert.equal(e.markSeen(s.h, 1, null), true);
    assert.equal(e.marketPage(null).ok, true);
    assert.deepEqual(e.marketSellers(null, ctx.clock), []);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('market reads check time: marketPage and marketSellers refuse bad times instead of showing expired rows', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_time', 'Teal', { market: false });
    give(ctx, s.h, 'book.math', 2, 100);
    const row = itemsOf(ctx, s.h, 'book.math', 'bag')[0];
    assert.equal(store(ctx).list(s.h, row.id, 1, 20, { sellerName: s.name, at: ctx.clock }).ok, true);
    const e = store(ctx);
    for (const at of [-1, '123', NaN, null, Infinity, 8.64e15 + 1, 1n]) {
      assert.equal(e.marketPage({ at }).code, 'bad_args', `page at ${String(at)}`);
      assert.equal(e.marketSellers({}, at), null, `sellers at ${String(at)}`);
    }
    assert.equal(e.marketPage({ at: ctx.clock }).total, 1);
    assert.equal(e.marketSellers({}, ctx.clock).length, 1);
    assert.equal(e.marketPage({ at: 8.64e15 }).total, 0, 'the bound itself is a time; the listing has expired by then');
    assert.equal(e.marketPage({ at: 0 }).total, 1);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('shared IP across Reno midnight (23:55 / 00:05) is flagged; two days back or another hash is not', async () => {
  const ctx = await startServer();
  try {
    const e = store(ctx);
    const a = Number(ctx.year.store.account('pid_mk_mid_a').id);
    const b = Number(ctx.year.store.account('pid_mk_mid_b').id);
    const c = Number(ctx.year.store.account('pid_mk_mid_c').id);
    const today = renoDayKey(ctx.clock);
    const yesterday = renoDayKey(ctx.clock - 24 * HOUR);
    const older = renoDayKey(ctx.clock - 48 * HOUR);
    assert.equal(e.logIp(a, yesterday, 'hash-mid'), true); // 23:55
    assert.equal(e.logIp(b, today, 'hash-mid'), true); // 00:05
    assert.equal(e.ipShared(b, a, [today, yesterday]), true);
    assert.equal(e.ipShared(a, b, [today, yesterday]), true);
    assert.equal(e.logIp(c, older, 'hash-mid'), true);
    assert.equal(e.logIp(c, today, 'hash-other'), true);
    assert.equal(e.ipShared(b, c, [today, yesterday]), false);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('buy into a full bag: the bought row goes to Pending, past its soft cap', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_full_s', 'Merlin');
    const b = await account(ctx, 'pid_mk_full_b', 'Hobby');
    give(ctx, s.h, 'book.nursing', 5, 100);
    give(ctx, b.h, 'wear.top.sierra-dusk', 45 + 10, 500);
    assert.equal(itemsOf(ctx, b.h, null, 'bag').length, 45);
    assert.equal(itemsOf(ctx, b.h, null, 'pending').length, 10);
    const l = await listKind(ctx, s, 'book.nursing', 3, 20);
    const r = await send(b.c, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 3, expectUnit: 20 });
    assert.equal(r.ok, true, r.code);
    assert.equal(qtyOf(ctx, b.h, 'book.nursing', 'pending'), 3);
    assert.equal(qtyOf(ctx, b.h, 'book.nursing', 'bag'), 0);
    await until(() => b.c.econ.items.some((i) => i.kind === 'book.nursing' && i.place === 'pending'), 8000, 'buyer state shows Pending');
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('sold while away, 105 sales: oldest first, 100 in the first state and 5 in the next; each sale sent exactly once', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_many_s', 'Bittern', { market: false });
    const b = Number(ctx.year.store.account('pid_mk_many_b').id);
    give(ctx, s.h, 'book.math', 50, 100);
    give(ctx, s.h, 'book.math', 50);
    give(ctx, s.h, 'book.math', 5);
    give(ctx, b, 'chest.book', 1, 2000);
    const ids = [];
    for (const n of [50, 50, 5]) {
      const row = itemsOf(ctx, s.h, 'book.math', 'bag').find((i) => i.qty === n);
      const r = store(ctx).list(s.h, row.id, n, 10, { sellerName: s.name, at: ctx.clock });
      assert.equal(r.ok, true, r.code);
      ids.push(r.listingId);
    }
    await s.c.close();
    await until(() => ctx.year.connsOfHolder(s.h).length === 0, 8000, 'seller offline on the server');
    let n = 0;
    for (const id of ids) {
      for (let left = listing(ctx, id).qtyLeft; left > 0; left--) {
        ctx.advance(1);
        const r = store(ctx).buy(b, id, 1, 10, { at: ctx.clock });
        assert.equal(r.ok, true, r.code);
        n++;
      }
    }
    assert.equal(n, 105);
    // `more` reads one row past the page: an exact multiple of the limit is not followed by an empty state.
    assert.deepEqual([store(ctx).soldUnseen(s.h, 105).rows.length, store(ctx).soldUnseen(s.h, 105).more], [105, false]);
    assert.deepEqual([store(ctx).soldUnseen(s.h, 104).rows.length, store(ctx).soldUnseen(s.h, 104).more], [104, true]);
    assert.equal(store(ctx).soldUnseen(s.h, 1).maxId < store(ctx).soldUnseen(s.h, 2).maxId, true);
    const back = await secondTab(ctx, s);
    const carried = () => back.c.all((m) => m.t === 'econ_state' && m.soldWhileAway.length);
    await until(() => carried().length >= 2, 8000, 'two states carrying sales');
    await sleep(50);
    const states = carried();
    assert.deepEqual(states.map((m) => m.soldWhileAway.length), [100, 5]);
    const all = states.flatMap((m) => m.soldWhileAway);
    const at = all.map((x) => x.at);
    assert.deepEqual(at, [...at].sort((x, y) => x - y), 'oldest first, across both states');
    assert.equal(new Set(at).size, 105, 'no sale twice, none missing');
    assert.deepEqual(ids.map((id) => all.filter((x) => x.listingId === id).length), [50, 50, 5]);
    const last = back.c.econ;
    back.c.send({ t: 'econ_hello' });
    await until(() => back.c.econ !== last, 8000, 'next state');
    assert.deepEqual(back.c.econ.soldWhileAway, []);
    assert.equal(carried().length, 2);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('seller near MAX_SILVER: the cap is checked on the net the seller ends with, not the gross', async () => {
  const ctx = await startServer();
  try {
    const e = store(ctx);
    const s = Number(ctx.year.store.account('pid_mk_cap_s').id);
    const b = Number(ctx.year.store.account('pid_mk_cap_b').id);
    give(ctx, s, 'book.math', 3, 100);
    give(ctx, b, 'chest.book', 1, 1000);
    const row = itemsOf(ctx, s, 'book.math', 'bag')[0];
    const l = e.list(s, row.id, 3, 10, { sellerName: 'Capped', at: ctx.clock });
    assert.equal(l.ok, true, l.code);
    const topUp = (target) => {
      const have = e.stateOf(s).silver;
      if (target > have) assert.equal(e.grant(s, 'chest.book', 1, { ledgerKind: 'admin', silver: target - have, system: true }).ok, true);
      assert.equal(e.stateOf(s).silver, target);
    };
    // 1 x 10: gross 10, tax 1, net 9.
    topUp(MAX_SILVER - 8);
    assert.equal(e.buy(b, l.listingId, 1, 10, { at: ctx.clock }).code, 'silver_cap', 'net 9 does not fit in 8');
    clean(ctx);
    const s2 = Number(ctx.year.store.account('pid_mk_cap_s2').id);
    give(ctx, s2, 'book.math', 1, 100);
    const r2 = itemsOf(ctx, s2, 'book.math', 'bag')[0];
    const l2 = e.list(s2, r2.id, 1, 10, { sellerName: 'Capped2', at: ctx.clock });
    const have = e.stateOf(s2).silver;
    assert.equal(e.grant(s2, 'chest.book', 1, { ledgerKind: 'admin', silver: MAX_SILVER - 9 - have, system: true }).ok, true);
    assert.equal(e.stateOf(s2).silver, MAX_SILVER - 9);
    const ok = e.buy(b, l2.listingId, 1, 10, { at: ctx.clock });
    assert.equal(ok.ok, true, ok.code);
    assert.equal(e.stateOf(s2).silver, MAX_SILVER, 'net 9 fits exactly');
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind IN ('sale', 'sale_tax')", s2), 2);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('flag recovery: `econ market on` while still dirty is kept; the first clean sweep after the fix lifts the flag', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_recover', 'Gadwall', { market: false });
    give(ctx, s.h, 'book.math', 1, 100);
    db(ctx).prepare('UPDATE econ_wallet SET silver = silver + 1 WHERE holder = ?').run(s.h);
    assert.ok(ctx.econ.checkInvariants().length > 0);
    assert.equal(ctx.econ.marketReadonly, true);
    setMarketMode(ctx.year.store, 'on'); // the admin runs it before the DB is fixed
    ctx.econ.market.sweep();
    ctx.econ.market.sweep();
    assert.equal(ctx.econ.marketReadonly, true, 'still dirty: stays read-only');
    db(ctx).prepare('UPDATE econ_wallet SET silver = silver - 1 WHERE holder = ?').run(s.h);
    const c0 = s.c.inbox.length;
    ctx.econ.market.sweep();
    assert.equal(ctx.econ.marketReadonly, false, 'cleared with no second `econ market on`');
    await until(() => s.c.inbox.slice(c0).some((f) => f.t === 'econ_cfg' && f.market === 'on'), 8000, 'econ_cfg on');
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('exactly 100 unseen sales: one state carries them, `more` is false and no follow-up state is pushed', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_100_s', 'Garganey', { market: false });
    const b = Number(ctx.year.store.account('pid_mk_100_b').id);
    give(ctx, s.h, 'book.math', 50, 100);
    give(ctx, s.h, 'book.math', 50);
    give(ctx, b, 'chest.book', 1, 2000);
    const ids = [];
    for (const row of itemsOf(ctx, s.h, 'book.math', 'bag')) {
      const r = store(ctx).list(s.h, row.id, row.qty, 10, { sellerName: s.name, at: ctx.clock });
      assert.equal(r.ok, true, r.code);
      ids.push(r.listingId);
    }
    await s.c.close();
    await until(() => ctx.year.connsOfHolder(s.h).length === 0, 8000, 'seller offline on the server');
    for (const id of ids) {
      for (let left = listing(ctx, id).qtyLeft; left > 0; left--) {
        ctx.advance(1);
        assert.equal(store(ctx).buy(b, id, 1, 10, { at: ctx.clock }).ok, true);
      }
    }
    const u = store(ctx).soldUnseen(s.h);
    assert.deepEqual([u.rows.length, u.more], [100, false]);
    const back = await secondTab(ctx, s);
    await until(() => back.c.all((m) => m.t === 'econ_state' && m.soldWhileAway.length).length === 1, 8000, 'the carrying state');
    const at = back.c.inbox.length;
    await sleep(100);
    assert.equal(back.c.inbox.slice(at).filter((m) => m.t === 'econ_state').length, 0, 'no empty follow-up state');
    assert.equal(back.c.all((m) => m.t === 'econ_state' && m.soldWhileAway.length)[0].soldWhileAway.length, 100);
    assert.deepEqual(store(ctx).soldUnseen(s.h).rows, []);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('shapes before reads: a blocked or banned seller\'s listing answers bad_args to malformed buy fields, listing_gone to good ones', async () => {
  const ctx = await startServer();
  try {
    const v = await account(ctx, 'pid_mk_ord_v', 'Shoveler');
    const s1 = await account(ctx, 'pid_mk_ord_1', 'Wigeon', { market: false });
    const s2 = await account(ctx, 'pid_mk_ord_2', 'Gadwall', { market: false });
    give(ctx, v.h, 'chest.book', 1, 500);
    const ids = {};
    for (const s of [s1, s2]) {
      give(ctx, s.h, 'book.math', 2, 100);
      const row = itemsOf(ctx, s.h, 'book.math', 'bag')[0];
      ids[s.pid] = store(ctx).list(s.h, row.id, 2, 20, { sellerName: s.name, at: ctx.clock }).listingId;
    }
    ctx.chat.blocks.add(`${v.pid}|${s1.pid}`); // the viewer blocked s1
    ctx.chat.bans.add(s2.pid); // s2 is banned
    const BAD = ['abc', 1.5, 0, -1, null, '1', true, [1], undefined];
    for (const s of [s1, s2]) {
      const listingId = ids[s.pid];
      for (const field of ['qty', 'expectUnit', 'listingId']) {
        for (const bad of BAD) {
          const r = await send(v.c, { t: 'econ_mkt_buy', listingId, qty: 1, expectUnit: 20, [field]: bad });
          assert.equal(r.code, 'bad_args', `${s.name} ${field} ${JSON.stringify(bad)}`);
        }
      }
      // A wrong but well-formed unit says nothing about the listing either.
      assert.equal((await send(v.c, { t: 'econ_mkt_buy', listingId, qty: 1, expectUnit: 21 })).code, 'listing_gone');
      assert.equal((await send(v.c, { t: 'econ_mkt_buy', listingId, qty: 1, expectUnit: 20 })).code, 'listing_gone');
      // Cancel of someone else's listing: bad_args for a bad id, listing_gone for a good one.
      assert.equal((await send(v.c, { t: 'econ_mkt_cancel', listingId: 'x' })).code, 'bad_args');
      assert.equal((await send(v.c, { t: 'econ_mkt_cancel', listingId })).code, 'listing_gone');
      assert.equal(listing(ctx, listingId).qtyLeft, 2);
    }
    // Store level: a malformed holder id is bad_args on every market body; a forgotten-shaped (unknown) one is retired.
    const e = store(ctx);
    for (const h of ['1', 1.5, 0, -2, null, undefined, NaN]) {
      assert.equal(e.list(h, 1, 1, 20, { sellerName: 'x' }).code, 'bad_args', `list holder ${h}`);
      assert.equal(e.buy(h, ids[s1.pid], 1, 20).code, 'bad_args', `buy holder ${h}`);
      assert.equal(e.cancel(h, ids[s1.pid]).code, 'bad_args', `cancel holder ${h}`);
    }
    assert.equal(e.buy(999999, ids[s1.pid], 1, 20).code, 'retired');
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('list checks every field shape before the item is read: no item, worn, chest or bound with a bad qty or unit is bad_args', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_ordl', 'Scaup');
    give(ctx, s.h, 'chest.book', 1, 1000);
    store(ctx).grant(s.h, 'book.cse', 2, { ledgerKind: 'admin', bound: true, system: true });
    give(ctx, s.h, 'wear.top.sierra-dusk', 1);
    const worn = itemsOf(ctx, s.h, 'wear.top.sierra-dusk', 'bag')[0];
    assert.equal((await send(s.c, { t: 'econ_use', itemId: worn.id })).ok, true);
    const chest = itemsOf(ctx, s.h, 'chest.book', 'bag')[0];
    const bound = itemsOf(ctx, s.h, 'book.cse', 'bag')[0];
    const cases = [[999999, 'no_item'], [worn.id, 'worn'], [chest.id, 'not_tradeable'], [bound.id, 'bound']];
    for (const [itemId, code] of cases) {
      for (const bad of ['abc', 1.5, 0, null, '1']) {
        assert.equal((await send(s.c, { t: 'econ_mkt_list', itemId, qty: bad, unit: 50 })).code, 'bad_args', `${code} qty ${bad}`);
        assert.equal((await send(s.c, { t: 'econ_mkt_list', itemId, qty: 1, unit: bad })).code, 'bad_args', `${code} unit ${bad}`);
        assert.equal(store(ctx).list(s.h, itemId, bad, 50, { sellerName: 'x', at: ctx.clock }).code, 'bad_args', `store ${code} qty ${bad}`);
        assert.equal(store(ctx).list(s.h, itemId, 1, bad, { sellerName: 'x', at: ctx.clock }).code, 'bad_args', `store ${code} unit ${bad}`);
      }
      assert.equal((await send(s.c, { t: 'econ_mkt_list', itemId, qty: 1, unit: 50 })).code, code, `${code} with good fields`);
    }
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('a live sale with an older unseen sale is folded into the next state, never sent live and then again', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_fold_s', 'Teal', { market: false });
    const b = await account(ctx, 'pid_mk_fold_b', 'Eider');
    give(ctx, s.h, 'book.math', 3, 100);
    give(ctx, b.h, 'chest.book', 1, 500);
    const row = itemsOf(ctx, s.h, 'book.math', 'bag')[0];
    const l = store(ctx).list(s.h, row.id, 3, 30, { sellerName: s.name, at: ctx.clock });
    const c = s.c;
    // A: the seller's tab stays online, but every send to it fails during the buy, so A is neither sent live nor in a
    // state. (Toggling conn.closing instead lets YEAR's tick treat the tab as closed and detach it.)
    const orig = ctx.hub.send;
    ctx.hub.send = (conn, obj) => (conn === s.conn ? false : orig.call(ctx.hub, conn, obj));
    try {
      assert.equal((await send(b.c, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 1, expectUnit: 30 })).ok, true);
    } finally {
      ctx.hub.send = orig;
    }
    assert.equal(store(ctx).soldUnseen(s.h).rows.length, 1, 'A is unseen');
    // B while A is still unseen: no live frame; the state that follows carries A then B, and the mark moves past both.
    const n0 = c.inbox.length;
    assert.equal((await send(b.c, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 2, expectUnit: 30 })).ok, true);
    await until(() => c.inbox.slice(n0).some((m) => m.t === 'econ_state' && m.soldWhileAway.length), 8000, 'carrying state');
    let last = c.econ;
    c.send({ t: 'econ_hello' });
    await until(() => c.econ !== last, 8000, 'next state');
    const after = c.inbox.slice(n0);
    assert.equal(after.filter((m) => m.t === 'econ_mkt_sold').length, 0, 'B is not sent live while A is unseen');
    const carried = after.filter((m) => m.t === 'econ_state' && m.soldWhileAway.length);
    assert.equal(carried.length, 1);
    assert.deepEqual(carried[0].soldWhileAway.map((r) => r.qty), [1, 2], 'A then B, oldest first, each once');
    assert.deepEqual(c.econ.soldWhileAway, []);
    assert.deepEqual(store(ctx).soldUnseen(s.h).rows, []);
    // With nothing older unseen, the next sale goes live, once, and no state repeats it.
    const n1 = c.inbox.length;
    give(ctx, s.h, 'book.math', 1);
    const l2 = store(ctx).list(s.h, itemsOf(ctx, s.h, 'book.math', 'bag')[0].id, 1, 30, { sellerName: s.name, at: ctx.clock });
    assert.equal((await send(b.c, { t: 'econ_mkt_buy', listingId: l2.listingId, qty: 1, expectUnit: 30 })).ok, true);
    await c.next('econ_mkt_sold', n1);
    last = c.econ;
    c.send({ t: 'econ_hello' });
    await until(() => c.econ !== last, 8000, 'next state');
    const later = c.inbox.slice(n1);
    assert.equal(later.filter((m) => m.t === 'econ_mkt_sold').length, 1);
    assert.equal(later.filter((m) => m.t === 'econ_state' && m.soldWhileAway.length).length, 0, 'the live sale is not repeated');
    assert.deepEqual(store(ctx).soldUnseen(s.h).rows, []);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('flag raised while the seq cannot be read stays closed: an earlier `on` does not lift it, the next `on` does', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_flagdb', 'Merganser');
    setMarketMode(ctx.year.store, 'on');
    setMarketMode(ctx.year.store, 'on'); // seq is above 0 before the problem
    const e = store(ctx);
    const meta = e.meta;
    e.meta = (k, ...rest) => { if (k === 'market_mode_seq') throw new Error('db down'); return meta.call(e, k, ...rest); };
    try {
      db(ctx).prepare('UPDATE econ_wallet SET silver = silver + 1 WHERE holder = ?').run(s.h);
      assert.ok(ctx.econ.checkInvariants().length > 0);
      assert.equal(ctx.econ.marketReadonly, true);
      ctx.econ.market.sweep(); // the seq read fails here too: nothing changes
    } finally {
      e.meta = meta;
    }
    db(ctx).prepare('UPDATE econ_wallet SET silver = silver - 1 WHERE holder = ?').run(s.h);
    for (let i = 0; i < 3; i++) ctx.econ.market.sweep();
    assert.equal(ctx.econ.marketReadonly, true, 'no seq guessed as 0: the old `on` steps do not count');
    setMarketMode(ctx.year.store, 'on');
    ctx.econ.market.sweep();
    assert.equal(ctx.econ.marketReadonly, false);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('a live sale whose mark fails to move is not pushed again in the state right after the live frame', async () => {
  const ctx = await startServer();
  try {
    const s = await account(ctx, 'pid_mk_markerr_s', 'Smew', { market: false });
    const b = await account(ctx, 'pid_mk_markerr_b', 'Goldeneye');
    give(ctx, s.h, 'book.math', 2, 100);
    give(ctx, b.h, 'chest.book', 1, 500);
    const row = itemsOf(ctx, s.h, 'book.math', 'bag')[0];
    const l = store(ctx).list(s.h, row.id, 2, 30, { sellerName: s.name, at: ctx.clock });
    const e = store(ctx);
    const markSeen = e.markSeen;
    e.markSeen = () => { throw new Error('db down'); };
    const n0 = s.c.inbox.length;
    try {
      assert.equal((await send(b.c, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 1, expectUnit: 30 })).ok, true);
      await s.c.next('econ_mkt_sold', n0);
      await sleep(100);
    } finally {
      e.markSeen = markSeen;
    }
    assert.equal(s.c.inbox.slice(n0).filter((m) => m.t === 'econ_state' && m.soldWhileAway.length).length, 0,
      'no state repeats the live sale');
    // The sale is not lost: the mark never moved, so a later state still carries it (at least once on a DB error).
    const last = s.c.econ;
    s.c.send({ t: 'econ_hello' });
    await until(() => s.c.econ !== last, 8000, 'next state');
    assert.deepEqual(s.c.econ.soldWhileAway.map((r) => r.qty), [1]);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('fault: a block check that throws hides the seller\'s rows and refuses the buy (fail closed); nothing moves', async () => {
  const ctx = await startServer();
  try {
    const v = await account(ctx, 'pid_mk_fblk_v', 'Teal');
    const s = await account(ctx, 'pid_mk_fblk_s', 'Wren', { market: false });
    give(ctx, v.h, 'chest.book', 1, 500);
    give(ctx, s.h, 'book.math', 2, 100);
    const row = itemsOf(ctx, s.h, 'book.math', 'bag')[0];
    const id = store(ctx).list(s.h, row.id, 1, 20, { sellerName: s.name, at: ctx.clock }).listingId;
    assert.equal((await read(v.c, { t: 'econ_mkt_query', page: 0 }, 'econ_mkt_page')).total, 1);
    const q = ctx.chat.q;
    const realHas = q.blockHas.get;
    const realList = q.blockList.all;
    q.blockHas.get = () => { throw new Error('chat store down'); };
    q.blockList.all = () => { throw new Error('chat store down'); };
    try {
      ctx.advance(1000);
      assert.equal((await read(v.c, { t: 'econ_mkt_query', page: 0 }, 'econ_mkt_page')).total, 0, 'rows hidden');
      const r = await send(v.c, { t: 'econ_mkt_buy', listingId: id, qty: 1, expectUnit: 20 });
      assert.equal(r.ok, false);
      assert.equal(store(ctx).listingById(id).state, 'open', 'nothing bought');
    } finally { q.blockHas.get = realHas; q.blockList.all = realList; }
    ctx.advance(1000);
    assert.equal((await send(v.c, { t: 'econ_mkt_buy', listingId: id, qty: 1, expectUnit: 20 })).ok, true, 'works once the check answers');
    assert.deepEqual(store(ctx).checkInvariants(), []);
  } finally { await ctx.stop(); }
});

test('a seller\'s merge made while ECON was off brings a worn item; the attach replays it, the seller\'s live tab takes its colour, and a buy goes through', async () => {
  const ctx = await startServer({ env: { ECON_MARKET: '1' } });
  try {
    const ys = ctx.year.store, es = store(ctx);
    const s = await account(ctx, 'pid_mk_relook_s', 'Sela');
    give(ctx, s.h, 'book.nursing', 1, 100);
    const listed = await listKind(ctx, s, 'book.nursing', 1, 20);
    assert.equal(listed.ok, true, listed.code);
    // A guest merged into the seller by a writer while ECON was off (replayed at the next attach), wearing a top.
    const g = Number(ys.createGuest('mk-relook-g').id);
    es.grant(g, 'wear.top.tahoe-ember', 1, { system: true, ledgerKind: 'admin' });
    assert.equal(es.wear(g, es.stateOf(g).items[0].id).ok, true);
    ctx.econ.close();
    ys.db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(s.h, ctx.clock, g);
    assert.notEqual(s.conn.look.top, 0xe07a4a);
    assert.ok(ctx.attach(), 'attached after the replay');
    // Every attach starts with the market's boot hold (W1): this stand-in chat has no account table, so the reconcile
    // cannot run and the hold stays until the operator's `econ market on` and a clean sweep.
    assert.deepEqual([ctx.econ.marketReadonly, ctx.econ.marketReadonlyBy], [true, 'reconcile']);
    setMarketMode(ctx.year.store, 'on');
    ctx.econ.refreshReadonly();
    assert.equal(ctx.econ.marketReadonly, false);
    assert.ok(es.mergedGuest(g), 'replayed');
    const b = await account(ctx, 'pid_mk_relook_b', 'Bram');
    give(ctx, b.h, 'chest.book', 1, 500);
    const bought = await send(b.c, { t: 'econ_mkt_buy', listingId: listed.listingId, qty: 1, expectUnit: 20 });
    assert.equal(bought.ok, true, `${bought.code} buyer=${silverOf(ctx, b.h)} seller=${silverOf(ctx, s.h)} ${JSON.stringify(listing(ctx, listed.listingId))}`);
    await until(() => s.conn.look.top === 0xe07a4a, 8000, 'the worn colour on the seller tab');
    clean(ctx);
  } finally { await ctx.stop(); }
});
