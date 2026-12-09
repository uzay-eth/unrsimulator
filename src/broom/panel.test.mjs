// Unit and DOM tests for the Broom Master panel model, panel DOM, and owned-broom picker.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  WOODS, STEPS, MAX_LEVEL, MAX_FAILS, RARE_KINDS,
  attemptOf, okChance, priceOf, resolveAttempt,
  shownRoll, shownNeed, glowTier, SPEED_BONUS_PCT, ACCEL_BONUS_PCT,
} from '../../shared/broom.js';
import { kindById } from '../../shared/hunt.js';
import { money } from '../econ/money.js';
import { createLayers } from '../econ/layers.js';
import { setupDom, fire } from '../econ/testdom.mjs';
import {
  REFUSAL_CODES, GUEST_TEXT, WAIT_TEXT, CLOSED_TEXT, LOADING_TEXT,
  LAND_FIRST_TEXT, FINISHED_TEXT, NO_DROP_TEXT, IN_FLIGHT_TEXT,
  refusalText, fmtBp, fmtRoll, levelPerks, allChancesTable,
  formatResult, buildPanelModel, buildPickerModel,
} from './panel-model.js';
import { createBroomPanel } from './panel.js';
import { createBroomPicker } from './picker.js';

function makeFakeClient({
  cfg = { on: true },
  state = null,
  flying = false,
  onHello = null,
  onBuy = null,
  onUp = null,
  onEquip = null,
} = {}) {
  const listeners = { state: new Set(), cfg: new Set() };
  let isFlying = flying;
  const client = {
    cfg: { ...cfg },
    state,
    flying: () => isFlying,
    setFlying(v) { isFlying = !!v; },
    on(ev, fn) {
      listeners[ev]?.add(fn);
      return () => { listeners[ev]?.delete(fn); };
    },
    emit(ev) {
      for (const fn of [...(listeners[ev] || [])]) fn();
    },
    setState(next) {
      client.state = next;
      client.emit('state');
    },
    setCfg(next) {
      client.cfg = next;
      client.emit('cfg');
    },
    listenerCount() {
      return listeners.state.size + listeners.cfg.size;
    },
    helloCount: 0,
    hello() {
      client.helloCount += 1;
      onHello?.();
    },
    buy(wood) {
      return onBuy ? onBuy(wood) : Promise.resolve({ ok: true, act: 'buy', wood });
    },
    up(wood, kind) {
      return onUp ? onUp(wood, kind) : Promise.resolve({ ok: false, code: 'internal' });
    },
    equip(wood) {
      return onEquip ? onEquip(wood) : Promise.resolve({ ok: true, act: 'equip', wood });
    },
  };
  return client;
}

const flush = () => new Promise((r) => setImmediate(r));

// ---- Model tests (no DOM) ---------------------------------------------------

test('every level 0..8 and miss count 0..5: shown chances match attemptOf, add up to 100.00, 2 rows below +7 and 3 from +7', () => {
  for (const w of WOODS) {
    for (let lv = 0; lv < MAX_LEVEL; lv++) {
      for (let f = 0; f <= MAX_FAILS; f++) {
        const want = attemptOf(w.id, lv, f);
        assert.ok(want, `attemptOf(${w.id}, ${lv}, ${f})`);
        const state = {
          ok: true,
          eq: w.id,
          owned: { [w.id]: { lv, f } },
          wb: 10000,
          finds: { cone: 50, leaf: 50, pebble: 50, crane: 50, feather: 10, lens: 10, compass: 10, postcard: 10 },
        };
        const m = buildPanelModel({ cfg: { on: true }, state, selectedWood: w.id });
        assert.equal(m.mode, 'ok');
        assert.equal(m.bench.kind, 'upgrade');

        const rows = m.bench.chances;
        if (want.dropOnFail === 0) {
          assert.equal(rows.length, 2, `${w.id} +${lv} f=${f}: two rows below +7`);
          assert.equal(m.bench.noDropText, NO_DROP_TEXT);
          assert.equal(rows[0].bp, want.ok);
          assert.equal(rows[1].bp, want.stayBp);
          assert.equal(rows[0].pct, fmtBp(want.ok));
          assert.equal(rows[1].pct, fmtBp(want.stayBp));
        } else {
          assert.equal(rows.length, 3, `${w.id} +${lv} f=${f}: three rows from +7`);
          assert.equal(m.bench.noDropText, null);
          assert.equal(rows[0].bp, want.ok);
          assert.equal(rows[1].bp, want.stayBp);
          assert.equal(rows[2].bp, want.dropBp);
          assert.equal(rows[0].pct, fmtBp(want.ok));
          assert.equal(rows[1].pct, fmtBp(want.stayBp));
          assert.equal(rows[2].pct, fmtBp(want.dropBp));
        }

        const sumBp = rows.reduce((acc, r) => acc + r.bp, 0);
        assert.equal(sumBp, 10000, `${w.id} +${lv} f=${f} bp sum`);
        const sumPct = rows.reduce((acc, r) => acc + Math.round(Number(r.pct.replace('%', '')) * 100), 0);
        assert.equal(sumPct, 10000, `${w.id} +${lv} f=${f} formatted pct sum equals 100.00`);
        assert.equal(rows[0].bp, okChance(lv, f));
      }
    }
  }
});

