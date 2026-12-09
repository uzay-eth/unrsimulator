import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { COURSES, DEPARTMENTS, DEPARTMENT_IDS, renoDayKey } from './academics.js';
import {
  ITEMS,
  itemById,
  isItemId,
  bookIdFor,
  BOOK_COUNT_WEIGHTS,
  NEED_SHARE_PERMILLE,
  CLOTHING_BONUS,
  BOX_RARITY_WEIGHTS,
  wearItems,
  TASK_POOLS,
  computeNeed,
  rollBookChest,
  rollClothingBox,
  listingFee,
  salesTax,
  sellerNet,
  validPrice,
  nextTasks,
  OPEN_TASKS,
  PASS_CAP,
  BOOK_KIND_COUNT,
  TASK_MIN_GAP_MS,
  TASK_BONUS_PER_DAY,
  SESSION_CHEST,
  TASK_REWARD,
  storeRack,
  renoWeekKey,
  formatMoney,
  formatSilver,
  MONEY_NAME,
  MONEY_SHORT,
  OWNER_ANSWERS,
  hash32,
  BAG_COLS,
  BAG_ROWS,
  SLOTS_PER_PAGE,
} from './econ.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng(n) {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}

function creatorWearColors() {
  const avatar = readFileSync(new URL('../src/avatar/index.js', import.meta.url), 'utf8');
  const paletteSrc = readFileSync(new URL('../src/atmosphere/palette.js', import.meta.url), 'utf8');
  const palette = {};
  for (const match of paletteSrc.matchAll(/(\w+):\s*(0x[0-9a-fA-F]+)/g)) {
    palette[match[1]] = Number.parseInt(match[2], 16);
  }
  assert.equal(palette.unrBlue, 0x003366);
  assert.equal(palette.unrSilver, 0xa8aeb5);
  const colors = new Set();
  for (const key of ['top', 'bottom', 'shoes']) {
    const match = avatar.match(new RegExp(`${key}:\\s*\\[([^\\]]*)\\]`));
    assert.ok(match, `LOOK_OPTIONS.${key} not found`);
    const found = [];
    for (const part of match[1].split(',')) {
      const named = part.match(/PALETTE\.(\w+)/);
      const hex = part.match(/0x[0-9a-fA-F]+/);
      if (named) {
        assert.ok(Object.hasOwn(palette, named[1]), named[1]);
        found.push(palette[named[1]]);
      } else if (hex) {
        found.push(Number.parseInt(hex[0], 16));
      }
    }
    assert.ok(found.length >= 6, `${key} parsed ${found.length}`);
    for (const color of found) colors.add(color);
  }
  assert.ok(colors.has(0x003366));
  assert.ok(colors.has(0xa8aeb5));
  return colors;
}

test('catalogue ids are unique; department books match the nine departments', () => {
  const ids = ITEMS.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length);
  const books = ITEMS.filter((item) => item.category === 'book' && !item.courseId);
  assert.equal(books.length, 9);
  assert.equal(DEPARTMENT_IDS.length, 9);
  for (const dept of DEPARTMENTS) {
    const item = itemById(bookIdFor(dept.id));
    assert.ok(item);
    assert.equal(item.name, `${dept.short} Skill Book`);
    assert.equal(item.stack, 50);
    assert.equal(item.tradeable, true);
    assert.equal(item.deptId, dept.id);
    assert.deepEqual(item.band, { min: 10, max: 400 });
    assert.equal(isItemId(item.id), true);
  }
  assert.equal(itemById('chest.book').name, 'Book Chest');
  assert.equal(itemById('chest.book').tradeable, false);
  assert.equal(itemById('box.wear').name, 'Clothing Box');
  assert.equal(isItemId('nope'), false);
});

test('spec D6: exactly one book kind per catalogue department, and PASS_CAP from the catalogue', () => {
  // Fails loudly when the catalogue's department set and the book kinds differ (CLASS PR 3 adds courses, not kinds).
  const bookDepts = ITEMS.filter((item) => item.category === 'book' && !item.courseId).map((item) => item.deptId).sort();
  const catalogueDepts = [...new Set([...DEPARTMENTS.map((d) => d.id), ...COURSES.map((c) => c.deptId)])].sort();
  assert.deepEqual(bookDepts, catalogueDepts, 'book kinds must match the catalogue departments one to one');
  assert.equal(BOOK_KIND_COUNT, DEPARTMENTS.length);
  assert.equal(BOOK_KIND_COUNT, 9);
  assert.equal(PASS_CAP, Math.max(...COURSES.map((c) => c.sessionsRequired)));
});

