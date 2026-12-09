// Quad Attractions, the shared contract (shared/quadfun.js, docs/designs/quad-attractions.md sections 2-4): where the
// four attractions stand against the real map file and everything else on the square, the claw prize table, the food
// menu, the busker's numbers and the wire names.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  HUB_CENTRE_RESERVED_R, HUB_FREE_SPOTS, HUB_NORTH_EDGE, HUB_PEOPLE, HUB_PROPS, HUB_STALLS, HUB_TREE,
  distToStall, quadFrame, quadOutline, quadPeople, quadStalls, stallCorners,
} from './quad-hub.js';
import {
  BUSKER_BOARD_LIMIT, BUSKER_BPM, BUSKER_DANCE_LEAVE_M, BUSKER_DANCE_MIN_LZ, BUSKER_DANCE_RADIUS_M, BUSKER_MASKED_NAME,
  BUSKER_MUSIC_FULL_M, BUSKER_MUSIC_RADIUS_M, BUSKER_TIP_DAILY_CAP, BUSKER_TIP_MAX, BUSKER_TIP_MIN, BUSKER_TIP_PRESETS,
  CLAW_ACC_IDS, CLAW_COPY, CLAW_COST, CLAW_DAILY_CAP, CLAW_ITEMS, CLAW_KEEPSAKES, CLAW_PRIZES, CLAW_TOTAL_WEIGHT, CLAW_WEAR,
  FOOD_BUFF_IDS, FOOD_MENU, FOOD_SPEED_MULT, FOOD_STUDY_XP_PCT, PHOTO_EMOTES, PHOTO_FRAME_RADIUS_M, PHOTO_FRAMES,
  PHOTO_MAX_PLAYERS, QF_MAX_FRAME, QF_MSG, QF_PROTOCOL_V, QF_REQ_PREFIX, QF_REQ_RE, QF_TYPES_FALLBACK, QUADFUN_ATTRACTIONS,
  QUADFUN_KIOSK_IDS, QUADFUN_NPC_IDS, QUADFUN_REACH_M, QUADFUN_SERVER_REACH_M,
  buskerBeatPhase, clawOddsPct, clawPlaysLeftText, clawPrizeById, foodById, foodByBuffId, foodStudyXpBonus, isClawItem,
  isClawWear, quadFunAllSpotsFor, quadFunSpotById, quadFunSpots, rollClawPrize, validQuadFunReq, validTipAmount,
} from './quadfun.js';
import { EMOTES } from './protocol.js';
import { REQ_RE } from './econ.js';

const world = JSON.parse(readFileSync(new URL('../public/data/world.json', import.meta.url), 'utf8'));
const ring = quadOutline(world);
const frame = quadFrame(ring);
const SRC = readFileSync(new URL('./quadfun.js', import.meta.url), 'utf8');

function inside(poly, x, z) {
  let on = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) on = !on;
  }
  return on;
}
const archPosts = (p) => { const a = (p.faceDeg * Math.PI) / 180; return [-1, 1].map((s) => [p.lx + s * p.posts * Math.cos(a), p.lz + s * p.posts * Math.sin(a)]); };
const propPoints = (p) => (p.kind === 'arch' ? archPosts(p) : [[p.lx, p.lz]]);
/** Points along a footprint's outline and across it (every 0.1 m of its sides, a 9x9 grid inside). */
function footprintPoints(s) {
  const cs = stallCorners(s);
  const out = [...cs];
  for (let i = 0; i < 4; i++) {
    const [ax, az] = cs[i], [bx, bz] = cs[(i + 1) % 4];
    const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.1);
    for (let k = 1; k < n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
  }
  for (let u = 1; u < 9; u++) for (let v = 1; v < 9; v++) {
    const [ax, az] = cs[0], [bx, bz] = cs[1], [dx, dz] = cs[3];
    out.push([ax + ((bx - ax) * u) / 9 + ((dx - ax) * v) / 9, az + ((bz - az) * u) / 9 + ((dz - az) * v) / 9]);
  }
  return out;
}
/** The least distance between two footprints (a corner of one to the other, both ways). */
const boxDist = (a, b) => Math.min(...stallCorners(a).map(([x, z]) => distToStall(b, x, z)), ...stallCorners(b).map(([x, z]) => distToStall(a, x, z)));

