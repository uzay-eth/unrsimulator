// Long-run simulation of the ECON v3 rules (spec D3, D4, D10): players graduate the whole catalogue (144 sessions with
// 36 courses) in one Reno day, with the book gate on. YEAR's attach and ECON's attach are real, with CLASS PR 2's
// NO_DAILY_CAP=1 (the release setting): each session is YEAR's own recordCourseSession (ECON's useInTx inside YEAR's
// transaction, the course_sessions row, YEAR's course-completion check), with the no-cap cooldown between sessions. Study tasks go through the ECON store (arrival, the 3 s
// dwell, the 20 s gap). The player is never stuck: whenever no class can be attended, a book can be read or a chest
// opened. Totals are compared with the D10 table and the invariants (and `econ report`) must stay clean.
// Set ECON_SIM_DATA_DIR to keep the database (DATA_DIR/year.sqlite) for `node server/admin/cli.js econ report`.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { COURSES, DEPARTMENTS, NO_DAILY_CAP_COOLDOWN_MS, courseById, renoDayKey } from '../../shared/academics.js';
import { COUNTER, COURSE_REWARD, TASK_DWELL_MS, TASK_MIN_GAP_MS, itemById, slotCount } from '../../shared/econ.js';
import { loadYearCampus } from '../year/campus.js';
import { attachYear } from '../year/index.js';
import { attachEcon } from './index.js';
import { report } from './admin.js';

const SESSION_MS = 6 * 60_000; // ~10 sessions an hour (a 3 min mini-game plus walking), D10
const TASK_WALK_MS = 60_000;
// 05:30 in Reno (PST, UTC-8) for 36 courses (144 sessions); 00:30 Reno time for 56 courses (224 sessions) so both end before Reno midnight.
const T0 = COURSES.length > 36 ? Date.UTC(2026, 11, 7, 8, 30, 0) : Date.UTC(2026, 11, 7, 13, 30, 0);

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
  let hooks = null;
  const orig = year.econHooks;
  year.econHooks = (gate, o) => { if (gate?.store) hooks = gate.store; return orig(gate, o); };
  const r = mulberry32(20261206);
  const econ = attachEcon(srv.hub, { ECON_ENABLED: '1', ECON_BOOK_GATE: '1' }, {
    now: () => clock, rng: (n) => Math.floor(r() * n),
  });
  assert.ok(hooks?.useInTx, 'ECON registered its YEAR hooks');
  assert.equal(year.store.noDailyCap, true, 'real YEAR with no daily class cap');
  return {
    srv, year, econ, ys: year.store, es: econ.store, hooks,
    get clock() { return clock; },
    advance(ms) { clock += ms; },
    async stop() { econ.close(); year.close(); await srv.stop(); },
  };
}

