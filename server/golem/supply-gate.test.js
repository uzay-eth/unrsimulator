// Giant Snow Golem economy supply gate (docs/designs/snow-golem.md section 3.4).
// Real YEAR + ECON + PETS (an active Lv 10 pet) + SNOW_GOLEM across 200 seeds per player profile, with three real
// professor errands a played day (each the economy's own errand_reward write: errandRewardInTx, with the book picked by
// chooseErrandBookInTx from the giving professor's departments, as in server/errands/supply-gate.test.js) and three
// Golem defeats a played day paid through the Golem's own durable payout, plus a heavy grinder (15 study tasks, all 15
// errands and 5 Golem defeats a day for 30 days). Errands are the conservative case for the gate: each goes to the
// professor with the most enrolled unfinished courses in its departments, so every rolled book lands on the plan when
// it can.
// Verifies:
//   - diligent FOUR p90 <= day 10, light FOUR median <= 2x diligent FOUR median, 0 stall days
//   - Golem WB strictly <= 20 a Reno day, all permanent repeatable WB (tasks, counter sales, pet bonus, errands,
//     Golem) strictly <= 170 a Reno day
//   - Golem Book Chests <= 1, Golem cosmetics <= 1 and Golem XP <= 120 a Reno day
//   - econStore.checkInvariants(), petStore.checkPetInvariants() and golemStore.checkGolemInvariants() all clean
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import {
  BOOKS_PER_COURSE, COURSES, DEPARTMENTS, NO_DAILY_CAP_COOLDOWN_MS, SESSIONS_PER_COURSE, courseById, renoDayKey,
} from '../../shared/academics.js';
import { CHEST_BUCKETS, TASK_DWELL_MS, courseOfBook, itemById } from '../../shared/econ.js';
import { PET_XP_TABLE } from '../../shared/pets.js';
import {
  ERRAND_BOOK_CHANCE_BPS, ERRAND_PAID_WB_PER_DAY, ERRAND_SLOTS_PER_PROF, ERRAND_WB_PER_ERRAND, PROF_CAMPUS_SPOTS,
} from '../../shared/prof-errands.js';
import {
  GOLEM_DAILY_CHEST_CAP, GOLEM_DAILY_COSMETIC_CAP, GOLEM_DAILY_EVENTS_CAP, GOLEM_DAILY_WB_CAP, GOLEM_DAILY_XP_CAP,
  computeGolemMaxHp, golemDayKey,
} from '../../shared/golem.js';
import { loadYearCampus } from '../year/campus.js';
import { attachYear } from '../year/index.js';
import { attachEcon } from '../econ/index.js';
import { attachPets } from '../pets/index.js';
import { attachSnow } from '../snow/index.js';
import { attachGolem } from './index.js';

