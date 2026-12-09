// ECON server module (server/econ/index.js) over real sockets: the off switch, hello, enrolment rules, study tasks, chests and books,
// the book gate on year_class_start (timer and CLASS mini-game flows), grants, guest merge, forget, two tabs and
// request idempotency, the per-holder rate limit, visitors, the Joe counter and store, start-up passes and reconciles.
// Every test ends with checkInvariants() empty.
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { FLAG_GROUNDED, PROTOCOL_VERSION } from '../../shared/protocol.js';
import { NO_DAILY_CAP_COOLDOWN_MS, QUEST_REWARDS, courseById, renoDayKey, totalXpForLevel } from '../../shared/academics.js';
import { MARKET, MARKET_PLACE, OWNER_ANSWERS, PAGE_PRICES, TASK_DWELL_MS, TASK_MIN_GAP_MS, TASK_REWARD, UNR_WELCOME_SILVER, itemById, nextTasks, renoWeekKey, storeRack } from '../../shared/econ.js';
import { run as runCli } from '../admin/cli.js';
import { loadYearCampus } from '../year/campus.js';
import { attachYear } from '../year/index.js';
import { DEFAULT_WEAR_COLOR, attachEcon } from './index.js';
import { econSchemaStatus, openEconStore } from './store.js';
import { BOOKS_PER_COURSE as BOOKS_TO_PASS } from '../../shared/academics.js';
import { giveBooks, readLastBook } from './testdata/books.mjs';
import { bootYearEcon } from './boot.js';
import { openYearStore } from '../year/store.js';
import { openStore } from '../chat/store.js';
import { adjust, report, setMarketMode } from './admin.js';
import { DatabaseSync } from 'node:sqlite';
import { TERMS_VERSION } from '../../shared/chat-terms.js';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const yearCampus = loadYearCampus();
const DAY = 86_400_000;
const T0 = 1_700_000_000_000;
const LOOK = {
  skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x1e5288, bottom: 0x465a73,
  shoes: 0x242830, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let reqSeq = 0;
const newReq = () => `rq${String(++reqSeq).padStart(8, '0')}`;

async function until(fn, timeoutMs = 8000, msg = 'condition') {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(10);
  }
  throw new Error(`timeout waiting for ${msg}`);
}

function connectClient(url, look = LOOK, { auth = null, tabId = null, resume = null } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const inbox = [];
    const client = {
      ws,
      inbox,
      id: null,
      seq: 1,
      yearState: null,
      yearToken: null,
      econ: null,
      closeCode: null,
      resume: null,
      send(obj) { ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj)); },
      find(pred) { return inbox.find(pred); },
      all(pred) { return inbox.filter(pred); },
      clear() { inbox.length = 0; },
      result(req) { return until(() => inbox.find((m) => m.t === 'econ_result' && m.req === req), 8000, `econ_result ${req}`); },
      close() { return new Promise((r) => { if (ws.readyState === 3) return r(); ws.once('close', r); ws.close(); }); },
    };
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, look, level: 1, ...(auth ? { auth } : {}), ...(tabId ? { tabId } : {}), ...(resume ? { resume } : {}) })));
    ws.on('close', (code) => { client.closeCode = code; });
    ws.on('message', (data, isBin) => {
      if (isBin) return;
      const m = JSON.parse(data.toString('utf8'));
      inbox.push(m);
      if (m.t === 'welcome') { client.id = m.id; client.resume = m.resume ?? null; resolve(client); }
      if (m.t === 'year_state') { client.yearState = m; if (typeof m.token === 'string') client.yearToken = m.token; }
      if (m.t === 'econ_state') client.econ = m;
    });
    ws.on('error', reject);
  });
}

async function startServer({ env = {}, yearOpts = {}, rng, attach = true, chatStore } = {}) {
  let clock = T0;
  const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', QUIET: '1' });
  const srv = await createPresenceServer(cfg, {
    chatModule: false, huntModule: false, ambientModule: false, simModule: false, now: () => clock,
  });
  // NO_DAILY_CAP from the environment reaches YEAR (CLASS PR 2, on in the release), so the file runs with the daily cap on
  // and off; a test's own env wins.
  const fromEnv = process.env.NO_DAILY_CAP != null ? { NO_DAILY_CAP: process.env.NO_DAILY_CAP } : {};
  const year = attachYear(srv.hub, { YEAR_ENABLED: '1', ...fromEnv, ...env }, {
    force: true, dbFile: ':memory:', campus: yearCampus, now: () => clock, classDurationMs: 0, classCooldownMs: 0, ...yearOpts,
  });
  const ctx = {
    srv,
    hub: srv.hub,
    year,
    econ: null,
    chatStore,
    clients: [],
    get clock() { return clock; },
    advance(ms) { clock += ms; },
    attach(extraEnv = {}) {
      ctx.econ = attachEcon(srv.hub, { ECON_ENABLED: '1', ...env, ...extraEnv }, { now: () => clock, rng, chatStore: ctx.chatStore });
      return ctx.econ;
    },
    async client(look) { const c = await connectClient(srv.url, look); ctx.clients.push(c); return c; },
    async stop() {
      for (const c of ctx.clients) await c.close();
      srv.hub.econHeld?.stop?.();
      ctx.econ?.close();
      year?.close();
      await srv.stop();
    },
  };
  if (attach) ctx.attach();
  sendCtx = ctx;
  return ctx;
}

/** year_hello (optionally with a guest token) then econ_hello; returns the holder id. */
async function hello(ctx, c, token) {
  c.send(token ? { t: 'year_hello', token } : { t: 'year_hello' });
  await until(() => c.yearState, 8000, 'year_state');
  const conn = ctx.hub.conns.get(c.id);
  const holderId = await until(() => ctx.year.holderIdOf(conn), 8000, 'holder');
  if (ctx.econ) {
    const before = c.econ;
    c.send({ t: 'econ_hello' });
    await until(() => c.econ && c.econ !== before, 8000, 'econ_state after hello');
  }
  return holderId;
}

function declare(ctx, holderId, deptId = 'cse') {
  ctx.year.store.grantDeed(holderId, 'q:test-level', 5000, 0, ctx.clock);
  assert.ok(ctx.year.store.stateOf(holderId).totalXp >= totalXpForLevel(5));
  const r = ctx.year.store.declareDepartment(holderId, deptId, 5, ctx.clock);
  assert.equal(r.ok, true);
  return r;
}

/** ECON's tables exist on this YEAR database (books read can be given). */
const hasBooks = (db) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'econ_progress'").get();
/**
 * Before a course's last lesson: with ECON's book rule a course passes at 20 books read, so 19 are given here (a
 * ledger-backed progress row); the 20th is read after the lessons (passByRead), the completion inside that read.
 */
function booksBeforeLast(db, holderId, courseId) {
  if (hasBooks(db)) giveBooks(db, holderId, courseId, BOOKS_TO_PASS - 1);
}

/**
 * After a course's lessons: unless YEAR already completed it (ECON off or the dormant gate keep the sessions rule), the
 * 20th book is read through the store's read path and must pass the course. -> the read's result, or null
 */
function passByRead(ys, es, holderId, courseId, at) {
  if (ys.stateOf(holderId).coursesCompleted.includes(courseId)) return null;
  assert.ok(es, `ECON's store to read the 20th book of ${courseId}`);
  // A declared player reads only for an enrolled course: one who took the lessons without enrolling enrols now.
  if (ys.stateOf(holderId).department && !es.enrolled(holderId).some((e) => e.courseId === courseId)) {
    const e = es.enrol(holderId, courseId);
    assert.equal(e.ok, true, `enrol ${courseId}: ${e.code}`);
  }
  const r = readLastBook(es, holderId, courseId, at);
  assert.equal(r.ok, true, `20th book of ${courseId}: ${r.code}`);
  assert.ok(r.completed.some((c) => c.courseId === courseId), `${courseId} passed on its 20th book`);
  return r;
}

/** The dormant book gate: one class pass of `deptId` for an enrolled holder (a book granted and read). */
function passFor(ctx, holderId, deptId) {
  const es = ctx.econ.store;
  es.grant(holderId, 'book.' + deptId, 1, { ledgerKind: 'admin', system: true });
  const book = es.stateOf(holderId).items.find((i) => i.kind === 'book.' + deptId);
  assert.equal(es.readBook(holderId, book.id, { enrolled: true, sessionsLeft: 4 }).ok, true);
}

function completeCourse(ctx, holderId, courseId, fromDay = 1) {
  const c = courseById(courseId);
  ctx.year.store.grantDeed(holderId, 'q:' + c.questId, 0, 0, ctx.clock);
  for (let d = 0; d < c.sessionsRequired; d++) {
    if (d === c.sessionsRequired - 1) booksBeforeLast(ctx.year.store.db, holderId, courseId);
    const r = ctx.year.store.recordCourseSession(holderId, courseId, 0, T0 + (fromDay + d) * DAY);
    assert.equal(r.ok, true, `session ${d} of ${courseId}: ${r.code}`);
  }
  passByRead(ctx.year.store, ctx.econ?.store, holderId, courseId, T0 + (fromDay + c.sessionsRequired - 1) * DAY);
}

/**
 * Move the test clock by days. The hub's idle sweep runs on a real timer and compares lastMsgAt with this clock, so a
 * jump would close every tab as idle if a sweep ran before the next frame: refresh lastMsgAt in the same step.
 */
function jump(ctx, ms) {
  ctx.advance(ms);
  for (const c of ctx.hub.conns.values()) c.lastMsgAt = ctx.clock;
}

// The test clock is frozen between steps; each action moves it 250 ms so the per-holder bucket (6/s) refills.
let sendCtx = null;
async function send(c, msg) {
  sendCtx?.advance(250);
  const req = msg.req || newReq();
  c.send({ ...msg, req });
  return c.result(req);
}

/** The latest econ_state after an action (it follows the econ_result). */
async function stateAfter(c, rev) {
  return until(() => c.econ && c.econ.rev > rev && c.econ, 8000, `econ_state rev > ${rev}`);
}

// Teleport near (x, z), then walk 10 m on foot so the server-accepted position and >= 8 m since the teleport hold.
async function moveAndWalk(client, ctx, x, z) {
  ctx.advance(2500);
  client.send({ t: 'tp', to: [x - 10, z] });
  await sleep(25);
  client.send({ t: 's', p: [x - 10, 0, z, 0, 0, FLAG_GROUNDED], seq: ++client.seq });
  await sleep(25);
  ctx.hub.tickOnce();
  for (let i = 1; i <= 5; i++) {
    ctx.advance(400);
    client.send({ t: 's', p: [x - 10 + i * 2, 0, z, 0, 3.6, FLAG_GROUNDED], seq: ++client.seq });
    await sleep(15);
    ctx.hub.tickOnce();
  }
}

const dayOf = (ctx) => renoDayKey(ctx.clock);
const place = (name) => yearCampus.placeByName.get(String(name).toLowerCase());
const count = (ctx, sql, ...args) => Number(ctx.year.store.db.prepare(sql).get(...args).n);
const itemsOf = (st, kind) => st.items.filter((i) => i.kind === kind);
const qtyOf = (st, kind) => itemsOf(st, kind).reduce((s, i) => s + i.qty, 0);
function clean(ctx) {
  assert.deepEqual(ctx.econ.store.checkInvariants(), [], 'invariants');
}

test('off switch: attachEcon returns null, no econ_cfg, econ_* changes nothing, YEAR runs as before', async () => {
  const ctx = await startServer({ attach: false });
  try {
    assert.equal(attachEcon(ctx.hub, {}, {}), null, 'ECON_ENABLED unset');
    assert.equal(attachEcon(ctx.hub, { ECON_ENABLED: '0' }, {}), null);
    assert.equal(attachEcon({ year: null }, { ECON_ENABLED: '1' }, {}), null, 'no YEAR');
    assert.equal(ctx.hub.econ, undefined);
    const tables = count(ctx, "SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'econ_%'");
    assert.equal(tables, 0, 'no ECON tables created');
    const c = await ctx.client();
    const h = await hello(ctx, c);
    c.send({ t: 'econ_hello' });
    c.send({ t: 'econ_enrol', req: newReq(), courseId: 'cse-1' });
    await sleep(80);
    assert.equal(c.find((m) => typeof m.t === 'string' && m.t.startsWith('econ_')), undefined);
    // YEAR: a session works with no ECON hooks.
    const cse = yearCampus.departments.get('cse');
    await moveAndWalk(c, ctx, cse.x, cse.z);
    c.send({ t: 'year_class_start', deptId: 'cse' });
    await until(() => c.find((m) => m.t === 'year_class' && m.state === 'completed'), 8000, 'class completed');
    assert.equal(ctx.year.store.stateOf(h).courseSessions['cse-1'].count, 1);
  } finally {
    await ctx.stop();
  }
});

test('on: econ_cfg at join, econ_hello -> econ_state with the frozen fields', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const cfg = await until(() => c.find((m) => m.t === 'econ_cfg'), 8000, 'econ_cfg');
    assert.deepEqual(cfg, { t: 'econ_cfg', on: true, book: false, market: false });
    const conn = ctx.hub.conns.get(c.id);
    conn.meta = conn.meta || {};
    conn.meta.s2 = { ipHash: 'hash-of-an-address' }; // what chat keeps per connection (never the raw address)
    const h = await hello(ctx, c);
    assert.deepEqual(ctx.year.store.db.prepare('SELECT day_key, ip_hash FROM econ_ip WHERE holder = ?').all(h)
      .map((r) => ({ ...r })), [{ day_key: renoDayKey(T0), ip_hash: 'hash-of-an-address' }]);
    const st = c.econ;
    for (const k of ['rev', 'now', 'student', 'silver', 'pages', 'items', 'passes', 'enrol', 'tasks', 'caps', 'rack', 'atJoe']) {
      assert.ok(Object.hasOwn(st, k), `econ_state.${k}`);
    }
    assert.equal(st.student, true);
    assert.equal(st.atJoe, false);
    assert.equal(st.silver, 0);
    assert.equal(st.pages, 1);
    assert.equal(Object.hasOwn(st, 'daily'), false, 'v3: daily is gone (spec D9)');
    assert.equal(Object.hasOwn(st, 'lastSessionChest'), false, 'no session chest yet');
    assert.equal(st.now, ctx.clock);
    assert.deepEqual(st.tasks, [], 'no tasks without a major and enrolment');
    assert.deepEqual(st.caps, { bonusLeft: 3, counterLeft: 6, taskReadyAt: 0 });
    assert.equal(st.rack.length, 3);
    assert.equal(ctx.hub.econ, ctx.econ);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('enrol rules: needs_major, prereq_required, dept_enrolled, load_full, course_already_completed, next course; course reward once', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'cse-1' })).code, 'needs_major');
    declare(ctx, h, 'cse');
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'cse-2' })).code, 'prereq_required');
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'nope-1' })).code, 'bad_args');
    // A grandfathered row of another course of the department (written by the grandfather pass): the store refuses
    // with dept_enrolled, passed through unchanged with the course context.
    ctx.year.store.db.prepare('INSERT INTO econ_enrol (holder, course_id, at) VALUES (?, ?, ?)').run(h, 'cse-2', ctx.clock);
    ctx.year.store.db.prepare('INSERT INTO econ_grandfather (holder, course_id) VALUES (?, ?)').run(h, 'cse-2');
    const de = await send(c, { t: 'econ_enrol', courseId: 'cse-1' });
    assert.equal(de.code, 'dept_enrolled');
    assert.equal(de.courseId, 'cse-1');
    assert.equal(de.deptId, 'cse');
    ctx.year.store.db.prepare('DELETE FROM econ_enrol WHERE holder = ? AND course_id = ?').run(h, 'cse-2');
    for (const id of ['cse-1', 'math-1', 'english-1', 'geology-1']) {
      const r = await send(c, { t: 'econ_enrol', courseId: id });
      assert.equal(r.ok, true, `${id}: ${r.code}`);
    }
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'nres-1' })).code, 'load_full');
    const again = await send(c, { t: 'econ_enrol', courseId: 'cse-1' });
    assert.equal(again.ok, true, 'enrolling an enrolled course is a no-op');
    await until(() => c.econ.enrol.length === 4, 8000, 'four enrolled');
    assert.deepEqual(c.econ.enrol.find((e) => e.courseId === 'cse-1'), { courseId: 'cse-1', grandfathered: false, sessionsLeft: 4 });

    // Finishing cse-1 pays the course reward once and drops the enrolment; cse-2 is then the next course.
    const silver0 = ctx.econ.store.stateOf(h).silver;
    completeCourse(ctx, h, 'cse-1');
    const es = ctx.econ.store.stateOf(h);
    assert.equal(es.silver, silver0 + 100);
    assert.equal(qtyOf(es, 'box.wear'), 1);
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'course_reward'", h), 1);
    assert.equal(ctx.econ.store.courseReward(h, 'cse-1').granted, false, 'a second reward is refused');
    assert.ok(!es.enrol.some((e) => e.courseId === 'cse-1'));
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'cse-1' })).code, 'course_already_completed');
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'cse-3' })).code, 'prereq_required');
    const e2 = await send(c, { t: 'econ_enrol', courseId: 'cse-2' });
    assert.equal(e2.ok, true, JSON.stringify(e2));
    await until(() => c.econ.enrol.some((e) => e.courseId === 'cse-2'), 8000, 'cse-2 in state');
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

/** Walk to the open task `taskId`, let the 1 Hz tick mark the arrival, wait out the dwell. */
async function standAtTask(ctx, c, h, taskId) {
  const task = ctx.econ.store.openTasks(h).find((d) => d.seq === taskId);
  assert.ok(task, `open task ${taskId}`);
  const pl = place(task.place);
  assert.ok(pl, `place ${task.place}`);
  await moveAndWalk(c, ctx, pl.x, pl.z);
  ctx.advance(1100);
  ctx.hub.tickOnce();
  assert.ok(ctx.econ.store.openTasks(h).find((d) => d.seq === taskId).arrivedAt != null, 'arrived');
  ctx.advance(3100);
  ctx.hub.tickOnce();
  return pl;
}

test('study tasks roll (D1, D2, D9): three open, claim by taskId, refill at once, chest every claim, bonus and XP once', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    declare(ctx, h, 'nres');
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'nres-1' })).ok, true);
    const st1 = await until(() => c.econ.tasks.length === 3 && c.econ, 8000, 'three tasks after enrol');
    assert.deepEqual(st1.tasks.map((d) => d.taskId), [1, 2, 3]);
    assert.deepEqual(Object.keys(st1.tasks[0]).sort(), ['deptId', 'place', 'taskId', 'text']);
    assert.equal(new Set(st1.tasks.map((d) => d.place)).size, 3, 'three different places');
    assert.deepEqual(st1.caps, { bonusLeft: 3, counterLeft: 6, taskReadyAt: 0 });
    const written = JSON.stringify(st1.tasks);
    c.send({ t: 'econ_hello' });
    await sleep(60);
    assert.equal(JSON.stringify(c.econ.tasks), written, 'a later hello keeps the tasks');
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_tasks WHERE holder = ?', h), 3);

    const task = st1.tasks[0];
    assert.equal(task.deptId, 'nres');
    assert.ok(task.text.length > 0);
    const far = await send(c, { t: 'econ_task', taskId: task.taskId });
    assert.ok(['must_walk', 'not_at_place'].includes(far.code), far.code);
    for (const bad of [{ slot: 0 }, { taskId: 0 }, { taskId: '1' }, { taskId: 1.5 }]) {
      assert.equal((await send(c, { t: 'econ_task', ...bad })).code, 'bad_args', JSON.stringify(bad));
    }
    assert.equal((await send(c, { t: 'econ_task', taskId: 99 })).code, 'no_task');

    const pl = place(task.place);
    await moveAndWalk(c, ctx, pl.x, pl.z);
    const req = newReq();
    ctx.advance(1100);
    ctx.hub.tickOnce(); // the 1 Hz ECON tick sees the holder at the place: arrival is marked now
    assert.ok(ctx.econ.store.openTasks(h)[0].arrivedAt != null, 'arrived');
    const soon = await send(c, { t: 'econ_task', taskId: task.taskId, req });
    assert.equal(soon.code, 'too_soon_at_place');
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_requests WHERE holder = ? AND req_id = ?', h, req), 0, 'a refused req is not stored');

    const xp0 = ctx.year.store.stateOf(h).totalXp;
    const chests0 = qtyOf(ctx.econ.store.stateOf(h), 'chest.book');
    ctx.advance(3100);
    ctx.hub.tickOnce();
    c.clear();
    c.send({ t: 'econ_task', taskId: task.taskId, req }); // the refused req may be sent again
    const ok = await c.result(req);
    assert.deepEqual(ok, { t: 'econ_result', req, ok: true, taskId: task.taskId, chest: 1, silver: 25, xp: 20, pending: 0 });
    const claimedAt = ctx.clock;
    assert.equal(qtyOf(ctx.econ.store.stateOf(h), 'chest.book'), chests0 + 1, 'chest arrives');
    assert.equal(ctx.year.store.stateOf(h).totalXp, xp0 + TASK_REWARD.xp, 'XP once');
    const ys = await until(() => c.find((m) => m.t === 'year_state' && m.reason === 'econ_task'), 8000, 'year_state econ_task push');
    assert.equal(ys.totalXp, xp0 + TASK_REWARD.xp, 'the pushed year_state carries the task XP');
    const st2 = await until(() => c.econ.tasks.some((d) => d.taskId === 4) && c.econ, 8000, 'refilled with task 4');
    assert.deepEqual(st2.tasks.map((d) => d.taskId), [2, 3, 4], 'the claimed task is replaced at once');
    assert.equal(new Set(st2.tasks.map((d) => d.place)).size, 3, 'the new task avoids the open places');
    assert.deepEqual(st2.caps, { bonusLeft: 2, counterLeft: 6, taskReadyAt: claimedAt + TASK_MIN_GAP_MS });
    assert.equal(st2.now, ctx.clock, 'econ_state carries the server time for taskReadyAt');

    c.clear();
    c.send({ t: 'econ_task', taskId: task.taskId, req }); // replay: stored result, nothing again
    assert.deepEqual(await c.result(req), ok);
    assert.equal(ctx.year.store.stateOf(h).totalXp, xp0 + TASK_REWARD.xp, 'replay grants no XP');
    assert.equal(qtyOf(ctx.econ.store.stateOf(h), 'chest.book'), chests0 + 1);
    assert.equal((await send(c, { t: 'econ_task', taskId: task.taskId })).code, 'no_task', 'a claimed task is gone');

    // No expiry at Reno midnight: days later the same open tasks.
    jump(ctx, 3 * DAY);
    c.send({ t: 'econ_hello' });
    await sleep(60);
    await until(() => c.econ.caps.bonusLeft === 3, 8000, 'a new day resets the bonus');
    assert.deepEqual(c.econ.tasks.map((d) => d.taskId), [2, 3, 4], 'open tasks never expire');
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_tasks WHERE holder = ?', h), 3);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('study tasks: 20 s between claims (task_too_soon + retryMs), across tasks and tabs; a refused req can be sent again', async () => {
  const ctx = await startServer();
  try {
    const a = await ctx.client();
    const h = await hello(ctx, a);
    const b = await ctx.client();
    assert.equal(await hello(ctx, b, a.yearToken), h);
    declare(ctx, h, 'nres');
    assert.equal((await send(a, { t: 'econ_enrol', courseId: 'nres-1' })).ok, true);
    await until(() => a.econ.tasks.length === 3, 8000, 'three tasks');
    await standAtTask(ctx, a, h, 1);
    const r1 = await send(a, { t: 'econ_task', taskId: 1 });
    assert.equal(r1.ok, true, r1.code);
    const t1 = ctx.clock;

    // Tab B stands at task 2 and claims inside the gap: refused with the time left, not stored.
    await standAtTask(ctx, b, h, 2);
    const req = newReq();
    const early = await send(b, { t: 'econ_task', taskId: 2, req });
    assert.equal(early.code, 'task_too_soon');
    assert.equal(early.retryMs, t1 + TASK_MIN_GAP_MS - ctx.clock);
    assert.ok(early.retryMs > 0 && early.retryMs < TASK_MIN_GAP_MS, String(early.retryMs));
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_requests WHERE holder = ? AND req_id = ?', h, req), 0);
    // Tab A tries the same task with its own req: the same refusal (one gap per holder, not per tab).
    assert.equal((await send(a, { t: 'econ_task', taskId: 2 })).code, 'task_too_soon');
    await until(() => b.econ.caps.taskReadyAt === t1 + TASK_MIN_GAP_MS, 8000, 'tab B sees taskReadyAt');

    // After the gap the same req goes through, once; a replay from the other tab returns the stored result.
    ctx.advance(t1 + TASK_MIN_GAP_MS - ctx.clock);
    b.clear();
    b.send({ t: 'econ_task', taskId: 2, req });
    const r2 = await b.result(req);
    assert.equal(r2.ok, true, r2.code);
    a.clear();
    a.send({ t: 'econ_task', taskId: 2, req });
    assert.deepEqual({ ...(await a.result(req)), t: 'econ_result' }, r2);
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'task_reward'", h), 2);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('study tasks: the bonus (25 WB + 20 XP) on exactly 3 claims per Reno day, chests always, unique XP deeds, reset next day', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    declare(ctx, h, 'nres');
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'nres-1' })).ok, true);
    await until(() => c.econ.tasks.length === 3, 8000, 'three tasks');
    // Task XP only (walking to new places earns YEAR's own exploration XP too).
    const taskXp = () => count(ctx, "SELECT COALESCE(SUM(xp), 0) AS n FROM deeds WHERE holder = ? AND deed_key LIKE 'e:t:%'", h);
    const results = [];
    for (let i = 0; i < 5; i++) {
      const id = ctx.econ.store.openTasks(h)[0].seq;
      await standAtTask(ctx, c, h, id);
      const r = await send(c, { t: 'econ_task', taskId: id });
      assert.equal(r.ok, true, `claim ${i}: ${r.code}`);
      results.push([r.chest, r.silver, r.xp]);
      ctx.advance(TASK_MIN_GAP_MS);
    }
    assert.deepEqual(results, [[1, 25, 20], [1, 25, 20], [1, 25, 20], [1, 0, 0], [1, 0, 0]]);
    assert.equal(taskXp(), 3 * TASK_REWARD.xp);
    c.send({ t: 'econ_hello' });
    await until(() => c.econ.caps.bonusLeft === 0, 8000, 'no bonus left today');

    jump(ctx, DAY);
    c.send({ t: 'econ_hello' });
    await until(() => c.econ.caps.bonusLeft === 3, 8000, 'bonus back the next Reno day');
    const id = ctx.econ.store.openTasks(h)[0].seq;
    await standAtTask(ctx, c, h, id);
    const r = await send(c, { t: 'econ_task', taskId: id });
    assert.deepEqual([r.chest, r.silver, r.xp], [1, 25, 20]);
    assert.equal(taskXp(), 4 * TASK_REWARD.xp);
    const deeds = ctx.year.store.db.prepare("SELECT deed_key FROM deeds WHERE holder = ? AND deed_key LIKE 'e:t:%'").all(h)
      .map((d) => d.deed_key);
    assert.equal(deeds.length, 4, 'one deed per paid claim');
    assert.equal(new Set(deeds).size, 4);
    for (const d of deeds) assert.match(d, new RegExp(`^e:t:${h}:\\d+$`));
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'task_reward'", h), 6);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

/** Task XP deeds of a holder: { keys (sorted), xp (sum) }. */
function taskDeeds(ctx, h) {
  const rows = ctx.year.store.db.prepare("SELECT deed_key, xp FROM deeds WHERE holder = ? AND deed_key LIKE 'e:t:%' ORDER BY deed_key").all(h);
  return { keys: rows.map((r) => r.deed_key), xp: rows.reduce((n, r) => n + Number(r.xp), 0) };
}

/** A guest tab that declared nres, enrolled nres-1 and made one paid claim with `req`; returns { g, ok }. */
async function guestPaidClaim(ctx, c, req) {
  const g = await hello(ctx, c);
  declare(ctx, g, 'nres');
  assert.equal((await send(c, { t: 'econ_enrol', courseId: 'nres-1' })).ok, true);
  await until(() => c.econ.tasks.length === 3, 8000, 'three tasks');
  await standAtTask(ctx, c, g, 1);
  c.clear();
  c.send({ t: 'econ_task', taskId: 1, req });
  const ok = await c.result(req);
  assert.equal(ok.ok, true, ok.code);
  assert.equal(ok.xp, TASK_REWARD.xp);
  assert.equal(Object.hasOwn(ok, 'deedKey'), false, 'the stored deed key never reaches the client');
  assert.deepEqual(taskDeeds(ctx, g), { keys: [`e:t:${g}:1`], xp: 20 });
  return { g, ok };
}

/** Sign the tab in as `pid` (YEAR merges the guest into the account); returns the account holder id. */
async function signIn(ctx, c, pid, from) {
  const conn = ctx.hub.conns.get(c.id);
  conn.account = { pid, name: 'Owl' };
  ctx.hub.tickOnce();
  return until(() => { const id = ctx.year.holderIdOf(conn); return id !== from && id; }, 8000, 'account holder');
}

test('task bonus XP is bound to the claiming holder: a req replayed after a guest merge pays nothing; the account\'s own claim pays', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const req = newReq();
    const { g, ok } = await guestPaidClaim(ctx, c, req);
    ctx.advance(60_000); // well inside MERGE_REQUEST_WINDOW_MS
    const a = await signIn(ctx, c, 'pid_econ_replay1', g);
    assert.notEqual(a, g);
    // YEAR carried the guest's deed (and its XP); ECON carried the guest's stored request.
    assert.deepEqual(taskDeeds(ctx, a), { keys: [`e:t:${g}:1`], xp: 20 });
    const xpAfterMerge = ctx.year.store.stateOf(a).totalXp;

    // The client resends the same req on the account: the stored result comes back and grants the guest's key again,
    // which the account already holds, so no XP moves.
    c.clear();
    c.send({ t: 'econ_task', taskId: 1, req });
    assert.deepEqual(await c.result(req), ok);
    assert.equal(ctx.year.store.stateOf(a).totalXp, xpAfterMerge, 'a replay after the merge pays no XP');
    assert.deepEqual(taskDeeds(ctx, a), { keys: [`e:t:${g}:1`], xp: 20 });
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'task_reward'", a), 0, 'and no second chest');

    // The account's own first paid claim (its tasks were filled in the merge) gets its own deed and its 20 XP.
    await until(() => c.econ.tasks.length === 3, 8000, 'account tasks after the merge');
    const own = ctx.econ.store.openTasks(a)[0].seq;
    await standAtTask(ctx, c, a, own);
    const xp0 = ctx.year.store.stateOf(a).totalXp;
    const r = await send(c, { t: 'econ_task', taskId: own });
    assert.equal(r.ok, true, r.code);
    assert.equal(r.xp, 20);
    assert.equal(ctx.year.store.stateOf(a).totalXp - xp0 >= 20, true);
    assert.deepEqual(taskDeeds(ctx, a), { keys: [`e:t:${a}:${own}`, `e:t:${g}:1`].sort(), xp: 40 }, 'the xp the result promised was paid');
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('task bonus XP replay with a dropped (second) guest merge: the replay pays nothing, the account\'s own claim pays', async () => {
  const ctx = await startServer();
  try {
    // A first guest carries ECON into the account (the account's one carrying merge).
    const c1 = await ctx.client();
    const g1 = await hello(ctx, c1);
    declare(ctx, g1, 'nres');
    const a = await signIn(ctx, c1, 'pid_econ_replay2', g1);
    await c1.close();

    // A second guest tab makes a paid claim, then signs in to the same account: ECON drops its items (merge_drop) but
    // still copies its recent requests; YEAR still carries its deeds.
    const c2 = await ctx.client();
    const req = newReq();
    const { g: g2, ok } = await guestPaidClaim(ctx, c2, req);
    ctx.advance(60_000);
    assert.equal(await signIn(ctx, c2, 'pid_econ_replay2', g2), a);
    assert.ok(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'merge_drop'", g2) > 0, 'the second merge dropped');
    const deedsAfterMerge = taskDeeds(ctx, a);
    assert.deepEqual(deedsAfterMerge, { keys: [`e:t:${g2}:1`], xp: 20 });
    const xpAfterMerge = ctx.year.store.stateOf(a).totalXp;

    c2.clear();
    c2.send({ t: 'econ_task', taskId: 1, req });
    assert.deepEqual(await c2.result(req), ok);
    assert.equal(ctx.year.store.stateOf(a).totalXp, xpAfterMerge, 'no XP from the replay');
    assert.deepEqual(taskDeeds(ctx, a), deedsAfterMerge);

    // The account (enrolled itself) claims its own task 1: a different deed, 20 XP.
    assert.equal((await send(c2, { t: 'econ_enrol', courseId: 'nres-1' })).ok, true);
    await until(() => c2.econ.tasks.length === 3, 8000, 'account tasks');
    const own = ctx.econ.store.openTasks(a)[0].seq;
    await standAtTask(ctx, c2, a, own);
    const r = await send(c2, { t: 'econ_task', taskId: own });
    assert.equal(r.ok, true, r.code);
    assert.equal(r.xp, 20);
    assert.deepEqual(taskDeeds(ctx, a), { keys: [`e:t:${a}:${own}`, `e:t:${g2}:1`].sort(), xp: 40 });
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('task bonus XP replay after forget: the resent req runs again on the new holder, is refused, and pays nothing', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const req = newReq();
    const { g } = await guestPaidClaim(ctx, c, req);
    const a = await signIn(ctx, c, 'pid_econ_replay3', g);
    const conn = ctx.hub.conns.get(c.id);
    conn.account = null; // account deletion signs the tab out, then YEAR forgets the account
    ctx.hub.tickOnce();
    const fresh = await until(() => { const id = ctx.year.holderIdOf(conn); return id !== a && id; }, 8000, 'new guest');
    assert.equal(ctx.year.forget('pid_econ_replay3'), true);
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_requests WHERE holder = ?', a), 0);
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM deeds WHERE holder = ?', a), 0);

    const xp0 = ctx.year.store.stateOf(fresh).totalXp;
    c.clear();
    c.send({ t: 'econ_task', taskId: 1, req });
    const r = await c.result(req);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'needs_major', 'no stored result: it runs again on the new, undeclared holder');
    assert.equal(ctx.year.store.stateOf(fresh).totalXp, xp0);
    assert.deepEqual(taskDeeds(ctx, fresh), { keys: [], xp: 0 });
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('a guest\'s paid page II survives sign-in (6.1): the account gets 2 pages; the resent page_buy req charges nothing and adds nothing', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const g = await hello(ctx, c);
    ctx.econ.store.grant(g, 'chest.book', 1, { ledgerKind: 'admin', system: true, silver: PAGE_PRICES[1] });
    const req = newReq();
    c.clear();
    c.send({ t: 'econ_page_buy', req });
    const r1 = await c.result(req);
    assert.equal(r1.ok, true, r1.code);
    assert.equal(r1.pages, 2);
    await until(() => c.econ.pages === 2 && c.econ.silver === 0, 8000, 'guest at 2 pages');

    ctx.advance(60_000);
    const a = await signIn(ctx, c, 'pid_econ_page1', g);
    await until(() => c.econ.pages === 2, 8000, 'the account\'s econ_state shows page II');
    assert.equal(ctx.econ.store.stateOf(a).pages, 2);
    assert.equal(ctx.econ.store.stateOf(g).pages, 1, 'nothing stranded on the retired guest');
    const silver = ctx.econ.store.stateOf(a).silver;

    c.clear();
    c.send({ t: 'econ_page_buy', req });
    const r2 = await c.result(req);
    assert.deepEqual({ ...r2, t: undefined }, { ...r1, t: undefined }, 'the stored result');
    assert.equal(ctx.econ.store.stateOf(a).silver, silver, 'not charged again');
    assert.equal(ctx.econ.store.stateOf(a).pages, 2);
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind IN ('page_buy', 'page_refund')", a), 0);
    // A fresh buy on the account now answers page_max (page III is cut).
    assert.equal((await send(c, { t: 'econ_page_buy' })).code, 'page_max');
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('open a chest with pity (seeded rng), read a book into its course, no_course and bad_args refusals', async () => {
  const ctx = await startServer({ rng: (n) => n - 1 }); // always the last option: no pity luck, no clothing bonus
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    declare(ctx, h, 'cse'); // starter: 2 chests, 100 Silver
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'cse-1' })).ok, true);
    let st = await until(() => c.econ.enrol.length === 1 && c.econ, 8000, 'enrolled');
    const chest = itemsOf(st, 'chest.book')[0];
    assert.equal(chest.qty, 2);
    const r = await send(c, { t: 'econ_use', itemId: chest.id });
    assert.equal(r.ok, true, r.code);
    // rng max: 4 course books; the first is the pity book (cse-1, the only on-course course), the rest from the last
    // bucket (any course of the catalogue: its last course).
    assert.deepEqual(r.opened, [{ kind: 'book.cse-1', qty: 1 }, { kind: 'book.journalism-4', qty: 3 }]);
    st = await stateAfter(c, st.rev);
    assert.equal(qtyOf(st, 'chest.book'), 1);

    const cseBook = itemsOf(st, 'book.cse-1')[0];
    const read = await send(c, { t: 'econ_use', itemId: cseBook.id });
    assert.equal(read.ok, true, read.code);
    assert.equal(read.courseId, 'cse-1');
    assert.equal(read.books, 1);
    st = await stateAfter(c, st.rev);
    assert.deepEqual(st.progress, { 'cse-1': 1 });
    assert.deepEqual(st.passes, {});
    assert.equal(qtyOf(st, 'book.cse-1'), 0);

    const jBook = itemsOf(st, 'book.journalism-4')[0];
    assert.deepEqual(await send(c, { t: 'econ_use', itemId: jBook.id, req: 'noUseReq01' }), {
      t: 'econ_result', req: 'noUseReq01', ok: false, code: 'not_readable', reason: 'prereq', courseId: 'journalism-4', kind: 'book.journalism-4', deptId: 'journalism',
    });
    ctx.econ.store.grant(h, 'book.journalism', 1, { ledgerKind: 'admin', system: true });
    const jDept = itemsOf(ctx.econ.store.stateOf(h), 'book.journalism')[0];
    assert.deepEqual(await send(c, { t: 'econ_use', itemId: jDept.id, req: 'noUseReq02' }), {
      t: 'econ_result', req: 'noUseReq02', ok: false, code: 'no_course', kind: 'book.journalism', deptId: 'journalism',
    });
    assert.equal((await send(c, { t: 'econ_use', itemId: 999999 })).code, 'no_item');
    for (const itemId of ['x', 1.5, 0, -3, null, '12']) {
      assert.equal((await send(c, { t: 'econ_use', itemId })).code, 'bad_args', `itemId ${JSON.stringify(itemId)}`);
    }
    assert.equal((await send(c, { t: 'econ_use' })).code, 'bad_args', 'no itemId');
    // Each further book adds one to the course.
    ctx.econ.store.grant(h, 'book.cse', 3, { ledgerKind: 'admin', system: true });
    for (let i = 0; i < 3; i++) {
      const b = itemsOf(ctx.econ.store.stateOf(h), 'book.cse')[0];
      assert.equal((await send(c, { t: 'econ_use', itemId: b.id })).ok, true);
    }
    assert.equal(ctx.econ.store.booksRead(h, 'cse-1'), 4);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('pity without day rules (D4), book gate: attendable comes from YEAR\'s read-only start check; cooldown, a throw or no answer count as attendable', async () => {
  const ctx = await startServer({ rng: (n) => n - 1, env: { ECON_BOOK_GATE: '1' } }); // rng max: the pity book is the last pity department
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    declare(ctx, h, 'cse');
    for (const id of ['cse-1', 'math-1']) assert.equal((await send(c, { t: 'econ_enrol', courseId: id })).ok, true);
    const ys = ctx.year.store;
    const real = ys.canStartSession;
    const need = () => ctx.econ._internals.needInputs(h);
    try {
      // The real check is read-only: asking it writes nothing.
      const changes = () => Number(ys.db.prepare('SELECT total_changes() AS n').get().n);
      const before = changes();
      assert.deepEqual(need().pity, { cse: 4, math: 4 }, 'YEAR lets both start: both attendable');
      assert.equal(changes(), before, 'no write');

      // YEAR refuses cse now (any rule of its own, e.g. a daily cap while CLASS PR 2 is not in): pity goes to math.
      ys.canStartSession = (holderId, deptId, cd, at) => (deptId === 'cse'
        ? { ok: false, code: 'any_year_rule', deptId } : real(holderId, deptId, cd, at));
      assert.deepEqual(need().pity, { math: 4 });
      const chest = itemsOf(ctx.econ.store.stateOf(h), 'chest.book')[0];
      const r = await send(c, { t: 'econ_use', itemId: chest.id });
      assert.equal(r.ok, true, r.code);
      assert.ok(r.opened.some((o) => o.kind === 'book.math'), 'the pity book is for the attendable course: ' + JSON.stringify(r.opened));
      assert.ok(!r.opened.some((o) => o.kind === 'book.cse'), JSON.stringify(r.opened));

      // A temporary refusal still counts as attendable.
      ys.canStartSession = (holderId, deptId) => ({ ok: false, code: 'cooldown', deptId, retryMs: 5000 });
      assert.deepEqual(need().pity, null, 'math has a book now');
      ctx.econ.store.destroy(h, itemsOf(ctx.econ.store.stateOf(h), 'book.math')[0].id, 1);
      assert.deepEqual(need().pity, { cse: 4, math: 4 });
      // YEAR cannot answer: every open course counts.
      ys.canStartSession = () => { throw new Error('year down'); };
      assert.deepEqual(need().pity, { cse: 4, math: 4 });
      ys.canStartSession = undefined;
      assert.deepEqual(need().pity, { cse: 4, math: 4 });
      // YEAR refuses both: the fallback uses every open course.
      ys.canStartSession = (holderId, deptId) => ({ ok: false, code: 'any_year_rule', deptId });
      assert.deepEqual(need().pity, { cse: 4, math: 4 });
      // A session counted today leaves the course attendable when YEAR says so (no copy of day rules in ECON).
      ys.canStartSession = real;
      passFor(ctx, h, 'math'); // the gate: a declared holder's math-1 lesson uses a pass
      assert.equal(ctx.year.store.recordCourseSession(h, 'math-1', 0, ctx.clock).ok, true);
      const inputs = need();
      assert.deepEqual(inputs.need.math, 3);
    } finally {
      ys.canStartSession = real;
    }
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('book gate off: a declared, unenrolled holder attends a lesson with no pass', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    declare(ctx, h, 'cse');
    const cse = yearCampus.departments.get('cse');
    await moveAndWalk(c, ctx, cse.x, cse.z);
    c.send({ t: 'year_class_start', deptId: 'cse' });
    await until(() => c.find((m) => m.t === 'year_class' && m.state === 'completed'), 8000, 'class completed');
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'pass_use'", h), 0);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('book gate on: not_enrolled, needs_pass; with a pass the session records and the pass is gone; tier 1 free undeclared', async () => {
  const ctx = await startServer({ env: { ECON_BOOK_GATE: '1' } });
  try {
    const a = await ctx.client();
    const b = await ctx.client();
    const ha = await hello(ctx, a);
    const hb = await hello(ctx, b);
    assert.equal(a.find((m) => m.t === 'econ_cfg').book, true);
    declare(ctx, ha, 'cse');
    const cse = yearCampus.departments.get('cse');

    // Undeclared holder b: tier 1 needs neither enrolment nor a pass.
    await moveAndWalk(b, ctx, cse.x, cse.z);
    b.send({ t: 'year_class_start', deptId: 'cse' });
    await until(() => b.find((m) => m.t === 'year_class' && m.state === 'completed'), 8000, 'tier-1 class (undeclared)');
    assert.equal(ctx.year.store.stateOf(hb).courseSessions['cse-1'].count, 1);

    await moveAndWalk(a, ctx, cse.x, cse.z);
    a.clear();
    a.send({ t: 'year_class_start', deptId: 'cse' });
    const e1 = await until(() => a.find((m) => m.t === 'year_err'), 8000, 'not_enrolled');
    assert.deepEqual(e1, { t: 'year_err', code: 'not_enrolled', deptId: 'cse', courseId: 'cse-1' });
    assert.equal((await send(a, { t: 'econ_enrol', courseId: 'cse-1' })).ok, true);
    a.clear();
    a.send({ t: 'year_class_start', deptId: 'cse' });
    const e2 = await until(() => a.find((m) => m.t === 'year_err'), 8000, 'needs_pass');
    assert.equal(e2.code, 'needs_pass');

    ctx.econ.store.grant(ha, 'book.cse', 1, { ledgerKind: 'admin', system: true });
    const book = itemsOf(ctx.econ.store.stateOf(ha), 'book.cse')[0];
    assert.equal((await send(a, { t: 'econ_use', itemId: book.id })).ok, true);
    assert.deepEqual(ctx.econ.store.stateOf(ha).passes, { cse: 1 });
    a.clear();
    a.send({ t: 'year_class_start', deptId: 'cse' });
    await until(() => a.find((m) => m.t === 'year_class' && m.state === 'completed'), 8000, 'class with a pass');
    assert.deepEqual(ctx.econ.store.stateOf(ha).passes, {}, 'the pass is used');
    assert.equal(ctx.year.store.stateOf(ha).courseSessions['cse-1'].count, 1);
    await until(() => a.econ && !a.econ.passes.cse && a.econ.enrol[0]?.sessionsLeft === 3, 8000, 'state after the pass');
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('book gate on (CLASS mini-game): a cancelled lesson keeps the pass', async () => {
  const ctx = await startServer({ env: { ECON_BOOK_GATE: '1', CLASS_GAMES: '1' }, yearOpts: { challengeTimeoutMs: 5000 } });
  try {
    assert.equal(ctx.year.classGamesOn, true);
    const c = await ctx.client();
    const h = await hello(ctx, c);
    declare(ctx, h, 'cse');
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'cse-1' })).ok, true);
    ctx.econ.store.grant(h, 'book.cse', 1, { ledgerKind: 'admin', system: true });
    const book = itemsOf(ctx.econ.store.stateOf(h), 'book.cse')[0];
    assert.equal((await send(c, { t: 'econ_use', itemId: book.id })).ok, true);
    const cse = yearCampus.departments.get('cse');
    await moveAndWalk(c, ctx, cse.x, cse.z);
    c.clear();
    c.send({ t: 'year_class_start', deptId: 'cse' });
    const ch = await until(() => c.find((m) => m.t === 'year_class_challenge'), 8000, 'challenge');
    c.send({ t: 'year_class_cancel', cid: ch.cid });
    await until(() => c.find((m) => m.t === 'year_class' && m.state === 'cancelled'), 8000, 'cancelled');
    assert.deepEqual(ctx.econ.store.stateOf(h).passes, { cse: 1 }, 'pass kept');
    assert.equal(ctx.year.store.stateOf(h).courseSessions['cse-1'], undefined);

    // A lesson that runs out of time (failed) keeps the pass too.
    c.clear();
    c.send({ t: 'year_class_start', deptId: 'cse' });
    await until(() => c.find((m) => m.t === 'year_class_challenge'), 8000, 'second challenge');
    ctx.advance(6000);
    ctx.hub.tickOnce();
    await until(() => c.find((m) => m.t === 'year_class' && m.state === 'cancelled' && m.reason === 'timed_out'), 8000, 'timed out');
    assert.deepEqual(ctx.econ.store.stateOf(h).passes, { cse: 1 }, 'pass kept after a timed-out lesson');
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'pass_use'"), 0);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('grandfathered course needs nothing; the grandfather pass runs once', async () => {
  const ctx = await startServer({ env: { ECON_BOOK_GATE: '1' }, attach: false });
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    declare(ctx, h, 'math'); // ECON not attached yet: no starter here
    assert.equal(ctx.year.store.recordCourseSession(h, 'cse-1', 0, T0 - DAY).ok, true); // started before the gate
    ctx.attach();
    assert.ok(ctx.econ.store.meta('gate_on_at'));
    assert.deepEqual(ctx.econ.store.enrolled(h).map((e) => [e.courseId, e.grandfathered]), [['cse-1', true]]);

    const cse = yearCampus.departments.get('cse');
    await moveAndWalk(c, ctx, cse.x, cse.z);
    c.send({ t: 'year_class_start', deptId: 'cse' });
    await until(() => c.find((m) => m.t === 'year_class' && m.state === 'completed'), 8000, 'grandfathered class');
    assert.equal(ctx.year.store.stateOf(h).courseSessions['cse-1'].count, 2);
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'pass_use'"), 0);
    // Reading a book for a grandfathered course is refused (it needs no pass).
    ctx.econ.store.grant(h, 'book.cse', 1, { ledgerKind: 'admin', system: true });
    c.send({ t: 'econ_hello' });
    const book = itemsOf(ctx.econ.store.stateOf(h), 'book.cse')[0];
    const r = await send(c, { t: 'econ_use', itemId: book.id });
    assert.equal(r.reason, 'grandfathered');

    // Again: a second start never re-runs the pass.
    const gateAt = ctx.econ.store.meta('gate_on_at');
    ctx.econ.close();
    assert.equal(ctx.year.store.recordCourseSession(h, 'math-1', 0, T0 + 3 * DAY).ok, true);
    ctx.advance(5000);
    ctx.attach();
    assert.equal(ctx.econ.store.meta('gate_on_at'), gateAt);
    assert.deepEqual(ctx.econ.store.enrolled(h).map((e) => e.courseId), ['cse-1'], 'math-1 is not grandfathered');
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('starter on the first declaration only; an existing declared holder gets it on hello', async () => {
  const ctx = await startServer({ attach: false });
  try {
    const c = await ctx.client();
    const old = await hello(ctx, c);
    declare(ctx, old, 'cse'); // declared before ECON existed
    ctx.advance(1000);
    ctx.attach();
    c.send({ t: 'econ_hello' });
    // created before ECON's launch: welcome 100 plus the starter (2 chests, 100)
    await until(() => c.econ && c.econ.silver === 200, 8000, 'starter + welcome for an existing declared holder');
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind IN ('starter', 'welcome')", old), 2);
    assert.equal(qtyOf(c.econ, 'chest.book'), 2);

    const d = await ctx.client();
    const h = await hello(ctx, d);
    declare(ctx, h, 'nres');
    declare(ctx, h, 'geology'); // switching major: no second starter
    d.send({ t: 'econ_hello' });
    await sleep(60);
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'starter'", h), 1);
    assert.equal(ctx.econ.store.stateOf(h).silver, 100);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('guest -> account merge through YEAR keeps invariants and pays no second course reward', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const g = await hello(ctx, c);
    declare(ctx, g, 'cse'); // 100 + 2 chests
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'cse-1' })).ok, true);
    completeCourse(ctx, g, 'cse-1'); // +100 + box
    assert.equal(ctx.econ.store.stateOf(g).silver, 200);

    const conn = ctx.hub.conns.get(c.id);
    conn.account = { pid: 'pid_econ_merge1', name: 'Wolf' };
    ctx.hub.tickOnce();
    const acct = await until(() => { const id = ctx.year.holderIdOf(conn); return id !== g && id; }, 8000, 'account holder');
    await until(() => c.econ && c.econ.silver === 200 && qtyOf(c.econ, 'box.wear') === 1, 8000, 'account state after merge');
    assert.ok(c.econ.items.every((i) => i.bound), 'merged items are bound');
    // At most a zero-delta marker row: no Silver and no Clothing Box paid a second time.
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'course_reward' AND (silver_delta != 0 OR qty_delta != 0)", acct), 0);
    assert.ok(ctx.year.store.stateOf(acct).coursesCompleted.includes('cse-1'));
    assert.equal(ctx.econ.store.stateOf(g).silver, 0, 'retired guest is empty');
    // The department came over with the guest: the merge carried a zero-delta starter marker onto the account, and the
    // account's hello (self-heal calls starterInTx) pays no second starter.
    c.send({ t: 'econ_hello' });
    await sleep(60);
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'starter' AND (silver_delta != 0 OR qty_delta != 0)", acct), 0);
    assert.equal(ctx.econ.store.stateOf(acct).silver, 200);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('forget through hub.year.forget(pid) removes every ECON row of the account', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const conn = ctx.hub.conns.get(c.id);
    conn.account = { pid: 'pid_econ_forget', name: 'Fox' };
    const h = await hello(ctx, c);
    assert.equal(ctx.year.store.stateOf(h).kind, 'account');
    declare(ctx, h, 'cse');
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'cse-1' })).ok, true);
    assert.ok(count(ctx, 'SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ?', h) > 0);
    conn.account = null; // the deletion signs the tab out first (chat), then YEAR forgets
    ctx.hub.tickOnce();
    assert.equal(ctx.year.forget('pid_econ_forget'), true);
    for (const tb of ['econ_wallet', 'econ_items', 'econ_enrol', 'econ_tasks', 'econ_ledger', 'econ_requests', 'econ_passes']) {
      assert.equal(count(ctx, `SELECT COUNT(*) AS n FROM ${tb} WHERE holder = ?`, h), 0, tb);
    }
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('two tabs: the same req has one effect and both get state; two reqs for the last chest: one opens, one no_item', async () => {
  const ctx = await startServer();
  try {
    const a = await ctx.client();
    const h = await hello(ctx, a);
    const b = await ctx.client();
    assert.equal(await hello(ctx, b, a.yearToken), h);
    declare(ctx, h, 'cse');
    a.send({ t: 'econ_hello' });
    const st = await until(() => a.econ && qtyOf(a.econ, 'chest.book') === 2 && a.econ, 8000, 'two chests');
    await until(() => b.econ && qtyOf(b.econ, 'chest.book') === 2, 8000, 'tab B sees two chests');
    const chest = itemsOf(st, 'chest.book')[0];
    const req = newReq();
    a.send({ t: 'econ_use', req, itemId: chest.id });
    b.send({ t: 'econ_use', req, itemId: chest.id });
    const ra = await a.result(req);
    const rb = await b.result(req);
    assert.equal(ra.ok, true);
    assert.deepEqual(rb, ra, 'the second tab gets the stored result');
    await until(() => qtyOf(a.econ, 'chest.book') === 1 && qtyOf(b.econ, 'chest.book') === 1, 8000, 'both tabs: one chest left');
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'chest_open' AND item_kind = 'chest.book'", h), 1);

    const r1 = newReq();
    const r2 = newReq();
    a.send({ t: 'econ_use', req: r1, itemId: chest.id });
    b.send({ t: 'econ_use', req: r2, itemId: chest.id });
    const x = await a.result(r1);
    const y = await b.result(r2);
    assert.deepEqual([x.ok, y.ok].sort(), [false, true]);
    assert.equal((x.ok ? y : x).code, 'no_item');
    assert.equal(qtyOf(ctx.econ.store.stateOf(h), 'chest.book'), 0);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('rate limit is per holder: two tabs share 12 actions of burst', async () => {
  const ctx = await startServer();
  try {
    const a = await ctx.client();
    const h = await hello(ctx, a);
    const b = await ctx.client();
    await hello(ctx, b, a.yearToken);
    ctx.advance(10_000); // refill after the hellos (the clock is frozen otherwise)
    const reqs = [];
    for (let i = 0; i < 10; i++) {
      for (const c of [a, b]) {
        const req = newReq();
        reqs.push([c, req]);
        c.send({ t: 'econ_sort', req });
      }
    }
    const results = [];
    for (const [c, req] of reqs) results.push(await c.result(req));
    assert.equal(results.filter((r) => r.ok).length, 12);
    assert.equal(results.filter((r) => r.code === 'rate').length, 8);
    assert.ok(h);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('visitor: school actions refused with visitor, student false; wearing still works and unwear restores the colour', async () => {
  const ctx = await startServer();
  try {
    ctx.hub.auth = { canStudy: () => false };
    const c = await ctx.client();
    const h = await hello(ctx, c);
    assert.equal(c.econ.student, false);
    declare(ctx, h, 'cse');
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'cse-1' })).code, 'visitor');
    assert.equal((await send(c, { t: 'econ_unenrol', courseId: 'cse-1' })).code, 'visitor');
    assert.equal((await send(c, { t: 'econ_task', taskId: 1 })).code, 'visitor');
    const chest = itemsOf(ctx.econ.store.stateOf(h), 'chest.book')[0];
    assert.equal((await send(c, { t: 'econ_use', itemId: chest.id })).code, 'visitor');
    ctx.econ.store.grant(h, 'book.cse', 1, { ledgerKind: 'admin', system: true });
    const book = itemsOf(ctx.econ.store.stateOf(h), 'book.cse')[0];
    assert.equal((await send(c, { t: 'econ_use', itemId: book.id })).code, 'visitor');

    ctx.econ.store.grant(h, 'wear.top.sierra-dusk', 1, { ledgerKind: 'admin', system: true });
    const piece = itemsOf(ctx.econ.store.stateOf(h), 'wear.top.sierra-dusk')[0];
    const conn = ctx.hub.conns.get(c.id);
    assert.equal(conn.look.top, LOOK.top);
    const w = await send(c, { t: 'econ_use', itemId: piece.id });
    assert.equal(w.ok, true, w.code);
    assert.equal(conn.look.top, itemById('wear.top.sierra-dusk').color, 'look follows the worn piece');
    const ureq = newReq();
    const u = await send(c, { t: 'econ_unwear', wearSlot: 'top', req: ureq });
    assert.equal(u.ok, true, u.code);
    assert.equal(conn.look.top, LOOK.top, 'the colour from before the first wear comes back');
    c.clear();
    c.send({ t: 'econ_unwear', wearSlot: 'top', req: ureq }); // a second tab's copy of the same req
    assert.deepEqual(await c.result(ureq), u);
    assert.equal(conn.look.top, LOOK.top, 'a replayed unwear does not reset the colour to the default');
    assert.equal((await send(c, { t: 'econ_sort' })).ok, true);
    assert.equal((await send(c, { t: 'econ_destroy', itemId: piece.id, qty: 1 })).ok, true);
    clean(ctx);
  } finally {
    delete ctx.hub.auth;
    await ctx.stop();
  }
});

test('counter and store only at the Joe; page 2 for Silver, page 3 refused', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    ctx.econ.store.grant(h, 'book.nursing', 3, { ledgerKind: 'admin', silver: 2500, system: true });
    assert.equal((await send(c, { t: 'econ_counter_sell', kind: 'book.nursing', qty: 2 })).code, 'not_at_place');
    const rack = c.econ.rack;
    assert.equal((await send(c, { t: 'econ_store_buy', kind: rack[0] })).code, 'not_at_place');

    const joe = place(OWNER_ANSWERS.marketPlace);
    await moveAndWalk(c, ctx, joe.x, joe.z);
    ctx.advance(1100);
    ctx.hub.tickOnce();
    await until(() => c.econ.atJoe === true, 8000, 'atJoe in state');
    const sold = await send(c, { t: 'econ_counter_sell', kind: 'book.nursing', qty: 2 });
    assert.equal(sold.ok, true, sold.code);
    assert.equal(sold.silver, 16);
    await until(() => c.econ.caps.counterLeft === 4, 8000, 'counterLeft');
    const bought = await send(c, { t: 'econ_store_buy', kind: rack[0] });
    assert.equal(bought.ok, true, bought.code);
    assert.equal((await send(c, { t: 'econ_store_buy', kind: 'wear.top.tahoe-ember' })).code, 'not_in_rack');

    const p2 = await send(c, { t: 'econ_page_buy' });
    assert.equal(p2.ok, true, p2.code);
    assert.equal(p2.pages, 2);
    ctx.econ.store.grant(h, 'book.nursing', 1, { ledgerKind: 'admin', silver: 6000, system: true });
    assert.equal((await send(c, { t: 'econ_page_buy' })).code, 'page_max');
    await until(() => c.econ.pages === 2, 8000, 'pages in state');
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

function tempChat(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'econ-chat-'));
  const cs = openStore({ file: path.join(dir, 'chat.sqlite'), env: {} });
  t.after(() => { cs.close(); rmSync(dir, { recursive: true, force: true }); });
  let n = 0;
  cs.newAccount = () => {
    n++;
    const r = cs.signIn({ emailHash: `eh-econ-${n}`, name: () => `Calm Otter ${30 + n}`, ipHash: 'ip', terms: null, tokenHash: `tok-econ-${n}`, sessionMs: 3600000 });
    assert.equal(r.state, 'signed_in');
    return r.row.pid;
  };
  return cs;
}

test('start-up reconcile: ECON rows of holders YEAR no longer has are forgotten; chat: deleted forgotten, missing kept', async (t) => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const g = await hello(ctx, c);
    declare(ctx, g, 'cse');
    assert.ok(count(ctx, 'SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ?', g) > 0);
    const cs = tempChat(t);
    const livePid = cs.newAccount();
    const deletedPid = cs.newAccount();
    assert.ok(cs.deleteAccount(deletedPid, 'tester'), 'chat deletes the account (its row goes, an audit row stays)');
    const live = ctx.year.store.account(livePid);
    const deleted = ctx.year.store.account(deletedPid);
    const missing = ctx.year.store.account('PIDNOTINCHAT'); // chat has no trace of it: kept
    for (const h of [live, deleted, missing]) ctx.econ.store.grant(h.id, 'chest.book', 1, { ledgerKind: 'admin', system: true });
    await c.close();

    // The guest is pruned while ECON is not attached (as attachYear's start-up prune does): its ECON rows stay behind.
    ctx.econ.close();
    ctx.advance(1000);
    assert.ok(ctx.year.store.pruneGuests(ctx.clock) >= 1);
    assert.ok(count(ctx, 'SELECT COUNT(*) AS n FROM econ_wallet WHERE holder = ?', g) > 0, 'orphan rows exist');

    ctx.chatStore = cs;
    ctx.attach();
    for (const id of [g, deleted.id]) {
      for (const tb of ['econ_wallet', 'econ_items', 'econ_ledger', 'econ_enrol', 'econ_tasks']) {
        assert.equal(count(ctx, `SELECT COUNT(*) AS n FROM ${tb} WHERE holder = ?`, id), 0, `${tb} of ${id}`);
      }
    }
    assert.equal(ctx.year.store.holderCreatedAt(deleted.id), null, 'deleted account forgotten in YEAR too');
    assert.deepEqual(ctx.econ.reconcileResult, { forgotten: [deletedPid], missing: 1 });
    assert.equal(qtyOf(ctx.econ.store.stateOf(live.id), 'chest.book'), 1, 'live account untouched');
    assert.equal(qtyOf(ctx.econ.store.stateOf(missing.id), 'chest.book'), 1, 'a pid chat has no trace of is kept');
    assert.equal(ctx.econ.marketReadonly, false);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('ECON on: YEAR skips its start-up prune; registering the ECON hooks runs it, and stale guests take their ECON rows', async () => {
  const ctx = await startServer({ env: { ECON_ENABLED: '1' }, attach: false });
  try {
    const g = ctx.year.store.createGuest('hash-stale-guest');
    const pre = openEconStore({ yearStore: ctx.year.store, now: () => ctx.clock });
    pre.grant(Number(g.id), 'chest.book', 2, { ledgerKind: 'admin', silver: 30, system: true });
    jump(ctx, 61 * DAY);
    const logged = [];
    const log0 = ctx.hub.log;
    ctx.hub.log = (ev, data) => { logged.push(ev); return log0?.call(ctx.hub, ev, data); };
    try { ctx.attach(); } finally { ctx.hub.log = log0; }
    assert.equal(ctx.year.store.holderCreatedAt(Number(g.id)), null, 'the stale guest is pruned');
    for (const tb of ['econ_wallet', 'econ_items', 'econ_ledger']) {
      assert.equal(count(ctx, `SELECT COUNT(*) AS n FROM ${tb} WHERE holder = ?`, Number(g.id)), 0, tb);
    }
    assert.ok(!logged.includes('econ_reconcile'), 'the prune went through forgetInTx, not the orphan fallback');
    assert.deepEqual(ctx.econ.checkInvariants(), []);
  } finally {
    await ctx.stop();
  }
});

test('boot order (server/index.js): ECON hooks are in place before chat\'s start-up reconcile forgets a YEAR account', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'econ-boot-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbFile = path.join(dir, 'year.sqlite');
  let ids;
  {
    const ys = openYearStore({ file: dbFile, now: () => T0 });
    const es = openEconStore({ yearStore: ys, now: () => T0 });
    ids = { gone: Number(ys.account('GONEPID00001').id), kept: Number(ys.account('KEPTPID00001').id) };
    for (const id of Object.values(ids)) es.grant(id, 'chest.book', 1, { ledgerKind: 'admin', silver: 15, system: true });
    ys.close();
  }
  const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', QUIET: '1' });
  const srv = await createPresenceServer(cfg, { chatModule: false, huntModule: false, ambientModule: false, simModule: false, now: () => T0 });
  const logged = [];
  const log0 = srv.hub.log;
  srv.hub.log = (ev, data) => { logged.push(ev); return log0?.call(srv.hub, ev, data); };
  let seenHooks = null;
  const chat = {
    reconcileYear(where) {
      assert.equal(where, 'start');
      seenHooks = !!srv.hub.econ; // ECON attached (and its YEAR store hooks registered) before this call
      return { forgotten: srv.hub.year.forget('GONEPID00001') ? ['GONEPID00001'] : [] };
    },
  };
  const { year, econ } = bootYearEcon(srv.hub, { YEAR_ENABLED: '1', ECON_ENABLED: '1' }, {
    yearOpts: { force: true, dbFile, campus: yearCampus, now: () => T0 },
    econOpts: { now: () => T0 },
    chat,
  });
  try {
    assert.ok(year && econ);
    assert.equal(seenHooks, true, 'ECON was attached before the chat reconcile ran');
    assert.equal(year.holderCreatedAt(ids.gone), null, 'chat\'s reconcile forgot the account');
    for (const tb of ['econ_wallet', 'econ_items', 'econ_ledger']) {
      const n = Number(year.store.db.prepare(`SELECT COUNT(*) AS n FROM ${tb} WHERE holder = ?`).get(ids.gone).n);
      assert.equal(n, 0, `${tb}: removed by forgetInTx in the same transaction`);
    }
    assert.equal(econ.store.stateOf(ids.kept).silver, 15);
    assert.deepEqual(econ.checkInvariants(), []);
    assert.ok(!logged.includes('econ_reconcile'), 'no orphan fallback was needed');
  } finally {
    srv.hub.log = log0;
    econ?.close();
    year?.close();
    await srv.stop();
  }
});

test('start-up reconcile guard: an empty chat store, or too many deletions at once, forgets nothing and sets read-only', async (t) => {
  const ctx = await startServer({ attach: false });
  try {
    // Chat has no accounts at all while YEAR has some (wrong DATA_DIR, restored file, ...).
    const empty = tempChat(t);
    const a = ctx.year.store.account('PIDYEARONLY1');
    ctx.chatStore = empty;
    ctx.attach();
    assert.equal(ctx.econ.reconcileResult.refused, true);
    assert.equal(ctx.econ.marketReadonly, true);
    assert.ok(ctx.year.store.holderCreatedAt(a.id), 'kept');
    ctx.econ.close();

    // 11 explicit deletions among 12 YEAR accounts is over max(10, 2 %): nothing is forgotten.
    const cs = tempChat(t);
    cs.newAccount();
    const doomed = [];
    for (let i = 0; i < 11; i++) {
      const pid = cs.newAccount();
      cs.deleteAccount(pid, 'tester');
      doomed.push(ctx.year.store.account(pid));
    }
    ctx.chatStore = cs;
    ctx.attach();
    assert.equal(ctx.econ.reconcileResult.refused, true);
    assert.equal(ctx.econ.marketReadonly, true);
    for (const h of doomed) assert.ok(ctx.year.store.holderCreatedAt(h.id), 'not forgotten');
    ctx.econ.close();

    // At the cap (10) the run goes ahead.
    ctx.year.forget(doomed[0].pid);
    const r = ctx.attach().reconcileResult;
    assert.equal(r.refused, undefined);
    assert.equal(r.forgotten.length, 10);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('P1: a starter or a course reward that cannot be written fails the declaration or the completing read (rolled back); done again, each pays once', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    const st = ctx.econ.store;
    const ys = ctx.year.store;
    const fault = (kind) => ys.db.exec(`CREATE TEMP TRIGGER r12_fault BEFORE INSERT ON econ_ledger WHEN NEW.kind = '${kind}' BEGIN SELECT RAISE(ABORT, 'injected ${kind}'); END`);
    const heal = () => ys.db.exec('DROP TRIGGER r12_fault');
    ys.grantDeed(h, 'q:test-level', 5000, 0, ctx.clock);
    fault('starter');
    try { assert.throws(() => ys.declareDepartment(h, 'cse', 5, ctx.clock), /injected starter/); } finally { heal(); }
    assert.equal(ys.stateOf(h).department, null, 'the declaration rolled back with the starter');
    assert.equal(st.stateOf(h).silver, 0);
    assert.equal(ys.declareDepartment(h, 'cse', 5, ctx.clock).ok, true);
    assert.equal(st.stateOf(h).silver, 100, 'the starter, once');
    const course = courseById('cse-1');
    ys.grantDeed(h, 'q:' + course.questId, 0, 0, ctx.clock);
    for (let d = 0; d < course.sessionsRequired - 1; d++) {
      assert.equal(ys.recordCourseSession(h, course.id, 0, T0 + (1 + d) * DAY).ok, true);
    }
    booksBeforeLast(ys.db, h, course.id);
    const last = T0 + course.sessionsRequired * DAY;
    assert.equal(ys.recordCourseSession(h, course.id, 0, last).ok, true);
    assert.ok(!ys.stateOf(h).coursesCompleted.includes(course.id), 'lessons alone pass nothing');
    // The 20th book is the completing action: a reward that cannot be written rolls the read back with the completion.
    if (!st.enrolled(h).some((e) => e.courseId === course.id)) assert.equal(st.enrol(h, course.id).ok, true);
    st.grant(h, 'book.cse', 1, { ledgerKind: 'admin', system: true });
    const books0 = qtyOf(st.stateOf(h), 'book.cse');
    fault('course_reward');
    let failed;
    try { failed = readLastBook(st, h, course.id, last); } catch (err) { failed = { ok: false, thrown: String(err.message) }; } finally { heal(); }
    assert.equal(failed.ok, false, 'the read failed with the reward');
    assert.ok(failed.thrown ? /injected course_reward/.test(failed.thrown) : !['no_course', 'not_target', 'no_item', 'course_full'].includes(failed.code), JSON.stringify(failed));
    assert.ok(!ys.stateOf(h).coursesCompleted.includes(course.id), 'the completing read rolled back with the reward');
    assert.equal(st.booksRead(h, course.id), BOOKS_TO_PASS - 1);
    assert.equal(qtyOf(st.stateOf(h), 'book.cse'), books0, 'the book is kept');
    passByRead(ys, st, h, course.id, last);
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind IN ('course_reward', 'starter')", h), 2, 'once each');
    assert.equal(st.stateOf(h).silver, 200);
    assert.equal(ctx.econ.stats.hookErrors, 2);
    assert.equal(st.debtOf(h), null);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('frames: bad req and unknown types answer bad_args; oversized frames are refused; close() unhooks YEAR', async () => {
  const ctx = await startServer({ env: { ECON_BOOK_GATE: '1' } });
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    c.send({ t: 'econ_sort', req: 'short' });
    await until(() => c.find((m) => m.t === 'econ_result' && m.req === 'short' && m.code === 'bad_args'), 8000, 'bad req');
    assert.equal((await send(c, { t: 'econ_mkt_query' })).code, 'bad_args', 'the market is its own module');
    const big = newReq();
    c.send({ t: 'econ_sort', req: big, pad: 'x'.repeat(600) });
    assert.equal((await c.result(big)).code, 'bad_args');
    clean(ctx);
    ctx.econ.close();
    assert.equal(ctx.hub.econ, null);
    // With ECON closed the gate is gone: an undeclared holder's tier-2 course is YEAR's business again.
    assert.equal(ctx.year.store.recordCourseSession(h, 'cse-1', 0, T0 + DAY).ok, true);
  } finally {
    await ctx.stop();
  }
});

test('client contract: econ_cfg answers econ_hello; rev rises per connection, also across a sign-in merge', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const g = await hello(ctx, c);
    assert.ok(c.all((m) => m.t === 'econ_cfg').length >= 2, 'cfg at join and again on hello');
    const revs = () => c.all((m) => m.t === 'econ_state').map((m) => m.rev);
    declare(ctx, g, 'cse'); // starter: the guest's wallet rev moves on
    await until(() => c.econ.silver === 100, 8000, 'starter pushed');
    c.send({ t: 'econ_hello' });
    await sleep(40);
    const guestRev = c.econ.rev;
    // Sign in to a fresh account: its wallet rev starts low, the connection's rev must not fall.
    const conn = ctx.hub.conns.get(c.id);
    conn.account = { pid: 'pid_econ_rev1', name: 'Hare' };
    ctx.hub.tickOnce();
    await until(() => ctx.year.holderIdOf(conn) !== g, 8000, 'account holder');
    c.send({ t: 'econ_hello' });
    await until(() => c.econ.rev > guestRev && c.econ.silver === 100, 8000, 'account state with a higher rev');
    const all = revs();
    for (let i = 1; i < all.length; i++) assert.ok(all[i] > all[i - 1], `rev ${all[i - 1]} -> ${all[i]}`);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('client contract: errors carry courseId / deptId / kind; a move onto a matching stack merges, a half move splits', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    const r1 = await send(c, { t: 'econ_enrol', courseId: 'nres-2' });
    assert.equal(r1.code, 'needs_major');
    assert.equal(r1.courseId, 'nres-2');
    assert.equal(r1.deptId, 'nres');
    const r2 = await send(c, { t: 'econ_counter_sell', kind: 'book.math', qty: 1 });
    assert.equal(r2.code, 'not_at_place');
    assert.equal(r2.kind, 'book.math');

    // Two stacks of the same kind and binding: moving one onto the other merges them; a half move splits again.
    ctx.econ.store.grant(h, 'book.math', 30, { ledgerKind: 'admin', system: true });
    let st = ctx.econ.store.stateOf(h);
    const first = itemsOf(st, 'book.math')[0];
    const split = await send(c, { t: 'econ_move', itemId: first.id, slot: 7, qty: 15 });
    assert.equal(split.ok, true, split.code);
    st = ctx.econ.store.stateOf(h);
    assert.deepEqual(itemsOf(st, 'book.math').map((i) => [i.slot, i.qty]).sort((a, b) => a[0] - b[0]), [[first.slot, 15], [7, 15]]);
    const atSeven = itemsOf(st, 'book.math').find((i) => i.slot === 7);
    const merge = await send(c, { t: 'econ_move', itemId: atSeven.id, slot: first.slot });
    assert.equal(merge.ok, true, merge.code);
    st = ctx.econ.store.stateOf(h);
    assert.deepEqual(itemsOf(st, 'book.math').map((i) => [i.slot, i.qty]), [[first.slot, 30]]);
    // Over the stack max: the rest stays in the source.
    ctx.econ.store.grant(h, 'book.math', 40, { ledgerKind: 'admin', system: true });
    st = ctx.econ.store.stateOf(h);
    const rows = itemsOf(st, 'book.math');
    assert.deepEqual(rows.map((i) => i.qty).sort((a, b) => a - b), [20, 50]);
    const small = rows.find((i) => i.qty === 20);
    const big = rows.find((i) => i.qty === 50);
    ctx.econ.store.destroy(h, big.id, 10); // 40 + 20: a merge moves 10 and leaves 10
    const m2 = await send(c, { t: 'econ_move', itemId: small.id, slot: big.slot });
    assert.equal(m2.ok, true, m2.code);
    assert.deepEqual(itemsOf(ctx.econ.store.stateOf(h), 'book.math').map((i) => i.qty).sort((a, b) => a - b), [10, 50]);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('unenrol: refused with lesson_active while that course\'s YEAR class runs (year.activeClassOf)', async () => {
  const ctx = await startServer({ env: { CLASS_GAMES: '1' }, yearOpts: { challengeTimeoutMs: 60000 } });
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    declare(ctx, h, 'cse');
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'cse-1' })).ok, true);
    assert.equal(ctx.year.activeClassOf(h), null);
    const cse = yearCampus.departments.get('cse');
    await moveAndWalk(c, ctx, cse.x, cse.z);
    c.clear();
    c.send({ t: 'year_class_start', deptId: 'cse' });
    const ch = await until(() => c.find((m) => m.t === 'year_class_challenge'), 8000, 'challenge');
    assert.equal(ctx.year.activeClassOf(h)?.courseId, 'cse-1', 'YEAR reports the running class');
    const r = await send(c, { t: 'econ_unenrol', courseId: 'cse-1' });
    assert.equal(r.code, 'lesson_active');
    assert.equal(r.courseId, 'cse-1');
    c.send({ t: 'year_class_cancel', cid: ch.cid });
    await until(() => c.find((m) => m.t === 'year_class' && m.state === 'cancelled'), 8000, 'cancelled');
    assert.equal(ctx.year.activeClassOf(h), null);
    assert.equal((await send(c, { t: 'econ_unenrol', courseId: 'cse-1' })).ok, true);
    assert.equal((await send(c, { t: 'econ_unenrol', courseId: 'cse-1' })).code, 'not_enrolled');
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

// ---- merges, receipts and restarts ----

/** A declared, enrolled holder standing on its first study task's place with the arrival marked by the ECON tick. */
async function arriveAtTask(ctx, c, h) {
  declare(ctx, h, 'nres');
  assert.equal((await send(c, { t: 'econ_enrol', courseId: 'nres-1' })).ok, true);
  const st = await until(() => c.econ.tasks.length === 3 && c.econ, 8000, 'three tasks');
  const pl = place(st.tasks[0].place);
  await moveAndWalk(c, ctx, pl.x, pl.z);
  ctx.advance(1100);
  ctx.hub.tickOnce();
  assert.ok(arrivedAt(ctx, h) != null, 'arrived');
  return pl;
}
const arrivedAt = (ctx, h) => ctx.econ.store.openTasks(h).find((d) => d.seq === 1).arrivedAt;

test('study-task dwell does not survive a disconnect: closing the last tab clears the arrival; a quick claim after reconnecting fails', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    const pl = await arriveAtTask(ctx, c, h);
    const token = c.yearToken;
    assert.ok(token, 'guest token');
    await c.close();
    await until(() => arrivedAt(ctx, h) == null, 8000, 'arrival cleared when the last tab closed');

    // Reconnect 5 s later (more than the 3 s dwell), step back inside the radius and claim before the next ECON tick.
    ctx.advance(5000);
    const c2 = await ctx.client();
    assert.equal(await hello(ctx, c2, token), h);
    const conn2 = ctx.hub.conns.get(c2.id);
    ctx.advance(2500);
    c2.send({ t: 's', p: [pl.x, 0, pl.z, 0, 0, FLAG_GROUNDED], seq: ++c2.seq });
    await sleep(25);
    const quick = await send(c2, { t: 'econ_task', taskId: 1 });
    assert.notEqual(quick.ok, true, 'no claim from an arrival made before the disconnect');
    assert.ok(['too_soon_at_place', 'not_at_place', 'must_walk'].includes(quick.code), quick.code);
    assert.ok(arrivedAt(ctx, h) == null || arrivedAt(ctx, h) >= ctx.clock - 1000, 'any arrival is a new one');
    assert.ok(conn2);

    // A real dwell after the reconnect still works.
    await moveAndWalk(c2, ctx, pl.x, pl.z);
    ctx.advance(1100);
    ctx.hub.tickOnce();
    ctx.advance(3100);
    ctx.hub.tickOnce();
    const ok = await send(c2, { t: 'econ_task', taskId: 1 });
    assert.equal(ok.ok, true, ok.code);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('study-task dwell: a second tab keeps the arrival; signing the last tab out clears it; a restart clears old arrivals', async () => {
  const ctx = await startServer();
  try {
    const a = await ctx.client();
    const conn = ctx.hub.conns.get(a.id);
    conn.account = { pid: 'pid_econ_dwell1', name: 'Lynx' };
    const h = await hello(ctx, a);
    assert.equal(ctx.year.store.stateOf(h).kind, 'account');
    await arriveAtTask(ctx, a, h);

    // A second tab of the same account closes: the first tab is still there, the arrival stays.
    const b = await ctx.client();
    ctx.hub.conns.get(b.id).account = { pid: 'pid_econ_dwell1', name: 'Lynx' };
    assert.equal(await hello(ctx, b), h);
    await b.close();
    await sleep(80);
    ctx.hub.tickOnce();
    assert.ok(arrivedAt(ctx, h) != null, 'another live tab keeps the arrival');

    // The last tab signs out (holder switch to a guest): the account's arrival goes.
    conn.account = null;
    ctx.hub.tickOnce();
    await until(() => ctx.year.holderIdOf(conn) !== h, 8000, 'signed out');
    await until(() => arrivedAt(ctx, h) == null, 8000, 'arrival cleared on sign-out');

    // A restart: an arrival left in the table is cleared when ECON attaches.
    ctx.year.store.tx(() => ctx.econ.store.markArrivedInTx(h, 1, ctx.clock));
    assert.ok(arrivedAt(ctx, h) != null);
    ctx.econ.close();
    ctx.attach();
    assert.equal(arrivedAt(ctx, h), null, 'arrivals from before a restart never count');
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('looks follow the holder: a guest\'s worn piece survives the merge and unwear restores the tab\'s own colour; sign-out restores it too', async () => {
  const ctx = await startServer();
  try {
    const OWN_B = { ...LOOK, top: 0x225511 };
    const a = await ctx.client();
    const g = await hello(ctx, a);
    const connA = ctx.hub.conns.get(a.id);
    const top = itemById('wear.top.sierra-dusk').color;
    ctx.econ.store.grant(g, 'wear.top.sierra-dusk', 1, { ledgerKind: 'admin', system: true });
    const piece = itemsOf(ctx.econ.store.stateOf(g), 'wear.top.sierra-dusk')[0];
    assert.equal((await send(a, { t: 'econ_use', itemId: piece.id })).ok, true);
    assert.equal(connA.look.top, top);

    // A second tab of the guest (own top colour) gets the worn piece when its holder becomes known.
    const b = await ctx.client(OWN_B);
    const connB = ctx.hub.conns.get(b.id);
    assert.equal(connB.look.top, OWN_B.top);
    assert.equal(await hello(ctx, b, a.yearToken), g);
    await until(() => connB.look.top === top, 8000, 'second tab shows the worn piece');

    // (b) Sign-in merges the guest into an account: the piece is still worn, and unwear gives each tab its own colour.
    connA.account = { pid: 'pid_econ_look1', name: 'Heron' };
    connB.account = { pid: 'pid_econ_look1', name: 'Heron' };
    ctx.hub.tickOnce();
    const acct = await until(() => { const id = ctx.year.holderIdOf(connA); return id !== g && id; }, 8000, 'account');
    await until(() => ctx.year.holderIdOf(connB) === acct, 8000, 'tab b on the account');
    assert.equal(ctx.econ.store.stateOf(acct).items.filter((i) => i.place === 'worn').length, 1, 'the worn piece came over');
    assert.equal(connA.look.top, top);
    assert.equal(connB.look.top, top);
    const u = await send(a, { t: 'econ_unwear', wearSlot: 'top' });
    assert.equal(u.ok, true, u.code);
    assert.equal(connA.look.top, LOOK.top, 'tab a: its own colour, not the default');
    assert.equal(connB.look.top, OWN_B.top, 'tab b: its own colour');
    assert.notEqual(LOOK.top, DEFAULT_WEAR_COLOR.top);

    // (a) Wear again, then sign out: the new (guest) holder wears nothing, so the colour goes back.
    const p2 = itemsOf(ctx.econ.store.stateOf(acct), 'wear.top.sierra-dusk')[0];
    assert.equal((await send(a, { t: 'econ_use', itemId: p2.id })).ok, true);
    assert.equal(connA.look.top, top);
    connA.account = null;
    ctx.hub.tickOnce();
    await until(() => ctx.year.holderIdOf(connA) !== acct, 8000, 'signed out');
    assert.equal(connA.look.top, LOOK.top, 'a signed-out tab does not keep the account\'s piece');
    assert.equal(connB.look.top, top, 'the tab still on the account keeps it');
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('malformed econ_ frames: invalid JSON naming econ_ gets bad_args with no hub violation; other bad frames stay the hub\'s', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    await hello(ctx, c);
    const v0 = ctx.hub.stats.violations;
    for (const raw of ['{"t":"econ_use","itemId":}', '{"t": "econ_task", "slot": 0', '{"t":"econ_hello",,}']) {
      c.clear();
      const rejected0 = ctx.econ.stats.rejected;
      c.send(raw);
      const r = await until(() => c.find((m) => m.t === 'econ_result'), 8000, `answer to ${raw}`);
      assert.equal(r.ok, false);
      assert.equal(r.code, 'bad_args');
      assert.equal(ctx.econ.stats.rejected, rejected0 + 1, 'counted once');
    }
    assert.equal(ctx.hub.stats.violations, v0, 'no protocol violation for malformed econ_ frames');
    c.send('{"t":"chat_say",,}'); // not ECON's: the hub's normal handling
    await sleep(60);
    assert.equal(ctx.hub.stats.violations, v0 + 1, 'the hub still records a bad non-econ frame');
    assert.equal(ctx.hub.conns.has(c.id), true);
  } finally {
    await ctx.stop();
  }
});

test('merge / forget hooks fail closed: a store refusal rolls YEAR\'s merge and forget back', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const g = await hello(ctx, c);
    ctx.econ.store.grant(g, 'chest.book', 1, { ledgerKind: 'admin', silver: 40, system: true });
    const store = ctx.econ.store;
    // The live merge hook runs the store's merge step (mergeInTx); a refusal there fails the merge.
    const merge0 = store.mergeInTx;
    store.mergeInTx = () => ({ ok: false, code: 'test_refusal' });
    const conn = ctx.hub.conns.get(c.id);
    conn.account = { pid: 'pid_econ_failclosed', name: 'Wren' };
    ctx.hub.tickOnce();
    await sleep(80);
    store.mergeInTx = merge0;
    // YEAR's own order (main): the socket is bound to the account before the merge, and the refused merge rolls back.
    assert.equal(ctx.year.holderIdOf(conn), Number(ctx.year.store.account('pid_econ_failclosed').id), 'the socket is on its account (main\'s bind-then-merge)');
    const row = ctx.year.store.db.prepare('SELECT merged_into FROM holders WHERE id = ?').get(g);
    assert.equal(row?.merged_into ?? null, null, 'the guest is not merged');
    assert.equal(store.stateOf(g).silver, 40, 'the guest keeps its Silver');

    const acct = ctx.year.store.account('pid_econ_failclosed2');
    store.grant(acct.id, 'chest.book', 1, { ledgerKind: 'admin', system: true });
    const forget0 = store.forgetInTx;
    store.forgetInTx = () => ({ ok: false, code: 'test_refusal' });
    let threw = false;
    let res;
    try { res = ctx.year.forget('pid_econ_failclosed2'); } catch { threw = true; }
    store.forgetInTx = forget0;
    assert.ok(threw || res === false, 'YEAR reports the forget as not done');
    assert.ok(ctx.year.store.holderCreatedAt(acct.id), 'the YEAR record is still there');
    assert.equal(qtyOf(store.stateOf(acct.id), 'chest.book'), 1, 'and its ECON rows');
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('boot with the real chat module (bootYearEcon): live accounts kept, deleted ones lose YEAR and ECON rows together, an empty chat forgets nothing', async (t) => {
  async function boot(dir) {
    const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', QUIET: '1', DATA_DIR: dir });
    const srv = await createPresenceServer(cfg, { huntModule: false, ambientModule: false, simModule: false, now: () => T0 });
    assert.ok(srv.hub.chat?.reconcileYear, 'the real chat module is loaded');
    const r = bootYearEcon(srv.hub, { ...cfg.env, YEAR_ENABLED: '1', ECON_ENABLED: '1' }, {
      yearOpts: { force: true, dbFile: path.join(dir, 'year.sqlite'), campus: yearCampus, now: () => T0 },
      econOpts: { now: () => T0 },
    });
    return { srv, ...r, async stop() { r.econ?.close(); r.year?.close(); await srv.stop(); } };
  }
  function seedYear(dir, pids) {
    const ys = openYearStore({ file: path.join(dir, 'year.sqlite'), now: () => T0 });
    const es = openEconStore({ yearStore: ys, now: () => T0 });
    const ids = {};
    for (const [k, pid] of Object.entries(pids)) {
      ids[k] = Number(ys.account(pid).id);
      es.grant(ids[k], 'chest.book', 1, { ledgerKind: 'admin', silver: 12, system: true });
    }
    ys.close();
    return ids;
  }
  const econRows = (year, id) => ['econ_wallet', 'econ_items', 'econ_ledger']
    .reduce((n, tb) => n + Number(year.store.db.prepare(`SELECT COUNT(*) AS n FROM ${tb} WHERE holder = ?`).get(id).n), 0);

  // 1. chat with a live account and a deleted one (audit row), YEAR + ECON rows for both and for a pid chat never had.
  const dir = mkdtempSync(path.join(tmpdir(), 'econ-chatboot-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cs = openStore({ env: { DATA_DIR: dir } });
  const mk = (n) => cs.signIn({ emailHash: `eh-cb-${n}`, name: () => `Calm Otter ${60 + n}`, ipHash: 'ip', terms: null, tokenHash: `tok-cb-${n}`, sessionMs: 3600000 }).row.pid;
  const livePid = mk(1);
  const deadPid = mk(2);
  assert.ok(cs.deleteAccount(deadPid, 'tester'));
  cs.close();
  const ids = seedYear(dir, { live: livePid, dead: deadPid, unknown: 'NOCHATPID001' });
  const b1 = await boot(dir);
  try {
    assert.ok(b1.econ, 'ECON attached');
    assert.equal(b1.year.holderCreatedAt(ids.dead), null, 'the deleted account is forgotten in YEAR');
    assert.equal(econRows(b1.year, ids.dead), 0, '... and its ECON rows with it');
    assert.ok(b1.year.holderCreatedAt(ids.live), 'a live account is never forgotten');
    assert.equal(b1.econ.store.stateOf(ids.live).silver, 12);
    assert.ok(b1.year.holderCreatedAt(ids.unknown), 'a pid without deletion evidence is kept');
    assert.ok(econRows(b1.year, ids.unknown) > 0);
    assert.deepEqual(b1.econ.checkInvariants(), []);
  } finally {
    await b1.stop();
  }

  // 2. an empty chat store: nothing is forgotten.
  const dir2 = mkdtempSync(path.join(tmpdir(), 'econ-chatboot-empty-'));
  t.after(() => rmSync(dir2, { recursive: true, force: true }));
  openStore({ env: { DATA_DIR: dir2 } }).close();
  const ids2 = seedYear(dir2, { a: 'EMPTYCHAT001', b: 'EMPTYCHAT002' });
  const b2 = await boot(dir2);
  try {
    for (const id of Object.values(ids2)) {
      assert.ok(b2.year.holderCreatedAt(id), 'kept with an empty chat');
      assert.ok(econRows(b2.year, id) > 0);
    }
    assert.equal(b2.econ.reconcileResult?.refused, true, 'ECON\'s own pass refuses on an empty chat');
  } finally {
    await b2.stop();
  }
});

test('study-task dwell: a connection gone stale without a close event loses its arrival (the ECON tick and YEAR\'s stale-connection event each clear it)', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    await arriveAtTask(ctx, c, h);
    const conn = ctx.hub.conns.get(c.id);
    ctx.hub.conns.delete(c.id); // stale: the hub no longer lists it, no close / holder event reached ECON
    try {
      ctx.advance(1100);
      ctx.hub.tickOnce();
      assert.equal(arrivedAt(ctx, h), null, 'a holder that dropped out of the tick loses its arrival');
    } finally {
      ctx.hub.conns.set(c.id, conn);
    }
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('clearArrivals inside a YEAR transaction is deferred to after it (and then clears)', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    await arriveAtTask(ctx, c, h);
    ctx.year.store.tx(() => {
      ctx.econ._internals.clearArrivals(h);
      assert.ok(arrivedAt(ctx, h) != null, 'nothing written inside the outer transaction');
    });
    await Promise.resolve();
    assert.equal(arrivedAt(ctx, h), null, 'cleared once the transaction ended');
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('a completed course still enrolled (a grandfathered row of a finished course) is debt; the next frame unenrols it', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    declare(ctx, h, 'cse');
    completeCourse(ctx, h, 'cse-1');
    ctx.year.store.db.prepare('INSERT INTO econ_enrol (holder, course_id, at) VALUES (?, ?, ?)').run(h, 'cse-1', ctx.clock);
    ctx.year.store.db.prepare('INSERT INTO econ_grandfather (holder, course_id) VALUES (?, ?)').run(h, 'cse-1');
    assert.deepEqual(ctx.econ.store.debtOf(h)?.enrolled, ['cse-1']);
    // Any frame settles first (the lock): the finished row goes, as the live completion path does.
    assert.equal((await send(c, { t: 'econ_sort' })).ok, true);
    assert.equal(ctx.econ.store.debtOf(h), null);
    const st = await until(() => c.econ && !c.econ.enrol.some((e) => e.courseId === 'cse-1') && c.econ, 8000, 'state without the row');
    assert.equal(st.enrol.length, 0);
  } finally {
    await ctx.stop();
  }
});

// ---- Real boots over one database file, sockets where the client is involved ----

/** server/index.js's YEAR + ECON boot over `dbFile` with `env` (YEAR on). -> { year, econ, hub, logged, stop } */
async function bootFile(dbFile, env, now) {
  const srv = await createPresenceServer(loadConfig({ PORT: '0', HOST: '127.0.0.1', QUIET: '1' }), {
    chatModule: false, huntModule: false, ambientModule: false, simModule: false, now,
  });
  const logged = [];
  const log0 = srv.hub.log;
  srv.hub.log = (ev, data) => { logged.push([ev, data]); return log0?.call(srv.hub, ev, data); };
  const { year, econ } = bootYearEcon(srv.hub, { YEAR_ENABLED: '1', ...(process.env.NO_DAILY_CAP != null ? { NO_DAILY_CAP: process.env.NO_DAILY_CAP } : {}), ...env }, {
    yearOpts: { dbFile, now, campus: yearCampus }, econOpts: { now }, chat: null,
  });
  return { year, econ, hub: srv.hub, logged, async stop() { econ?.close(); year.close(); await srv.stop(); } };
}

function dbIn(t, tag) {
  const dir = mkdtempSync(path.join(tmpdir(), `econ-r9-${tag}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'year.sqlite');
}

test('a merge YEAR made while ECON was off is carried at the next ECON boot: paid page II arrives, guest reset, invariants clean', async (t) => {
  const dbFile = dbIn(t, 'offmerge');
  const now = () => T0;
  let s = await bootFile(dbFile, { ECON_ENABLED: '1', ECON_MARKET: '1' }, now);
  const g = Number(s.year.store.createGuest('r9-page-guest').id);
  const a = Number(s.year.store.account('r9-page-account').id);
  adjust(s.year.store, s.econ.store, g, { silver: PAGE_PRICES[1] }, 'test fixture', now());
  assert.equal(s.econ.store.pageBuy(g).ok, true);
  s.econ.store.grant(g, 'book.math', 2, { ledgerKind: 'admin', system: true });
  await s.stop();
  s = await bootFile(dbFile, {}, now); // ECON off: YEAR merges alone
  assert.equal(s.econ, null);
  assert.equal(s.year.store.mergeGuestToAccount(g, a).merged, true);
  await s.stop();
  s = await bootFile(dbFile, { ECON_ENABLED: '1', ECON_MARKET: '1' }, now);
  try {
    const es = s.econ.store;
    assert.deepEqual({
      accountPages: es.stateOf(a).pages, guestPages: es.stateOf(g).pages, guestItems: es.stateOf(g).items.length,
      books: qtyOf(es.stateOf(a), 'book.math'), issues: es.checkInvariants().map((x) => x.type), market: s.econ.market.mode(),
    }, { accountPages: 2, guestPages: 1, guestItems: 0, books: 2, issues: [], market: 'readonly' });
    // No chat here, so the boot hold stays (reconcile, chat unavailable); no invariant flag.
    assert.deepEqual([s.econ.marketReadonlyBy, s.econ.reconcileResult?.reason], ['reconcile', 'chat_unavailable']);
    assert.ok(!s.logged.some(([ev, d]) => ev === 'econ_invariant' || (ev === 'econ_hook_err')), 'no invariant report from boot');
    assert.equal(count(s, "SELECT COUNT(*) AS n FROM econ_merged WHERE guest = ? AND account = ?", g, a), 1);
  } finally { await s.stop(); }
  // A third boot does nothing more.
  const rows = () => { const y = openYearStore({ file: dbFile, now }); try { return count({ year: { store: y } }, 'SELECT COUNT(*) AS n FROM econ_ledger'); } finally { y.close(); } };
  const before = rows();
  s = await bootFile(dbFile, { ECON_ENABLED: '1' }, now);
  try {
    assert.equal(s.econ.store.stateOf(a).pages, 2);
    assert.deepEqual(s.econ.store.checkInvariants(), []);
  } finally { await s.stop(); }
  assert.equal(rows(), before, 'no ledger row at the third boot: the merge ran once');
});

test('a merge made while ECON was off is replayed when ECON attaches, and the account\'s first econ_hello shows it', async () => {
  const ctx = await startServer();
  try {
    const ys = ctx.year.store;
    const es = ctx.econ.store;
    const g = Number(ys.createGuest('r9-lazy-guest').id);
    adjust(ys, es, g, { silver: PAGE_PRICES[1] + 30 }, 'test fixture', ctx.clock);
    assert.equal(es.pageBuy(g).ok, true);
    const c = await ctx.client();
    ctx.hub.conns.get(c.id).account = { pid: 'R9LAZYPID001', name: 'Lazy' };
    // ECON off; a writer without ECON merged the guest into this account: only YEAR's rows say so. ECON attaches again
    // only after replaying it.
    const a = Number(ys.account('R9LAZYPID001').id);
    ctx.econ.close();
    ys.db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(a, ctx.clock, g);
    assert.ok(ctx.attach(), 'attached after the replay');
    assert.deepEqual(ctx.econ.store.pendingMerges(), []);
    assert.equal(await hello(ctx, c), a);
    await until(() => c.econ?.pages === 2, 8000, 'page II carried on hello');
    assert.equal(c.econ.silver, 30);
    assert.deepEqual([es.stateOf(g).pages, es.stateOf(g).silver], [1, 0]);
    c.send({ t: 'econ_hello' });
    await sleep(60);
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'merge_in' AND silver_delta > 0", a), 1, 'once');
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('P1: a task XP deed YEAR cannot write fails the claim whole (internal: no chest, no Wolf Bucks, no ledger row, no req); the same req then pays once, with its deed', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    declare(ctx, h, 'math');
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'math-1' })).ok, true);
    await until(() => c.econ.tasks.length === 3, 8000, 'three tasks');
    await standAtTask(ctx, c, h, 1);
    const ys = ctx.year.store;
    const es = ctx.econ.store;
    const xp0 = ys.stateOf(h).totalXp;
    const before = JSON.stringify(es.stateOf(h));
    const rows0 = count(ctx, 'SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ?', h);
    const req = newReq();
    const real = ys.grantDeedInTx;
    ys.grantDeedInTx = () => { throw new Error('database is locked'); };
    let r;
    try { r = await send(c, { t: 'econ_task', taskId: 1, req }); } finally { ys.grantDeedInTx = real; }
    assert.deepEqual([r.ok, r.code], [false, 'internal']);
    assert.equal(JSON.stringify(es.stateOf(h)), before, 'nothing paid, nothing moved');
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ?', h), rows0);
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_requests WHERE holder = ? AND req_id = ?', h, req), 0);
    assert.deepEqual(taskDeeds(ctx, h), { keys: [], xp: 0 });
    c.clear(); // the same req again (its failed answer is in the inbox)
    const ok = await send(c, { t: 'econ_task', taskId: 1, req });
    assert.deepEqual([ok.ok, ok.xp, ok.silver], [true, TASK_REWARD.xp, TASK_REWARD.silver], JSON.stringify(ok));
    assert.deepEqual(taskDeeds(ctx, h), { keys: [`e:t:${h}:1`], xp: TASK_REWARD.xp });
    c.clear();
    const replay = await send(c, { t: 'econ_task', taskId: 1, req });
    assert.deepEqual([replay.ok, replay.xp], [true, TASK_REWARD.xp], 'the stored result');
    assert.equal(ys.stateOf(h).totalXp, xp0 + TASK_REWARD.xp, 'credited once');
    clean(ctx);
  } finally { await ctx.stop(); }
});
const es9 = (ctx) => ctx.econ.store;

test('P1: a store-level claim (no socket) commits its deed with it; a restart finds nothing owed and grants nothing', async (t) => {
  const dbFile = dbIn(t, 'xpboot');
  let clock = T0;
  const now = () => clock;
  let s = await bootFile(dbFile, { ECON_ENABLED: '1' }, now);
  const a = Number(s.year.store.account('R9XPBOOTPID1').id);
  s.year.store.grantDeed(a, 'q:test-level', 5000, 0, T0);
  assert.equal(s.year.store.declareDepartment(a, 'math', 5, T0).ok, true);
  const es = s.econ.store;
  assert.equal(es.enrol(a, 'math-1').ok, true);
  es.fillTasks(a, T0);
  const task = es.openTasks(a)[0];
  es.markArrived(a, task.seq, T0);
  clock += TASK_DWELL_MS;
  const r = es.claimTask(a, task.seq, clock);
  assert.equal(r.xp, TASK_REWARD.xp);
  assert.equal(count(s, 'SELECT COUNT(*) AS n FROM deeds WHERE holder = ? AND deed_key = ?', a, r.deedKey), 1, 'committed with the claim');
  const xp1 = s.year.store.stateOf(a).totalXp;
  await s.stop();
  s = await bootFile(dbFile, { ECON_ENABLED: '1' }, now);
  try {
    assert.equal(s.year.store.stateOf(a).totalXp, xp1, 'nothing granted at boot');
    assert.deepEqual(s.econ.store.checkInvariants(), []);
  } finally { await s.stop(); }
});

test('a major inherited from a dropped guest: no starter is derived, the dropped guest\'s starter goes with its assets, and the report lists the account', async () => {
  const ctx = await startServer();
  const ys = ctx.year.store;
  const pid = 'R9STARTERPID';
  try {
    const ac = await ctx.client();
    ctx.hub.conns.get(ac.id).account = { pid, name: 'Starter' };
    const a = await hello(ctx, ac); // the catch-up runs once on this still-undeclared account
    assert.equal(ys.stateOf(a).kind, 'account');
    const older = Number(ys.createGuest('r9-first-guest').id);
    const course = courseById('cse-1'); // an undeclared player may finish a tier-1 course: a carrying asset
    ys.grantDeed(older, 'q:' + course.questId);
    for (let i = 0; i < course.sessionsRequired; i++) {
      jump(ctx, DAY);
      assert.equal(ys.recordCourseSession(older, course.id, 0, ctx.clock).ok, true);
    }
    assert.equal(ys.mergeGuestToAccount(older, a).merged, true);
    assert.equal(ys.stateOf(a).department, null);
    const gc = await ctx.client();
    const guest = await hello(ctx, gc);
    declare(ctx, guest, 'math');
    assert.equal(await signIn(ctx, gc, pid, guest), a);
    assert.equal(ys.stateOf(a).department, 'math');
    gc.clear();
    gc.send({ t: 'econ_hello' });
    await until(() => { const i = gc.inbox.findIndex((m) => m.t === 'econ_cfg'); return i >= 0 && gc.inbox.slice(i + 1).some((m) => m.t === 'econ_state'); });
    // ECON pays only for what it sees. The major came with a dropped merge (YEAR's), not a declaration ECON
    // saw; the guest's own starter was dropped with its assets (6.1). Nothing is derived; `econ report` lists it.
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'starter' AND holder = ?", a), 0);
    ac.send({ t: 'econ_hello' });
    await until(() => ac.econ, 8000, 'account tab answered');
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'starter' AND holder = ?", a), 0, 'no hello derives one');
    assert.ok(ctx.econ.store.ungranted().starters.some((r) => r.holder === a && r.department === 'math' && !r.launch));
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('a major inherited by a dropped merge with no tab open (merge path): no starter is derived inside the merge; the report lists it', async () => {
  const ctx = await startServer();
  try {
    const ys = ctx.year.store;
    const starters = (h) => count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'starter' AND holder = ?", h);
    const a = Number(ys.account('R9MERGESTART').id);
    const first = Number(ys.createGuest('r9-undeclared-guest').id);
    ctx.econ.store.grant(first, 'book.cse', 1, { ledgerKind: 'admin', system: true });
    assert.equal(ys.mergeGuestToAccount(first, a, ctx.clock).merged, true); // carries; no major yet
    const second = Number(ys.createGuest('r9-declared-guest').id);
    declare(ctx, second, 'math');
    assert.equal(starters(second), 1, 'the guest\'s own starter');
    assert.equal(ys.mergeGuestToAccount(second, a, ctx.clock).merged, true); // dropped by ECON, but YEAR gives its major
    assert.equal(ys.stateOf(a).department, 'math');
    assert.equal(starters(a), 0, 'nothing derived inside the merge');
    assert.equal(ctx.econ.store.stateOf(a).silver, 0);
    assert.ok(ctx.econ.store.ungranted().starters.some((r) => r.holder === a && !r.launch));
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('listing expiry with ECON_MARKET unset: a 72 h listing returns to the seller at the next boot', async (t) => {
  const dbFile = dbIn(t, 'expiry');
  let clock = T0;
  const now = () => clock;
  let s = await bootFile(dbFile, { ECON_ENABLED: '1', ECON_MARKET: '1' }, now);
  const a = Number(s.year.store.account('R9LISTPID001').id);
  s.econ.store.grant(a, 'book.math', 1, { ledgerKind: 'admin', silver: 1, system: true });
  const l = s.econ.store.list(a, s.econ.store.stateOf(a).items[0].id, 1, 10, { sellerName: 'Test' });
  assert.equal(l.ok, true);
  await s.stop();
  clock += MARKET.expiryMs + 60_000;
  s = await bootFile(dbFile, { ECON_ENABLED: '1' }, now);
  try {
    const es = s.econ.store;
    assert.deepEqual({ market: s.econ.market, listing: es.listingById(l.listingId).state, item: es.stateOf(a).items[0].place, issues: es.checkInvariants() },
      { market: null, listing: 'expired', item: 'bag', issues: [] });
  } finally { await s.stop(); }
});

test('listing expiry with ECON_MARKET unset (tick path): a listing that falls due while running returns within a minute', async () => {
  const ctx = await startServer(); // ECON_MARKET unset: no market module
  try {
    assert.equal(ctx.econ.market, null);
    const es = ctx.econ.store;
    const a = Number(ctx.year.store.account('R9TICKPID001').id);
    es.grant(a, 'book.math', 2, { ledgerKind: 'admin', silver: 1, system: true });
    const l = es.list(a, es.stateOf(a).items[0].id, 2, 10, { sellerName: 'Test' });
    assert.equal(l.ok, true);
    ctx.advance(MARKET.expiryMs - 1000);
    ctx.hub.tickOnce();
    assert.equal(es.listingById(l.listingId).state, 'open');
    ctx.advance(61_000);
    ctx.hub.tickOnce();
    assert.equal(es.listingById(l.listingId).state, 'expired');
    assert.equal(qtyOf(es.stateOf(a), 'book.math'), 2);
    assert.equal(itemsOf(es.stateOf(a), 'book.math')[0].place, 'bag');
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('listing expiry with ECON_MARKET=readonly (audit): the market sweep still returns a due listing to the seller', async () => {
  const ctx = await startServer({ env: { ECON_MARKET: 'readonly' } });
  try {
    assert.equal(ctx.econ.market.mode(), 'readonly');
    const es = ctx.econ.store;
    const a = Number(ctx.year.store.account('R9ROPID00001').id);
    es.grant(a, 'book.math', 1, { ledgerKind: 'admin', silver: 1, system: true });
    const l = es.list(a, es.stateOf(a).items[0].id, 1, 10, { sellerName: 'Test' });
    assert.equal(l.ok, true);
    ctx.advance(MARKET.expiryMs + 1000);
    ctx.econ.market.sweep();
    assert.deepEqual([es.listingById(l.listingId).state, itemsOf(es.stateOf(a), 'book.math')[0].place], ['expired', 'bag']);
    clean(ctx);
  } finally { await ctx.stop(); }
});

// ---- CLASS PR 2 (#349, NO_DAILY_CAP=1 in the release) ----

test('NO_DAILY_CAP=1: sessions of one course on one Reno day (past the cooldown) each give the lesson\'s books exactly once (#1, #2, #3); invariants hold', async () => {
  const ctx = await startServer({ env: { NO_DAILY_CAP: '1' } });
  try {
    const ys = ctx.year.store;
    assert.equal(ys.noDailyCap, true);
    const c = await ctx.client();
    const h = await hello(ctx, c);
    declare(ctx, h, 'cse');
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'cse-1' })).ok, true);
    const day = dayOf(ctx);
    const chests = () => ys.db.prepare("SELECT note FROM econ_ledger WHERE holder = ? AND kind = 'lesson_books' ORDER BY id").all(h).map((r) => r.note);
    for (let i = 1; i <= 3; i++) {
      ctx.advance(NO_DAILY_CAP_COOLDOWN_MS + 1000);
      const r = ys.recordCourseSession(h, 'cse-1', NO_DAILY_CAP_COOLDOWN_MS, ctx.clock);
      assert.equal(r.ok, true, r.code);
      assert.equal(r.sessionsDone, i);
    }
    assert.equal(dayOf(ctx), day, 'all on one Reno day');
    // Inside the cooldown: refused, no books.
    ctx.advance(1000);
    assert.equal(ys.recordCourseSession(h, 'cse-1', NO_DAILY_CAP_COOLDOWN_MS, ctx.clock).code, 'cooldown');
    assert.deepEqual(chests(), ['cse-1#1', 'cse-1#2', 'cse-1#3']);
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ? AND course_id = ? AND day_key = ?', h, 'cse-1', day), 3);
    assert.equal(qtyOf(ctx.econ.store.stateOf(h), 'chest.book'), 2, 'the starter chests only: a lesson gives no chest');
    assert.equal(qtyOf(ctx.econ.store.stateOf(h), 'book.cse-1'), 3 * 3, 'three bound books of the course per lesson');
    clean(ctx); // lesson_books_sessions included: 3 grants, 3 sessions
  } finally { await ctx.stop(); }
});

test('NO_DAILY_CAP=1 with the book gate: each same-day session uses one pass and gives one chest; a refused session (no pass) rolls back with no chest', async () => {
  const ctx = await startServer({ env: { NO_DAILY_CAP: '1', ECON_BOOK_GATE: '1' } });
  try {
    const ys = ctx.year.store;
    const es = ctx.econ.store;
    const c = await ctx.client();
    const h = await hello(ctx, c);
    declare(ctx, h, 'cse');
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'cse-1' })).ok, true);
    // cse-1 is tier 1, free for undeclared holders only: a declared holder needs a pass for each session.
    es.grant(h, 'book.cse', 2, { ledgerKind: 'admin', system: true });
    for (let i = 0; i < 2; i++) assert.equal((await send(c, { t: 'econ_use', itemId: itemsOf(es.stateOf(h), 'book.cse')[0].id })).ok, true);
    assert.equal(es.stateOf(h).passes.cse, 2);
    for (let i = 1; i <= 2; i++) {
      ctx.advance(NO_DAILY_CAP_COOLDOWN_MS + 1000);
      assert.equal(ys.recordCourseSession(h, 'cse-1', NO_DAILY_CAP_COOLDOWN_MS, ctx.clock).ok, true);
    }
    ctx.advance(NO_DAILY_CAP_COOLDOWN_MS + 1000);
    assert.equal(ys.recordCourseSession(h, 'cse-1', NO_DAILY_CAP_COOLDOWN_MS, ctx.clock).code, 'needs_pass');
    assert.equal(es.stateOf(h).passes.cse ?? 0, 0);
    assert.deepEqual(ys.db.prepare("SELECT note FROM econ_ledger WHERE holder = ? AND kind = 'session_chest' ORDER BY id").all(h).map((r) => r.note),
      ['cse-1#1', 'cse-1#2']);
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ?', h), 2);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('NO_DAILY_CAP=1 pity (D4), book gate: after a session today YEAR\'s start check says attendable, so that course keeps its pity; with the cap it does not', async () => {
  for (const cap of ['1', '0']) {
    const ctx = await startServer({ env: { NO_DAILY_CAP: cap, ECON_BOOK_GATE: '1' } });
    try {
      const c = await ctx.client();
      const h = await hello(ctx, c);
      declare(ctx, h, 'cse');
      for (const id of ['cse-1', 'math-1']) assert.equal((await send(c, { t: 'econ_enrol', courseId: id })).ok, true);
      const ys = ctx.year.store;
      const need = () => ctx.econ._internals.needInputs(h);
      assert.deepEqual(Object.keys(need().pity).sort(), ['cse', 'math']);
      passFor(ctx, h, 'cse'); // the gate: a declared holder's cse-1 lesson uses a pass
      assert.equal(ys.recordCourseSession(h, 'cse-1', 0, ctx.clock).ok, true);
      ctx.advance(NO_DAILY_CAP_COOLDOWN_MS + 1000);
      const start = ys.canStartSession(h, 'cse', 0, ctx.clock);
      if (cap === '1') {
        assert.equal(start.ok, true, start.code);
        assert.deepEqual(Object.keys(need().pity).sort(), ['cse', 'math'], 'no cap: cse stays attendable today');
      } else {
        // YEAR's own refusal (its daily cap); ECON asserts only what it reads from it (not YEAR's code).
        assert.equal(start.ok, false);
        assert.deepEqual(Object.keys(need().pity), ['math'], 'with the cap: cse is not attendable until tomorrow');
      }
      clean(ctx);
    } finally { await ctx.stop(); }
  }
});

// ---- merges made while ECON is off ----

for (const [label, delay, prune] of [['11 minutes', 11 * 60_000, false], ['8 days, pruned to a tombstone', 8 * DAY, true]]) {
  test(`a guest's store purchase resent on the account after ${label}: never charged twice`, async () => {
    const ctx = await startServer();
    try {
      const c = await ctx.client();
      const g = await hello(ctx, c);
      const ys = ctx.year.store;
      const es = ctx.econ.store;
      assert.equal(adjust(ys, es, g, { silver: 1000 }, 'test fixture', ctx.clock).ok, true);
      const joe = place(OWNER_ANSWERS.marketPlace);
      await moveAndWalk(c, ctx, joe.x, joe.z);
      const frame = { t: 'econ_store_buy', req: `r11_rack_${prune ? 'old' : 'new'}`, kind: c.econ.rack[0] };
      const first = await send(c, frame);
      assert.equal(first.ok, true, first.code);
      jump(ctx, delay);
      if (prune) {
        assert.ok(es.pruneRequests() >= 1);
        assert.equal(ys.db.prepare('SELECT result FROM econ_requests WHERE holder = ? AND req_id = ?').get(g, frame.req).result, '');
      }
      const a = await signIn(ctx, c, `R11RACK${prune ? 'OLD' : 'NEW'}01`, g);
      const before = es.stateOf(a);
      c.clear();
      const retry = await send(c, frame);
      if (prune) assert.deepEqual([retry.ok, retry.code], [false, 'stale_req']);
      else assert.deepEqual([retry.ok, retry.price], [true, first.price], 'the stored result');
      const after = es.stateOf(a);
      assert.deepEqual([after.silver, after.items.length], [before.silver, before.items.length], 'nothing charged, nothing added');
      clean(ctx);
    } finally { await ctx.stop(); }
  });
}

test('merge order across writers: guest A (90 WB) merged by a YEAR writer while ECON is off, replayed at attach, then guest B (7 WB) merged live: A carries, B drops; an outside merge while ECON is on refuses the next live merge into that account', async (t) => {
  const dbFile = dbIn(t, 'order');
  const ctx = await startServer({ yearOpts: { dbFile } });
  try {
    const ys = ctx.year.store;
    const es = ctx.econ.store;
    const g1 = Number(ys.createGuest('r11-first').id);
    const g2 = Number(ys.createGuest('r11-second').id);
    const a = Number(ys.account('R11ORDERPID1').id);
    adjust(ys, es, g1, { silver: 90 }, 'test fixture', ctx.clock);
    adjust(ys, es, g2, { silver: 7 }, 'test fixture', ctx.clock);
    ctx.econ.close(); // ECON off in this process
    const other = openYearStore({ file: dbFile, now: () => ctx.clock }); // a second YEAR writer with no ECON hooks
    try { assert.equal(other.mergeGuestToAccount(g1, a).merged, true); } finally { other.close(); }
    assert.ok(ctx.attach(), 'ECON attaches after replaying the merge');
    assert.equal(es.stateOf(a).silver, 90, 'A carried at the replay, before any live merge');
    ctx.advance(5000);
    assert.equal(ys.mergeGuestToAccount(g2, a).merged, true); // live
    assert.deepEqual([es.stateOf(g1).silver, es.stateOf(g2).silver], [0, 0]);
    assert.deepEqual(ys.db.prepare("SELECT holder, kind, silver_delta AS wb FROM econ_ledger WHERE kind IN ('merge_out', 'merge_drop', 'merge_in') AND silver_delta != 0 ORDER BY id").all().map((r) => ({ ...r })),
      [{ holder: g1, kind: 'merge_out', wb: -90 }, { holder: a, kind: 'merge_in', wb: 90 }, { holder: g2, kind: 'merge_drop', wb: -7 }]);
    const tab = await ctx.client();
    ctx.hub.conns.get(tab.id).account = { pid: 'R11ORDERPID1', name: 'Merge' };
    assert.equal(await hello(ctx, tab), a);
    assert.equal(tab.econ.silver, 90);
    // Unsupported (no writer in the code does it): a second process merges while ECON is on here. The pending merge is
    // never run out of YEAR's order: the next live merge into that account is refused whole (fail closed).
    const g3 = Number(ys.createGuest('r11-third').id);
    const g4 = Number(ys.createGuest('r11-fourth').id);
    const other2 = openYearStore({ file: dbFile, now: () => ctx.clock });
    try { assert.equal(other2.mergeGuestToAccount(g3, a).merged, true); } finally { other2.close(); }
    assert.throws(() => ys.mergeGuestToAccount(g4, a), /not replayed/);
    assert.equal(ys.db.prepare('SELECT merged_into AS m FROM holders WHERE id = ?').get(g4).m, null, 'the live merge rolled back');
    ctx.econ.close();
    assert.ok(ctx.attach(), 'the next attach replays it');
    assert.deepEqual(ctx.econ.store.pendingMerges(), []);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('an account that already said hello sees an outside merge (ECON off, replayed at attach) on its next econ_hello: pacing, Wolf Bucks, items, starter', async (t) => {
  const dbFile = dbIn(t, 'outside');
  const ctx = await startServer({ yearOpts: { dbFile } });
  try {
    const pid = 'R11OUTSIDE01';
    const first = await ctx.client();
    ctx.hub.conns.get(first.id).account = { pid, name: 'Account' };
    const a = await hello(ctx, first); // this process has seen the account
    const ys = ctx.year.store;
    const es = ctx.econ.store;
    const g = Number(ys.createGuest('r11-outside-guest').id);
    declare(ctx, g, 'math'); // the guest's starter: 100 WB + 2 chests
    es.enrol(g, 'math-1');
    es.fillTasks(g, ctx.clock);
    for (let i = 0; i < 3; i++) {
      const d = es.openTasks(g)[0];
      es.markArrived(g, d.seq, ctx.clock);
      ctx.advance(3100);
      assert.equal(es.claimTask(g, d.seq, ctx.clock).silver, TASK_REWARD.silver);
      if (i < 2) ctx.advance(21_000);
    }
    es.grant(g, 'book.math', 6, { ledgerKind: 'admin', system: true });
    assert.equal(es.counterSell(g, 'book.math', 6, dayOf(ctx)).silver, 48);
    const guestWb = es.stateOf(g).silver;
    const guestItems = es.stateOf(g).items.reduce((n, i) => n + i.qty, 0);
    assert.equal(guestWb, 100 + 3 * TASK_REWARD.silver + 48);
    ctx.econ.close(); // An outside merge is one made while ECON is off; it is replayed at the attach
    const other = openYearStore({ file: dbFile, now: () => ctx.clock });
    try { assert.equal(other.mergeGuestToAccount(g, a).merged, true); } finally { other.close(); }
    assert.ok(ctx.attach());
    const second = await ctx.client();
    ctx.hub.conns.get(second.id).account = { pid, name: 'Account' };
    assert.equal(await hello(ctx, second), a);
    const caps = second.econ.caps;
    assert.deepEqual([caps.bonusLeft, caps.counterLeft], [0, 0], 'the guest\'s claims and books count today');
    assert.ok(caps.taskReadyAt > ctx.clock, 'the 20 s gap runs from the guest\'s last claim');
    assert.deepEqual([es.stateOf(g).silver, es.stateOf(g).items.length], [0, 0], 'nothing left on the retired guest');
    assert.equal(second.econ.silver, guestWb);
    assert.equal(second.econ.items.reduce((n, i) => n + i.qty, 0), guestItems);
    assert.equal(ys.stateOf(a).department, 'math');
    const starter = { ...ys.db.prepare("SELECT COUNT(*) AS n, SUM(silver_delta) AS wb FROM econ_ledger WHERE kind = 'starter' AND holder = ?").get(a) };
    assert.deepEqual(starter, { n: 1, wb: 0 }, 'the guest\'s starter (its 100 arrived with its Wolf Bucks): one marker, no second starter');
    clean(ctx); // no retired_not_empty
  } finally { await ctx.stop(); }
});

for (const cap of ['0', '1']) {
  test(`a session chest that cannot be written fails the session (NO_DAILY_CAP=${cap}): no session, no pass used, no chest; a retry counts`, async () => {
    const ctx = await startServer({ env: { NO_DAILY_CAP: cap, ECON_BOOK_GATE: '1' } });
    try {
      const tab = await ctx.client();
      const a = await hello(ctx, tab);
      declare(ctx, a, 'math');
      const ys = ctx.year.store;
      const es = ctx.econ.store;
      assert.equal(es.enrol(a, 'math-1').ok, true);
      es.grant(a, 'book.math', 1, { ledgerKind: 'admin', system: true });
      assert.equal(es.readBook(a, es.stateOf(a).items.find((i) => i.kind === 'book.math').id, { enrolled: true, sessionsLeft: 4 }).ok, true);
      const logged = [];
      const log0 = ctx.hub.log;
      ctx.hub.log = (ev, data) => { logged.push([ev, data]); return log0?.call(ctx.hub, ev, data); };
      const used0 = ctx.econ.stats.passesUsed;
      ys.db.exec("CREATE TEMP TRIGGER r11_session_chest_error BEFORE INSERT ON econ_ledger WHEN NEW.kind = 'session_chest' BEGIN SELECT RAISE(ABORT, 'one write failed'); END");
      try {
        assert.throws(() => ys.recordCourseSession(a, 'math-1', 0, ctx.clock), /one write failed/);
      } finally { ys.db.exec('DROP TRIGGER r11_session_chest_error'); ctx.hub.log = log0; }
      const sessions = () => count(ctx, 'SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ?', a);
      const chests = () => count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'session_chest' AND holder = ?", a);
      assert.deepEqual([sessions(), es.stateOf(a).passes.math, chests()], [0, 1, 0], 'rolled back: no session, the pass kept, no chest');
      assert.equal(ctx.econ.stats.passesUsed, used0, 'a rolled-back pass is not counted');
      assert.ok(logged.some(([ev, d]) => ev === 'econ_hook_err' && d.where === 'session_chest' && d.failed === 'session'));
      clean(ctx);
      const r = ys.recordCourseSession(a, 'math-1', 0, ctx.clock);
      assert.equal(r.ok, true, r.code);
      assert.deepEqual([sessions(), es.stateOf(a).passes.math ?? 0, chests()], [1, 0, 1], 'the retry: one session, one pass used, one chest');
      assert.equal(ctx.econ.stats.passesUsed, used0 + 1);
      clean(ctx);
    } finally { await ctx.stop(); }
  });
}

test('a guest\'s paid task XP moves with YEAR\'s merge into an account that already said hello (atomically): 20 credited exactly once', async () => {
  const ctx = await startServer();
  try {
    const pid = 'R11XPMOVE001';
    const accountTab = await ctx.client();
    ctx.hub.conns.get(accountTab.id).account = { pid, name: 'Existing' };
    const a = await hello(ctx, accountTab);
    const guestTab = await ctx.client();
    const g = await hello(ctx, guestTab);
    declare(ctx, g, 'math');
    assert.equal((await send(guestTab, { t: 'econ_enrol', courseId: 'math-1' })).ok, true);
    await until(() => guestTab.econ.tasks.length === 3, 8000, 'three tasks');
    await standAtTask(ctx, guestTab, g, 1);
    const ys = ctx.year.store;
    const req = newReq();
    const paid = await send(guestTab, { t: 'econ_task', taskId: 1, req });
    assert.deepEqual([paid.ok, paid.xp], [true, TASK_REWARD.xp]);
    assert.deepEqual(taskDeeds(ctx, g), { keys: [`e:t:${g}:1`], xp: TASK_REWARD.xp }, 'the deed came with the claim');
    const xpA = ys.stateOf(a).totalXp;
    assert.equal(await signIn(ctx, guestTab, pid, g), a);
    assert.deepEqual(taskDeeds(ctx, a), { keys: [`e:t:${g}:1`], xp: TASK_REWARD.xp }, 'moved by YEAR\'s merge');
    guestTab.clear();
    const replay = await send(guestTab, { t: 'econ_task', taskId: 1, req });
    assert.equal(replay.ok, true, 'the guest\'s req answers from its copied result');
    accountTab.send({ t: 'econ_hello' });
    await sleep(60);
    assert.deepEqual(taskDeeds(ctx, a), { keys: [`e:t:${g}:1`], xp: TASK_REWARD.xp }, 'once');
    assert.ok(ys.stateOf(a).totalXp >= xpA, 'YEAR merged the guest\'s XP');
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('the task result\'s silver is the amount credited: near the wallet cap a paid claim answers what fit, 0..25, and the ledger matches', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    declare(ctx, h, 'math');
    const ys = ctx.year.store;
    const es = ctx.econ.store;
    assert.equal(adjust(ys, es, h, { silver: 100_000_000 - 10 - es.stateOf(h).silver }, 'fixture: 10 WB headroom', ctx.clock).ok, true);
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'math-1' })).ok, true);
    await until(() => c.econ.tasks.length === 3, 8000, 'three tasks');
    await standAtTask(ctx, c, h, 1);
    const r = await send(c, { t: 'econ_task', taskId: 1 });
    assert.deepEqual([r.ok, r.silver, r.xp, r.chest], [true, 10, TASK_REWARD.xp, 1]);
    assert.equal(ys.db.prepare("SELECT silver_delta AS v FROM econ_ledger WHERE holder = ? AND kind = 'task_reward'").get(h).v, 10);
    assert.equal(es.stateOf(h).silver, 100_000_000);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('cancel works anywhere (spec 7.1/7.2/9): a seller away from the Market board cancels a listing and gets the book back', async () => {
  const ctx = await startServer({ env: { ECON_MARKET: '1' } });
  try {
    const c = await ctx.client();
    ctx.hub.conns.get(c.id).account = { pid: 'R11CANCEL001', name: 'Owl' };
    const h = await hello(ctx, c);
    const es = ctx.econ.store;
    declare(ctx, h, 'math');
    es.grant(h, 'book.math', 1, { ledgerKind: 'admin', system: true });
    assert.equal(es.enrol(h, 'math-1').ok, true);
    es.fillTasks(h, ctx.clock);
    for (let i = 0; i < 10; i++) { // the market's 10-own-tasks rule
      jump(ctx, 21_000);
      const task = es.openTasks(h)[0];
      es.markArrived(h, task.seq, ctx.clock);
      jump(ctx, 3100);
      assert.equal(es.claimTask(h, task.seq, ctx.clock).ok, true);
    }
    jump(ctx, 49 * 3600_000); // the 48 h account age rule
    await moveAndWalk(c, ctx, MARKET_PLACE.x, MARKET_PLACE.z);
    const l = await send(c, { t: 'econ_mkt_list', itemId: es.stateOf(h).items.find((i) => i.kind === 'book.math').id, qty: 1, unit: 25 });
    assert.equal(l.ok, true, JSON.stringify(l));
    const kc = place('Mathewson-IGT Knowledge Center');
    await moveAndWalk(c, ctx, kc.x, kc.z);
    const r = await send(c, { t: 'econ_mkt_cancel', listingId: l.listingId });
    assert.equal(r.ok, true, r.code);
    assert.equal(es.listingById(l.listingId).state, 'cancelled');
    assert.equal(itemsOf(es.stateOf(h), 'book.math')[0].place, 'bag');
    clean(ctx);
  } finally { await ctx.stop(); }
});

// ---- fault paths (audit): each injects one failure and checks nothing paid is lost or paid twice ----

test('fault: an action that throws after its writes (act) rolls back, answers internal, stores no req; the same req then works once', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    const es = ctx.econ.store;
    es.grant(h, 'chest.book', 1, { ledgerKind: 'admin', system: true });
    const chest = itemsOf(es.stateOf(h), 'chest.book')[0];
    const real = es.openContainerInTx;
    es.openContainerInTx = (...args) => { real(...args); throw new Error('injected after the writes'); };
    const req = newReq();
    let r;
    try { r = await send(c, { t: 'econ_use', itemId: chest.id, req }); } finally { es.openContainerInTx = real; }
    assert.deepEqual([r.ok, r.code], [false, 'internal']);
    assert.equal(qtyOf(es.stateOf(h), 'chest.book'), 1, 'the chest is still there (rolled back)');
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'chest_open'", h), 0);
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_requests WHERE holder = ? AND req_id = ?', h, req), 0);
    c.clear();
    c.send({ t: 'econ_use', itemId: chest.id, req });
    assert.equal((await c.result(req)).ok, true);
    assert.equal(qtyOf(es.stateOf(h), 'chest.book'), 0);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('P2 lock: a settle that fails refuses every econ frame with retired and a hello gets no state; nothing changes; once it can, the same socket\'s next hello settles and gets the state', async () => {
  const ctx = await startServer();
  try {
    const ys = ctx.year.store;
    const es = ctx.econ.store;
    const c = await ctx.client();
    ctx.hub.conns.get(c.id).account = { pid: 'R12LOCK00001', name: 'Lock' };
    const a = Number(ys.account('R12LOCK00001').id);
    declare(ctx, a, 'math');
    assert.equal(es.enrol(a, 'math-1').ok, true);
    adjust(ys, es, a, { silver: 40 }, 'test fixture', ctx.clock);
    // A merge is never a holder debt (G1). The debt here is hygiene: a completion YEAR wrote with no ECON hook
    // (ECON off) leaves the enrolment stale; the settle that removes it fails.
    ys.db.prepare("INSERT INTO course_completions (holder, course_id, dept_id, xp, credits, at) VALUES (?, 'math-1', 'math', 0, 0, ?)").run(a, ctx.clock);
    ys.db.exec("CREATE TEMP TRIGGER r12_lock BEFORE DELETE ON econ_enrol BEGIN SELECT RAISE(ABORT, 'injected settle failure'); END");
    const seqs0 = es.openTasks(a).map((x) => x.seq);
    c.send({ t: 'year_hello' });
    await until(() => c.yearState, 8000, 'year_state');
    await until(() => ctx.year.holderIdOf(ctx.hub.conns.get(c.id)) === a, 8000, 'account');
    c.clear();
    c.send({ t: 'econ_hello' });
    const r = await send(c, { t: 'econ_sort' });
    assert.deepEqual([r.ok, r.code], [false, 'retired']);
    await sleep(60);
    assert.equal(c.inbox.filter((m) => m.t === 'econ_state').length, 0, 'no state while locked');
    assert.deepEqual(es.debtOf(a), { starter: false, welcome: false, enrolled: ['math-1'] });
    assert.deepEqual(es.enrolled(a).map((e) => e.courseId), ['math-1'], 'nothing changed');
    assert.ok(ctx.econ.stats.locked >= 2);
    ys.db.exec('DROP TRIGGER r12_lock');
    c.send({ t: 'econ_hello' });
    await until(() => c.econ, 8000, 'the same socket gets the settled state');
    assert.equal(es.debtOf(a), null);
    assert.deepEqual(es.enrolled(a), []);
    assert.deepEqual(es.openTasks(a).map((x) => x.seq), seqs0, 'no new task from the completed course (G3)');
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('fault: an econ_hello whose transaction throws (its wallet step) answers no state and leaves nothing half done; the next hello does it once', async () => {
  // The launch welcome is the settle's (before any frame is served), so the hello transaction's own steps
  // are the wallet row, the task refill and a no-op welcome; the fault goes into the first of them.
  const ctx = await startServer();
  try {
    const ys = ctx.year.store;
    const c = await ctx.client();
    ctx.hub.conns.get(c.id).account = { pid: 'R12HELLOTX01', name: 'Tx' };
    const a = Number(ys.account('R12HELLOTX01').id);
    const es = ctx.econ.store;
    declare(ctx, a, 'math');
    assert.equal(es.enrol(a, 'math-1').ok, true);
    ys.db.prepare('DELETE FROM econ_tasks WHERE holder = ?').run(a);
    const real = es.ensureWalletInTx;
    es.ensureWalletInTx = () => { throw new Error('injected in the hello transaction'); };
    try {
      c.send({ t: 'year_hello' });
      await until(() => c.yearState, 8000, 'year_state');
      c.clear();
      c.send({ t: 'econ_hello' });
      await sleep(80);
    } finally { es.ensureWalletInTx = real; }
    assert.equal(c.inbox.filter((m) => m.t === 'econ_state').length, 0, 'no state after a failed hello');
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_tasks WHERE holder = ?', a), 0, 'its refill rolled back with it');
    c.send({ t: 'econ_hello' });
    await until(() => c.econ && c.econ.tasks.length === 3, 8000, 'the next hello: the refill, once');
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('fault: a listing expiry that throws (market off) is retried at the next minute; the item comes back once', async () => {
  const ctx = await startServer();
  try {
    const es = ctx.econ.store;
    const a = Number(ctx.year.store.account('R11EXPFAIL01').id);
    es.grant(a, 'book.math', 1, { ledgerKind: 'admin', silver: 1, system: true });
    const l = es.list(a, es.stateOf(a).items[0].id, 1, 10, { sellerName: 'Test' });
    assert.equal(l.ok, true);
    ctx.advance(MARKET.expiryMs + 61_000);
    const real = es.expireDueInTx;
    es.expireDueInTx = () => { throw new Error('injected expiry failure'); };
    try { ctx.hub.tickOnce(); } finally { es.expireDueInTx = real; }
    assert.equal(es.listingById(l.listingId).state, 'open', 'still listed: nothing moved');
    ctx.advance(61_000);
    ctx.hub.tickOnce();
    assert.equal(es.listingById(l.listingId).state, 'expired');
    assert.equal(qtyOf(es.stateOf(a), 'book.math'), 1);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('an attach whose merge replay fails holds ECON off (no hook, YEAR as on main); a sign-in merge and a session meanwhile are unpaid and listed; a retry attaches once the replay is clean, in YEAR\'s order', async () => {
  const ctx = await startServer();
  try {
    const ys = ctx.year.store;
    const a = Number(ys.account('R11MERGEFAIL').id);
    const g1 = Number(ys.createGuest('r11-pending').id);
    const g2 = Number(ys.createGuest('r11-live').id);
    adjust(ys, ctx.econ.store, g1, { silver: 90 }, 'test fixture', ctx.clock);
    adjust(ys, ctx.econ.store, g2, { silver: 7 }, 'test fixture', ctx.clock);
    declare(ctx, a, 'math');
    const wb0 = ctx.econ.store.stateOf(a).silver;
    ctx.econ.close();
    assert.equal(ys.mergeGuestToAccount(g1, a, ctx.clock).merged, true); // ECON off: YEAR alone
    ctx.advance(1000);
    ys.db.exec(`CREATE TEMP TRIGGER r11_merge_fail BEFORE INSERT ON econ_merged WHEN NEW.guest = ${g1} BEGIN SELECT RAISE(ABORT, 'replay failed'); END`);
    const logs = [];
    const log0 = ctx.hub.log;
    ctx.hub.log = (ev, data) => { logs.push({ ev, ...data }); return log0?.call(ctx.hub, ev, data); };
    try {
      assert.equal(ctx.attach(), null, 'held: attachEcon returns null');
    } finally { ctx.hub.log = log0; }
    const held = ctx.hub.econHeld;
    assert.ok(held, 'hub.econHeld');
    assert.deepEqual([held.guestId, held.accountId], [g1, a]);
    assert.equal(ctx.hub.econ ?? null, null, 'no ECON api');
    assert.ok(logs.some((l) => l.ev === 'econ_held' && l.guest === g1), 'logged econ_held');
    // While held YEAR runs as with ECON off: a sign-in merge is YEAR's alone; a session pays no chest.
    ctx.advance(1000);
    assert.equal(ys.mergeGuestToAccount(g2, a, ctx.clock).merged, true);
    ctx.advance(DAY);
    assert.equal(ys.recordCourseSession(a, 'math-1', 0, ctx.clock).ok, true);
    assert.equal(held.retry(), null, 'the replay still fails: still held');
    assert.equal(held.attempts, 1);
    assert.equal(ctx.hub.econHeld, held);
    ys.db.exec('DROP TRIGGER r11_merge_fail');
    ctx.advance(1000);
    const api = held.retry();
    assert.ok(api, 'the retry attached');
    ctx.econ = api;
    assert.equal(ctx.hub.econHeld ?? null, null, 'no longer held');
    assert.equal(ctx.hub.econ, api);
    const es = api.store;
    assert.deepEqual(es.pendingMerges(), []);
    assert.deepEqual([es.stateOf(a).silver - wb0, es.stateOf(g1).silver, es.stateOf(g2).silver], [90, 0, 0], 'replayed in YEAR\'s order: g1 carried, g2 dropped');
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'lesson_books'", a), 0, 'the held session is unpaid');
    const u = es.ungranted();
    assert.equal(u.held.windows.length, 1, 'the held window is listed');
    assert.ok(u.held.windows[0].from < u.held.windows[0].to);
    assert.ok(u.held.windows[0].reason.startsWith('replay'), 'with its reason');
    assert.equal(u.held.sessions, undefined, 'J6: windows only, never the sessions in them');
    // After the attach everything is live: the next session pays its lesson books.
    ctx.advance(DAY);
    assert.equal(ys.recordCourseSession(a, 'math-1', 0, ctx.clock).ok, true);
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'lesson_books'", a), 1);
    clean(ctx);
  } finally { await ctx.stop(); }
});

// ---- An econ_* frame right after a sign-in, sign-out or account switch, real chat auth path ----

/** The real chat module with sign-in (AUTH_DEV_ECHO), YEAR + ECON booted as server/index.js does; the hub's own tick
 * timer is stopped, so YEAR applies an account change only on its own next frame or on ctx.hub.tickOnce(). */
async function startAuthServer(t, env = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'econ-r11-auth-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let clock = T0;
  const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', QUIET: '1', DATA_DIR: dir, AUTH_ENABLED: '1', AUTH_DEV_ECHO: '1', MAIL_MODE: 'dev', AMBIENT_CHAT: '0' });
  const srv = await createPresenceServer(cfg, { huntModule: false, ambientModule: false, simModule: false, now: () => clock });
  clearInterval(srv.hub._tickTimer);
  assert.ok(srv.hub.chat, 'the real chat module is loaded');
  const { year, econ } = bootYearEcon(srv.hub, { ...cfg.env, YEAR_ENABLED: '1', ECON_ENABLED: '1', ...env }, {
    yearOpts: { force: true, dbFile: path.join(dir, 'year.sqlite'), campus: yearCampus, now: () => clock, classDurationMs: 0, classCooldownMs: 0 },
    econOpts: { now: () => clock },
  });
  const ctx = {
    srv, hub: srv.hub, year, econ, clients: [],
    get clock() { return clock; },
    advance(ms) { clock += ms; },
    /** ECON attaches again (replaying ECON-off merges first), as a restart does. */
    attach() { ctx.econ = attachEcon(srv.hub, { ...cfg.env, YEAR_ENABLED: '1', ECON_ENABLED: '1', ...env }, { now: () => clock }); return ctx.econ; },
    async client(opts) { const c = await connectClient(srv.url, LOOK, opts); ctx.clients.push(c); return c; },
    async stop() { for (const c of ctx.clients) await c.close(); srv.hub.econHeld?.stop?.(); ctx.econ?.close(); year?.close(); await srv.stop(); },
  };
  sendCtx = ctx;
  return ctx;
}

/** Chat sign-in over the socket (auth_start, then auth_code with the echoed code); YEAR has not applied it yet. */
async function chatSignIn(c, email) {
  c.send({ t: 'auth_start', email, terms: TERMS_VERSION, age: true });
  const sent = await until(() => c.inbox.find((m) => m.t === 'auth' && (m.state === 'code_sent' || m.state === 'error') && !m.seen && (m.seen = true) && m), 8000, 'code_sent');
  assert.equal(sent.state, 'code_sent', JSON.stringify(sent));
  c.send({ t: 'auth_code', email, code: sent.code, terms: TERMS_VERSION, age: true });
  const ok = await until(() => c.inbox.find((m) => m.t === 'auth' && (m.state === 'signed_in' || m.state === 'error') && !m.seen && (m.seen = true) && m), 8000, 'signed_in');
  assert.equal(ok.state, 'signed_in', JSON.stringify(ok));
  return ok;
}

/** Sign the socket in through chat and let YEAR apply it (one tick); returns the account holder id. */
async function signedIn(ctx, c, email) {
  const ok = await chatSignIn(c, email);
  ctx.hub.tickOnce();
  const conn = ctx.hub.conns.get(c.id);
  const a = await until(() => { const id = ctx.year.holderIdOf(conn); return id && ctx.year.store.stateOf(id)?.kind === 'account' && id; }, 8000, 'account holder');
  c.send({ t: 'econ_hello' });
  await until(() => c.econ, 8000, 'econ_state');
  return { a, pid: ok.account.pid };
}

test('N1: sign-out then an immediate econ_destroy / econ_use / econ_task / econ_mkt_buy / econ_hello: nothing touches the signed-out account', async (t) => {
  const ctx = await startAuthServer(t, { ECON_MARKET: '1' });
  try {
    const ys = ctx.year.store;
    const es = ctx.econ.store;
    const c = await ctx.client();
    await hello(ctx, c);
    const { a } = await signedIn(ctx, c, 'r11.logout@unr.edu');
    es.grant(a, 'book.math', 2, { ledgerKind: 'admin', silver: 500, system: true });
    es.grant(a, 'chest.book', 1, { ledgerKind: 'admin', system: true });
    const seller = Number(ys.account('R11SELLER001').id);
    es.grant(seller, 'book.cse', 1, { ledgerKind: 'admin', silver: 5, system: true });
    const l = es.list(seller, es.stateOf(seller).items[0].id, 1, 20, { sellerName: 'Seller' });
    assert.equal(l.ok, true);
    const book = itemsOf(es.stateOf(a), 'book.math')[0];
    const chest = itemsOf(es.stateOf(a), 'chest.book')[0];
    const before = JSON.stringify(es.stateOf(a));
    // v1: an @unr.edu sign-in also has the UNR welcome (100 Wolf Bucks, once).
    await until(() => c.econ?.silver === 500 + UNR_WELCOME_SILVER && c.econ.items.length === 2, 8000, 'the grants are pushed while signed in');
    await sleep(60);
    c.clear();
    // Chat signs the socket out at once; YEAR re-binds only on its next frame or tick. The ECON frames come right after.
    const reqs = [newReq(), newReq(), newReq(), newReq()];
    c.send({ t: 'auth_logout' });
    c.send({ t: 'econ_destroy', req: reqs[0], itemId: book.id, qty: 1 });
    c.send({ t: 'econ_use', req: reqs[1], itemId: chest.id });
    c.send({ t: 'econ_task', req: reqs[2], taskId: 1 });
    c.send({ t: 'econ_mkt_buy', req: reqs[3], listingId: l.listingId, qty: 1, expectUnit: 20 });
    c.send({ t: 'econ_hello' });
    for (const r of reqs) assert.deepEqual([(await c.result(r)).ok, (await c.result(r)).code], [false, 'retired'], r);
    await until(() => c.inbox.some((m) => m.t === 'auth' && m.state === 'signed_out'), 8000, 'signed_out');
    assert.equal(JSON.stringify(es.stateOf(a)), before, 'the signed-out account is exactly as it was');
    // A change to the account now (YEAR's starter hook pushes its state) does not reach the signed-out socket.
    declare(ctx, a, 'math');
    await sleep(60);
    assert.ok(es.stateOf(a).rev > JSON.parse(before).rev, 'the starter changed the account (and pushed)');
    assert.equal(c.inbox.filter((m) => m.t === 'econ_state').length, 0, 'no econ_state of the signed-out account on this socket');
    assert.equal(es.listingById(l.listingId).state, 'open', 'nothing bought');
    assert.ok(ctx.econ.stats.staleHolder >= 4);
    // YEAR applies the sign-out: a fresh guest; the same frames now act on it (and find nothing of the account's).
    ctx.hub.tickOnce();
    const g = await until(() => { const id = ctx.year.holderIdOf(ctx.hub.conns.get(c.id)); return id && id !== a && id; }, 8000, 'fresh guest');
    assert.equal(ys.stateOf(g).kind, 'guest');
    const r = await send(c, { t: 'econ_destroy', itemId: book.id, qty: 1 });
    assert.deepEqual([r.ok, r.code], [false, 'no_item']);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('N1: a guest signs in, then an immediate econ frame: refused until YEAR applies the sign-in, then it acts on the account', async (t) => {
  const ctx = await startAuthServer(t);
  try {
    const es = ctx.econ.store;
    const c = await ctx.client();
    const g = await hello(ctx, c);
    es.grant(g, 'book.math', 1, { ledgerKind: 'admin', system: true });
    const book = itemsOf(es.stateOf(g), 'book.math')[0];
    await chatSignIn(c, 'r11.signin@unr.edu'); // YEAR has not applied it yet
    const req = newReq();
    c.send({ t: 'econ_destroy', req, itemId: book.id, qty: 1 });
    const r = await c.result(req);
    assert.deepEqual([r.ok, r.code], [false, 'retired']);
    assert.equal(qtyOf(es.stateOf(g), 'book.math'), 1, 'the guest\'s book is untouched');
    ctx.hub.tickOnce(); // YEAR: account attached, guest merged
    const a = await until(() => { const id = ctx.year.holderIdOf(ctx.hub.conns.get(c.id)); return id && id !== g && id; }, 8000, 'account');
    assert.equal(qtyOf(es.stateOf(a), 'book.math'), 1, 'the book arrived with the merge');
    const moved = itemsOf(es.stateOf(a), 'book.math')[0];
    const ok = await send(c, { t: 'econ_destroy', itemId: moved.id, qty: 1 });
    assert.equal(ok.ok, true, ok.code);
    assert.equal(qtyOf(es.stateOf(a), 'book.math'), 0);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('N1: an account switch (B, then A) on one socket, then an immediate econ_destroy: B\'s item is untouched; after YEAR applies it the frame acts on A', async (t) => {
  const ctx = await startAuthServer(t);
  try {
    const es = ctx.econ.store;
    const c = await ctx.client();
    await hello(ctx, c);
    const { a: b } = await signedIn(ctx, c, 'r11.bee@unr.edu');
    es.grant(b, 'book.math', 1, { ledgerKind: 'admin', system: true });
    const bBook = itemsOf(es.stateOf(b), 'book.math')[0];
    await chatSignIn(c, 'r11.ay@unr.edu'); // chat now says A; YEAR still has B
    const req = newReq();
    c.send({ t: 'econ_destroy', req, itemId: bBook.id, qty: 1 });
    const r = await c.result(req);
    assert.deepEqual([r.ok, r.code], [false, 'retired']);
    assert.equal(qtyOf(es.stateOf(b), 'book.math'), 1, 'B keeps its book');
    ctx.hub.tickOnce();
    const a = await until(() => { const id = ctx.year.holderIdOf(ctx.hub.conns.get(c.id)); return id && id !== b && id; }, 8000, 'account A');
    assert.equal(ctx.year.store.stateOf(a).kind, 'account');
    const again = await send(c, { t: 'econ_destroy', itemId: bBook.id, qty: 1 });
    assert.deepEqual([again.ok, again.code], [false, 'no_item'], 'A has no such item; B\'s is never reachable from this socket');
    assert.equal(qtyOf(es.stateOf(b), 'book.math'), 1);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('A says hello; G\'s claim whose deed cannot be written pays nothing; G merges into A before the tick; tick; A hellos: nothing is owed and nothing is lost; a paid claim of a second guest arrives with its deed once', async () => {
  const ctx = await startServer();
  try {
    const pid = 'R11NEONN2001';
    const at = await ctx.client();
    ctx.hub.conns.get(at.id).account = { pid, name: 'A' };
    const a = await hello(ctx, at);
    const gt = await ctx.client();
    const g = await hello(ctx, gt);
    declare(ctx, g, 'math');
    assert.equal((await send(gt, { t: 'econ_enrol', courseId: 'math-1' })).ok, true);
    await until(() => gt.econ.tasks.length === 3, 8000, 'three tasks');
    await standAtTask(ctx, gt, g, 1);
    const ys = ctx.year.store;
    const es = ctx.econ.store;
    const real = ys.grantDeedInTx;
    ys.grantDeedInTx = () => { throw new Error('injected'); };
    try {
      const r = await send(gt, { t: 'econ_task', taskId: 1 });
      assert.deepEqual([r.ok, r.code], [false, 'internal']);
      assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'task_reward'", g), 0, 'not paid');
      ys.mergeGuestToAccount(g, a, ctx.clock); // the merge, before any tick
    } finally { ys.grantDeedInTx = real; }
    ctx.advance(1000);
    ctx.hub.tickOnce();
    at.send({ t: 'econ_hello' });
    await sleep(60);
    assert.deepEqual(taskDeeds(ctx, a), { keys: [], xp: 0 });
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'task_reward'"), 0, 'no paid claim anywhere without its deed');
    // A second guest with a paid claim: its deed is on the guest at once and YEAR's merge moves it.
    const g2t = await ctx.client();
    const g2 = await hello(ctx, g2t);
    declare(ctx, g2, 'math');
    assert.equal((await send(g2t, { t: 'econ_enrol', courseId: 'math-1' })).ok, true);
    await until(() => g2t.econ.tasks.length === 3, 8000, 'three tasks');
    await standAtTask(ctx, g2t, g2, 1);
    assert.equal((await send(g2t, { t: 'econ_task', taskId: 1 })).xp, TASK_REWARD.xp);
    ys.mergeGuestToAccount(g2, a, ctx.clock);
    at.send({ t: 'econ_hello' });
    await sleep(60);
    assert.deepEqual(taskDeeds(ctx, a), { keys: [`e:t:${g2}:1`], xp: TASK_REWARD.xp });
    assert.equal(es.debtOf(a), null);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('N2: an offline merge (another writer while ECON is off) moves a paid claim\'s deed with YEAR; the attach replays the ECON side; credited once', async (t) => {
  const dbFile = dbIn(t, 'n2off');
  const ctx = await startServer({ yearOpts: { dbFile } });
  try {
    const gt = await ctx.client();
    const g = await hello(ctx, gt);
    declare(ctx, g, 'math');
    assert.equal((await send(gt, { t: 'econ_enrol', courseId: 'math-1' })).ok, true);
    await until(() => gt.econ.tasks.length === 3, 8000, 'three tasks');
    await standAtTask(ctx, gt, g, 1);
    const ys = ctx.year.store;
    assert.equal((await send(gt, { t: 'econ_task', taskId: 1 })).xp, TASK_REWARD.xp);
    const a = Number(ys.account('R11OFFXP0001').id);
    ctx.econ.close(); // ECON is off for the outside merge and replays it when it attaches
    const other = openYearStore({ file: dbFile, now: () => ctx.clock });
    try { assert.equal(other.mergeGuestToAccount(g, a, ctx.clock).merged, true); } finally { other.close(); }
    assert.ok(ctx.attach());
    const at = await ctx.client();
    ctx.hub.conns.get(at.id).account = { pid: 'R11OFFXP0001', name: 'A' };
    assert.equal(await hello(ctx, at), a);
    assert.deepEqual(taskDeeds(ctx, a), { keys: [`e:t:${g}:1`], xp: TASK_REWARD.xp });
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_merged WHERE guest = ?', g), 1, 'the ECON side replayed at the attach');
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('fault: checks that pay nothing fail closed: canStudy throws (visitor), the gate read throws (internal, no class), the invariant check throws (check_failed, read-only), a tick step throws (retried next tick)', async () => {
  const ctx = await startServer({ env: { ECON_BOOK_GATE: '1' } });
  try {
    const es = ctx.econ.store;
    const realAuth = ctx.hub.auth;
    const c = await ctx.client();
    const h = await hello(ctx, c);
    declare(ctx, h, 'math');
    assert.equal(c.econ.student, true);
    ctx.hub.auth = { canStudy: () => { throw new Error('auth down'); } }; // (YEAR's own reads of it are YEAR's)
    c.send({ t: 'econ_hello' });
    await until(() => c.econ.student === false, 8000, 'a broken student check is a visitor');
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'math-1' })).code, 'visitor');
    ctx.hub.auth = realAuth;
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'math-1' })).ok, true);
    // The book gate's read throws: YEAR is told internal and starts no class; nothing is written.
    const math = yearCampus.departments.get('math');
    await moveAndWalk(c, ctx, math.x, math.z);
    const realEnrolled = es.enrolled;
    es.enrolled = () => { throw new Error('injected gate read'); };
    try {
      c.clear();
      c.send({ t: 'year_class_start', deptId: 'math' });
      const e = await until(() => c.find((m) => m.t === 'year_err'), 8000, 'year_err');
      assert.equal(e.code, 'internal');
      assert.equal(ctx.year.store.stateOf(h).courseSessions['math-1']?.count || 0, 0, 'no class');
    } finally { es.enrolled = realEnrolled; }
    // The invariant check throws: reported as check_failed and the market goes read-only.
    const realCheck = es.checkInvariants;
    es.checkInvariants = () => { throw new Error('injected check'); };
    try {
      assert.deepEqual(ctx.econ.checkInvariants().map((p) => p.type), ['check_failed']);
      assert.equal(ctx.econ.marketReadonly, true);
    } finally { es.checkInvariants = realCheck; }
    // A tick step (task arrival) that throws is logged; the next tick marks the arrival.
    await until(() => c.econ.tasks.length === 3, 8000, 'three tasks');
    const realArrive = es.markArrivedInTx;
    es.markArrivedInTx = () => { throw new Error('injected arrival'); };
    try {
      await standAtTask(ctx, c, h, 1).catch(() => {}); // may wait for an arrival that the patched step cannot write
    } finally { es.markArrivedInTx = realArrive; }
    ctx.advance(1000);
    ctx.hub.tickOnce();
    assert.ok(ctx.econ.store.openTasks(h).find((d) => d.seq === 1).arrivedAt != null, 'the next tick marked the arrival');
    clean(ctx);
  } finally { await ctx.stop(); }
});

// ---- receipts, deeds and merge order ----

const r12Course = courseById('math-1');
/** Every session of math-1 on the holder's clock (NO_DAILY_CAP=1), then the 20th book; a retry resumes where a fault rolled back. */
function r12Graduate(ctx, holder) {
  const ys = ctx.year.store;
  ys.grantDeed(holder, 'q:' + r12Course.questId, 0, 0, ctx.clock);
  const done0 = ys.stateOf(holder).courseSessions?.[r12Course.id]?.count || 0; // a retry resumes after the counted lessons
  for (let i = done0; i < r12Course.sessionsRequired && !ys.stateOf(holder).coursesCompleted.includes(r12Course.id); i++) {
    if (i === r12Course.sessionsRequired - 1) booksBeforeLast(ys.db, holder, r12Course.id);
    assert.ok(ys.recordCourseSession(holder, r12Course.id, 0, ctx.clock).ok);
  }
  if (!ys.stateOf(holder).coursesCompleted.includes(r12Course.id)) passByRead(ys, ctx.econ?.store, holder, r12Course.id, ctx.clock);
  assert.ok(ys.stateOf(holder).coursesCompleted.includes(r12Course.id));
}
const r12Award = (ctx, holder) => ({ ...ctx.year.store.db.prepare(`SELECT count(*) AS rows, coalesce(sum(silver_delta),0) AS wb,
  coalesce(sum(qty_delta),0) AS boxes FROM econ_ledger WHERE holder = ? AND kind = 'course_reward' AND note = ?`).get(holder, r12Course.id) });
/** econ_hello and wait for econ_cfg + econ_state (a locked holder gets no state: pass { expectState: false }). */
async function r12Hello(ctx, tab, { expectState = true } = {}) {
  jump(ctx, 2000);
  tab.clear();
  tab.send({ t: 'econ_hello' });
  if (expectState) return until(() => tab.find((m) => m.t === 'econ_state'), 8000, 'econ_state');
  await sleep(80);
  return tab.find((m) => m.t === 'econ_state') || null;
}
const r12Trigger = (ctx, sql) => ctx.year.store.db.exec(`CREATE TEMP TRIGGER r12_fixture ${sql}`);
const r12Untrigger = (ctx) => ctx.year.store.db.exec('DROP TRIGGER IF EXISTS r12_fixture');
/**
 * A holder debt that is not a merge (G1: merges never are). A completion YEAR wrote with no ECON hook (ECON
 * off) of a course the holder is enrolled in: the enrolment is stale and the settle removes it. `fault` makes that
 * settle fail (the lock) until r12Untrigger.
 */
function r21StaleEnrol(ctx, holder, courseId = 'math-1', { fault = false } = {}) {
  const ys = ctx.year.store;
  const c = courseById(courseId);
  ys.db.prepare('INSERT OR IGNORE INTO econ_enrol (holder, course_id, at) VALUES (?, ?, ?)').run(holder, courseId, ctx.clock);
  ys.db.prepare('INSERT INTO course_completions (holder, course_id, dept_id, xp, credits, at) VALUES (?, ?, ?, 0, 0, ?)').run(holder, courseId, c.deptId, ctx.clock);
  if (fault) r12Trigger(ctx, `BEFORE DELETE ON econ_enrol WHEN OLD.holder = ${holder} BEGIN SELECT RAISE(ABORT, 'injected settle failure'); END`);
  assert.deepEqual(ctx.econ.store.debtOf(holder)?.enrolled, [courseId]);
}
/**
 * A merge made while ECON is off (a second YEAR writer), then ECON attaches again, replaying it first.
 * With `fault`, the replay fails once: the attach is held (hub.econHeld) and a retry attaches after the fault is gone.
 * -> the attached store
 */
function r21OffMerge(ctx, file, g, a, { fault = false, yearOpts = {}, before = null } = {}) {
  ctx.econ?.close();
  ctx.econ = null;
  const other = openYearStore({ file, now: () => ctx.clock, ...yearOpts });
  try { assert.ok(other.mergeGuestToAccount(g, a).merged); } finally { other.close(); }
  if (fault) {
    r12Trigger(ctx, "BEFORE INSERT ON econ_merged BEGIN SELECT RAISE(ABORT, 'transient write error'); END");
    assert.equal(ctx.attach(), null, 'held');
    assert.ok(ctx.hub.econHeld, 'hub.econHeld');
    before?.();
    r12Untrigger(ctx);
    ctx.econ = ctx.hub.econHeld.retry();
  } else {
    ctx.attach();
  }
  assert.ok(ctx.econ, 'attached');
  assert.deepEqual(ctx.econ.store.pendingMerges(), []);
  return ctx.econ.store;
}

for (const pending of [false, true]) {
  test(`a completion a dropped guest's merge brings is carried, never paid; the report lists it, earlier merge pending=${pending}`, async (t) => {
    const file = dbIn(t, `awards${pending}`);
    const ctx = await startServer({ env: { NO_DAILY_CAP: '1' }, yearOpts: { dbFile: file } });
    try {
      const ys = ctx.year.store;
      let es = ctx.econ.store;
      const a = Number(ys.account('student').id);
      const g1 = Number(ys.createGuest('first').id);
      const g2 = Number(ys.createGuest('second').id);
      assert.ok(es.grant(g1, 'book.math', 1, { system: true, ledgerKind: 'admin' }).ok);
      r12Graduate(ctx, g2);
      assert.deepEqual(r12Award(ctx, g2), { rows: 1, wb: 100, boxes: 1 });
      if (pending) {
        // The earlier merge was made while ECON was off and is replayed at the attach.
        es = r21OffMerge(ctx, file, g1, a, { yearOpts: { noDailyCap: true } });
      } else {
        assert.ok(ys.mergeGuestToAccount(g1, a).merged);
      }
      jump(ctx, 4000);
      assert.ok(ys.mergeGuestToAccount(g2, a).merged);
      assert.ok(ys.stateOf(a).coursesCompleted.includes(r12Course.id));
      const tab = await ctx.client();
      ctx.hub.conns.get(tab.id).account = { pid: 'student' };
      assert.equal(await hello(ctx, tab), a);
      await r12Hello(ctx, tab);
      // Merges carry, they do not derive. The account's math-1 came with g2's (dropped) merge: no grant, by
      // either order; g2's own reward went with its dropped assets. `econ report` lists the completion.
      assert.deepEqual(r12Award(ctx, a), { rows: 0, wb: 0, boxes: 0 });
      assert.ok(es.ungranted().courses.some((r) => r.holder === a && r.courseId === r12Course.id));
      clean(ctx);
    } finally { await ctx.stop(); }
  });
}

test('a course reward that fails with the clock set back fails the completing read; done again, it pays once', async () => {
  const ctx = await startServer({ env: { NO_DAILY_CAP: '1' } });
  try {
    const tab = await ctx.client();
    const h = await hello(ctx, tab);
    declare(ctx, h, 'cse');
    jump(ctx, -3_600_000);
    const es = ctx.econ.store;
    const original = es.courseRewardInTx;
    es.courseRewardInTx = () => { throw new Error('transient storage fault'); };
    try { r12Graduate(ctx, h); } catch { /* the completing read rolled back */ } finally { es.courseRewardInTx = original; }
    jump(ctx, 7_200_000);
    if (!ctx.year.store.stateOf(h).coursesCompleted.includes(r12Course.id)) r12Graduate(ctx, h);
    await r12Hello(ctx, tab);
    await r12Hello(ctx, tab);
    assert.deepEqual(r12Award(ctx, h), { rows: 1, wb: 100, boxes: 1 });
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('a course completed while ECON was off, with the clock set back before the launch time, is not paid at the next hello; the report lists it (no timestamps either way)', async () => {
  const ctx = await startServer({ env: { NO_DAILY_CAP: '1' } });
  try {
    const tab = await ctx.client();
    ctx.hub.conns.get(tab.id).account = { pid: 'R12CLOCKBACK', name: 'Clock' };
    const h = await hello(ctx, tab);
    declare(ctx, h, 'cse');
    ctx.econ.close(); // ECON off: YEAR runs with no hooks
    ctx.econ = null;
    jump(ctx, -3_600_000); // before econ_launch_at
    r12Graduate(ctx, h);
    assert.deepEqual(r12Award(ctx, h), { rows: 0, wb: 0, boxes: 0 });
    jump(ctx, 7_200_000);
    ctx.attach();
    const tab2 = await ctx.client();
    ctx.hub.conns.get(tab2.id).account = { pid: 'R12CLOCKBACK', name: 'Clock' };
    assert.equal(await hello(ctx, tab2), h);
    await r12Hello(ctx, tab2);
    // ECON pays only for what it sees; the completion is listed for an operator, whatever the clock said.
    assert.deepEqual(r12Award(ctx, h), { rows: 0, wb: 0, boxes: 0 });
    assert.deepEqual(ctx.econ.store.ungranted().courses.filter((r) => r.holder === h).map((r) => r.courseId), [r12Course.id]);
    clean(ctx);
  } finally { await ctx.stop(); }
});

for (const fault of [false, true]) {
  test(`XP after an offline merge, with a transient deed / target-read failure=${fault}: the account is credited 20 for every paid claim`, async (t) => {
    const file = dbIn(t, `xprep${fault}`);
    const ctx = await startServer({ yearOpts: { dbFile: file } });
    try {
      const ys = ctx.year.store;
      const es = ctx.econ.store;
      const accountTab = await ctx.client();
      ctx.hub.conns.get(accountTab.id).account = { pid: 'returning-student' };
      const a = await hello(ctx, accountTab);
      const guestTab = await ctx.client();
      const g = await hello(ctx, guestTab);
      declare(ctx, g, 'math');
      assert.ok((await send(guestTab, { t: 'econ_enrol', courseId: 'math-1' })).ok);
      await standAtTask(ctx, guestTab, g, 1);
      let once = fault ? 1 : 0;
      const realDeed = ys.grantDeed;
      const realDeedInTx = ys.grantDeedInTx;
      ys.grantDeed = (...args) => { if (String(args[1]).startsWith('e:t:') && once-- > 0) throw new Error('transient grant error'); return realDeed.apply(ys, args); };
      ys.grantDeedInTx = (...args) => { if (String(args[1]).startsWith('e:t:') && once-- > 0) throw new Error('transient grant error'); return realDeedInTx.apply(ys, args); };
      try { await send(guestTab, { t: 'econ_task', taskId: 1 }); } finally { ys.grantDeed = realDeed; ys.grantDeedInTx = realDeedInTx; }
      // No tick before the merge. A failed deed fails the claim whole, so the same task is
      // claimed again here; on the old head the claim had already been paid and this retry is refused.
      await send(guestTab, { t: 'econ_task', taskId: 1 });
      const other = openYearStore({ file, now: () => ctx.clock });
      try { assert.ok(other.mergeGuestToAccount(g, a).merged); } finally { other.close(); }
      const read = es.liveTargetOf;
      if (fault && typeof read === 'function') es.liveTargetOf = (holder) => { if (holder === g) throw new Error('temporary read failure'); return read(holder); };
      try { jump(ctx, 1200); ctx.hub.tickOnce(); } finally { if (typeof read === 'function') es.liveTargetOf = read; }
      for (let i = 0; i < 3; i++) { jump(ctx, 1200); ctx.hub.tickOnce(); }
      const otherTab = await ctx.client();
      ctx.hub.conns.get(otherTab.id).account = { pid: 'returning-student' };
      assert.equal(await hello(ctx, otherTab), a);
      await r12Hello(ctx, otherTab);
      const paid = count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder IN (?, ?) AND kind = 'task_reward' AND instr(note, ' e:t:') > 0", g, a);
      assert.ok(paid >= 1);
      assert.equal(taskDeeds(ctx, a).xp, paid * TASK_REWARD.xp, 'every paid claim has its 20 XP on the account');
      clean(ctx);
    } finally { await ctx.stop(); }
  });
}

for (const interrupted of [false, true]) {
  test(`after an interrupted pending merge the account's own welcome is paid once and the guest's arrives once, interrupted=${interrupted}`, async (t) => {
    const file = dbIn(t, `welcome${interrupted}`);
    const ctx = await startServer({ attach: false, yearOpts: { dbFile: file } });
    try {
      const ys = ctx.year.store;
      const a = Number(ys.account('alum').id);
      const g = Number(ys.createGuest('former-guest').id);
      jump(ctx, 1000);
      ctx.attach();
      assert.equal(ctx.econ.store.welcome(g).silver, 100);
      const c = await ctx.client();
      ctx.hub.conns.get(c.id).account = { pid: 'alum' };
      let heldHello = null;
      // The merge is made while ECON is off; an interrupted replay holds ECON off (the account's tab gets
      // no econ state at all) until a retry attaches.
      const es = r21OffMerge(ctx, file, g, a, {
        fault: interrupted,
        before: () => { heldHello = true; },
      });
      c.send({ t: 'year_hello' });
      await until(() => ctx.year.holderIdOf(ctx.hub.conns.get(c.id)) === a, 8000, 'account');
      assert.equal(heldHello ?? interrupted, interrupted);
      await r12Hello(ctx, c);
      assert.equal(es.stateOf(a).silver, 200, 'the account\'s own welcome (a launch-time holder) and the carried guest\'s, each once');
      assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'welcome'", a), 1);
      clean(ctx);
    } finally { await ctx.stop(); }
  });
}

test('an account sees the pacing and paid items of an outside merge after an interrupted replay (ECON held, then a retry)', async (t) => {
  const file = dbIn(t, 'pacing');
  const ctx = await startServer({ env: { NO_DAILY_CAP: '1', ADVISOR_ENABLED: '1' }, yearOpts: { dbFile: file } });
  try {
    const client = await ctx.client();
    const pid = 'review-pacing';
    ctx.hub.conns.get(client.id).account = { pid, name: 'Account' };
    const a = await hello(ctx, client);
    const ys = ctx.year.store;
    const es = ctx.econ.store;
    const g = Number(ys.createGuest('review-pacing-guest').id);
    declare(ctx, g, 'math');
    es.enrol(g, 'math-1');
    es.fillTasks(g, ctx.clock);
    for (let i = 0; i < 3; i++) {
      const d = es.openTasks(g)[0];
      es.markArrived(g, d.seq, ctx.clock);
      ctx.advance(3100);
      assert.equal(es.claimTask(g, d.seq, ctx.clock).silver, 25);
      if (i < 2) ctx.advance(21000);
    }
    es.grant(g, 'book.math', 6, { ledgerKind: 'admin', system: true });
    assert.equal(es.counterSell(g, 'book.math', 6, renoDayKey(ctx.clock)).silver, 48);
    const second = await ctx.client();
    ctx.hub.conns.get(second.id).account = { pid, name: 'Account' };
    let heldState;
    r21OffMerge(ctx, file, g, a, {
      fault: true,
      before: () => {
        // While held ECON is off: no hook, no econ frame is answered (the hub's econ handler is gone), no state.
        heldState = ctx.hub.econ ?? null;
      },
    });
    assert.equal(heldState, null, 'no ECON while held');
    second.send({ t: 'year_hello' });
    await until(() => ctx.year.holderIdOf(ctx.hub.conns.get(second.id)) === a, 8000, 'account');
    const st = await r12Hello(ctx, second);
    assert.deepEqual([st.caps.bonusLeft, st.caps.counterLeft], [0, 0]);
    assert.equal(es.stateOf(g).silver, 0, 'the guest is empty');
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('each appearance recipient is checked before its look is changed', async () => {
  const ctx = await startServer();
  try {
    const c1 = await ctx.client();
    const h = await hello(ctx, c1);
    const c2 = await ctx.client();
    assert.equal(await hello(ctx, c2, c1.yearToken), h);
    const es = ctx.econ.store;
    const kind = 'wear.top.truckee-flannel';
    assert.ok(es.grant(h, kind, 1, { system: true, ledgerKind: 'admin' }).ok);
    const item = es.stateOf(h).items.find((i) => i.kind === kind);
    const year = ctx.year;
    const list = year.connsOfHolder;
    const idOf = year.holderIdOf;
    const look = ctx.hub.setLook;
    const checked = new Set();
    const observations = [];
    year.connsOfHolder = (...args) => { checked.clear(); return list.apply(year, args); };
    year.holderIdOf = (conn) => { checked.add(conn.id); return idOf.call(year, conn); };
    ctx.hub.setLook = (conn, value) => { observations.push(checked.has(conn.id)); return look.call(ctx.hub, conn, value); };
    try {
      assert.ok((await send(c1, { t: 'econ_use', itemId: item.id })).ok);
      assert.ok((await send(c1, { t: 'econ_unwear', wearSlot: 'top' })).ok);
    } finally { year.connsOfHolder = list; year.holderIdOf = idOf; ctx.hub.setLook = look; }
    assert.deepEqual(observations, [true, true, true, true]);
    clean(ctx);
  } finally { await ctx.stop(); }
});

for (const interrupted of [false, true]) {
  test(`a pre-gate course keeps its free sessions on the first rollout, interrupted=${interrupted}; an interrupted pass holds the attach and the retry takes the pass and the gate together`, async () => {
    const ctx = await startServer({ attach: false, env: { ECON_BOOK_GATE: '1', NO_DAILY_CAP: '1' } });
    try {
      const ys = ctx.year.store;
      const acc = Number(ys.account('alum').id);
      declare(ctx, acc, 'math');
      assert.ok(ys.recordCourseSession(acc, 'math-1', 0, ctx.clock).ok);
      openEconStore({ yearStore: ys, now: () => ctx.clock });
      if (interrupted) r12Trigger(ctx, "BEFORE INSERT ON econ_grandfather BEGIN SELECT RAISE(ABORT, 'interrupted enrollment'); END");
      ctx.attach();
      const gateAt = () => ys.db.prepare("SELECT v FROM econ_meta WHERE k = 'gate_on_at'").get()?.v ?? null;
      if (interrupted) {
        // The pass is the attach's last step (J4): it failed, so the attach holds and nothing of it is written.
        assert.equal(ctx.econ, null, 'held');
        assert.ok(ctx.hub.econHeld, 'the 60 s retry');
        assert.equal(gateAt(), null, 'no gate_on_at without the pass');
        // YEAR runs as on main while held: the next session needs no pass.
        jump(ctx, 60000);
        assert.ok(ys.recordCourseSession(acc, 'math-1', 0, ctx.clock).ok);
        r12Untrigger(ctx);
        ctx.econ = ctx.hub.econHeld.retry();
        assert.ok(ctx.econ, 'the retry attached');
      }
      const c = await ctx.client();
      ctx.hub.conns.get(c.id).account = { pid: 'alum' };
      assert.equal(await hello(ctx, c), acc);
      jump(ctx, 60000);
      ctx.hub.tickOnce();
      const es = ctx.econ.store;
      assert.ok(gateAt(), 'the marker commits with the pass');
      assert.deepEqual(es.enrolled(acc).map((e) => [e.courseId, e.grandfathered]), [['math-1', true]], 'the course under way at the attach is grandfathered');
      const next = ys.recordCourseSession(acc, 'math-1', 0, ctx.clock);
      assert.ok(next.ok, JSON.stringify(next));
      clean(ctx);
    } finally { await ctx.stop(); }
  });
}

for (const interrupted of [false, true]) {
  test(`a major inherited from a dropped guest gets no derived starter; an interrupted settle retries and still derives none, interrupted=${interrupted}`, async (t) => {
    const file = dbIn(t, `starter${interrupted}`);
    const ctx = await startServer({ yearOpts: { dbFile: file } });
    try {
      const ys = ctx.year.store;
      const es = ctx.econ.store;
      const a = Number(ys.account('alum').id);
      const first = Number(ys.createGuest('first').id);
      const second = Number(ys.createGuest('second').id);
      assert.ok(es.grant(first, 'book.math', 1, { system: true, ledgerKind: 'admin' }).ok);
      declare(ctx, second, 'math');
      assert.equal(es.stateOf(second).silver, 100);
      const other = openYearStore({ file, now: () => ctx.clock });
      try {
        assert.ok(other.mergeGuestToAccount(first, a).merged);
        jump(ctx, 5000);
        assert.ok(other.mergeGuestToAccount(second, a).merged);
      } finally { other.close(); }
      if (interrupted) r12Trigger(ctx, "BEFORE INSERT ON econ_merged BEGIN SELECT RAISE(ABORT, 'storage fault'); END");
      const c = await ctx.client();
      ctx.hub.conns.get(c.id).account = { pid: 'alum' };
      c.send({ t: 'year_hello' });
      await until(() => ctx.year.holderIdOf(ctx.hub.conns.get(c.id)) === a, 8000, 'account');
      await r12Hello(ctx, c, { expectState: !interrupted });
      r12Untrigger(ctx);
      for (let i = 0; i < 2; i++) await r12Hello(ctx, c);
      const s = { ...ys.db.prepare("SELECT count(*) AS rows, coalesce(sum(qty_delta),0) AS chests, coalesce(sum(silver_delta),0) AS wb FROM econ_ledger WHERE holder = ? AND kind = 'starter'").get(a) };
      assert.deepEqual(s, { rows: 0, chests: 0, wb: 0 }, 'the dropped guest\'s starter went with its assets; none derived');
      assert.equal(es.debtOf(a), null, 'the settle ran (merges done)');
      assert.ok(es.ungranted().starters.some((r) => r.holder === a && !r.launch));
      clean(ctx);
    } finally { await ctx.stop(); }
  });
}

test('lock: a class session with the gate on settles the holder first (a stale enrolment, merges are never a debt); a settle that fails rolls the session back (no session, no pass, no chest); then it counts', async () => {
  const ctx = await startServer({ env: { ECON_BOOK_GATE: '1' } });
  try {
    const ys = ctx.year.store;
    const es = ctx.econ.store;
    const c = await ctx.client();
    ctx.hub.conns.get(c.id).account = { pid: 'R12SESSLOCK1', name: 'S' };
    const a = await hello(ctx, c);
    declare(ctx, a, 'cse');
    assert.ok(ctx.econ.store.meta('gate_on_at'));
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'cse-1' })).ok, true);
    es.grant(a, 'book.cse', 1, { ledgerKind: 'admin', system: true });
    assert.equal((await send(c, { t: 'econ_use', itemId: itemsOf(es.stateOf(a), 'book.cse')[0].id })).ok, true);
    r21StaleEnrol(ctx, a, 'math-1', { fault: true });
    const chests0 = qtyOf(es.stateOf(a), 'chest.book');
    try { assert.throws(() => ys.recordCourseSession(a, 'cse-1', 0, ctx.clock), /injected settle failure/); } finally { r12Untrigger(ctx); }
    assert.deepEqual([count(ctx, 'SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ?', a), es.stateOf(a).passes.cse, qtyOf(es.stateOf(a), 'chest.book')], [0, 1, chests0]);
    assert.equal(ys.recordCourseSession(a, 'cse-1', 0, ctx.clock).ok, true);
    assert.deepEqual([count(ctx, 'SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ?', a), es.stateOf(a).passes.cse ?? 0], [1, 0]);
    assert.deepEqual(es.enrolled(a).map((e) => e.courseId), ['cse-1'], 'the settle ran first');
    assert.equal(es.debtOf(a), null);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('lock: a buy from a seller whose settle cannot run (a stale enrolment) answers internal and moves nothing; once it can, the buy settles the seller and goes through', async () => {
  const ctx = await startServer({ env: { ECON_MARKET: '1' } });
  try {
    const ys = ctx.year.store;
    const es = ctx.econ.store;
    const buyer = await ctx.client();
    ctx.hub.conns.get(buyer.id).account = { pid: 'R12BUYER0001', name: 'Buyer' };
    const b = await hello(ctx, buyer);
    const s = Number(ys.account('R12SELLER001').id);
    ys.db.prepare('UPDATE holders SET created = ? WHERE id IN (?, ?)').run(ctx.clock - 30 * DAY, s, b);
    ys.grantDeed(s, 'q:test-level', 5000, 0, ctx.clock);
    ys.grantDeed(b, 'q:test-level', 5000, 0, ctx.clock);
    es.grant(s, 'book.cse', 1, { ledgerKind: 'admin', silver: 10, system: true });
    es.grant(b, 'chest.book', 1, { ledgerKind: 'admin', silver: 200, system: true });
    const l = es.list(s, itemsOf(es.stateOf(s), 'book.cse')[0].id, 1, 20, { sellerName: 'Seller', at: ctx.clock });
    assert.equal(l.ok, true, JSON.stringify(l));
    r21StaleEnrol(ctx, s, 'math-1', { fault: true });
    await moveAndWalk(buyer, ctx, MARKET_PLACE.x, MARKET_PLACE.z);
    let r;
    try { r = await send(buyer, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 1, expectUnit: 20 }); } finally { r12Untrigger(ctx); }
    assert.deepEqual([r.ok, r.code], [false, 'internal']);
    assert.equal(es.listingById(l.listingId).state, 'open');
    assert.equal(es.stateOf(b).silver, 200);
    const ok = await send(buyer, { t: 'econ_mkt_buy', listingId: l.listingId, qty: 1, expectUnit: 20 });
    assert.equal(ok.ok, true, ok.code);
    assert.equal(es.debtOf(s), null, 'settled inside the buy');
    clean(ctx);
  } finally { await ctx.stop(); }
});

// INT1 (#360, one live session per account): the account can no longer be on two live tabs, so the second tab signs in
// only after the first signed out. The property stays: a tab that signed out (YEAR has not re-bound it yet) never gets
// the account's wear colour while the account, on the other tab, wears and unwears.
test('a tab signs out, the account signs in on another tab and wears and unwears: the signed-out tab\'s look never changes', async (t) => {
  const ctx = await startAuthServer(t);
  try {
    const es = ctx.econ.store;
    const c1 = await ctx.client();
    const c2 = await ctx.client();
    await hello(ctx, c1);
    await hello(ctx, c2);
    const { a } = await signedIn(ctx, c2, 'r12.twotab@unr.edu');
    es.grant(a, 'wear.top.sierra-dusk', 1, { ledgerKind: 'admin', system: true });
    const hoodie = es.stateOf(a).items.find((i) => i.kind === 'wear.top.sierra-dusk');
    const conn2 = ctx.hub.conns.get(c2.id);
    const before = conn2.look.top;
    c2.send({ t: 'auth_logout' });
    await until(() => c2.inbox.some((m) => m.t === 'auth' && m.state === 'signed_out'), 8000, 'signed_out');
    assert.equal(ctx.year.holderIdOf(conn2), a, 'YEAR has not re-bound it yet');
    await chatSignIn(c1, 'r12.twotab@unr.edu');
    c1.send({ t: 'year_hello' });
    await until(() => ctx.year.holderIdOf(ctx.hub.conns.get(c1.id)) === a, 8000, 'c1 on the account');
    assert.equal(c2.inbox.some((m) => m.t === 'session_replaced'), false, 'a signed-out tab is not a session of the account');
    assert.equal(ctx.year.holderIdOf(conn2), a, 'still not re-bound');
    assert.equal((await send(c1, { t: 'econ_use', itemId: hoodie.id })).ok, true);
    assert.equal(conn2.look.top, before, 'no wear colour on the signed-out tab');
    assert.equal((await send(c1, { t: 'econ_unwear', wearSlot: 'top' })).ok, true);
    assert.equal(conn2.look.top, before);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('a merge re-binds every tab of the account; a tab that signed out meanwhile gets no worn colour (relook) and no state', async (t) => {
  const ctx = await startAuthServer(t);
  try {
    const es = ctx.econ.store;
    const c1 = await ctx.client();
    const cg = await ctx.client();
    await hello(ctx, c1);
    const g = await hello(ctx, cg);
    const { a } = await signedIn(ctx, c1, 'r12.relook@unr.edu');
    es.grant(g, 'wear.top.sierra-dusk', 1, { ledgerKind: 'admin', system: true });
    const gh = es.stateOf(g).items.find((i) => i.kind === 'wear.top.sierra-dusk');
    assert.equal((await send(cg, { t: 'econ_use', itemId: gh.id })).ok, true);
    const conn1 = ctx.hub.conns.get(c1.id);
    const before = conn1.look.top;
    c1.send({ t: 'auth_logout' });
    await until(() => c1.inbox.some((m) => m.t === 'auth' && m.state === 'signed_out'), 8000, 'signed_out');
    c1.clear();
    await chatSignIn(cg, 'r12.relook@unr.edu');
    cg.send({ t: 'year_hello' }); // YEAR applies the guest's sign-in (and the merge) on this frame only
    await until(() => ctx.year.holderIdOf(ctx.hub.conns.get(cg.id)) === a, 8000, 'guest tab on the account');
    await sleep(60);
    assert.equal(conn1.look.top, before, 'no merged wear colour on the signed-out tab');
    assert.equal(c1.inbox.filter((m) => m.t === 'econ_state').length, 0, 'no state of the account on it');
    assert.equal(qtyOf(es.stateOf(a), 'wear.top.sierra-dusk'), 1, 'the merge happened');
    clean(ctx);
  } finally { await ctx.stop(); }
});

for (const variant of ['clock step back', 'same-millisecond tie, larger pending id']) {
  // ECON keeps no merge order of its own, so merges ECON did not run are ordered by YEAR's
  // merged_at, then guest id. Those are the merges made while ECON was off, all replayed in that order
  // before ECON attaches (a live merge never waits behind one). This case follows the documented rule:
  // with the clock set back, or on a tie, g2 (merged_at earlier, or the smaller id) carries.
  test(`ECON-off merges replay by YEAR's merged_at, then guest id: ${variant}: g2 carries (7 WB), by the documented rule`, async (t) => {
    const file = dbIn(t, variant.startsWith('clock') ? 'n4clock' : 'n4tie');
    const ctx = await startServer({ yearOpts: { dbFile: file } });
    try {
      const ys = ctx.year.store;
      const es = ctx.econ.store;
      const a = Number(ys.account('R12N4ACCT001').id);
      let g1;
      let g2;
      if (variant.startsWith('clock')) {
        g1 = Number(ys.createGuest('n4-g1').id);
        g2 = Number(ys.createGuest('n4-g2').id);
      } else {
        g2 = Number(ys.createGuest('n4-g2').id); // the live guest has the smaller id
        g1 = Number(ys.createGuest('n4-g1').id);
      }
      adjust(ys, es, g1, { silver: 90 }, 'fixture g1', ctx.clock);
      adjust(ys, es, g2, { silver: 7 }, 'fixture g2', ctx.clock);
      ctx.econ.close();
      const at1 = variant.startsWith('clock') ? ctx.clock + 10_000 : ctx.clock;
      const other = openYearStore({ file, now: () => at1 });
      try { assert.equal(other.mergeGuestToAccount(g1, a, at1).merged, true); } finally { other.close(); }
      const at2 = variant.startsWith('clock') ? ctx.clock + 5_000 : ctx.clock; // earlier time, or the same millisecond
      assert.equal(ys.mergeGuestToAccount(g2, a, at2).merged, true);
      assert.ok(ctx.attach(), 'the attach replays both');
      assert.equal(es.stateOf(a).silver, 7, 'g2 comes first by (merged_at, guest id), so it carries; g1 is dropped');
      assert.equal(es.stateOf(g1).silver, 0);
      assert.equal(es.stateOf(g2).silver, 0);
      clean(ctx);
    } finally { await ctx.stop(); }
  });
}

test('fault table: the holder identity read throws: the frame is refused retired and nothing runs; a state push whose debt read throws is withheld; both recover', async () => {
  const ctx = await startServer({ env: { NO_DAILY_CAP: '1' } });
  try {
    const es = ctx.econ.store;
    const c = await ctx.client();
    const h = await hello(ctx, c);
    declare(ctx, h, 'math');
    es.grant(h, 'book.math', 1, { ledgerKind: 'admin', system: true });
    const book = itemsOf(es.stateOf(h), 'book.math')[0];
    const who = es.holderIdentity;
    es.holderIdentity = () => { throw new Error('identity read failed'); };
    let r;
    try { r = await send(c, { t: 'econ_destroy', itemId: book.id, qty: 1 }); } finally { es.holderIdentity = who; }
    assert.deepEqual([r.ok, r.code], [false, 'retired']);
    assert.equal(qtyOf(es.stateOf(h), 'book.math'), 1, 'nothing ran');
    assert.throws(() => ctx.year.store.grantDeedInTx(h, `e:t:${h}:999`, 20, 0, ctx.clock), /inside a transaction/, 'grantDeedInTx never opens its own');
    const debt = es.debtOf, settle = es.settleInTx;
    es.debtOf = () => { throw new Error('debt read failed'); };
    // The session's hook settles debt or not, so the settle is what fails here.
    es.settleInTx = () => { throw new Error('debt read failed'); };
    const ys = ctx.year.store;
    c.clear();
    const chests0 = qtyOf(es.stateOf(h), 'chest.book');
    const sessions0 = count(ctx, 'SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ?', h);
    try {
      ys.grantDeed(h, 'q:' + r12Course.questId, 0, 0, ctx.clock);
      // Every grant hook settles first, gate on or off; a debt read that throws fails the session closed.
      assert.throws(() => ys.recordCourseSession(h, r12Course.id, 0, ctx.clock), /debt read failed/);
      await sleep(60);
    } finally { es.debtOf = debt; es.settleInTx = settle; }
    assert.equal(c.inbox.filter((m) => m.t === 'econ_state').length, 0, 'no state while the debt read fails');
    assert.equal(qtyOf(es.stateOf(h), 'chest.book'), chests0, 'no chest');
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ?', h), sessions0, 'no session row');
    ctx.advance(NO_DAILY_CAP_COOLDOWN_MS + 1000);
    assert.ok(ys.recordCourseSession(h, r12Course.id, 0, ctx.clock).ok);
    await until(() => c.find((m) => m.t === 'econ_state'), 8000, 'pushes resume');
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('fault table: a boot replay that fails on one merge holds ECON off for everyone; the merges before it in YEAR\'s order stay done; a retry resumes and attaches', async (t) => {
  const file = dbIn(t, 'bootlock');
  const ctx = await startServer({ attach: false, yearOpts: { dbFile: file } });
  try {
    const ys = ctx.year.store;
    const a = Number(ys.account('R12BOOTA0001').id);
    const b = Number(ys.account('R12BOOTB0001').id);
    const ga = Number(ys.createGuest('boot-ga').id);
    const gb = Number(ys.createGuest('boot-gb').id);
    const pre = openEconStore({ yearStore: ys, now: () => ctx.clock });
    adjust(ys, pre, ga, { silver: 40 }, 'fixture', ctx.clock);
    adjust(ys, pre, gb, { silver: 60 }, 'fixture', ctx.clock);
    const other = openYearStore({ file, now: () => ctx.clock });
    try { assert.ok(other.mergeGuestToAccount(ga, a).merged); assert.ok(other.mergeGuestToAccount(gb, b).merged); } finally { other.close(); }
    r12Trigger(ctx, `BEFORE INSERT ON econ_merged WHEN NEW.guest = ${gb} BEGIN SELECT RAISE(ABORT, 'boot fault'); END`);
    assert.equal(ctx.attach(), null, 'held');
    const held = ctx.hub.econHeld;
    assert.deepEqual([held.guestId, held.accountId], [gb, b]);
    // All four existed at launch: each side's launch welcome is settled before the body (the guest's
    // arrives with its Wolf Bucks): 40 + 100 + 100. ga's merge came first in YEAR's order and committed.
    assert.equal(pre.stateOf(a).silver, 240, 'the merge before the failing one is done');
    assert.equal(pre.stateOf(b).silver, 0, 'the failing one and everything after it wait');
    assert.deepEqual(pre.pendingMerges().map((m) => m.guestId), [gb]);
    r12Untrigger(ctx);
    ctx.econ = held.retry();
    assert.ok(ctx.econ, 'the retry attached');
    const es = ctx.econ.store;
    assert.equal(es.stateOf(b).silver, 260);
    assert.equal(es.stateOf(a).silver, 240, 'nothing replayed twice');
    const c = await ctx.client();
    ctx.hub.conns.get(c.id).account = { pid: 'R12BOOTA0001' };
    c.send({ t: 'year_hello' });
    await until(() => ctx.year.holderIdOf(ctx.hub.conns.get(c.id)) === a, 8000, 'account');
    assert.equal((await send(c, { t: 'econ_sort' })).ok, true);
    assert.equal(es.debtOf(a), null);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('fault table: the admin report\'s name lookup throws: the line keeps the holder id and kind, no name, and the report finishes', async () => {
  const ctx = await startServer();
  try {
    const ys = ctx.year.store;
    const es = ctx.econ.store;
    const a = Number(ys.account('R12ADMIN0001').id);
    adjust(ys, es, a, { silver: 777 }, 'fixture', ctx.clock);
    const out = report(ys, es, { now: ctx.clock, nameOfPid: () => { throw new Error('chat store gone'); } });
    assert.ok(out.lines.some((l) => l.includes(`holder=${a} account silver=777`)), out.lines.join('\n'));
    clean(ctx);
  } finally { await ctx.stop(); }
});

// INT1 (#360): as A1, the second tab signs in only after the first signed out. The claiming tab dwells as a guest at
// the task's place before it signs in; the dwell itself is written into the task row, because YEAR's ticks (which a real
// dwell needs) re-bind the signed-out tab and end the window this test is about.
test('after a paid task, the year_state push reaches only the tab on the holder, not a tab that signed out; syncHolder without a filter sends to every tab YEAR has bound', async (t) => {
  const ctx = await startAuthServer(t);
  try {
    const es = ctx.econ.store;
    const c1 = await ctx.client();
    const c2 = await ctx.client();
    await hello(ctx, c1);
    await hello(ctx, c2);
    const { a } = await signedIn(ctx, c2, 'r12.n5@unr.edu');
    declare(ctx, a, 'math');
    assert.equal((await send(c2, { t: 'econ_enrol', courseId: 'math-1' })).ok, true);
    const task = es.openTasks(a)[0];
    const pl = place(task.place);
    await moveAndWalk(c1, ctx, pl.x, pl.z); // c1, still a guest, stands at the place
    c2.send({ t: 'auth_logout' });
    await until(() => c2.inbox.some((m) => m.t === 'auth' && m.state === 'signed_out'), 8000, 'signed_out');
    const conn2 = ctx.hub.conns.get(c2.id);
    await chatSignIn(c1, 'r12.n5@unr.edu');
    c1.send({ t: 'year_hello' });
    await until(() => ctx.year.holderIdOf(ctx.hub.conns.get(c1.id)) === a, 8000, 'c1 on the account');
    assert.equal(ctx.year.holderIdOf(conn2), a, 'YEAR has not re-bound the signed-out tab yet');
    c1.clear(); c2.clear();
    ctx.year.syncHolder(a, 'r12_probe');
    await until(() => c1.find((m) => m.t === 'year_state' && m.reason === 'r12_probe') && c2.find((m) => m.t === 'year_state' && m.reason === 'r12_probe'), 8000, 'unfiltered: both tabs');
    ctx.advance(TASK_DWELL_MS + 500);
    ctx.year.store.db.prepare('UPDATE econ_tasks SET arrived_at = ? WHERE holder = ? AND seq = ?').run(ctx.clock - TASK_DWELL_MS - 200, a, task.seq);
    c1.clear(); c2.clear();
    const r = await send(c1, { t: 'econ_task', taskId: task.seq });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.xp, TASK_REWARD.xp);
    await until(() => c1.find((m) => m.t === 'year_state' && m.reason === 'econ_task'), 8000, 'the claiming tab gets it');
    await sleep(60);
    assert.equal(c2.inbox.filter((m) => m.t === 'year_state' && m.reason === 'econ_task').length, 0, 'not the signed-out tab');
    assert.equal(c2.inbox.filter((m) => m.t === 'econ_state').length, 0, 'no econ_state on the signed-out tab');
    clean(ctx);
  } finally { await ctx.stop(); }
});

// ---- INT1 (#360, one live session per account, newest wins): ECON on the replacement path ----

// Ledger rows per grant kind; chest_open counts the chests opened (one -1 row per open; its drops are more rows).
const grantCounts = (ys, h) => Object.fromEntries(['starter', 'welcome', 'unr_welcome', 'session_chest', 'task_reward', 'chest_open', 'course_reward']
  .map((k) => [k, Number(ys.db.prepare(`SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = ?${k === 'chest_open' ? " AND item_kind = 'chest.book' AND qty_delta = -1" : ''}`).get(h, k).n)]));

for (const [control, late] of [[false, false], [false, true], [true, false]]) {
  test(`INT1 (#360, real auth): ${control ? 'control, the same tab reconnects (1000 reconnect, no session_replaced)' : 'a second tab of the account signs in: the first gets session_replaced and 4001'}${late ? ', the held action sent after the new socket was welcomed (the old one is retired: not handled)' : ''}; ECON drops the old socket's join and pushes it nothing more; the new socket joins the same wallet; no grant twice; a held action at the replacement is answered at most once and applied once`, async (t) => {
    const ctx = await startAuthServer(t);
    try {
      const ys = ctx.year.store, es = ctx.econ.store;
      const c1 = await ctx.client(control ? { tabId: 'int1-same-tab' } : { tabId: 'int1-tab-one' });
      await hello(ctx, c1);
      const { a } = await signedIn(ctx, c1, 'int1.replace@unr.edu');
      declare(ctx, a, 'math');
      assert.equal((await send(c1, { t: 'econ_enrol', courseId: 'math-1' })).ok, true);
      c1.send({ t: 'econ_hello' });
      await until(() => c1.econ && c1.econ.items.some((i) => i.kind === 'chest.book'), 8000, 'the starter chests on tab 1');
      const conn1 = ctx.hub.conns.get(c1.id);
      assert.equal(ctx.econ._internals.joinedOf(conn1), a, 'tab 1 joined');
      const wallet1 = c1.econ.silver;
      const counts0 = grantCounts(ys, a);
      assert.deepEqual([counts0.starter, counts0.unr_welcome], [1, 1], JSON.stringify(counts0));
      const token = c1.inbox.find((m) => m.t === 'auth' && m.state === 'signed_in')?.token;
      assert.ok(token, 'the session token');
      const chest = es.stateOf(a).items.find((i) => i.kind === 'chest.book');
      const req = 'int1held' + (control ? 'b' : late ? 'c' : 'a');
      // The held action and the new socket's hello leave at the same moment.
      const c2p = ctx.client(control ? { auth: token, tabId: 'int1-same-tab', resume: c1.resume } : { auth: token, tabId: 'int1-tab-two' });
      if (!late) c1.send({ t: 'econ_use', itemId: chest.id, req });
      const c2 = await c2p;
      // Late: the old socket's frame reaches the server after the replacement. The client has usually seen the close by
      // now, so the frame is delivered on the server's side of the old socket directly (what a frame still in flight
      // would do): hub.retire took every message handler off it, ECON's wrapper included.
      let lateSent = false;
      if (late) {
        await sleep(30);
        const before = grantCounts(ys, a).chest_open;
        conn1.ws.emit('message', Buffer.from(JSON.stringify({ t: 'econ_use', itemId: chest.id, req })), false);
        await sleep(60);
        lateSent = true;
        assert.equal(grantCounts(ys, a).chest_open, before, 'the late frame changed nothing');
      }
      await until(() => c1.closeCode != null, 8000, 'tab 1 closed');
      assert.equal(c1.closeCode, control ? 1000 : 4001);
      assert.equal(c1.inbox.some((m) => m.t === 'session_replaced'), !control);
      const tail = c1.inbox.slice(c1.inbox.findIndex((m) => m.t === 'session_replaced') + 1);
      if (!control) assert.deepEqual(tail.filter((m) => /^(econ_|year_state)/.test(m.t)).map((m) => m.t), [], 'nothing ECON or YEAR after session_replaced');
      assert.equal(ctx.econ._internals.joinedOf(conn1), null, 'ECON dropped tab 1\'s join');
      const answered = c1.inbox.filter((m) => m.t === 'econ_result' && m.req === req).length;
      assert.ok(answered <= 1, `answered ${answered} times`);
      if (late) assert.equal(answered, 0, 'a frame after the replacement is not handled');
      // Tab 2: on the account, joined, the same wallet.
      await until(() => ctx.year.holderIdOf(ctx.hub.conns.get(c2.id)) === a, 8000, 'tab 2 on the account');
      // The newest session gets a full econ_state at its join (pushed, before it asks), then again at its econ_hello.
      await until(() => c2.econ, 8000, 'econ_state pushed to tab 2 at its join');
      const full = (m) => ['silver', 'items', 'tasks', 'caps', 'passes'].every((k) => k in m);
      assert.ok(full(c2.econ), JSON.stringify(Object.keys(c2.econ)));
      c2.send({ t: 'econ_hello' });
      await until(() => c2.all((m) => m.t === 'econ_state').length >= 2, 8000, 'econ_state on tab 2 after its hello');
      assert.equal(ctx.econ._internals.joinedOf(ctx.hub.conns.get(c2.id)), a, 'tab 2 joined');
      assert.equal(c2.econ.silver, wallet1, 'the same wallet');
      assert.equal(c2.econ.silver, es.stateOf(a).silver);
      // The held action again, from tab 2 with the same req: run once in all (a replay if tab 1's frame ran).
      const again = await send(c2, { t: 'econ_use', itemId: chest.id, req });
      const opens = grantCounts(ys, a).chest_open - counts0.chest_open;
      assert.equal(opens, 1, 'the chest opened exactly once');
      assert.equal(es.stateOf(a).items.filter((i) => i.kind === 'chest.book').reduce((n, i) => n + i.qty, 0), chest.qty - 1, 'one chest fewer');
      assert.equal(again.ok, true, JSON.stringify(again));
      t.diagnostic(JSON.stringify({ closeCode: c1.closeCode, heldAnsweredOnTab1: answered, ...(late ? { lateSent } : {}), tab2Result: again }));
      // No grant ran twice: the only new ledger row kind is the one chest_open.
      assert.deepEqual(grantCounts(ys, a), { ...counts0, chest_open: counts0.chest_open + 1 });
      // A later change of the holder is pushed to tab 2 only.
      const n1 = c1.inbox.length;
      es.grant(a, 'book.math', 1, { ledgerKind: 'admin', system: true });
      ctx.econ._internals.pushState?.(a);
      c2.send({ t: 'econ_hello' });
      await until(() => c2.econ.items.some((i) => i.kind === 'book.math'), 8000, 'tab 2 sees the change');
      await sleep(60);
      assert.equal(c1.inbox.length, n1, 'tab 1 gets nothing more');
      if (!control) {
        // "Play here" on the older tab: its page opens a new socket of the account (tab one's tabId) and takes the
        // session back; tab 2 is replaced in its turn. A full econ_state on the tab that came back; no grant twice.
        const counts1 = grantCounts(ys, a);
        const conn2 = ctx.hub.conns.get(c2.id);
        const c3 = await ctx.client({ auth: token, tabId: 'int1-tab-one' });
        await until(() => c2.closeCode != null, 8000, 'tab 2 closed');
        assert.equal(c2.closeCode, 4001);
        const at2 = c2.inbox.findIndex((m) => m.t === 'session_replaced');
        assert.ok(at2 >= 0, 'tab 2 got session_replaced');
        assert.deepEqual(c2.inbox.slice(at2 + 1).filter((m) => /^(econ_|year_state)/.test(m.t)).map((m) => m.t), []);
        assert.equal(ctx.econ._internals.joinedOf(conn2), null, 'ECON dropped tab 2\'s join');
        await until(() => ctx.year.holderIdOf(ctx.hub.conns.get(c3.id)) === a, 8000, 'the tab that came back is on the account');
        await until(() => c3.econ, 8000, 'econ_state pushed to the tab that came back');
        assert.ok(full(c3.econ));
        assert.equal(c3.econ.silver, es.stateOf(a).silver);
        assert.equal(c3.econ.items.length, es.stateOf(a).items.length);
        assert.equal(ctx.econ._internals.joinedOf(ctx.hub.conns.get(c3.id)), a);
        c3.send({ t: 'econ_hello' });
        await until(() => c3.all((m) => m.t === 'econ_state').length >= 2, 8000, 'econ_state after its hello');
        assert.deepEqual(grantCounts(ys, a), counts1, 'no grant ran across the round trip');
        assert.equal(c1.inbox.length, n1, 'the first socket stays closed and told nothing');
      }
      assert.deepEqual(es.checkInvariants(), []);
    } finally { await ctx.stop(); }
  });
}

// ---- ECON off, the gate, and storage faults, each in its own event order ----

function r13Graduate(ys, h, time, es = null) {
  const course = courseById('math-1');
  ys.grantDeed(h, 'q:' + course.questId, 0, 0, time);
  for (let i = 0; i < course.sessionsRequired; i++) {
    if (i === course.sessionsRequired - 1) booksBeforeLast(ys.db, h, course.id);
    assert.ok(ys.recordCourseSession(h, course.id, 0, time).ok);
  }
  passByRead(ys, es, h, course.id, time);
}
function r13Rewards(ys, h) {
  const r = ys.db.prepare("SELECT count(*) AS n, coalesce(sum(silver_delta),0) AS money, coalesce(sum(qty_delta),0) AS boxes FROM econ_ledger WHERE holder=? AND kind='course_reward' AND note='math-1'").get(h);
  return [Number(r.n), Number(r.money), Number(r.boxes)];
}
const r13Open = (ys, clock) => openEconStore({ yearStore: ys, now: clock });

for (const found of ['2', '3']) {
  test(`ECON tables of schema ${found} are refused at start: one log line, no frames, no hooks, no table touched; YEAR runs as with ECON off`, async () => {
    const ctx = await startServer({ attach: false });
    try {
      const ys = ctx.year.store;
      const pre = r13Open(ys, () => ctx.clock);
      const h = Number(ys.account('legacy-student').id);
      adjust(ys, pre, h, { silver: 70 }, 'fixture', ctx.clock);
      // A pre-release v2/v3 database: its schema_version, and no released marker (no pre-release build wrote one).
      ys.db.prepare("UPDATE econ_meta SET v = ? WHERE k = 'schema_version'").run(found);
      ys.db.prepare("DELETE FROM econ_meta WHERE k = 'schema_id'").run();
      const snapshot = () => JSON.stringify([ys.db.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY type, name').all(),
        ys.db.prepare('SELECT k, v FROM econ_meta ORDER BY k').all(), ys.db.prepare('SELECT * FROM econ_ledger ORDER BY id').all()]);
      const before = snapshot();
      const logs = [];
      const log0 = ctx.hub.log;
      ctx.hub.log = (ev, data) => { logs.push({ ev, data }); return log0?.call(ctx.hub, ev, data); };
      let api;
      try { api = ctx.attach(); } finally { ctx.hub.log = log0; }
      assert.equal(api, null, 'ECON stays off');
      const refused = logs.filter((l) => l.ev === 'econ_schema_refused');
      assert.equal(refused.length, 1);
      assert.equal(refused[0].data.msg, `ECON schema pre-release (schema_version ${found}) found, expected econ-released-1; ECON stays off`);
      assert.equal(snapshot(), before, 'no table touched');
      // YEAR works as with ECON off: a sign-in merges YEAR progress with no ECON hook; econ frames get no answer.
      const c = await ctx.client();
      const g = await hello(ctx, c);
      c.clear();
      c.send({ t: 'econ_hello' });
      await sleep(80);
      assert.equal(c.inbox.filter((m) => String(m.t).startsWith('econ_')).length, 0, 'no econ frames are registered');
      ctx.hub.conns.get(c.id).account = { pid: 'legacy-student' };
      ctx.hub.tickOnce();
      assert.equal(ctx.year.holderIdOf(ctx.hub.conns.get(c.id)), h);
      assert.equal(Number(ys.db.prepare('SELECT merged_into FROM holders WHERE id = ?').get(g).merged_into), h);
      // No ECON object is on a YEAR table: a YEAR merge writes nothing of ECON's at all.
      assert.equal(snapshot(), before, 'schema, meta and ledger untouched after a YEAR merge');
    } finally { await ctx.stop(); }
  });
}

test('a boot whose merge replay fails holds ECON and the market off entirely; the retry attaches with the usual boot hold, cleared by the clean reconcile', async () => {
  // The boot hold clears only after a clean reconcile with chat, so the account is live in a chat store.
  const cs = openStore({ file: ':memory:', env: {} });
  const pid = cs.signIn({ emailHash: 'r13lock', name: () => 'Calm Otter 33', ipHash: 'test', terms: null, tokenHash: 'r13lock', sessionMs: 3600000 }).row.pid;
  const ctx = await startServer({ attach: false, env: { ECON_MARKET: '1' }, chatStore: cs });
  try {
    const ys = ctx.year.store; const pre = r13Open(ys, () => ctx.clock);
    const a = Number(ys.account(pid).id); const g = Number(ys.createGuest('g').id);
    adjust(ys, pre, g, { silver: 40 }, 'fixture', ctx.clock); ys.mergeGuestToAccount(g, a, ctx.clock);
    ys.db.exec("CREATE TEMP TRIGGER fixture BEFORE INSERT ON econ_merged BEGIN SELECT RAISE(ABORT,'test failure');END");
    assert.equal(ctx.attach(), null, 'held: no ECON api, no market');
    assert.equal(ctx.hub.econ ?? null, null);
    ys.db.exec('DROP TRIGGER fixture');
    ctx.econ = ctx.hub.econHeld.retry();
    assert.ok(ctx.econ, 'the retry attached');
    assert.equal(ctx.econ.reconcileResult?.refused, undefined, 'the attach ran its clean reconcile with chat');
    assert.equal(ctx.econ.marketReadonly, false, 'the boot hold cleared');
    ctx.econ.market.sweep();
    assert.deepEqual(ctx.econ.store.checkInvariants(), []);
    assert.equal(ctx.econ.market.mode(), 'on');
    assert.equal(ctx.econ.store.stateOf(a).silver, 40);
  } finally { await ctx.stop(); cs.close(); }
});

test('class start sees enrolment and a pass from a merge made while ECON was off (replayed at the attach) with no extra econ message', async (t) => {
  const f = dbIn(t, 'r13class'); const ctx = await startServer({ env: { ECON_BOOK_GATE: '1', NO_DAILY_CAP: '1' }, yearOpts: { dbFile: f } });
  try {
    const ys = ctx.year.store, es = ctx.econ.store, c = await ctx.client(); ctx.hub.conns.get(c.id).account = { pid: 'class' };
    const a = await hello(ctx, c); declare(ctx, a, 'cse');
    const g = Number(ys.createGuest('gueststudent').id); declare(ctx, g, 'cse'); assert.ok(es.enrol(g, 'cse-1').ok);
    es.grant(g, 'book.cse', 1, { system: true, ledgerKind: 'admin' }); const b = es.stateOf(g).items.find((i) => i.kind === 'book.cse');
    assert.ok(es.readBook(g, b.id, { enrolled: true, sessionsLeft: 4 }).ok);
    ctx.econ.close(); ctx.econ = null;
    const other = openYearStore({ file: f, now: () => ctx.clock, noDailyCap: true }); try { assert.ok(other.mergeGuestToAccount(g, a).merged); } finally { other.close(); }
    assert.ok(ctx.attach());
    const pos = yearCampus.departments.get('cse'); await moveAndWalk(c, ctx, pos.x, pos.z);
    async function start() { c.clear(); c.send({ t: 'year_class_start', deptId: 'cse' }); const m = await until(() => c.find((m) => m.t === 'year_err' || m.t === 'year_class'), 8000, 'class answer'); return m.code || m.state; }
    const first = await start();
    assert.equal(first, 'completed');
    assert.equal(es.debtOf(a), null);
  } finally { await ctx.stop(); }
});

test('baseline completions brought by two live guest merges pay nothing and are not listed (baseline)', async () => {
  const ctx = await startServer({ attach: false, env: { NO_DAILY_CAP: '1' } });
  try {
    const ys = ctx.year.store; const a = Number(ys.account('baseline').id), g1 = Number(ys.createGuest('b1').id), g2 = Number(ys.createGuest('b2').id);
    for (const g of [g1, g2]) r13Graduate(ys, g, ctx.clock); ctx.attach(); const es = ctx.econ.store;
    assert.equal(Number(ys.db.prepare('SELECT count(*) n FROM econ_course_baseline').get().n), 2);
    for (const g of [g1, g2]) { assert.ok(ys.mergeGuestToAccount(g, a).merged); ys.tx(() => es.settleInTx(a)); }
    assert.deepEqual(r13Rewards(ys, a), [0, 0, 0]);
    // A completion the guests had at launch (their baseline) is not an ungranted one on the
    // account either.
    assert.deepEqual(es.ungranted().courses.filter((r) => r.holder === a).map((r) => r.courseId), []);
  } finally { await ctx.stop(); }
});

test('a rolled-back YEAR merge leaves nothing pending; a committed one is pending (never a holder debt) and replays once; unseen completion and declaration are never debt', async () => {
  const ctx = await startServer({ attach: false, env: { NO_DAILY_CAP: '1' } });
  try {
    const ys = ctx.year.store; const es = r13Open(ys, () => ctx.clock);
    const a = Number(ys.account('one').id), g = Number(ys.createGuest('mixedg').id);
    assert.ok(ys.declareDepartment(a, 'math', 0).ok); r13Graduate(ys, a, ctx.clock); adjust(ys, es, g, { silver: 12 }, 'fixture', ctx.clock);
    const pending = () => es.pendingMerges().some((m) => m.guestId === g);
    assert.equal(pending(), false);
    assert.throws(() => ys.tx(() => { ys.db.prepare('UPDATE holders SET merged_into=? WHERE id=?').run(a, g); throw Error('abort'); }));
    assert.equal(pending(), false); assert.ok(ys.mergeGuestToAccount(g, a).merged);
    assert.equal(ys.mergeGuestToAccount(g, a).merged, false); assert.equal(pending(), true);
    assert.equal(es.debtOf(a), null, 'a merge is never a holder debt');
    assert.deepEqual(es.replayPendingMerges(), { ok: true, replayed: 1 });
    assert.deepEqual(es.replayPendingMerges(), { ok: true, replayed: 0 });
    assert.equal(pending(), false); assert.equal(es.stateOf(a).silver, 12);
    assert.deepEqual(ys.tx(() => es.settleInTx(a)), { ok: true, starter: false, welcome: false, unenrolled: 0 });
    const u = es.ungranted();
    assert.deepEqual(u.courses.filter((r) => r.holder === a).map((r) => r.courseId), ['math-1']);
    assert.deepEqual(u.starters.filter((r) => r.holder === a).map((r) => r.launch), [false]);
  } finally { await ctx.stop(); }
});

test('the boot replay runs a pending merge and the account\'s launch-snapshot starter in one transaction; a starter fault holds ECON off until a retry', async () => {
  const ctx = await startServer({ attach: false, env: { NO_DAILY_CAP: '1' } });
  try {
    const ys = ctx.year.store, a = Number(ys.account('mixed-boot').id), g = Number(ys.createGuest('mixed').id);
    assert.ok(ys.declareDepartment(a, 'math', 0).ok); const e = r13Open(ys, () => ctx.clock);
    r13Graduate(ys, a, ctx.clock); adjust(ys, e, g, { silver: 42 }, 'fixture', ctx.clock); ys.mergeGuestToAccount(g, a);
    ys.db.exec("CREATE TEMP TRIGGER fixture BEFORE INSERT ON econ_ledger WHEN NEW.kind='starter' BEGIN SELECT RAISE(ABORT,'write fault'); END");
    assert.equal(ctx.attach(), null, 'held: the replay\'s step b (the snapshot starter) failed, the merge with it');
    const seen = { pending: e.pendingMerges().length, account: e.stateOf(a).silver, guest: e.stateOf(g).silver };
    ys.db.exec('DROP TRIGGER fixture'); ctx.econ = ctx.hub.econHeld.retry(); assert.ok(ctx.econ);
    // The fixture's econ adjust settles g first, so g's launch welcome (100) is paid before its 42.
    assert.deepEqual([seen.pending, seen.account, seen.guest], [1, 0, 142]);
    // a and g existed at launch: both launch welcomes too (g's arrives with its 42): 42 + 100 + 100 + 100.
    assert.equal(e.stateOf(a).silver, 342, 'then the merge and the snapshot starter together; the unseen completion pays nothing');
    assert.deepEqual(r13Rewards(ys, a), [0, 0, 0]);
  } finally { await ctx.stop(); }
});

test('live merge checks the destination\'s owed snapshot starter first', async () => {
  const ctx = await startServer({ attach: false, env: { NO_DAILY_CAP: '1' } });
  try {
    const ys = ctx.year.store; const a = Number(ys.account('held-course').id), g = Number(ys.createGuest('merge-now').id);
    assert.ok(ys.declareDepartment(a, 'math', 0).ok); const e = r13Open(ys, () => ctx.clock);
    adjust(ys, e, g, { silver: 23 }, 'fixture', ctx.clock);
    ctx.attach(); ys.db.exec("CREATE TEMP TRIGGER fixture BEFORE INSERT ON econ_ledger WHEN NEW.kind='starter' BEGIN SELECT RAISE(ABORT,'write fault'); END");
    assert.equal(ctx.econ._internals.settled(a), false);
    let merged = false; try { merged = ys.mergeGuestToAccount(g, a, ctx.clock).merged; } catch { /* rolled back */ }
    assert.equal(merged, false);
    assert.equal(ys.db.prepare('SELECT merged_into FROM holders WHERE id = ?').get(g).merged_into, null, 'the YEAR merge rolled back');
    // The fixture's econ adjust settled g first (its launch welcome, 100, then the 23).
    assert.deepEqual([e.stateOf(g).silver, e.stateOf(a).silver], [123, 0], 'the guest keeps its assets');
    ys.db.exec('DROP TRIGGER fixture');
  } finally { await ctx.stop(); }
});

test('all eight combinations of merge, unseen completion and pre-launch declaration settle once and a second settle is empty', async () => {
  const ctx = await startServer({ attach: false, env: { NO_DAILY_CAP: '1' } });
  try {
    const ys = ctx.year.store; const acc = [];
    for (let mask = 0; mask < 8; mask++) { const a = Number(ys.account('combo' + mask).id); acc.push(a); if (mask & 4) assert.ok(ys.declareDepartment(a, 'math', 0).ok); }
    const es = r13Open(ys, () => ctx.clock);
    for (let mask = 0; mask < 8; mask++) {
      const a = acc[mask];
      if (mask & 1) { const g = Number(ys.createGuest('g' + mask).id); adjust(ys, es, g, { silver: 11 }, 'fixture', ctx.clock); ys.mergeGuestToAccount(g, a); }
      if (mask & 2) r13Graduate(ys, a, ctx.clock);
      // Every account existed at launch, so each also owes its launch welcome; guests came later.
      // A merge is never a holder debt; the ECON-off merge is replayed (as the attach does), then the settle.
      const before = es.debtOf(a), expected = (mask & 1 ? 11 : 0) + (mask & 4 ? 100 : 0) + 100;
      assert.equal(before?.welcome, true);
      assert.equal(before?.merges, undefined);
      assert.equal(before?.starter || false, !!(mask & 4));
      assert.deepEqual(es.replayPendingMerges(), { ok: true, replayed: mask & 1 ? 1 : 0 });
      ys.tx(() => es.settleInTx(a)); assert.equal(es.debtOf(a), null);
      assert.equal(es.stateOf(a).silver, expected);
      assert.deepEqual(r13Rewards(ys, a), [0, 0, 0]);
      assert.equal(es.ungranted().courses.some((r) => r.holder === a), !!(mask & 2));
      const rows = () => Number(ys.db.prepare('SELECT count(*) n FROM econ_ledger WHERE holder=?').get(a).n);
      const n = rows(); assert.deepEqual(ys.tx(() => es.settleInTx(a)), { ok: true, starter: false, welcome: false, unenrolled: 0 });
      assert.equal(rows(), n);
    }
  } finally { await ctx.stop(); }
});

test('with ECON off, a successful sign-in sends YEAR\'s account states exactly as main ([0,123])', async () => {
  let clock = 1_700_000_000_000;
  const srv = await createPresenceServer(loadConfig({ HOST: '127.0.0.1', PORT: '0', QUIET: '1' }), { chatModule: false, huntModule: false, ambientModule: false, simModule: false, now: () => clock });
  clearInterval(srv.hub._tickTimer);
  const y = attachYear(srv.hub, { YEAR_ENABLED: '1' }, { force: true, dbFile: ':memory:', campus: yearCampus, now: () => clock });
  const c = await connectClient(srv.url);
  try {
    c.send({ t: 'year_hello' }); await until(() => c.yearState?.holderKind === 'guest', 8000, 'guest');
    const g = y.store.db.prepare("SELECT id FROM holders WHERE kind='guest'").get().id;
    y.store.grantDeed(g, 'unique', 123);
    c.clear(); const conn = srv.hub.conns.get(c.id); conn.account = { pid: 'returning' };
    clock += 1000; srv.hub.tickOnce();
    await until(() => c.find((m) => m.t === 'year_state' && m.reason === 'account_merged'), 8000, 'account_merged');
    // main's sequence (base [0,123])
    assert.deepEqual(c.all((m) => m.t === 'year_state' && m.holderKind === 'account').map((m) => m.totalXp), [0, 123]);
  } finally { await c.close(); y.close(); await srv.stop(); }
});

/** setup: an account with an earlier pending guest merge (g1) and a second tab on a fresh guest (g2). */
async function r13NeonSetup(ctx, email, { g1Silver = 90, g2Silver = 700, g2Xp = 200 } = {}) {
  const ys = ctx.year.store; const es = ctx.econ.store;
  const c0 = await ctx.client();
  await chatSignIn(c0, email);
  ctx.hub.tickOnce();
  const a = ctx.year.holderIdOf(ctx.hub.conns.get(c0.id));
  await c0.close();
  const g1 = Number(ys.createGuest(`${email}-g1`).id);
  adjust(ys, es, g1, { silver: g1Silver }, 'g1', ctx.clock);
  ys.db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(a, ctx.clock, g1);
  const c2 = await ctx.client();
  const g2 = await hello(ctx, c2);
  if (g2Silver) adjust(ys, es, g2, { silver: g2Silver }, 'g2', ctx.clock);
  ys.grantDeed(g2, 'q:g2xp', g2Xp, 0, ctx.clock);
  return { a, g1, g2, c2, token: c2.yearToken };
}
const r13MergedOnce = (ys, a, ...guests) => guests.every((g) => Number(ys.db.prepare('SELECT merged_into FROM holders WHERE id = ?').get(g).merged_into) === a
  && Number(ys.db.prepare('SELECT COUNT(*) AS n FROM econ_merged WHERE guest = ?').get(g).n) === 1);

test('a timed class whose ECON hook throws ends with year_class cancelled for that student; another student finishing on the same tick completes', async () => {
  const ctx = await startServer({ env: { CLASS_GAMES: '0', ECON_BOOK_GATE: '1', NO_DAILY_CAP: '1' }, yearOpts: { classDurationMs: 60_000 } });
  try {
    const ys = ctx.year.store; const es = ctx.econ.store;
    const math = yearCampus.departments.get('math');
    const student = async () => {
      const c = await ctx.client();
      const h = await hello(ctx, c);
      declare(ctx, h, 'math');
      assert.ok(es.enrol(h, 'math-1').ok);
      es.grant(h, 'book.math', 1, { ledgerKind: 'admin', system: true });
      assert.ok(es.readBook(h, es.stateOf(h).items.find((i) => i.kind === 'book.math').id, { enrolled: true, sessionsLeft: 4 }).ok);
      await moveAndWalk(c, ctx, math.x, math.z);
      c.clear();
      c.send({ t: 'year_class_start', deptId: 'math', gameCapable: false });
      await until(() => c.find((m) => m.t === 'year_class' && m.state === 'started'), 8000, 'started');
      return { c, h };
    };
    const s1 = await student();
    const s2 = await student();
    ys.db.exec(`CREATE TEMP TRIGGER fail_s1 BEFORE INSERT ON econ_ledger WHEN NEW.holder = ${s1.h} AND NEW.kind = 'session_chest' BEGIN SELECT RAISE(ABORT, 's1 chest fail'); END`);
    s1.c.clear(); s2.c.clear();
    jump(ctx, 61_000); // both classes end on this one tick
    ctx.hub.tickOnce();
    ys.db.exec('DROP TRIGGER fail_s1');
    await until(() => s1.c.find((m) => m.t === 'year_class' && m.state === 'cancelled') && s2.c.find((m) => m.t === 'year_class' && m.state === 'completed'), 8000, 'both answered');
    assert.equal(s1.c.find((m) => m.t === 'year_class' && m.state === 'cancelled').reason, 'internal');
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ?', s1.h), 0, 'rolled back');
    assert.equal(es.stateOf(s1.h).passes.math, 1, 'the pass is kept');
  } finally { await ctx.stop(); }
});

test('the read-only flag records who raised it, in memory only; an invariant flag clears at the next clean scan, a refused reconcile only at a later econ market on plus a clean sweep, the admin mode stays', async (t) => {
  const ctx = await startServer({ attach: false, env: { ECON_MARKET: '1' } });
  try {
    const ys = ctx.year.store;
    const meta = (k) => ys.db.prepare('SELECT v FROM econ_meta WHERE k = ?').get(k)?.v ?? null;
    // A refused start-up reconcile: 'reconcile' (nothing stored), not cleared by a clean scan, not downgraded by an invariant problem.
    ys.account('PIDYEARONLY13');
    ctx.chatStore = tempChat(t);
    let econ = ctx.attach();
    assert.equal(econ.reconcileResult.refused, true);
    assert.deepEqual([econ.marketReadonly, econ.marketReadonlyBy], [true, 'reconcile']);
    assert.deepEqual(econ.checkInvariants(), []);
    assert.deepEqual([econ.marketReadonly, econ.marketReadonlyBy], [true, 'reconcile'], 'a clean scan keeps it');
    // Its own clear (R3): econ market on, then a clean sweep. (The chat DB still says nothing, but the sweep is the
    // invariant scan; the reconcile is not re-run.)
    setMarketMode(ys, 'on');
    econ.market.sweep();
    assert.deepEqual([econ.marketReadonly, econ.marketReadonlyBy], [false, null], 'cleared by its own rule');
    econ.close();

    // An invariant problem: 'invariant'; the next clean scan clears it by itself.
    const cs = tempChat(t);
    cs.newAccount();
    ctx.chatStore = cs;
    ctx.year.forget('PIDYEARONLY13');
    econ = ctx.attach();
    assert.deepEqual([econ.marketReadonly, econ.marketReadonlyBy], [false, null]);
    const h = Number(ys.createGuest('ro13').id);
    adjust(ys, econ.store, h, { silver: 30 }, 'fixture', ctx.clock);
    ys.db.prepare('UPDATE econ_wallet SET silver = silver + 1 WHERE holder = ?').run(h);
    assert.ok(econ.checkInvariants().length > 0);
    assert.deepEqual([econ.marketReadonly, econ.marketReadonlyBy], [true, 'invariant']);
    ys.db.prepare('UPDATE econ_wallet SET silver = silver - 1 WHERE holder = ?').run(h);
    assert.deepEqual(econ.checkInvariants(), []);
    assert.deepEqual([econ.marketReadonly, econ.marketReadonlyBy], [false, null], 'cleared at the clean scan');

    // The admin's own readonly is the market mode: a clean scan never touches it.
    setMarketMode(ys, 'readonly');
    assert.deepEqual(econ.checkInvariants(), []);
    assert.equal(meta('market_mode'), 'readonly', 'stays until the admin sets on');
    assert.equal(econ.marketReadonlyBy, null);
    assert.equal(meta('market_readonly_by'), null, 'no owner is ever stored');
    assert.equal(meta('market_readonly_seq'), null);
  } finally { await ctx.stop(); }
});


// ---- read-only market, faults and restarts, each in its own event order ----

test('a storage fault in the sign-in merge (main\'s bind-then-merge) leaves the guest\'s ECON assets on the guest; a later page load with its token merges them exactly once', async (t) => {
  const ctx = await startAuthServer(t);
  try {
    const ys = ctx.year.store; const es = ctx.econ.store;
    const c0 = await ctx.client();
    const signed = await chatSignIn(c0, 'r14-fault@unr.edu');
    ctx.hub.tickOnce();
    const a = ctx.year.holderIdOf(ctx.hub.conns.get(c0.id));
    await c0.close();
    const guest = await ctx.client();
    const g = await hello(ctx, guest);
    const guestToken = guest.yearToken;
    es.grant(g, 'wear.top.tahoe-ember', 1, { ledgerKind: 'admin', system: true, silver: 60 });
    es.wear(g, es.stateOf(g).items[0].id);
    await guest.close();
    const c = await ctx.client({ auth: signed.token });
    const conn = ctx.hub.conns.get(c.id);
    await until(() => c.yearState?.holderKind === 'account', 8000, 'account state');
    ys.db.exec(`CREATE TEMP TRIGGER r14_fault BEFORE INSERT ON econ_merged WHEN NEW.guest = ${g} BEGIN SELECT RAISE(ABORT, 'storage failure'); END`);
    c.clear();
    c.send({ t: 'year_hello', token: guestToken });
    await until(() => c.inbox.some((m) => m.t === 'year_err'), 8000, 'year_err');
    // Main's order: the socket is on its account; the merge rolled back whole (YEAR's and ECON's part).
    assert.equal(ctx.year.holderIdOf(conn), a);
    assert.equal(ys.db.prepare('SELECT merged_into FROM holders WHERE id = ?').get(g).merged_into, null, 'the guest is not merged');
    const gs = es.stateOf(g);
    assert.deepEqual([gs.silver, gs.items.map((i) => [i.kind, i.place])], [60, [['wear.top.tahoe-ember', 'worn']]], 'its ECON assets are intact on the guest');
    assert.equal(es.stateOf(a).silver, UNR_WELCOME_SILVER, 'only its UNR welcome (v1)');
    ys.db.exec('DROP TRIGGER r14_fault');
    // The next sign-in that sends the guest token (a page load) merges it, once.
    await c.close();
    const again = await ctx.client({ auth: signed.token });
    await until(() => again.yearState?.holderKind === 'account', 8000, 'account state');
    again.send({ t: 'year_hello', token: guestToken });
    await until(() => ys.db.prepare('SELECT merged_into FROM holders WHERE id = ?').get(g).merged_into === a, 8000, 'merged');
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_merged WHERE guest = ? AND account = ?', g, a), 1);
    const as = es.stateOf(a);
    assert.equal(as.silver, 60 + UNR_WELCOME_SILVER);
    assert.deepEqual(as.items.filter((i) => i.place === 'worn').map((i) => i.kind), ['wear.top.tahoe-ember']);
    await until(() => ctx.hub.conns.get(again.id).look.top === 0xe07a4a, 8000, 'the worn top is on the account tab');
    assert.deepEqual(es.checkInvariants(), []);
    // A second page load with the same token changes nothing.
    again.send({ t: 'year_hello', token: guestToken });
    await sleep(80);
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_merged WHERE guest = ?', g), 1);
    assert.equal(es.stateOf(a).silver, 60 + UNR_WELCOME_SILVER);
  } finally { await ctx.stop(); }
});

test('a database a pre-release build (d5f2de72) created, schema_version 1, starts with YEAR available and ECON off', async (t) => {
  const ctx = await startServer({ attach: false });
  try {
    const ys = ctx.year.store;
    ys.db.exec(readFileSync(new URL('./testdata/econ-d5f2de72.sql', import.meta.url), 'utf8'));
    assert.equal(ys.db.prepare("SELECT v FROM econ_meta WHERE k = 'schema_version'").get().v, '1');
    const logs = [];
    const log0 = ctx.hub.log;
    ctx.hub.log = (ev, data) => { logs.push({ ev, data }); return log0?.call(ctx.hub, ev, data); };
    let err = null;
    try { ctx.attach(); } catch (e) { err = e.message; } finally { ctx.hub.log = log0; }
    t.diagnostic(JSON.stringify({ bootError: err, registered: !!ctx.econ }));
    assert.equal(err, null);
    assert.equal(ctx.econ, null);
    assert.deepEqual(logs.filter((l) => l.ev === 'econ_schema_refused').map((l) => l.data.msg),
      ['ECON schema pre-release (schema_version 1) found, expected econ-released-1; ECON stays off']);
    assert.equal(ctx.year.holderListenerCount, 0, 'no ECON listener');
    const c = await ctx.client();
    await hello(ctx, c);
    c.send({ t: 'econ_hello' });
    await sleep(80);
    assert.equal(c.inbox.filter((m) => String(m.t).startsWith('econ_')).length, 0, 'no econ frames');
  } finally { await ctx.stop(); }
});

test('attachEcon never throws: an error after its YEAR hooks are registered undoes them, holds ECON (econ_held, step start, the 60 s retry), and the server keeps YEAR', async () => {
  const ctx = await startServer({ attach: false });
  try {
    const logs = [];
    const log0 = ctx.hub.log;
    ctx.hub.log = (ev, data) => { logs.push({ ev, data }); return log0?.call(ctx.hub, ev, data); };
    const onJoin0 = ctx.hub.onJoin;
    ctx.hub.onJoin = () => { throw new Error('join hook unavailable'); }; // after econHooks, onHolderChange and the timers
    let err = null;
    try { ctx.attach(); } catch (e) { err = e.message; } finally { ctx.hub.onJoin = onJoin0; ctx.hub.log = log0; }
    assert.equal(err, null);
    assert.equal(ctx.econ, null);
    assert.deepEqual(logs.filter((l) => l.ev === 'econ_held').map((l) => [l.data.step, l.data.err]), [['start', 'join hook unavailable']]);
    assert.ok(ctx.hub.econHeld, 'held with its retry');
    ctx.hub.econHeld.stop();
    assert.equal(ctx.year.holderListenerCount, 0, 'the holder listener is gone');
    // YEAR's store hooks are cleared: a guest merge runs with no ECON step (nothing recorded in econ_merged).
    const g = Number(ctx.year.store.createGuest('r14-attach').id);
    const a = Number(ctx.year.store.account('r14-attach-acct').id);
    assert.ok(ctx.year.store.mergeGuestToAccount(g, a, ctx.clock).merged);
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_merged WHERE guest = ?', g), 0);
    assert.equal(ctx.hub.econ ?? null, null);
  } finally { await ctx.stop(); }
});

test('with ECON_ENABLED=1 and a refused ECON database, boot still runs YEAR\'s start-up guest prune (as main)', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'econ-r14-prune-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbFile = path.join(dir, 'year.sqlite');
  const pre = openYearStore({ file: dbFile, now: () => T0 - 61 * 86_400_000 });
  const stale = Number(pre.createGuest('r14-stale').id);
  pre.db.exec(readFileSync(new URL('./testdata/econ-d5f2de72.sql', import.meta.url), 'utf8'));
  pre.close();
  const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', QUIET: '1' });
  const srv = await createPresenceServer(cfg, { chatModule: false, huntModule: false, ambientModule: false, simModule: false, now: () => T0 });
  try {
    const { year, econ } = bootYearEcon(srv.hub, { YEAR_ENABLED: '1', ECON_ENABLED: '1' }, {
      yearOpts: { force: true, dbFile, campus: yearCampus, now: () => T0 }, econOpts: { now: () => T0 }, chat: null,
    });
    try {
      assert.equal(econ, null, 'ECON refused');
      assert.equal(year.store.stateOf(stale), null, 'the stale guest was pruned at boot');
    } finally { year.close(); }
  } finally { await srv.stop(); }
});

test('a dropped guest\'s welcome is dropped and writes no marker against the launch-time account\'s own welcome, which is paid once', async (t) => {
  const ctx = await startServer({ attach: false });
  try {
    const ys = ctx.year.store, a = Number(ys.account('existing').id), g1 = Number(ys.createGuest('first').id), g2 = Number(ys.createGuest('second').id);
    const es = ctx.attach().store;
    es.grant(g1, 'book.math', 1, { ledgerKind: 'admin', system: true });
    assert.ok(es.welcome(g2).granted);
    assert.ok(ys.mergeGuestToAccount(g1, a).merged);
    assert.ok(ys.mergeGuestToAccount(g2, a).merged);
    const welcomes = ys.db.prepare("SELECT silver_delta AS s, note FROM econ_ledger WHERE holder=? AND kind='welcome' ORDER BY id").all(a).map((r) => [Number(r.s), r.note]);
    t.diagnostic(JSON.stringify({ welcomes, recipientWelcome: es.welcome(a), invariants: es.checkInvariants() }));
    // The account's own launch welcome was settled by step (b) of its first merge; no 0/0 marker ever.
    assert.deepEqual(welcomes, [[100, null]]);
    assert.deepEqual(es.welcome(a), { ok: true, granted: false });
  } finally { await ctx.stop(); }
});

test('an empty merge writes no welcome marker against the launch-time account\'s own; a dropped guest\'s starter and course reward do not block the account\'s own (spec 6.1, 6.6)', async () => {
  const ctx = await startServer({ attach: false });
  try {
    const ys = ctx.year.store, a = Number(ys.account('r14-markers').id);
    const g0 = Number(ys.createGuest('r14-carry').id), g1 = Number(ys.createGuest('r14-empty').id), g2 = Number(ys.createGuest('r14-dropped-starter').id);
    const es = ctx.attach().store; // all four existed at launch (spec 6.6: the welcome is theirs)
    es.grant(g0, 'book.math', 1, { ledgerKind: 'admin', system: true });
    assert.ok(ys.mergeGuestToAccount(g0, a, ctx.clock).merged);
    // An empty guest that had the welcome (spent to nothing): no marker; the account (a launch-time holder) keeps its own.
    assert.ok(es.welcome(g1).granted);
    assert.equal(adjust(ys, es, g1, { silver: -100 }, 'test: spent', ctx.clock).ok, true);
    assert.ok(ys.mergeGuestToAccount(g1, a, ctx.clock).merged);
    const kinds = (k) => ys.db.prepare('SELECT silver_delta, note FROM econ_ledger WHERE holder = ? AND kind = ? ORDER BY id').all(a, k).map((r) => [Number(r.silver_delta), r.note]);
    // The account's own launch welcome was settled by step (b) of g0's merge; no 0/0 marker from g1.
    assert.deepEqual(kinds('welcome'), [[100, null]]);
    assert.deepEqual(es.welcome(a), { ok: true, granted: false });
    // A dropped guest with a starter: the account still gets its own starter at its own declaration.
    assert.ok(es.starter(g2).granted);
    assert.ok(ys.mergeGuestToAccount(g2, a, ctx.clock).merged);
    assert.deepEqual(kinds('starter'), []);
    declare(ctx, a, 'math');
    assert.deepEqual(kinds('starter').map(([s]) => s), [100]);
    assert.deepEqual(es.checkInvariants(), []);
  } finally { await ctx.stop(); }
});

test('market maintenance handles a failed seller read after its expiry commit', async (t) => {
  const cs = openStore({ file: ':memory:', env: {} });
  const ctx = await startServer({ chatStore: cs, env: { ECON_MARKET: '1' } });
  try {
    const ys = ctx.year.store, es = ctx.econ.store, h = Number(ys.account('review-seller').id);
    es.grant(h, 'book.math', 1, { system: true, ledgerKind: 'admin', silver: 100 });
    const id = es.stateOf(h).items[0].id;
    const r = es.list(h, id, 1, 25, { sellerName: 'Test Seller', at: ctx.clock });
    assert.equal(r.ok, true); ctx.advance(4 * 86400000);
    const original = es.openSellers;
    es.openSellers = () => { throw new Error('seller read unavailable'); };
    let error;
    try { ctx.econ.market.sweep(); } catch (e) { error = e.message; } finally { es.openSellers = original; }
    t.diagnostic(JSON.stringify({ listing: es.listingById(r.listingId).state, exception: error }));
    assert.equal(error, undefined);
    assert.equal(es.listingById(r.listingId).state, 'expired');
  } finally { await ctx.stop(); cs.close(); }
});

/** A YEAR + ECON server on files that survive a restart. */
async function r14Boot(t, dir, cs, env = {}) {
  const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', QUIET: '1', DATA_DIR: dir });
  const srv = await createPresenceServer(cfg, { chatModule: false, huntModule: false, ambientModule: false, simModule: false, now: () => T0 });
  clearInterval(srv.hub._tickTimer);
  const y = attachYear(srv.hub, { YEAR_ENABLED: '1' }, { force: true, dbFile: path.join(dir, 'year.sqlite'), campus: yearCampus, now: () => T0 });
  let e = null, stopped = false;
  const s = { srv, y, attach: () => (e = attachEcon(srv.hub, { ECON_ENABLED: '1', ECON_MARKET: '1', ...env }, { chatStore: cs, now: () => T0 })),
    async stop() { if (stopped) return; stopped = true; e?.close(); y.close(); await srv.stop(); } };
  t.after(() => s.stop()); // a failed assertion still closes this boot
  return s;
}

const r15Fix = (cs, n) => cs.signIn({ emailHash: `eh-r15-${n}`, name: () => `Calm Otter ${60 + n}`, ipHash: 'ip', terms: null, tokenHash: `tok-r15-${n}`, sessionMs: 3600000 });
const r15Meta = (ys, k) => ys.db.prepare('SELECT v FROM econ_meta WHERE k = ?').get(k)?.v ?? null;

test('a refused reconcile is an in-memory hold: a restart reruns the reconcile (still refusing: read-only; chat fixed: the clean run opens the market); nothing is stored', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'econ-r15-ro-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cs = openStore({ file: path.join(dir, 'chat.sqlite'), env: {} });
  t.after(() => cs.close());
  // Boot 1: empty chat DB + 1 YEAR account -> the reconcile refuses -> hold.
  let s = await r14Boot(t, dir, cs);
  s.y.store.account('PID_RO_RESTART');
  let e = s.attach();
  assert.equal(e.reconcileResult.refused, true);
  assert.deepEqual([e.market.mode(), e.marketReadonlyBy], ['readonly', 'reconcile']);
  e.market.sweep();
  assert.equal(e.market.mode(), 'readonly', 'a clean sweep alone does not lift a hold');
  await s.stop();
  // Boot 2, chat still empty: the rerun refuses again.
  s = await r14Boot(t, dir, cs);
  e = s.attach();
  assert.deepEqual([e.reconcileResult.refused, e.market.mode(), e.marketReadonlyBy], [true, 'readonly', 'reconcile']);
  await s.stop();
  // Boot 3, chat fixed: the rerun is clean, so the market opens.
  r15Fix(cs, 1);
  s = await r14Boot(t, dir, cs);
  e = s.attach();
  assert.deepEqual([e.reconcileResult.refused ?? false, e.market.mode(), e.marketReadonlyBy], [false, 'on', null]);
  assert.deepEqual([r15Meta(s.y.store, 'market_readonly_by'), r15Meta(s.y.store, 'market_readonly_seq')], [null, null], 'nothing stored');
  await s.stop();
});

test('boot 1 has an invariant flag and the admin runs econ market on; boot 2 refuses its reconcile: the earlier on does not lift the new hold, a later on with a clean sweep does', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'econ-r15-fresh-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cs = openStore({ file: path.join(dir, 'chat.sqlite'), env: {} });
  t.after(() => cs.close());
  r15Fix(cs, 2);
  // Boot 1: an invariant problem, the admin's on, the fix.
  let s = await r14Boot(t, dir, cs);
  let e = s.attach();
  const h = Number(s.y.store.account('fixture').id);
  e.store.grant(h, 'book.math', 1, { silver: 10, system: true, ledgerKind: 'admin' });
  s.y.store.db.prepare('UPDATE econ_wallet SET silver = silver+1 WHERE holder=?').run(h);
  assert.ok(e.checkInvariants().length);
  assert.equal(e.marketReadonlyBy, 'invariant');
  setMarketMode(s.y.store, 'on');
  s.y.store.db.prepare('UPDATE econ_wallet SET silver = silver-1 WHERE holder=?').run(h);
  await s.stop();
  // Boot 2: a new reconcile refusal (the server now reads an empty chat DB: a second chat store with no accounts).
  const cs2 = openStore({ file: path.join(dir, 'chat2.sqlite'), env: {} });
  t.after(() => cs2.close());
  s = await r14Boot(t, dir, cs2);
  e = s.attach();
  t.diagnostic(JSON.stringify({ newRefusal: e.reconcileResult.refused, admin: r15Meta(s.y.store, 'market_mode_seq'), mode: e.market.mode(), owner: e.marketReadonlyBy }));
  assert.equal(e.reconcileResult.refused, true);
  e.market.sweep(); e.market.sweep();
  assert.deepEqual([e.market.mode(), e.marketReadonlyBy], ['readonly', 'reconcile'], 'the on given before this refusal does not count');
  setMarketMode(s.y.store, 'on');
  e.market.sweep();
  assert.deepEqual([e.market.mode(), e.marketReadonlyBy], ['on', null], 'an on given after the hold, then a clean sweep');
  await s.stop();
});

test('a hold raised while the market switch is off honours a later econ market on: in the same process (the per-minute tick sweep) and after a restart with the market on', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'econ-r15-off-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cs = openStore({ file: path.join(dir, 'chat.sqlite'), env: {} });
  t.after(() => cs.close());
  // Same process, market off: the hold is on the ECON api; the minute tick runs the sweep.
  const ctx = await startServer({ attach: false, env: { ECON_MARKET: '0' }, yearOpts: { dbFile: path.join(dir, 'year.sqlite') }, chatStore: cs });
  try {
    ctx.year.store.account('fixture');
    const e = ctx.attach();
    assert.equal(e.market, null);
    assert.deepEqual([e.reconcileResult.refused, e.marketReadonly, e.marketReadonlyBy], [true, true, 'reconcile']);
    clearInterval(ctx.hub._tickTimer);
    ctx.advance(61_000); ctx.hub.tickOnce();
    assert.equal(e.marketReadonly, true, 'no admin step yet');
    setMarketMode(ctx.year.store, 'on');
    ctx.advance(61_000); ctx.hub.tickOnce();
    assert.deepEqual([e.marketReadonly, e.marketReadonlyBy], [false, null], 'lifted by the tick sweep with the market switch off');
  } finally { await ctx.stop(); }
  // Refusal with the market off, chat fixed, admin on, restart with the market on: open.
  r15Fix(cs, 3);
  const s = await r14Boot(t, dir, cs);
  const e = s.attach();
  assert.equal(e.reconcileResult.refused, undefined);
  e.market.sweep(); e.market.sweep();
  assert.equal(e.market.mode(), 'on');
  await s.stop();
});

test('the admin sequence cannot be read when the hold is raised: the hold stays until a restart, whatever the admin does; the restart reruns the reconcile', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'econ-r15-seqfail-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cs = openStore({ file: path.join(dir, 'chat.sqlite'), env: {} });
  t.after(() => cs.close());
  let s = await r14Boot(t, dir, cs);
  s.y.store.account('fixture');
  const logs = [];
  const log0 = s.srv.hub.log;
  s.srv.hub.log = (ev, data) => { logs.push({ ev, data }); return log0?.call(s.srv.hub, ev, data); };
  // The econ store's meta read fails exactly once, for market_mode_seq at the hold (an injected read fault).
  let e;
  {
    const realPrepare = s.y.store.db.prepare.bind(s.y.store.db);
    let armed = true;
    s.y.store.db.prepare = (sql) => {
      const st = realPrepare(sql);
      if (sql === 'SELECT v FROM econ_meta WHERE k = ?') {
        const get0 = st.get.bind(st);
        st.get = (k) => { if (armed && k === 'market_mode_seq') { armed = false; throw new Error('meta read unavailable'); } return get0(k); };
      }
      return st;
    };
    try { e = s.attach(); } finally { s.y.store.db.prepare = realPrepare; s.srv.hub.log = log0; }
  }
  assert.deepEqual([e.reconcileResult.refused, e.market.mode(), e.marketReadonlyBy], [true, 'readonly', 'reconcile']);
  assert.ok(logs.some((l) => l.ev === 'econ_err' && l.data.where === 'readonly_hold_seq'));
  setMarketMode(s.y.store, 'on');
  e.market.sweep(); e.refreshReadonly();
  setMarketMode(s.y.store, 'on');
  e.market.sweep();
  assert.equal(e.market.mode(), 'readonly', 'fail closed until a restart');
  await s.stop();
  r15Fix(cs, 4);
  s = await r14Boot(t, dir, cs);
  e = s.attach();
  assert.deepEqual([e.reconcileResult.refused ?? false, e.market.mode()], [false, 'on'], 'the restart reruns the reconcile, clean');
  await s.stop();
});

test('chat\'s own start-up reconcile forgets the candidates ECON refused; a restart reruns ECON\'s reconcile, finds nothing to refuse, and the market opens', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'econ-r15-boot-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cs = openStore({ file: path.join(dir, 'chat.sqlite'), env: {} });
  t.after(() => cs.close());
  let n = 0;
  const newAccount = () => { n++; return cs.signIn({ emailHash: `eh-r15b-${n}`, name: () => `Calm Otter ${70 + n}`, ipHash: 'ip', terms: null, tokenHash: `tok-r15b-${n}`, sessionMs: 3600000 }).row.pid; };
  newAccount();
  const doomed = [];
  for (let i = 0; i < 11; i++) { const pid = newAccount(); cs.deleteAccount(pid, 'tester'); doomed.push(pid); }
  const bootOnce = async () => {
    const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', QUIET: '1', DATA_DIR: dir });
    const srv = await createPresenceServer(cfg, { chatModule: false, huntModule: false, ambientModule: false, simModule: false, now: () => T0 });
    clearInterval(srv.hub._tickTimer);
    const { year, econ } = bootYearEcon(srv.hub, { YEAR_ENABLED: '1', ECON_ENABLED: '1', ECON_MARKET: '1' }, {
      yearOpts: { force: true, dbFile: path.join(dir, 'year.sqlite'), campus: yearCampus, now: () => T0 },
      econOpts: { now: () => T0, chatStore: cs },
      chat: { reconcileYear: () => { for (const pid of doomed) srv.hub.year.forget(pid); } }, // as server/chat does, via hub.year
    });
    let stopped = false;
    const b = { srv, year, econ, async stop() { if (stopped) return; stopped = true; econ?.close(); year?.close(); await srv.stop(); } };
    t.after(() => b.stop());
    return b;
  };
  { const pre = openYearStore({ file: path.join(dir, 'year.sqlite'), now: () => T0 }); for (const pid of doomed) pre.account(pid); pre.close(); }
  let b = await bootOnce();
  assert.equal(b.econ.reconcileResult.refused, true);
  assert.equal(b.econ.market.mode(), 'readonly');
  for (const pid of doomed) assert.equal(b.year.store.db.prepare('SELECT COUNT(*) AS n FROM holders WHERE pid = ?').get(pid).n, 0, 'chat forgot it (through YEAR, ECON\'s forget hook included)');
  assert.equal(Number(b.year.store.db.prepare('SELECT COUNT(*) AS n FROM econ_wallet w WHERE w.holder NOT IN (SELECT id FROM holders)').get().n), 0, 'no ECON rows left behind');
  await b.stop();
  b = await bootOnce();
  assert.deepEqual([b.econ.reconcileResult.refused ?? false, b.econ.market.mode()], [false, 'on']);
  await b.stop();
});

test('an invariant flag holds across a restart while the problem stays (the start-up scan finds it again) and clears at the first clean scan; nothing is stored', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'econ-r14-inv-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cs = openStore({ file: path.join(dir, 'chat.sqlite'), env: {} });
  t.after(() => cs.close());
  cs.signIn({ emailHash: 'eh-inv', name: () => 'Calm Otter 50', ipHash: 'ip', terms: null, tokenHash: 'tok-inv', sessionMs: 3600000 });
  let s = await r14Boot(t, dir, cs);
  let e = s.attach();
  const h = Number(s.y.store.createGuest('r14-inv').id);
  adjust(s.y.store, e.store, h, { silver: 30 }, 'fixture', T0);
  s.y.store.db.prepare('UPDATE econ_wallet SET silver = silver + 1 WHERE holder = ?').run(h); // the data problem (not the flag)
  assert.ok(e.checkInvariants().length > 0);
  assert.deepEqual([e.market.mode(), e.marketReadonlyBy, r15Meta(s.y.store, 'market_readonly_by')], ['readonly', 'invariant', null]);
  await s.stop();
  s = await r14Boot(t, dir, cs);
  e = s.attach();
  assert.deepEqual([e.market.mode(), e.marketReadonlyBy], ['readonly', 'invariant'], 'still read-only: the start-up scan found the problem again');
  s.y.store.db.prepare('UPDATE econ_wallet SET silver = silver - 1 WHERE holder = ?').run(h); // the fix
  assert.deepEqual(e.checkInvariants(), []);
  assert.deepEqual([e.market.mode(), e.marketReadonlyBy], ['on', null], 'cleared at the next clean scan');
  await s.stop();
});

test('the admin\'s readonly survives restarts and clean scans; only the admin\'s on lifts it', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'econ-r14-adm-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cs = openStore({ file: path.join(dir, 'chat.sqlite'), env: {} });
  t.after(() => cs.close());
  cs.signIn({ emailHash: 'eh-adm', name: () => 'Calm Otter 51', ipHash: 'ip', terms: null, tokenHash: 'tok-adm', sessionMs: 3600000 });
  let s = await r14Boot(t, dir, cs);
  let e = s.attach();
  setMarketMode(s.y.store, 'readonly');
  assert.equal(e.market.mode(), 'readonly');
  await s.stop();
  s = await r14Boot(t, dir, cs);
  e = s.attach();
  assert.deepEqual(e.checkInvariants(), []);
  e.market.sweep();
  assert.deepEqual([e.market.mode(), e.marketReadonlyBy], ['readonly', null], 'the admin mode, not an ECON flag');
  setMarketMode(s.y.store, 'on');
  assert.equal(e.market.mode(), 'on');
  await s.stop();
});

/** The off-and-gate trace (ECON off): YEAR alone, the frames a socket gets around a storage fault. */
async function r14OffTrace(which) {
  let clock = 1_700_000_000_000;
  const srv = await createPresenceServer(loadConfig({ HOST: '127.0.0.1', PORT: '0', QUIET: '1' }), { chatModule: false, huntModule: false, ambientModule: false, simModule: false, now: () => clock });
  clearInterval(srv.hub._tickTimer);
  const y = attachYear(srv.hub, { YEAR_ENABLED: '1', NO_DAILY_CAP: '1' }, { force: true, dbFile: ':memory:', campus: yearCampus, now: () => clock });
  const frames = (c) => c.inbox.filter((m) => ['year_state', 'year_reward', 'year_err', 'year_course'].includes(m.t)).map((m) => m.t + (m.code ? ' ' + m.code : ''));
  const c = await connectClient(srv.url); let gTab;
  try {
    c.send({ t: 'year_hello' }); await until(() => c.yearState?.holderKind === 'guest');
    const ys = y.store, h = ys.db.prepare("SELECT id FROM holders WHERE kind='guest'").get().id;
    if (which === 'read') {
      const token = c.yearToken;
      gTab = await connectClient(srv.url); const conn = srv.hub.conns.get(gTab.id); conn.account = { pid: 'trace' }; srv.hub.tickOnce();
      await until(() => gTab.yearState?.holderKind === 'account'); await sleep(20);
      ys.db.exec("CREATE TEMP TRIGGER fail_touch BEFORE UPDATE OF last_seen ON holders WHEN OLD.kind='guest' BEGIN SELECT RAISE(ABORT,'guest touch'); END");
      gTab.clear(); gTab.send({ t: 'year_hello', token }); await until(() => gTab.find((m) => m.t === 'year_err'));
      return frames(gTab);
    }
    const course = courseById('cse-1'), q = QUEST_REWARDS[course.questId], pos = yearCampus.placeByName.get(q.place.toLowerCase());
    for (let i = 0; i < course.sessionsRequired; i++) assert.equal(ys.recordCourseSession(h, course.id, 0, clock - (i + 1) * 86400000).ok, true);
    await moveAndWalk(c, { advance(n) { clock += n; }, hub: srv.hub }, pos.x, pos.z);
    ys.db.exec("CREATE TEMP TRIGGER fail_completion BEFORE INSERT ON course_completions BEGIN SELECT RAISE(ABORT,'completion while offline'); END");
    c.clear(); c.send({ t: 'year_quest', id: q.id }); await until(() => c.find((m) => m.t === 'year_err'));
    const fault = frames(c), deed = ys.hasDeed(h, 'q:' + q.id);
    ys.db.exec('DROP TRIGGER fail_completion'); clock += 1500;
    c.clear(); c.send({ t: 'year_quest', id: q.id }); await sleep(60);
    return { fault, deed, retry: frames(c), completed: ys.stateOf(h).coursesCompleted };
  } finally { await gTab?.close(); await c.close(); y.close(); await srv.stop(); }
}
// main (c490c3e7)'s traces (off-and-gate.log).
const R14_MAIN_TRACE = {
  read: ['year_state', 'year_err internal'],
  quest: { fault: ['year_state', 'year_reward', 'year_err internal'], deed: true, retry: [], completed: [] },
};
for (const w of ['read', 'quest']) {
  test(`ECON-off ${w} failure frame trace equals main`, async (t) => {
    const head = await r14OffTrace(w);
    t.diagnostic(JSON.stringify({ base: R14_MAIN_TRACE[w], head }));
    assert.deepEqual(head, R14_MAIN_TRACE[w]);
  });
}

// ---- schema checks, the sweep, and admin writes, each in its own event order ----

test('one campus-store receipt stays one purchase when a guest merge is interrupted and resumed', async (t) => {
  const ctx = await startAuthServer(t);
  try {
    const ys = ctx.year.store, es = ctx.econ.store;
    const first = await ctx.client(), signed = await chatSignIn(first, 'receipt14@unr.edu');
    ctx.hub.tickOnce(); const a = ctx.year.holderIdOf(ctx.hub.conns.get(first.id));
    adjust(ys, es, a, { silver: 500 }, 'seed account', ctx.clock); await first.close();
    const guest = await ctx.client(), g = await hello(ctx, guest), token = guest.yearToken;
    adjust(ys, es, g, { silver: 500 }, 'seed guest', ctx.clock);
    const joe = yearCampus.placeByName.get(OWNER_ANSWERS.marketPlace.toLowerCase());
    const piece = storeRack(renoWeekKey(ctx.clock))[0];
    const order = { t: 'econ_store_buy', kind: piece.id, req: 'order_receipt_001' };
    await moveAndWalk(guest, ctx, joe.x, joe.z);
    guest.send(order); assert.equal((await guest.result(order.req)).ok, true); await guest.close();
    const account = await ctx.client({ auth: signed.token }); await until(() => account.yearState?.holderKind === 'account');
    ys.db.exec("CREATE TEMP TRIGGER interrupted_merge BEFORE INSERT ON econ_merged BEGIN SELECT RAISE(ABORT,'storage unavailable');END");
    account.send({ t: 'year_hello', token }); await until(() => account.find((m) => m.t === 'year_err'));
    assert.equal(ys.db.prepare('SELECT merged_into AS a FROM holders WHERE id=?').get(g).a, null);
    assert.equal(es.stateOf(a).silver, 500 + UNR_WELCOME_SILVER); assert.equal(es.stateOf(g).silver, 500 - piece.storePrice);
    await moveAndWalk(account, ctx, joe.x, joe.z); account.send(order);
    const replay = await account.result(order.req);
    ys.db.exec('DROP TRIGGER interrupted_merge');
    await account.close();
    const again = await ctx.client({ auth: signed.token }); await until(() => again.yearState?.holderKind === 'account');
    again.send({ t: 'year_hello', token }); await until(() => es.mergedGuest(g));
    const s = es.stateOf(a);
    const receipts = ys.db.prepare("SELECT COUNT(*) n FROM econ_ledger WHERE kind='store_buy' AND req_id=?").get(order.req).n;
    const qty = s.items.filter((i) => i.kind === piece.id).reduce((n, i) => n + i.qty, 0);
    t.diagnostic(JSON.stringify({ replied: replay.ok, code: replay.code, price: piece.storePrice, receipts, after: s.silver, oneCharge: 1000 + UNR_WELCOME_SILVER - piece.storePrice, qty, invariants: es.checkInvariants() }));
    assert.deepEqual([receipts, s.silver, qty], [1, 1000 + UNR_WELCOME_SILVER - piece.storePrice, 1]);
    assert.deepEqual([replay.ok, replay.code], [false, 'retired'], 'the receipt was the guest\'s while its merge was pending: nothing ran');
    // After the merge the receipt is the account's: the same req replays the guest's stored result.
    await moveAndWalk(again, ctx, joe.x, joe.z); again.send(order);
    const after = await again.result(order.req);
    assert.equal(after.ok, true);
    assert.equal(es.stateOf(a).silver, 1000 + UNR_WELCOME_SILVER - piece.storePrice, 'replayed, not run');
  } finally { await ctx.stop(); }
});

test('a committed admin adjustment does not report a failed adjustment when the separate chat audit write fails; it says applied, and a retry is not needed', async (t) => {
  const c = await startServer(), cs = openStore({ file: ':memory:', env: {} });
  try {
    const ys = c.year.store;
    const pid = cs.signIn({ emailHash: 'r14', name: () => 'Calm Otter 33', ipHash: 'test', terms: null, tokenHash: 'test', sessionMs: 3600000 }).row.pid;
    const a = Number(ys.account(pid).id);
    const lines = [];
    const cli = () => runCli(['econ', 'adjust', pid, 'silver', '+50', 'one refund'], { env: { USER: 'review' }, out: (l) => lines.push(l), store: cs, yearStore: ys });
    const orig = cs.audit; cs.audit = () => { throw new Error('audit storage unavailable'); };
    let error = null, result = null; try { result = cli(); } catch (e) { error = e.message; } finally { cs.audit = orig; }
    const first = c.econ.store.stateOf(a).silver;
    if (error || result !== 0) assert.equal(cli(), 0);
    const end = c.econ.store.stateOf(a).silver;
    t.diagnostic(JSON.stringify({ error, result, afterFirst: first, afterRetry: end, lines }));
    assert.equal(end, 50);
    assert.deepEqual([error, result], [null, 0], 'exit 0: the operator sees no failure, so does not retry');
    assert.match(lines.join('\n'), /^adjusted .*silver \+50 -> 50/m);
    assert.match(lines.join('\n'), /^applied; audit log not written: audit storage unavailable$/m);
    // The ECON ledger row (same transaction as the change) is the audit of record.
    assert.equal(Number(ys.db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'admin' AND silver_delta = 50").get(a).n), 1);
    // econ market likewise.
    lines.length = 0;
    cs.audit = () => { throw new Error('audit storage unavailable'); };
    try { assert.equal(runCli(['econ', 'market', 'readonly'], { env: { USER: 'review' }, out: (l) => lines.push(l), store: cs, yearStore: ys }), 0); } finally { cs.audit = orig; }
    assert.match(lines.join('\n'), /applied; audit log not written/);
    assert.equal(c.econ.store.meta('market_mode'), 'readonly');
  } finally { cs.close(); await c.stop(); }
});

test('a preexisting ECON object without an ECON table is refused before any schema writes', async (t) => {
  const c = await startServer({ attach: false }); try {
    const db = c.year.store.db; db.exec('CREATE INDEX econ_leftover ON holders(created)');
    const before = econSchemaStatus(db); c.attach();
    const after = econSchemaStatus(db);
    t.diagnostic(JSON.stringify({ before, attached: !!c.econ, after }));
    assert.equal(!!c.econ, false, 'ECON should stay off the first time too');
    assert.equal(Number(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name GLOB 'econ_*'").get().n), 0, 'nothing created');
  } finally { await c.stop(); }
});

test('an extra persistent ECON view is included in the exact schema comparison', async (t) => {
  const c = await startServer({ attach: false }); try {
    const db = c.year.store.db; openEconStore({ yearStore: c.year.store });
    db.exec('CREATE VIEW econ_old_summary AS SELECT 1 AS v'); c.attach();
    t.diagnostic(JSON.stringify({ schema: econSchemaStatus(db), attached: !!c.econ }));
    assert.equal(!!c.econ, false, 'extra object');
  } finally { await c.stop(); }
});

for (const mode of ['ECON on (refused)', 'ECON off']) {
  test(`a refused ECON database missing a table still allows ordinary YEAR guest merges: ${mode}`, async () => {
    const c = await startServer({ attach: false }); try {
      const ys = c.year.store, db = ys.db; openEconStore({ yearStore: ys });
      // An older schema had econ_merge_order (a table written by a trigger on YEAR's holders). Now there is no such
      // table and no ECON object on a YEAR table, so the test drops it where it exists and the table ECON's
      // merge step writes, so the schema is refused at either head.
      db.exec('DROP TABLE IF EXISTS econ_merge_order'); db.exec('DROP TABLE econ_merged');
      if (mode.startsWith('ECON on')) { c.attach(); assert.equal(c.econ, null); }
      const g = ys.createGuest('guest'), a = ys.account('account');
      const merged = ys.mergeGuestToAccount(g.id, a.id); assert.equal(merged.merged, true);
    } finally { await c.stop(); }
  });
}

test('no ECON object is on a YEAR table: with every ECON table dropped by hand, YEAR merges and forgets still work (ECON off)', async () => {
  const c = await startServer({ attach: false }); try {
    const ys = c.year.store, db = ys.db; openEconStore({ yearStore: ys });
    for (const r of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name GLOB 'econ_*'").all()) db.exec(`DROP TABLE ${r.name}`);
    assert.deepEqual(db.prepare("SELECT type, name FROM sqlite_master WHERE name GLOB 'econ_*' OR tbl_name GLOB 'econ_*'").all(), []);
    const g = ys.createGuest('guest2'), a = ys.account('account2');
    assert.equal(ys.mergeGuestToAccount(g.id, a.id).merged, true);
    assert.ok(ys.forgetAccount('account2'));
  } finally { await c.stop(); }
});

test('port, rule: a failed attach step tells no socket anything and leaves every socket as it was (listener, close listeners)', async (t) => {
  const c = await startServer({ attach: false }); try {
    const client = await c.client(), socket = c.hub.conns.get(client.id);
    const orig = socket.onMsg, closeBefore = socket.ws.listenerCount('close'), msgBefore = socket.ws.listenerCount('message');
    // The last fallible registration fails (every fallible step runs before any socket is told).
    const onTick = c.hub.onTick;
    c.hub.onTick = () => { throw Error('tick registration unavailable'); };
    try { assert.equal(c.attach(), null); } finally { c.hub.onTick = onTick; }
    client.send({ t: 'year_hello' }); await until(() => client.yearState);
    client.send({ t: 'econ_hello' }); await sleep(80);
    const frames = client.inbox.map((m) => m.t).filter((x) => x.startsWith('econ_'));
    t.diagnostic(JSON.stringify({ attached: !!c.econ, frames, close: [closeBefore, socket.ws.listenerCount('close')] }));
    assert.deepEqual(frames, []);
    assert.equal(socket.onMsg, orig); assert.ok(socket.ws.listeners('message').includes(orig));
    assert.deepEqual([socket.ws.listenerCount('close'), socket.ws.listenerCount('message')], [closeBefore, msgBefore]);
  } finally { await c.stop(); }
});

test('a post-commit YEAR read failure is repaired on the account tab after it reloads its state', async (t) => {
  const ctx = await startAuthServer(t);
  try {
    const ys = ctx.year.store, es = ctx.econ.store;
    const guest = await ctx.client(), g = await hello(ctx, guest), token = guest.yearToken;
    es.grant(g, 'wear.top.tahoe-ember', 1, { system: true, ledgerKind: 'admin', silver: 60 });
    es.wear(g, es.stateOf(g).items[0].id); await guest.close();
    const ac = await ctx.client(); await chatSignIn(ac, 'aftercommit14@unr.edu'); ctx.hub.tickOnce();
    await until(() => ac.yearState?.holderKind === 'account'); const conn = ctx.hub.conns.get(ac.id), a = ctx.year.holderIdOf(conn);
    const real = ys.knownDeeds, originalTop = conn.look.top; let failed = false;
    ys.knownDeeds = (h) => { if (!failed && h === a && es.mergedGuest(g)) { failed = true; throw Error('one post-commit read unavailable'); } return real(h); };
    try {
      ac.clear(); ac.send({ t: 'year_hello', token }); await until(() => failed);
      await until(() => ac.find((m) => m.t === 'year_err'));
    } finally { ys.knownDeeds = real; }
    ctx.advance(3000); ac.clear(); ac.send({ t: 'year_hello', token }); await until(() => ac.find((m) => m.t === 'year_state'));
    ctx.advance(1000); ac.clear(); ac.send({ t: 'econ_hello' }); await until(() => ac.find((m) => m.t === 'econ_state')); ctx.hub.tickOnce(); await sleep(20);
    const state = ac.find((m) => m.t === 'econ_state');
    t.diagnostic(JSON.stringify({ committed: es.mergedGuest(g), balance: state.silver, worn: state.items.filter((i) => i.place === 'worn').map((i) => i.kind), originalTop, after: conn.look.top, expected: 0xe07a4a }));
    assert.equal(conn.look.top, 0xe07a4a);
  } finally { await ctx.stop(); }
});

test('a merge made while ECON was off and replayed at the attach brings a worn item: its colour goes on the live account tab', async (t) => {
  const ctx = await startAuthServer(t);
  try {
    const ys = ctx.year.store, es = ctx.econ.store;
    const c = await ctx.client();
    const { a } = await signedIn(ctx, c, 'late15@unr.edu');
    const conn = ctx.hub.conns.get(c.id);
    // A guest merged by a writer while ECON was off (replayed when ECON attaches), with a worn top.
    const g = Number(ys.createGuest('r15-late-g').id);
    es.grant(g, 'wear.top.tahoe-ember', 1, { system: true, ledgerKind: 'admin' });
    es.wear(g, es.stateOf(g).items[0].id);
    ctx.econ.close();
    ys.db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(a, ctx.clock, g);
    assert.notEqual(conn.look.top, 0xe07a4a);
    assert.ok(ctx.attach(), 'attached after the replay');
    assert.ok(es.mergedGuest(g), 'replayed');
    // Any econ frame (here not econ_hello) on the open tab: it takes the worn colour.
    ctx.advance(250); c.send({ t: 'econ_unwear', itemId: 999999, req: 'r15lateunwear' });
    await c.result('r15lateunwear');
    await until(() => conn.look.top === 0xe07a4a, 8000, 'worn colour on the tab');
    assert.deepEqual(es.checkInvariants(), []);
  } finally { await ctx.stop(); }
});

// ---- restarts, forgets and attaches, each in its own event order ----

test('a restart whose reconcile throws (chat deletion evidence unreadable) keeps the market read-only (fail closed)', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'econ-r15-restart-'));
  const cs = openStore({ file: path.join(dir, 'chat.sqlite'), env: {} });
  let ctx;
  try {
    const open = () => startServer({ attach: false, env: { ECON_MARKET: '1' }, yearOpts: { dbFile: path.join(dir, 'year.sqlite') }, chatStore: cs });
    ctx = await open();
    ctx.year.store.account('account-on-disk');
    ctx.attach();
    assert.equal(ctx.econ.reconcileResult.refused, true);
    assert.equal(ctx.econ.market.mode(), 'readonly');
    const cfgOnFirst = ctx.econ.market.mode();
    await ctx.stop();
    ctx = await open();
    const read = cs.deletedPids;
    cs.deletedPids = () => { throw Error('deletion evidence temporarily unreadable'); };
    const events = [];
    ctx.hub.log = (name, data) => events.push([name, data?.where]);
    try { ctx.attach(); } finally { cs.deletedPids = read; }
    const tab = await ctx.client();
    const cfg = await until(() => tab.find((m) => m.t === 'econ_cfg'));
    const observation = { prior: cfgOnFirst, chatAccounts: cs.db.prepare('SELECT COUNT(*) n FROM accounts').get().n,
      reconcile: ctx.econ.reconcileResult, readError: events.some(([e, w]) => e === 'econ_err' && w === 'reconcile'), client: cfg.market };
    t.diagnostic(JSON.stringify(observation));
    assert.equal(cfg.market, 'readonly');
    assert.equal(observation.readError, true);
    assert.equal(ctx.econ.marketReadonlyBy, 'reconcile');
    assert.ok(events.some(([e]) => e === 'econ_reconcile_refused'));
    // The hold rule (spec 8.1): an econ market on given after the hold, then a sweep with clean invariants, lifts it.
    setMarketMode(ctx.year.store, 'on'); ctx.econ.market.sweep();
    assert.equal(ctx.econ.market.mode(), 'on');
  } finally { await ctx?.stop(); cs.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('a reconcile that throws on a later step (a forget) also raises the hold; nothing is half-trusted', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'econ-r16-forget-'));
  const cs = openStore({ file: path.join(dir, 'chat.sqlite'), env: {} });
  let ctx;
  try {
    ctx = await startServer({ attach: false, env: { ECON_MARKET: '1' }, yearOpts: { dbFile: path.join(dir, 'year.sqlite') }, chatStore: cs });
    cs.signIn({ emailHash: 'r16-live', name: () => 'Calm Otter 33', ipHash: 'test', terms: null, tokenHash: 'r16', sessionMs: 3600000 });
    ctx.year.store.account('r16-deleted');
    const deleted = cs.deletedPids;
    cs.deletedPids = () => [{ pid: 'r16-deleted' }];
    const forget = ctx.year.forget;
    ctx.year.forget = () => { throw Error('forget unavailable'); };
    try { ctx.attach(); } finally { ctx.year.forget = forget; cs.deletedPids = deleted; }
    assert.equal(ctx.econ.reconcileResult.refused, true);
    assert.equal(ctx.econ.market.mode(), 'readonly');
    assert.equal(ctx.econ.marketReadonlyBy, 'reconcile');
  } finally { await ctx?.stop(); cs.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('with two tabs, a failed econ_cfg send to one tab never undoes the attach: the other tab is answered, the failed one is answered at its next hello, and close leaves no listener behind', async (t) => {
  const ctx = await startServer({ attach: false });
  try {
    const a = await ctx.client(), b = await ctx.client();
    await hello(ctx, a);
    const conns = [a, b].map((cl) => ctx.hub.conns.get(cl.id));
    const before = conns.map((c) => c.ws.listenerCount('close'));
    const origMsg = conns.map((c) => c.onMsg);
    const previous = ctx.hub.send;
    ctx.hub.send = (conn, frame) => {
      if (conn === conns[1] && frame.t === 'econ_cfg') throw Error('configuration delivery unavailable');
      return previous.call(ctx.hub, conn, frame);
    };
    let attached;
    try { attached = ctx.attach(); } finally { ctx.hub.send = previous; }
    await until(() => a.inbox.some((m) => m.t === 'econ_state'), 8000, 'tab a told and answered at the attach');
    const frames = a.inbox.filter((m) => m.t.startsWith('econ_')).map((m) => (m.t === 'econ_cfg' ? [m.t, m.on] : [m.t]));
    const during = conns.map((c) => c.ws.listenerCount('close'));
    a.clear(); a.send({ t: 'econ_hello' }); await until(() => a.inbox.some((m) => m.t === 'econ_state'), 8000, 'tab a answers a hello');
    const response = a.inbox.filter((m) => m.t.startsWith('econ_')).length;
    t.diagnostic(JSON.stringify({ attached: !!attached, before, during, frames, response, yearListeners: ctx.year.holderListenerCount }));
    // The rule: a send
    // failure affects that socket only and never undoes the attach. The property: no tab is advertised ECON and then
    // left unanswered, and no listener of ECON's is left behind.
    assert.ok(attached, 'the attach stands');
    assert.ok(frames.some(([k, on]) => k === 'econ_cfg' && on), 'tab a was told after the attach succeeded');
    assert.ok(response > 0, 'and it is answered');
    assert.ok(!b.inbox.some((m) => m.t === 'econ_cfg'), 'tab b got nothing yet');
    b.send({ t: 'year_hello' }); await until(() => b.yearState);
    b.send({ t: 'econ_hello' }); await until(() => b.find((m) => m.t === 'econ_cfg') && b.econ, 8000, 'tab b answered');
    assert.deepEqual(during, before.map((n) => n + 1), 'one close cleanup of ECON per socket while attached');
    ctx.econ.close(); ctx.econ = null;
    assert.deepEqual(conns.map((c) => c.ws.listenerCount('close')), before, 'none left after close');
    assert.deepEqual(conns.map((c) => c.onMsg), origMsg);
  } finally { await ctx.stop(); }
});

test('a socket adopt that throws on either half leaves neither half attached; the attach and the other tab stand', async (t) => {
  for (const half of ['message', 'close']) {
    const ctx = await startServer({ attach: false });
    try {
      const a = await ctx.client(), b = await ctx.client();
      await hello(ctx, a);
      const sb = ctx.hub.conns.get(b.id);
      const orig = sb.onMsg;
      const before = { close: sb.ws.listenerCount('close'), message: sb.ws.listeners('message').slice() };
      // The half under test throws once on tab b only: `on('message', …)` after the close cleanup and the removal of the
      // original listener (the last step), or `once('close', …)` (the first step).
      const method = half === 'message' ? 'on' : 'once';
      const real = sb.ws[method];
      sb.ws[method] = function (ev, fn) {
        if (ev === half && fn !== orig) { sb.ws[method] = real; throw Error(`${half} listener unavailable`); }
        return real.call(this, ev, fn);
      };
      let attached;
      try { attached = ctx.attach(); } finally { sb.ws[method] = real; }
      await until(() => a.inbox.some((m) => m.t === 'econ_state'), 8000, 'tab a told and answered');
      const after = { close: sb.ws.listenerCount('close'), message: sb.ws.listeners('message').slice() };
      t.diagnostic(JSON.stringify({ half, attached: !!attached, close: [before.close, after.close], message: [before.message.length, after.message.length] }));
      assert.ok(attached, 'the attach stands');
      assert.equal(after.close, before.close, 'no close cleanup of ECON left on tab b');
      assert.deepEqual(after.message, before.message, 'tab b has exactly its original message listeners');
      assert.equal(sb.onMsg, orig);
      assert.ok(!b.inbox.some((m) => m.t.startsWith('econ_')), 'tab b was told nothing');
      // Tab b still works through its original handler.
      b.send({ t: 'year_hello' }); await until(() => b.yearState, 8000, 'tab b answered by YEAR');
      // close() leaves tab a as it was too.
      ctx.econ.close(); ctx.econ = null;
      assert.deepEqual([sb.ws.listenerCount('close'), sb.onMsg], [before.close, orig]);
    } finally { await ctx.stop(); }
  }
});

test('econ report says where a reconcile hold is shown (spec 8.1)', async (t) => {
  const cs = openStore({ file: ':memory:', env: {} });
  const c = await startServer({ attach: false, env: { ECON_MARKET: '1' }, chatStore: cs });
  try {
    c.year.store.account('existing');
    c.attach();
    const r = report(c.year.store, c.econ.store);
    const modes = r.lines.filter((l) => l.includes('market_mode') || l.includes('reconcile'));
    t.diagnostic(JSON.stringify({ owner: c.econ.marketReadonlyBy, mode: c.econ.market.mode(), report: modes }));
    assert.ok(modes.some((l) => l.includes('reconcile')));
    assert.ok(modes.some((l) => /running server's memory; see its econ_market_mode and econ_reconcile_refused log lines/.test(l)));
  } finally { await c.stop(); cs.close(); }
});

test('a player who stays at the task after a server clock correction can claim once time has caught up', async (t) => {
  const ctx = await startServer();
  try {
    const player = await ctx.client();
    const holder = await hello(ctx, player);
    declare(ctx, holder, 'math');
    jump(ctx, 120000);
    assert.ok((await send(player, { t: 'econ_enrol', courseId: 'math-1' })).ok);
    const task = ctx.econ.store.openTasks(holder)[0];
    jump(ctx, -60000);
    await standAtTask(ctx, player, holder, task.seq);
    const arrived = ctx.econ.store.openTasks(holder)[0].arrivedAt;
    assert.ok(arrived < task.created);
    jump(ctx, 70000);
    ctx.hub.tickOnce();
    const result = await send(player, { t: 'econ_task', taskId: task.seq });
    // With the claim made the task is gone, so the test ends at the asserted claim.
    t.diagnostic(JSON.stringify({ created: task.created, arrived, claimAt: ctx.clock, elapsedAtPlace: ctx.clock - arrived, ok: result.ok, code: result.code }));
    assert.equal(result.ok, true);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('an arrival later than now (clock set back while standing) is moved to now by the tick; the claim opens one dwell later', async () => {
  const ctx = await startServer();
  try {
    const player = await ctx.client();
    const holder = await hello(ctx, player);
    declare(ctx, holder, 'math');
    jump(ctx, 120000);
    assert.ok((await send(player, { t: 'econ_enrol', courseId: 'math-1' })).ok);
    const task = ctx.econ.store.openTasks(holder)[0];
    await standAtTask(ctx, player, holder, task.seq);
    const arrived = ctx.econ.store.openTasks(holder)[0].arrivedAt;
    assert.ok(arrived >= task.created);
    // The clock goes back 10 minutes while the player stays: arrival and creation are now in the future.
    jump(ctx, -600000);
    ctx.hub.tickOnce();
    await until(() => ctx.econ.store.openTasks(holder)[0].arrivedAt === ctx.clock, 8000, 'the tick clamped the arrival');
    const after = ctx.econ.store.openTasks(holder)[0];
    assert.equal(after.arrivedAt, ctx.clock, 'arrival moved to now');
    assert.equal(after.created, ctx.clock, 'creation moved to now');
    const early = await send(player, { t: 'econ_task', taskId: task.seq });
    assert.equal(early.code, 'too_soon_at_place');
    jump(ctx, TASK_DWELL_MS); ctx.hub.tickOnce();
    const r = await send(player, { t: 'econ_task', taskId: task.seq });
    assert.equal(r.ok, true, JSON.stringify(r));
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('a guest purchase replayed after an offline merge and ten days away is a tombstone on first hello', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'econ-receipt-age-'));
  const file = path.join(dir, 'year.sqlite');
  let ctx = await startServer({ yearOpts: { dbFile: file } }), oldYear;
  try {
    const ys = ctx.year.store, es = ctx.econ.store;
    const g = ys.createGuest('fixture-guest').id, a = ys.account('fixture-account').id;
    const receipt = 'offline_page_order';
    es.grant(g, 'book.math', 1, { ledgerKind: 'admin', silver: 2000, system: true });
    assert.equal(es.withRequest(g, receipt, () => es.pageBuyInTx(g)).pages, 2);
    const at = ctx.clock;
    await ctx.stop(); ctx = null;
    oldYear = openYearStore({ file, now: () => at + 60000 });
    assert.equal(oldYear.mergeGuestToAccount(g, a).merged, true);
    oldYear.close(); oldYear = null;
    ctx = await startServer({ attach: false, yearOpts: { dbFile: file } });
    ctx.advance(10 * 86400000);
    const attached = ctx.attach();
    const client = await ctx.client();
    const conn = ctx.hub.conns.get(client.id); conn.account = { pid: 'fixture-account' };
    client.send({ t: 'year_hello' }); await until(() => client.yearState?.holderKind === 'account');
    client.send({ t: 'econ_hello' }); await until(() => client.econ);
    client.send({ t: 'econ_page_buy', req: receipt });
    const result = await client.result(receipt);
    const row = ctx.year.store.db.prepare('SELECT holder,length(result) AS bytes FROM econ_requests WHERE req_id=?').get(receipt);
    attached._internals.hourly();
    client.clear(); ctx.advance(1000); client.send({ t: 'econ_page_buy', req: receipt });
    const pruned = await client.result(receipt);
    const charges = ctx.year.store.db.prepare("SELECT count(*) n FROM econ_ledger WHERE req_id=? AND kind='page_buy'").get(receipt).n;
    t.diagnostic(JSON.stringify({ afterHourly: pruned.code, charges, ageDays: (ctx.clock - at) / 86400000, merged: attached.store.mergedGuest(g), receiptHolder: row.holder, receiptBytes: row.bytes, holder: a, reply: result, pages: attached.store.stateOf(a).pages }));
    assert.equal(result.code, 'stale_req');
    assert.deepEqual([pruned.code, charges, row.holder, row.bytes], ['stale_req', 1, Number(a), 0]);
  } finally { oldYear?.close(); await ctx?.stop(); rmSync(dir, { recursive: true, force: true }); }
});

test('a receipt still inside the 7 days when a delayed merge replays keeps its result on the account', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'econ-receipt-young-'));
  const file = path.join(dir, 'year.sqlite');
  let ctx = await startServer({ yearOpts: { dbFile: file } }), oldYear;
  try {
    const ys = ctx.year.store, es = ctx.econ.store;
    const g = ys.createGuest('young-guest').id, a = ys.account('young-account').id;
    es.grant(g, 'book.math', 1, { ledgerKind: 'admin', silver: 2000, system: true });
    assert.equal(es.withRequest(g, 'young_page_order', () => es.pageBuyInTx(g)).pages, 2);
    const at = ctx.clock;
    await ctx.stop(); ctx = null;
    oldYear = openYearStore({ file, now: () => at + 60000 });
    assert.equal(oldYear.mergeGuestToAccount(g, a).merged, true);
    oldYear.close(); oldYear = null;
    ctx = await startServer({ attach: false, yearOpts: { dbFile: file } });
    ctx.advance(6 * 86400000);
    ctx.attach();
    assert.ok(ctx.econ.store.mergedGuest(g));
    const row = ctx.year.store.db.prepare('SELECT holder, length(result) AS bytes FROM econ_requests WHERE req_id = ?').get('young_page_order');
    assert.equal(row.holder, Number(a)); assert.ok(row.bytes > 0, 'still a result, not a tombstone');
  } finally { oldYear?.close(); await ctx?.stop(); rmSync(dir, { recursive: true, force: true }); }
});

// ---- claims, sessions and entitlements, each in its own event order ----

async function r17AccountTab(ctx, pid) {
  const player = await ctx.client();
  ctx.hub.conns.get(player.id).account = { pid };
  player.send({ t: 'year_hello' });
  await until(() => player.yearState?.holderKind === 'account');
  player.send({ t: 'econ_hello' });
  await until(() => player.econ);
  return player;
}

test('a clock correction before the first arrival grants at the end of the published three-second dwell', async (t) => {
  const ctx = await startServer();
  clearInterval(ctx.hub._tickTimer);
  try {
    const player = await ctx.client(), h = await hello(ctx, player);
    declare(ctx, h, 'math');
    const first = nextTasks({ holderId: h, seq: 0, deptIds: ['math'] })[0], pos = place(first.place);
    await moveAndWalk(player, ctx, pos.x, pos.z);
    assert.equal((await send(player, { t: 'econ_enrol', courseId: 'math-1' })).ok, true);
    const task = () => ctx.econ.store.openTasks(h).find((row) => row.seq === first.seq);
    assert.equal(task().arrivedAt, null);
    jump(ctx, -60000); ctx.hub.tickOnce();
    const start = ctx.clock, arrival = task().arrivedAt, createdFirst = task().created;
    assert.equal(arrival, start);
    for (let i = 0; i < 3; i++) { jump(ctx, 1000); ctx.hub.tickOnce(); }
    player.send({ t: 'econ_task', taskId: first.seq, req: 'clock_arrive3' });
    const reply = await player.result('clock_arrive3');
    const firstReplyAt = ctx.clock;
    jump(ctx, 1000); ctx.hub.tickOnce();
    player.send({ t: 'econ_task', taskId: first.seq, req: 'clock_arrive4' });
    const second = await player.result('clock_arrive4');
    t.diagnostic(JSON.stringify({ elapsed: firstReplyAt - start, arrival, createdFirst, firstReply: reply.code ?? 'ok', at4000: second.ok }));
    assert.equal(reply.ok, true);
    assert.equal(createdFirst, start, 'the arrival tick also moved the creation to now');
  } finally { await ctx.stop(); }
});

test('an offline course merge frees the completed course enrolment, as the same live merge does', async (t) => {
  const runs = [];
  for (const offline of [false, true]) {
    const dir = mkdtempSync(path.join(tmpdir(), 'review-course-')), file = path.join(dir, 'year.sqlite');
    let ctx = await startServer({ yearOpts: { dbFile: file }, env: { NO_DAILY_CAP: '1' } });
    try {
      const ys = ctx.year.store, es = ctx.econ.store, course = courseById('math-1');
      const g = ys.createGuest('course-guest').id, a = ys.account('course-account').id;
      declare(ctx, g, 'math'); declare(ctx, a, 'math');
      assert.equal(es.enrol(a, course.id).ok, true);
      assert.equal(es.enrol(g, course.id).ok, true);
      ys.grantDeed(g, 'q:' + course.questId, 0, 0, ctx.clock);
      for (let i = 0; i < course.sessionsRequired; i++) {
        if (i === course.sessionsRequired - 1) booksBeforeLast(ys.db, g, course.id);
        ctx.advance(60000); assert.equal(ys.recordCourseSession(g, course.id, 0, ctx.clock).ok, true);
      }
      passByRead(ys, es, g, course.id, ctx.clock);
      if (offline) {
        const at = ctx.clock;
        await ctx.stop(); ctx = null;
        const off = openYearStore({ file, now: () => at, noDailyCap: true });
        try { assert.equal(off.mergeGuestToAccount(g, a).merged, true); } finally { off.close(); }
        ctx = await startServer({ yearOpts: { dbFile: file }, env: { NO_DAILY_CAP: '1' } });
      } else { assert.equal(ys.mergeGuestToAccount(g, a).merged, true); }
      const player = await r17AccountTab(ctx, 'course-account');
      const result = await send(player, { t: 'econ_enrol', courseId: 'math-2' });
      runs.push({ offline, completed: ctx.year.store.stateOf(a).coursesCompleted, enrol: player.econ.enrol, admitted: result.ok, code: result.code,
        debt: ctx.econ.store.debtOf(a), invariants: ctx.econ.store.checkInvariants(), silver: ctx.econ.store.stateOf(a).silver,
        rewards: Number(ctx.year.store.db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'course_reward'").get(a).n) });
    } finally { await ctx?.stop(); rmSync(dir, { recursive: true, force: true }); }
  }
  t.diagnostic(JSON.stringify(runs));
  assert.equal(runs[0].admitted, true);
  assert.equal(runs[1].admitted, true);
  // The live and offline paths converge: same enrolment, debt, invariants, Wolf Bucks and reward rows.
  const view = (r) => ({ enrol: r.enrol, debt: r.debt, invariants: r.invariants, silver: r.silver, rewards: r.rewards });
  assert.deepEqual(view(runs[1]), view(runs[0]));
});

test('an unavailable chat store at restart keeps a previous unrepaired reconcile hold', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'review-chat-')), file = path.join(dir, 'year.sqlite');
  const env = { DATA_DIR: dir, PORT: '0', HOST: '127.0.0.1', QUIET: '1', YEAR_ENABLED: '1', ECON_ENABLED: '1', ECON_MARKET: '1' };
  const observations = [];
  const seed = openYearStore({ file }); seed.account('in-year-only'); seed.close();
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt === 1) {
        renameSync(path.join(dir, 'chat.sqlite'), path.join(dir, 'chat.saved.sqlite'));
        mkdirSync(path.join(dir, 'chat.sqlite'));
      }
      const srv = await createPresenceServer(loadConfig(env), { huntModule: false, ambientModule: false, simModule: false });
      const { year, econ } = bootYearEcon(srv.hub, env, { yearOpts: { campus: yearCampus, dbFile: file } });
      let tab;
      try {
        tab = await connectClient(srv.url);
        const cfg = await until(() => tab.find((m) => m.t === 'econ_cfg'));
        observations.push({ hasChat: !!srv.hub.chat, refused: econ.reconcileResult?.refused ?? null, market: cfg.market });
      } finally { await tab?.close(); econ?.close(); year?.close(); await srv.stop(); }
    }
    t.diagnostic(JSON.stringify(observations));
    assert.equal(observations[0].market, 'readonly');
    assert.equal(observations[1].market, 'readonly');
    assert.equal(observations[1].hasChat, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a ten-day receipt on an unmerged account is stale on the first request after restart', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'review-receipt-')), file = path.join(dir, 'year.sqlite');
  let ctx = await startServer({ yearOpts: { dbFile: file } });
  try {
    const pid = 'receipt-account', ys = ctx.year.store, es = ctx.econ.store, a = ys.account(pid).id;
    es.grant(a, 'book.math', 1, { ledgerKind: 'admin', system: true, silver: 2200 });
    const player = await r17AccountTab(ctx, pid);
    const req = 'sameholder_page';
    assert.equal((await send(player, { t: 'econ_page_buy', req })).ok, true);
    await ctx.stop(); ctx = null;
    ctx = await startServer({ attach: false, yearOpts: { dbFile: file } }); ctx.advance(10 * 86400000); ctx.attach();
    const after = await r17AccountTab(ctx, pid);
    const result = await send(after, { t: 'econ_page_buy', req });
    ctx.econ._internals.hourly(); after.clear();
    const swept = await send(after, { t: 'econ_page_buy', req });
    const n = ctx.year.store.db.prepare("SELECT count(*) n FROM econ_ledger WHERE kind='page_buy' AND holder=?").get(a).n;
    t.diagnostic(JSON.stringify({ ageDays: 10, first: result, afterHourly: swept, charges: n }));
    assert.equal(result.code, 'stale_req');
    assert.deepEqual([swept.code, n], ['stale_req', 1]);
  } finally { await ctx?.stop(); rmSync(dir, { recursive: true, force: true }); }
});

test('dropping and resuming a grandfathered course keeps the remaining sessions pass-free', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'review-grandfather-')), file = path.join(dir, 'year.sqlite');
  let ctx = await startServer({ yearOpts: { dbFile: file }, env: { NO_DAILY_CAP: '1' } });
  try {
    const pid = 'grandfather-account', a = ctx.year.store.account(pid).id;
    declare(ctx, a, 'math');
    assert.equal(ctx.year.store.recordCourseSession(a, 'math-1', 0, ctx.clock).ok, true);
    await ctx.stop(); ctx = null;
    ctx = await startServer({ yearOpts: { dbFile: file }, env: { NO_DAILY_CAP: '1', ECON_BOOK_GATE: '1' } });
    const player = await r17AccountTab(ctx, pid);
    const before = ctx.econ.store.enrolled(a);
    assert.equal(before[0].grandfathered, true);
    assert.equal((await send(player, { t: 'econ_unenrol', courseId: 'math-1' })).ok, true);
    assert.equal((await send(player, { t: 'econ_enrol', courseId: 'math-1' })).ok, true);
    const after = ctx.econ.store.enrolled(a);
    const session = ctx.year.store.recordCourseSession(a, 'math-1', 0, ctx.clock);
    const retained = ctx.year.store.stateOf(a).courseSessions['math-1'].count;
    t.diagnostic(JSON.stringify({ before: before[0].grandfathered, after: after[0].grandfathered, retained, session: session.code || 'ok' }));
    assert.equal(session.ok, true);
    assert.equal(after[0].grandfathered, true);
  } finally { await ctx?.stop(); rmSync(dir, { recursive: true, force: true }); }
});

test('every boot starts held; a clean reconcile with chat opens; no chat with YEAR accounts stays held; no YEAR accounts at all is a complete, clean run', async () => {
  // No chat, one YEAR account: held (chat unavailable).
  let c = await startServer({ attach: false, env: { ECON_MARKET: '1' } });
  try {
    c.year.store.account('no-chat');
    c.attach();
    assert.deepEqual([c.econ.market.mode(), c.econ.marketReadonlyBy, c.econ.reconcileResult.reason], ['readonly', 'reconcile', 'chat_unavailable']);
    // The live rule still lifts it: an econ market on given after the hold, then a clean sweep.
    setMarketMode(c.year.store, 'on'); c.econ.market.sweep();
    assert.equal(c.econ.market.mode(), 'on');
  } finally { await c.stop(); }
  // No chat, no YEAR account: nothing to reconcile, the run is complete and clean.
  c = await startServer({ env: { ECON_MARKET: '1' } });
  try {
    assert.deepEqual([c.econ.market.mode(), c.econ.marketReadonlyBy], ['on', null]);
  } finally { await c.stop(); }
  // A live chat account: clean, open.
  const cs = openStore({ file: ':memory:', env: {} });
  const pid = cs.signIn({ emailHash: 'r17live', name: () => 'Calm Otter 33', ipHash: 'test', terms: null, tokenHash: 'r17live', sessionMs: 3600000 }).row.pid;
  c = await startServer({ attach: false, env: { ECON_MARKET: '1' }, chatStore: cs });
  try {
    c.year.store.account(pid);
    c.attach();
    assert.deepEqual([c.econ.market.mode(), c.econ.marketReadonlyBy, c.econ.reconcileResult.refused ?? false], ['on', null, false]);
  } finally { await c.stop(); cs.close(); }
});

test('the marker survives drop and re-enrol, moves with a merge (carrying or dropped), and goes with forget; the pass writes it once', async () => {
  const ctx = await startServer({ attach: false, env: { NO_DAILY_CAP: '1', ECON_BOOK_GATE: '1' } });
  try {
    const ys = ctx.year.store;
    const g = Number(ys.createGuest('gf-guest').id), a = Number(ys.account('gf-account').id);
    declare(ctx, g, 'math');
    assert.equal(ys.recordCourseSession(g, 'math-1', 0, ctx.clock).ok, true);
    ctx.attach();
    const es = ctx.econ.store;
    const marks = (h) => ys.db.prepare('SELECT course_id FROM econ_grandfather WHERE holder = ? ORDER BY course_id').all(h).map((r) => r.course_id);
    assert.deepEqual(marks(g), ['math-1']);
    assert.equal(es.unenrol(g, 'math-1').ok, true);
    assert.deepEqual(marks(g), ['math-1'], 'drop keeps the marker');
    assert.deepEqual(es.enrol(g, 'math-1'), { ok: true, courseId: 'math-1', grandfathered: true });
    // The guest's merge moves the marker with YEAR's sessions; the account's next session of the course is pass-free.
    assert.equal(ys.mergeGuestToAccount(g, a).merged, true);
    assert.deepEqual([marks(g), marks(a)], [[], ['math-1']]);
    assert.ok(es.enrolled(a).some((e) => e.courseId === 'math-1' && e.grandfathered));
    ctx.advance(60000);
    const passes = () => es.stateOf(a).passes.math ?? 0;
    const p0 = passes();
    assert.equal(ys.recordCourseSession(a, 'math-1', 0, ctx.clock).ok, true);
    assert.equal(passes(), p0, 'no pass used');
    // A second boot does not rerun the pass (gate_on_at is set).
    const n = Number(ys.db.prepare('SELECT COUNT(*) AS n FROM econ_grandfather').get().n);
    ctx.econ.close(); ctx.attach();
    assert.equal(Number(ys.db.prepare('SELECT COUNT(*) AS n FROM econ_grandfather').get().n), n);
    // Forget takes the marker with the account.
    assert.ok(ys.forgetAccount('gf-account'));
    assert.deepEqual(marks(a), []);
    assert.deepEqual(ctx.econ.store.checkInvariants(), []);
  } finally { await ctx.stop(); }
});

test('an empty merge and a dropped merge move the marker too, before their early returns', async () => {
  const ctx = await startServer({ attach: false, env: { NO_DAILY_CAP: '1', ECON_BOOK_GATE: '1' } });
  try {
    const ys = ctx.year.store;
    const a = Number(ys.account('gf2-account').id);
    const g1 = Number(ys.createGuest('gf2-empty').id), g2 = Number(ys.createGuest('gf2-carry').id), g3 = Number(ys.createGuest('gf2-drop').id);
    // g1 stays undeclared (no starter owed): a merge settles the guest first, and a declared guest that has
    // not had its starter would be paid it there and carry.
    for (const [g, dept, course] of [[g1, null, 'math-1'], [g2, 'cse', 'cse-1'], [g3, 'nres', 'nres-1']]) {
      if (dept) declare(ctx, g, dept);
      assert.equal(ys.recordCourseSession(g, course, 0, ctx.clock).ok, true);
    }
    ctx.attach();
    const es = ctx.econ.store;
    const marks = (h) => ys.db.prepare('SELECT course_id FROM econ_grandfather WHERE holder = ? ORDER BY course_id').all(h).map((r) => r.course_id);
    // g1 drops its grandfathered course and holds nothing ECON carries: its merge is the empty path.
    assert.equal(es.unenrol(g1, 'math-1').ok, true);
    const held = (h) => ['econ_items', 'econ_passes', 'econ_enrol'].map((t) => Number(ys.db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE holder = ?`).get(h).n));
    assert.deepEqual([held(g1), es.stateOf(g1).silver ?? 0], [[0, 0, 0], 0], 'g1 holds nothing ECON carries');
    const r1 = ys.mergeGuestToAccount(g1, a);
    assert.equal(r1.merged, true);
    assert.deepEqual([marks(g1), marks(a)], [[], ['math-1']], 'the empty merge moved the marker');
    // g2 carries (its launch starter); g3, the next guest that carries, is dropped.
    assert.equal(ys.mergeGuestToAccount(g2, a).merged, true);
    assert.ok(es.enrolled(a).some((e) => e.courseId === 'cse-1'), 'the carrying merge brought its enrolment');
    assert.equal(ys.mergeGuestToAccount(g3, a).merged, true);
    assert.deepEqual(held(g3), [0, 0, 0]);
    // Enrolments never decide the carry and move under enrol hygiene on every merge, dropped too.
    assert.ok(es.enrolled(a).some((e) => e.courseId === 'nres-1'), 'the dropped merge brought its enrolment');
    assert.deepEqual([marks(g2), marks(g3), marks(a)], [[], [], ['cse-1', 'math-1', 'nres-1']]);
    // The account enrols in each as a grandfathered course (no pass, outside the four).
    for (const c of ['math-1', 'nres-1']) {
      if (!es.enrolled(a).some((e) => e.courseId === c)) assert.deepEqual(es.enrol(a, c), { ok: true, courseId: c, grandfathered: true });
    }
    assert.ok(['math-1', 'cse-1', 'nres-1'].every((c) => es.enrolled(a).some((e) => e.courseId === c && e.grandfathered)));
    assert.deepEqual(es.checkInvariants(), []);
  } finally { await ctx.stop(); }
});

// ---- Every merge settles both sides first; any unreadable stored receipt is a tombstone ----

/** A holder's ECON state, field by field, for path comparisons: wallet, bag, passes, enrolment, ledger sums per kind. */
function r18View(ctx, h) {
  const es = ctx.econ.store, st = es.stateOf(h);
  const items = st.items.map((i) => `${i.kind}:${i.qty}:${i.bound ? 'b' : 'u'}:${i.place}`).sort();
  const ledger = ctx.year.store.db.prepare(`SELECT kind, note, SUM(silver_delta) AS s, SUM(qty_delta) AS q, SUM(pass_delta) AS p, COUNT(*) AS n
    FROM econ_ledger WHERE holder = ? AND kind NOT IN ('merge_in') GROUP BY kind, note ORDER BY kind, note`).all(h)
    .map((r) => `${r.kind}:${r.note ?? ''}:${r.s}:${r.q}:${r.p}:${r.n}`);
  const mergeIn = ctx.year.store.db.prepare("SELECT item_kind, SUM(silver_delta) AS s, SUM(qty_delta) AS q FROM econ_ledger WHERE holder = ? AND kind = 'merge_in' GROUP BY item_kind ORDER BY item_kind").all(h)
    .map((r) => `${r.item_kind ?? ''}:${r.s}:${r.q}`);
  return { silver: st.silver, pages: st.pages, items, passes: st.passes, enrol: st.enrol, ledger, mergeIn, debt: es.debtOf(h), invariants: es.checkInvariants() };
}

function r18Graduate(ctx, h, courseId) {
  const ys = ctx.year.store, course = courseById(courseId);
  ys.grantDeed(h, 'q:' + course.questId, 0, 0, ctx.clock);
  for (let i = 0; i < course.sessionsRequired; i++) {
    ctx.advance(60000);
    if (i === course.sessionsRequired - 1) booksBeforeLast(ys.db, h, course.id);
    assert.equal(ys.recordCourseSession(h, course.id, 0, ctx.clock).ok, true);
  }
  passByRead(ys, ctx.econ?.store, h, course.id, ctx.clock);
  assert.ok(ys.stateOf(h).coursesCompleted.includes(course.id));
}

// The account finished math-1 before launch; a guest declared with ECON on,
// then finished math-1 while ECON was off; then it signs in, with or without a guest econ_hello first.
async function r18EntitlementRun({ guestHello, accountHasCourse }) {
  const dir = mkdtempSync(path.join(tmpdir(), 'r18-entitlement-'));
  const open = (attach) => startServer({ attach, env: { NO_DAILY_CAP: '1' }, yearOpts: { dbFile: path.join(dir, 'year.sqlite') } });
  let ctx = await open(false);
  try {
    const ys = ctx.year.store, a = Number(ys.account('existing-student').id);
    declare(ctx, a, 'math');
    if (accountHasCourse) r18Graduate(ctx, a, 'math-1');
    ctx.attach();
    const tab = await ctx.client(), g = await hello(ctx, tab);
    declare(ctx, g, 'math');
    const token = tab.yearToken;
    assert.equal(typeof token, 'string');
    await ctx.stop(); ctx = null; ctx = await open(false);
    r18Graduate(ctx, g, 'math-1');
    await ctx.stop(); ctx = null; ctx = await open(true);
    assert.equal(ctx.econ.store.debtOf(g), null, 'a completion made while ECON was off is no debt');
    const returning = await ctx.client();
    if (guestHello) {
      assert.equal(await hello(ctx, returning, token), g);
      assert.equal(ctx.econ.store.debtOf(g), null);
    }
    ctx.hub.conns.get(returning.id).account = { pid: 'existing-student' };
    returning.send({ t: 'year_hello', token });
    await until(() => ctx.econ.store.mergedGuest(g), 8000, 'merge ran');
    const view = r18View(ctx, a);
    const rewards = Number(ctx.year.store.db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'course_reward' AND note = 'math-1' AND silver_delta > 0").get().n);
    return { ...view, rewardsPaid: rewards, ungranted: ctx.econ.store.ungranted().courses.filter((r) => r.holder === a).map((r) => r.courseId) };
  } finally { await ctx?.stop(); rmSync(dir, { recursive: true, force: true }); }
}

test('a direct sign-in and a hello-first sign-in reach the same state; the guest\'s ECON-off completion pays nothing (300 WB = the account\'s welcome and two starters, no box)', async (t) => {
  const beforeSignIn = await r18EntitlementRun({ guestHello: true, accountHasCourse: true });
  const direct = await r18EntitlementRun({ guestHello: false, accountHasCourse: true });
  t.diagnostic(JSON.stringify({ beforeSignIn: { silver: beforeSignIn.silver, items: beforeSignIn.items }, direct: { silver: direct.silver, items: direct.items } }));
  // ECON pays only for what it sees. The account's starter comes from the launch snapshot, the
  // guest's from its live declaration (carried in its Wolf Bucks); the guest's math-1 was finished with ECON off.
  // The launch-time account's own welcome settles at merge step (b), before the body: 300 = its welcome and
  // starter plus the guest's starter.
  assert.equal(beforeSignIn.silver, 300);
  assert.equal(beforeSignIn.items.filter((i) => i.startsWith('box.wear:')).length, 0);
  assert.equal(beforeSignIn.rewardsPaid, 0);
  assert.deepEqual(beforeSignIn.ungranted, [], 'the account\'s own math-1 is from before launch (baseline)');
  assert.deepEqual(direct, beforeSignIn, 'field by field');
});

test('the account lacks the course the merge brings; no reward by either path, and the report lists it', async (t) => {
  const beforeSignIn = await r18EntitlementRun({ guestHello: true, accountHasCourse: false });
  const direct = await r18EntitlementRun({ guestHello: false, accountHasCourse: false });
  t.diagnostic(JSON.stringify({ beforeSignIn: { silver: beforeSignIn.silver, rewards: beforeSignIn.rewardsPaid, ledger: beforeSignIn.ledger }, direct: { silver: direct.silver, rewards: direct.rewardsPaid, ledger: direct.ledger } }));
  assert.equal(beforeSignIn.rewardsPaid, 0, 'no math-1 reward in the whole database');
  assert.equal(beforeSignIn.silver, 300, 'F5: the account\'s own launch welcome, its starter and the guest\'s');
  assert.deepEqual(beforeSignIn.ungranted, ['math-1']);
  assert.deepEqual(direct, beforeSignIn, 'field by field');
});

test('a carrying guest keeps its already-enrolled next course across a live or offline merge; both end in the same state', async (t) => {
  const runs = [];
  for (const offline of [false, true]) {
    const dir = mkdtempSync(path.join(tmpdir(), 'r18-course-')), file = path.join(dir, 'year.sqlite');
    let ctx = await startServer({ yearOpts: { dbFile: file }, env: { NO_DAILY_CAP: '1' } });
    try {
      const ys = ctx.year.store, es = ctx.econ.store, course = courseById('math-1');
      const g = ys.createGuest('course-guest').id, a = ys.account('course-account').id;
      declare(ctx, g, 'math'); declare(ctx, a, 'math');
      assert.equal(es.enrol(a, course.id).ok, true);
      assert.equal(es.enrol(g, course.id).ok, true);
      ys.grantDeed(g, 'q:' + course.questId, 0, 0, ctx.clock);
      for (let i = 0; i < course.sessionsRequired; i++) {
        if (i === course.sessionsRequired - 1) booksBeforeLast(ys.db, g, course.id);
        ctx.advance(60000); assert.equal(ys.recordCourseSession(g, course.id, 0, ctx.clock).ok, true);
      }
      passByRead(ys, es, g, course.id, ctx.clock);
      assert.equal(es.enrol(g, 'math-2').ok, true);
      if (offline) {
        const at = ctx.clock;
        await ctx.stop(); ctx = null;
        const off = openYearStore({ file, now: () => at, noDailyCap: true });
        try { assert.equal(off.mergeGuestToAccount(g, a).merged, true); } finally { off.close(); }
        ctx = await startServer({ yearOpts: { dbFile: file }, env: { NO_DAILY_CAP: '1' } });
      } else { assert.equal(ys.mergeGuestToAccount(g, a).merged, true); }
      const player = await r17AccountTab(ctx, 'course-account');
      const before = ctx.econ.store.enrolled(a).map((r) => r.courseId);
      const result = await send(player, { t: 'econ_enrol', courseId: 'math-2' });
      runs.push({ offline, before, completed: ctx.year.store.stateOf(a).coursesCompleted, admitted: result.ok, code: result.code, view: r18View(ctx, a) });
    } finally { await ctx?.stop(); rmSync(dir, { recursive: true, force: true }); }
  }
  t.diagnostic(JSON.stringify(runs.map((r) => ({ offline: r.offline, before: r.before, code: r.code, enrol: r.view.enrol }))));
  assert.equal(runs[0].admitted, true);
  assert.deepEqual(runs[0].before, ['math-2']);
  assert.deepEqual(runs[1].before, runs[0].before);
  assert.deepEqual({ ...runs[1], offline: true }, { ...runs[0], offline: true }, 'live and offline, field by field');
});

test('any unreadable stored receipt is a tombstone: text time, out-of-range integer time, unparseable result; nothing runs', async (t) => {
  const ctx = await startServer();
  try {
    const tab = await ctx.client(), h = await hello(ctx, tab);
    const cases = [['at', 'unreadable-date'], ['at', 9223372036854775807n], ['result', '{not json'], ['result', '"a string"']];
    const codes = [];
    for (const [i, [col, value]] of cases.entries()) {
      const req = 'dated-receipt-' + i;
      assert.ok((await send(tab, { t: 'econ_sort', req })).ok);
      ctx.year.store.db.prepare(`UPDATE econ_requests SET ${col} = ? WHERE holder = ? AND req_id = ?`).run(value, h, req);
      tab.clear();
      codes.push((await send(tab, { t: 'econ_sort', req })).code);
    }
    t.diagnostic(JSON.stringify(codes));
    assert.deepEqual(codes, cases.map(() => 'stale_req'));
    assert.deepEqual(ctx.econ.store.checkInvariants(), []);
  } finally { await ctx.stop(); }
});

// ---- A settle runs the holder's own derivations first, then each merge; task refill last ----

/** Tasks of a holder whose department has no enrolled course (§4: with nothing enrolled there are no tasks). */
function r18StaleTasks(ctx, h) {
  const es = ctx.econ.store;
  const depts = new Set(es.enrolled(h).map((e) => courseById(e.courseId)?.deptId));
  return es.openTasks(h).filter((t) => !depts.has(t.deptId)).length;
}

test('the account\'s own stale tier-1 row (completed with ECON off) is cleaned before the merge; the guest\'s tier-2 arrives, live and offline alike', async (t) => {
  const runs = [];
  for (const offline of [false, true]) {
    const dir = mkdtempSync(path.join(tmpdir(), 'r18-neon-a-')), file = path.join(dir, 'year.sqlite');
    const open = (attach) => startServer({ attach, yearOpts: { dbFile: file }, env: { NO_DAILY_CAP: '1' } });
    let ctx = await open(true);
    try {
      const ys = ctx.year.store, es = ctx.econ.store;
      const g = Number(ys.createGuest('neon-a-guest').id), a = Number(ys.account('neon-a-account').id);
      declare(ctx, g, 'math'); declare(ctx, a, 'math');
      assert.equal(es.enrol(a, 'math-1').ok, true);
      assert.equal(es.enrol(g, 'math-1').ok, true);
      r18Graduate(ctx, g, 'math-1'); // ECON on: the guest is paid and unenrolled
      assert.equal(es.enrol(g, 'math-2').ok, true);
      await ctx.stop(); ctx = null; ctx = await open(false);
      r18Graduate(ctx, a, 'math-1'); // ECON off: the account's math-1 row goes stale
      const at = ctx.clock;
      if (offline) { assert.equal(ctx.year.store.mergeGuestToAccount(g, a).merged, true); }
      await ctx.stop(); ctx = null; ctx = await open(true);
      if (!offline) assert.equal(ctx.year.store.mergeGuestToAccount(g, a, at).merged, true);
      const player = await r17AccountTab(ctx, 'neon-a-account');
      const st = ctx.econ.store.stateOf(a);
      runs.push({ offline, enrol: ctx.econ.store.enrolled(a).map((e) => e.courseId), client: player.econ.enrol.map((e) => e.courseId),
        stale: r18StaleTasks(ctx, a), debt: ctx.econ.store.debtOf(a), invariants: ctx.econ.store.checkInvariants(),
        wb: st.silver, boxes: qtyOf(st, 'box.wear'), boundBoxes: itemsOf(st, 'box.wear').filter((i) => i.bound).reduce((n, i) => n + i.qty, 0),
        chests: qtyOf(st, 'chest.book') });
    } finally { await ctx?.stop(); rmSync(dir, { recursive: true, force: true }); }
  }
  t.diagnostic(JSON.stringify(runs));
  assert.deepEqual(runs[0].enrol, ['math-2']);
  // The account's ECON-off math-1 pays nothing on either path; its own live starter
  // (100) plus the carrying guest's starter and live math-1 reward (200 WB, 2 bound chests, 1 bound box). Lessons give
  // books, not chests.
  assert.deepEqual([runs[0].wb, runs[0].chests, runs[0].boxes, runs[0].boundBoxes], [300, 4, 1, 1]);
  assert.deepEqual({ ...runs[1], offline: 0 }, { ...runs[0], offline: 0 }, 'live and offline, field by field');
});

test('a live merge after an ECON-off completion, with the account at the 4-course load: the stale row goes first, so the guest\'s geology-1 is admitted (4 courses)', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'r18-neon-b-')), file = path.join(dir, 'year.sqlite');
  const open = (attach) => startServer({ attach, yearOpts: { dbFile: file }, env: { NO_DAILY_CAP: '1' } });
  let ctx = await open(true);
  try {
    const ys = ctx.year.store, es = ctx.econ.store;
    const g = Number(ys.createGuest('neon-b-guest').id), a = Number(ys.account('neon-b-account').id);
    declare(ctx, g, 'geology'); declare(ctx, a, 'math');
    for (const c of ['math-1', 'cse-1', 'english-1', 'econ-1']) assert.equal(es.enrol(a, c).ok, true);
    assert.equal(es.enrol(a, 'nres-1').code, 'load_full');
    assert.equal(es.enrol(g, 'geology-1').ok, true);
    // The store's enrol now refills, so the account drew 3 math tasks at its first enrol; a dropped course
    // leaves its open tasks (4). The case needs none (as before the store refilled): restore that state, so the
    // assertion below still says that the stale row gives no task.
    ys.db.prepare('DELETE FROM econ_tasks WHERE holder = ?').run(a);
    await ctx.stop(); ctx = null; ctx = await open(false);
    r18Graduate(ctx, a, 'math-1'); // ECON off: math-1 completed, its row still counts toward the load
    await ctx.stop(); ctx = null; ctx = await open(true);
    assert.deepEqual(ctx.econ.store.debtOf(a).enrolled, ['math-1']);
    assert.equal(ctx.year.store.mergeGuestToAccount(g, a).merged, true);
    const enrol = ctx.econ.store.enrolled(a).map((e) => e.courseId).sort();
    t.diagnostic(JSON.stringify({ enrol, debt: ctx.econ.store.debtOf(a) }));
    assert.deepEqual(enrol, ['cse-1', 'econ-1', 'english-1', 'geology-1']);
    assert.equal(r18StaleTasks(ctx, a), 0);
    assert.equal(ctx.econ.store.debtOf(a), null);
    assert.deepEqual(ctx.econ.store.checkInvariants(), []);
  } finally { await ctx?.stop(); rmSync(dir, { recursive: true, force: true }); }
});

test('a grandfathered math-2 into an undeclared account whose own grandfathered math-1 the merge completes: offline equals live (enrolled in math-2, the next session ok, no task from a stale row)', async (t) => {
  const runs = [];
  for (const offline of [false, true]) {
    const dir = mkdtempSync(path.join(tmpdir(), 'r18-neon-c-')), file = path.join(dir, 'year.sqlite');
    const open = (attach) => startServer({ attach, yearOpts: { dbFile: file }, env: { NO_DAILY_CAP: '1', ECON_BOOK_GATE: '1' } });
    let ctx = await open(false);
    try {
      const ys = ctx.year.store;
      const g = Number(ys.createGuest('neon-c-guest').id), a = Number(ys.account('neon-c-account').id);
      // Before the gate: the undeclared account has math-1 under way; the guest finished math-1 and has math-2 under way.
      ctx.advance(60000);
      assert.equal(ys.recordCourseSession(a, 'math-1', 0, ctx.clock).ok, true);
      declare(ctx, g, 'math');
      r18Graduate(ctx, g, 'math-1');
      ys.grantDeed(g, 'q:' + courseById('math-2').questId, 0, 0, ctx.clock);
      ctx.advance(60000);
      assert.equal(ys.recordCourseSession(g, 'math-2', 0, ctx.clock).ok, true);
      await ctx.stop(); ctx = null; ctx = await open(true); // the gate turns on: both rows grandfathered
      const marks = (h) => ctx.year.store.db.prepare('SELECT course_id FROM econ_grandfather WHERE holder = ?').all(h).map((r) => r.course_id);
      assert.deepEqual([marks(a), marks(g)], [['math-1'], ['math-2']]);
      if (offline) {
        const at = ctx.clock;
        await ctx.stop(); ctx = null;
        const off = openYearStore({ file, now: () => at, noDailyCap: true });
        try { assert.equal(off.mergeGuestToAccount(g, a).merged, true); } finally { off.close(); }
        ctx = await open(true);
      } else {
        assert.equal(ctx.year.store.mergeGuestToAccount(g, a).merged, true);
      }
      const es = ctx.econ.store;
      assert.ok(ctx.year.store.stateOf(a).coursesCompleted.includes('math-1'), 'the merge completed the account\'s math-1');
      const enrol = es.enrolled(a).map((e) => `${e.courseId}:${e.grandfathered ? 'g' : '-'}`);
      const stale = r18StaleTasks(ctx, a), tasks = es.openTasks(a).map((x) => x.deptId);
      ctx.advance(60000);
      const session = ctx.year.store.recordCourseSession(a, 'math-2', 0, ctx.clock);
      runs.push({ offline, enrol, stale, tasks, session: session.ok ? 'ok' : session.code, debt: es.debtOf(a), invariants: es.checkInvariants() });
    } finally { await ctx?.stop(); rmSync(dir, { recursive: true, force: true }); }
  }
  t.diagnostic(JSON.stringify(runs));
  assert.deepEqual(runs[0].enrol, ['math-2:g']);
  assert.equal(runs[0].session, 'ok');
  assert.equal(runs[0].stale, 0);
  assert.deepEqual({ ...runs[1], offline: 0 }, { ...runs[0], offline: 0 }, 'live and offline, field by field');
});


// ---- ECON pays only for what it sees. Grants come from the live hooks and the launch
// snapshot; merges carry and never derive; ECON-off completions and declarations are listed by the report. ----

// The entitlements fixture, in its event order: ECON on (the account and, unless guestDeclaredOff, the
// guest declare), restart with ECON off (an off declaration, completions, an offline sign-in), restart with ECON on
// (an account hello, then the live sign-in).
async function r19Run({ accountCompletion, guestCompletion, offlineMerge, guestDeclaredOff, priorAccountHello }) {
  const course = courseById('math-1');
  const finish = (ctx, h) => {
    const ys = ctx.year.store;
    ys.grantDeed(h, 'q:' + course.questId, 0, 0, ctx.clock);
    for (let i = 0; i < course.sessionsRequired; i++) {
      ctx.advance(60000);
      assert.equal(ys.recordCourseSession(h, course.id, 0, ctx.clock).ok, true);
    }
    assert.ok(ys.stateOf(h).coursesCompleted.includes(course.id));
  };
  const dir = mkdtempSync(path.join(tmpdir(), 'r19-entitlements-'));
  const open = (attach) => startServer({ attach, env: { NO_DAILY_CAP: '1' }, yearOpts: { dbFile: path.join(dir, 'year.sqlite') } });
  let ctx = await open(true);
  try {
    const a = Number(ctx.year.store.account('student-a').id);
    const guestTab = await ctx.client();
    const g = await hello(ctx, guestTab);
    const token = guestTab.yearToken;
    assert.ok(typeof token === 'string' && token.length > 0);
    const signIn = async (active) => {
      const tab = await active.client();
      active.hub.conns.get(tab.id).account = { pid: 'student-a' };
      tab.send({ t: 'year_hello', token });
      await until(() => tab.find((m) => m.t === 'year_state' && m.reason === 'account_merged'));
      assert.equal(active.year.holderIdOf(active.hub.conns.get(tab.id)), a);
    };
    declare(ctx, a, 'math');
    if (!guestDeclaredOff) declare(ctx, g, 'math');
    await ctx.stop(); ctx = null; ctx = await open(false);
    if (guestDeclaredOff) declare(ctx, g, 'math');
    if (accountCompletion) finish(ctx, a);
    if (guestCompletion) finish(ctx, g);
    if (offlineMerge) await signIn(ctx);
    await ctx.stop(); ctx = null; ctx = await open(true);
    if (priorAccountHello) {
      const c = await ctx.client();
      ctx.hub.conns.get(c.id).account = { pid: 'student-a' };
      assert.equal(await hello(ctx, c), a);
    }
    if (!offlineMerge) await signIn(ctx);
    const es = ctx.econ.store;
    assert.ok(es.mergedGuest(g));
    const state = es.stateOf(a);
    const quantity = (kind, bound) => state.items.filter((v) => v.kind === kind && (bound === undefined || !!v.bound === bound))
      .reduce((sum, v) => sum + v.qty, 0);
    const kinds = (k) => Number(ctx.year.store.db.prepare('SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = ? AND (silver_delta <> 0 OR qty_delta <> 0)').get(k).n);
    // Read only where it exists, so the same file run at an older head fails on the money, not on a missing function.
    const u = typeof es.ungranted === 'function' ? es.ungranted() : { courses: [], starters: [] };
    return {
      wb: state.silver, chests: quantity('chest.book'), boxes: quantity('box.wear'), boundBoxes: quantity('box.wear', true),
      debt: es.debtOf(a), invariants: es.checkInvariants(),
      paid: { course_reward: kinds('course_reward'), starter: kinds('starter') },
      ungranted: { courses: u.courses.map((r) => `${r.holder === a ? 'a' : r.holder}:${r.courseId}`), starters: u.starters.map((r) => `${r.holder === a ? 'a' : r.holder}:${r.launch}`) },
      view: r18View(ctx, a),
    };
  } finally { await ctx?.stop(); rmSync(dir, { recursive: true, force: true }); }
}

test('independent ECON-off completions on both sides: hello-first and direct sign-in reach the same state, no course reward, the account\'s own listed', async (t) => {
  const opts = { accountCompletion: true, guestCompletion: true };
  const accountFirst = await r19Run({ ...opts, priorAccountHello: true });
  const direct = await r19Run(opts);
  t.diagnostic(JSON.stringify({ accountFirst: { wb: accountFirst.wb, chests: accountFirst.chests, boxes: accountFirst.boxes, paid: accountFirst.paid }, direct: { wb: direct.wb, boxes: direct.boxes, paid: direct.paid } }));
  // Two live declarations: the account's starter and the carrying guest's (100 WB + 2 bound chests); no completion seen.
  assert.deepEqual([accountFirst.wb, accountFirst.chests, accountFirst.boxes], [200, 4, 0]);
  assert.deepEqual(accountFirst.paid, { course_reward: 0, starter: 2 });
  assert.deepEqual(accountFirst.ungranted.courses, ['a:math-1']);
  assert.equal(accountFirst.debt, null); assert.deepEqual(accountFirst.invariants, []);
  assert.deepEqual(direct, accountFirst, 'field by field');
});

test('a guest declaration made with ECON off: live and offline merges reach the same state, no starter for it', async (t) => {
  const opts = { guestDeclaredOff: true };
  const live = await r19Run(opts);
  const offline = await r19Run({ ...opts, offlineMerge: true });
  t.diagnostic(JSON.stringify({ live: { wb: live.wb, chests: live.chests, paid: live.paid }, offline: { wb: offline.wb, chests: offline.chests, paid: offline.paid } }));
  assert.deepEqual([live.wb, live.chests, live.boxes], [100, 2, 0], 'only the account\'s own live starter');
  assert.deepEqual(live.paid, { course_reward: 0, starter: 1 });
  assert.equal(live.debt, null); assert.deepEqual(live.invariants, []);
  assert.deepEqual(offline, live, 'field by field');
});

test('a guest\'s ECON-off completion new to its account: live and offline merges reach the same state, no reward, listed on the account', async (t) => {
  const opts = { guestCompletion: true };
  const live = await r19Run(opts);
  const offline = await r19Run({ ...opts, offlineMerge: true });
  t.diagnostic(JSON.stringify({ live: { wb: live.wb, boxes: live.boxes, paid: live.paid, u: live.ungranted }, offline: { wb: offline.wb, boxes: offline.boxes, paid: offline.paid, u: offline.ungranted } }));
  assert.deepEqual([live.wb, live.chests, live.boxes, live.boundBoxes], [200, 4, 0, 0]);
  assert.deepEqual(live.paid, { course_reward: 0, starter: 2 });
  assert.deepEqual(live.ungranted.courses, ['a:math-1']);
  assert.equal(live.debt, null); assert.deepEqual(live.invariants, []);
  assert.deepEqual(offline, live, 'field by field');
});

test('a live declaration, a live completion and its lesson books, and an inherited major through a carrying guest; settles, hellos and a restart add nothing', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'r19-live-'));
  const open = () => startServer({ env: { NO_DAILY_CAP: '1' }, yearOpts: { dbFile: path.join(dir, 'year.sqlite') } });
  let ctx = await open();
  try {
    const ys = ctx.year.store;
    const course = courseById('math-1');
    const a = Number(ys.account('live-a').id), b = Number(ys.account('live-b').id);
    const g = Number(ys.createGuest('live-g').id);
    const count = (h, kind) => Number(ys.db.prepare('SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = ?').get(h, kind).n);
    const paid = (h, kind) => Number(ys.db.prepare('SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = ? AND (silver_delta <> 0 OR qty_delta <> 0)').get(h, kind).n);
    // A live declaration: one starter.
    declare(ctx, a, 'math');
    assert.deepEqual([paid(a, 'starter'), ctx.econ.store.stateOf(a).silver, qtyOf(ctx.econ.store.stateOf(a), 'chest.book')], [1, 100, 2]);
    // A live completion: one lesson books grant per session and one course reward.
    ys.grantDeed(a, 'q:' + course.questId, 0, 0, ctx.clock);
    for (let i = 0; i < course.sessionsRequired; i++) {
      if (i === course.sessionsRequired - 1) booksBeforeLast(ys.db, a, course.id);
      ctx.advance(NO_DAILY_CAP_COOLDOWN_MS + 1000); assert.equal(ys.recordCourseSession(a, course.id, NO_DAILY_CAP_COOLDOWN_MS, ctx.clock).ok, true);
    }
    passByRead(ys, ctx.econ.store, a, course.id, ctx.clock);
    assert.ok(ys.stateOf(a).coursesCompleted.includes(course.id));
    const once = { starter: paid(a, 'starter'), course: paid(a, 'course_reward'), lessons: count(a, 'lesson_books') };
    assert.deepEqual(once, { starter: 1, course: 1, lessons: course.sessionsRequired });
    // An inherited major: the undeclared account b gets the guest's department; the guest's own live starter carries.
    declare(ctx, g, 'cse');
    assert.equal(paid(g, 'starter'), 1);
    assert.equal(ys.mergeGuestToAccount(g, b, ctx.clock).merged, true);
    assert.equal(ys.stateOf(b).department, 'cse');
    const sb = ctx.econ.store.stateOf(b);
    assert.deepEqual([count(b, 'starter'), paid(b, 'starter'), sb.silver, qtyOf(sb, 'chest.book')], [1, 0, 100, 2], 'one 0/0 starter marker; the guest\'s 100 WB and 2 chests');
    const snap = () => [a, b].map((h) => [ctx.econ.store.stateOf(h).silver, Number(ctx.year.store.db.prepare('SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ?').get(h).n)]);
    const before = snap();
    for (const h of [a, b]) { ys.tx(() => ctx.econ.store.settleInTx(h)); assert.equal(ctx.econ.store.debtOf(h), null); }
    const c = await ctx.client(); ctx.hub.conns.get(c.id).account = { pid: 'live-a' }; assert.equal(await hello(ctx, c), a);
    const d = await ctx.client(); ctx.hub.conns.get(d.id).account = { pid: 'live-b' }; assert.equal(await hello(ctx, d), b);
    assert.deepEqual(snap(), before, 'settles and hellos add nothing');
    await ctx.stop(); ctx = null; ctx = await open();
    assert.deepEqual(snap(), before, 'a restart adds nothing');
    assert.deepEqual(ctx.econ.store.ungranted(), { courses: [], starters: [], held: { windows: [] } });
    assert.deepEqual(ctx.econ.store.checkInvariants(), []);
  } finally { await ctx?.stop(); rmSync(dir, { recursive: true, force: true }); }
});

test('holders declared before ECON\'s tables existed get the starter once (boot, merge step a); later ECON-off declarations get none and are listed', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'r19-snapshot-'));
  const open = (attach) => startServer({ attach, env: { NO_DAILY_CAP: '1' }, yearOpts: { dbFile: path.join(dir, 'year.sqlite') } });
  let ctx = await open(false);
  try {
    let ys = ctx.year.store;
    const a = Number(ys.account('pre-a').id), b = Number(ys.account('pre-b').id), g = Number(ys.createGuest('pre-g').id);
    declare(ctx, a, 'math'); declare(ctx, g, 'cse');
    await ctx.stop(); ctx = null; ctx = await open(true); ys = ctx.year.store;
    const snapRows = ys.db.prepare('SELECT holder FROM econ_launch_starter ORDER BY holder').all().map((r) => Number(r.holder));
    assert.deepEqual(snapRows, [a, g].sort((x, y) => x - y), 'the snapshot lists the two declared holders, as data');
    const paid = (h) => Number(ys.db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'starter' AND silver_delta > 0").get(h).n);
    // Owed from the snapshot (boot settles accounts with pending merges only); its first econ frame settles it: paid once.
    assert.deepEqual(ctx.econ.store.debtOf(a), { starter: true, welcome: true, enrolled: [] }); // Its launch welcome too
    const first = await ctx.client(); ctx.hub.conns.get(first.id).account = { pid: 'pre-a' }; assert.equal(await hello(ctx, first), a);
    assert.equal(paid(a), 1);
    assert.equal(ctx.econ.store.debtOf(a), null);
    // The pre-launch guest is still owed (boot settles accounts); its merge settles it first (step a), then carries.
    assert.deepEqual(ctx.econ.store.debtOf(g), { starter: true, welcome: true, enrolled: [] }); // Its launch welcome too
    assert.ok(ctx.econ.store.ungranted().starters.some((r) => r.holder === g && r.launch));
    // b declares while ECON is off: no starter, listed (not launch).
    await ctx.stop(); ctx = null; ctx = await open(false); declare(ctx, b, 'nres');
    await ctx.stop(); ctx = null; ctx = await open(true); ys = ctx.year.store;
    assert.equal(paid(b), 0);
    // B, too, existed at launch: only its welcome is owed.
    assert.deepEqual(ctx.econ.store.debtOf(b), { starter: false, welcome: true, enrolled: [] });
    assert.ok(ctx.econ.store.ungranted().starters.some((r) => r.holder === b && !r.launch));
    assert.equal(ys.mergeGuestToAccount(g, b, ctx.clock).merged, true);
    assert.equal(paid(g), 1, 'merge step (a) paid the guest\'s snapshot starter');
    const sb = ctx.econ.store.stateOf(b);
    // Step (a) paid g's launch welcome and starter, step (b) b's own welcome; the merge carried g's 200.
    assert.deepEqual([sb.silver, qtyOf(sb, 'chest.book')], [300, 2], 'and the carrying merge brought it');
    // Once: more settles, a hello and a restart change nothing; the snapshot never pays twice.
    const rows = () => Number(ys.db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'starter'").get().n);
    const n = rows();
    for (const h of [a, b]) ys.tx(() => ctx.econ.store.settleInTx(h));
    const c = await ctx.client(); ctx.hub.conns.get(c.id).account = { pid: 'pre-a' }; assert.equal(await hello(ctx, c), a);
    await ctx.stop(); ctx = null; ctx = await open(true); ys = ctx.year.store;
    assert.equal(rows(), n);
    assert.equal(paid(a), 1);
    assert.deepEqual(ctx.econ.store.ungranted().starters, [], 'b now holds the carried starter marker');
    assert.deepEqual(ctx.econ.store.checkInvariants(), []);
  } finally { await ctx?.stop(); rmSync(dir, { recursive: true, force: true }); }
});

test('econ report lists post-launch completions and declarations with no grant, read-only', async () => {
  const ctx = await startServer({ attach: false, env: { NO_DAILY_CAP: '1' } });
  try {
    const ys = ctx.year.store, es = r13Open(ys, () => ctx.clock);
    // Written by YEAR with ECON's tables present but no hooks attached (as with ECON off): a declaration and a completion.
    const a = Number(ys.account('report-a').id);
    assert.ok(ys.declareDepartment(a, 'math', 0).ok); r13Graduate(ys, a, ctx.clock);
    const total = () => Number(ys.db.prepare('SELECT COUNT(*) AS n FROM econ_ledger').get().n);
    const n = total();
    assert.equal(es.debtOf(a), null, 'never a debt or a lock');
    const out = report(ys, es, { now: ctx.clock }).lines.join('\n');
    assert.match(out, /no grant \(done while ECON was off/);
    assert.match(out, new RegExp(`holder=${a}[^\\n]*course math-1 completed [^\\n]*no course reward`));
    assert.match(out, new RegExp(`holder=${a}[^\\n]*major math: no starter`));
    assert.equal(total(), n, 'the report writes nothing');
    // The operator compensates with econ adjust; the report then still lists the event (no grant row), by design.
    adjust(ys, es, a, { silver: 100 }, 'compensate math-1', ctx.clock);
    assert.equal(es.stateOf(a).silver, 100);
  } finally { await ctx.stop(); }
});

// ---- The account's own entitlements are never suppressed by a guest's markers; tasks
// refill on every declaration, enrolment change and settle; a receipt counts only as an ok object; the seller relook ----

// Cases A and B, each in both sign-in orders: hello-first (the account's econ_hello before the sign-in) and
// direct (the sign-in with the guest token is the account's first contact). Both end with one account econ_hello.
/** An account tab whose econ_hello has run (a later frame's result on the same socket is the barrier). */
let r19Barrier = 0;
async function r19AccountHello(ctx, pid) {
  const player = await r17AccountTab(ctx, pid);
  const req = 'r19-barrier-' + (++r19Barrier);
  player.send({ t: 'econ_unwear', itemId: 999999, req });
  await player.result(req);
  return player;
}

async function r19NeonRun({ repro, helloFirst }) {
  const dir = mkdtempSync(path.join(tmpdir(), `r19-neon-${repro}-`));
  const open = (attach) => startServer({ attach, env: { NO_DAILY_CAP: '1' }, yearOpts: { dbFile: path.join(dir, 'year.sqlite') } });
  let ctx = await open(repro === 'A');
  try {
    let a;
    if (repro === 'B') {
      // B, ECON never off after launch: the account declared before launch (the snapshot owes its starter).
      a = Number(ctx.year.store.account('neon-r18').id);
      declare(ctx, a, 'math');
      await ctx.stop(); ctx = null; ctx = await open(true);
    } else {
      a = Number(ctx.year.store.account('neon-r18').id);
      declare(ctx, a, 'math'); // live starter
    }
    const guestTab = await ctx.client();
    const g = await hello(ctx, guestTab);
    const token = guestTab.yearToken;
    declare(ctx, g, 'math'); // live starter
    if (repro === 'A') {
      r18Graduate(ctx, g, 'math-1'); // live: the guest is paid
      await ctx.stop(); ctx = null; ctx = await open(false);
      r18Graduate(ctx, a, 'math-1'); // ECON off: the account's own completion, never paid
      await ctx.stop(); ctx = null; ctx = await open(true);
    }
    if (helloFirst) await r19AccountHello(ctx, 'neon-r18');
    const tab = await ctx.client();
    ctx.hub.conns.get(tab.id).account = { pid: 'neon-r18' };
    tab.send({ t: 'year_hello', token });
    await until(() => tab.find((m) => m.t === 'year_state' && m.reason === 'account_merged'), 8000, 'sign-in merge');
    assert.ok(ctx.econ.store.mergedGuest(g));
    const player = await r19AccountHello(ctx, 'neon-r18');
    const es = ctx.econ.store, st = es.stateOf(a);
    await until(() => player.econ?.silver === st.silver, 8000, 'the tab shows the stored wallet');
    const qty = (kind, bound) => itemsOf(st, kind).filter((i) => !!i.bound === bound).reduce((n, i) => n + i.qty, 0);
    const u = typeof es.ungranted === 'function' ? es.ungranted() : { courses: [], starters: [] };
    return {
      wb: st.silver, chests: { unbound: qty('chest.book', false), bound: qty('chest.book', true) },
      boxes: { unbound: qty('box.wear', false), bound: qty('box.wear', true) }, clientWb: player.econ.silver,
      ungranted: u.courses.filter((r) => r.holder === a).map((r) => r.courseId), view: r18View(ctx, a),
    };
  } finally { await ctx?.stop(); rmSync(dir, { recursive: true, force: true }); }
}

test('ECON never off (B): a pre-launch declared account keeps its own launch starter on a direct sign-in: 300 WB, 2 unbound + 2 bound chests, both orders', async (t) => {
  const first = await r19NeonRun({ repro: 'B', helloFirst: true });
  const direct = await r19NeonRun({ repro: 'B', helloFirst: false });
  t.diagnostic(JSON.stringify({ helloFirst: { wb: first.wb, chests: first.chests }, direct: { wb: direct.wb, chests: direct.chests } }));
  // The welcome (100, a holder that existed at launch), the account's snapshot starter and the carrying guest's starter.
  assert.equal(first.wb, 300);
  assert.ok(first.view.ledger.includes('starter::100:2:0:1'), 'the account\'s own starter, paid (not a 0/0 marker)');
  assert.deepEqual(first.chests, { unbound: 2, bound: 2 });
  assert.equal(first.clientWb, 300);
  assert.deepEqual(direct, first, 'field by field');
});

test('after the account\'s ECON-off completion, both orders pay the account nothing for it: 300 WB, one bound box (the guest\'s live reward)', async (t) => {
  const first = await r19NeonRun({ repro: 'A', helloFirst: true });
  const direct = await r19NeonRun({ repro: 'A', helloFirst: false });
  t.diagnostic(JSON.stringify({ helloFirst: { wb: first.wb, boxes: first.boxes }, direct: { wb: direct.wb, boxes: direct.boxes } }));
  assert.equal(first.wb, 300);
  // The guest's 2 starter chests arrive bound (its live lessons gave books, not chests); the account's ECON-off
  // sessions gave none.
  assert.deepEqual(first.chests, { unbound: 2, bound: 2 });
  assert.deepEqual(first.boxes, { unbound: 0, bound: 1 });
  assert.deepEqual(first.ungranted, [], 'the player holds math-1\'s reward (the guest\'s, carried with its 0/0 marker)');
  assert.deepEqual(direct, first, 'field by field');
});

test('declaring while holding a grandfathered course pushes a state with 3 study tasks', async (t) => {
  const ctx = await startServer({ attach: false, env: { NO_DAILY_CAP: '1', ECON_BOOK_GATE: '1' } });
  try {
    const ys = ctx.year.store;
    const c = await ctx.client();
    const h = await hello(ctx, c);
    assert.equal(ys.recordCourseSession(h, 'math-1', 0, ctx.clock).ok, true); // under way before the gate, undeclared
    ctx.attach();
    const es = ctx.econ.store;
    assert.deepEqual(es.enrolled(h).map((e) => [e.courseId, e.grandfathered]), [['math-1', true]]);
    c.send({ t: 'econ_hello' });
    await until(() => c.econ, 8000, 'state');
    assert.equal(c.econ.tasks.length, 0, 'undeclared: no tasks');
    declare(ctx, h, 'math');
    await until(() => c.econ.tasks.length === 3, 8000, 'three tasks pushed after the declaration');
    assert.equal(es.openTasks(h).length, 3);
    assert.deepEqual(es.checkInvariants(), []);
  } finally { await ctx.stop(); }
});

test('every settle refills, merge or not; a drop refills; a second settle adds nothing', async () => {
  const ctx = await startServer({ attach: false, env: { NO_DAILY_CAP: '1' } });
  try {
    const ys = ctx.year.store;
    const h = Number(ys.account('refill-a').id);
    ctx.attach();
    const es = ctx.econ.store;
    declare(ctx, h, 'math');
    assert.equal(es.enrol(h, 'math-1').ok, true);
    // Tasks lost (as by a fault before): a settle with no merge tops them up.
    ys.db.prepare('DELETE FROM econ_tasks WHERE holder = ?').run(h);
    assert.equal(es.openTasks(h).length, 0);
    assert.equal(ys.tx(() => es.settleInTx(h)).ok, true);
    assert.equal(es.openTasks(h).length, 3);
    const seqs = es.openTasks(h).map((x) => x.seq);
    ys.tx(() => es.settleInTx(h));
    assert.deepEqual(es.openTasks(h).map((x) => x.seq), seqs, 'nothing added by a second settle');
  } finally { await ctx.stop(); }
});

test('econ_unenrol refills the open tasks from the courses still enrolled', async () => {
  const ctx = await startServer({ env: { NO_DAILY_CAP: '1' } });
  try {
    const c = await ctx.client(), h = await hello(ctx, c);
    declare(ctx, h, 'math');
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'math-1' })).ok, true);
    await until(() => c.econ.tasks.length === 3, 8000, 'three tasks');
    ctx.year.store.db.prepare('DELETE FROM econ_tasks WHERE holder = ? AND seq = (SELECT MIN(seq) FROM econ_tasks WHERE holder = ?)').run(h, h);
    assert.equal(ctx.econ.store.openTasks(h).length, 2);
    assert.equal((await send(c, { t: 'econ_enrol', courseId: 'cse-1' })).ok, true);
    assert.equal(ctx.econ.store.openTasks(h).length, 3);
    ctx.year.store.db.prepare('DELETE FROM econ_tasks WHERE holder = ? AND seq = (SELECT MIN(seq) FROM econ_tasks WHERE holder = ?)').run(h, h);
    assert.equal((await send(c, { t: 'econ_unenrol', courseId: 'cse-1' })).ok, true);
    assert.equal(ctx.econ.store.openTasks(h).length, 3, 'the drop topped the tasks up');
  } finally { await ctx.stop(); }
});

test('a stored receipt that is an array, an empty object or ok:false is a tombstone (stale_req); nothing runs', async (t) => {
  const ctx = await startServer();
  try {
    const tab = await ctx.client(), h = await hello(ctx, tab);
    const values = ['[]', '{}', '{"ok":false,"code":"x"}', 'null', '[{"ok":true}]'];
    const codes = [];
    for (const [i, value] of values.entries()) {
      const req = 'shape-receipt-' + i;
      assert.ok((await send(tab, { t: 'econ_sort', req })).ok);
      ctx.year.store.db.prepare('UPDATE econ_requests SET result = ? WHERE holder = ? AND req_id = ?').run(value, h, req);
      const rows = Number(ctx.year.store.db.prepare('SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ?').get(h).n);
      tab.clear();
      const r = await send(tab, { t: 'econ_sort', req });
      codes.push(r.code);
      assert.equal(Number(ctx.year.store.db.prepare('SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ?').get(h).n), rows);
    }
    t.diagnostic(JSON.stringify(codes));
    assert.deepEqual(codes, values.map(() => 'stale_req'));
  } finally { await ctx.stop(); }
});

// The same class for the welcome: a launch-time account's own welcome is never cancelled by a launch-time
// guest's welcome marker. Carrying and dropped merges, each in both sign-in orders.
async function r19WelcomeRun({ dropped, helloFirst }) {
  const dir = mkdtempSync(path.join(tmpdir(), 'r19-welcome-'));
  const open = (attach) => startServer({ attach, env: { NO_DAILY_CAP: '1' }, yearOpts: { dbFile: path.join(dir, 'year.sqlite') } });
  let ctx = await open(false);
  try {
    const a = Number(ctx.year.store.account('wel-r19').id);
    const g0 = Number(ctx.year.store.createGuest('wel-first').id);
    const guestTab = await ctx.client();
    const g = await hello(ctx, guestTab);
    const token = guestTab.yearToken;
    await ctx.stop(); ctx = null; ctx = await open(true); // launch: a, g0 and g existed
    const back = await ctx.client();
    assert.equal(await hello(ctx, back, token), g);
    await until(() => ctx.econ.store.stateOf(g).silver === 100, 8000, 'the guest\'s own welcome');
    if (dropped) {
      // An earlier guest carries first (1 Wolf Buck), so g's merge is the dropped kind.
      adjust(ctx.year.store, ctx.econ.store, g0, { silver: 1 }, 'fixture', ctx.clock);
      assert.equal(ctx.year.store.mergeGuestToAccount(g0, a, ctx.clock).merged, true);
    }
    if (helloFirst) await r19AccountHello(ctx, 'wel-r19');
    const tab = await ctx.client();
    ctx.hub.conns.get(tab.id).account = { pid: 'wel-r19' };
    tab.send({ t: 'year_hello', token });
    await until(() => tab.find((m) => m.t === 'year_state' && m.reason === 'account_merged'), 8000, 'sign-in merge');
    const player = await r19AccountHello(ctx, 'wel-r19');
    const st = ctx.econ.store.stateOf(a);
    await until(() => player.econ?.silver === st.silver, 8000, 'the tab shows the stored wallet');
    return { wb: st.silver, view: r18View(ctx, a) };
  } finally { await ctx?.stop(); rmSync(dir, { recursive: true, force: true }); }
}

test('a launch-time account keeps its own welcome on a direct sign-in, carrying or dropped; both orders equal', async (t) => {
  const out = {};
  for (const dropped of [false, true]) {
    const first = await r19WelcomeRun({ dropped, helloFirst: true });
    const direct = await r19WelcomeRun({ dropped, helloFirst: false });
    out[dropped ? 'dropped' : 'carrying'] = { first: first.wb, direct: direct.wb };
    // Its own welcome, plus the carrying guest's Wolf Bucks (its welcome among them); when g is dropped, plus g0's 101:
    // g0 existed at launch (F5), so its merge step (a) paid its own welcome before g0 carried it with the 1.
    assert.equal(first.wb, dropped ? 201 : 200);
    assert.ok(first.view.ledger.includes('welcome::100:0:0:1'), 'the account\'s own welcome, paid');
    assert.deepEqual(direct, first, 'field by field');
  }
  t.diagnostic(JSON.stringify(out));
});

// ---- merge and welcome cases, in their event order, under F1-F7 ----

function r20Grants(ctx, h) {
  const s = ctx.econ.store.stateOf(h);
  return { wb: s.silver, chests: qtyOf(s, 'chest.book'), boxes: qtyOf(s, 'box.wear'), ungranted: ctx.econ.store.ungranted() };
}
/** A holder's ledger, kind and amount, in id order. */
const r20Ledger = (ctx, h) => ctx.year.store.db.prepare('SELECT kind, silver_delta AS s, qty_delta AS q, note FROM econ_ledger WHERE holder = ? ORDER BY id').all(h)
  .map((r) => `${r.kind}:${r.s}:${r.q}:${r.note ?? ''}`);

test('a first declaration while ECON is off, then a repeat and a major switch: the switch pays no starter', async (t) => {
  const ctx = await startServer({ env: { ADVISOR_ENABLED: '1' } });
  try {
    const ys = ctx.year.store, a = Number(ys.account('switch-case').id);
    ctx.econ.close();
    declare(ctx, a, 'math');
    ctx.attach();
    const before = r20Grants(ctx, a);
    ys.declareDepartment(a, 'math', 5, ctx.clock);
    const repeat = r20Grants(ctx, a);
    ys.declareDepartment(a, 'cse', 5, ctx.clock);
    const change = r20Grants(ctx, a);
    t.diagnostic(JSON.stringify({ before, repeat, change }));
    assert.deepEqual([change.wb, change.chests], [0, 0]);
    assert.deepEqual({ ...change, ungranted: null }, { ...before, ungranted: null }, 'nothing paid');
    assert.ok(change.ungranted.starters.some((r) => r.holder === a), 'still listed for the operator (under its current major)');
    assert.deepEqual(ctx.econ.store.checkInvariants(), []);
  } finally { await ctx.stop(); }
});

test('a launch guest\'s direct sign-in and a guest hello first give the account the same rows, in the same order', async (t) => {
  const runs = [];
  for (const helloFirst of [false, true]) {
    const ctx = await startServer({ attach: false });
    try {
      const ys = ctx.year.store;
      const a = Number(ys.account('welcome-case').id);
      const tab = await ctx.client();
      const g = await hello(ctx, tab), token = tab.yearToken;
      declare(ctx, g, 'math');
      await tab.close();
      ctx.attach();
      if (helloFirst) {
        const guestTab = await ctx.client();
        await hello(ctx, guestTab, token);
        await until(() => ctx.econ.store.stateOf(g).silver === 200, 8000, 'guest paid');
      }
      const firstAccount = await ctx.client();
      ctx.hub.conns.get(firstAccount.id).account = { pid: 'welcome-case' };
      firstAccount.send({ t: 'year_hello', token });
      await until(() => ys.db.prepare('SELECT merged_into AS m FROM holders WHERE id=?').get(g)?.m === a, 8000, 'merge');
      firstAccount.send({ t: 'econ_hello' });
      await until(() => ys.db.prepare("SELECT 1 FROM econ_ledger WHERE holder=? AND kind='welcome'").get(a), 8000, 'account welcome');
      runs.push({ ...r20Grants(ctx, a), ledger: r20Ledger(ctx, a), invariants: ctx.econ.store.checkInvariants() });
    } finally { await ctx.stop(); }
  }
  t.diagnostic(JSON.stringify(runs));
  assert.deepEqual(runs[0], runs[1]);
  // The account's own welcome (100), then the carried guest's welcome and starter (200, 2 chests).
  assert.deepEqual([runs[0].wb, runs[0].chests], [300, 2]);
  assert.deepEqual(runs[0].invariants, []);
});

test('sessions rule (book gate): an empty guest and a guest with an unrelated deed are the same merge: the account-side completion it finishes is unpaid and listed', async (t) => {
  const results = [];
  for (const unrelated of [false, true]) {
    // With books read per course an ECON-off quest deed completes nothing; the sessions rule still runs with the gate.
    const ctx = await startServer({ env: { NO_DAILY_CAP: '1', ECON_BOOK_GATE: '1' } });
    try {
      const ys = ctx.year.store, a = Number(ys.account('merge-course').id), g = Number(ys.createGuest('guest-case').id);
      ctx.econ.close();
      for (let n = 0; n < 4; n++) assert.equal(ys.recordCourseSession(a, 'math-1', 0, ctx.clock).ok, true);
      // ECON off has separate commits for the quest deed and the completion it unlocks.
      const course = courseById('math-1');
      ys.grantDeed(a, 'q:' + course.questId, 0, 0, ctx.clock);
      if (unrelated) ys.grantDeed(g, 'q:irrelevant', 1, 0, ctx.clock);
      ctx.attach();
      assert.deepEqual(ys.stateOf(a).coursesCompleted, []);
      const merge = ys.mergeGuestToAccount(g, a);
      assert.equal(merge.completedCourses[0].courseId, 'math-1');
      results.push({ ...r20Grants(ctx, a), invariants: ctx.econ.store.checkInvariants() });
    } finally { await ctx.stop(); }
  }
  t.diagnostic(JSON.stringify(results));
  assert.deepEqual(results[0], results[1]);
  assert.deepEqual([results[0].wb, results[0].chests, results[0].boxes], [0, 0, 0]);
  assert.deepEqual(results[0].ungranted.courses.map((r) => r.courseId), ['math-1']);
});

test('the grandfather pass writes through the one enrolment writer: an already-declared player gets its 3 tasks', async (t) => {
  const ctx = await startServer({ env: { ECON_BOOK_GATE: '0' } });
  try {
    const c = await ctx.client(), h = await hello(ctx, c);
    declare(ctx, h, 'math');
    assert.equal(ctx.year.store.recordCourseSession(h, 'math-1', 0, ctx.clock).ok, true);
    ctx.econ.close();
    ctx.year.store.db.exec("CREATE TEMP TRIGGER gate_unavailable BEFORE INSERT ON econ_grandfather BEGIN SELECT RAISE(ABORT, 'fixture temporarily unavailable'); END;");
    c.clear(); c.econ = null;
    // The pass is the attach's last step; it fails, so the attach holds (nothing written) and the
    // retry takes the pass and gate_on_at together.
    ctx.attach({ ECON_BOOK_GATE: '1' });
    assert.equal(ctx.econ, null, 'held');
    assert.equal(ctx.year.store.db.prepare("SELECT v FROM econ_meta WHERE k = 'gate_on_at'").get(), undefined);
    ctx.year.store.db.exec('DROP TRIGGER temp.gate_unavailable');
    ctx.econ = ctx.hub.econHeld.retry();
    assert.ok(ctx.econ, 'the retry attached');
    assert.ok(ctx.econ.store.meta('gate_on_at'));
    c.send({ t: 'econ_hello' });
    await send(c, { t: 'econ_sort' });
    await until(() => c.econ?.enrol?.some((e) => e.courseId === 'math-1' && e.grandfathered), 8000, 'grandfather enrolment push');
    t.diagnostic(JSON.stringify({ enrol: c.econ.enrol, tasks: c.econ.tasks.length, debt: ctx.econ.store.debtOf(h) }));
    assert.equal(c.econ.tasks.length, 3);
    assert.deepEqual(ctx.econ.store.checkInvariants(), []);
  } finally { await ctx.stop(); }
});

test('live and offline merges of a guest holding only a completed enrolment choose the same carrying guest', async (t) => {
  const runs = [];
  for (const offline of [false, true]) {
    const ctx = await startServer({ env: { NO_DAILY_CAP: '1' } });
    try {
      const ys = ctx.year.store;
      const a = Number(ys.account('enrol-only').id);
      const g = Number(ys.createGuest('enrol-only-guest').id);
      const second = Number(ys.createGuest('holding-guest').id);
      declare(ctx, second, 'cse');
      ctx.econ.close();
      declare(ctx, g, 'math');
      ctx.attach();
      assert.equal(ctx.econ.store.enrol(g, 'math-1').ok, true);
      ctx.econ.close();
      completeCourse(ctx, g, 'math-1');
      if (!offline) ctx.attach();
      assert.equal(ys.mergeGuestToAccount(g, a).merged, true);
      if (offline) ctx.attach();
      const firstFlag = ys.db.prepare('SELECT guest_merged_at AS at FROM econ_wallet WHERE holder=?').get(a)?.at ?? null;
      assert.equal(ys.mergeGuestToAccount(second, a).merged, true);
      runs.push({ offline, firstFlag, ...r20Grants(ctx, a), ledger: r20Ledger(ctx, a), invariants: ctx.econ.store.checkInvariants() });
    } finally { await ctx.stop(); }
  }
  t.diagnostic(JSON.stringify(runs));
  assert.deepEqual({ ...runs[1], offline: 0 }, { ...runs[0], offline: 0 }, 'field by field');
  // The second guest carries (its starter); the first is the empty kind (an enrolment never decides).
  assert.deepEqual([runs[0].firstFlag, runs[0].wb, runs[0].chests], [null, 100, 2]);
  assert.deepEqual(runs[0].invariants, []);
});

/**
 * A guest merged while ECON was off, a boot whose replay fails (ECON
 * held, then a retry), and the account's own math-1 session before or after its first econ frame. The daily cap comes
 * from the matrix (no forced cap); with the cap off the merge itself completes math-1 and the session goes
 * to cse-1 instead.
 */
async function r20PendingCourseRun({ firstSettle, accountDeclared = false }) {
  const ctx = await startServer({ env: { ECON_BOOK_GATE: '0' } });
  try {
    const ys = ctx.year.store, a = Number(ys.account('partial-session').id), g = Number(ys.createGuest('partial-session-g').id);
    if (accountDeclared) declare(ctx, a, 'math'); // The account has its own starter before the merge
    declare(ctx, g, 'math');
    completeCourse(ctx, g, 'math-1');
    ctx.econ.close();
    for (const c of ['cse-1', 'english-1']) assert.equal(ys.recordCourseSession(a, c, 0, T0 + DAY).ok, true);
    const merged = ys.mergeGuestToAccount(g, a, T0 + 4 * DAY);
    assert.equal(merged.merged, true);
    ys.db.exec("CREATE TEMP TRIGGER hold_merge BEFORE INSERT ON econ_merged BEGIN SELECT RAISE(ABORT, 'fixture temporarily unavailable'); END;");
    assert.equal(ctx.attach(), null, 'held: the boot replay failed');
    ys.db.exec('DROP TRIGGER temp.hold_merge');
    ctx.econ = ctx.hub.econHeld.retry();
    assert.ok(ctx.econ, 'the retry attached');
    if (firstSettle) assert.equal(ctx.econ._internals.settled(a), true);
    const course = ys.stateOf(a).coursesCompleted.includes('math-1') ? 'cse-1' : 'math-1';
    const session = ys.recordCourseSession(a, course, 0, T0 + 5 * DAY);
    assert.equal(session.ok, true);
    assert.equal(ctx.econ._internals.settled(a), true);
    const rewards = Number(ys.db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'course_reward' AND note = 'math-1' AND silver_delta > 0").get().n);
    return { ...r20Grants(ctx, a), ledger: r20Ledger(ctx, a), rewards, invariants: ctx.econ.store.checkInvariants() };
  } finally { await ctx.stop(); }
}

test('a course completed after a held boot and its retry pays the same whether or not a frame settled first', async (t) => {
  const runs = [];
  for (const firstSettle of [false, true]) runs.push(await r20PendingCourseRun({ firstSettle }));
  t.diagnostic(JSON.stringify(runs.map((r) => ({ wb: r.wb, chests: r.chests, boxes: r.boxes, rewards: r.rewards }))));
  assert.deepEqual(runs[0], runs[1], 'act-first equals settle-first, the ledger in order included');
  assert.equal(runs[0].rewards, 1, 'math-1 paid once (the guest\'s, carried with its marker)');
  assert.deepEqual(runs[0].invariants, []);
});

test('ECON off at the merge, a held boot and its retry, the book gate off, and the account\'s session before any econ frame: one course_reward whichever runs first', async (t) => {
  const runs = [];
  for (const firstSettle of [false, true]) runs.push(await r20PendingCourseRun({ firstSettle, accountDeclared: true }));
  t.diagnostic(JSON.stringify(runs.map((r) => ({ wb: r.wb, boxes: r.boxes, rewards: r.rewards, ledger: r.ledger }))));
  assert.deepEqual(runs[0], runs[1], 'the ledger in order included');
  assert.equal(runs[0].rewards, 1);
});

test('the guest econ report lists can be targeted with holder=<id> as printed, with the same audit', async (t) => {
  const cs = openStore({ file: ':memory:', env: {} });
  const ctx = await startServer({ chatStore: cs });
  try {
    const ys = ctx.year.store, g = Number(ys.createGuest('guest-operator').id);
    ctx.econ.close();
    declare(ctx, g, 'math');
    ctx.attach();
    const reportLines = [], commandLines = [];
    const cli = (args, lines) => runCli(args, { env: { USER: 'review' }, out: (l) => lines.push(l), store: cs, yearStore: ys });
    assert.equal(cli(['econ', 'report'], reportLines), 0);
    const reported = reportLines.find((l) => l.includes('guest major math: no starter'));
    assert.ok(reported);
    const target = reported.match(/holder=\d+/)[0];
    assert.equal(target, `holder=${g}`);
    const result = cli(['econ', 'adjust', target, 'silver', '+100', 'missed starter'], commandLines);
    t.diagnostic(JSON.stringify({ reported, result, commandLines }));
    assert.equal(result, 0);
    assert.equal(ctx.econ.store.stateOf(g).silver, 100);
    const audit = cs.db.prepare("SELECT actor, detail FROM audit WHERE action = 'econ_adjust'").all();
    assert.equal(audit.length, 1);
    assert.equal(JSON.parse(audit[0].detail).holder, g);
    // A merged guest, an unknown holder and a malformed reference are refused, nothing written.
    const bad = [];
    for (const ref of ['holder=999999', 'holder=0', 'holder=x', `holder=${g} `]) assert.notEqual(cli(['econ', 'adjust', ref, 'silver', '+1', 'x'], bad), 0);
    assert.equal(ctx.econ.store.stateOf(g).silver, 100);
    assert.equal(cs.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action = 'econ_adjust'").get().n, 1);
  } finally { await ctx.stop(); cs.close(); }
});

test('an account hello before or after a carrying merge writes the same ledger at the wallet ceiling', async (t) => {
  const out = [];
  for (const helloFirst of [false, true]) {
    const ctx = await startServer({ attach: false });
    try {
      const ys = ctx.year.store, a = Number(ys.account('cap-hello').id);
      const guest = await ctx.client(), g = await hello(ctx, guest), token = guest.yearToken;
      await guest.close();
      ctx.attach();
      // Econ adjust settles first, so each holder's launch welcome (100) is paid before its fixture balance;
      // the account is set 50 below the ceiling after its welcome, so the carried Wolf Bucks hit the ceiling instead.
      assert.equal(adjust(ys, ctx.econ.store, a, { silver: 99999850 }, 'fixture balance', ctx.clock).ok, true);
      assert.equal(adjust(ys, ctx.econ.store, g, { silver: 100 }, 'fixture balance', ctx.clock).ok, true);
      assert.deepEqual([ctx.econ.store.stateOf(a).silver, ctx.econ.store.stateOf(g).silver], [99999950, 200]);
      const welcomePaid = () => ys.db.prepare("SELECT 1 FROM econ_ledger WHERE holder=? AND kind='welcome'").get(a);
      if (helloFirst) {
        const acct = await ctx.client();
        ctx.hub.conns.get(acct.id).account = { pid: 'cap-hello' };
        await hello(ctx, acct);
        await until(welcomePaid);
      }
      const signedIn = await ctx.client(); ctx.hub.conns.get(signedIn.id).account = { pid: 'cap-hello' };
      signedIn.send({ t: 'year_hello', token }); await until(() => ctx.econ.store.mergedGuest(g));
      signedIn.send({ t: 'econ_hello' }); await until(welcomePaid);
      out.push({ wb: ctx.econ.store.stateOf(a).silver, ledger: r20Ledger(ctx, a), invariants: ctx.econ.store.checkInvariants() });
    } finally { await ctx.stop(); }
  }
  t.diagnostic(JSON.stringify(out));
  assert.deepEqual(out[0], out[1]);
  assert.equal(out[0].wb, 100000000);
});

test('an ECON-off declaration, then an econ adjust, then a switch: only the admin grant', async (t) => {
  const cs = openStore({ file: ':memory:', env: {} });
  const ctx = await startServer({ chatStore: cs });
  try {
    const ys = ctx.year.store, a = Number(ys.account('neon-g1a').id);
    ctx.econ.close();
    declare(ctx, a, 'math');
    ctx.attach();
    const lines = [];
    const cli = (args) => runCli(args, { env: { USER: 'review' }, out: (l) => lines.push(l), store: cs, yearStore: ys });
    assert.equal(cli(['econ', 'adjust', `holder=${a}`, 'silver', '+100', 'missed starter']), 0);
    assert.equal(cli(['econ', 'adjust', `holder=${a}`, 'item', 'chest.book', '+2', 'missed starter']), 0);
    assert.equal(ys.declareDepartment(a, 'cse', 5, ctx.clock).ok, true);
    const g = r20Grants(ctx, a);
    t.diagnostic(JSON.stringify({ g, lines }));
    assert.deepEqual([g.wb, g.chests], [100, 2]);
    assert.equal(Number(ys.db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'starter'").get(a).n), 0);
    assert.deepEqual(ctx.econ.store.checkInvariants(), []);
  } finally { await ctx.stop(); cs.close(); }
});

test('a major inherited from a dropped guest, then a switch, ECON never off: 1 WB and no chest', async (t) => {
  const ctx = await startServer({ env: { NO_DAILY_CAP: '1' } });
  try {
    const ys = ctx.year.store, es = ctx.econ.store;
    const a = Number(ys.account('neon-g1b').id), g0 = Number(ys.createGuest('neon-g1b-first').id), g = Number(ys.createGuest('neon-g1b-drop').id);
    adjust(ys, es, g0, { silver: 1 }, 'fixture', ctx.clock);
    declare(ctx, g, 'math');
    assert.equal(es.stateOf(g).silver, 100, 'the guest\'s live starter');
    assert.equal(ys.mergeGuestToAccount(g0, a, ctx.clock).merged, true);
    assert.equal(ys.mergeGuestToAccount(g, a, ctx.clock).merged, true);
    assert.equal(ys.stateOf(a).department, 'math', 'the account inherited the dropped guest\'s major');
    assert.equal(ys.declareDepartment(a, 'cse', 5, ctx.clock).ok, true);
    const r = r20Grants(ctx, a);
    t.diagnostic(JSON.stringify(r));
    assert.deepEqual([r.wb, r.chests], [1, 0]);
    assert.deepEqual(es.checkInvariants(), []);
  } finally { await ctx.stop(); }
});

// ---- One join step on every way a socket enters ECON ----

/** A tab bound by year_hello only (no econ_hello): -> the holder id. */
async function yearOnly(ctx, c, token) {
  c.send(token ? { t: 'year_hello', token } : { t: 'year_hello' });
  await until(() => c.yearState, 8000, 'year_state');
  const conn = ctx.hub.conns.get(c.id);
  return until(() => ctx.year.holderIdOf(conn), 8000, 'holder');
}

for (const earlierHello of [false, true]) {
  test(`a tab adopted at attach claims a task without econ_hello, whether an earlier tab said hello (${earlierHello}) or not`, async () => {
    const ctx = await startServer({ attach: false, env: { NO_DAILY_CAP: '1' } });
    try {
      const c = await ctx.client();
      const h = await hello(ctx, c);
      const tok = c.yearToken;
      assert.ok(tok);
      assert.ok(ctx.year.store.recordCourseSession(h, 'math-1', 0, ctx.clock).ok);
      await c.close();
      ctx.attach({ ECON_BOOK_GATE: '1' });
      if (earlierHello) {
        const old = await ctx.client(); assert.equal(await hello(ctx, old, tok), h); await old.close();
      }
      ctx.econ.close(); ctx.econ = null;
      declare(ctx, h, 'math');
      const live = await ctx.client(); assert.equal(await hello(ctx, live, tok), h);
      ctx.attach({ ECON_BOOK_GATE: '1' });
      const state = await until(() => live.econ, 8000, 'pushed state on attach');
      assert.deepEqual(state.enrol.map((e) => e.courseId), ['math-1']);
      assert.equal(state.tasks.length, 3, 'the adoption is a join: the tab sees its tasks');
      assert.equal(state.silver, 100);
      await standAtTask(ctx, live, h, state.tasks[0].taskId);
      const result = await send(live, { t: 'econ_task', taskId: state.tasks[0].taskId });
      assert.deepEqual([result.ok, result.chest, result.silver, result.xp], [true, 1, 25, 20]);
      clean(ctx);
    } finally { await ctx.stop(); }
  });
}

test('the first econ frame on a socket that has not joined runs the join step, so its claim finds the tasks', async () => {
  const ctx = await startServer({ env: { NO_DAILY_CAP: '1', ECON_BOOK_GATE: '0' } });
  try {
    const c = await ctx.client();
    const h = await yearOnly(ctx, c);
    declare(ctx, h, 'math');
    // A refill no tab saw: the tasks go, as after an ECON-off period; the next join tops them up.
    assert.equal(ctx.econ.store.enrol(h, 'math-1').ok, true);
    ctx.year.store.db.prepare('DELETE FROM econ_tasks WHERE holder = ?').run(h);
    const tab = await ctx.client();
    assert.equal(await yearOnly(ctx, tab, c.yearToken), h);
    await until(() => ctx.econ.store.openTasks(h).length === 3, 8000, 'the identity change joined');
    ctx.year.store.db.prepare('DELETE FROM econ_tasks WHERE holder = ?').run(h);
    // A third tab whose join on its identity change fails (a refill that cannot write): it has not joined.
    const ys = ctx.year.store;
    ys.db.exec("CREATE TEMP TRIGGER r22_join BEFORE INSERT ON econ_tasks BEGIN SELECT RAISE(ABORT, 'no refill'); END");
    const t3 = await ctx.client();
    assert.equal(await yearOnly(ctx, t3, c.yearToken), h);
    await sleep(50);
    assert.equal(ctx.econ.store.openTasks(h).length, 0, 'the join failed');
    ys.db.exec('DROP TRIGGER temp.r22_join');
    // Its first frame is econ_task (no econ_hello): the frame joins first (the refill), then claims a task it was not
    // shown. The task exists, so the claim gets past no_task to the foot check (the tab has not walked there).
    const next = Number(ys.db.prepare('SELECT task_seq FROM econ_wallet WHERE holder = ?').get(h).task_seq) + 1;
    const r0 = await send(t3, { t: 'econ_task', taskId: next });
    assert.equal(r0.code, 'must_walk');
    assert.equal(ctx.econ.store.openTasks(h).length, 3);
    await standAtTask(ctx, t3, h, next);
    const r = await send(t3, { t: 'econ_task', taskId: next });
    assert.equal(r.ok, true);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('after a runtime held-to-attached retry a connected tab gets its tasks without econ_hello (publish joins)', async () => {
  const ctx = await startServer({ attach: false, env: { NO_DAILY_CAP: '1', ECON_BOOK_GATE: '0' } });
  try {
    const ys = ctx.year.store;
    const c = await ctx.client();
    const h = await yearOnly(ctx, c);
    const tok = c.yearToken;
    await c.close();
    const a = Number(ys.account('r22-held').id), g = Number(ys.createGuest('r22-held-g').id);
    ctx.attach();
    declare(ctx, h, 'math');
    assert.equal(ctx.econ.store.enrol(h, 'math-1').ok, true);
    ys.db.prepare('DELETE FROM econ_tasks WHERE holder = ?').run(h);
    ctx.econ.close(); ctx.econ = null;
    assert.ok(ys.mergeGuestToAccount(g, a, ctx.clock).merged);
    ys.db.exec("CREATE TEMP TRIGGER r22_held BEFORE INSERT ON econ_merged BEGIN SELECT RAISE(ABORT, 'held'); END");
    assert.equal(ctx.attach(), null, 'held');
    const live = await ctx.client();
    assert.equal(await yearOnly(ctx, live, tok), h);
    assert.equal(live.econ, null, 'held: no ECON state');
    ys.db.exec('DROP TRIGGER temp.r22_held');
    ctx.econ = ctx.hub.econHeld.retry();
    assert.ok(ctx.econ, 'the retry attached');
    const st = await until(() => live.econ, 8000, 'state pushed by the adoption');
    assert.equal(st.tasks.length, 3, 'tasks without econ_hello');
    assert.equal(live.inbox.filter((m) => m.t === 'econ_state').length >= 1, true);
    clean(ctx);
  } finally { await ctx.stop(); }
});
