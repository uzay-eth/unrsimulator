// First-10-min item #10 (docs/designs/first-10-min-quickwins.md): +NEVADAFIT_STARTER_WB once per player on the first
// NevadaFIT deed ECON sees. Paid inside YEAR's grantDeed transaction (ledger kind quest_reward, note 'nevadafit');
// never for a deed written while ECON was off or before launch; once per player across guest merges (the carrying
// guest's zero-delta marker, as for course_reward); invariants checked on every path.
import test from 'node:test';
import assert from 'node:assert/strict';
import { QUEST_REWARDS } from '../../shared/academics.js';
import { FLAG_GROUNDED } from '../../shared/protocol.js';
import { MAX_SILVER, NEVADAFIT_QUEST_ID, NEVADAFIT_STARTER_WB } from '../../shared/econ.js';
import { openYearStore } from '../year/store.js';
import { LEDGER_KINDS, openEconStore } from './store.js';
import { T0, clean, hello, moveAndWalk, startServer, until, yearCampus } from './testdata/kit.mjs';

const KEY = `q:${NEVADAFIT_QUEST_ID}`;
const Q = QUEST_REWARDS[NEVADAFIT_QUEST_ID];
const wallet = (db, h) => Number(db.prepare('SELECT silver FROM econ_wallet WHERE holder = ?').get(h)?.silver ?? 0);
const rowsOf = (db, h) => db.prepare("SELECT kind, silver_delta, qty_delta, pass_delta, note, counterparty FROM econ_ledger WHERE holder = ? AND kind = 'quest_reward' ORDER BY id").all(h)
  .map((r) => ({ ...r, silver_delta: Number(r.silver_delta), qty_delta: Number(r.qty_delta), pass_delta: Number(r.pass_delta), counterparty: r.counterparty == null ? null : Number(r.counterparty) }));

test('constants and the ledger kind', () => {
  assert.equal(NEVADAFIT_STARTER_WB, 30);
  assert.equal(NEVADAFIT_QUEST_ID, 'nevadafit');
  assert.ok(Q && Q.kind === 'place' && Q.classLinked && Q.credits === 1, 'NevadaFIT is the 1-credit place quest');
  assert.ok(LEDGER_KINDS.includes('quest_reward'));
});

test('store: once per holder, only for NevadaFIT, clamped under MAX_SILVER, refused before launch and for a retired holder', () => {
  let clock = T0;
  const now = () => clock;
  const ys = openYearStore({ file: ':memory:', now });
  const es = openEconStore({ yearStore: ys, now });
  try {
    const h = Number(ys.createGuest('nf-store').id);
    assert.throws(() => es.questRewardInTx(h, NEVADAFIT_QUEST_ID, clock), /inside a transaction/);
    assert.deepEqual(es.questReward(h, 'keck', clock), { ok: true, granted: false, silver: 0 }, 'another quest pays nothing');
    assert.deepEqual(es.questReward(h, NEVADAFIT_QUEST_ID, clock), { ok: true, granted: true, silver: 30 });
    assert.deepEqual(es.questReward(h, NEVADAFIT_QUEST_ID, clock + 1), { ok: true, granted: false, silver: 0 }, 'once');
    assert.equal(wallet(ys.db, h), 30);
    assert.deepEqual(rowsOf(ys.db, h), [{ kind: 'quest_reward', silver_delta: 30, qty_delta: 0, pass_delta: 0, note: 'nevadafit', counterparty: null }]);
    // clamped to the room under MAX_SILVER (an admin row stands in for a near-full wallet)
    const rich = Number(ys.createGuest('nf-rich').id);
    es.ensureWallet(rich);
    ys.tx(() => {
      ys.db.prepare('UPDATE econ_wallet SET silver = ? WHERE holder = ?').run(MAX_SILVER - 7, rich);
      ys.db.prepare("INSERT INTO econ_ledger (holder, at, kind, silver_delta, note) VALUES (?, ?, 'admin', ?, 'test')").run(rich, clock, MAX_SILVER - 7);
    });
    assert.deepEqual(es.questReward(rich, NEVADAFIT_QUEST_ID, clock), { ok: true, granted: true, silver: 7 });
    assert.equal(wallet(ys.db, rich), MAX_SILVER);
    // a retired (merged) holder is refused and nothing is written
    const acc = Number(ys.account('nf-store-acc').id);
    const g = Number(ys.createGuest('nf-retired').id);
    assert.equal(ys.mergeGuestToAccount(g, acc, clock).merged, true);
    const r = es.questReward(g, NEVADAFIT_QUEST_ID, clock);
    assert.equal(r.ok, false);
    assert.equal(r.silver, 0);
    assert.deepEqual(rowsOf(ys.db, g), []);
    assert.deepEqual(es.checkInvariants(), []);
  } finally { es.detach(); ys.close(); }

  // not launched: refused, nothing written
  const ys2 = openYearStore({ file: ':memory:', now });
  const es2 = openEconStore({ yearStore: ys2, now, launch: false });
  try {
    const h = Number(ys2.createGuest('nf-prelaunch').id);
    const r = es2.questReward(h, NEVADAFIT_QUEST_ID, clock);
    assert.equal(r.ok, false);
    assert.equal(r.silver, 0);
    assert.deepEqual(rowsOf(ys2.db, h), []);
  } finally { es2.detach(); ys2.close(); }
});