const DAY = 86_400_000;
const LESSON_MS = 6 * 60_000;
const TASK_WALK_MS = 60_000;
const GOLEM_FIGHT_MS = 4 * 60_000;
const ERRAND_MS = 4 * 60_000; // a walk or a broom ride there and back
const T0 = Date.UTC(2026, 11, 7, 17, 0, 0); // 09:00 Reno PST
const SIM_DAYS = 40;
const ERRAND_DAILY_WB = ERRAND_PAID_WB_PER_DAY * ERRAND_WB_PER_ERRAND;
const SIX_DAYS = 6;
const REPEATABLE_WB_CEILING = 170;
const REPEATABLE_KINDS = ['task_reward', 'counter_sell', 'pet_bonus', 'errand_reward', 'golem_reward'];
const SEED_BASE = Number(process.env.ECON_SIM_SEED) || 20261208;
const SUPPLY_SEEDS = Math.max(1, Number(process.env.SNOW_GOLEM_SUPPLY_SEEDS || process.env.ECON_SUPPLY_SEEDS) || 200);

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
  const snow = attachSnow(srv.hub, { SNOW_ENABLED: '1' }, { force: true, now: () => clock, seasonActive: true, botSeed: 1 });
  const year = attachYear(
    srv.hub,
    { YEAR_ENABLED: '1', CLASS_GAMES: '1', NO_DAILY_CAP: '1', ...(process.env.CREDITS_120 ? { CREDITS_120: process.env.CREDITS_120 } : {}) },
    { force: true, dbFile: ':memory:', campus: loadYearCampus(), now: () => clock, classCooldownMs: 0 },
  );
  let rEcon = mulberry32(SEED_BASE);
  let rPet = mulberry32(SEED_BASE ^ 0x51a7c3d1);
  let rGolem = mulberry32(SEED_BASE ^ 0x601e3a5b);
  const econ = attachEcon(srv.hub, { ECON_ENABLED: '1', ECON_BOOK_GATE: '0', ...(process.env.FIRST_CLASS ? { FIRST_CLASS: process.env.FIRST_CLASS } : {}) }, {
    now: () => clock, rng: (n) => Math.floor(rEcon() * n),
  });
  assert.ok(econ, 'ECON attached');
  const pets = attachPets(srv.hub, { PETS_ENABLED: '1' }, {
    now: () => clock, petRng: (n) => Math.floor(rPet() * n),
  });
  assert.ok(pets?.on, 'PETS attached');
  const golem = attachGolem(srv.hub, { SNOW_GOLEM: '1' }, {
    now: () => clock, golemRng: (n) => Math.floor(rGolem() * n), waveRng: () => 0.5,
  });
  assert.ok(golem?.on, 'SNOW_GOLEM attached');
  return {
    srv, year, econ, pets, golem, ys: year.store, es: econ.store, ps: pets.store, gs: golem.store,
    get clock() { return clock; },
    set clock(v) { clock = v; },
    advance(ms) { clock += ms; },
    reseed(n) {
      rEcon = mulberry32(n);
      rPet = mulberry32((n ^ 0x51a7c3d1) >>> 0);
      rGolem = mulberry32((n ^ 0x601e3a5b) >>> 0);
    },
    async stop() { golem.close(); pets.close(); econ.close(); year.close(); snow.close(); await srv.stop(); },
  };
}

let golemSeq = 0;
/** One Golem defeated with `damage` from this holder alone, paid through the module's durable payout. -> { chest } */
function golemFight(ctx, h, damage = 60) {
  const id = `admin-${ctx.clock}-${++golemSeq}`;
  const maxHp = computeGolemMaxHp(1);
  ctx.gs.insertEvent({ eventId: id, source: 'admin', dayKey: golemDayKey(ctx.clock), startedAt: ctx.clock, maxHp });
  ctx.advance(GOLEM_FIGHT_MS);
  ctx.gs.finishEvent(id, {
    outcome: 'defeated', endedAt: ctx.clock, maxHp, peakPlayers: 1, participants: 1, qualifiers: 1, totalDamage: damage,
    damage: [{ holder: h, damage }],
  });
  ctx.golem.payUnpaid();
  assert.equal(ctx.gs.unpaidOf(id).length, 0, `${id} paid`);
  const rw = ctx.gs.rewardOf(id, h);
  assert.ok(rw, `${id} has its reward row`);
  return { chest: Number(rw.chest) };
}

function equipPet(ctx, holderId, kind = 'pet.wolf-pup', level = 10) {
  ctx.ys.tx(() => {
    const g = ctx.es.petAdminGrantInTx(holderId, kind, 'supply-gate setup');
    assert.equal(g.ok, true, `grant ${kind}: ${g.code}`);
    ctx.ps.ensureOwnedInTx(holderId, kind, ctx.clock);
    ctx.ps.setMinXpInTx(holderId, kind, PET_XP_TABLE[level], ctx.clock);
    ctx.ps.setActiveInTx(holderId, kind, ctx.clock);
  });
}