test('spec D1-D3 constants: rolling tasks, the 20 s gap, the daily bonus, one chest per session', () => {
  assert.equal(OPEN_TASKS, 3);
  assert.equal(TASK_MIN_GAP_MS, 20000);
  assert.equal(TASK_BONUS_PER_DAY, 3);
  assert.deepEqual({ ...SESSION_CHEST }, { chests: 1 });
  assert.equal(TASK_REWARD.chests, 1);
  assert.equal(TASK_REWARD.silver, 25);
  assert.equal(TASK_REWARD.xp, 20);
});

test('eighteen wear pieces, stated split, colours distinct and outside the creator', () => {
  // the base pieces; seasonal (shared/econ-season.js), exclusive UNR pieces (shared/econ-unr.js), claw keepsake
  // hats (shared/quadfun.js) and the Golem's event-only drops (shared/golem.js) have their own tests
  const wear = ITEMS.filter((item) => item.category === 'wear' && !item.season && item.rarity !== 'exclusive' && item.rarity !== 'keepsake' && !item.eventOnly);
  assert.equal(wear.length, 18);
  const bySlot = { top: [], bottom: [], shoes: [] };
  for (const item of wear) bySlot[item.wearSlot].push(item);
  assert.equal(bySlot.top.length, 8);
  assert.equal(bySlot.bottom.length, 5);
  assert.equal(bySlot.shoes.length, 5);
  const rarityCount = (list, rarity) => list.filter((item) => item.rarity === rarity).length;
  assert.equal(rarityCount(bySlot.top, 'common'), 4);
  assert.equal(rarityCount(bySlot.top, 'uncommon'), 3);
  assert.equal(rarityCount(bySlot.top, 'rare'), 1);
  assert.equal(rarityCount(bySlot.bottom, 'common'), 3);
  assert.equal(rarityCount(bySlot.bottom, 'uncommon'), 1);
  assert.equal(rarityCount(bySlot.bottom, 'rare'), 1);
  assert.equal(rarityCount(bySlot.shoes, 'common'), 3);
  assert.equal(rarityCount(bySlot.shoes, 'uncommon'), 1);
  assert.equal(rarityCount(bySlot.shoes, 'rare'), 1);
  assert.deepEqual(wearItems('common').map((item) => item.rarity), Array(10).fill('common'));
  const creator = creatorWearColors();
  const seen = new Set();
  for (const item of wear) {
    assert.equal(item.stack, 1);
    assert.equal(item.tradeable, true);
    assert.equal(typeof item.color, 'number');
    assert.ok(item.color >= 0 && item.color <= 0xffffff);
    assert.equal(seen.has(item.color), false, item.id);
    seen.add(item.color);
    assert.equal(creator.has(item.color), false, `${item.id} uses a creator colour`);
    if (item.rarity === 'common') {
      assert.equal(Number.isInteger(item.storePrice), true);
      assert.ok(item.storePrice >= 120 && item.storePrice <= 300);
      assert.deepEqual(item.band, { min: 50, max: 1000 });
    } else {
      assert.equal(Object.hasOwn(item, 'storePrice'), false);
    }
    if (item.rarity === 'uncommon') assert.deepEqual(item.band, { min: 100, max: 5000 });
    if (item.rarity === 'rare') assert.deepEqual(item.band, { min: 200, max: 20000 });
  }
});

test('study-task places exist in world.json and texts name them', () => {
  const world = JSON.parse(readFileSync(new URL('../public/data/world.json', import.meta.url), 'utf8'));
  const names = new Set(world.places.map((place) => place.name));
  assert.deepEqual(Object.keys(TASK_POOLS), [...DEPARTMENT_IDS]);
  for (const deptId of DEPARTMENT_IDS) {
    const pool = TASK_POOLS[deptId];
    assert.equal(pool.length, 5, deptId);
    const places = new Set();
    for (const task of pool) {
      assert.equal(task.r, 30);
      assert.equal(names.has(task.place), true, task.place);
      assert.equal(places.has(task.place), false, task.place);
      places.add(task.place);
      assert.ok(task.text.length < 70, `${task.text} (${task.text.length})`);
      assert.equal(task.text.includes(task.place), true, task.text);
    }
  }
});

