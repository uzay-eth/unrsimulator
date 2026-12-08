// ECON: the launch, admin writes with a merge pending, and held windows, each in its own event order.
// J1: ECON launches at the first attach that completes; before it nothing is held, and the launch snapshot covers
// every holder declared by then. J2: every admin write refuses while a merge is pending (or before launch). J3: only a
// schema read and found different is refused; any read error holds with the retry. J4: an attach writes nothing
// durable unless it completes (the launch snapshot, the grandfather pass and gate_on_at commit last). J5: a failed join
// pushes nothing. J6: the report lists held windows only. Plus the round's non-gating items.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { attachYear } from '../year/index.js';
import { loadYearCampus } from '../year/campus.js';
import { openYearStore } from '../year/store.js';
import { run } from '../admin/cli.js';
import { attachEcon } from './index.js';
import { openEconStore } from './store.js';
import { adjust } from './admin.js';

const campus = loadYearCampus();
const start = 1_700_000_000_000;

/** The observations.mjs world: YEAR in memory, ECON on demand, tabs on an EventEmitter socket. */
function world() {
  const joins = new Set();
  const logs = [];
  let t = start, e;
  const hub = {
    conns: new Map(), stats: { msgsIn: 0, bytesIn: 0 }, now: () => t,
    log: (ev, data) => logs.push({ ev, ...data }), onJoin(fn) { joins.add(fn); return () => joins.delete(fn); }, onTick: () => () => {},
    send(conn, msg) { conn.inbox.push(msg); return true; }, broadcast() {}, setLook() {},
  };
  const y = attachYear(hub, { YEAR_ENABLED: '1', NO_DAILY_CAP: '1' }, { force: true, dbFile: ':memory:', campus, now: () => t });
  const s = y.store, db = s.db;
  const w = {
    y, s, db, hub, logs, get e() { return e; }, at(at) { t = at; },
    account: (name) => Number(s.account(name).id), guest: (name) => Number(s.createGuest(name).id),
    declare(h) { s.grantDeed(h, 'xp-fixture', 5000); assert.ok(s.declareDepartment(h, 'math', 5).ok); },
    session(h, c = 'math-1') { const r = s.recordCourseSession(h, c, 0, t); assert.ok(r.ok, JSON.stringify(r)); return r.sessionId; },
    merge(g, a) { assert.ok(s.mergeGuestToAccount(g, a, t).merged); },
    boot(gate = false) { e = attachEcon(hub, { ECON_ENABLED: '1', ECON_BOOK_GATE: gate ? '1' : '0' }, { now: () => t }); return e; },
    retry() { e = hub.econHeld.retry(); assert.ok(e, 'the retry attached'); return e; },
    off() { e?.close(); e = null; }, end() { hub.econHeld?.stop(); e?.close(); y.close(); },
    tab(pid, id = 'test1') {
      const ws = new EventEmitter(); ws.readyState = 1;
      const c = { id, ws, inbox: [], account: { pid, displayName: pid }, name: pid, meta: {}, phase: 'live', ready: true, level: 1, mv: {}, pos: { x: 0, y: 0, z: 0 }, buckets: { '*': { take: () => true } }, known: new Set(), onMsg() {} };
      ws.on('message', c.onMsg); hub.conns.set(c.id, c); for (const fn of joins) fn(c);
      c.frame = (m) => ws.emit('message', Buffer.from(JSON.stringify(m)), false);
      c.frame({ t: 'year_hello' });
      return c;
    },
  };
  return w;
}

