// The Broom Master's server (docs/designs/broom-master.md, sections 4 to 6 and the test plan of section 11), on the
// real YEAR and economy modules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STEPS, WOODS, attemptOf, priceOf } from '../../shared/broom.js';
import { CFG_CHECK_MS, HOLDER_CHECK_MS, SWEEP_MS, attachBroom, isBroomUpgradesEnabled } from './index.js';
import { BROOM_SCHEMA_ID, BroomSchemaError, broomSchemaStatus, openBroomStore } from './store.js';
import { rid, world } from './testkit.js';

const UP = 0;       // r1 = 0 always goes up
const MISS = 9999;  // r1 = 9999 always misses (no step reaches 100% without patience at +1 and above)
const DROP = 0;     // r2 = 0 drops where a step can drop
const STAY = 9999;  // r2 = 9999 never drops

/** A signed-in tab with Wolf Bucks and finds, the Master attached. */
function setup({ wb = 5000, finds = { cone: 99, leaf: 99, pebble: 99, crane: 99, feather: 99, lens: 99, compass: 99, postcard: 99 }, rolls = [], pid = 'p-ada', ...opts } = {}) {
  const w = world({ rolls, ...opts });
  w.account(pid);
  w.master();
  const c = w.tab(pid);
  if (wb) w.pay(pid, wb);
  for (const [k, n] of Object.entries(finds)) w.finds(pid, k, n);
  c.frame({ t: 'broom_hello' });
  return { w, c, pid };
}
const press = (c, wood, lv, fails, kind, req = rid()) => { c.act({ t: 'broom_up', req, wood, lv, fails, kind }); return c.result(req); };

test('the switch: off unless BROOM_UPGRADES=1; off attaches nothing and creates no table', () => {
  assert.equal(isBroomUpgradesEnabled({}), false);
  assert.equal(isBroomUpgradesEnabled({ BROOM_UPGRADES: '0' }), false);
  assert.equal(isBroomUpgradesEnabled({ BROOM_UPGRADES: '1' }), true);
  const w = world();
  try {
    assert.equal(attachBroom(w.hub, {}), null);
    assert.equal(w.hub.broom, undefined);
    const c = w.tab(w.account('p-off') && 'p-off');
    c.frame({ t: 'broom_hello' });
    assert.equal(c.inbox.filter((m) => String(m.t).startsWith('broom_')).length, 0, 'no broom frame is answered');
    assert.equal(w.hasTables(), false);
  } finally { w.end(); }
});

test('open: cfg at join, hello answers the whole state; the starter needs no row', () => {
  const { w, c, pid } = setup({ wb: 320, finds: { cone: 7, lens: 2 } });
  try {
    assert.deepEqual(c.of('broom_cfg')[0], { t: 'broom_cfg', on: true, v: 1 });
    assert.deepEqual(c.last('broom_state'), { t: 'broom_state', ok: true, eq: 'pine', owned: {}, wb: 320, finds: { cone: 7, lens: 2 } });
    assert.deepEqual(w.rows(pid), []);
    assert.equal(w.hub.broom.skinOf(c), null, 'the plain starter has no skin on the wire');
  } finally { w.end(); }
});

test('a press that goes up, one that stays, one that drops: the result, the ledger row and note, the finds, the wallet', () => {
  const { w, c, pid } = setup({ rolls: [UP, STAY, MISS, STAY, MISS, DROP] });
  try {
    // +0 -> +1
    let r = press(c, 'pine', 0, 0, 'cone');
    assert.deepEqual({ ...r, t: undefined, req: undefined }, { t: undefined, req: undefined, ok: true, act: 'up', wood: 'pine', from: 0, to: 1, outcome: 'up', r1: 0, need: 9500, r2: 9999, drop: 0, kind: 'cone', wb: 15 });
    assert.deepEqual(w.rows(pid), [{ wood: 'pine', level: 1, fails: 0 }]);
    assert.equal(w.wb(pid), 5000 - 15);
    assert.equal(w.bag(pid).cone, 99 - 2);
    assert.deepEqual(w.ledger(pid), [{ s: -15, note: 'up pine 0 up 0/9500 9999/0 cone' }]);
    assert.deepEqual(c.last('broom_state').owned, { pine: { lv: 1, f: 0 } });
    assert.equal(c.last('broom_state').wb, 4985);
    assert.equal(c.last('broom_state').finds.cone, 97);

    // +1 stays: charged, a miss counted
    r = press(c, 'pine', 1, 0, 'cone');
    assert.equal(r.outcome, 'stay'); assert.equal(r.to, 1);
    assert.deepEqual(w.rows(pid), [{ wood: 'pine', level: 1, fails: 1 }]);
    assert.equal(w.wb(pid), 5000 - 15 - 20);
    assert.equal(w.ledger(pid).at(-1).note, 'up pine 1 stay 9999/9000 9999/0 cone');

    // a drop only where the step can drop: take a broom to +7 by hand, then miss with r2 under the drop chance
    w.db.prepare('UPDATE broom_owned SET level = 7, fails = 2 WHERE holder = ?').run(w.holder(pid));
    r = press(c, 'pine', 7, 2, 'lens');
    assert.equal(r.outcome, 'drop'); assert.equal(r.from, 7); assert.equal(r.to, 6);
    assert.equal(r.need, 3000 + 400, 'patience is in the chance');
    assert.equal(r.drop, 3333);
    assert.deepEqual(w.rows(pid), [{ wood: 'pine', level: 6, fails: 0 }], 'one level, and the misses start again');
    assert.equal(w.bag(pid).lens, 98);
    assert.equal(w.ledger(pid).at(-1).s, -150);
    assert.equal(w.ledger(pid).at(-1).note, 'up pine 7 drop 9999/3400 0/3333 lens');
    assert.deepEqual(w.e.checkInvariants(), []);
  } finally { w.end(); }
});

