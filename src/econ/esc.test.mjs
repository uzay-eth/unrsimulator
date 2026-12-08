// One Esc, one layer: ECON windows and HUD panels never close together; layers.close always runs onClose. The HUD
// side runs the real Escape branch of src/ui/hud.js (cut out of the source, import.meta.env replaced by ENV), so the
// switch-off case is the code the off build ships.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { escPlan } from '../ui/esc.js';
import { fakeNet, fakeYear, econState, item } from './testkit.mjs';
import { setupDom } from './testdom.mjs';
import { installEcon } from './install.js';
import { createLayers } from './layers.js';

const HUD_SRC = readFileSync(new URL('../ui/hud.js', import.meta.url), 'utf8');

/** The `if (e.key === 'Escape') { ... }` block of hud.js's keydown handler, by brace matching. */
function escBranch() {
  const start = HUD_SRC.indexOf("    if (e.key === 'Escape') {\n      // VITE_ECON=1 only");
  assert.ok(start > 0, 'hud.js Escape branch found');
  let depth = 0, i = HUD_SRC.indexOf('{', start);
  for (; i < HUD_SRC.length; i++) {
    if (HUD_SRC[i] === '{') depth++;
    else if (HUD_SRC[i] === '}' && --depth === 0) break;
  }
  return HUD_SRC.slice(start, i + 1);
}

/** hud.js's Esc handling as a listener; panels is the HUD's open panels (Settings, Map...). */
function hudEsc({ econOn, api, panels }) {
  const body = escBranch().replaceAll('import.meta.env.VITE_ECON', 'ENV.VITE_ECON');
  const make = new Function('ENV', 'ctx', `const { api, anyOpen, chat, dlg, target, escPlan, closeAll } = ctx;
    return function hudKeydown(e) { const t = e.target; const typing = false; ${body} };`);
  return make({ VITE_ECON: econOn ? '1' : undefined }, {
    api, escPlan, anyOpen: () => panels.size > 0, closeAll: () => panels.clear(),
    chat: { isActive: false }, dlg: { isOpen: false, close() {} }, target: { isOpen: false, hide() {} },
  });
}

function install({ api: extra = {}, hudFirst = true, econOn = true } = {}) {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet();
  const year = fakeYear({ level: 6, department: 'cse' });
  const panels = new Set();
  // ui.closeMap() is hud.closeAll() in src/ui/index.js
  const ui = { showToast() {}, update() {}, closeMap() { panels.clear(); } };
  const api = { academics: year, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: false, ...extra };
  const hudListener = hudEsc({ econOn, api, panels });
  // the HUD is built lazily (src/ui/index.js getHUD), so its capture listener may come before or after ECON's
  if (hudFirst) dom.win.addEventListener('keydown', hudListener, true);
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win });
  if (!hudFirst) dom.win.addEventListener('keydown', hudListener, true);
  // a later bubble listener, as src/snow/system.js cancels a snowball aim / the throw-2 reticle on Esc
  const later = [];
  dom.win.addEventListener('keydown', (e) => { if (e.key === 'Escape') later.push(e); });
  net.recv({ t: 'econ_cfg', on: true });
  net.recv(econState({ items: [item(1, 'book.cse', 0, { qty: 3 })] }));
  return { ...dom, hud, net, year, ui, api, econ, panels, later, esc: () => dom.win.dispatch('keydown', { key: 'Escape' }) };
}

test('hud.js: the ECON guard is behind VITE_ECON and the Escape branch never stops the key outright', () => {
  const branch = escBranch();
  assert.ok(branch.includes("if (import.meta.env.VITE_ECON === '1' && (api.mmo?.windows?.top?.() || api.econ?.layersOpen)) return;"));
  assert.ok(branch.indexOf('VITE_ECON') < branch.indexOf('escPlan('), 'the guard comes before escPlan / closeAll');
  assert.doesNotMatch(branch.replace(/\/\/.*$/gm, ''), /stopImmediatePropagation/);
});

