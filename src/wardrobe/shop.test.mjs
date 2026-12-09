// Christmas stall window (src/wardrobe/shop.js, shop.css): seven rows, disabled reasons and priority, confirm flow,
// stale-state guard, busy key, offline toast, Show me, 30 s countdown refresh and cleanup, closed states, no state,
// blocked layers, holder change, text-only piece names, and desktop/phone layout rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createSeasonShop, SHOP_ID, BUY_ID, REFRESH_MS, CLOSED_TEXT, freeBagSlots,
} from './shop.js';
import { createLayers } from '../econ/layers.js';
import { WAIT_TEXT, NO_STATE_TEXT } from '../econ/inventory.js';
import { money } from '../econ/money.js';
import { ready, econState, item } from '../econ/testkit.mjs';
import { cssRules, cascade, decl, evalLength } from '../econ/csstest.mjs';
import { SEASON_SHOP, WEAR_SLOT_LABEL, seasonRack } from '../../shared/econ-season.js';
import { SLOTS_PER_PAGE } from '../../shared/econ.js';

const HOUR = 3_600_000;
const MIN = 60_000;

function fullBag(count = SLOTS_PER_PAGE) {
  return Array.from({ length: count }, (_, i) => item(100 + i, 'book.cse', i));
}

function setup({
  state = { silver: 1240, atJoe: true, pages: 1, items: [] },
  saleState = null,
  atStall = null,
  autoFocus = () => false,
  blocked = () => false,
  open = true,
  rack = undefined,
} = {}) {
  const k = ready({ state: state === null ? null : state });
  // Track live client subscriptions so dispose() leak tests can verify every unsub ran
  let liveSubs = 0;
  const origOn = k.client.on;
  k.client.on = (ev, cb) => {
    liveSubs++;
    const off = origOn(ev, cb);
    let done = false;
    return () => {
      if (!done) { done = true; liveSubs--; }
      return off();
    };
  };

  let clockNow = SEASON_SHOP.endsAt - (3 * 24 + 4) * HOUR - 5 * MIN;
  const s = saleState || { on: true, open: true, endsAt: SEASON_SHOP.endsAt };
  const sale = () => ({ on: s.on, open: s.open, endsAt: s.endsAt, now: clockNow });

  let standing = atStall;
  const isAtStall = () => (typeof standing === 'function' ? standing() : standing != null ? !!standing : !!k.client.state?.atJoe);

  let guided = 0;
  const guideToStall = () => { guided++; };

  // Wrap timers so tests can count active timers and verify timer cleanup
  let activeTimers = 0;
  const timerIds = new Set();
  const setTimer = (fn, ms) => {
    const id = k.setTimer(() => {
      if (timerIds.delete(id)) activeTimers--;
      fn();
    }, ms);
    timerIds.add(id);
    activeTimers++;
    return id;
  };
  const clearTimer = (id) => {
    if (timerIds.delete(id)) activeTimers--;
    k.clearTimer(id);
  };
  const tick = (ms) => {
    clockNow += ms;
    k.advance(ms);
  };

  const layers = createLayers({ api: {}, doc: k.doc, win: k.win, blocked });
  const shop = createSeasonShop({
    client: k.client,
    layers,
    toast: k.toast,
    sale,
    atStall: isAtStall,
    guideToStall,
    autoFocus,
    doc: k.doc,
    win: k.win,
    setTimer,
    clearTimer,
    ...(rack ? { rack } : {}),
  });
  if (open) shop.open();

  return {
    ...k,
    layers,
    shop,
    saleState: s,
    get now() { return clockNow; },
    set now(v) { clockNow = v; },
    setAtStall(v) { standing = v; },
    get guided() { return guided; },
    get activeTimers() { return activeTimers; },
    get liveSubs() { return liveSubs; },
    tick,
    row(kind) { return shop.el.querySelector(`[data-wd-kind="${kind}"]`); },
    confirm() { return k.hud.querySelector(`[data-win="${BUY_ID}"]`); },
  };
}

test('seven rows in seasonRack() order with icons, colours, names, slots, prices, and header Wolf Bucks', () => {
  const t = setup({ state: { silver: 1240, atJoe: true, pages: 1, items: [] } });
  assert.equal(t.shop.isOpen, true);
  assert.equal(t.shop.el.getAttribute('data-win'), SHOP_ID);
  assert.equal(t.shop.el.getAttribute('role'), 'dialog');
  assert.equal(t.shop.el.getAttribute('aria-label'), 'Christmas stall');
  assert.equal(t.shop.el.querySelector('.mmo-win-title').textContent, 'Christmas stall');
  assert.equal(t.shop.el.querySelector('.mmo-x').getAttribute('aria-label'), 'Close Christmas stall');
  assert.equal(t.shop.el.querySelector('.wd-silver').textContent, '1,240 Wolf Bucks');
  assert.equal(t.shop.el.querySelector('.wd-left').textContent, 'Sale ends in 3 d 4 h');
  assert.equal(t.shop.el.querySelector('.wd-away'), null, 'no away banner while at the stall');

  const expected = seasonRack();
  assert.equal(expected.length, 7);
  const rows = t.shop.el.querySelectorAll('[data-wd-kind]');
  assert.equal(rows.length, 7);
  assert.deepEqual(rows.map((r) => r.getAttribute('data-wd-kind')), expected.map((p) => p.id));

  for (let i = 0; i < expected.length; i++) {
    const p = expected[i];
    const r = rows[i];
    assert.equal(r.querySelector('.wd-row-name').textContent, p.name);
    assert.equal(r.querySelector('.wd-row-slot').textContent, WEAR_SLOT_LABEL[p.wearSlot]);
    assert.equal(r.querySelector('.wd-price').textContent, money(p.seasonPrice));
    const ico = r.querySelector('.wd-row-ico');
    assert.ok(ico.innerHTML.includes('<svg'), `${p.id} has svg icon`);
    const hex = '#' + p.color.toString(16).padStart(6, '0');
    assert.equal(ico.style.getPropertyValue('--econ-c'), hex, `${p.id} icon colour`);
    const btn = r.querySelector('.wd-buy');
    assert.equal(btn.textContent, 'Buy');
    assert.equal(btn.disabled, false);
    assert.equal(btn.getAttribute('aria-label'), `Buy ${p.name} for ${money(p.seasonPrice)}`);
    assert.equal(r.querySelector('.wd-why'), null);
  }
  t.shop.dispose();
});

