// Companion Pet economy & supply-gate verification (docs/designs/pets.md §3.2, §3.5, §10).
// Runs real YEAR + ECON + PETS (PETS_ENABLED=1) across 200 seeds per player profile with an active Lv 10 pet
// (worst-case max WB bonus +4/paid task and +10% study XP) PLUS a heavy task-grinder profile (15 tasks/day for 30 days).
// Verifies:
//   - diligent FOUR p90 <= day 10, light FOUR median <= 2x diligent FOUR median, 0 stall days
//   - daily pet_bonus WB strictly <= 12 WB/day (3 paid tasks x 4 WB), 0 on unpaid 4th+ tasks
//   - daily chest drop rolls strictly <= 3/day and pet drops strictly <= 1/day even under heavy grinding
//   - daily pet XP strictly <= 300/day
//   - econStore.checkInvariants() === [] and petStore.checkPetInvariants() === []
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import {
  BOOKS_PER_COURSE, COURSES, DEPARTMENTS, NO_DAILY_CAP_COOLDOWN_MS, SESSIONS_PER_COURSE, courseById, renoDayKey,
} from '../../shared/academics.js';
import { CHEST_BUCKETS, LESSON_BOOKS, TASK_BONUS_PER_DAY, TASK_DWELL_MS, courseOfBook, itemById } from '../../shared/econ.js';
import {
  PET_DAILY_CHEST_ROLLS, PET_DAILY_DROPS_MAX, PET_DAILY_XP_CAP, PET_MAX_TASK_WB, PET_XP_TABLE,
} from '../../shared/pets.js';
import { loadYearCampus } from '../year/campus.js';
import { attachYear } from '../year/index.js';
import { attachEcon } from '../econ/index.js';
import { attachPets } from './index.js';

const DAY = 86_400_000;
const LESSON_MS = 6 * 60_000;
const TASK_WALK_MS = 60_000;
const T0 = Date.UTC(2026, 11, 7, 17, 0, 0); // 09:00 Reno PST
const SIM_DAYS = 40;
const SEED_BASE = Number(process.env.ECON_SIM_SEED) || 20261208;
const SUPPLY_SEEDS = Math.max(1, Number(process.env.PETS_SUPPLY_SEEDS || process.env.ECON_SUPPLY_SEEDS) || 200);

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
  let rEcon = mulberry32(SEED_BASE);
  let rPet = mulberry32(SEED_BASE ^ 0x51a7c3d1);
  const econ = attachEcon(srv.hub, { ECON_ENABLED: '1', ECON_BOOK_GATE: '0' }, {
    now: () => clock, rng: (n) => Math.floor(rEcon() * n),
  });
  assert.ok(econ, 'ECON attached');
  const pets = attachPets(srv.hub, { PETS_ENABLED: '1' }, {
    now: () => clock, petRng: (n) => Math.floor(rPet() * n),
  });
  assert.ok(pets?.on, 'PETS attached');
  return {
    srv, year, econ, pets, ys: year.store, es: econ.store, ps: pets.store,
    get clock() { return clock; },
    set clock(v) { clock = v; },
    advance(ms) { clock += ms; },
    reseed(n) {
      rEcon = mulberry32(n);
      rPet = mulberry32((n ^ 0x51a7c3d1) >>> 0);
    },
    async stop() { pets.close(); econ.close(); year.close(); await srv.stop(); },
  };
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

