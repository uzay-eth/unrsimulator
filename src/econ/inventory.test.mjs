// Inventory window: grid from state, right-click / long-press use, tap action row, drag / merge / split, keyboard,
// page II lock, chest opening toast.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createInventory, OPEN_ANIM_MS, openedText } from './inventory.js';
import { createLayers } from './layers.js';
import { dropAction, moveFocus, gridCells, pageTabs, nextPage, BUYABLE_PAGES } from './model.js';
import { PAGE_PRICES } from '../../shared/econ.js';
import { renderWear } from './character.js';
import { fire } from './testdom.mjs';
import { ready, item, econState } from './testkit.mjs';
import { HOLD_MS } from './press.js';

function setup(state, opts = {}) {
  const k = ready({ state });
  const layers = createLayers({ api: {}, doc: k.doc, win: k.win });
  const vibes = [];
  const inv = createInventory({
    client: k.client, layers, toast: k.toast, doc: k.doc, win: k.win, setTimer: k.setTimer, clearTimer: k.clearTimer,
    vibrate: (ms) => vibes.push(ms), reducedMotion: () => !!opts.reduced, autoFocus: () => false,
    findsOn: () => !!opts.finds, openFinds: () => k.toasts.push('FINDS'),
  });
  k.client.on('state', () => inv.render());
  k.client.on('result', (r) => { if (r.action?.t === 'econ_use') inv.onUseResult(r); });
  inv.open();
  return { ...k, inv, layers, vibes, slot: (i) => inv._.slotEls[i] };
}
const BASE = {
  silver: 1240,
  items: [
    item(11, 'chest.book', 0, { qty: 2, bound: true }),
    item(12, 'book.nursing', 3, { qty: 5 }),
    item(13, 'book.nursing', 4, { qty: 1 }),
    item(14, 'wear.top.sierra-dusk', 7),
    item(15, 'book.cse', 46),
    item(16, 'chest.book', null, { place: 'pending' }),
    item(17, 'wear.shoes.sagebrush', null, { place: 'worn', wearSlot: 'shoes' }),
  ],
};

test('grid renders from state: kinds in their slots, stack sizes, Wolf Bucks, pending strip, page II locked', () => {
  const t = setup(BASE);
  assert.equal(t.slot(0).getAttribute('data-kind'), 'chest.book');
  assert.equal(t.slot(0).querySelector('.econ-qty').textContent, '2');
  assert.ok(t.slot(0).classList.contains('is-bound'));
  assert.equal(t.slot(3).getAttribute('data-kind'), 'book.nursing');
  assert.equal(t.slot(7).getAttribute('data-kind'), 'wear.top.sierra-dusk');
  assert.ok(t.slot(1).classList.contains('is-empty'));
  assert.equal(t.inv._.slotEls.length, 45, '5 x 9');
  // slot 46 is on page II; the worn piece is not in the grid
  assert.equal(t.inv._.slotEls.filter((s) => s.getAttribute('data-kind')).length, 4);
  assert.equal(t.inv._.silver.textContent, '1,240 Wolf Bucks');
  assert.equal(t.inv._.pendStrip.children.length, 1);
  const p2 = t.inv._.pageBtns[1];
  assert.ok(p2.classList.contains('is-locked'));
  assert.match(p2.textContent, /II.*2,000 Wolf Bucks/);
  assert.equal(gridCells(t.client.state, 1)[1].id, 15);
});

