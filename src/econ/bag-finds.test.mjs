// The Bag is one grid: the campus hunt's finds stand after the page's slots in the same slot look, with what each is for
// in its tooltip (or the action bar, on a tap). They are shown only: a find has no ECON slot, no ECON frame ever names
// one (use, destroy, move, a drag from it or onto it), and they follow api.hunt live (its 'bag' event, a quest's count,
// the hunt ending). src/econ/finds.js reads them through src/ui/huntutil.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createInventory } from './inventory.js';
import { createLayers } from './layers.js';
import { huntFinds, watchFinds } from './finds.js';
import { SLOTS_PER_PAGE } from '../../shared/econ.js';
import { fire } from './testdom.mjs';
import { ready, item, econState } from './testkit.mjs';

/** A stand-in of api.hunt (src/hunt/index.js): bag() and on('bag'). */
function fakeHunt(items) {
  const subs = new Set();
  let bag = { items: { ...items }, found: [{ kind: 'pebble', place: 'Manzanita Lake' }], sets: {}, unlocked: [] };
  return {
    bag: () => bag,
    on(ev, cb) { if (ev !== 'bag') return () => {}; subs.add(cb); return () => subs.delete(cb); },
    setItems(next) { bag = { ...bag, items: { ...next } }; for (const cb of subs) cb(bag); },
  };
}
const STATE = {
  silver: 300,
  items: [
    item(11, 'chest.book', 0, { qty: 2, bound: true }),
    item(12, 'book.nursing', 3, { qty: 5 }),
    item(14, 'wear.top.sierra-dusk', 7),
  ],
};
function setup({ hunt = fakeHunt({ pebble: 2, postcard: 1 }), quest = null } = {}) {
  const k = ready({ state: STATE });
  const api = { hunt, questGuide: { collectInfo: (kind) => (quest && kind === quest.kind ? quest.info : null) } };
  const layers = createLayers({ api: {}, doc: k.doc, win: k.win });
  const inv = createInventory({ client: k.client, layers, toast: k.toast, doc: k.doc, win: k.win, setTimer: k.setTimer, clearTimer: k.clearTimer, autoFocus: () => false, finds: () => huntFinds(api) });
  k.client.on('state', () => inv.render());
  const live = watchFinds(api, inv);
  inv.open();
  const findTiles = () => inv._.grid.children.filter((c) => c.getAttribute?.('data-find'));
  return { ...k, api, hunt, inv, live, findTiles, slot: (i) => inv._.slotEls[i] };
}
const PEBBLE_QUEST = { kind: 'pebble', info: { giver: 'Maya', count: 3, have: 2, active: true, done: false, returnTo: 'Maya' } };

test('the finds stand in the same grid after the slots, in the slot look, with no slot number', () => {
  const t = setup();
  const kids = t.inv._.grid.children;
  assert.equal(kids.length, SLOTS_PER_PAGE + 2);
  assert.ok(kids.slice(0, SLOTS_PER_PAGE).every((c) => c.getAttribute('data-econ-slot') != null), 'the ECON slots first');
  const tiles = t.findTiles();
  assert.deepEqual(tiles.map((c) => c.getAttribute('data-find')), ['pebble', 'postcard']);
  for (const c of tiles) {
    assert.ok(c.classList.contains('econ-slot') && c.classList.contains('is-find'));
    assert.equal(c.getAttribute('data-econ-slot'), null, 'a find holds no ECON slot');
    assert.ok(c.querySelector('.econ-ico').innerHTML.includes('<svg'));
  }
  assert.equal(tiles[0].querySelector('.econ-qty').textContent, '2');
  assert.equal(tiles[1].querySelector('.econ-qty'), null, 'one held: no number');
  assert.equal(t.inv.el.querySelector('.econ-tabs'), null, 'no Inventory | Finds tabs');
  // no hunt bag (no hunt on this server, or it ended): no finds
  const none = setup({ hunt: null });
  assert.equal(none.findTiles().length, 0);
});

