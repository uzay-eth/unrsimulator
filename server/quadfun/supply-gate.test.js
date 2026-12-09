// QUAD_FUN supply gate (docs/designs/quad-attractions.md section 5): the attractions are pure Wolf Bucks sinks. The same
// seeded students play the same days twice on the real server stack, once with QUAD_FUN off (the baseline) and once with
// it on while they grind every attraction to its cap each day (the claw ten times, every food, 2000 WB of tips) and
// keep the churro's study buff running all the time. The gate holds when:
// - every positive Wolf Bucks row matches the baseline kind by kind (0 new income) and every quadfun row is negative;
// - the claw and tip caps are never passed and a buff is one row however often it is bought;
// - the course book pacing is unchanged (the same courses finish on the same days);
// - merges and forgets made while QUAD_FUN was off are cleaned up by the next start;
// - econStore.checkInvariants() and quadfunStore.checkQuadFunInvariants() are both empty.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import {
  COURSES, DEPARTMENTS, NO_DAILY_CAP_COOLDOWN_MS, SESSIONS_PER_COURSE, courseById, renoDayKey,
} from '../../shared/academics.js';
import { TASK_BONUS_PER_DAY, TASK_DWELL_MS, TASK_REWARD, courseOfBook, itemById } from '../../shared/econ.js';
import {
  BUSKER_TIP_DAILY_CAP, BUSKER_TIP_MAX, CLAW_COST, CLAW_DAILY_CAP, FOOD_MENU, foodStudyXpBonus, isClawItem,
} from '../../shared/quadfun.js';
import { loadYearCampus } from '../year/campus.js';
import { attachYear } from '../year/index.js';
import { attachEcon } from '../econ/index.js';
import { adjust } from '../econ/admin.js';
import { attachQuadFun } from './index.js';

const DAY = 86_400_000;
const LESSON_MS = 6 * 60_000;
const TASK_WALK_MS = 60_000;
const T0 = Date.UTC(2026, 11, 7, 17, 0, 0); // 09:00 Reno PST
const SIM_DAYS = 40;
const SEED_BASE = Number(process.env.ECON_SIM_SEED) || 20261208;
const SEEDS = Math.max(1, Number(process.env.QUADFUN_SUPPLY_SEEDS || process.env.ECON_SUPPLY_SEEDS) || 40);
// Every student starts with the same admin grant in both runs, enough to grind every attraction every day.
const DAILY_SINK = CLAW_DAILY_CAP * CLAW_COST + FOOD_MENU.reduce((n, f) => n + f.price, 0) + BUSKER_TIP_DAILY_CAP;
const SEED_WB = DAILY_SINK * (SIM_DAYS + 1);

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

async function boot({ quadfun }) {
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
  let rClaw = mulberry32(SEED_BASE ^ 0x2f6b1e93);
  const econ = attachEcon(srv.hub, { ECON_ENABLED: '1', ECON_BOOK_GATE: '0' }, {
    now: () => clock, rng: (n) => Math.floor(rEcon() * n),
  });
  assert.ok(econ, 'ECON attached');
  const qfOpts = { now: () => clock, rng: (n) => Math.floor(rClaw() * n) };
  let qf = quadfun ? attachQuadFun(srv.hub, { QUAD_FUN: '1' }, qfOpts) : null;
  if (quadfun) assert.ok(qf.on, 'QUAD_FUN attached');
  const ctx = {
    srv, year, econ, ys: year.store, es: econ.store,
    get qf() { return qf; },
    get qs() { return qf?.store || null; },
    get clock() { return clock; },
    set clock(v) { clock = v; },
    advance(ms) { clock += ms; },
    reseed(n) {
      rEcon = mulberry32(n);
      rClaw = mulberry32((n ^ 0x2f6b1e93) >>> 0);
    },
    /** QUAD_FUN off for a while (the module detached: no hooks), then on again (a fresh attach runs the start-up sweep). */
    detach() { qf?.close(); qf = null; },
    reattach() { qf = attachQuadFun(srv.hub, { QUAD_FUN: '1' }, qfOpts); assert.ok(qf.on); return qf; },
    async stop() { qf?.close(); econ.close(); year.close(); await srv.stop(); },
  };
  return ctx;
}

let reqN = 0;
/** One quadfun action through the economy's idempotent request path, as the module runs it. */
function act(ctx, h, fn) {
  const req = `qf_sg${String(++reqN).padStart(10, '0')}`;
  return ctx.ys.tx(() => ctx.es.withRequestInTx(h, req, () => fn({ at: ctx.clock, spend: (o) => ctx.es.quadfunSpendInTx(h, o) })));
}