const SETTINGS = [{ profErrands: true }, { profErrands: false }];

test('the spots: four attractions, the stated places, sizes and facings, primary with errands and fallback without', () => {
  assert.deepEqual([...QUADFUN_ATTRACTIONS], ['claw', 'photo', 'truck', 'busker']);
  const pick = (s) => [s.id, s.lx, s.lz, s.faceDeg, s.w, s.d, s.fallback];
  assert.deepEqual(quadFunSpots({ profErrands: true }).map(pick), [
    ['claw', -11.76, 33.48, 291, 3.6, 2.0, false],
    ['photo', -11.76, 42.52, 249, 4.6, 2.0, false],
    ['truck', 12.2, 55.2, 120, 5.0, 2.4, false],
    ['busker', -9.8, 55.0, 220, 3.0, 2.0, false],
  ]);
  assert.deepEqual(quadFunSpots({ profErrands: false }).map(pick), [
    ['claw', -13.2, 61.5, 270, 3.6, 2.0, true],
    ['photo', 13.2, 63.2, 90, 4.6, 2.0, true],
    ['truck', 12.2, 55.2, 120, 5.0, 2.4, false],
    ['busker', -9.8, 55.0, 220, 3.0, 2.0, false],
  ]);
  assert.equal(quadFunSpots(), quadFunSpots({ profErrands: false }), 'the default is the fallback set');
  assert.equal(quadFunSpots({}), quadFunSpots({ profErrands: false }));
  assert.equal(quadFunSpots({ profErrands: 1 }), quadFunSpots({ profErrands: false }), 'only true turns errands on');
  // the primary kiosk spots are exactly the two vacated FACULTY ring spots, facing the tree
  const [west, south] = HUB_FREE_SPOTS;
  const claw = quadFunSpotById('claw', { profErrands: true }), photo = quadFunSpotById('photo', { profErrands: true });
  assert.deepEqual([claw.lx, claw.lz, claw.faceDeg], [west.lx, west.lz, west.faceDeg]);
  assert.deepEqual([photo.lx, photo.lz, photo.faceDeg], [south.lx, south.lz, south.faceDeg]);
  for (const opts of SETTINGS) {
    const list = quadFunSpots(opts);
    assert.ok(Object.isFrozen(list));
    for (const s of list) {
      assert.ok(Object.isFrozen(s));
      for (const k of ['id', 'kind', 'name', 'role', 'lx', 'lz', 'faceDeg', 'w', 'd', 'fallback', 'marker', 'color']) assert.ok(k in s, `${s.id}.${k}`);
      assert.equal(typeof s.fallback, 'boolean');
      assert.ok(['cam', 'claw', 'food', 'music'].includes(s.marker));
      assert.ok(Number.isInteger(s.color) && s.color >= 0 && s.color <= 0xffffff);
      assert.equal(quadFunSpotById(s.id, opts), s);
    }
  }
  assert.deepEqual(quadFunSpots({ profErrands: true }).map((s) => s.marker), ['claw', 'cam', 'food', 'music']);
  assert.equal(quadFunSpotById('nope'), null);
  assert.equal(quadFunSpotById(null), null);
});

test('entity ids, kinds and the two characters', () => {
  assert.deepEqual({ ...QUADFUN_NPC_IDS }, { truck: 'qf-truck', busker: 'qf-busker' });
  assert.deepEqual({ ...QUADFUN_KIOSK_IDS }, { claw: 'qf-claw', photo: 'qf-photo' });
  for (const opts of SETTINGS) {
    const byId = Object.fromEntries(quadFunSpots(opts).map((s) => [s.id, s]));
    assert.equal(byId.claw.entity, 'qf-claw'); assert.equal(byId.claw.kind, 'kiosk');
    assert.equal(byId.photo.entity, 'qf-photo'); assert.equal(byId.photo.kind, 'kiosk');
    assert.equal(byId.truck.entity, 'qf-truck'); assert.equal(byId.truck.kind, 'npc'); assert.equal(byId.truck.role, 'Food Truck Chef'); assert.equal(byId.truck.npcName, 'Mateo');
    assert.equal(byId.busker.entity, 'qf-busker'); assert.equal(byId.busker.kind, 'npc'); assert.equal(byId.busker.role, 'Quad Busker'); assert.equal(byId.busker.npcName, 'Juno');
    for (const s of [byId.truck, byId.busker]) {
      assert.ok(distToStall(s, s.person.lx, s.person.lz) === 0, `${s.id}'s character stands on its own spot`);
      assert.equal(s.person.faceDeg, s.faceDeg);
    }
    for (const s of [byId.claw, byId.photo]) assert.equal('person' in s, false);
  }
  // no entity id is a hub person id
  for (const id of [...Object.values(QUADFUN_NPC_IDS), ...Object.values(QUADFUN_KIOSK_IDS)]) assert.equal(id in HUB_PEOPLE, false);
});

