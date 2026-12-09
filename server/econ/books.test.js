// Books that pass courses over real sockets: what a Skill Book can be read for, the course passing
// at BOOKS_PER_COURSE books exactly once with every reward, the rule with ECON off and with the dormant book gate,
// lessons giving bound books, merges adding books up, forget, the first-time guide, the econ_state fields and the two
// added tables. Every test ends with checkInvariants() empty.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOKS_PER_COURSE, courseById } from '../../shared/academics.js';
import { COURSE_REWARD, LESSON_BOOKS, noCourseText } from '../../shared/econ.js';
import { econSchemaStatus } from './store.js';
import { giveBooks } from './testdata/books.mjs';
import { DAY, clean, count, declare, hello, itemsOf, qtyOf, send, startServer, until } from './testdata/kit.mjs';

const grant = (ctx, h, kind, qty = 1) => ctx.econ.store.grant(h, kind, qty, { ledgerKind: 'admin', system: true });
const reads = (ctx, h) => count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'read'", h);
const rewards = (ctx, h) => ctx.year.store.db.prepare("SELECT note, silver_delta AS wb FROM econ_ledger WHERE holder = ? AND kind = 'course_reward' ORDER BY id").all(h)
  .map((r) => `${r.note}:${Number(r.wb)}`);

// ---- read targets ----