test('invariants: a quest_reward row out of range, on another note, or written twice is reported', () => {
  let clock = T0;
  const ys = openYearStore({ file: ':memory:', now: () => clock });
  const es = openEconStore({ yearStore: ys, now: () => clock });
  try {
    const h = Number(ys.createGuest('nf-inv').id);
    es.questReward(h, NEVADAFIT_QUEST_ID, clock);
    assert.deepEqual(es.checkInvariants(), []);
    const ins = ys.db.prepare("INSERT INTO econ_ledger (holder, at, kind, silver_delta, note) VALUES (?, ?, 'quest_reward', ?, ?)");
    const fix = (sd) => ys.db.prepare('UPDATE econ_wallet SET silver = silver + ? WHERE holder = ?').run(sd, h);
    ys.db.exec('BEGIN');
    try {
      ins.run(h, clock, 0, 'nevadafit'); // twice
      const t1 = es.checkInvariants().map((p) => p.type);
      assert.deepEqual(t1, ['quest_reward_twice']);
      ins.run(h, clock, 31, 'keck'); fix(31); // over the cap, another note
      const t2 = es.checkInvariants().map((p) => p.type).sort();
      assert.deepEqual(t2, ['quest_reward_row', 'quest_reward_twice']);
    } finally { ys.db.exec('ROLLBACK'); }
    assert.deepEqual(es.checkInvariants(), []);
  } finally { es.detach(); ys.close(); }
});