test('patience text matches misses in a row and caps cleanly at 100.00%', () => {
  const m0 = buildPanelModel({
    state: { ok: true, eq: 'pine', owned: { pine: { lv: 6, f: 0 } }, wb: 500, finds: { lens: 2 } },
  });
  assert.equal(m0.bench.patienceText, null);

  const m1 = buildPanelModel({
    state: { ok: true, eq: 'pine', owned: { pine: { lv: 6, f: 1 } }, wb: 500, finds: { lens: 2 } },
  });
  assert.equal(m1.bench.patienceText, '+2.00 from 1 miss');

  const m2 = buildPanelModel({
    state: { ok: true, eq: 'pine', owned: { pine: { lv: 6, f: 2 } }, wb: 500, finds: { lens: 2 } },
  });
  assert.equal(m2.bench.patienceText, '+4.00 from 2 misses');
  assert.equal(m2.bench.chances[0].pct, '44.00%');

  // +0 with 3 misses caps at 100.00% (base 95.00% + 5.00%)
  const mCap = buildPanelModel({
    state: { ok: true, eq: 'pine', owned: { pine: { lv: 0, f: 3 } }, wb: 500, finds: { cone: 5 } },
  });
  assert.equal(mCap.bench.chances[0].pct, '100.00%');
  assert.equal(mCap.bench.chances[1].pct, '0.00%');
  assert.equal(mCap.bench.patienceText, '+5.00 from 3 misses');
});

test('roll sentence at the boundary: r1 = need - 1 succeeds as "rolled <need>"; r1 = need misses as "rolled <need + 0.01>"', () => {
  for (let lv = 0; lv < MAX_LEVEL; lv++) {
    const need = okChance(lv, 0);
    const rPass = need - 1;
    const rMiss = need;

    const passOutcome = resolveAttempt(lv, 0, rPass, 9999);
    assert.equal(passOutcome.outcome, 'up');
    const passFmt = formatResult({
      ok: true, act: 'up', wood: 'pine', from: lv, to: passOutcome.level,
      outcome: passOutcome.outcome, r1: rPass, need, r2: 9999, drop: STEPS[lv].drop, kind: 'cone',
    });
    const needStr = fmtRoll(shownNeed(need));
    assert.equal(passFmt.roll1, `Needed ${needStr} or less, rolled ${needStr}`);
    assert.equal(passFmt.roll2, null, 'success shows no second roll');

    const missOutcome = resolveAttempt(lv, 0, rMiss, 9999);
    assert.notEqual(missOutcome.outcome, 'up');
    const missFmt = formatResult({
      ok: true, act: 'up', wood: 'pine', from: lv, to: missOutcome.level,
      outcome: missOutcome.outcome, r1: rMiss, need, r2: 9999, drop: STEPS[lv].drop, kind: 'cone',
    });
    assert.equal(missFmt.roll1, `Needed ${needStr} or less, rolled ${fmtRoll(shownRoll(rMiss))}`);
    assert.notEqual(fmtRoll(shownRoll(rMiss)), needStr);
    if (STEPS[lv].drop > 0) {
      assert.equal(
        missFmt.roll2,
        `Drop check: needed ${fmtRoll(shownNeed(STEPS[lv].drop))} or less, rolled ${fmtRoll(shownRoll(9999))}`,
      );
    } else {
      assert.equal(missFmt.roll2, null);
    }
  }

  // Exact spec example: need 4000, r1 = 6127 -> "Needed 40.00 or less, rolled 61.28"
  const ex = formatResult({
    ok: true, act: 'up', wood: 'aspen', from: 6, to: 6, outcome: 'stay',
    r1: 6127, need: 4000, r2: 1234, drop: 0, kind: 'lens',
  });
  assert.equal(ex.roll1, 'Needed 40.00 or less, rolled 61.28');
  assert.equal(ex.roll2, null);

  // Drop boundary at +7 (drop = 3333): r2 = 3332 drops, r2 = 3333 stays
  const dropStep = STEPS[7];
  const dHit = resolveAttempt(7, 0, dropStep.ok, dropStep.drop - 1);
  assert.equal(dHit.outcome, 'drop');
  const dHitFmt = formatResult({
    ok: true, act: 'up', wood: 'juniper', from: 7, to: dHit.level, outcome: dHit.outcome,
    r1: dropStep.ok, need: dropStep.ok, r2: dropStep.drop - 1, drop: dropStep.drop, kind: 'lens',
  });
  assert.equal(dHitFmt.roll2, `Drop check: needed ${fmtRoll(shownNeed(dropStep.drop))} or less, rolled ${fmtRoll(shownNeed(dropStep.drop))}`);

  const dSafe = resolveAttempt(7, 0, dropStep.ok, dropStep.drop);
  assert.equal(dSafe.outcome, 'stay');
  const dSafeFmt = formatResult({
    ok: true, act: 'up', wood: 'juniper', from: 7, to: dSafe.level, outcome: dSafe.outcome,
    r1: dropStep.ok, need: dropStep.ok, r2: dropStep.drop, drop: dropStep.drop, kind: 'lens',
  });
  assert.equal(dSafeFmt.roll2, `Drop check: needed ${fmtRoll(shownNeed(dropStep.drop))} or less, rolled ${fmtRoll(shownRoll(dropStep.drop))}`);
});