test('quadFunAllSpotsFor: both places of the kiosks, one place of the truck and the busker', () => {
  assert.deepEqual(quadFunAllSpotsFor('claw'), [quadFunSpotById('claw', { profErrands: true }), quadFunSpotById('claw', { profErrands: false })]);
  assert.deepEqual(quadFunAllSpotsFor('photo'), [quadFunSpotById('photo', { profErrands: true }), quadFunSpotById('photo', { profErrands: false })]);
  assert.equal(quadFunAllSpotsFor('truck').length, 1);
  assert.equal(quadFunAllSpotsFor('busker').length, 1);
  assert.equal(quadFunAllSpotsFor('truck')[0].lx, 12.2);
  for (const bad of ['nope', '', null, undefined, 7, 'toString', '__proto__']) assert.deepEqual(quadFunAllSpotsFor(bad), []);
});

test('clearances: every footprint (4 primary + 2 fallback) on the lawn, south of the arena, out of the open middle', () => {
  assert.ok(ring && frame, 'the map has the Quad');
  const all = new Map();
  for (const opts of SETTINGS) for (const s of quadFunSpots(opts)) all.set(`${s.id}:${s.fallback}`, s);
  assert.equal(all.size, 6);
  for (const [key, s] of all) {
    for (const [lx, lz] of footprintPoints(s)) {
      const [x, z] = frame.toWorld(lx, lz);
      assert.ok(inside(ring, x, z), `${key} (${lx.toFixed(2)}, ${lz.toFixed(2)}) is off the lawn`);
      assert.ok(lz >= HUB_NORTH_EDGE, `${key} reaches north of ${HUB_NORTH_EDGE}`);
    }
    const toTree = distToStall(s, HUB_TREE.lx, HUB_TREE.lz);
    assert.ok(toTree >= HUB_CENTRE_RESERVED_R, `${key} is ${toTree.toFixed(2)} m from the tree, inside the open middle`);
  }
});

test('clearances: the walkways stay open (|lx| >= 3.4 for lz 51..68, |lx| >= 2.4 for lz 24.8..31 and 45..51.2)', () => {
  for (const opts of SETTINGS) {
    for (const s of quadFunSpots(opts)) {
      for (const [lx, lz] of footprintPoints(s)) {
        if (lz >= 51 && lz <= 68) assert.ok(Math.abs(lx) >= 3.4, `${s.id} on the south walk at (${lx.toFixed(2)}, ${lz.toFixed(2)})`);
        if ((lz >= 24.8 && lz <= 31) || (lz >= 45 && lz <= 51.2)) assert.ok(Math.abs(lx) >= 2.4, `${s.id} in a way in at (${lx.toFixed(2)}, ${lz.toFixed(2)})`);
      }
    }
  }
});

test('clearances: attractions >= 2.4 m apart; >= 2.0 m from every active stall, prop and character', () => {
  for (const opts of SETTINGS) {
    const list = quadFunSpots(opts);
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const d = boxDist(list[i], list[j]);
      assert.ok(d >= 2.4, `${list[i].id}/${list[j].id} (${JSON.stringify(opts)}) are ${d.toFixed(2)} m apart`);
    }
    const stalls = quadStalls(opts);
    const people = quadPeople(opts);
    for (const s of list) {
      for (const t of stalls) {
        const d = boxDist(s, t);
        assert.ok(d >= 2.0, `${s.id} is ${d.toFixed(2)} m from the stall ${t.id} (${JSON.stringify(opts)})`);
      }
      for (const p of HUB_PROPS) for (const [x, z] of propPoints(p)) {
        const d = distToStall(s, x, z);
        assert.ok(d >= 2.0, `${s.id} is ${d.toFixed(2)} m from a ${p.kind}`);
      }
      for (const [id, p] of Object.entries(people)) {
        const d = distToStall(s, p.lx, p.lz);
        assert.ok(d >= 2.0, `${s.id} is ${d.toFixed(2)} m from ${id}`);
      }
    }
  }
  // without errands the kiosks would stand on the FACULTY stalls: that is why the fallback spots exist
  const facultyWest = HUB_STALLS.find((s) => s.id === 'faculty-west');
  assert.equal(distToStall(facultyWest, quadFunSpotById('claw', { profErrands: true }).lx, quadFunSpotById('claw', { profErrands: true }).lz), 0);
  // the photo booth's fallback and the truck: the closest pair of the fallback set
  const d = boxDist(quadFunSpotById('photo'), quadFunSpotById('truck'));
  assert.ok(d >= 2.4 && d < 3.5, d.toFixed(2));
});