test('computeNeed weights sessions still short, and pity follows the server\'s attendable answer (spec D4)', () => {
  assert.deepEqual(computeNeed({ enrolled: [], passes: {}, books: {} }), { need: {}, pity: null });

  const grandfathered = computeNeed({
    enrolled: [{ courseId: 'cse-1', deptId: 'cse', sessionsLeft: 4, grandfathered: true, attendable: true }],
    passes: {},
    books: {},
  });
  assert.deepEqual(grandfathered, { need: {}, pity: null });

  // cse is not attendable now (YEAR said no), math is: pity goes to math even though cse has a book.
  const notNow = computeNeed({
    enrolled: [
      { courseId: 'cse-1', deptId: 'cse', sessionsLeft: 4, grandfathered: false, attendable: false },
      { courseId: 'math-1', deptId: 'math', sessionsLeft: 3, grandfathered: false, attendable: true },
    ],
    passes: {},
    books: { cse: 1 },
  });
  assert.deepEqual(notNow.need, { cse: 3, math: 3 });
  assert.deepEqual(notNow.pity, { math: 3 });

  const supplied = computeNeed({
    enrolled: [{ courseId: 'math-1', deptId: 'math', sessionsLeft: 3, grandfathered: false, attendable: true }],
    passes: {},
    books: { math: 1 },
  });
  assert.deepEqual(supplied.need, { math: 2 });
  assert.equal(supplied.pity, null);

  // No field (YEAR could not answer): attendable. No day inputs exist any more.
  const unknown = computeNeed({
    enrolled: [
      { courseId: 'cse-1', deptId: 'cse', sessionsLeft: 2, grandfathered: false },
      { courseId: 'math-1', deptId: 'math', sessionsLeft: 4, grandfathered: false },
    ],
    passes: {},
    books: {},
    todaySessions: 99,
    maxDaily: 2,
  });
  assert.deepEqual(unknown.pity, { cse: 2, math: 4 });

  // Nothing attendable now: the fallback uses every open course.
  const fallback = computeNeed({
    enrolled: [
      { courseId: 'cse-1', deptId: 'cse', sessionsLeft: 2, grandfathered: false, attendable: false },
      { courseId: 'math-1', deptId: 'math', sessionsLeft: 4, grandfathered: false, attendable: false },
    ],
    passes: {},
    books: {},
  });
  assert.deepEqual(fallback.pity, { cse: 2, math: 4 });

  const fallbackBlocked = computeNeed({
    enrolled: [{ courseId: 'cse-1', deptId: 'cse', sessionsLeft: 2, grandfathered: false, attendable: false }],
    passes: { cse: 1 },
    books: {},
  });
  assert.deepEqual(fallbackBlocked.need, { cse: 1 });
  assert.equal(fallbackBlocked.pity, null);
});

test('rollBookChest matches the published draw rates over 100000 chests', () => {
  const rng = mulberry32(0xec0b);
  const draws = 100000;
  let books = 0;
  let rare = 0;
  let uncommon = 0;
  const rareIds = new Set(wearItems('rare').map((item) => item.id));
  const uncommonIds = new Set(wearItems('uncommon').map((item) => item.id));
  for (let i = 0; i < draws; i++) {
    const drop = rollBookChest({ rng, need: { cse: 4, math: 2 }, pity: null });
    for (const row of drop) {
      if (row.id.startsWith('book.')) books += row.qty;
      if (rareIds.has(row.id)) rare += row.qty;
      if (uncommonIds.has(row.id)) uncommon += row.qty;
    }
  }
  const mean = books / draws;
  const rareRate = rare / draws;
  const uncommonRate = uncommon / draws;
  assert.ok(Math.abs(mean - 3.0) <= 0.02, `mean books ${mean}`);
  assert.ok(Math.abs(rareRate - 0.005) <= 0.001, `rare ${rareRate}`);
  assert.ok(Math.abs(uncommonRate - 0.04) <= 0.003, `uncommon ${uncommonRate}`);
});

