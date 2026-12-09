// Long-run simulation of course Skill Books, and the supply gate. A course passes at BOOKS_PER_COURSE books read for
// it. Lessons give LESSON_BOOKS bound books of their own course (at most SESSIONS_PER_COURSE lessons a course); study
// tasks give Book Chests (2/3/4 course books: CHEST_BUCKETS of picks from the on-course set weighted toward fresh and
// nearly finished courses, the major's other courses, any course; pity on). YEAR's attach and ECON's attach are real,
// with NO_DAILY_CAP=1 (the release setting) and no book gate: each lesson is YEAR's own recordCourseSession (ECON's
// useInTx inside YEAR's transaction), each read is ECON's read with YEAR's completion check in the same transaction.
// Study tasks go through the ECON store (arrival, the dwell, the gap). There is no trading.
//
// The supply gate: three players, each on its own seeded draws, SUPPLY_SEEDS seeds a row:
//   - diligent: 3 study tasks and 2 lessons a Reno day (the courses on the plan in turn);
//   - light: 3 study tasks a day, no lessons;
//   - every other day: the diligent day on alternate Reno days, nothing in between.
// Each is a declared player with 4 enrolled courses in 4 departments; a passed course is replaced by the next course
// of its department. Every chest is opened and every readable book read. Books that cannot be read now (off-course)
// are surplus: the counter takes unbound ones up to its daily cap, the rest are destroyed, so the bag never fills.
// Reported per row: the Reno day the first course passes (ONE) and the day all four courses on the day-1 plan have
// passed (FOUR), median and p90, and surplus books per week. Asserted:
//   - diligent: FOUR at p90 <= day 10;
//   - light: FOUR median <= 2 x diligent's FOUR median;
//   - no stall: no played day without a book read while an enrolled course had room at the start of that day.
// ECON_SUPPLY_SEEDS sets the seeds per row (at least 200 for the gate); ECON_SIM_SEED moves the seed base.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { BOOKS_PER_COURSE, COURSES, DEPARTMENTS, NO_DAILY_CAP_COOLDOWN_MS, SESSIONS_PER_COURSE, courseById, renoDayKey } from '../../shared/academics.js';
import { CHEST_BUCKETS, COUNTER, LESSON_BOOKS, TASK_DWELL_MS, courseOfBook, itemById } from '../../shared/econ.js';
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
const SEED_BASE = Number(process.env.ECON_SIM_SEED) || 20261208;
const SUPPLY_SEEDS = Math.max(1, Number(process.env.ECON_SUPPLY_SEEDS) || 200);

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

/** One YEAR + ECON pair in memory; `reseed(n)` gives ECON's draws a fresh seeded stream (one per player). */
async function boot() {
  let clock = T0;
  const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', QUIET: '1' });
  const srv = await createPresenceServer(cfg, {
    chatModule: false, huntModule: false, ambientModule: false, simModule: false, now: () => clock,
  });
  const year = attachYear(
    srv.hub,
    { YEAR_ENABLED: '1', CLASS_GAMES: '1', NO_DAILY_CAP: '1', ...(process.env.CREDITS_120 ? { CREDITS_120: process.env.CREDITS_120 } : {}) },
    { force: true, dbFile: ':memory:', campus: loadYearCampus(), now: () => clock, classCooldownMs: 0 },
  );
  let r = mulberry32(SEED_BASE);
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
    reseed(n) { r = mulberry32(n); },
    async stop() { econ.close(); year.close(); await srv.stop(); },
  };
}

/**
 * One player until every course on its day-1 plan passed (or SIM_DAYS, or `stopAfter` courses passed): on each played
 * day `tasks` study tasks and up to `lessons` lessons. `playDay(day)` says which Reno days are played.
 * -> { h, days, passed: [{ courseId, day }], tally, plan, one, four, stalls, simDays }
 */
