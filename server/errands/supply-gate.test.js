// The course Skill Book supply gate with professor errands on (docs/designs/professor-errands.md, section 3.4), in the
// style of server/econ/sim.test.js: the real YEAR and ECON attach (NO_DAILY_CAP=1, no book gate), each lesson is YEAR's
// own recordCourseSession, each read is ECON's read with YEAR's completion check, study tasks go through the ECON store,
// and each errand hand-in is the economy's own errand_reward write (errandRewardInTx, with the book picked by
// chooseErrandBookInTx from the giving professor's departments). There is no trading.
//
// Players, SUPPLY_SEEDS seeds a row, each on its own seeded draws:
//   - diligent: 3 study tasks, 2 lessons and 3 errands a Reno day;
//   - light: 3 study tasks and 3 errands a day, no lessons;
//   - grinder (reported, not gated): the diligent day with all 15 errands of the day;
//   - release baseline (reported, not gated): the diligent day with no errands, for comparison.
// Errands are the conservative case for the gate: each goes to a professor whose departments hold an enrolled unfinished
// course whenever one does, so every rolled book (ERRAND_BOOK_CHANCE_BPS) lands on the plan when it can.
// Reported: ONE / FOUR median and p90 (days), surplus off-course books a week, stall days, and the repeatable daily Wolf
// Bucks ceiling, with errands alone and combined with Companion Pets at Lv 10 (+12 WB a day on the 3 paid study tasks;
// pets add Wolf Bucks only, no books, so the pace columns are the same run). Asserted: 0 stall days, diligent FOUR
// p90 <= day 10, light FOUR median <= 2 x diligent's, the ceilings 138 and 150, and clean invariants. Reported clearly:
// whether the diligent FOUR median or p90 falls below 6 days (owner rule: then the book chance goes to 15%).
// ECON_SUPPLY_SEEDS sets the seeds per row (at least 200 for the gate); ECON_SIM_SEED moves the seed base;
// ECON_SUPPLY_TABLE=1 prints the table.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { BOOKS_PER_COURSE, COURSES, DEPARTMENTS, NO_DAILY_CAP_COOLDOWN_MS, SESSIONS_PER_COURSE, courseById, renoDayKey } from '../../shared/academics.js';
import { COUNTER, TASK_BONUS_PER_DAY, TASK_DWELL_MS, TASK_REWARD, courseOfBook, itemById } from '../../shared/econ.js';
import {
  ERRAND_BOOK_CHANCE_BPS, ERRAND_PAID_WB_PER_DAY, ERRAND_SLOTS_PER_PROF, ERRAND_WB_PER_ERRAND, PROF_CAMPUS_SPOTS,
} from '../../shared/prof-errands.js';
import { loadYearCampus } from '../year/campus.js';
import { attachYear } from '../year/index.js';
import { attachEcon } from '../econ/index.js';

const DAY = 86_400_000;
const LESSON_MS = 6 * 60_000;
const TASK_WALK_MS = 60_000;
const ERRAND_MS = 4 * 60_000; // a walk or a broom ride there and back
// 09:00 in Reno (PST, UTC-8): every simulated day starts here and ends well before Reno midnight.
const T0 = Date.UTC(2026, 11, 7, 17, 0, 0);
const SIM_DAYS = 40;
const SEED_BASE = Number(process.env.ECON_SIM_SEED) || 20261209;
const SUPPLY_SEEDS = Math.max(1, Number(process.env.ECON_SUPPLY_SEEDS) || 200);
/** Companion Pets at Lv 10: +4 WB on each of the 3 paid study tasks a day. */
const PET_LV10_WB_PER_DAY = 12;
/** The repeatable daily Wolf Bucks ceiling before errands: 3 paid study tasks and the counter's daily books. */
const BASE_DAILY_WB = TASK_BONUS_PER_DAY * TASK_REWARD.silver + COUNTER.dailyBooks * COUNTER.bookPrice;
const ERRAND_DAILY_WB = ERRAND_PAID_WB_PER_DAY * ERRAND_WB_PER_ERRAND;
const SIX_DAYS = 6;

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
  return {
    srv, year, econ, ys: year.store, es: econ.store,
    get clock() { return clock; },
    set clock(v) { clock = v; },
    advance(ms) { clock += ms; },
    reseed(n) { r = mulberry32(n); },
    async stop() { econ.close(); year.close(); await srv.stop(); },
  };
}

