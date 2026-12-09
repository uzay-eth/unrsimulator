// Helpers for server/broom/*.test.js (not a test file itself): the real YEAR and economy modules on an in-memory
// database behind a small hub, the hunt's two hooks (itemCount, takeItems) stood in by their contract (a bag per
// sign-in, all-or-none take), and the Broom Master on top with a scripted roll.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { attachYear } from '../year/index.js';
import { loadYearCampus } from '../year/campus.js';
import { attachEcon } from '../econ/index.js';
import { adjust } from '../econ/admin.js';
import { attachBroom } from './index.js';

const campus = loadYearCampus();
export const START = 1_700_000_000_000;

function makeChat() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE accounts (pid TEXT PRIMARY KEY, deleted INTEGER)');
  return {
    add(pid) { db.prepare('INSERT OR IGNORE INTO accounts (pid, deleted) VALUES (?, NULL)').run(pid); },
    accountStatus(pid) { const r = db.prepare('SELECT deleted FROM accounts WHERE pid = ?').get(pid); return !r ? 'missing' : r.deleted ? 'deleted' : 'live'; },
    deletedPids() { return []; }, activeSanction() { return null; },
    q: { blockHas: { get: () => undefined }, blockList: { all: () => [] } },
    close() { db.close(); },
  };
}

/**
 * opts.rolls: an array the Master's roll() shifts from (0..9999 each; two per press), or opts.roll: a function.
 * opts.hunt: false leaves hub.hunt off. opts.econ: false does not boot the economy (w.boot() does it later).
 */
export function world(opts = {}) {
  const joins = new Set(), ticks = new Set();
  const logs = [];
  let t = START, e = null, b = null;
  const rolls = opts.rolls || [];
  const hub = {
    conns: new Map(), bots: new Map(), stats: { msgsIn: 0, bytesIn: 0 }, now: () => t,
    auth: { canStudy: () => true, onChange: () => () => {}, hasUnrWelcomePending: () => false, redeemUnrWelcome: () => false },
    log: (ev, data) => logs.push({ ev, ...data }), onJoin(fn) { joins.add(fn); return () => joins.delete(fn); },
    onTick(fn) { ticks.add(fn); return () => ticks.delete(fn); },
    send(conn, msg) { conn.inbox.push(JSON.parse(JSON.stringify(msg))); return true; }, broadcast() {}, setLook() {},
  };
  // The hunt's bag, per sign-in (an account's pid, or the socket for a guest), with the real hooks' contract.
  const bags = new Map();
  const bagKey = (conn) => conn.account?.pid || `guest:${conn.id}`;
  const bagOf = (conn) => { const k = bagKey(conn); if (!bags.has(k)) bags.set(k, {}); return bags.get(k); };
  const huntCalls = { take: [] };
  const hunt = {
    failTake: false,
    itemCount(conn, kind) { return Number(bagOf(conn)[kind] || 0); },
    takeItems(conn, kind, n) {
      huntCalls.take.push({ pid: conn.account?.pid || null, kind, n });
      const bag = bagOf(conn);
      if (hunt.failTake || !Number.isInteger(n) || n < 1 || (bag[kind] || 0) < n) return 0;
      bag[kind] -= n;
      return n;
    },
    returnItems() { throw new Error('the Master never returns finds: it takes them only after the commit'); },
  };
  if (opts.hunt !== false) hub.hunt = hunt;

  const y = attachYear(hub, { YEAR_ENABLED: '1', NO_DAILY_CAP: '1' }, { force: true, dbFile: ':memory:', campus, now: () => t });
  const chat = makeChat();
  let n = 0;
  const w = {
    y, s: y.store, db: y.store.db, hub, logs, hunt, huntCalls, rolls,
    get e() { return e; }, get b() { return b; },
    tick() { for (const fn of [...ticks]) fn(t); },
    at(at) { t = at; }, get t() { return t; },
    /** Move the clock and run the tick. */
    pass(ms) { t += ms; w.tick(); },
    account(pid) { chat.add(pid); return Number(y.store.account(pid).id); },
    holder: (pid) => Number(y.store.account(pid).id),
    boot() { e = attachEcon(hub, { ECON_MARKET: '0', ECON_ENABLED: '1', ECON_BOOK_GATE: '0' }, { chatStore: chat, now: () => t, heldRetryMs: 1e9 }); return e; },
    econOff() { e?.close(); e = null; },
    master(o = {}) {
      b = attachBroom(hub, { BROOM_UPGRADES: '1' }, {
        now: () => t,
        roll: opts.roll || (() => { assert.ok(rolls.length > 0, 'a roll was drawn that the test did not script'); return rolls.shift(); }),
        ...o,
      });
      return b;
    },
    /** Wolf Bucks for a holder, through the economy's own admin adjust (a ledger row of kind admin). */
    pay(pid, silver) { const r = adjust(y.store, e.store, w.holder(pid), { silver }, 'test'); assert.equal(r.ok, true, JSON.stringify(r)); },
    wb: (pid) => Number(e.store.stateOf(w.holder(pid)).silver),
    finds(pid, kind, n) { const k = pid; if (!bags.has(k)) bags.set(k, {}); bags.get(k)[kind] = n; },
    bag: (pid) => ({ ...(bags.get(pid) || {}) }),
    ledger: (pid) => w.db.prepare("SELECT silver_delta AS s, note FROM econ_ledger WHERE holder = ? AND kind = 'broom' ORDER BY id").all(w.holder(pid)).map((r) => ({ s: Number(r.s), note: r.note })),
    rows: (pid) => w.db.prepare('SELECT wood, level, fails FROM broom_owned WHERE holder = ? ORDER BY wood').all(w.holder(pid)).map((r) => ({ wood: r.wood, level: Number(r.level), fails: Number(r.fails) })),
    hasTables: () => w.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'broom%'").get().n > 0,
    end() { hub.econHeld?.stop(); b?.close(); e?.close(); y.close(); chat.close(); },
    /** A tab: signed in as `pid`, or a guest (pid null). */
    tab(pid, id = `tab-${++n}`) {
      const ws = new EventEmitter(); ws.readyState = 1;
      const c = { id, ws, inbox: [], account: pid ? { pid, displayName: pid } : null, name: pid || 'guest', meta: {}, phase: 'live', ready: true, level: 1, mv: {}, pos: { x: 0, y: 0, z: 0 }, buckets: { '*': { take: () => true } }, known: new Set(), onMsg() {} };
      ws.on('message', c.onMsg); hub.conns.set(c.id, c); for (const fn of [...joins]) fn(c);
      c.frame = (m) => ws.emit('message', Buffer.from(typeof m === 'string' ? m : JSON.stringify(m)), false);
      /** An action a moment later (600 ms, no tick): the per-socket and per-holder rate buckets have refilled. */
      c.act = (m) => { t += 600; c.frame(m); };
      c.of = (type) => c.inbox.filter((m) => m.t === type);
      c.last = (type) => c.of(type).at(-1);
      c.result = (req) => c.of('broom_result').filter((m) => m.req === req).at(-1);
      c.frame({ t: 'year_hello' });
      c.frame({ t: 'econ_hello' });
      return c;
    },
    close(c) { c.ws.readyState = 3; hub.conns.delete(c.id); c.ws.emit('close'); },
  };
  if (opts.econ !== false) w.boot();
  return w;
}

let reqN = 0;
/** A fresh request id of the client's shape. */
export const rid = () => `req-${String(++reqN).padStart(6, '0')}`;
