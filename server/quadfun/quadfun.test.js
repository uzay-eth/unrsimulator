// Quad Attractions, server side (docs/designs/quad-attractions.md sections 3-5): the quadfun_* schema guard, the claw
// (cap, price, 100% bound keepsake, bag_full), food buffs (refreshed, never stacked; the churro's XP deed), busker tips
// (1..500, 2000 a Reno day), the economy's quadfun ledger kinds and invariants, merge / forget / the off-period sweep,
// and the wire (qf_cfg, actions, idempotent replay, rate and frame limits, the per-socket tip board with block masking,
// the group dance, and the hub's 'disabled' answer when the module is not attached). Real YEAR and economy stores on
// in-memory databases throughout; the wire tests use a small hub with the real YEAR and economy modules attached.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { openYearStore } from '../year/store.js';
import { openEconStore } from '../econ/store.js';
import { attachYear } from '../year/index.js';
import { loadYearCampus } from '../year/campus.js';
import { attachEcon } from '../econ/index.js';
import { adjust } from '../econ/admin.js';
import { startServer, client, sleep } from '../core/testkit.js';
import { COURSES, DEPARTMENTS, renoDayKey } from '../../shared/academics.js';
import { TASK_BONUS_PER_DAY, TASK_DWELL_MS, TASK_REWARD, itemById, slotCount } from '../../shared/econ.js';
import {
  BUSKER_DANCE_IDLE_MS, BUSKER_MASKED_NAME, BUSKER_TIP_DAILY_CAP, CLAW_COST, CLAW_DAILY_CAP, CLAW_PRIZES, FOOD_MENU,
  QF_TYPES_FALLBACK, foodById, foodStudyXpBonus, isClawItem,
} from '../../shared/quadfun.js';
import {
  QUADFUN_SCHEMA_ID, QUADFUN_SCHEMA_OBJECTS, QuadFunSchemaError, openQuadFunStore, quadFunSchemaStatus,
} from './store.js';
import { attachQuadFun, distToQuadFun, isQuadFunEnabled, quadFunWorldSpots } from './index.js';

const T0 = Date.UTC(2026, 11, 7, 17, 0, 0); // 09:00 Reno
const DAY = 86_400_000;
const MIN = 60_000;

/** A claw rng that answers from a script (then `rest`), counting its calls. */
function scriptRng(script = [], rest = 0) {
  const f = (n) => { f.calls++; assert.equal(n, 10000); return script.length ? script.shift() : rest; };
  f.calls = 0;
  return f;
}

/** Real YEAR + economy + quadfun stores on one in-memory database, with the quadfun hooks set on the economy. */
function stores({ rng = scriptRng(), hooks = true } = {}) {
  let clock = T0;
  const now = () => clock;
  const year = openYearStore({ file: ':memory:', now });
  const econ = openEconStore({ yearStore: year, now, rng: (n) => Math.floor(n / 2) });
  const qf = openQuadFunStore({ yearStore: year, now, rng });
  const h = qf.buildEconHooks();
  if (hooks) econ.setQuadFunHooks(h);
  const c = {
    year, econ, qf, db: year.db, hooks: h, now, rng,
    advance(ms) { clock += ms; },
    at(t) { clock = t; },
    acct: (pid) => Number(year.account(pid).id),
    guest: (tok) => Number(year.createGuest(tok).id),
    pay(holder, silver) { const r = econ.grant(holder, 'chest.book', 1, { ledgerKind: 'admin', silver, system: true, note: 'test' }); assert.equal(r.ok, true, JSON.stringify(r)); },
    wb: (holder) => Number(econ.stateOf(holder).silver),
    spend: (holder) => (o) => econ.quadfunSpendInTx(holder, o),
    claw(holder) { return year.tx(() => econ.withRequestInTx(holder, `qf_claw${String(++c.n).padStart(6, '0')}`, () => qf.clawPlayInTx(holder, { at: clock, spend: c.spend(holder) }))); },
    food(holder, id) { return year.tx(() => econ.withRequestInTx(holder, `qf_food${String(++c.n).padStart(6, '0')}`, () => qf.foodBuyInTx(holder, id, { at: clock, spend: c.spend(holder) }))); },
    tip(holder, amount) { return year.tx(() => econ.withRequestInTx(holder, `qf_tipx${String(++c.n).padStart(6, '0')}`, () => qf.tipInTx(holder, amount, { at: clock, spend: c.spend(holder) }))); },
    n: 0,
    items: (holder, kind) => year.db.prepare('SELECT * FROM econ_items WHERE holder = ? AND kind = ? ORDER BY id').all(holder, kind),
    rows: (table, holder) => year.db.prepare(`SELECT * FROM ${table} WHERE holder = ?`).all(holder),
    ledger: (holder, kind) => year.db.prepare('SELECT * FROM econ_ledger WHERE holder = ? AND kind = ? ORDER BY id').all(holder, kind),
    clean() {
      assert.deepEqual(econ.checkInvariants(), [], 'economy invariants');
      assert.deepEqual(qf.checkQuadFunInvariants(), [], 'quadfun invariants');
    },
  };
  return c;
}

/** A student with four courses and a claim() that walks, waits and claims the first open task. */
function student(c, pid) {
  const h = c.acct(pid);
  c.year.grantDeed(h, 'q:level', 5000, 0, c.now());
  assert.equal(c.year.declareDepartment(h, 'geology', 5, c.now()).ok, true);
  for (const d of DEPARTMENTS) {
    if (c.econ.stateOf(h).enrol.length >= 4) break;
    const next = COURSES.find((x) => x.deptId === d.id && !x.prereq);
    if (next) assert.equal(c.econ.enrol(h, next.id).ok, true, next.id);
  }
  const claim = () => {
    c.econ.fillTasks(h, c.now());
    const t = c.econ.openTasks(h)[0];
    assert.ok(t, 'an open task');
    c.econ.markArrived(h, t.seq, c.now());
    c.advance(TASK_DWELL_MS + 1);
    const caps = c.econ.taskCaps(h, c.now());
    if (caps.readyAt > c.now()) c.advance(caps.readyAt - c.now());
    return { seq: t.seq, r: c.econ.claimTask(h, t.seq, c.now()) };
  };
  return { h, claim };
}

const QF_TABLES = ['quadfun_claw_daily', 'quadfun_claw_collection', 'quadfun_buffs', 'quadfun_tips_daily'];

// ---- 1. schema guard ----------------------------------------------------------------------------------------------

