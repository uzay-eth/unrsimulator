// ECON: refills, the attach's error boundary and the held report, each in its own event order.
// H1: a refill runs once per transaction, after its last YEAR write and before its commit (YEAR's tx() beforeCommit):
// ECON hooks inside a YEAR transaction only mark the holder. H3: one error boundary over the whole attach (the schema
// check, the pending-merge listing, the replay, the hook install): any failure holds ECON with the 60 s retry. The
// report lists held-window sessions by identity and keeps an account's own unpaid completion after a guest-baseline
// merge. These tests drive YEAR and ECON in process with a stub hub (no sockets), as the review fixtures did; the
// socket cases (H2) are in econ.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { attachYear } from '../year/index.js';
import { loadYearCampus } from '../year/campus.js';
import { attachEcon } from './index.js';

const campus = loadYearCampus();
const DAY = 86_400_000;
const T = 1_700_000_000_000;

/** One YEAR (in memory) and ECON attached on demand (the check.mjs fixture). */
function fixture(cap = '1') {
  let t = T, e = null;
  const logs = [];
  const hub = {
    conns: new Map(), stats: {}, now: () => t,
    log: (ev, data) => logs.push({ ev, ...data }), onJoin: () => () => {}, onTick: () => () => {}, send() {}, broadcast() {}, setLook() {},
  };
  const y = attachYear(hub, { YEAR_ENABLED: '1', NO_DAILY_CAP: cap }, { force: true, dbFile: ':memory:', campus, now: () => t, classDurationMs: 0, classCooldownMs: 0 });
  const x = {
    hub, logs, y, ys: y.store, db: y.store.db,
    get e() { return e; },
    get t() { return t; },
    at(v) { t = v; },
    boot(gate = 0) { e = attachEcon(hub, { ECON_ENABLED: '1', ECON_BOOK_GATE: String(gate) }, { now: () => t }); return e; },
    retry() { e = hub.econHeld.retry(); return e; },
    off() { hub.econHeld?.stop(); e?.close(); e = null; },
    end() { x.off(); y.close(); },
    declare(h, dept = 'math') { x.ys.grantDeed(h, 'level', 5000); assert.equal(x.ys.declareDepartment(h, dept, 5).ok, true); },
    rewards(h) { return Number(x.db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'course_reward' AND silver_delta > 0").get(h).n); },
    tasks(h) { return e.store.openTasks(h).map((r) => r.deptId); },
    enrolled(h) { return e.store.enrolled(h).map((r) => r.courseId); },
  };
  return x;
}

// ---- H1: one refill per transaction, against its final state ----

/**
 * /: the holder is grandfathered in cse-1 and math-1 (4 sessions each), declares math while ECON
 * is off, then one advising quest completes both with ECON on. welcomeDebt: the holder existed at launch and its first
 * touch is the quest (its hook pays the welcome). nres: a third grandfathered course (nres-1, keck) stays enrolled, so the
 * refill draws from nres alone.
 */
function advising(cap, { welcomeDebt, nres = false }) {
  const x = fixture(cap);
  try {
    let a;
    if (welcomeDebt) a = Number(x.ys.account('student').id);
    else { x.boot(0); x.off(); a = Number(x.ys.account('student').id); } // created after launch: owed no welcome
    for (let i = 0; i < 4; i++) for (const c of ['cse-1', 'math-1']) assert.ok(x.ys.recordCourseSession(a, c, 0, T + i * DAY).ok);
    if (nres) assert.ok(x.ys.recordCourseSession(a, 'nres-1', 0, T - DAY).ok);
    x.at(T + 4 * DAY);
    x.boot(1); // the grandfather pass
    assert.deepEqual(x.enrolled(a).sort(), (nres ? ['cse-1', 'math-1', 'nres-1'] : ['cse-1', 'math-1']).sort());
    assert.deepEqual(x.tasks(a), [], 'undeclared: no task');
    x.off();
    x.declare(a, 'math');
    x.boot(1);
    assert.deepEqual(x.tasks(a), [], 'nothing touched the holder since the boot');
    const r = x.ys.grantDeed(a, 'q:advising', 0, 0, T + 5 * DAY, { completeCourses: true });
    const st = x.e.store.stateOf(a);
    return {
      done: r.completedCourses.map((c) => c.courseId).sort(), enrolled: x.enrolled(a), tasks: x.tasks(a), rewards: x.rewards(a),
      silver: st.silver, settled: x.e._internals.settled(a), invariants: x.e.store.checkInvariants(),
    };
  } finally { x.end(); }
}

test('one advising quest completing cse-1 and math-1 issues no task for either, with and without welcome debt, cap on and off', () => {
  for (const cap of ['0', '1']) {
    for (const welcomeDebt of [true, false]) {
      assert.deepEqual(advising(cap, { welcomeDebt }), {
        done: ['cse-1', 'math-1'], enrolled: [], tasks: [], rewards: 2, silver: (welcomeDebt ? 100 : 0) + 200, settled: true, invariants: [],
      }, `cap ${cap}, welcome debt ${welcomeDebt}`);
    }
  }
});

test('with nres-1 still enrolled the quest\'s one refill draws nres tasks only', () => {
  for (const cap of ['0', '1']) {
    for (const welcomeDebt of [true, false]) {
      assert.deepEqual(advising(cap, { welcomeDebt, nres: true }), {
        done: ['cse-1', 'math-1'], enrolled: ['nres-1'], tasks: ['nres', 'nres', 'nres'], rewards: 2, silver: (welcomeDebt ? 100 : 0) + 200, settled: true, invariants: [],
      }, `cap ${cap}, welcome debt ${welcomeDebt}`);
    }
  }
});

test('the session that completes math-1 issues no math task; claims pay nothing extra', () => {
  for (const cap of ['0', '1']) {
    const x = fixture(cap);
    try {
      const a = Number(x.ys.account('student').id);
      x.ys.grantDeed(a, 'q:advising', 0, 0, T);
      for (let i = 1; i <= 3; i++) assert.ok(x.ys.recordCourseSession(a, 'math-1', 0, T + i * DAY).ok);
      x.at(T + 4 * DAY);
      x.boot(1);
      x.off();
      x.declare(a, 'math');
      x.boot(1);
      const r = x.ys.recordCourseSession(a, 'math-1', 0, T + 5 * DAY);
      assert.equal(r.ok, true);
      assert.deepEqual(r.completedCourses.map((c) => c.courseId), ['math-1']);
      assert.deepEqual({ enrolled: x.enrolled(a), tasks: x.tasks(a), rewards: x.rewards(a), silver: x.e.store.stateOf(a).silver, invariants: x.e.store.checkInvariants() },
        { enrolled: [], tasks: [], rewards: 1, silver: 200, invariants: [] }, `cap ${cap}`);
    } finally { x.end(); }
  }
});

test('a refill marked in a transaction that rolls back is dropped; the next transaction refills on its own state', () => {
  const x = fixture();
  try {
    x.boot(0);
    const a = Number(x.ys.account('student').id);
    x.declare(a, 'math');
    assert.equal(x.e.store.enrol(a, 'math-1').ok, true);
    assert.equal(x.tasks(a).length, 3);
    for (const t of x.e.store.openTasks(a)) x.db.prepare('DELETE FROM econ_tasks WHERE holder = ? AND seq = ?').run(a, t.seq);
    assert.throws(() => x.ys.tx(() => { x.e.store.settleInTx(a); throw new Error('rolled back'); }), /rolled back/);
    assert.deepEqual(x.tasks(a), [], 'the rollback dropped the mark: no task');
    assert.equal(x.e._internals.join(a), true); // the join step: a settle, debt or not, ends with the refill check (H2)
    assert.deepEqual(x.tasks(a), ['math', 'math', 'math']);
    assert.deepEqual(x.e.store.checkInvariants(), []);
  } finally { x.end(); }
});

test('with ECON closed YEAR\'s transactions run no ECON step (the tx hook is detached at close)', () => {
  const x = fixture();
  try {
    x.boot(0);
    const a = Number(x.ys.account('student').id);
    x.off();
    let ran = 0;
    const undo = x.ys.setTxHooks({ beforeCommit: () => { ran++; } });
    assert.ok(x.ys.recordCourseSession(a, 'math-1', 0, T).ok);
    assert.equal(ran, 1, 'a registered hook runs before the commit');
    undo();
    assert.ok(x.ys.recordCourseSession(a, 'math-1', 0, T + DAY).ok);
    assert.equal(ran, 1, 'unregistered: nothing runs');
  } finally { x.end(); }
});

// ---- H3: one error boundary over the whole attach ----

/** Make the first statement whose SQL contains `needle` throw on its first `method` call (a transient read failure). */
function failOnce(db, needle, method = 'all') {
  const prep = db.prepare.bind(db);
  const state = { hit: false };
  db.prepare = function (sql) {
    const s = prep(sql);
    if (!state.hit && sql.includes(needle)) {
      const real = s[method].bind(s);
      s[method] = (...args) => { if (state.hit) return real(...args); state.hit = true; throw new Error(`transient ${needle} read`); };
    }
    return s;
  };
  state.restore = () => { db.prepare = prep; };
  return state;
}

for (const step of ['schema', 'listing', 'replay', 'hooks', 'start']) {
  test(`a failure at the attach step "${step}" holds ECON (econ_held, hub.econHeld, the 60 s retry); YEAR runs as with ECON off; the retry attaches`, () => {
    const x = fixture();
    try {
      x.boot(0);
      const a = Number(x.ys.account('student').id), g = Number(x.ys.createGuest('g').id);
      x.declare(a, 'math');
      x.off();
      assert.ok(x.ys.mergeGuestToAccount(g, a, T).merged);
      let fault = null, undoFault = () => {};
      if (step === 'schema') fault = failOnce(x.db, 'sqlite_master');
      if (step === 'listing') fault = failOnce(x.db, 'AS account, h.merged_at AS at');
      if (step === 'replay') { x.db.exec("CREATE TEMP TRIGGER r22_fault BEFORE INSERT ON econ_merged BEGIN SELECT RAISE(ABORT, 'replay fault'); END"); undoFault = () => x.db.exec('DROP TRIGGER temp.r22_fault'); }
      if (step === 'hooks') {
        const real = x.y.onHolderChange;
        x.y.onHolderChange = () => { throw new Error('holder listener unavailable'); };
        undoFault = () => { x.y.onHolderChange = real; };
      }
      if (step === 'start') {
        const real = x.hub.onJoin;
        x.hub.onJoin = () => { throw new Error('join hook unavailable'); };
        undoFault = () => { x.hub.onJoin = real; };
      }
      assert.equal(x.boot(0), null, 'held, not attached');
      fault?.restore();
      if (fault) assert.equal(fault.hit, true, 'the fault fired');
      const held = x.hub.econHeld;
      assert.ok(held, 'hub.econHeld (the retry timer)');
      assert.equal(x.hub.econ ?? null, null);
      const ev = x.logs.filter((l) => l.ev === 'econ_held');
      assert.equal(ev.length, 1);
      assert.equal(ev[0].step, step === 'listing' ? 'replay' : step);
      assert.equal(x.logs.some((l) => l.ev === 'econ_attach_failed'), false);
      // YEAR runs as on main: a session pays nothing; no ECON hook is left registered.
      assert.ok(x.ys.recordCourseSession(a, 'math-1', 0, T + DAY).ok);
      assert.equal(Number(x.db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'session_chest'").get().n), 0);
      undoFault();
      x.at(T + DAY + 1000);
      assert.ok(x.retry(), 'the retry attached');
      assert.equal(x.hub.econHeld ?? null, null);
      assert.deepEqual(x.e.store.pendingMerges(), []);
      assert.ok(x.ys.recordCourseSession(a, 'math-1', 0, T + 2 * DAY).ok);
      assert.equal(Number(x.db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'session_chest' AND holder = ?").get(a).n), 1, 'live again');
      // The report lists the window (start, end, reason), never the sessions in it.
      const windows = x.e.store.ungranted().held.windows;
      assert.equal(windows.length, 1, 'one held window');
      assert.deepEqual([windows[0].from, windows[0].to], [T, T + DAY + 1000]);
      assert.ok(windows[0].reason.startsWith(step === 'listing' ? 'replay' : step), windows[0].reason);
      assert.equal(x.e.store.ungranted().held.sessions, undefined);
      assert.deepEqual(x.e.store.checkInvariants(), []);
    } finally { x.end(); }
  });
}

test('a refused schema is not held (no retry); a later boot on a fixed database attaches', () => {
  const x = fixture();
  try {
    x.boot(0);
    x.off();
    x.db.exec('CREATE TABLE econ_r22_unknown (x)');
    assert.equal(x.boot(0), null);
    assert.equal(x.hub.econHeld ?? null, null, 'refused: only an operator can change it');
    assert.ok(x.logs.some((l) => l.ev === 'econ_schema_refused'));
    x.db.exec('DROP TABLE econ_r22_unknown');
    assert.ok(x.boot(0));
  } finally { x.end(); }
});

// ---- the report ----

// The report lists held windows only, start, end and reason. YEAR
// rewrites session rows when it merges, so which sessions a window held cannot be told reliably; what
// was unpaid in a window is the operator's to judge. These replace the earlier per-session report tests.

test('the held report is the window (start, end, reason), with or without a clock setback inside it; paid sessions are paid as before', () => {
  for (const setback of [false, true]) {
    const x = fixture();
    try {
      x.boot();
      const h = Number(x.ys.account('student').id), g = Number(x.ys.createGuest('g').id);
      x.declare(h, 'math');
      assert.ok(x.ys.recordCourseSession(h, 'math-1', 0).ok);
      x.off(); assert.ok(x.ys.mergeGuestToAccount(g, h, T).merged);
      x.db.exec("CREATE TEMP TRIGGER review_hold BEFORE INSERT ON econ_merged BEGIN SELECT RAISE(ABORT,'fixture'); END");
      assert.equal(x.boot(), null); assert.ok(x.hub.econHeld);
      if (setback) x.at(T - 60_000); else x.at(T + 1);
      assert.ok(x.ys.recordCourseSession(h, 'math-1', 0).ok);
      x.at(T + 2); x.db.exec('DROP TRIGGER temp.review_hold');
      assert.ok(x.retry());
      assert.ok(x.ys.recordCourseSession(h, 'math-1', 0).ok);
      const held = x.e.store.ungranted().held;
      assert.deepEqual(Object.keys(held), ['windows'], 'windows only');
      assert.equal(held.windows.length, 1);
      assert.deepEqual([held.windows[0].from, held.windows[0].to], [T, T + 2], `setback ${setback}`);
      assert.match(held.windows[0].reason, new RegExp(`^replay \\(replaying guest ${g} into account ${h}\\): .*fixture`));
      assert.deepEqual(x.db.prepare("SELECT note FROM econ_ledger WHERE holder = ? AND kind = 'session_chest' ORDER BY id").all(h).map((s) => s.note), ['math-1#1', 'math-1#3']);
      assert.equal(x.e.store.meta('econ_held_carried'), null);
    } finally { x.end(); }
  }
});

test('two held windows that overlap in time after a clock setback are listed as two windows, each with its reason', () => {
  const x = fixture();
  try {
    x.boot();
    const h = Number(x.ys.account('student').id), g1 = Number(x.ys.createGuest('g1').id), g2 = Number(x.ys.createGuest('g2').id);
    x.declare(h, 'math');
    const hold = () => x.db.exec("CREATE TEMP TRIGGER r22_hold BEFORE INSERT ON econ_merged BEGIN SELECT RAISE(ABORT,'fixture'); END");
    const heal = () => x.db.exec('DROP TRIGGER temp.r22_hold');
    x.off(); x.at(T + 500); assert.ok(x.ys.mergeGuestToAccount(g1, h, T + 500).merged);
    hold(); x.at(T + 1000); assert.equal(x.boot(), null);
    x.at(T + 2000); assert.ok(x.ys.recordCourseSession(h, 'math-1', 0).ok);
    heal(); x.at(T + 3000); assert.ok(x.retry());
    x.off(); x.at(T + 4000); assert.ok(x.ys.mergeGuestToAccount(g2, h, T + 4000).merged);
    hold(); x.at(T); assert.equal(x.boot(), null);
    x.at(T + 100); assert.ok(x.ys.recordCourseSession(h, 'english-1', 0).ok);
    heal(); x.at(T + 5000); assert.ok(x.retry());
    const w = x.e.store.ungranted().held.windows;
    assert.deepEqual(w.map((v) => [v.from, v.to]), [[T + 1000, T + 3000], [T, T + 5000]]);
    assert.ok(w[0].reason.includes(`guest ${g1}`) && w[1].reason.includes(`guest ${g2}`), JSON.stringify(w));
  } finally { x.end(); }
});

test('a live merge and a forget leave nothing of a held window behind but the window (no carried sessions)', () => {
  const x = fixture();
  try {
    x.boot();
    const a = Number(x.ys.account('student').id), g = Number(x.ys.createGuest('g').id), g2 = Number(x.ys.createGuest('g2').id);
    x.declare(g, 'math');
    x.off(); x.at(T + 500); assert.ok(x.ys.mergeGuestToAccount(g2, a, T + 500).merged);
    x.db.exec("CREATE TEMP TRIGGER r22_hold BEFORE INSERT ON econ_merged BEGIN SELECT RAISE(ABORT,'fixture'); END");
    x.at(T + 1000); assert.equal(x.boot(), null);
    x.at(T + 2000); assert.ok(x.ys.recordCourseSession(g, 'math-1', 0).ok);
    x.db.exec('DROP TRIGGER temp.r22_hold'); x.at(T + 3000); assert.ok(x.retry());
    x.at(T + 4000); assert.ok(x.ys.mergeGuestToAccount(g, a, T + 4000).merged);
    const metaKeys = () => x.db.prepare("SELECT k FROM econ_meta WHERE k LIKE 'econ_held%' ORDER BY k").all().map((r) => r.k);
    assert.deepEqual(metaKeys(), ['econ_held_windows']);
    assert.deepEqual(x.e.store.ungranted().held.windows.map((v) => [v.from, v.to]), [[T + 1000, T + 3000]]);
    assert.ok(x.ys.forgetAccount('student'));
    assert.deepEqual(metaKeys(), ['econ_held_windows'], 'the window stays (it is about the server, not a player)');
  } finally { x.end(); }
});

test('an account\'s own unpaid completion stays listed after it merges a guest whose baseline holds the same course', () => {
  const x = fixture();
  try {
    const g = Number(x.ys.createGuest('baseline').id);
    const complete = (h) => { x.ys.grantDeed(h, 'q:advising', 0, 0); for (let i = 0; i < 4; i++) assert.ok(x.ys.recordCourseSession(h, 'math-1', 0).ok); };
    complete(g);
    x.boot(); const a = Number(x.ys.account('student').id);
    x.off(); x.at(T + 100_000); complete(a); x.boot();
    const before = x.e.store.ungranted().courses.map((u) => [u.holder, u.courseId]);
    assert.deepEqual(before, [[a, 'math-1']]);
    x.at(T + 200_000); assert.ok(x.ys.mergeGuestToAccount(g, a).merged);
    assert.deepEqual(x.e.store.ungranted().courses.map((u) => [u.holder, u.courseId]), [[a, 'math-1']], 'still listed');
    assert.equal(Number(x.db.prepare("SELECT count(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'course_reward'").get(a).n), 0);
  } finally { x.end(); }
});

test('a guest\'s baseline course that the merge brought the account becomes its baseline (not listed), live and replayed', () => {
  for (const live of [true, false]) {
    const x = fixture();
    try {
      const g = Number(x.ys.createGuest('baseline').id);
      x.ys.grantDeed(g, 'q:advising', 0, 0);
      for (let i = 0; i < 4; i++) assert.ok(x.ys.recordCourseSession(g, 'math-1', 0, T + i * DAY).ok);
      x.at(T + 4 * DAY);
      x.boot(); const a = Number(x.ys.account('student').id);
      if (!live) x.off();
      x.at(T + 5 * DAY); assert.ok(x.ys.mergeGuestToAccount(g, a).merged);
      if (!live) assert.ok(x.boot());
      assert.deepEqual(x.ys.stateOf(a).coursesCompleted, ['math-1']);
      assert.deepEqual(x.e.store.ungranted().courses, [], `live ${live}`);
    } finally { x.end(); }
  }
});
