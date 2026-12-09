// installBroom (src/broom/install.js): api.broom, the panel's opening rules, the flight looks, the fallback Master,
// the Bag slot, and what an identity change takes off the screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, fire, El } from '../econ/testdom.mjs';
import { installBroom, MASTER_PLACE_NAME } from './install.js';
import { createInventory } from '../econ/inventory.js';

// The test DOM has no dispatchEvent. A browser's, for a bubbling event: the element's own listeners, its ancestors',
// then the document's. Only for this file (the real path is checked in a browser).
El.prototype.dispatchEvent = function dispatchEvent(ev) {
  let n = this;
  while (n) {
    for (const f of [...(n.listeners?.[ev.type] || [])]) (typeof f === 'function' ? f : f.f)(ev);
    if (!ev.bubbles) return true;
    n = n.parentNode;
  }
  for (const l of [...(this.ownerDocument?.listeners?.[ev.type] || [])]) (typeof l === 'function' ? l : l.f)(ev);
  return true;
};

function fakeNet({ account = { pid: 'p1' } } = {}) {
  const ls = { message: new Set(), state: new Set(), socket: new Set(), auth: new Set() };
  const net = {
    state: 'online', sent: [], auth: { account },
    sendExt(obj) { if (net.state !== 'online') return false; net.sent.push(JSON.parse(JSON.stringify(obj))); return true; },
    on(ev, fn) { ls[ev].add(fn); return () => ls[ev].delete(fn); },
    emit(ev, v) { for (const fn of [...ls[ev]]) fn(v); },
    deliver(m) { net.emit('message', m); },
    listeners: () => Object.values(ls).reduce((n, s) => n + s.size, 0),
  };
  return net;
}
const CFG_ON = { t: 'broom_cfg', on: true, v: 1 };
const OK = { t: 'broom_state', ok: true, eq: 'aspen', owned: { aspen: { lv: 7, f: 1 }, pine: { lv: 2, f: 0 } }, wb: 640, finds: { leaf: 14, lens: 4 } };

function world({ master = true, external = false, account = { pid: 'p1' } } = {}) {
  const dom = setupDom();
  const hud = dom.el('div');
  hud.className = 'ui-hud';
  dom.doc.body.append(hud);
  const net = fakeNet({ account });
  const steps = [];
  const engine = { net, events: new EventTarget(), step(dt) { steps.push(dt); } };
  const ownStep = engine.step;
  const fly = { flying: false, skins: null, skin: undefined, setSkins(on) { fly.skins = on; }, setSkin(s) { fly.skin = s; } };
  const api = { fly, places: [{ name: 'Argenta Hall', x: 1, z: 2 }, { name: 'The Quad', x: 139.88, z: 507.26 }] };
  if (external) api.broomMasterExternal = true;
  const toasts = [];
  const ui = { showToast: (t) => toasts.push(t), closeMap() { ui.mapClosed = (ui.mapClosed || 0) + 1; } };
  const made = [];
  const createMaster = master ? ({ onTalk }) => {
    const m = { visible: false, updates: 0, disposed: false, onTalk, pos: { x: 150, y: 1380, z: 500 }, setVisible(on) { m.visible = !!on; }, update() { m.updates++; }, dispose() { m.disposed = true; } };
    made.push(m);
    return m;
  } : null;
  const broom = installBroom(engine, api, ui, {
    doc: dom.doc, win: dom.win, createMaster,
    timers: { setTimer: dom.setTimer, clearTimer: dom.clearTimer, now: () => 0 },
  });
  return { dom, hud, net, engine, ownStep, steps, fly, api, ui, toasts, made, broom };
}

test('api.broom is there at once; before the server speaks nothing is on screen and every broom is plain', () => {
  const w = world();
  assert.equal(w.api.broom, w.broom);
  assert.equal(w.broom.active, false);
  assert.equal(w.broom.state, null);
  assert.equal(w.broom.skin(), null);
  assert.equal(w.fly.skins, true, 'looks are on in the fly system');
  assert.equal(w.fly.skin, null, 'and the local broom is the plain starter');
  assert.equal(w.made.length, 0, 'no Master is made while the server has not said it is open');
  assert.equal(w.hud.children.length, 0);
  assert.equal(w.api.places.length, 2);
  // asked to open while closed: a line, no panel
  assert.equal(w.broom.openBroomMaster(), false);
  assert.deepEqual(w.toasts, ['The Broom Master is away.']);
  assert.equal(w.broom.panelOpen, false);
});