test('a miss below +7 never drops, whatever the second number', () => {
  const rolls = [];
  for (let lv = 1; lv <= 6; lv++) rolls.push(MISS, DROP);
  const { w, c, pid } = setup({ rolls });
  try {
    for (let lv = 1; lv <= 6; lv++) {
      w.db.prepare("INSERT INTO broom_owned (holder, wood, level, fails, at) VALUES (?, 'pine', ?, 0, 0) ON CONFLICT(holder, wood) DO UPDATE SET level = excluded.level, fails = 0").run(w.holder(pid), lv);
      const r = press(c, 'pine', lv, 0, lv >= 6 ? 'feather' : 'cone');
      assert.equal(r.outcome, 'stay', `+${lv}`);
      assert.equal(r.to, lv);
    }
  } finally { w.end(); }
});

test('the same request again returns the stored result and charges nothing: after an up, a stay, a drop, reaching +9 and a purchase', () => {
  const { w, c, pid } = setup({ rolls: [UP, STAY, MISS, STAY, MISS, DROP, UP, STAY] });
  try {
    const again = (req, frame) => {
      const before = { wb: w.wb(pid), bag: w.bag(pid), rows: w.rows(pid), ledger: w.ledger(pid).length, takes: w.huntCalls.take.length };
      const first = c.result(req);
      c.act(frame);
      const second = c.of('broom_result').at(-1);
      assert.deepEqual(second, first, 'the stored result, whatever the broom looks like now');
      assert.deepEqual({ wb: w.wb(pid), bag: w.bag(pid), rows: w.rows(pid), ledger: w.ledger(pid).length, takes: w.huntCalls.take.length }, before, 'nothing charged, taken or rolled');
    };
    // an up: the stored level is now 1, and the retry still says lv 0
    let req = rid(); press(c, 'pine', 0, 0, 'cone', req);
    again(req, { t: 'broom_up', req, wood: 'pine', lv: 0, fails: 0, kind: 'cone' });
    // a stay: the stored misses are now 1
    req = rid(); press(c, 'pine', 1, 0, 'cone', req);
    assert.equal(c.result(req).outcome, 'stay');
    again(req, { t: 'broom_up', req, wood: 'pine', lv: 1, fails: 0, kind: 'cone' });
    // a drop
    w.db.prepare('UPDATE broom_owned SET level = 8, fails = 0 WHERE holder = ?').run(w.holder(pid));
    req = rid(); press(c, 'pine', 8, 0, 'lens', req);
    assert.equal(c.result(req).outcome, 'drop');
    again(req, { t: 'broom_up', req, wood: 'pine', lv: 8, fails: 0, kind: 'lens' });
    // reaching +9: a fresh press would be max_level, the retry is the stored up
    w.db.prepare('UPDATE broom_owned SET level = 8, fails = 0 WHERE holder = ?').run(w.holder(pid));
    req = rid(); press(c, 'pine', 8, 0, 'lens', req);
    assert.equal(c.result(req).to, 9);
    again(req, { t: 'broom_up', req, wood: 'pine', lv: 8, fails: 0, kind: 'lens' });
    assert.equal(press(c, 'pine', 9, 0, 'lens').code, 'max_level');
    // a purchase: a fresh one would be `owned`
    req = rid(); c.act({ t: 'broom_buy', req, wood: 'aspen' });
    assert.equal(c.result(req).ok, true);
    again(req, { t: 'broom_buy', req, wood: 'aspen' });
    req = rid(); c.act({ t: 'broom_buy', req, wood: 'aspen' });
    assert.equal(c.result(req).code, 'owned');
    assert.equal(w.rolls.length, 0, 'every scripted roll was drawn exactly once');
  } finally { w.end(); }
});