test('schema: none creates quadfun-1, an exact match opens, anything else is refused with nothing written', () => {
  const year = openYearStore({ file: ':memory:', now: () => T0 });
  assert.equal(quadFunSchemaStatus(year.db).state, 'none');
  const s = openQuadFunStore({ yearStore: year });
  assert.equal(s.schemaId, QUADFUN_SCHEMA_ID);
  assert.deepEqual(quadFunSchemaStatus(year.db), { state: 'ok' });
  assert.deepEqual(QUADFUN_SCHEMA_OBJECTS, ['table:quadfun_buffs', 'table:quadfun_claw_collection', 'table:quadfun_claw_daily', 'table:quadfun_meta', 'table:quadfun_tips_daily']);
  assert.equal(year.db.prepare("SELECT v FROM quadfun_meta WHERE k = 'schema_version'").get().v, '1');
  // no display name is ever stored
  for (const t of QF_TABLES) {
    const cols = year.db.prepare(`SELECT name FROM pragma_table_info('${t}')`).all().map((r) => r.name);
    assert.equal(cols.some((n) => /name/i.test(n)), false, `${t}: ${cols}`);
  }
  openQuadFunStore({ yearStore: year }); // reopening an exact match works
  const y2 = openYearStore({ file: ':memory:', now: () => T0 });
  y2.db.exec('CREATE TABLE quadfun_extra (x INTEGER)');
  assert.throws(() => openQuadFunStore({ yearStore: y2 }), QuadFunSchemaError);
  assert.equal(y2.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'quadfun%'").get().n, 1, 'nothing written');
  const y3 = openYearStore({ file: ':memory:', now: () => T0 });
  openQuadFunStore({ yearStore: y3 });
  y3.db.prepare("UPDATE quadfun_meta SET v = 'quadfun-0' WHERE k = 'schema_id'").run();
  assert.throws(() => openQuadFunStore({ yearStore: y3 }), /schema_id quadfun-0/);
  const y4 = openYearStore({ file: ':memory:', now: () => T0 });
  openQuadFunStore({ yearStore: y4 });
  y4.db.exec('CREATE INDEX quadfun_buffs_exp ON quadfun_buffs(expires_at)');
  assert.throws(() => openQuadFunStore({ yearStore: y4 }), QuadFunSchemaError);
});

// ---- 2. the economy's quadfun sink -------------------------------------------------------------------------------

test('econ: quadfunSpendInTx writes one pure-sink row; refusals write nothing; the ledger kinds are known', () => {
  const c = stores();
  const h = c.acct('spend-1');
  const tx = (o) => c.year.tx(() => c.econ.quadfunSpendInTx(h, o));
  assert.equal(tx({ silver: 12, ledgerKind: 'quadfun_food', note: 'food:hot-cocoa' }).code, 'not_enough_silver');
  c.pay(h, 100);
  const bad = [
    { silver: 0, ledgerKind: 'quadfun_food' }, { silver: -5, ledgerKind: 'quadfun_tip' }, { silver: 5, ledgerKind: 'broom' },
    { silver: 5, ledgerKind: 'quadfun_tip', itemKind: 'plush.raven' }, { silver: 5, ledgerKind: 'quadfun_tip', qty: 1 },
    { silver: CLAW_COST, ledgerKind: 'quadfun_claw' }, { silver: CLAW_COST, ledgerKind: 'quadfun_claw', itemKind: 'chest.book' },
    { silver: 14, ledgerKind: 'quadfun_claw', itemKind: 'plush.raven' }, { silver: CLAW_COST, ledgerKind: 'quadfun_claw', itemKind: 'plush.raven', qty: 2 },
    { silver: CLAW_COST, ledgerKind: 'quadfun_claw', itemKind: 'plush.raven', bound: false }, { silver: 1.5, ledgerKind: 'quadfun_tip' },
  ];
  for (const o of bad) assert.equal(tx(o).code, 'bad_args', JSON.stringify(o));
  assert.equal(c.wb(h), 100);
  let r = tx({ silver: 7, ledgerKind: 'quadfun_tip', note: 'tip:x' });
  assert.equal(r.ok, true);
  r = tx({ silver: CLAW_COST, ledgerKind: 'quadfun_claw', itemKind: 'plush.raven', qty: 1, bound: true, note: 'n' });
  assert.equal(r.ok, true);
  assert.equal(c.wb(h), 100 - 7 - CLAW_COST);
  const plush = c.items(h, 'plush.raven');
  assert.equal(plush.length, 1);
  assert.deepEqual([Number(plush[0].bound), plush[0].place, Number(plush[0].qty)], [1, 'bag', 1]);
  const rows = c.db.prepare("SELECT kind, silver_delta, qty_delta, item_kind FROM econ_ledger WHERE holder = ? AND kind GLOB 'quadfun_*' ORDER BY id").all(h);
  assert.deepEqual(rows.map((x) => [x.kind, Number(x.silver_delta), Number(x.qty_delta), x.item_kind]),
    [['quadfun_tip', -7, 0, null], ['quadfun_claw', -CLAW_COST, 1, 'plush.raven']]);
  // a retired holder is refused
  const g = c.guest('spend-g');
  c.db.prepare('UPDATE holders SET merged_into = ? WHERE id = ?').run(h, g);
  assert.equal(c.year.tx(() => c.econ.quadfunSpendInTx(g, { silver: 1, ledgerKind: 'quadfun_tip' })).code, 'retired');
  c.db.prepare('UPDATE holders SET merged_into = NULL WHERE id = ?').run(g);
  c.clean();
});

test('econ: checkInvariants rejects a quadfun row that pays, moves an item it should not, or claws for another price', () => {
  for (const [kind, item, qty, silver] of [
    ['quadfun_tip', null, 0, 5], ['quadfun_food', null, 0, 0], ['quadfun_tip', 'plush.raven', 1, -5],
    ['quadfun_claw', 'plush.raven', 1, -14], ['quadfun_claw', 'chest.book', 1, -CLAW_COST], ['quadfun_claw', 'plush.raven', 2, -CLAW_COST],
  ]) {
    const c = stores();
    const h = c.acct('inv-1');
    c.pay(h, 100);
    c.year.tx(() => {
      c.db.prepare(`INSERT INTO econ_ledger (holder, at, kind, item_kind, qty_delta, silver_delta, dept_id, pass_delta)
        VALUES (?, ?, ?, ?, ?, ?, NULL, 0)`).run(h, T0, kind, item, qty, silver);
    });
    assert.ok(c.econ.checkInvariants().some((p) => p.type === 'quadfun_row'), `${kind} ${item} ${qty} ${silver}`);
  }
});

// ---- 3. claw ----------------------------------------------------------------------------------------------------------

test('claw: 15 WB per play, a bound keepsake every play, 10 plays a Reno day, the next day restocks', () => {
  const prizes = CLAW_PRIZES.map((p) => p.id);
  // a script that walks the table: the first roll of each prize
  let acc = 0;
  const script = CLAW_PRIZES.map((p) => { const r = acc; acc += p.weight; return r; });
  const c = stores({ rng: scriptRng([...script]) });
  const h = c.acct('claw-1');
  c.pay(h, 1000);
  const got = [];
  for (let i = 0; i < CLAW_DAILY_CAP; i++) {
    const r = c.claw(h);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.action, 'claw');
    assert.equal(r.silver, CLAW_COST);
    assert.equal(r.clawLeft, CLAW_DAILY_CAP - i - 1);
    assert.ok(isClawItem(r.prize));
    got.push(r.prize);
  }
  assert.deepEqual(got, prizes.slice(0, 10));
  assert.equal(c.wb(h), 1000 - 10 * CLAW_COST);
  const capped = c.claw(h);
  assert.deepEqual(capped, { ok: false, code: 'claw_cap', clawLeft: 0 });
  assert.equal(c.wb(h), 1000 - 10 * CLAW_COST, 'a refused play costs nothing');
  assert.equal(c.rng.calls, 10, 'a capped play does not roll');
  for (const kind of got) {
    const rows = c.items(h, kind);
    assert.equal(rows.length, 1, kind);
    assert.equal(Number(rows[0].bound), 1, `${kind} is bound`);
    assert.equal(itemById(kind).tradeable, false);
  }
  const st = c.qf.stateOf(h, c.now());
  assert.equal(st.clawLeft, 0);
  assert.deepEqual(st.collection, [...got].sort());
  const notes = c.ledger(h, 'quadfun_claw').map((r) => r.note);
  assert.equal(notes[0], `${renoDayKey(T0)}#1|${got[0]}`);
  assert.equal(notes[9], `${renoDayKey(T0)}#10|${got[9]}`);
  // the next Reno day
  c.advance(DAY);
  const r = c.claw(h);
  assert.equal(r.ok, true);
  assert.equal(r.clawLeft, CLAW_DAILY_CAP - 1);
  c.clean();
});