test('page II: locked until bought; buying asks first, refuses without the Wolf Bucks, then sends econ_page_buy', () => {
  const t = setup({ ...BASE, silver: 1500 });
  t.inv._.pageBtns[1].click();
  let dlg = t.hud.querySelector('[data-win="econ-page"]');
  assert.ok(dlg, 'confirm opened');
  assert.ok(dlg.querySelector('.econ-ok').disabled, 'not enough Wolf Bucks');
  assert.match(dlg.textContent, /You have 1,500 Wolf Bucks/);
  // Esc closes only the dialog, not the inventory
  t.win.dispatch('keydown', { key: 'Escape' });
  assert.equal(t.hud.querySelector('[data-win="econ-page"]'), null);
  assert.ok(t.inv.isOpen);
  t.net.recv({ t: 'econ_state', rev: 2, silver: 2500, pages: 1, items: BASE.items });
  t.inv._.pageBtns[1].click();
  dlg = t.hud.querySelector('[data-win="econ-page"]');
  dlg.querySelector('.econ-ok').click();
  assert.equal(t.net.last().t, 'econ_page_buy');
  assert.match(t.net.last().req, /^[A-Za-z0-9_-]{16}$/);
  // bought: page II opens and shows its slots
  t.net.recv({ t: 'econ_state', rev: 3, silver: 500, pages: 2, items: BASE.items });
  assert.ok(!t.inv._.pageBtns[1].classList.contains('is-locked'));
  t.inv._.pageBtns[1].click();
  assert.equal(t.inv.page, 1);
  assert.equal(t.slot(1).getAttribute('data-kind'), 'book.cse');
});

test('page III is cut two (spec 5.5): tab III shows only once owned; only page II is ever offered', () => {
  assert.equal(BUYABLE_PAGES, 2);
  assert.deepEqual(pageTabs({ pages: 1 }).map((t) => [t.label, t.locked, t.price ?? 0]), [['I', false, 0], ['II', true, PAGE_PRICES[1]]]);
  assert.deepEqual(pageTabs({ pages: 2 }).map((t) => [t.label, t.locked]), [['I', false], ['II', false]]);
  assert.deepEqual(pageTabs({ pages: 3 }).map((t) => [t.label, t.locked]), [['I', false], ['II', false], ['III', false]]);
  assert.deepEqual(nextPage({ pages: 1 }), { page: 1, label: 'II', price: PAGE_PRICES[1] });
  assert.equal(nextPage({ pages: 2 }), null);
  assert.equal(nextPage({ pages: 3 }), null);
  const t = setup({ ...BASE, silver: 9000, pages: 1 });
  assert.equal(t.inv._.pageBtns[2].hidden, true, 'no tab III to buy');
  assert.equal(t.inv._.pageBtns[1].hidden, false);
  t.inv._.pageBtns[1].click();
  const dlg = t.hud.querySelector('[data-win="econ-page"]');
  assert.match(dlg.textContent, /Buy inventory page II \(45 more slots\) for 2,000 Wolf Bucks/);
  t.win.dispatch('keydown', { key: 'Escape' });
});

test('pages: 2: no buy offer anywhere, and tab III stays hidden', () => {
  const t = setup({ ...BASE, silver: 9000, pages: 2 });
  assert.ok(t.inv._.pageBtns.slice(0, 2).every((b) => !b.hidden && !b.classList.contains('is-locked')));
  assert.equal(t.inv._.pageBtns[2].hidden, true);
  assert.doesNotMatch(t.inv.el.textContent, /6,000|Wolf Bucks.*lock/);
  assert.equal(t.inv.buyPageDialog(), null, 'nothing on offer');
  assert.equal(t.inv.buyPageDialog(2), null);
  assert.equal(t.hud.querySelector('[data-win="econ-page"]'), null);
  assert.equal(t.net.of('econ_page_buy').length, 0);
});