test('every refusal code produces a distinct, plain-English sentence without forbidden words', () => {
  const seen = new Set();
  for (const code of REFUSAL_CODES) {
    const s = refusalText(code, code === 'no_finds' ? { kind: 'lens', need: 2, have: 1 } : {});
    assert.ok(typeof s === 'string' && s.length >= 10, `${code}: non-empty sentence`);
    assert.ok(!seen.has(s), `${code}: distinct sentence`);
    seen.add(s);
    assert.doesNotMatch(s, /\b(bet|jackpot|lucky|win|gamble|spin|odds|silver|wb)\b/i, `${code}: clean wording`);
    assert.doesNotMatch(s, /!/, `${code}: no exclamation mark`);
  }
  assert.equal(refusalText('no_finds', { kind: 'cone', need: 3, have: 1 }), 'Not enough Pine Cone (need 3, you have 1).');
  assert.equal(refusalText('no_finds', {}), 'Not enough finds for that.');
  assert.equal(refusalText('not_enough_silver'), 'Not enough Wolf Bucks.');
});

test('allChancesTable and levelPerks read directly from shared/broom.js', () => {
  const tbl = allChancesTable();
  assert.equal(tbl.rows.length, STEPS.length);
  for (let i = 0; i < STEPS.length; i++) {
    assert.equal(tbl.rows[i].from, STEPS[i].from);
    assert.equal(tbl.rows[i].wb, STEPS[i].wb);
    assert.equal(tbl.rows[i].wbText, money(STEPS[i].wb));
    assert.equal(tbl.rows[i].finds, STEPS[i].finds);
    assert.equal(tbl.rows[i].okText, fmtBp(STEPS[i].ok));
  }
  for (let lv = 0; lv <= MAX_LEVEL; lv++) {
    const p = levelPerks(lv);
    assert.equal(p.glowTier, glowTier(lv));
    assert.equal(p.speedPct, SPEED_BONUS_PCT[lv]);
    assert.equal(p.accelPct, ACCEL_BONUS_PCT[lv]);
  }
});

