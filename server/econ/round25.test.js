// ECON: the guest prune after the final commit, join faults at every read, and Reno midnight at Joe's, each in its own event order.
// L1: before its final commit an attach does no durable work, also none a hook it installs starts: YEAR's guest prune
// runs after the commit (year.pruneNow in completed()); a held or failed attach leaves YEAR's start-up prune owed and
// boot.js's econHooks(null) fallback runs it, as main does.
// L3: every join has the attach's shape: `joined` cleared first, every read inside its transaction, nothing after the
// commit can report it failed. L4: a sale notice is once per holder. L5: what in econ_state changes with time alone is
// pushed by the tick. Plus the non-gating items: one push per change without `now`, the admin CLI on a store ECON
// already hooks, joinedTo needs a wrapped socket, leftHolder counts joined tabs only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { attachYear } from '../year/index.js';
import { loadYearCampus } from '../year/campus.js';
import { GUEST_TTL_MS, openYearStore } from '../year/store.js';
import { run } from '../admin/cli.js';
import { attachEcon } from './index.js';
import { bootYearEcon } from './boot.js';
import { openEconStore } from './store.js';
import { adjust } from './admin.js';
import { FIXED, checkHistory } from './differential.harness.js';
import { renoDayKey } from '../../shared/academics.js';
import { COUNTER, MARKET, MARKET_PLACE, TASK_BONUS_PER_DAY, TASK_MIN_GAP_MS, renoWeekKey, storeRack } from '../../shared/econ.js';

const campus = loadYearCampus();
const start = 1_700_000_000_000;
const DAY = 86_400_000;
/** A chat store with the reads ECON's reconcile and market use (probes.mjs). */
function makeChat() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE accounts (pid TEXT PRIMARY KEY, deleted INTEGER)');
  return {
    db,
    add(pid) { db.prepare('INSERT OR IGNORE INTO accounts (pid, deleted) VALUES (?, NULL)').run(pid); },
    accountStatus(pid) { const r = db.prepare('SELECT deleted FROM accounts WHERE pid = ?').get(pid); return !r ? 'missing' : r.deleted ? 'deleted' : 'live'; },
    deletedPids() { return []; },
    activeSanction() { return null; },
    q: { blockHas: { get: () => undefined }, blockList: { all: () => [] } },
    close() { db.close(); },
  };
}

/** The probes.mjs world: YEAR in memory, ECON on demand, ticks, tabs on an EventEmitter socket. */
function world({ auth = null } = {}) {
  const joins = new Set(), ticks = new Set();
  const logs = [];
  let t = start, e;
  const hub = {
    conns: new Map(), stats: { msgsIn: 0, bytesIn: 0 }, now: () => t,
    log: (ev, data) => logs.push({ ev, ...data }), onJoin(fn) { joins.add(fn); return () => joins.delete(fn); },
    onTick(fn) { ticks.add(fn); return () => ticks.delete(fn); },
    send(conn, msg) { conn.inbox.push(msg); return true; }, broadcast() {}, setLook() {},
    ...(auth ? { auth } : {}),
  };
  const y = attachYear(hub, { YEAR_ENABLED: '1', NO_DAILY_CAP: '1' }, { force: true, dbFile: ':memory:', campus, now: () => t });
  const s = y.store, db = s.db;
  const w = {
    y, s, db, hub, logs, chat: null, tick() { for (const fn of ticks) fn(t); }, get e() { return e; }, at(at) { t = at; },
    account: (name) => Number(s.account(name).id), guest: (name) => Number(s.createGuest(name).id),
    declare(h) { s.grantDeed(h, 'xp-fixture', 5000); assert.ok(s.declareDepartment(h, 'math', 5).ok); },
    session(h, c = 'math-1') { const r = s.recordCourseSession(h, c, 0, t); assert.ok(r.ok, JSON.stringify(r)); return r.sessionId; },
    boot(gate = false, market = false) {
      e = attachEcon(hub, { ECON_MARKET: market ? '1' : '0', ECON_ENABLED: '1', ECON_BOOK_GATE: gate ? '1' : '0' }, { chatStore: w.chat, now: () => t });
      return e;
    },
    retry() { e = hub.econHeld.retry(); assert.ok(e, 'the retry attached'); return e; },
    off() { e?.close(); e = null; }, end() { hub.econHeld?.stop(); e?.close(); y.close(); w.chat?.close(); },
    tab(pid, id = 'test1') {
      const ws = new EventEmitter(); ws.readyState = 1;
      const c = { id, ws, inbox: [], account: { pid, displayName: pid }, name: pid, meta: {}, phase: 'live', ready: true, level: 1, mv: {}, pos: { x: MARKET_PLACE.x, y: 0, z: MARKET_PLACE.z }, buckets: { '*': { take: () => true } }, known: new Set(), onMsg() {} };
      ws.on('message', c.onMsg); hub.conns.set(c.id, c); for (const fn of joins) fn(c);
      c.frame = (m) => ws.emit('message', Buffer.from(JSON.stringify(m)), false);
      c.frame({ t: 'year_hello' });
      return c;
    },
  };
  return w;
}

