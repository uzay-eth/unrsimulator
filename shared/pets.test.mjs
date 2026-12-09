// The Companion Pet System's shared rules (shared/pets.js; docs/designs/pets.md sections 3 and 5).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PET_DAILY_CHEST_ROLLS, PET_DAILY_DROPS_MAX, PET_DAILY_WALK_MAX_MIN, PET_DAILY_XP_CAP, PET_DROP_ITEMS, PET_DROPS,
  PET_ITEMS, PET_MAX_FRAME, PET_MAX_LEVEL, PET_MAX_TASK_WB, PET_MAX_XP, PET_MSG, PET_NAME_MAX, PET_NAME_MIN,
  PET_PROTOCOL_V, PET_REQ_PREFIX, PET_REQ_RE, PET_SHOP, PET_SPECIES, PET_SPECIES_IDS, PET_STALL_ITEMS, PET_XP_SOURCES,
  PET_XP_TABLE, checkPetNameShape, isPetKind, isPetSpecies, petBonusText, petByKind, petBySpecies, petDisplayName,
  petLevelOfXp, petShopPriceOf, petStudyXpBonus, petStudyXpBonusPct, petTaskSilverBonus, rollPetDrop, validPetReq,
} from './pets.js';

/** Deterministic PRNG (mulberry32) for the statistical drop test. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('protocol constants: version, frame cap, message names, request id shape', () => {
  assert.equal(PET_PROTOCOL_V, 1);
  assert.equal(PET_MAX_FRAME, 512);
  assert.deepEqual(PET_MSG, {
    cfg: 'pet_cfg', hello: 'pet_hello', state: 'pet_state', buy: 'pet_buy', summon: 'pet_summon',
    dismiss: 'pet_dismiss', rename: 'pet_rename', result: 'pet_result', levelup: 'pet_levelup', near: 'pet_near',
  });
  assert.equal(PET_REQ_PREFIX, 'pet:');
  assert.equal(PET_REQ_PREFIX.length + 28, 32, 'prefix + the longest req id fills the 32-char request table column');
  assert.ok(PET_REQ_RE instanceof RegExp);
  assert.ok(PET_REQ_RE.test('abcdefgh'));
  assert.ok(PET_REQ_RE.test('A'.repeat(28)));
  assert.ok(PET_REQ_RE.test('aB3_-xYz'));
  assert.ok(!PET_REQ_RE.test('a'.repeat(7)));
  assert.ok(!PET_REQ_RE.test('a'.repeat(29)));
  assert.ok(!PET_REQ_RE.test(''));
  assert.ok(!PET_REQ_RE.test('pet:abcdefgh'), 'the prefix itself is not part of the id');
  assert.ok(!PET_REQ_RE.test('has space!'));
});

test('daily caps and XP sources match the design tables', () => {
  assert.equal(PET_MAX_LEVEL, 10);
  assert.equal(PET_MAX_XP, 2920);
  assert.equal(PET_DAILY_XP_CAP, 300);
  assert.equal(PET_DAILY_WALK_MAX_MIN, 30);
  assert.equal(PET_DAILY_CHEST_ROLLS, 3);
  assert.equal(PET_DAILY_DROPS_MAX, 1);
  assert.equal(PET_MAX_TASK_WB, 4);
  assert.deepEqual(PET_XP_SOURCES, { walkMin: 4, task: 25, lesson: 35, book: 10, course: 60 });
  assert.equal(PET_NAME_MIN, 2);
  assert.equal(PET_NAME_MAX, 16);
  assert.deepEqual(PET_DROPS, {
    chest: { bighornLambPer10000: 50, ravenPer10000: 200 },
    course: { bighornLambPer10000: 300, ravenPer10000: 800 },
  });
});

test('XP table: cumulative thresholds, index = level 1..10, monotone up to PET_MAX_XP', () => {
  assert.deepEqual(PET_XP_TABLE, [0, 0, 60, 160, 310, 520, 800, 1160, 1620, 2200, 2920]);
  assert.equal(PET_XP_TABLE.length, PET_MAX_LEVEL + 1);
  assert.equal(PET_XP_TABLE[1], 0);
  assert.equal(PET_XP_TABLE[PET_MAX_LEVEL], PET_MAX_XP);
  for (let lv = 2; lv <= PET_MAX_LEVEL; lv++) {
    assert.ok(PET_XP_TABLE[lv] > PET_XP_TABLE[lv - 1], `level ${lv} costs XP`);
  }
});

test('the six species: exact records, order, item shape, bound vs tradeable and market bands', () => {
  assert.equal(PET_SPECIES.length, 6);
  assert.deepEqual(PET_SPECIES.map((p) => p.id), [
    'pet.wolf-pup', 'pet.jackrabbit', 'pet.sage-grouse', 'pet.tahoe-trout', 'pet.raven', 'pet.bighorn-lamb',
  ]);
  assert.deepEqual(PET_SPECIES[0], {
    id: 'pet.wolf-pup', species: 'wolf-pup', name: 'Wolf Pup', category: 'pet', stack: 1, rarity: 'common',
    color: 0x7b93b0, stallPrice: 250, tradeable: false, band: null, gait: 'trot',
    blurb: 'A silver-grey Nevada Wolf Pack cub that trots happily at your heel.',
  });
  assert.deepEqual(PET_SPECIES[1], {
    id: 'pet.jackrabbit', species: 'jackrabbit', name: 'Desert Jackrabbit', category: 'pet', stack: 1,
    rarity: 'common', color: 0xc9a87a, stallPrice: 320, tradeable: false, band: null, gait: 'hop',
    blurb: 'A nimble Great Basin hare with tall black-tipped ears and bouncy hops.',
  });
  assert.deepEqual(PET_SPECIES[2], {
    id: 'pet.sage-grouse', species: 'sage-grouse', name: 'Sage Grouse', category: 'pet', stack: 1, rarity: 'common',
    color: 0x8b9d77, stallPrice: 400, tradeable: false, band: null, gait: 'waddle',
    blurb: 'A proud high-desert sage grouse with a bright ruff and fanned tail.',
  });
  assert.deepEqual(PET_SPECIES[3], {
    id: 'pet.tahoe-trout', species: 'tahoe-trout', name: 'Lake Tahoe Trout', category: 'pet', stack: 1,
    rarity: 'uncommon', color: 0x3da8c4, stallPrice: 750, tradeable: true, band: { min: 200, max: 20000 },
    gait: 'float', blurb: 'A Sierra cutthroat trout swimming inside a bobbing crystal water bowl.',
  });
  assert.deepEqual(PET_SPECIES[4], {
    id: 'pet.raven', species: 'raven', name: 'Campus Raven', category: 'pet', stack: 1, rarity: 'uncommon',
    color: 0x5e5285, stallPrice: null, tradeable: true, band: { min: 200, max: 20000 }, gait: 'fly',
    blurb: 'A clever obsidian raven that glides beside your shoulder across the Quad.',
  });
  assert.deepEqual(PET_SPECIES[5], {
    id: 'pet.bighorn-lamb', species: 'bighorn-lamb', name: 'Bighorn Lamb', category: 'pet', stack: 1, rarity: 'rare',
    color: 0xdfb968, stallPrice: null, tradeable: true, band: { min: 500, max: 20000 }, gait: 'prance',
    blurb: 'A rare Nevada desert bighorn lamb with curved golden horns.',
  });
  for (const p of PET_SPECIES) {
    assert.equal(p.category, 'pet');
    assert.equal(p.stack, 1);
    assert.ok(['common', 'uncommon', 'rare'].includes(p.rarity), p.id);
    assert.ok(Number.isInteger(p.color), p.id);
    assert.equal(typeof p.blurb, 'string');
    assert.ok(p.blurb.length > 0);
  }
  // Starter species: sold at the stall, arrive bound, never tradeable, no market band.
  for (const p of PET_SPECIES.slice(0, 3)) {
    assert.ok(Number.isInteger(p.stallPrice) && p.stallPrice > 0, p.id);
    assert.equal(p.tradeable, false, p.id);
    assert.equal(p.band, null, p.id);
  }
  // Tradeable species: sealed tradeable with a market band; trout is also sold at the stall, the drops are not.
  for (const p of PET_SPECIES.slice(3)) {
    assert.equal(p.tradeable, true, p.id);
    assert.ok(p.band && p.band.max <= 20000, p.id);
  }
  assert.equal(PET_SPECIES[3].stallPrice, 750);
  assert.equal(PET_SPECIES[4].stallPrice, null);
  assert.equal(PET_SPECIES[5].stallPrice, null);
  assert.deepEqual(PET_SPECIES[4].band, { min: 200, max: 20000 });
  assert.deepEqual(PET_SPECIES[5].band, { min: 500, max: 20000 });
  // Total stall sink: one of each stall species mints 0 WB.
  assert.equal(PET_STALL_ITEMS.reduce((s, p) => s + p.stallPrice, 0), 1720);
});

test('derived catalogues: PET_ITEMS, PET_STALL_ITEMS, PET_DROP_ITEMS, PET_SPECIES_IDS', () => {
  assert.equal(PET_ITEMS, PET_SPECIES, 'the economy catalogue is the species list itself');
  assert.deepEqual(PET_STALL_ITEMS.map((p) => p.id), ['pet.wolf-pup', 'pet.jackrabbit', 'pet.sage-grouse', 'pet.tahoe-trout']);
  for (let i = 1; i < PET_STALL_ITEMS.length; i++) {
    assert.ok(PET_STALL_ITEMS[i].stallPrice > PET_STALL_ITEMS[i - 1].stallPrice, 'sorted by stallPrice ascending');
  }
  assert.deepEqual(PET_DROP_ITEMS.map((p) => p.id), ['pet.raven', 'pet.bighorn-lamb']);
  assert.deepEqual(PET_SPECIES_IDS, PET_SPECIES.map((p) => p.id));
  for (const id of PET_SPECIES_IDS) assert.ok(id.startsWith('pet.'));
});

test('the Pet Stall places: Quad Market 14 m on foot, Joe bookstore counter 40 m', () => {
  assert.equal(PET_SHOP.name, 'Pet Stall');
  assert.deepEqual(PET_SHOP.places, [
    { id: 'quad', place: 'The Quad', r: 14, label: 'the Quad Market' },
    { id: 'joe', place: 'Joe Crowley Student Union', r: 40, label: 'the Joe bookstore counter', pin: 'Bookstore counter' },
  ]);
});

test('every exported constant and catalogue is deeply frozen', () => {
  const frozen = [
    PET_MSG, PET_XP_TABLE, PET_XP_SOURCES, PET_DROPS, PET_DROPS.chest, PET_DROPS.course, PET_SPECIES,
    PET_ITEMS, PET_STALL_ITEMS, PET_DROP_ITEMS, PET_SPECIES_IDS, PET_SHOP, PET_SHOP.places,
    ...PET_SPECIES, ...PET_SPECIES.map((p) => p.band).filter(Boolean), ...PET_SHOP.places,
  ];
  for (const f of frozen) assert.ok(Object.isFrozen(f), 'frozen');
  assert.throws(() => { PET_SPECIES[0].name = 'X'; }, TypeError);
  assert.throws(() => { PET_SPECIES.push({}); }, TypeError);
  assert.throws(() => { PET_MSG.cfg = 'x'; }, TypeError);
  assert.throws(() => { PET_XP_TABLE[3] = 1; }, TypeError);
  assert.throws(() => { PET_SPECIES[3].band.min = 1; }, TypeError);
  assert.throws(() => { PET_SHOP.places[0].r = 1; }, TypeError);
  assert.equal(PET_SPECIES[0].name, 'Wolf Pup', 'the failed mutation changed nothing');
});

test('lookups: petByKind / petBySpecies / isPetKind / isPetSpecies / petShopPriceOf', () => {
  assert.equal(petByKind('pet.wolf-pup'), PET_SPECIES[0]);
  assert.equal(petByKind('pet.bighorn-lamb'), PET_SPECIES[5]);
  assert.equal(petByKind('wolf-pup'), null, 'a species id is not a kind');
  assert.equal(petByKind('pet.ravenx'), null);
  assert.equal(petByKind(''), null);
  assert.equal(petByKind(null), null);
  assert.equal(petByKind(undefined), null);
  assert.equal(petByKind(42), null);
  assert.equal(petBySpecies('wolf-pup'), PET_SPECIES[0]);
  assert.equal(petBySpecies('bighorn-lamb'), PET_SPECIES[5]);
  assert.equal(petBySpecies('pet.wolf-pup'), null, 'a kind is not a species');
  assert.equal(petBySpecies('dragon'), null);
  assert.equal(petBySpecies(null), null);
  assert.ok(isPetKind('pet.tahoe-trout'));
  assert.ok(!isPetKind('tahoe-trout'));
  assert.ok(!isPetKind('wear.hat.santa-hat'));
  assert.ok(isPetSpecies('raven'));
  assert.ok(!isPetSpecies('pet.raven'));
  assert.equal(petShopPriceOf('pet.wolf-pup'), 250);
  assert.equal(petShopPriceOf('pet.jackrabbit'), 320);
  assert.equal(petShopPriceOf('pet.sage-grouse'), 400);
  assert.equal(petShopPriceOf('pet.tahoe-trout'), 750);
  assert.equal(petShopPriceOf('pet.raven'), null, 'drop-only');
  assert.equal(petShopPriceOf('pet.bighorn-lamb'), null, 'drop-only');
  assert.equal(petShopPriceOf('wolf-pup'), null);
  assert.equal(petShopPriceOf('nope'), null);
  assert.equal(petShopPriceOf(undefined), null);
});

test('petLevelOfXp: every level boundary 1..10, both sides of each threshold', () => {
  for (let lv = 1; lv <= PET_MAX_LEVEL; lv++) {
    const at = petLevelOfXp(PET_XP_TABLE[lv]);
    assert.equal(at.level, lv, `xp=${PET_XP_TABLE[lv]} is exactly Lv ${lv}`);
    assert.equal(at.xp, PET_XP_TABLE[lv]);
    assert.equal(at.curLevelXp, PET_XP_TABLE[lv]);
    assert.equal(at.max, lv === PET_MAX_LEVEL);
    if (lv < PET_MAX_LEVEL) {
      assert.equal(at.nextLevelXp, PET_XP_TABLE[lv + 1]);
      assert.equal(at.intoLevel, 0);
      assert.equal(at.needForNext, PET_XP_TABLE[lv + 1] - PET_XP_TABLE[lv]);
      const justBelow = petLevelOfXp(PET_XP_TABLE[lv + 1] - 1);
      assert.equal(justBelow.level, lv, `xp=${PET_XP_TABLE[lv + 1] - 1} is still Lv ${lv}`);
      assert.equal(justBelow.intoLevel, PET_XP_TABLE[lv + 1] - 1 - PET_XP_TABLE[lv]);
      assert.equal(justBelow.needForNext, PET_XP_TABLE[lv + 1] - PET_XP_TABLE[lv]);
    }
  }
});

test('petLevelOfXp: exact return shapes at the edges and inside levels', () => {
  assert.deepEqual(petLevelOfXp(0), {
    level: 1, xp: 0, curLevelXp: 0, nextLevelXp: 60, intoLevel: 0, needForNext: 60, max: false,
  });
  assert.deepEqual(petLevelOfXp(60), {
    level: 2, xp: 60, curLevelXp: 60, nextLevelXp: 160, intoLevel: 0, needForNext: 100, max: false,
  });
  const mid = petLevelOfXp(100);
  assert.deepEqual(mid, {
    level: 2, xp: 100, curLevelXp: 60, nextLevelXp: 160, intoLevel: 40, needForNext: 100, max: false,
  });
  assert.deepEqual(petLevelOfXp(2919), {
    level: 9, xp: 2919, curLevelXp: 2200, nextLevelXp: 2920, intoLevel: 719, needForNext: 720, max: false,
  });
  assert.deepEqual(petLevelOfXp(2920), {
    level: 10, xp: 2920, curLevelXp: 2920, nextLevelXp: PET_MAX_XP, intoLevel: 0, needForNext: 0, max: true,
  });
});

test('petLevelOfXp: negative, NaN, infinities and overflow clamp', () => {
  for (const bad of [-1, -100, NaN, Infinity, -Infinity, undefined, null, '60']) {
    const r = petLevelOfXp(bad);
    assert.equal(r.level, 1, `xp=${String(bad)} clamps to 0 -> Lv 1`);
    assert.equal(r.xp, 0);
    assert.equal(r.max, false);
  }
  for (const big of [2921, 100000, 1e12]) {
    const r = petLevelOfXp(big);
    assert.equal(r.level, PET_MAX_LEVEL, `xp=${big} clamps to PET_MAX_XP`);
    assert.equal(r.xp, PET_MAX_XP);
    assert.equal(r.max, true);
    assert.equal(r.nextLevelXp, PET_MAX_XP);
    assert.equal(r.intoLevel, 0);
    assert.equal(r.needForNext, 0);
  }
});

test('petTaskSilverBonus: 0 below Lv 1, then 1/2/3/4 by band, capped at Lv 10+', () => {
  for (const lv of [-5, 0, 0.5, NaN]) assert.equal(petTaskSilverBonus(lv), 0, `level ${lv}`);
  for (const lv of [1, 2, 3, 4]) assert.equal(petTaskSilverBonus(lv), 1, `level ${lv}`);
  for (const lv of [5, 6, 7]) assert.equal(petTaskSilverBonus(lv), 2, `level ${lv}`);
  for (const lv of [8, 9]) assert.equal(petTaskSilverBonus(lv), 3, `level ${lv}`);
  for (const lv of [10, 11, 100]) assert.equal(petTaskSilverBonus(lv), 4, `level ${lv}`);
});

test('petStudyXpBonusPct: 0 below Lv 1, +L%, hard cap at +10%', () => {
  for (const lv of [-1, 0, NaN]) assert.equal(petStudyXpBonusPct(lv), 0, `level ${lv}`);
  for (let lv = 1; lv <= 9; lv++) assert.equal(petStudyXpBonusPct(lv), lv, `level ${lv}`);
  assert.equal(petStudyXpBonusPct(10), 10);
  assert.equal(petStudyXpBonusPct(50), 10, 'capped');
});

test('petStudyXpBonus: 0 for level/base edge cases, else ceil(base*L/100) with a +1 floor', () => {
  assert.equal(petStudyXpBonus(0, 20), 0);
  assert.equal(petStudyXpBonus(-3, 20), 0);
  assert.equal(petStudyXpBonus(NaN, 20), 0);
  assert.equal(petStudyXpBonus(5, 0), 0);
  assert.equal(petStudyXpBonus(5, -10), 0);
  assert.equal(petStudyXpBonus(5, NaN), 0);
  assert.equal(petStudyXpBonus(1, 20), 1, 'ceil(20*1/100) = 1');
  assert.equal(petStudyXpBonus(3, 10), 1, 'ceil(10*3/100) = 1, the +1 floor holds');
  assert.equal(petStudyXpBonus(1, 1), 1, 'tiny base still gets the +1 minimum');
  assert.equal(petStudyXpBonus(5, 25), 2, 'ceil(25*5/100) = 2');
  assert.equal(petStudyXpBonus(10, 20), 2, 'ceil(20*10/100) = 2');
  assert.equal(petStudyXpBonus(10, 25), 3, 'ceil(25*10/100) = 3');
  assert.equal(petStudyXpBonus(7, 20.9), 2, 'base is floored first: ceil(20*7/100) = 2');
});

test('petBonusText: empty below Lv 1, exact strings per band', () => {
  assert.equal(petBonusText(0), '');
  assert.equal(petBonusText(-2), '');
  assert.equal(petBonusText(NaN), '');
  assert.equal(petBonusText(1), '+1 WB on daily study tasks · +1% study XP (min +1)');
  assert.equal(petBonusText(4), '+1 WB on daily study tasks · +4% study XP (min +1)');
  assert.equal(petBonusText(5), '+2 WB on daily study tasks · +5% study XP (min +1)');
  assert.equal(petBonusText(8), '+3 WB on daily study tasks · +8% study XP (min +1)');
  assert.equal(petBonusText(10), '+4 WB on daily study tasks · +10% study XP (min +1)');
  assert.equal(petBonusText(99), '+4 WB on daily study tasks · +10% study XP (min +1)');
});

test('petDisplayName: trimmed custom name wins, else species name, else fallback', () => {
  assert.equal(petDisplayName('pet.wolf-pup', 'Luna'), 'Luna');
  assert.equal(petDisplayName('pet.wolf-pup', '  Luna  '), 'Luna', 'custom name is trimmed');
  assert.equal(petDisplayName('pet.wolf-pup', ''), 'Wolf Pup');
  assert.equal(petDisplayName('pet.wolf-pup', '   '), 'Wolf Pup');
  assert.equal(petDisplayName('pet.wolf-pup', null), 'Wolf Pup');
  assert.equal(petDisplayName('pet.wolf-pup', undefined), 'Wolf Pup');
  assert.equal(petDisplayName('pet.wolf-pup', 42), 'Wolf Pup');
  assert.equal(petDisplayName('wolf-pup', null), 'Wolf Pup', 'a species id also resolves');
  assert.equal(petDisplayName('pet.bighorn-lamb', 'Wooliam'), 'Wooliam');
  assert.equal(petDisplayName('pet.bighorn-lamb', ''), 'Bighorn Lamb');
  assert.equal(petDisplayName('nope', 'Buddy'), 'Buddy', 'a custom name still shows for an unknown kind');
  assert.equal(petDisplayName('nope', ''), 'Companion Pet');
  assert.equal(petDisplayName(null, null), 'Companion Pet');
});

test('rollPetDrop: exact boundary rolls for chest and course', () => {
  const roll = (r) => () => r;
  // Chest: lamb < 50, raven < 250.
  assert.equal(rollPetDrop(roll(0), 'chest'), 'pet.bighorn-lamb');
  assert.equal(rollPetDrop(roll(49), 'chest'), 'pet.bighorn-lamb');
  assert.equal(rollPetDrop(roll(50), 'chest'), 'pet.raven');
  assert.equal(rollPetDrop(roll(249), 'chest'), 'pet.raven');
  assert.equal(rollPetDrop(roll(250), 'chest'), null);
  assert.equal(rollPetDrop(roll(9999), 'chest'), null);
  // Course: lamb < 300, raven < 1100.
  assert.equal(rollPetDrop(roll(0), 'course'), 'pet.bighorn-lamb');
  assert.equal(rollPetDrop(roll(299), 'course'), 'pet.bighorn-lamb');
  assert.equal(rollPetDrop(roll(300), 'course'), 'pet.raven');
  assert.equal(rollPetDrop(roll(1099), 'course'), 'pet.raven');
  assert.equal(rollPetDrop(roll(1100), 'course'), null);
  assert.equal(rollPetDrop(roll(9999), 'course'), null);
});

test('rollPetDrop: one rng(10000) call per roll, null for unknown source or non-function rng', () => {
  let calls = 0;
  const counting = (n) => { calls++; assert.equal(n, 10000); return 0; };
  assert.equal(rollPetDrop(counting, 'chest'), 'pet.bighorn-lamb');
  assert.equal(calls, 1, 'exactly one roll');
  assert.equal(rollPetDrop(counting, 'course'), 'pet.bighorn-lamb');
  assert.equal(calls, 2);
  assert.equal(rollPetDrop(roll0, 'unknown'), null);
  assert.equal(rollPetDrop(roll0, ''), null);
  assert.equal(rollPetDrop(roll0, undefined), null);
  assert.equal(rollPetDrop(null, 'chest'), null);
  assert.equal(rollPetDrop(undefined, 'chest'), null);
  assert.equal(rollPetDrop(42, 'chest'), null);
  assert.equal(rollPetDrop('x', 'chest'), null);
  function roll0() { return 0; }
});

test('rollPetDrop: statistical distribution over 200k seeded rolls per source', () => {
  const N = 200000;
  for (const [source, lamb, raven] of [['chest', 50, 200], ['course', 300, 800]]) {
    const rand = mulberry32(0x9e3779b9);
    let lambs = 0, ravens = 0;
    for (let i = 0; i < N; i++) {
      const r = rollPetDrop(() => Math.floor(rand() * 10000), source);
      if (r === 'pet.bighorn-lamb') lambs++;
      else if (r === 'pet.raven') ravens++;
    }
    const lambP = lambs / N, ravenP = ravens / N;
    assert.ok(Math.abs(lambP - lamb / 10000) < 0.001, `${source} lamb ${lambP} ~ ${lamb / 10000}`);
    assert.ok(Math.abs(ravenP - raven / 10000) < 0.001, `${source} raven ${ravenP} ~ ${raven / 10000}`);
    assert.ok(Math.abs(lambP + ravenP - (lamb + raven) / 10000) < 0.0015, `${source} total`);
  }
});

test('checkPetNameShape: accept names within 2..16 code points, with the normalized name returned', () => {
  assert.deepEqual(checkPetNameShape('Luna'), { ok: true, name: 'Luna' });
  assert.deepEqual(checkPetNameShape('  Silver Fox  '), { ok: true, name: 'Silver Fox' });
  assert.deepEqual(checkPetNameShape('Wolfie-2'), { ok: true, name: 'Wolfie-2' });
  assert.deepEqual(checkPetNameShape('a'.repeat(16)), { ok: true, name: 'a'.repeat(16) }, '16 code points accepted');
  assert.deepEqual(checkPetNameShape('ANCHOVETA-123456'), { ok: true, name: 'ANCHOVETA-123456' }, 'exactly 16 code points');
  assert.deepEqual(checkPetNameShape('Luna\t'), { ok: true, name: 'Luna' }, 'control chars are stripped by normalization');
  assert.deepEqual(checkPetNameShape('Luna'), { ok: true, name: 'Luna' });
});

test('checkPetNameShape: rejects 17+ code points with code long, and keeps the other shape codes', () => {
  assert.deepEqual(checkPetNameShape('a'.repeat(17)), { ok: false, code: 'long' }, '17 code points rejected');
  assert.deepEqual(checkPetNameShape('a'.repeat(100)), { ok: false, code: 'long' }, 'raw over the name raw cap still reports long');
  assert.deepEqual(checkPetNameShape('AAAAAAAAAAAAAAAAx'), { ok: false, code: 'long' }, '16 letters + digit = 17 code points');
  assert.deepEqual(checkPetNameShape('A'), { ok: false, code: 'too_short' });
  assert.deepEqual(checkPetNameShape(''), { ok: false, code: 'too_short' });
  assert.deepEqual(checkPetNameShape('A1'), { ok: false, code: 'letters' }, 'at least two letters');
  assert.deepEqual(checkPetNameShape('AbcД'), { ok: false, code: 'chars' }, 'mixed Latin+Cyrillic scripts');
  assert.deepEqual(checkPetNameShape('Luna!'), { ok: false, code: 'chars' });
  assert.deepEqual(checkPetNameShape('-Luna'), { ok: false, code: 'chars' }, 'separator at the start');
  assert.deepEqual(checkPetNameShape('Luna-'), { ok: false, code: 'chars' }, 'separator at the end');
  assert.deepEqual(checkPetNameShape('Lu  na--x'), { ok: false, code: 'chars' }, 'consecutive separators');
  assert.deepEqual(checkPetNameShape('Luna😀'), { ok: false, code: 'chars' }, 'emoji are not letters');
  assert.deepEqual(checkPetNameShape(42), { ok: false, code: 'invalid' });
  assert.deepEqual(checkPetNameShape(null), { ok: false, code: 'invalid' });
  assert.deepEqual(checkPetNameShape(undefined), { ok: false, code: 'invalid' });
});

test('validPetReq: 8..28 of [A-Za-z0-9_-] only', () => {
  assert.ok(validPetReq('abcdefgh'));
  assert.ok(validPetReq('A'.repeat(28)));
  assert.ok(validPetReq('aB_9-zZw'));
  assert.ok(!validPetReq('a'.repeat(7)));
  assert.ok(!validPetReq('a'.repeat(29)));
  assert.ok(!validPetReq(''));
  assert.ok(!validPetReq('pet:abcdefgh'));
  assert.ok(!validPetReq('has space'));
  assert.ok(!validPetReq('dot.dot1'));
  assert.ok(!validPetReq(null));
  assert.ok(!validPetReq(undefined));
  assert.ok(!validPetReq(12345678));
  assert.ok(!validPetReq({}));
});
