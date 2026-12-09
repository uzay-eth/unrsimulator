// Books that pass courses, end to end over a real presence server: the real chat module (AUTH_ENABLED), YEAR on a
// year.sqlite file and ECON through the start-up sequence of server/index.js (bootYearEcon), with the released live
// switch set (ECON_ENABLED, ECON_MARKET, CLASS_GAMES, NO_DAILY_CAP, CREDITS_120, ONBOARD_ENABLED) on an accelerated
// clock, plus a market-off (rollback) check.
// Sign-in is a chat session written into chat.sqlite (an account row and a session row, the token's SHA-256 as its
// hash); the client presents the token in its hello as a returning player does. No code is sent and no mail goes out.
// - A student: a lesson gives bound Skill Books, reading them fills the course, they declare, study tasks give Book
//   Chests, and the 20th book passes the course: a completion row in year.sqlite and +3 credits.
// - A player without an account: a lesson, books, reads; then a page load signed in merges the guest, and its books
//   read add to the account's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { FLAG_GROUNDED } from '../../shared/protocol.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';
import { BOOKS_PER_COURSE, courseById, totalXpForLevel } from '../../shared/academics.js';
import { LESSON_BOOKS, TASK_MIN_GAP_MS } from '../../shared/econ.js';
import { createLessonRegistry } from '../year/lessons/index.js';
import { bootYearEcon } from './boot.js';
import { LESSONS, solutionOf } from './testdata/geology-lessons.mjs';
import { DAY, T0, connectClient, sleep, until, yearCampus } from './testdata/kit.mjs';

const CHAT = fileURLToPath(new URL('../chat/index.js', import.meta.url));
const LIVE = { ECON_ENABLED: '1', ECON_MARKET: '1', CLASS_GAMES: '1', NO_DAILY_CAP: '1', CREDITS_120: '1', ONBOARD_ENABLED: '1' };
// Ports other stacks on this machine use; the server here takes an ephemeral loopback port and must not be one.
const NOT_OURS = new Set([8815, 8816, 8817, 8530, 8822, 8823, 8850, 8851]);
const WAIT = 20000;
let reqSeq = 0;

/** A seeded generator for ECON's draws (rng(n) -> 0..n-1), so chest contents repeat run to run. */
function seeded(seed) {
  let s = seed >>> 0;
  return (n) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor((s / 2 ** 32) * n); };
}

