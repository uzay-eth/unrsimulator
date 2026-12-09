// The lines the wardrobe adds to the economy client's own files (each marked WARDROBE there): the Bag's wear host and
// its part hooks (src/econ/inventory.js), the Character page's wear section (src/econ/character.js, and its switch in
// src/econ/install.js), and the look key of a remote player (src/net/render.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createInventory } from '../econ/inventory.js';
import { createLayers } from '../econ/layers.js';
import { renderWear } from '../econ/character.js';
import { installEcon } from '../econ/install.js';
import { setupDom } from '../econ/testdom.mjs';
import { ready, item, econState, fakeNet, fakeYear } from '../econ/testkit.mjs';
import { lookKey } from '../net/render.js';
import { readFileSync } from 'node:fs';
import { ITEMS } from '../../shared/econ.js';

const HAT = item(21, 'wear.hat.santa-hat', null, { place: 'worn', wearSlot: 'hat' });
const GLOVES = item(22, 'wear.hands.red-wool-gloves', null, { place: 'worn', wearSlot: 'hands' });
const BASE = { items: [item(11, 'wear.top.sierra-dusk', 0), item(12, 'book.nursing', 1, { qty: 2 }), HAT, GLOVES] };

function setup(state = BASE) {
  const k = ready({ state });
  const layers = createLayers({ api: {}, doc: k.doc, win: k.win });
  const inv = createInventory({ client: k.client, layers, toast: k.toast, doc: k.doc, win: k.win, autoFocus: () => false });
  k.client.on('state', () => inv.render());
  return { ...k, inv, layers };
}
/** A wear part as src/wardrobe/install.js gives the Bag, with counters. */
function fakePart(t) {
  const part = {
    el: t.el('section'),
    calls: { render: 0, clear: 0, takeOff: 0 },
    sel: null,
    render() { part.calls.render++; },
    selectedWorn() { return part.sel; },
    takeOff() { part.calls.takeOff++; },
    clear() { part.calls.clear++; part.sel = null; },
  };
  part.el.className = 'wd-panel';
  return part;
}

test('the Bag without a wear part: the host is there, hidden and empty, right after the guide and above everything of the Bag\'s own', () => {
  const t = setup();
  t.inv.open();
  const body = t.inv.el.querySelector('.econ-inv-body');
  const kids = [...body.children];
  const at = kids.indexOf(t.inv.wearHost);
  assert.ok(at > 0, 'the host is in the body');
  assert.equal(kids[at - 1].className, 'econ-guide-host');
  // above it only what the economy heads the body with (the line on what a course paid, the guide); the pending
  // strip, the Joe's sections, the pages and the grid all come after
  for (const cls of ['econ-pending', 'econ-joe', 'econ-pages', 'econ-grid', 'econ-act']) {
    const i = kids.findIndex((k) => k.classList.contains(cls));
    assert.ok(i > at, `${cls} comes after the wear slots`);
  }
  assert.equal(t.inv.wearHost.hidden, true);
  assert.equal(t.inv.wearHost.children.length, 0);
  assert.equal(t.inv.el.classList.contains('wd-on'), false);
  assert.equal(t.inv._.act.hidden, true);
});

test('setWearPart: the part\'s element sits above the pages and the grid, shows with a state, and is rendered with the Bag', () => {
  const t = setup();
  const part = fakePart(t);
  t.inv.setWearPart(part);
  assert.equal(part.calls.render, 0, 'a closed Bag renders nothing');
  t.inv.open();
  assert.equal(t.inv.wearHost.children[0], part.el);
  assert.equal(t.inv.wearHost.hidden, false);
  assert.ok(t.inv.el.classList.contains('wd-on'));
  assert.equal(part.calls.render, 1);
  const body = t.inv.el.querySelector('.econ-inv-body');
  const order = [...body.children];
  assert.ok(order.indexOf(t.inv.wearHost) < order.indexOf(t.inv._.grid));
  t.net.recv(econState({ rev: 2, items: BASE.items }));
  assert.equal(part.calls.render, 2, 'every state repaints it');
  // no state (another holder is loading): the host hides, and the part is still told (it empties itself)
  t.net.emit('state', 'offline');
  t.inv.render();
  assert.equal(t.inv.wearHost.hidden, !t.client.state);
  // taking the part away puts the Bag back as it was
  t.inv.setWearPart(null);
  assert.equal(t.inv.wearHost.children.length, 0);
  assert.equal(t.inv.wearHost.hidden, true);
  assert.equal(t.inv.el.classList.contains('wd-on'), false);
});