test('claw: not enough WB and a full Bag refuse before anything is written (no charge, no roll counted)', () => {
  const c = stores({ rng: scriptRng([], 9999) });
  const h = c.acct('claw-2');
  assert.equal(c.claw(h).code, 'not_enough_silver');
  c.pay(h, 14);
  assert.equal(c.claw(h).code, 'not_enough_silver');
  assert.equal(c.qf.clawTriesOn(h, renoDayKey(T0)), 0);
  c.pay(h, 100);
  // fill every Bag slot (the chest.book of each pay already takes one stack)
  const g = c.econ.grant(h, 'pet.raven', slotCount(1), { ledgerKind: 'admin', system: true });
  assert.equal(g.ok, true);
  const before = c.wb(h);
  const r = c.claw(h);
  assert.equal(r.code, 'bag_full');
  assert.equal(c.wb(h), before);
  assert.equal(c.qf.clawTriesOn(h, renoDayKey(T0)), 0);
  assert.equal(c.items(h, 'keychain.wolf-paw').length, 0);
  assert.equal(c.rows('quadfun_claw_collection', h).length, 0);
  c.clean();
});

test('claw: a stack with room takes the keepsake even with every slot used; never Pending', () => {
  const c = stores({ rng: scriptRng([], 9999) }); // always keychain.wolf-paw
  const h = c.acct('claw-3');
  c.pay(h, 200);
  assert.equal(c.claw(h).ok, true);
  const slotsUsed = c.db.prepare("SELECT COUNT(*) AS n FROM econ_items WHERE holder = ? AND place = 'bag'").get(h).n;
  c.econ.grant(h, 'pet.raven', slotCount(1) - slotsUsed, { ledgerKind: 'admin', system: true });
  const r = c.claw(h);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(Number(c.items(h, 'keychain.wolf-paw')[0].qty), 2);
  assert.equal(c.db.prepare("SELECT COUNT(*) AS n FROM econ_items WHERE holder = ? AND place = 'pending' AND kind = 'keychain.wolf-paw'").get(h).n, 0);
  c.clean();
});

// ---- 4. food ----------------------------------------------------------------------------------------------------------

test('food: a buff runs for its duration; a re-buy refreshes the timer and never stacks; each buy is a pure sink', () => {
  const c = stores();
  const h = c.acct('food-1');
  c.pay(h, 500);
  assert.equal(c.food(h, 'nope').code, 'bad_args');
  let r = c.food(h, 'churro');
  assert.deepEqual(r, { ok: true, action: 'food', itemId: 'churro', buff: { id: 'study_xp', expiresAt: T0 + 15 * MIN }, silver: 20 });
  assert.equal(c.qf.hasBuff(h, 'study_xp', T0 + 15 * MIN - 1), true);
  assert.equal(c.qf.hasBuff(h, 'study_xp', T0 + 15 * MIN), false);
  c.advance(10 * MIN);
  r = c.food(h, 'churro');
  assert.equal(r.buff.expiresAt, T0 + 25 * MIN, 'refreshed from now, not added');
  assert.equal(c.rows('quadfun_buffs', h).length, 1, 'one row per buff');
  for (const f of FOOD_MENU) assert.equal(c.food(h, f.id).ok, true);
  assert.deepEqual(c.qf.buffsOf(h, c.now()).map((b) => b.id), ['cider_glow', 'run_speed', 'study_xp', 'warm_hands']);
  assert.equal(c.rows('quadfun_buffs', h).length, 4);
  const spent = 20 + 20 + FOOD_MENU.reduce((n, f) => n + f.price, 0);
  assert.equal(c.wb(h), 500 - spent);
  for (const row of c.ledger(h, 'quadfun_food')) {
    assert.ok(Number(row.silver_delta) < 0);
    assert.equal(Number(row.qty_delta), 0);
    assert.equal(row.item_kind, null);
    assert.match(row.note, /^food:[a-z-]+$/);
  }
  // a refused buy writes no buff
  const p = c.acct('food-2');
  assert.equal(c.food(p, 'hot-cocoa').code, 'not_enough_silver');
  assert.equal(c.rows('quadfun_buffs', p).length, 0);
  c.clean();
});

test('food: the churro adds +5% study XP to a paid task claim, as an XP-only deed; no WB, no credits, never unpaid', () => {
  const c = stores();
  const { h, claim: claimOne } = student(c, 'xp-1');
  c.pay(h, 100);
  const deeds = () => c.db.prepare("SELECT deed_key, xp, credits FROM deeds WHERE holder = ? AND deed_key GLOB 'qf:*' ORDER BY deed_key").all(h);
  // no churro: no bonus
  let { r } = claimOne();
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.qfXp, undefined);
  assert.equal(deeds().length, 0);
  // churro on
  assert.equal(c.food(h, 'churro').ok, true);
  const wbBefore = c.wb(h);
  const paid = claimOne();
  assert.equal(paid.r.ok, true);
  assert.equal(paid.r.qfXp, foodStudyXpBonus(TASK_REWARD.xp));
  assert.deepEqual(deeds().map((d) => [d.deed_key, Number(d.xp), Number(d.credits)]), [[`qf:xp:t:${h}:${paid.seq}`, 1, 0]]);
  assert.equal(c.wb(h) - wbBefore, TASK_REWARD.silver, 'the task paid its own WB and nothing more');
  assert.equal(c.ledger(h, 'quadfun_food').length, 1);
  assert.equal(c.db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind GLOB 'quadfun_*' AND silver_delta > 0").get(h).n, 0);
  // the rest of the day's paid claims, then an unpaid one: no deed for the unpaid claim
  for (let i = 2; i < TASK_BONUS_PER_DAY; i++) assert.equal(claimOne().r.qfXp, 1);
  const unpaid = claimOne();
  assert.equal(unpaid.r.ok, true);
  assert.equal(unpaid.r.xp, 0, 'past the paid claims of the day');
  assert.equal(unpaid.r.qfXp, undefined);
  assert.equal(deeds().length, TASK_BONUS_PER_DAY - 1);
  // the buff runs out: nothing
  c.advance(20 * MIN);
  c.advance(DAY);
  const late = claimOne();
  assert.equal(late.r.ok, true);
  assert.equal(late.r.qfXp, undefined);
  c.clean();
});