function play(ctx, pid, { tasks, lessons, golems = 3, errands = 3, seed, stopAfter = Infinity, untilFirstPlan = false, playDay = () => true, petLevel = 10, maxDays = SIM_DAYS }) {
  const { ys, es } = ctx;
  ctx.clock = T0;
  assert.ok(Number.isInteger(seed), `${pid}: errand seed`);
  const er = mulberry32(seed ^ 0x5bd1e995); // the errands' own draws (book roll and pick)
  const h = Number(ys.account(pid).id);
  ys.grantDeed(h, 'q:sim-level', 5000, 0, ctx.clock);
  assert.equal(ys.declareDepartment(h, 'geology', 5, ctx.clock).ok, true);
  if (petLevel >= 1) equipPet(ctx, h, 'pet.wolf-pup', petLevel);
  const tally = { lessons: 0, tasks: 0, chests: 0, read: 0, surplus: 0, petDrops: 0, golems: 0, golemChests: 0, errands: 0, errandsPaid: 0, errandBooks: 0, errandBooksOnPlan: 0 };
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
  // courses in its departments first. Every hand-in asks for the full stipend; the store itself pays Wolf Bucks on
  // only the first ERRAND_PAID_WB_PER_DAY of the paid day.
  let used = new Set();
  let paidToday = 0;
  function errand() {
    const fin = done();
    const open = enrolled().filter((c) => !fin.has(c.id));
    const score = (p) => open.filter((c) => p.depts.includes(c.deptId)).length;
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
    const roll = Math.floor(er() * 10000) < ERRAND_BOOK_CHANCE_BPS;
    const r = es.tx(() => {
      const bookKind = roll ? es.chooseErrandBookInTx(h, pick.p.depts, (n) => Math.floor(er() * n)) : null;
      return es.errandRewardInTx(h, { silver: ERRAND_WB_PER_ERRAND, bookKind, note: `${day}|${day}|${pick.p.id}|${pick.s}`, now: ctx.clock });
    });
    assert.equal(r.ok, true, `${pid} errand: ${r.code}`);
    assert.equal(r.silver, paidToday < ERRAND_PAID_WB_PER_DAY ? ERRAND_WB_PER_ERRAND : 0, `${pid} errand ${tally.errands + 1} stipend`);
    if (r.silver > 0) { paidToday++; tally.errandsPaid++; }
    tally.errands++;
    if (r.bookKind) {
      tally.errandBooks++;
      if (open.some((c) => courseOfBook(r.bookKind) === c.id)) tally.errandBooksOnPlan++;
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
      // Destroy unbound rare pet drops after counting them so the bag never fills during long simulations.
      const dropPet = s.items.find((i) => i.place === 'bag' && itemById(i.kind)?.category === 'pet' && !i.bound);
      if (dropPet) { tally.petDrops++; assert.equal(es.destroy(h, dropPet.id, 1).ok, true); continue; }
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
        assert.equal(courseOfBook(candidate.kind), r.courseId);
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
        if (r.ok) { tally.surplus++; continue; }
      }
      assert.equal(es.destroy(h, extra.id, extra.qty).ok, true);
      tally.surplus += extra.qty;
      unreadable.delete(extra.id);
    }
    return read;
  }

  let plan = null;
  let stalls = 0;
  let simDays = 0;
  for (let day = 1; day <= maxDays; day++) {
    simDays = day;
    ctx.clock = T0 + (day - 1) * DAY;
    if (!playDay(day)) continue;
    used = new Set();
    paidToday = 0;
    enrolNext();
    if (!plan) plan = enrolled().map((c) => c.id).sort();
    for (let k = 0; k < golems; k++) {
      const got = golemFight(ctx, h);
      tally.golems++;
      tally.golemChests += got.chest;
    }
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
    assert.equal(renoDayKey(ctx.clock), renoDayKey(T0 + (day - 1) * DAY), `${pid} day ${day} fits in one Reno day`);
    if (roomBefore && read === 0) stalls++;
    if (untilFirstPlan ? plan.every((id) => passed.some((p) => p.courseId === id)) : passed.length >= stopAfter) break;
  }
  const one = passed.length ? Math.min(...passed.map((p) => p.day)) : null;
  const planDays = (plan || []).map((id) => passed.find((p) => p.courseId === id)?.day ?? null);
  const four = planDays.length === 4 && planDays.every((d) => d != null) ? Math.max(...planDays) : null;
  return { h, passed, tally, plan, one, four, stalls, simDays };
}

function pct(list, q) {
  const s = [...list].sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil(q * s.length) - 1)];
}

/** Per holder and Reno day: repeatable WB earned, Golem WB from the ledger. -> { maxRepeatable, maxGolemLedger, days } */
function dailyWb(ys, holder = null) {
  const kinds = REPEATABLE_KINDS.map(() => '?').join(', ');
  const rows = ys.db.prepare(`SELECT holder, at, kind, silver_delta FROM econ_ledger
    WHERE silver_delta > 0 AND kind IN (${kinds})${holder == null ? '' : ' AND holder = ?'}`)
    .all(...REPEATABLE_KINDS, ...(holder == null ? [] : [holder]));
  const all = new Map();
  const golem = new Map();
  for (const r of rows) {
    const k = `${r.holder}|${renoDayKey(Number(r.at))}`;
    all.set(k, (all.get(k) || 0) + Number(r.silver_delta));
    if (r.kind === 'golem_reward') golem.set(k, (golem.get(k) || 0) + Number(r.silver_delta));
  }
  return { maxRepeatable: Math.max(0, ...all.values()), maxGolemLedger: Math.max(0, ...golem.values()), days: all.size };
}

