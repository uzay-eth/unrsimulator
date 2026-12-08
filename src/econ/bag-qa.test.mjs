// QA L3 (desktop Bag at the Joe): the money and Sort sit outside the scrolling body, so the store's sections never
// push them below the fold.
// QA L2 (desktop Bag): the Bag opens with slot 1 focused and, often, the pointer parked over it. Neither the focus it
// takes on open nor the browser's move events under a pointer that did not move show the tooltip (it covered the tabs
// and the money); a real move inside a slot, or an arrow key, does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createInventory } from './inventory.js';
import { createLayers } from './layers.js';
import { fire } from './testdom.mjs';
import { ready, item } from './testkit.mjs';

function setup() {
  const k = ready({ state: { silver: 50, items: [item(11, 'chest.book', 0), item(12, 'book.cse', 1)] } });
  const layers = createLayers({ api: {}, doc: k.doc, win: k.win });
  const inv = createInventory({
    client: k.client, layers, toast: k.toast, doc: k.doc, win: k.win, setTimer: k.setTimer, clearTimer: k.clearTimer,
    vibrate() {}, reducedMotion: () => false, autoFocus: () => true, findsOn: () => false, openFinds() {},
  });
  return { ...k, inv, tip: () => inv._.tip, slot: (i) => inv._.slotEls[i] };
}
const move = (el, x, y) => fire(el, 'pointermove', { pointerType: 'mouse', clientX: x, clientY: y });

test('open: slot 1 takes the focus, no tooltip', () => {
  const t = setup();
  t.inv.open();
  assert.equal(t.doc.activeElement, t.slot(0));
  assert.equal(t.tip().hidden, true);
});

test('a pointer parked over slot 1: its move events in place show nothing; the first move elsewhere shows the tooltip', () => {
  const t = setup();
  t.inv.open();
  move(t.slot(0), 120, 80);
  move(t.slot(0), 120, 80);
  assert.equal(t.tip().hidden, true, 'the pointer did not move');
  move(t.slot(0), 123, 81);
  assert.equal(t.tip().hidden, false, 'a real move');
  fire(t.slot(0), 'pointerleave', { pointerType: 'mouse' });
  move(t.slot(1), 170, 81);
  assert.equal(t.tip().hidden, false, 'later moves show it at once');
});

test('an arrow key still shows the tooltip of the slot it moves to; a reopen waits for a move again', () => {
  const t = setup();
  t.inv.open();
  fire(t.inv._.grid, 'keydown', { key: 'ArrowRight' });
  assert.equal(t.doc.activeElement, t.slot(1));
  assert.equal(t.tip().hidden, false);
  t.inv.close();
  t.inv.open();
  assert.equal(t.tip().hidden, true);
  move(t.slot(0), 10, 10);
  assert.equal(t.tip().hidden, true);
});

test('L3: the footer (the money, Sort) is the window\'s own row under the scrolling body, not inside it', () => {
  const t = setup();
  t.inv.open();
  const el = t.inv.el;
  const body = el.querySelector('.econ-inv-body');
  const foot = el.querySelector('.econ-foot');
  assert.equal(foot.parentNode, el);
  assert.equal(body.querySelector('.econ-foot'), null);
  const kids = el.children;
  assert.equal(kids.indexOf(foot), kids.indexOf(body) + 1, 'right under the body');
  assert.ok(foot.querySelector('.econ-silver') && foot.querySelector('.econ-sort'));
});