const drain = () => new Promise(setImmediate);
const meta = (w, k) => w.db.prepare('SELECT v FROM econ_meta WHERE k = ?').get(k)?.v ?? null;
const ledger = (w, h) => w.db.prepare('SELECT kind, qty_delta, silver_delta FROM econ_ledger WHERE holder = ? ORDER BY id').all(h)
  .map((r) => `${r.kind}:${r.qty_delta}:${r.silver_delta}`);
const states = (tab) => tab.inbox.filter((m) => m.t === 'econ_state');
const lastResult = (tab) => tab.inbox.filter((m) => m.t === 'econ_result').at(-1);


/** The tab's socket closes (YEAR's close cleanup runs: onHolderChange(conn, null, 'close')). */
function closeTab(w, c) {
  c.ws.readyState = 3;
  c.closed = true;
  w.hub.conns.delete(c.id);
  c.ws.emit('close');
}

/** Statements of `sql` prepared from now on throw SQLITE_BUSY on get() while shouldFail(...args) (onRead). */
function onRead(db, sqlToMatch, shouldFail) {
  const prepare = db.prepare.bind(db);
  const guard = { failures: 0, restore() { db.prepare = prepare; } };
  db.prepare = (sql) => {
    const st = prepare(sql);
    if (sql === sqlToMatch) {
      const get = st.get.bind(st);
      st.get = (...args) => {
        if (shouldFail(...args)) {
          guard.failures++;
          throw Object.assign(new Error('temporary SQLite read failure'), { code: 'SQLITE_BUSY' });
        }
        return get(...args);
      };
    }
    return st;
  };
  return guard;
}

const holdings = (w, g) => ({
  holder: !!w.db.prepare('SELECT 1 FROM holders WHERE id = ?').get(g),
  wallet: w.db.prepare('SELECT silver FROM econ_wallet WHERE holder = ?').get(g)?.silver ?? null,
  items: Number(w.db.prepare('SELECT COALESCE(SUM(qty), 0) AS n FROM econ_items WHERE holder = ?').get(g).n),
  ledger: ledger(w, g).length,
});
const GATE_FAULT = "CREATE TEMP TRIGGER gate_fault BEFORE INSERT ON econ_meta WHEN NEW.k = 'gate_on_at' BEGIN SELECT RAISE(ABORT, 'gate write fault'); END";

// ---- L1: YEAR's guest prune only after the attach's final commit ----

