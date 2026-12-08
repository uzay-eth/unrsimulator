// Long-run simulation of books that pass courses: a course passes at BOOKS_PER_COURSE Skill Books read for
// it. Lessons give LESSON_BOOKS bound books of their department (at most SESSIONS_PER_COURSE lessons a course), study
// tasks give Book Chests (2/3/4 books, 80 % of picks from the need list weighted toward fresh and nearly finished
// courses, pity on). YEAR's attach and ECON's attach are
// real, with NO_DAILY_CAP=1 (the release setting) and no book gate: each lesson is YEAR's own recordCourseSession (ECON's
// useInTx inside YEAR's transaction), each read is ECON's read with YEAR's completion check in the same transaction.
// Study tasks go through the ECON store (arrival, the dwell, the gap).
//
// Two seeded players, each on its own clock from the same start:
//   - normal play: a declared player with 4 enrolled courses in 4 departments, 3 study tasks and 2 lessons per Reno
//     day (the courses on the plan in turn), every chest opened and every readable book read: each of the four courses
//     on its first plan passes on Reno day 5-7, and no day goes by without a book read while a course has room;
//   - classes first: every lesson it can take (4 a course), one study task a day: it still needs task chests to finish
//     a course (12 lesson books are not 20).
// Surplus books (no course to read them for) go to the counter (its daily cap), the rest are destroyed, so the bag
// never fills. Set ECON_SIM_DATA_DIR to keep the database (DATA_DIR/year.sqlite) for `node server/admin/cli.js econ report`.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { BOOKS_PER_COURSE, COURSES, DEPARTMENTS, NO_DAILY_CAP_COOLDOWN_MS, SESSIONS_PER_COURSE, courseById, renoDayKey } from '../../shared/academics.js';
import { COUNTER, LESSON_BOOKS, TASK_DWELL_MS, itemById } from '../../shared/econ.js';
import { loadYearCampus } from '../year/campus.js';
import { attachYear } from '../year/index.js';
import { attachEcon } from './index.js';
import { report } from './admin.js';

const DAY = 86_400_000;
const LESSON_MS = 6 * 60_000; // a 3 min mini-game plus walking
const TASK_WALK_MS = 60_000;
// 09:00 in Reno (PST, UTC-8): every simulated day starts here and ends well before Reno midnight.
const T0 = Date.UTC(2026, 11, 7, 17, 0, 0);
const SIM_DAYS = 40;
// ECON's draws: one seeded stream for both players (ECON_SIM_SEED picks another, for measuring).
const SIM_SEED = Number(process.env.ECON_SIM_SEED) || 20261208;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function boot(dataDir) {
  let clock = T0;
  const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', QUIET: '1' });
  const srv = await createPresenceServer(cfg, {
    chatModule: false, huntModule: false, ambientModule: false, simModule: false, now: () => clock,
  });
  const year = attachYear(
    srv.hub,
    { YEAR_ENABLED: '1', CLASS_GAMES: '1', NO_DAILY_CAP: '1', ...(process.env.CREDITS_120 ? { CREDITS_120: process.env.CREDITS_120 } : {}) },
    {
      force: true, dbFile: dataDir ? path.join(dataDir, 'year.sqlite') : ':memory:', campus: loadYearCampus(),
      now: () => clock, classCooldownMs: 0,
    },
  );
  const r = mulberry32(SIM_SEED);
  const econ = attachEcon(srv.hub, { ECON_ENABLED: '1', ECON_BOOK_GATE: '0' }, {
    now: () => clock, rng: (n) => Math.floor(r() * n),
  });
  assert.ok(econ, 'ECON attached');
  assert.equal(year.store.noDailyCap, true, 'real YEAR with no daily class cap');
  return {
    srv, year, econ, ys: year.store, es: econ.store,
    get clock() { return clock; },
    set clock(v) { clock = v; },
    advance(ms) { clock += ms; },
    async stop() { econ.close(); year.close(); await srv.stop(); },
  };
}

/**
 * One player for SIM_DAYS Reno days (or until `stopAfter` courses passed, or with `untilFirstPlan` until every course
 * on its day-1 plan passed): `tasks` study tasks and up to `lessons` lessons a day.
 * -> { h, days: [{ day, read, lessons, tasks, chests }], passed: [{ courseId, day }], tally, plan }
 */
