// Wear panel, CSS rules, and avatar still preview unit tests (node --test, no browser).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { WEAR_SLOT_IDS } from '../../shared/econ-season.js';
import { iconFor, WAIT_TEXT } from '../econ/inventory.js';
import { itemInfo } from '../econ/model.js';
import { HOLD_MS } from '../econ/press.js';
import { fire, setupDom } from '../econ/testdom.mjs';
import { ready, item, econState } from '../econ/testkit.mjs';
import { cssRules, cascade } from '../econ/csstest.mjs';
import { createWearPanel } from './panel.js';
import { renderAvatarStill } from './preview.js';

const flush = () => new Promise((r) => setImmediate(r));

function makePanel(state, opts = {}) {
  const k = ready({ state });
  const selectedLog = [];
  const rings = [];
  const shopOpens = [];
  let shopVisible = opts.shopVisible ?? false;
  let clockMs = 1000;
  const panel = createWearPanel({
    client: k.client,
    toast: k.toast,
    onSelect: (slot) => selectedLog.push(slot),
    openShop: () => shopOpens.push(1),
    showShop: () => shopVisible,
    renderPicture: opts.renderPicture ?? null,
    showRing: (x, y) => rings.push(['show', x, y]),
    hideRing: () => rings.push(['hide']),
    doc: k.doc,
    win: k.win,
    setTimer: k.setTimer,
    clearTimer: k.clearTimer,
    vibrate: () => {},
    now: () => clockMs,
    ...(opts.itemInfo ? { itemInfo: opts.itemInfo } : {}),
  });
  k.hud.append(panel.el);
  if (opts.render !== false) panel.render();
  const slot = (id) => panel.el.querySelector(`[data-econ-wear="${id}"]`);
  const winListenerCounts = () => ['pointermove', 'pointerup', 'pointercancel'].map((t) => (k.win.listeners[t] || []).length);
  return {
    ...k,
    panel,
    slot,
    selectedLog,
    rings,
    shopOpens,
    winListenerCounts,
    setShopVisible: (v) => { shopVisible = v; },
    stepClock: (ms) => { clockMs += ms; },
  };
}

const WORN_THREE = {
  items: [
    item(1, 'wear.hat.santa-hat', null, { place: 'worn', wearSlot: 'hat' }),
    item(2, 'wear.top.nordic-sweater', null, { place: 'worn', wearSlot: 'top' }),
    item(3, 'wear.hands.red-wool-gloves', null, { place: 'worn', wearSlot: 'hands' }),
    item(4, 'book.cse', 0),
  ],
};

test('slots render in WEAR_SLOT_IDS order from worn state (hat, top, hands filled; bottom, shoes empty)', () => {
  const t = makePanel(WORN_THREE);
  const buttons = [...t.panel.el.querySelectorAll('[data-econ-wear]')];
  assert.deepEqual(buttons.map((b) => b.getAttribute('data-econ-wear')), [...WEAR_SLOT_IDS]);

  const hat = t.slot('hat');
  const hatInfo = itemInfo('wear.hat.santa-hat');
  assert.ok(hat.classList.contains('is-worn'));
  assert.ok(!hat.classList.contains('is-empty'));
  assert.equal(hat.style.getPropertyValue('--econ-c'), hatInfo.color);
  assert.equal(hat.querySelector('.wd-ico').innerHTML, iconFor(hatInfo));
  assert.equal(hat.querySelector('.wd-lbl').textContent, 'Hat');
  assert.equal(hat.querySelector('.wd-name'), null, 'worn slot shows slot label, not truncated piece name');
  assert.equal(hat.textContent, 'Hat');
  assert.equal(hat.title, 'Hat: Santa Hat');
  assert.equal(hat.getAttribute('aria-label'), 'Hat: Santa Hat. Take off');

  const top = t.slot('top');
  assert.ok(top.classList.contains('is-worn'));
  assert.equal(top.querySelector('.wd-lbl').textContent, 'Top');
  assert.equal(top.querySelector('.wd-name'), null);
  assert.equal(top.textContent, 'Top');
  assert.equal(top.title, 'Top: Nordic Sweater');
  assert.equal(top.getAttribute('aria-label'), 'Top: Nordic Sweater. Take off');

  const hands = t.slot('hands');
  assert.ok(hands.classList.contains('is-worn'));
  assert.equal(hands.style.getPropertyValue('--econ-c'), itemInfo('wear.hands.red-wool-gloves').color);
  assert.equal(hands.querySelector('.wd-lbl').textContent, 'Hands');
  assert.equal(hands.querySelector('.wd-name'), null);
  assert.equal(hands.textContent, 'Hands');
  assert.equal(hands.title, 'Hands: Red Wool Gloves');
  assert.equal(hands.getAttribute('aria-label'), 'Hands: Red Wool Gloves. Take off');

  for (const [id, label] of [['bottom', 'Bottom'], ['shoes', 'Shoes']]) {
    const b = t.slot(id);
    assert.ok(b.classList.contains('is-empty'));
    assert.ok(!b.classList.contains('is-worn'));
    assert.equal(b.querySelector('.wd-lbl').textContent, label);
    assert.equal(b.querySelector('.wd-name'), null);
    assert.ok(b.querySelector('.wd-ico').innerHTML.includes('<svg'));
    assert.equal(b.title, '');
    assert.equal(b.getAttribute('aria-label'), `${label}: nothing worn`);
  }
  t.panel.dispose();
});

test('empty state and null (no-state) rendering: empty slots are inert and null state asks for no picture', async () => {
  let picCalls = 0;
  const t = makePanel(null, { renderPicture: async () => { picCalls++; return true; } });
  const canvas = t.panel.el.querySelector('canvas');
  assert.equal(picCalls, 0, 'no picture call while state is null');
  assert.equal(canvas.hidden, true);
  assert.ok(t.panel.el.classList.contains('is-no-pic'));
  for (const id of WEAR_SLOT_IDS) {
    const b = t.slot(id);
    assert.ok(b.classList.contains('is-empty'));
    fire(b, 'contextmenu');
    b.click();
  }
  assert.equal(t.net.of('econ_unwear').length, 0);
  assert.deepEqual(t.toasts, []);

  // Empty state (nothing worn): slots stay empty, picture IS requested once
  t.net.recv(econState({ rev: 2, items: [] }));
  t.panel.render();
  assert.equal(picCalls, 1);
  await flush();
  assert.equal(canvas.hidden, false);
  assert.ok(t.panel.el.classList.contains('has-pic'));
  for (const id of WEAR_SLOT_IDS) {
    assert.ok(t.slot(id).classList.contains('is-empty'));
  }

  // Back to null state: picture hides again
  t.net.emit('state', 'offline');
  t.panel.render();
  assert.equal(canvas.hidden, true);
  assert.ok(t.panel.el.classList.contains('is-no-pic'));
  assert.equal(picCalls, 1);
  t.panel.dispose();
});

