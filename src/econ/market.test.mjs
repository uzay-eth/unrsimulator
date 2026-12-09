// ECON market client (market.js): money lines, what can be sold, expectUnit, the board rule, readonly, why texts, req reuse,
// read throttling and page cache, stale pages, sale toasts, Esc, long press, entry points, listener leaks.
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { escPlan } from '../ui/esc.js';
import assert from 'node:assert/strict';
import { createEconClient, READ_GAP_MS, PAGE_TTL_MS, marketMode, REBIND_FALLBACK_MS } from './client.js';
import { createLayers } from './layers.js';
import { createMarket, sellLines, sellable, soldText, awayText, timeLeft, leftText, tradeMode, WALK_TEXT, READONLY_TEXT } from './market.js';
import { marketOkText } from './market-install.js';
import { ERROR_TEXT, addErrorText, errorText } from './errors.js';
import { MARKET_ERROR_TEXT, MARKET_WHY_TEXT, marketErrorText, marketWhyText } from './market-errors.js';
import { installEcon } from './install.js';
import { fakeNet, fakeYear, econState, item, AT_BOARD } from './testkit.mjs';
import { setupDom, fire } from './testdom.mjs';
import { MARKET_AWAY_TEXT, listingFee, salesTax, sellerNet } from '../../shared/econ.js';

const MKT_STATE = { atJoe: true, silver: 500, caps: { bonusLeft: 3, counterLeft: 6, listingsLeft: 7 }, mkt: { canList: true } };

/** DOM + net + an ECON client with a hand-driven clock + layers + the Market window. */
function setup({ state = {}, market = 'on', open = true, year: yr = null, account = null } = {}) {
  const dom = setupDom();
  const hud = dom.el('div');
  hud.className = 'ui-hud';
  dom.doc.body.append(hud);
  let clock = 5_000_000;
  const now = () => clock;
  const tick = (ms) => { clock += ms; dom.advance(ms); };
  const net = fakeNet();
  net.auth = { account }; // the link's signed-in account (src/net/link.js auth.account), or null
  const year = yr || fakeYear();
  const client = createEconClient({ net, year, now, setTimer: dom.setTimer, clearTimer: dom.clearTimer });
  // count live subscriptions on the client (for the leak test)
  let live = 0;
  const on = client.on;
  client.on = (ev, cb) => { live++; const off = on(ev, cb); let done = false; return () => { if (!done) { done = true; live--; } return off(); }; };
  net.recv({ t: 'econ_cfg', on: true, book: false, market });
  net.recv(econState({ ...MKT_STATE, ...state }));
  const layers = createLayers({ api: {}, doc: dom.doc, win: dom.win });
  const toasts = [];
  // the player at the Market board, unless the test's state says otherwise (atJoe: false here means "away from it")
  const where = { at: state.atJoe !== false };
  const mkt = createMarket({ client, layers, toast: (t) => toasts.push(t), doc: dom.doc, win: dom.win, now, setTimer: dom.setTimer, clearTimer: dom.clearTimer, autoFocus: () => false, vibrate() {}, atMarket: () => where.at });
  if (open) mkt.open();
  return { ...dom, hud, net, year, client, layers, mkt, toasts, now, tick, where, live: () => live };
}
const pageMsg = (rows, { page = 0, total = rows.length, median = {} } = {}) => ({ t: 'econ_mkt_page', page, total, median, rows });
const row = (id, kind, unit, extra = {}) => ({ id, kind, qty: 1, unit, sellerName: 'Ada', expires: 5_000_000 + 30 * 3600_000, own: false, ...extra });
const q = (el, sel) => el.querySelector(sel);
const qa = (el, sel) => el.querySelectorAll(sel);

test('fee, tax and "you receive" use the shared rules, on the Sell tab too', () => {
  assert.deepEqual(sellLines(2, 19), { gross: 38, fee: 1, tax: 4, net: 34 });
  assert.deepEqual(sellLines(50, 400), { gross: 20000, fee: 200, tax: 1600, net: 18400 });
  assert.deepEqual(sellLines(1, 10), { gross: 10, fee: 1, tax: 1, net: 9 });
  for (const [n, u] of [[1, 10], [3, 33], [7, 123], [50, 400]]) {
    const l = sellLines(n, u);
    assert.equal(l.fee, listingFee(n, u));
    assert.equal(l.tax, salesTax(n, u));
    assert.equal(l.net, sellerNet(n, u));
  }
  const k = setup({ state: { items: [item(11, 'book.nursing', 0, { qty: 3 })] } });
  k.net.recv(pageMsg([])); // the Buy tab's first query, answered
  k.mkt.setTab('sell');
  const tile = q(k.mkt.el, '[data-item="11"]');
  assert.ok(tile && !tile.disabled);
  tile.click();
  const form = q(k.mkt.el, '.econ-mkt-form');
  assert.ok(form, 'the form for the picked book');
  assert.equal(q(form, '.econ-mkt-band').textContent, 'Allowed: 10–400 Wolf Bucks each');
  assert.equal(q(form, '.econ-mkt-median').textContent, 'Recent sales: none yet');
  // the median comes from econ_mkt_page.median (the query for this kind was sent on pick)
  k.tick(READ_GAP_MS);
  const sentQ = k.net.of('econ_mkt_query').at(-1);
  assert.deepEqual(sentQ, { t: 'econ_mkt_query', kind: 'book.nursing', page: 0 });
  k.net.recv(pageMsg([], { median: { 'book.nursing': 14 } }));
  const form2 = q(k.mkt.el, '.econ-mkt-form');
  assert.equal(q(form2, '.econ-mkt-median').textContent, 'Recent sales: median 14 Wolf Bucks');
  assert.equal(q(form2, '.econ-mkt-unit').value, '14', 'the price starts at the median');
  // 2 × 19
  q(form2, '.econ-step-minus').click();
  const input = q(form2, '.econ-mkt-unit');
  input.value = '19';
  fire(input, 'input');
  assert.equal(q(form2, '.econ-mkt-fee').textContent, '1 Wolf Buck');
  assert.equal(q(form2, '.econ-mkt-tax').textContent, '4 Wolf Bucks');
  assert.equal(q(form2, '.econ-mkt-net').textContent, '34 Wolf Bucks');
  const btn = q(form2, '.econ-mkt-list-btn');
  assert.equal(btn.disabled, false);
  btn.click();
  const sent = k.net.last();
  assert.equal(sent.t, 'econ_mkt_list');
  assert.deepEqual({ ...sent, req: 'x' }, { t: 'econ_mkt_list', req: 'x', itemId: 11, qty: 2, unit: 19 });
  // a price outside the band: no lines, a reason, no button
  input.value = '401';
  fire(input, 'input');
  assert.equal(q(form2, '.econ-mkt-net').textContent, '–');
  assert.match(q(form2, '.econ-mkt-bad').textContent, /10–400 Wolf Bucks each/);
  assert.equal(btn.disabled, true);
});

test('bound and worn items are not offered for sale; chests, boxes and Pending are not shown', () => {
  const st = {
    items: [
      item(1, 'book.cse', 0),
      item(2, 'book.nursing', 1, { bound: true }),
      item(3, 'wear.top.sierra-dusk', null, { place: 'worn', wearSlot: 'top' }),
      item(4, 'chest.book', 2),
      item(5, 'wear.shoes.sagebrush', 3),
      item(6, 'book.english', null, { place: 'pending' }),
    ],
  };
  const offer = sellable(st);
  assert.deepEqual(offer.map((o) => [o.item.id, o.ok]), [[1, true], [5, true], [2, false], [3, false]]);
  assert.equal(offer.find((o) => o.item.id === 2).why, 'Bound to you: cannot be sold');
  assert.equal(offer.find((o) => o.item.id === 3).why, 'Worn: take it off first');
  const k = setup({ state: st });
  k.mkt.setTab('sell');
  const tiles = qa(k.mkt.el, '.econ-mkt-tile');
  assert.deepEqual(tiles.map((t) => t.getAttribute('data-item')), ['1', '5', '2', '3']);
  const bound = q(k.mkt.el, '[data-item="2"]');
  const worn = q(k.mkt.el, '[data-item="3"]');
  assert.ok(bound.disabled && worn.disabled);
  assert.match(bound.textContent, /Bound to you/);
  assert.match(worn.textContent, /take it off first/);
  bound.click(); worn.click();
  assert.equal(q(k.mkt.el, '.econ-mkt-form'), null, 'a bound or worn piece cannot be picked');
  assert.equal(k.net.of('econ_mkt_list').length, 0);
});