test('the busker dance lawn starts south of the Fortunes tent, inside the dance radius', () => {
  const tent = HUB_STALLS.find((s) => s.id === 'fortunes');
  const busker = quadFunSpotById('busker');
  assert.equal(BUSKER_DANCE_MIN_LZ, 52);
  const tentSouth = Math.max(...stallCorners(tent).map(([, z]) => z));
  assert.ok(BUSKER_DANCE_MIN_LZ > tentSouth, `the tent reaches lz ${tentSouth.toFixed(2)}`);
  assert.ok(busker.lz - BUSKER_DANCE_MIN_LZ < BUSKER_DANCE_RADIUS_M);
  assert.ok(BUSKER_DANCE_LEAVE_M > BUSKER_DANCE_RADIUS_M);
  assert.ok(BUSKER_MUSIC_RADIUS_M > BUSKER_MUSIC_FULL_M && BUSKER_MUSIC_FULL_M > 0);
});

test('reach: the client reach is inside every footprint\'s server tolerance; the server tolerance stays on the square', () => {
  assert.equal(QUADFUN_REACH_M, 4.5);
  assert.equal(QUADFUN_SERVER_REACH_M, 16);
  for (const opts of SETTINGS) for (const s of quadFunSpots(opts)) {
    assert.ok(Math.hypot(s.w, s.d) / 2 + QUADFUN_REACH_M < QUADFUN_SERVER_REACH_M, s.id);
  }
  assert.equal(PHOTO_FRAME_RADIUS_M, 5.5);
  assert.equal(PHOTO_MAX_PLAYERS, 4);
});

test('the wire: protocol names, the fallback list, request ids and how the economy stores them', () => {
  assert.equal(QF_PROTOCOL_V, 1);
  assert.equal(QF_MAX_FRAME, 512);
  assert.equal(QF_REQ_PREFIX, 'qf:');
  assert.deepEqual({ ...QF_MSG }, {
    cfg: 'qf_cfg', hello: 'qf_hello', state: 'qf_state', claw: 'qf_claw', food: 'qf_food', tip: 'qf_tip',
    danceJoin: 'qf_dance_join', result: 'qf_result', board: 'qf_board', dance: 'qf_dance',
  });
  assert.ok(Object.isFrozen(QF_MSG));
  assert.deepEqual([...QF_TYPES_FALLBACK], ['qf_hello', 'qf_claw', 'qf_food', 'qf_tip', 'qf_dance_join']);
  for (const t of Object.values(QF_MSG)) { assert.ok(t.startsWith('qf_')); assert.ok(t.length <= 24, 'the hub refuses a longer t'); }
  assert.equal(String(QF_REQ_RE), String(/^[A-Za-z0-9_-]{8,28}$/));
  for (const ok of ['abcdefgh', 'A'.repeat(28), 'req-000001', 'a_b-C_9xyz']) {
    assert.equal(validQuadFunReq(ok), true, ok);
    assert.equal(REQ_RE.test(`qf_${ok}`), true, 'the stored id is a valid economy request id');
  }
  for (const bad of ['abcdefg', 'A'.repeat(29), 'qf:abcdefgh', 'abc defgh', 'abcdefgh!', '', null, 12345678, undefined]) {
    assert.equal(validQuadFunReq(bad), false, String(bad));
  }
});