test('right-click on a filled slot sends exactly one econ_unwear with the right slot; empty slot sends nothing', () => {
  const t = makePanel(WORN_THREE);
  const e = fire(t.slot('hat'), 'contextmenu', { clientX: 20, clientY: 20 });
  assert.ok(e.defaultPrevented);
  assert.equal(t.net.of('econ_unwear').length, 1);
  assert.equal(t.net.last().wearSlot, 'hat');

  fire(t.slot('bottom'), 'contextmenu');
  assert.equal(t.net.of('econ_unwear').length, 1, 'empty slot does nothing');
  t.panel.dispose();
});

test('long-press (450 ms) on a filled slot shows ring, sends one econ_unwear, and swallows follow-up contextmenu/click', () => {
  const t = makePanel(WORN_THREE);
  const top = t.slot('top');
  fire(top, 'pointerdown', { pointerType: 'touch', pointerId: 7, clientX: 80, clientY: 90 });
  assert.deepEqual(t.rings, [['show', 80, 90]]);
  t.advance(HOLD_MS - 1);
  assert.equal(t.net.of('econ_unwear').length, 0, 'not before 450 ms');
  t.advance(1);
  assert.equal(t.net.of('econ_unwear').length, 1);
  assert.equal(t.net.last().wearSlot, 'top');
  assert.deepEqual(t.rings, [['show', 80, 90], ['hide']]);

  // Browser follow-up events right after a touch long-press must not trigger a second unwear or select
  const cm = fire(top, 'contextmenu');
  assert.ok(cm.defaultPrevented);
  fire(top, 'pointerup', { pointerType: 'touch', pointerId: 7 });
  fire(top, 'click');
  assert.equal(t.net.of('econ_unwear').length, 1);
  assert.deepEqual(t.selectedLog, []);
  t.panel.dispose();
});

test('drag from a filled slot onto a Bag grid slot sends one econ_unwear and cleans up ghost and listeners', () => {
  const t = makePanel(WORN_THREE);
  const bagSlot = t.el('button');
  bagSlot.setAttribute('data-econ-slot', '0');
  const inner = t.el('span');
  bagSlot.append(inner);
  t.hud.append(bagSlot);

  const before = t.winListenerCounts();
  const hands = t.slot('hands');
  fire(hands, 'pointerdown', { pointerType: 'mouse', button: 0, pointerId: 3, clientX: 10, clientY: 10 });
  // Small move (<= 4 px): no ghost yet
  t.win.dispatch('pointermove', { pointerId: 3, clientX: 13, clientY: 12 });
  assert.equal(t.doc.body.querySelector('.econ-ghost'), null);
  assert.ok(!t.doc.body.classList.contains('econ-dragging'));

  // Past 4 px: ghost appears and body gets econ-dragging
  t.win.dispatch('pointermove', { pointerId: 3, clientX: 30, clientY: 45 });
  const ghost = t.doc.body.querySelector('.econ-ghost');
  assert.ok(ghost);
  assert.equal(ghost.style.left, '30px');
  assert.equal(ghost.style.top, '45px');
  assert.ok(t.doc.body.classList.contains('econ-dragging'));

  // Drop on child inside [data-econ-slot]
  t.doc.pointAt = inner;
  t.win.dispatch('pointerup', { pointerId: 3, clientX: 120, clientY: 220 });
  assert.equal(t.net.of('econ_unwear').length, 1);
  assert.equal(t.net.last().wearSlot, 'hands');
  assert.equal(t.doc.body.querySelector('.econ-ghost'), null);
  assert.ok(!t.doc.body.classList.contains('econ-dragging'));
  assert.deepEqual(t.winListenerCounts(), before, 'all window drag listeners removed');
  t.panel.dispose();
});

test('drag dropped outside any Bag slot sends nothing and leaves no ghost or window listener', () => {
  const t = makePanel(WORN_THREE);
  const before = t.winListenerCounts();
  const other = t.el('div');
  t.hud.append(other);

  fire(t.slot('hat'), 'pointerdown', { pointerType: 'mouse', button: 0, pointerId: 4, clientX: 10, clientY: 10 });
  t.win.dispatch('pointermove', { pointerId: 4, clientX: 50, clientY: 50 });
  assert.ok(t.doc.body.querySelector('.econ-ghost'));

  t.doc.pointAt = other;
  t.win.dispatch('pointerup', { pointerId: 4, clientX: 50, clientY: 50 });
  assert.equal(t.net.of('econ_unwear').length, 0);
  assert.equal(t.doc.body.querySelector('.econ-ghost'), null);
  assert.ok(!t.doc.body.classList.contains('econ-dragging'));
  assert.deepEqual(t.winListenerCounts(), before);

  // Also check null target from elementFromPoint
  fire(t.slot('hat'), 'pointerdown', { pointerType: 'mouse', button: 0, pointerId: 5, clientX: 10, clientY: 10 });
  t.win.dispatch('pointermove', { pointerId: 5, clientX: 60, clientY: 60 });
  t.doc.pointAt = null;
  t.win.dispatch('pointerup', { pointerId: 5, clientX: 60, clientY: 60 });
  assert.equal(t.net.of('econ_unwear').length, 0);
  assert.equal(t.doc.body.querySelector('.econ-ghost'), null);
  assert.deepEqual(t.winListenerCounts(), before);
  t.panel.dispose();
});

