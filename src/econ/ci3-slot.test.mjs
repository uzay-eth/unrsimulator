// Rule CI3-1: every item action carries the id of the item the player sees in that
// slot. While a chest lid animates (OPEN_ANIM_MS) the slot still shows the chest but already holds what came out: it is
// inert. So is any slot whose painting differs from the state. Every place an item action starts is tried here:
// right-click, a long press, a tap / click (select) and the action bar, Enter / Delete, a drag (its item and the slot it
// lands on), the Pending strip, and the Destroy confirm's OK.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openYearStore } from '../../server/year/store.js';
import { openEconStore } from '../../server/econ/store.js';
import { computeNeed } from '../../shared/econ.js';
import { installEcon } from './install.js';
import { createInventory, OPEN_ANIM_MS } from './inventory.js';
import { createLayers } from './layers.js';
import { HOLD_MS } from './press.js';
import { fakeNet, fakeYear, econState, item, ready } from './testkit.mjs';
import { setupDom, fire } from './testdom.mjs';

test('exact order: a right-click on a slot whose chest lid still animates reads nothing; the book stays', () => {
  const yearStore = openYearStore({ file: ':memory:' });
  const store = openEconStore({ yearStore, rng: (n) => (n === 10000 ? 9999 : 0) });
  const holder = yearStore.createGuest('bag-qa').id;
  yearStore.db.prepare('UPDATE holders SET department = ? WHERE id = ?').run('nursing', holder);
  assert.ok(store.enrol(holder, 'nursing-1').ok);
  assert.ok(store.grant(holder, 'chest.book', 1, { system: true, ledgerKind: 'admin' }).ok);
  const net = fakeNet();
  const dom = setupDom();
  const hud = dom.el('div');
  hud.className = 'ui-hud';
  dom.doc.body.append(hud);
  const api = { academics: fakeYear({ department: 'nursing' }), places: [], isMobile: false };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, { update() {}, closeMap() {}, showToast() {} }, {
    doc: dom.doc, win: dom.win, loadMarket: null, timers: { setTimer: dom.setTimer, clearTimer: dom.clearTimer },
  });
  try {
    net.recv({ t: 'econ_cfg', on: true, market: false });
    // the state as the server sends it (server/econ/index.js): with the books fields the Read dialog reads
    const refresh = () => {
      const es = store.stateOf(holder);
      net.recv(econState({ ...es, booksPerCourse: 20, progress: es.progress, courses: store.courseBars(holder), guide: { done: es.guideDone } }));
    };
    refresh();
    assert.ok(econ.openInventory());
    const slot = hud.querySelector('[data-econ-slot="0"]');
    const chest = store.stateOf(holder).items[0];
    assert.equal(slot.getAttribute('data-kind'), 'chest.book');
    fire(slot, 'contextmenu');
    const open = net.last();
    assert.equal(open.itemId, chest.id);
    const need = computeNeed({ enrolled: [{ deptId: 'nursing', sessionsLeft: 4 }] });
    const result = store.openContainer(holder, open.itemId, need);
    assert.deepEqual(result.opened, [{ kind: 'book.nursing', qty: 2 }]);
    net.recv({ t: 'econ_result', req: open.req, ...result }); // server/econ/index.js act(): the result, then the state
    refresh();
    dom.advance(100);
    const book = store.stateOf(holder).items.find((it) => it.slot === 0);
    assert.equal(book.kind, 'book.nursing');
    assert.equal(slot.getAttribute('data-kind'), 'chest.book', 'the slot still shows the chest');
    const sent = net.sent.length;
    fire(slot, 'contextmenu');
    assert.equal(net.sent.length, sent, 'nothing is sent: the slot is inert while its lid animates');
    assert.equal(net.of('econ_use').length, 1, 'only the chest was ever used');
    const after = store.stateOf(holder);
    assert.ok(after.items.some((it) => it.id === book.id), 'the book is not read');
    assert.equal(after.passes.nursing || 0, 0, 'no pass the player did not ask for');
    // the lid ends: the slot shows the book, and a right-click now acts on what the player sees there: the Read
    // dialog for that book, whose Read sends the read for it
    dom.advance(OPEN_ANIM_MS);
    assert.equal(slot.getAttribute('data-kind'), 'book.nursing');
    fire(slot, 'contextmenu');
    assert.equal(net.sent.length, sent, 'the dialog asks first');
    const go = hud.querySelector('[data-win="econ-read"] .econ-read-go');
    assert.ok(go, 'the Read dialog is up with its Read button');
    fire(go, 'click');
    assert.equal(net.last().t, 'econ_read');
    assert.equal(net.last().itemId, book.id);
    assert.equal(net.last().courseId, 'nursing-1');
  } finally {
    econ.dispose();
    yearStore.close();
  }
});