test('rare find preselection picks the rare kind held most of and disables kinds with too few', () => {
  const m = buildPanelModel({
    state: {
      ok: true,
      eq: 'pine',
      owned: { pine: { lv: 8, f: 0 } },
      wb: 1000,
      finds: { feather: 1, lens: 2, compass: 5, postcard: 0 },
    },
  });
  assert.equal(m.bench.tier, 'rare');
  assert.equal(m.bench.payKind, 'compass', 'most-held rare kind preselected');
  const byId = Object.fromEntries(m.bench.rareOptions.map((o) => [o.id, o]));
  assert.equal(byId.compass.selected, true);
  assert.equal(byId.compass.disabled, false);
  assert.equal(byId.lens.disabled, false);
  assert.equal(byId.feather.disabled, true, '1 < 2 needed at +8');
  assert.equal(byId.postcard.disabled, true, '0 < 2 needed at +8');

  // Explicit choice sticks while sufficient
  const mChosen = buildPanelModel({
    state: {
      ok: true,
      eq: 'pine',
      owned: { pine: { lv: 8, f: 0 } },
      wb: 1000,
      finds: { feather: 1, lens: 2, compass: 5, postcard: 0 },
    },
    chosenRareKind: 'lens',
  });
  assert.equal(mChosen.bench.payKind, 'lens');

  // Falls back to most-held if explicit choice is no longer enough
  const mFallback = buildPanelModel({
    state: {
      ok: true,
      eq: 'pine',
      owned: { pine: { lv: 8, f: 0 } },
      wb: 1000,
      finds: { feather: 1, lens: 1, compass: 5, postcard: 0 },
    },
    chosenRareKind: 'lens',
  });
  assert.equal(mFallback.bench.payKind, 'compass');
});

test('+ button disabled reasons: no Wolf Bucks, no finds, flying, in flight, and finished at +9', () => {
  const base = {
    ok: true,
    eq: 'pine',
    owned: { pine: { lv: 2, f: 0 } },
    wb: 500,
    finds: { cone: 10 },
  };
  const okM = buildPanelModel({ state: base });
  assert.equal(okM.bench.disabled, false);
  assert.equal(okM.bench.reason, null);

  const noWb = buildPanelModel({ state: { ...base, wb: 5 } });
  assert.equal(noWb.bench.disabled, true);
  assert.match(noWb.bench.reason, /Wolf Bucks/);

  const noFinds = buildPanelModel({ state: { ...base, finds: { cone: 1 } } });
  assert.equal(noFinds.bench.disabled, true);
  assert.match(noFinds.bench.reason, /Pine Cone/);

  const noRare = buildPanelModel({
    state: { ok: true, eq: 'pine', owned: { pine: { lv: 7, f: 0 } }, wb: 500, finds: {} },
  });
  assert.equal(noRare.bench.disabled, true);
  assert.match(noRare.bench.reason, /rare finds/i);

  const flying = buildPanelModel({ state: base, flying: true });
  assert.equal(flying.bench.disabled, true);
  assert.equal(flying.bench.reason, LAND_FIRST_TEXT);

  const inFlight = buildPanelModel({ state: base, inFlight: true });
  assert.equal(inFlight.bench.disabled, true);
  assert.equal(inFlight.bench.reason, IN_FLIGHT_TEXT);

  const maxM = buildPanelModel({
    state: { ok: true, eq: 'pine', owned: { pine: { lv: MAX_LEVEL, f: 0 } }, wb: 500, finds: { cone: 10 } },
  });
  assert.equal(maxM.bench.kind, 'max');
  assert.equal(maxM.bench.finishedText, FINISHED_TEXT);
});

// ---- DOM tests (using src/econ/testdom.mjs) ---------------------------------

