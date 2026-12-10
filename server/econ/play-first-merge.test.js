// PLAY_FIRST (docs/designs/play-first.md "Merge"): a visitor's NevadaFIT reward (+80 XP, +1 credit, +30 WB on its guest
// holder) merges into the account it signs up with exactly once, and the NevadaFIT starter is once per player: an account
// that already held its own quest_reward row does not get the guest's copy of those Wolf Bucks (one merge_cap row
// 'quest_reward nevadafit dropped N'). The merge rule is unswitched (a money invariant); the visitor's earning needs
// PLAY_FIRST=1. Every case ends with ECON's invariant check clean and sum-of-ledger = wallet on every holder touched.
//
//   a. visitor earns, signs up a new account          e. the account earned its own 30 first, then a guest's merges
//   b. the merge retried / signed in again             f. the guest also holds other Wolf Bucks (and a spent one)
//   c. two tabs on one guest token claim and sign in   g. ten guests into one account
//   d. a second earning guest into the same account    h. the account does NevadaFIT after the merge
import test from 'node:test';
import assert from 'node:assert/strict';
import { QUEST_REWARDS } from '../../shared/academics.js';
import { NEVADAFIT_QUEST_ID } from '../../shared/econ.js';
import { clean, hello, moveAndWalk, sleep, startServer, until, yearCampus } from './testdata/kit.mjs';

const KEY = `q:${NEVADAFIT_QUEST_ID}`;
const Q = QUEST_REWARDS[NEVADAFIT_QUEST_ID];
const ON = { STUDENT_GATE: '1', PLAY_FIRST: '1' };
const PLACE = yearCampus.placeByName.get(Q.place.toLowerCase());

const wallet = (db, h) => Number(db.prepare('SELECT silver FROM econ_wallet WHERE holder = ?').get(h)?.silver ?? 0);
const ledgerSum = (db, h) => Number(db.prepare('SELECT COALESCE(SUM(silver_delta), 0) AS s FROM econ_ledger WHERE holder = ?').get(h).s);
const rows = (db, h, kind) => db.prepare('SELECT silver_delta, note, counterparty FROM econ_ledger WHERE holder = ? AND kind = ? ORDER BY id').all(h, kind)
  .map((r) => [Number(r.silver_delta), r.note, r.counterparty == null ? null : Number(r.counterparty)]);
const deedCount = (db, h) => Number(db.prepare('SELECT COUNT(*) AS n FROM deeds WHERE holder = ? AND deed_key = ?').get(h, KEY).n);
// the quest XP and the credits (a signed-in student standing at John Mackay also discovers the building: that XP is its
// own, a 'b:' deed, and not part of what a merge carries)
const yearOf = (ctx, h) => ({
  xp: Number(ctx.year.store.db.prepare("SELECT COALESCE(SUM(xp), 0) AS s FROM deeds WHERE holder = ? AND deed_key LIKE 'q:%'").get(h).s),
  credits: ctx.year.store.stateOf(h).credits,
});

/** ledger = wallet on every holder given, and ECON's invariants clean */
function books(ctx, ...holders) {
  const db = ctx.year.store.db;
  for (const h of holders) assert.equal(ledgerSum(db, h), wallet(db, h), `sum of ledger = wallet (holder ${h})`);
  clean(ctx);
}

/** a closed guest: merged into the account, nothing left in YEAR or ECON */
function closedGuest(ctx, g, acc) {
  const db = ctx.year.store.db;
  const row = db.prepare('SELECT merged_into, total_xp, credits FROM holders WHERE id = ?').get(g);
  assert.deepEqual([Number(row.merged_into), Number(row.total_xp), Number(row.credits)], [acc, 0, 0]);
  assert.equal(wallet(db, g), 0);
  assert.equal(ledgerSum(db, g), 0);
  assert.equal(deedCount(db, g), 0);
}

async function gated() {
  const ctx = await startServer({ env: ON });
  ctx.hub.auth = { gate: true, canStudy: (c) => !!c?.account?.pid, isStudent: (c) => !!c?.account?.pid, onChange: () => () => {} };
  return ctx;
}

/** A visitor tab (a fresh guest, or the guest of `token`). -> { c, h } */
async function visitor(ctx, token) {
  const c = await ctx.client();
  const h = await hello(ctx, c, token);
  assert.equal(ctx.year.store.stateOf(h).kind, 'guest');
  assert.equal(c.yearState.playFirst, true);
  return { c, h };
}

