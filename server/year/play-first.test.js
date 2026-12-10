// PLAY_FIRST (docs/designs/play-first.md) in YEAR, end to end over a real presence server with YEAR and ECON (the
// books kit) and a gate (hub.auth: a signed-in connection studies, everyone else is a visitor):
// - off (STUDENT_GATE=1 alone): a visitor's NevadaFIT claim is refused `visitor`, year_state has no playFirst key
// - on: a visitor may claim the first chapter's quests (shared/playfirst.js) with every check a student's claim has, and
//   is paid exactly the student's reward (+80 XP, +1 credit, +30 WB on the guest holder); nothing else pays a visitor
//   (no other quest, class, Declare, talk, arrival, walking or minute XP, discovery, or ECON action)
// - a kept walk claim (must_walk_to_quest pending) is paid to a visitor after the walk, for a first-chapter quest only
// - a signed-in student is unaffected
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { QUEST_REWARDS } from '../../shared/academics.js';
import { FLAG_GROUNDED } from '../../shared/protocol.js';
import { NEVADAFIT_QUEST_ID } from '../../shared/econ.js';
import { PLAY_FIRST_QUEST_IDS } from '../../shared/playfirst.js';
import { clean, hello, moveAndWalk, send, sleep, startServer, until, yearCampus } from '../econ/testdata/kit.mjs';

const Q = QUEST_REWARDS[NEVADAFIT_QUEST_ID];
const GATE = { STUDENT_GATE: '1' };
const ON = { STUDENT_GATE: '1', PLAY_FIRST: '1' };
const placeOf = (q) => yearCampus.placeByName.get(q.place.toLowerCase());
const wallet = (ctx, h) => Number(ctx.year.store.db.prepare('SELECT silver FROM econ_wallet WHERE holder = ?').get(h)?.silver ?? 0);
const sha256 = (s) => createHash('sha256').update(String(s)).digest('hex');

/** The kit's server with a gate: a connection with an account pid is a student, every other one a visitor. */
async function gated(env) {
  const ctx = await startServer({ env });
  ctx.hub.auth = { gate: true, canStudy: (c) => !!c?.account?.pid, isStudent: (c) => !!c?.account?.pid, onChange: () => () => {} };
  return ctx;
}

/** Send a frame (the clock moves 2 s so the act bucket refills) and wait for the year_err it draws. */
async function refusedAs(ctx, c, frame, code = 'visitor') {
  ctx.advance(2000);
  const from = c.inbox.length;
  c.send(frame);
  return until(() => c.inbox.slice(from).find((m) => m.t === 'year_err' && m.code === code), 8000, `${frame.t} ${code}`);
}

/** Step on the spot at (x, z) a few times, ticking, until pred() (or give up quietly). */
async function standAt(ctx, c, x, z, pred, steps = 6) {
  for (let i = 0; i < steps && !pred(); i++) {
    ctx.advance(400);
    c.send({ t: 's', p: [x, 0, z, 0, 0, FLAG_GROUNDED], seq: ++c.seq });
    await sleep(30);
    ctx.hub.tickOnce();
  }
}

test('the first chapter is NevadaFIT', () => {
  assert.deepEqual([...PLAY_FIRST_QUEST_IDS], [NEVADAFIT_QUEST_ID]);
  assert.equal(Q.kind, 'place');
});