function play(ctx, pid, { tasks, lessons, stopAfter = Infinity, untilFirstPlan = false, playDay = () => true, petLevel = 10, maxDays = SIM_DAYS }) {
  const { ys, es } = ctx;
  ctx.clock = T0;
  const h = Number(ys.account(pid).id);
  ys.grantDeed(h, 'q:sim-level', 5000, 0, ctx.clock);
  assert.equal(ys.declareDepartment(h, 'geology', 5, ctx.clock).ok, true);
  if (petLevel >= 1) equipPet(ctx, h, 'pet.wolf-pup', petLevel);
  const tally = { lessons: 0, tasks: 0, chests: 0, read: 0, surplus: 0, petDrops: 0 };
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
    enrolNext();
    if (!plan) plan = enrolled().map((c) => c.id).sort();
    const roomBefore = enrolled().some((c) => es.booksRead(h, c.id) < BOOKS_PER_COURSE);
    let read = 0;
    for (let k = 0; k < Math.max(tasks, lessons); k++) {
      if (k < lessons) lesson(day);
      if (k < tasks) task();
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

const ROWS = [
  { name: 'diligent + Lv10 pet: 3 tasks + 2 lessons/day', key: 'diligent', tasks: 3, lessons: 2, playDay: () => true },
  { name: 'light + Lv10 pet: 3 tasks/day', key: 'light', tasks: 3, lessons: 0, playDay: () => true },
  { name: 'every other day + Lv10 pet', key: 'other', tasks: 3, lessons: 2, playDay: (d) => d % 2 === 1 },
];

test(`pets supply gate: ${SUPPLY_SEEDS} seeds with active Lv 10 pet keep supply gate, daily caps and invariants clean`, { timeout: 1_800_000 }, async (t) => {
  const ctx = await boot();
  const out = {};
  try {
    for (const row of ROWS) {
      const res = [];
      for (let i = 0; i < SUPPLY_SEEDS; i++) {
        ctx.reseed(SEED_BASE + i * 7919 + row.key.length);
        res.push(play(ctx, `pet-sim-${row.key}-${i}`, { tasks: row.tasks, lessons: row.lessons, untilFirstPlan: true, playDay: row.playDay, petLevel: 10 }));
      }
      for (const p of res) {
        assert.ok(p.one != null && p.four != null, `${row.key}: day-1 plan finishes within ${SIM_DAYS} days`);
      }
      const ones = res.map((p) => p.one);
      const fours = res.map((p) => p.four);
      const weeks = res.reduce((s, p) => s + p.simDays, 0) / 7;
      out[row.key] = {
        name: row.name,
        one: { median: pct(ones, 0.5), p90: pct(ones, 0.9) },
        four: { median: pct(fours, 0.5), p90: pct(fours, 0.9) },
        surplusPerWeek: +(res.reduce((s, p) => s + p.tally.surplus, 0) / weeks).toFixed(1),
        dropsPerWeek: +(res.reduce((s, p) => s + p.tally.petDrops, 0) / weeks).toFixed(3),
        stalls: res.reduce((s, p) => s + p.stalls, 0),
      };
    }
    const maxDailyWb = Number(ctx.ys.db.prepare(`
      SELECT COALESCE(MAX(day_wb), 0) AS m FROM (
        SELECT holder, substr(note, 1, 10) AS d, SUM(silver_delta) AS day_wb
        FROM econ_ledger WHERE kind = 'pet_bonus' GROUP BY holder, d
      )
    `).get().m);
    const maxDailyDrops = Number(ctx.ys.db.prepare('SELECT COALESCE(MAX(drops_today), 0) AS m FROM pet_daily').get().m);
    const maxChestRolls = Number(ctx.ys.db.prepare('SELECT COALESCE(MAX(chest_rolls), 0) AS m FROM pet_daily').get().m);
    const maxDailyXp = Number(ctx.ys.db.prepare('SELECT COALESCE(MAX(xp_earned), 0) AS m FROM pet_daily').get().m);

    const lines = [
      `Pets supply gate (${CHEST_BUCKETS.onCourse / 10}/${CHEST_BUCKETS.major / 10}/${CHEST_BUCKETS.any / 10}; ${SUPPLY_SEEDS} seeds; active Lv 10 pet):`,
      ...ROWS.map((row) => {
        const o = out[row.key];
        return `  ${o.name}: ONE ${o.one.median}/${o.one.p90}, FOUR ${o.four.median}/${o.four.p90}, surplus/wk=${o.surplusPerWeek}, petDrops/wk=${o.dropsPerWeek}, stalls=${o.stalls}`;
      }),
      `  caps observed: maxDailyPetWB=${maxDailyWb}/${TASK_BONUS_PER_DAY * PET_MAX_TASK_WB}, maxChestRolls=${maxChestRolls}/${PET_DAILY_CHEST_ROLLS}, maxDrops/day=${maxDailyDrops}/${PET_DAILY_DROPS_MAX}, maxDailyPetXP=${maxDailyXp}/${PET_DAILY_XP_CAP}`,
    ];
    for (const l of lines) t.diagnostic(l);
    if (process.env.ECON_SUPPLY_TABLE) console.log(lines.join('\n'));

    for (const row of ROWS) assert.equal(out[row.key].stalls, 0, `${row.key}: 0 stall days`);
    assert.ok(out.diligent.four.p90 <= 10, `diligent FOUR p90 ${out.diligent.four.p90} <= 10`);
    assert.ok(out.light.four.median <= 2 * out.diligent.four.median, `light FOUR median ${out.light.four.median} <= 2x ${out.diligent.four.median}`);
    assert.ok(maxDailyWb <= TASK_BONUS_PER_DAY * PET_MAX_TASK_WB, `daily pet WB ${maxDailyWb} <= 12`);
    assert.ok(maxChestRolls <= PET_DAILY_CHEST_ROLLS, `daily chest rolls ${maxChestRolls} <= 3`);
    assert.ok(maxDailyDrops <= PET_DAILY_DROPS_MAX, `daily pet drops ${maxDailyDrops} <= 1`);
    assert.ok(maxDailyXp <= PET_DAILY_XP_CAP, `daily pet XP ${maxDailyXp} <= 300`);
    assert.deepEqual(ctx.es.checkInvariants(), [], 'econ invariants clean');
    assert.deepEqual(ctx.ps.checkPetInvariants(), [], 'pet invariants clean');
  } finally {
    await ctx.stop();
  }
});

test('pets grinder profile: 15 study tasks/day for 30 days cannot bypass daily chest-roll, drop, WB, or pet XP caps', async () => {
  const ctx = await boot();
  try {
    ctx.reseed(SEED_BASE + 99991);
    const g = play(ctx, 'pet-grinder-15', { tasks: 15, lessons: 2, maxDays: 30, petLevel: 1 });
    assert.ok(g.tally.tasks >= 150, `grinder completed many tasks (${g.tally.tasks})`);
    assert.ok(g.tally.chests >= 150, `grinder opened many chests (${g.tally.chests})`);

    const perDayBonus = ctx.ys.db.prepare(`
      SELECT substr(note, 1, 10) AS d, COUNT(*) AS rows, SUM(silver_delta) AS wb
      FROM econ_ledger WHERE holder = ? AND kind = 'pet_bonus' GROUP BY d
    `).all(g.h);
    assert.ok(perDayBonus.length > 0, 'pet_bonus rows recorded');
    for (const row of perDayBonus) {
      assert.ok(Number(row.rows) <= TASK_BONUS_PER_DAY, `day ${row.d}: pet_bonus rows ${row.rows} <= ${TASK_BONUS_PER_DAY}`);
      assert.ok(Number(row.wb) <= TASK_BONUS_PER_DAY * PET_MAX_TASK_WB, `day ${row.d}: pet_bonus WB ${row.wb} <= 12`);
    }
    const dailyRows = ctx.ys.db.prepare('SELECT * FROM pet_daily WHERE holder = ?').all(g.h);
    assert.ok(dailyRows.length > 0, 'pet_daily rows recorded');
    for (const d of dailyRows) {
      assert.ok(Number(d.xp_earned) <= PET_DAILY_XP_CAP, `day ${d.day_key}: xp_earned ${d.xp_earned} <= ${PET_DAILY_XP_CAP}`);
      assert.ok(Number(d.chest_rolls) <= PET_DAILY_CHEST_ROLLS, `day ${d.day_key}: chest_rolls ${d.chest_rolls} <= ${PET_DAILY_CHEST_ROLLS}`);
      assert.ok(Number(d.drops_today) <= PET_DAILY_DROPS_MAX, `day ${d.day_key}: drops_today ${d.drops_today} <= ${PET_DAILY_DROPS_MAX}`);
    }
    assert.deepEqual(ctx.es.checkInvariants(), [], 'econ invariants clean after grinder');
    assert.deepEqual(ctx.ps.checkPetInvariants(), [], 'pet invariants clean after grinder');
  } finally {
    await ctx.stop();
  }
});