test('pages: 3 granted by a later server: tab III shows and slot 90 renders on it', () => {
  const t = setup({ ...BASE, silver: 3000, pages: 3, items: [...BASE.items, item(30, 'book.geology', 90, { qty: 3 }), item(31, 'chest.book', 134)] });
  assert.equal(t.inv._.pageBtns[2].hidden, false);
  assert.ok(t.inv._.pageBtns.every((b) => !b.classList.contains('is-locked')));
  assert.equal(t.inv.buyPageDialog(), null);
  t.inv._.pageBtns[2].click();
  assert.equal(t.inv.page, 2);
  assert.equal(t.slot(0).getAttribute('data-kind'), 'book.geology');
  assert.equal(t.slot(0).querySelector('.econ-qty').textContent, '3');
  assert.equal(t.slot(44).getAttribute('data-kind'), 'chest.book', 'slot 134 is the last cell of page III');
  assert.equal(t.inv._.grid.getAttribute('aria-label'), 'Inventory page III');
  const cells = gridCells(t.client.state, 2);
  assert.equal(cells.length, 45);
  assert.equal(cells[0].id, 30);
  // back to two pages (never in practice): the view falls back to page I
  t.net.recv({ t: 'econ_state', rev: 2, silver: 3000, pages: 2, items: BASE.items });
  assert.equal(t.inv.page, 0);
  assert.equal(t.inv._.pageBtns[2].hidden, true);
});

test('desktop: right-click is the primary use (econ_use)', () => {
  const t = setup(BASE);
  const e = fire(t.slot(3), 'contextmenu', { clientX: 10, clientY: 10 });
  assert.ok(e.defaultPrevented, 'no browser menu');
  assert.deepEqual({ ...t.net.last(), req: '-' }, { t: 'econ_use', req: '-', itemId: 12 });
  fire(t.slot(1), 'contextmenu');
  assert.equal(t.net.of('econ_use').length, 1, 'an empty slot does nothing');
  // pending: right-click moves it in
  fire(t.inv._.pendStrip.children[0], 'contextmenu');
  assert.equal(t.net.last().t, 'econ_claim_pending');
  assert.equal(t.net.last().itemId, 16);
});

test('phone: a 450 ms long press uses the item, with a ring and a short vibration', () => {
  const t = setup(BASE);
  fire(t.slot(0), 'pointerdown', { pointerType: 'touch', pointerId: 5, clientX: 100, clientY: 200 });
  assert.equal(t.inv._.ring.hidden, false, 'the ring shows under the finger');
  t.advance(HOLD_MS - 1);
  assert.equal(t.net.of('econ_use').length, 0, 'not before 450 ms');
  fire(t.slot(0), 'pointermove', { pointerType: 'touch', pointerId: 5, clientX: 103, clientY: 203 });
  t.advance(1);
  assert.equal(t.net.of('econ_use').length, 1);
  assert.equal(t.net.last().itemId, 11);
  assert.deepEqual(t.vibes, [15]);
  assert.equal(t.inv._.ring.hidden, true);
  // lifting the finger after the hold does not also select / use again
  fire(t.slot(0), 'pointerup', { pointerType: 'touch', pointerId: 5 });
  assert.equal(t.net.of('econ_use').length, 1);
  assert.equal(t.inv._.act.hidden, true);
});

test('phone: moving more than 6 px cancels the press (a scroll never uses an item)', () => {
  const t = setup(BASE);
  fire(t.slot(3), 'pointerdown', { pointerType: 'touch', pointerId: 2, clientX: 100, clientY: 200 });
  fire(t.slot(3), 'pointermove', { pointerType: 'touch', pointerId: 2, clientX: 100, clientY: 207 });
  t.advance(1000);
  assert.equal(t.net.of('econ_use').length, 0);
  assert.equal(t.inv._.ring.hidden, true);
  // the browser taking the touch for a scroll cancels too
  fire(t.slot(3), 'pointerdown', { pointerType: 'touch', pointerId: 3, clientX: 100, clientY: 200 });
  fire(t.slot(3), 'pointercancel', { pointerType: 'touch', pointerId: 3 });
  t.advance(1000);
  assert.equal(t.net.of('econ_use').length, 0);
});