test('busy slot has is-busy and ignores right-click, long-press, drag, and click; mid-drag busy toasts WAIT_TEXT', () => {
  const t = makePanel(WORN_THREE);
  const bagSlot = t.el('button');
  bagSlot.setAttribute('data-econ-slot', '1');
  t.hud.append(bagSlot);

  // Make hat busy
  const req = t.client.unwear('hat');
  assert.ok(req);
  t.panel.render();
  const hat = t.slot('hat');
  assert.ok(hat.classList.contains('is-busy'));

  const sentBefore = t.net.of('econ_unwear').length;
  const winBefore = t.winListenerCounts();

  // 1. Right-click ignored
  fire(hat, 'contextmenu');
  assert.equal(t.net.of('econ_unwear').length, sentBefore);

  // 2. Long-press ignored
  fire(hat, 'pointerdown', { pointerType: 'touch', pointerId: 8, clientX: 20, clientY: 20 });
  t.advance(HOLD_MS + 100);
  assert.deepEqual(t.rings, []);
  assert.equal(t.net.of('econ_unwear').length, sentBefore);

  // 3. Drag ignored (no listeners, no ghost)
  t.stepClock(1000);
  fire(hat, 'pointerdown', { pointerType: 'mouse', button: 0, pointerId: 9, clientX: 20, clientY: 20 });
  assert.deepEqual(t.winListenerCounts(), winBefore);
  t.win.dispatch('pointermove', { pointerId: 9, clientX: 80, clientY: 80 });
  assert.equal(t.doc.body.querySelector('.econ-ghost'), null);
  t.doc.pointAt = bagSlot;
  t.win.dispatch('pointerup', { pointerId: 9, clientX: 80, clientY: 80 });
  assert.equal(t.net.of('econ_unwear').length, sentBefore);

  // 4. Plain click ignored
  fire(hat, 'click');
  assert.equal(t.panel.selected, null);
  assert.deepEqual(t.selectedLog, []);

  // Mid-drag busy: drag starts on top while free, top becomes busy before drop -> client.unwear returns null -> WAIT_TEXT
  fire(t.slot('top'), 'pointerdown', { pointerType: 'mouse', button: 0, pointerId: 10, clientX: 10, clientY: 10 });
  t.win.dispatch('pointermove', { pointerId: 10, clientX: 50, clientY: 50 });
  t.client.unwear('top');
  t.doc.pointAt = bagSlot;
  t.win.dispatch('pointerup', { pointerId: 10, clientX: 50, clientY: 50 });
  assert.deepEqual(t.toasts, [WAIT_TEXT]);
  t.panel.dispose();
});

test('offline guard toasts and sends nothing for right-click, long-press, and drag', () => {
  const t = makePanel(WORN_THREE);
  const bagSlot = t.el('button');
  bagSlot.setAttribute('data-econ-slot', '2');
  t.hud.append(bagSlot);

  t.net.state = 'offline';
  assert.equal(t.client.canAct, false);

  fire(t.slot('hat'), 'contextmenu');
  assert.equal(t.net.of('econ_unwear').length, 0);
  assert.deepEqual(t.toasts, ['Not connected to the campus server right now.']);

  fire(t.slot('top'), 'pointerdown', { pointerType: 'touch', pointerId: 11, clientX: 10, clientY: 10 });
  t.advance(HOLD_MS);
  assert.equal(t.net.of('econ_unwear').length, 0);
  assert.equal(t.toasts.length, 2);

  t.stepClock(1000);
  fire(t.slot('hands'), 'pointerdown', { pointerType: 'mouse', button: 0, pointerId: 12, clientX: 10, clientY: 10 });
  t.win.dispatch('pointermove', { pointerId: 12, clientX: 40, clientY: 40 });
  t.doc.pointAt = bagSlot;
  t.win.dispatch('pointerup', { pointerId: 12, clientX: 40, clientY: 40 });
  assert.equal(t.net.of('econ_unwear').length, 0);
  assert.equal(t.toasts.length, 3);
  assert.ok(t.toasts.every((m) => m === 'Not connected to the campus server right now.'));
  t.panel.dispose();
});

test('select and clear update is-sel, selected getter, and call onSelect', () => {
  const t = makePanel(WORN_THREE);

  // Plain click on filled slot selects it
  fire(t.slot('hat'), 'click');
  assert.equal(t.panel.selected, 'hat');
  assert.ok(t.slot('hat').classList.contains('is-sel'));
  assert.deepEqual(t.selectedLog, ['hat']);

  // Touch tap on another filled slot moves selection (follow-up click is swallowed)
  fire(t.slot('top'), 'pointerdown', { pointerType: 'touch', pointerId: 2, clientX: 15, clientY: 15 });
  t.advance(100);
  fire(t.slot('top'), 'pointerup', { pointerType: 'touch', pointerId: 2 });
  fire(t.slot('top'), 'click');
  assert.equal(t.panel.selected, 'top');
  assert.ok(!t.slot('hat').classList.contains('is-sel'));
  assert.ok(t.slot('top').classList.contains('is-sel'));
  assert.deepEqual(t.selectedLog, ['hat', 'top']);

  // Click on empty slot clears selection
  t.stepClock(1000);
  fire(t.slot('bottom'), 'click');
  assert.equal(t.panel.selected, null);
  assert.ok(!t.slot('top').classList.contains('is-sel'));
  assert.deepEqual(t.selectedLog, ['hat', 'top', null]);

  // Programmatic select and select(null); redundant select(null) does not fire again
  t.panel.select('hands');
  assert.equal(t.panel.selected, 'hands');
  assert.ok(t.slot('hands').classList.contains('is-sel'));
  t.panel.select(null);
  t.panel.select(null);
  assert.equal(t.panel.selected, null);
  assert.ok(!t.slot('hands').classList.contains('is-sel'));
  assert.deepEqual(t.selectedLog, ['hat', 'top', null, 'hands', null]);
  t.panel.dispose();
});

test('onHolder clears selection, active drag (ghost + win listeners), and active press timer; client holder event triggers it', () => {
  const t = makePanel(WORN_THREE);
  const before = t.winListenerCounts();

  t.panel.select('hat');
  assert.equal(t.panel.selected, 'hat');

  // Start a mouse drag past 4 px
  fire(t.slot('top'), 'pointerdown', { pointerType: 'mouse', button: 0, pointerId: 20, clientX: 10, clientY: 10 });
  t.win.dispatch('pointermove', { pointerId: 20, clientX: 50, clientY: 50 });
  assert.ok(t.doc.body.querySelector('.econ-ghost'));
  assert.ok(t.doc.body.classList.contains('econ-dragging'));

  // Start a touch long-press
  fire(t.slot('hands'), 'pointerdown', { pointerType: 'touch', pointerId: 21, clientX: 30, clientY: 30 });
  assert.equal(t.rings.at(-1)[0], 'show');

  // Another holder is coming
  t.panel.onHolder();
  assert.equal(t.panel.selected, null);
  assert.ok(!t.slot('hat').classList.contains('is-sel'));
  assert.equal(t.selectedLog.at(-1), null);
  assert.equal(t.doc.body.querySelector('.econ-ghost'), null);
  assert.ok(!t.doc.body.classList.contains('econ-dragging'));
  assert.deepEqual(t.winListenerCounts(), before, 'drag listeners removed');
  assert.equal(t.rings.at(-1)[0], 'hide');

  // Advancing timers must not trigger the cancelled long-press
  t.advance(1000);
  assert.equal(t.net.of('econ_unwear').length, 0);

  // Client 'holder' event (e.g. sign-out) automatically clears selection and repaints empty
  t.panel.select('hat');
  assert.equal(t.panel.selected, 'hat');
  t.year.set({ holderKind: 'guest' }, 'signed_out');
  assert.equal(t.panel.selected, null);
  assert.ok(t.slot('hat').classList.contains('is-empty'));
  t.panel.dispose();
});