test('Buy sends expectUnit = the unit price the row showed; total and Wolf Bucks after; own rows say Yours', () => {
  const k = setup();
  assert.deepEqual(k.net.of('econ_mkt_query')[0], { t: 'econ_mkt_query', cat: 'book', page: 0 });
  k.net.recv(pageMsg([row(41, 'book.nursing', 19, { qty: 3 }), row(42, 'book.cse', 25, { own: true, sellerName: 'Me' })]));
  const r41 = q(k.mkt.el, '[data-listing="41"]');
  assert.match(r41.textContent, /Nursing Skill Book/);
  assert.match(r41.textContent, /×3/);
  assert.match(r41.textContent, /19 Wolf Bucks/);
  assert.match(r41.textContent, /Ada · 1 d 6 h left/);
  const own = q(k.mkt.el, '[data-listing="42"]');
  assert.equal(q(own, '.econ-mkt-buybtn'), null);
  assert.equal(q(own, '.econ-mkt-yours').textContent, 'Yours');
  q(r41, '.econ-mkt-buybtn').click();
  const dlg = k.hud.querySelector('[data-win="econ-mkt-buy"]');
  assert.ok(dlg, 'the quantity stepper');
  assert.equal(q(dlg, '.econ-mkt-total').textContent, 'Total: 19 Wolf Bucks');
  assert.equal(q(dlg, '.econ-mkt-after').textContent, 'About 481 Wolf Bucks after (the server has the last word)');
  q(dlg, '.econ-step-plus').click();
  assert.equal(q(dlg, '.econ-mkt-total').textContent, 'Total: 38 Wolf Bucks');
  assert.equal(q(dlg, '.econ-mkt-after').textContent, 'About 462 Wolf Bucks after (the server has the last word)');
  q(dlg, '.econ-ok').click();
  const m = k.net.last();
  assert.equal(m.t, 'econ_mkt_buy');
  assert.deepEqual({ ...m, req: 'x' }, { t: 'econ_mkt_buy', req: 'x', listingId: 41, qty: 2, expectUnit: 19 });
  assert.equal(k.hud.querySelector('[data-win="econ-mkt-buy"]'), null);
  // not enough Wolf Bucks: the dialog says so and cannot buy
  k.net.recv(econState({ ...MKT_STATE, rev: 2, silver: 10 }));
  q(q(k.mkt.el, '[data-listing="41"]'), '.econ-mkt-buybtn').click();
  const d2 = k.hud.querySelector('[data-win="econ-mkt-buy"]');
  assert.equal(q(d2, '.econ-mkt-after').textContent, 'You have 10 Wolf Bucks: not enough.');
  assert.equal(q(d2, '.econ-ok').disabled, true);
});

test('price_changed: the list is refreshed and the player is told (installed path)', async () => {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet();
  const year = fakeYear({ level: 6, department: 'nursing' });
  const toasts = [];
  const ui = { showToast: (t) => toasts.push(t), update() {}, closeMap() {} };
  let loads = 0;
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, { academics: year, places: [], getPlayer: () => AT_BOARD, isMobile: false }, ui, {
    doc: dom.doc, win: dom.win, loadMarket: () => { loads++; return import('./market-install.js'); },
  });
  net.recv({ t: 'econ_cfg', on: true, market: 'on' });
  await econ.marketReady;
  assert.equal(loads, 1);
  net.recv(econState({ ...MKT_STATE }));
  assert.ok(econ.openMarket('buy'));
  net.recv(pageMsg([row(41, 'book.nursing', 19)]));
  const win = hud.querySelector('.econ-mkt');
  q(q(win, '[data-listing="41"]'), '.econ-mkt-buybtn').click();
  q(hud.querySelector('[data-win="econ-mkt-buy"]'), '.econ-ok').click();
  const buy = net.last();
  assert.equal(buy.expectUnit, 19);
  const before = net.of('econ_mkt_query').length;
  net.recv({ t: 'econ_result', req: buy.req, ok: false, code: 'price_changed' });
  assert.deepEqual(toasts, [MARKET_ERROR_TEXT.price_changed]);
  await new Promise((r) => setTimeout(r, READ_GAP_MS + 30)); // the read throttle (real timers on this path)
  assert.equal(net.of('econ_mkt_query').length, before + 1, 'the page is asked for again, not served from the cache');
  // a buy that went through: one toast with what was bought
  q(q(win, '[data-listing="41"]'), '.econ-mkt-buybtn').click();
  q(hud.querySelector('[data-win="econ-mkt-buy"]'), '.econ-ok').click();
  net.recv({ t: 'econ_result', req: net.last().req, ok: true, bought: { kind: 'book.nursing', qty: 1, total: 19 } });
  assert.equal(toasts.at(-1), 'Bought 1× Nursing Skill Book for 19 Wolf Bucks.');
  econ.dispose();
});

test('away from the Market board the window is read-only and says where to trade; readonly mode shows a banner', () => {
  const st = { atJoe: false, items: [item(1, 'book.cse', 0)] };
  const k = setup({ state: st });
  k.net.recv(pageMsg([row(41, 'book.nursing', 19)]));
  const banner = k.mkt._.banner;
  assert.equal(banner.hidden, false);
  assert.equal(banner.textContent, WALK_TEXT);
  assert.equal(WALK_TEXT, MARKET_AWAY_TEXT);
  assert.equal(WALK_TEXT, 'Walk to the Market board on the Quad to list or buy. You can browse from anywhere.');
  assert.equal(q(k.mkt.el, '.econ-mkt-buybtn').disabled, true);
  k.mkt.setTab('sell');
  q(k.mkt.el, '[data-item="1"]').click();
  assert.equal(q(k.mkt.el, '.econ-mkt-list-btn').disabled, true, 'listing only at the board');
  k.mkt.setTab('mine');
  k.tick(READ_GAP_MS); // the Sell pick's query goes first, then My listings
  k.tick(READ_GAP_MS);
  assert.equal(k.net.of('econ_mkt_mine').length, 1);
  k.net.recv(pageMsg([], { median: {} })); // the Sell pick's query, answered
  k.net.recv({ t: 'econ_mkt_mine', open: [{ id: 9, kind: 'book.cse', qtyLeft: 2, qty: 2, unit: 20, created: 1, expires: 5_000_000 + 3600_000 }], recent: [] });
  assert.equal(q(k.mkt.el, '.econ-mkt-cancel').disabled, false, 'cancelling works from anywhere (the server decides)');
  q(k.mkt.el, '.econ-mkt-cancel').click();
  q(k.hud.querySelector('[data-win="econ-mkt-cancel"]'), '.econ-ok').click();
  assert.deepEqual({ ...k.net.last(), req: 'x' }, { t: 'econ_mkt_cancel', req: 'x', listingId: 9 });
  // walk to the board: buying and listing open up (with the next frame drawn)
  k.where.at = true;
  k.net.recv(econState({ ...MKT_STATE, rev: 2, items: st.items }));
  assert.equal(banner.hidden, true);
  k.mkt.setTab('buy');
  assert.equal(q(k.mkt.el, '.econ-mkt-buybtn').disabled, false);

  // readonly: a banner, buy and list off; cancel still works at the board (protocol: readonly allows cancel)
  const r = setup({ state: { items: [item(1, 'book.cse', 0)] }, market: 'readonly' });
  assert.equal(r.client.cfg.market, 'readonly');
  r.net.recv(pageMsg([row(41, 'book.nursing', 19)]));
  assert.equal(r.mkt._.banner.textContent, READONLY_TEXT);
  assert.ok(r.mkt._.banner.classList.contains('is-readonly'));
  assert.equal(q(r.mkt.el, '.econ-mkt-buybtn').disabled, true);
  r.mkt.setTab('sell');
  q(r.mkt.el, '[data-item="1"]').click();
  assert.equal(q(r.mkt.el, '.econ-mkt-list-btn').disabled, true);
  const m = tradeMode({ cfg: { market: 'readonly' }, atMarket: true, state: { atJoe: true, student: true, mkt: { canList: true }, caps: { listingsLeft: 3 } }, canAct: true });
  assert.deepEqual([m.buy, m.list, m.cancel], [false, false, true]);
  assert.equal(marketMode('on'), 'on');
  assert.equal(marketMode('readonly'), 'readonly');
  for (const v of [false, true, undefined, null, 'off', 1]) assert.equal(marketMode(v), 'off', String(v));
  // buying needs Level 5 and a signed-in student too (the server's rule): the reason shows instead of the walk line
  const lv = tradeMode({ cfg: { market: 'on' }, atMarket: true, state: { atJoe: true, student: true, mkt: { canList: false, why: 'level_required' } }, canAct: true });
  assert.deepEqual([lv.buy, lv.list, lv.cancel], [false, false, true]);
  assert.equal(lv.line, 'Reach Level 5 to buy and sell on the market.');
  const young = tradeMode({ cfg: { market: 'on' }, atMarket: true, state: { atJoe: true, student: true, mkt: { canList: false, why: 'account_too_new' }, caps: { listingsLeft: 5 } }, canAct: true });
  assert.deepEqual([young.buy, young.list, young.line], [true, false, null], 'a new account may buy, not list');
  // a visitor at the Joe: may look, not trade
  const v = tradeMode({ cfg: { market: 'on' }, atMarket: true, state: { atJoe: true, student: false }, canAct: true });
  assert.equal(v.buy, false);
  assert.equal(v.line, MARKET_WHY_TEXT.visitor);
});

