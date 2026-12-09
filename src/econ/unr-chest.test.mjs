// Client UI + avatar rendering tests for the UNR Verification Chest and bound UNR Varsity wear items.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { UNR_ACC_IDS, UNR_CHEST_ID, UNR_CHEST_OPEN_HINT, UNR_CHEST_TOOLTIP, UNR_COLORS, UNR_WEAR } from '../../shared/econ-unr.js';
import { BOOK_LOOP_TEXT } from '../../shared/econ.js';
import { itemInfo } from './model.js';
import { guideStep } from './guide.js';
import { createInventory } from './inventory.js';
import { createLayers } from './layers.js';
import { errorText } from './errors.js';
import { sellable } from './market.js';
import { ready, item } from './testkit.mjs';
import { wornLook } from '../wardrobe/install.js';
import { createPersonMaterial } from '../real/people/material.js';
import { loadAsset, makePerson } from '../real/people/tools/node-rig.mjs';
import { applyWearShader, mountAccessories } from '../wardrobe/mount.js';

test('itemInfo: chest.unr has UNR blue colour, short Metin2-like tooltip, no book loop; UNR wear items are bound and exclusive', () => {
  const chest = itemInfo(UNR_CHEST_ID, { bound: true });
  assert.equal(chest.name, 'UNR Verification Chest');
  assert.equal(chest.category, 'chest');
  assert.equal(chest.color, '#2864a8');
  assert.equal(chest.does, UNR_CHEST_TOOLTIP);
  assert.equal(chest.verb, 'Open');
  assert.equal(chest.tradeable, false);
  assert.equal(chest.bound, true);
  assert.equal(chest.loop, undefined, 'UNR chest does not show Skill Book loop text');

  for (const w of UNR_WEAR) {
    const info = itemInfo(w.id, { bound: true });
    assert.equal(info.name, w.name);
    assert.equal(info.tradeable, false);
    assert.equal(info.bound, true);
    assert.equal(info.rarity, 'exclusive');
    assert.equal(info.wearSlot, w.wearSlot);
    assert.equal(info.verb, 'Wear');
    assert.match(info.does, /exclusive/);
  }
  assert.equal(errorText('no_use', { reason: 'unr_only' }), 'Verify a @unr.edu email to use UNR exclusive items.');
});

test('Bag UI: opening chest.unr shows short Metin2-like open result in both toast and inline Bag banner (no book loop)', () => {
  const chestItem = item(51, UNR_CHEST_ID, 0, { bound: true });
  const k = ready({ state: { silver: 100, items: [chestItem] } });
  const layers = createLayers({ api: {}, doc: k.doc, win: k.win });
  const inv = createInventory({
    client: k.client, layers, toast: k.toast, doc: k.doc, win: k.win,
    setTimer: k.setTimer, clearTimer: k.clearTimer, reducedMotion: () => true, autoFocus: () => false,
  });
  k.client.on('state', () => inv.render());
  k.client.on('result', (r) => { if (r.action?.t === 'econ_use') inv.onUseResult(r); });
  inv.open();

  const slot0 = inv._.slotEls[0];
  assert.equal(slot0.getAttribute('data-kind'), UNR_CHEST_ID);
  assert.ok(slot0.classList.contains('is-bound'));

  const req = k.client.use(51, { slot: 0, kind: UNR_CHEST_ID });
  const opened = UNR_WEAR.map((w) => ({ kind: w.id, qty: 1 }));
  k.net.recv({ t: 'econ_result', req, ok: true, opened, bound: true });

  assert.equal(k.toasts.length, 1);
  const msg = k.toasts[0];
  assert.match(msg, /^UNR Verification Chest opened! Received: /);
  for (const w of UNR_WEAR) assert.ok(msg.includes(`1× ${w.name}`), `open result mentions ${w.name}`);
  assert.ok(msg.includes(UNR_CHEST_OPEN_HINT));
  assert.equal(msg.includes(BOOK_LOOP_TEXT), false, 'must not append Skill Book loop text');

  // Inline Bag banner shows the same open result so mobile phone sheets display it clearly.
  const banner = inv.el.querySelector('.econ-paid');
  assert.ok(banner && !banner.hidden);
  assert.equal(banner.textContent, msg);
  inv.dispose();
});