test('Christmas stall button uses econ-btn wd-stall-btn, keeps accessible name, has long/short labels, follows showShop(), and calls openShop()', () => {
  const t = makePanel(WORN_THREE, { shopVisible: false });
  const btn = t.panel.el.querySelector('.wd-stall-btn');
  assert.ok(btn);
  assert.ok(btn.classList.contains('econ-btn'));
  assert.equal(t.panel.el.querySelector('.wd-shop'), null, 'no clash with stall window .wd-shop');
  assert.equal(btn.getAttribute('aria-label'), 'Christmas stall');
  assert.equal(btn.querySelector('.wd-stall-long')?.textContent, 'Christmas stall');
  assert.equal(btn.querySelector('.wd-stall-short')?.textContent, 'Stall');
  assert.equal(btn.hidden, true);

  t.setShopVisible(true);
  t.panel.render();
  assert.equal(btn.hidden, false);
  btn.click();
  assert.equal(t.shopOpens.length, 1);

  t.setShopVisible(false);
  t.panel.render();
  assert.equal(btn.hidden, true);
  t.panel.dispose();
});

test('picture is asked for once per worn-set change, hidden on false/reject, and ignores late older results', async () => {
  const calls = [];
  const renderPicture = (canvas) => new Promise((resolve, reject) => {
    calls.push({ canvas, resolve, reject });
  });
  const t = makePanel(WORN_THREE, { renderPicture });
  const canvas = t.panel.el.querySelector('canvas');

  // First render with state starts call 0; hidden until it resolves true
  assert.equal(calls.length, 1);
  assert.equal(calls[0].canvas, canvas);
  assert.equal(canvas.hidden, true);
  assert.ok(t.panel.el.classList.contains('is-no-pic'));

  // Re-rendering with same worn pieces (e.g. Wolf Bucks changed) does NOT call renderPicture again
  t.net.recv(econState({ rev: 2, silver: 5000, items: WORN_THREE.items }));
  t.panel.render();
  assert.equal(calls.length, 1);

  // Explicit { picture: true } forces a new call (call 1)
  t.panel.render({ picture: true });
  assert.equal(calls.length, 2);

  // Call 1 resolves true -> shown; then stale call 0 resolves false -> IGNORED
  calls[1].resolve(true);
  await flush();
  assert.equal(canvas.hidden, false);
  assert.ok(t.panel.el.classList.contains('has-pic'));

  calls[0].resolve(false);
  await flush();
  assert.equal(canvas.hidden, false, 'late false from older call must not hide current picture');

  // Change worn set twice in rapid succession -> call 2, then call 3
  t.net.recv(econState({ rev: 3, items: [WORN_THREE.items[0]] }));
  t.panel.render();
  assert.equal(calls.length, 3);

  t.net.recv(econState({ rev: 4, items: [] }));
  t.panel.render();
  assert.equal(calls.length, 4);

  // Latest call (3) resolves false -> canvas hidden; then stale call 2 resolves true -> IGNORED
  calls[3].resolve(false);
  await flush();
  assert.equal(canvas.hidden, true);
  assert.ok(t.panel.el.classList.contains('is-no-pic'));

  calls[2].resolve(true);
  await flush();
  assert.equal(canvas.hidden, true, 'late true from older call must be ignored');

  // Rejection hides canvas cleanly without throwing
  t.panel.render({ picture: true });
  assert.equal(calls.length, 5);
  calls[4].reject(new Error('gpu error'));
  await flush();
  assert.equal(canvas.hidden, true);
  assert.ok(t.panel.el.classList.contains('is-no-pic'));
  t.panel.dispose();
});

test('piece name containing HTML is rendered strictly as text (title/aria-label, never HTML)', () => {
  const xss = '<img src=x onerror="alert(1)"><b>Hat</b>';
  const fakeInfo = (kind) => ({
    ...itemInfo(kind),
    name: kind === 'wear.hat.santa-hat' ? xss : itemInfo(kind).name,
  });
  const t = makePanel(WORN_THREE, { itemInfo: fakeInfo });
  const hat = t.slot('hat');
  const lblEl = hat.querySelector('.wd-lbl');
  assert.equal(lblEl.textContent, 'Hat');
  assert.equal(lblEl.innerHTML, '', 'label never written through innerHTML');
  assert.equal(hat.querySelector('img'), null);
  assert.equal(hat.querySelector('b'), null);
  assert.equal(hat.title, `Hat: ${xss}`);
  assert.equal(hat.getAttribute('aria-label'), `Hat: ${xss}. Take off`);
  t.panel.dispose();
});