/** Walk to John Mackay and claim NevadaFIT; -> the year_reward frame, or null when none came (already paid) */
async function claimNevadaFit(ctx, c, { expect = true } = {}) {
  await moveAndWalk(ctx, c, PLACE.x, PLACE.z);
  ctx.advance(2000);
  const from = c.inbox.length;
  c.send({ t: 'year_quest', id: NEVADAFIT_QUEST_ID });
  if (!expect) { await sleep(80); return c.inbox.slice(from).find((m) => m.t === 'year_reward') || null; }
  return until(() => c.inbox.slice(from).find((m) => m.t === 'year_reward' && m.id === NEVADAFIT_QUEST_ID), 8000, 'year_reward');
}

/** Sign the tab in (the chat module's conn.account), then a YEAR frame: YEAR binds the account and merges the guest. */
async function signIn(ctx, c, pid) {
  const conn = ctx.hub.conns.get(c.id);
  const before = ctx.year.holderIdOf(conn);
  conn.account = { id: pid, pid, displayName: pid };
  ctx.advance(2000);
  c.send(c.yearToken ? { t: 'year_hello', token: c.yearToken } : { t: 'year_hello' });
  const acc = Number(ctx.year.store.account(pid).id);
  await until(() => ctx.year.holderIdOf(conn) === acc && acc !== before, 8000, 'account holder');
  return acc;
}

/** Store-level: a guest (ECON attached) that has the NevadaFIT deed and its 30 WB. */
function earnedGuest(ctx, name, at = ctx.clock) {
  const g = Number(ctx.year.store.createGuest(name).id);
  const r = ctx.year.store.grantDeed(g, KEY, Q.xp, Q.credits, at);
  assert.equal(r.silver, 30);
  return g;
}

/** Wolf Bucks from outside the quest (an admin row, the way the QUICKWINS test stands in for other income). */
function adminSilver(ctx, h, n) {
  const db = ctx.year.store.db;
  ctx.econ.store.ensureWallet(h);
  ctx.year.store.tx(() => {
    db.prepare('UPDATE econ_wallet SET silver = silver + ? WHERE holder = ?').run(n, h);
    db.prepare("INSERT INTO econ_ledger (holder, at, kind, silver_delta, note) VALUES (?, ?, 'admin', ?, 'test')").run(h, ctx.clock, n);
  });
}

test('a+b+h: a visitor earns NevadaFIT, signs up: the account has it once (80 XP, 1 credit, 30 WB, one marker); retries and a later claim add nothing', async () => {
  const ctx = await gated();
  try {
    const db = ctx.year.store.db;
    const { c, h: g } = await visitor(ctx);
    const rew = await claimNevadaFit(ctx, c);
    assert.deepEqual([rew.xp, rew.credits, rew.silver], [80, 1, 30]);
    await until(() => c.econ?.silver === 30, 8000, 'guest econ_state 30');
    const token = c.yearToken;
    assert.ok(token, 'the guest token the page keeps');

    // a. sign up: a new account, the guest merges into it in YEAR's transaction
    const acc = await signIn(ctx, c, 'PfNewAcct001');
    assert.deepEqual(yearOf(ctx, acc), { xp: 80, credits: 1 });
    assert.equal(deedCount(db, acc), 1);
    assert.equal(wallet(db, acc), 30);
    assert.deepEqual(rows(db, acc, 'quest_reward'), [[0, NEVADAFIT_QUEST_ID, g]], 'one zero-delta marker, nothing minted');
    assert.deepEqual(rows(db, acc, 'merge_in'), [[30, null, g]]);
    assert.deepEqual(rows(db, acc, 'merge_cap'), []);
    closedGuest(ctx, g, acc);
    await until(() => c.econ?.silver === 30 && c.econ.student === true, 8000, 'account econ_state');
    await until(() => c.yearState?.canStudy === true && !('playFirst' in c.yearState), 8000, 'account year_state');
    books(ctx, acc, g);
    const snap = JSON.stringify([yearOf(ctx, acc), wallet(db, acc), db.prepare('SELECT COUNT(*) AS n FROM econ_ledger').get().n]);

    // b. the same merge retried, and a second sign-in with the same guest token: nothing more
    assert.equal(ctx.year.store.mergeGuestToAccount(g, acc, ctx.clock).merged, false);
    const c2 = await ctx.client();
    ctx.hub.conns.get(c2.id).account = { id: 'PfNewAcct001', pid: 'PfNewAcct001', displayName: 'x' };
    assert.equal(await hello(ctx, c2, token), acc);
    ctx.advance(2000);
    c.send({ t: 'year_hello', token });
    await sleep(60);
    assert.equal(JSON.stringify([yearOf(ctx, acc), wallet(db, acc), db.prepare('SELECT COUNT(*) AS n FROM econ_ledger').get().n]), snap);

    // h. the account claims NevadaFIT itself afterwards: already done, nothing paid
    assert.equal(await claimNevadaFit(ctx, c, { expect: false }), null);
    assert.equal(ctx.econ.store.questReward(acc, NEVADAFIT_QUEST_ID, ctx.clock).granted, false);
    assert.deepEqual(yearOf(ctx, acc), { xp: 80, credits: 1 });
    assert.equal(wallet(db, acc), 30);
    assert.equal(deedCount(db, acc), 1);
    books(ctx, acc, g);
  } finally { await ctx.stop(); }
});