test('claw: twelve bound keepsakes, weights summing to 10000, 18 / 48 / 34 by group', () => {
  assert.equal(CLAW_COST, 15);
  assert.equal(CLAW_DAILY_CAP, 10);
  assert.equal(CLAW_TOTAL_WEIGHT, 10000);
  assert.deepEqual(CLAW_PRIZES.map((p) => [p.id, p.group, p.weight]), [
    ['wear.hat.claw-crown', 'hat', 600],
    ['wear.hat.claw-propeller', 'hat', 600],
    ['wear.hat.claw-beret', 'hat', 600],
    ['plush.wolf-pup', 'plushie', 800],
    ['plush.jackrabbit', 'plushie', 800],
    ['plush.sage-grouse', 'plushie', 800],
    ['plush.tahoe-trout', 'plushie', 800],
    ['plush.raven', 'plushie', 800],
    ['plush.bighorn-lamb', 'plushie', 800],
    ['keychain.arch', 'keychain', 1200],
    ['keychain.morrill', 'keychain', 1100],
    ['keychain.wolf-paw', 'keychain', 1100],
  ]);
  assert.equal(CLAW_PRIZES.reduce((n, p) => n + p.weight, 0), CLAW_TOTAL_WEIGHT);
  const byGroup = (g) => CLAW_PRIZES.filter((p) => p.group === g).reduce((n, p) => n + clawOddsPct(p), 0);
  assert.equal(byGroup('hat'), 18);
  assert.equal(byGroup('plushie'), 48);
  assert.equal(byGroup('keychain'), 34);
  assert.equal(CLAW_PRIZES.reduce((n, p) => n + clawOddsPct(p.id), 0), 100);
  assert.equal(clawOddsPct('wear.hat.claw-crown'), 6);
  assert.equal(clawOddsPct('keychain.arch'), 12);
  assert.equal(clawOddsPct('nope'), 0);
  assert.equal(clawOddsPct(null), 0);
  assert.deepEqual(CLAW_ITEMS.map((it) => it.id), CLAW_PRIZES.map((p) => p.id));
  assert.equal(CLAW_ITEMS.length, 12);
  assert.equal(new Set(CLAW_ITEMS.map((it) => it.id)).size, 12);
  for (const it of CLAW_ITEMS) {
    assert.ok(Object.isFrozen(it));
    assert.equal(it.tradeable, false, `${it.id} is bound: never tradeable`);
    assert.equal(it.rarity, 'keepsake');
    assert.equal('band' in it, false, 'no market band');
    assert.equal('storePrice' in it, false, 'no rack price');
    assert.ok(Number.isInteger(it.color));
    assert.equal(isClawItem(it.id), true);
    assert.equal(clawPrizeById(it.id).id, it.id);
  }
  for (const it of CLAW_WEAR) {
    assert.equal(it.category, 'wear'); assert.equal(it.wearSlot, 'hat'); assert.equal(it.stack, 1);
    assert.equal(isClawWear(it.id), true);
  }
  assert.deepEqual([...CLAW_ACC_IDS], ['claw-crown', 'claw-propeller', 'claw-beret']);
  for (const it of CLAW_KEEPSAKES) {
    assert.equal(it.category, 'keepsake');
    assert.equal(isClawWear(it.id), false);
    if (it.subkind === 'plushie') assert.equal(it.stack, 10);
    else { assert.equal(it.subkind, 'keychain'); assert.equal(it.stack, 20); }
  }
  assert.equal(CLAW_KEEPSAKES.filter((it) => it.subkind === 'plushie').length, 6);
  assert.equal(CLAW_KEEPSAKES.filter((it) => it.subkind === 'keychain').length, 3);
  for (const bad of ['nope', 'pet.wolf-pup', 'wear.hat.santa-hat', '', null, 5]) {
    assert.equal(isClawItem(bad), false); assert.equal(isClawWear(bad), false); assert.equal(clawPrizeById(bad), null);
  }
});

test('claw: every roll is a prize (100%); exhaustive rolls give each prize exactly its weight; bad rng answers throw', () => {
  const count = new Map();
  for (let r = 0; r < CLAW_TOTAL_WEIGHT; r++) {
    const p = rollClawPrize((n) => { assert.equal(n, CLAW_TOTAL_WEIGHT); return r; });
    assert.ok(p && isClawItem(p.id), `roll ${r} gave nothing`);
    count.set(p.id, (count.get(p.id) || 0) + 1);
  }
  for (const p of CLAW_PRIZES) assert.equal(count.get(p.id), p.weight, p.id);
  assert.equal(rollClawPrize(() => 0).id, 'wear.hat.claw-crown');
  assert.equal(rollClawPrize(() => 9999).id, 'keychain.wolf-paw');
  for (const bad of [-1, 10000, 0.5, NaN, '3', null]) assert.throws(() => rollClawPrize(() => bad), /claw: rng/);
});