test('pity always makes the first book a pity department', () => {
  const pityDepts = new Set(['nursing', 'journalism']);
  const rng = mulberry32(0x0b17);
  for (let i = 0; i < 2000; i++) {
    const drop = rollBookChest({
      rng,
      need: { cse: 4, math: 4 },
      pity: { nursing: 2, journalism: 3 },
    });
    const bookRows = drop.filter((row) => row.id.startsWith('book.'));
    const qty = bookRows.reduce((sum, row) => sum + row.qty, 0);
    const pityQty = bookRows
      .filter((row) => pityDepts.has(row.id.slice('book.'.length)))
      .reduce((sum, row) => sum + row.qty, 0);
    assert.ok(pityQty >= 1);
    if (qty === 1) assert.equal(pityQty, 1);
  }

  const scripted = (n) => {
    if (n === 100) return 90;
    if (n === 1000) return 999;
    if (n === 9) return 1;
    if (n === 10000) return 9999;
    return 0;
  };
  assert.deepEqual(rollBookChest({ rng: scripted, need: { math: 5 }, pity: { econ: 2 } }), [
    { id: 'book.econ', qty: 1 },
    { id: 'book.math', qty: 3 },
  ]);

  const boundaries = (clothingRoll) => (n) => (n === 10000 ? clothingRoll : 0);
  const rare0 = wearItems('rare')[0];
  const uncommon0 = wearItems('uncommon')[0];
  assert.deepEqual(rollBookChest({ rng: boundaries(0), need: {}, pity: null }), [
    { id: 'book.cse', qty: 2 },
    { id: rare0.id, qty: 1 },
  ]);
  assert.deepEqual(rollBookChest({ rng: boundaries(49), need: {}, pity: null }), [
    { id: 'book.cse', qty: 2 },
    { id: rare0.id, qty: 1 },
  ]);
  assert.deepEqual(rollBookChest({ rng: boundaries(50), need: {}, pity: null }), [
    { id: 'book.cse', qty: 2 },
    { id: uncommon0.id, qty: 1 },
  ]);
  assert.deepEqual(rollBookChest({ rng: boundaries(449), need: {}, pity: null }), [
    { id: 'book.cse', qty: 2 },
    { id: uncommon0.id, qty: 1 },
  ]);
  assert.deepEqual(rollBookChest({ rng: boundaries(450), need: {}, pity: null }), [
    { id: 'book.cse', qty: 2 },
  ]);
});

test('rollClothingBox rarity shares stay within one percent', () => {
  const rng = mulberry32(0xc107);
  const draws = 100000;
  const counts = { common: 0, uncommon: 0, rare: 0 };
  const byId = new Map(wearItems().map((item) => [item.id, item]));
  for (let i = 0; i < draws; i++) {
    const drop = rollClothingBox({ rng });
    assert.equal(drop.length, 1);
    assert.equal(drop[0].qty, 1);
    counts[byId.get(drop[0].id).rarity] += 1;
  }
  assert.ok(Math.abs(counts.common / draws - 0.7) <= 0.01, counts.common / draws);
  assert.ok(Math.abs(counts.uncommon / draws - 0.25) <= 0.01, counts.uncommon / draws);
  assert.ok(Math.abs(counts.rare / draws - 0.05) <= 0.01, counts.rare / draws);
  assert.deepEqual(BOOK_COUNT_WEIGHTS.map((pair) => [...pair]), [[2, 30], [3, 40], [4, 30]]);
  assert.equal(NEED_SHARE_PERMILLE, 800);
  assert.deepEqual(CLOTHING_BONUS, { rarePer10000: 50, uncommonPer10000: 400 });
  assert.deepEqual(BOX_RARITY_WEIGHTS.map((pair) => [...pair]), [['common', 70], ['uncommon', 25], ['rare', 5]]);
});

test('listing fee, sales tax, and seller net use integer ceil', () => {
  assert.equal(listingFee(1, 10), 1);
  assert.equal(salesTax(1, 10), 1);
  assert.equal(sellerNet(1, 10), 9);
  assert.equal(2 * 19, 38);
  assert.equal(salesTax(2, 19), 4);
  assert.equal(sellerNet(2, 19), 34);
  assert.equal(listingFee(1, 101), 2);
});

test('validPrice stays inside the tradeable band', () => {
  assert.equal(validPrice('book.cse', 10), true);
  assert.equal(validPrice('book.cse', 400), true);
  assert.equal(validPrice('book.cse', 9), false);
  assert.equal(validPrice('book.cse', 401), false);
  assert.equal(validPrice('book.cse', 10.5), false);
  assert.equal(validPrice('chest.book', 10), false);
  const common = wearItems('common')[0];
  const rare = wearItems('rare')[0];
  assert.equal(validPrice(common.id, 50), true);
  assert.equal(validPrice(common.id, 1000), true);
  assert.equal(validPrice(common.id, 49), false);
  assert.equal(validPrice(rare.id, 200), true);
  assert.equal(validPrice(rare.id, 20000), true);
  assert.equal(validPrice(rare.id, 199), false);
});