test('c: two tabs on one guest token both claim and both sign in: paid once, merged once', async () => {
  const ctx = await gated();
  try {
    const db = ctx.year.store.db;
    const a = await visitor(ctx);
    const b = await visitor(ctx, a.c.yearToken);
    assert.equal(b.h, a.h, 'one guest holder for both tabs');
    const g = a.h;
    const ra = await claimNevadaFit(ctx, a.c);
    const rb = await claimNevadaFit(ctx, b.c, { expect: false });
    assert.equal(ra.silver, 30);
    assert.equal(rb, null, 'the second tab\'s claim is the same deed');
    assert.equal(wallet(db, g), 30);
    const acc = await signIn(ctx, a.c, 'PfTwoTabs001');
    const acc2 = await signIn(ctx, b.c, 'PfTwoTabs001');
    assert.equal(acc2, acc);
    assert.deepEqual(yearOf(ctx, acc), { xp: 80, credits: 1 });
    assert.equal(deedCount(db, acc), 1);
    assert.equal(wallet(db, acc), 30);
    assert.deepEqual(rows(db, acc, 'quest_reward'), [[0, NEVADAFIT_QUEST_ID, g]]);
    closedGuest(ctx, g, acc);
    const holders = db.prepare('SELECT id FROM holders').all().map((r) => Number(r.id));
    books(ctx, ...holders);
  } finally { await ctx.stop(); }
});

test('d: a second guest that also earned 30 merges into the same account: dropped, the account still 30, the deed once', async () => {
  const ctx = await gated();
  try {
    const db = ctx.year.store.db;
    const one = await visitor(ctx);
    await claimNevadaFit(ctx, one.c);
    const acc = await signIn(ctx, one.c, 'PfSecond0001');
    const two = await visitor(ctx);
    assert.equal((await claimNevadaFit(ctx, two.c)).silver, 30);
    assert.equal(await signIn(ctx, two.c, 'PfSecond0001'), acc);
    assert.deepEqual(yearOf(ctx, acc), { xp: 80, credits: 1 });
    assert.equal(deedCount(db, acc), 1);
    assert.equal(wallet(db, acc), 30);
    assert.deepEqual(rows(db, acc, 'quest_reward'), [[0, NEVADAFIT_QUEST_ID, one.h]]);
    assert.deepEqual(rows(db, two.h, 'merge_drop'), [[-30, null, acc]], 'the second guest\'s 30 are dropped');
    closedGuest(ctx, one.h, acc);
    closedGuest(ctx, two.h, acc);
    books(ctx, acc, one.h, two.h);
  } finally { await ctx.stop(); }
});

test('e: the account earned its own 30 first; a guest that earned 30 then merges (its first merge): still exactly 30, one merge_cap row, XP and credit not doubled', async () => {
  const ctx = await gated();
  try {
    const db = ctx.year.store.db;
    const s = await ctx.client();
    ctx.hub.conns.get(s.id).account = { id: 'PfPaidFirst1', pid: 'PfPaidFirst1', displayName: 'S' };
    const acc = await hello(ctx, s);
    assert.equal((await claimNevadaFit(ctx, s)).silver, 30);
    assert.deepEqual(yearOf(ctx, acc), { xp: 80, credits: 1 });
    const v = await visitor(ctx);
    assert.equal((await claimNevadaFit(ctx, v.c)).silver, 30);
    assert.equal(await signIn(ctx, v.c, 'PfPaidFirst1'), acc);
    assert.equal(db.prepare('SELECT guest_merged_at FROM econ_wallet WHERE holder = ?').get(acc).guest_merged_at != null, true, 'the account\'s carrying merge');
    assert.equal(wallet(db, acc), 30);
    assert.deepEqual(rows(db, acc, 'quest_reward'), [[30, NEVADAFIT_QUEST_ID, null]], 'its own row only');
    assert.deepEqual(rows(db, acc, 'merge_cap'), [[0, `quest_reward ${NEVADAFIT_QUEST_ID} dropped 30`, v.h]]);
    assert.deepEqual(rows(db, acc, 'merge_in'), [], 'nothing else to carry');
    assert.deepEqual(rows(db, v.h, 'merge_out'), [[-30, null, acc]], 'the guest closes to 0 as before');
    assert.deepEqual(yearOf(ctx, acc), { xp: 80, credits: 1 });
    assert.equal(deedCount(db, acc), 1);
    closedGuest(ctx, v.h, acc);
    await until(() => s.econ?.silver === 30, 8000, 'account econ_state');
    books(ctx, acc, v.h);
  } finally { await ctx.stop(); }
});