test('one selection: a Bag slot clears the worn one; a worn piece shows Take off and never Destroy', () => {
  const t = setup();
  const part = fakePart(t);
  t.inv.setWearPart(part);
  t.inv.open();
  const { act, actUse, actDestroy } = t.inv._;

  // a worn piece is selected in the part: the part tells the Bag (clearSelection), the bar shows Take off
  t.inv._.select(0);
  assert.equal(act.hidden, false);
  assert.equal(actUse.textContent, 'Wear');
  part.sel = HAT;
  t.inv.clearSelection();
  assert.equal(act.hidden, false);
  assert.match(act.textContent, /Santa Hat/);
  assert.equal(actUse.textContent, 'Take off');
  assert.equal(actUse.disabled, false);
  assert.equal(actDestroy.hidden, true, 'a worn piece cannot be destroyed from here');
  assert.equal(t.inv._.slotEls[0].classList.contains('is-sel'), false);
  const sent = t.net.sent.length;
  actUse.click();
  assert.equal(part.calls.takeOff, 1);
  assert.equal(t.net.sent.length, sent, 'the Bag itself sends nothing: the part does');

  // a Bag slot is selected: the worn selection goes, the bar is the item's again
  const cleared = part.calls.clear;
  t.inv._.select(0);
  assert.equal(part.calls.clear, cleared + 1);
  assert.equal(actUse.textContent, 'Wear');
  assert.equal(actDestroy.hidden, false);
  actUse.click();
  assert.equal(part.calls.takeOff, 1, 'Use on a Bag item is not Take off');
  assert.equal(t.net.last().t, 'econ_use');

  // nothing selected anywhere: no bar
  t.inv.clearSelection();
  assert.equal(act.hidden, true);
  // closing the Bag ends the worn selection too
  part.sel = GLOVES;
  t.inv.renderAct();
  assert.equal(act.hidden, false);
  const c2 = part.calls.clear;
  t.inv.close();
  assert.ok(part.calls.clear > c2);
});

test('the Bag lends its long-press ring; a part that throws in render does not break the Bag', () => {
  const t = setup();
  assert.equal(typeof t.inv.showRing, 'function');
  assert.equal(typeof t.inv.hideRing, 'function');
  const part = fakePart(t);
  part.render = () => { throw new Error('boom'); };
  const err = console.error;
  console.error = () => {};
  try {
    t.inv.setWearPart(part);
    t.inv.open();
  } finally { console.error = err; }
  assert.equal(t.inv._.slotEls[0].getAttribute('data-kind'), 'wear.top.sierra-dusk', 'the grid still painted');
});

test('Character page wear section: a worn hat is not "coming later" and comes off; worn gloves get their own slot', () => {
  const t = ready({ state: BASE });
  const host = t.el('section');
  const off = [];
  renderWear(host, { state: t.client.state, onUnwear: (s) => off.push(s) });
  const slots = host.querySelectorAll('.econ-wear-slot');
  assert.deepEqual(slots.map((s) => s.getAttribute('data-econ-wear')), ['hat', 'top', 'bottom', 'shoes', 'hands']);
  assert.equal(slots[0].disabled, false);
  assert.equal(slots[0].classList.contains('is-later'), false);
  assert.match(slots[0].textContent, /Santa Hat/);
  assert.match(slots[4].textContent, /Hands/);
  assert.match(slots[4].textContent, /Red Wool Gloves/);
  slots[0].click();
  slots[4].click();
  assert.deepEqual(off, ['hat', 'hands']);
  // nothing worn there: the page is as before (four slots, the hat one disabled)
  const plain = t.el('section');
  renderWear(plain, { state: { items: [] } });
  const p = plain.querySelectorAll('.econ-wear-slot');
  assert.deepEqual(p.map((s) => s.getAttribute('data-econ-wear')), ['hat', 'top', 'bottom', 'shoes']);
  assert.ok(p[0].disabled);
  assert.ok(p[0].classList.contains('is-later'));
});