test('disabled reasons and priority: Walk to the stall > Bag is full > Not enough Wolf Bucks > busy (no reason)', () => {
  // 1. All four conditions hold at once: away, bag full, balance 0, busy -> "Walk to the stall"
  const t = setup({ state: { silver: 0, atJoe: false, pages: 1, items: fullBag(45) } });
  t.client.wdBuy('wear.hat.santa-hat'); // makes wd:wear.hat.santa-hat busy
  const santa = () => t.row('wear.hat.santa-hat');
  assert.equal(santa().querySelector('.wd-buy').disabled, true);
  assert.equal(santa().querySelector('.wd-why').textContent, 'Walk to the stall');
  assert.match(santa().querySelector('.wd-buy').getAttribute('aria-label'), /Walk to the stall/);
  assert.equal(santa().querySelectorAll('.wd-why').length, 1, 'only one reason shown');

  // 2. Now at stall, still bag full + balance 0 + busy -> "Bag is full"
  t.net.recv(econState({ rev: 2, silver: 0, atJoe: true, pages: 1, items: fullBag(45) }));
  assert.equal(santa().querySelector('.wd-buy').disabled, true);
  assert.equal(santa().querySelector('.wd-why').textContent, 'Bag is full');
  assert.match(santa().querySelector('.wd-buy').getAttribute('aria-label'), /Bag is full/);

  // 3. Bag has room (pages: 2 gives 90 slots, 45 used -> 45 free), still balance 400 (< 500) + busy -> "Not enough Wolf Bucks"
  t.net.recv(econState({ rev: 3, silver: 400, atJoe: true, pages: 2, items: fullBag(45) }));
  assert.equal(santa().querySelector('.wd-buy').disabled, true);
  assert.equal(santa().querySelector('.wd-why').textContent, 'Not enough Wolf Bucks');
  assert.match(santa().querySelector('.wd-buy').getAttribute('aria-label'), /Not enough Wolf Bucks/);
  // Meanwhile a 350 WB piece is affordable and not busy -> enabled
  const gloves = t.row('wear.hands.red-wool-gloves');
  assert.equal(gloves.querySelector('.wd-buy').disabled, false);
  assert.equal(gloves.querySelector('.wd-why'), null);

  // 4. Enough Wolf Bucks (500 >= 500), at stall, room in bag, still busy -> disabled with NO reason text
  t.net.recv(econState({ rev: 4, silver: 500, atJoe: true, pages: 2, items: fullBag(45) }));
  assert.equal(t.client.isBusy('wd:wear.hat.santa-hat'), true);
  assert.equal(santa().querySelector('.wd-buy').disabled, true);
  assert.equal(santa().querySelector('.wd-why'), null, 'busy shows no reason text');
  assert.equal(santa().querySelector('.wd-buy').getAttribute('aria-label'), 'Buy Santa Hat for 500 Wolf Bucks');

  // 5. Request finishes -> enabled
  const req = t.net.of('econ_wd_buy')[0].req;
  t.net.recv({ t: 'econ_result', req, ok: true });
  assert.equal(t.client.isBusy('wd:wear.hat.santa-hat'), false);
  assert.equal(santa().querySelector('.wd-buy').disabled, false);
  assert.equal(santa().querySelector('.wd-why'), null);

  // freeBagSlots helper edge cases: unusable pages counts as 1 page; non-bag places do not count
  assert.equal(freeBagSlots({ pages: undefined, items: fullBag(45) }), 0);
  assert.equal(freeBagSlots({ pages: 0, items: fullBag(44) }), 1);
  assert.equal(freeBagSlots({ pages: 'bad', items: fullBag(45) }), 0);
  assert.equal(freeBagSlots({
    pages: 1,
    items: [
      ...fullBag(44),
      item(200, 'wear.hat.santa-hat', null, { place: 'worn', wearSlot: 'hat' }),
      item(201, 'chest.book', null, { place: 'pending' }),
      item(202, 'book.cse', null, { place: 'listed' }),
    ],
  }), 1);
  t.shop.dispose();
});