function play(ctx, pid, { tasks, lessons, stopAfter, untilFirstPlan = false }) {
  const { ys, es } = ctx;
  ctx.clock = T0;
  const h = Number(ys.account(pid).id);
  ys.grantDeed(h, 'q:sim-level', 5000, 0, ctx.clock);
  assert.equal(ys.declareDepartment(h, 'geology', 5, ctx.clock).ok, true);
  const tally = { lessons: 0, tasks: 0, chests: 0, pityOpens: 0, read: 0, readBound: 0, sold: 0, destroyed: 0, perCourse: {} };
  const st = () => es.stateOf(h);
  const done = () => new Set(ys.stateOf(h).coursesCompleted);
  const enrolled = () => st().enrol.map((e) => courseById(e.courseId)).filter(Boolean);
  const lessonsOf = (c) => Number(ys.stateOf(h).courseSessions?.[c.id]?.count || 0);
  const passed = [];

  function enrolNext() {
    const fin = done();
    for (const d of DEPARTMENTS) {
      if (st().enrol.length >= 4) break;
      if (enrolled().some((c) => c.deptId === d.id)) continue;
      const next = COURSES.find((c) => c.deptId === d.id && !fin.has(c.id) && (!c.prereq || fin.has(c.prereq)));
      if (!next) continue;
      const r = es.enrol(h, next.id);
      assert.equal(r.ok, true, `${pid} enrol ${next.id}: ${r.code}`);
    }
    es.fillTasks(h, ctx.clock);
  }

  function noteCompletions(day, before) {
    for (const c of done()) if (!before.has(c)) passed.push({ courseId: c, day });
  }

  const lastLesson = new Map(); // course id -> the clock of its last lesson
  function lesson(day) {
    // The courses on the plan in turn: the one attended least recently (never first) that still has a lesson.
    const c = enrolled().filter((x) => lessonsOf(x) < SESSIONS_PER_COURSE)
      .sort((x, y) => (lastLesson.get(x.id) ?? -1) - (lastLesson.get(y.id) ?? -1) || (x.id < y.id ? -1 : 1))[0];
    if (!c) return false;
    lastLesson.set(c.id, ctx.clock);
    const before = done();
    const r = ys.recordCourseSession(h, c.id, NO_DAILY_CAP_COOLDOWN_MS, ctx.clock);
    assert.equal(r.ok, true, `${pid} lesson ${c.id}: ${r.code}`);
    noteCompletions(day, before);
    tally.lessons++;
    ctx.advance(LESSON_MS);
    return true;
  }

  function task() {
    const open = es.openTasks(h);
    if (!open.length) return false;
    ctx.advance(TASK_WALK_MS);
    const t = open[0];
    es.markArrived(h, t.seq, ctx.clock);
    ctx.advance(TASK_DWELL_MS);
    const caps = es.taskCaps(h, ctx.clock);
    if (caps.readyAt > ctx.clock) ctx.advance(caps.readyAt - ctx.clock);
    const r = es.claimTask(h, t.seq, ctx.clock);
    assert.equal(r.ok, true, `${pid} task: ${r.code}`);
    tally.tasks++;
    return true;
  }

  /** Read every readable book (default target), open every chest, keep the bag clear. -> books read */
  function useBag(day) {
    let read = 0;
    for (let guard = 0; guard < 500; guard++) {
      for (const it of st().items.filter((i) => i.place === 'pending')) if (!es.claimPending(h, it.id).ok) break;
      const s = st();
      // Clothing (course reward boxes, chest bonus pieces) is not this test's subject: open boxes, destroy the pieces.
      const box = s.items.find((i) => i.place === 'bag' && itemById(i.kind)?.category === 'box');
      if (box) { assert.equal(es.openContainer(h, box.id, {}).ok, true); continue; }
      const wear = s.items.find((i) => i.place === 'bag' && itemById(i.kind)?.category === 'wear');
      if (wear) { assert.equal(es.destroy(h, wear.id, wear.qty).ok, true); continue; }
      // A book with a course to count for (bound lesson books first, as the server's own pick does).
      const books = s.items.filter((i) => i.place === 'bag' && itemById(i.kind)?.category === 'book')
        .sort((x, y) => Number(y.bound) - Number(x.bound));
      const readable = books.find((i) => es.targetsFor(h, itemById(i.kind).deptId).some((t) => !t.full));
      if (readable) {
        const before = done();
        const r = es.read(h, { itemId: readable.id }, ctx.clock);
        assert.equal(r.ok, true, `${pid} read: ${r.code}`);
        noteCompletions(day, before);
        read++; tally.read++;
        if (r.bound) tally.readBound++;
        const pc = (tally.perCourse[r.courseId] ||= { bound: 0, unbound: 0 });
        pc[r.bound ? 'bound' : 'unbound']++;
        ctx.advance(2000);
        continue;
      }
      const chest = s.items.find((i) => i.place === 'bag' && i.kind === 'chest.book');
      if (chest) {
        const ni = ctx.econ._internals.needInputs(h);
        if (ni.pity) tally.pityOpens++;
        assert.equal(es.openContainer(h, chest.id, ni).ok, true);
        tally.chests++;
        continue;
      }
      // Surplus books: the counter takes unbound ones up to its daily cap; the rest are destroyed.
      const extra = books.find((i) => !readable);
      if (!extra) break;
      if (!extra.bound) {
        const r = es.counterSell(h, extra.kind, 1, renoDayKey(ctx.clock));
        if (r.ok) { tally.sold++; continue; }
      }
      assert.equal(es.destroy(h, extra.id, extra.qty).ok, true);
      tally.destroyed += extra.qty;
    }
    return read;
  }

  const days = [];
  let plan = null; // the courses on the plan on day 1 (untilFirstPlan: play until all of them passed)
  for (let day = 1; day <= SIM_DAYS; day++) {
    ctx.clock = T0 + (day - 1) * DAY;
    enrolNext();
    if (!plan) plan = enrolled().map((c) => c.id).sort();
    const roomBefore = enrolled().some((c) => es.booksRead(h, c.id) < BOOKS_PER_COURSE);
    const l0 = tally.lessons, t0 = tally.tasks, c0 = tally.chests;
    let read = 0;
    for (let k = 0; k < Math.max(tasks, lessons); k++) {
      if (k < lessons) lesson(day);
      if (k < tasks) task();
      read += useBag(day);
      enrolNext();
    }
    read += useBag(day);
    assert.equal(renoDayKey(ctx.clock), renoDayKey(T0 + (day - 1) * DAY), `${pid} day ${day} fits in one Reno day`);
    days.push({ day, read, lessons: tally.lessons - l0, tasks: tally.tasks - t0, chests: tally.chests - c0 });
    if (roomBefore) assert.ok(read > 0, `${pid} day ${day}: no book read while a course had room (a stall)`);
    if (untilFirstPlan ? plan.every((id) => passed.some((p) => p.courseId === id)) : passed.length >= stopAfter) break;
  }
  return { h, days, passed, tally, plan };
}