test('installEcon: the Character page shows its wear section until wearMovedToBag(), then never again', () => {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; hud.setAttribute('id', 'ui'); dom.doc.body.append(hud);
  const net = fakeNet();
  const year = fakeYear({ level: 6, department: 'cse' });
  const sections = [];
  const api = {
    academics: year, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: false,
    mmo: { character: { registerSection(sec) { sections.push(sec); return () => {}; } } },
  };
  const ui = { showToast() {}, update() {}, closeMap() {} };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win });
  try {
    net.recv({ t: 'econ_cfg', on: true, book: false, market: false });
    net.recv(econState({ items: BASE.items }));
    const wearSec = sections.find((s) => s.id === 'econ-wear');
    assert.ok(wearSec);
    const page = dom.el('div');
    hud.append(page);
    wearSec.render(page);
    const host = page.querySelector('.econ-wear-host');
    assert.equal(host.hidden, false);
    assert.ok(host.querySelector('[data-econ-wear="hat"]'));
    assert.equal(typeof econ._.toast, 'function');
    econ.wearMovedToBag();
    assert.equal(host.hidden, true, 'the Bag has the wear slots now');
    assert.equal(host.querySelector('[data-econ-wear]'), null);
    net.recv(econState({ rev: 2, items: BASE.items }));
    assert.equal(host.hidden, true, 'and a later state does not bring it back');
    assert.equal(page.querySelector('.econ-plan-host') ?? null, null, 'only the wear section was drawn into this page');
  } finally {
    econ.dispose();
  }
});

test('lookKey: a change of look.acc re-dresses a remote player; a look without it keys as before', () => {
  const look = { skin: 1, hair: 2, hairStyle: 'short', top: 3, bottom: 4, shoes: 5, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10' };
  assert.notEqual(lookKey(look), lookKey({ ...look, acc: ['santa-hat'] }));
  assert.notEqual(lookKey({ ...look, acc: ['santa-hat'] }), lookKey({ ...look, acc: ['gloves-red', 'santa-hat'] }));
  assert.equal(lookKey({ ...look, acc: ['santa-hat'] }), lookKey({ ...look, acc: ['santa-hat'] }));
  assert.equal(lookKey(look), lookKey({ ...look, acc: [] }));
  assert.equal(lookKey(look), lookKey({ ...look, acc: 'santa-hat' }), 'a list only');
});

// Contrast of two colours (WCAG 2 relative luminance), each [r, g, b] 0-255.
function contrast(a, b) {
  const lum = (c) => { const [r, g, bl] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('Bag tooltip: the name is the panel ink for every item, and the item colour is a square before it', () => {
  const css = readFileSync(new URL('../econ/econ.css', import.meta.url), 'utf8');
  const rule = (sel) => { const m = css.match(new RegExp('^' + sel.replace(/[.:]/g, '\\$&') + ' \\{([^}]*)\\}', 'm')); assert.ok(m, sel); return m[1]; };
  const name = rule('.econ-tip-name');
  assert.match(name, /color: var\(--e-ink\)/);
  assert.doesNotMatch(name, /--econ-c|filter/, 'the name never takes the item colour');
  assert.match(rule('.econ-tip-name::before'), /background: var\(--econ-c/, 'the colour square');
  // the ink and the tip background as econ.css declares them (the fallbacks; the MMO skin sets the same ink)
  const ink = css.match(/--e-ink: var\(--m-ink, #([0-9a-f]{6})\)/)[1];
  const bg = css.match(/--e-bg-hi: var\(--panel-bg-hi, rgba\((\d+), (\d+), (\d+), \.98\)\)/).slice(1, 4).map(Number);
  const rgb = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  assert.ok(contrast(rgb(ink), bg) >= 4.5, 'the ink on the tip background');
  // why the rule exists: many pieces are too dark to be their own text colour on that background
  const wear = ITEMS.filter((it) => it.category === 'wear');
  const own = (it) => contrast(rgb(it.color.toString(16).padStart(6, '0')), bg);
  assert.ok(wear.length > 20 && wear.some((it) => own(it) < 4.5), 'some pieces fail as their own text colour');
  assert.ok(own(wear.find((it) => it.id === 'wear.top.carson-night')) < 2);
  assert.ok(own(wear.find((it) => it.id === 'wear.top.nordic-sweater')) < 2, 'one of the season\'s pieces too');
});