/** The day's grind at every attraction, to its caps; checks each answer. */
function grind(ctx, h, tally) {
  const { qs, es } = ctx;
  const day = renoDayKey(ctx.clock);
  // the churro first, then kept running all day (the strictest case for its XP bonus)
  for (const f of FOOD_MENU) {
    const r = act(ctx, h, (o) => qs.foodBuyInTx(h, f.id, o));
    assert.equal(r.ok, true, `food ${f.id}: ${r.code}`);
    tally.food++;
  }
  ctx.ys.db.prepare("UPDATE quadfun_buffs SET expires_at = ? WHERE holder = ? AND buff_id = 'study_xp'").run(T0 + (SIM_DAYS + 1) * DAY, h);
  // a second churro refreshes, never stacks
  assert.equal(act(ctx, h, (o) => qs.foodBuyInTx(h, 'churro', o)).ok, true);
  tally.food++;
  ctx.ys.db.prepare("UPDATE quadfun_buffs SET expires_at = ? WHERE holder = ? AND buff_id = 'study_xp'").run(T0 + (SIM_DAYS + 1) * DAY, h);
  assert.equal(ctx.ys.db.prepare('SELECT COUNT(*) AS n FROM quadfun_buffs WHERE holder = ?').get(h).n, FOOD_MENU.length);
  // the claw: exactly the cap, then refused; each keepsake is dropped at once so the Bag matches the baseline
  for (let i = 0; i < CLAW_DAILY_CAP + 3; i++) {
    const r = act(ctx, h, (o) => qs.clawPlayInTx(h, o));
    if (i >= CLAW_DAILY_CAP) { assert.equal(r.code, 'claw_cap', `claw ${i + 1}`); tally.clawRefused++; continue; }
    assert.equal(r.ok, true, `claw ${i + 1}: ${r.code}`);
    assert.ok(isClawItem(r.prize));
    tally.claw++;
    tally.prizes[r.prize] = (tally.prizes[r.prize] || 0) + 1;
    const it = es.stateOf(h).items.find((x) => x.kind === r.prize && x.place === 'bag');
    assert.ok(it && it.bound, `${r.prize} is a bound keepsake in the Bag`);
    assert.equal(es.destroy(h, it.id, it.qty).ok, true);
  }
  // tips: 500 at a time to the cap, then refused
  for (let i = 0; i < 6; i++) {
    const r = act(ctx, h, (o) => qs.tipInTx(h, BUSKER_TIP_MAX, o));
    if (i >= BUSKER_TIP_DAILY_CAP / BUSKER_TIP_MAX) { assert.equal(r.code, 'tip_cap'); tally.tipRefused++; continue; }
    assert.equal(r.ok, true, `tip ${i + 1}: ${r.code}`);
    tally.tips += r.amount;
  }
  assert.equal(qs.clawTriesOn(h, day), CLAW_DAILY_CAP);
  assert.equal(qs.tippedOn(h, day), BUSKER_TIP_DAILY_CAP);
}

