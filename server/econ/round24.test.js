// ECON: attach commits, held attaches, failed joins and listings, each in its own event order.
// K1: an attach's final commit is its last step that can fail; after it nothing reports the attach failed or held.
// K2: no other durable ECON work (market expiry, sweeps, periodic jobs) runs before an attach completes.
// K3: one `joined` field per socket, written only by the join step (cleared at every attempt and on any failure, set
// after a join that succeeded); every push, tick and frame checks it. Plus the round's non-gating items: one push per
// change, econ_meta's definition checked before its columns are read, the admin CLI detaching its hooks from an
// injected store, and `student` pushed on hub.auth.onChange.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { attachYear } from '../year/index.js';
import { loadYearCampus } from '../year/campus.js';
import { openYearStore } from '../year/store.js';
import { run } from '../admin/cli.js';
import { attachEcon } from './index.js';
import { openEconStore, econSchemaStatus } from './store.js';
import { adjust } from './admin.js';
import { MARKET_PLACE } from '../../shared/econ.js';

const campus = loadYearCampus();
const start = 1_700_000_000_000;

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

/**
 * Every statement prepared on YEAR's database from now on fails outside a transaction once ECON's launch marker exists
 * (not only the one read of econ_launch_at, every read and write after the
 * attach's final commit). -> { hits, restore() }
 */
function failAfterLaunchCommit(w) {
  const prep = w.db.prepare.bind(w.db);
  const st = { hits: 0, on: true };
  const armed = () => {
    if (!st.on || w.db.isTransaction) return false;
    try { return !!prep("SELECT 1 AS x FROM econ_meta WHERE k = 'econ_launch_at'").get(); } catch { return false; }
  };
  w.db.prepare = (sql) => {
    const stmt = prep(sql);
    for (const m of ['get', 'all', 'run', 'iterate']) {
      const real = stmt[m].bind(stmt);
      stmt[m] = (...a) => { if (armed()) { st.hits++; throw Object.assign(new Error('injected read fault after the launch commit'), { code: 'SQLITE_BUSY' }); } return real(...a); };
    }
    return stmt;
  };
  st.restore = () => { st.on = false; w.db.prepare = prep; };
  return st;
}

// ---- K1: the final commit is the last step that can fail ----

test('every read and write after the launch commit fails, and the attach still completes: attached, not held, no window; the launch snapshot pays at the join', async () => {
  const w = world();
  try {
    const a = w.account('A'); w.declare(a); w.session(a); // declared and under way before ECON's first attach
    const fault = failAfterLaunchCommit(w); // prepared before the boot, so ECON's own statements carry it too
    const e = w.boot(true);
    fault.restore();
    assert.ok(fault.hits > 0, 'post-commit reads and writes did fail');
    assert.ok(e, 'attached');
    assert.equal(w.hub.econ, e);
    assert.equal(w.hub.econHeld ?? null, null, 'not held');
    assert.equal(w.logs.filter((l) => l.ev === 'econ_held').length, 0);
    assert.ok(meta(w, 'econ_launch_at') && meta(w, 'gate_on_at'), 'launch and gate_on_at committed');
    assert.equal(meta(w, 'econ_held_since'), null);
    assert.deepEqual(e.store.ungranted().held.windows, [], 'no held window');
    assert.ok(w.logs.some((l) => l.ev === 'econ_err' && /after the launch commit/.test(l.err)), 'the post-commit failures are logged only');
    // The launch time comes out of the launch transaction (no read of it after the commit).
    assert.equal(String(w.logs.find((l) => l.ev === 'econ_launch')?.at), meta(w, 'econ_launch_at'));
    const tab = w.tab('A');
    assert.deepEqual(ledger(w, a).filter((r) => /^(starter|welcome)/.test(r)).sort(), ['starter:2:100', 'welcome:0:100'], 'snapshot starter and welcome');
    assert.deepEqual(e.store.enrolled(a).map((x) => [x.courseId, x.grandfathered]), [['math-1', true]], 'grandfathered in the launch transaction');
    assert.ok(states(tab).length >= 1);
  } finally { w.end(); }
});