test('mkt.why is shown in plain English, and listings left today', () => {
  const whys = ['signed_in_only', 'level_required', 'account_too_new', 'tasks_required', 'visitor'];
  const texts = new Set(whys.map(marketWhyText));
  assert.equal(texts.size, whys.length, 'one sentence per reason');
  for (const t of texts) assert.doesNotMatch(t, /_/);
  assert.equal(marketWhyText('level_required'), 'Reach Level 5 to buy and sell on the market.');
  assert.equal(marketWhyText('tasks_required'), 'Finish 10 study tasks before you sell on the market.');
  const k = setup({ state: { mkt: { canList: false, why: 'account_too_new' }, caps: { listingsLeft: 4 }, items: [item(1, 'book.cse', 0)] } });
  k.mkt.setTab('sell');
  assert.equal(q(k.mkt.el, '.econ-mkt-why').textContent, 'Your account must be 2 days old before you can sell on the market.');
  assert.equal(q(k.mkt.el, '.econ-mkt-caps').textContent, 'Listings left today: 4');
  q(k.mkt.el, '[data-item="1"]').click();
  assert.equal(q(k.mkt.el, '.econ-mkt-list-btn').disabled, true);
  // no listings left: off as well
  k.net.recv(econState({ ...MKT_STATE, rev: 2, caps: { listingsLeft: 0 }, items: [item(1, 'book.cse', 0)] }));
  assert.equal(q(k.mkt.el, '.econ-mkt-caps').textContent, 'Listings left today: 0');
  assert.equal(q(k.mkt.el, '.econ-mkt-list-btn').disabled, true);
  // unknown reasons are dropped by the client, never shown raw
  k.net.recv(econState({ ...MKT_STATE, rev: 3, mkt: { canList: false, why: 'weird_code' } }));
  assert.equal(k.client.state.mkt.why, null);
});

test('the Sell tab says mkt.why unless the banner already says it (readonly, offline, away from the Joe)', () => {
  const st = { mkt: { canList: false, why: 'level_required' }, items: [item(1, 'book.cse', 0)] };
  const lvText = 'Reach Level 5 to buy and sell on the market.';
  // on, at the Joe: the banner says it, the Sell tab does not repeat it
  const k = setup({ state: st });
  assert.equal(k.mkt._.banner.textContent, lvText);
  k.mkt.setTab('sell');
  assert.equal(q(k.mkt.el, '.econ-mkt-why'), null, 'said once, in the banner');
  // readonly: the banner is about the market, so the Sell tab still says why this player cannot list
  const r = setup({ state: st, market: 'readonly' });
  assert.equal(r.mkt._.banner.textContent, READONLY_TEXT);
  r.mkt.setTab('sell');
  assert.equal(q(r.mkt.el, '.econ-mkt-why')?.textContent, lvText);
  assert.equal(tradeMode({ cfg: { market: 'readonly' }, atMarket: true, state: { atJoe: true, student: true, mkt: st.mkt }, canAct: true }).bannerWhy, null);
  // offline: the banner says so; the reason stays on the Sell tab
  const o = setup({ state: st });
  o.net.state = 'closed'; o.net.emit('state', 'closed'); o.year.set({ online: false });
  o.mkt.setTab('sell');
  assert.notEqual(o.mkt._.banner.textContent, lvText);
  // the closed socket's state is gone (client.js resetIdentity): no reason and no items of it are shown
  assert.equal(q(o.mkt.el, '.econ-mkt-why'), null);
  assert.equal(q(o.mkt.el, '[data-item="1"]'), null);
  // a reason that only stops listing (account_too_new) is never the banner's: shown on the Sell tab
  const y = setup({ state: { ...st, mkt: { canList: false, why: 'account_too_new' } } });
  y.mkt.setTab('sell');
  assert.equal(q(y.mkt.el, '.econ-mkt-why')?.textContent, MARKET_WHY_TEXT.account_too_new);
});

test('every market error code has its own sentence; not_at_place names the Joe for market actions', (t) => {
  t.after(addErrorText(marketErrorText)); // what installMarket does
  const codes = ['signed_in_only', 'level_required', 'account_too_new', 'tasks_required', 'price_band', 'listing_cap', 'listing_gone',
    'price_changed', 'self_buy', 'not_enough_silver', 'market_readonly', 'bound', 'worn', 'not_tradeable', 'not_at_place', 'rate', 'visitor',
    'silver_cap', 'bad_args', 'no_item'];
  const seen = new Set();
  for (const c of codes) {
    const t = errorText(c, { action: { t: 'econ_mkt_list' } });
    assert.ok(t && t !== ERROR_TEXT.internal, c);
    assert.doesNotMatch(t, /_/, c);
    seen.add(t);
  }
  assert.equal(seen.size, codes.length, 'no two codes share a sentence');
  assert.equal(errorText('not_at_place', { action: { t: 'econ_mkt_buy' }, t: 'econ_result' }), MARKET_AWAY_TEXT);
  assert.equal(errorText('not_at_place', { action: { t: 'econ_task' } }), ERROR_TEXT.not_at_place);
  assert.equal(errorText('price_band', { kind: 'wear.top.tahoe-ember' }), 'Tahoe Ember Coat: the price must be 200–20,000 Wolf Bucks each.');
  // the extras the server sends with a refusal (place, reason, unit, qtyLeft, min, max)
  const buy = { action: { t: 'econ_mkt_buy' } };
  assert.equal(errorText('price_band', { kind: 'book.cse', min: 10, max: 400 }), 'CSE Skill Book: the price must be 10–400 Wolf Bucks each.');
  assert.equal(errorText('price_band', { min: 50, max: 1000 }), 'The price must be 50–1,000 Wolf Bucks each.');
  assert.equal(errorText('listing_cap', { reason: 'open' }), 'You already have 10 open listings. Cancel one, or wait for one to sell or end.');
  assert.equal(errorText('listing_cap', { reason: 'daily' }), 'You listed 20 times today. List again tomorrow (Reno time).');
  assert.equal(errorText('price_changed', { ...buy, unit: 21 }), 'The price changed to 21 Wolf Bucks each before you bought. The list is refreshed.');
  assert.equal(errorText('listing_gone', { ...buy, qtyLeft: 2 }), 'Only 2 left on that listing. The list is refreshed: buy 2 or fewer.');
  assert.equal(errorText('listing_gone', buy), MARKET_ERROR_TEXT.listing_gone);
  assert.equal(errorText('not_at_place', { action: { t: 'econ_mkt_list' }, place: 'Joe Crowley Student Union' }), MARKET_AWAY_TEXT);
});

test('not_at_place for a study task at the Joe keeps its own sentence, with the market loaded', async () => {
  // the Joe is also a task place: a refused econ_task there must not say "trade"
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet();
  const toasts = [];
  const ui = { showToast: (x) => toasts.push(x), update() {}, closeMap() {} };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, { academics: fakeYear({ level: 6 }), places: [], getPlayer: () => null, isMobile: false }, ui, {
    doc: dom.doc, win: dom.win, loadMarket: () => import('./market-install.js'),
  });
  net.recv({ t: 'econ_cfg', on: true, market: 'on' });
  await econ.marketReady;
  assert.equal(errorText('not_at_place', { action: { t: 'econ_task', taskId: 1 } }), ERROR_TEXT.not_at_place);
  assert.equal(ERROR_TEXT.not_at_place, 'Walk to the task place first.');
  // v3: the refusal names the task's place (here the Joe), still no "trade"
  const atJoe = errorText('not_at_place', { t: 'econ_result', action: { t: 'econ_task', taskId: 1 }, place: 'Joe Crowley Student Union' });
  assert.equal(atJoe, 'Walk to Joe Crowley Student Union first.');
  assert.doesNotMatch(atJoe, /trade/);
  assert.equal(errorText('level_required', { action: { t: 'econ_use' }, need: 3 }), 'Reach Level 3 first.', 'other ECON codes keep their own sentences');
  assert.equal(errorText('not_at_place', { action: { t: 'econ_mkt_buy' } }), MARKET_AWAY_TEXT);
  econ.dispose();
  // the hook goes with the market: the ECON sentences only
  assert.equal(errorText('not_at_place', { action: { t: 'econ_mkt_buy' } }), ERROR_TEXT.not_at_place);
  assert.equal(marketErrorText('not_at_place', { action: { t: 'econ_task' } }), null);
});

test('req: a market action unanswered when the socket closes is never resent; a late result for it is ignored', () => {
  const k = setup({ open: false });
  const r1 = k.client.mktBuy(41, 2, 19);
  assert.ok(r1);
  assert.equal(k.client.mktBuy(41, 2, 19), null, 'a double click sends once');
  const r2 = k.client.mktCancel(9);
  const r3 = k.client.mktList(11, 1, 30);
  assert.ok(r2 && r3 && new Set([r1, r2, r3]).size === 3);
  k.net.state = 'closed'; k.net.emit('state', 'closed'); k.year.set({ online: false });
  assert.equal(k.client.pending.length, 0, 'forgotten with the socket');
  k.net.sent.length = 0;
  k.net.state = 'online'; k.net.emit('state', 'online'); k.year.set({ online: true });
  assert.deepEqual(k.net.sent.map((m) => m.t), ['econ_hello'], 'nothing resent on the new socket');
  const results = [];
  k.client.on('result', (r) => results.push(r));
  k.net.recv({ t: 'econ_result', req: r1, ok: true, bought: { kind: 'book.nursing', qty: 2, total: 38 } });
  assert.deepEqual(results, [], 'a result for a req that is not pending is ignored');
  // the same buy again is a new req
  const r4 = k.client.mktBuy(41, 2, 19);
  assert.ok(r4 && ![r1, r2, r3].includes(r4));
  k.net.recv({ t: 'econ_result', req: r4, ok: false, code: 'not_at_place' });
  const r5 = k.client.mktBuy(41, 2, 19);
  assert.ok(r5 && r5 !== r4, 'a refusal frees the action; trying again is a new req');
});