test('an attach held at its last step keeps a guest unseen past the TTL, with its holdings; the clock set back, the retry keeps it too', () => {
  const w = world();
  try {
    w.boot();
    const g = w.guest('guest-k2-hash');
    assert.ok(adjust(w.s, w.e.store, g, { silver: 500 }, 'guest silver', start).ok);
    assert.ok(adjust(w.s, w.e.store, g, { kind: 'book.math', qty: 2 }, 'guest books', start).ok);
    const a = w.account('A');
    w.s.recordCourseSession(a, 'math-1', 0, start);
    w.off();
    // 61 days (or a forward clock jump past the TTL), then ECON_BOOK_GATE=1 with a fault at the attach's last write.
    w.at(start + 61 * DAY);
    w.db.exec(GATE_FAULT);
    const before = holdings(w, g);
    assert.deepEqual(before, { holder: true, wallet: 500, items: 2, ledger: 2 });
    assert.equal(w.boot(true), null);
    assert.equal(w.hub.econHeld?.step, 'launch');
    w.db.exec('DROP TRIGGER temp.gate_fault');
    assert.deepEqual(holdings(w, g), before, 'the held attach deleted nothing');
    // The clock is corrected: the guest is not stale at the retry, which attaches and keeps it.
    w.at(start + DAY);
    w.retry();
    assert.deepEqual(holdings(w, g), before);
  } finally { w.end(); }
});

test('the attach that completes prunes the stale guest after its final commit, through forgetInTx', () => {
  const w = world();
  try {
    w.boot();
    const g = w.guest('guest-k2-control');
    assert.ok(adjust(w.s, w.e.store, g, { silver: 500 }, 'guest silver', start).ok);
    const fresh = w.guest('guest-seen-recently');
    w.off();
    w.at(start + 61 * DAY);
    w.s.guest('guest-seen-recently'); // seen now
    const calls = [];
    const prune = w.s.pruneGuests;
    w.s.pruneGuests = (cutoff) => { calls.push({ gateOnAt: meta(w, 'gate_on_at'), inTx: w.db.isTransaction }); return prune(cutoff); };
    assert.ok(w.boot(true));
    w.s.pruneGuests = prune;
    // One prune, after the launch transaction committed (gate_on_at is already there), outside any transaction.
    assert.equal(calls.length, 1);
    assert.ok(calls[0].gateOnAt);
    assert.equal(calls[0].inTx, false);
    assert.deepEqual(holdings(w, g), { holder: false, wallet: null, items: 0, ledger: 0 });
    assert.equal(holdings(w, fresh).holder, true);
    assert.deepEqual(w.e.checkInvariants(), []);
  } finally { w.end(); }
});

test('a guest that crosses the TTL between two held attempts keeps its wallet, chests and ledger; the attach that completes prunes it', () => {
  const w = world();
  try {
    w.boot();
    const g = w.guest('guest-awaiting-retry');
    w.declare(g);
    w.off();
    w.at(start + 60 * DAY - 30_000);
    w.db.exec(GATE_FAULT);
    assert.equal(w.boot(true), null);
    const before = holdings(w, g);
    assert.deepEqual(before, { holder: true, wallet: 100, items: 2, ledger: 1 });
    w.at(start + 60 * DAY + 30_000);
    assert.equal(w.hub.econHeld.retry(), null, 'the retry holds');
    assert.deepEqual(holdings(w, g), before, 'the held retry deleted nothing');
    w.db.exec('DROP TRIGGER temp.gate_fault');
    w.retry();
    assert.deepEqual(holdings(w, g), { holder: false, wallet: null, items: 0, ledger: 0 });
  } finally { w.end(); }
});