test('attached: grantDeed pays +30 WB in its own transaction, once, returns silver, and pushes econ_state', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    const store = ctx.year.store;
    const before = c.econ.silver;
    // another deed: grantDeed's result is exactly main's (no silver key)
    assert.deepEqual(Object.keys(store.grantDeed(h, 'q:other', 1, 0, ctx.clock)).sort(), ['capped', 'credits', 'granted', 'state', 'xp']);
    const r = store.grantDeed(h, KEY, Q.xp, Q.credits, ctx.clock);
    assert.equal(r.granted, true);
    assert.equal(r.silver, 30);
    assert.equal(wallet(store.db, h), before + 30);
    await until(() => c.econ.silver === before + 30, 8000, 'econ_state after the reward');
    const again = store.grantDeed(h, KEY, Q.xp, Q.credits, ctx.clock + 1);
    assert.equal(again.granted, false);
    assert.equal(again.silver, undefined);
    assert.equal(rowsOf(store.db, h).length, 1);
    // a deed whose reward cannot be written rolls back with it (the quest stays claimable)
    const g2 = Number(store.createGuest('nf-fail').id);
    store.db.exec("CREATE TEMP TRIGGER nf_fail BEFORE INSERT ON econ_ledger WHEN NEW.kind = 'quest_reward' BEGIN SELECT RAISE(ABORT, 'nf boom'); END");
    assert.throws(() => store.grantDeed(g2, KEY, Q.xp, Q.credits, ctx.clock), /nf boom/);
    assert.equal(store.hasDeed(g2, KEY), false, 'deed rolled back with the failed reward');
    store.db.exec('DROP TRIGGER nf_fail');
    assert.equal(store.grantDeed(g2, KEY, Q.xp, Q.credits, ctx.clock).silver, 30);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('end to end: year_quest at John Mackay sends year_reward with +1 credit and silver 30, and econ_state shows it', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    const before = c.econ.silver;
    const place = yearCampus.placeByName.get(Q.place.toLowerCase());
    assert.ok(place, Q.place);
    await moveAndWalk(ctx, c, place.x, place.z);
    c.send({ t: 'year_quest', id: NEVADAFIT_QUEST_ID });
    const rew = await until(() => c.find((m) => m.t === 'year_reward' && m.id === NEVADAFIT_QUEST_ID), 8000, 'year_reward');
    assert.deepEqual({ ...rew }, { t: 'year_reward', kind: 'quest', id: 'nevadafit', title: Q.title, xp: Q.xp, credits: 1, silver: 30 });
    await until(() => c.econ.silver === before + 30, 8000, 'econ_state +30');
    assert.equal(wallet(ctx.year.store.db, h), before + 30);
    // a second claim pays nothing
    ctx.advance(2000);
    c.send({ t: 'year_quest', id: NEVADAFIT_QUEST_ID });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(c.all((m) => m.t === 'year_reward' && m.id === NEVADAFIT_QUEST_ID).length, 1);
    assert.equal(rowsOf(ctx.year.store.db, h).length, 1);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('walk deed: a claim kept for the walk (payWalkedQuests) is paid with silver 30 on its year_reward', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    const before = c.econ.silver;
    const place = yearCampus.placeByName.get(Q.place.toLowerCase());
    ctx.advance(2500);
    c.send({ t: 'tp', to: [place.x - 10, place.z] });
    await new Promise((r) => setTimeout(r, 25));
    c.send({ t: 'year_quest', id: NEVADAFIT_QUEST_ID }); // before any walk: kept as w:nevadafit
    await until(() => c.find((m) => m.t === 'year_err' && m.code === 'must_walk_to_quest' && m.id === NEVADAFIT_QUEST_ID), 8000, 'kept');
    assert.equal(ctx.year.store.hasDeed(h, 'w:' + NEVADAFIT_QUEST_ID), true);
    await moveAndWalk(ctx, c, place.x, place.z);
    for (let i = 0; i < 6 && !c.find((m) => m.t === 'year_reward' && m.id === NEVADAFIT_QUEST_ID); i++) {
      ctx.advance(400);
      c.send({ t: 's', p: [place.x, 0, place.z, 0, 0, FLAG_GROUNDED], seq: ++c.seq });
      await new Promise((r) => setTimeout(r, 30));
      ctx.hub.tickOnce();
    }
    const rew = await until(() => c.find((m) => m.t === 'year_reward' && m.id === NEVADAFIT_QUEST_ID), 8000, 'walked reward');
    assert.equal(rew.silver, 30);
    assert.equal(rew.credits, 1);
    await until(() => c.econ.silver === before + 30, 8000, 'econ_state +30');
    assert.equal(rowsOf(ctx.year.store.db, h).length, 1);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('a NevadaFIT deed written while ECON was off is never paid later, and ECON off adds no silver key', async () => {
  const ctx = await startServer({ econ: false });
  try {
    const h = Number(ctx.year.store.createGuest('nf-off').id);
    const r = ctx.year.store.grantDeed(h, KEY, Q.xp, Q.credits, ctx.clock);
    assert.equal(r.granted, true);
    assert.deepEqual(Object.keys(r).sort(), ['capped', 'credits', 'granted', 'state', 'xp']);
    ctx.attach();
    assert.equal(ctx.year.store.grantDeed(h, KEY, Q.xp, Q.credits, ctx.clock + 1).granted, false);
    assert.deepEqual(rowsOf(ctx.year.store.db, h), []);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('merge: the carrying guest\'s +30 arrives with a zero-delta marker; the account is never paid again', async () => {
  const ctx = await startServer();
  try {
    const store = ctx.year.store;
    const db = store.db;
    const g = Number(store.createGuest('nf-guest').id);
    assert.equal(store.grantDeed(g, KEY, Q.xp, Q.credits, ctx.clock).silver, 30);
    const acc = Number(store.account('nf-acc').id);
    const accBefore = wallet(db, acc);
    assert.equal(store.mergeGuestToAccount(g, acc, ctx.clock + 1).merged, true);
    assert.equal(wallet(db, acc), accBefore + 30, 'the guest\'s 30 WB arrive (merge_in)');
    assert.deepEqual(rowsOf(db, acc), [{ kind: 'quest_reward', silver_delta: 0, qty_delta: 0, pass_delta: 0, note: 'nevadafit', counterparty: g }]);
    // the deed came over too, and even a direct reward call finds the marker
    assert.equal(store.grantDeed(acc, KEY, Q.xp, Q.credits, ctx.clock + 2).granted, false);
    assert.deepEqual(ctx.econ.store.questReward(acc, NEVADAFIT_QUEST_ID, ctx.clock + 3), { ok: true, granted: false, silver: 0 });
    assert.equal(wallet(db, acc), accBefore + 30);
    // a second guest that also did NevadaFIT is a dropped merge: no marker, nothing minted, its Wolf Bucks dropped
    const g2 = Number(store.createGuest('nf-guest-2').id);
    assert.equal(store.grantDeed(g2, KEY, Q.xp, Q.credits, ctx.clock + 4).silver, 30);
    assert.equal(store.mergeGuestToAccount(g2, acc, ctx.clock + 5).merged, true);
    assert.equal(wallet(db, acc), accBefore + 30);
    assert.equal(rowsOf(db, acc).length, 1);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('merge: an account already paid keeps its one row; its first carrying guest\'s NevadaFIT 30 WB do not arrive (PLAY_FIRST)', async () => {
  const ctx = await startServer();
  try {
    const store = ctx.year.store;
    const db = store.db;
    const acc = Number(store.account('nf-acc-paid').id);
    assert.equal(store.grantDeed(acc, KEY, Q.xp, Q.credits, ctx.clock).silver, 30);
    const accBefore = wallet(db, acc);
    const g = Number(store.createGuest('nf-guest-paid').id);
    assert.equal(store.grantDeed(g, KEY, Q.xp, Q.credits, ctx.clock + 1).silver, 30);
    assert.equal(store.mergeGuestToAccount(g, acc, ctx.clock + 2).merged, true);
    // PLAY_FIRST (docs/designs/play-first.md) changed this on purpose: the starter is once per player, so the guest's
    // 30 WB from its own quest_reward row do not arrive on an account already paid (one merge_cap row says so); no
    // second quest_reward row is written, and nothing new is minted.
    assert.equal(wallet(db, acc), accBefore);
    assert.deepEqual(db.prepare("SELECT note FROM econ_ledger WHERE holder = ? AND kind = 'merge_cap'").all(acc).map((r) => r.note),
      ['quest_reward nevadafit dropped 30']);
    assert.deepEqual(rowsOf(db, acc).map((r) => [r.silver_delta, r.counterparty]), [[30, null]]);
    assert.equal(store.grantDeed(acc, KEY, Q.xp, Q.credits, ctx.clock + 3).granted, false);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('a guest whose only ECON trace is a spent NevadaFIT reward still carries (grantMark), so its marker closes the account', async () => {
  const ctx = await startServer();
  try {
    const store = ctx.year.store;
    const db = store.db;
    const g = Number(store.createGuest('nf-spent').id);
    assert.equal(store.grantDeed(g, KEY, Q.xp, Q.credits, ctx.clock).silver, 30);
    store.tx(() => assert.equal(ctx.econ.store.spendInTx(g, 30, { note: 'test' }).ok, true));
    assert.equal(wallet(db, g), 0);
    const acc = Number(store.account('nf-acc-spent').id);
    const r = store.mergeGuestToAccount(g, acc, ctx.clock + 1);
    assert.equal(r.merged, true);
    assert.deepEqual(rowsOf(db, acc).map((x) => [x.silver_delta, x.counterparty]), [[0, g]], 'carrying merge wrote the marker');
    assert.notEqual(db.prepare('SELECT guest_merged_at FROM econ_wallet WHERE holder = ?').get(acc)?.guest_merged_at, null,
      'the merge was the account\'s one carrying merge');
    assert.deepEqual(ctx.econ.store.questReward(acc, NEVADAFIT_QUEST_ID, ctx.clock + 2), { ok: true, granted: false, silver: 0 });
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('client: the reward toast names the credit and the +30 WB together; no silver, no toast', async () => {
  // src/year/academics/index.js imports CSS through its UI modules: load .css as an empty module in this process
  const { register } = await import('node:module');
  register('data:text/javascript,' + encodeURIComponent("export async function load(url, c, next) { if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }; return next(url, c); }"));
  const { questSilverToast } = await import('../../src/year/academics/index.js');
  const frame = { t: 'year_reward', kind: 'quest', id: 'nevadafit', title: Q.title, xp: Q.xp, credits: 1, silver: 30 };
  assert.equal(questSilverToast(frame), 'NevadaFIT complete! +1 credit · +30 WB');
  assert.equal(questSilverToast({ ...frame, credits: 0 }), 'NevadaFIT complete! +30 WB');
  assert.equal(questSilverToast({ ...frame, credits: 2 }), 'NevadaFIT complete! +2 credits · +30 WB');
  assert.equal(questSilverToast({ ...frame, id: 'keck', title: 'Keck', silver: 5 }), 'Keck complete! +5 WB');
  assert.equal(questSilverToast({ ...frame, id: 'keck', title: '', silver: 5 }), 'Quest complete! +5 WB');
  for (const m of [{ ...frame, silver: undefined }, { ...frame, silver: 0 }, { ...frame, silver: -3 }, { ...frame, silver: 'x' }, { ...frame, kind: 'npc' }, null]) {
    assert.equal(questSilverToast(m), null, JSON.stringify(m));
  }
});