function play(ctx, pid, { tasks, lessons, playDay = () => true, quadfun = false, maxDays = SIM_DAYS }) {
  const { ys, es } = ctx;
  ctx.clock = T0;
  const h = Number(ys.account(pid).id);
  ys.grantDeed(h, 'q:sim-level', 5000, 0, ctx.clock);
  assert.equal(ys.declareDepartment(h, 'geology', 5, ctx.clock).ok, true);
  assert.equal(adjust(ys, es, h, { silver: SEED_WB }, 'supply-gate seed', ctx.clock).ok, true);
  const tally = { lessons: 0, tasks: 0, chests: 0, read: 0, food: 0, claw: 0, clawRefused: 0, tips: 0, tipRefused: 0, prizes: {} };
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
  const noteCompletions = (day, before) => { for (const c of done()) if (!before.has(c)) passed.push({ courseId: c, day }); };

  const lastLesson = new Map();
  function lesson(day) {
    const c = enrolled().filter((x) => lessonsOf(x) < SESSIONS_PER_COURSE && !done().has(x.id))
      .sort((x, y) => (lastLesson.get(x.id) ?? -1) - (lastLesson.get(y.id) ?? -1) || (x.id < y.id ? -1 : 1))[0];
    if (!c) return;
    lastLesson.set(c.id, ctx.clock);
    const before = done();
    const r = ys.recordCourseSession(h, c.id, NO_DAILY_CAP_COOLDOWN_MS, ctx.clock);
    assert.equal(r.ok, true, `${pid} lesson ${c.id}: ${r.code}`);
    noteCompletions(day, before);
    tally.lessons++;
    ctx.advance(LESSON_MS);
  }

  function task() {
    const open = es.openTasks(h);
    if (!open.length) return;
    ctx.advance(TASK_WALK_MS);
    const t = open[0];
    es.markArrived(h, t.seq, ctx.clock);
    ctx.advance(TASK_DWELL_MS);
    const caps = es.taskCaps(h, ctx.clock);
    if (caps.readyAt > ctx.clock) ctx.advance(caps.readyAt - ctx.clock);
    const r = es.claimTask(h, t.seq, ctx.clock);
    assert.equal(r.ok, true, `${pid} task: ${r.code}`);
    if (quadfun && r.xp > 0) assert.equal(r.qfXp, foodStudyXpBonus(TASK_REWARD.xp), 'a paid claim under the churro gets its bonus');
    else assert.equal(r.qfXp, undefined, 'no bonus without QUAD_FUN or on an unpaid claim');
    tally.tasks++;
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
        if (r.ok) continue;
      }
      assert.equal(es.destroy(h, extra.id, extra.qty).ok, true);
      unreadable.delete(extra.id);
    }
    return read;
  }

  for (let day = 1; day <= maxDays; day++) {
    ctx.clock = T0 + (day - 1) * DAY;
    if (!playDay(day)) continue;
    if (quadfun) grind(ctx, h, tally);
    enrolNext();
    for (let k = 0; k < Math.max(tasks, lessons); k++) {
      if (k < lessons) lesson(day);
      if (k < tasks) task();
      useBag(day);
      enrolNext();
    }
    useBag(day);
    assert.equal(renoDayKey(ctx.clock), renoDayKey(T0 + (day - 1) * DAY), `${pid} day ${day} fits in one Reno day`);
  }
  return { h, passed, tally };
}

/** Positive Wolf Bucks by ledger kind (income), and the student's quadfun rows. */
function income(ctx, h) {
  const rows = ctx.ys.db.prepare('SELECT kind, SUM(silver_delta) AS wb, COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND silver_delta > 0 GROUP BY kind ORDER BY kind').all(h);
  return Object.fromEntries(rows.map((r) => [r.kind, { wb: Number(r.wb), n: Number(r.n) }]));
}

const ROWS = [
  { key: 'diligent', name: 'diligent: 3 tasks + 2 lessons/day', tasks: 3, lessons: 2, playDay: () => true, maxDays: 14 },
  { key: 'grinder', name: 'grinder: 15 tasks + 2 lessons/day', tasks: 15, lessons: 2, playDay: () => true, maxDays: 10 },
  { key: 'other', name: 'every other day: 3 tasks + 2 lessons', tasks: 3, lessons: 2, playDay: (d) => d % 2 === 1, maxDays: 14 },
];