test('a find says what it is for: the quest that asks for it, where it was found (tooltip and a tap)', () => {
  const t = setup({ quest: PEBBLE_QUEST });
  const [pebble, postcard] = t.findTiles();
  fire(pebble, 'pointermove', { pointerType: 'mouse', clientX: 5, clientY: 5 });
  const tip = t.inv._.tip;
  assert.equal(tip.hidden, false);
  assert.equal(tip.querySelector('.econ-tip-name').textContent, 'Lake Pebble ×2');
  assert.match(tip.querySelector('.econ-tip-does').textContent, /^Bring to Maya \(2 of 3\) · \+5 XP each$/);
  assert.equal(tip.querySelector('.econ-tip-find').textContent, 'Campus find · Latest: Manzanita Lake');
  assert.equal(tip.querySelector('.econ-tip-keys'), null, 'no "Right-click: Use" line');
  fire(postcard, 'pointermove', { pointerType: 'mouse', clientX: 6, clientY: 6 });
  assert.match(tip.querySelector('.econ-tip-does').textContent, /Needed for Everything/);
  // a tap (phone) or a click: the words in the action bar, without Use or Destroy
  fire(pebble, 'click');
  assert.equal(t.inv._.act.hidden, false);
  assert.equal(t.inv.el.querySelector('.econ-act-name').textContent, 'Lake Pebble ×2');
  assert.match(t.inv.el.querySelector('.econ-act-does').textContent, /Bring to Maya \(2 of 3\).*Campus find/);
  assert.equal(t.inv._.actUse.hidden, true);
  assert.equal(t.inv._.actDestroy.hidden, true);
  assert.ok(pebble.classList.contains('is-sel'));
  // selecting an ECON item again brings its buttons back
  fire(t.slot(3), 'click');
  assert.equal(t.inv._.actUse.hidden, false);
  assert.equal(pebble.classList.contains('is-sel'), false);
});

test('no ECON frame on any find interaction: right-click, a long press, Enter, Delete, a drag onto a find', () => {
  const t = setup();
  const [pebble] = t.findTiles();
  const before = t.net.sent.length;
  fire(pebble, 'contextmenu');
  fire(pebble, 'pointerdown', { pointerType: 'touch', pointerId: 4, clientX: 50, clientY: 60 });
  t.run?.(2000);
  fire(pebble, 'pointerup', { pointerType: 'touch', pointerId: 4 });
  fire(pebble, 'click');
  fire(pebble, 'pointerdown', { pointerType: 'mouse', button: 0, pointerId: 7, clientX: 10, clientY: 10 });
  t.win.dispatch('pointermove', { pointerId: 7, clientX: 60, clientY: 60 });
  t.win.dispatch('pointerup', { pointerId: 7, clientX: 60, clientY: 60 });
  assert.equal(t.doc.body.querySelector('.econ-ghost'), null, 'a find is not dragged');
  for (const key of ['Enter', 'Delete', 'Backspace']) fire(t.inv._.grid, 'keydown', { key, target: pebble });
  assert.equal(t.net.sent.length, before, 'nothing sent');
  assert.equal(t.doc.body.querySelector('[data-win="econ-destroy"]'), null, 'no Destroy confirm');
  // an ECON item dragged onto a find: it lands nowhere, nothing is sent
  t.doc.pointAt = pebble.querySelector('.econ-ico');
  fire(t.slot(3), 'pointerdown', { pointerType: 'mouse', button: 0, pointerId: 9, clientX: 10, clientY: 10 });
  t.win.dispatch('pointermove', { pointerId: 9, clientX: 40, clientY: 12 });
  t.win.dispatch('pointerup', { pointerId: 9, clientX: 60, clientY: 12 });
  assert.equal(t.net.sent.length, before, 'a drop on a find sends nothing');
  assert.equal(t.inv.drop(t.client.state.items[1], null), null);
});

test('Sort keeps the finds together, after the slots', () => {
  const t = setup();
  t.inv._.sortBtn.click();
  assert.equal(t.net.last().t, 'econ_sort');
  // the server's sorted state: the ECON items move, the finds stay one run after every slot
  t.net.recv({ t: 'econ_result', req: t.net.last().req, ok: true });
  t.net.recv(econState({ rev: 2, silver: 300, items: [item(11, 'chest.book', 0, { qty: 2, bound: true }), item(12, 'book.nursing', 1, { qty: 5 }), item(14, 'wear.top.sierra-dusk', 2)] }));
  const kids = t.inv._.grid.children;
  const firstFind = kids.findIndex((c) => c.getAttribute('data-find'));
  assert.equal(firstFind, SLOTS_PER_PAGE);
  assert.ok(kids.slice(firstFind).every((c) => c.getAttribute('data-find')), 'one run, nothing between');
  assert.equal(t.inv._.slotEls[1].getAttribute('data-kind'), 'book.nursing');
});

