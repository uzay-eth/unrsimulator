// ECON: merges made while ECON was off, refills and admin writes, each in its own event order.
// G1: ECON is on only with zero pending merges (every ECON-off merge is replayed first, in YEAR's order; a replay that
// fails holds ECON off, YEAR as on main, and a retry attaches). G2: an offline replay need not equal a live merge; it
// is deterministic. G3: hygiene removes everything stale first, then refills once.
// These tests drive YEAR and ECON in process with a stub hub (no sockets), as the review fixtures did.
import test from 'node:test';
import assert from 'node:assert/strict';
import { attachYear } from '../year/index.js';
import { loadYearCampus } from '../year/campus.js';
import { attachEcon } from './index.js';
import { adjust, holderRefBeyondEcon, liveHolderRef, parseHolderRef, report } from './admin.js';
import { courseById } from '../../shared/academics.js';
import { giveBooks, readLastBook } from './testdata/books.mjs';

const campus = loadYearCampus();
const DAY = 86_400_000;
const T = 1_700_000_000_000;

/** One YEAR (in memory) and ECON attached on demand. cap: NO_DAILY_CAP ('1' = no daily cap, YEAR's release default). */
function ctx(cap = '1') {
  let clock = T;
  const logs = [];
  const hub = {
    conns: new Map(), stats: {}, now: () => clock,
    log(ev, data) { logs.push({ ev, ...data }); },
    onJoin: () => () => {}, onTick: () => () => {}, send() {}, broadcast() {}, setLook() {},
  };
  const y = attachYear(hub, { YEAR_ENABLED: '1', NO_DAILY_CAP: String(cap) }, {
    force: true, dbFile: ':memory:', campus, now: () => clock, classDurationMs: 0, classCooldownMs: 0,
  });
  const ys = y.store, db = ys.db;
  let e = null;
  const x = {
    y, ys, db, hub, logs,
    get e() { return e; },
    get clock() { return clock; },
    set clock(v) { clock = v; },
    /** Attach ECON; -> the api, or null when held (hub.econHeld). */
    attach(gate = 0) { e = attachEcon(hub, { ECON_ENABLED: '1', ECON_BOOK_GATE: String(gate) }, { now: () => clock }); return e; },
    boot(gate = 0) { assert.ok(x.attach(gate), 'attached'); return e; },
    retry() { e = hub.econHeld.retry(); return e; },
    off() { hub.econHeld?.stop(); e?.close(); e = null; },
    close() { x.off(); y.close(); },
    declare(id, dept = 'math') { ys.grantDeed(id, 'level', 5000, 0, clock); assert.ok(ys.declareDepartment(id, dept, 5, clock).ok); },
    session(id, course, at = clock) { const r = ys.recordCourseSession(id, course, 0, at); assert.ok(r.ok, r.code); return r; },
    quest(id, course, at = clock) { return ys.grantDeed(id, 'q:' + courseById(course).questId, 0, 0, at, { completeCourses: true }); },
    /** 19 books read (a ledger-backed row): the 20th, read with read(), passes the course. */
    books19(id, course, at = clock) { giveBooks(db, id, course, 19, at); },
    /** The 20th book, read through the store's read path (a declared holder enrols first: it reads only for an enrolled course). */
    read(id, course, at = clock) {
      if (ys.stateOf(id).department && !e.store.enrolled(id).some((r) => r.courseId === course)) assert.equal(e.store.enrol(id, course).ok, true);
      return readLastBook(e.store, id, course, at);
    },
    faults() { db.exec("CREATE TEMP TRIGGER hold_merge BEFORE INSERT ON econ_merged BEGIN SELECT RAISE(ABORT, 'fixture'); END"); },
    repair() { db.exec('DROP TRIGGER temp.hold_merge'); },
    boxes(id) { return e.store.stateOf(id).items.filter((r) => r.kind === 'box.wear').reduce((n, r) => n + r.qty, 0); },
    rewards(id) { return Number(db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'course_reward' AND silver_delta > 0").get(id).n); },
  };
  return x;
}

// ---- / A: the place-quest completion after a held boot ----

function questLast(first, offset) {
  const x = ctx();
  try {
    x.boot();
    const a = Number(x.ys.account('a').id), g = Number(x.ys.createGuest('g').id);
    for (let i = 0; i < courseById('math-1').sessionsRequired; i++) x.session(a, 'math-1', T + i);
    const mergedAt = T + 10_000;
    x.off(); assert.ok(x.ys.mergeGuestToAccount(g, a, mergedAt).merged);
    // The boot whose replay fails is held (ECON off), not an attach with a pending merge.
    x.faults();
    assert.equal(x.attach(), null, 'held');
    x.repair();
    assert.ok(x.retry(), 'the retry attached');
    assert.deepEqual(x.e.store.pendingMerges(), []);
    if (first) assert.equal(x.e._internals.settled(a), true);
    x.books19(a, 'math-1', mergedAt + offset);
    assert.deepEqual(x.quest(a, 'math-1', mergedAt + offset).completedCourses, [], 'the quest passes nothing with ECON on');
    const out = x.read(a, 'math-1', mergedAt + offset); // the 20th book: the completing action, at the quest's moment
    assert.equal(out.ok, true, out.code);
    assert.deepEqual(out.completed.map((c) => c.courseId), ['math-1']);
    assert.equal(x.e._internals.settled(a), true);
    const st = x.e.store.stateOf(a);
    return { silver: st.silver, boxes: x.boxes(a), ungranted: x.e.store.ungranted().courses.map((c) => c.courseId) };
  } finally { x.close(); }
}

test('a live place-quest completion pays the same whatever the clock says against an earlier merge (settle-first or not, same millisecond or +1)', () => {
  const runs = [questLast(false, 0), questLast(true, 0), questLast(false, 1), questLast(true, 1), questLast(false, -1)];
  for (const r of runs) assert.deepEqual(r, { silver: 100, boxes: 1, ungranted: [] });
});

test('the account\'s own place quest at the merge\'s millisecond, act-first and settle-first: one course reward, the same state', () => {
  const results = {};
  for (const settleFirst of [false, true]) {
    const x = ctx('1');
    try {
      x.boot(0);
      const a = Number(x.ys.account('pid-A').id);
      const g = Number(x.ys.createGuest('tok-G').id);
      x.ys.grantDeed(a, 'q:lv', 5000, 0, x.clock);
      assert.equal(x.ys.declareDepartment(a, 'math', 5, x.clock).ok, true);
      for (let i = 0; i < 4; i++) { x.clock += 60_000; assert.equal(x.ys.recordCourseSession(a, 'math-1', 0, x.clock).ok, true); }
      x.off();
      x.clock += 60_000;
      const tMerge = x.clock;
      assert.equal(x.ys.mergeGuestToAccount(g, a, tMerge).merged, true);
      x.db.exec("CREATE TEMP TRIGGER f1_fault BEFORE INSERT ON econ_merged BEGIN SELECT RAISE(ABORT, 'transient'); END;");
      assert.equal(x.attach(0), null, 'held (G1)');
      x.db.exec('DROP TRIGGER temp.f1_fault');
      assert.ok(x.retry());
      x.clock = tMerge;
      if (settleFirst) assert.equal(x.e._internals.settled(a), true);
      x.books19(a, 'math-1');
      const res = x.ys.grantDeed(a, 'q:' + courseById('math-1').questId, 50, 0, x.clock, { completeCourses: true });
      assert.equal(res.granted, true);
      assert.deepEqual(res.completedCourses, [], 'the quest passes nothing with ECON on');
      const read = x.read(a, 'math-1'); // the 20th book: the completing action, at the quest's moment
      assert.equal(read.ok, true, read.code);
      assert.deepEqual(read.completed.map((c) => c.courseId), ['math-1']);
      assert.equal(x.e._internals.settled(a), true);
      const st = x.e.store.stateOf(a);
      results[settleFirst ? 'settleFirst' : 'actFirst'] = { silver: st.silver, boxes: x.boxes(a), rewards: x.rewards(a), invariants: x.e.store.checkInvariants() };
    } finally { x.close(); }
  }
  assert.deepEqual(results.actFirst, results.settleFirst);
  assert.deepEqual(results.actFirst, { silver: 200, boxes: 1, rewards: 1, invariants: [] });
});

test('a place-quest completion on a locked holder (its settle fails) rolls back whole; once the settle can run it completes and pays once', () => {
  const x = ctx('1');
  try {
    x.boot(0);
    const a = Number(x.ys.account('pid-A').id);
    x.ys.grantDeed(a, 'q:lv', 5000, 0, x.clock);
    assert.equal(x.ys.declareDepartment(a, 'math', 5, x.clock).ok, true);
    assert.equal(x.e.store.enrol(a, 'english-1').ok, true);
    for (let i = 0; i < 4; i++) { x.clock += 60_000; assert.equal(x.ys.recordCourseSession(a, 'math-1', 0, x.clock).ok, true); }
    // The lock is a holder debt that is not a merge. An english-1 completion (its own quest place; math-1 and
    // cse-1 share theirs) YEAR wrote with ECON off leaves its
    // enrolment stale; the settle that removes it fails while the fault is active.
    x.off();
    x.ys.grantDeed(a, 'q:' + courseById('english-1').questId, 0, 0, x.clock);
    for (let i = 0; i < courseById('english-1').sessionsRequired; i++) { x.clock += 60_000; x.session(a, 'english-1'); }
    x.boot(0);
    assert.deepEqual(x.e.store.debtOf(a)?.enrolled, ['english-1']);
    x.db.exec("CREATE TEMP TRIGGER f1_fault BEFORE DELETE ON econ_enrol BEGIN SELECT RAISE(ABORT, 'still broken'); END;");
    const silver0 = x.e.store.stateOf(a).silver;
    x.books19(a, 'math-1');
    const q = x.ys.grantDeed(a, 'q:' + courseById('math-1').questId, 50, 0, x.clock, { completeCourses: true });
    assert.deepEqual([q.granted, q.completedCourses], [true, []], 'the quest passes nothing with ECON on');
    // The 20th book is the completing action: its completion settles the holder first, and that settle fails.
    assert.equal(x.e.store.grant(a, 'book.math', 1, { ledgerKind: 'admin', system: true }).ok, true); // the 20th book, held
    const book0 = x.e.store.stateOf(a).items.filter((r) => r.kind === 'book.math').reduce((n, r) => n + r.qty, 0);
    let failed;
    try { failed = x.read(a, 'math-1'); } catch (err) { failed = { ok: false, thrown: String(err.message) }; }
    assert.equal(failed.ok, false);
    assert.ok(failed.thrown ? /still broken/.test(failed.thrown) : !['no_course', 'not_target', 'no_item'].includes(failed.code), JSON.stringify(failed));
    assert.equal(x.ys.stateOf(a).coursesCompleted.includes('math-1'), false, 'the read rolled back: no completion');
    assert.equal(x.e.store.booksRead(a, 'math-1'), 19, 'no book counted');
    assert.equal(x.e.store.stateOf(a).items.filter((r) => r.kind === 'book.math').reduce((n, r) => n + r.qty, 0), book0, 'the book is kept');
    assert.equal(x.e.store.stateOf(a).silver, silver0);
    assert.equal(x.rewards(a), 0);
    x.db.exec('DROP TRIGGER temp.f1_fault');
    const res = x.read(a, 'math-1');
    assert.equal(res.ok, true, res.code);
    assert.deepEqual(res.completed.map((c) => c.courseId), ['math-1']);
    assert.equal(x.rewards(a), 1);
    assert.equal(x.e.store.debtOf(a), null);
    assert.deepEqual(x.e.store.checkInvariants(), []);
  } finally { x.close(); }
});

// ---- / A, 2B, 2C: hygiene removes every stale row first, then refills once ----

test('the settle removes both stale enrolments before it refills: no task from a completed course', () => {
  const x = ctx();
  try {
    const a = Number(x.ys.account('a').id);
    const courses = ['cse-1', 'math-1'];
    for (const c of courses) x.session(a, c);
    x.boot(1);
    const before = x.e.store.openTasks(a).length;
    x.off();
    for (const c of courses) {
      x.quest(a, c);
      for (let i = 1; i < courseById(c).sessionsRequired; i++) x.session(a, c, T + i);
    }
    x.declare(a);
    x.boot(1);
    const owed = x.e.store.debtOf(a).enrolled;
    assert.equal(x.e._internals.settled(a), true);
    assert.deepEqual({ before, owed, enrolled: x.e.store.enrolled(a), tasks: x.e.store.openTasks(a).map((r) => r.deptId) },
      { before: 0, owed: ['cse-1', 'math-1'], enrolled: [], tasks: [] });
  } finally { x.close(); }
});

test('a guest that completed both grandfathered courses: live and offline merges leave no enrolment and no task', () => {
  const out = {};
  for (const offline of [false, true]) {
    const x = ctx('1');
    try {
      x.boot(0);
      const a = Number(x.ys.account('pid-A').id);
      const g = Number(x.ys.createGuest('tok-G').id);
      assert.equal(x.ys.recordCourseSession(a, 'cse-1', 0, x.clock).ok, true);
      assert.equal(x.ys.recordCourseSession(a, 'math-1', 0, x.clock).ok, true);
      x.off();
      x.boot(1);
      assert.deepEqual(x.e.store.enrolled(a).map((e) => e.courseId), ['cse-1', 'math-1']);
      assert.equal(x.e.store.openTasks(a).length, 0);
      x.off();
      x.ys.grantDeed(g, 'q:lv', 5000, 0, x.clock);
      assert.equal(x.ys.declareDepartment(g, 'math', 5, x.clock).ok, true);
      for (const cid of ['cse-1', 'math-1']) {
        x.ys.grantDeed(g, 'q:' + courseById(cid).questId, 0, 0, x.clock);
        for (let i = 0; i < 4; i++) assert.equal(x.ys.recordCourseSession(g, cid, 0, x.clock).ok, true);
      }
      if (!offline) x.boot(1);
      assert.equal(x.ys.mergeGuestToAccount(g, a, x.clock + 1000).merged, true);
      if (offline) x.boot(1);
      assert.equal(x.e._internals.settled(a), true);
      out[offline ? 'offline' : 'live'] = { enrol: x.e.store.enrolled(a), tasks: x.e.store.openTasks(a).map((t) => t.deptId) };
    } finally { x.close(); }
  }
  assert.deepEqual(out.live, { enrol: [], tasks: [] });
  assert.deepEqual(out.offline, out.live);
});

test('an ECON-off declaration and completions with no merge: the settle mints no task, nothing to claim', () => {
  const x = ctx('1');
  try {
    x.boot(0);
    const a = Number(x.ys.account('pid-A').id);
    assert.equal(x.ys.recordCourseSession(a, 'cse-1', 0, x.clock).ok, true);
    assert.equal(x.ys.recordCourseSession(a, 'math-1', 0, x.clock).ok, true);
    x.off();
    x.boot(1);
    x.off();
    x.ys.grantDeed(a, 'q:lv', 5000, 0, x.clock);
    assert.equal(x.ys.declareDepartment(a, 'math', 5, x.clock).ok, true);
    for (const cid of ['cse-1', 'math-1']) {
      x.ys.grantDeed(a, 'q:' + courseById(cid).questId, 0, 0, x.clock);
      for (let i = 0; i < 3; i++) assert.equal(x.ys.recordCourseSession(a, cid, 0, x.clock).ok, true);
    }
    x.boot(1);
    assert.equal(x.e._internals.settled(a), true);
    assert.deepEqual(x.e.store.enrolled(a), []);
    assert.deepEqual(x.e.store.openTasks(a), [], 'no task, so no chest, Wolf Bucks or XP to claim');
  } finally { x.close(); }
});

test('a live merge whose completion unenrols before the account\'s own settle refills only at the end: no task from the stale row', () => {
  const x = ctx('1');
  try {
    x.boot(0);
    const a = Number(x.ys.account('pid-A').id);
    const g = Number(x.ys.createGuest('tok-G').id);
    assert.equal(x.ys.recordCourseSession(a, 'cse-1', 0, x.clock).ok, true);
    assert.equal(x.ys.recordCourseSession(a, 'math-1', 0, x.clock).ok, true);
    x.off();
    x.boot(1);
    x.off();
    x.ys.grantDeed(a, 'q:lv', 5000, 0, x.clock);
    assert.equal(x.ys.declareDepartment(a, 'math', 5, x.clock).ok, true);
    x.ys.grantDeed(a, 'q:' + courseById('cse-1').questId, 0, 0, x.clock);
    for (let i = 0; i < 3; i++) assert.equal(x.ys.recordCourseSession(a, 'cse-1', 0, x.clock).ok, true);
    x.ys.grantDeed(g, 'q:' + courseById('math-1').questId, 0, 0, x.clock);
    for (let i = 0; i < 3; i++) assert.equal(x.ys.recordCourseSession(g, 'math-1', 0, x.clock).ok, true);
    x.boot(1);
    assert.equal(x.ys.mergeGuestToAccount(g, a, x.clock + 1000).merged, true);
    assert.deepEqual(x.ys.stateOf(a).coursesCompleted.sort(), ['cse-1', 'math-1']);
    assert.deepEqual(x.e.store.enrolled(a), []);
    assert.deepEqual(x.e.store.openTasks(a), []);
  } finally { x.close(); }
});

test('the grandfather pass and a merge\'s enrolment refill once, after every course: the 3 tasks draw round-robin', () => {
  const x = ctx('1');
  try {
    x.boot(0);
    const a = Number(x.ys.account('a').id), g = Number(x.ys.createGuest('g').id);
    x.declare(a, 'math');
    x.declare(g, 'math');
    // The grandfather pass: math-1 and cse-1 under way when the gate turns on (a's major gives tasks from both). The
    // lessons are recorded with ECON off: with the books rule on, a lesson would put its course on the plan itself.
    x.off();
    x.session(a, 'math-1'); x.session(a, 'cse-1');
    x.boot(1);
    assert.deepEqual(x.e.store.enrolled(a).map((e) => e.courseId), ['cse-1', 'math-1']);
    assert.deepEqual(new Set(x.e.store.openTasks(a).map((t) => t.deptId)), new Set(['cse', 'math']), 'both departments');
    // A merge's enrolment: g brings two courses into an undeclared-for-tasks account with no tasks yet.
    x.ys.db.prepare('DELETE FROM econ_tasks WHERE holder = ?').run(a);
    for (const c of ['math-1', 'cse-1']) x.e.store.unenrol(a, c);
    x.ys.db.prepare('DELETE FROM econ_tasks WHERE holder = ?').run(a);
    assert.equal(x.e.store.enrol(g, 'cse-1').ok, true);
    assert.equal(x.e.store.enrol(g, 'math-1').ok, true);
    assert.equal(x.ys.mergeGuestToAccount(g, a, x.clock).merged, true);
    assert.deepEqual(x.e.store.enrolled(a).map((e) => e.courseId).sort(), ['cse-1', 'math-1']);
    assert.deepEqual(new Set(x.e.store.openTasks(a).map((t) => t.deptId)), new Set(['cse', 'math']), 'both departments after the merge');
  } finally { x.close(); }
});

// ---- The offline replay rule (G2) ----

function enrolMerge(offline) {
  // Cap mode specifically (is a daily-cap case): YEAR's cap keeps the account at 3 of 4 math-1 sessions.
  const x = ctx('0');
  try {
    x.boot(); const a = Number(x.ys.account('a').id), g = Number(x.ys.createGuest('g').id);
    x.off(); x.declare(g); x.boot(); assert.ok(x.e.store.enrol(g, 'math-1').ok); x.off();
    x.quest(g, 'math-1'); const n = courseById('math-1').sessionsRequired;
    for (let i = 0; i < n; i++) x.session(g, 'math-1', T + i * DAY);
    for (const c of ['cse-1', 'english-1']) x.session(a, c, T);
    if (!offline) x.boot();
    assert.ok(x.ys.mergeGuestToAccount(g, a, T + n * DAY).merged);
    if (offline) x.boot();
    assert.equal(x.e._internals.settled(a), true);
    return { completed: x.ys.stateOf(a).coursesCompleted, enrolled: x.e.store.enrolled(a).map((r) => r.courseId), tasks: x.e.store.openTasks(a).length };
  } finally { x.close(); }
}

test('a live merge carries the guest\'s passed course and drops its enrolment; the offline replay, which cannot see the guest\'s deleted completion, keeps it (G2), deterministically', () => {
  // Live, the course the guest passed counts as passed on the account (all its books), whatever YEAR's daily cap
  // let through of the guest's sessions.
  assert.deepEqual(enrolMerge(false), { completed: ['math-1'], enrolled: [], tasks: 0 });
  const offline = enrolMerge(true);
  assert.deepEqual(offline, { completed: [], enrolled: ['math-1'], tasks: 3 }, 'the replay\'s rule: the account has not completed math-1');
  assert.deepEqual(enrolMerge(true), offline, 'deterministic');
});

function replayBatch(offline) {
  const x = ctx('1');
  try {
    x.boot(); const a = Number(x.ys.account('a').id), g1 = Number(x.ys.createGuest('g1').id), g2 = Number(x.ys.createGuest('g2').id);
    x.declare(a); x.declare(g1); x.declare(g2);
    for (const c of ['math-1', 'cse-1', 'english-1', 'econ-1']) assert.ok(x.e.store.enrol(a, c).ok);
    assert.ok(x.e.store.enrol(g1, 'geology-1').ok);
    x.quest(g2, 'math-1');
    const n = courseById('math-1').sessionsRequired;
    for (let i = 0; i < n; i++) {
      if (i === n - 1) x.books19(g2, 'math-1', T);
      x.session(g2, 'math-1', T + 1000 * i);
    }
    const passed = x.read(g2, 'math-1', T + 1000 * n); // ECON on: the guest passes math-1 on its 20th book
    assert.deepEqual(passed.completed.map((c) => c.courseId), ['math-1']);
    if (offline) x.off();
    assert.ok(x.ys.mergeGuestToAccount(g1, a, T + 10_000).merged);
    assert.ok(x.ys.mergeGuestToAccount(g2, a, T + 20_000).merged);
    if (offline) x.boot();
    assert.ok(x.e._internals.settled(a));
    return { enrol: x.e.store.enrolled(a).map((r) => r.courseId).sort(), done: x.ys.stateOf(a).coursesCompleted, wb: x.e.store.stateOf(a).silver };
  } finally { x.close(); }
}

test('two offline merges replay in order with the rule (completed at replay time dropped, then the load cap, then one refill): 4 courses; live gives 3 (G2), deterministically', () => {
  const live = replayBatch(false);
  assert.deepEqual(live.enrol, ['cse-1', 'econ-1', 'english-1']);
  const offline = replayBatch(true);
  assert.deepEqual(offline.enrol, ['cse-1', 'econ-1', 'english-1', 'geology-1'], 'math-1 (completed in YEAR at replay time) went first, so geology-1 fits the load');
  assert.deepEqual([offline.done, offline.wb], [live.done, live.wb], 'money and completions agree');
  assert.deepEqual(replayBatch(true), offline, 'deterministic');
});

test('two replays of the same ECON-off merge agree whatever the guest said before; live may differ (G2)', () => {
  const out = {};
  for (const mode of ['live', 'offline', 'offline again', 'guestHelloOffline']) {
    const x = ctx('0');
    try {
      x.boot(0);
      const a = Number(x.ys.account('pid-A').id);
      const g = Number(x.ys.createGuest('tok-G').id);
      x.ys.grantDeed(a, 'q:lv', 5000, 0, x.clock);
      assert.equal(x.ys.declareDepartment(a, 'math', 5, x.clock).ok, true);
      x.ys.grantDeed(g, 'q:lv', 5000, 0, x.clock);
      assert.equal(x.ys.declareDepartment(g, 'math', 5, x.clock).ok, true);
      assert.equal(x.e.store.enrol(g, 'math-1').ok, true);
      x.off();
      assert.equal(x.ys.recordCourseSession(a, 'cse-1', 0, T + DAY).ok, true);
      assert.equal(x.ys.recordCourseSession(a, 'english-1', 0, T + DAY).ok, true);
      x.ys.grantDeed(g, 'q:' + courseById('math-1').questId, 0, 0, T + DAY);
      for (let d = 1; d <= 4; d++) assert.equal(x.ys.recordCourseSession(g, 'math-1', 0, T + d * DAY).ok, true);
      if (mode === 'live') {
        x.boot(0);
        assert.equal(x.ys.mergeGuestToAccount(g, a, T + 5 * DAY).merged, true);
      } else if (mode.startsWith('offline')) {
        assert.equal(x.ys.mergeGuestToAccount(g, a, T + 5 * DAY).merged, true);
        x.boot(0);
      } else {
        x.boot(0);
        x.e._internals.helloHolder(g);
        x.off();
        assert.equal(x.ys.mergeGuestToAccount(g, a, T + 5 * DAY).merged, true);
        x.boot(0);
      }
      assert.equal(x.e._internals.settled(a), true);
      out[mode] = {
        aCompleted: x.ys.stateOf(a).coursesCompleted,
        aEnrol: x.e.store.enrolled(a).map((e) => e.courseId),
        aTasks: x.e.store.openTasks(a).length,
        silver: x.e.store.stateOf(a).silver,
      };
    } finally { x.close(); }
  }
  assert.deepEqual(out['offline again'], out.offline, 'deterministic');
  // Live, the course the guest passed is passed on the account too (all its books), unpaid: the guest's.
  assert.deepEqual(out.live, { aCompleted: ['math-1'], aEnrol: [], aTasks: 0, silver: 200 });
  // The guest's hello with ECON on is a live settle that saw its completion (its math-1 row went then): a different
  // history from the plain offline one. The replay cannot see the guest's deleted completion (G2), so YEAR's daily
  // cap decides the account's math-1, as with ECON off.
  assert.deepEqual(out.guestHelloOffline, { ...out.live, aCompleted: [] });
  assert.deepEqual(out.offline.aEnrol, ['math-1'], 'the replay keeps the row whose completion YEAR deleted (G2)');
  assert.equal(out.live.silver, out.offline.silver, 'money agrees');
});

// ---- A hello never changes which guest's money survives ----

function liveAfterHeld(first, offset) {
  const x = ctx();
  try {
    x.boot();
    const a = Number(x.ys.account('a').id), later = Number(x.ys.createGuest('newer-merge').id), earlier = Number(x.ys.createGuest('older-merge').id);
    for (const [id, amount] of [[later, 1], [earlier, 400]]) assert.ok(adjust(x.ys, x.e.store, id, { silver: amount }, 'seed', T).ok);
    x.off();
    assert.ok(x.ys.mergeGuestToAccount(earlier, a, T + 1000).merged);
    x.faults();
    assert.equal(x.attach(), null, 'held (G1)');
    x.repair();
    assert.ok(x.retry());
    if (first) assert.ok(x.e._internals.helloHolder(a));
    assert.ok(x.ys.mergeGuestToAccount(later, a, T + 1000 + offset).merged);
    assert.ok(x.e._internals.helloHolder(a));
    return { wb: x.e.store.stateOf(a).silver, invariants: x.e.store.checkInvariants() };
  } finally { x.close(); }
}

test('after a held boot and its retry, a hello before the live merge changes nothing; the replayed earlier guest carries (400)', () => {
  for (const offset of [0, -1, 1]) {
    for (const first of [false, true]) assert.deepEqual(liveAfterHeld(first, offset), { wb: 400, invariants: [] }, `offset ${offset}, hello-first ${first}`);
  }
});

test('merges made while ECON is held replay in YEAR\'s order (merged_at, then guest id) at the retry, hello or not', () => {
  for (const offset of [0, -1, 1]) {
    const x = ctx();
    try {
      x.boot();
      const a = Number(x.ys.account('a').id), later = Number(x.ys.createGuest('newer-merge').id), earlier = Number(x.ys.createGuest('older-merge').id);
      for (const [id, amount] of [[later, 1], [earlier, 400]]) assert.ok(adjust(x.ys, x.e.store, id, { silver: amount }, 'seed', T).ok);
      x.off();
      assert.ok(x.ys.mergeGuestToAccount(earlier, a, T + 1000).merged);
      x.faults();
      assert.equal(x.attach(), null);
      assert.ok(x.ys.mergeGuestToAccount(later, a, T + 1000 + offset).merged, 'a sign-in merge while held is YEAR\'s alone');
      x.repair();
      assert.ok(x.retry());
      // A tie goes to the smaller id (`later` was created first); otherwise the earlier merged_at.
      assert.equal(x.e.store.stateOf(a).silver, offset > 0 ? 400 : 1, `offset ${offset}`);
    } finally { x.close(); }
  }
});

// ---- non-gating: the admin refusal, the session during a held boot, holder ids ----

test('a refused econ adjust rolls back whole, the settle (the launch welcome) included', () => {
  const x = ctx();
  try {
    const a = Number(x.ys.account('a').id);
    x.boot();
    const before = x.e.store.stateOf(a).silver;
    const ref = adjust(x.ys, x.e.store, a, { silver: -101 }, 'refused debit', T);
    assert.deepEqual({ before, ref, after: x.e.store.stateOf(a).silver, ledger: x.db.prepare('SELECT kind FROM econ_ledger WHERE holder = ? ORDER BY id').all(a).map((r) => r.kind) },
      { before: 0, ref: { ok: false, code: 'not_enough_silver', silver: 100 }, after: 0, ledger: [] });
    assert.deepEqual(x.e.store.debtOf(a), { starter: false, welcome: true, enrolled: [] }, 'still owed, paid by its next settle');
    // The same for a ceiling refusal and an item refusal.
    assert.equal(adjust(x.ys, x.e.store, a, { silver: 100_000_000 }, 'over the ceiling', T).code, 'silver_cap');
    assert.equal(adjust(x.ys, x.e.store, a, { kind: 'book.math', qty: -1 }, 'nothing to take', T).code, 'no_item');
    assert.deepEqual(x.db.prepare('SELECT kind FROM econ_ledger WHERE holder = ?').all(a), []);
    assert.equal(adjust(x.ys, x.e.store, a, { silver: 5 }, 'accepted', T).ok, true);
    assert.deepEqual(x.db.prepare('SELECT kind FROM econ_ledger WHERE holder = ? ORDER BY id').all(a).map((r) => r.kind), ['welcome', 'admin']);
  } finally { x.close(); }
});

test('a session while ECON is held commits as on main and pays nothing; after the retry the next session pays its lesson books', () => {
  const x = ctx();
  try {
    x.boot(); const a = Number(x.ys.account('a').id), g = Number(x.ys.createGuest('g').id);
    x.declare(a); x.off(); x.ys.mergeGuestToAccount(g, a, T);
    x.faults();
    assert.equal(x.attach(), null, 'held');
    x.clock = T + 2000;
    x.session(a, 'math-1', x.clock);
    assert.equal(x.db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'lesson_books' AND holder = ?").get(a).n, 0);
    x.repair();
    x.clock += 1000;
    assert.ok(x.retry());
    assert.deepEqual(x.e.store.ungranted().held.windows.map((w) => [w.from, w.to]), [[T, T + 3000]], 'the held window is listed (J6: windows only)');
    x.session(a, 'math-1', T + 2000 + DAY);
    assert.equal(x.ys.stateOf(a).courseSessions['math-1'].count, 2);
    assert.equal(x.db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'lesson_books' AND holder = ?").get(a).n, 1);
  } finally { x.close(); }
});

test('holder=<id> accepts any SQLite rowid; one above 2^53 - 1 is refused with a reason', () => {
  const x = ctx();
  try {
    x.boot(); x.ys.createGuest('initial');
    x.db.prepare("UPDATE sqlite_sequence SET seq = ? WHERE name = 'holders'").run(999999999999999);
    x.off(); const g = Number(x.ys.createGuest('late').id); x.declare(g); x.boot();
    const line = report(x.ys, x.e.store).lines.find((s) => s.includes('holder=' + g + ' ') && s.includes('no starter'));
    assert.ok(line, 'listed');
    assert.equal(g, 1_000_000_000_000_000);
    assert.equal(liveHolderRef(x.ys, 'holder=' + g), g);
    assert.equal(parseHolderRef('holder=9223372036854775807'), 9223372036854775807n);
    assert.equal(parseHolderRef('holder=9223372036854775808'), null, 'beyond SQLite\'s rowid range');
    assert.equal(parseHolderRef('holder=01'), null);
    assert.equal(holderRefBeyondEcon('holder=9007199254740991'), false);
    assert.equal(holderRefBeyondEcon('holder=9007199254740992'), true);
    assert.equal(liveHolderRef(x.ys, 'holder=9007199254740992'), null);
  } finally { x.close(); }
});

test('a retry timer attaches by itself once the replay is clean; stop() ends it', async () => {
  const x = ctx();
  try {
    x.boot(); const a = Number(x.ys.account('a').id), g = Number(x.ys.createGuest('g').id);
    adjust(x.ys, x.e.store, g, { silver: 9 }, 'seed', T);
    x.off(); x.ys.mergeGuestToAccount(g, a, T);
    x.faults();
    const held = attachEcon(x.hub, { ECON_ENABLED: '1' }, { now: () => x.clock, heldRetryMs: 20 });
    assert.equal(held, null);
    assert.ok(x.hub.econHeld);
    await new Promise((r) => setTimeout(r, 70));
    assert.ok(x.hub.econHeld, 'still held while the fault is there');
    assert.ok(x.hub.econHeld.attempts >= 1);
    x.repair();
    for (let i = 0; i < 50 && !x.hub.econ; i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(x.hub.econ, 'the timer attached');
    assert.equal(x.hub.econHeld ?? null, null);
    assert.equal(x.hub.econ.store.stateOf(a).silver, 9);
    x.hub.econ.close();
    // stop() ends a held state's timer.
    const g2 = Number(x.ys.createGuest('g2').id);
    x.ys.mergeGuestToAccount(g2, a, T);
    x.faults();
    assert.equal(attachEcon(x.hub, { ECON_ENABLED: '1' }, { now: () => x.clock, heldRetryMs: 20 }), null);
    const h2 = x.hub.econHeld;
    h2.stop();
    assert.equal(x.hub.econHeld ?? null, null);
    const n = h2.attempts;
    await new Promise((r) => setTimeout(r, 70));
    assert.equal(h2.attempts, n, 'no retry after stop');
    x.repair();
  } finally { x.close(); }
});