test('panel lazy build, four state shapes, wait 1.5s hello retry, and cfg.on=false', () => {
  const dom = setupDom();
  const root = dom.el('div');
  dom.doc.body.append(root);
  const client = makeFakeClient({ state: null });
  const panel = createBroomPanel({
    root,
    client,
    layers: null,
    doc: dom.doc,
    win: dom.win,
    setTimer: dom.setTimer,
    clearTimer: dom.clearTimer,
  });

  // Before first open: nothing in DOM and zero listeners
  assert.equal(panel.isOpen, false);
  assert.equal(root.children.length, 0);
  assert.equal(client.listenerCount(), 0);
  assert.equal(client.helloCount, 0);

  // Open with state: null -> quiet "..." only, hello() called once
  panel.open();
  assert.equal(panel.isOpen, true);
  assert.equal(client.helloCount, 1);
  assert.equal(root.querySelector('.broom-state-text').textContent, LOADING_TEXT);
  assert.equal(root.querySelector('.broom-layout').hidden, true);
  assert.equal(root.querySelector('.broom-wallet').hidden, true);

  // wait state -> "Still loading your save", calls hello() again after 1.5 s while open
  client.setState({ ok: false, why: 'wait' });
  assert.equal(root.querySelector('.broom-state-text').textContent, WAIT_TEXT);
  dom.advance(1499);
  assert.equal(client.helloCount, 1);
  dom.advance(1);
  assert.equal(client.helloCount, 2);
  dom.advance(1500);
  assert.equal(client.helloCount, 3);

  // closed state -> "The Broom Master is away", retry stops
  client.setState({ ok: false, why: 'closed' });
  assert.equal(root.querySelector('.broom-state-text').textContent, CLOSED_TEXT);
  dom.advance(5000);
  assert.equal(client.helloCount, 3);

  // guest state -> readable prices and chances, no actionable buttons, guest message shown
  client.setState({ ok: false, why: 'guest' });
  assert.equal(root.querySelector('.broom-layout').hidden, false);
  assert.equal(root.querySelector('.broom-guest-pill').hidden, false);
  assert.equal(root.querySelector('.broom-plus-btn'), null, 'no + button for guest');
  assert.equal(root.querySelector('.broom-buy-btn'), null, 'no Buy buttons for guest');
  assert.equal(root.querySelectorAll('.broom-wood-btn').length, WOODS.length, 'all six woods readable');
  assert.match(root.querySelector('.broom-chances').textContent, /95\.00%/);
  assert.equal(root.querySelector('.broom-guest-inline').textContent, GUEST_TEXT);

  // Guest can inspect an unowned wood's buy price and open All chances
  root.querySelector('[data-wood="aspen"]').click();
  assert.match(root.querySelector('.broom-buy-card').textContent, /150 Wolf Bucks/);
  assert.match(root.querySelector('.broom-buy-card').textContent, /12 Autumn Leaf/);
  root.querySelector('.broom-link').click();
  assert.equal(root.querySelectorAll('.broom-table tbody tr').length, STEPS.length);

  // ok state -> wallet, + button, picker, and Buy buttons work; cfg.on=false switches to closed
  client.setState({ ok: true, eq: 'pine', owned: {}, wb: 420, finds: { cone: 7 } });
  assert.equal(root.querySelector('.broom-wallet').textContent, '420 Wolf Bucks');
  root.querySelector('[data-wood="pine"]').click();
  assert.ok(root.querySelector('.broom-plus-btn'));
  assert.equal(root.querySelector('.broom-plus-btn').disabled, false);

  client.setCfg({ on: false });
  assert.equal(root.querySelector('.broom-state-text').textContent, CLOSED_TEXT);
  assert.equal(root.querySelector('.broom-layout').hidden, true);

  panel.dispose();
  assert.equal(panel.isOpen, false);
  assert.equal(root.children.length, 0);
  assert.equal(client.listenerCount(), 0);
});

