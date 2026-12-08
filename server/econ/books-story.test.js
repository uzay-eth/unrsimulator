// Books that pass courses with the story on (STORY_ENABLED=1) and the rest of the live switches (ECON_ENABLED,
// CLASS_GAMES, NO_DAILY_CAP, CREDITS_120, ONBOARD_ENABLED; no ECON_MARKET): a course passes on its 20th book read
// whatever the story and the campus quests are doing. An unfinished story errand, a hand-in the server refused or keeps
// pending, and the course's own campus quest done or not, never block or bring forward a pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOKS_PER_COURSE, NO_DAILY_CAP_COOLDOWN_MS, QUEST_REWARDS, courseById } from '../../shared/academics.js';
import { clean, count, hello, moveAndWalk, send, startServer, until, yearCampus } from './testdata/kit.mjs';

const LIVE = { STORY_ENABLED: '1', ECON_ENABLED: '1', CLASS_GAMES: '1', NO_DAILY_CAP: '1', CREDITS_120: '1', ONBOARD_ENABLED: '1' };
const WIDE = { credits120: true };
const grant = (ctx, h, kind, qty) => ctx.econ.store.grant(h, kind, qty, { ledgerKind: 'admin', system: true });
const rewards = (ctx, h) => count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'course_reward'", h);
const passed = (ctx, h, courseId) => count(ctx, 'SELECT COUNT(*) AS n FROM course_completions WHERE holder = ? AND course_id = ?', h, courseId);
const deed = (ctx, h, key) => ctx.year.store.hasDeed(h, key);

/** Reads `n` math books for math-1 over the socket. -> the last read's result */
async function readMath(ctx, c, n) {
  let r = null;
  for (let i = 0; i < n; i++) {
    r = await send(ctx, c, { t: 'econ_read', kind: 'book.math', courseId: 'math-1' });
    assert.equal(r.ok, true, r.code);
  }
  return r;
}

/** A YEAR frame and the first answer that `pred` accepts. */
async function yearAsk(c, msg, pred, what) {
  c.clear();
  c.send(msg);
  return until(() => c.find(pred), 4000, what);
}