function play(ctx, pid, { tasks, lessons, stopAfter = Infinity, untilFirstPlan = false, playDay = () => true }) {
  const { ys, es } = ctx;
  ctx.clock = T0;
  const h = Number(ys.account(pid).id);
  ys.grantDeed(h, 'q:sim-level', 5000, 0, ctx.clock);
  assert.equal(ys.declareDepartment(h, 'geology', 5, ctx.clock).ok, true);
  const tally = { lessons: 0, tasks: 0, chests: 0, read: 0, readBound: 0, sold: 0, destroyed: 0, surplus: 0, perCourse: {} };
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
    const c = enrolled().filter((x) => lessonsOf(x) < SESSIONS_PER_COURSE && !done().has(x.id))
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

  /** Read every readable book, open every chest, keep the bag clear of surplus. -> books read */
  function useBag(day) {
    let read = 0;
    const unreadable = new Set(); // item ids refused this pass (nothing changes between: no read succeeded since)
    for (let guard = 0; guard < 2000; guard++) {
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
      const candidate = books.find((i) => !unreadable.has(i.id));
      if (candidate) {
        const before = done();
        const r = es.read(h, { itemId: candidate.id }, ctx.clock);
        if (!r.ok) {
          assert.ok(['not_readable', 'no_course', 'course_full'].includes(r.code), `${pid} read: ${r.code}`);
          unreadable.add(candidate.id);
          continue;
        }
        assert.equal(courseOfBook(candidate.kind), r.courseId, 'a course book counts for its own course');
        unreadable.clear();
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
        assert.equal(es.openContainer(h, chest.id, ni).ok, true);
        tally.chests++;
        unreadable.clear();
        continue;
      }
      // Surplus books (none of them readable now): the counter takes unbound ones up to its daily cap; the rest are
      // destroyed.
      const extra = books[0];
      if (!extra) break;
      if (!extra.bound) {
        const r = es.counterSell(h, extra.kind, 1, renoDayKey(ctx.clock));
        if (r.ok) { tally.sold++; tally.surplus++; continue; }
      }
      assert.equal(es.destroy(h, extra.id, extra.qty).ok, true);
      tally.destroyed += extra.qty;
      tally.surplus += extra.qty;
      unreadable.delete(extra.id);
    }
    return read;
  }

  const days = [];
  let plan = null;
  let stalls = 0;
  let simDays = 0;
  for (let day = 1; day <= SIM_DAYS; day++) {
    simDays = day;
    ctx.clock = T0 + (day - 1) * DAY;
    if (!playDay(day)) continue;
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
    if (roomBefore && read === 0) stalls++;
    if (untilFirstPlan ? plan.every((id) => passed.some((p) => p.courseId === id)) : passed.length >= stopAfter) break;
  }
  const one = passed.length ? Math.min(...passed.map((p) => p.day)) : null;
  const planDays = (plan || []).map((id) => passed.find((p) => p.courseId === id)?.day ?? null);
  const four = planDays.length === 4 && planDays.every((d) => d != null) ? Math.max(...planDays) : null;
  return { h, days, passed, tally, plan, one, four, stalls, simDays };
}

/** Nearest-rank percentile of a list of numbers (q in (0, 1]). */
function pct(list, q) {
  const s = [...list].sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil(q * s.length) - 1)];
}

const ROWS = [
  { name: 'diligent: 3 study tasks + 2 lessons a day', key: 'diligent', tasks: 3, lessons: 2, playDay: () => true },
  { name: 'light: 3 study tasks a day, no lessons', key: 'light', tasks: 3, lessons: 0, playDay: () => true },
  { name: 'every other day: the diligent day on alternate days', key: 'other', tasks: 3, lessons: 2, playDay: (d) => d % 2 === 1 },
];