test('with ECON held at boot, YEAR still owes its start-up prune and econHooks(null) runs it, as on main; also through bootYearEcon (ECON refused)', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'econ-r25-2b-'));
  try {
    const seed = (dbFile, extra = null) => {
      const ys = openYearStore({ file: dbFile, now: () => start });
      const es = openEconStore({ yearStore: ys, now: () => start, launch: true });
      ys.createGuest('stale-guest-2b');
      es.detach();
      if (extra) ys.db.exec(extra);
      ys.close();
    };
    const t = start + 61 * DAY;
    const makeHub = () => {
      const logs = [];
      return {
        conns: new Map(), stats: { msgsIn: 0, bytesIn: 0 }, now: () => t, logs,
        log: (ev, data) => logs.push({ ev, ...data }), onJoin() { return () => {}; }, onTick() { return () => {}; },
        send() { return true; }, broadcast() {}, setLook() {},
      };
    };
    const guests = (y) => Number(y.store.db.prepare("SELECT COUNT(*) AS n FROM holders WHERE kind = 'guest'").get().n);
    const env = { YEAR_ENABLED: '1', ECON_ENABLED: '1', ECON_BOOK_GATE: '1' };
    // The probe: attachYear defers its prune; the attach holds on an econ_meta write; econHooks(null) prunes.
    {
      const dbFile = path.join(dir, 'held.sqlite');
      seed(dbFile);
      const hub = makeHub();
      const year = attachYear(hub, env, { force: true, dbFile, campus, now: () => t });
      try {
        assert.equal(guests(year), 1);
        assert.equal(year.startupPruneOwed, true);
        year.store.db.exec("CREATE TEMP TRIGGER meta_fail BEFORE INSERT ON econ_meta BEGIN SELECT RAISE(ABORT, 'econ_meta write fault'); END");
        assert.equal(attachEcon(hub, env, { now: () => t, heldRetryMs: 1e9 }), null);
        assert.ok(hub.econHeld, 'held');
        assert.equal(guests(year), 1, 'the held attach pruned nothing');
        assert.equal(year.startupPruneOwed, true, 'still owed');
        year.econHooks(null); // boot.js: if (year && !econ)
        assert.equal(guests(year), 0);
        assert.equal(year.startupPruneOwed, false);
        assert.deepEqual(hub.logs.filter((l) => l.ev === 'year_prune_err'), []);
      } finally { hub.econHeld?.stop(); year.close(); }
    }
    // bootYearEcon itself, with ECON refused (an object ECON does not know: not its released schema).
    {
      const dbFile = path.join(dir, 'refused.sqlite');
      seed(dbFile, 'CREATE TABLE econ_unknown_r25 (x)');
      const hub = makeHub();
      const { year, econ } = bootYearEcon(hub, env, { yearOpts: { force: true, dbFile, campus, now: () => t }, econOpts: { now: () => t, heldRetryMs: 1e9 }, chat: null });
      try {
        assert.equal(econ, null);
        assert.ok(hub.logs.some((l) => l.ev === 'econ_schema_refused'));
        assert.equal(guests(year), 0, 'the fallback ran the owed start-up prune');
        assert.equal(year.startupPruneOwed, false);
      } finally { hub.econHeld?.stop(); year.close(); }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a start-up prune that fails stays owed; the hourly prune or the next completed attach runs it', () => {
  const w = world();
  try {
    w.boot();
    const g = w.guest('guest-prune-fails');
    w.off();
    w.at(start + 61 * DAY);
    const prune = w.s.pruneGuests;
    w.s.pruneGuests = () => { throw new Error('prune fault'); };
    assert.ok(w.boot(), 'a failed prune after the commit never fails the attach');
    assert.ok(w.logs.some((l) => l.ev === 'year_prune_err' && /prune fault/.test(l.err)));
    assert.equal(holdings(w, g).holder, true);
    w.s.pruneGuests = prune;
    w.off();
    assert.ok(w.boot());
    assert.equal(holdings(w, g).holder, false);
  } finally { w.end(); }
});

test('the differential history (a stale guest at a held attach) agrees down every variant', async () => {
  assert.deepEqual(await checkHistory(FIXED['a stale guest at a held attach'], 'stale-guest-held-attach'), []);
});

// ---- L3: every join has the attach's shape ----

test('a read that fails outside a transaction after the join committed never reports the committed join as a lock', async () => {
  const w = world();
  try {
    const a = w.account('A'); w.declare(a);
    let enabled = false;
    const guard = onRead(w.db, 'SELECT 1 AS ok FROM econ_launch_starter WHERE holder = ?',
      (h) => enabled && h === a && !w.db.isTransaction && ledger(w, a).length > 0);
    w.boot(); enabled = true;
    const t = w.tab('A'); await drain();
    // The join's reads are all inside its transaction: it committed and stands. Only the push's own lock check (outside
    // the transaction) hit the fault: the state is not shown for now (fail closed), nothing is reported as a lock.
    assert.equal(w.e.stats.locked, 0);
    assert.ok(!w.logs.some((l) => l.ev === 'econ_locked'));
    assert.deepEqual(ledger(w, a), ['starter:2:100', 'welcome:0:100']);
    enabled = false; t.frame({ t: 'econ_hello' });
    assert.equal(states(t).at(-1)?.silver, 200);
    assert.deepEqual(ledger(w, a), ['starter:2:100', 'welcome:0:100'], 'no second grant');
    assert.ok(guard.failures >= 1);
    guard.restore();
  } finally { w.end(); }
});

