// The seasonal pieces (shared/econ-season.js) and the look's accessory list (shared/protocol.js), as
// docs/designs/wardrobe-christmas.md sections 3 and 4 state them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ACC_IDS, SEASON_BAND, SEASON_SHOP, SEASON_WEAR, WEAR_SLOT_IDS, WEAR_SLOT_LABEL, XMAS_2026,
  accOf, saleLeftText, seasonPiece, seasonPriceOf, seasonRack, seasonSaleOpen,
} from './econ-season.js';
import { UNR_ACC_IDS, UNR_WEAR } from './econ-unr.js';
import { CLAW_ACC_IDS, CLAW_WEAR } from './quadfun.js';
import { GOLEM_ACC_IDS, GOLEM_WEAR } from './golem.js';
import {
  BOX_RARITY_WEIGHTS, ITEMS, bandFor, isTradeable, itemById, rollBookChest, rollClothingBox, storeRack, validPrice, wearItems,
} from './econ.js';
import { ACC_MAX, HAIR_STYLES, normalizePlayerLook, validAcc, validLook } from './protocol.js';

const BASE_LOOK = { skin: 0xf7d7bd, hair: 0x1e1815, top: 0x003366, bottom: 0x2b394a, shoes: 0xebe8e0, hairStyle: HAIR_STYLES[0], hat: 'none' };

/** The character creator's top, bottom and shoes colours (src/avatar/index.js LOOK_OPTIONS). */
function creatorWearColors() {
  const avatar = readFileSync(new URL('../src/avatar/index.js', import.meta.url), 'utf8');
  const paletteSrc = readFileSync(new URL('../src/atmosphere/palette.js', import.meta.url), 'utf8');
  const palette = {};
  for (const m of paletteSrc.matchAll(/(\w+):\s*(0x[0-9a-fA-F]+)/g)) palette[m[1]] = Number.parseInt(m[2], 16);
  const colors = new Set();
  for (const key of ['top', 'bottom', 'shoes']) {
    const m = avatar.match(new RegExp(`${key}:\\s*\\[([^\\]]*)\\]`));
    assert.ok(m, `LOOK_OPTIONS.${key} not found`);
    for (const hex of m[1].matchAll(/0x[0-9a-fA-F]+/g)) colors.add(Number.parseInt(hex[0], 16));
    for (const name of m[1].matchAll(/PALETTE\.(\w+)/g)) { assert.ok(name[1] in palette, name[1]); colors.add(palette[name[1]]); }
  }
  assert.ok(colors.size >= 12);
  return colors;
}