test('open: the panel opens; flying says "Land first"; the local look follows every state', () => {
  const w = world();
  w.net.deliver(CFG_ON);
  w.net.deliver(OK);
  assert.equal(w.broom.active, true);
  assert.deepEqual(w.fly.skin, { wood: 'aspen', level: 7 });
  assert.deepEqual(w.broom.skin(), { wood: 'aspen', level: 7 });
  w.fly.flying = true;
  assert.equal(w.broom.openBroomMaster(), false);
  assert.deepEqual(w.toasts, ['Land first.']);
  w.fly.flying = false;
  assert.equal(w.broom.openBroomMaster(), true);
  assert.equal(w.broom.panelOpen, true);
  assert.equal(w.ui.mapClosed, 1);
  assert.ok(w.hud.querySelector('.broom-panel'), 'the panel is in the HUD');
  // a new state: the look changes with it
  w.net.deliver({ ...OK, eq: 'pine' });
  assert.deepEqual(w.fly.skin, { wood: 'pine', level: 2 });
  // taking off closes the panel
  w.engine.events.dispatchEvent(new CustomEvent('modechange', { detail: { mode: 'broom' } }));
  assert.equal(w.broom.panelOpen, false);
  assert.equal(w.hud.querySelector('.broom-panel'), null);
});

test('another identity at the link closes the panel and takes the look off; the Master closing does too', () => {
  for (const state of ['signed_in', 'signed_out']) {
    const w = world();
    w.net.deliver(CFG_ON); w.net.deliver(OK);
    assert.equal(w.broom.openBroomMaster(), true);
    if (state === 'signed_out') w.net.auth.account = null;
    w.net.emit('auth', { t: 'auth', state });
    assert.equal(w.broom.panelOpen, false, state);
    assert.equal(w.fly.skin, null, `${state}: the plain starter until the next state`);
    assert.equal(w.broom.state, null);
  }
  const w = world();
  w.net.deliver(CFG_ON); w.net.deliver(OK);
  w.net.deliver({ t: 'broom_cfg', on: false, v: 1 });
  assert.equal(w.fly.skin, null);
  assert.equal(w.broom.active, false);
  assert.equal(w.made[0].visible, false, 'the Master leaves with it');
  assert.equal(w.api.places.some((p) => p.name === MASTER_PLACE_NAME), false);
});

test('the fallback Master: made when the server opens, on the map, stepped once a frame, and talking to him opens the panel', () => {
  const w = world();
  w.net.deliver(CFG_ON);
  assert.equal(w.made.length, 1);
  const m = w.made[0];
  assert.equal(m.visible, true);
  assert.deepEqual(w.api.places.map((p) => p.name), ['Argenta Hall', MASTER_PLACE_NAME, 'The Quad'], 'in the places, in order');
  assert.deepEqual(w.api.places[1], { name: MASTER_PLACE_NAME, kind: 'poi', x: 150, z: 500, aka: ['Broom upgrades', 'Broom workbench', 'Brooms'] });
  w.engine.step(0.016); w.engine.step(0.016);
  assert.deepEqual(w.steps, [0.016, 0.016], 'the engine\'s own step still runs');
  assert.equal(m.updates, 2);
  w.net.deliver(OK);
  m.onTalk();
  assert.equal(w.broom.panelOpen, true);
  // another module places the Master: ours goes, and comes back when it lets go
  w.broom.setExternalMaster(true);
  assert.equal(m.visible, false);
  assert.equal(w.api.places.length, 2);
  w.broom.setExternalMaster(false);
  assert.equal(m.visible, true);
  assert.equal(w.api.places.length, 3);
  assert.equal(w.made.length, 1, 'the same Master, not a second one');
});

test('a module that placed the Master before this one loaded: no fallback is ever made', () => {
  const w = world({ external: true });
  w.net.deliver(CFG_ON);
  assert.equal(w.made.length, 0);
  assert.equal(w.api.places.length, 2);
  // the hook that module calls still works
  w.net.deliver(OK);
  assert.equal(w.broom.openBroomMaster(), true);
});

test('no Master module given: everything else still works', () => {
  const w = world({ master: false });
  w.net.deliver(CFG_ON); w.net.deliver(OK);
  w.engine.step(0.016);
  assert.equal(w.api.places.length, 2);
  assert.equal(w.broom.openBroomMaster(), true);
});