test('market reads: at most 2 a second, the newest request wins, pages cached per query', () => {
  const k = setup({ open: false });
  assert.equal(k.client.mktQuery({ cat: 'book', page: 0 }), null);
  assert.equal(k.net.of('econ_mkt_query').length, 1, 'the first read goes at once');
  k.client.mktQuery({ cat: 'book', dept: 'cse', page: 0 });
  k.client.mktQuery({ cat: 'book', dept: 'nursing', page: 0 }); // replaces the line above before it went
  k.client.mktMine();
  assert.equal(k.net.of('econ_mkt_query').length, 1, 'no second read inside 500 ms');
  k.tick(READ_GAP_MS - 1);
  assert.equal(k.net.sent.filter((m) => m.t.startsWith('econ_mkt_')).length, 1);
  k.tick(1);
  assert.deepEqual(k.net.of('econ_mkt_query').at(-1), { t: 'econ_mkt_query', cat: 'book', dept: 'nursing', page: 0 });
  assert.equal(k.net.of('econ_mkt_mine').length, 0);
  k.tick(READ_GAP_MS);
  assert.equal(k.net.of("econ_mkt_mine").length, 1);
  const reads = k.net.sent.filter((m) => /^econ_mkt_(query|mine|history)$/.test(m.t)).length;
  assert.equal(reads, 3);
  // answers in order fill the cache under the right queries
  k.net.recv(pageMsg([row(1, 'book.cse', 11)]));
  k.net.recv(pageMsg([row(2, 'book.nursing', 12)]));
  assert.equal(k.client.mktQuery({ cat: 'book', page: 0 }).rows[0].id, 1);
  assert.equal(k.client.mktQuery({ cat: 'book', dept: 'nursing', page: 0 }).rows[0].id, 2);
  k.tick(READ_GAP_MS);
  const n = k.net.of('econ_mkt_query').length;
  k.client.mktQuery({ cat: 'book', page: 0 });
  k.tick(READ_GAP_MS);
  assert.equal(k.net.of('econ_mkt_query').length, n, 'a fresh page is served from the cache');
  k.tick(PAGE_TTL_MS);
  k.client.mktQuery({ cat: 'book', page: 0 });
  assert.equal(k.net.of('econ_mkt_query').length, n + 1, 'an old page is asked for again');
  // a refused read (econ_result without a req): the oldest outstanding read; 'rate' tries it once more
  k.net.recv({ t: 'econ_mkt_mine', open: [], recent: [] });
  k.net.recv(pageMsg([]));
  k.tick(READ_GAP_MS);
  k.client.mktHistory(3);
  const h0 = k.net.of('econ_mkt_history').length;
  k.net.recv({ t: 'econ_result', req: null, ok: false, code: 'rate' });
  k.tick(READ_GAP_MS);
  assert.equal(k.net.of('econ_mkt_history').length, h0 + 1, 'sent once more');
  k.net.recv({ t: 'econ_result', req: null, ok: false, code: 'rate' });
  k.tick(READ_GAP_MS * 3);
  assert.equal(k.net.of('econ_mkt_history').length, h0 + 1, 'but only once');
  // the market off: no reads at all
  k.net.recv({ t: 'econ_cfg', on: true, market: 'off' });
  k.tick(READ_GAP_MS);
  const m = k.net.sent.length;
  k.client.mktQuery({ cat: 'wear', page: 0 }); k.client.mktMine(); k.client.mktHistory(0);
  k.tick(READ_GAP_MS * 4);
  assert.equal(k.net.sent.length, m);
});

test('stale pages: a late answer for an old filter is not drawn; a page past the end moves to the last page', () => {
  const k = setup();
  // Books (sent) → Clothes clicked before the answer
  q(k.mkt.el, '[data-cat="wear"]').click();
  k.net.recv(pageMsg([row(1, 'book.cse', 11)])); // the answer to the Books query
  assert.equal(q(k.mkt.el, '[data-listing="1"]'), null, 'the old answer is not drawn on the Clothes tab');
  assert.match(k.mkt._.body.textContent, /Loading listings/);
  k.tick(READ_GAP_MS);
  assert.deepEqual(k.net.of('econ_mkt_query').at(-1), { t: 'econ_mkt_query', cat: 'wear', page: 0 });
  k.net.recv(pageMsg([row(7, 'wear.top.sierra-dusk', 150)], { total: 45 }));
  assert.ok(q(k.mkt.el, '[data-listing="7"]'));
  assert.equal(q(k.mkt.el, '.econ-mkt-pg').textContent, 'Page 1 of 3');
  // on page 3; meanwhile listings sold and only 25 are left: the answer is an empty page 3 of 2
  k.mkt._.buyPage = 2;
  k.mkt.render();
  k.client.mktQuery({ cat: 'wear', page: 2 });
  k.tick(READ_GAP_MS);
  k.net.recv(pageMsg([], { page: 2, total: 25 }));
  assert.equal(k.mkt._.buyPage, 1, 'moved to the last page that has rows');
  k.tick(READ_GAP_MS);
  assert.deepEqual(k.net.of('econ_mkt_query').at(-1), { t: 'econ_mkt_query', cat: 'wear', page: 1 });
  k.net.recv(pageMsg([row(8, 'wear.top.basin-fleece', 220)], { page: 1, total: 25 }));
  assert.ok(q(k.mkt.el, '[data-listing="8"]'));
  assert.equal(q(k.mkt.el, '.econ-mkt-pg').textContent, 'Page 2 of 2');
  // an echoed query (if the server adds one) is matched by its fields, not by order
  k.client.mktQuery({ cat: 'book', dept: 'cse', page: 0 });
  k.tick(READ_GAP_MS);
  k.net.recv({ ...pageMsg([row(9, 'book.cse', 12)]), cat: 'book', dept: 'cse' });
  assert.equal(k.client.mktQuery({ cat: 'book', dept: 'cse', page: 0 }, { peek: true }).rows[0].id, 9);
  // an answer that matches nothing sent (dropped by the server) is not cached under a wrong query
  const c = createEconClient({ net: fakeNet(), year: fakeYear() });
  c._onMessage({ t: 'econ_cfg', on: true, market: 'on' });
  c._onMessage(pageMsg([row(3, 'book.cse', 11)], { page: 4 }));
  assert.equal(c.mktQuery({ page: 4 }, { peek: true }), null);
});

test('the sold toast, and one summary toast for sales while away', async () => {
  assert.equal(soldText({ kind: 'book.nursing', qty: 2, gross: 38, tax: 4 }), 'Sold 2× Nursing Skill Book for 38 Wolf Bucks (tax 4)');
  assert.equal(awayText([]), null);
  assert.equal(awayText([{ kind: 'book.nursing', qty: 2, gross: 38, tax: 4 }]), 'While you were away you sold 2× Nursing Skill Book for 38 Wolf Bucks (tax 4).');
  // each sale with the server's own figures; no client sums
  const many = [{ kind: 'book.nursing', qty: 2, gross: 38, tax: 4 }, { kind: 'book.nursing', qty: 1, gross: 20, tax: 2 }, { kind: 'wear.top.sierra-dusk', qty: 1, gross: 1500, tax: 120 }];
  assert.equal(awayText(many), 'While you were away you sold 2× Nursing Skill Book for 38 Wolf Bucks (tax 4); 1× Nursing Skill Book for 20 Wolf Bucks (tax 2); 1× Sierra Dusk Hoodie for 1,500 Wolf Bucks (tax 120).');
  assert.equal(awayText([...many, { kind: 'book.cse', qty: 1, gross: 11, tax: 1 }, { kind: 'book.cse', qty: 1, gross: 12, tax: 1 }]),
    'While you were away you sold 2× Nursing Skill Book for 38 Wolf Bucks (tax 4); 1× Nursing Skill Book for 20 Wolf Bucks (tax 2); 1× Sierra Dusk Hoodie for 1,500 Wolf Bucks (tax 120); and 2 more sales (see History).');
  assert.doesNotMatch(awayText(many), /1,558|126/, 'no totals the server did not send');
  assert.equal(timeLeft(10 * 60_000 + 5, 0), '10 m');
  assert.equal(timeLeft(0, 5), 'ended');
  assert.equal(leftText(0, 5), 'ended', 'never "ended left"');
  assert.equal(leftText(10 * 60_000 + 5, 0), '10 m left');
  // success toasts: Wolf Bucks only as the server sent it (fee, bought.total), never the typed price or a client product
  assert.equal(marketOkText({ ok: true, action: { t: 'econ_mkt_list', qty: 2, unit: 19 }, meta: { kind: 'book.cse' }, fee: 1 }), 'Listed 2× CSE Skill Book. Fee: 1 Wolf Buck.');
  assert.equal(marketOkText({ ok: true, action: { t: 'econ_mkt_list', qty: 2, unit: 19 }, meta: { kind: 'book.cse' } }), 'Listed 2× CSE Skill Book.');
  assert.equal(marketOkText({ ok: true, action: { t: 'econ_mkt_buy', qty: 2, expectUnit: 19 }, meta: { kind: 'book.cse' } }), 'Bought 2× CSE Skill Book.');
  assert.equal(marketOkText({ ok: true, action: { t: 'econ_mkt_buy', qty: 2, expectUnit: 19 }, bought: { kind: 'book.cse', qty: 2, total: 38 } }), 'Bought 2× CSE Skill Book for 38 Wolf Bucks.');
  assert.doesNotMatch(marketOkText({ ok: true, action: { t: 'econ_mkt_cancel', listingId: 3 } }), /\d/);

  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet();
  const year = fakeYear({ level: 6 });
  const toasts = [];
  const ui = { showToast: (t) => toasts.push(t), update() {}, closeMap() {} };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, { academics: year, places: [], getPlayer: () => null }, ui, {
    doc: dom.doc, win: dom.win, loadMarket: () => import('./market-install.js'),
  });
  net.recv({ t: 'econ_cfg', on: true, market: 'on' });
  // the state after hello may come before the market chunk has loaded
  const away = [{ listingId: 5, kind: 'book.nursing', qty: 2, gross: 38, tax: 4, at: 100 }, { listingId: 6, kind: 'book.cse', qty: 1, gross: 20, tax: 2, at: 200 }];
  net.recv(econState({ soldWhileAway: away }));
  await econ.marketReady;
  assert.deepEqual(toasts, ['While you were away you sold 2× Nursing Skill Book for 38 Wolf Bucks (tax 4); 1× CSE Skill Book for 20 Wolf Bucks (tax 2).']);
  net.recv(econState({ rev: 2, soldWhileAway: away }));
  assert.equal(toasts.length, 1, 'the same sales are not told twice');
  net.recv({ t: 'econ_mkt_sold', listingId: 8, kind: 'book.nursing', qty: 2, gross: 38, tax: 4 });
  assert.equal(toasts.at(-1), 'Sold 2× Nursing Skill Book for 38 Wolf Bucks (tax 4)');
  econ.dispose();
});