test('read targets: an undeclared player reads for an unlocked course, a declared one only for an enrolled course; no_course, not_target, no_item and bad_args', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    grant(ctx, h, 'book.math', 3);
    // Undeclared: math-1 is the only unlocked math course.
    const r = await send(ctx, c, { t: 'econ_read', kind: 'book.math' });
    assert.deepEqual({ ...r, req: undefined }, {
      t: 'econ_result', req: undefined, ok: true, kind: 'book.math', deptId: 'math', courseId: 'math-1', books: 1, booksPerCourse: BOOKS_PER_COURSE, bound: false, completed: [],
    });
    await until(() => c.econ?.progress?.['math-1'] === 1, 8000, 'progress in econ_state');
    assert.ok(c.econ.courses.some((b) => b.courseId === 'math-1' && b.books === 1 && b.target === true));
    // A course that is not a target now (locked by its prerequisite).
    const nt = await send(ctx, c, { t: 'econ_read', kind: 'book.math', courseId: 'math-2' });
    assert.deepEqual([nt.ok, nt.code, nt.courseId, nt.deptId, nt.kind], [false, 'not_target', 'math-2', 'math', 'book.math']);
    // No book of that kind in the bag; malformed frames.
    const ni = await send(ctx, c, { t: 'econ_read', kind: 'book.geology' });
    assert.deepEqual([ni.code, ni.kind], ['no_item', 'book.geology']);
    for (const bad of [{ kind: 'chest.book' }, { kind: 7 }, {}, { itemId: 0 }, { itemId: 'x' }, { kind: 'book.math', courseId: 'no-such-course' }, { kind: 'book.math', courseId: 5 }]) {
      assert.equal((await send(ctx, c, { t: 'econ_read', ...bad })).code, 'bad_args', JSON.stringify(bad));
    }
    // Declared in cse with no math enrolment: a math book has no course (the answer names its department).
    declare(ctx, h, 'cse');
    const nc = await send(ctx, c, { t: 'econ_read', kind: 'book.math' });
    assert.deepEqual([nc.ok, nc.code, nc.deptId, nc.kind], [false, 'no_course', 'math', 'book.math']);
    assert.match(noCourseText('math'), /^Enrol in a .+ course to read this, or sell it at the bookstore counter in the Joe\.$/);
    assert.equal((await send(ctx, c, { t: 'econ_enrol', courseId: 'math-1' })).ok, true);
    const ok = await send(ctx, c, { t: 'econ_read', kind: 'book.math' });
    assert.deepEqual([ok.ok, ok.courseId, ok.books], [true, 'math-1', 2]);
    // By item id too (econ_use on a book is the same read, default target).
    const book = itemsOf(ctx.econ.store.stateOf(h), 'book.math')[0];
    const viaUse = await send(ctx, c, { t: 'econ_use', itemId: book.id });
    assert.deepEqual([viaUse.ok, viaUse.courseId, viaUse.books], [true, 'math-1', 3]);
    assert.equal(reads(ctx, h), 3);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('read targets: several courses of one department; the default pick is the most books, then the lower tier, then the course id; courseId chooses', async () => {
  const ctx = await startServer({ env: { CREDITS_120: '1' } });
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    giveBooks(ctx.year.store.db, h, 'math-1', BOOKS_PER_COURSE, ctx.clock);
    ctx.year.store.tx(() => ctx.year.store.completeCoursesInTx(h, ctx.clock));
    assert.ok(ctx.year.store.stateOf(h).coursesCompleted.includes('math-1'));
    const targets = ctx.econ.store.targetsFor(h, 'math').map((t) => [t.courseId, t.tier, t.books]);
    assert.deepEqual(targets, [['math-5', 2, 0], ['math-2', 3, 0]], 'both unlocked, lower tier first at equal books');
    grant(ctx, h, 'book.math', 3);
    const first = await send(ctx, c, { t: 'econ_read', kind: 'book.math', courseId: 'math-2' });
    assert.deepEqual([first.ok, first.courseId, first.books], [true, 'math-2', 1]);
    const next = await send(ctx, c, { t: 'econ_read', kind: 'book.math' });
    assert.equal(next.courseId, 'math-2', 'the course with the most books is the default');
    const chosen = await send(ctx, c, { t: 'econ_read', kind: 'book.math', courseId: 'math-5' });
    assert.deepEqual([chosen.courseId, chosen.books], ['math-5', 1]);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('read targets: a course at 20 books that YEAR did not complete (the dormant gate keeps the sessions rule) refuses another book: course_full', async () => {
  const ctx = await startServer({ env: { ECON_BOOK_GATE: '1' } });
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    giveBooks(ctx.year.store.db, h, 'math-1', BOOKS_PER_COURSE, ctx.clock);
    grant(ctx, h, 'book.math', 1);
    const r = ctx.econ.store.read(h, { kind: 'book.math' });
    assert.deepEqual([r.ok, r.code, r.courseId, r.deptId], [false, 'course_full', 'math-1', 'math']);
    // With the gate the socket read is the gate's own: econ_read answers no_use (book_gate).
    const g = await send(ctx, c, { t: 'econ_read', kind: 'book.math' });
    assert.deepEqual([g.code, g.reason], ['no_use', 'book_gate']);
    assert.equal(ctx.year.store.stateOf(h).coursesCompleted.length, 0);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('a visitor (not a student) cannot read: econ_read answers visitor and changes nothing', async () => {
  const ctx = await startServer();
  try {
    ctx.hub.auth = { canStudy: () => false };
    const c = await ctx.client();
    const h = await hello(ctx, c);
    grant(ctx, h, 'book.math', 1);
    assert.equal((await send(ctx, c, { t: 'econ_read', kind: 'book.math' })).code, 'visitor');
    assert.equal(ctx.econ.store.booksRead(h, 'math-1'), 0);
    clean(ctx);
  } finally { await ctx.stop(); }
});

// ---- completion at 20 ----

test('the 20th book passes the course in the read\'s transaction: one completion row, +3 credits, one course reward, the year_course notice; the next book counts for the next course', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    const ys = ctx.year.store;
    giveBooks(ys.db, h, 'math-1', BOOKS_PER_COURSE - 1, ctx.clock);
    grant(ctx, h, 'book.math', 2);
    const credits0 = ys.stateOf(h).credits, silver0 = ctx.econ.store.stateOf(h).silver;
    c.clear();
    const r = await send(ctx, c, { t: 'econ_read', kind: 'book.math' });
    assert.equal(r.ok, true, r.code);
    assert.equal(r.books, BOOKS_PER_COURSE);
    assert.deepEqual(r.completed.map((x) => x.courseId), ['math-1']);
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM course_completions WHERE holder = ? AND course_id = ?', h, 'math-1'), 1);
    assert.equal(ys.stateOf(h).credits, credits0 + courseById('math-1').credits);
    assert.equal(courseById('math-1').credits, 3);
    assert.deepEqual(rewards(ctx, h), [`math-1:${COURSE_REWARD.silver}`]);
    assert.equal(ctx.econ.store.stateOf(h).silver, silver0 + COURSE_REWARD.silver);
    assert.equal(qtyOf(ctx.econ.store.stateOf(h), 'box.wear'), COURSE_REWARD.boxes);
    const notice = await until(() => c.find((m) => m.t === 'year_course' && m.state === 'completed'), 8000, 'year_course');
    assert.equal(notice.courseId, 'math-1');
    await until(() => c.find((m) => m.t === 'year_state' && m.reason === 'econ_read'), 8000, 'year_state after the read');
    await until(() => c.econ && !c.econ.courses.some((b) => b.courseId === 'math-1'), 8000, 'the passed course leaves the bars');
    // The quest was never needed; the next book counts for math-2, now unlocked; no second reward.
    assert.equal(ys.stateOf(h).quests?.some?.((q) => q.id === courseById('math-1').questId && q.done) ?? false, false);
    const next = await send(ctx, c, { t: 'econ_read', kind: 'book.math' });
    assert.deepEqual([next.ok, next.courseId, next.books, next.completed.length], [true, 'math-2', 1, 0]);
    assert.deepEqual(rewards(ctx, h), [`math-1:${COURSE_REWARD.silver}`], 'paid once');
    assert.equal(ctx.econ.store.courseReward(h, 'math-1').granted, false);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('with CREDITS_120 the 20th book passes a course only the expanded catalogue has (math-5 after math-1): one completion row, its credits, one course reward', async () => {
  const ctx = await startServer({ env: { CREDITS_120: '1' } });
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    const ys = ctx.year.store;
    const wide = { credits120: true };
    assert.equal(ys.credits120, true, 'YEAR runs the expanded catalogue');
    assert.equal(courseById('math-5', { credits120: false }), null, 'math-5 is not in the base catalogue');
    assert.equal(courseById('math-5', wide).prereq, 'math-1');
    giveBooks(ys.db, h, 'math-1', BOOKS_PER_COURSE - 1, ctx.clock);
    grant(ctx, h, 'book.math', 1);
    const first = await send(ctx, c, { t: 'econ_read', kind: 'book.math', courseId: 'math-1' });
    assert.deepEqual(first.completed.map((x) => x.courseId), ['math-1']);
    giveBooks(ys.db, h, 'math-5', BOOKS_PER_COURSE - 1, ctx.clock);
    grant(ctx, h, 'book.math', 1);
    const credits0 = ys.stateOf(h).credits;
    const r = await send(ctx, c, { t: 'econ_read', kind: 'book.math', courseId: 'math-5' });
    assert.equal(r.ok, true, r.code);
    assert.deepEqual([r.courseId, r.books, r.completed.map((x) => x.courseId)], ['math-5', BOOKS_PER_COURSE, ['math-5']]);
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM course_completions WHERE holder = ? AND course_id = ?', h, 'math-5'), 1);
    assert.equal(ys.stateOf(h).credits, credits0 + courseById('math-5', wide).credits);
    assert.deepEqual(rewards(ctx, h), [`math-1:${COURSE_REWARD.silver}`, `math-5:${COURSE_REWARD.silver}`]);
    assert.ok(!ctx.econ.store.targetsFor(h, 'math').some((t) => t.courseId === 'math-5'), 'a passed course is no read target');
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('a completion that cannot be written rolls the read back: the book is kept, no progress, no reward; the retry passes once', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    const ys = ctx.year.store;
    giveBooks(ys.db, h, 'math-1', BOOKS_PER_COURSE - 1, ctx.clock);
    grant(ctx, h, 'book.math', 1);
    ys.db.exec("CREATE TEMP TRIGGER books_fault BEFORE INSERT ON econ_ledger WHEN NEW.kind = 'course_reward' BEGIN SELECT RAISE(ABORT, 'reward write failed'); END");
    try {
      const r = await send(ctx, c, { t: 'econ_read', kind: 'book.math' });
      assert.equal(r.ok, false);
    } finally { ys.db.exec('DROP TRIGGER temp.books_fault'); }
    assert.equal(ctx.econ.store.booksRead(h, 'math-1'), BOOKS_PER_COURSE - 1);
    assert.equal(qtyOf(ctx.econ.store.stateOf(h), 'book.math'), 1, 'the book is kept');
    assert.equal(ys.stateOf(h).coursesCompleted.length, 0);
    const again = await send(ctx, c, { t: 'econ_read', kind: 'book.math' });
    assert.equal(again.ok, true, again.code);
    assert.deepEqual(rewards(ctx, h), [`math-1:${COURSE_REWARD.silver}`]);
    clean(ctx);
  } finally { await ctx.stop(); }
});

// ---- the rule without ECON, and with the dormant gate ----

test('ECON off: YEAR keeps its own rule (4 sessions and the campus quest), books play no part; the fifth start answers needs_course_quest', async () => {
  const ctx = await startServer({ econ: false });
  try {
    const ys = ctx.year.store;
    const h = Number(ys.account('books-off').id);
    for (let d = 1; d <= 4; d++) assert.equal(ys.recordCourseSession(h, 'math-1', 0, ctx.clock + d * DAY).ok, true);
    assert.equal(ys.stateOf(h).coursesCompleted.includes('math-1'), false, 'no quest yet');
    const start = ys.canStartSession(h, 'math', 0, ctx.clock + 5 * DAY);
    assert.deepEqual([start.ok, start.code, start.questId], [false, 'needs_course_quest', courseById('math-1').questId]);
    const q = ys.grantDeed(h, 'q:' + courseById('math-1').questId, 0, 0, ctx.clock + 5 * DAY, { completeCourses: true });
    assert.deepEqual(q.completedCourses.map((x) => x.courseId), ['math-1']);
  } finally { await ctx.stop(); }
});

test('ECON on: four lessons alone never pass a course; the fifth start answers lessons_done (no quest); the quest completes nothing; the books do', async () => {
  const ctx = await startServer();
  try {
    const ys = ctx.year.store;
    const h = Number(ys.account('books-on').id);
    for (let d = 1; d <= 4; d++) assert.equal(ys.recordCourseSession(h, 'math-1', 0, ctx.clock + d * DAY).ok, true);
    const q = ys.grantDeed(h, 'q:' + courseById('math-1').questId, 0, 0, ctx.clock + 5 * DAY, { completeCourses: true });
    assert.deepEqual(q.completedCourses, []);
    const start = ys.canStartSession(h, 'math', 0, ctx.clock + 5 * DAY);
    assert.deepEqual([start.ok, start.code, start.deptId, start.courseId, start.questId], [false, 'lessons_done', 'math', 'math-1', undefined]);
    const rec = ys.recordCourseSession(h, 'math-1', 0, ctx.clock + 6 * DAY);
    assert.deepEqual([rec.ok, rec.code, rec.deptId, rec.courseId, rec.questId], [false, 'lessons_done', 'math', 'math-1', undefined]);
    // 4 lessons gave 12 bound math-1 books; 8 more (department books, the wildcard) pass it.
    assert.equal(ctx.econ.store.booksRead(h, 'math-1'), 0);
    for (let i = 0; i < 4 * LESSON_BOOKS; i++) assert.equal(ctx.econ.store.read(h, { kind: 'book.math-1' }).ok, true);
    grant(ctx, h, 'book.math', BOOKS_PER_COURSE - 4 * LESSON_BOOKS);
    let last = null;
    for (let i = 0; i < BOOKS_PER_COURSE - 4 * LESSON_BOOKS; i++) last = ctx.econ.store.read(h, { kind: 'book.math' });
    assert.deepEqual(last.completed.map((x) => x.courseId), ['math-1']);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('the dormant book gate keeps the sessions rule and the session chest: no lesson books, no book rule', async () => {
  const ctx = await startServer({ env: { ECON_BOOK_GATE: '1' } });
  try {
    const ys = ctx.year.store;
    const h = Number(ys.account('books-gate').id);
    for (let d = 1; d <= 4; d++) assert.equal(ys.recordCourseSession(h, 'math-1', 0, ctx.clock + d * DAY).ok, true); // undeclared tier 1: free
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'lesson_books'", h), 0);
    const q = ys.grantDeed(h, 'q:' + courseById('math-1').questId, 0, 0, ctx.clock + 5 * DAY, { completeCourses: true });
    assert.deepEqual(q.completedCourses.map((x) => x.courseId), ['math-1'], 'sessions and quest, as before');
    clean(ctx);
  } finally { await ctx.stop(); }
});

// ---- lessons ----

test('a counted lesson gives 3 bound Skill Books of its own course to any holder (no session chest); bound books cannot go to the counter', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    const ys = ctx.year.store, es = ctx.econ.store;
    assert.equal(ys.recordCourseSession(h, 'cse-1', 0, ctx.clock).ok, true);
    let st = es.stateOf(h);
    assert.deepEqual(itemsOf(st, 'book.cse-1').map((i) => [i.qty, i.bound]), [[LESSON_BOOKS, true]], 'undeclared: the books all the same');
    assert.equal(qtyOf(st, 'chest.book'), 0, 'no session chest');
    assert.deepEqual(es.lastLessonBooks(h), { id: es.lastLessonBooks(h).id, kind: 'book.cse-1', courseId: 'cse-1' });
    await until(() => c.econ?.lastLessonBooks?.courseId === 'cse-1', 8000, 'lastLessonBooks in econ_state');
    declare(ctx, h, 'cse');
    assert.equal(ys.recordCourseSession(h, 'cse-1', 0, ctx.clock + DAY).ok, true);
    assert.deepEqual(ys.db.prepare("SELECT note, item_kind, qty_delta FROM econ_ledger WHERE holder = ? AND kind = 'lesson_books' ORDER BY id").all(h)
      .map((r) => `${r.note} ${r.item_kind} ${r.qty_delta}`), ['cse-1#1 book.cse-1 3', 'cse-1#2 book.cse-1 3']);
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'session_chest'", h), 0);
    st = es.stateOf(h);
    assert.equal(qtyOf(st, 'book.cse-1'), 2 * LESSON_BOOKS);
    const sell = es.counterSell(h, 'book.cse-1', 1, '2026-12-07');
    assert.equal(sell.code, 'bound', 'lesson books are bound: the counter takes none');
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('lesson books that cannot be written fail the lesson: no session, no books; the retry counts once', async () => {
  const ctx = await startServer();
  try {
    const ys = ctx.year.store;
    const h = Number(ys.account('books-lesson-fault').id);
    ys.db.exec("CREATE TEMP TRIGGER lesson_fault BEFORE INSERT ON econ_ledger WHEN NEW.kind = 'lesson_books' BEGIN SELECT RAISE(ABORT, 'one write failed'); END");
    try {
      assert.throws(() => ys.recordCourseSession(h, 'math-1', 0, ctx.clock), /one write failed/);
    } finally { ys.db.exec('DROP TRIGGER temp.lesson_fault'); }
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ?', h), 0);
    assert.equal(qtyOf(ctx.econ.store.stateOf(h), 'book.math-1'), 0);
    assert.equal(ys.recordCourseSession(h, 'math-1', 0, ctx.clock).ok, true);
    assert.equal(qtyOf(ctx.econ.store.stateOf(h), 'book.math-1'), LESSON_BOOKS);
    clean(ctx);
  } finally { await ctx.stop(); }
});

// ---- a lesson puts its course on the plan ----

test('a declared player\'s lesson for a course not on the plan enrols it (tasks top up, lastLessonBooks.enrolled); the books then read for it', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    const ys = ctx.year.store, es = ctx.econ.store;
    declare(ctx, h, 'math');
    assert.deepEqual(es.enrolled(h), []);
    assert.equal(es.openTasks(h).length, 0, 'no course on the plan: no tasks');
    assert.equal(ys.recordCourseSession(h, 'math-1', 0, ctx.clock).ok, true);
    assert.deepEqual(es.enrolled(h).map((e) => [e.courseId, e.at]), [['math-1', ctx.clock]]);
    assert.ok(es.openTasks(h).length > 0 && es.openTasks(h).every((t) => t.deptId === 'math'), 'its tasks topped up in the lesson');
    assert.equal(es.lastLessonBooks(h).enrolled, 'math-1');
    assert.equal(ctx.econ.stats.lessonEnrols, 1);
    await until(() => c.econ?.lastLessonBooks?.enrolled === 'math-1', 8000, 'econ_state: the lesson enrolled its course');
    const r = await send(ctx, c, { t: 'econ_read', kind: 'book.math-1' });
    assert.deepEqual([r.ok, r.courseId, r.books, r.bound], [true, 'math-1', 1, true]);
    // The next lesson of it enrols nothing new: no `enrolled` on its books.
    assert.equal(ys.recordCourseSession(h, 'math-1', 0, ctx.clock + DAY).ok, true);
    assert.equal(es.lastLessonBooks(h).enrolled, undefined);
    assert.equal(ctx.econ.stats.lessonEnrols, 1);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('a lesson enrolment that cannot be written fails the lesson: no session, no books, no enrolment; the retry enrols once', async () => {
  const ctx = await startServer();
  try {
    const ys = ctx.year.store, es = ctx.econ.store;
    const h = Number(ys.account('lesson-enrol-fault').id);
    declare(ctx, h, 'math');
    ys.db.exec("CREATE TEMP TRIGGER enrol_fault BEFORE INSERT ON econ_enrol BEGIN SELECT RAISE(ABORT, 'enrol write failed'); END");
    try {
      assert.throws(() => ys.recordCourseSession(h, 'math-1', 0, ctx.clock), /enrol write failed/);
    } finally { ys.db.exec('DROP TRIGGER temp.enrol_fault'); }
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ?', h), 0);
    assert.equal(qtyOf(es.stateOf(h), 'book.math-1'), 0);
    assert.deepEqual(es.enrolled(h), []);
    assert.equal(ys.recordCourseSession(h, 'math-1', 0, ctx.clock).ok, true);
    assert.deepEqual(es.enrolled(h).map((e) => e.courseId), ['math-1']);
    assert.equal(qtyOf(es.stateOf(h), 'book.math-1'), LESSON_BOOKS);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('a full plan (4 courses): the lesson still counts and gives its books, nothing is enrolled, and reading its course book answers not_readable plan_full (a department book: no_course with full)', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    const ys = ctx.year.store, es = ctx.econ.store;
    declare(ctx, h, 'math');
    for (const id of ['cse-1', 'econ-1', 'english-1', 'nres-1']) assert.equal(es.enrol(h, id).ok, true, id);
    assert.equal(ys.recordCourseSession(h, 'math-1', 0, ctx.clock).ok, true);
    assert.deepEqual(es.enrolled(h).map((e) => e.courseId).sort(), ['cse-1', 'econ-1', 'english-1', 'nres-1']);
    assert.deepEqual(itemsOf(es.stateOf(h), 'book.math-1').map((i) => [i.qty, i.bound]), [[LESSON_BOOKS, true]]);
    assert.equal(es.lastLessonBooks(h).enrolled, undefined);
    const r = await send(ctx, c, { t: 'econ_read', kind: 'book.math-1' });
    assert.deepEqual([r.ok, r.code, r.reason, r.courseId, r.deptId, r.kind], [false, 'not_readable', 'plan_full', 'math-1', 'math', 'book.math-1']);
    grant(ctx, h, 'book.math', 1);
    const d = await send(ctx, c, { t: 'econ_read', kind: 'book.math' });
    assert.deepEqual([d.ok, d.code, d.deptId, d.full], [false, 'no_course', 'math', true]);
    // With room again (a course dropped), the book still cannot be read until math-1 is on the plan: not_on_plan.
    // A read never enrols.
    assert.equal(es.unenrol(h, 'nres-1').ok, true);
    const r2 = await send(ctx, c, { t: 'econ_read', kind: 'book.math-1' });
    assert.deepEqual([r2.code, r2.reason], ['not_readable', 'not_on_plan']);
    assert.deepEqual(es.enrolled(h).map((e) => e.courseId).sort(), ['cse-1', 'econ-1', 'english-1']);
    const d2 = await send(ctx, c, { t: 'econ_read', kind: 'book.math' });
    assert.deepEqual([d2.code, d2.full], ['no_course', undefined]);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('the legacy ticket mode never enrols from a lesson (a declared player\'s lesson off the plan is refused as before); an undeclared player\'s lesson enrols nothing', async () => {
  const gate = await startServer({ env: { ECON_BOOK_GATE: '1' } });
  try {
    const ys = gate.year.store, es = gate.econ.store;
    const h = Number(ys.account('lesson-gate').id);
    declare(gate, h, 'math');
    const r = ys.recordCourseSession(h, 'math-1', 0, gate.clock);
    assert.equal(r.ok, false);
    assert.deepEqual(es.enrolled(h), []);
    assert.equal(gate.econ.stats.lessonEnrols, 0);
    clean(gate);
  } finally { await gate.stop(); }
  const ctx = await startServer();
  try {
    const ys = ctx.year.store, es = ctx.econ.store;
    const u = Number(ys.account('lesson-undeclared').id);
    assert.equal(ys.recordCourseSession(u, 'math-1', 0, ctx.clock).ok, true);
    assert.deepEqual(es.enrolled(u), [], 'undeclared: no plan, books read for any unlocked course');
    assert.equal(qtyOf(es.stateOf(u), 'book.math-1'), LESSON_BOOKS);
    assert.equal(es.lastLessonBooks(u).enrolled, undefined);
    assert.equal(es.read(u, { kind: 'book.math-1' }).courseId, 'math-1');
    clean(ctx);
  } finally { await ctx.stop(); }
});

// ---- merge and forget ----

test('merge: the guest\'s books add to the account\'s per course, capped at 20; reaching 20 passes the course on the account, paid once; guest rows go', async () => {
  const ctx = await startServer();
  try {
    const ys = ctx.year.store, es = ctx.econ.store;
    const a = Number(ys.account('books-merge').id), g = Number(ys.createGuest('books-merge-guest').id);
    declare(ctx, a, 'math');
    assert.equal(es.enrol(a, 'math-1').ok, true);
    giveBooks(ys.db, a, 'math-1', 12, ctx.clock);
    giveBooks(ys.db, g, 'math-1', 10, ctx.clock);
    giveBooks(ys.db, a, 'math-3', 5, ctx.clock); // still locked after the merge (math-2 unread): capped, not completed
    giveBooks(ys.db, g, 'math-3', 18, ctx.clock);
    const m = ys.mergeGuestToAccount(g, a, ctx.clock + 1000);
    assert.equal(m.merged, true);
    assert.deepEqual(m.completedCourses.map((x) => x.courseId), ['math-1']);
    assert.deepEqual(es.progressOf(a), { 'math-1': BOOKS_PER_COURSE, 'math-3': BOOKS_PER_COURSE });
    assert.deepEqual(es.progressOf(g), {});
    assert.deepEqual(rewards(ctx, a), [`math-1:${COURSE_REWARD.silver}`], 'a new completion on summed books: paid once');
    assert.deepEqual(es.enrolled(a).map((e) => e.courseId), [], 'the passed course frees its enrolment');
    assert.equal(ys.stateOf(a).coursesCompleted.includes('math-3'), false, 'capped at 20, locked: not passed');
    grant(ctx, a, 'book.math', 1);
    assert.equal(es.read(a, { kind: 'book.math', courseId: 'math-3' }).code, 'no_course', 'declared, nothing enrolled: no book has a course');
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('merge: a course the guest passed arrives passed (its reward travels with the carry, a 0/0 marker), and the guest\'s next course is kept', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const g = await hello(ctx, c);
    const ys = ctx.year.store, es = ctx.econ.store;
    const a = Number(ys.account('books-carry').id);
    declare(ctx, g, 'math'); declare(ctx, a, 'math');
    assert.equal(es.enrol(a, 'math-1').ok, true);
    giveBooks(ys.db, g, 'math-1', BOOKS_PER_COURSE - 1, ctx.clock);
    assert.equal(es.enrol(g, 'math-1').ok, true);
    grant(ctx, g, 'book.math', 1);
    assert.deepEqual((await send(ctx, c, { t: 'econ_read', kind: 'book.math' })).completed.map((x) => x.courseId), ['math-1']);
    assert.equal(es.enrol(g, 'math-2').ok, true);
    const credits0 = ys.stateOf(a).credits;
    const m = ys.mergeGuestToAccount(g, a, ctx.clock + 1000);
    assert.equal(m.merged, true);
    assert.ok(ys.stateOf(a).coursesCompleted.includes('math-1'));
    assert.equal(ys.stateOf(a).credits, credits0 + 3);
    assert.deepEqual(rewards(ctx, a), ['math-1:0'], 'the guest\'s reward, carried: a marker on the account');
    assert.deepEqual(es.enrolled(a).map((e) => e.courseId), ['math-2'], 'the account\'s math-1 row went, the guest\'s math-2 arrived');
    assert.equal(es.booksRead(a, 'math-1'), BOOKS_PER_COURSE);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('forget deletes books read and the guide with the holder; the start-up orphan sweep deletes rows of holders YEAR no longer has', async () => {
  const ctx = await startServer();
  try {
    const ys = ctx.year.store, es = ctx.econ.store;
    const a = Number(ys.account('books-forget').id), g = Number(ys.createGuest('books-forget-guest').id);
    giveBooks(ys.db, a, 'cse-1', 4, ctx.clock);
    giveBooks(ys.db, g, 'math-1', 2, ctx.clock);
    assert.equal(es.guideDone(a).ok, true);
    assert.equal(ys.mergeGuestToAccount(g, a, ctx.clock).merged, true);
    assert.equal(ys.forgetAccount('books-forget'), true);
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_progress WHERE holder IN (?, ?)', a, g), 0);
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_guide WHERE holder IN (?, ?)', a, g), 0);
    // Rows of a holder YEAR deleted while ECON was off go at the next attach.
    ctx.econ.close();
    ys.db.prepare('INSERT INTO econ_progress (holder, course_id, books) VALUES (?, ?, ?)').run(987654, 'math-1', 3);
    ys.db.prepare('INSERT INTO econ_guide (holder, at) VALUES (?, ?)').run(987654, ctx.clock);
    assert.ok(ctx.attach());
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_progress WHERE holder = ?', 987654), 0);
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_guide WHERE holder = ?', 987654), 0);
  } finally { await ctx.stop(); }
});

// ---- the first-time guide ----

test('the guide: done at the second book read or on econ_guide_done (idempotent); a merge keeps it done if either holder was', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    assert.deepEqual(c.econ.guide, { done: false });
    grant(ctx, h, 'book.math', 2);
    await send(ctx, c, { t: 'econ_read', kind: 'book.math' });
    assert.equal(ctx.econ.store.stateOf(h).guideDone, false, 'one book read');
    await send(ctx, c, { t: 'econ_read', kind: 'book.math' });
    await until(() => c.econ?.guide?.done === true, 8000, 'guide done after the second read');
    const d = await ctx.client();
    const h2 = await hello(ctx, d);
    const r = await send(ctx, d, { t: 'econ_guide_done' });
    assert.deepEqual([r.ok, r.done], [true, true]);
    assert.equal((await send(ctx, d, { t: 'econ_guide_done' })).already, true);
    await until(() => d.econ?.guide?.done === true, 8000, 'guide done');
    // A merge: the account had not finished it, the guest had.
    const ys = ctx.year.store;
    const a = Number(ys.account('books-guide').id);
    assert.equal(ys.mergeGuestToAccount(h2, a, ctx.clock).merged, true);
    assert.equal(ctx.econ.store.stateOf(a).guideDone, true);
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_guide WHERE holder = ?', h2), 0);
    clean(ctx);
  } finally { await ctx.stop(); }
});

// ---- econ_state ----

test('econ_state carries booksPerCourse, progress, the course bars and the guide', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    declare(ctx, h, 'cse');
    assert.equal((await send(ctx, c, { t: 'econ_enrol', courseId: 'cse-1' })).ok, true);
    grant(ctx, h, 'book.cse', 1);
    await send(ctx, c, { t: 'econ_read', kind: 'book.cse' });
    const st = await until(() => c.econ?.progress?.['cse-1'] === 1 && c.econ, 8000, 'state');
    assert.equal(st.booksPerCourse, BOOKS_PER_COURSE);
    assert.deepEqual(st.progress, { 'cse-1': 1 });
    assert.deepEqual(st.courses, [{ courseId: 'cse-1', books: 1, target: true }]);
    assert.deepEqual(st.guide, { done: false });
    clean(ctx);
  } finally { await ctx.stop(); }
});

// ---- the added tables (one schema each) ----

test('a released database without the two added tables gets them in one step; a different definition of one is refused', async () => {
  const ctx = await startServer();
  try {
    const ys = ctx.year.store;
    ctx.econ.close(); ctx.econ = null;
    ys.db.exec('DROP TABLE econ_progress; DROP TABLE econ_guide');
    assert.deepEqual(econSchemaStatus(ys.db), { state: 'released', missing: ['table:econ_guide', 'table:econ_progress'] });
    assert.ok(ctx.attach(), 'attached');
    assert.equal(econSchemaStatus(ys.db).state, 'released');
    assert.equal(econSchemaStatus(ys.db).missing, undefined);
    ctx.econ.close(); ctx.econ = null;
    ys.db.exec('DROP TABLE econ_progress; CREATE TABLE econ_progress (holder INTEGER NOT NULL, course_id TEXT NOT NULL, books INTEGER NOT NULL, PRIMARY KEY (holder, course_id))');
    assert.notEqual(econSchemaStatus(ys.db).state, 'released');
    assert.equal(ctx.attach(), null, 'refused');
    assert.equal(ctx.hub.econHeld ?? null, null, 'a refusal is not a hold');
  } finally { await ctx.stop(); }
});
