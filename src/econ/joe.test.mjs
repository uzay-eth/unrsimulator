// Joe's in the inventory window: the bookstore counter (unbound Skill Books, counterLeft today) and this week's
// campus-store rack (econ_state.rack, prices from shared/econ.js). Shown only while econ_state.atJoe.
import test from 'node:test';
import assert from 'node:assert/strict';
import { COUNTER, itemById } from '../../shared/econ.js';
import { createInventory } from './inventory.js';
import { createLayers } from './layers.js';
import { joeModel } from './model.js';
import { okText } from './install.js';
import { ready, item } from './testkit.mjs';

const RACK = ['wear.shoes.boardwalk', 'wear.top.alta-meadow', 'wear.top.sierra-dusk'];
const ITEMS = [
  item(1, 'book.cse', 0, { qty: 5 }),
  item(2, 'book.cse', 1, { qty: 2 }),
  item(3, 'book.nursing', 2, { qty: 1, bound: true }), // bound: Joe does not buy it
  item(4, 'chest.book', 3),
  item(5, 'book.geology', null, { place: 'pending' }), // not in the bag yet
  item(6, 'book.journalism', 4, { qty: 1 }),
];

function setup(state) {
  const k = ready({ state });
  const layers = createLayers({ api: {}, doc: k.doc, win: k.win });
  const inv = createInventory({ client: k.client, layers, toast: k.toast, doc: k.doc, win: k.win, setTimer: k.setTimer, clearTimer: k.clearTimer, autoFocus: () => false, findsOn: () => false, openFinds() {} });
  k.client.on('state', () => inv.render());
  inv.open();
  return { ...k, inv, joe: inv._.joe };
}

test('away from Joe\'s: no counter, no rack', () => {
  const t = setup({ items: ITEMS, rack: RACK, atJoe: false });
  assert.equal(t.joe.hidden, true);
  assert.equal(joeModel(t.client.state), null);
});

test('counter: unbound bag books grouped by kind, 8 Wolf Bucks each, counterLeft today; Sell 1 / Sell all send econ_counter_sell', () => {
  const t = setup({ items: ITEMS, rack: RACK, atJoe: true, caps: { bonusLeft: 3, counterLeft: 4 } });
  assert.equal(t.joe.hidden, false);
  const counter = t.joe.querySelector('.econ-counter');
  assert.match(counter.querySelector('.econ-counter-left').textContent, new RegExp(`${COUNTER.bookPrice} Wolf Bucks a book · 4 left today`));
  const rows = counter.querySelectorAll('[data-sell]');
  assert.deepEqual(rows.map((r) => r.getAttribute('data-sell')), ['book.cse', 'book.journalism'], 'bound, pending and chests are not offered');
  assert.match(rows[0].textContent, /×7/);
  rows[0].querySelector('.econ-sell-1').click();
  assert.deepEqual({ ...t.net.last(), req: '-' }, { t: 'econ_counter_sell', req: '-', kind: 'book.cse', qty: 1 });
  assert.match(t.net.last().req, /^[A-Za-z0-9_-]{16}$/);
  // Sell all is capped by what Joe still buys today
  const all = rows[0].querySelector('.econ-sell-all');
  assert.equal(all.textContent, 'Sell 4');
  t.net.recv({ t: 'econ_result', req: t.net.last().req, ok: true });
  t.joe.querySelector('[data-sell="book.cse"] .econ-sell-all').click();
  assert.deepEqual({ ...t.net.last(), req: '-' }, { t: 'econ_counter_sell', req: '-', kind: 'book.cse', qty: 4 });
  assert.equal(rows[1].querySelector('.econ-sell-all'), null, 'one book: Sell 1 only');
  // Joe's daily cap reached: nothing to press
  t.net.recv({ t: 'econ_state', rev: 2, items: ITEMS, rack: RACK, atJoe: true, caps: { bonusLeft: 3, counterLeft: 0 }, silver: 100 });
  assert.match(t.joe.textContent, /0 left today/);
  assert.ok(t.joe.querySelectorAll('[data-sell] button').every((b) => b.disabled));
});

test('store rack: this week\'s pieces at their store price; Buy sends econ_store_buy; greyed without the Wolf Bucks', () => {
  const t = setup({ items: ITEMS, rack: RACK, atJoe: true, silver: 250 });
  const rows = t.joe.querySelectorAll('.econ-store [data-buy]');
  assert.deepEqual(rows.map((r) => r.getAttribute('data-buy')), RACK);
  for (const r of rows) assert.match(r.textContent, new RegExp(`${itemById(r.getAttribute('data-buy')).storePrice} Wolf Bucks`));
  const alta = t.joe.querySelector('[data-buy="wear.top.alta-meadow"] .econ-buy'); // 260
  assert.ok(alta.disabled, 'not enough Wolf Bucks');
  alta.click();
  assert.equal(t.net.of('econ_store_buy').length, 0);
  t.joe.querySelector('[data-buy="wear.top.sierra-dusk"] .econ-buy').click(); // 120
  assert.deepEqual({ ...t.net.last(), req: '-' }, { t: 'econ_store_buy', req: '-', kind: 'wear.top.sierra-dusk' });
  // a kind without a store price (or unknown) never shows
  t.net.recv({ t: 'econ_state', rev: 2, items: ITEMS, rack: ['wear.top.tahoe-ember', 'nope'], atJoe: true, silver: 250 });
  assert.equal(t.joe.querySelectorAll('[data-buy]').length, 0);
  assert.match(t.joe.textContent, /rack is empty this week/);
});

