// In its exact event order: a long press binds to the
// item under the finger, not to the slot. A hold starts on the Hoodie in slot 0, a state lands during the hold with
// the Book Chest moved into slot 0 (as after Sort), and no econ_use goes out at all. Also: Use / Destroy after the
// selected item moved act on nothing, no hold starts on an empty slot, and a held Enter or Delete key acts once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installEcon } from './install.js';
import { fakeNet, fakeYear, econState, item } from './testkit.mjs';
import { setupDom, fire } from './testdom.mjs';
import { HOLD_MS } from './press.js';

function boot() {
  let t = 0, id = 0; const due = new Map();
  const timers = { now: () => t, setTimer: (f, ms) => { const k = ++id; due.set(k, { f, at: t + (ms || 0) }); return k; }, clearTimer: (k) => due.delete(k) };
  const run = (ms) => { const end = t + ms; for (;;) { const n = [...due.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!n) break; due.delete(n[0]); t = n[1].at; n[1].f(); } t = end; };
  const dom = setupDom(); const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet(); net.auth.account = { pid: 'pidA', name: 'A' }; /* the link names the account YEAR holds */ const year = fakeYear({ level: 6, department: 'cse', holderKind: 'account' });
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, { academics: year, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: true }, { showToast() {}, update() {}, closeMap() {} }, { doc: dom.doc, win: dom.win, loadMarket: null, timers });
  return { dom, net, econ, run };
}

test('a hold on the Hoodie while a state moves the Book Chest into its slot sends no econ_use', () => {
  const { net, econ, run } = boot();
  net.recv({ t: 'econ_cfg', on: true, market: false });
  net.recv(econState({ rev: 1, items: [item(10, 'wear.top.sierra-dusk', 0), item(20, 'chest.book', 5)] }));
  econ.openInventory();
  econ._.inv._.sortBtn.click();
  const slot0 = econ._.inv._.slotEls[0];
  fire(slot0, 'pointerdown', { pointerType: 'touch', pointerId: 1, clientX: 50, clientY: 50 });
  run(100);
  net.recv(econState({ rev: 2, items: [item(20, 'chest.book', 0), item(10, 'wear.top.sierra-dusk', 1)] }));
  run(HOLD_MS - 100);
  assert.deepEqual(net.of('econ_use'), [], 'nothing is used: the held item moved away');
  assert.equal(econ._.inv._.press.active, false, 'the press ended with the state');
  econ.dispose();
});

test('a hold whose item stays in its slot still uses it (the control)', () => {
  const { net, econ, run } = boot();
  net.recv({ t: 'econ_cfg', on: true, market: false });
  net.recv(econState({ rev: 1, items: [item(10, 'wear.top.sierra-dusk', 0), item(20, 'chest.book', 5)] }));
  econ.openInventory();
  fire(econ._.inv._.slotEls[5], 'pointerdown', { pointerType: 'touch', pointerId: 1, clientX: 50, clientY: 50 });
  run(100);
  net.recv(econState({ rev: 2, items: [item(10, 'wear.top.sierra-dusk', 1), item(20, 'chest.book', 5)] })); // another item moved
  run(HOLD_MS - 100);
  assert.deepEqual(net.of('econ_use').map((m) => m.itemId), [20]);
  econ.dispose();
});

test('no hold starts on an empty slot, even if an item lands there during the would-be hold', () => {
  const { net, econ, run } = boot();
  net.recv({ t: 'econ_cfg', on: true, market: false });
  net.recv(econState({ rev: 1, items: [item(20, 'chest.book', 5)] }));
  econ.openInventory();
  fire(econ._.inv._.slotEls[0], 'pointerdown', { pointerType: 'touch', pointerId: 1, clientX: 50, clientY: 50 });
  assert.equal(econ._.inv._.press.active, false, 'no press on an empty slot');
  net.recv(econState({ rev: 2, items: [item(20, 'chest.book', 0)] }));
  run(HOLD_MS + 50);
  assert.deepEqual(net.of('econ_use'), []);
  econ.dispose();
});

test('Use and Destroy after the selected item moved act on nothing (never the new occupant of the slot)', () => {
  const { net, econ } = boot();
  net.recv({ t: 'econ_cfg', on: true, market: false });
  net.recv(econState({ rev: 1, items: [item(10, 'wear.top.sierra-dusk', 0), item(20, 'chest.book', 5)] }));
  econ.openInventory();
  econ._.inv._.select(0); // the Hoodie
  assert.equal(econ._.inv._.act.hidden, false);
  net.recv(econState({ rev: 2, items: [item(20, 'chest.book', 0), item(10, 'wear.top.sierra-dusk', 1)] }));
  assert.equal(econ._.inv._.act.hidden, true, 'the selection ended: its item moved');
  econ._.inv._.actUse.click();
  econ._.inv._.actDestroy.click();
  assert.deepEqual(net.of('econ_use'), []);
  assert.equal(econ._.layers.isOpen('econ-destroy'), false, 'no Destroy dialog for the chest');
  // a selection whose item stays where it is keeps working
  econ._.inv._.select(0); // now the chest
  econ._.inv._.actUse.click();
  assert.deepEqual(net.of('econ_use').map((m) => m.itemId), [20]);
  econ.dispose();
});

test('a held Enter or Delete key on a slot acts once (repeats are ignored)', () => {
  const { net, econ, dom } = boot();
  net.recv({ t: 'econ_cfg', on: true, market: false });
  net.recv(econState({ rev: 1, items: [item(20, 'chest.book', 0), item(21, 'chest.book', 1)] }));
  econ.openInventory();
  const grid = econ._.inv._.grid;
  fire(grid, 'keydown', { key: 'Enter', repeat: true });
  assert.deepEqual(net.of('econ_use'), [], 'a repeat alone does nothing');
  fire(grid, 'keydown', { key: 'Enter' });
  fire(grid, 'keydown', { key: 'Enter', repeat: true });
  assert.equal(net.of('econ_use').length, 1, 'one use');
  fire(grid, 'keydown', { key: 'Delete', repeat: true });
  assert.equal(econ._.layers.isOpen('econ-destroy'), false, 'a repeated Delete opens no dialog');
  void dom;
  econ.dispose();
});