function golemDailyMax(ys) {
  return ys.db.prepare(`SELECT COALESCE(MAX(silver_paid), 0) AS wb, COALESCE(MAX(chests_paid), 0) AS chests,
    COALESCE(MAX(cosmetics), 0) AS cosmetics, COALESCE(MAX(xp_paid), 0) AS xp, COALESCE(MAX(events_paid), 0) AS events
    FROM golem_daily`).get();
}

const ROWS = [
  { name: 'diligent + Lv10 pet + 3 real errands + 3 Golems: 3 tasks + 2 lessons/day', key: 'diligent', tasks: 3, lessons: 2, playDay: () => true },
  { name: 'light + Lv10 pet + 3 real errands + 3 Golems: 3 tasks/day', key: 'light', tasks: 3, lessons: 0, playDay: () => true },
  { name: 'every other day + Lv10 pet + 3 real errands + 3 Golems', key: 'other', tasks: 3, lessons: 2, playDay: (d) => d % 2 === 1 },
];

test(`snow golem supply gate: ${SUPPLY_SEEDS} seeds with a Lv 10 pet, 3 real professor errands and 3 Golems a day keep the gate, daily caps and invariants`, { timeout: 3_600_000 }, async (t) => {
  const ctx = await boot();
  const out = {};
  try {
    for (const row of ROWS) {
      const res = [];
      for (let i = 0; i < SUPPLY_SEEDS; i++) {
        const seed = SEED_BASE + i * 7919 + row.key.length;
        ctx.reseed(seed);
        res.push(play(ctx, `golem-sim-${row.key}-${i}`, { tasks: row.tasks, lessons: row.lessons, golems: 3, errands: 3, seed, untilFirstPlan: true, playDay: row.playDay, petLevel: 10 }));
      }
      for (const p of res) assert.ok(p.one != null && p.four != null, `${row.key}: day-1 plan finishes within ${SIM_DAYS} days`);
      const ones = res.map((p) => p.one);
      const fours = res.map((p) => p.four);
      const weeks = res.reduce((s, p) => s + p.simDays, 0) / 7;
      const errandsDone = res.reduce((s, p) => s + p.tally.errands, 0);
      const books = res.reduce((s, p) => s + p.tally.errandBooks, 0);
      out[row.key] = {
        name: row.name,
        one: { median: pct(ones, 0.5), p90: pct(ones, 0.9) },
        four: { median: pct(fours, 0.5), p90: pct(fours, 0.9) },
        surplusPerWeek: +(res.reduce((s, p) => s + p.tally.surplus, 0) / weeks).toFixed(1),
        golemChestsPerWeek: +(res.reduce((s, p) => s + p.tally.golemChests, 0) / weeks).toFixed(2),
        golems: res.reduce((s, p) => s + p.tally.golems, 0),
        stalls: res.reduce((s, p) => s + p.stalls, 0),
        errands: errandsDone,
        errandsPaid: res.reduce((s, p) => s + p.tally.errandsPaid, 0),
        bookRate: errandsDone ? +(100 * books / errandsDone).toFixed(1) : 0,
        onPlan: books ? +(100 * res.reduce((s, p) => s + p.tally.errandBooksOnPlan, 0) / books).toFixed(1) : 0,
      };
    }
    const wb = dailyWb(ctx.ys);
    const gd = golemDailyMax(ctx.ys);
    const d = out.diligent;
    const belowSix = d.four.median < SIX_DAYS;
    const lines = [
      `Snow Golem supply gate (${CHEST_BUCKETS.onCourse / 10}/${CHEST_BUCKETS.major / 10}/${CHEST_BUCKETS.any / 10}; ${SUPPLY_SEEDS} seeds; Lv 10 pet; 3 real professor errands a played day (book chance ${ERRAND_BOOK_CHANCE_BPS / 100}%, +${ERRAND_DAILY_WB} WB); 3 Golems a played day):`,
      '| Player | ONE (day, median / p90) | FOUR (day, median / p90) | Surplus books/wk | Golem chests/wk | Golems | Errands (paid) | Errand books (rate, on plan) | Stall days |',
      '|---|---|---|---|---|---|---|---|---|',
      ...ROWS.map((row) => {
        const o = out[row.key];
        return `| ${o.name} | ${o.one.median} / ${o.one.p90} | ${o.four.median} / ${o.four.p90} | ${o.surplusPerWeek} | ${o.golemChestsPerWeek} | ${o.golems} | ${o.errands} (${o.errandsPaid}) | ${o.bookRate}%, ${o.onPlan}% | ${o.stalls} |`;
      }),
      `  diligent FOUR median with real errands + Golem together: ${d.four.median} (${belowSix ? `FELL BELOW ${SIX_DAYS}` : `stayed >= ${SIX_DAYS}`}; p90 ${d.four.p90})`,
      `  caps observed: maxRepeatableWB/day=${wb.maxRepeatable}/${REPEATABLE_WB_CEILING}, maxGolemWB/day=${gd.wb} (ledger ${wb.maxGolemLedger})/${GOLEM_DAILY_WB_CAP}, maxGolemChests/day=${gd.chests}/${GOLEM_DAILY_CHEST_CAP}, maxGolemCosmetics/day=${gd.cosmetics}/${GOLEM_DAILY_COSMETIC_CAP}, maxGolemXP/day=${gd.xp}/${GOLEM_DAILY_XP_CAP}`,
    ];
    for (const l of lines) t.diagnostic(l);
    if (process.env.ECON_SUPPLY_TABLE) console.log(lines.join('\n'));

    for (const row of ROWS) assert.equal(out[row.key].stalls, 0, `${row.key}: 0 stall days`);
    assert.ok(out.diligent.four.p90 <= 10, `diligent FOUR p90 ${out.diligent.four.p90} <= 10`);
    assert.ok(out.light.four.median <= 2 * out.diligent.four.median, `light FOUR median ${out.light.four.median} <= 2x ${out.diligent.four.median}`);
    assert.ok(gd.wb <= GOLEM_DAILY_WB_CAP && wb.maxGolemLedger <= GOLEM_DAILY_WB_CAP, `daily Golem WB ${gd.wb}/${wb.maxGolemLedger} <= 20`);
    assert.ok(wb.maxRepeatable <= REPEATABLE_WB_CEILING, `daily repeatable WB ${wb.maxRepeatable} <= 170`);
    assert.ok(gd.chests <= GOLEM_DAILY_CHEST_CAP, `daily Golem chests ${gd.chests} <= 1`);
    assert.ok(gd.cosmetics <= GOLEM_DAILY_COSMETIC_CAP, `daily Golem cosmetics ${gd.cosmetics} <= 1`);
    assert.ok(gd.xp <= GOLEM_DAILY_XP_CAP, `daily Golem XP ${gd.xp} <= 120`);
    assert.ok(out.diligent.golems > 0 && gd.events === GOLEM_DAILY_EVENTS_CAP, 'the Golem paid every day it was fought');
    assert.deepEqual(ctx.es.checkInvariants(), [], 'econ invariants clean');
    assert.deepEqual(ctx.ps.checkPetInvariants(), [], 'pet invariants clean');
    assert.deepEqual(ctx.gs.checkGolemInvariants(), [], 'golem invariants clean');
  } finally {
    await ctx.stop();
  }
});