test('wardrobe.css: landscape hides picture, desktop raises Bag max-height only outside .compact, icon outline and ink rules hold', () => {
  const readCss = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const uiCss = readCss('../ui/ui.css');
  const econCss = readCss('../econ/econ.css');
  const wdCss = readCss('./wardrobe.css');
  const wdRules = cssRules(wdCss);
  const ALL = [...cssRules(uiCss), ...cssRules(readCss('../mmo/mmo.css')), ...cssRules(econCss), ...wdRules];
  const LANDSCAPE = (m) => m.includes('orientation: landscape') && m.includes('max-height: 520px');
  const SHORT_PORTRAIT = (m) => m.includes('orientation: portrait') && m.includes('max-height: 780px');

  const dom = setupDom();
  function buildBag({ compact, wdOn }) {
    const root = dom.el('div'); root.className = 'unr-ui' + (compact ? ' compact' : '');
    const hud = dom.el('div'); hud.className = 'ui-hud mmo-on';
    const inv = dom.el('section'); inv.className = 'mmo-win econ-inv' + (wdOn ? ' wd-on' : '');
    const body = dom.el('div'); body.className = 'mmo-win-body econ-inv-body';
    const host = dom.el('div'); host.className = 'wd-host';
    const panel = dom.el('section'); panel.className = 'wd-panel has-pic';
    const pic = dom.el('canvas'); pic.className = 'wd-pic';
    const side = dom.el('div'); side.className = 'wd-side';
    const slots = dom.el('div'); slots.className = 'wd-slots';
    const wornSlot = dom.el('button'); wornSlot.className = 'wd-slot is-worn';
    const wornIco = dom.el('span'); wornIco.className = 'econ-ico wd-ico';
    const wornBody = dom.el('path'); wornBody.className = 'ei-body';
    wornIco.append(wornBody);
    const wornLbl = dom.el('span'); wornLbl.className = 'wd-lbl';
    wornSlot.append(wornIco, wornLbl);
    const emptySlot = dom.el('button'); emptySlot.className = 'wd-slot is-empty';
    const emptyLbl = dom.el('span'); emptyLbl.className = 'wd-lbl';
    emptySlot.append(emptyLbl);
    const stallBtn = dom.el('button'); stallBtn.className = 'econ-btn wd-stall-btn';
    const stallLong = dom.el('span'); stallLong.className = 'wd-stall-long';
    const stallShort = dom.el('span'); stallShort.className = 'wd-stall-short';
    stallBtn.append(stallLong, stallShort);
    slots.append(wornSlot, emptySlot); side.append(slots, stallBtn); panel.append(pic, side);
    host.append(panel); body.append(host); inv.append(body); hud.append(inv); root.append(hud); dom.doc.body.append(root);
    return { root, inv, host, panel, pic, side, slots, wornSlot, wornIco, wornBody, wornLbl, emptySlot, emptyLbl, stallBtn, stallLong, stallShort };
  }

  // Desktop with wd-on: Bag max-height raised to min(88vh, 880px), picture shown
  const deskOn = buildBag({ compact: false, wdOn: true });
  assert.equal(cascade(deskOn.inv, ALL, 'max-height'), 'min(88vh, 880px)');
  assert.equal(cascade(deskOn.pic, ALL, 'display'), 'block');
  assert.equal(cascade(deskOn.pic, ALL, 'width'), '96px');
  assert.equal(cascade(deskOn.host, ALL, 'min-width'), '0');
  assert.equal(cascade(deskOn.panel, ALL, 'min-width'), '0');
  assert.equal(cascade(deskOn.side, ALL, 'min-width'), '0');
  assert.equal(cascade(deskOn.slots, ALL, 'min-width'), '0');
  assert.equal(cascade(deskOn.wornSlot, ALL, 'min-width'), '0');
  assert.equal(cascade(deskOn.wornLbl, ALL, 'min-width'), '0');
  assert.equal(cascade(deskOn.wornLbl, ALL, 'text-overflow'), 'ellipsis');
  assert.equal(cascade(deskOn.stallBtn, ALL, 'min-width'), '0');
  assert.equal(cascade(deskOn.side, ALL, 'gap'), '6px', 'explicit vertical gap between wear slots and stall button');

  // Phone toast suppression and opaque backing so wear toasts ("Wearing Elf Shoes.") and 3D labels never bleed through
  assert.match(wdCss, /\.unr-ui\.compact\s+\.ui-hud:has\(\.econ-inv\.mmo-win\.wd-on:not\(\[hidden\]\)\)\s+\.toast\s*\{\s*visibility:\s*hidden;/, 'compact phone hides HUD toast behind open Bag with wear panel');
  assert.match(wdCss, /@supports\s*\(color:\s*rgb\(from red r g b \/ 1\)\)[\s\S]*?\.compact\s+\.econ-inv\.mmo-win\.wd-on[\s\S]*?background:\s*rgb\(from var\(--e-bg-hi\) r g b \/ 1\)/, 'Bag window closes alpha to 1 on desktop and phone');
  assert.match(wdCss, /@supports\s*\(color:\s*rgb\(from red r g b \/ 1\)\)[\s\S]*?\.wd-panel\s+\.wd-stall-btn\s*\{\s*background:\s*rgb\(from color-mix\(in srgb, var\(--e-bg-hi\) 92%, #fff\) r g b \/ 1\)/, 'stall button closes alpha to 1');

  // Explicit text colours: worn label uses panel ink, empty label uses dim ink, neither slot inherits --econ-c
  assert.equal(cascade(deskOn.wornLbl, ALL, 'color'), 'var(--e-ink)');
  assert.equal(cascade(deskOn.emptyLbl, ALL, 'color'), 'var(--e-dim)');
  assert.equal(cascade(deskOn.wornSlot, ALL, 'color'), 'var(--e-ink)');
  assert.equal(cascade(deskOn.emptySlot, ALL, 'color'), 'var(--e-dim)');
  assert.equal(cascade(deskOn.stallBtn, ALL, 'color'), 'var(--e-gold)');

  // Wear icon light outline on dark slots (both wear panel and Bag grid wear tiles)
  assert.equal(cascade(deskOn.wornBody, ALL, 'fill'), 'var(--econ-c, currentColor)');
  assert.equal(cascade(deskOn.wornBody, ALL, 'stroke'), 'rgba(244, 247, 251, .5)');
  assert.equal(cascade(deskOn.wornBody, ALL, 'stroke-width'), '1.25');
  assert.equal(cascade(deskOn.wornBody, ALL, 'stroke-linejoin'), 'round');
  assert.equal(cascade(deskOn.wornBody, ALL, 'paint-order'), 'stroke');
  const bagWearRule = wdRules.find((r) => r.sel.includes('.econ-inv.wd-on .econ-slot[data-kind^="wear."] .ei-body'));
  assert.ok(bagWearRule, 'Bag wear icon outline rule present in wardrobe.css');
  assert.doesNotMatch(wdCss, /\.wd-name\b/, 'unused wd-name class removed');

  // Desktop without wd-on: keeps original 740px limit
  const deskOff = buildBag({ compact: false, wdOn: false });
  assert.equal(cascade(deskOff.inv, ALL, 'max-height'), 'min(88vh, 740px)');

  // Tall phone portrait (.compact, > 780 px) with wd-on: keeps phone sheet height limit (NOT 880px), picture visible, short label hidden
  const port = buildBag({ compact: true, wdOn: true });
  assert.equal(cascade(port.inv, ALL, 'max-height'), 'min(74vh, calc(100vh - var(--econ-ctl-bottom) - var(--sat, 0px) - 56px))');
  assert.equal(cascade(port.pic, ALL, 'display'), 'block');
  assert.equal(cascade(deskOn.stallShort, ALL, 'display'), 'none');
  assert.equal(cascade(port.stallShort, ALL, 'display'), 'none');

  // Short phone portrait (.compact + <= 780 px portrait): one-row layout hides picture and swaps stall label, while keeping Bag height cap
  assert.equal(cascade(port.pic, ALL, 'display', { media: SHORT_PORTRAIT }), 'none');
  assert.equal(cascade(port.inv, ALL, 'max-height', { media: SHORT_PORTRAIT }), 'min(74vh, calc(100vh - var(--econ-ctl-bottom) - var(--sat, 0px) - 56px))');
  assert.equal(cascade(port.stallLong, ALL, 'display', { media: SHORT_PORTRAIT }), 'none');
  assert.equal(cascade(port.stallShort, ALL, 'display', { media: SHORT_PORTRAIT }), 'inline');
  assert.equal(cascade(port.stallBtn, ALL, 'flex', { media: SHORT_PORTRAIT }), '1 1 auto');
  assert.equal(cascade(port.stallBtn, ALL, 'min-height', { media: SHORT_PORTRAIT }), 'min(44px, var(--e-slot, 44px))');

  // Phone landscape (.compact + <= 520 px landscape): picture hidden, short label shown, and Bag max-height is none
  assert.equal(cascade(port.pic, ALL, 'display', { media: LANDSCAPE }), 'none');
  assert.equal(cascade(port.inv, ALL, 'max-height', { media: LANDSCAPE }), 'none');
  assert.equal(cascade(port.stallLong, ALL, 'display', { media: LANDSCAPE }), 'none');
  assert.equal(cascade(port.stallShort, ALL, 'display', { media: LANDSCAPE }), 'inline');
  assert.equal(cascade(port.stallBtn, ALL, 'flex', { media: LANDSCAPE }), '1 1 auto');
  assert.equal(cascade(port.stallBtn, ALL, 'min-height', { media: LANDSCAPE }), 'min(44px, var(--e-slot, 44px))');

  // Direct stylesheet assertions: one-row block media list has both queries; max-height: none is landscape-only
  const oneRowPicRule = wdRules.find((r) => r.sel.trim() === '.compact .wd-pic' && r.media);
  assert.ok(oneRowPicRule, 'one-row .compact .wd-pic rule exists inside @media');
  assert.ok(LANDSCAPE(oneRowPicRule.media), 'one-row block includes landscape query');
  assert.ok(SHORT_PORTRAIT(oneRowPicRule.media), 'one-row block includes short portrait query');
  const maxHeightNoneRules = wdRules.filter((r) => /max-height\s*:\s*none/.test(r.body));
  assert.ok(maxHeightNoneRules.length > 0, 'landscape max-height: none rule exists');
  for (const r of maxHeightNoneRules) {
    assert.ok(r.media && LANDSCAPE(r.media) && !SHORT_PORTRAIT(r.media) && !r.media.includes('portrait'),
      `Bag max-height: none must be landscape-only (got ${r.media})`);
  }

  // Flat-panel hygiene: no forbidden words in wardrobe CSS/JS, shared panel tokens read with fallbacks and never defined
  const FORBIDDEN = /mmo-theme-a|ornate|carved|parchment|backdrop-filter|blur\(/;
  for (const f of ['./wardrobe.css', './panel.js', './preview.js']) {
    assert.doesNotMatch(readCss(f), FORBIDDEN, `${f} has no forbidden panel rules`);
  }
  const SHARED = ['--panel-bg', '--panel-bg-hi', '--panel-border', '--panel-radius', '--panel-radius-sm', '--panel-shadow'];
  for (const n of SHARED) {
    assert.doesNotMatch(wdCss, new RegExp(`(^|[;{\\s])${n}\\s*:`), `wardrobe.css must not define ${n}`);
    const val = new RegExp(`${n}:\\s*([^;]+);`).exec(uiCss)?.[1].trim();
    assert.ok(wdCss.includes(`var(${n}, ${val})`), `wardrobe.css reads ${n} with fallback ${val}`);
  }
});

test('renderAvatarStill returns false safely when avatar/body is missing and restores all state in finally', async () => {
  assert.equal(await renderAvatarStill(null, null), false);

  const mkCanvas = (w = 240, h = 400) => {
    let lastImg = null;
    return {
      width: w,
      height: h,
      getContext: (kind) => (kind === '2d' ? {
        createImageData: (iw, ih) => ({ width: iw, height: ih, data: new Uint8ClampedArray(iw * ih * 4) }),
        putImageData: (img) => { lastImg = img; },
      } : null),
      get lastImg() { return lastImg; },
    };
  };

  function mkMockRenderer({ throwOnRender = false } = {}) {
    let rt = { tag: 'mainRT' };
    let cubeFace = 0;
    let mipLevel = 0;
    const viewport = new THREE.Vector4(10, 20, 800, 600);
    const scissor = new THREE.Vector4(1, 2, 300, 400);
    let scissorTest = true;
    const clearColor = new THREE.Color(0x123456);
    let clearAlpha = 0.75;
    let renderCalls = 0;
    const gl = {
      PIXEL_PACK_BUFFER: 0x88eb,
      isContextLost: () => false,
      getExtension: () => ({}),
      bindBuffer: () => {},
    };
    const r = {
      domElement: { addEventListener: () => {} },
      capabilities: { isWebGL2: true, maxTextureSize: 4096 },
      autoClear: false,
      toneMapping: THREE.NeutralToneMapping,
      toneMappingExposure: 1.25,
      shadowMap: { enabled: true, autoUpdate: true },
      getContext: () => gl,
      getRenderTarget: () => rt,
      getActiveCubeFace: () => cubeFace,
      getActiveMipmapLevel: () => mipLevel,
      setRenderTarget: (t, cf = 0, ml = 0) => { rt = t; cubeFace = cf; mipLevel = ml; },
      getViewport: (out) => out.copy(viewport),
      setViewport: (a, b, c, d) => { if (a?.isVector4) viewport.copy(a); else viewport.set(a, b, c, d); },
      getScissor: (out) => out.copy(scissor),
      setScissor: (a, b, c, d) => { if (a?.isVector4) scissor.copy(a); else scissor.set(a, b, c, d); },
      getScissorTest: () => scissorTest,
      setScissorTest: (v) => { scissorTest = !!v; },
      getClearColor: (out) => out.copy(clearColor),
      getClearAlpha: () => clearAlpha,
      setClearColor: (c, a = 1) => { clearColor.set(c); clearAlpha = a; },
      clear: () => {},
      render: () => {
        renderCalls++;
        if (throwOnRender) throw new Error('render boom');
      },
      readRenderTargetPixelsAsync: async (_rt, _x, _y, w, h, buf) => {
        for (let i = 0; i < w * h * 4; i += 4) { buf[i] = 200; buf[i + 1] = 100; buf[i + 2] = 50; buf[i + 3] = 255; }
        return buf;
      },
      get _renderCalls() { return renderCalls; },
    };
    return r;
  }

  // Unloaded realPeople body resolves false
  const unloadedRoot = new THREE.Group();
  unloadedRoot.userData.realPeople = { person: () => null };
  assert.equal(await renderAvatarStill({ renderer: mkMockRenderer(), avatar: { object: unloadedRoot } }, mkCanvas()), false);

  // Loaded realPeople body: renders, writes pixels, and restores every piece of state
  const mainScene = new THREE.Scene();
  const avRoot = new THREE.Group();
  const personObj = new THREE.Group();
  personObj.position.set(12, 3, -4);
  personObj.rotation.set(0, 0.7, 0);
  const shadow = new THREE.Mesh();
  shadow.visible = true;
  personObj.add(shadow);
  avRoot.add(personObj);
  mainScene.add(avRoot);
  let lod = 1;
  const person = {
    object: personObj,
    shadow,
    lod0: {},
    lod1: {},
    asset: { meta: { height: 1.72 } },
    get lod() { return lod; },
    setLOD(v) { lod = v; },
  };
  avRoot.userData.realPeople = { person: () => person };

  const renderer = mkMockRenderer();
  const canvas = mkCanvas(4, 6);
  const ok = await renderAvatarStill({ renderer, avatar: { object: avRoot, height: 1.72 } }, canvas);
  assert.equal(ok, true);
  assert.equal(renderer._renderCalls, 2, 'scene pass + resolve pass');
  assert.equal(canvas.lastImg.width, 4);
  assert.equal(canvas.lastImg.height, 6);
  assert.equal(canvas.lastImg.data[0], 200);
  assert.equal(canvas.lastImg.data[3], 255);

  // Verify every single piece of state was restored
  assert.equal(personObj.parent, avRoot);
  assert.deepEqual(personObj.position.toArray(), [12, 3, -4]);
  assert.equal(personObj.rotation.y, 0.7);
  assert.equal(shadow.visible, true);
  assert.equal(lod, 1);
  assert.deepEqual(renderer.getRenderTarget(), { tag: 'mainRT' });
  assert.deepEqual(renderer.getViewport(new THREE.Vector4()).toArray(), [10, 20, 800, 600]);
  assert.deepEqual(renderer.getScissor(new THREE.Vector4()).toArray(), [1, 2, 300, 400]);
  assert.equal(renderer.getScissorTest(), true);
  assert.equal(renderer.getClearColor(new THREE.Color()).getHex(), 0x123456);
  assert.equal(renderer.getClearAlpha(), 0.75);
  assert.equal(renderer.autoClear, false);
  assert.equal(renderer.toneMapping, THREE.NeutralToneMapping);
  assert.equal(renderer.toneMappingExposure, 1.25);
  assert.equal(renderer.shadowMap.enabled, true);
  assert.equal(renderer.shadowMap.autoUpdate, true);

  // Even when render throws, resolves false and restores every piece of state
  const badRenderer = mkMockRenderer({ throwOnRender: true });
  const okFail = await renderAvatarStill({ renderer: badRenderer, avatar: { object: avRoot, height: 1.72 } }, mkCanvas(4, 6));
  assert.equal(okFail, false);
  assert.equal(personObj.parent, avRoot);
  assert.deepEqual(personObj.position.toArray(), [12, 3, -4]);
  assert.equal(personObj.rotation.y, 0.7);
  assert.equal(shadow.visible, true);
  assert.equal(lod, 1);
  assert.equal(badRenderer.shadowMap.enabled, true);
  assert.equal(badRenderer.shadowMap.autoUpdate, true);
  assert.equal(badRenderer.autoClear, false);
  assert.equal(badRenderer.toneMapping, THREE.NeutralToneMapping);

  // Skeleton update discipline: each distinct SkinnedMesh skeleton updates once in studio space before render and once
  // after world restore (even if render throws), while skeletons without update() are skipped safely.
  const trace = [];
  const skA = {
    update() {
      trace.push({ who: 'skA', parent: personObj.parent === avRoot ? 'world' : 'studio', pos: personObj.position.toArray() });
    },
  };
  const skB = {
    update() {
      trace.push({ who: 'skB', parent: personObj.parent === avRoot ? 'world' : 'studio', pos: personObj.position.toArray() });
    },
  };
  const mkSkinned = (sk) => {
    const m = new THREE.Object3D();
    m.isSkinnedMesh = true;
    m.skeleton = sk;
    return m;
  };
  // Two meshes share skA (must update once, not twice), one uses skB, one has no update method
  personObj.add(mkSkinned(skA), mkSkinned(skA), mkSkinned(skB), mkSkinned({}));

  const tracedRenderer = mkMockRenderer();
  const baseRender = tracedRenderer.render;
  tracedRenderer.render = (scene, cam) => {
    const hasTarget = scene?.children?.some((c) => c.children?.includes(personObj));
    trace.push({ who: hasTarget ? 'render-studio' : 'render-resolve', parent: personObj.parent === avRoot ? 'world' : 'studio', pos: personObj.position.toArray() });
    return baseRender(scene, cam);
  };
  assert.equal(await renderAvatarStill({ renderer: tracedRenderer, avatar: { object: avRoot, height: 1.72 } }, mkCanvas(4, 6)), true);
  assert.deepEqual(trace, [
    { who: 'skA', parent: 'studio', pos: [0, 0, 0] },
    { who: 'skB', parent: 'studio', pos: [0, 0, 0] },
    { who: 'render-studio', parent: 'studio', pos: [0, 0, 0] },
    { who: 'render-resolve', parent: 'studio', pos: [0, 0, 0] },
    { who: 'skA', parent: 'world', pos: [12, 3, -4] },
    { who: 'skB', parent: 'world', pos: [12, 3, -4] },
  ]);

  // Also restores skeletons in finally when render throws
  trace.length = 0;
  const throwTraced = mkMockRenderer({ throwOnRender: true });
  const baseThrowRender = throwTraced.render;
  throwTraced.render = (scene, cam) => {
    trace.push({ who: 'render-throw', parent: personObj.parent === avRoot ? 'world' : 'studio', pos: personObj.position.toArray() });
    return baseThrowRender(scene, cam);
  };
  assert.equal(await renderAvatarStill({ renderer: throwTraced, avatar: { object: avRoot, height: 1.72 } }, mkCanvas(4, 6)), false);
  assert.deepEqual(trace, [
    { who: 'skA', parent: 'studio', pos: [0, 0, 0] },
    { who: 'skB', parent: 'studio', pos: [0, 0, 0] },
    { who: 'render-throw', parent: 'studio', pos: [0, 0, 0] },
    { who: 'skA', parent: 'world', pos: [12, 3, -4] },
    { who: 'skB', parent: 'world', pos: [12, 3, -4] },
  ]);
});

test('renderAvatarStill keeps exact render-target viewports when pixelRatio > 1 and restores renderer even if setLOD throws', async () => {
  function mkDprRenderer(pixelRatio, initialTarget) {
    let rt = initialTarget;
    let cubeFace = 0;
    let mipLevel = 0;
    const viewport = new THREE.Vector4(0, 0, 390, 844);
    const scissor = new THREE.Vector4(0, 0, 390, 844);
    let scissorTest = false;
    const clearColor = new THREE.Color(0x223344);
    let clearAlpha = 1;
    // Track effective GL viewport exactly as Three.js r170 WebGLRenderer does:
    // setRenderTarget(rt) applies rt.viewport unscaled; setRenderTarget(null) applies viewport * pixelRatio;
    // setViewport() ALWAYS multiplies by pixelRatio even while an RT is bound.
    const glViewport = new THREE.Vector4();
    const applyTarget = () => {
      if (rt && rt.viewport) glViewport.copy(rt.viewport);
      else glViewport.copy(viewport).multiplyScalar(pixelRatio).floor();
    };
    applyTarget();
    const passViewports = [];
    const gl = { PIXEL_PACK_BUFFER: 0x88eb, isContextLost: () => false, getExtension: () => ({}), bindBuffer: () => {} };
    return {
      domElement: { addEventListener: () => {} },
      capabilities: { isWebGL2: true, maxTextureSize: 4096 },
      autoClear: false,
      toneMapping: THREE.NeutralToneMapping,
      toneMappingExposure: 1.1,
      shadowMap: { enabled: true, autoUpdate: true },
      getContext: () => gl,
      getPixelRatio: () => pixelRatio,
      getRenderTarget: () => rt,
      getActiveCubeFace: () => cubeFace,
      getActiveMipmapLevel: () => mipLevel,
      setRenderTarget: (t, cf = 0, ml = 0) => { rt = t; cubeFace = cf; mipLevel = ml; applyTarget(); },
      getViewport: (out) => out.copy(viewport),
      setViewport: (a, b, c, d) => {
        if (a?.isVector4) viewport.copy(a);
        else viewport.set(a, b, c, d);
        glViewport.copy(viewport).multiplyScalar(pixelRatio).round();
      },
      getScissor: (out) => out.copy(scissor),
      setScissor: (a, b, c, d) => { if (a?.isVector4) scissor.copy(a); else scissor.set(a, b, c, d); },
      getScissorTest: () => scissorTest,
      setScissorTest: (v) => { scissorTest = !!v; },
      getClearColor: (out) => out.copy(clearColor),
      getClearAlpha: () => clearAlpha,
      setClearColor: (c, a = 1) => { clearColor.set(c); clearAlpha = a; },
      clear: () => {},
      render: () => { passViewports.push(glViewport.toArray()); },
      readRenderTargetPixelsAsync: async (_rt, _x, _y, w, h, buf) => { buf.fill(255); return buf; },
      _passViewports: passViewports,
      _glViewport: () => glViewport.toArray(),
    };
  }

  const mkCanvas = (w = 240, h = 400) => ({
    width: w,
    height: h,
    getContext: () => ({ createImageData: (cw, ch) => ({ width: cw, height: ch, data: new Uint8ClampedArray(cw * ch * 4) }), putImageData: () => {} }),
  });

  const makeAvatar = (throwOnLodRestore = false) => {
    const mainScene = new THREE.Scene();
    const avRoot = new THREE.Group();
    const personObj = new THREE.Group();
    avRoot.add(personObj);
    mainScene.add(avRoot);
    let lod = 1;
    const person = {
      object: personObj,
      lod0: {},
      lod1: {},
      asset: { meta: { height: 1.75 } },
      get lod() { return lod; },
      setLOD(v) {
        if (throwOnLodRestore && v === 1) throw new Error('lod restore boom');
        lod = v;
      },
    };
    avRoot.userData.realPeople = { person: () => person };
    return { object: avRoot, height: 1.75 };
  };

  // Both phone starting ratio (1.5) and Retina desktop high quality (2.0) with default framebuffer (null)
  for (const pr of [1.5, 2]) {
    const r = mkDprRenderer(pr, null);
    const ok = await renderAvatarStill({ renderer: r, avatar: makeAvatar() }, mkCanvas(240, 400));
    assert.equal(ok, true);
    assert.deepEqual(r._passViewports, [[0, 0, 480, 800], [0, 0, 240, 400]], `pixelRatio=${pr} must use exact RT pixels`);
    assert.equal(r.getRenderTarget(), null);
    assert.deepEqual(r._glViewport(), [0, 0, Math.floor(390 * pr), Math.floor(844 * pr)]);
  }

  // Non-null previous render target keeps its own unscaled target viewport after restore
  const prevRT = new THREE.WebGLRenderTarget(100, 200);
  const r2 = mkDprRenderer(2, prevRT);
  assert.equal(await renderAvatarStill({ renderer: r2, avatar: makeAvatar() }, mkCanvas(240, 400)), true);
  assert.deepEqual(r2._passViewports, [[0, 0, 480, 800], [0, 0, 240, 400]]);
  assert.equal(r2.getRenderTarget(), prevRT);
  assert.deepEqual(r2._glViewport(), [0, 0, 100, 200]);

  // Even when person.setLOD throws during finally restore, renderer state is still restored
  const r3 = mkDprRenderer(2, null);
  assert.equal(await renderAvatarStill({ renderer: r3, avatar: makeAvatar(true) }, mkCanvas(240, 400)), false);
  assert.equal(r3.getRenderTarget(), null);
  assert.equal(r3.shadowMap.enabled, true);
  assert.equal(r3.toneMapping, THREE.NeutralToneMapping);
  assert.equal(r3.autoClear, false);
  assert.deepEqual(r3._glViewport(), [0, 0, 780, 1688]);
});