// ---- K2: no durable work before an attach completes ----

for (const attempt of [false, true]) {
  test(`a listing due to expire is ${attempt ? 'left open by an attach that fails at its last step' : 'bought after a clean attach'} (the market's first sweep runs only after the attach completed)`, () => {
    const w = world();
    try {
      w.chat = makeChat(); w.chat.add('A'); w.chat.add('B');
      w.boot(false, true);
      const a = w.account('A'), b = w.account('B');
      assert.ok(adjust(w.s, w.e.store, a, { silver: 1000 }, 'test').ok);
      w.declare(b); assert.ok(adjust(w.s, w.e.store, b, { silver: 1000 }, 'test').ok);
      assert.ok(adjust(w.s, w.e.store, a, { kind: 'book.math', qty: 1 }, 'test').ok);
      w.declare(a);
      w.db.prepare('UPDATE holders SET created = ? WHERE id = ?').run(start - 3 * 86400000, a);
      w.db.prepare('UPDATE econ_wallet SET tasks_done = 10 WHERE holder = ?').run(a);
      const seller = w.tab('A', 'seller'), item = w.e.store.stateOf(a).items.find((i) => i.kind === 'book.math');
      w.y.footCheck = () => ({ ok: true });
      seller.frame({ t: 'econ_mkt_list', req: 'expire-list', itemId: item.id, qty: 1, unit: 25 });
      const listing = lastResult(seller);
      assert.ok(listing.ok, JSON.stringify(listing));
      const expires = w.e.store.listingById(listing.listingId).expires;
      const row = () => w.db.prepare('SELECT state FROM econ_listings WHERE id = ?').get(listing.listingId).state;
      w.off(); w.at(expires + 1000);
      if (attempt) {
        w.db.exec("CREATE TEMP TRIGGER gate_fault BEFORE INSERT ON econ_meta WHEN NEW.k = 'gate_on_at' BEGIN SELECT RAISE(ABORT, 'gate write fault'); END");
        assert.equal(w.boot(true, true), null);
        assert.ok(w.hub.econHeld);
        assert.equal(row(), 'open', 'no expiry while the attach failed');
        w.db.exec('DROP TRIGGER temp.gate_fault');
      }
      w.at(expires - 10000);
      if (attempt) w.retry(); else w.boot(true, true);
      assert.equal(row(), 'open');
      const tab = w.tab('B'); w.y.footCheck = () => ({ ok: true });
      tab.frame({ t: 'econ_mkt_buy', req: 'expiry-review', listingId: listing.listingId, qty: 1, expectUnit: 25 });
      const r = lastResult(tab);
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.deepEqual(r.bought, { kind: 'book.math', qty: 1, total: 25 });
    } finally { w.end(); }
  });
}

test('the orphan sweep and the core expiry never run in an attach that fails; the retry that completes runs them', () => {
  const w = world();
  try {
    w.boot(); const a = w.account('A'); w.off();
    w.db.prepare('INSERT INTO econ_wallet (holder, silver) VALUES (?, 0)').run(999999); // an orphan (no YEAR holder)
    w.db.exec("CREATE TEMP TRIGGER launch_fault BEFORE INSERT ON econ_meta WHEN NEW.k = 'gate_on_at' BEGIN SELECT RAISE(ABORT, 'gate write fault'); END");
    assert.equal(w.boot(true), null);
    assert.ok(w.hub.econHeld);
    assert.ok(w.db.prepare('SELECT 1 FROM econ_wallet WHERE holder = 999999').get(), 'the orphan is untouched by the failed attach');
    assert.equal(w.logs.filter((l) => l.ev === 'econ_reconcile' || l.ev === 'econ_expire').length, 0);
    w.db.exec('DROP TRIGGER temp.launch_fault');
    w.retry();
    assert.equal(w.db.prepare('SELECT 1 FROM econ_wallet WHERE holder = 999999').get(), undefined, 'swept after the attach completed');
    assert.ok(a);
  } finally { w.end(); }
});

