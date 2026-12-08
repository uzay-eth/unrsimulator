// ECON leaves the 1-4 action bar alone (the game removes it): no ECON code binds Digit1-Digit4 or touches
// .mmo-abar / the actionBar API; I and the HUD Bag button stay the way into the inventory (src/ui/hud.js openBag).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { installEcon } from './install.js';
import { fakeNet, fakeYear, econState, item } from './testkit.mjs';
import { setupDom } from './testdom.mjs';

const DIR = new URL('./', import.meta.url);

test('source: no 1-4 key, action bar or quick bar in src/econ (code, CSS)', () => {
  const files = readdirSync(DIR).filter((f) => (f.endsWith('.js') || f.endsWith('.css')) && !f.includes('.test.'));
  for (const f of files) {
    const src = readFileSync(new URL(f, DIR), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    // a key test against 1-4 (e.key === '1', code 'Digit2', /^[1-4]$/), the bar's class or API; not a '1' flag value
    assert.doesNotMatch(src, /Digit[1-4]|\b(key|code)\s*[!=]==?\s*['"`][1-4]['"`]|\[1-4\]|\babar\b|mmo-abar|actionBar|\.qbar|hotbar/, f);
  }
});

test('keys 1-4 pass through ECON untouched, with the inventory open or not; I is the HUD\'s (openBag)', () => {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet();
  const api = { academics: fakeYear({ level: 6, department: 'cse' }), places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: false };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, { showToast() {}, update() {}, closeMap() {} }, { doc: dom.doc, win: dom.win });
  net.recv({ t: 'econ_cfg', on: true });
  net.recv(econState({ items: [item(1, 'book.cse', 0)] }));
  for (const open of [false, true]) {
    if (open) econ.toggleInventory();
    for (const d of ['1', '2', '3', '4', 'i', 'I']) {
      const e = dom.win.dispatch('keydown', { key: d, code: /\d/.test(d) ? 'Digit' + d : 'KeyI' });
      assert.equal(e.defaultPrevented, false, `${d} (inventory ${open ? 'open' : 'closed'}) not taken by ECON`);
      assert.equal(e.immediateStopped, false);
    }
    assert.equal(econ.inventoryOpen, open, 'no key toggled the inventory: I belongs to the HUD (openBag), not to ECON');
  }
  assert.equal(net.sent.filter((m) => m.t !== 'econ_hello').length, 0, 'no key sent anything');
  econ.dispose();
});