test('the Christmas set: seven pieces with the stated ids, slots, prices and accessory ids', () => {
  assert.deepEqual(SEASON_WEAR.map((it) => [it.id, it.name, it.wearSlot, it.seasonPrice, it.acc]), [
    ['wear.hands.red-wool-gloves', 'Red Wool Gloves', 'hands', 350, 'gloves-red'],
    ['wear.hat.snowflake-beanie', 'Snowflake Beanie', 'hat', 380, 'snow-beanie'],
    ['wear.shoes.elf-shoes', 'Elf Shoes', 'shoes', 450, 'elf-shoes'],
    ['wear.hat.santa-hat', 'Santa Hat', 'hat', 500, 'santa-hat'],
    ['wear.hat.reindeer-antlers', 'Reindeer Antlers', 'hat', 550, 'antlers'],
    ['wear.top.nordic-sweater', 'Nordic Sweater', 'top', 600, 'sweater-nordic'],
    ['wear.top.ugly-sweater', 'Ugly Christmas Sweater', 'top', 650, 'sweater-ugly'],
  ]);
  assert.equal(SEASON_WEAR.reduce((n, it) => n + it.seasonPrice, 0), 3480);
  assert.deepEqual(seasonRack(), [...SEASON_WEAR]);
  assert.deepEqual([...ACC_IDS], [...SEASON_WEAR.map((it) => it.acc), ...UNR_ACC_IDS, ...CLAW_ACC_IDS, ...GOLEM_ACC_IDS]);
  for (const it of SEASON_WEAR) {
    assert.equal(Object.isFrozen(it), true);
    assert.equal(it.category, 'wear');
    assert.equal(it.stack, 1);
    assert.equal(it.tradeable, true);
    assert.equal(it.rarity, 'seasonal');
    assert.equal(it.season, XMAS_2026);
    assert.deepEqual(it.band, { min: 100, max: 20000 });
    assert.equal(it.band, SEASON_BAND);
    assert.equal(Object.hasOwn(it, 'storePrice'), false, 'never on the weekly rack');
    assert.ok(WEAR_SLOT_IDS.includes(it.wearSlot));
    assert.match(it.id, /^wear\.[a-z]+\.[a-z-]+$/, 'the market lists wear by the wear. prefix');
    assert.equal(seasonPiece(it.id), it);
    assert.equal(seasonPriceOf(it.id), it.seasonPrice);
  }
  assert.equal(seasonPiece('wear.top.sierra-dusk'), null);
  assert.equal(seasonPiece(null), null);
  assert.equal(seasonPriceOf('wear.top.sierra-dusk'), null);
  assert.deepEqual([...WEAR_SLOT_IDS], ['hat', 'top', 'hands', 'bottom', 'shoes']);
  for (const id of WEAR_SLOT_IDS) assert.equal(typeof WEAR_SLOT_LABEL[id], 'string');
});

test('the pieces are in the item catalogue once, tradeable inside their band, with ids, colours and accessory ids of their own', () => {
  const ids = new Set(), colors = new Set(), accs = new Set();
  const creator = creatorWearColors();
  const base = ITEMS.filter((it) => it.category === 'wear' && !it.season && it.rarity !== 'exclusive' && it.rarity !== 'keepsake' && !it.eventOnly);
  for (const it of base) colors.add(it.color);
  for (const it of SEASON_WEAR) {
    assert.equal(itemById(it.id), it, 'the catalogue holds the same record');
    assert.equal(ITEMS.filter((x) => x.id === it.id).length, 1);
    assert.equal(ids.has(it.id), false); ids.add(it.id);
    assert.ok(Number.isInteger(it.color) && it.color >= 0 && it.color <= 0xffffff);
    assert.equal(colors.has(it.color), false, `${it.id}: a colour of its own`); colors.add(it.color);
    assert.equal(creator.has(it.color), false, `${it.id} uses a creator colour`);
    assert.equal(accs.has(it.acc), false); accs.add(it.acc);
    assert.deepEqual(validAcc([it.acc]), [it.acc], 'a look can carry the id');
    assert.equal(isTradeable(it.id), true);
    assert.deepEqual(bandFor(it.id), { min: 100, max: 20000 });
    assert.equal(validPrice(it.id, 100), true);
    assert.equal(validPrice(it.id, 20000), true);
    assert.equal(validPrice(it.id, 99), false);
    assert.equal(validPrice(it.id, 20001), false);
  }
  assert.equal(ITEMS.filter((it) => it.category === 'wear').length, base.length + SEASON_WEAR.length + UNR_WEAR.length + CLAW_WEAR.length + GOLEM_WEAR.length);
});

test('a seasonal piece never comes out of a Clothing Box, a Book Chest or the weekly rack', () => {
  const season = new Set(SEASON_WEAR.map((it) => it.id));
  assert.deepEqual(wearItems('seasonal'), []);
  for (const [rarity] of BOX_RARITY_WEIGHTS) for (const it of wearItems(rarity)) assert.equal(season.has(it.id), false);
  // every outcome of the rolls: each rng(n) call walks all its values across the runs
  let seed = 7;
  const rng = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed % n; };
  for (let i = 0; i < 20000; i++) {
    for (const d of rollClothingBox({ rng })) assert.equal(season.has(d.id), false);
    for (const d of rollBookChest({ rng, need: {}, pity: null })) assert.equal(season.has(d.id), false);
  }
  for (const week of ['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04', '2027-06-07']) {
    for (const it of storeRack(week)) assert.equal(season.has(it.id), false);
  }
});