test('buying a wood: its price in Wolf Bucks and finds of its one kind; then it can be ridden and pressed', () => {
  const { w, c, pid } = setup({ wb: 1000, finds: { leaf: 14, lens: 5 }, rolls: [UP, STAY] });
  try {
    let req = rid(); c.act({ t: 'broom_buy', req, wood: 'aspen' });
    assert.deepEqual({ ...c.result(req), t: 0, req: 0 }, { t: 0, req: 0, ok: true, act: 'buy', wood: 'aspen', wb: 150, kind: 'leaf' });
    assert.equal(w.wb(pid), 850);
    assert.equal(w.bag(pid).leaf, 2);
    assert.deepEqual(w.ledger(pid), [{ s: -150, note: 'buy aspen' }]);
    assert.deepEqual(c.last('broom_state').owned, { aspen: { lv: 0, f: 0 } });
    // the rare wood needs 6 lenses: 5 is not enough, and nothing is charged
    req = rid(); c.act({ t: 'broom_buy', req, wood: 'bristlecone' });
    assert.deepEqual({ ...c.result(req), t: 0, req: 0 }, { t: 0, req: 0, ok: false, code: 'no_finds', kind: 'lens', need: 6, have: 5 });
    assert.equal(w.wb(pid), 850);
    // the starter cannot be bought, nor an unknown wood
    for (const wood of ['pine', 'oak', '', null, 7]) { req = rid(); c.act({ t: 'broom_buy', req, wood }); assert.equal(c.result(req).code, 'bad_args', String(wood)); }
    // ride it
    req = rid(); c.act({ t: 'broom_equip', req, wood: 'aspen' });
    assert.deepEqual({ ...c.result(req), t: 0, req: 0 }, { t: 0, req: 0, ok: true, act: 'equip', wood: 'aspen' });
    assert.equal(c.last('broom_state').eq, 'aspen');
    assert.deepEqual(w.hub.broom.skinOf(c), { w: 1, lv: 0 });
    assert.equal(press(c, 'aspen', 0, 0, 'leaf').to, 1);
    assert.deepEqual(w.hub.broom.skinOf(c), { w: 1, lv: 1 });
    // a wood that is not owned cannot be ridden or pressed
    req = rid(); c.act({ t: 'broom_equip', req, wood: 'sage' }); assert.equal(c.result(req).code, 'not_owned');
    assert.equal(press(c, 'sage', 0, 0, 'crane').code, 'not_owned');
    assert.deepEqual(w.e.checkInvariants(), []);
  } finally { w.end(); }
});