test('f: only the duplicate 30 is withheld (other Wolf Bucks carry), bounded by what the guest still holds', async () => {
  const ctx = await startServer();
  try {
    const store = ctx.year.store;
    const db = store.db;
    // other Wolf Bucks beside the reward: 30 + 50
    const acc = Number(store.account('pf-f-acc').id);
    assert.equal(store.grantDeed(acc, KEY, Q.xp, Q.credits, ctx.clock).silver, 30);
    const g = earnedGuest(ctx, 'pf-f-guest');
    adminSilver(ctx, g, 50);
    assert.equal(wallet(db, g), 80);
    const m = store.mergeGuestToAccount(g, acc, ctx.clock + 1);
    assert.equal(m.merged, true);
    assert.equal(wallet(db, acc), 30 + 50);
    assert.deepEqual(rows(db, acc, 'merge_in'), [[50, null, g]]);
    assert.deepEqual(rows(db, acc, 'merge_cap'), [[0, `quest_reward ${NEVADAFIT_QUEST_ID} dropped 30`, g]]);
    assert.deepEqual(rows(db, g, 'merge_out'), [[-80, null, acc]]);
    assert.deepEqual(yearOf(ctx, acc), { xp: 80, credits: 1 });
    closedGuest(ctx, g, acc);
    books(ctx, acc, g);

    // a guest that spent 20 of its 30: only the 10 it still holds can be withheld
    const acc2 = Number(store.account('pf-f-acc2').id);
    assert.equal(store.grantDeed(acc2, KEY, Q.xp, Q.credits, ctx.clock).silver, 30);
    const g2 = earnedGuest(ctx, 'pf-f-spent');
    store.tx(() => assert.equal(ctx.econ.store.spendInTx(g2, 20, { note: 'test' }).ok, true));
    assert.equal(store.mergeGuestToAccount(g2, acc2, ctx.clock + 2).merged, true);
    assert.equal(wallet(db, acc2), 30);
    assert.deepEqual(rows(db, acc2, 'merge_cap'), [[0, `quest_reward ${NEVADAFIT_QUEST_ID} dropped 10`, g2]]);
    assert.deepEqual(rows(db, acc2, 'merge_in'), []);
    closedGuest(ctx, g2, acc2);
    books(ctx, acc2, g2);

    // no own row on the account: the guest's 30 + 50 all arrive (the existing rule), with the marker
    const acc3 = Number(store.account('pf-f-acc3').id);
    const g3 = earnedGuest(ctx, 'pf-f-g3');
    adminSilver(ctx, g3, 50);
    assert.equal(store.mergeGuestToAccount(g3, acc3, ctx.clock + 3).merged, true);
    assert.equal(wallet(db, acc3), 80);
    assert.deepEqual(rows(db, acc3, 'merge_cap'), []);
    assert.deepEqual(rows(db, acc3, 'quest_reward'), [[0, NEVADAFIT_QUEST_ID, g3]]);
    books(ctx, acc3, g3);
  } finally { await ctx.stop(); }
});

test('g: ten guests into one account pay the starter once (fresh account, and an account already paid)', async () => {
  const ctx = await startServer();
  try {
    const store = ctx.year.store;
    const db = store.db;
    for (const paidFirst of [false, true]) {
      const acc = Number(store.account(`pf-g-acc-${paidFirst}`).id);
      if (paidFirst) assert.equal(store.grantDeed(acc, KEY, Q.xp, Q.credits, ctx.clock).silver, 30);
      const guests = [];
      for (let i = 0; i < 10; i++) {
        const g = earnedGuest(ctx, `pf-g-${paidFirst}-${i}`, ctx.clock + i);
        assert.equal(store.mergeGuestToAccount(g, acc, ctx.clock + 100 + i).merged, true);
        guests.push(g);
      }
      assert.equal(wallet(db, acc), 30, `paidFirst ${paidFirst}`);
      assert.equal(rows(db, acc, 'quest_reward').length, 1);
      assert.equal(deedCount(db, acc), 1);
      assert.deepEqual(yearOf(ctx, acc), { xp: 80, credits: 1 });
      assert.equal(rows(db, acc, 'merge_cap').length, paidFirst ? 1 : 0);
      for (const g of guests) closedGuest(ctx, g, acc);
      books(ctx, acc, ...guests);
    }
  } finally { await ctx.stop(); }
});