/** One player: classes only (tasksEvery = 0) or a task after every `tasksEvery` sessions. */
function play(ctx, pid, { tasksEvery, maxTasks }) {
  const { ys, es } = ctx;
  const h = Number(ys.account(pid).id);
  for (const c of COURSES) ys.grantDeed(h, 'q:' + c.questId, 0, 0, ctx.clock); // campus quests done
  ys.grantDeed(h, 'q:sim-level', 5000, 0, ctx.clock);
  assert.equal(ys.declareDepartment(h, 'geology', 5, ctx.clock).ok, true);
  const tally = {
    sessions: 0, tasks: 0, paidTasks: 0, chestsOpened: 0, boxesOpened: 0, booksDropped: 0, booksOwnUseful: 0,
    booksRead: 0, booksSold: 0, clothingDestroyed: 0, pityOpens: 0, stuck: 0, refused: 0,
  };
  const st = () => es.stateOf(h);
  const done = () => new Set(ys.stateOf(h).coursesCompleted);
  const sessionsLeft = (c) => {
    if (done().has(c.id)) return 0;
    return Math.max(0, c.sessionsRequired - Number(ys.stateOf(h).courseSessions?.[c.id]?.count || 0));
  };
  const enrolledCourses = () => st().enrol.map((e) => courseById(e.courseId)).filter(Boolean);

  function enrolNext() {
    const fin = done();
    for (const d of DEPARTMENTS) {
      if (st().enrol.length >= 4) break;
      if (enrolledCourses().some((c) => c.deptId === d.id)) continue;
      const next = COURSES.find((c) => c.deptId === d.id && !fin.has(c.id) && (!c.prereq || fin.has(c.prereq)));
      if (!next) continue;
      const r = es.enrol(h, next.id);
      assert.equal(r.ok, true, `${pid} enrol ${next.id}: ${r.code}`);
    }
    es.fillTasks(h, ctx.clock);
  }

  function session(course) {
    const r = ys.recordCourseSession(h, course.id, NO_DAILY_CAP_COOLDOWN_MS, ctx.clock);
    if (!r.ok) {
      tally.refused++;
      throw new Error(`${pid} session ${course.id}: ${r.code}`);
    }
    tally.sessions++;
    ctx.advance(SESSION_MS);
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
    tally.tasks++;
    if (r.silver > 0) tally.paidTasks++;
  }

  /** Books of `deptId` the player can still use: future sessions of the department minus passes held. */
  const futureNeed = (deptId) => COURSES.filter((c) => c.deptId === deptId).reduce((s, c) => s + sessionsLeft(c), 0)
    - Number(st().passes[deptId] || 0);

  function housekeeping() {
    let s = st();
    // Clothing (chest bonus pieces, course boxes) is not this test's subject: open boxes, destroy the pieces.
    for (const it of s.items.filter((i) => i.place === 'bag' && itemById(i.kind)?.category === 'box')) {
      assert.equal(es.openContainer(h, it.id, {}).ok, true);
      tally.boxesOpened++;
    }
    s = st();
    for (const it of s.items.filter((i) => i.place === 'bag' && itemById(i.kind)?.category === 'wear')) {
      assert.equal(es.destroy(h, it.id, it.qty).ok, true);
      tally.clothingDestroyed += it.qty;
    }
    // Pending into the bag while it has room.
    for (const it of st().items.filter((i) => i.place === 'pending')) {
      const r = es.claimPending(h, it.id);
      if (!r.ok) break;
    }
    // The counter takes surplus books (more than the player will ever read), up to its daily cap.
    const dayKey = renoDayKey(ctx.clock);
    for (const d of DEPARTMENTS) {
      const kind = `book.${d.id}`;
      const have = st().items.filter((i) => i.kind === kind && i.place === 'bag' && !i.bound).reduce((n, i) => n + i.qty, 0);
      const extra = Math.min(have - Math.max(0, futureNeed(d.id)), COUNTER.dailyBooks);
      if (extra <= 0) continue;
      const r = es.counterSell(h, kind, extra, dayKey);
      if (r.ok) tally.booksSold += extra;
      else if (r.code === 'daily_cap') break;
    }
  }

  /** Open one bag chest; counts its books (own-useful: a department with an enrolled course at that moment). */
  function openChest() {
    const chest = st().items.find((i) => i.place === 'bag' && i.kind === 'chest.book');
    if (!chest) return false;
    const ni = ctx.econ._internals.needInputs(h);
    if (ni.pity) tally.pityOpens++;
    const r = es.openContainer(h, chest.id, ni);
    assert.equal(r.ok, true, `${pid} open: ${r.code}`);
    tally.chestsOpened++;
    const useful = new Set(enrolledCourses().map((c) => c.deptId));
    for (const o of r.opened || []) {
      const it = itemById(o.kind);
      if (it?.category !== 'book') continue;
      tally.booksDropped += o.qty;
      if (useful.has(it.deptId)) tally.booksOwnUseful += o.qty;
    }
    return true;
  }

  let guard = 0;
  while (done().size < COURSES.length) {
    assert.ok(++guard < 5000, `${pid}: no end`);
    enrolNext();
    housekeeping();
    const s = st();
    const enrolled = enrolledCourses();
    // 1. Attend a class with a pass.
    const attend = enrolled.find((c) => sessionsLeft(c) > 0 && Number(s.passes[c.deptId] || 0) >= 1);
    if (attend) {
      session(attend);
      if (tasksEvery && tally.tasks < maxTasks && tally.sessions % tasksEvery === 0) task();
      continue;
    }
    // 2. Read a book for an enrolled course still short of passes.
    const book = s.items.find((i) => i.place === 'bag' && itemById(i.kind)?.category === 'book' && enrolled.some((c) =>
      c.deptId === itemById(i.kind).deptId && Number(s.passes[c.deptId] || 0) < sessionsLeft(c)));
    if (book) {
      const c = enrolled.find((x) => x.deptId === itemById(book.kind).deptId);
      const r = es.readBook(h, book.id, { enrolled: true, grandfathered: false, sessionsLeft: sessionsLeft(c) });
      assert.equal(r.ok, true, `${pid} read: ${r.code} ${r.reason || ''}`);
      tally.booksRead++;
      continue;
    }
    // 3. Open a chest (pity from the server's needInputs, as econ_use does).
    if (openChest()) continue;
    // 4. Nothing to do: stuck. (Only a chest in Pending behind a full bag could get here; claim and retry once.)
    tally.stuck++;
    assert.fail(`${pid} stuck after ${tally.sessions} sessions: ${JSON.stringify({ passes: s.passes, items: s.items.length })}`);
  }
  // Graduated: the chests still held are opened too, so the totals are every book the day dropped (D10 table).
  tally.chestsLeftAtGraduation = st().items.filter((i) => i.kind === 'chest.book').reduce((n, i) => n + i.qty, 0);
  for (let i = 0; i < 1000; i++) {
    housekeeping();
    if (!openChest()) break;
  }
  assert.equal(st().items.filter((i) => i.kind === 'chest.book').length, 0, `${pid}: every chest opened`);
  return { h, tally };
}