test('refusals leave Wolf Bucks, finds and the broom as they were', () => {
  const { w, c, pid } = setup({ wb: 100, finds: { cone: 3, lens: 1, leaf: 50 } });
  try {
    const snap = () => JSON.stringify({ wb: w.wb(pid), bag: w.bag(pid), rows: w.rows(pid), ledger: w.ledger(pid) });
    const s0 = snap();
    const refused = (frame, code, extra) => {
      const req = rid();
      c.act({ ...frame, req });
      const r = c.result(req);
      assert.equal(r.ok, false, JSON.stringify(frame));
      assert.equal(r.code, code, JSON.stringify(frame));
      if (extra) for (const [k, v] of Object.entries(extra)) assert.equal(r[k], v, k);
      assert.equal(snap(), s0, `${code} changed something`);
    };
    refused({ t: 'broom_up', wood: 'pine', lv: 1, fails: 0, kind: 'cone' }, 'stale');
    refused({ t: 'broom_up', wood: 'pine', lv: 0, fails: 1, kind: 'cone' }, 'stale');
    refused({ t: 'broom_up', wood: 'pine', lv: 0, fails: 0, kind: 'leaf' }, 'bad_args'); // not the wood's own kind
    refused({ t: 'broom_up', wood: 'pine', lv: 0, fails: 0, kind: 'lens' }, 'bad_args'); // a rare kind below +6
    refused({ t: 'broom_up', wood: 'oak', lv: 0, fails: 0, kind: 'cone' }, 'bad_args');
    refused({ t: 'broom_up', wood: 'pine', lv: -1, fails: 0, kind: 'cone' }, 'bad_args');
    refused({ t: 'broom_up', wood: 'pine', lv: 0, fails: 6, kind: 'cone' }, 'bad_args');
    refused({ t: 'broom_up', wood: 'pine', lv: 0.5, fails: 0, kind: 'cone' }, 'bad_args');
    refused({ t: 'broom_up', wood: 'pine', lv: 0, fails: 0 }, 'bad_args');
    refused({ t: 'broom_buy', wood: 'aspen' }, 'not_enough_silver'); // 150 > 100, with the leaves in the bag
    refused({ t: 'broom_buy', wood: 'juniper' }, 'no_finds', { kind: 'pebble', need: 12, have: 0 });
    // a request id of the wrong shape
    for (const req of ['short', 'x'.repeat(30), 'has space!', 12345678, null]) {
      c.act({ t: 'broom_up', req, wood: 'pine', lv: 0, fails: 0, kind: 'cone' });
      assert.equal(c.of('broom_result').at(-1).code, 'bad_args');
      assert.equal(snap(), s0);
    }
    // not enough finds for the press: +5 takes 5 cones, 3 held
    w.db.prepare("INSERT INTO broom_owned (holder, wood, level, fails, at) VALUES (?, 'pine', 5, 0, 0)").run(w.holder(pid));
    const s1 = snap();
    let req = rid(); c.act({ t: 'broom_up', req, wood: 'pine', lv: 5, fails: 0, kind: 'cone' });
    assert.deepEqual({ ...c.result(req), t: 0, req: 0 }, { t: 0, req: 0, ok: false, code: 'no_finds', kind: 'cone', need: 5, have: 3 });
    assert.equal(snap(), s1);
    // not enough Wolf Bucks for the press: +6 costs 110, 100 held, a lens in the bag
    w.db.prepare("UPDATE broom_owned SET level = 6 WHERE holder = ?").run(w.holder(pid));
    const s2 = snap();
    req = rid(); c.act({ t: 'broom_up', req, wood: 'pine', lv: 6, fails: 0, kind: 'lens' });
    assert.equal(c.result(req).code, 'not_enough_silver');
    assert.equal(snap(), s2);
    assert.equal(w.huntCalls.take.length, 0, 'no refusal ever reached the hunt bag');
    assert.equal(w.rolls.length, 0);
  } finally { w.end(); }
});

test('no press, purchase or choice of broom in the air', () => {
  const { w, c, pid } = setup();
  try {
    c.meta.broom = true;
    let req = rid();
    assert.equal(press(c, 'pine', 0, 0, 'cone').code, 'flying');
    req = rid(); c.act({ t: 'broom_buy', req, wood: 'aspen' }); assert.equal(c.result(req).code, 'flying');
    req = rid(); c.act({ t: 'broom_equip', req, wood: 'pine' }); assert.equal(c.result(req).code, 'flying');
    assert.equal(w.wb(pid), 5000);
    assert.deepEqual(w.ledger(pid), []);
    c.meta.broom = false;
    w.hub.fly = { isFlying: (id) => id === c.id };
    assert.equal(press(c, 'pine', 0, 0, 'cone').code, 'flying');
  } finally { w.end(); }
});

test('the server does not check how far the player stands from the Master (decided: spec section 6)', () => {
  const { w, c } = setup({ rolls: [UP, STAY] });
  try {
    c.pos = { x: 4000, y: 80, z: -4000 };
    assert.equal(press(c, 'pine', 0, 0, 'cone').ok, true);
  } finally { w.end(); }
});

test('a throw inside the transaction and a commit that fails: nothing charged, no finds taken, no level', () => {
  let mode = 'throw';
  let w;
  const roll = () => {
    if (mode === 'throw') throw new Error('the generator broke');
    if (mode === 'commit') w.db.exec('INSERT INTO t_child (p) VALUES (42)'); // a deferred foreign key: fails at COMMIT
    return 0;
  };
  ({ w } = { w: world({ roll }) });
  try {
    const pid = 'p-fail';
    w.account(pid); w.master();
    w.db.exec('PRAGMA foreign_keys = ON');
    w.db.exec('CREATE TABLE t_parent (id INTEGER PRIMARY KEY); CREATE TABLE t_child (p INTEGER REFERENCES t_parent(id) DEFERRABLE INITIALLY DEFERRED)');
    const c = w.tab(pid);
    w.pay(pid, 500); w.finds(pid, 'cone', 10);
    for (const m of ['throw', 'commit']) {
      mode = m;
      const r = press(c, 'pine', 0, 0, 'cone');
      assert.equal(r.ok, false, m);
      assert.equal(r.code, 'internal', m);
      assert.equal(w.wb(pid), 500, m);
      assert.deepEqual(w.bag(pid), { cone: 10 }, m);
      assert.deepEqual(w.rows(pid), [], m);
      assert.deepEqual(w.ledger(pid), [], m);
      assert.equal(w.huntCalls.take.length, 0, m);
    }
    // and the same request id is free to run once things work again
    mode = 'ok';
    const req = rid();
    assert.equal(press(c, 'pine', 0, 0, 'cone', req).to, 1);
    assert.equal(w.wb(pid), 485);
  } finally { w.end(); }
});