test('snow golem grinder: 15 study tasks, 15 real errands and 5 Golem defeats a day for 30 days stay inside every daily cap', { timeout: 600_000 }, async (t) => {
  const ctx = await boot();
  try {
    ctx.reseed(SEED_BASE + 99991);
    const g = play(ctx, 'golem-grinder-15', { tasks: 15, lessons: 2, golems: 5, errands: 15, seed: SEED_BASE + 99991, maxDays: 30, petLevel: 10 });
    assert.ok(g.tally.tasks >= 150, `grinder completed many tasks (${g.tally.tasks})`);
    assert.equal(g.tally.golems, 150, 'five Golems a day for 30 days');
    assert.equal(g.tally.errands, 15 * 30, 'all 15 errands a day for 30 days');
    assert.equal(g.tally.errandsPaid, ERRAND_PAID_WB_PER_DAY * 30, 'three paid errands a day for 30 days');

    const errandDays = ctx.ys.db.prepare(`SELECT substr(note, 1, 10) AS day, COUNT(*) AS n,
        SUM(CASE WHEN silver_delta > 0 THEN 1 ELSE 0 END) AS paid, SUM(silver_delta) AS wb
      FROM econ_ledger WHERE holder = ? AND kind = 'errand_reward' GROUP BY substr(note, 1, 10)`).all(g.h);
    assert.equal(errandDays.length, 30, 'errand_reward rows on each of the 30 days');
    for (const d of errandDays) {
      assert.equal(Number(d.n), 15, `${d.day}: 15 errand_reward rows`);
      assert.equal(Number(d.paid), ERRAND_PAID_WB_PER_DAY, `${d.day}: only ${ERRAND_PAID_WB_PER_DAY} errands paid Wolf Bucks`);
      assert.equal(Number(d.wb), ERRAND_DAILY_WB, `${d.day}: errand WB ${d.wb} == ${ERRAND_DAILY_WB}`);
    }

    const days = ctx.ys.db.prepare('SELECT * FROM golem_daily WHERE holder = ? ORDER BY day_key').all(g.h);
    assert.equal(days.length, 30, 'a golem_daily row for each of the 30 days');
    for (const d of days) {
      assert.equal(Number(d.events_paid), GOLEM_DAILY_EVENTS_CAP, `${d.day_key}: 3 rewarded events`);
      assert.ok(Number(d.silver_paid) <= GOLEM_DAILY_WB_CAP, `${d.day_key}: Golem WB ${d.silver_paid} <= 20`);
      assert.ok(Number(d.xp_paid) <= GOLEM_DAILY_XP_CAP, `${d.day_key}: Golem XP ${d.xp_paid} <= 120`);
      assert.ok(Number(d.chests_paid) <= GOLEM_DAILY_CHEST_CAP, `${d.day_key}: Golem chests ${d.chests_paid} <= 1`);
      assert.ok(Number(d.cosmetics) <= GOLEM_DAILY_COSMETIC_CAP, `${d.day_key}: Golem cosmetics ${d.cosmetics} <= 1`);
    }
    const perDay = ctx.ys.db.prepare(`SELECT r.day_key AS day, COUNT(*) AS n,
        SUM(CASE WHEN r.xp > 0 THEN 1 ELSE 0 END) AS rewarded, SUM(r.silver) AS wb
      FROM golem_rewards r WHERE r.holder = ? GROUP BY r.day_key`).all(g.h);
    for (const d of perDay) {
      assert.equal(Number(d.n), 5, `${d.day}: all five defeats recorded`);
      assert.equal(Number(d.rewarded), 3, `${d.day}: the 4th and 5th pay nothing`);
      assert.ok(Number(d.wb) <= GOLEM_DAILY_WB_CAP, `${d.day}: ${d.wb} WB`);
    }
    const wb = dailyWb(ctx.ys, g.h);
    const line = `Snow Golem grinder (15 tasks, 15 real errands, 5 Golems a day, 30 days): tasks=${g.tally.tasks}, errands=${g.tally.errands} (paid ${g.tally.errandsPaid}, books ${g.tally.errandBooks}), golems=${g.tally.golems}, maxRepeatableWB/day=${wb.maxRepeatable}/${REPEATABLE_WB_CEILING}, maxGolemWB/day=${wb.maxGolemLedger}/${GOLEM_DAILY_WB_CAP}`;
    t.diagnostic(line);
    if (process.env.ECON_SUPPLY_TABLE) console.log(line);
    assert.ok(wb.maxRepeatable <= REPEATABLE_WB_CEILING, `grinder repeatable WB ${wb.maxRepeatable} <= 170 a day`);
    assert.ok(wb.maxGolemLedger <= GOLEM_DAILY_WB_CAP, `grinder Golem WB ${wb.maxGolemLedger} <= 20 a day`);
    assert.deepEqual(ctx.es.checkInvariants(), [], 'econ invariants clean after grinder');
    assert.deepEqual(ctx.ps.checkPetInvariants(), [], 'pet invariants clean after grinder');
    assert.deepEqual(ctx.gs.checkGolemInvariants(), [], 'golem invariants clean after grinder');
  } finally {
    await ctx.stop();
  }
});
