// Skill Books on the real stack: the presence server with the chat module (AUTH_ENABLED), YEAR on a year.sqlite file and
// ECON booted as server/index.js boots them, with the released live switch set (ECON_ENABLED, ECON_MARKET, CLASS_GAMES,
// NO_DAILY_CAP, CREDITS_120, ONBOARD_ENABLED, STORY_ENABLED), on an accelerated clock, plus a market-off (rollback) check. The page side is the real link, YEAR's
// client and the real ECON install; books are read the way a player reads them: a right-click on the Bag slot, then
// Read in the dialog. A signed-in player is one by construction: an account row and a session row in chat.sqlite, the
// session token in the page's storage, as for a returning player.
// - A student: a lesson gives bound Skill Books (the toast names the course's bar), each read fills the bar, the guide
//   ends at the server's word, and the 20th book passes the course: "Course passed: +3 credits", a completion row in
//   year.sqlite and +3 credits.
// - A visitor: a lesson, a read, the bar; then a page load signed in carries the books read over to the account.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import RawWS from 'ws';
import { createPresenceServer } from '../../server/core/server.js';
import { loadConfig } from '../../server/core/config.js';
import { bootYearEcon } from '../../server/econ/boot.js';
import { createLessonRegistry } from '../../server/year/lessons/index.js';
import { LESSONS, solutionOf } from '../../server/econ/testdata/geology-lessons.mjs';
import { T0, DAY, LOOK, yearCampus } from '../../server/econ/testdata/kit.mjs';
import { FLAG_GROUNDED } from '../../shared/protocol.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';
import { BOOKS_PER_COURSE, courseById } from '../../shared/academics.js';
import { LESSON_BOOKS, itemById } from '../../shared/econ.js';
import { createLink } from '../net/link.js';
import { createAcademicClient } from '../year/academics/client.js';
import { installEcon } from './install.js';
import { renderPlan } from './character.js';
import { setupDom, fire } from './testdom.mjs';

const CHAT = fileURLToPath(new URL('../../server/chat/index.js', import.meta.url));
const LIVE = { ECON_ENABLED: '1', ECON_MARKET: '1', CLASS_GAMES: '1', NO_DAILY_CAP: '1', CREDITS_120: '1', ONBOARD_ENABLED: '1', STORY_ENABLED: '1' };
const NOT_OURS = new Set([8815, 8816, 8817, 8530, 8822, 8823, 8850, 8851]);
const WAIT = 20000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = WAIT, what = 'condition') {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timeout: ' + what);
    await sleep(5);
  }
}

async function startStack(t, { market = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'econ-books-live-'));
  let clock = T0;
  const cfg = loadConfig({
    PORT: '0', HOST: '127.0.0.1', QUIET: '1', DATA_DIR: dir,
    AUTH_ENABLED: '1', CHAT_ENABLED: '1', MAIL_MODE: 'dev', CHAT_SETTINGS_POLL_MS: '200', AMBIENT_WEATHER: '0', AMBIENT_CHAT: '0',
    YEAR_ENABLED: '1', ...LIVE, ECON_MARKET: market ? '1' : '',
  });
  const srv = await createPresenceServer(cfg, { chatModule: CHAT, huntModule: false, ambientModule: false, simModule: false, profilesStore: false, now: () => clock });
  assert.ok(!NOT_OURS.has(srv.port), `port ${srv.port}`);
  const yearFile = path.join(dir, 'year.sqlite');
  const { year, econ } = bootYearEcon(srv.hub, cfg.env, {
    yearOpts: { force: true, dbFile: yearFile, campus: yearCampus, now: () => clock, classCooldownMs: 0, lessonRegistry: createLessonRegistry(LESSONS), minSubmitGapMs: 0 },
    econOpts: { now: () => clock },
  });
  assert.ok(year && econ, 'YEAR and ECON attached');
  const chatDb = new DatabaseSync(path.join(dir, 'chat.sqlite'));
  chatDb.exec('PRAGMA busy_timeout = 5000');
  const pages = [];
  t.after(async () => {
    for (const p of pages) p.close();
    try { chatDb.close(); } catch { /* closed */ }
    srv.hub.econHeld?.stop?.();
    econ.close();
    year.close();
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return {
    srv, hub: srv.hub, year, econ, yearFile, chatDb, pages,
    get clock() { return clock; },
    advance(ms) { clock += ms; for (const c of srv.hub.conns.values()) c.lastMsgAt = clock; },
  };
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

const memStorage = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m }; };