/** One player until every course on its day-1 plan passed (or SIM_DAYS). */
function play(ctx, pid, { tasks, lessons, errands, seed }) {
  const { ys, es } = ctx;
  ctx.clock = T0;
  const er = mulberry32(seed ^ 0x5bd1e995); // the errands' own draws (book roll and pick)
  const h = Number(ys.account(pid).id);
  ys.grantDeed(h, 'q:sim-level', 5000, 0, ctx.clock);
  assert.equal(ys.declareDepartment(h, 'geology', 5, ctx.clock).ok, true);
  const tally = { lessons: 0, tasks: 0, chests: 0, read: 0, errands: 0, errandBooks: 0, errandBooksOnPlan: 0, sold: 0, destroyed: 0, surplus: 0 };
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

  const lastLesson = new Map();
  function lesson(day) {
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

  // Errands of the day: (professor, slot) pairs not used yet today, the professor with the most enrolled unfinished
  // courses in its departments first (the gate's conservative case).
  let used = new Set();
  let paidToday = 0;
  function errand() {
    const fin = done();
    const plan = enrolled().filter((c) => !fin.has(c.id));
    const score = (p) => plan.filter((c) => p.depts.includes(c.deptId)).length;
    const profs = [...PROF_CAMPUS_SPOTS].sort((a, b) => score(b) - score(a));
    let pick = null;
    for (const p of profs) {
      for (let s = 0; s < ERRAND_SLOTS_PER_PROF && !pick; s++) if (!used.has(`${p.id}|${s}`)) pick = { p, s };
      if (pick) break;
    }
    if (!pick) return false;
    used.add(`${pick.p.id}|${pick.s}`);
    ctx.advance(ERRAND_MS);
    const day = renoDayKey(ctx.clock);
    const silver = paidToday < ERRAND_PAID_WB_PER_DAY ? ERRAND_WB_PER_ERRAND : 0;
    const roll = Math.floor(er() * 10000) < ERRAND_BOOK_CHANCE_BPS;
    const r = es.tx(() => {
      const bookKind = roll ? es.chooseErrandBookInTx(h, pick.p.depts, (n) => Math.floor(er() * n)) : null;
      return es.errandRewardInTx(h, { silver, bookKind, note: `${day}|${day}|${pick.p.id}|${pick.s}`, now: ctx.clock });
    });
    assert.equal(r.ok, true, `${pid} errand: ${r.code}`);
    assert.equal(r.silver, silver);
    if (silver > 0) paidToday++;
    tally.errands++;
    if (r.bookKind) {
      tally.errandBooks++;
      if (plan.some((c) => courseOfBook(r.bookKind) === c.id)) tally.errandBooksOnPlan++;
    }
    return true;
  }

  function useBag(day) {
    let read = 0;
    const unreadable = new Set();
    for (let guard = 0; guard < 2000; guard++) {
      for (const it of st().items.filter((i) => i.place === 'pending')) if (!es.claimPending(h, it.id).ok) break;
      const s = st();
      const box = s.items.find((i) => i.place === 'bag' && itemById(i.kind)?.category === 'box');
      if (box) { assert.equal(es.openContainer(h, box.id, {}).ok, true); continue; }
      const wear = s.items.find((i) => i.place === 'bag' && itemById(i.kind)?.category === 'wear');
      if (wear) { assert.equal(es.destroy(h, wear.id, wear.qty).ok, true); continue; }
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
        unreadable.clear();
        noteCompletions(day, before);
        read++; tally.read++;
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

  let plan = null;
  let stalls = 0;
  let simDays = 0;
  let wbMax = 0;
  const wbSince = (t0) => Number(ys.db.prepare(`SELECT COALESCE(SUM(silver_delta), 0) AS s FROM econ_ledger WHERE holder = ? AND at >= ?
    AND kind IN ('task_reward', 'counter_sell', 'errand_reward')`).get(h, t0).s);
  for (let day = 1; day <= SIM_DAYS; day++) {
    simDays = day;
    ctx.clock = T0 + (day - 1) * DAY;
    const dayStart = ctx.clock;
    used = new Set();
    paidToday = 0;
    enrolNext();
    if (!plan) plan = enrolled().map((c) => c.id).sort();
    const roomBefore = enrolled().some((c) => es.booksRead(h, c.id) < BOOKS_PER_COURSE);
    let read = 0;
    for (let k = 0; k < Math.max(tasks, lessons, errands); k++) {
      if (k < lessons) lesson(day);
      if (k < tasks) task();
      if (k < errands) errand();
      read += useBag(day);
      enrolNext();
    }
    read += useBag(day);
    assert.equal(renoDayKey(ctx.clock), renoDayKey(dayStart), `${pid} day ${day} fits in one Reno day`);
    wbMax = Math.max(wbMax, wbSince(dayStart));
    if (roomBefore && read === 0) stalls++;
    if (plan.every((id) => passed.some((p) => p.courseId === id))) break;
  }
  const one = passed.length ? Math.min(...passed.map((p) => p.day)) : null;
  const planDays = (plan || []).map((id) => passed.find((p) => p.courseId === id)?.day ?? null);
  const four = planDays.length === 4 && planDays.every((d) => d != null) ? Math.max(...planDays) : null;
  return { h, passed, tally, plan, one, four, stalls, simDays, wbMax };
}

function pct(list, q) {
  const s = [...list].sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil(q * s.length) - 1)];
}

const ROWS = [
  { name: 'diligent: 3 tasks + 2 lessons + 3 errands a day', key: 'diligent', tasks: 3, lessons: 2, errands: 3, gated: true },
  { name: 'light: 3 tasks + 3 errands a day', key: 'light', tasks: 3, lessons: 0, errands: 3, gated: true },
  { name: 'grinder (not gated): 3 tasks + 2 lessons + all 15 errands', key: 'grinder', tasks: 3, lessons: 2, errands: 15, gated: false },
  { name: 'release baseline (not gated): 3 tasks + 2 lessons, no errands', key: 'baseline', tasks: 3, lessons: 2, errands: 0, gated: false },
];

test(`errand supply gate: ${SUPPLY_SEEDS} seeds a row; diligent FOUR p90 <= day 10, light FOUR median <= 2x diligent's, no stall day; WB ceilings 138 / 150`, { timeout: 3_600_000 }, async (t) => {
  const ctx = await boot();
  const out = {};
  try {
    for (const row of ROWS) {
      const res = [];
      for (let i = 0; i < SUPPLY_SEEDS; i++) {
        const seed = SEED_BASE + i * 7919 + row.key.length;
        ctx.reseed(seed);
        res.push(play(ctx, `pe-sim-${row.key}-${i}`, { tasks: row.tasks, lessons: row.lessons, errands: row.errands, seed }));
      }
      for (const p of res) {
        assert.ok(p.one != null && p.four != null, `${row.key}: every course on the day-1 plan passes within ${SIM_DAYS} days`);
        assert.equal(p.plan.length, 4);
      }
      const weeks = res.reduce((s, p) => s + p.simDays, 0) / 7;
      const errandsDone = res.reduce((s, p) => s + p.tally.errands, 0);
      const books = res.reduce((s, p) => s + p.tally.errandBooks, 0);
      out[row.key] = {
        name: row.name,
        gated: row.gated,
        one: { median: pct(res.map((p) => p.one), 0.5), p90: pct(res.map((p) => p.one), 0.9) },
        four: { median: pct(res.map((p) => p.four), 0.5), p90: pct(res.map((p) => p.four), 0.9) },
        surplusPerWeek: +(res.reduce((s, p) => s + p.tally.surplus, 0) / weeks).toFixed(1),
        stalls: res.reduce((s, p) => s + p.stalls, 0),
        wbObserved: Math.max(...res.map((p) => p.wbMax)),
        bookRate: errandsDone ? +(100 * books / errandsDone).toFixed(1) : 0,
        onPlan: books ? +(100 * res.reduce((s, p) => s + p.tally.errandBooksOnPlan, 0) / books).toFixed(1) : 0,
      };
    }
    const ceilErrands = BASE_DAILY_WB + ERRAND_DAILY_WB;
    const ceilPets = BASE_DAILY_WB + PET_LV10_WB_PER_DAY + ERRAND_DAILY_WB;
    const d = out.diligent;
    const ownerRule = d.four.median < SIX_DAYS || d.four.p90 < SIX_DAYS;
    const lines = [
      `Professor errands supply gate: ${SUPPLY_SEEDS} seeds a row; book chance ${ERRAND_BOOK_CHANCE_BPS / 100}%; no trading`,
      `Repeatable daily WB ceiling: release ${BASE_DAILY_WB}; with errands ${ceilErrands} (+${ERRAND_DAILY_WB}); with errands + Companion Pets Lv 10 ${ceilPets} (+${ERRAND_DAILY_WB + PET_LV10_WB_PER_DAY})`,
      '| Scenario | Player | ONE (day, median / p90) | FOUR (day, median / p90) | Surplus books/wk | Stall days | Daily WB max (ceiling / observed) | Errand books (rate, on plan) |',
      '|---|---|---|---|---|---|---|---|',
      ...['errands', 'errands + pets Lv 10'].flatMap((scen) => ROWS.map((row) => {
        const o = out[row.key];
        const ceil = scen === 'errands' ? ceilErrands : ceilPets;
        const obs = o.wbObserved + (scen === 'errands' ? 0 : PET_LV10_WB_PER_DAY);
        return `| ${scen} | ${o.name} | ${o.one.median} / ${o.one.p90} | ${o.four.median} / ${o.four.p90} | ${o.surplusPerWeek} | ${o.stalls} | ${ceil} / ${obs} | ${o.bookRate}%, ${o.onPlan}% |`;
      })),
      `Owner rule (diligent FOUR median or p90 below ${SIX_DAYS} days -> cut the book chance to 15%): ${ownerRule ? 'TRIGGERED' : 'not triggered'} (median ${d.four.median}, p90 ${d.four.p90})`,
    ];
    for (const l of lines) t.diagnostic(l);
    if (process.env.ECON_SUPPLY_TABLE) console.log(lines.join('\n'));
    for (const row of ROWS) assert.equal(out[row.key].stalls, 0, `${row.key}: no stall day while an enrolled course had room`);
    assert.ok(d.four.p90 <= 10, `diligent FOUR p90 ${d.four.p90} <= day 10`);
    assert.ok(out.light.four.median <= 2 * d.four.median, `light FOUR median ${out.light.four.median} <= 2 x ${d.four.median}`);
    assert.equal(ceilErrands, 138);
    assert.equal(ceilPets, 150);
    for (const row of ROWS) assert.ok(out[row.key].wbObserved <= ceilErrands, `${row.key}: observed ${out[row.key].wbObserved} WB a day <= ${ceilErrands}`);
    assert.deepEqual(ctx.es.checkInvariants(), [], 'invariants after the run');
  } finally {
    await ctx.stop();
  }
});