test('with the story on, a fresh student passes math-1 on the 20th book read with no story or campus quest done', async () => {
  const ctx = await startServer({ env: LIVE });
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    const ys = ctx.year.store;
    // the story is on in this server: an arrival is answered for its own step, not as an unknown quest
    const arrive = await yearAsk(c, { t: 'year_arrive', id: 'library' }, (m) => m.t === 'year_err' && m.step === 'arrive', 'arrive answer');
    assert.notEqual(arrive.code, 'unknown_quest');
    grant(ctx, h, 'book.math', BOOKS_PER_COURSE);
    const credits0 = ys.stateOf(h).credits;
    const r19 = await readMath(ctx, c, BOOKS_PER_COURSE - 1);
    assert.deepEqual([r19.books, r19.completed.length, passed(ctx, h, 'math-1')], [BOOKS_PER_COURSE - 1, 0, 0]);
    const r20 = await readMath(ctx, c, 1);
    assert.deepEqual([r20.books, r20.completed.map((x) => x.courseId)], [BOOKS_PER_COURSE, ['math-1']]);
    assert.equal(passed(ctx, h, 'math-1'), 1);
    assert.equal(ys.stateOf(h).credits, credits0 + courseById('math-1', WIDE).credits);
    assert.equal(rewards(ctx, h), 1);
    assert.deepEqual(ys.stateOf(h).questsDone, [], 'no quest of any kind was done');
    assert.equal(deed(ctx, h, 'q:' + courseById('math-1', WIDE).questId), false, 'the campus quest is not needed');
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('with the story on, an unfinished errand, refused hand-ins and a kept claim leave reads and the pass untouched', async () => {
  const ctx = await startServer({ env: LIVE });
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    const ys = ctx.year.store;
    // An errand under way: the arrival at the library is on record, the hand-in to its giver not made.
    const lib = yearCampus.placeByName.get(QUEST_REWARDS.library.place.toLowerCase());
    await moveAndWalk(ctx, c, lib.x, lib.z);
    const ok = await yearAsk(c, { t: 'year_arrive', id: 'library' }, (m) => m.t === 'year_arrive_ok' || (m.t === 'year_err' && m.step === 'arrive'), 'arrival');
    assert.deepEqual([ok.t, ok.id, ok.done], ['year_arrive_ok', 'library', false]);
    assert.equal(deed(ctx, h, 'a:library'), true);
    // A story hand-in far from its giver: refused.
    const far = await yearAsk(c, { t: 'year_quest', id: 'story-fireside', handIn: true }, (m) => m.t === 'year_err' && m.id === 'story-fireside', 'story refusal');
    assert.equal(far.code, 'not_near_giver');
    // A collect hand-in with no finds in the bag: refused before anything is taken.
    const cones = await yearAsk(c, { t: 'year_quest', id: 'collect-cones', handIn: true }, (m) => m.t === 'year_err' && m.id === 'collect-cones', 'collect refusal');
    assert.deepEqual([cones.code, cones.have], ['collect_incomplete', 0]);
    // math-1's own campus quest claimed from far away: kept as a pending walk claim, not paid.
    const qid = courseById('math-1', WIDE).questId;
    const kept = await yearAsk(c, { t: 'year_quest', id: qid }, (m) => m.t === 'year_err' && m.id === qid, 'kept claim');
    assert.deepEqual([kept.code, kept.pending], ['must_walk_to_quest', true]);
    assert.equal(deed(ctx, h, 'w:' + qid), true);
    // Reads go on; the 20th passes the course, once.
    grant(ctx, h, 'book.math', BOOKS_PER_COURSE);
    const credits0 = ys.stateOf(h).credits;
    await readMath(ctx, c, BOOKS_PER_COURSE - 1);
    assert.equal(passed(ctx, h, 'math-1'), 0);
    const r20 = await readMath(ctx, c, 1);
    assert.deepEqual(r20.completed.map((x) => x.courseId), ['math-1']);
    assert.equal(ys.stateOf(h).credits, credits0 + courseById('math-1', WIDE).credits);
    assert.equal(rewards(ctx, h), 1);
    const done = ys.stateOf(h).questsDone;
    for (const id of ['library', 'story-fireside', 'collect-cones', qid]) assert.ok(!done.includes(id), `${id} is still not done`);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('with the story on, the course\'s campus quest done or not changes nothing: 19 books never pass, 20 always do, lessons and the quest alone never do', async () => {
  const ctx = await startServer({ env: LIVE });
  try {
    const ys = ctx.year.store;
    const qid = courseById('math-1', WIDE).questId;
    const players = [];
    for (const questDone of [true, false]) {
      const c = await ctx.client();
      const h = await hello(ctx, c);
      if (questDone) assert.equal(ys.grantDeed(h, 'q:' + qid, QUEST_REWARDS[qid].xp, 0, ctx.clock).granted, true);
      players.push({ c, h, questDone });
    }
    // Every lesson of math-1 and the quest: the session rule would pass it; with books it waits for the books.
    const [withQuest] = players;
    for (let i = 0; i < courseById('math-1', WIDE).sessionsRequired; i++) {
      ctx.advance(NO_DAILY_CAP_COOLDOWN_MS + 1000);
      assert.equal(ys.recordCourseSession(withQuest.h, 'math-1', NO_DAILY_CAP_COOLDOWN_MS, ctx.clock).ok, true);
    }
    assert.equal(passed(ctx, withQuest.h, 'math-1'), 0, 'lessons and the campus quest do not pass a course');
    for (const p of players) {
      grant(ctx, p.h, 'book.math', BOOKS_PER_COURSE);
      const credits0 = ys.stateOf(p.h).credits;
      await readMath(ctx, p.c, BOOKS_PER_COURSE - 1);
      assert.equal(passed(ctx, p.h, 'math-1'), 0, `quest ${p.questDone ? 'done' : 'not done'}: 19 books do not pass`);
      const r20 = await readMath(ctx, p.c, 1);
      assert.deepEqual(r20.completed.map((x) => x.courseId), ['math-1'], `quest ${p.questDone ? 'done' : 'not done'}: the 20th passes`);
      assert.equal(ys.stateOf(p.h).credits, credits0 + courseById('math-1', WIDE).credits);
      assert.equal(rewards(ctx, p.h), 1);
    }
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('with the story on, a story hand-in held while a major is due keeps reads going; declaring pays it and the 20th book still passes', async () => {
  const ctx = await startServer({ env: LIVE });
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    const ys = ctx.year.store;
    assert.equal(ys.grantDeed(h, 'q:test-level', 5000, 0, ctx.clock).granted, true);
    assert.equal(ys.stateOf(h).needsDeclaration, true);
    // The barista's errand handed in at the giver while no major is declared: held, not paid.
    const giver = yearCampus.resolveNpc(QUEST_REWARDS['story-fireside'].npc);
    await moveAndWalk(ctx, c, giver.x, giver.z);
    const held = await yearAsk(c, { t: 'year_quest', id: 'story-fireside', handIn: true }, (m) => m.t === 'year_err' && m.id === 'story-fireside', 'held hand-in');
    assert.deepEqual([held.code, held.held], ['must_declare_major', true]);
    assert.equal(deed(ctx, h, 'p:story-fireside'), true);
    assert.equal(deed(ctx, h, 'q:story-fireside'), false);
    // Reads go on while the hand-in waits.
    grant(ctx, h, 'book.math', BOOKS_PER_COURSE);
    const credits0 = ys.stateOf(h).credits;
    const half = await readMath(ctx, c, BOOKS_PER_COURSE / 2);
    assert.deepEqual([half.books, half.completed.length], [BOOKS_PER_COURSE / 2, 0]);
    // Declaring pays the held errand (XP only) and completes nothing.
    const declared = await yearAsk(c, { t: 'year_declare', deptId: 'math' }, (m) => m.t === 'year_declared' || m.t === 'year_err', 'declared');
    assert.equal(declared.t, 'year_declared', declared.code);
    await until(() => ys.hasDeed(h, 'q:story-fireside'), 4000, 'held errand paid');
    assert.equal(ys.stateOf(h).credits, credits0, 'the errand brings no credit');
    assert.equal(passed(ctx, h, 'math-1'), 0);
    // A declared player reads for the courses on the plan: math-1 goes on it, its books so far kept.
    assert.equal((await send(ctx, c, { t: 'econ_enrol', courseId: 'math-1' })).ok, true);
    await readMath(ctx, c, BOOKS_PER_COURSE / 2 - 1);
    assert.equal(passed(ctx, h, 'math-1'), 0);
    const r20 = await readMath(ctx, c, 1);
    assert.deepEqual(r20.completed.map((x) => x.courseId), ['math-1']);
    assert.equal(ys.stateOf(h).credits, credits0 + courseById('math-1', WIDE).credits);
    assert.equal(rewards(ctx, h), 1);
    clean(ctx);
  } finally { await ctx.stop(); }
});