function setup(state) {
  const k = ready({ state });
  const layers = createLayers({ api: {}, doc: k.doc, win: k.win });
  const inv = createInventory({
    client: k.client, layers, toast: k.toast, doc: k.doc, win: k.win, setTimer: k.setTimer, clearTimer: k.clearTimer,
    vibrate: () => {}, reducedMotion: () => false, autoFocus: () => false,
  });
  k.client.on('state', () => inv.render());
  k.client.on('result', (r) => { if (r.action?.t === 'econ_use') inv.onUseResult(r); });
  inv.open();
  return { ...k, inv, layers, slot: (i) => inv._.slotEls[i] };
}
const sends = (t) => t.net.sent.filter((m) => m.t !== 'econ_hello').length;

test('CI3-1: every place an item action starts is inert on a slot whose lid animates; all work again after it', () => {
  const t = setup({ items: [item(1, 'chest.book', 0), item(3, 'book.nursing', 3), item(9, 'chest.book', null, { place: 'pending' })] });
  fire(t.slot(0), 'contextmenu');
  const use = t.net.last();
  assert.deepEqual([use.t, use.itemId], ['econ_use', 1]);
  t.net.recv({ t: 'econ_result', req: use.req, ok: true, opened: [{ kind: 'book.cse', qty: 1 }] });
  // the state that follows: slot 0 now holds the book (id 50); the slot keeps the chest for OPEN_ANIM_MS
  t.net.recv(econState({ rev: 2, items: [item(50, 'book.cse', 0), item(3, 'book.nursing', 3), item(9, 'chest.book', null, { place: 'pending' })] }));
  assert.equal(t.slot(0).getAttribute('data-kind'), 'chest.book');
  const n0 = sends(t);
  // right-click
  fire(t.slot(0), 'contextmenu');
  // a tap / click selects nothing there, and the action bar's Use and Destroy do nothing
  fire(t.slot(0), 'click');
  assert.equal(t.inv._.act.hidden, true, 'no selection on an inert slot');
  t.inv._.actUse.click();
  t.inv._.actDestroy.click();
  // Enter and Delete on the keyboard (the focus is on slot 0)
  fire(t.slot(0), 'keydown', { key: 'Enter' });
  fire(t.slot(0), 'keydown', { key: 'Delete' });
  assert.equal(t.doc.querySelector('[data-win="econ-destroy"]'), null, 'no Destroy confirm opens');
  // a long press (a finger)
  fire(t.slot(0), 'pointerdown', { pointerType: 'touch', pointerId: 5, clientX: 100, clientY: 200 });
  t.advance(HOLD_MS + 10);
  fire(t.slot(0), 'pointerup', { pointerType: 'touch', pointerId: 5 });
  // a drag from it, and a drag onto it
  t.doc.pointAt = t.slot(9);
  fire(t.slot(0), 'pointerdown', { pointerType: 'mouse', button: 0, pointerId: 9, clientX: 10, clientY: 10 });
  t.win.dispatch('pointermove', { pointerId: 9, clientX: 60, clientY: 60 });
  t.win.dispatch('pointerup', { pointerId: 9, clientX: 60, clientY: 60 });
  t.doc.pointAt = t.slot(0);
  fire(t.slot(3), 'pointerdown', { pointerType: 'mouse', button: 0, pointerId: 9, clientX: 10, clientY: 10 });
  t.win.dispatch('pointermove', { pointerId: 9, clientX: 60, clientY: 60 });
  t.win.dispatch('pointerup', { pointerId: 9, clientX: 60, clientY: 60 });
  // the public drop() (the Character page's wear slots call it) onto the inert slot
  assert.equal(t.inv.drop(t.client.state.items.find((i) => i.id === 3), { type: 'slot', slot: 0, index: 0 }), null);
  assert.equal(sends(t), n0, 'nothing went from any of them');
  // the lid ends (the toast of what came out) and the slot shows the book: it acts on the book, id 50 (Enter here: the
  // long press above holds back a mouse right-click for TOUCH_CLICK_GUARD_MS of real time; the first test has that)
  t.advance(OPEN_ANIM_MS);
  assert.equal(t.slot(0).getAttribute('data-kind'), 'book.cse');
  fire(t.slot(0), 'keydown', { key: 'Enter' });
  assert.deepEqual([t.net.last().t, t.net.last().itemId], ['econ_use', 50]);
});