test('Market Sell tab refuses all 4 UNR wear items as bound and hides chest.unr', () => {
  const items = [
    item(1, UNR_CHEST_ID, 0, { bound: true }),
    ...UNR_WEAR.map((w, idx) => item(idx + 2, w.id, idx + 1, { bound: true })),
  ];
  const rows = sellable({ items });
  assert.equal(rows.length, 4, 'chest.unr omitted; 4 wear pieces shown as unsellable');
  for (const row of rows) {
    assert.equal(row.ok, false);
    assert.equal(row.why, 'Bound to you: cannot be sold');
  }
});

test('Skill Books guide does not trigger "Open the Book Chest" on chest.unr (only on chest.book)', () => {
  const base = { books: true, student: true, guide: { done: false }, progress: {} };
  const unrState = { ...base, items: [item(1, UNR_CHEST_ID, 0, { bound: true })] };
  assert.equal(guideStep({ state: unrState, bagOpen: true }), null, 'chest.unr must not trigger Book Chest guide');
  assert.equal(guideStep({ state: unrState, bagOpen: false }), null, 'chest.unr must not trigger Skill Books HUD step');

  const bookState = { ...base, items: [item(2, 'chest.book', 0)] };
  const step3 = guideStep({ state: bookState, bagOpen: true });
  assert.equal(step3?.n, 3);
  assert.equal(step3?.title, 'Open the Book Chest');
});

test('wornLook, shader uniforms (uWdUnr), and 3D UNR Cap mount + hair pressing on real Rocketbox bodies', async () => {
  const wornItems = UNR_WEAR.map((w, idx) => item(idx + 10, w.id, null, { place: 'worn', wearSlot: w.wearSlot, bound: true }));
  const wl = wornLook({ items: wornItems }, { accessories: true });
  assert.equal(wl.top, UNR_COLORS.blue);
  assert.equal(wl.bottom, UNR_COLORS.navy);
  assert.equal(wl.shoes, UNR_COLORS.white);
  assert.deepEqual(wl.acc, [...UNR_ACC_IDS].sort());

  // Shader uniforms drive per-slot UNR varsity rendering independently and clear cleanly.
  const dummyTex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  const mat = createPersonMaterial(
    {
      meta: { g: 'm', height: 1.8, skin: [0.7, 0.55, 0.45], hair: [0.2, 0.15, 0.12], top: [0.3, 0.3, 0.35], bottom: [0.2, 0.25, 0.35], shoes: [0.2, 0.2, 0.2] },
      textures: { map: dummyTex, normalMap: null, maskMap: dummyTex },
    },
    null,
    'low',
  );
  const u = mat.userData.recolor;
  assert.deepEqual([u.uWdUnr.value.x, u.uWdUnr.value.y, u.uWdUnr.value.z], [0, 0, 0]);
  applyWearShader(mat, ['unr-top', 'unr-shoes']);
  assert.deepEqual([u.uWdUnr.value.x, u.uWdUnr.value.y, u.uWdUnr.value.z], [1, 0, 1]);
  applyWearShader(mat, wl.acc);
  assert.deepEqual([u.uWdUnr.value.x, u.uWdUnr.value.y, u.uWdUnr.value.z], [1, 1, 1]);
  applyWearShader(mat, []);
  assert.deepEqual([u.uWdUnr.value.x, u.uWdUnr.value.y, u.uWdUnr.value.z], [0, 0, 0]);
  mat.dispose();

  // Mount UNR Cap on real Rocketbox bodies (male + female) -> mounts cleanly and presses hair.
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: () => ({
      width: 0, height: 0,
      getContext: () => ({ createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' }),
    }),
  };
  try {
    for (const bodyId of ['m10', 'f08']) {
      const asset = await loadAsset(bodyId);
      const p = makePerson(asset);
      const plainGeo = p.lod0.geometry;
      mountAccessories(p, wl.acc);
      assert.equal(p.bones.head.children.filter((c) => c.name === 'wd-unr-cap').length, 1, `${bodyId} wears wd-unr-cap`);
      assert.equal(p.lod0.geometry.userData.pressedFor, 'unr-cap', `${bodyId} hair pressed under unr-cap`);
      assert.deepEqual(
        [p.material.userData.recolor.uWdUnr.value.x, p.material.userData.recolor.uWdUnr.value.y, p.material.userData.recolor.uWdUnr.value.z],
        [1, 1, 1],
      );
      mountAccessories(p, []);
      assert.equal(p.bones.head.children.filter((c) => c.name === 'wd-unr-cap').length, 0);
      assert.equal(p.lod0.geometry, plainGeo, `${bodyId} restores plain mesh`);
      p.dispose();
    }
  } finally {
    globalThis.document = prevDoc;
  }
});