test(`quadfun supply gate: ${SEEDS} seeds x ${ROWS.length} profiles grinding every attraction add 0 WB income and keep course pacing`, { timeout: 1_800_000 }, async (t) => {
  const base = await boot({ quadfun: false });
  const on = await boot({ quadfun: true });
  const totals = { claw: 0, clawRefused: 0, food: 0, tips: 0, tipRefused: 0, qfXpDeeds: 0, prizes: {} };
  try {
    for (const row of ROWS) {
      for (let i = 0; i < SEEDS; i++) {
        const seed = SEED_BASE + i * 7919 + row.key.length;
        const pid = `qf-sim-${row.key}-${i}`;
        base.reseed(seed);
        on.reseed(seed);
        const b = play(base, pid, { ...row, quadfun: false });
        const q = play(on, pid, { ...row, quadfun: true });
        assert.ok(b.passed.length > 0, `${pid}: the baseline finishes a course`);
        assert.deepEqual(q.passed, b.passed, `${pid}: the same courses finish on the same days`);
        assert.deepEqual(
          { tasks: q.tally.tasks, lessons: q.tally.lessons, chests: q.tally.chests, read: q.tally.read },
          { tasks: b.tally.tasks, lessons: b.tally.lessons, chests: b.tally.chests, read: b.tally.read },
          `${pid}: the same study`,
        );
        assert.deepEqual(income(on, q.h), income(base, b.h), `${pid}: 0 new WB income, kind by kind`);
        assert.equal(on.ys.stateOf(q.h).credits, base.ys.stateOf(b.h).credits, `${pid}: the same credits`);
        // the XP difference is exactly the churro's deeds
        const qfXp = Number(on.ys.db.prepare("SELECT COALESCE(SUM(xp), 0) AS s FROM deeds WHERE holder = ? AND deed_key GLOB 'qf:*'").get(q.h).s);
        const qfCredits = Number(on.ys.db.prepare("SELECT COALESCE(SUM(credits), 0) AS s FROM deeds WHERE holder = ? AND deed_key GLOB 'qf:*'").get(q.h).s);
        assert.equal(qfCredits, 0, `${pid}: churro deeds carry no credits`);
        assert.ok(qfXp > 0, `${pid}: the churro paid XP`);
        assert.equal(on.ys.stateOf(q.h).totalXp - base.ys.stateOf(b.h).totalXp, qfXp, `${pid}: the only extra XP is the churro's`);
        totals.qfXpDeeds += Number(on.ys.db.prepare("SELECT COUNT(*) AS n FROM deeds WHERE holder = ? AND deed_key GLOB 'qf:*'").get(q.h).n);
        for (const k of ['claw', 'clawRefused', 'food', 'tips', 'tipRefused']) totals[k] += q.tally[k];
        for (const [k, n] of Object.entries(q.tally.prizes)) totals.prizes[k] = (totals.prizes[k] || 0) + n;
      }
    }
    const db = on.ys.db;
    // every quadfun row is a pure sink at its fixed price
    const pos = db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE kind GLOB 'quadfun_*' AND silver_delta >= 0").get().n;
    assert.equal(pos, 0, 'every quadfun row takes Wolf Bucks');
    const byKind = Object.fromEntries(db.prepare("SELECT kind, COUNT(*) AS n, -SUM(silver_delta) AS wb FROM econ_ledger WHERE kind GLOB 'quadfun_*' GROUP BY kind").all()
      .map((r) => [r.kind, { n: Number(r.n), wb: Number(r.wb) }]));
    assert.deepEqual(byKind.quadfun_claw, { n: totals.claw, wb: totals.claw * CLAW_COST });
    assert.equal(byKind.quadfun_tip.wb, totals.tips);
    assert.equal(byKind.quadfun_food.n, totals.food);
    // the caps, as stored
    assert.ok(Number(db.prepare('SELECT MAX(tries) AS m FROM quadfun_claw_daily').get().m) <= CLAW_DAILY_CAP);
    assert.ok(Number(db.prepare('SELECT MAX(total_wb) AS m FROM quadfun_tips_daily').get().m) <= BUSKER_TIP_DAILY_CAP);
    const perDay = db.prepare("SELECT holder, substr(note, 1, 10) AS d, COUNT(*) AS n FROM econ_ledger WHERE kind = 'quadfun_claw' GROUP BY holder, d").all();
    for (const r of perDay) assert.ok(Number(r.n) <= CLAW_DAILY_CAP, `claw ${r.holder} ${r.d}: ${r.n}`);
    const buffDup = db.prepare('SELECT COUNT(*) AS n FROM (SELECT holder, buff_id FROM quadfun_buffs GROUP BY holder, buff_id HAVING COUNT(*) > 1)').get().n;
    assert.equal(buffDup, 0, 'a buff is one row');

    const lines = [
      `QUAD_FUN supply gate (${SEEDS} seeds; ${ROWS.map((r) => r.key).join(', ')}):`,
      `  claw plays=${totals.claw} (refused at cap ${totals.clawRefused}), food buys=${totals.food}, tips=${totals.tips} WB (refused at cap ${totals.tipRefused}), churro XP deeds=${totals.qfXpDeeds}`,
      `  prizes: ${Object.entries(totals.prizes).sort().map(([k, n]) => `${k.split('.').pop()}=${n}`).join(' ')}`,
    ];
    for (const l of lines) t.diagnostic(l);
    if (process.env.ECON_SUPPLY_TABLE) console.log(lines.join('\n'));
    assert.ok(totals.claw > 0 && totals.tips > 0 && totals.food > 0 && totals.qfXpDeeds > 0);
    const deedKinds = db.prepare("SELECT substr(deed_key, 1, 7) AS k, COUNT(*) AS n FROM deeds WHERE deed_key GLOB 'qf:*' GROUP BY k ORDER BY k").all();
    assert.deepEqual(deedKinds.map((r) => r.k), ['qf:xp:s', 'qf:xp:t'], 'the churro pays on lessons and on paid tasks');
    assert.deepEqual(base.es.checkInvariants(), [], 'baseline econ invariants clean');
    assert.deepEqual(on.es.checkInvariants(), [], 'econ invariants clean');
    assert.deepEqual(on.qs.checkQuadFunInvariants(), [], 'quadfun invariants clean');
  } finally {
    await on.stop();
    await base.stop();
  }
});