test('ECON off: an Esc that closes a HUD panel still reaches a later bubble listener (snowball aim cancel)', () => {
  const dom = setupDom();
  const panels = new Set(['settings']);
  const later = [];
  dom.win.addEventListener('keydown', hudEsc({ econOn: false, api: { econ: { layersOpen: true }, mmo: { windows: { top: () => 'x' } } }, panels }), true);
  dom.win.addEventListener('keydown', (e) => { if (e.key === 'Escape') later.push(e); });
  const e = dom.win.dispatch('keydown', { key: 'Escape' });
  assert.equal(panels.size, 0, 'Settings closed');
  assert.equal(e.defaultPrevented, true);
  assert.equal(e.immediateStopped, false);
  assert.equal(later.length, 1, 'the bubble listener heard it');
  // nothing open: the key is not used by the HUD and goes on as well (the ECON guard is folded away when off)
  dom.win.dispatch('keydown', { key: 'Escape' });
  assert.equal(later.length, 2);
});

test('ECON on, a HUD panel open with the inventory: Esc closes the inventory (top layer), the map stays, in both orders', () => {
  for (const hudFirst of [true, false]) {
    const t = install({ hudFirst });
    t.econ.toggleInventory();
    t.panels.add('map');
    const e = t.esc();
    assert.equal(t.econ.inventoryOpen, false, `${hudFirst ? 'HUD' : 'ECON'} first: the inventory (z 31) closed`);
    assert.equal(t.panels.size, 1, 'the map (z 7) stayed');
    assert.equal(e.defaultPrevented, true, 'ECON used the key');
    // the next Esc: no ECON layer left, the HUD closes its map and the key goes on to later listeners
    const e2 = t.esc();
    assert.equal(t.panels.size, 0, 'the map closes on the next Esc');
    assert.equal(e2.immediateStopped, false);
    assert.ok(t.later.includes(e2), 'a later bubble listener heard the HUD\'s Esc');
    t.econ.dispose();
  }
});

test('ECON on, an MMO window open: the HUD yields entirely (no preventDefault, its panel stays) for the MMO listener', () => {
  const dom = setupDom();
  const panels = new Set(['map']);
  const api = { mmo: { windows: { top: () => 'quests' } }, econ: { layersOpen: false } };
  dom.win.addEventListener('keydown', hudEsc({ econOn: true, api, panels }), true);
  const e = dom.win.dispatch('keydown', { key: 'Escape' });
  assert.equal(panels.size, 1, 'the HUD did not close its panel');
  assert.equal(e.defaultPrevented, false, 'nor took the key');
  // the same with an ECON layer open, and the same HUD source with the switch off still closes the panel (base)
  api.mmo.windows.top = () => null; api.econ.layersOpen = true;
  dom.win.dispatch('keydown', { key: 'Escape' });
  assert.equal(panels.size, 1);
  const off = setupDom();
  off.win.addEventListener('keydown', hudEsc({ econOn: false, api, panels }), true);
  off.win.dispatch('keydown', { key: 'Escape' });
  assert.equal(panels.size, 0);
});

test('Settings or Map open, then I: the HUD panels close; one Esc then closes only the inventory', () => {
  const t = install();
  t.panels.add('settings');
  assert.ok(t.econ.toggleInventory());
  assert.equal(t.panels.size, 0, 'opening the inventory closed the HUD panels');
  assert.ok(t.econ.inventoryOpen);
  assert.equal(t.econ.layersOpen, true);
  t.esc();
  assert.equal(t.econ.inventoryOpen, false);
  assert.equal(t.econ.layersOpen, false);
  t.econ.dispose();
});

test('a confirm over the inventory: Esc closes the confirm, then the inventory, one per press', () => {
  const t = install();
  t.econ.toggleInventory();
  t.econ._.inv.destroyDialog(t.econ.state.items[0]);
  assert.ok(t.hud.querySelector('[data-win="econ-destroy"]'));
  t.esc();
  assert.equal(t.hud.querySelector('[data-win="econ-destroy"]'), null);
  assert.ok(t.econ.inventoryOpen);
  t.esc();
  assert.equal(t.econ.inventoryOpen, false);
  const e = t.esc();
  assert.equal(e.defaultPrevented, false, 'nothing open: the key is free (the MMO system window may take it)');
  t.econ.dispose();
});