test('Esc closes one layer at a time; no listeners left behind across open/close cycles', () => {
  const k = setup({ open: false });
  const winKeys = () => (k.win.listeners.keydown || []).length;
  const keys0 = winKeys();
  const live0 = k.live();
  const esc = () => k.win.dispatch('keydown', { key: 'Escape' });
  for (let i = 0; i < 5; i++) {
    k.mkt.open(i % 2 ? 'mine' : 'buy');
    assert.ok(k.mkt.isOpen);
    assert.ok(k.mkt.listenerCount > 0);
    if (i % 2) k.mkt.close(); else esc();
    assert.equal(k.mkt.isOpen, false);
    assert.equal(k.mkt.listenerCount, 0);
  }
  assert.equal(k.live(), live0, 'every client subscription of the window was removed');
  assert.equal(winKeys(), keys0, 'no key listeners added');
  // window + buy dialog: Esc closes the dialog only, then the window
  k.mkt.open('buy');
  k.net.recv(pageMsg([row(41, 'book.nursing', 19)]));
  q(k.mkt.el, '.econ-mkt-buybtn').click();
  assert.ok(k.hud.querySelector('[data-win="econ-mkt-buy"]'));
  esc();
  assert.equal(k.hud.querySelector('[data-win="econ-mkt-buy"]'), null);
  assert.ok(k.mkt.isOpen, 'the window stays');
  esc();
  assert.equal(k.mkt.isOpen, false);
  assert.equal(k.mkt.el.isConnected, false);
  // closing the window also closes a dialog left on it
  k.mkt.open('buy');
  q(k.mkt.el, '.econ-mkt-buybtn').click();
  k.mkt.close();
  assert.equal(k.hud.querySelector('[data-win="econ-mkt-buy"]'), null);
  assert.equal(k.live(), live0);
  k.mkt.dispose();
  k.layers.dispose();
  assert.equal(winKeys(), keys0 - 1);
});

test('a finger: a press that moves more than 6 px picks nothing; a still long press picks', () => {
  const k = setup({ state: { items: [item(1, 'book.cse', 0)] } });
  k.mkt.setTab('sell');
  const tile = () => q(k.mkt.el, '[data-item="1"]');
  const t = tile();
  fire(t, 'pointerdown', { pointerType: 'touch', pointerId: 3, clientX: 10, clientY: 10 });
  fire(t, 'pointermove', { pointerType: 'touch', pointerId: 3, clientX: 10, clientY: 17 });
  k.tick(600);
  fire(t, 'pointerup', { pointerType: 'touch', pointerId: 3, clientX: 10, clientY: 17 });
  t.click(); // the browser's click after the scroll is ignored as well
  assert.equal(q(k.mkt.el, '.econ-mkt-form'), null, 'a scroll does not pick');
  k.tick(700);
  fire(t, 'pointerdown', { pointerType: 'touch', pointerId: 4, clientX: 10, clientY: 10 });
  fire(t, 'pointermove', { pointerType: 'touch', pointerId: 4, clientX: 13, clientY: 13 }); // 4.2 px: still a press
  k.tick(450);
  assert.ok(q(k.mkt.el, '.econ-mkt-form'), 'the long press picked the book');
});

test('entry points: inventory "Market", the prompt at the Market board; nothing is loaded while the market is off', async () => {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet();
  const year = fakeYear({ level: 6 });
  const ui = { showToast() {}, update() {}, closeMap() {} };
  let loads = 0;
  let pos = AT_BOARD;
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, { academics: year, places: [], getPlayer: () => pos }, ui, {
    doc: dom.doc, win: dom.win, loadMarket: () => { loads++; return import('./market-install.js'); },
  });
  net.recv({ t: 'econ_cfg', on: true, market: 'off' });
  net.recv(econState({ atJoe: true }));
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(loads, 0, 'market off: the chunk is not fetched');
  assert.equal(econ.openMarket(), false);
  net.recv({ t: 'econ_cfg', on: true, market: 'on' });
  await econ.marketReady;
  assert.equal(loads, 1);
  ui.update(1);
  const prompt = hud.querySelector('.econ-mkt-prompt');
  assert.ok(prompt && !prompt.hidden, 'the Market prompt at the board');
  assert.equal(q(prompt, '.econ-mkt-prompt-btn').textContent, 'Open the Market');
  q(prompt, '.econ-mkt-prompt-btn').click();
  assert.ok(econ._.market.market.isOpen);
  ui.update(1);
  assert.equal(prompt.hidden, true, 'no prompt over the open window');
  econ._.market.close();
  pos = { x: AT_BOARD.x + 40, z: AT_BOARD.z };
  ui.update(1);
  assert.equal(prompt.hidden, true, 'no prompt away from the board');
  // the inventory button, read-only from anywhere
  econ.openInventory();
  const btn = hud.querySelector('.econ-inv .econ-mkt-open');
  assert.ok(btn && !btn.hidden);
  assert.equal(btn.textContent, 'Market');
  btn.click();
  assert.ok(econ._.market.market.isOpen);
  assert.equal(econ._.market.market.tab, 'buy');
  assert.equal(hud.querySelector('.econ-mkt-line').textContent, WALK_TEXT);
  // the server turns the market off: the window closes and the button goes
  net.recv({ t: 'econ_cfg', on: true, market: 'off' });
  assert.equal(econ._.market.market.isOpen, false);
  assert.equal(btn.hidden, true);
  econ.dispose();
  assert.equal(hud.querySelector('.econ-mkt-prompt'), null);
});

// ---- one Esc, one layer, with the real hud.js Escape branch (as esc.test.mjs runs it), in both listener orders
const HUD_SRC = readFileSync(new URL('../ui/hud.js', import.meta.url), 'utf8');
function hudEsc({ api, panels }) {
  const start = HUD_SRC.indexOf("    if (e.key === 'Escape') {\n      // VITE_ECON=1 only");
  assert.ok(start > 0, 'hud.js Escape branch found');
  let depth = 0, i = HUD_SRC.indexOf('{', start);
  for (; i < HUD_SRC.length; i++) {
    if (HUD_SRC[i] === '{') depth++;
    else if (HUD_SRC[i] === '}' && --depth === 0) break;
  }
  const body = HUD_SRC.slice(start, i + 1).replaceAll('import.meta.env.VITE_ECON', 'ENV.VITE_ECON');
  const make = new Function('ENV', 'ctx', `const { api, anyOpen, chat, dlg, target, escPlan, closeAll } = ctx;
    return function hudKeydown(e) { const t = e.target; const typing = false; ${body} };`);
  return make({ VITE_ECON: '1' }, {
    api, escPlan, anyOpen: () => panels.size > 0, closeAll: () => panels.clear(),
    chat: { isActive: false }, dlg: { isOpen: false, close() {} }, target: { isOpen: false, hide() {} },
  });
}
async function installWithHud(hudFirst) {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet();
  const year = fakeYear({ level: 6 });
  const panels = new Set();
  const toasts = [];
  const ui = { showToast: (t) => toasts.push(t), update() {}, closeMap() { panels.clear(); } };
  const api = { academics: year, places: [], getPlayer: () => AT_BOARD, isMobile: false };
  const hudListener = hudEsc({ api, panels });
  if (hudFirst) dom.win.addEventListener('keydown', hudListener, true);
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win, loadMarket: () => import('./market-install.js') });
  if (!hudFirst) dom.win.addEventListener('keydown', hudListener, true);
  const later = [];
  dom.win.addEventListener('keydown', (e) => { if (e.key === 'Escape') later.push(e); });
  net.recv({ t: 'econ_cfg', on: true, market: 'on' });
  await econ.marketReady;
  net.recv(econState({ ...MKT_STATE }));
  return { ...dom, hud, net, econ, panels, later, toasts, esc: () => dom.win.dispatch('keydown', { key: 'Escape' }) };
}