test('CI3-1: a slot painted with one item while the state holds another is inert until the Bag repaints', () => {
  const k = ready({ state: { items: [item(7, 'book.nursing', 0), item(8, 'chest.book', null, { place: 'pending' })] } });
  const layers = createLayers({ api: {}, doc: k.doc, win: k.win });
  const inv = createInventory({ client: k.client, layers, toast: k.toast, doc: k.doc, win: k.win, setTimer: k.setTimer, clearTimer: k.clearTimer, vibrate: () => {}, autoFocus: () => false });
  inv.open(); // painted: the book (7) in slot 0, the chest (8) in Pending
  const slot0 = inv._.slotEls[0];
  // a state the Bag has not repainted yet (no render on 'state' here): slot 0 holds another item now, 8 moved in
  k.net.recv(econState({ rev: 2, items: [item(70, 'chest.book', 0), item(8, 'chest.book', 4)] }));
  const n0 = sends(k);
  fire(slot0, 'contextmenu');
  fire(slot0, 'keydown', { key: 'Enter' });
  fire(inv._.pendStrip.children[0], 'contextmenu'); // the Pending chest the strip still shows
  fire(inv._.pendStrip.children[0], 'click');
  fire(slot0, 'pointerdown', { pointerType: 'touch', pointerId: 2, clientX: 5, clientY: 5 }); // last: a touch holds back clicks
  k.advance(HOLD_MS + 10);
  assert.equal(sends(k), n0, 'nothing acts on an item the player does not see there');
  inv.render();
  fire(slot0, 'keydown', { key: 'Enter' });
  assert.deepEqual([k.net.last().t, k.net.last().itemId], ['econ_use', 70], 'after the repaint: what is shown');
});

test('CI3-1: the Destroy confirm sends only for the item it names, still where the player saw it', () => {
  const t = setup({ items: [item(3, 'book.nursing', 3, { qty: 2 }), item(4, 'book.cse', 4)] });
  t.slot(3).focus();
  fire(t.slot(3), 'keydown', { key: 'Delete' });
  assert.ok(t.doc.querySelector('[data-win="econ-destroy"]'));
  // Sort moved it before OK (the confirm stays open across a state)
  t.net.recv(econState({ rev: 2, items: [item(3, 'book.nursing', 0, { qty: 2 }), item(4, 'book.cse', 1)] }));
  const n0 = sends(t);
  t.doc.querySelector('[data-win="econ-destroy"] .econ-ok').click();
  assert.equal(sends(t), n0, 'moved: nothing goes');
  // the same confirm on an item that stays: it goes with that item's id
  t.slot(1).focus();
  fire(t.slot(1), 'keydown', { key: 'Delete' });
  t.doc.querySelector('[data-win="econ-destroy"] .econ-ok').click();
  assert.deepEqual([t.net.last().t, t.net.last().itemId], ['econ_destroy', 4]);
});