test('the take fails after the commit: the press stands, the player keeps the finds, a line is logged', () => {
  const { w, c, pid } = setup({ rolls: [UP, STAY] });
  try {
    w.hunt.failTake = true;
    const r = press(c, 'pine', 0, 0, 'cone');
    assert.equal(r.ok, true); assert.equal(r.to, 1);
    assert.equal(w.wb(pid), 4985);
    assert.equal(w.bag(pid).cone, 99);
    assert.deepEqual(w.logs.filter((l) => l.ev === 'broom_take_failed').map((l) => ({ kind: l.kind, n: l.n })), [{ kind: 'cone', n: 2 }]);
    assert.equal(w.b.stats.takeFailed, 1);
  } finally { w.end(); }
});

test('two tabs: the second press on what the first one changed is stale; a fresh state follows; both tabs see every change', () => {
  const { w, c, pid } = setup({ rolls: [UP, STAY, UP, STAY] });
  try {
    const d = w.tab(pid);
    d.frame({ t: 'broom_hello' });
    assert.equal(press(c, 'pine', 0, 0, 'cone').to, 1);
    assert.deepEqual(d.last('broom_state').owned, { pine: { lv: 1, f: 0 } }, 'the other tab is told');
    const n = d.of('broom_state').length;
    assert.equal(press(d, 'pine', 0, 0, 'cone').code, 'stale');
    assert.equal(d.of('broom_state').length, n + 1, 'a fresh state follows a stale press');
    assert.equal(w.wb(pid), 4985);
    assert.equal(press(d, 'pine', 1, 0, 'cone').to, 2);
    assert.deepEqual(c.last('broom_state').owned, { pine: { lv: 2, f: 0 } });
  } finally { w.end(); }
});