test('layers on the MMO stack: onClose runs even when windows.close returns false, and only once', () => {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const stack = new Map();
  let knows = true;
  const windows = {
    open(el, o) { stack.set(o.id, o); },
    close(id) { if (!knows) return false; const o = stack.get(id); stack.delete(id); o?.onClose?.(); return !!o; },
    top() { return [...stack.keys()].pop() || null; },
  };
  const layers = createLayers({ api: { mmo: { windows } }, doc: dom.doc, win: dom.win });
  let closes = 0;
  const a = dom.el('section');
  layers.open(a, 'econ-inventory', () => { closes++; });
  assert.equal(layers.count, 1);
  assert.ok(layers.close('econ-inventory'));
  assert.equal(closes, 1, 'closed by the stack: its onClose ran');
  assert.equal(layers.count, 0);
  // the stack lost track of it (returns false, never calls back): ECON still closes it and runs onClose
  layers.open(a, 'econ-inventory', () => { closes++; });
  knows = false;
  assert.ok(layers.close('econ-inventory'));
  assert.equal(closes, 2);
  assert.equal(a.isConnected, false, 'removed from the page');
  assert.equal(layers.isOpen('econ-inventory'), false);
  assert.equal(layers.close('econ-inventory'), false, 'a second close does nothing');
  assert.equal(closes, 2);
  // a late onClose from the first opening does not close a new one
  knows = true;
  layers.open(a, 'econ-inventory', () => { closes++; });
  const first = stack.get('econ-inventory');
  layers.close('econ-inventory');
  layers.open(a, 'econ-inventory', () => { closes++; });
  first.onClose();
  assert.equal(closes, 3);
  assert.ok(layers.isOpen('econ-inventory'), 'the new opening stays');
  layers.dispose();
});

test('inventory via the MMO stack: a close the stack refuses still resets the inventory (it opens again)', () => {
  const stack = new Map();
  const windows = { open(el, o) { stack.set(o.id, o); }, close() { return false; }, top() { return [...stack.keys()].pop() || null; } };
  const t = install({ api: { mmo: { windows } } });
  t.econ.toggleInventory();
  assert.ok(t.econ.inventoryOpen);
  t.econ.closeInventory();
  assert.equal(t.econ.inventoryOpen, false);
  assert.ok(t.econ.toggleInventory());
  assert.ok(t.econ.inventoryOpen, 'opens again: its onClose ran');
  t.econ.dispose();
});

test('the same dialog id opened again: the old node goes (and its onClose runs) before the new one shows', () => {
  for (const viaMmo of [false, true]) {
    const dom = setupDom();
    const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
    const stack = new Map();
    const windows = { open(el, o) { stack.set(o.id, { el, o }); hud.append(el); }, close(id) { const w = stack.get(id); if (!w) return false; stack.delete(id); w.el.remove(); w.o.onClose?.(); return true; }, top: () => [...stack.keys()].pop() || null };
    const layers = createLayers({ api: viaMmo ? { mmo: { windows } } : {}, doc: dom.doc, win: dom.win });
    const closed = [];
    const a = dom.el('section'); a.setAttribute('data-win', 'econ-destroy');
    const b = dom.el('section'); b.setAttribute('data-win', 'econ-destroy');
    layers.open(a, 'econ-destroy', () => closed.push('a'));
    layers.open(b, 'econ-destroy', () => closed.push('b'));
    assert.equal(hud.querySelectorAll('[data-win="econ-destroy"]').length, 1, (viaMmo ? 'MMO' : 'own') + ': one dialog on the page');
    assert.equal(a.isConnected, false);
    assert.equal(b.isConnected, true);
    assert.deepEqual(closed, ['a']);
    assert.equal(layers.count, 1);
    layers.close('econ-destroy');
    assert.deepEqual(closed, ['a', 'b']);
    assert.equal(layers.count, 0);
    layers.dispose();
  }
});

test('Destroy pressed twice: still one confirm in the HUD, and Esc closes it in one press', () => {
  const t = install();
  t.econ.toggleInventory();
  const it = t.econ.state.items[0];
  t.econ._.inv.destroyDialog(it);
  t.econ._.inv.destroyDialog(it);
  assert.equal(t.hud.querySelectorAll('[data-win="econ-destroy"]').length, 1);
  t.esc();
  assert.equal(t.hud.querySelectorAll('[data-win="econ-destroy"]').length, 0);
  assert.ok(t.econ.inventoryOpen);
  t.econ.dispose();
});