test('PLAY_FIRST off (gate on): a visitor\'s NevadaFIT claim is refused visitor; year_state has no playFirst key', async () => {
  const ctx = await gated(GATE);
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    assert.equal(c.yearState.canStudy, false);
    assert.equal('playFirst' in c.yearState, false);
    const p = placeOf(Q);
    await moveAndWalk(ctx, c, p.x, p.z);
    await refusedAs(ctx, c, { t: 'year_quest', id: NEVADAFIT_QUEST_ID });
    await sleep(40);
    assert.equal(c.find((m) => m.t === 'year_reward'), undefined);
    assert.equal(ctx.year.store.hasDeed(h, 'q:' + NEVADAFIT_QUEST_ID), false);
    assert.equal(ctx.year.store.hasDeed(h, 'w:' + NEVADAFIT_QUEST_ID), false, 'not even kept as a walk claim');
    assert.equal(ctx.year.store.stateOf(h).totalXp, 0);
    assert.equal(wallet(ctx, h), 0);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('PLAY_FIRST on: a visitor walks to John Mackay and claims NevadaFIT: +80 XP, +1 credit, +30 WB on the guest, once; nothing else pays', async () => {
  const ctx = await gated(ON);
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    assert.equal(ctx.year.store.stateOf(h).kind, 'guest');
    assert.equal(c.yearState.canStudy, false);
    assert.equal(c.yearState.playFirst, true);
    assert.equal(c.yearState.needsDeclaration, false);
    assert.equal(c.econ.student, false);

    // walking onto campus (into a building's discovery range) and idling a minute earn nothing
    const p = placeOf(Q);
    await moveAndWalk(ctx, c, p.x, p.z);
    ctx.advance(61_000);
    ctx.hub.tickOnce();
    await sleep(30);
    let s = ctx.year.store.stateOf(h);
    assert.deepEqual([s.totalXp, s.metres, s.minutes, s.credits], [0, 0, 0, 0]);
    assert.equal(s.discovered.buildings + s.discovered.landmarks + s.discovered.npcs, 0);

    // the claim: the student's reward exactly
    ctx.advance(2000);
    c.send({ t: 'year_quest', id: NEVADAFIT_QUEST_ID });
    const rew = await until(() => c.find((m) => m.t === 'year_reward' && m.id === NEVADAFIT_QUEST_ID), 8000, 'year_reward');
    assert.deepEqual({ ...rew }, { t: 'year_reward', kind: 'quest', id: NEVADAFIT_QUEST_ID, title: Q.title, xp: 80, credits: 1, silver: 30 });
    await until(() => c.econ?.silver === 30, 8000, 'econ_state shows the 30 WB');
    await until(() => c.yearState?.totalXp === 80, 8000, 'year_state after the reward');
    assert.equal(c.yearState.credits, 1);
    assert.equal(c.yearState.canStudy, false);
    assert.equal(c.yearState.playFirst, true);
    assert.equal(c.yearState.needsDeclaration, false);
    assert.ok(c.yearState.questsDone.includes(NEVADAFIT_QUEST_ID));
    assert.equal(ctx.year.store.hasDeed(h, 'q:' + NEVADAFIT_QUEST_ID), true);
    assert.equal(wallet(ctx, h), 30);
    const rows = ctx.year.store.db.prepare("SELECT kind, silver_delta, note FROM econ_ledger WHERE holder = ? AND kind = 'quest_reward'").all(h);
    assert.deepEqual(rows.map((r) => [r.kind, Number(r.silver_delta), r.note]), [['quest_reward', 30, NEVADAFIT_QUEST_ID]]);

    // a second claim pays nothing
    ctx.advance(2000);
    c.send({ t: 'year_quest', id: NEVADAFIT_QUEST_ID });
    await sleep(80);
    assert.equal(c.all((m) => m.t === 'year_reward').length, 1);

    // everything else stays refused for the visitor
    for (const id of ['first-building', 'keck', 'collect-pebbles', 'story-fireside', 'no-such-quest']) {
      await refusedAs(ctx, c, { t: 'year_quest', id });
    }
    await refusedAs(ctx, c, { t: 'year_arrive', id: NEVADAFIT_QUEST_ID });
    await refusedAs(ctx, c, { t: 'year_class_start', deptId: 'cse' });
    await refusedAs(ctx, c, { t: 'year_declare', deptId: 'cse' });
    await refusedAs(ctx, c, { t: 'year_talk', npcId: 'lake-groundskeeper' });
    assert.equal((await send(ctx, c, { t: 'econ_enrol', courseId: 'geology-1' })).code, 'visitor');
    assert.equal((await send(ctx, c, { t: 'econ_task', taskId: 1 })).code, 'visitor');

    // and walking on after the reward still earns nothing
    const m = placeOf(QUEST_REWARDS['first-building']);
    await moveAndWalk(ctx, c, m.x, m.z);
    ctx.advance(61_000);
    ctx.hub.tickOnce();
    await sleep(30);
    s = ctx.year.store.stateOf(h);
    assert.deepEqual([s.totalXp, s.metres, s.minutes, s.credits], [80, 0, 0, 1]);
    assert.equal(s.discovered.buildings + s.discovered.landmarks + s.discovered.npcs, 0);
    assert.equal(wallet(ctx, h), 30);
    assert.equal(c.all((m2) => m2.t === 'year_reward').length, 1);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('PLAY_FIRST on: a visitor\'s kept walk claim is paid after the walk, for a first-chapter quest only', async () => {
  const ctx = await gated(ON);
  try {
    // a guest that also holds a kept walk claim for a quest outside the first chapter (from before the gate)
    const token = 'PlayFirstWalkToken000001';
    const g = Number(ctx.year.store.createGuest(sha256(token)).id);
    ctx.year.store.grantDeed(g, 'w:first-building', 0, 0, ctx.clock);
    const c = await ctx.client();
    assert.equal(await hello(ctx, c, token), g);

    // the outside claim: the visitor walks there; it is never paid
    const m = placeOf(QUEST_REWARDS['first-building']);
    await moveAndWalk(ctx, c, m.x, m.z);
    await standAt(ctx, c, m.x, m.z, () => false, 4);
    assert.equal(ctx.year.store.hasDeed(g, 'q:first-building'), false);

    // NevadaFIT claimed on landing (no walk yet): kept, then paid once the server sees the walk at the place
    const p = placeOf(Q);
    ctx.advance(2500);
    c.send({ t: 'tp', to: [p.x - 10, p.z] });
    await sleep(25);
    c.send({ t: 'year_quest', id: NEVADAFIT_QUEST_ID });
    await until(() => c.find((x) => x.t === 'year_err' && x.code === 'must_walk_to_quest' && x.id === NEVADAFIT_QUEST_ID && x.pending), 8000, 'kept');
    assert.equal(ctx.year.store.hasDeed(g, 'w:' + NEVADAFIT_QUEST_ID), true);
    assert.equal(ctx.year.store.hasDeed(g, 'q:' + NEVADAFIT_QUEST_ID), false);
    await moveAndWalk(ctx, c, p.x, p.z);
    const paid = () => c.find((x) => x.t === 'year_reward' && x.id === NEVADAFIT_QUEST_ID);
    await standAt(ctx, c, p.x, p.z, paid);
    const rew = await until(paid, 8000, 'walked reward');
    assert.deepEqual([rew.xp, rew.credits, rew.silver], [80, 1, 30]);
    await until(() => c.econ?.silver === 30, 8000, 'econ_state +30');
    const s = ctx.year.store.stateOf(g);
    assert.deepEqual([s.totalXp, s.metres, s.minutes, s.credits], [80, 0, 0, 1]);
    assert.equal(ctx.year.store.hasDeed(g, 'q:first-building'), false);
    assert.equal(c.all((x) => x.t === 'year_reward').length, 1);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('PLAY_FIRST on: a signed-in student is unaffected (paid as before, no playFirst key, study open)', async () => {
  const ctx = await gated(ON);
  try {
    const c = await ctx.client();
    ctx.hub.conns.get(c.id).account = { id: 'PfStudent001', pid: 'PfStudent001', displayName: 'S' };
    const h = await hello(ctx, c);
    assert.equal(ctx.year.store.stateOf(h).kind, 'account');
    assert.equal(c.yearState.canStudy, true);
    assert.equal('playFirst' in c.yearState, false);
    assert.equal(c.econ.student, true);
    const p = placeOf(Q);
    await moveAndWalk(ctx, c, p.x, p.z);
    ctx.advance(2000);
    c.send({ t: 'year_quest', id: NEVADAFIT_QUEST_ID });
    const rew = await until(() => c.find((m) => m.t === 'year_reward' && m.id === NEVADAFIT_QUEST_ID), 8000, 'year_reward');
    assert.deepEqual([rew.xp, rew.credits, rew.silver], [80, 1, 30]);
    // a student may still claim any quest
    const m = placeOf(QUEST_REWARDS['first-building']);
    await moveAndWalk(ctx, c, m.x, m.z);
    ctx.advance(2000);
    c.send({ t: 'year_quest', id: 'first-building' });
    await until(() => c.find((x) => x.t === 'year_reward' && x.id === 'first-building'), 8000, 'first-building reward');
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('opts.playFirst overrides the environment (tests), and is inert without the gate', async () => {
  const ctx = await startServer({ env: { STUDENT_GATE: '1' }, yearOpts: { playFirst: true } });
  ctx.hub.auth = { gate: true, canStudy: () => false, onChange: () => () => {} };
  try {
    const c = await ctx.client();
    await hello(ctx, c);
    assert.equal(c.yearState.playFirst, true);
  } finally { await ctx.stop(); }
  const open = await startServer({ env: {}, yearOpts: { playFirst: true } }); // no gate: nobody is a visitor
  try {
    const c = await open.client();
    await hello(open, c);
    assert.equal(c.yearState.canStudy, true);
    assert.equal('playFirst' in c.yearState, false);
  } finally { await open.stop(); }
});