/** A page: the real link, YEAR's client and the ECON install, on its own DOM. storage carries over between page loads. */
async function openPage(ctx, storage, { market = true } = {}) {
  const frames = [];
  class WS extends RawWS {
    constructor(u) { super(u, { headers: { Origin: 'http://127.0.0.1:5173' } }); }
    set onmessage(fn) {
      super.onmessage = fn && ((ev) => {
        try { const m = typeof ev.data === 'string' ? JSON.parse(ev.data) : null; if (m?.t) frames.push(m); } catch { /* binary */ }
        fn(ev);
      });
    }
    get onmessage() { return super.onmessage; }
  }
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const link = createLink({ url: ctx.srv.url, WS, storage, getLook: () => LOOK });
  const net = { get state() { return link.state; }, get url() { return ctx.srv.url; }, get auth() { return link.auth; }, get features() { return link.features; }, on: (e, c) => link.on(e, c), sendExt: (o) => link.state === 'online' && !!link.send(o) };
  const yc = createAcademicClient({ net, storage, useLocks: false });
  const toasts = [];
  const loadMarket = market ? () => import('./market-install.js') : null;
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, { academics: yc, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {}, getPin: () => null, clearPin() {} }, isMobile: false }, { showToast: (t) => toasts.push(t), update() {}, closeMap() {} }, { doc: dom.doc, win: dom.win, loadMarket });
  let seq = 1000;
  const page = {
    dom, hud, link, yc, econ, toasts, frames,
    get conn() { return ctx.hub.conns.get(link.selfId); },
    get holder() { return ctx.year.holderIdOf(page.conn); },
    get state() { return econ.state; },
    send: (o) => link.send(o),
    nextSeq: () => ++seq,
    close() { try { econ.dispose(); } catch {} try { yc.dispose?.(); } catch {} try { link.stop?.('test'); } catch {} try { link.close?.(); } catch {} },
  };
  ctx.pages.push(page); // closed at the end even when it never came online
  link.connect();
  try {
    await until(() => link.state === 'online' && yc.isServerAuthoritative && econ.state?.books === true, WAIT, 'page online with the bar list');
    await econ.marketReady;
  } catch (e) {
    const ys = yc.getState();
    throw new Error(`${e.message}: link ${link.state}, year online ${ys.online} auth ${yc.isServerAuthoritative} holder ${ys.holderKind}, econ ${JSON.stringify(econ.state && { books: econ.state.books })}, frames ${[...new Set(frames.map((m) => m.t))].join(' ')}`);
  }
  return page;
}

/** Teleport 10 m west of (x, z), then walk there on foot, each position seen by the server before the next. */
async function walkTo(ctx, p, x, z) {
  const near = (px, pz) => Math.abs(p.conn.pos.x - px) < 0.01 && Math.abs(p.conn.pos.z - pz) < 0.01;
  ctx.advance(2500);
  p.send({ t: 'tp', to: [x - 10, z] });
  await until(() => p.conn.mv.tp && p.conn.mv.tp.x === x - 10, WAIT, 'teleport');
  p.send({ t: 's', p: [x - 10, 0, z, 0, 0, FLAG_GROUNDED], seq: p.nextSeq() });
  await until(() => near(x - 10, z), WAIT, 'arrival');
  ctx.hub.tickOnce();
  for (let i = 1; i <= 5; i++) {
    ctx.advance(400);
    p.send({ t: 's', p: [x - 10 + i * 2, 0, z, 0, 3.6, FLAG_GROUNDED], seq: p.nextSeq() });
    await until(() => near(x - 10 + i * 2, z), WAIT, `step ${i}`);
    ctx.hub.tickOnce();
  }
}