test('Buy -> confirm -> OK sends exactly one econ_wd_buy with piece id and no price; does not toast results', () => {
  const t = setup({ state: { silver: 500, atJoe: true, pages: 1, items: [] } });
  t.row('wear.hat.santa-hat').querySelector('.wd-buy').click();

  const dlg = t.confirm();
  assert.ok(dlg, 'confirm opened on layer stack');
  assert.equal(dlg.getAttribute('role'), 'alertdialog');
  assert.equal(dlg.getAttribute('data-win'), BUY_ID);
  assert.equal(dlg.querySelector('.econ-confirm-text').textContent, 'Buy Santa Hat for 500 Wolf Bucks? It goes to your Bag. There is no refund.');
  assert.equal(dlg.querySelector('.econ-cancel').textContent, 'Cancel');
  assert.equal(dlg.querySelector('.econ-ok').textContent, 'Buy for 500 Wolf Bucks');
  assert.equal(t.net.of('econ_wd_buy').length, 0, 'nothing sent before OK');

  const okBtn = dlg.querySelector('.econ-ok');
  okBtn.click();
  okBtn.click(); // second click on detached button must still never send twice
  assert.equal(t.confirm(), null, 'confirm closed');
  const buys = t.net.of('econ_wd_buy');
  assert.equal(buys.length, 1);
  assert.deepEqual(Object.keys(buys[0]).sort(), ['kind', 'req', 't']);
  assert.equal(buys[0].kind, 'wear.hat.santa-hat');
  assert.equal('price' in buys[0], false, 'client never sends a price');
  assert.equal('seasonPrice' in buys[0], false);

  // Shop repainted busy while awaiting server reply; server result does not toast from shop
  assert.equal(t.row('wear.hat.santa-hat').querySelector('.wd-buy').disabled, true);
  t.net.recv({ t: 'econ_result', req: buys[0].req, ok: true });
  t.net.recv(econState({ rev: 2, silver: 0, atJoe: true, pages: 1, items: [item(1, 'wear.hat.santa-hat', 0)] }));
  assert.deepEqual(t.toasts, [], 'shop does not toast buy results');
  assert.equal(t.shop.el.querySelector('.wd-silver').textContent, '0 Wolf Bucks');
  t.shop.dispose();
});

test('Cancel sends nothing; Esc closes confirm first and window second', () => {
  const t = setup({ state: { silver: 900, atJoe: true, pages: 1, items: [] } });
  t.row('wear.hat.santa-hat').querySelector('.wd-buy').click();
  assert.ok(t.confirm());
  t.confirm().querySelector('.econ-cancel').click();
  assert.equal(t.confirm(), null);
  assert.equal(t.shop.isOpen, true);
  assert.equal(t.net.of('econ_wd_buy').length, 0);

  // Esc closes confirm first, then shop
  t.row('wear.hat.santa-hat').querySelector('.wd-buy').click();
  assert.ok(t.confirm());
  t.win.dispatch('keydown', { key: 'Escape' });
  assert.equal(t.confirm(), null, 'first Esc closes confirm');
  assert.equal(t.shop.isOpen, true, 'shop stays open');
  t.win.dispatch('keydown', { key: 'Escape' });
  assert.equal(t.shop.isOpen, false, 'second Esc closes shop');
  assert.equal(t.net.of('econ_wd_buy').length, 0);
  t.shop.dispose();
});

test('state change between Buy and OK (walked away, spent money, Bag filled) sends nothing', () => {
  // 1. Walked away before OK
  const t1 = setup({ state: { silver: 900, atJoe: true, pages: 1, items: [] } });
  t1.row('wear.hat.santa-hat').querySelector('.wd-buy').click();
  t1.net.recv(econState({ rev: 2, silver: 900, atJoe: false, pages: 1, items: [] }));
  assert.ok(t1.confirm(), 'confirm still open until OK or cancel');
  t1.confirm().querySelector('.econ-ok').click();
  assert.equal(t1.confirm(), null);
  assert.equal(t1.net.of('econ_wd_buy').length, 0, 'walked away: nothing sent');
  t1.shop.dispose();

  // 2. Spent the money before OK
  const t2 = setup({ state: { silver: 900, atJoe: true, pages: 1, items: [] } });
  t2.row('wear.hat.santa-hat').querySelector('.wd-buy').click();
  t2.net.recv(econState({ rev: 2, silver: 499, atJoe: true, pages: 1, items: [] }));
  t2.confirm().querySelector('.econ-ok').click();
  assert.equal(t2.confirm(), null);
  assert.equal(t2.net.of('econ_wd_buy').length, 0, 'not enough Wolf Bucks: nothing sent');
  t2.shop.dispose();

  // 3. Bag filled before OK
  const t3 = setup({ state: { silver: 900, atJoe: true, pages: 1, items: [] } });
  t3.row('wear.hat.santa-hat').querySelector('.wd-buy').click();
  t3.net.recv(econState({ rev: 2, silver: 900, atJoe: true, pages: 1, items: fullBag(45) }));
  t3.confirm().querySelector('.econ-ok').click();
  assert.equal(t3.confirm(), null);
  assert.equal(t3.net.of('econ_wd_buy').length, 0, 'Bag filled: nothing sent');
  t3.shop.dispose();

  // 4. Sale ended between Buy and OK (before the 30 s tick): sends nothing and repaints to closed
  const t4 = setup({ state: { silver: 900, atJoe: true, pages: 1, items: [] } });
  t4.row('wear.hat.santa-hat').querySelector('.wd-buy').click();
  t4.now = SEASON_SHOP.endsAt;
  t4.confirm().querySelector('.econ-ok').click();
  assert.equal(t4.confirm(), null);
  assert.equal(t4.net.of('econ_wd_buy').length, 0, 'sale ended: nothing sent');
  assert.equal(t4.shop.el.querySelector('.wd-closed').textContent, CLOSED_TEXT);
  assert.equal(t4.activeTimers, 0);
  t4.shop.dispose();

  // 5. Injected atStall() overrides state.atJoe
  const t5 = setup({ state: { silver: 900, atJoe: true, pages: 1, items: [] }, atStall: false });
  assert.equal(t5.row('wear.hat.santa-hat').querySelector('.wd-buy').disabled, true);
  assert.equal(t5.row('wear.hat.santa-hat').querySelector('.wd-why').textContent, 'Walk to the stall');
  t5.setAtStall(true);
  t5.shop.render();
  assert.equal(t5.row('wear.hat.santa-hat').querySelector('.wd-buy').disabled, false);
  t5.shop.dispose();
});

