// FIRST_CLASS, the server side (docs/designs/first-class.md): GEOL 101 (geology-1) passes at FIRST_CLASS_BOOKS Skill
// Books read while the switch is in force, every other course at BOOKS_PER_COURSE; year_cfg.firstClass says so. Real
// presence server, YEAR and ECON (server/econ/testdata/kit.mjs); every scenario ends with checkInvariants() empty.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOKS_PER_COURSE, courseById } from '../../shared/academics.js';
import { COURSE_REWARD, LESSON_BOOKS } from '../../shared/econ.js';
import { FIRST_CLASS_BOOKS, FIRST_CLASS_COURSE_ID, firstClassCfg } from '../../shared/first-class.js';
import { openYearStore } from '../year/store.js';
import { giveBooks, booksOf } from '../econ/testdata/books.mjs';
import { DAY, clean, count, hello, qtyOf, send, sleep, startServer, until } from '../econ/testdata/kit.mjs';

const GEO = FIRST_CLASS_COURSE_ID;
const ON = { FIRST_CLASS: '1' };
const BOOK = `book.${GEO}`;

const cfgs = (c) => c.all((m) => m.t === 'year_cfg');
const lastCfg = (c) => cfgs(c).at(-1);
const passed = (ctx, h) => ctx.year.store.stateOf(h).coursesCompleted;
const rewardRows = (ctx, holders, courseId) => count(ctx,
  `SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'course_reward' AND note = ? AND silver_delta > 0 AND holder IN (${holders.map(() => '?').join(',')})`,
  courseId, ...holders);
/** One counted lesson through YEAR's store, ECON's session hook inside its transaction (the lesson's books). */
function lesson(ctx, h, courseId, at) {
  const r = ctx.year.store.recordCourseSession(h, courseId, 0, at);
  assert.equal(r.ok, true, r.code);
}
/** One `book.<courseId>` Skill Book granted and read through the store's read (the econ_read path). */
function readOne(ctx, h, courseId, at = ctx.clock) {
  const g = ctx.econ.store.grant(h, `book.${courseId}`, 1, { ledgerKind: 'admin', system: true });
  assert.equal(g.ok, true, g.code);
  return ctx.econ.store.read(h, { kind: `book.${courseId}` }, at);
}
/** Books read for `courseId` brought to `n - 1` (setup), then the n-th read through the store. -> the read's result */
function readTo(ctx, h, courseId, n) {
  giveBooks(ctx.year.store.db, h, courseId, n - 1, ctx.clock);
  const r = readOne(ctx, h, courseId);
  assert.equal(r.ok, true, r.code);
  assert.equal(r.books, n);
  return r;
}