test('a visitor at Joe\'s sees the rack but no counter', () => {
  const t = setup({ student: false, items: ITEMS, rack: RACK, atJoe: true });
  assert.equal(t.joe.querySelector('.econ-counter'), null);
  assert.equal(t.joe.querySelectorAll('[data-buy]').length, 3);
});

test('success toasts: numbers only from the server result, never a Wolf Bucks total', () => {
  const cse = itemById('book.cse').name;
  // the server answers what it paid / took (econ_result fields), the toast says exactly that
  assert.equal(okText({ t: 'econ_counter_sell', kind: 'book.cse', qty: 3 }, null, { ok: true, kind: 'book.cse', qty: 3, silver: 24, soldToday: 3 }), `Sold 3 ${cse}s for 24 Wolf Bucks.`);
  assert.equal(okText({ t: 'econ_store_buy', kind: 'wear.top.sierra-dusk' }, null, { ok: true, kind: 'wear.top.sierra-dusk', price: 120 }), 'Bought Sierra Dusk Hoodie for 120 Wolf Bucks.');
  // a study task (spec 9, v3): every claim a Book Chest; the first 3 of a Reno day also pay the bonus (silver, xp)
  const task = { t: 'econ_task', taskId: 5 };
  assert.equal(okText(task, null, { ok: true, taskId: 5, chest: 1, silver: 25, xp: 20, pending: 0 }), 'Study task done: +1 Book Chest, +25 Wolf Bucks, +20 XP.');
  assert.equal(okText(task, null, { ok: true, taskId: 5, chest: 1, silver: 0, xp: 0, pending: 0 }), 'Study task done: +1 Book Chest.');
  assert.equal(okText(task, null, { ok: true, taskId: 5, chest: 1, silver: 25, xp: 20, pending: 1 }), 'Study task done: +1 Book Chest, +25 Wolf Bucks, +20 XP. The chest is in Pending.');
  assert.equal(okText(task, null, { ok: true, taskId: 5, chest: 1, silver: 0, xp: 0, pending: 1 }), 'Study task done: +1 Book Chest. The chest is in Pending.');
  // near the Wolf Bucks cap the server grants less: the toast follows it, not the table
  assert.equal(okText(task, null, { ok: true, taskId: 5, chest: 1, silver: 3, xp: 20, pending: 0 }), 'Study task done: +1 Book Chest, +3 Wolf Bucks, +20 XP.');
  // without the server's figures: no number at all
  assert.equal(okText({ t: 'econ_counter_sell', kind: 'book.cse', qty: 1 }), `Sold 1 ${cse}.`);
  assert.equal(okText({ t: 'econ_store_buy', kind: 'wear.top.sierra-dusk' }), 'Bought Sierra Dusk Hoodie.');
  assert.equal(okText({ t: 'econ_task', taskId: 5 }), 'Study task done.');
  assert.equal(okText({ t: 'econ_page_buy' }, { page: 1 }), 'Inventory page II unlocked.');
});

test('a sale result toasts before econ_state lands; the Wolf Bucks total changes only with the state', () => {
  const t = setup({ items: ITEMS, rack: RACK, atJoe: true, silver: 100, caps: { bonusLeft: 3, counterLeft: 6 } });
  const toasts = [];
  t.client.on('result', (r) => { if (r.ok) toasts.push(okText(r.action, r.meta, r)); });
  t.joe.querySelector('[data-sell="book.cse"] .econ-sell-1').click();
  t.net.recv({ t: 'econ_result', req: t.net.last().req, ok: true, kind: 'book.cse', qty: 1, silver: 8, soldToday: 1 });
  assert.equal(toasts.length, 1);
  assert.doesNotMatch(toasts[0], /108/, 'no total in the toast');
  assert.equal(t.inv._.silver.textContent, '100 Wolf Bucks', 'the total waits for econ_state');
  t.net.recv({ t: 'econ_state', rev: 2, items: ITEMS, rack: RACK, atJoe: true, silver: 108, caps: { bonusLeft: 3, counterLeft: 5 } });
  assert.equal(t.inv._.silver.textContent, '108 Wolf Bucks');
});