test('claw: zero gambling copy anywhere in the shared file or its texts', () => {
  const banned = [/gambl/i, /\bbets?\b/i, /\bbetting\b/i, /wager/i, /jackpot/i, /casino/i, /slot machine/i, /payout/i, /loot ?box/i,
    /win big/i, /almost had it/i, /try again for/i, /near[- ]miss/i, /\bluck/i, /\bodds of winning\b/i];
  const texts = [SRC, ...Object.values(CLAW_COPY), clawPlaysLeftText(3), ...CLAW_ITEMS.map((it) => it.name),
    ...FOOD_MENU.flatMap((f) => [f.name, f.label, f.effect]), ...PHOTO_FRAMES.flatMap((f) => [f.name, f.header, f.footer]), BUSKER_MASKED_NAME];
  for (const t of texts) for (const re of banned) assert.equal(re.test(t), false, `"${String(t).slice(0, 60)}" matches ${re}`);
  assert.match(CLAW_COPY.promise, /Every play drops a bound campus keepsake/);
  assert.match(CLAW_COPY.promise, /no Wolf Bucks prizes/);
  assert.match(CLAW_COPY.promise, /not tradeable/);
  assert.equal(CLAW_COPY.title, 'Wolf Pack Claw');
  assert.equal(CLAW_COPY.play, 'Drop the Claw');
  assert.equal(CLAW_COPY.cost, '15 WB per play');
  assert.equal(CLAW_COPY.oddsTitle, 'Souvenir Odds');
  assert.equal(clawPlaysLeftText(7), 'Plays left today: 7 / 10');
  assert.equal(clawPlaysLeftText(-3), 'Plays left today: 0 / 10');
  assert.equal(clawPlaysLeftText(99), 'Plays left today: 10 / 10');
  assert.equal(clawPlaysLeftText('x'), 'Plays left today: 0 / 10');
});

test('food: four items, their buffs, prices and durations; one buff each; XP bonus math', () => {
  assert.deepEqual(FOOD_MENU.map((f) => [f.id, f.price, f.buffId, f.durationMs / 60000]), [
    ['hot-cocoa', 12, 'warm_hands', 10],
    ['street-tacos', 18, 'run_speed', 5],
    ['churro', 20, 'study_xp', 15],
    ['apple-cider', 10, 'cider_glow', 8],
  ]);
  assert.deepEqual([...FOOD_BUFF_IDS], ['warm_hands', 'run_speed', 'study_xp', 'cider_glow']);
  assert.equal(new Set(FOOD_BUFF_IDS).size, 4);
  assert.equal(FOOD_SPEED_MULT, 1.1);
  assert.equal(FOOD_STUDY_XP_PCT, 5);
  assert.equal(foodById('street-tacos').speedMult, 1.1);
  assert.equal(foodById('churro').xpBonusPct, 5);
  assert.ok(7.2 * FOOD_SPEED_MULT < 9.0, 'the boosted run stays under the server mode slack');
  for (const f of FOOD_MENU) {
    assert.ok(Object.isFrozen(f));
    assert.equal(foodById(f.id), f);
    assert.equal(foodByBuffId(f.buffId), f);
    assert.ok(Number.isInteger(f.price) && f.price > 0);
    assert.ok(Number.isInteger(f.durationMs) && f.durationMs > 0);
    assert.equal('silver' in f || 'wb' in f || 'reward' in f, false, 'a buff never pays Wolf Bucks');
  }
  for (const bad of ['nope', '', null, 7, 'toString']) { assert.equal(foodById(bad), null); assert.equal(foodByBuffId(bad), null); }
  assert.deepEqual([0, 1, 19, 20, 30, 40, 100, 101, -5, NaN, '20', null].map(foodStudyXpBonus), [0, 1, 1, 1, 2, 2, 5, 6, 0, 0, 1, 0]);
});