test('market: one Esc closes one layer (dialog, then window), with the HUD listener before or after ECON\'s', async () => {
  for (const hudFirst of [true, false]) {
    const t = await installWithHud(hudFirst);
    const mk = t.econ._.market.market;
    t.panels.add('settings');
    assert.ok(t.econ.openMarket('buy'));
    assert.equal(t.panels.size, 0, 'opening the market closed the HUD panels');
    t.net.recv(pageMsg([row(41, 'book.nursing', 19)]));
    q(mk.el, '.econ-mkt-buybtn').click();
    assert.ok(t.hud.querySelector('[data-win="econ-mkt-buy"]'));
    t.esc();
    assert.equal(t.hud.querySelector('[data-win="econ-mkt-buy"]'), null, 'the dialog closed');
    assert.ok(mk.isOpen, 'the window stayed');
    t.esc();
    assert.equal(mk.isOpen, false, 'the next Esc closes the window');
    const free = t.esc();
    assert.equal(free.defaultPrevented, false, 'nothing of ours open: the key is free');

    // a HUD panel opened while the market is open (the Map by its key): the HUD yields Esc while an ECON layer is
    // open, so the market (the top layer, z 31) closes first in either order, and the map on the next Esc
    mk.open('buy');
    t.panels.add('map');
    const e = t.esc();
    assert.equal(mk.isOpen, false, 'the market closed first');
    assert.equal(t.panels.size, 1, 'the map waits for the next Esc');
    assert.equal(e.defaultPrevented, true);
    const e2 = t.esc();
    assert.equal(t.panels.size, 0, 'then the map');
    assert.ok(t.later.includes(e2), 'the HUD\'s own Esc goes on to later listeners');

    // the same with the buy dialog open over the market: dialog, window, map, one per Esc
    mk.open('buy');
    t.net.recv(pageMsg([row(41, 'book.nursing', 19)]));
    q(mk.el, '.econ-mkt-buybtn').click();
    t.panels.add('map');
    t.esc();
    assert.equal(t.hud.querySelector('[data-win="econ-mkt-buy"]'), null);
    assert.ok(mk.isOpen);
    assert.equal(t.panels.size, 1);
    t.esc();
    assert.equal(mk.isOpen, false);
    assert.equal(t.panels.size, 1);
    t.esc();
    assert.equal(t.panels.size, 0);
    assert.equal(t.esc().defaultPrevented, false, 'all closed: the key is free');
    t.econ.dispose();
  }
});

test('market: a dialog id opened again replaces the old node; Esc closes it in one press', async () => {
  const t = await installWithHud(true);
  const mk = t.econ._.market.market;
  t.econ.openMarket('buy');
  t.net.recv(pageMsg([row(41, 'book.nursing', 19), row(42, 'book.cse', 25)]));
  q(q(mk.el, '[data-listing="41"]'), '.econ-mkt-buybtn').click();
  q(q(mk.el, '[data-listing="42"]'), '.econ-mkt-buybtn').click();
  const dlgs = t.hud.querySelectorAll('[data-win="econ-mkt-buy"]');
  assert.equal(dlgs.length, 1, 'one buy dialog');
  assert.match(dlgs[0].textContent, /CSE Skill Book/, 'the newer one');
  q(dlgs[0], '.econ-ok').click();
  assert.equal(t.net.last().listingId, 42);
  // cancel dialog twice on My listings
  mk.setTab('mine');
  await new Promise((r) => setTimeout(r, READ_GAP_MS + 30));
  t.net.recv({ t: 'econ_mkt_mine', open: [{ id: 9, kind: 'book.cse', qtyLeft: 2, qty: 2, unit: 20, created: 1, expires: Date.now() + 3600_000 }], recent: [] });
  q(mk.el, '.econ-mkt-cancel').click();
  q(mk.el, '.econ-mkt-cancel').click();
  assert.equal(t.hud.querySelectorAll('[data-win="econ-mkt-cancel"]').length, 1);
  t.esc();
  assert.equal(t.hud.querySelectorAll('[data-win="econ-mkt-cancel"]').length, 0);
  assert.ok(mk.isOpen);
  assert.equal(t.econ.layersOpen, true);
  t.esc();
  assert.equal(t.econ.layersOpen, false);
  t.econ.dispose();
});

test('market toasts state no Wolf Bucks the server did not send', async () => {
  const t = await installWithHud(true);
  const mk = t.econ._.market.market;
  t.econ.openMarket('buy');
  t.net.recv(pageMsg([row(41, 'book.nursing', 19, { qty: 3 })]));
  q(mk.el, '.econ-mkt-buybtn').click();
  const dlg = t.hud.querySelector('[data-win="econ-mkt-buy"]');
  q(dlg, '.econ-step-plus').click();
  q(dlg, '.econ-ok').click();
  t.net.recv({ t: 'econ_result', req: t.net.last().req, ok: true }); // no bought figures
  assert.equal(t.toasts.at(-1), 'Bought 2× Nursing Skill Book.');
  t.econ.dispose();
});

test('the Sell price takes whole Wolf Bucks only: "15.5" is said, never floored', () => {
  const k = setup({ state: { items: [item(11, 'book.nursing', 0, { qty: 3 })] } });
  k.net.recv(pageMsg([]));
  k.mkt.setTab('sell');
  q(k.mkt.el, '[data-item="11"]').click();
  const form = q(k.mkt.el, '.econ-mkt-form');
  const input = q(form, '.econ-mkt-unit');
  const btn = q(form, '.econ-mkt-list-btn');
  for (const v of ['15.5', '1e3', '-20', '0x10', 'abc', '']) {
    input.value = v;
    fire(input, 'input');
    assert.equal(btn.disabled, true, JSON.stringify(v));
    if (v.trim() !== '') assert.match(q(form, '.econ-mkt-bad')?.textContent || '', /whole Wolf Bucks|10–400/, JSON.stringify(v));
  }
  input.value = '15.5';
  fire(input, 'input');
  assert.equal(q(form, '.econ-mkt-bad').textContent, 'Type the price in whole Wolf Bucks (no decimals).');
  assert.equal(q(form, '.econ-mkt-net').textContent, '–');
  btn.click();
  assert.equal(k.net.of('econ_mkt_list').length, 0, 'nothing sent');
  input.value = '15';
  fire(input, 'input');
  assert.equal(btn.disabled, false);
  btn.click();
  assert.equal(k.net.last().unit, 15);
});

test('the Sell price field stays the same node, focused, while the median arrives (none → 14) and moves (14 → 16)', () => {
  const k = setup({ state: { items: [item(11, 'book.nursing', 0, { qty: 3 })] } });
  k.net.recv(pageMsg([]));
  k.mkt.setTab('sell');
  q(k.mkt.el, '[data-item="11"]').click();
  const input = q(k.mkt.el, '.econ-mkt-unit');
  input.focus();
  assert.equal(q(k.mkt.el, '.econ-mkt-median').textContent, 'Recent sales: none yet');
  assert.equal(input.value, '10', 'the band minimum until a median comes');
  k.tick(READ_GAP_MS);
  k.net.recv(pageMsg([], { median: { 'book.nursing': 14 } })); // none -> 14
  assert.equal(q(k.mkt.el, '.econ-mkt-unit'), input, 'the same field node');
  assert.equal(input.parentNode?.parentNode?.parentNode?.parentNode, k.mkt._.body, 'still mounted in the body');
  assert.equal(k.doc.activeElement, input, 'focus kept');
  assert.equal(input.value, '14', 'untouched: the default follows the median');
  assert.equal(q(k.mkt.el, '.econ-mkt-median').textContent, 'Recent sales: median 14 Wolf Bucks');
  input.value = '2';
  fire(input, 'input'); // half typed
  k.client.mktQuery({ kind: 'book.nursing', page: 0 }, { force: true });
  k.tick(READ_GAP_MS);
  k.net.recv(pageMsg([], { median: { 'book.nursing': 16 } })); // 14 -> 16
  assert.equal(q(k.mkt.el, '.econ-mkt-unit'), input);
  assert.equal(k.doc.activeElement, input);
  assert.equal(input.value, '2', 'what was typed stays');
  assert.equal(q(k.mkt.el, '.econ-mkt-median').textContent, 'Recent sales: median 16 Wolf Bucks');
  assert.match(q(k.mkt.el, '.econ-mkt-bad').textContent, /10–400/);
  // a state frame (Wolf Bucks, caps) patches too
  k.net.recv(econState({ ...MKT_STATE, rev: 2, silver: 499, caps: { listingsLeft: 2 }, items: [item(11, 'book.nursing', 0, { qty: 3 })] }));
  assert.equal(q(k.mkt.el, '.econ-mkt-unit'), input);
  assert.equal(q(k.mkt.el, '.econ-mkt-caps').textContent, 'Listings left today: 2');
  // a different pick does draw a new form
  q(k.mkt.el, '.econ-mkt-back').click();
  assert.equal(q(k.mkt.el, '.econ-mkt-unit'), null);
});