test('quadfun supply gate: merges and forgets made while QUAD_FUN was off are cleaned up by the next start', async () => {
  const ctx = await boot({ quadfun: true });
  try {
    const { ys, es } = ctx;
    const day = renoDayKey(ctx.clock);
    const seedPlayer = (h) => {
      assert.equal(adjust(ys, es, h, { silver: 5000 }, 'seed', ctx.clock).ok, true);
      for (let i = 0; i < 7; i++) assert.equal(act(ctx, h, (o) => ctx.qs.clawPlayInTx(h, o)).ok, true);
      assert.equal(act(ctx, h, (o) => ctx.qs.foodBuyInTx(h, 'churro', o)).ok, true);
      assert.equal(act(ctx, h, (o) => ctx.qs.tipInTx(h, 500, o)).ok, true);
      assert.equal(act(ctx, h, (o) => ctx.qs.tipInTx(h, 500, o)).ok, true);
      assert.equal(act(ctx, h, (o) => ctx.qs.tipInTx(h, 300, o)).ok, true);
    };
    const acct = Number(ys.account('qf-off-acct').id);
    const guest = Number(ys.createGuest('qf-off-guest-token-1').id);
    const gone = Number(ys.account('qf-off-gone').id);
    const prunedGuest = Number(ys.createGuest('qf-off-guest-token-2').id);
    for (const h of [acct, guest, gone, prunedGuest]) seedPlayer(h);
    // a live merge with QUAD_FUN on moves the rows at once (through the economy's hook)
    const liveGuest = Number(ys.createGuest('qf-off-guest-token-3').id);
    seedPlayer(liveGuest);
    const liveAcct = Number(ys.account('qf-live-acct').id);
    assert.equal(ys.mergeGuestToAccount(liveGuest, liveAcct, ctx.clock).merged, true);
    assert.equal(ctx.qs.clawTriesOn(liveAcct, day), 7);
    assert.equal(ys.db.prepare('SELECT COUNT(*) AS n FROM quadfun_claw_daily WHERE holder = ?').get(liveGuest).n, 0);

    // QUAD_FUN off: the module detaches, the economy has no quadfun hooks
    ctx.detach();
    assert.equal(es.quadfunHooksSet, false);
    assert.equal(ys.mergeGuestToAccount(guest, acct, ctx.clock).merged, true);
    assert.equal(ys.forgetAccount('qf-off-gone'), true);
    ys.db.prepare('UPDATE holders SET last_seen = 0 WHERE id = ?').run(prunedGuest);
    assert.ok(ys.pruneGuests(1) >= 1);
    // the leftovers are visible to the checker while off
    const qsOff = ctx.ys.db.prepare('SELECT COUNT(*) AS n FROM quadfun_claw_daily WHERE holder IN (?, ?, ?)').get(guest, gone, prunedGuest).n;
    assert.equal(qsOff, 3, 'rows left behind while off');

    // QUAD_FUN on again: the start-up sweep replays the merge and drops the forgotten holders
    const qf = ctx.reattach();
    assert.equal(qf.isOpen(), true);
    for (const h of [guest, gone, prunedGuest]) {
      for (const t of ['quadfun_claw_daily', 'quadfun_claw_collection', 'quadfun_buffs', 'quadfun_tips_daily']) {
        assert.equal(ys.db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE holder = ?`).get(h).n, 0, `${t} ${h}`);
      }
    }
    assert.equal(ctx.qs.clawTriesOn(acct, day), CLAW_DAILY_CAP, '7 + 7, clamped to the cap');
    assert.equal(ctx.qs.tippedOn(acct, day), BUSKER_TIP_DAILY_CAP, '1300 + 1300, clamped to the cap');
    assert.equal(ctx.qs.buffsOf(acct, ctx.clock).length, 1, 'one churro buff, never stacked');
    // the merged account is at its caps: the next play and tip are refused, nothing charged
    const wb = es.stateOf(acct).silver;
    assert.equal(act(ctx, acct, (o) => ctx.qs.clawPlayInTx(acct, o)).code, 'claw_cap');
    assert.equal(act(ctx, acct, (o) => ctx.qs.tipInTx(acct, 1, o)).code, 'tip_cap');
    assert.equal(es.stateOf(acct).silver, wb);
    assert.deepEqual(es.checkInvariants(), [], 'econ invariants clean');
    assert.deepEqual(ctx.qs.checkQuadFunInvariants(), [], 'quadfun invariants clean');
  } finally {
    await ctx.stop();
  }
});