// ---- K3: one joined field per socket ----

test('after a failed identity-change join nothing is pushed (the Joe tick included) and frames answer retired', () => {
  const w = world();
  try {
    w.boot(); const a = w.account('A'); w.off(); w.session(a); w.boot(true); w.off(); w.declare(a); w.boot(true);
    w.db.exec("CREATE TEMP TRIGGER transient_refill BEFORE INSERT ON econ_tasks BEGIN SELECT RAISE(ABORT, 'transient refill'); END");
    const tab = w.tab('B'); tab.inbox.length = 0;
    tab.account = { pid: 'A', displayName: 'A' }; tab.frame({ t: 'year_hello' });
    assert.deepEqual(states(tab), [], 'the failed join pushed nothing');
    w.y.footCheck = () => ({ ok: true });
    w.at(start + 5000); w.tick();
    assert.deepEqual(states(tab), [], 'the Joe tick pushes nothing to a socket that has not joined');
    tab.frame({ t: 'econ_sort', req: 'failed-join-joe' });
    assert.equal(lastResult(tab).code, 'retired');
    assert.deepEqual(states(tab), []);
    // The fault goes: the next frame joins, and only then is the state shown.
    w.db.exec('DROP TRIGGER temp.transient_refill');
    tab.frame({ t: 'econ_sort', req: 'after-fault' });
    assert.equal(lastResult(tab).ok, true);
    assert.ok(states(tab).length >= 1);
  } finally { w.end(); }
});

test('a failed repeat hello clears joined: the next econ_page_buy answers retired and spends nothing', () => {
  const w = world();
  try {
    w.boot(); const a = w.account('A'); const tab = w.tab('A'); tab.inbox.length = 0;
    assert.ok(adjust(w.s, w.e.store, a, { silver: 2000 }, 'test balance').ok);
    const prepare = w.db.prepare.bind(w.db);
    w.db.prepare = (sql) => { if (sql === 'SELECT rev FROM econ_wallet WHERE holder = ?') throw new Error('join revision read fault'); return prepare(sql); };
    try {
      tab.frame({ t: 'econ_hello' });
      tab.frame({ t: 'econ_page_buy', req: 'still-locked' });
    } finally { w.db.prepare = prepare; }
    assert.equal(lastResult(tab).code, 'retired');
    const st = w.e.store.stateOf(a);
    assert.deepEqual([st.silver, st.pages], [2000, 1], 'nothing spent');
    assert.ok(w.logs.some((l) => l.ev === 'econ_locked'));
    // A join that succeeds lets the same frame through.
    tab.frame({ t: 'econ_page_buy', req: 'joined-again' });
    assert.equal(lastResult(tab).ok, true);
    assert.equal(w.e.store.stateOf(a).pages, 2);
  } finally { w.end(); }
});

test('a failed econ_hello read (before the join) also clears joined; sign-out clears it', () => {
  const w = world();
  try {
    w.boot(); const a = w.account('A'); const tab = w.tab('A');
    assert.ok(adjust(w.s, w.e.store, a, { silver: 2000 }, 'test').ok);
    const real = w.e.store.stateOf;
    w.e.store.stateOf = () => { throw new Error('state read fault'); };
    try { tab.frame({ t: 'econ_hello' }); } finally { w.e.store.stateOf = real; }
    tab.frame({ t: 'econ_page_buy', req: 'after-hello-read-fault' });
    // The page buy ran the join step itself (joined was cleared), which succeeded now: it is allowed, and only once.
    assert.equal(lastResult(tab).ok, true);
    // Sign-out: YEAR moves the socket to a fresh guest; the account's join is gone with it.
    tab.inbox.length = 0;
    tab.account = null; tab.frame({ t: 'year_hello' });
    const g = w.y.holderIdOf(tab);
    assert.notEqual(g, a);
    assert.ok(states(tab).every((m) => m.silver === 0), 'no state of the account after sign-out');
  } finally { w.end(); }
});