test('books simulation: normal play passes each of its four first courses on Reno day 5-7 and never stalls; a classes-first player still needs task chests', async (t) => {
  const ctx = await boot(process.env.ECON_SIM_DATA_DIR || null);
  try {
    const normal = play(ctx, 'sim-normal', { tasks: 3, lessons: 2, untilFirstPlan: true });
    const classes = play(ctx, 'sim-classes-first', { tasks: 1, lessons: 8, stopAfter: 1 });
    for (const [name, p] of [['normal', normal], ['classes first', classes]]) {
      t.diagnostic(JSON.stringify({
        name, passed: p.passed, plan: p.plan, planDays: (p.plan || []).map((id) => p.passed.find((x) => x.courseId === id)?.day ?? null), tally: p.tally,
        booksPerDay: +(p.days.reduce((s, d) => s + d.read, 0) / p.days.length).toFixed(2), days: p.days.length,
      }));
    }
    // Normal play: the four courses on the first plan each pass on Reno day 5-7.
    assert.equal(normal.plan.length, 4, `normal play starts with four courses: ${JSON.stringify(normal.plan)}`);
    for (const id of normal.plan) {
      const day = normal.passed.find((x) => x.courseId === id)?.day;
      assert.ok(day >= 5 && day <= 7, `normal play: ${id} passed on Reno day ${day} (5-7)`);
    }
    // Lessons stay under their cap: 2 a day over about 6 days is about 3 a course.
    assert.ok(normal.tally.lessons <= 4 * SESSIONS_PER_COURSE + 2 * 3, `lessons: ${normal.tally.lessons}`);
    // Classes first: 12 lesson books a course at most, so task chests make up the rest.
    assert.ok(classes.passed.length >= 1, 'the classes-first player passes a course');
    for (const { courseId } of classes.passed) {
      const c = classes.tally.perCourse[courseId];
      assert.ok(c.bound <= SESSIONS_PER_COURSE * LESSON_BOOKS, `at most ${SESSIONS_PER_COURSE * LESSON_BOOKS} lesson books: ${c.bound}`);
      assert.equal(c.bound + c.unbound, BOOKS_PER_COURSE);
      assert.ok(c.unbound >= BOOKS_PER_COURSE - SESSIONS_PER_COURSE * LESSON_BOOKS, `books from task chests: ${c.unbound}`);
    }
    assert.ok(classes.tally.tasks > 0 && classes.tally.chests > 0);
    // Course rewards: once per passed course.
    for (const p of [normal, classes]) {
      const rewards = Number(ctx.ys.db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'course_reward'").get(p.h).n);
      assert.equal(rewards, p.passed.length, 'one course reward per passed course');
      assert.ok(Object.values(ctx.es.stateOf(p.h).progress).every((n) => n <= BOOKS_PER_COURSE));
    }
    assert.ok(COUNTER.dailyBooks > 0);
    assert.deepEqual(ctx.es.checkInvariants(), [], 'invariants after the run');
    const rep = report(ctx.ys, ctx.es, { now: ctx.clock, days: 2 });
    assert.equal(rep.lines[0], 'invariants: clean');
  } finally {
    await ctx.stop();
  }
});