test('busy key: wdBuy returning null while busy toasts WAIT_TEXT and sends no duplicate', () => {
  const t = setup({ state: { silver: 900, atJoe: true, pages: 1, items: [] } });
  t.row('wear.hat.santa-hat').querySelector('.wd-buy').click();
  // Request for the same piece starts before OK is pressed
  const firstReq = t.client.wdBuy('wear.hat.santa-hat');
  assert.ok(firstReq);
  assert.equal(t.net.of('econ_wd_buy').length, 1);

  t.confirm().querySelector('.econ-ok').click();
  assert.equal(t.confirm(), null);
  assert.equal(t.net.of('econ_wd_buy').length, 1, 'no second econ_wd_buy sent');
  assert.deepEqual(t.toasts, [WAIT_TEXT]);
  t.shop.dispose();
});

test('offline (client.canAct false): OK toasts offline text and sends nothing', () => {
  const k = ready({ state: { silver: 900, atJoe: true, pages: 1, items: [] } });
  const layers = createLayers({ api: {}, doc: k.doc, win: k.win });
  let wdBuyCalls = 0;
  const offlineClient = {
    get state() { return k.client.state; },
    get canAct() { return false; },
    isBusy: () => false,
    wdBuy: () => { wdBuyCalls++; return null; },
    on: () => () => {},
  };
  const shop = createSeasonShop({
    client: offlineClient,
    layers,
    toast: k.toast,
    sale: () => ({ on: true, open: true, endsAt: SEASON_SHOP.endsAt, now: SEASON_SHOP.endsAt - HOUR }),
    atStall: () => true,
    autoFocus: () => false,
    doc: k.doc,
    win: k.win,
    setTimer: k.setTimer,
    clearTimer: k.clearTimer,
  });
  shop.open();
  shop.el.querySelector('[data-wd-kind="wear.hat.santa-hat"] .wd-buy').click();
  k.hud.querySelector(`[data-win="${BUY_ID}"] .econ-ok`).click();
  assert.equal(wdBuyCalls, 0);
  assert.deepEqual(k.toasts, ['Not connected to the campus server right now.']);
  shop.dispose();
});

test('away from the stall: notice names the Joe bookstore counter, Show me calls guideToStall and closes', () => {
  const t = setup({ state: { silver: 900, atJoe: false, pages: 1, items: [] } });
  const away = t.shop.el.querySelector('.wd-away');
  assert.ok(away);
  assert.equal(
    away.querySelector('.wd-away-text').textContent,
    `The stall is at ${SEASON_SHOP.places[0].label}. Walk there to buy.`,
  );
  assert.equal(
    away.querySelector('.wd-away-text').textContent,
    'The stall is at the Joe bookstore counter. Walk there to buy.',
  );
  const show = away.querySelector('.wd-show');
  assert.equal(show.textContent, 'Show me');
  show.click();
  assert.equal(t.guided, 1);
  assert.equal(t.shop.isOpen, false);
  assert.equal(t.activeTimers, 0, 'timer stopped on close');
  t.shop.dispose();
});

test('countdown text refreshes every 30 s; timer stops on close, Esc and dispose; dispose unsubscribes all listeners', () => {
  const t = setup({ state: { silver: 900, atJoe: true, pages: 1, items: [] }, open: false });
  assert.equal(t.activeTimers, 0, 'no timer before open');
  assert.equal(t.liveSubs, 4, 'subscribed to state, cfg, pending, holder');

  t.now = SEASON_SHOP.endsAt - 42 * MIN - 20_000;
  t.shop.open();
  assert.equal(t.shop.el.querySelector('.wd-left').textContent, 'Sale ends in 42 min');
  assert.equal(t.activeTimers, 1);

  t.tick(REFRESH_MS - 1);
  assert.equal(t.shop.el.querySelector('.wd-left').textContent, 'Sale ends in 42 min', 'not before 30 s');
  t.tick(1);
  assert.equal(t.shop.el.querySelector('.wd-left').textContent, 'Sale ends in 41 min', 'refreshed at 30 s');
  assert.equal(t.activeTimers, 1);

  // close() stops timer
  t.shop.close();
  assert.equal(t.activeTimers, 0);
  t.tick(REFRESH_MS * 3);
  assert.equal(t.activeTimers, 0);

  // Esc (stack close) stops timer and closes any open confirm
  t.shop.open();
  assert.equal(t.activeTimers, 1);
  t.row('wear.hat.santa-hat').querySelector('.wd-buy').click();
  assert.ok(t.confirm());
  t.layers.close(SHOP_ID);
  assert.equal(t.shop.isOpen, false);
  assert.equal(t.confirm(), null);
  assert.equal(t.activeTimers, 0);

  // dispose() stops timer, closes window and confirm, and unsubscribes every client listener
  t.shop.open();
  t.row('wear.hat.santa-hat').querySelector('.wd-buy').click();
  assert.equal(t.activeTimers, 1);
  t.shop.dispose();
  assert.equal(t.shop.isOpen, false);
  assert.equal(t.confirm(), null);
  assert.equal(t.activeTimers, 0);
  assert.equal(t.liveSubs, 0, 'every client.on listener unsubscribed');
  t.tick(REFRESH_MS * 3);
  assert.equal(t.activeTimers, 0);
});