test('a guest can read but not act, and gets no rows', () => {
  const w = world();
  try {
    w.master();
    const g = w.tab(null);
    g.frame({ t: 'broom_hello' });
    assert.deepEqual(g.last('broom_state'), { t: 'broom_state', ok: false, why: 'guest' });
    for (const frame of [{ t: 'broom_up', wood: 'pine', lv: 0, fails: 0, kind: 'cone' }, { t: 'broom_buy', wood: 'aspen' }, { t: 'broom_equip', wood: 'pine' }]) {
      const req = rid(); g.act({ ...frame, req });
      assert.deepEqual(g.result(req), { t: 'broom_result', req, ok: false, code: 'guest' });
    }
    assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM broom_owned').get().n, 0);
    assert.equal(w.db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'broom'").get().n, 0);
    assert.equal(w.hub.broom.skinOf(g), null);
  } finally { w.end(); }
});

test('closed without the economy or the hunt: cfg off, every action refused, nothing written; open again within 5 s', () => {
  const w = world({ econ: false });
  try {
    const pid = 'p-closed'; w.account(pid);
    w.master();
    const c = w.tab(pid);
    assert.deepEqual(c.of('broom_cfg'), [{ t: 'broom_cfg', on: false, v: 1 }]);
    c.frame({ t: 'broom_hello' });
    assert.deepEqual(c.last('broom_state'), { t: 'broom_state', ok: false, why: 'closed' });
    // a hello is answered with the cfg again, before the state (the client's code may load after the join's cfg)
    assert.deepEqual(c.inbox.filter((m) => String(m.t).startsWith('broom_')).map((m) => m.t), ['broom_cfg', 'broom_cfg', 'broom_state']);
    for (const frame of [{ t: 'broom_up', wood: 'pine', lv: 0, fails: 0, kind: 'cone' }, { t: 'broom_buy', wood: 'aspen' }, { t: 'broom_equip', wood: 'pine' }]) {
      const req = rid(); c.act({ ...frame, req });
      assert.equal(c.result(req).code, 'closed');
    }
    assert.equal(w.hasTables(), false, 'closed writes nothing, not even the schema');
    w.pass(SWEEP_MS + 1);
    assert.equal(w.hasTables(), false, 'and the sweep does not run');

    // the economy attaches: the socket is told within 5 s, and gets its state without asking again
    w.boot();
    c.frame({ t: 'econ_hello' });
    w.pass(CFG_CHECK_MS - 1000);
    w.pass(1000);
    assert.deepEqual(c.last('broom_cfg'), { t: 'broom_cfg', on: true, v: 1 });
    assert.equal(c.last('broom_state').ok, true);
    assert.equal(w.hasTables(), true);

    // the hunt goes: closed again within 5 s
    const hunt = w.hub.hunt; w.hub.hunt = null;
    w.pass(CFG_CHECK_MS);
    assert.deepEqual(c.last('broom_cfg'), { t: 'broom_cfg', on: false, v: 1 });
    assert.deepEqual(c.last('broom_state'), { t: 'broom_state', ok: false, why: 'closed' });
    const req = rid(); c.act({ t: 'broom_up', req, wood: 'pine', lv: 0, fails: 0, kind: 'cone' });
    assert.equal(c.result(req).code, 'closed');
    w.hub.hunt = hunt;
  } finally { w.end(); }
});

test('sign-out, sign-in and a switch of account: a socket never gets another holder\'s brooms, and is told within a second', () => {
  const { w, c, pid } = setup({ rolls: [UP, STAY] });
  try {
    const other = 'p-bea'; w.account(other);
    assert.equal(press(c, 'pine', 0, 0, 'cone').to, 1);
    c.act({ t: 'broom_equip', req: rid(), wood: 'pine' });
    assert.deepEqual(w.hub.broom.skinOf(c), { w: 0, lv: 1 });

    // sign-out: the socket's sign-in is gone at once; YEAR re-binds on its next frame
    c.account = null;
    let req = rid(); c.act({ t: 'broom_up', req, wood: 'pine', lv: 1, fails: 0, kind: 'cone' });
    assert.ok(['wait', 'guest'].includes(c.result(req).code), 'no press for the account that just signed out');
    assert.equal(c.last('broom_state').ok, false);
    assert.equal(w.hub.broom.skinOf(c), null, 'and others no longer see its broom');
    c.frame({ t: 'year_hello' });
    w.pass(HOLDER_CHECK_MS);
    assert.deepEqual(c.last('broom_state'), { t: 'broom_state', ok: false, why: 'guest' });

    // sign-in as someone else: that account's brooms (none), never the first one's
    c.account = { pid: other, displayName: other };
    c.frame({ t: 'year_hello' });
    w.pass(HOLDER_CHECK_MS);
    const st = c.last('broom_state');
    assert.equal(st.ok, true);
    assert.deepEqual(st.owned, {});
    assert.equal(st.wb, 0);
    assert.equal(w.hub.broom.skinOf(c), null);
    req = rid(); c.act({ t: 'broom_up', req, wood: 'pine', lv: 1, fails: 0, kind: 'cone' });
    assert.equal(c.result(req).code, 'stale', 'the press the first account was shown is not this account\'s');
    assert.equal(w.wb(pid), 4985);

    // back to the first account: its +1 is still there
    c.account = { pid, displayName: pid };
    c.frame({ t: 'year_hello' });
    w.pass(HOLDER_CHECK_MS);
    assert.deepEqual(c.last('broom_state').owned, { pine: { lv: 1, f: 0 } });
    assert.deepEqual(w.rows(other), []);
  } finally { w.end(); }
});

test('a holder change in the air sends the new look to the viewers (hub.fly.reskin)', () => {
  const { w, c } = setup({ rolls: [UP, STAY] });
  try {
    assert.equal(press(c, 'pine', 0, 0, 'cone').to, 1);
    const calls = [];
    w.hub.fly = { isFlying: (id) => id === c.id, reskin: (conn) => calls.push(conn.id) };
    c.account = null;
    c.frame({ t: 'broom_hello' });
    assert.deepEqual(calls, [c.id]);
  } finally { w.end(); }
});

test('rate: 2 messages a second with a burst of 4; a refused action is answered', () => {
  const { w, c } = setup();
  try {
    const n0 = c.of('broom_state').length;
    for (let i = 0; i < 10; i++) c.frame({ t: 'broom_hello' });
    assert.ok(c.of('broom_state').length - n0 <= 4);
    const req = rid(); c.frame({ t: 'broom_equip', req, wood: 'pine' });
    assert.equal(c.result(req).code, 'rate');
    w.pass(1000);
    c.frame({ t: 'broom_equip', req: rid(), wood: 'pine' });
    assert.equal(c.of('broom_result').at(-1).ok, true);
  } finally { w.end(); }
});

test('frames: oversize and unknown broom_ types are swallowed; anything else goes on to the hub', () => {
  const { w, c } = setup();
  try {
    const seen = [];
    const d = w.tab('p-ada');
    // the hub's own handler is what the Master wrapped: a frame that is not ours reaches it
    const e = w.b._internals.conns.get(d.id);
    e.orig = (data) => seen.push(String(data));
    d.frame({ t: 'look', x: 1 });
    d.frame('{"t":"broom_nope"}');
    d.frame(JSON.stringify({ t: 'broom_up', req: rid(), wood: 'pine', lv: 0, fails: 0, kind: 'cone', pad: 'x'.repeat(300) }));
    assert.equal(d.of('broom_result').at(-1).code, 'bad_args', 'over 256 bytes');
    assert.equal(seen.filter((s) => s.includes('broom_')).length, 0);
    assert.ok(c);
  } finally { w.end(); }
});

test('an economy request that used a broom id is not replayed as a broom result', () => {
  const { w, c, pid } = setup();
  try {
    // the economy stores a result of its own under bm_<id> (a client that sent an econ frame with that id)
    const id = 'collide-0001';
    const r = w.e.store.withRequest(w.holder(pid), `bm_${id}`, () => ({ ok: true, pages: 2 }));
    assert.equal(r.ok, true);
    c.act({ t: 'broom_up', req: id, wood: 'pine', lv: 0, fails: 0, kind: 'cone' });
    assert.equal(c.result(id).code, 'bad_args');
    assert.equal(w.wb(pid), 5000);
    assert.deepEqual(w.rows(pid), []);
  } finally { w.end(); }
});

test('the schema: one released shape; anything else under broom_ names is refused with nothing written', () => {
  const w = world();
  try {
    assert.deepEqual(broomSchemaStatus(w.db), { state: 'none' });
    const s = openBroomStore({ yearStore: w.s });
    assert.equal(s.schemaId, BROOM_SCHEMA_ID);
    assert.deepEqual(broomSchemaStatus(w.db), { state: 'ok' });
    openBroomStore({ yearStore: w.s }); // a second open of the released schema is fine
    w.db.prepare("UPDATE broom_meta SET v = 'broom-0' WHERE k = 'schema_id'").run();
    assert.equal(broomSchemaStatus(w.db).state, 'other');
    assert.throws(() => openBroomStore({ yearStore: w.s }), BroomSchemaError);
    w.db.prepare("UPDATE broom_meta SET v = 'broom-1' WHERE k = 'schema_id'").run();
    w.db.exec('CREATE INDEX broom_extra ON broom_owned(wood)');
    assert.throws(() => openBroomStore({ yearStore: w.s }), BroomSchemaError);
    // the module with such a database: closed, one log line, nothing more written
    w.master();
    const c = w.tab(w.account('p-schema') && 'p-schema');
    c.frame({ t: 'broom_hello' });
    assert.deepEqual(c.last('broom_state'), { t: 'broom_state', ok: false, why: 'closed' });
    assert.equal(w.logs.filter((l) => l.ev === 'broom_off').length, 1);
    c.frame({ t: 'broom_hello' });
    assert.equal(w.logs.filter((l) => l.ev === 'broom_off').length, 1, 'said once');
  } finally { w.end(); }
});

test('the sweep: rows of a deleted account go after ten minutes; never on an empty holders table', () => {
  const { w, c, pid } = setup({ rolls: [UP, STAY] });
  try {
    assert.equal(press(c, 'pine', 0, 0, 'cone').to, 1);
    c.act({ t: 'broom_equip', req: rid(), wood: 'pine' });
    const h = w.holder(pid);
    w.pass(SWEEP_MS + 1);
    assert.equal(w.rows(pid).length, 1, 'a live account keeps its rows');
    w.close(c);
    assert.equal(w.s.forgetAccount(pid), true);
    assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM broom_owned WHERE holder = ?').get(h).n, 1);
    // an empty holders table is not "everyone was deleted"
    const st = w.b._internals.store();
    if (!w.db.prepare('SELECT 1 FROM holders LIMIT 1').get()) assert.equal(st.sweep(), 0);
    w.account('p-someone-else');
    w.pass(SWEEP_MS + 1);
    assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM broom_owned WHERE holder = ?').get(h).n, 0);
    assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM broom_equipped WHERE holder = ?').get(h).n, 0);
    assert.ok(w.logs.some((l) => l.ev === 'broom_sweep' && l.rows === 2));
  } finally { w.end(); }
});

test('simulated students ride an everyday wood at +0: never the two costly woods, never a level', () => {
  const { w } = setup();
  try {
    const seen = new Set();
    for (let id = 1; id <= 400; id++) {
      const bot = { id };
      w.hub.bots.set(id, bot);
      const s = w.hub.broom.skinOf(bot);
      if (s) { assert.equal(s.lv, 0); seen.add(WOODS[s.w].id); } else seen.add('pine');
    }
    assert.deepEqual([...seen].sort(), ['aspen', 'juniper', 'pine', 'sage']);
    const str = { id: 'bot-x7' }; w.hub.bots.set(str.id, str);
    assert.doesNotThrow(() => w.hub.broom.skinOf(str));
  } finally { w.end(); }
});

test('a seeded storm of 2,000 mixed actions: the wallet equals its ledger, every level stays in 0..9, nothing is minted', () => {
  let seed = 12345;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const w = world({ roll: () => Math.floor(rnd() * 10000) });
  try {
    const pids = ['p-s1', 'p-s2', 'p-s3'];
    for (const p of pids) w.account(p);
    w.master();
    const tabs = pids.flatMap((p) => [w.tab(p), w.tab(p)]);
    for (const p of pids) { w.pay(p, 40000); for (const k of ['cone', 'leaf', 'pebble', 'crane', 'feather', 'lens', 'compass', 'postcard']) w.finds(p, k, 400); }
    const rares = ['feather', 'lens', 'compass', 'postcard'];
    const woods = WOODS.map((x) => x.id);
    let ok = 0, refused = 0;
    const reqs = [];
    for (let i = 0; i < 2000; i++) {
      if (i % 5 === 0) w.pass(700); // the per-socket and per-holder buckets refill
      const c = tabs[Math.floor(rnd() * tabs.length)];
      const st = c.last('broom_state');
      const wood = woods[Math.floor(rnd() * woods.length)];
      const roll = rnd();
      let frame;
      if (roll < 0.08 && reqs.length) frame = reqs[Math.floor(rnd() * reqs.length)]; // a replay of an earlier request
      else if (roll < 0.2) frame = { t: 'broom_buy', req: rid(), wood };
      else if (roll < 0.3) frame = { t: 'broom_equip', req: rid(), wood };
      else if (roll < 0.35) { c.frame({ t: 'broom_hello' }); continue; } else {
        const b = st?.owned?.[wood] || { lv: 0, f: 0 };
        const stale = rnd() < 0.1;
        const a = attemptOf(wood, b.lv, b.f);
        const kind = a ? (a.kind || rares[Math.floor(rnd() * 4)]) : 'cone';
        frame = { t: 'broom_up', req: rid(), wood, lv: stale ? (b.lv + 1) % 10 : b.lv, fails: b.f, kind };
      }
      if (frame.t !== 'broom_equip' && !reqs.includes(frame)) reqs.push(frame);
      c.act(frame);
      const r = c.of('broom_result').at(-1);
      if (r?.ok) ok++; else refused++;
    }
    assert.ok(ok > 500, `only ${ok} actions went through`);
    assert.ok(refused > 100, `only ${refused} were refused`);
    assert.deepEqual(w.e.checkInvariants(), []);
    for (const p of pids) {
      const h = w.holder(p);
      const burned = -w.ledger(p).reduce((s, r) => s + r.s, 0);
      assert.equal(w.wb(p), 40000 - burned, 'the wallet is what was paid in less the broom rows of the ledger');
      assert.ok(w.ledger(p).every((r) => r.s < 0), 'never a grant');
      for (const r of w.rows(p)) { assert.ok(r.level >= 0 && r.level <= 9); assert.ok(r.fails >= 0 && r.fails <= 5); }
      // every charge is a price from the tables
      const prices = new Set([...STEPS.map((s) => s.wb), ...WOODS.filter((x) => !x.starter).map((x) => priceOf(x.id).wb)]);
      assert.ok(w.ledger(p).every((r) => prices.has(-r.s)));
      assert.equal(w.db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'broom' AND (item_kind IS NOT NULL OR qty_delta != 0)").get(h).n, 0, 'never an item');
    }
  } finally { w.end(); }
});