test('phone: a tap selects and shows the action row (Use / Destroy); Destroy asks, then sends econ_destroy', () => {
  const t = setup(BASE);
  fire(t.slot(3), 'pointerdown', { pointerType: 'touch', pointerId: 4, clientX: 50, clientY: 60 });
  t.advance(120);
  fire(t.slot(3), 'pointerup', { pointerType: 'touch', pointerId: 4 });
  assert.equal(t.net.of('econ_use').length, 0, 'a tap does not use');
  assert.equal(t.inv._.act.hidden, false);
  assert.match(t.inv._.act.textContent, /Nursing Skill Book ×5/);
  assert.match(t.inv._.act.textContent, /Read: \+1 Nursing class pass/);
  assert.equal(t.inv._.actUse.textContent, 'Read');
  assert.ok(t.slot(3).classList.contains('is-sel'));
  t.inv._.actUse.click();
  assert.equal(t.net.last().t, 'econ_use');
  t.inv._.actDestroy.click();
  const dlg = t.hud.querySelector('[data-win="econ-destroy"]');
  assert.match(dlg.textContent, /Destroy 5 Nursing Skill Books\? This cannot be undone\./);
  dlg.querySelector('.econ-step-minus').click();
  dlg.querySelector('.econ-step-minus').click();
  assert.match(dlg.textContent, /Destroy 3 Nursing Skill Books\?/);
  dlg.querySelector('.econ-ok').click();
  assert.deepEqual({ ...t.net.last(), req: '-' }, { t: 'econ_destroy', req: '-', itemId: 12, qty: 3 });
});

test('drag: move to an empty slot, merge onto the same kind, Shift splits half, drop on a wear slot wears', () => {
  const t = setup(BASE);
  const st = t.client.state;
  const nursing5 = st.items.find((i) => i.id === 12);
  // pure rule
  assert.deepEqual(dropAction(nursing5, { type: 'slot', slot: 9 }), { t: 'move', itemId: 12, slot: 9, merge: false });
  assert.deepEqual(dropAction(nursing5, { type: 'slot', slot: 4 }, { occupant: st.items.find((i) => i.id === 13) }), { t: 'move', itemId: 12, slot: 4, merge: true });
  assert.deepEqual(dropAction(nursing5, { type: 'slot', slot: 9 }, { shift: true }), { t: 'move', itemId: 12, slot: 9, qty: 2 });
  assert.equal(dropAction(nursing5, { type: 'slot', slot: 3 }), null, 'dropped where it was');
  assert.equal(dropAction(nursing5, { type: 'wear', wearSlot: 'top' }), null, 'a book is not worn');
  // real pointer drag: press, move past 4 px, release over slot 4 (same kind: merge)
  t.doc.pointAt = t.slot(4);
  fire(t.slot(3), 'pointerdown', { pointerType: 'mouse', button: 0, pointerId: 9, clientX: 10, clientY: 10 });
  t.win.dispatch('pointermove', { pointerId: 9, clientX: 40, clientY: 12 });
  assert.ok(t.doc.body.querySelector('.econ-ghost'), 'a ghost follows the pointer');
  t.win.dispatch('pointerup', { pointerId: 9, clientX: 60, clientY: 12 });
  assert.equal(t.doc.body.querySelector('.econ-ghost'), null);
  assert.deepEqual({ ...t.net.last(), req: '-' }, { t: 'econ_move', req: '-', itemId: 12, slot: 4 });
  // Shift+drag onto an empty slot: half the stack
  t.net.recv({ t: 'econ_result', req: t.net.last().req, ok: true });
  t.doc.pointAt = t.slot(10);
  fire(t.slot(3), 'pointerdown', { pointerType: 'mouse', button: 0, pointerId: 9, clientX: 10, clientY: 10, shiftKey: true });
  t.win.dispatch('pointermove', { pointerId: 9, clientX: 40, clientY: 40 });
  t.win.dispatch('pointerup', { pointerId: 9, clientX: 40, clientY: 40 });
  assert.deepEqual({ ...t.net.last(), req: '-' }, { t: 'econ_move', req: '-', itemId: 12, slot: 10, qty: 2 });
  // a click (no movement) is not a drag
  const n = t.net.sent.length;
  fire(t.slot(0), 'pointerdown', { pointerType: 'mouse', button: 0, pointerId: 9, clientX: 10, clientY: 10 });
  t.win.dispatch('pointerup', { pointerId: 9, clientX: 11, clientY: 10 });
  assert.equal(t.net.sent.length, n);
  // onto the Character page wear slot: wear it (econ_use)
  const wearHost = t.el('section');
  t.hud.append(wearHost);
  renderWear(wearHost, { state: t.client.state });
  const topSlot = wearHost.querySelector('[data-econ-wear="top"]');
  t.doc.pointAt = topSlot.querySelector('.econ-wear-l');
  fire(t.slot(7), 'pointerdown', { pointerType: 'mouse', button: 0, pointerId: 9, clientX: 10, clientY: 10 });
  t.win.dispatch('pointermove', { pointerId: 9, clientX: 300, clientY: 300 });
  t.win.dispatch('pointerup', { pointerId: 9, clientX: 300, clientY: 300 });
  assert.deepEqual({ ...t.net.last(), req: '-' }, { t: 'econ_use', req: '-', itemId: 14 });
});