test('closed states: sale().on false never opens; sale().open false shows closed list; closing while open repaints and closes confirm', () => {
  // 1. sale().on false: open() does nothing
  const off = setup({ saleState: { on: false, open: false, endsAt: SEASON_SHOP.endsAt }, open: false });
  off.shop.open();
  assert.equal(off.shop.isOpen, false);
  assert.equal(off.shop.el.isConnected, false);
  assert.equal(off.activeTimers, 0);
  off.shop.dispose();

  // 2. sale().open false: closed paragraph + plain list of names without buttons and without prices
  const closed = setup({ saleState: { on: true, open: false, endsAt: SEASON_SHOP.endsAt } });
  assert.equal(closed.shop.isOpen, true);
  assert.equal(closed.shop.el.querySelector('.wd-closed').textContent, CLOSED_TEXT);
  assert.equal(closed.shop.el.querySelector('.wd-closed').textContent, 'The stall is closed. Pieces you own are yours to keep.');
  assert.equal(closed.shop.el.querySelector('.wd-shop-body').querySelectorAll('button').length, 0, 'no Buy or Show me buttons');
  assert.equal(closed.shop.el.querySelector('.wd-price'), null, 'no prices');
  assert.equal(closed.shop.el.querySelector('.wd-away'), null, 'no away notice');
  assert.equal(closed.shop.el.querySelector('.wd-left'), null, 'no countdown');
  const closedRows = closed.shop.el.querySelectorAll('[data-wd-kind]');
  assert.deepEqual(closedRows.map((r) => r.querySelector('.wd-row-name').textContent), seasonRack().map((p) => p.name));
  assert.equal(closed.activeTimers, 0, 'no countdown timer when already closed');
  closed.shop.dispose();

  // 3. Sale closes by time passing while open (30 s refresh sees now >= endsAt)
  const expiring = setup({ state: { silver: 900, atJoe: true, pages: 1, items: [] }, open: false });
  expiring.now = SEASON_SHOP.endsAt - 10_000;
  expiring.shop.open();
  assert.equal(expiring.shop.el.querySelector('.wd-left').textContent, 'Sale ends in under a minute');
  expiring.row('wear.hat.santa-hat').querySelector('.wd-buy').click();
  assert.ok(expiring.confirm());

  expiring.tick(REFRESH_MS); // now is 20 s past endsAt
  assert.equal(expiring.confirm(), null, 'open confirm closed when sale ended');
  assert.equal(expiring.shop.el.querySelector('.wd-closed').textContent, CLOSED_TEXT);
  assert.equal(expiring.shop.el.querySelector('.wd-shop-body').querySelectorAll('button').length, 0);
  assert.equal(expiring.shop.el.querySelector('.wd-price'), null);
  assert.equal(expiring.activeTimers, 0, 'timer stopped once closed');
  expiring.shop.dispose();

  // 4. Sale closes by cfg event while open (WARDROBE_SALE=0)
  const cfgStop = setup({ state: { silver: 900, atJoe: true, pages: 1, items: [] } });
  cfgStop.row('wear.hat.santa-hat').querySelector('.wd-buy').click();
  assert.ok(cfgStop.confirm());
  cfgStop.saleState.open = false;
  cfgStop.net.recv({ t: 'econ_cfg', on: true, book: false, market: false, wardrobe: { sale: false, endsAt: SEASON_SHOP.endsAt, now: cfgStop.now } });
  assert.equal(cfgStop.confirm(), null, 'open confirm closed on cfg');
  assert.equal(cfgStop.shop.el.querySelector('.wd-closed').textContent, CLOSED_TEXT);
  assert.equal(cfgStop.shop.el.querySelector('.wd-shop-body').querySelectorAll('button').length, 0);
  assert.equal(cfgStop.activeTimers, 0);

  // 5. Feature switch turned off by cfg while open closes the window
  cfgStop.saleState.on = false;
  cfgStop.net.recv({ t: 'econ_cfg', on: true, book: false, market: false });
  assert.equal(cfgStop.shop.isOpen, false);
  cfgStop.shop.dispose();
});

test('no state shows NO_STATE_TEXT and nothing else; repaints once state lands', () => {
  const t = setup({ state: null });
  const body = t.shop.el.querySelector('.wd-shop-body');
  assert.equal(body.children.length, 1);
  assert.equal(body.textContent, NO_STATE_TEXT);
  assert.equal(body.querySelectorAll('[data-wd-kind]').length, 0);
  assert.equal(body.querySelectorAll('button').length, 0);

  // State arrives while open -> repaints full shop
  t.net.recv(econState({ rev: 1, silver: 700, atJoe: true, pages: 1, items: [] }));
  assert.equal(body.querySelectorAll('[data-wd-kind]').length, 7);
  assert.equal(body.querySelector('.wd-silver').textContent, '700 Wolf Bucks');
  t.shop.dispose();
});