test('switch off: no year_cfg.firstClass; GEOL 101 is not passed at 3 or 19 books and passes at 20; reads say booksPerCourse 20', async () => {
  const ctx = await startServer();
  try {
    assert.equal(ctx.econ.firstClassOn, false);
    const c = await ctx.client();
    const h = await hello(ctx, c);
    assert.equal(cfgs(c).length, 1);
    assert.equal('firstClass' in lastCfg(c), false);
    lesson(ctx, h, GEO, ctx.clock + DAY);
    assert.equal(qtyOf(ctx.econ.store.stateOf(h), BOOK), LESSON_BOOKS);
    for (let i = 1; i <= LESSON_BOOKS; i++) {
      const r = await send(ctx, c, { t: 'econ_read', kind: BOOK });
      assert.deepEqual([r.ok, r.books, r.booksPerCourse, r.completed], [true, i, BOOKS_PER_COURSE, []]);
    }
    assert.equal(passed(ctx, h).includes(GEO), false, 'not passed at 3');
    assert.deepEqual(readTo(ctx, h, GEO, BOOKS_PER_COURSE - 1).completed, []);
    const last = readOne(ctx, h, GEO);
    assert.deepEqual([last.books, last.booksPerCourse, last.completed.map((x) => x.courseId)], [BOOKS_PER_COURSE, BOOKS_PER_COURSE, [GEO]]);
    assert.ok(passed(ctx, h).includes(GEO));
    assert.equal(c.econ.booksPerCourse, BOOKS_PER_COURSE);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('switch on: one counted GEOL 101 lesson gives 3 bound books; the third read passes it with one reward; a fourth is refused; other courses need 20', async () => {
  const ctx = await startServer({ env: ON });
  try {
    assert.equal(ctx.econ.firstClassOn, true);
    const c = await ctx.client();
    const h = await hello(ctx, c);
    assert.deepEqual(lastCfg(c).firstClass, { courseId: 'geology-1', deptId: 'geology', books: 3 });
    assert.deepEqual(lastCfg(c).firstClass, firstClassCfg(true));
    assert.equal(cfgs(c).length, 1, 'one year_cfg: ECON attached before the tab joined');
    lesson(ctx, h, GEO, ctx.clock + DAY);
    const books = ctx.econ.store.stateOf(h).items.filter((i) => i.kind === BOOK);
    assert.equal(books.reduce((s, i) => s + i.qty, 0), FIRST_CLASS_BOOKS);
    assert.ok(books.every((i) => i.bound), 'bound');
    const ys0 = ctx.year.store.stateOf(h);
    const es0 = ctx.econ.store.stateOf(h);
    for (let i = 1; i < FIRST_CLASS_BOOKS; i++) {
      const r = await send(ctx, c, { t: 'econ_read', kind: BOOK });
      assert.deepEqual([r.ok, r.books, r.booksPerCourse, r.completed], [true, i, FIRST_CLASS_BOOKS, []]);
    }
    const announced = [];
    const off = ctx.year.onEvent((ev, d) => { if (ev === 'course_complete') announced.push(d.conn); });
    const third = await send(ctx, c, { t: 'econ_read', kind: BOOK });
    off();
    assert.deepEqual(announced, [ctx.hub.conns.get(c.id)], 'one course_complete event for the live tab (funnel first_course)');
    assert.equal(third.ok, true, third.code);
    assert.deepEqual([third.books, third.booksPerCourse], [FIRST_CLASS_BOOKS, FIRST_CLASS_BOOKS]);
    assert.deepEqual(third.completed.map((x) => [x.courseId, x.credits, x.xp, x.reward]),
      [[GEO, 3, 60, { silver: COURSE_REWARD.silver, boxes: COURSE_REWARD.boxes }]]);
    const ys1 = ctx.year.store.stateOf(h);
    const es1 = ctx.econ.store.stateOf(h);
    assert.ok(ys1.coursesCompleted.includes(GEO));
    assert.deepEqual([ys1.credits - ys0.credits, ys1.totalXp - ys0.totalXp], [3, 60]);
    assert.deepEqual([es1.silver - es0.silver, qtyOf(es1, 'box.wear') - qtyOf(es0, 'box.wear')], [100, 1]);
    assert.equal(rewardRows(ctx, [h], GEO), 1);
    assert.ok(c.find((m) => m.t === 'year_course' && m.state === 'completed' && m.courseId === GEO), 'year_course sent');
    await until(() => c.econ?.booksPerCourse === BOOKS_PER_COURSE && !c.econ.courses.some((b) => b.courseId === GEO), 8000, 'econ_state');
    // a further GEOL 101 book: refused as passed, nothing paid
    assert.equal(ctx.econ.store.grant(h, BOOK, 1, { ledgerKind: 'admin', system: true }).ok, true);
    const fourth = await send(ctx, c, { t: 'econ_read', kind: BOOK });
    assert.deepEqual([fourth.ok, fourth.code, fourth.reason], [false, 'not_readable', 'passed']);
    assert.equal(rewardRows(ctx, [h], GEO), 1);
    assert.equal(ctx.year.store.stateOf(h).credits, ys1.credits);
    // a course with no prerequisite, and geology's next course: not passed at 3 or 19, passed at 20
    for (const cid of ['math-1', 'geology-2']) {
      assert.equal(courseById(cid).prereq ?? null, cid === 'geology-2' ? GEO : null);
      const r3 = readTo(ctx, h, cid, FIRST_CLASS_BOOKS);
      assert.deepEqual([r3.booksPerCourse, r3.completed], [BOOKS_PER_COURSE, []]);
      assert.deepEqual(readTo(ctx, h, cid, BOOKS_PER_COURSE - 1).completed, []);
      assert.equal(passed(ctx, h).includes(cid), false, `${cid} not passed at 19`);
      const r20 = readOne(ctx, h, cid);
      assert.deepEqual([r20.books, r20.completed.map((x) => x.courseId)], [BOOKS_PER_COURSE, [cid]]);
    }
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('switch on then off on the same database: a passed GEOL 101 stays passed; 2 of 3 does not pass at a third read', async () => {
  const ctx = await startServer({ env: ON });
  try {
    const ys = ctx.year.store;
    const a = Number(ys.createGuest('fc-on-off-a').id);
    const b = Number(ys.createGuest('fc-on-off-b').id);
    for (const h of [a, b]) lesson(ctx, h, GEO, ctx.clock + DAY);
    for (let i = 0; i < FIRST_CLASS_BOOKS; i++) assert.equal(ctx.econ.store.read(a, { kind: BOOK }, ctx.clock).ok, true);
    for (let i = 0; i < FIRST_CLASS_BOOKS - 1; i++) assert.equal(ctx.econ.store.read(b, { kind: BOOK }, ctx.clock).ok, true);
    assert.ok(passed(ctx, a).includes(GEO));
    assert.equal(passed(ctx, b).includes(GEO), false);
    clean(ctx);
    ctx.econ.close();
    assert.ok(ctx.attach({ FIRST_CLASS: '' }));
    assert.equal(ctx.econ.firstClassOn, false);
    assert.ok(passed(ctx, a).includes(GEO), 'stays passed');
    assert.equal(rewardRows(ctx, [a], GEO), 1);
    const r = ctx.econ.store.read(b, { kind: BOOK }, ctx.clock);
    assert.deepEqual([r.ok, r.books, r.booksPerCourse, r.completed], [true, FIRST_CLASS_BOOKS, BOOKS_PER_COURSE, []]);
    assert.equal(passed(ctx, b).includes(GEO), false, '3 of 20 with the switch off');
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('attach with the switch on over a holder with 5 GEOL 101 books read: passed once at attach with one reward; a second attach changes nothing', async () => {
  const ctx = await startServer();
  try {
    const ys = ctx.year.store;
    const h = Number(ys.createGuest('fc-attach').id);
    const other = Number(ys.createGuest('fc-attach-other').id);
    giveBooks(ys.db, h, GEO, 5, ctx.clock);
    giveBooks(ys.db, other, 'math-1', 5, ctx.clock); // another course at 5: not due
    giveBooks(ys.db, other, GEO, FIRST_CLASS_BOOKS - 1, ctx.clock); // 2 of 3: not due
    clean(ctx);
    ctx.econ.close();
    // the same attach with the switch off completes nothing (the query is today's)
    assert.ok(ctx.attach());
    assert.equal(passed(ctx, h).includes(GEO), false);
    ctx.econ.close();
    const before = { ys: ys.stateOf(h) };
    assert.ok(ctx.attach(ON));
    const st = ys.stateOf(h);
    assert.ok(st.coursesCompleted.includes(GEO), 'passed at attach');
    assert.equal(st.credits - before.ys.credits, 3);
    assert.equal(rewardRows(ctx, [h], GEO), 1);
    assert.equal(booksOf(ys.db, h, GEO), 5, 'books read unchanged');
    assert.deepEqual(passed(ctx, other), []);
    clean(ctx);
    const snap = JSON.stringify([ys.stateOf(h), ctx.econ.store.stateOf(h), ys.stateOf(other)]);
    const rows = count(ctx, 'SELECT COUNT(*) AS n FROM econ_ledger');
    ctx.econ.close();
    assert.ok(ctx.attach(ON));
    assert.equal(JSON.stringify([ys.stateOf(h), ctx.econ.store.stateOf(h), ys.stateOf(other)]), snap, 'a second attach changes nothing');
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_ledger'), rows);
    assert.equal(rewardRows(ctx, [h], GEO), 1);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('guest to account merge with the switch on: a guest pass carries with one reward in total; 2 + 2 books pass at the merge', async () => {
  const ctx = await startServer({ env: ON });
  try {
    const ys = ctx.year.store, es = ctx.econ.store;
    // guest passed GEOL 101 at 3, account has none
    const a1 = Number(ys.account('fc-merge-1').id), g1 = Number(ys.createGuest('fc-merge-g1').id);
    lesson(ctx, g1, GEO, ctx.clock + DAY);
    for (let i = 0; i < FIRST_CLASS_BOOKS; i++) assert.equal(es.read(g1, { kind: BOOK }, ctx.clock).ok, true);
    assert.ok(passed(ctx, g1).includes(GEO));
    const cr1 = ys.stateOf(a1).credits;
    assert.equal(ys.mergeGuestToAccount(g1, a1, ctx.clock + 1000).merged, true);
    assert.ok(passed(ctx, a1).includes(GEO));
    assert.equal(ys.stateOf(a1).credits - cr1, 3);
    assert.equal(rewardRows(ctx, [g1, a1], GEO), 1, 'one course reward in total');
    clean(ctx);
    // guest 2 + account 2
    const a2 = Number(ys.account('fc-merge-2').id), g2 = Number(ys.createGuest('fc-merge-g2').id);
    for (const h of [a2, g2]) {
      lesson(ctx, h, GEO, ctx.clock + DAY);
      for (let i = 0; i < FIRST_CLASS_BOOKS - 1; i++) assert.equal(es.read(h, { kind: BOOK }, ctx.clock).ok, true);
      assert.equal(passed(ctx, h).includes(GEO), false);
    }
    const cr2 = ys.stateOf(a2).credits;
    const m = ys.mergeGuestToAccount(g2, a2, ctx.clock + 2000);
    assert.equal(m.merged, true);
    assert.equal(booksOf(ys.db, a2, GEO), 2 * (FIRST_CLASS_BOOKS - 1));
    assert.ok(passed(ctx, a2).includes(GEO), 'passed at the merge');
    assert.equal(ys.stateOf(a2).credits - cr2, 3);
    assert.equal(rewardRows(ctx, [g2, a2], GEO), 1, 'paid once, as a completion reached by books read at the merge');
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('ECON_BOOK_GATE=1 with FIRST_CLASS=1: no effect, one log line, no year_cfg.firstClass', async () => {
  const ctx = await startServer({ env: { ...ON, ECON_BOOK_GATE: '1' }, econ: false });
  try {
    const logs = [];
    const orig = ctx.hub.log;
    ctx.hub.log = (ev, data) => { logs.push(ev); return orig.call(ctx.hub, ev, data); };
    assert.ok(ctx.attach());
    assert.equal(ctx.econ.firstClassOn, false);
    assert.equal(logs.filter((e) => e === 'econ_first_class_off').length, 1);
    const c = await ctx.client();
    await hello(ctx, c);
    assert.equal(cfgs(c).length, 1);
    assert.equal('firstClass' in lastCfg(c), false);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('year_cfg follows ECON: a tab that joined before ECON attached gets firstClass, and loses it when ECON closes; the switch off sends nothing extra', async () => {
  const ctx = await startServer({ env: ON, econ: false });
  try {
    const c = await ctx.client();
    await until(() => cfgs(c).length === 1, 8000, 'year_cfg');
    assert.equal('firstClass' in lastCfg(c), false, 'ECON not attached yet');
    assert.ok(ctx.attach());
    await until(() => cfgs(c).length === 2, 8000, 'second year_cfg');
    const second = lastCfg(c);
    assert.deepEqual(second.firstClass, firstClassCfg(true));
    const { firstClass, ...rest } = second;
    assert.deepEqual(rest, cfgs(c)[0], 'the same frame otherwise');
    ctx.econ.close();
    await until(() => cfgs(c).length === 3, 8000, 'third year_cfg');
    assert.equal('firstClass' in lastCfg(c), false);
    assert.ok(ctx.attach({ FIRST_CLASS: '' }));
    await sleep(100);
    assert.equal(cfgs(c).length, 3, 'switch off: no extra frame');
    ctx.econ.close();
    await sleep(100);
    assert.equal(cfgs(c).length, 3);
  } finally { await ctx.stop(); }
});

test("YEAR's pass number: ECON's hook only when it is a whole number in 1..BOOKS_PER_COURSE, else BOOKS_PER_COURSE", () => {
  const ys = openYearStore({ env: {}, file: ':memory:', now: () => 1000 });
  try {
    const cases = [[3, true], [1, true], [20, false], [0, false], [21, false], [2.5, false], ['3', false], [null, false], [undefined, false]];
    for (const [i, [answer, passesAt3]] of cases.entries()) {
      const h = Number(ys.createGuest(`fc-hook-${i}`).id);
      ys.setEconHooks({ booksReadInTx: () => 3, booksToPass: () => answer });
      const done = ys.tx(() => ys.completeCoursesInTx(h, 2000)).map((x) => x.courseId);
      assert.equal(done.includes(GEO), passesAt3, `hook answer ${String(answer)}`);
    }
    // no hook: 20 (today's rule)
    const h = Number(ys.createGuest('fc-hook-none').id);
    ys.setEconHooks({ booksReadInTx: () => BOOKS_PER_COURSE - 1 });
    assert.deepEqual(ys.tx(() => ys.completeCoursesInTx(h, 2000)), []);
    ys.setEconHooks({ booksReadInTx: () => BOOKS_PER_COURSE });
    assert.ok(ys.tx(() => ys.completeCoursesInTx(h, 2000)).length > 0);
  } finally { ys.setEconHooks(null); ys.close(); }
});