test('the sale window: open to the last millisecond of 2026-12-26 in Reno, closed from the next one', () => {
  assert.equal(SEASON_SHOP.id, XMAS_2026);
  assert.equal(SEASON_SHOP.endsAt, 1798358400000);
  assert.equal(new Date(SEASON_SHOP.endsAt).toISOString(), '2026-12-27T08:00:00.000Z');
  const reno = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23' }).format(new Date(ms));
  assert.match(reno(SEASON_SHOP.endsAt - 1), /^2026-12-26, 23:59:59$/);
  assert.match(reno(SEASON_SHOP.endsAt), /^2026-12-27, 00:00:00$/);
  assert.equal(seasonSaleOpen(SEASON_SHOP.endsAt - 1), true);
  assert.equal(seasonSaleOpen(SEASON_SHOP.endsAt), false);
  assert.equal(seasonSaleOpen(SEASON_SHOP.endsAt + 1), false);
  assert.equal(seasonSaleOpen(Date.UTC(2026, 11, 8)), true);
  for (const bad of [NaN, Infinity, undefined, null, '1']) assert.equal(seasonSaleOpen(bad), false, String(bad));
  assert.deepEqual(SEASON_SHOP.places.map((p) => [p.place, p.r]), [['Joe Crowley Student Union', 40]]);
});

test('the countdown text', () => {
  const end = SEASON_SHOP.endsAt, H = 3600000, M = 60000;
  assert.equal(saleLeftText(end - (3 * 24 + 4) * H - 5 * M), '3 d 4 h');
  assert.equal(saleLeftText(end - 5 * H - 12 * M), '5 h 12 min');
  assert.equal(saleLeftText(end - 42 * M - 1), '42 min');
  assert.equal(saleLeftText(end - 59000), 'under a minute');
  assert.equal(saleLeftText(end), '');
  assert.equal(saleLeftText(end + 1), '');
  assert.equal(saleLeftText(NaN), '');
});

test('accOf: the accessory ids of the worn kinds, distinct and sorted; other kinds add nothing', () => {
  assert.deepEqual(accOf([]), []);
  assert.deepEqual(accOf(null), []);
  assert.deepEqual(accOf(['wear.top.sierra-dusk', 'book.cse', 'nope', 7, null]), []);
  assert.deepEqual(accOf(['wear.top.ugly-sweater', 'wear.hat.santa-hat', 'wear.bottom.washoe-denim', 'wear.hands.red-wool-gloves', 'wear.shoes.elf-shoes']),
    ['elf-shoes', 'gloves-red', 'santa-hat', 'sweater-ugly']);
  assert.deepEqual(accOf(['wear.hat.santa-hat', 'wear.hat.santa-hat']), ['santa-hat']);
  assert.ok(accOf(SEASON_WEAR.map((it) => it.id)).length <= ACC_MAX);
});