test('busker: tips, presets, the daily cap, the board, the masked name', () => {
  assert.deepEqual([...BUSKER_TIP_PRESETS], [5, 15, 50, 100]);
  assert.equal(BUSKER_TIP_MIN, 1);
  assert.equal(BUSKER_TIP_MAX, 500);
  assert.equal(BUSKER_TIP_DAILY_CAP, 2000);
  assert.equal(BUSKER_BOARD_LIMIT, 5);
  assert.equal(BUSKER_MASKED_NAME, 'A generous student');
  for (const n of [1, 5, 15, 50, 100, 499, 500]) assert.equal(validTipAmount(n), true, String(n));
  for (const n of [0, -1, 501, 1.5, NaN, Infinity, '5', null, undefined]) assert.equal(validTipAmount(n), false, String(n));
  for (const n of BUSKER_TIP_PRESETS) assert.equal(validTipAmount(n), true);
  assert.equal(BUSKER_TIP_DAILY_CAP % BUSKER_TIP_MAX, 0, 'four largest tips fill the day');
});

test('busker: the beat phase is pure, wraps, and repeats every loop', () => {
  assert.equal(BUSKER_BPM, 108);
  const p0 = buskerBeatPhase(0);
  assert.equal(p0.t, 0); assert.equal(p0.beat, 0); assert.equal(p0.beatIndex, 0);
  assert.ok(Math.abs(p0.beatSec - 60 / 108) < 1e-12);
  assert.ok(Math.abs(p0.loopSec - (16 * 60) / 108) < 1e-12);
  const loopMs = p0.loopSec * 1000;
  const a = buskerBeatPhase(1234567, 1000), b = buskerBeatPhase(1234567 + loopMs * 3, 1000);
  assert.ok(Math.abs(a.t - b.t) < 1e-6);
  const half = buskerBeatPhase(1000 + (60 / 108) * 1500, 1000);
  assert.ok(Math.abs(half.beat - 1.5) < 1e-9); assert.equal(half.beatIndex, 1); assert.ok(Math.abs(half.beatFrac - 0.5) < 1e-9);
  const before = buskerBeatPhase(0, 1000);
  assert.ok(before.t >= 0 && before.t < before.loopSec, 'a time before the epoch wraps into the loop');
  assert.ok(Math.abs(before.t - (before.loopSec - 1)) < 1e-9);
  const eight = buskerBeatPhase(0, 0, 108, 32);
  assert.ok(Math.abs(eight.loopSec - 17.777777777777) < 1e-6, 'eight bars of four at 108 BPM');
  const bad = buskerBeatPhase(NaN, NaN, -1, 0);
  assert.equal(bad.t, 0); assert.ok(Math.abs(bad.beatSec - 60 / 108) < 1e-12);
  for (let i = 0; i < 200; i++) {
    const p = buskerBeatPhase(i * 997.3, 0);
    assert.ok(p.beat >= 0 && p.beat < 16 && p.beatIndex >= 0 && p.beatIndex <= 15 && p.beatFrac >= 0 && p.beatFrac < 1);
  }
});

test('photo booth: three frames, eight poses, every pose a hub emote', () => {
  assert.deepEqual(PHOTO_FRAMES.map((f) => f.id), ['reno-arch', 'unr-pride', 'winter']);
  assert.deepEqual(PHOTO_FRAMES.map((f) => f.header), ['THE BIGGEST LITTLE CITY', 'NEVADA · THE QUAD', 'WINTER ON THE QUAD']);
  for (const f of PHOTO_FRAMES) { assert.ok(Object.isFrozen(f)); assert.match(f.footer, /unrsimulator\.com/); }
  assert.equal(PHOTO_FRAMES[1].border, '#003366');
  assert.equal(PHOTO_FRAMES[1].accent, '#c9ced6');
  assert.deepEqual([...PHOTO_EMOTES], ['wave', 'cheer', 'dance', 'clap', 'laugh', 'point', 'shrug', 'sit']);
  for (const e of PHOTO_EMOTES) assert.ok(EMOTES.includes(e), e);
  assert.ok(EMOTES.includes('dance'), 'the busker dance rides on the hub emote');
});

test('the shared file imports only the Quad plan (never the economy catalogue)', () => {
  const imports = [...SRC.matchAll(/^import .* from '([^']+)';/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ['./quad-hub.js']);
});