test('offline while already on Sell: banner, reason and button follow without a tab change; and back online', () => {
  const k = setup({ state: { mkt: { canList: true }, items: [item(11, 'book.nursing', 0)] } });
  k.net.recv(pageMsg([]));
  k.mkt.setTab('sell');
  q(k.mkt.el, '[data-item="11"]').click();
  const input = q(k.mkt.el, '.econ-mkt-unit');
  const btn = q(k.mkt.el, '.econ-mkt-list-btn');
  assert.equal(btn.disabled, false);
  assert.equal(k.mkt._.banner.hidden, true);
  k.net.state = 'closed'; k.net.emit('state', 'closed'); // no setTab, no year change
  assert.equal(k.mkt._.banner.hidden, false);
  assert.equal(k.mkt._.banner.textContent, 'Not connected to the campus server right now.');
  // the closed socket's state is gone (client.js resetIdentity): the form and its button go with it, nothing to list
  assert.equal(q(k.mkt.el, '.econ-mkt-list-btn'), null, 'no listing while offline');
  assert.equal(q(k.mkt.el, '[data-item="11"]'), null, 'no item of the old state');
  assert.match(k.mkt._.body.textContent, /Connecting to the campus server/);
  void input; void btn;
  k.net.state = 'online'; k.net.emit('state', 'online');
  assert.match(k.mkt._.body.textContent, /Loading your save/, 'online, the state not in yet');
  k.net.recv(econState({ ...MKT_STATE, rev: 1, mkt: { canList: false, why: 'tasks_required' }, items: [item(11, 'book.nursing', 0)] }));
  assert.equal(k.mkt._.banner.hidden, true);
  q(k.mkt.el, '[data-item="11"]').click();
  assert.equal(q(k.mkt.el, '.econ-mkt-why').textContent, MARKET_WHY_TEXT.tasks_required, 'the reason shows in place');
  const btn2 = q(k.mkt.el, '.econ-mkt-list-btn');
  assert.equal(btn2.disabled, true);
  // a reason that the banner says is not repeated, and goes when it clears
  k.net.recv(econState({ ...MKT_STATE, rev: 2, mkt: { canList: true }, items: [item(11, 'book.nursing', 0)] }));
  assert.equal(q(k.mkt.el, '.econ-mkt-why'), null);
  assert.equal(btn2.disabled, false);
});

// ---- the holder on one socket (YEAR reasons from server/year/index.js; the link's account pid from src/net/link.js)
function reasonYear(init = {}) {
  const listeners = new Set();
  let state = { online: true, serverAuthoritative: true, holderKind: 'guest', level: 6, department: null, coursesCompleted: [], credits: 0, ...init };
  return {
    getState: () => ({ ...state, coursesCompleted: [...state.coursesCompleted] }),
    on(ev, cb) { if (ev !== 'change') return () => {}; listeners.add(cb); return () => listeners.delete(cb); },
    /** a year_state: patch plus its reason (null for a plain update) */
    set(patch, reason = null) { const prev = state; state = { ...state, ...patch }; for (const cb of [...listeners]) cb({ state, prev, reason }); },
  };
}
const signIn = (k, pid) => { k.net.auth.account = { pid, name: 'Ada' }; k.net.emit('auth', { t: 'auth', state: 'signed_in' }); k.year.set({ holderKind: 'account' }); };
const signOut = (k) => { k.net.auth.account = null; k.net.emit('auth', { t: 'auth', state: 'signed_out', local: true }); k.year.set({ holderKind: 'guest' }, 'signed_out'); };

test('holder: sign-in when YEAR was already online as a guest when the client was made; the guest page is not kept', () => {
  const k = setup({ open: false, year: reasonYear() });
  let holders = 0;
  k.client.on('holder', () => holders++);
  k.client.mktQuery({ cat: 'book', page: 0 });
  assert.equal(k.net.of('econ_mkt_query').length, 1);
  signIn(k, 'p7');
  assert.ok(holders >= 1, 'the window is told');
  k.net.recv(pageMsg([row(1, 'book.cse', 11, { own: false })])); // the guest's answer, late
  assert.equal(k.client.mktQuery({ cat: 'book', page: 0 }, { peek: true }), null, 'not cached for the account');
  k.tick(READ_GAP_MS);
  k.client.mktQuery({ cat: 'book', page: 0 });
  assert.equal(k.net.of('econ_mkt_query').length, 2);
  k.net.recv(pageMsg([row(1, 'book.cse', 11, { own: true })]));
  assert.equal(k.client.mktQuery({ cat: 'book', page: 0 }, { peek: true }).rows[0].own, true, "the account's own answer is kept");
});

test('holder: a read refused with rate and queued is not tried again after sign-out', () => {
  const k = setup({ open: false, year: reasonYear({ holderKind: 'account' }), account: { pid: 'p7' } });
  k.client.mktMine();
  assert.equal(k.net.of('econ_mkt_mine').length, 1);
  k.net.recv({ t: 'econ_result', req: null, ok: false, code: 'rate' }); // queued for one more try after the gap
  signOut(k);
  k.tick(READ_GAP_MS * 3);
  assert.equal(k.net.of('econ_mkt_mine').length, 1, 'the account read is not sent again for the guest');
  // and the guest's own read works normally
  k.client.mktMine();
  k.tick(READ_GAP_MS);
  assert.equal(k.net.of('econ_mkt_mine').length, 2);
  k.net.recv({ t: 'econ_mkt_mine', open: [], recent: [] });
  assert.deepEqual(k.client.mktMine({ peek: true }), { open: [], recent: [] });
});

test('holder: guest_reset (still a guest) and an account to account switch both start the cache over', () => {
  const g = setup({ open: false, year: reasonYear() });
  g.client.mktQuery({ cat: 'book', page: 0 });
  g.year.set({}, 'guest_reset'); // a merge on a sibling tab gave this socket a fresh guest
  g.net.recv(pageMsg([row(1, 'book.cse', 11)]));
  assert.equal(g.client.mktQuery({ cat: 'book', page: 0 }, { peek: true }), null);
  for (const reason of ['guest_replaced', 'account_merged', 'account_deleted']) {
    g.tick(READ_GAP_MS);
    g.client.mktQuery({ cat: 'book', page: 0 }, { force: true });
    g.year.set({}, reason);
    g.net.recv(pageMsg([row(2, 'book.cse', 12)]));
    assert.equal(g.client.mktQuery({ cat: 'book', page: 0 }, { peek: true }), null, reason);
  }
  // a plain year_state for the same holder (XP, a class) keeps the cache
  g.tick(READ_GAP_MS);
  g.client.mktQuery({ cat: 'book', page: 0 }, { force: true });
  g.net.recv(pageMsg([row(3, 'book.cse', 13)]));
  g.year.set({ level: 7 }, 'class');
  assert.equal(g.client.mktQuery({ cat: 'book', page: 0 }, { peek: true }).rows[0].id, 3);

  const a = setup({ open: false, year: reasonYear({ holderKind: 'account' }), account: { pid: 'p7' } });
  a.client.mktHistory(0);
  a.net.auth.account = { pid: 'p9', name: 'Bo' }; // another account on the same socket (the kind stays 'account')
  a.net.emit('auth', { t: 'auth', state: 'signed_in' });
  a.net.recv({ t: 'econ_mkt_hist', page: 0, total: 1, rows: [{ at: 1, kind: 'book.cse', qty: 1, unit: 10, side: 'buy', tax: 0 }] });
  assert.equal(a.client.mktHistory(0, { peek: true }), null, "p7's history is not kept for p9");
});

test('holder: late mine / hist answers that match no read are not cached or drawn', () => {
  const k = setup({ open: false });
  const seen = [];
  k.client.on('mkt_mine', () => seen.push('mine'));
  k.client.on('mkt_hist', () => seen.push('hist'));
  k.net.recv({ t: 'econ_mkt_mine', open: [{ id: 9, kind: 'book.cse', qtyLeft: 1, qty: 1, unit: 20, created: 1, expires: 9e12 }], recent: [] });
  k.net.recv({ t: 'econ_mkt_hist', page: 0, total: 1, rows: [{ at: 1, kind: 'book.cse', qty: 1, unit: 10, side: 'buy', tax: 0 }] });
  assert.equal(k.client.mktMine({ peek: true }), null);
  assert.equal(k.client.mktHistory(0, { peek: true }), null);
  assert.deepEqual(seen, []);
});

