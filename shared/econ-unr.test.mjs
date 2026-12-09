// Shared catalogue invariants for the UNR Verification Chest and its 4 bound UNR Varsity wear pieces.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  UNR_ACC_IDS, UNR_CHEST, UNR_CHEST_ID, UNR_CHEST_OPEN_HINT, UNR_CHEST_TOOLTIP, UNR_COLORS, UNR_RARITY, UNR_WEAR,
  isUnrAcc, isUnrItem, isUnrWear, rollUnrChest,
} from './econ-unr.js';
import {
  BOX_RARITY_WEIGHTS, ITEMS, bandFor, isItemId, isTradeable, itemById, rollBookChest, rollClothingBox,
  rollCourseChest, storeRack, validMarketKinds, validPrice, wearItems,
} from './econ.js';
import { ACC_IDS, WEAR_SLOT_IDS, accOf, seasonPiece, seasonPriceOf, seasonRack } from './econ-season.js';
import { COURSES } from './academics.js';
import { validAcc, validLook, HAIR_STYLES } from './protocol.js';

const BASE_LOOK = { skin: 0xf7d7bd, hair: 0x1e1815, top: 0x003366, bottom: 0x2b394a, shoes: 0xebe8e0, hairStyle: HAIR_STYLES[0], hat: 'none' };

test('UNR Verification Chest and its 4 wear pieces match the avatar UNR palette and bound/exclusive specs', () => {
  const paletteSrc = readFileSync(new URL('../src/atmosphere/palette.js', import.meta.url), 'utf8');
  const unrBlueMatch = paletteSrc.match(/unrBlue:\s*(0x[0-9a-fA-F]+)/);
  assert.ok(unrBlueMatch);
  assert.equal(UNR_COLORS.blue, Number.parseInt(unrBlueMatch[1], 16));
  assert.equal(UNR_COLORS.navy, 0x192536);
  assert.equal(UNR_COLORS.white, 0xe8edf2);

  assert.equal(UNR_CHEST_ID, 'chest.unr');
  assert.equal(itemById('chest.unr'), UNR_CHEST);
  assert.equal(isItemId('chest.unr'), true);
  assert.equal(UNR_CHEST.name, 'UNR Verification Chest');
  assert.equal(UNR_CHEST.category, 'chest');
  assert.equal(UNR_CHEST.stack, 1);
  assert.equal(UNR_CHEST.tradeable, false);
  assert.equal(UNR_CHEST.unrOnly, true);
  assert.equal(isTradeable('chest.unr'), false);
  assert.equal(bandFor('chest.unr'), null);
  assert.equal(validPrice('chest.unr', 100), false);
  assert.equal(validMarketKinds(['chest.unr']), false);
  assert.equal(isUnrItem('chest.unr'), true);
  assert.equal(isUnrWear('chest.unr'), false);

  assert.equal(UNR_WEAR.length, 4);
  assert.deepEqual(UNR_WEAR.map((it) => [it.id, it.wearSlot, it.color, it.acc]), [
    ['wear.hat.unr-cap', 'hat', 0x003366, 'unr-cap'],
    ['wear.top.unr-varsity', 'top', 0x003366, 'unr-top'],
    ['wear.bottom.unr-trousers', 'bottom', 0x192536, 'unr-bottom'],
    ['wear.shoes.unr-shoes', 'shoes', 0xe8edf2, 'unr-shoes'],
  ]);

  for (const it of UNR_WEAR) {
    assert.equal(Object.isFrozen(it), true);
    assert.equal(itemById(it.id), it);
    assert.equal(ITEMS.filter((x) => x.id === it.id).length, 1);
    assert.equal(it.category, 'wear');
    assert.equal(it.stack, 1);
    assert.equal(it.tradeable, false);
    assert.equal(it.rarity, UNR_RARITY);
    assert.equal(it.rarity, 'exclusive');
    assert.equal(it.unrOnly, true);
    assert.equal(Object.hasOwn(it, 'band'), false);
    assert.equal(Object.hasOwn(it, 'storePrice'), false);
    assert.equal(Object.hasOwn(it, 'season'), false);
    assert.equal(Object.hasOwn(it, 'seasonPrice'), false);
    assert.equal(isTradeable(it.id), false);
    assert.equal(bandFor(it.id), null);
    assert.equal(validPrice(it.id, 500), false);
    assert.equal(validMarketKinds([it.id]), false);
    assert.equal(seasonPiece(it.id), null);
    assert.equal(seasonPriceOf(it.id), null);
    assert.ok(WEAR_SLOT_IDS.includes(it.wearSlot));
    assert.ok(ACC_IDS.includes(it.acc));
    assert.equal(isUnrWear(it.id), true);
    assert.equal(isUnrItem(it.id), true);
    assert.equal(isUnrAcc(it.acc), true);
    assert.deepEqual(validAcc([it.acc]), [it.acc]);
    assert.deepEqual(validLook({ ...BASE_LOOK, acc: [it.acc] }).acc, [it.acc]);
  }

  assert.equal(isUnrWear('wear.hat.santa-hat'), false);
  assert.equal(isUnrAcc('santa-hat'), false);
  assert.equal(isUnrItem('chest.book'), false);
  assert.deepEqual(accOf(UNR_WEAR.map((it) => it.id)), [...UNR_ACC_IDS].sort());
  assert.deepEqual(rollUnrChest(), UNR_WEAR.map((it) => ({ id: it.id, qty: 1 })));
  assert.ok(UNR_CHEST_TOOLTIP.length > 10 && UNR_CHEST_TOOLTIP.length < 80);
  assert.ok(UNR_CHEST_OPEN_HINT.length > 5 && UNR_CHEST_OPEN_HINT.length < 40);
});

test('UNR exclusive wear pieces and chest.unr never appear in any box, chest, weekly rack, or seasonal stall pool', () => {
  const forbidden = new Set([UNR_CHEST_ID, ...UNR_WEAR.map((it) => it.id)]);
  assert.deepEqual(wearItems('exclusive'), []);
  for (const [rarity] of BOX_RARITY_WEIGHTS) {
    for (const it of wearItems(rarity)) assert.equal(forbidden.has(it.id), false);
  }
  for (const it of seasonRack()) assert.equal(forbidden.has(it.id), false);
  for (const week of ['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04', '2027-06-07']) {
    for (const it of storeRack(week)) assert.equal(forbidden.has(it.id), false);
  }
  let seed = 42;
  const rng = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed % n; };
  const plan = { onCourse: [['cse-1', 10]], major: ['cse-2'], any: COURSES.map((c) => c.id), pity: false };
  for (let i = 0; i < 20000; i++) {
    for (const d of rollClothingBox({ rng })) assert.equal(forbidden.has(d.id), false);
    for (const d of rollBookChest({ rng, need: {}, pity: null })) assert.equal(forbidden.has(d.id), false);
    for (const d of rollCourseChest({ rng, plan })) assert.equal(forbidden.has(d.id), false);
  }
});