test('look.acc: validLook keeps a well-formed list, drops any other without refusing the look; a saved look never has it', () => {
  assert.deepEqual(validLook({ ...BASE_LOOK, acc: ['santa-hat', 'gloves-red'] }).acc, ['gloves-red', 'santa-hat']);
  assert.equal('acc' in validLook(BASE_LOOK), false);
  const bad = [[], 'santa-hat', { 0: 'santa-hat' }, ['Santa'], ['a'], ['santa-hat', 'santa-hat'], ['x'.repeat(25)], ['ok-id', 7], ['-ab'], ['a b'],
    Array.from({ length: ACC_MAX + 1 }, (_, i) => `id-${i}`), [''], ['<b>'], null, 5];
  for (const acc of bad) {
    const lk = validLook({ ...BASE_LOOK, acc });
    assert.ok(lk, `the look itself stays valid: ${JSON.stringify(acc)}`);
    assert.equal('acc' in lk, false, JSON.stringify(acc));
  }
  assert.deepEqual(validAcc(Array.from({ length: ACC_MAX }, (_, i) => `id-${i}`)).length, ACC_MAX);
  const input = ['santa-hat', 'antlers'];
  const out = validAcc(input);
  assert.notEqual(out, input, 'a copy');
  assert.deepEqual(input, ['santa-hat', 'antlers'], 'the input is not sorted in place');
  // an id this build cannot draw is still carried (a newer server, an older client)
  assert.deepEqual(validLook({ ...BASE_LOOK, acc: ['next-year-hat'] }).acc, ['next-year-hat']);
  assert.equal('acc' in normalizePlayerLook({ ...BASE_LOOK, acc: ['santa-hat'] }), false);
  assert.equal('acc' in normalizePlayerLook({ ...BASE_LOOK, acc: ['santa-hat'] }, { allowUnrOutfit: true }), false);
});

test('the claw hats: three bound keepsake hats with accessory ids of their own, colours of their own, in no pool', () => {
  assert.deepEqual(CLAW_WEAR.map((it) => [it.id, it.wearSlot, it.acc]), [
    ['wear.hat.claw-crown', 'hat', 'claw-crown'],
    ['wear.hat.claw-propeller', 'hat', 'claw-propeller'],
    ['wear.hat.claw-beret', 'hat', 'claw-beret'],
  ]);
  assert.deepEqual([...CLAW_ACC_IDS], ['claw-crown', 'claw-propeller', 'claw-beret']);
  const creator = creatorWearColors();
  const others = ITEMS.filter((it) => it.category === 'wear' && !CLAW_WEAR.includes(it));
  const otherColors = new Set(others.map((it) => it.color));
  const otherAcc = new Set(others.map((it) => it.acc).filter(Boolean));
  const seen = new Set();
  for (const it of CLAW_WEAR) {
    assert.equal(itemById(it.id), it, 'the catalogue holds the same record');
    assert.equal(ITEMS.filter((x) => x.id === it.id).length, 1);
    assert.equal(it.category, 'wear');
    assert.equal(it.stack, 1);
    assert.equal(it.tradeable, false);
    assert.equal(it.rarity, 'keepsake');
    assert.equal(isTradeable(it.id), false);
    assert.equal(bandFor(it.id), null);
    assert.equal(validPrice(it.id, 100), false);
    assert.equal(seasonPiece(it.id), null, 'not a seasonal piece');
    assert.equal(Object.hasOwn(it, 'storePrice'), false);
    assert.equal(otherColors.has(it.color), false, `${it.id}: a colour of its own`);
    assert.equal(creator.has(it.color), false, `${it.id} uses a creator colour`);
    assert.equal(seen.has(it.color), false); seen.add(it.color);
    assert.equal(otherAcc.has(it.acc), false, `${it.id}: an accessory id of its own`);
    assert.deepEqual(validAcc([it.acc]), [it.acc], 'a look can carry the id');
    assert.deepEqual(accOf([it.id]), [it.acc]);
  }
  assert.deepEqual(accOf(['wear.hat.claw-beret', 'wear.top.ugly-sweater']), ['claw-beret', 'sweater-ugly']);
  assert.deepEqual(wearItems('keepsake'), [], 'no box rarity');
  const claw = new Set(CLAW_WEAR.map((it) => it.id));
  let seed = 11;
  const rng = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed % n; };
  for (let i = 0; i < 5000; i++) {
    for (const d of rollClothingBox({ rng })) assert.equal(claw.has(d.id), false);
    for (const d of rollBookChest({ rng, need: {}, pity: null })) assert.equal(claw.has(d.id), false);
  }
  for (const week of ['2026-12-07', '2026-12-14', '2027-01-04']) for (const it of storeRack(week)) assert.equal(claw.has(it.id), false);
});