test('holder: sign-out with the Buy dialog open closes it, drops the Sell pick, and the open window loads again', () => {
  const k = setup({ year: reasonYear({ holderKind: 'account' }), account: { pid: 'p7' }, state: { items: [item(11, 'book.nursing', 0)] } });
  k.net.recv(pageMsg([row(41, 'book.nursing', 19)]));
  q(k.mkt.el, '.econ-mkt-buybtn').click();
  const dlg = k.hud.querySelector('[data-win="econ-mkt-buy"]');
  assert.equal(q(dlg, '.econ-mkt-after').textContent, 'About 481 Wolf Bucks after (the server has the last word)');
  // Wolf Bucks drops (an econ_state): the open dialog's estimate and button follow
  k.net.recv(econState({ ...MKT_STATE, rev: 2, silver: 10, items: [item(11, 'book.nursing', 0)] }));
  assert.equal(q(dlg, '.econ-mkt-after').textContent, 'You have 10 Wolf Bucks: not enough.');
  assert.equal(q(dlg, '.econ-ok').disabled, true);
  k.net.recv(econState({ ...MKT_STATE, rev: 3, silver: 500, items: [item(11, 'book.nursing', 0)] }));
  assert.equal(q(dlg, '.econ-ok').disabled, false);
  const sentBefore = k.net.of('econ_mkt_query').length;
  signOut(k);
  assert.equal(k.hud.querySelector('[data-win="econ-mkt-buy"]'), null, 'the dialog of the old holder closed');
  assert.ok(k.mkt.isOpen, 'the window stays');
  assert.match(k.mkt._.body.textContent, /Loading your save/, 'nothing of the old holder while the guest\'s state has not come');
  k.net.recv(econState({ ...MKT_STATE, rev: 4, items: [item(11, 'book.nursing', 0)] })); // the fresh guest's state
  k.tick(READ_GAP_MS);
  assert.ok(k.net.of('econ_mkt_query').length > sentBefore, 'asked again for the new holder');
  assert.match(k.mkt._.body.textContent, /Loading listings/);
  k.net.recv(pageMsg([row(42, 'book.cse', 25)]));
  assert.ok(q(k.mkt.el, '[data-listing="42"]'), 'drawn, not "Loading" forever');
  // the Sell pick went with the old holder
  k.mkt.setTab('sell');
  assert.equal(q(k.mkt.el, '.econ-mkt-form'), null);
  q(k.mkt.el, '[data-item="11"]').click();
  assert.ok(q(k.mkt.el, '.econ-mkt-form'));
  signOut(k);
  k.net.recv(econState({ ...MKT_STATE, rev: 5, items: [item(11, 'book.nursing', 0)] }));
  assert.equal(q(k.mkt.el, '.econ-mkt-form'), null, 'a holder change on the Sell tab goes back to the picker');
});

test('holder: an open window on My listings after a clear asks again and draws the answer', () => {
  const k = setup({ year: reasonYear() });
  k.net.recv(pageMsg([]));
  k.mkt.setTab('mine');
  k.tick(READ_GAP_MS);
  k.net.recv({ t: 'econ_mkt_mine', open: [], recent: [] });
  assert.match(k.mkt._.body.textContent, /no open listings|No open listings|nothing/i);
  k.year.set({}, 'guest_reset');
  k.net.recv(econState({ ...MKT_STATE, rev: 9 })); // the new guest's state (the window shows nothing until it comes)
  k.tick(READ_GAP_MS);
  assert.equal(k.net.of('econ_mkt_mine').length, 2, 'asked again');
  k.net.recv({ t: 'econ_mkt_mine', open: [{ id: 9, kind: 'book.cse', qtyLeft: 2, qty: 2, unit: 20, created: 1, expires: 5_000_000 + 3600_000 }], recent: [] });
  assert.ok(q(k.mkt.el, '.econ-mkt-cancel'), 'the new answer is drawn');
});

const dropSocket = (k) => { k.net.state = 'closed'; k.net.emit('state', 'closed'); k.year.set({ online: false, holderKind: null }, 'offline'); };

test('holder: a pending buy is not sent again after sign-out and a new socket as another account', () => {
  const k = setup({ open: false, year: reasonYear({ holderKind: 'account' }), account: { pid: 'p7' } });
  const req = k.client.mktBuy(41, 2, 19);
  const cancelReq = k.client.mktCancel(9);
  assert.ok(req && cancelReq);
  signOut(k);
  dropSocket(k);
  k.net.sent.length = 0;
  // the next socket, signed in as another account; the server's real order: year_state first, then auth
  k.net.state = 'online'; k.net.emit('state', 'online');
  k.year.set({ online: true, holderKind: 'account' });
  assert.deepEqual(k.net.sent.map((m) => m.t), [], 'YEAR holds an account the link does not name yet: no hello (CI2-1)');
  k.net.auth.account = { pid: 'p9', name: 'Bo' };
  k.net.emit('auth', { t: 'auth', state: 'signed_in' });
  assert.deepEqual(k.net.sent.map((m) => m.t), [], 'nothing of p7 goes out as p9');
  assert.equal(k.client.pending.filter((e) => e.msg.t.startsWith('econ_mkt_')).length, 0);
  assert.equal(k.client.mktBuy(41, 1, 19), null, 'nothing goes during the auth change\'s wait (CI1)');
  k.tick(REBIND_FALLBACK_MS); // YEAR made no re-bind: the fallback's hello
  assert.deepEqual(k.net.sent.map((m) => m.t), ['econ_hello'], 'still nothing of p7');
  const r9 = k.client.mktBuy(41, 1, 19);
  assert.ok(r9 && r9 !== req);
  assert.deepEqual(k.net.last(), { t: 'econ_mkt_buy', req: r9, listingId: 41, qty: 1, expectUnit: 19 });
});

test('holder: the same holder on a new socket gets nothing resent either; the new state is applied', () => {
  const k = setup({ year: reasonYear({ holderKind: 'account' }), account: { pid: 'p7' }, state: { items: [item(11, 'book.nursing', 0)] } });
  k.net.recv(pageMsg([row(41, 'book.nursing', 19)]));
  q(k.mkt.el, '.econ-mkt-buybtn').click();
  assert.ok(k.hud.querySelector('[data-win="econ-mkt-buy"]'));
  const req = k.client.mktCancel(9);
  assert.ok(req);
  dropSocket(k);
  assert.equal(k.hud.querySelector('[data-win="econ-mkt-buy"]'), null, "the old socket's Buy dialog closed");
  assert.equal(k.mkt._.banner.textContent, 'Not connected to the campus server right now.');
  k.net.sent.length = 0;
  k.net.state = 'online'; k.net.emit('state', 'online');
  k.year.set({ online: true, holderKind: 'account' }); // link.account still p7 (it is not cleared on close)
  k.net.emit('auth', { t: 'auth', state: 'signed_in' }); // CI1: the wait, also for the same holder
  assert.equal(k.client.state, null);
  k.tick(REBIND_FALLBACK_MS);
  assert.deepEqual(k.net.sent.filter((m) => /^econ_mkt_(buy|cancel|list)$/.test(m.t)), [], 'no action resent');
  assert.equal(k.net.sent[0].t, 'econ_hello');
  assert.equal(k.net.of('econ_hello').length, 2, 'the open socket\'s hello and the fallback\'s');
  // the new socket's first state (rev starts over) is applied and drawn
  k.net.recv(econState({ ...MKT_STATE, rev: 1, silver: 321, items: [item(11, 'book.nursing', 0)] }));
  assert.equal(k.client.state.silver, 321);
  assert.equal(k.mkt._.banner.hidden, true);
  // the open Buy tab asks again on the new socket (its read died with the old one) and draws the answer
  k.tick(READ_GAP_MS);
  assert.ok(k.net.of('econ_mkt_query').length >= 1, 'asked again');
  k.net.recv(pageMsg([row(42, 'book.cse', 25)]));
  assert.ok(q(k.mkt.el, '[data-listing="42"]'));
});

test('socket close: queued and awaited market reads die with it; an answer on the next socket is matched to its own read', () => {
  const k = setup({ open: false });
  k.client.mktQuery({ cat: 'book', page: 0 }); // sent
  k.client.mktMine(); // queued behind the gap
  dropSocket(k);
  k.net.sent.length = 0;
  k.tick(READ_GAP_MS * 3);
  k.net.state = 'online'; k.net.emit('state', 'online'); k.year.set({ online: true, holderKind: 'guest' });
  k.tick(READ_GAP_MS * 3);
  assert.deepEqual(k.net.sent.map((m) => m.t), ['econ_hello'], 'the queued read is not sent on the new socket');
  k.net.recv({ t: 'econ_mkt_mine', open: [], recent: [] }); // nothing asked on this socket: not kept
  assert.equal(k.client.mktMine({ peek: true }), null);
  k.client.mktQuery({ cat: 'book', page: 0 });
  k.net.recv(pageMsg([row(5, 'book.cse', 10)]));
  assert.equal(k.client.mktQuery({ cat: 'book', page: 0 }, { peek: true }).rows[0].id, 5);
});

test('holder: the real hello.auth order, year_state(account) then a market read then auth(pid): the auth frame resets (CI1, a cold start too)', () => {
  // cold start signed in: YEAR knows 'account' before the link has the account (the server sends auth after)
  const yr = reasonYear({ online: false, holderKind: null });
  const k = setup({ open: false, year: yr });
  let holders = 0;
  k.client.on('holder', () => holders++);
  yr.set({ online: true, holderKind: 'account' }); // year_state(account): key 'account|'
  k.client.mktQuery({ cat: 'book', page: 0 });
  k.net.recv(pageMsg([row(1, 'book.cse', 11, { own: true })]));
  k.net.auth.account = { pid: 'pA', name: 'Ada' };
  k.net.emit('auth', { t: 'auth', state: 'signed_in' }); // CI1: every auth change resets, whatever YEAR holds
  assert.equal(holders, 1, 'the auth frame resets');
  assert.equal(k.client.mktQuery({ cat: 'book', page: 0 }, { peek: true }), null, 'the page goes');
  // a switch to another pid on the same socket is one too
  k.net.auth.account = { pid: 'pB', name: 'Bo' };
  k.net.emit('auth', { t: 'auth', state: 'signed_in' });
  assert.equal(holders, 2);
  assert.equal(k.client.mktQuery({ cat: 'book', page: 0 }, { peek: true }), null);
});