/** A geology lesson through YEAR's client: start, every answer right. -> the last feedback frame */
async function lesson(ctx, p) {
  const d = yearCampus.departments.get('geology');
  await walkTo(ctx, p, d.x, d.z);
  const from = p.frames.length;
  ctx.advance(1000);
  // YEAR's start frame as the class-games build sends it (under node, YEAR's client cannot see VITE_CLASS_GAMES)
  p.send({ t: 'year_class_start', deptId: 'geology' });
  const ch = await until(() => p.frames.slice(from).find((m) => m.t === 'year_class_challenge') || p.frames.slice(from).find((m) => m.t === 'year_err' && (() => { throw new Error(JSON.stringify(m)); })()), WAIT, 'challenge');
  const answers = solutionOf(ch);
  let fb = null;
  for (let step = 0; step < answers.length; step++) {
    ctx.advance(1000);
    p.yc.submitClassAnswer(ch.cid, step, answers[step]);
    fb = await until(() => p.frames.slice(from).find((m) => m.t === 'year_class_feedback' && m.step === step), WAIT, `feedback ${step}`);
  }
  return fb;
}

// a lesson gives its own course's books (GEOL 101 Skill Books); a department book reads for any course of it
const LESSON_KIND = 'book.geology-1';
const bagBooks = (p, kind = LESSON_KIND) => (p.state?.items || []).filter((it) => it.kind === kind && it.place === 'bag');

/** Read one book the way a player does: open the Bag, right-click its slot, Read. -> the econ_result */
async function readOne(ctx, p, expectLine = null, kind = LESSON_KIND) {
  const book = bagBooks(p, kind)[0];
  assert.ok(book, 'a book in the bag');
  if (!p.econ._.inv.isOpen) p.econ.openInventory();
  const slot = p.hud.querySelector(`[data-econ-slot="${book.slot}"]`);
  assert.ok(slot, `slot ${book.slot}`);
  assert.equal(slot.getAttribute('data-kind'), kind);
  fire(slot, 'contextmenu');
  const dlg = p.hud.querySelector('[data-win="econ-read"]') || p.dom.doc.querySelector('[data-win="econ-read"]');
  assert.ok(dlg, 'the Read dialog');
  if (expectLine) assert.equal(dlg.querySelector('.econ-read-line').textContent, expectLine);
  const from = p.frames.length;
  ctx.advance(250);
  fire(dlg.querySelector('.econ-read-go'), 'click');
  const r = await until(() => p.frames.slice(from).find((m) => m.t === 'econ_result'), WAIT, 'econ_result');
  assert.equal(r.ok, true, `read: ${r.code}`);
  // the state after the read has come and is painted
  await until(() => !p.econ._.client.isBusy?.('use:' + book.id), WAIT, 'read settled');
  await until(() => (p.state?.progress?.[r.courseId] ?? 0) >= r.books || r.completed?.length, WAIT, 'progress shown');
  return r;
}

function planText(p) {
  const host = p.dom.el('div');
  renderPlan(host, { year: p.yc.getState(), state: p.state });
  return host;
}