test('live: a hand-in that takes finds repaints at once; the hunt ending takes them away; a quest count updates', () => {
  const quest = { kind: 'pebble', info: { giver: 'Maya', count: 3, have: 3, active: true, done: false, returnTo: 'Maya' } };
  const t = setup({ hunt: fakeHunt({ pebble: 3, crane: 1 }), quest });
  assert.equal(t.findTiles()[0].querySelector('.econ-qty').textContent, '3');
  // the hunt's 'bag' event (a quest that takes three pebbles): repainted without a frame or a tick
  t.hunt.setItems({ crane: 1 });
  assert.deepEqual(t.findTiles().map((c) => c.getAttribute('data-find')), ['crane']);
  // the quest's words change without a bag event (done): the 4 Hz look repaints them
  quest.info = { ...quest.info, done: true, active: false };
  t.hunt.setItems({ pebble: 1, crane: 1 });
  fire(t.findTiles()[0], 'pointermove', { pointerType: 'mouse', clientX: 1, clientY: 1 });
  assert.match(t.inv._.tip.querySelector('.econ-tip-does').textContent, /^Done for Maya/);
  quest.info = { ...quest.info, done: false, active: true, have: 1 };
  t.live.tick(0.1);
  assert.match(t.findTiles()[0].getAttribute('aria-label'), /Done for Maya/, 'not before a quarter second');
  t.live.tick(0.2);
  assert.match(t.findTiles()[0].getAttribute('aria-label'), /Bring to Maya \(1 of 3\)/);
  // the hunt ends (api.hunt goes): the finds go at the next look
  t.api.hunt = null;
  t.live.tick(0.3);
  assert.equal(t.findTiles().length, 0);
  // a closed Bag is not repainted by the tick (it paints on open)
  t.inv.close();
  t.api.hunt = fakeHunt({ cone: 2 });
  t.live.tick(1);
  t.inv.open();
  assert.deepEqual(t.findTiles().map((c) => c.getAttribute('data-find')), ['cone']);
});

test('a visitor without a state yet: no slots and no finds are painted', () => {
  const k = ready({ state: null });
  const api = { hunt: fakeHunt({ pebble: 1 }) };
  const layers = createLayers({ api: {}, doc: k.doc, win: k.win });
  const inv = createInventory({ client: k.client, layers, toast: k.toast, doc: k.doc, win: k.win, autoFocus: () => false, finds: () => huntFinds(api) });
  inv.open();
  assert.equal(inv._.findEls.length, 0);
});

test('a tapped find under the sticky action bar: the body scrolls it back into sight; one in sight stays put', () => {
  const t = setup({ quest: PEBBLE_QUEST });
  const body = t.inv.el.querySelector('.econ-inv-body');
  const [pebble, postcard] = t.findTiles();
  const act = t.inv._.act;
  body.scrollTop = 200;
  act._rect = { left: 0, right: 300, top: 470, bottom: 530, width: 300, height: 60 };
  pebble._rect = { left: 0, right: 60, top: 440, bottom: 500, width: 60, height: 60 };
  fire(pebble, 'click');
  assert.equal(act.hidden, false);
  assert.equal(body.scrollTop, 200 + 36, 'up by its overlap with the bar, plus a 6 px gap');
  postcard._rect = { left: 70, right: 130, top: 300, bottom: 360, width: 60, height: 60 };
  fire(postcard, 'click');
  assert.equal(body.scrollTop, 236, 'already in sight: no scroll');
  // an ECON item chosen by a mouse click in the bottom row: the same
  const s3 = t.slot(3);
  s3._rect = { left: 0, right: 60, top: 450, bottom: 510, width: 60, height: 60 };
  fire(s3, 'click');
  assert.equal(body.scrollTop, 236 + 46);
  // and by a finger (the press's tap): the same
  const s7 = t.slot(7);
  s7._rect = { left: 0, right: 60, top: 452, bottom: 512, width: 60, height: 60 };
  fire(s7, 'pointerdown', { pointerType: 'touch', pointerId: 3, clientX: 30, clientY: 480 });
  fire(s7, 'pointerup', { pointerType: 'touch', pointerId: 3, clientX: 30, clientY: 480 });
  assert.ok(t.inv.el.querySelector('.econ-act-name').textContent.length > 0, 'the tap chose the item');
  assert.equal(body.scrollTop, 282 + 48);
});