test('hooks: a failing quadfun hook rolls back only its own writes and never the claim; an over-large XP ask is refused', () => {
  const c = stores();
  const { h, claim: claim0 } = student(c, 'hookfail-1');
  const claim = () => claim0().r;
  c.econ.setQuadFunHooks({
    onTaskClaimInTx(holderId, { grantXp }) {
      c.db.prepare("INSERT INTO quadfun_meta (k, v) VALUES ('hook_write', '1')").run();
      grantXp(1);
      throw new Error('boom');
    },
  });
  const r = claim();
  assert.equal(r.ok, true, 'the claim stands');
  assert.equal(r.qfXp, undefined);
  assert.equal(c.db.prepare("SELECT v FROM quadfun_meta WHERE k = 'hook_write'").get(), undefined, 'the hook write rolled back');
  assert.equal(c.db.prepare("SELECT COUNT(*) AS n FROM deeds WHERE holder = ? AND deed_key GLOB 'qf:*'").get(h).n, 0, 'its deed rolled back');
  assert.equal(c.ledger(h, 'task_reward').length, 1);
  // a hook asking for more than 5% (min 1) gets nothing; a second grant in one claim gets nothing
  const asks = [];
  c.econ.setQuadFunHooks({ onTaskClaimInTx(holderId, { grantXp }) { asks.push(grantXp(50), grantXp(1), grantXp(1)); } });
  const r2 = claim();
  assert.equal(r2.ok, true);
  assert.deepEqual(asks, [0, 1, 0]);
  assert.equal(r2.qfXp, 1);
  c.clean();
});

// ---- 5. tips ----------------------------------------------------------------------------------------------------------

test('tips: 1..500 WB, 2000 a Reno day, refused past the cap with nothing charged; a pure sink; the board orders by total', () => {
  const c = stores();
  const a = c.acct('tip-a');
  const b = c.acct('tip-b');
  c.pay(a, 5000);
  c.pay(b, 5000);
  for (const bad of [0, 501, 1.5, -1, '5']) assert.equal(c.tip(a, bad).code, 'bad_args');
  for (let i = 0; i < 4; i++) assert.equal(c.tip(a, 500).ok, true);
  const over = c.tip(a, 1);
  assert.deepEqual(over, { ok: false, code: 'tip_cap', left: 0, tippedToday: BUSKER_TIP_DAILY_CAP });
  assert.equal(c.wb(a), 5000 - BUSKER_TIP_DAILY_CAP);
  assert.equal(c.tip(b, 100).ok, true);
  c.advance(1000);
  const c2 = c.acct('tip-c');
  c.pay(c2, 200);
  assert.equal(c.tip(c2, 100).ok, true);
  const r = c.tip(b, 1900);
  assert.equal(r.code, 'bad_args', 'one tip is at most 500');
  assert.equal(c.tip(b, 500).ok, true);
  const day = renoDayKey(T0);
  assert.deepEqual(c.qf.boardRows(day), [{ holder: a, total: 2000 }, { holder: b, total: 600 }, { holder: c2, total: 100 }]);
  for (const row of c.ledger(a, 'quadfun_tip')) assert.deepEqual([Number(row.silver_delta), Number(row.qty_delta), row.item_kind, row.note], [-500, 0, null, `tip:${day}`]);
  // the next day: a fresh cap
  c.advance(DAY);
  assert.equal(c.tip(a, 500).ok, true);
  assert.equal(c.qf.stateOf(a, c.now()).tippedToday, 500);
  c.clean();
});

// ---- 6. merge, forget, sweep --------------------------------------------------------------------------------------

function seedRows(c, h, { tries = 0, tips = 0, buffs = {}, coll = {} } = {}) {
  const day = renoDayKey(c.now());
  c.year.tx(() => {
    if (tries) c.db.prepare('INSERT INTO quadfun_claw_daily (holder, day_key, tries) VALUES (?, ?, ?)').run(h, day, tries);
    if (tips) c.db.prepare('INSERT INTO quadfun_tips_daily (day_key, holder, total_wb, updated_at) VALUES (?, ?, ?, ?)').run(day, h, tips, c.now());
    for (const [id, exp] of Object.entries(buffs)) c.db.prepare('INSERT INTO quadfun_buffs (holder, buff_id, expires_at) VALUES (?, ?, ?)').run(h, id, exp);
    for (const [kind, n] of Object.entries(coll)) c.db.prepare('INSERT INTO quadfun_claw_collection (holder, item_kind, first_at, count) VALUES (?, ?, ?, ?)').run(h, kind, c.now(), n);
  });
}

test('merge (store): plays and tips sum and clamp to their caps, buffs take MAX and never stack, collections unite', () => {
  const c = stores();
  const g = c.guest('m-g');
  const a = c.acct('m-a');
  seedRows(c, g, { tries: 7, tips: 1500, buffs: { study_xp: T0 + 9 * MIN, run_speed: T0 + 2 * MIN }, coll: { 'plush.raven': 2, 'keychain.arch': 1 } });
  seedRows(c, a, { tries: 6, tips: 1000, buffs: { study_xp: T0 + 5 * MIN, run_speed: T0 + 4 * MIN }, coll: { 'plush.raven': 3 } });
  assert.deepEqual(c.year.tx(() => c.qf.mergeInTx(g, a)), { ok: true });
  const day = renoDayKey(T0);
  assert.equal(c.qf.clawTriesOn(a, day), CLAW_DAILY_CAP);
  assert.equal(c.qf.tippedOn(a, day), BUSKER_TIP_DAILY_CAP);
  assert.deepEqual(c.qf.buffsOf(a, T0).map((b) => [b.id, b.expiresAt]), [['run_speed', T0 + 4 * MIN], ['study_xp', T0 + 9 * MIN]]);
  assert.deepEqual(c.rows('quadfun_claw_collection', a).map((r) => [r.item_kind, Number(r.count)]).sort(), [['keychain.arch', 1], ['plush.raven', 5]]);
  for (const t of QF_TABLES) assert.equal(c.rows(t, g).length, 0, `${t}: the guest's rows are gone`);
  // a small merge stays small
  const g2 = c.guest('m-g2');
  const a2 = c.acct('m-a2');
  seedRows(c, g2, { tries: 2, tips: 50 });
  c.year.tx(() => c.qf.mergeInTx(g2, a2));
  assert.equal(c.qf.clawTriesOn(a2, day), 2);
  assert.equal(c.qf.tippedOn(a2, day), 50);
  assert.equal(c.year.tx(() => c.qf.mergeInTx(a2, a2)).code, 'bad_args');
});