test('drag: a second pointerdown before the pointerup ends the first drag (no stacked listeners, no stray ghost)', () => {
  const t = setup(BASE);
  const count = () => ['pointermove', 'pointerup', 'pointercancel'].map((k) => (t.win.listeners[k] || []).length);
  const before = count();
  t.doc.pointAt = t.slot(9);
  fire(t.slot(3), 'pointerdown', { pointerType: 'mouse', button: 0, pointerId: 1, clientX: 10, clientY: 10 });
  t.win.dispatch('pointermove', { pointerId: 1, clientX: 40, clientY: 12 });
  assert.equal(t.doc.body.querySelectorAll('.econ-ghost').length, 1);
  const during = count();
  // the up was lost (released outside the window): a new press on another item
  fire(t.slot(7), 'pointerdown', { pointerType: 'mouse', button: 0, pointerId: 2, clientX: 10, clientY: 10 });
  assert.deepEqual(count(), during, 'one set of window listeners, not two');
  assert.equal(t.doc.body.querySelectorAll('.econ-ghost').length, 0, 'the first ghost is gone');
  t.win.dispatch('pointermove', { pointerId: 2, clientX: 40, clientY: 12 });
  t.win.dispatch('pointerup', { pointerId: 2, clientX: 40, clientY: 12 });
  assert.deepEqual({ ...t.net.last(), req: '-' }, { t: 'econ_move', req: '-', itemId: 14, slot: 9 });
  assert.equal(t.net.of('econ_move').length, 1, 'the first drag never drops');
  assert.deepEqual(count(), before, 'all drag listeners removed');
  assert.equal(t.doc.body.querySelectorAll('.econ-ghost').length, 0);
});

test('keyboard: arrows move focus, Enter uses, Delete asks to destroy', () => {
  const t = setup(BASE);
  assert.equal(moveFocus(0, 'ArrowLeft'), 0);
  assert.equal(moveFocus(4, 'ArrowRight'), 4, 'the row ends');
  assert.equal(moveFocus(2, 'ArrowDown'), 7);
  assert.equal(moveFocus(44, 'ArrowDown'), 44);
  const grid = t.inv._.grid;
  t.slot(0).focus();
  fire(t.slot(0), 'keydown', { key: 'ArrowRight' });
  fire(t.slot(1), 'keydown', { key: 'ArrowRight' });
  const e = fire(t.slot(2), 'keydown', { key: 'ArrowRight' });
  assert.ok(e.defaultPrevented);
  assert.equal(t.doc.activeElement, t.slot(3));
  assert.equal(t.slot(3).tabIndex, 0);
  assert.equal(t.slot(0).tabIndex, -1);
  fire(t.slot(3), 'keydown', { key: 'Enter' });
  assert.equal(t.net.last().t, 'econ_use');
  assert.equal(t.net.last().itemId, 12);
  fire(t.slot(3), 'keydown', { key: 'Delete' });
  assert.ok(t.hud.querySelector('[data-win="econ-destroy"]'));
  t.win.dispatch('keydown', { key: 'Escape' });
  assert.equal(t.hud.querySelector('[data-win="econ-destroy"]'), null, 'Esc closes one layer');
  assert.ok(t.inv.isOpen);
  t.win.dispatch('keydown', { key: 'Escape' });
  assert.equal(t.inv.isOpen, false, 'the next Esc closes the window');
  void grid;
});