test('press flow: disabled while in flight, strike result with aria-live, and state taken whole from client', async () => {
  const dom = setupDom();
  const root = dom.el('div');
  dom.doc.body.append(root);

  let resolveUp = null;
  const upCalls = [];
  const client = makeFakeClient({
    state: {
      ok: true,
      eq: 'juniper',
      owned: { juniper: { lv: 7, f: 0 } },
      wb: 400,
      finds: { lens: 3, compass: 1 },
    },
    onUp(wood, kind) {
      upCalls.push([wood, kind]);
      return new Promise((r) => { resolveUp = r; });
    },
  });

  const panel = createBroomPanel({ root, client, layers: null, doc: dom.doc, win: dom.win });
  panel.open();

  // At +7: three chance rows, lens preselected (3 > 1)
  assert.equal(root.querySelectorAll('.broom-chance-row').length, 3);
  const plusBtn = root.querySelector('.broom-plus-btn');
  assert.equal(plusBtn.disabled, false);

  // Switch rare find to compass (has 1, needs 1 at +7)
  root.querySelector('[data-rare-kind="compass"]').click();
  root.querySelector('.broom-plus-btn').click();

  assert.deepEqual(upCalls, [['juniper', 'compass']]);
  assert.equal(root.querySelector('.broom-plus-btn').disabled, true);
  assert.equal(root.querySelector('.broom-why').textContent, IN_FLIGHT_TEXT);

  // Second click while in flight is ignored
  root.querySelector('.broom-plus-btn').click();
  assert.equal(upCalls.length, 1);

  // Server sends an unpredictable state (model must take it whole, never its own arithmetic!)
  client.setState({
    ok: true,
    eq: 'juniper',
    owned: { pine: { lv: 4, f: 2 }, juniper: { lv: 5, f: 4 }, sage: { lv: 1, f: 0 } },
    wb: 987,
    finds: { pebble: 2, crane: 9, lens: 8, compass: 0 },
  });
  resolveUp({
    ok: true, act: 'up', wood: 'juniper', from: 7, to: 6, outcome: 'drop',
    r1: 6127, need: 3000, r2: 1110, drop: 3333, kind: 'compass',
  });
  await flush();

  // Panel shows the exact state from client (lv +5, f 4, 987 Wolf Bucks, sage owned), NOT lv +6
  assert.equal(root.querySelector('.broom-wallet').textContent, '987 Wolf Bucks');
  assert.equal(root.querySelector('.broom-bench-head .broom-lv').textContent, '+5');
  assert.match(root.querySelector('.broom-patience').textContent, /\+8\.00 from 4 misses/);
  assert.equal(root.querySelectorAll('.broom-chance-row').length, 2, 'back below +7 -> two chance rows');
  assert.equal(root.querySelector('.broom-nodrop').textContent, NO_DROP_TEXT);
  assert.equal(root.querySelector('.broom-picker [data-wood="sage"] .broom-lv').textContent, '+1');

  // Result shows both roll sentences and announces via aria-live
  const resultText = root.querySelector('.broom-result').textContent;
  assert.match(resultText, /Needed 30\.00 or less, rolled 61\.28/);
  assert.match(resultText, /Drop check: needed 33\.33 or less, rolled 11\.11/);
  assert.ok(root.querySelector('.broom-result-card.is-strike.is-drop'));
  const liveText = root.querySelector('[aria-live="polite"]').textContent;
  assert.match(liveText, /Utah Juniper dropped from \+7 to \+6/);
  assert.match(liveText, /Needed 30\.00 or less, rolled 61\.28/);

  // +5 needs 5 Lake Pebble, client only has 2 -> + button disabled with reason
  assert.equal(root.querySelector('.broom-plus-btn').disabled, true);
  assert.match(root.querySelector('.broom-why').textContent, /Not enough Lake Pebble/);

  // Flying overrides with "Land first"
  client.setFlying(true);
  client.emit('state');
  assert.equal(root.querySelector('.broom-plus-btn').disabled, true);
  assert.equal(root.querySelector('.broom-why').textContent, LAND_FIRST_TEXT);

  // +9 shows calm finished line and no + button
  client.setFlying(false);
  client.setState({
    ok: true, eq: 'juniper', owned: { juniper: { lv: MAX_LEVEL, f: 0 } }, wb: 987, finds: {},
  });
  assert.equal(root.querySelector('.broom-plus-btn'), null);
  assert.equal(root.querySelector('.broom-finished-line').textContent, FINISHED_TEXT);

  panel.dispose();
  assert.equal(client.listenerCount(), 0);
});

test('Esc closes panel (with and without layers) and returns focus to opener', () => {
  const dom = setupDom();
  const root = dom.el('div');
  const opener = dom.el('button');
  opener.textContent = 'Talk';
  dom.doc.body.append(opener, root);
  opener.focus();
  assert.equal(dom.doc.activeElement, opener);

  const client = makeFakeClient({ state: { ok: true, eq: 'pine', owned: {}, wb: 100, finds: {} } });

  // Standalone (layers: null)
  const p1 = createBroomPanel({ root, client, layers: null, doc: dom.doc, win: dom.win });
  p1.open();
  assert.equal(p1.isOpen, true);
  dom.win.dispatch('keydown', { key: 'Escape' });
  assert.equal(p1.isOpen, false);
  assert.equal(dom.doc.activeElement, opener, 'focus returned to opener on Esc');
  p1.dispose();

  // With createLayers
  const layers = createLayers({ api: {}, doc: dom.doc, win: dom.win });
  const p2 = createBroomPanel({ root, client, layers, doc: dom.doc, win: dom.win });
  opener.focus();
  p2.open();
  assert.equal(p2.isOpen, true);
  assert.equal(layers.isOpen('broom-master'), true);
  dom.win.dispatch('keydown', { key: 'Escape' });
  assert.equal(p2.isOpen, false);
  assert.equal(layers.isOpen('broom-master'), false);
  assert.equal(dom.doc.activeElement, opener, 'focus returned on layer Esc');
  p2.dispose();
  layers.dispose();
  assert.equal(client.listenerCount(), 0);
});