test('a socket whose join failed counts for nothing on the tick: no task arrival until it joins', () => {
  const w = world();
  try {
    w.boot(); const a = w.account('A'); w.declare(a);
    const one = w.tab('A', 'first');
    one.frame({ t: 'econ_enrol', req: 'k3-tick-enrol', courseId: 'math-1' });
    assert.equal(lastResult(one).ok, true);
    const open = () => w.db.prepare('SELECT COUNT(*) AS n FROM econ_tasks WHERE holder = ?').get(a).n;
    const arrived = () => w.db.prepare('SELECT COUNT(*) AS n FROM econ_tasks WHERE holder = ? AND arrived_at IS NOT NULL').get(a).n;
    assert.ok(open() > 0, 'tasks are open');
    one.ws.readyState = 3; one.ws.emit('close'); w.hub.conns.delete(one.id);
    const prepare = w.db.prepare.bind(w.db);
    w.db.prepare = (sql) => { if (sql === 'SELECT rev FROM econ_wallet WHERE holder = ?') throw new Error('join revision read fault'); return prepare(sql); };
    let two;
    try {
      two = w.tab('A', 'second'); // its binding is a join that fails
      w.y.footCheck = () => ({ ok: true }); // standing at every task's place
      w.at(start + 5000); w.tick();
      assert.equal(arrived(), 0, 'a socket that has not joined records no arrival');
      assert.deepEqual(states(two), []);
    } finally { w.db.prepare = prepare; }
    two.frame({ t: 'econ_sort', req: 'k3-tick-joins' });
    assert.equal(lastResult(two).ok, true);
    w.at(start + 7000); w.tick();
    assert.ok(arrived() > 0, 'after the join the tick records the arrival');
  } finally { w.end(); }
});

test('a seller tab whose join failed hears no sale live (and marks nothing seen); its join brings it in soldWhileAway', () => {
  const w = world();
  try {
    w.chat = makeChat(); w.chat.add('A'); w.chat.add('B');
    w.boot(false, true);
    const a = w.account('A'), b = w.account('B');
    assert.ok(adjust(w.s, w.e.store, a, { silver: 1000 }, 'test').ok);
    w.declare(b); assert.ok(adjust(w.s, w.e.store, b, { silver: 1000 }, 'test').ok);
    assert.ok(adjust(w.s, w.e.store, a, { kind: 'book.math', qty: 1 }, 'test').ok);
    w.declare(a);
    w.db.prepare('UPDATE holders SET created = ? WHERE id = ?').run(start - 3 * 86400000, a);
    w.db.prepare('UPDATE econ_wallet SET tasks_done = 10 WHERE holder = ?').run(a);
    const seller = w.tab('A', 'seller'), item = w.e.store.stateOf(a).items.find((i) => i.kind === 'book.math');
    w.y.footCheck = () => ({ ok: true });
    seller.frame({ t: 'econ_mkt_list', req: 'k3-sold-list', itemId: item.id, qty: 1, unit: 25 });
    const listing = lastResult(seller);
    assert.ok(listing.ok, JSON.stringify(listing));
    seller.ws.readyState = 3; seller.ws.emit('close'); w.hub.conns.delete(seller.id);
    const prepare = w.db.prepare.bind(w.db);
    // A's joins fail (the join's revision read, for A only); B's do not.
    w.db.prepare = (sql) => {
      const st = prepare(sql);
      if (sql !== 'SELECT rev FROM econ_wallet WHERE holder = ?') return st;
      const get = st.get.bind(st);
      st.get = (h) => { if (h === a) throw new Error('join revision read fault'); return get(h); };
      return st;
    };
    let away;
    try {
      away = w.tab('A', 'away'); // its binding is a join that fails
      const buyer = w.tab('B', 'buyer');
      buyer.frame({ t: 'econ_mkt_buy', req: 'k3-sold-buy', listingId: listing.listingId, qty: 1, expectUnit: 25 });
      assert.equal(lastResult(buyer).ok, true);
      assert.deepEqual(away.inbox.filter((m) => m.t === 'econ_mkt_sold' || m.t === 'econ_state'), [], 'nothing for a socket that has not joined');
    } finally { w.db.prepare = prepare; }
    away.frame({ t: 'econ_hello' });
    const st = states(away).at(-1);
    assert.equal(st?.soldWhileAway?.length, 1, JSON.stringify(st?.soldWhileAway));
  } finally { w.end(); }
});