/** The first prepared statement whose SQL contains `match` throws SQLITE_BUSY on its first `method` call. */
function transientRead(w, match, method = 'get') {
  const prep = w.db.prepare.bind(w.db);
  let hit = false;
  w.db.prepare = function (sql) {
    const stmt = prep(sql);
    if (!hit && sql.includes(match)) {
      const real = stmt[method].bind(stmt);
      stmt[method] = (...args) => { if (!hit) { hit = true; throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' }); } return real(...args); };
    }
    return stmt;
  };
  return () => { w.db.prepare = prep; return hit; };
}

const ledger = (w, h) => w.db.prepare('SELECT kind, qty_delta, silver_delta FROM econ_ledger WHERE holder = ? ORDER BY id').all(h)
  .map((r) => `${r.kind}:${r.qty_delta}:${r.silver_delta}`);

// ---- J1: launch is the first attach that completes ----

test('a first attach held before ECON ever launched pays the launch snapshot at the retry, to a player declared during the hold; no held window', () => {
  const w = world();
  try {
    let hit = false;
    const prep = w.db.prepare.bind(w.db);
    w.db.prepare = (sql) => { if (!hit && sql.includes('sqlite_master')) { hit = true; throw new Error('SQLITE_BUSY'); } return prep(sql); };
    assert.equal(w.boot(), null);
    w.db.prepare = prep;
    assert.ok(w.hub.econHeld, 'held with the retry (J3: a read error)');
    w.at(start + 1000);
    const a = w.account('A'); w.declare(a); w.session(a);
    w.at(start + 3000);
    w.retry();
    const tab = w.tab('A'); tab.frame({ t: 'econ_hello' });
    assert.ok(tab.inbox.some((m) => m.t === 'econ_state' && m.silver === 200));
    // The launch snapshot at the retry covers every holder declared by then (J1): the launch starter and the welcome;
    // the launch's books pass counts the lesson attended before it (5 books a lesson, a zero-delta progress row).
    assert.deepEqual(ledger(w, a), ['progress:0:0', 'starter:2:100', 'welcome:0:100']);
    assert.equal(w.e.store.booksRead(a, 'math-1'), 5);
    assert.equal(w.e.store.meta('econ_launch_at'), String(start + 3000), 'launched at the attach that completed');
    assert.deepEqual(w.e.store.ungranted().held, { windows: [] }, 'nothing is held before launch');
  } finally { w.end(); }
});

test('a first attach that creates the tables and then fails has not launched: no snapshot, no window; the retry launches with the holders of that moment', () => {
  const w = world();
  try {
    const early = w.account('early');
    const orig = w.hub.onJoin;
    w.hub.onJoin = () => { throw new Error('transient join registration'); };
    assert.equal(w.boot(), null);
    w.hub.onJoin = orig;
    assert.ok(w.hub.econHeld);
    const meta = (k) => w.db.prepare('SELECT v FROM econ_meta WHERE k = ?').get(k)?.v ?? null;
    assert.equal(meta('schema_id') != null, true, 'the tables exist (empty)');
    assert.deepEqual([meta('econ_launch_at'), meta('welcome_max_holder'), meta('econ_held_since')], [null, null, null], 'not launched, nothing held');
    w.at(start + 5000);
    const late = w.account('late'); w.declare(late);
    w.retry();
    assert.equal(meta('econ_launch_at'), String(start + 5000));
    assert.equal(Number(meta('welcome_max_holder')), late, 'every holder of the launch moment');
    const ta = w.tab('early', 't-early'); ta.frame({ t: 'econ_hello' });
    const tl = w.tab('late', 't-late'); tl.frame({ t: 'econ_hello' });
    assert.deepEqual(ledger(w, early), ['welcome:0:100']);
    assert.deepEqual(ledger(w, late), ['starter:2:100', 'welcome:0:100']);
    assert.deepEqual(w.e.store.ungranted().held.windows, []);
  } finally { w.end(); }
});

test('after launch a failed attach opens a held window with its reason; it closes at the attach that ends it', () => {
  const w = world();
  try {
    w.boot(); w.off();
    const orig = w.hub.onJoin;
    w.at(start + 1000);
    w.hub.onJoin = () => { throw new Error('transient join registration'); };
    assert.equal(w.boot(), null);
    w.hub.onJoin = orig;
    w.at(start + 9000);
    w.retry();
    const win = w.e.store.ungranted().held.windows;
    assert.deepEqual(win.map((x) => [x.from, x.to]), [[start + 1000, start + 9000]]);
    assert.match(win[0].reason, /^start: transient join registration/);
  } finally { w.end(); }
});

// ---- J2: every admin write refuses while a merge is pending ----

function cliWorld(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'econ-r23-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { DATA_DIR: dir, USER: 'r23-review' };
  const cli = (...argv) => { const lines = []; const exit = run(argv, { env, out: (x) => lines.push(x) }); return { exit, lines }; };
  return { env, cli };
}

for (const credit of [false, true]) {
  test(`admin ${credit ? 'credit' : 'debit'} (J2): econ adjust with a pending merge refuses, exits non-zero and writes nothing; after the replay it applies`, (t) => {
    const { env, cli } = cliWorld(t);
    let y = openYearStore({ env });
    openEconStore({ yearStore: y }).detach(); // launched, as by a server that ran
    const a = Number(y.account('account').id), g = Number(y.createGuest('guest').id);
    y.close();
    assert.equal(cli('econ', 'adjust', `holder=${a}`, 'silver', credit ? '+99999900' : '+100000000', 'review').exit, 0);
    assert.equal(cli('econ', 'adjust', `holder=${g}`, 'silver', '+100', 'review').exit, 0);
    y = openYearStore({ env }); assert.ok(y.mergeGuestToAccount(g, a).merged); y.close();
    const before = (() => { const ys = openYearStore({ env }); const n = ys.db.prepare('SELECT COUNT(*) AS n FROM econ_ledger').get().n; const s = ys.db.prepare('SELECT silver FROM econ_wallet WHERE holder = ?').get(a).silver; ys.close(); return [n, s]; })();
    const r = cli('econ', 'adjust', `holder=${a}`, 'silver', credit ? '+100' : '-100', 'review');
    assert.notEqual(r.exit, 0);
    assert.deepEqual(r.lines, ['error: pending merges: start the server so ECON can reconcile']);
    const m = cli('econ', 'market', 'on');
    assert.notEqual(m.exit, 0);
    assert.deepEqual(m.lines, ['error: pending merges: start the server so ECON can reconcile'], 'every ECON write command');
    let ys = openYearStore({ env });
    assert.deepEqual([ys.db.prepare('SELECT COUNT(*) AS n FROM econ_ledger').get().n, ys.db.prepare('SELECT silver FROM econ_wallet WHERE holder = ?').get(a).silver], before, 'nothing written');
    assert.equal(ys.db.prepare("SELECT v FROM econ_meta WHERE k = 'market_mode'").get(), undefined);
    const es = openEconStore({ yearStore: ys, launch: false }); assert.ok(es.replayPendingMerges().ok); es.detach(); ys.close();
    const after = cli('econ', 'adjust', `holder=${a}`, 'silver', credit ? '+100' : '-100', 'review');
    ys = openYearStore({ env });
    const balance = ys.db.prepare('SELECT silver FROM econ_wallet WHERE holder = ?').get(a).silver;
    ys.close();
    // One order only: the replay first (debit: the guest's 100 dropped at the cap, then -100; credit: refused at the cap).
    if (credit) assert.deepEqual([after.exit, after.lines], [2, ['error: adjust refused: silver_cap (silver 100000000)']]);
    else assert.deepEqual([after.exit, balance], [0, 99999900]);
  });
}

test('before ECON has launched every admin write refuses (the tables of a failed first attach); report still reads', (t) => {
  const { env, cli } = cliWorld(t);
  const y = openYearStore({ env });
  const es = openEconStore({ yearStore: y, launch: false }); // what a first attach that then failed leaves
  const a = Number(y.account('account').id);
  es.detach(); y.close();
  const r = cli('econ', 'adjust', `holder=${a}`, 'silver', '+5', 'review');
  assert.deepEqual([r.exit, r.lines], [2, ['error: ECON has not launched: start the server with ECON_ENABLED=1 first']]);
  assert.equal(cli('econ', 'market', 'on').exit, 2);
  assert.equal(cli('econ', 'report').exit, 0);
  const ys = openYearStore({ env });
  assert.equal(ys.db.prepare("SELECT v FROM econ_meta WHERE k = 'econ_launch_at'").get(), undefined, 'the CLI never launches');
  ys.close();
});

test('the store-level adjust refuses inside its transaction while a merge is pending (an admin credit before the replay)', () => {
  const w = world();
  try {
    w.boot();
    const a = w.account('A'), g = w.guest('G');
    assert.ok(adjust(w.s, w.e.store, a, { silver: 99999900 }, 'prior balance').ok);
    assert.ok(adjust(w.s, w.e.store, g, { silver: 100 }, 'prior balance').ok);
    w.off(); w.merge(g, a);
    const store = openEconStore({ yearStore: w.s, now: () => start, launch: false });
    assert.equal(store.pendingMerges().length, 1);
    assert.deepEqual(adjust(w.s, store, a, { silver: 100 }, 'credit', start), { ok: false, code: 'pending_merges' });
    store.detach();
    w.boot();
    assert.equal(w.e.store.stateOf(a).silver, 100000000);
  } finally { w.end(); }
});

// ---- J3: a read error is a hold, never a refusal ----

for (const key of ['schema_id', 'schema_version']) {
  test(`SQLITE_BUSY on ${key} holds ECON with the retry (not econ_schema_refused); the retry attaches`, () => {
    const w = world();
    try {
      w.boot(); w.off();
      const restore = transientRead(w, `WHERE k = '${key}'`);
      assert.equal(w.boot(), null);
      assert.equal(restore(), true, 'the fault fired');
      assert.equal(w.logs.some((l) => l.ev === 'econ_schema_refused'), false);
      const held = w.logs.filter((l) => l.ev === 'econ_held');
      assert.equal(held.length, 1);
      assert.equal(held[0].step, 'schema');
      assert.ok(w.hub.econHeld, 'the 60 s retry');
      w.at(start + 60_000);
      w.retry();
      assert.ok(w.hub.econ);
    } finally { w.end(); }
  });
}

test('SQLITE_BUSY listing the ECON objects holds too; a schema read and found different is still refused (no retry)', () => {
  const w = world();
  try {
    w.boot(); w.off();
    const restore = transientRead(w, "name GLOB 'econ_*' OR tbl_name GLOB 'econ_*'", 'all');
    assert.equal(w.boot(), null);
    assert.equal(restore(), true);
    assert.ok(w.hub.econHeld);
    w.retry(); w.off();
    w.db.exec('CREATE TABLE econ_r23_unknown (x)');
    assert.equal(w.boot(), null);
    assert.equal(w.hub.econHeld ?? null, null);
    assert.ok(w.logs.some((l) => l.ev === 'econ_schema_refused'));
  } finally { w.db.exec('DROP TABLE IF EXISTS econ_r23_unknown'); w.end(); }
});

// ---- J4: an attach writes nothing durable unless it completes ----

test('a hub.onJoin failure on the first gate-on attach writes no gate_on_at; the retry grandfathers the course begun while held, and its next session is free', () => {
  const w = world();
  try {
    w.boot(); const a = w.account('A'); w.declare(a); w.off();
    const orig = w.hub.onJoin;
    w.hub.onJoin = () => { throw new Error('transient join registration'); };
    assert.equal(w.boot(true), null);
    w.hub.onJoin = orig;
    assert.ok(w.hub.econHeld);
    assert.equal(w.db.prepare("SELECT v FROM econ_meta WHERE k = 'gate_on_at'").get(), undefined, 'nothing of the failed attach');
    w.at(start + 60_000); w.session(a);
    w.at(start + 120_000); w.retry();
    assert.equal(w.e.store.meta('gate_on_at'), String(start + 120_000));
    assert.deepEqual(w.e.store.enrolled(a).map((r) => [r.courseId, r.grandfathered]), [['math-1', true]]);
    const r = w.s.recordCourseSession(a, 'math-1', 0, start + 180_000);
    assert.ok(r.ok, JSON.stringify(r));
  } finally { w.end(); }
});

test('a launch step that fails (the grandfather pass) rolls the launch snapshot back with it and holds', () => {
  const w = world();
  try {
    const a = w.account('A'); w.declare(a); w.session(a);
    // The tables exist (a failed earlier attach); the grandfather insert then fails inside the launch transaction.
    const es = openEconStore({ yearStore: w.s, launch: false }); es.detach();
    w.db.exec("CREATE TEMP TRIGGER r23_grand BEFORE INSERT ON econ_grandfather BEGIN SELECT RAISE(ABORT, 'grandfather fault'); END");
    assert.equal(w.boot(true), null);
    const meta = (k) => w.db.prepare('SELECT v FROM econ_meta WHERE k = ?').get(k)?.v ?? null;
    assert.deepEqual([meta('econ_launch_at'), meta('gate_on_at')], [null, null]);
    assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM econ_launch_starter').get().n, 0);
    assert.equal(w.logs.filter((l) => l.ev === 'econ_held').at(-1).step, 'launch');
    w.db.exec('DROP TRIGGER temp.r23_grand');
    w.retry();
    assert.ok(meta('econ_launch_at') && meta('gate_on_at'));
  } finally { w.end(); }
});

// ---- J5: a failed join pushes nothing ----

test('a failed account-switch join pushes no econ_state and frames answer retired; after the fault the hello shows 3 tasks', () => {
  const w = world();
  try {
    w.boot(); const a = w.account('A'); w.off(); w.session(a); w.boot(true); w.off(); w.declare(a); w.boot(true);
    assert.equal(w.e.store.debtOf(a), null);
    w.db.exec("CREATE TEMP TRIGGER transient_refill BEFORE INSERT ON econ_tasks BEGIN SELECT RAISE(ABORT,'transient refill'); END");
    const tab = w.tab('B'); tab.inbox.length = 0;
    tab.account = { pid: 'A', displayName: 'A' }; tab.frame({ t: 'year_hello' });
    assert.ok(w.logs.some((m) => m.ev === 'econ_locked'), 'the join failed');
    assert.deepEqual(tab.inbox.filter((m) => m.t === 'econ_state'), [], 'nothing pushed');
    tab.frame({ t: 'econ_sort', req: 'r23-sort' });
    assert.deepEqual(tab.inbox.filter((m) => m.t === 'econ_result').map((m) => [m.req, m.ok, m.code]), [['r23-sort', false, 'retired']]);
    w.db.exec('DROP TRIGGER temp.transient_refill');
    tab.frame({ t: 'econ_hello' });
    const states = tab.inbox.filter((m) => m.t === 'econ_state');
    assert.equal(states.length, 1, 'one push');
    assert.equal(states[0].tasks.length, 3);
  } finally { w.end(); }
});

test('a successful identity change pushes the state exactly once', () => {
  const w = world();
  try {
    w.boot(); const a = w.account('A'); w.declare(a);
    const tab = w.tab('B'); tab.inbox.length = 0;
    tab.account = { pid: 'A', displayName: 'A' }; tab.frame({ t: 'year_hello' });
    assert.equal(tab.inbox.filter((m) => m.t === 'econ_state').length, 1);
  } finally { w.end(); }
});

// ---- non-gating ----

test('a refused withRequest inside a larger transaction drops the refill mark it made (no tasks, no receipt)', () => {
  const w = world();
  try {
    w.boot(); const a = w.account('A'); w.off(); w.session(a); w.boot(true); w.off(); w.declare(a); w.boot(true);
    const es = w.e.store;
    const before = es.openTasks(a).length;
    const r = es.withRequest(a, 'normal_request', () => { assert.ok(es.settleInTx(a).ok); return { ok: false, code: 'declined' }; });
    assert.deepEqual(r, { ok: false, code: 'declined' });
    assert.equal(es.openTasks(a).length, before);
    assert.equal(w.db.prepare("SELECT COUNT(*) AS n FROM econ_requests WHERE req_id = 'normal_request'").get().n, 0);
  } finally { w.end(); }
});

test('a rolled-back session adds nothing to the chest metric', () => {
  const w = world();
  try {
    w.boot(); const a = w.account('A'); w.off(); w.session(a); w.boot(true); w.off(); w.declare(a); w.boot(true);
    w.db.exec("CREATE TEMP TRIGGER refill_fails BEFORE INSERT ON econ_tasks BEGIN SELECT RAISE(ABORT,'refill fails'); END");
    assert.throws(() => w.s.recordCourseSession(a, 'math-1', 0, start + 50_000), /refill fails/);
    assert.deepEqual([w.e.stats.sessionChests, w.db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'session_chest'").get().n], [0, 0]);
    w.db.exec('DROP TRIGGER temp.refill_fails');
    assert.ok(w.s.recordCourseSession(a, 'math-1', 0, start + 60_000).ok);
    assert.deepEqual([w.e.stats.sessionChests, w.db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'session_chest'").get().n], [1, 1]);
  } finally { w.end(); }
});

test('attachYear.close() clears the transaction hooks of an injected store', () => {
  const ys = openYearStore({ file: ':memory:', now: () => start });
  const hub = { conns: new Map(), stats: {}, now: () => start, log() {}, onJoin: () => () => {}, onTick: () => () => {}, send() {}, broadcast() {}, setLook() {} };
  const y = attachYear(hub, { YEAR_ENABLED: '1' }, { force: true, store: ys, campus, now: () => start });
  let calls = 0;
  ys.setTxHooks({ beforeCommit: () => { calls++; } });
  ys.tx(() => {});
  assert.equal(calls, 1);
  y.close();
  ys.tx(() => {});
  assert.equal(calls, 1, 'cleared');
  ys.close();
});

// The hello's join reads nothing outside its transaction (no revision read: the join
// reads what changed inside it). A state read that fails after the join committed is the push's alone: logged, nothing
// sent, and the join stands (no econ_locked); the next push shows the state.
test('an econ_hello whose state read fails after its join committed sends nothing and does not fail the join', () => {
  const w = world();
  try {
    w.boot(); w.account('A');
    const tab = w.tab('A'); tab.inbox.length = 0;
    const real = w.e.store.stateOf;
    w.e.store.stateOf = () => { throw new Error('state read fault'); };
    tab.frame({ t: 'econ_hello' });
    w.e.store.stateOf = real;
    assert.ok(w.logs.some((l) => l.ev === 'econ_err' && l.where === 'state' && /state read fault/.test(l.err)));
    assert.ok(!w.logs.some((l) => l.ev === 'econ_locked'));
    assert.deepEqual(tab.inbox.filter((m) => m.t === 'econ_state'), []);
    assert.equal(w.e.stats.locked, 0);
    // With the read back, the next hello shows the state.
    tab.frame({ t: 'econ_hello' });
    assert.equal(tab.inbox.filter((m) => m.t === 'econ_state').length, 1);
  } finally { w.end(); }
});
