// The client side of the season buy (src/econ/client.js: wdBuy, cfg.wardrobe, the 'hands' slot), as the wear panel and
// the stall window use it (docs/designs/wardrobe-christmas.md section 14).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ready, econState, item } from '../econ/testkit.mjs';
import { normalizeState, wardrobeCfg } from '../econ/client.js';
import { SEASON_SHOP } from '../../shared/econ-season.js';

test('wdBuy sends econ_wd_buy with a fresh req and the piece id; its key is busy until the answer', () => {
  const k = ready({ state: econState({ silver: 900 }) });
  const req = k.client.wdBuy('wear.hat.santa-hat');
  assert.equal(typeof req, 'string');
  assert.deepEqual(k.net.last(), { t: 'econ_wd_buy', req, kind: 'wear.hat.santa-hat' });
  assert.equal(k.client.isBusy('wd:wear.hat.santa-hat'), true);
  assert.equal(k.client.wdBuy('wear.hat.santa-hat'), null, 'the same piece is not asked for twice');
  assert.equal(k.net.of('econ_wd_buy').length, 1);
  assert.equal(typeof k.client.wdBuy('wear.top.ugly-sweater'), 'string', 'another piece has its own key');
  const results = [];
  k.client.on('result', (r) => results.push(r));
  k.net.recv({ t: 'econ_result', req, ok: false, code: 'not_at_place', place: 'Joe Crowley Student Union' });
  assert.equal(k.client.isBusy('wd:wear.hat.santa-hat'), false);
  assert.equal(results.length, 1);
  assert.equal(results[0].ok, false);
  assert.equal(results[0].code, 'not_at_place');
  assert.deepEqual(results[0].action, { t: 'econ_wd_buy', req, kind: 'wear.hat.santa-hat' });
});

test('cfg.wardrobe: null until the server sends its sale state; then sale, endsAt and the clock skew', () => {
  const k = ready({ state: econState() });
  assert.equal(k.client.cfg.wardrobe, null);
  const seen = [];
  k.client.on('cfg', (c) => seen.push(c));
  const serverNow = Date.now() + 90_000;
  k.net.recv({ t: 'econ_cfg', on: true, book: false, market: false, wardrobe: { sale: true, endsAt: SEASON_SHOP.endsAt, now: serverNow } });
  const w = k.client.cfg.wardrobe;
  assert.equal(w.sale, true);
  assert.equal(w.endsAt, SEASON_SHOP.endsAt);
  assert.ok(Math.abs(w.skewMs - 90_000) < 5000, `skew ${w.skewMs}`);
  assert.equal(seen.at(-1).wardrobe.sale, true);
  k.net.recv({ t: 'econ_cfg', on: true, book: false, market: false });
  assert.equal(k.client.cfg.wardrobe, null, 'a server without the switch sends none');
});

test('wardrobeCfg: only a well-formed sale state is kept', () => {
  assert.equal(wardrobeCfg(null, 0), null);
  assert.equal(wardrobeCfg(true, 0), null);
  assert.equal(wardrobeCfg({ sale: true }, 0), null);
  assert.equal(wardrobeCfg({ sale: true, endsAt: 'x', now: 1 }, 0), null);
  assert.equal(wardrobeCfg({ sale: true, endsAt: {}, now: 1 }, 0), null);
  assert.deepEqual(wardrobeCfg({ sale: 1, endsAt: 10, now: 7 }, 5), { sale: false, endsAt: 10, skewMs: 2 }, 'sale is true only for true');
  assert.deepEqual(wardrobeCfg({ sale: true, endsAt: 10, now: 7 }, 5), { sale: true, endsAt: 10, skewMs: 2 });
});

test('a worn piece in the hands slot keeps its slot in the client state', () => {
  const st = normalizeState(econState({ items: [
    { ...item(1, 'wear.hands.red-wool-gloves', null), place: 'worn', wearSlot: 'hands' },
    { ...item(2, 'wear.hat.santa-hat', null), place: 'worn', wearSlot: 'hat' },
    { ...item(3, 'wear.top.ugly-sweater', null), place: 'worn', wearSlot: 'neck' },
  ] }));
  assert.deepEqual(st.items.map((it) => it.wearSlot), ['hands', 'hat', null], 'a slot this build does not know reads as none');
});