test('merge (economy): the real guest-to-account merge moves the rows through the hook (carried, dropped and empty)', () => {
  const c = stores({ rng: scriptRng([], 2000) }); // plush.wolf-pup
  const run = (g, a) => c.year.tx(() => {
    c.db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(a, c.now(), g);
    return c.econ.mergeInTx(g, a, c.now());
  });
  // carried: the guest has WB and keepsakes
  const g = c.guest('me-g');
  const a = c.acct('me-a');
  c.pay(g, 200);
  assert.equal(c.claw(g).ok, true);
  assert.equal(c.food(g, 'churro').ok, true);
  assert.equal(c.tip(g, 50).ok, true);
  let r = run(g, a);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.carried, true);
  const day = renoDayKey(T0);
  assert.equal(c.qf.clawTriesOn(a, day), 1);
  assert.equal(c.qf.tippedOn(a, day), 50);
  assert.equal(c.qf.hasBuff(a, 'study_xp', c.now()), true);
  assert.deepEqual(c.qf.collectionOf(a), ['plush.wolf-pup']);
  assert.equal(Number(c.items(a, 'plush.wolf-pup')[0].bound), 1, 'the keepsake arrives bound');
  for (const t of QF_TABLES) assert.equal(c.rows(t, g).length, 0);
  c.clean();
  // dropped: a second guest into the same account
  const g2 = c.guest('me-g2');
  c.pay(g2, 100);
  assert.equal(c.tip(g2, 30).ok, true);
  r = run(g2, a);
  assert.equal(r.dropped, true);
  assert.equal(c.qf.tippedOn(a, day), 80);
  for (const t of QF_TABLES) assert.equal(c.rows(t, g2).length, 0);
  // empty: a guest with nothing in the economy but a buff row
  const g3 = c.guest('me-g3');
  const a3 = c.acct('me-a3');
  seedRows(c, g3, { buffs: { cider_glow: c.now() + MIN } });
  r = run(g3, a3);
  assert.equal(r.carried, false);
  assert.equal(r.dropped, false);
  assert.equal(c.qf.hasBuff(a3, 'cider_glow', c.now()), true);
  c.clean();
});

test('forget: every quadfun row of the holder goes, through the economy forget and through the hook', () => {
  const c = stores();
  const a = c.acct('f-a');
  c.pay(a, 300);
  assert.equal(c.claw(a).ok, true);
  assert.equal(c.food(a, 'hot-cocoa').ok, true);
  assert.equal(c.tip(a, 5).ok, true);
  for (const t of QF_TABLES) assert.equal(c.rows(t, a).length, 1, t);
  c.year.tx(() => c.econ.forgetInTx(a));
  for (const t of QF_TABLES) assert.equal(c.rows(t, a).length, 0, t);
  const b = c.acct('f-b');
  seedRows(c, b, { tries: 1, tips: 5, buffs: { warm_hands: c.now() + MIN }, coll: { 'keychain.arch': 1 } });
  assert.equal(c.year.tx(() => c.hooks.onForgetInTx(b)), 4);
});

test('sweep: off-period merges replay along merged_into, orphans go, expired buffs and old days are pruned', () => {
  const c = stores({ hooks: false }); // QUAD_FUN off while the merges happen: no hook
  const a = c.acct('s-a');
  const g1 = c.guest('s-g1');
  const g2 = c.guest('s-g2');
  seedRows(c, g1, { tries: 3, tips: 100, buffs: { study_xp: T0 + 10 * MIN }, coll: { 'plush.raven': 1 } });
  seedRows(c, g2, { tries: 9 });
  seedRows(c, a, { tries: 2 });
  // g2 merged into g1 (a chain), g1 into a; the economy ran the merges without the quadfun hook
  c.year.tx(() => {
    c.db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(a, c.now(), g1);
    c.econ.mergeInTx(g1, a, c.now());
  });
  c.db.prepare('UPDATE holders SET merged_into = ? WHERE id = ?').run(g1, g2);
  const problems = c.qf.checkQuadFunInvariants();
  assert.ok(problems.some((p) => p.code === 'qf_holder_retired' && p.holder === g1), JSON.stringify(problems));
  // an orphan, an expired buff, an old day
  c.year.tx(() => {
    c.db.prepare('INSERT INTO quadfun_buffs (holder, buff_id, expires_at) VALUES (99999, ?, ?)').run('run_speed', T0 + DAY);
    c.db.prepare('INSERT INTO quadfun_buffs (holder, buff_id, expires_at) VALUES (?, ?, ?)').run(a, 'warm_hands', T0 - 1);
    c.db.prepare('INSERT INTO quadfun_claw_daily (holder, day_key, tries) VALUES (?, ?, 4)').run(a, renoDayKey(T0 - 15 * DAY));
    c.db.prepare('INSERT INTO quadfun_tips_daily (day_key, holder, total_wb, updated_at) VALUES (?, ?, 5, 0)').run(renoDayKey(T0 - 20 * DAY), a);
    c.db.prepare('INSERT INTO quadfun_claw_daily (holder, day_key, tries) VALUES (?, ?, 4)').run(a, renoDayKey(T0 - 13 * DAY));
  });
  const r = c.qf.sweepAndReplay(c.now());
  assert.equal(r.replayed, 2);
  assert.equal(r.orphans, 1);
  assert.equal(r.buffs, 1);
  assert.equal(r.daily, 2);
  const day = renoDayKey(T0);
  assert.equal(c.qf.clawTriesOn(a, day), CLAW_DAILY_CAP, '2 + 3 + 9, clamped');
  assert.equal(c.qf.tippedOn(a, day), 100);
  assert.equal(c.qf.hasBuff(a, 'study_xp', c.now()), true);
  assert.deepEqual(c.qf.collectionOf(a), ['plush.raven']);
  assert.equal(c.qf.clawTriesOn(a, renoDayKey(T0 - 13 * DAY)), 4, 'inside the 14 days: kept');
  for (const t of QF_TABLES) { assert.equal(c.rows(t, g1).length, 0); assert.equal(c.rows(t, g2).length, 0); }
  assert.deepEqual(c.qf.checkQuadFunInvariants(), []);
  assert.deepEqual(c.econ.checkInvariants(), []);
  // a deleted holder's rows (forgotten while off) go; never on a database with no holders
  const y = openYearStore({ file: ':memory:', now: () => T0 });
  const s = openQuadFunStore({ yearStore: y });
  y.db.prepare('INSERT INTO quadfun_buffs (holder, buff_id, expires_at) VALUES (5, ?, ?)').run('run_speed', T0 + DAY);
  assert.equal(s.sweepAndReplay(T0).orphans, 0);
  assert.ok(s.checkQuadFunInvariants().some((p) => p.code === 'qf_holder_gone'));
});

test('invariants: out-of-range plays and tips, unknown buffs and keepsakes are reported', () => {
  const c = stores();
  const a = c.acct('i-a');
  const day = renoDayKey(T0);
  c.year.tx(() => {
    c.db.prepare('INSERT INTO quadfun_claw_daily (holder, day_key, tries) VALUES (?, ?, ?)').run(a, day, CLAW_DAILY_CAP + 1);
    c.db.prepare('INSERT INTO quadfun_tips_daily (day_key, holder, total_wb, updated_at) VALUES (?, ?, ?, 0)').run(day, a, BUSKER_TIP_DAILY_CAP + 1);
    c.db.prepare('INSERT INTO quadfun_buffs (holder, buff_id, expires_at) VALUES (?, ?, 0)').run(a, 'fly_mode');
    c.db.prepare('INSERT INTO quadfun_claw_collection (holder, item_kind, first_at, count) VALUES (?, ?, 0, 1)').run(a, 'chest.book');
  });
  const codes = c.qf.checkQuadFunInvariants().map((p) => p.code).sort();
  assert.deepEqual(codes, ['qf_buff_id', 'qf_claw_tries', 'qf_collection', 'qf_tip_total']);
});

