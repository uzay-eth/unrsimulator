// Paint order = Esc order: inside the MMO window layer the ECON inventory and confirm paint in DOM (= stack) order
// with every other MMO window, so the window drawn on top is the one Esc closes. Without the MMO layer they keep
// z 31 / 32 over the HUD's full map (z 7).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cssRules, cascade } from './csstest.mjs';
import { fakeNet, fakeYear, econState, item } from './testkit.mjs';
import { setupDom } from './testdom.mjs';
import { installEcon } from './install.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
// load order in the game: ui.css, then the MMO chunk's mmo.css, then the ECON chunk's econ.css
const RULES = [...cssRules(read('../ui/ui.css')), ...cssRules(read('../mmo/mmo.css')), ...cssRules(read('./econ.css'))];
const zOf = (el) => { const v = cascade(el, RULES, 'z-index'); return v == null || v === 'auto' ? 0 : Number(v); };
/** Children of `parent` in paint order (z-index, then DOM order: all are positioned). */
const paintOrder = (parent) => parent.children.map((el, i) => ({ el, z: zOf(el), i })).sort((a, b) => a.z - b.z || a.i - b.i).map((x) => x.el);

function setup({ mmo }) {
  const dom = setupDom();
  const root = dom.el('div'); root.className = 'unr-ui';
  const hud = dom.el('div'); hud.className = 'ui-hud mmo-on';
  root.append(hud); dom.doc.body.append(root);
  const stack = [];
  let layer = null, api = { places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: false };
  if (mmo) {
    layer = dom.el('div'); layer.className = 'mmo-layer'; hud.append(layer);
    // the same open / close / top as src/mmo/index.js api.mmo.windows (layer.append, then the stack)
    api.mmo = { windows: {
      open(el, { onClose, id } = {}) { layer.append(el); stack.push({ id, close: () => { el.remove(); onClose?.(); } }); return id; },
      close(id) { const i = stack.findIndex((w) => w.id === id); if (i < 0) return false; const [w] = stack.splice(i, 1); w.close(); return true; },
      top: () => stack[stack.length - 1]?.id || null,
    } };
  }
  const net = fakeNet();
  const year = fakeYear({ level: 6, department: 'cse' });
  api.academics = year;
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, { showToast() {}, update() {}, closeMap() {} }, { doc: dom.doc, win: dom.win });
  net.recv({ t: 'econ_cfg', on: true });
  net.recv(econState({ items: [item(1, 'book.cse', 0, { qty: 3 })] }));
  return { ...dom, root, hud, layer, stack, api, econ };
}

test('desktop with the MMO layer: Inventory, Destroy, then Quests (J): Quests is painted on top and is the stack top', () => {
  const t = setup({ mmo: true });
  t.econ.toggleInventory();
  t.econ._.inv.destroyDialog(t.econ.state.items[0]);
  const quests = t.el('section'); quests.className = 'mmo-win'; quests.setAttribute('data-win', 'quests');
  t.api.mmo.windows.open(quests, { id: 'quests' });
  const ids = t.stack.map((w) => w.id);
  assert.deepEqual(ids, ['econ-inventory', 'econ-destroy', 'quests']);
  const painted = paintOrder(t.layer).map((el) => el.getAttribute('data-win'));
  assert.deepEqual(painted, ['econ-inventory', 'econ-destroy', 'quests'], 'paint order equals stack order');
  assert.equal(painted[painted.length - 1], t.api.mmo.windows.top(), 'the window on top is the one Esc closes');
  for (const el of t.layer.children) assert.equal(zOf(el), 0, el.getAttribute('data-win') + ' has no z-index of its own in the layer');
  // Esc (the MMO stack closes its top): Quests goes, the Destroy dialog is now both on top and the stack top
  t.api.mmo.windows.close(t.api.mmo.windows.top());
  assert.deepEqual(paintOrder(t.layer).map((el) => el.getAttribute('data-win')), ['econ-inventory', 'econ-destroy']);
  assert.equal(t.api.mmo.windows.top(), 'econ-destroy');
  t.econ.dispose();
});

test('no MMO layer: the inventory (31) and its confirm (32) sit straight in .ui-hud above the full map (7)', () => {
  const t = setup({ mmo: false });
  const map = t.el('div'); map.className = 'fullmap'; t.hud.append(map);
  t.econ.toggleInventory();
  t.econ._.inv.destroyDialog(t.econ.state.items[0]);
  const inv = t.hud.querySelector('[data-win="econ-inventory"]');
  const dlg = t.hud.querySelector('[data-win="econ-destroy"]');
  assert.equal(inv.parentNode, t.hud);
  assert.equal(zOf(map), 7);
  assert.equal(zOf(inv), 31);
  assert.equal(zOf(dlg), 32);
  assert.deepEqual(paintOrder(t.hud).filter((el) => el === map || el === inv || el === dlg), [map, inv, dlg]);
  t.econ.dispose();
});