// ---- non-gating ----

test('one change, one push: a successful account switch onto an account with no wallet row sends one econ_state, after the microtasks drained', async () => {
  const w = world();
  try {
    const a = w.account('A'); w.declare(a); w.boot(); const tab = w.tab('B');
    await drain();
    assert.equal(w.db.prepare('SELECT 1 FROM econ_wallet WHERE holder = ?').get(a), undefined, 'no wallet row yet');
    tab.inbox.length = 0; tab.account = { pid: 'A', displayName: 'A' }; tab.frame({ t: 'year_hello' });
    await drain(); await drain();
    const s = states(tab).map((m) => [m.silver, m.rev]);
    assert.equal(s.length, 1, JSON.stringify(s));
    assert.equal(s[0][0], 200);
  } finally { w.end(); }
});

test('a repeated econ_hello still answers with the state (the asking tab is always sent one)', async () => {
  const w = world();
  try {
    w.boot(); w.account('A'); const tab = w.tab('A');
    await drain();
    tab.inbox.length = 0; tab.frame({ t: 'econ_hello' }); await drain();
    assert.equal(states(tab).length, 1);
    tab.inbox.length = 0; tab.frame({ t: 'econ_hello' }); await drain();
    assert.equal(states(tab).length, 1);
  } finally { w.end(); }
});

test('ECON hears hub.auth.onChange and pushes `student` to that tab at once (a late @unr.edu verification under STUDENT_GATE=1)', async () => {
  const students = new Set(), hooks = [];
  const auth = { gate: true, isStudent: (c) => students.has(c?.id), canStudy: (c) => students.has(c?.id), onChange(fn) { hooks.push(fn); return () => hooks.splice(hooks.indexOf(fn), 1); } };
  const w = world({ auth });
  try {
    const before = hooks.length; // YEAR's own
    w.boot(); w.account('A'); const tab = w.tab('A');
    await drain();
    assert.equal(states(tab).at(-1).student, false);
    assert.equal(hooks.length, before + 1, 'ECON subscribed');
    tab.inbox.length = 0;
    students.add(tab.id);
    for (const fn of [...hooks]) fn(tab, { student: true });
    assert.equal(states(tab).length, 1);
    assert.equal(states(tab)[0].student, true);
    w.off();
    assert.equal(hooks.length, before, 'close() unsubscribes');
  } finally { w.end(); }
});

test('an econ_meta table without (k, v) is a schema read and found different: refused, not held', () => {
  const w = world();
  try {
    w.db.exec('CREATE TABLE econ_meta (a TEXT, b TEXT)');
    assert.deepEqual(econSchemaStatus(w.db), { state: 'refused', found: 'an econ_meta table without (k, v)' });
    assert.equal(w.boot(), null);
    assert.equal(w.hub.econHeld ?? null, null, 'refused, no retry');
    assert.ok(w.logs.some((l) => l.ev === 'econ_schema_refused'));
  } finally { w.end(); }
});

test('the admin CLI takes its transaction hooks off an injected YEAR store', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'econ-r24-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { DATA_DIR: dir, USER: 'r24-review' };
  const ys = openYearStore({ env });
  try {
    openEconStore({ yearStore: ys }).detach(); // launched
    const real = ys.setTxHooks.bind(ys);
    let active = 0;
    ys.setTxHooks = (h) => { const clear = real(h); active++; return () => { active--; clear(); }; };
    const lines = [];
    assert.equal(run(['econ', 'report'], { env, out: (x) => lines.push(x), yearStore: ys }), 0);
    assert.equal(active, 0, 'the hooks were taken off again');
  } finally { ys.close(); }
});