async function startStack(t, { market = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'econ-books-e2e-'));
  let clock = T0;
  const env = {
    PORT: '0', HOST: '127.0.0.1', QUIET: '1', DATA_DIR: dir,
    AUTH_ENABLED: '1', CHAT_ENABLED: '1', MAIL_MODE: 'dev', CHAT_SETTINGS_POLL_MS: '200', AMBIENT_WEATHER: '0', AMBIENT_CHAT: '0',
    YEAR_ENABLED: '1', ...LIVE, ECON_MARKET: market ? '1' : '',
  };
  const cfg = loadConfig(env);
  const srv = await createPresenceServer(cfg, {
    chatModule: CHAT, huntModule: false, ambientModule: false, simModule: false, profilesStore: false, now: () => clock,
  });
  assert.ok(!NOT_OURS.has(srv.port), `port ${srv.port}`);
  const yearFile = path.join(dir, 'year.sqlite');
  const { year, econ } = bootYearEcon(srv.hub, cfg.env, {
    yearOpts: {
      force: true, dbFile: yearFile, campus: yearCampus, now: () => clock, classCooldownMs: 0,
      lessonRegistry: createLessonRegistry(LESSONS), minSubmitGapMs: 0,
    },
    econOpts: { now: () => clock, rng: seeded(20261208) },
  });
  assert.ok(year && econ, 'YEAR and ECON attached');
  assert.equal(year.classGamesOn, true);
  const chatDb = new DatabaseSync(path.join(dir, 'chat.sqlite'));
  chatDb.exec('PRAGMA busy_timeout = 5000');
  const clients = [];
  t.after(async () => {
    for (const c of clients) await c.close();
    try { chatDb.close(); } catch { /* closed */ }
    srv.hub.econHeld?.stop?.();
    econ.close();
    year.close();
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const ctx = {
    srv, hub: srv.hub, year, econ, yearFile, chatDb, clients,
    get clock() { return clock; },
    advance(ms) { clock += ms; for (const c of srv.hub.conns.values()) c.lastMsgAt = clock; },
    async client(opts) { const c = await connectClient(srv.url, { timeoutMs: WAIT, ...opts }); clients.push(c); return c; },
  };
  return ctx;
}

/** A signed-in player by construction: an account row (UNR, current terms) and a live session. -> { pid, token } */
function signedIn(ctx, name) {
  const pid = 'p' + randomBytes(8).toString('hex');
  const token = randomBytes(24).toString('base64url');
  const at = Date.now();
  ctx.chatDb.prepare(`INSERT INTO accounts (pid, email_hash, name, created, last_seen, terms_version, terms_ts, unr)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1)`).run(pid, createHash('sha256').update('test-mail:' + pid).digest('hex'), name, at, at, TERMS_VERSION, at);
  ctx.chatDb.prepare('INSERT INTO sessions (token_hash, pid, created, expires) VALUES (?, ?, ?, ?)')
    .run(createHash('sha256').update(token).digest('hex'), pid, at, Date.UTC(2100, 0, 1));
  return { pid, token };
}

/** year_hello (with a guest token on a page load), then econ_hello. -> the holder id */
async function hello(ctx, c, token) {
  c.send(token ? { t: 'year_hello', token } : { t: 'year_hello' });
  await until(() => c.yearState, WAIT, 'year_state');
  const conn = ctx.hub.conns.get(c.id);
  const h = await until(() => ctx.year.holderIdOf(conn), WAIT, 'holder');
  const before = c.econ;
  c.send({ t: 'econ_hello' });
  await until(() => c.econ && c.econ !== before, WAIT, 'econ_state');
  return h;
}

async function econ(ctx, c, msg) {
  ctx.advance(250);
  const req = `e2e${String(++reqSeq).padStart(7, '0')}`;
  c.send({ ...msg, req });
  return until(() => c.find((m) => m.t === 'econ_result' && m.req === req), WAIT, `econ_result ${msg.t}`);
}

function act(ctx, c, msg) { ctx.advance(1000); c.send(msg); }

async function frame(c, pred, what) {
  return until(() => {
    const m = c.find(pred);
    if (m) return m;
    const e = c.find((x) => x.t === 'year_err' || x.t === 'err');
    if (e) throw new Error(`${what}: got ${JSON.stringify(e)}`);
    if (c.closeCode != null) throw new Error(`${what}: socket closed (${c.closeCode})`);
    return null;
  }, WAIT, what);
}

/** Teleport 10 m west of (x, z), then walk there on foot, each accepted position seen by the server before the next. */
async function walkTo(ctx, c, x, z, what) {
  const conn = ctx.hub.conns.get(c.id);
  const near = (px, pz) => Math.abs(conn.pos.x - px) < 0.01 && Math.abs(conn.pos.z - pz) < 0.01;
  const seen = (fn, step) => until(() => {
    if (fn()) return true;
    if (c.closeCode != null) throw new Error(`${what} ${step}: socket closed`);
    return false;
  }, WAIT, `${what} ${step}`);
  ctx.advance(2500);
  c.send({ t: 'tp', to: [x - 10, z] });
  await seen(() => conn.mv.tp && conn.mv.tp.x === x - 10 && conn.mv.tp.z === z, 'teleport');
  c.send({ t: 's', p: [x - 10, 0, z, 0, 0, FLAG_GROUNDED], seq: ++c.seq });
  await seen(() => near(x - 10, z), 'arrival');
  ctx.hub.tickOnce();
  for (let i = 1; i <= 5; i++) {
    ctx.advance(400);
    c.send({ t: 's', p: [x - 10 + i * 2, 0, z, 0, 3.6, FLAG_GROUNDED], seq: ++c.seq });
    await seen(() => near(x - 10 + i * 2, z), `step ${i}`);
    ctx.hub.tickOnce();
  }
}

/** Walk to the geology building and pass a class mini-game. -> the completing feedback frame */
async function lesson(ctx, c) {
  const d = yearCampus.departments.get('geology');
  await walkTo(ctx, c, d.x, d.z, 'geology');
  c.clear();
  act(ctx, c, { t: 'year_class_start', deptId: 'geology' });
  const ch = await frame(c, (m) => m.t === 'year_class_challenge', 'challenge');
  const answers = solutionOf(ch);
  for (let step = 0; step < answers.length; step++) {
    act(ctx, c, { t: 'year_class_answer', cid: ch.cid, step, answer: answers[step] });
    await frame(c, (m) => m.t === 'year_class_feedback' && m.step === step, `feedback ${step}`);
  }
  return c.find((m) => m.t === 'year_class_feedback' && m.step === answers.length - 1);
}

const bookIds = (c, kind) => (c.econ?.items || []).filter((i) => i.kind === kind && i.place === 'bag');
const itemsOf = (ctx, h, kind) => ctx.econ.store.stateOf(h).items.filter((i) => i.kind === kind && i.place === 'bag');

/** Read every geology-1 book in the bag (each through econ_read, the player's own frame). */
async function readAll(ctx, c, h) {
  const out = [];
  for (let guard = 0; guard < 40; guard++) {
    const book = itemsOf(ctx, h, 'book.geology-1')[0];
    if (!book) break;
    const r = await econ(ctx, c, { t: 'econ_read', itemId: book.id });
    assert.equal(r.ok, true, `read: ${r.code}`);
    out.push(r);
    if (r.completed?.length) break;
  }
  return out;
}

test('a student: lesson, bound books, reads, declare, study tasks and Book Chests, and the 20th book passes geology-1 (year.sqlite row, +3 credits)', { timeout: 240000 }, async (t) => {
  const ctx = await startStack(t);
  const s = signedIn(ctx, 'Book Student');
  const c = await ctx.client({ auth: s.token });
  const h = await hello(ctx, c);
  const ys = ctx.year.store;
  assert.equal(ys.db.prepare('SELECT kind, pid FROM holders WHERE id = ?').get(h).pid, s.pid, 'bound to the account');
  assert.equal(c.find((m) => m.t === 'econ_cfg')?.market, 'on', 'the released live set has the market on');
  assert.equal(c.econ.student, true);
  assert.equal(c.econ.booksPerCourse, BOOKS_PER_COURSE);
  assert.deepEqual(c.econ.guide, { done: false });

  // A lesson (undeclared, tier 1): 3 bound geology-1 books, no chest.
  const fb = await lesson(ctx, c);
  assert.equal(fb.sessionGranted, true, JSON.stringify(fb));
  await until(() => c.econ?.lastLessonBooks?.courseId === 'geology-1', WAIT, 'lastLessonBooks');
  assert.deepEqual(itemsOf(ctx, h, 'book.geology-1').map((i) => [i.qty, i.bound]), [[LESSON_BOOKS, true]]);
  assert.equal(itemsOf(ctx, h, 'chest.book').length, 0);
  assert.equal(bookIds(c, 'book.geology-1').length, 1, 'the client sees them');

  // Reading them: each counts for geology-1; the guide is done at the second.
  const reads = await readAll(ctx, c, h);
  assert.deepEqual(reads.map((r) => [r.courseId, r.books, r.bound]), [['geology-1', 1, true], ['geology-1', 2, true], ['geology-1', 3, true]]);
  await until(() => c.econ?.progress?.['geology-1'] === 3 && c.econ.guide?.done === true, WAIT, 'progress 3, guide done');
  // Undeclared: a bar for every unlocked course; geology-1's has the three.
  assert.deepEqual(c.econ.courses.find((b) => b.courseId === 'geology-1'), { courseId: 'geology-1', books: 3, target: true });
  assert.ok(c.econ.courses.every((b) => b.courseId === 'geology-1' || b.books === 0));

  // Declare geology (Level 5 through YEAR, then the player's year_declare at the building).
  ys.grantDeed(h, 'q:test-level', 5000, 0, ctx.clock);
  assert.ok(ys.stateOf(h).totalXp >= totalXpForLevel(5));
  ctx.year.syncHolder(h, 'test');
  await until(() => c.yearState?.needsDeclaration === true, WAIT, 'needsDeclaration');
  c.clear();
  act(ctx, c, { t: 'year_declare', deptId: 'geology' });
  await frame(c, (m) => m.t === 'year_declared', 'declared');
  if (!ctx.econ.store.enrolled(h).some((e) => e.courseId === 'geology-1')) {
    assert.equal((await econ(ctx, c, { t: 'econ_enrol', courseId: 'geology-1' })).ok, true);
  }
  assert.equal(ctx.econ.store.booksRead(h, 'geology-1'), 3, 'declaring keeps the books read');
  await until(() => (c.econ?.tasks || []).length === 3, WAIT, 'three study tasks');

  // Study tasks: claim, open the Book Chest, read the geology-1 books; one more lesson per Reno day; until geology-1
  // passes. Books of other courses stay in the bag (a course book counts for its own course only).
  const credits0 = ys.stateOf(h).credits;
  let claims = 0, chests = 0, lessons = 1, passed = null, day = 0;
  const lastLesson = { day: 0 };
  for (let guard = 0; guard < 120 && !passed; guard++) {
    const book = itemsOf(ctx, h, 'book.geology-1')[0];
    if (book) {
      const r = await econ(ctx, c, { t: 'econ_read', itemId: book.id });
      assert.equal(r.ok, true, `read: ${r.code}`);
      if (r.completed?.length) passed = r;
      continue;
    }
    const chest = itemsOf(ctx, h, 'chest.book')[0];
    if (chest) {
      const r = await econ(ctx, c, { t: 'econ_use', itemId: chest.id });
      assert.equal(r.ok, true, `open: ${r.code}`);
      chests++;
      continue;
    }
    if (claims > 0 && claims % 6 === 0 && lastLesson.day === day) {
      // A new Reno day and its lesson.
      ctx.advance(DAY); day++;
      const f = await lesson(ctx, c);
      assert.equal(f.sessionGranted, true, `lesson ${lessons + 1}: ${JSON.stringify(f)}`);
      lessons++;
      continue;
    }
    lastLesson.day = day;
    const task = ctx.econ.store.openTasks(h)[0];
    assert.ok(task, 'an open task');
    const pl = yearCampus.placeByName.get(String(task.place).toLowerCase());
    await walkTo(ctx, c, pl.x, pl.z, task.place);
    ctx.advance(1100); ctx.hub.tickOnce();
    ctx.advance(Math.max(3100, TASK_MIN_GAP_MS)); ctx.hub.tickOnce();
    const r = await econ(ctx, c, { t: 'econ_task', taskId: task.seq });
    assert.equal(r.ok, true, `task: ${r.code}`);
    claims++;
  }
  assert.ok(passed, `geology-1 passed (claims ${claims}, chests ${chests}, lessons ${lessons})`);
  assert.deepEqual(passed.completed.map((x) => x.courseId), ['geology-1']);
  assert.equal(passed.books, BOOKS_PER_COURSE);
  const notice = await frame(c, (m) => m.t === 'year_course' && m.state === 'completed', 'year_course');
  assert.equal(notice.courseId, 'geology-1');
  assert.equal(ys.stateOf(h).credits, credits0 + courseById('geology-1').credits);
  assert.equal(courseById('geology-1').credits, 3);
  await until(() => !(c.econ?.courses || []).some((b) => b.courseId === 'geology-1'), WAIT, 'the passed course leaves the bars');
  // The completion is on disk: a separate read-only connection to year.sqlite sees it.
  const disk = new DatabaseSync(ctx.yearFile, { readOnly: true });
  try {
    assert.equal(Number(disk.prepare('SELECT COUNT(*) AS n FROM course_completions WHERE holder = ? AND course_id = ?').get(h, 'geology-1').n), 1);
    assert.equal(Number(disk.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'course_reward'").get(h).n), 1);
  } finally { disk.close(); }
  t.diagnostic(`geology-1 passed after ${lessons} lessons, ${claims} study tasks, ${chests} Book Chests, Reno day ${day + 1}`);
  assert.deepEqual(ctx.econ.store.checkInvariants(), []);
});

test('a player without an account: lesson, books, reads; a page load signed in merges the guest and the books read add to the account\'s', { timeout: 180000 }, async (t) => {
  const ctx = await startStack(t);
  const ys = ctx.year.store;
  // The account played before on another device: one lesson, three books read.
  const w = signedIn(ctx, 'Book Visitor');
  const a1 = await ctx.client({ auth: w.token });
  const account = await hello(ctx, a1);
  assert.equal((await lesson(ctx, a1)).sessionGranted, true);
  assert.equal((await readAll(ctx, a1, account)).length, LESSON_BOOKS);
  assert.equal(ctx.econ.store.booksRead(account, 'geology-1'), 3);
  await a1.close();

  // This device, not signed in: a guest plays a lesson the next day and reads its books.
  ctx.advance(DAY);
  const g = await ctx.client();
  const guest = await hello(ctx, g);
  assert.equal(ys.db.prepare('SELECT kind FROM holders WHERE id = ?').get(guest).kind, 'guest');
  const guestToken = g.yearToken;
  assert.ok(guestToken, 'guest token');
  assert.equal((await lesson(ctx, g)).sessionGranted, true);
  const gr = await readAll(ctx, g, guest);
  assert.deepEqual(gr.map((r) => [r.courseId, r.books]), [['geology-1', 1], ['geology-1', 2], ['geology-1', 3]]);
  await g.close();

  // The page loads signed in: the hello carries the session, year_hello the guest token; YEAR merges the guest.
  const p = await ctx.client({ auth: w.token });
  const h = await hello(ctx, p, guestToken);
  assert.equal(h, account, 'the account holder');
  await until(() => ys.db.prepare('SELECT merged_into FROM holders WHERE id = ?').get(guest)?.merged_into === account, WAIT, 'guest merged');
  assert.ok(ys.db.prepare('SELECT 1 AS x FROM econ_merged WHERE guest = ? AND account = ?').get(guest, account), 'ECON merged inside YEAR\'s merge');
  assert.equal(ctx.econ.store.booksRead(account, 'geology-1'), 6, '3 + 3');
  assert.equal(ctx.econ.store.booksRead(guest, 'geology-1'), 0);
  p.send({ t: 'econ_hello' });
  await until(() => p.econ?.progress?.['geology-1'] === 6, WAIT, 'progress 6 on the page');
  assert.deepEqual(p.econ.courses.find((b) => b.courseId === 'geology-1'), { courseId: 'geology-1', books: 6, target: true });
  assert.equal(p.econ.guide.done, true);
  // The next book (a department book, the wildcard) counts on from there.
  ctx.econ.store.grant(account, 'book.geology', 1, { ledgerKind: 'admin', system: true });
  await sleep(50);
  const book = itemsOf(ctx, account, 'book.geology')[0];
  const r = await econ(ctx, p, { t: 'econ_read', itemId: book.id });
  assert.deepEqual([r.ok, r.courseId, r.books], [true, 'geology-1', 7]);
  assert.deepEqual(ctx.econ.store.checkInvariants(), []);
});

test('rollback mode (ECON_MARKET off): lessons, books and reads still work and market frames are refused', { timeout: 60000 }, async (t) => {
  const ctx = await startStack(t, { market: false });
  const s = signedIn(ctx, 'Rollback Student');
  const c = await ctx.client({ auth: s.token });
  const h = await hello(ctx, c);
  assert.equal(c.find((m) => m.t === 'econ_cfg')?.market, false, 'market switch off');
  const denied = await econ(ctx, c, { t: 'econ_mkt_query', cat: 'book', page: 0 });
  assert.deepEqual([denied.ok, denied.code], [false, 'bad_args']);
  assert.equal((await lesson(ctx, c)).sessionGranted, true);
  assert.deepEqual(itemsOf(ctx, h, 'book.geology-1').map((i) => [i.qty, i.bound]), [[LESSON_BOOKS, true]]);
  const book = itemsOf(ctx, h, 'book.geology-1')[0];
  const r = await econ(ctx, c, { t: 'econ_read', itemId: book.id });
  assert.deepEqual([r.ok, r.courseId, r.books], [true, 'geology-1', 1]);
  assert.deepEqual(ctx.econ.store.checkInvariants(), []);
});