test(`supply gate: ${SUPPLY_SEEDS} seeds a row; diligent FOUR p90 <= day 10, light FOUR median <= 2x diligent's, no stall day`, { timeout: 1_800_000 }, async (t) => {
  const ctx = await boot();
  const out = {};
  try {
    for (const row of ROWS) {
      const res = [];
      for (let i = 0; i < SUPPLY_SEEDS; i++) {
        ctx.reseed(SEED_BASE + i * 7919 + row.key.length);
        res.push(play(ctx, `sim-${row.key}-${i}`, { tasks: row.tasks, lessons: row.lessons, untilFirstPlan: true, playDay: row.playDay }));
      }
      for (const p of res) {
        assert.ok(p.one != null && p.four != null, `${row.key}: every course on the day-1 plan passes within ${SIM_DAYS} days`);
        assert.equal(p.plan.length, 4, `${row.key} starts with four courses`);
      }
      const ones = res.map((p) => p.one);
      const fours = res.map((p) => p.four);
      const weeks = res.reduce((s, p) => s + p.simDays, 0) / 7;
      out[row.key] = {
        name: row.name,
        one: { median: pct(ones, 0.5), p90: pct(ones, 0.9) },
        four: { median: pct(fours, 0.5), p90: pct(fours, 0.9) },
        surplusPerWeek: +(res.reduce((s, p) => s + p.tally.surplus, 0) / weeks).toFixed(1),
        stalls: res.reduce((s, p) => s + p.stalls, 0),
      };
    }
    const lines = [
      `Weights (on-course / major dept / any): ${CHEST_BUCKETS.onCourse / 10} / ${CHEST_BUCKETS.major / 10} / ${CHEST_BUCKETS.any / 10}; ${SUPPLY_SEEDS} seeds a row; no trading`,
      '| Player | ONE course passed (day, median / p90) | FOUR enrolled courses passed (day, median / p90) | Surplus off-course books per week |',
      '|---|---|---|---|',
      ...ROWS.map((row) => {
        const o = out[row.key];
        return `| ${o.name} | ${o.one.median} / ${o.one.p90} | ${o.four.median} / ${o.four.p90} | ${o.surplusPerWeek} |`;
      }),
    ];
    for (const l of lines) t.diagnostic(l);
    if (process.env.ECON_SUPPLY_TABLE) console.log(lines.join('\n'));
    for (const row of ROWS) assert.equal(out[row.key].stalls, 0, `${row.key}: no stall day while an enrolled course had room`);
    assert.ok(out.diligent.four.p90 <= 10, `diligent FOUR p90 ${out.diligent.four.p90} <= day 10`);
    assert.ok(out.light.four.median <= 2 * out.diligent.four.median, `light FOUR median ${out.light.four.median} <= 2 x ${out.diligent.four.median}`);
    assert.deepEqual(ctx.es.checkInvariants(), [], 'invariants after the run');
  } finally {
    await ctx.stop();
  }
});

test('books simulation: a classes-first player gets at most 12 lesson books a course, all for that course, and still needs task chests; one reward per passed course', async () => {
  const ctx = await boot();
  try {
    const classes = play(ctx, 'sim-classes-first', { tasks: 1, lessons: 8, stopAfter: 1 });
    assert.ok(classes.passed.length >= 1, 'the classes-first player passes a course');
    for (const { courseId } of classes.passed) {
      const c = classes.tally.perCourse[courseId];
      assert.ok(c.bound <= SESSIONS_PER_COURSE * LESSON_BOOKS, `at most ${SESSIONS_PER_COURSE * LESSON_BOOKS} lesson books: ${c.bound}`);
      assert.equal(c.bound + c.unbound, BOOKS_PER_COURSE);
      assert.ok(c.unbound >= BOOKS_PER_COURSE - SESSIONS_PER_COURSE * LESSON_BOOKS, `books from task chests: ${c.unbound}`);
    }
    assert.ok(classes.tally.tasks > 0 && classes.tally.chests > 0);
    const rewards = Number(ctx.ys.db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'course_reward'").get(classes.h).n);
    assert.equal(rewards, classes.passed.length, 'one course reward per passed course');
    assert.ok(Object.values(ctx.es.stateOf(classes.h).progress).every((n) => n <= BOOKS_PER_COURSE));
    // Lesson books are the lesson's own course's books; no department book was granted.
    const kinds = ctx.ys.db.prepare("SELECT DISTINCT item_kind AS k FROM econ_ledger WHERE holder = ? AND kind IN ('lesson_books', 'chest_open') AND item_kind LIKE 'book.%'").all(classes.h).map((r) => r.k);
    assert.ok(kinds.length > 0 && kinds.every((k) => courseOfBook(k)), `only course books granted: ${kinds.join(',')}`);
    assert.ok(COUNTER.dailyBooks > 0);
    assert.deepEqual(ctx.es.checkInvariants(), [], 'invariants after the run');
    const rep = report(ctx.ys, ctx.es, { now: ctx.clock, days: 2 });
    assert.equal(rep.lines[0], 'invariants: clean');
  } finally {
    await ctx.stop();
  }
});
