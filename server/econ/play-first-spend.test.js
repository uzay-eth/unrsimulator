// PLAY_FIRST (docs/designs/play-first.md "A visitor keeps Wolf Bucks, an account spends them"): with the switch on a
// visitor's guest holder is paid the NevadaFIT starter (+30 WB) and keeps it for the account. It cannot turn those Wolf
// Bucks into anything else first: every economy frame that spends, earns or claims is answered `visitor` (the store, the
// counter, pages, the wardrobe stall, courses and tasks, pending claims), and so are the Quad attractions and pets at
// their one door into the books (runQuadFunRequest, runPetRequest). The Bag stays usable (hello, move, sort, use, take
// off, throw away, close its guide). So a guest's Wolf Bucks reach an account only as Wolf Bucks, by the merge's rules.
//   - on, visitor: refused `visitor`, the wallet stays 30, no item, no attraction row; the callback never runs
//   - on, signed-in student: none of the frames is answered `visitor`
//   - off (gate on): the lock refuses nothing (the same frames get their own answers, as before)
import test from 'node:test';
import assert from 'node:assert/strict';
import { QUEST_REWARDS } from '../../shared/academics.js';
import { NEVADAFIT_QUEST_ID } from '../../shared/econ.js';
import { attachQuadFun } from '../quadfun/index.js';
import { attachPets } from '../pets/index.js';
import { clean, hello, moveAndWalk, send, startServer, until, yearCampus } from './testdata/kit.mjs';

const Q = QUEST_REWARDS[NEVADAFIT_QUEST_ID];
const PLACE = yearCampus.placeByName.get(Q.place.toLowerCase());
const GATE = { STUDENT_GATE: '1', QUAD_FUN: '1', PETS_ENABLED: '1', WARDROBE_ENABLED: '1' };
const ON = { ...GATE, PLAY_FIRST: '1' };

const wallet = (ctx, h) => Number(ctx.year.store.db.prepare('SELECT silver FROM econ_wallet WHERE holder = ?').get(h)?.silver ?? 0);
const ledgerSum = (ctx, h) => Number(ctx.year.store.db.prepare('SELECT COALESCE(SUM(silver_delta), 0) AS s FROM econ_ledger WHERE holder = ?').get(h).s);
const itemCount = (ctx, h) => Number(ctx.year.store.db.prepare('SELECT COUNT(*) AS n FROM econ_items WHERE holder = ?').get(h).n);
const ledgerKinds = (ctx, h) => ctx.year.store.db.prepare('SELECT kind FROM econ_ledger WHERE holder = ? ORDER BY id').all(h).map((r) => r.kind);

async function gated(env) {
  const ctx = await startServer({ env });
  ctx.hub.auth = { gate: true, canStudy: (c) => !!c?.account?.pid, isStudent: (c) => !!c?.account?.pid, onChange: () => () => {} };
  // the Quad attractions and pets, attached as server/index.js does (after ECON), on the kit's clock
  const mods = [attachPets(ctx.hub, { ECON_ENABLED: '1', ...env }, { now: () => ctx.clock }), attachQuadFun(ctx.hub, { ECON_ENABLED: '1', ...env }, { now: () => ctx.clock })];
  const stop = ctx.stop;
  ctx.mods = mods;
  ctx.stop = async () => { for (const m of mods) { try { m?.close?.(); } catch { /* closed */ } } await stop(); };
  return ctx;
}

async function claimNevadaFit(ctx, c) {
  await moveAndWalk(ctx, c, PLACE.x, PLACE.z);
  ctx.advance(2000);
  c.send({ t: 'year_quest', id: NEVADAFIT_QUEST_ID });
  await until(() => c.find((m) => m.t === 'year_reward' && m.id === NEVADAFIT_QUEST_ID), 8000, 'year_reward');
  await until(() => c.econ?.silver === 30, 8000, 'econ_state shows the 30 WB');
}

// every economy frame outside the visitor's Bag list (server/econ/index.js VISITOR_FRAMES); the arguments do not matter,
// the lock answers before any of them is read
const LOCKED = [
  { t: 'econ_store_buy', kind: 'pencil' },
  { t: 'econ_page_buy', kind: 'book.math', qty: 1 },
  { t: 'econ_wd_buy', kind: 'hat.santa' },
  { t: 'econ_counter_sell', kind: 'book.math', qty: 1 },
  { t: 'econ_claim_pending', itemId: 1 },
  { t: 'econ_enrol', courseId: 'geology-1' },
  { t: 'econ_unenrol', courseId: 'geology-1' },
  { t: 'econ_task', taskId: 1 },
  { t: 'econ_read', itemId: 1 },
  { t: 'econ_no_such_frame_yet' },
];
// the Bag list: never answered `visitor` by the lock
const BAG = [
  { t: 'econ_move', itemId: 1, slot: 2, qty: 1 },
  { t: 'econ_sort' },
  { t: 'econ_use', itemId: 1 },
  { t: 'econ_unwear', wearSlot: 'hat' },
  { t: 'econ_destroy', itemId: 1, qty: 1 },
  { t: 'econ_guide_done' },
];