function ledgerTotals(ys, h) {
  const rows = ys.db.prepare(`SELECT kind, COALESCE(SUM(silver_delta), 0) AS silver,
      COALESCE(SUM(CASE WHEN item_kind = 'chest.book' AND qty_delta > 0 THEN qty_delta ELSE 0 END), 0) AS chests
    FROM econ_ledger WHERE holder = ? GROUP BY kind`).all(h);
  const out = {};
  for (const r of rows) out[r.kind] = { silver: Number(r.silver), chests: Number(r.chests) };
  return out;
}

test('D10 simulation: a classes-only and an active player each graduate 36 courses in one Reno day, never stuck, invariants clean', async (t) => {
  const ctx = await boot(process.env.ECON_SIM_DATA_DIR || null);
  try {
    const startDay = renoDayKey(ctx.clock);
    const solo = play(ctx, 'sim-classes-only', { tasksEvery: 0, maxTasks: 0 });
    const soloEnd = ctx.clock;
    ctx.advance(T0 - ctx.clock); // the second player plays the same day
    const active = play(ctx, 'sim-active', { tasksEvery: 4, maxTasks: 30 });
    assert.equal(renoDayKey(soloEnd), startDay, 'the classes-only run fits in one Reno day');
    assert.equal(renoDayKey(ctx.clock), startDay, 'the active run fits in one Reno day');

    const N = COURSES.length;
    const sessionsTotal = COURSES.reduce((s, c) => s + c.sessionsRequired, 0);
    for (const [name, p] of [['classes-only', solo], ['active', active]]) {
      const L = ledgerTotals(ctx.ys, p.h);
      const summary = {
        name,
        sessions: p.tally.sessions,
        tasks: p.tally.tasks,
        chests: { session: L.session_chest?.chests || 0, task: L.task_reward?.chests || 0, starter: L.starter?.chests || 0 },
        books: {
          dropped: p.tally.booksDropped, ownUseful: p.tally.booksOwnUseful, read: p.tally.booksRead,
          sold: p.tally.booksSold, perChest: +(p.tally.booksDropped / p.tally.chestsOpened).toFixed(3),
        },
        pityOpens: p.tally.pityOpens,
        chestsHeldAtGraduation: p.tally.chestsLeftAtGraduation,
        wolfBucks: {
          taskBonus: L.task_reward?.silver || 0, counter: L.counter_sell?.silver || 0,
          courseRewards: L.course_reward?.silver || 0, starter: L.starter?.silver || 0,
        },
        hours: +((name === 'active' ? ctx.clock : soloEnd) - T0) / 3600000,
      };
      t.diagnostic(JSON.stringify(summary));
      // D10 checks.
      assert.equal(p.tally.sessions, sessionsTotal, 'graduating needs every session of the catalogue');
      assert.equal(p.tally.stuck, 0);
      assert.equal(p.tally.refused, 0);
      assert.equal(summary.chests.session, sessionsTotal, 'one session chest per counted session');
      assert.equal(summary.chests.starter, 2);
      assert.equal(summary.wolfBucks.courseRewards, COURSE_REWARD.silver * N, 'lifetime course money from the catalogue');
      assert.equal(summary.wolfBucks.starter, 100);
      assert.ok(summary.wolfBucks.counter <= COUNTER.dailyBooks * COUNTER.bookPrice, 'counter: at most 6 books a day');
      assert.ok(summary.books.perChest > 1.45 && summary.books.perChest < 1.75, `about 1.6 books a chest: ${summary.books.perChest}`);
      assert.ok(summary.books.read === sessionsTotal, 'one book read per session');
      assert.ok(summary.books.dropped >= summary.books.read, 'books are never the bottleneck');
      const minHours = COURSES.length > 36 ? 18 : 12;
      const maxHours = COURSES.length > 36 ? 26 : 18;
      assert.ok(summary.hours >= minHours && summary.hours <= maxHours, `${minHours}-${maxHours} h of active play: ${summary.hours}`);
    }
    assert.equal(active.tally.tasks, 30);
    assert.equal(active.tally.paidTasks, 3, 'the task bonus: first 3 claims of the Reno day');
    const LA = ledgerTotals(ctx.ys, active.h);
    assert.equal(LA.task_reward.silver, 75);
    assert.equal(LA.task_reward.chests, 30, 'a chest on every claim');
    // D10 one-day graduate row: scales cleanly with catalogue size (~1.6 books/chest across sessions + 30 tasks + 2 starter).
    const books = active.tally.booksDropped;
    const expBooks = (sessionsTotal + 32) * 1.6;
    assert.ok(books > expBooks * 0.8 && books < expBooks * 1.2, `~${Math.round(expBooks)} books for the one-day graduate: ${books}`);
    // Own-useful here counts books of a department enrolled at the moment the chest was opened; this player opens
    // chests only when it has nothing to read (and the rest after graduating), so it is reported, not compared.

    const problems = ctx.es.checkInvariants();
    assert.deepEqual(problems, [], 'invariants after the run');
    const rep = report(ctx.ys, ctx.es, { now: ctx.clock, days: 2 });
    assert.equal(rep.lines[0], 'invariants: clean');
    for (const line of rep.lines) t.diagnostic(line);
  } finally {
    await ctx.stop();
  }
});