test('nextTasks (spec D1): deterministic from holder and seq, round-robin over departments, no repeated open place', () => {
  const input = { holderId: 7, seq: 0, deptIds: ['geology'] };
  const first = nextTasks(input);
  assert.deepEqual(nextTasks(input), first);
  assert.equal(first.length, OPEN_TASKS);
  assert.deepEqual(first.map((t) => t.seq), [1, 2, 3]);
  assert.equal(new Set(first.map((task) => task.place)).size, 3);
  for (const task of first) {
    assert.equal(task.deptId, 'geology');
    assert.equal(task.r, 30);
    assert.equal(task.text.includes(task.place), true);
    assert.match(task.defId, /^geology:\d+$/);
  }

  // A refill after a claim: the next seq, never the place of a task still open.
  const open = first.slice(1);
  const [refill] = nextTasks({ holderId: 7, seq: 3, deptIds: ['geology'], open, count: 1 });
  assert.equal(refill.seq, 4);
  assert.equal(open.some((t) => t.place === refill.place), false);

  // Many refills in a row keep the three open places distinct and walk the departments round-robin.
  const depts = ['cse', 'math', 'geology'];
  let live = nextTasks({ holderId: 11, seq: 0, deptIds: depts });
  let seq = 3;
  const seen = new Map();
  for (let i = 0; i < 300; i++) {
    live = live.slice(1);
    const [n] = nextTasks({ holderId: 11, seq, deptIds: depts, open: live, count: 1 });
    seq = n.seq;
    assert.equal(live.some((t) => t.place === n.place), false, `repeat at seq ${n.seq}`);
    live.push(n);
    seen.set(n.deptId, (seen.get(n.deptId) || 0) + 1);
  }
  assert.deepEqual([...seen.values()], [100, 100, 100]);

  assert.deepEqual(nextTasks({ holderId: 7, seq: 0, deptIds: [] }), []);
  assert.deepEqual(nextTasks({ holderId: 7, seq: 0, deptIds: ['geology'], count: 0 }), []);
  assert.equal(nextTasks({ holderId: 7, seq: 0, deptIds: ['geology'], count: 9 }).length, OPEN_TASKS);
});

test('store rack, Reno week key, and Silver formatting', () => {
  const rack = storeRack('2026-11-30');
  assert.equal(rack.length, 3);
  assert.equal(new Set(rack.map((item) => item.id)).size, 3);
  for (const item of rack) assert.equal(item.rarity, 'common');
  assert.deepEqual(storeRack('2026-11-30'), rack);

  const weekday = (dayKey) => {
    const [year, month, day] = dayKey.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  };
  const saturday = Date.UTC(2026, 11, 5, 20, 0, 0);
  assert.equal(renoDayKey(saturday), '2026-12-05');
  assert.equal(weekday('2026-12-05'), 6);
  assert.equal(renoWeekKey(saturday), '2026-11-30');
  assert.equal(weekday(renoWeekKey(saturday)), 1);
  const monday = Date.UTC(2026, 11, 7, 20, 0, 0);
  assert.equal(renoWeekKey(monday), '2026-12-07');
  assert.equal(weekday('2026-12-07'), 1);

  assert.equal(formatSilver(1240), '1,240 Wolf Bucks');
  assert.equal(formatMoney(1240), '1,240 Wolf Bucks');
  assert.equal(formatMoney(-1234567, { short: true }), '-1,234,567 WB');
  assert.equal(formatMoney('x'), '0 Wolf Bucks');
  assert.equal(MONEY_NAME, 'Wolf Bucks');
  assert.equal(MONEY_SHORT, 'WB');
  assert.equal(OWNER_ANSWERS.moneyShort, 'WB');
  assert.equal(BAG_COLS * BAG_ROWS, SLOTS_PER_PAGE);
  assert.equal(hash32(''), 0x811c9dc5);
});

test('nextTasks: only own department keys of TASK_POOLS count, never inherited Object keys', () => {
  for (const id of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
    assert.deepEqual(nextTasks({ holderId: 1, seq: 0, deptIds: [id] }), [], id);
  }
  const mixed = nextTasks({ holderId: 1, seq: 0, deptIds: ['constructor', 'math'] });
  assert.ok(mixed.length > 0 && mixed.every((t) => t.deptId === 'math'));
});