test('layers.blocked prevents open; double open is a no-op; autoFocus focuses close button unless false', () => {
  let isBlocked = true;
  const t = setup({ blocked: () => isBlocked, autoFocus: () => true, open: false });
  t.shop.open();
  assert.equal(t.shop.isOpen, false, 'blocked: does not open');
  assert.equal(t.shop.el.isConnected, false);
  assert.equal(t.activeTimers, 0);

  isBlocked = false;
  t.shop.open();
  assert.equal(t.shop.isOpen, true);
  assert.equal(t.doc.activeElement, t.shop.el.querySelector('.mmo-x'), 'autoFocus focuses close button');
  const timersAfterFirst = t.activeTimers;
  t.shop.open(); // already open -> no-op
  assert.equal(t.activeTimers, timersAfterFirst);
  t.shop.dispose();

  const noFocus = setup({ autoFocus: () => false, open: false });
  noFocus.doc.activeElement = null;
  noFocus.shop.open();
  assert.equal(noFocus.doc.activeElement, null, 'autoFocus false does not move focus');
  noFocus.shop.dispose();
});

test('holder change closes an open confirm and repaints to no-state', () => {
  const t = setup({ state: { silver: 900, atJoe: true, pages: 1, items: [] } });
  t.row('wear.hat.santa-hat').querySelector('.wd-buy').click();
  assert.ok(t.confirm());

  // Trigger a real holder change on the ECON client (sign-out)
  t.year.set({ holderKind: 'guest' }, 'signed_out');
  assert.equal(t.confirm(), null, 'confirm closed on holder event');
  assert.equal(t.shop.isOpen, true, 'shop window stays open with no-state text');
  assert.equal(t.shop.el.querySelector('.wd-shop-body').textContent, NO_STATE_TEXT);

  // New holder state arrives; direct onHolder() also closes a confirm
  t.net.recv(econState({ rev: 2, silver: 900, atJoe: true, pages: 1, items: [] }));
  t.row('wear.hat.santa-hat').querySelector('.wd-buy').click();
  assert.ok(t.confirm());
  t.shop.onHolder();
  assert.equal(t.confirm(), null, 'direct onHolder() closes confirm');
  t.shop.dispose();
});

test('piece name is set as text, never parsed as HTML (in rows, confirm, and closed list)', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const fakeRack = () => [{
    id: 'wear.hat.santa-hat',
    name: evil,
    wearSlot: 'hat',
    color: 0xd42a2a,
    seasonPrice: 500,
  }];
  const t = setup({ state: { silver: 900, atJoe: true, pages: 1, items: [] }, rack: fakeRack });
  const nameEl = t.row('wear.hat.santa-hat').querySelector('.wd-row-name');
  assert.equal(nameEl.textContent, evil);
  assert.equal(nameEl.innerHTML, '', 'name set via textContent, not innerHTML');

  t.row('wear.hat.santa-hat').querySelector('.wd-buy').click();
  const confirmText = t.confirm().querySelector('.econ-confirm-text');
  assert.ok(confirmText.textContent.includes(evil));
  assert.equal(confirmText.innerHTML, '', 'confirm text set via textContent');
  t.confirm().querySelector('.econ-cancel').click();

  t.saleState.open = false;
  t.shop.render();
  const closedName = t.row('wear.hat.santa-hat').querySelector('.wd-row-name');
  assert.equal(closedName.textContent, evil);
  assert.equal(closedName.innerHTML, '', 'closed name set via textContent');

  // Static check: shop.js uses innerHTML only for iconSvg (from iconFor)
  const src = readFileSync(new URL('./shop.js', import.meta.url), 'utf8');
  const innerHtmlLines = src.split('\n').filter((l) => l.includes('innerHTML'));
  assert.ok(innerHtmlLines.length > 0);
  for (const l of innerHtmlLines) assert.match(l, /ico\.innerHTML\s*=\s*iconSvg;/, l);
  t.shop.dispose();
});

// ---- CSS & layout checks (flat panels, control-zone variables on phones, desktop width, row wrap at 320 px)
const readCss = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const SHOP_CSS = readCss('./shop.css');
const SHOP_JS = readCss('./shop.js');
const UI_CSS = readCss('../ui/ui.css');
const ALL_CSS = [
  ...cssRules(UI_CSS),
  ...cssRules(readCss('../mmo/mmo.css')),
  ...cssRules(readCss('../econ/econ.css')),
  ...cssRules(SHOP_CSS),
];
const LANDSCAPE = (m) => m.includes('orientation: landscape') && m.includes('max-height: 520px');