test('debtOf failing after the join committed: not locked, granted once', async () => {
  const w = world();
  try {
    const a = w.account('A'); w.declare(a);
    const e = w.boot();
    const origDebt = e.store.debtOf;
    e.store.debtOf = (h) => {
      if (h === a && !w.db.isTransaction && ledger(w, a).length > 0) throw new Error('temporary read failure after join COMMIT');
      return origDebt(h);
    };
    const c = w.tab('A');
    await drain();
    assert.equal(e.stats.locked, 0);
    assert.deepEqual(ledger(w, a), ['starter:2:100', 'welcome:0:100']);
    assert.equal(e.store.stateOf(a).silver, 200);
    e.store.debtOf = origDebt;
    c.frame({ t: 'econ_hello' });
    assert.equal(states(c).at(-1)?.silver, 200);
    assert.deepEqual(ledger(w, a), ['starter:2:100', 'welcome:0:100']);
  } finally { w.end(); }
});

test('a repeat econ_hello whose identity read fails leaves the socket unjoined: a later change pushes it nothing until a join succeeds', async () => {
  // delivery.mjs: the store's holderIdentity throws during the hello.
  {
    const w = world();
    try {
      w.boot(); const a = w.account('A'); const t = w.tab('A');
      await drain(); t.inbox.length = 0;
      const read = w.e.store.holderIdentity;
      w.e.store.holderIdentity = () => { throw new Error('temporary holder identity read failure'); };
      try { t.frame({ t: 'econ_hello' }); } finally { w.e.store.holderIdentity = read; }
      assert.equal(states(t).length, 0);
      w.declare(a);
      await drain();
      assert.deepEqual(states(t).map((x) => x.silver), [], 'no state before a join succeeds');
      t.frame({ t: 'econ_hello' });
      assert.equal(states(t).at(-1)?.silver, 100); // the starter (A was made after the launch: no welcome)
    } finally { w.end(); }
  }
  // join-reads.mjs: YEAR's holder read (the identity) fails at SQLite.
  {
    const w = world();
    try {
      let unavailable = false;
      const guard = onRead(w.db, 'SELECT id, kind, pid, merged_into, merged_at, created, department FROM holders WHERE id = ?', () => unavailable);
      w.boot(); const a = w.account('A'); const t = w.tab('A'); await drain(); t.inbox.length = 0;
      unavailable = true; t.frame({ t: 'econ_hello' }); unavailable = false;
      assert.equal(states(t).length, 0);
      w.declare(a); await drain();
      assert.deepEqual(states(t).map((x) => x.silver), []);
      assert.ok(guard.failures >= 1);
      guard.restore();
    } finally { w.end(); }
  }
});

// ---- L4: a sale notice is once per holder ----