test('PLAY_FIRST on: a visitor holding the 30 WB starter is refused visitor on every spending, earning and claiming frame; the Bag list still answers', async () => {
  const ctx = await gated(ON);
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    assert.equal(ctx.year.store.stateOf(h).kind, 'guest');
    await claimNevadaFit(ctx, c);
    assert.equal(wallet(ctx, h), 30);
    const kinds = ledgerKinds(ctx, h);

    for (const frame of LOCKED) {
      const r = await send(ctx, c, frame);
      assert.deepEqual([r.ok, r.code], [false, 'visitor'], frame.t);
    }
    for (const frame of BAG) {
      const r = await send(ctx, c, frame);
      assert.notEqual(r.code, 'visitor', frame.t);
    }

    // the Quad attractions and pets: refused at their one door into the books, the callback never runs
    const conn = ctx.hub.conns.get(c.id);
    for (const req of ['abcdefgh01', 'qf:abcdefgh02']) {
      const out = ctx.econ.runQuadFunRequest(conn, req, () => assert.fail('a visitor reached an attraction'));
      assert.deepEqual([out.result.ok, out.result.code, out.replay], [false, 'visitor', false], req);
    }
    const pet = ctx.econ.runPetRequest(conn, 'pet:abcdefgh03', () => assert.fail('a visitor reached the pet stall'));
    assert.deepEqual([pet.result.ok, pet.result.code, pet.replay], [false, 'visitor', false]);
    // and the plain spend door (the Broom Master's, which also refuses a guest by itself)
    const spent = ctx.econ.spendFor(conn, 'abcdefgh07', () => assert.fail('a visitor reached a spend'));
    assert.deepEqual([spent.ok, spent.code], [false, 'visitor']);

    // over the socket too (the attraction and pet modules answer with their own result frame)
    assert.ok(ctx.mods[0] && ctx.mods[1], 'pets and the Quad attractions are attached');
    for (const [frame, resultT] of [
      [{ t: 'qf_claw', req: 'abcdefgh04' }, 'qf_result'],
      [{ t: 'qf_tip', req: 'abcdefgh05', amount: 30 }, 'qf_result'],
      [{ t: 'pet_buy', req: 'abcdefgh06', kind: 'pet.wolf-pup' }, 'pet_result'],
    ]) {
      ctx.advance(2000);
      c.send(frame);
      const r = await until(() => c.find((m) => m.t === resultT && m.req === frame.req), 8000, `${frame.t} result`);
      assert.deepEqual([r.ok, r.code], [false, 'visitor'], frame.t);
    }

    // nothing moved: the same 30 WB, the same ledger rows, no item
    assert.equal(wallet(ctx, h), 30);
    assert.equal(ledgerSum(ctx, h), 30);
    assert.deepEqual(ledgerKinds(ctx, h), kinds);
    assert.equal(itemCount(ctx, h), 0);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('PLAY_FIRST on: a signed-in student is not refused visitor by the lock', async () => {
  const ctx = await gated(ON);
  try {
    const c = await ctx.client();
    const conn = ctx.hub.conns.get(c.id);
    conn.account = { id: 'pid-spend-1', pid: 'pid-spend-1', displayName: 'Student' };
    const h = await hello(ctx, c);
    assert.equal(ctx.year.store.stateOf(h).kind, 'account');
    for (const frame of [...LOCKED, ...BAG]) {
      const r = await send(ctx, c, frame);
      assert.notEqual(r.code, 'visitor', frame.t);
    }
    let ran = 0;
    const out = ctx.econ.runQuadFunRequest(conn, 'abcdefgh11', () => { ran++; return { ok: true }; });
    assert.equal(ran, 1);
    assert.notEqual(out.result.code, 'visitor');
    const pet = ctx.econ.runPetRequest(conn, 'pet:abcdefgh12', () => { ran++; return { ok: true }; });
    assert.equal(ran, 2);
    assert.notEqual(pet.result.code, 'visitor');
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('PLAY_FIRST off (gate on): the lock refuses nothing; a visitor gets each frame\'s own answer, as before', async () => {
  const ctx = await gated(GATE);
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    assert.equal(ctx.year.store.stateOf(h).kind, 'guest');
    // these handlers have no visitor check of their own, so `visitor` here could only come from the lock
    for (const frame of [
      { t: 'econ_store_buy', kind: 'pencil' },
      { t: 'econ_page_buy', kind: 'book.math', qty: 1 },
      { t: 'econ_counter_sell', kind: 'book.math', qty: 1 },
      { t: 'econ_claim_pending', itemId: 1 },
      ...BAG,
    ]) {
      const r = await send(ctx, c, frame);
      assert.notEqual(r.code, 'visitor', frame.t);
    }
    const conn = ctx.hub.conns.get(c.id);
    let ran = 0;
    const out = ctx.econ.runQuadFunRequest(conn, 'abcdefgh21', () => { ran++; return { ok: true }; });
    const pet = ctx.econ.runPetRequest(conn, 'pet:abcdefgh22', () => { ran++; return { ok: true }; });
    ctx.advance(2000);
    const spent = ctx.econ.spendFor(conn, 'abcdefgh23', () => { ran++; return { ok: true }; });
    assert.notEqual(spent.code, 'visitor');
    assert.equal(ran, 3, 'all three callbacks ran');
    assert.notEqual(out.result.code, 'visitor');
    assert.notEqual(pet.result.code, 'visitor');
    assert.equal(wallet(ctx, h), 0);
    clean(ctx);
  } finally { await ctx.stop(); }
});