test('a student: a lesson\'s books, read from the Bag, fill the bar; the 20th passes the course (+3 credits in year.sqlite)', { timeout: 240000 }, async (t) => {
  const ctx = await startStack(t);
  const s = signedIn(ctx, 'Book Student');
  const storage = memStorage();
  // the page loads with the session a returning player has
  const origin = new URL(ctx.srv.url).origin;
  storage.setItem('unr-sim.session@' + origin, JSON.stringify({ o: origin, t: s.token }));
  const p = await openPage(ctx, storage);
  const h = p.holder;
  assert.equal(ctx.year.store.db.prepare('SELECT pid FROM holders WHERE id = ?').get(h).pid, s.pid, 'signed in');
  assert.equal(p.frames.find((m) => m.t === 'econ_cfg')?.market, 'on', 'the released live set has the market on');
  assert.ok(p.econ._.market, 'market module mounted on the released stack');
  assert.equal(p.state.guide.done, false);

  const fb = await lesson(ctx, p);
  assert.equal(fb.sessionGranted, true, JSON.stringify(fb));
  await until(() => bagBooks(p).length === 1, WAIT, 'the lesson\'s books in the Bag');
  const bookName = itemById(LESSON_KIND).name; // "GEOL 101 Skill Book"
  await until(() => p.toasts.some((x) => x.startsWith(`+3 ${bookName}s.`)), WAIT, 'the lesson toast');
  const code = p.toasts.find((x) => x.startsWith(`+3 ${bookName}s.`)).match(/fill your (.+) bar\./)?.[1];
  assert.ok(code, 'the toast names the course');
  assert.equal(bookName, 'GEOL 101 Skill Book', 'the toast names the course book');
  assert.equal(p.toasts.filter((x) => x.startsWith('+3 ')).length, 1, 'told once');

  // the guide shows step 4 in the open Bag, then the read moves it on
  p.econ.openInventory();
  p.econ._.guide.render();
  assert.equal(p.econ._.inv.guideHost.querySelector('.econ-guide')?.getAttribute('data-guide-step'), '4');

  const r1 = await readOne(ctx, p, `${code} · Books read 0 → 1 / 20`);
  assert.deepEqual([r1.courseId, r1.books], ['geology-1', 1]);
  assert.equal(p.toasts.at(-1), `${code} · Books read 1 / 20.`);
  await readOne(ctx, p, `${code} · Books read 1 → 2 / 20`);
  await until(() => p.state.guide.done === true, WAIT, 'the server ends the guide at the second read');
  p.econ._.guide.render();
  assert.equal(p.econ._.inv.guideHost.hidden, true, 'no guide after done');
  await readOne(ctx, p);
  assert.equal(p.state.progress['geology-1'], LESSON_BOOKS);

  // the bars: undeclared, geology-1 has its three
  const plan = planText(p);
  const row = plan.querySelector('[data-course="geology-1"]');
  assert.match(row.textContent, /Books read 3 \/ 20/);

  // 17 more geology books (bound, as lessons give them) to reach the pass; each read from the Bag
  assert.ok(ctx.econ.store.grant(h, 'book.geology', BOOKS_PER_COURSE - LESSON_BOOKS, { ledgerKind: 'admin', system: true, bound: true }).ok);
  p.send({ t: 'econ_hello' });
  await until(() => bagBooks(p, 'book.geology').length && bagBooks(p, 'book.geology')[0].qty === BOOKS_PER_COURSE - LESSON_BOOKS, WAIT, 'the books in the Bag');
  const credits0 = ctx.year.store.stateOf(h).credits;
  let passed = null;
  for (let i = 0; i < BOOKS_PER_COURSE - LESSON_BOOKS && !passed; i++) {
    const r = await readOne(ctx, p, null, 'book.geology');
    if (r.completed?.length) passed = r;
  }
  assert.ok(passed, 'the 20th book passed the course');
  assert.equal(passed.books, BOOKS_PER_COURSE);
  const xp = courseById('geology-1', { credits120: true }).completionXp;
  assert.equal(p.toasts.at(-1), `Course passed: +3 credits, +${xp} XP, +100 Wolf Bucks, +1 Clothing Box (${code}).`);
  assert.deepEqual(passed.completed.map((c) => [c.courseId, c.xp, c.reward]), [['geology-1', xp, { silver: 100, boxes: 1 }]]);
  assert.equal(ctx.year.store.stateOf(h).credits, credits0 + 3);
  assert.equal(courseById('geology-1', { credits120: true }).credits, 3);
  await until(() => p.yc.getState().coursesCompleted.includes('geology-1'), WAIT, 'YEAR on the page has it');
  assert.match(planText(p).querySelector('[data-course="geology-1"]').textContent, /Passed/);
  const disk = new DatabaseSync(ctx.yearFile, { readOnly: true });
  try {
    assert.equal(Number(disk.prepare('SELECT COUNT(*) AS n FROM course_completions WHERE holder = ? AND course_id = ?').get(h, 'geology-1').n), 1);
    // the course passed on books alone: no quest of any kind (the course's campus quest, a story errand) is done
    assert.deepEqual(disk.prepare("SELECT deed_key FROM deeds WHERE holder = ? AND deed_key LIKE 'q:%'").all(h).map((r) => r.deed_key), []);
    assert.ok(courseById('geology-1', { credits120: true }).questId, 'the course has a campus quest, left undone');
  } finally { disk.close(); }
  assert.deepEqual(ctx.econ.store.checkInvariants(), []);
});