test('createBroomPicker lists owned brooms (starter included), equips on click, respects flying, and disposes cleanly', async () => {
  const dom = setupDom();
  const host = dom.el('div');
  dom.doc.body.append(host);

  const equipped = [];
  const client = makeFakeClient({
    state: {
      ok: true,
      eq: 'pine',
      owned: { aspen: { lv: 4, f: 1 } }, // pine omitted -> still owned at +0
      wb: 100,
      finds: {},
    },
    onEquip(wood) {
      equipped.push(wood);
      client.setState({ ...client.state, eq: wood });
      return Promise.resolve({ ok: true, act: 'equip', wood });
    },
  });

  const picker = createBroomPicker({ client });
  host.append(picker.el);

  const btns = picker.el.querySelectorAll('.broom-pick-btn');
  assert.equal(btns.length, 2);
  assert.equal(btns[0].dataset.wood, 'pine');
  assert.equal(btns[0].getAttribute('aria-pressed'), 'true');
  assert.match(btns[0].textContent, /Ponderosa Pine/);
  assert.match(btns[0].textContent, /\+0/);
  assert.match(btns[0].textContent, /Riding/);
  assert.equal(btns[1].dataset.wood, 'aspen');
  assert.match(btns[1].textContent, /Quaking Aspen/);
  assert.match(btns[1].textContent, /\+4/);

  // Clicking already-ridden pine does not send a redundant equip
  btns[0].click();
  assert.deepEqual(equipped, []);

  // Clicking aspen equips it and updates Riding badge from fresh state
  btns[1].click();
  await flush();
  assert.deepEqual(equipped, ['aspen']);
  assert.equal(picker.el.querySelector('[data-wood="aspen"]').getAttribute('aria-pressed'), 'true');
  assert.equal(picker.el.querySelector('[data-wood="pine"]').getAttribute('aria-pressed'), 'false');

  // Flying disables switching
  client.setFlying(true);
  picker.refresh();
  assert.equal(picker.el.querySelector('[data-wood="pine"]').disabled, true);
  assert.equal(picker.el.querySelector('.broom-picker-msg').textContent, LAND_FIRST_TEXT);

  // Model check for non-ok states
  assert.equal(buildPickerModel({ state: null }).message, LOADING_TEXT);
  assert.equal(buildPickerModel({ state: { ok: false, why: 'guest' } }).message, GUEST_TEXT);
  assert.equal(buildPickerModel({ state: { ok: false, why: 'wait' } }).message, WAIT_TEXT);
  assert.equal(buildPickerModel({ state: { ok: false, why: 'closed' } }).message, CLOSED_TEXT);

  picker.dispose();
  assert.equal(host.children.length, 0);
  assert.equal(client.listenerCount(), 0);
});

test('house style & copy hygiene: flat panels, broom- prefix, no gambling words or exclamation marks in UI copy', () => {
  const css = readFileSync(new URL('./broom.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /backdrop-filter|blur\(|ornate|carved|parchment/i);
  const sharedTokens = ['--panel-bg', '--panel-bg-hi', '--panel-border', '--panel-radius', '--panel-radius-sm', '--panel-shadow'];
  for (const t of sharedTokens) {
    assert.doesNotMatch(css, new RegExp(`(^|[;{\\s])${t}\\s*:`), `broom.css must read ${t}, never define it`);
  }
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

  // Scan visible text produced across ok, guest, max, table, and all refusal codes
  const texts = [
    GUEST_TEXT, WAIT_TEXT, CLOSED_TEXT, LAND_FIRST_TEXT, FINISHED_TEXT, NO_DROP_TEXT, IN_FLIGHT_TEXT,
    allChancesTable().patienceNote,
    ...REFUSAL_CODES.map((c) => refusalText(c, c === 'no_finds' ? { kind: 'cone', need: 2, have: 0 } : {})),
  ];
  for (const w of WOODS) {
    const p = priceOf(w.id);
    if (p) texts.push(kindById(p.kind).name);
  }
  for (const k of RARE_KINDS) texts.push(kindById(k).name);

  for (const t of texts) {
    assert.doesNotMatch(t, /\b(bet|jackpot|lucky|win|gamble|spin|odds)\b/i, `no gambling word: ${t}`);
    assert.doesNotMatch(t, /!/, `no exclamation hype: ${t}`);
  }
});
