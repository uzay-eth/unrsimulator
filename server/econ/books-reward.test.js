// What a read's answer says about a course it passed: `reward: { silver, boxes }` only when that read paid the course
// reward, so the player is never told of Wolf Bucks or a Clothing Box that did not come. Over real sockets; every test
// ends with checkInvariants() empty.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOKS_PER_COURSE, courseById } from '../../shared/academics.js';
import { COURSE_REWARD, MAX_SILVER } from '../../shared/econ.js';
import { giveBooks } from './testdata/books.mjs';
import { DAY, clean, declare, hello, itemsOf, qtyOf, send, startServer } from './testdata/kit.mjs';

const REWARD = { silver: COURSE_REWARD.silver, boxes: COURSE_REWARD.boxes };
const grant = (ctx, h, kind, qty = 1) => ctx.econ.store.grant(h, kind, qty, { ledgerKind: 'admin', system: true });
/** One book short of passing `courseId`, with `n` books of its department in the Bag. */
function nearly(ctx, h, courseId, n = 1) {
  giveBooks(ctx.year.store.db, h, courseId, BOOKS_PER_COURSE - 1, ctx.clock);
  grant(ctx, h, `book.${courseById(courseId).deptId}`, n);
}

test('the read that passes a course says the Wolf Bucks and the Clothing Box it paid, beside the credits and XP; a resent read answers the same', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    nearly(ctx, h, 'math-1', 2);
    const before = ctx.econ.store.stateOf(h);
    const first = await send(ctx, c, { t: 'econ_read', kind: 'book.math', req: 'reward-read-1' });
    assert.equal(first.ok, true, first.code);
    assert.deepEqual(first.completed.map((x) => [x.courseId, x.credits, x.xp, x.reward]), [['math-1', courseById('math-1').credits, courseById('math-1').completionXp, REWARD]]);
    const after = ctx.econ.store.stateOf(h);
    assert.equal(after.silver - before.silver, first.completed[0].reward.silver, 'the Wolf Bucks named are the ones credited');
    assert.equal(qtyOf(after, 'box.wear') - qtyOf(before, 'box.wear'), first.completed[0].reward.boxes);
    c.clear();
    const again = await send(ctx, c, { t: 'econ_read', kind: 'book.math', req: 'reward-read-1' });
    assert.deepEqual(again, first, 'the same answer, field and all');
    assert.equal(ctx.econ.store.stateOf(h).silver, after.silver, 'nothing paid twice');
    // the next book passes no course: no completed entry, so nothing to name
    const next = await send(ctx, c, { t: 'econ_read', kind: 'book.math' });
    assert.deepEqual([next.ok, next.completed], [true, []]);
    assert.equal(JSON.stringify(next).includes('"reward"'), false);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('Use on a Skill Book that passes a course says the same reward; Wolf Bucks at the cap are told as what was credited', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    nearly(ctx, h, 'math-1');
    // 40 Wolf Bucks of room left
    const room = MAX_SILVER - ctx.econ.store.stateOf(h).silver;
    assert.equal(ctx.econ.store.grant(h, 'box.wear', 1, { ledgerKind: 'admin', silver: room - 40, system: true }).ok, true);
    const book = itemsOf(ctx.econ.store.stateOf(h), 'book.math')[0];
    const r = await send(ctx, c, { t: 'econ_use', itemId: book.id });
    assert.equal(r.ok, true, r.code);
    assert.deepEqual(r.completed.map((x) => [x.courseId, x.reward]), [['math-1', { silver: 40, boxes: COURSE_REWARD.boxes }]]);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('a course rewarded before carries no reward: a second payment, or one a guest brought in a merge', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    // paid already for this course (the reward is once per holder and course)
    assert.equal(ctx.econ.store.courseReward(h, 'math-1').granted, true);
    nearly(ctx, h, 'math-1');
    const r = await send(ctx, c, { t: 'econ_read', kind: 'book.math' });
    assert.deepEqual(r.completed.map((x) => [x.courseId, x.credits, 'reward' in x]), [['math-1', 3, false]]);

    // a guest's reward, carried into an account by the merge; the account's own read passes the course later
    const ys = ctx.year.store, es = ctx.econ.store;
    const a = Number(ys.account('reward-carry').id), g = Number(ys.createGuest('reward-carry-guest').id);
    assert.equal(es.courseReward(g, 'cse-1').granted, true);
    assert.equal(ys.mergeGuestToAccount(g, a, ctx.clock + 1000).merged, true);
    nearly(ctx, a, 'cse-1');
    const merged = es.read(a, { kind: 'book.cse' });
    assert.equal(merged.ok, true, merged.code);
    assert.deepEqual(merged.completed.map((x) => [x.courseId, 'reward' in x]), [['cse-1', false]]);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('a course finished before ECON launched is not paid again: the read of the next course names only its own reward', async () => {
  const ctx = await startServer({ econ: false });
  try {
    const ys = ctx.year.store;
    const c = await ctx.client();
    const h = await hello(ctx, c);
    for (let d = 1; d <= 4; d++) assert.equal(ys.recordCourseSession(h, 'math-1', 0, ctx.clock + d * DAY).ok, true);
    ys.grantDeed(h, 'q:' + courseById('math-1').questId, 0, 0, ctx.clock + 5 * DAY, { completeCourses: true });
    assert.ok(ys.stateOf(h).coursesCompleted.includes('math-1'));
    assert.ok(ctx.attach());
    c.send({ t: 'econ_hello' });
    nearly(ctx, h, 'math-2');
    const done = await send(ctx, c, { t: 'econ_read', kind: 'book.math', courseId: 'math-1' });
    assert.deepEqual([done.ok, done.code], [false, 'not_target']);
    const r = await send(ctx, c, { t: 'econ_read', kind: 'book.math', courseId: 'math-2' });
    assert.deepEqual(r.completed.map((x) => [x.courseId, x.reward]), [['math-2', REWARD]]);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('an undeclared player at the XP cap is told the XP really paid, and the course reward still comes', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    ctx.year.store.grantDeed(h, 'q:test-cap', 100000, 0, ctx.clock);
    ctx.year.store.db.prepare('UPDATE holders SET total_xp = 100000 WHERE id = ?').run(h);
    nearly(ctx, h, 'math-1');
    const r = await send(ctx, c, { t: 'econ_read', kind: 'book.math' });
    assert.deepEqual(r.completed.map((x) => [x.courseId, x.xp, x.reward]), [['math-1', 0, REWARD]]);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('without the books rule nothing changes: the dormant book gate answers with no completed list and no reward', async () => {
  const ctx = await startServer({ env: { ECON_BOOK_GATE: '1' } });
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    declare(ctx, h, 'math');
    assert.equal(ctx.econ.store.enrol(h, 'math-1').ok, true);
    grant(ctx, h, 'book.math', 1);
    const book = itemsOf(ctx.econ.store.stateOf(h), 'book.math')[0];
    const r = await send(ctx, c, { t: 'econ_use', itemId: book.id });
    assert.equal(r.ok, true, r.code);
    assert.equal('completed' in r, false);
    assert.equal(JSON.stringify(r).includes('"reward"'), false);
    const read = await send(ctx, c, { t: 'econ_read', kind: 'book.math' });
    assert.deepEqual([read.code, read.reason], ['no_use', 'book_gate']);
    clean(ctx);
  } finally { await ctx.stop(); }
});