test('a visitor: a lesson, a read, the bar; a page load signed in carries the books read to the account', { timeout: 180000 }, async (t) => {
  const ctx = await startStack(t);
  const storage = memStorage();
  const g = await openPage(ctx, storage);
  const guest = g.holder;
  assert.equal(ctx.year.store.db.prepare('SELECT kind FROM holders WHERE id = ?').get(guest).kind, 'guest');
  assert.equal((await lesson(ctx, g)).sessionGranted, true);
  await until(() => bagBooks(g).length === 1, WAIT, 'books');
  const r = await readOne(ctx, g);
  assert.deepEqual([r.courseId, r.books], ['geology-1', 1]);
  assert.match(planText(g).querySelector('[data-course="geology-1"]').textContent, /Books read 1 \/ 20/);
  g.close();
  await sleep(50);

  // sign-up: the account exists now, and the same browser loads the page with its session and its guest token
  const w = signedIn(ctx, 'Book Visitor');
  const origin = new URL(ctx.srv.url).origin;
  storage.setItem('unr-sim.session@' + origin, JSON.stringify({ o: origin, t: w.token }));
  ctx.advance(DAY);
  const p = await openPage(ctx, storage);
  const account = p.holder;
  assert.notEqual(account, guest);
  assert.equal(ctx.year.store.db.prepare('SELECT pid FROM holders WHERE id = ?').get(account).pid, w.pid);
  await until(() => ctx.year.store.db.prepare('SELECT merged_into FROM holders WHERE id = ?').get(guest)?.merged_into === account, WAIT, 'the visitor merged into the account');
  p.send({ t: 'econ_hello' });
  await until(() => p.state?.progress?.['geology-1'] === 1, WAIT, 'the bar carried over');
  assert.match(planText(p).querySelector('[data-course="geology-1"]').textContent, /Books read 1 \/ 20/);
  assert.equal(p.toasts.filter((x) => x.startsWith('+3 ')).length, 0, 'the old lesson is not told again after sign-in');
  assert.deepEqual(ctx.econ.store.checkInvariants(), []);
});

test('rollback mode (ECON_MARKET off): lessons and reads from the Bag still work with no market mounted', { timeout: 60000 }, async (t) => {
  const ctx = await startStack(t, { market: false });
  const s = signedIn(ctx, 'Rollback Student');
  const storage = memStorage();
  const origin = new URL(ctx.srv.url).origin;
  storage.setItem('unr-sim.session@' + origin, JSON.stringify({ o: origin, t: s.token }));
  const p = await openPage(ctx, storage, { market: false });
  assert.equal(p.frames.find((m) => m.t === 'econ_cfg')?.market, false, 'market switch off');
  assert.equal(p.econ._.market, null, 'no market module mounted');
  assert.equal((await lesson(ctx, p)).sessionGranted, true);
  await until(() => bagBooks(p).length === 1, WAIT, 'the lesson\'s books in the Bag');
  const r = await readOne(ctx, p);
  assert.deepEqual([r.ok, r.courseId, r.books], [true, 'geology-1', 1]);
  assert.deepEqual(ctx.econ.store.checkInvariants(), []);
});