test('the Bag slot: shows the ridden broom, opens the list of owned brooms, equips, and hides for a guest', async () => {
  const w = world();
  const host = w.dom.el('div');
  host.hidden = true;
  w.dom.doc.body.append(host);
  const h = w.broom.mountBagSlot(host);
  assert.equal(host.hidden, true, 'nothing to show before a state');
  w.net.deliver(CFG_ON); w.net.deliver(OK);
  assert.equal(host.hidden, false);
  assert.equal(host.querySelector('.broom-bag-name').textContent, 'Quaking Aspen');
  assert.equal(host.querySelector('.broom-lv').textContent, '+7');
  const btn = host.querySelector('.broom-bag-btn');
  assert.equal(btn.getAttribute('aria-expanded'), 'false');
  assert.equal(host.querySelector('.broom-bag-drawer').hidden, true);
  fire(btn, 'click');
  assert.equal(btn.getAttribute('aria-expanded'), 'true');
  const picks = host.querySelectorAll('.broom-pick-btn');
  assert.deepEqual(picks.map((b) => b.dataset.wood).sort(), ['aspen', 'pine']);
  // choosing the other one sends an equip; the state that follows repaints the slot
  w.net.sent.length = 0;
  fire(picks.find((b) => b.dataset.wood === 'pine'), 'click');
  const sent = w.net.sent.find((m) => m.t === 'broom_equip');
  assert.equal(sent.wood, 'pine');
  w.net.deliver({ t: 'broom_result', req: sent.req, ok: true, act: 'equip', wood: 'pine' });
  w.net.deliver({ ...OK, eq: 'pine' });
  await null;
  assert.equal(host.querySelector('.broom-bag-name').textContent, 'Ponderosa Pine');
  assert.equal(host.querySelector('.broom-lv').textContent, '+2');
  // mounting the same element again makes no second slot
  w.broom.mountBagSlot(host);
  assert.equal(host.querySelectorAll('.broom-bag-slot').length, 1);
  // a guest has no brooms to choose from
  w.net.deliver({ t: 'broom_state', ok: false, why: 'guest' });
  assert.equal(host.hidden, true);
  w.net.deliver(OK);
  assert.equal(host.hidden, false);
  h.dispose();
  assert.equal(host.querySelectorAll('.broom-bag-slot').length, 0);
  assert.equal(host.hidden, true);
});

test('the Bag itself: its row for other features is hidden and empty until it opens with this module there', () => {
  const w = world();
  w.net.deliver(CFG_ON); w.net.deliver(OK);
  const opened = [];
  const layers = { blocked: false, open(el, id) { w.hud.append(el); opened.push(id); return true; }, close() {}, isOpen: () => false };
  const client = { state: null, active: true, on: () => () => {}, isBusy: () => false, canAct: true, waiting: false };
  const inv = createInventory({ client, layers, doc: w.dom.doc, win: w.dom.win, setTimer: w.dom.setTimer, clearTimer: w.dom.clearTimer, autoFocus: () => false });
  inv.open();
  assert.deepEqual(opened, ['econ-inventory']);
  const row = w.hud.querySelector('.econ-inv-extras');
  assert.ok(row, 'the Bag has the row');
  assert.equal(row.hidden, false, 'filled and shown by the broom slot');
  assert.equal(row.querySelector('.broom-bag-name').textContent, 'Quaking Aspen');
  // opened again: still one slot
  inv.close?.();
  inv.open();
  assert.equal(row.querySelectorAll('.broom-bag-slot').length, 1);
});

test('the Bag without this module: the row stays hidden and empty', () => {
  const dom = setupDom();
  const hud = dom.el('div');
  dom.doc.body.append(hud);
  const layers = { blocked: false, open(el) { hud.append(el); return true; }, close() {}, isOpen: () => false };
  const client = { state: null, active: true, on: () => () => {}, isBusy: () => false, canAct: true, waiting: false };
  const inv = createInventory({ client, layers, doc: dom.doc, win: dom.win, setTimer: dom.setTimer, clearTimer: dom.clearTimer, autoFocus: () => false });
  inv.open();
  const row = hud.querySelector('.econ-inv-extras');
  assert.equal(row.hidden, true);
  assert.equal(row.children.length, 0);
});

test('dispose: the engine\'s step, the places, the fly system and every listener are as they were', () => {
  const w = world();
  w.net.deliver(CFG_ON); w.net.deliver(OK);
  w.broom.openBroomMaster();
  const host = w.dom.el('div');
  w.dom.doc.body.append(host);
  w.broom.mountBagSlot(host);
  w.broom.dispose();
  assert.equal(w.engine.step, w.ownStep);
  assert.equal(w.api.broom, null);
  assert.equal(w.api.places.length, 2);
  assert.equal(w.made[0].disposed, true);
  assert.equal(w.fly.skin, null);
  assert.equal(w.fly.skins, false);
  assert.equal(w.net.listeners(), 0);
  assert.equal(w.hud.querySelector('.broom-panel'), null);
  assert.equal(host.children.length, 0);
  assert.equal(w.broom.openBroomMaster(), false);
  w.broom.dispose(); // twice is harmless
});