test('opening a chest: lid animation for 600 ms, then a toast lists what came out (at once with reduced motion)', () => {
  const t = setup(BASE);
  const req = t.client.use(11, { slot: 0, kind: 'chest.book' });
  t.net.recv({ t: 'econ_result', req, ok: true, opened: [{ kind: 'book.nursing', qty: 2 }, { kind: 'book.english', qty: 1 }] });
  assert.ok(t.slot(0).classList.contains('is-opening'));
  assert.deepEqual(t.toasts, []);
  t.advance(OPEN_ANIM_MS);
  assert.deepEqual(t.toasts, ['Opened Book Chest: 2× Nursing Skill Book, 1× English Skill Book']);
  assert.ok(!t.slot(0).classList.contains('is-opening'));
  assert.equal(openedText([{ kind: 'wear.top.tahoe-ember', qty: 1 }]), '1× Tahoe Ember Coat');

  const r = setup(BASE, { reduced: true });
  const req2 = r.client.use(11, { slot: 0, kind: 'chest.book' });
  r.net.recv({ t: 'econ_result', req: req2, ok: true, opened: [{ kind: 'book.cse', qty: 1 }] });
  assert.ok(!r.slot(0).classList.contains('is-opening'));
  assert.deepEqual(r.toasts, ['Opened Book Chest: 1× CSE Skill Book']);
});

test('the chest lid plays its full 600 ms although the econ_state that follows repaints the grid', () => {
  const t = setup(BASE);
  const req = t.client.use(11, { slot: 0, kind: 'chest.book' });
  t.net.recv({ t: 'econ_result', req, ok: true, opened: [{ kind: 'book.cse', qty: 1 }] });
  // the server's next state: one chest fewer in slot 0, the book in slot 1
  const after = { ...BASE, rev: 50, items: [item(11, 'chest.book', 0, { qty: 1, bound: true }), item(17, 'book.cse', 1), ...BASE.items.slice(1)] };
  t.net.recv(econState(after));
  assert.ok(t.slot(0).classList.contains('is-opening'), 'still opening after the repaint');
  assert.equal(t.slot(0).getAttribute('data-kind'), 'chest.book');
  assert.equal(t.slot(1).getAttribute('data-kind'), 'book.cse', 'the other slots are repainted at once');
  t.advance(OPEN_ANIM_MS - 1);
  assert.ok(t.slot(0).classList.contains('is-opening'));
  t.advance(1);
  assert.ok(!t.slot(0).classList.contains('is-opening'));
  assert.equal(t.slot(0).querySelector('.econ-qty'), null, 'then repainted from the new state (one chest: no count)');
  assert.deepEqual(t.toasts, ['Opened Book Chest: 1× CSE Skill Book']);
});

test('tabs: Finds opens the hunt bag only while a hunt is on', () => {
  const t = setup(BASE);
  t.inv._.tabFinds.click();
  assert.deepEqual(t.toasts, ['Finds show while a treasure hunt is on.']);
  assert.ok(t.inv.isOpen);
  const f = setup(BASE, { finds: true });
  f.inv._.tabFinds.click();
  assert.equal(f.inv.isOpen, false);
  assert.deepEqual(f.toasts, ['FINDS']);
  // Sort
  f.inv.open();
  f.inv._.sortBtn.click();
  assert.equal(f.net.last().t, 'econ_sort');
});