test('shop.css and shop.js follow the flat-panel rules and shared UI tokens', () => {
  const forbidden = /mmo-theme-a|ornate|carved|parchment|backdrop-filter|blur\(/;
  for (const [name, src] of [['shop.css', SHOP_CSS], ['shop.js', SHOP_JS]]) {
    const hits = [];
    src.split('\n').forEach((l, i) => { if (forbidden.test(l)) hits.push(`${name}:${i + 1}: ${l.trim()}`); });
    assert.deepEqual(hits, []);
  }
  const shared = ['--panel-bg', '--panel-bg-hi', '--panel-border', '--panel-radius', '--panel-radius-sm', '--panel-shadow'];
  for (const n of shared) assert.doesNotMatch(SHOP_CSS, new RegExp(`(^|[;{\\s])${n}\\s*:`), `shop.css must not define ${n}`);
  const uiTok = (n) => new RegExp(`${n}:\\s*([^;]+);`).exec(UI_CSS)[1].trim();
  const shopTok = (n) => new RegExp(`${n}:\\s*([^;]+);`).exec(SHOP_CSS)[1].trim();
  for (const [e, n] of [
    ['--e-bg', '--panel-bg'],
    ['--e-bg-hi', '--panel-bg-hi'],
    ['--e-line', '--panel-border'],
    ['--e-r', '--panel-radius'],
    ['--e-rs', '--panel-radius-sm'],
    ['--e-shadow', '--panel-shadow'],
  ]) {
    assert.equal(shopTok(e), `var(${n}, ${uiTok(n)})`, e);
  }
});

test('shop.js and shop.css never use any wear-panel class name', () => {
  const PANEL_CLASSES = new Set([
    'wd-panel', 'wd-pic', 'wd-side', 'wd-slots', 'wd-slot',
    'wd-ico', 'wd-lbl', 'wd-name', 'wd-stall-btn', 'wd-host', 'wd-on',
  ]);
  // Check every CSS class selector in shop.css
  const cssHits = [];
  for (const r of cssRules(SHOP_CSS)) {
    for (const m of r.sel.matchAll(/\.([a-zA-Z_][\w-]*)/g)) {
      if (PANEL_CLASSES.has(m[1])) cssHits.push(`${r.sel} (${m[1]})`);
    }
  }
  assert.deepEqual(cssHits, [], 'shop.css must not target wear-panel classes');

  // Check every wd-* class token in shop.js (strip comments so prose never confuses the scan)
  const jsNoComments = SHOP_JS.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const jsHits = [];
  for (const m of jsNoComments.matchAll(/\bwd-[a-z0-9-]+\b/g)) {
    if (PANEL_CLASSES.has(m[0])) jsHits.push(m[0]);
  }
  assert.deepEqual(jsHits, [], 'shop.js must not emit wear-panel classes');

  // Check every rendered node in both open (away) and closed states
  const t = setup({ state: { silver: 0, atJoe: false, pages: 1, items: [] } });
  const checkDom = (label) => {
    const walk = (n) => {
      for (const c of String(n.className || '').split(/\s+/).filter(Boolean)) {
        assert.equal(PANEL_CLASSES.has(c), false, `${label}: forbidden class ${c}`);
      }
      for (const ch of n.children || []) walk(ch);
    };
    walk(t.shop.el);
  };
  checkDom('open');
  t.saleState.open = false;
  t.shop.render();
  checkDom('closed');
  t.shop.dispose();
});

test('CSS layout: desktop 340 px, phone portrait and landscape use control-zone variables and clear joystick/buttons', () => {
  const t = setup({ state: { silver: 900, atJoe: false, pages: 1, items: [] } });
  const root = t.el('div'); root.className = 'unr-ui';
  const hud = t.el('div'); hud.className = 'ui-hud mmo-on';
  const layer = t.el('div'); layer.className = 'mmo-layer';
  const bag = t.el('section'); bag.className = 'mmo-win econ-inv';
  layer.append(bag, t.shop.el);
  hud.append(layer);
  root.append(hud);
  t.doc.body.append(root);

  const get = (el, prop, land = false) => cascade(el, ALL_CSS, prop, { media: (m) => land && LANDSCAPE(m) });
  const customVars = (el, base, land = false) => {
    const v = { ...base };
    for (const n of ['--econ-ctl-bottom', '--econ-btn-col', '--econ-joy', '--econ-side', '--econ-side-r']) {
      const val = get(el, n, land);
      if (val != null) v[n] = val;
    }
    return v;
  };

  // Desktop 1440x900
  const deskW = evalLength(get(t.shop.el, 'width'), { vars: {}, vw: 1440, vh: 900 });
  assert.equal(deskW, 340, 'desktop width ~340 px');
  assert.equal(get(t.shop.el, 'left'), '50%');
  assert.equal(get(t.shop.el, 'transform'), 'translate(-50%, -50%)');
  assert.equal(get(t.shop.el, 'z-index'), 'auto', 'DOM order on .mmo-layer');
  const standalone = t.el('section');
  standalone.className = 'mmo-win wd-shop';
  hud.append(standalone);
  assert.equal(get(standalone, 'z-index'), '31', 'z 31 when directly in .ui-hud without .mmo-layer');
  standalone.remove();
  assert.equal(get(t.shop.el, 'display'), 'flex');
  assert.equal(get(t.shop.el, 'flex-direction'), 'column');

  // Head does not scroll; body scrolls and uses a single shrinkable column
  const head = t.shop.el.querySelector('.wd-shop-head');
  const body = t.shop.el.querySelector('.wd-shop-body');
  assert.equal(get(head, 'flex'), 'none');
  assert.equal(get(body, 'flex'), '1 1 auto');
  assert.equal(get(body, 'min-height'), '0');
  assert.equal(get(body, 'overflow-y'), 'auto');
  assert.equal(get(body, 'grid-template-columns'), 'minmax(0, 1fr)');

  // Rows wrap cleanly at 320 px: long names wrap, price and button keep their size; text uses ink/dim/gold, icon body has light outline
  const row = t.row('wear.top.ugly-sweater');
  assert.equal(get(row, 'min-width'), '0');
  assert.equal(get(row, 'flex-wrap'), 'wrap');
  const nameEl = row.querySelector('.wd-row-name');
  assert.equal(get(nameEl, 'min-width'), '0');
  assert.equal(get(nameEl, 'overflow-wrap'), 'anywhere');
  assert.notEqual(get(nameEl, 'white-space'), 'nowrap');
  assert.notEqual(get(nameEl, 'text-overflow'), 'ellipsis');
  assert.equal(get(nameEl, 'color'), 'var(--e-ink)');
  assert.equal(get(row.querySelector('.wd-row-slot'), 'color'), 'var(--e-dim)');
  assert.equal(get(row.querySelector('.wd-price'), 'color'), 'var(--e-gold)');
  assert.equal(get(row.querySelector('.wd-why'), 'color'), 'var(--e-dim)');
  assert.equal(get(row.querySelector('.wd-price'), 'flex'), 'none');
  assert.equal(get(row.querySelector('.wd-buy'), 'flex'), 'none');
  const icoRule = cssRules(SHOP_CSS).find((r) => !r.media && r.sel === '.wd-row-ico .ei-body');
  assert.ok(icoRule, '.wd-row-ico .ei-body rule exists');
  assert.equal(decl(icoRule.body, 'fill'), 'var(--econ-c, currentColor)');
  assert.equal(decl(icoRule.body, 'stroke'), 'rgba(244, 247, 251, .5)');
  assert.equal(decl(icoRule.body, 'stroke-width'), '1.25');
  assert.equal(decl(icoRule.body, 'stroke-linejoin'), 'round');
  assert.equal(decl(icoRule.body, 'paint-order'), 'stroke');

  // Phone portrait 390x844 (.compact)
  root.classList.add('compact');
  assert.equal(get(t.shop.el, 'left'), 'var(--econ-side)');
  assert.equal(get(t.shop.el, 'right'), 'var(--econ-side-r)');
  assert.equal(get(t.shop.el, 'bottom'), 'var(--econ-ctl-bottom)');
  assert.equal(get(t.shop.el, 'transform'), 'none');
  assert.equal(get(t.shop.el, 'top'), 'auto');
  for (const [vw, vh, sal, sar, sat, sab] of [[390, 844, 0, 0, 0, 0], [390, 844, 0, 0, 47, 34]]) {
    const v = customVars(t.shop.el, { '--sal': sal + 'px', '--sar': sar + 'px', '--sat': sat + 'px', '--sab': sab + 'px' });
    const L = (p) => evalLength(get(t.shop.el, p), { vars: v, vw, vh });
    assert.ok(L('bottom') >= sab + 236, 'portrait bottom clears joystick and touch buttons');
    assert.ok(vh - L('bottom') - L('max-height') >= sat + 56, 'portrait top clears HUD top bar');
    assert.equal(vw - L('left') - L('right'), vw - sal - sar - 16);
  }

  // Phone landscape 844x390 (unnotched, notched 47/47 + sab 21) and 667x375
  assert.equal(get(t.shop.el, 'right', true), 'var(--econ-btn-col)');
  assert.equal(get(t.shop.el, 'left', true), 'auto');
  assert.match(get(t.shop.el, 'width', true), /var\(--econ-joy\)/);
  assert.match(get(t.shop.el, 'width', true), /var\(--econ-btn-col\)/);
  for (const [vw, vh, sal, sar, sat, sab] of [[844, 390, 0, 0, 0, 0], [844, 390, 47, 47, 0, 21], [667, 375, 0, 0, 0, 0]]) {
    const v = customVars(t.shop.el, { '--sal': sal + 'px', '--sar': sar + 'px', '--sat': sat + 'px', '--sab': sab + 'px' }, true);
    const L = (p) => evalLength(get(t.shop.el, p, true), { vars: v, vw, vh });
    const w = L('width');
    const right = L('right');
    const leftEdge = vw - right - w;
    const rightEdge = vw - right;
    assert.ok(leftEdge >= sal + 230, `${vw}x${vh} sal=${sal}: left edge ${leftEdge} >= joystick ${sal + 230}`);
    assert.ok(rightEdge <= vw - (sar + 176), `${vw}x${vh} sar=${sar}: right edge ${rightEdge} <= buttons ${vw - (sar + 176)}`);
    assert.ok(L('top') >= sat + 8);
    assert.ok(L('bottom') >= sab + 8);
  }

  // Confirm dialog also uses the control-zone variables on landscape phones via econ.css
  const dlg = t.el('section');
  dlg.className = 'mmo-win econ-confirm wd-confirm';
  layer.append(dlg);
  const baseRule = cssRules(SHOP_CSS).find((r) => !r.media && r.sel.includes('.wd-confirm') && /--econ-joy:/.test(r.body));
  assert.ok(baseRule);
  assert.equal(decl(baseRule.body, '--econ-ctl-bottom'), 'calc(var(--sab, 0px) + 236px)');
  assert.equal(decl(baseRule.body, '--econ-btn-col'), 'calc(var(--sar, 0px) + 176px)');
  assert.equal(decl(baseRule.body, '--econ-joy'), 'calc(var(--sal, 0px) + 230px)');

  // Opaque stall window backing + compact phone toast suppression so purchase toasts and 3D labels never bleed through
  assert.match(SHOP_CSS, /@supports\s*\(color:\s*rgb\(from red r g b \/ 1\)\)[\s\S]*?\.compact\s+\.wd-shop\.mmo-win[\s\S]*?background:\s*rgb\(from var\(--e-bg-hi\) r g b \/ 1\)/);
  assert.match(SHOP_CSS, /\.unr-ui\.compact\s+\.ui-hud:has\(\.wd-shop\.mmo-win:not\(\[hidden\]\)\)\s+\.toast\s*\{\s*visibility:\s*hidden;/);

  t.shop.dispose();
});