test('a sale is announced to the seller tabs joined at that moment and then counts as seen; a tab that joins later sees it in its history, not as a notice', () => {
  const w = world();
  try {
    w.chat = makeChat(); w.chat.add('A'); w.chat.add('B'); w.boot(false, true);
    const a = w.account('A'), b = w.account('B');
    w.declare(a); w.declare(b); adjust(w.s, w.e.store, a, { kind: 'book.math', qty: 1 }, 'review seed');
    w.db.prepare('UPDATE holders SET created = ? WHERE id = ?').run(start - 3 * DAY, a);
    w.db.prepare('UPDATE econ_wallet SET tasks_done = 10 WHERE holder = ?').run(a);
    const a1 = w.tab('A', 'seller-one'), buyer = w.tab('B', 'buyer');
    w.y.footCheck = () => ({ ok: true });
    const book = w.e.store.stateOf(a).items.find((i) => i.kind === 'book.math');
    a1.frame({ t: 'econ_mkt_list', req: 'listed-one', itemId: book.id, qty: 1, unit: 25 });
    const id = lastResult(a1).listingId;
    const silver0 = w.e.store.stateOf(a).silver;
    const orig = w.db.prepare.bind(w.db);
    w.db.prepare = (sql) => {
      const st = orig(sql);
      if (sql === 'SELECT rev FROM econ_wallet WHERE holder = ?') {
        const get = st.get.bind(st);
        st.get = (h) => { if (h === a) throw new Error('join temporarily unavailable'); return get(h); };
      }
      return st;
    };
    const a2 = w.tab('A', 'seller-two');
    buyer.frame({ t: 'econ_mkt_buy', req: 'purchase-one', listingId: id, qty: 1, expectUnit: 25 });
    w.db.prepare = orig;
    const live = (c) => c.inbox.filter((x) => x.t === 'econ_mkt_sold').length;
    assert.equal(lastResult(buyer)?.ok, true);
    assert.equal(live(a1), 1, 'the joined tab hears the sale');
    assert.equal(live(a2), 0, 'the tab whose join failed hears nothing');
    a2.frame({ t: 'econ_hello' });
    assert.deepEqual(states(a2).at(-1)?.soldWhileAway, [], 'seen: not a notice again');
    a2.frame({ t: 'econ_mkt_history' });
    const hist = a2.inbox.filter((m) => m.t === 'econ_mkt_hist').at(-1);
    assert.ok(hist?.rows?.some((r) => r.listing === id || r.listingId === id || /sale|sold/.test(JSON.stringify(r))), JSON.stringify(hist));
    // Paid once.
    assert.equal(w.e.store.stateOf(a).silver - silver0, states(a2).at(-1).silver - silver0);
    assert.equal(w.db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND listing = ? AND silver_delta > 0").get(a, id).n, 1);
  } finally { w.end(); }
});

// ---- L5: what in econ_state changes with time alone, pushed by the tick ----

// Reno midnight of Monday 2026-12-07 (PST, UTC-8): a new Reno day and a new Reno week at once.
const MONDAY = Date.UTC(2026, 11, 7, 8, 0, 0);

test('at Joe\'s across Reno midnight, the tick pushes the new day\'s state: the new rack, counterLeft and bonusLeft back', async () => {
  const w = world();
  try {
    w.at(MONDAY - 2000);
    w.boot(); const a = w.account('A'); const t = w.tab('A');
    adjust(w.s, w.e.store, a, { silver: 1000 }, 'review balance');
    adjust(w.s, w.e.store, a, { kind: 'book.math', qty: 6 }, 'review inventory');
    // Three task claims on Sunday (their ledger rows, zero Wolf Bucks): Sunday's bonus is used up.
    const sunday = renoDayKey(MONDAY - 2000);
    for (let n = 1; n <= TASK_BONUS_PER_DAY; n++) w.db.prepare("INSERT INTO econ_ledger (holder, at, kind, note) VALUES (?, ?, 'task_reward', ?)").run(a, MONDAY - 3000, `${sunday}#${n}`);
    w.y.footCheck = () => ({ ok: true });
    t.frame({ t: 'econ_counter_sell', req: 'sale-before-monday', kind: 'book.math', qty: 6 });
    await drain();
    const last = states(t).at(-1);
    assert.equal(last.caps.counterLeft, 0);
    assert.equal(last.caps.bonusLeft, 0);
    const old = last.rack.find((x) => !storeRack(renoWeekKey(MONDAY)).some((i) => i.id === x));
    assert.ok(old, 'the Sunday rack has an item Monday\'s does not');
    w.tick(); await drain(); t.inbox.length = 0;
    w.at(MONDAY + 100); w.tick(); await drain();
    assert.equal(states(t).length, 1, 'one push at the new Reno day');
    const s = states(t)[0];
    assert.deepEqual(s.rack, storeRack(renoWeekKey(MONDAY)).map((i) => i.id));
    assert.equal(s.caps.counterLeft, COUNTER.dailyBooks);
    assert.equal(s.caps.bonusLeft, TASK_BONUS_PER_DAY);
    // Ticks later the same day push nothing (nothing changed with time).
    w.at(MONDAY + 5000); w.tick(); await drain();
    assert.equal(states(t).length, 1);
    // The clock set back across midnight: the tick pushes Sunday's values again.
    w.at(MONDAY - 1000); w.tick(); await drain();
    assert.equal(states(t).length, 2);
    assert.equal(states(t)[1].caps.counterLeft, 0);
  } finally { w.end(); }
});

test('taskReadyAt passing is pushed by the tick (readyAt back to 0)', async () => {
  const w = world();
  try {
    const t0 = MONDAY + 12 * 3600_000; // Reno noon: no midnight in this test
    w.at(t0);
    w.boot(); const a = w.account('A'); const t = w.tab('A');
    w.db.prepare('UPDATE econ_wallet SET last_task_at = ? WHERE holder = ?').run(t0, a);
    t.frame({ t: 'econ_hello' });
    assert.equal(states(t).at(-1).caps.taskReadyAt, t0 + TASK_MIN_GAP_MS);
    t.inbox.length = 0;
    w.at(t0 + TASK_MIN_GAP_MS - 1000); w.tick(); await drain();
    assert.equal(states(t).length, 0, 'not yet');
    w.at(t0 + TASK_MIN_GAP_MS); w.tick(); await drain();
    assert.equal(states(t).length, 1);
    assert.equal(states(t)[0].caps.taskReadyAt, 0);
  } finally { w.end(); }
});

test('a new account becoming old enough to list is pushed by the tick (mkt.why account_too_new -> canList)', async () => {
  const w = world();
  try {
    const t0 = MONDAY + 12 * 3600_000;
    w.at(t0);
    w.chat = makeChat(); w.chat.add('A'); w.boot(false, true);
    const a = w.account('A'); w.declare(a);
    w.db.prepare('UPDATE holders SET created = ? WHERE id = ?').run(t0 - MARKET.accountAgeMs + 5000, a);
    w.db.prepare('UPDATE econ_wallet SET tasks_done = ? WHERE holder = ?').run(MARKET.minOwnTasks, a);
    const t = w.tab('A');
    t.frame({ t: 'econ_hello' });
    assert.deepEqual(states(t).at(-1).mkt, { canList: false, why: 'account_too_new' });
    t.inbox.length = 0;
    w.at(t0 + 4000); w.tick(); await drain();
    assert.equal(states(t).length, 0, 'not yet');
    w.at(t0 + 5000); w.tick(); await drain();
    assert.equal(states(t).length, 1);
    assert.deepEqual(states(t)[0].mkt, { canList: true });
  } finally { w.end(); }
});

test('a listing that expires reaches every joined tab of the seller (the sweep pushes it), and none that has not joined', () => {
  const w = world();
  try {
    const t0 = MONDAY + 12 * 3600_000;
    w.at(t0);
    w.chat = makeChat(); w.chat.add('A'); w.boot(false, true);
    const a = w.account('A'); w.declare(a);
    assert.ok(adjust(w.s, w.e.store, a, { kind: 'book.math', qty: 1 }, 'review seed').ok);
    w.db.prepare('UPDATE holders SET created = ? WHERE id = ?').run(t0 - 3 * DAY, a);
    w.db.prepare('UPDATE econ_wallet SET tasks_done = 10 WHERE holder = ?').run(a);
    w.y.footCheck = () => ({ ok: true });
    const a1 = w.tab('A', 'seller-one'), a2 = w.tab('A', 'seller-two');
    const book = w.e.store.stateOf(a).items.find((i) => i.kind === 'book.math');
    a1.frame({ t: 'econ_mkt_list', req: 'listed-expiring', itemId: book.id, qty: 1, unit: 25 });
    assert.equal(lastResult(a1)?.ok, true, JSON.stringify(lastResult(a1)));
    a2.frame({ t: 'econ_hello' });
    const g = onRead(w.db, 'SELECT rev FROM econ_wallet WHERE holder = ?', (h) => h === a);
    const a3 = w.tab('A', 'seller-unjoined');
    g.restore();
    for (const c of [a1, a2, a3]) c.inbox.length = 0;
    w.at(t0 + MARKET.expiryMs + 1);
    const r = w.e.market.sweep();
    assert.equal(r.expired, 1);
    for (const c of [a1, a2]) {
      const s = states(c).at(-1);
      assert.ok(s, `${c.id} got the state`);
      assert.ok(s.items.some((i) => i.kind === 'book.math' && i.place !== 'listed'), JSON.stringify(s.items));
    }
    assert.equal(states(a3).length, 0);
  } finally { w.end(); }
});

test('one push per change, `now` aside: a 1 ms clock step after a switch sends one econ_state', async () => {
  const w = world();
  try {
    const a = w.account('A'); w.declare(a); w.boot(); const c = w.tab('B'); await drain();
    c.inbox.length = 0; c.account = { pid: 'A', displayName: 'A' }; c.frame({ t: 'year_hello' });
    w.at(start + 1); await drain(); await drain();
    assert.equal(states(c).length, 1, JSON.stringify(states(c).map((m) => ({ rev: m.rev, now: m.now }))));
  } finally { w.end(); }
});

test('econ report on an injected YEAR store ECON already hooks leaves its hooks alone (the next enrolment still gets its tasks)', () => {
  for (const report of [false, true]) {
    const w = world();
    const dir = mkdtempSync(path.join(tmpdir(), 'econ25-admin-'));
    try {
      w.boot(); const h = w.account('A'); w.declare(h);
      if (report) assert.equal(run(['econ', 'report'], { yearStore: w.s, env: { DATA_DIR: dir }, out: () => {} }), 0);
      assert.equal(w.s.hasTxHooks(), true);
      assert.equal(w.e.store.enrol(h, 'math-1').ok, true);
      assert.equal(w.e.store.openTasks(h).length, 3, `report=${report}`);
    } finally { w.end(); rmSync(dir, { recursive: true, force: true }); }
  }
});

test('econ adjust on a YEAR store ECON already hooks writes through it and leaves the live hooks in place', () => {
  const w = world();
  const dir = mkdtempSync(path.join(tmpdir(), 'econ25-admin-'));
  try {
    w.boot(); const h = w.account('A'); w.declare(h);
    const silver0 = w.e.store.stateOf(h).silver;
    const out = [];
    assert.equal(run(['econ', 'adjust', `holder=${h}`, 'silver', '+5', 'r25 test'], { yearStore: w.s, env: { DATA_DIR: dir }, out: (l) => out.push(l) }), 0, out.join('\n'));
    assert.equal(w.e.store.stateOf(h).silver, silver0 + 5);
    assert.equal(w.e.store.enrol(h, 'math-1').ok, true);
    assert.equal(w.e.store.openTasks(h).length, 3, 'the live refill step still runs');
    assert.equal(w.s.hasTxHooks(), true, 'the live hooks stay');
    assert.deepEqual(w.e.checkInvariants(), []);
  } finally { w.end(); rmSync(dir, { recursive: true, force: true }); }
});

// ---- arrivals when a tab closes ----

test('a tab closing voids the arrivals when no other tab of the holder has joined it', async () => {
  const w = world();
  try {
    w.boot(); const a = w.account('A'); w.declare(a);
    const t1 = w.tab('A', 'tab-one'); await drain();
    assert.equal(w.e.store.enrol(a, 'math-1').ok, true);
    const g = onRead(w.db, 'SELECT rev FROM econ_wallet WHERE holder = ?', (h) => h === a);
    const t2 = w.tab('A', 'tab-unjoined');
    g.restore();
    assert.ok(t2);
    w.db.prepare('UPDATE econ_tasks SET arrived_at = ? WHERE holder = ?').run(start, a);
    closeTab(w, t1);
    await drain();
    assert.equal(Number(w.db.prepare('SELECT COUNT(*) AS n FROM econ_tasks WHERE holder = ? AND arrived_at IS NOT NULL').get(a).n), 0);
  } finally { w.end(); }
});