// ---- the wire: real YEAR and economy modules behind a small hub -----------------------------------------------------

const campus = loadYearCampus();

function chatStub() {
  const blocks = new Set();
  const accounts = new Map();
  return {
    blocks, accounts,
    accountStatus: () => 'live', deletedPids: () => [], activeSanction: () => null,
    q: {
      blockHas: { get: (owner, target) => (blocks.has(`${owner}>${target}`) ? { x: 1 } : undefined) },
      blockList: { all: () => [] },
      accByPid: { get: (pid) => (accounts.has(pid) ? { pid, name: accounts.get(pid), deleted: null } : undefined) },
    },
    close() {},
  };
}

function world({ env = { QUAD_FUN: '1' }, rng = scriptRng([], 0), qf = true, profErrands = false, chat = chatStub() } = {}) {
  const joins = new Set();
  const ticks = new Set();
  const exprs = new Set();
  const leaves = new Set();
  const logs = [];
  let t = T0;
  const hub = {
    conns: new Map(), bots: new Map(), stats: { msgsIn: 0, bytesIn: 0 }, now: () => t,
    auth: { canStudy: () => true, onChange: () => () => {}, hasUnrWelcomePending: () => false, redeemUnrWelcome: () => false },
    log: (ev, data) => logs.push({ ev, ...data }),
    onJoin(fn) { joins.add(fn); return () => joins.delete(fn); },
    onTick(fn) { ticks.add(fn); return () => ticks.delete(fn); },
    onExpression(fn) { exprs.add(fn); return () => exprs.delete(fn); },
    onLeave(fn) { leaves.add(fn); return () => leaves.delete(fn); },
    send(conn, msg) { conn.inbox.push(JSON.parse(JSON.stringify(msg))); return true; }, broadcast() {}, setLook() {},
    entity(id) { return hub.conns.get(id) || hub.bots.get(id) || null; }, isAmbient: () => false,
  };
  const y = attachYear(hub, { YEAR_ENABLED: '1', NO_DAILY_CAP: '1' }, { force: true, dbFile: ':memory:', campus, now: () => t });
  const e = attachEcon(hub, { ECON_MARKET: '0', ECON_ENABLED: '1', ECON_BOOK_GATE: '0' }, { chatStore: chat, now: () => t, heldRetryMs: 1e9 });
  const at = { claw: true, truck: true, busker: true };
  const q = qf ? attachQuadFun(hub, env, { now: () => t, rng, chatStore: chat, profErrands, atSpot: (conn, id) => at[id] === true }) : null;
  let n = 0;
  const w = {
    hub, y, e, q, chat, logs, db: y.store.db, at,
    get t() { return t; },
    pass(ms) { t += ms; for (const fn of [...ticks]) fn(t); },
    holder: (pid) => Number(y.store.account(pid).id),
    pay(pid, silver) { const r = adjust(y.store, e.store, w.holder(pid), { silver }, 'test'); assert.equal(r.ok, true, JSON.stringify(r)); },
    wb: (pid) => Number(e.store.stateOf(w.holder(pid)).silver),
    emote(c, em) { for (const fn of [...exprs]) fn(c, { t: 'em', e: em }); },
    tab(pid, id = `tab-${++n}`, name = pid || `Guest ${n}`) {
      const ws = new EventEmitter(); ws.readyState = 1;
      const hubSaw = [];
      const c = {
        id, ws, inbox: [], hubSaw, account: pid ? { pid, displayName: pid } : null, name, meta: {}, phase: 'live',
        ready: true, level: 1, mv: {}, pos: { x: 0, y: 0, z: 0 }, buckets: { '*': { take: () => true } }, known: new Set(),
        onMsg(data) { hubSaw.push(String(data)); },
      };
      ws.on('message', c.onMsg); hub.conns.set(c.id, c); for (const fn of [...joins]) fn(c);
      c.frame = (m) => ws.emit('message', Buffer.from(typeof m === 'string' ? m : JSON.stringify(m)), false);
      c.act = (m) => { t += 300; c.frame(m); };
      c.of = (type) => c.inbox.filter((m) => m.t === type);
      c.last = (type) => c.of(type).at(-1);
      c.result = (req) => c.of('qf_result').filter((m) => m.req === req).at(-1);
      c.frame({ t: 'year_hello' });
      c.frame({ t: 'econ_hello' });
      return c;
    },
    close(c) { c.ws.readyState = 3; hub.conns.delete(c.id); c.ws.emit('close'); for (const fn of [...leaves]) fn(c); },
    end() { q?.close(); e.close(); y.close(); },
  };
  return w;
}

let reqN = 0;
const rid = () => `req-${String(++reqN).padStart(6, '0')}`;

test('wire: off by default; qf_cfg on join with profErrands; unknown qf_* answered here and never passed to the hub', () => {
  assert.equal(isQuadFunEnabled({}), false);
  assert.equal(isQuadFunEnabled({ QUAD_FUN: '1' }), true);
  const off = world({ env: {} });
  try {
    assert.equal(off.q.on, false);
    const c = off.tab('off-1');
    assert.equal(c.of('qf_cfg').length, 0, 'a quadfun-off server says nothing');
    assert.equal(off.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'quadfun\\_%' ESCAPE '\\'").get().n, 0, 'no tables');
  } finally { off.end(); }

  for (const profErrands of [false, true]) {
    const w = world({ profErrands });
    try {
      assert.equal(w.q.on, true);
      assert.equal(w.hub.quadfun, w.q);
      const c = w.tab(`wire-${profErrands}`);
      assert.deepEqual(c.of('qf_cfg'), [{ t: 'qf_cfg', on: true, v: 1, profErrands }]);
      c.act({ t: 'qf_explode', req: 'abcdefgh1' });
      assert.equal(c.last('qf_result').code, 'bad_args');
      c.act({ t: 'qf_hello' });
      const st = c.last('qf_state');
      assert.equal(st.ok, true);
      assert.deepEqual({ clawLeft: st.clawLeft, clawCap: st.clawCap, clawCost: st.clawCost, tippedToday: st.tippedToday, tipDailyCap: st.tipDailyCap, profErrands: st.profErrands },
        { clawLeft: 10, clawCap: 10, clawCost: 15, tippedToday: 0, tipDailyCap: 2000, profErrands });
      assert.deepEqual(st.collection, []);
      assert.deepEqual(st.buffs, []);
      assert.deepEqual(st.board, []);
      assert.deepEqual(st.dance, { bpm: 108, epochMs: w.q.epochMs, dancers: [] });
      assert.deepEqual(c.last('qf_dance'), { t: 'qf_dance', bpm: 108, epochMs: w.q.epochMs, dancers: [] });
      // a frame over 512 bytes, and a malformed one
      c.act({ t: 'qf_claw', req: 'abcdefgh2', pad: 'y'.repeat(600) });
      assert.equal(c.result('abcdefgh2').code, 'bad_args');
      c.act('{"t":"qf_claw", nope');
      assert.equal(c.hubSaw.filter((s) => s.includes('"qf_')).length, 1, 'only the unparseable frame went on to the hub');
      // the per-holder rate: burst 8, then refused
      for (let i = 0; i < 12; i++) c.frame({ t: 'qf_tip', req: `ratereq-${String(i).padStart(3, '0')}`, amount: 1 });
      const codes = c.of('qf_result').filter((m) => m.req?.startsWith('ratereq-')).map((m) => m.ok || m.code);
      assert.ok(codes.includes('rate'), JSON.stringify(codes));
    } finally { w.end(); }
  }
});

test('wire: claw at the machine; not_at_place; a resent req replays without a second charge; the qf: prefix', () => {
  const w = world({ rng: scriptRng([], 600) }); // wear.hat.claw-propeller
  try {
    const c = w.tab('claw-w');
    c.act({ t: 'qf_hello' });
    let req = rid();
    c.act({ t: 'qf_claw', req });
    assert.equal(c.result(req).code, 'not_enough_silver');
    w.pay('claw-w', 100);
    w.at.claw = false;
    req = rid();
    c.act({ t: 'qf_claw', req });
    assert.equal(c.result(req).code, 'not_at_place');
    assert.equal(w.wb('claw-w'), 100);
    w.at.claw = true;
    req = rid();
    c.act({ t: 'qf_claw', req });
    const ok = c.result(req);
    assert.deepEqual({ action: ok.action, ok: ok.ok, prize: ok.prize, silver: ok.silver, clawLeft: ok.clawLeft },
      { action: 'claw', ok: true, prize: 'wear.hat.claw-propeller', silver: 15, clawLeft: 9 });
    assert.equal(w.wb('claw-w'), 85);
    assert.equal(c.last('qf_state').clawLeft, 9);
    assert.deepEqual(c.last('qf_state').collection, ['wear.hat.claw-propeller']);
    c.act({ t: 'qf_claw', req });
    assert.equal(c.result(req).prize, 'wear.hat.claw-propeller', 'the stored answer');
    assert.equal(w.wb('claw-w'), 85, 'no second charge');
    // the same id under the client prefix is the same request
    c.act({ t: 'qf_claw', req: `qf:${req}` });
    assert.equal(w.wb('claw-w'), 85);
    // a stored answer of another action under the id is not reused
    c.act({ t: 'qf_tip', req, amount: 5 });
    assert.equal(c.result(req).code, 'bad_args');
    assert.equal(w.wb('claw-w'), 85);
    assert.equal(w.db.prepare("SELECT COUNT(*) AS n FROM econ_requests WHERE req_id = ?").get(`qf_${req}`).n, 1);
    assert.deepEqual(w.e.store.checkInvariants(), []);
    assert.deepEqual(w.q.store.checkQuadFunInvariants(), []);
  } finally { w.end(); }
});

test('wire: food and tips; a held economy refuses quadfun_off; the hub sees no qf_ frame', () => {
  const w = world();
  try {
    const c = w.tab('ft-w');
    c.act({ t: 'qf_hello' });
    w.pay('ft-w', 1000);
    let req = rid();
    c.act({ t: 'qf_food', req, itemId: 'nope' });
    assert.equal(c.result(req).code, 'bad_args');
    w.at.truck = false;
    req = rid();
    c.act({ t: 'qf_food', req, itemId: 'churro' });
    assert.equal(c.result(req).code, 'not_at_place');
    w.at.truck = true;
    req = rid();
    c.act({ t: 'qf_food', req, itemId: 'street-tacos' });
    const f = c.result(req);
    assert.equal(f.ok, true);
    assert.deepEqual(f.buff, { id: 'run_speed', expiresAt: w.t + foodById('street-tacos').durationMs });
    assert.deepEqual(c.last('qf_state').buffs, [f.buff]);
    req = rid();
    c.act({ t: 'qf_tip', req, amount: 501 });
    assert.equal(c.result(req).code, 'bad_args');
    req = rid();
    c.act({ t: 'qf_tip', req, amount: 50 });
    assert.deepEqual([c.result(req).ok, c.result(req).amount, c.result(req).tippedToday], [true, 50, 50]);
    assert.equal(w.wb('ft-w'), 1000 - 18 - 50);
    assert.deepEqual(c.last('qf_board').board, [{ rank: 1, name: 'ft-w', total: 50 }]);
    // held: refused, nothing charged
    w.hub.econHeld = { stop() {} };
    w.pass(5000);
    assert.equal(c.last('qf_cfg').on, false);
    req = rid();
    c.act({ t: 'qf_tip', req, amount: 5 });
    assert.equal(c.result(req).code, 'quadfun_off');
    assert.equal(w.e.runQuadFunRequest(c, 'abcdefgh99', () => assert.fail()).result.code, 'quadfun_off');
    w.hub.econHeld = null;
    w.pass(5000);
    assert.equal(c.last('qf_cfg').on, true);
    assert.equal(w.wb('ft-w'), 1000 - 18 - 50);
    assert.equal(c.hubSaw.filter((s) => s.includes('"qf_')).length, 0);
  } finally { w.hub.econHeld = null; w.end(); }
});

test('wire: the tip board is rendered per socket: a blocked or unknown tipper is masked, names are live', () => {
  const w = world();
  try {
    const tipper = w.tab('tipper-a', undefined, 'Wolfie');
    const viewer = w.tab('viewer-b');
    const guest = w.tab(null);
    for (const c of [tipper, viewer, guest]) c.act({ t: 'qf_hello' });
    w.pay('tipper-a', 1000);
    const req = rid();
    tipper.act({ t: 'qf_tip', req, amount: 100 });
    assert.equal(tipper.result(req).ok, true);
    assert.deepEqual(viewer.last('qf_board').board, [{ rank: 1, name: 'Wolfie', total: 100 }]);
    assert.deepEqual(guest.last('qf_board').board, [{ rank: 1, name: 'Wolfie', total: 100 }]);
    // viewer blocks the tipper: masked for the viewer only
    w.chat.blocks.add('viewer-b>tipper-a');
    w.pass(5000);
    assert.deepEqual(viewer.last('qf_board').board, [{ rank: 1, name: BUSKER_MASKED_NAME, total: 100 }]);
    assert.equal(guest.last('qf_board').board[0].name, 'Wolfie');
    assert.equal(tipper.last('qf_board').board[0].name, 'Wolfie');
    // a guest viewer's own block list (on its socket)
    guest.meta.s2 = { guestBlocks: new Set(['tipper-a']) };
    w.pass(5000);
    assert.equal(guest.last('qf_board').board[0].name, BUSKER_MASKED_NAME);
    // the tipper goes offline: the account's stored name (chat) when there is one, else masked
    w.close(tipper);
    w.chat.blocks.clear();
    guest.meta.s2 = {};
    w.pass(5000);
    assert.equal(viewer.last('qf_board').board[0].name, BUSKER_MASKED_NAME, 'no live tab, no stored name: masked');
    w.chat.accounts.set('tipper-a', 'Wolfie Stored');
    w.pass(5000);
    assert.equal(viewer.last('qf_board').board[0].name, 'Wolfie Stored');
    // an unreadable block list fails closed for a signed-in viewer
    const q0 = w.chat.q.blockHas;
    w.chat.q.blockHas = { get: () => { throw new Error('locked'); } };
    w.pass(5000);
    assert.equal(viewer.last('qf_board').board[0].name, BUSKER_MASKED_NAME);
    w.chat.q.blockHas = q0;
    // no name is ever stored
    const cols = w.db.prepare("SELECT name FROM pragma_table_info('quadfun_tips_daily')").all().map((r) => r.name);
    assert.deepEqual(cols.sort(), ['day_key', 'holder', 'total_wb', 'updated_at']);
  } finally { w.end(); }
});

test('wire: the group dance: a dance emote or qf_dance_join within 10 m joins; ids only; leave on emote, distance, idle, close', () => {
  const w = world();
  try {
    const [bx, bz] = [w.q._internals.spots.get('busker')[0].x, w.q._internals.spots.get('busker')[0].z];
    assert.ok(Number.isFinite(bx) && Number.isFinite(bz), 'the busker has a place in the world');
    const a = w.tab('dance-a');
    const b = w.tab('dance-b');
    const far = w.tab('dance-far');
    for (const c of [a, b, far]) c.act({ t: 'qf_hello' });
    a.pos = { x: bx + 3, y: 0, z: bz };
    b.pos = { x: bx, y: 0, z: bz - 9 };
    far.pos = { x: bx + 30, y: 0, z: bz };
    w.emote(a, 'dance');
    assert.deepEqual(b.last('qf_dance').dancers, [{ id: a.id }]);
    w.emote(far, 'dance');
    assert.deepEqual(b.last('qf_dance').dancers, [{ id: a.id }], 'too far: not joined');
    b.act({ t: 'qf_dance_join', active: true });
    const frame = a.last('qf_dance');
    assert.deepEqual(frame.dancers, [{ id: a.id }, { id: b.id }].sort((x, y) => (x.id < y.id ? -1 : 1)));
    assert.deepEqual(Object.keys(frame).sort(), ['bpm', 'dancers', 'epochMs', 't']);
    for (const d of frame.dancers) assert.deepEqual(Object.keys(d), ['id'], 'connection ids only');
    // another emote leaves
    w.emote(b, 'wave');
    assert.deepEqual(a.last('qf_dance').dancers, [{ id: a.id }]);
    // moving past 12 m leaves
    w.emote(b, 'dance');
    b.pos = { x: bx, y: 0, z: bz - 12.5 };
    w.pass(600);
    assert.deepEqual(a.last('qf_dance').dancers, [{ id: a.id }]);
    // idle 35 s leaves; a dance emote again keeps one in
    w.pass(BUSKER_DANCE_IDLE_MS - 5000);
    w.emote(a, 'dance');
    w.pass(10000);
    assert.deepEqual(far.last('qf_dance').dancers, [{ id: a.id }]);
    w.pass(BUSKER_DANCE_IDLE_MS);
    assert.deepEqual(far.last('qf_dance').dancers, []);
    // qf_dance_join false leaves; a close leaves
    a.act({ t: 'qf_dance_join', active: true });
    assert.deepEqual(far.last('qf_dance').dancers, [{ id: a.id }]);
    a.act({ t: 'qf_dance_join', active: false });
    assert.deepEqual(far.last('qf_dance').dancers, []);
    a.act({ t: 'qf_dance_join', active: true });
    w.close(a);
    assert.deepEqual(far.last('qf_dance').dancers, []);
    // a bad active value is ignored; the join rate is 4/s, burst 6
    const before = far.of('qf_dance').length;
    b.pos = { x: bx, y: 0, z: bz };
    b.act({ t: 'qf_dance_join', active: 'yes' });
    assert.equal(far.of('qf_dance').length, before);
    for (let i = 0; i < 10; i++) { b.frame({ t: 'qf_dance_join', active: i % 2 === 0 }); }
    assert.ok(far.of('qf_dance').length - before <= 6, 'rate limited');
    assert.ok(w.q.stats.rate > 0);
  } finally { w.end(); }
});

test('wire: a refused schema keeps the attractions closed: cfg off, actions quadfun_off, nothing written', () => {
  const w = world({ qf: false });
  try {
    w.db.exec('CREATE TABLE quadfun_buffs (x INTEGER)');
    const q = attachQuadFun(w.hub, { QUAD_FUN: '1' }, { now: () => w.t });
    const c = w.tab('refused-1');
    assert.equal(q.on, false);
    assert.equal(q.refused, true);
    assert.deepEqual(c.last('qf_cfg'), { t: 'qf_cfg', on: false, v: 1, profErrands: false });
    const req = rid();
    c.act({ t: 'qf_tip', req, amount: 5 });
    assert.equal(c.result(req).code, 'quadfun_off');
    assert.equal(c.hubSaw.filter((s) => s.includes('"qf_')).length, 0);
    q.close();
  } finally { w.end(); }
});

test('wire: close unwraps every socket and tells it qf_cfg off', () => {
  const w = world();
  const c = w.tab('close-1');
  w.q.close();
  assert.deepEqual(c.last('qf_cfg'), { t: 'qf_cfg', on: false, v: 1, profErrands: false });
  c.frame({ t: 'qf_hello' });
  assert.equal(c.hubSaw.filter((s) => s.includes('"qf_hello"')).length, 1, 'after close the hub sees it');
  assert.equal(w.hub.quadfun, null);
  w.end();
});

test('geometry: the server accepts either place of the kiosks, within 16 m', () => {
  const w = world();
  try {
    const spots = w.q._internals.spots;
    assert.equal(spots.get('claw').length, 2);
    assert.equal(spots.get('photo').length, 2);
    assert.equal(spots.get('truck').length, 1);
    assert.equal(spots.get('busker').length, 1);
    const [p, f] = spots.get('claw');
    assert.equal(distToQuadFun(spots, 'claw', p.x, p.z), 0);
    assert.equal(distToQuadFun(spots, 'claw', f.x, f.z), 0);
    assert.ok(distToQuadFun(spots, 'claw', p.x + 15.9, p.z) <= 16);
    assert.ok(distToQuadFun(spots, 'claw', p.x + 400, p.z) > 16);
    assert.equal(distToQuadFun(spots, 'nope', p.x, p.z), Infinity);
    assert.equal(distToQuadFun(spots, 'claw', NaN, 0), Infinity);
    assert.deepEqual([...quadFunWorldSpots(null).values()].map((v) => v.length), [0, 0, 0, 0], 'no lawn, no places');
  } finally { w.end(); }
});

test('hub: without the quadfun module every qf_* client frame is answered disabled, never a violation', async (t) => {
  const srv = await startServer(t);
  const c = client(srv);
  await c.welcome;
  for (const ty of QF_TYPES_FALLBACK) {
    c.send({ t: ty, req: 'abcdefgh1', amount: 5, itemId: 'churro', active: true });
    await c.next((f) => f.t === 'err' && f.code === 'disabled' && f.m === ty);
  }
  await sleep(50);
  assert.equal(c.closed, null, 'disabled is not a violation');
  const conn = [...srv.hub.conns.values()][0];
  assert.ok(!(conn.vscore > 0), `violation score ${conn.vscore}`);
});
