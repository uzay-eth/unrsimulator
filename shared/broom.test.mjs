// The Broom Master's rules (shared/broom.js; docs/designs/broom-master.md section 3 and the test plan of section 11).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ACCEL_BONUS_PCT, BROOM_LEDGER_KIND, BROOM_REQ_PREFIX, BROOM_REQ_RE, COMMON_KINDS, MAX_FAILS, MAX_LEVEL, PATIENCE_MAX,
  PATIENCE_STEP, RARE_KINDS, SPEED_BONUS_MAX_PCT, SPEED_BONUS_PCT, STARTER_WOOD, STEPS, WOODS, WOOD_IDS, accelMul,
  attemptOf, cleanSkin, glowTier, okChance, payKindOk, priceOf, resolveAttempt, shownNeed, shownRoll, speedMul, stepAt,
  woodAt, woodById, woodIndex,
} from './broom.js';
import { kindById } from './hunt.js';
import { REQ_RE } from './econ.js';
import { MAX_SPEED } from './protocol.js';
import { FLY } from '../src/fly/physics.js';

test('the catalogue: six woods, one starter, every price and find kind is a real hunt kind of the right tier', () => {
  assert.deepEqual(WOOD_IDS, ['pine', 'aspen', 'juniper', 'sage', 'mahogany', 'bristlecone']);
  assert.equal(WOODS.filter((w) => w.starter).length, 1);
  assert.equal(woodById(STARTER_WOOD).price, 0);
  assert.equal(priceOf(STARTER_WOOD), null, 'the starter cannot be bought');
  assert.equal(priceOf('oak'), null);
  for (const w of WOODS) {
    assert.equal(kindById(w.common)?.tier, 'common', w.id);
    if (w.starter) continue;
    const p = priceOf(w.id);
    assert.ok(Number.isInteger(p.wb) && p.wb > 0, w.id);
    assert.ok(Number.isInteger(p.finds) && p.finds > 0, w.id);
    assert.ok(kindById(p.kind), `${w.id}: ${p.kind}`);
  }
  assert.deepEqual(RARE_KINDS, ['feather', 'lens', 'compass', 'postcard']);
  assert.deepEqual(COMMON_KINDS, ['leaf', 'pebble', 'cone', 'crane']);
  WOOD_IDS.forEach((id, i) => { assert.equal(woodIndex(id), i); assert.equal(woodAt(i).id, id); });
  assert.equal(woodIndex('oak'), -1); assert.equal(woodAt(6), null); assert.equal(woodAt(-1), null); assert.equal(woodAt(1.5), null);
});

test('the steps: nine rows, the price grows, the chance falls, a drop only from +7', () => {
  assert.equal(STEPS.length, MAX_LEVEL);
  STEPS.forEach((s, i) => {
    assert.equal(s.from, i);
    if (i > 0) { assert.ok(s.wb > STEPS[i - 1].wb); assert.ok(s.ok < STEPS[i - 1].ok); }
    assert.equal(s.drop > 0, i >= 7, `+${i}`);
    assert.equal(s.tier, i >= 6 ? 'rare' : 'common');
  });
  assert.equal(stepAt(9), null); assert.equal(stepAt(-1), null); assert.equal(stepAt(2.5), null);
});

test('the shown chances add up to 100% for every level and miss count, and never pass 100%', () => {
  for (let lv = 0; lv < MAX_LEVEL; lv++) {
    for (let f = 0; f <= MAX_FAILS; f++) {
      const a = attemptOf('pine', lv, f);
      assert.equal(a.ok + a.stayBp + a.dropBp, 10000, `+${lv} f${f}`);
      assert.ok(a.ok <= 10000 && a.ok >= 0 && a.stayBp >= 0 && a.dropBp >= 0);
      assert.equal(a.ok, okChance(lv, f));
      assert.equal(a.ok, Math.min(10000, STEPS[lv].ok + Math.min(PATIENCE_MAX, f * PATIENCE_STEP)));
      assert.equal(a.dropBp > 0, lv >= 7 && a.ok < 10000, `drop at +${lv}`);
    }
  }
  // +0 with three or more misses is exactly 100%: stays and drops are 0, never negative
  for (const f of [3, 4, 5]) assert.deepEqual([attemptOf('pine', 0, f).ok, attemptOf('pine', 0, f).stayBp, attemptOf('pine', 0, f).dropBp], [10000, 0, 0]);
  // the example of the spec: +8 with no misses
  const a8 = attemptOf('aspen', 8, 0);
  assert.deepEqual([a8.ok, a8.stayBp, a8.dropBp], [2500, 3750, 3750]);
  assert.equal(attemptOf('pine', 9, 0), null);
  assert.equal(attemptOf('oak', 0, 0), null);
  assert.equal(attemptOf('pine', 0, 6), null);
  assert.equal(attemptOf('pine', 0, -1), null);
});

test('the roll: its boundaries, and the sentence the panel shows at the same boundaries', () => {
  for (let lv = 0; lv < MAX_LEVEL; lv++) {
    for (let f = 0; f <= MAX_FAILS; f++) {
      const ok = okChance(lv, f);
      const step = STEPS[lv];
      if (ok > 0) assert.deepEqual(resolveAttempt(lv, f, ok - 1, 9999), { outcome: 'up', level: lv + 1, fails: 0 }, `+${lv} f${f} r1=ok-1`);
      if (ok < 10000) {
        const miss = resolveAttempt(lv, f, ok, 9999);
        assert.deepEqual(miss, { outcome: 'stay', level: lv, fails: Math.min(MAX_FAILS, f + 1) }, `+${lv} f${f} r1=ok`);
        if (step.drop > 0) {
          assert.deepEqual(resolveAttempt(lv, f, ok, step.drop - 1), { outcome: 'drop', level: lv - 1, fails: 0 });
          assert.equal(resolveAttempt(lv, f, ok, step.drop).outcome, 'stay');
        } else assert.equal(resolveAttempt(lv, f, ok, 0).outcome, 'stay', 'no drop below +7 whatever r2');
        // "Needed N or less, rolled R": true exactly for a success
        assert.ok(shownRoll(ok - 1) <= shownNeed(ok));
        assert.ok(shownRoll(ok) > shownNeed(ok));
      }
    }
  }
  assert.equal(shownNeed(4000), 40); assert.equal(shownRoll(3999), 40); assert.equal(shownRoll(4000), 40.01);
  assert.equal(shownRoll(0), 0.01); assert.equal(shownRoll(9999), 100);
  for (const bad of [[9, 0, 0, 0], [0, 6, 0, 0], [0, 0, -1, 0], [0, 0, 10000, 0], [0, 0, 0, 10000], [0, 0, 1.5, 0], [0, 0, '1', 0]]) assert.equal(resolveAttempt(...bad), null, JSON.stringify(bad));
});

test('a broom never leaves 0..9, never drops from below +7, never loses more than one level, and patience stops at 5', () => {
  let seed = 99;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return Math.floor((seed / 4294967296) * 10000); };
  for (let run = 0; run < 2000; run++) {
    let level = 0, fails = 0;
    for (let i = 0; i < 200 && level < MAX_LEVEL; i++) {
      const r = resolveAttempt(level, fails, rnd(), rnd());
      assert.ok(r.level >= 0 && r.level <= MAX_LEVEL);
      assert.ok(r.level >= level - 1 && r.level <= level + 1);
      if (r.outcome === 'drop') { assert.ok(level >= 7); assert.equal(r.level, level - 1); assert.ok(r.level >= 6); }
      if (r.level !== level) assert.equal(r.fails, 0, 'the misses start again when the level changes');
      else assert.equal(r.fails, Math.min(MAX_FAILS, fails + 1));
      ({ level, fails } = r);
    }
  }
});

test('which finds may pay: the wood\'s own common kind up to +5, any one rare kind from +6', () => {
  for (const w of WOODS) {
    for (let lv = 0; lv < MAX_LEVEL; lv++) {
      for (const k of [...COMMON_KINDS, ...RARE_KINDS]) {
        const want = lv >= 6 ? RARE_KINDS.includes(k) : k === w.common;
        assert.equal(payKindOk(w.id, lv, k), want, `${w.id} +${lv} ${k}`);
      }
      assert.equal(attemptOf(w.id, lv, 0).kind, lv >= 6 ? null : w.common);
      for (const bad of ['', 'gold', null, undefined, 3]) assert.equal(payKindOk(w.id, lv, bad), false);
    }
    assert.equal(payKindOk(w.id, 9, 'lens'), false);
  }
});

test('what a level does: the glow tiers, and the one speed line', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(glowTier), [0, 0, 0, 0, 1, 1, 1, 2, 2, 3]);
  assert.equal(SPEED_BONUS_PCT.length, MAX_LEVEL + 1);
  assert.equal(ACCEL_BONUS_PCT.length, MAX_LEVEL + 1);
  assert.equal(Math.max(...SPEED_BONUS_PCT), SPEED_BONUS_MAX_PCT);
  assert.equal(SPEED_BONUS_MAX_PCT, 5);
  for (let i = 1; i <= MAX_LEVEL; i++) { assert.ok(SPEED_BONUS_PCT[i] >= SPEED_BONUS_PCT[i - 1]); assert.ok(ACCEL_BONUS_PCT[i] > ACCEL_BONUS_PCT[i - 1]); }
  assert.equal(speedMul(0), 1); assert.equal(speedMul(9), 1.05); assert.equal(accelMul(9), 1.18);
  for (const bad of [-1, 10, 2.5, null, undefined, '9']) { assert.equal(speedMul(bad), 1); assert.equal(accelMul(bad), 1); }
  // The fastest an upgraded broom is asked to fly stays under the flight model's own hard cap, which stays under the
  // server's movement budget (server/core/movement.js reads MAX_SPEED): neither number changes for this feature.
  assert.ok(FLY.DASH_SPEED * (1 + SPEED_BONUS_MAX_PCT / 100) <= FLY.MAX_H_SPEED, 'dash at +9 fits under the flight cap');
  assert.ok(FLY.MAX_H_SPEED < MAX_SPEED);
  assert.equal(FLY.MAX_H_SPEED, 17.4);
  assert.equal(MAX_SPEED, 18);
});

test('skins and request ids', () => {
  assert.deepEqual(cleanSkin(null), { wood: 'pine', level: 0 });
  assert.deepEqual(cleanSkin({ wood: 'aspen', level: 7 }), { wood: 'aspen', level: 7 });
  assert.deepEqual(cleanSkin({ w: 5, lv: 9 }), { wood: 'bristlecone', level: 9 });
  assert.deepEqual(cleanSkin({ wood: 'oak', level: 12 }), { wood: 'pine', level: 0 });
  assert.deepEqual(cleanSkin({ w: 9, lv: -1 }), { wood: 'pine', level: 0 });
  assert.equal(BROOM_LEDGER_KIND, 'broom');
  // every id the client may send still fits the economy's request table once prefixed
  for (const id of ['a'.repeat(8), 'Z9_-'.repeat(7) + 'a']) { assert.ok(BROOM_REQ_RE.test(id)); assert.ok(REQ_RE.test(BROOM_REQ_PREFIX + id)); }
  for (const id of ['a'.repeat(7), 'a'.repeat(30), 'has space', 'semi;colon', '']) assert.equal(BROOM_REQ_RE.test(id), false);
});

test('the economy knows the ledger kind (server/econ/store.js LEDGER_KINDS, read as text)', () => {
  const src = readFileSync(new URL('../server/econ/store.js', import.meta.url), 'utf8');
  const m = src.match(/export const LEDGER_KINDS = Object\.freeze\(\[([\s\S]*?)\]\)/);
  assert.ok(m && [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]).includes(BROOM_LEDGER_KIND));
});

test('the sim (200,000 brooms, seed 1) gives the numbers the spec quotes in section 3.4', () => {
  const sim = fileURLToPath(new URL('../tools/broom-sim.mjs', import.meta.url));
  const out = JSON.parse(execFileSync(process.execPath, [sim, '--json', '--runs', '200000', '--seed', '1'], { encoding: 'utf8', maxBuffer: 1 << 24 }));
  const road = Object.fromEntries(out.road.map((r) => [r.to, r]));
  assert.deepEqual(road['+4'].wb, { mean: 138.7, p50: 125, p90: 200, p99: 265 });
  assert.deepEqual(road['+7'].wb, { mean: 651.5, p50: 610, p90: 945, p99: 1340 });
  assert.deepEqual(road['+9'].wb, { mean: 3098.1, p50: 2455, p90: 5880, p99: 10845 });
  assert.deepEqual(road['+9'].attempts, { mean: 26.4, p50: 22, p90: 45, p99: 79 });
  assert.deepEqual([road['+9'].rare.mean, road['+9'].rare.p50, road['+9'].rare.p90], [21.8, 17, 44]);
  assert.deepEqual(out.players.map((p) => [p.player, p.plan, p.burnedPerWeek, p.first4, p.first7, p.first9, p.reached9, p.woodsMedian]), [
    ['casual', 'one broom to +9 first', 144, 'week 1', 'week 4', 'not in 12 weeks', '33%', 1],
    ['casual', 'next wood at +7', 146, 'week 1', 'week 5', 'not in 12 weeks', '0%', 3],
    ['regular', 'one broom to +9 first', 394, 'week 1', 'week 2', 'week 7', '83%', 2],
    ['regular', 'next wood at +7', 373, 'week 1', 'week 2', 'not in 12 weeks', '0%', 5],
    ['dedicated', 'one broom to +9 first', 852, 'week 1', 'week 1', 'week 3', '99%', 4],
    ['dedicated', 'next wood at +7', 853, 'week 1', 'week 1', 'week 10', '85%', 6],
  ]);
  // and the spec says the same (its tables are written with thousands separators and whole WB)
  const spec = readFileSync(new URL('../docs/designs/broom-master.md', import.meta.url), 'utf8');
  for (const line of [
    '| +4 | 4.8 / 5 / 6 / 8 | 139 / 125 / 200 / 265 |',
    '| +7 | 10.7 / 10 / 14 / 18 | 652 / 610 / 945 / 1,340 |',
    '| +9 | 26.4 / 22 / 45 / 79 | 3,098 / 2,455 / 5,880 / 10,845 |',
    '| casual (150, 15, 2) | one broom to +9 first | 144 | 1 / 4 / not in 12 | 33% | 1 |',
    '| regular (400, 40, 5) | one broom to +9 first | 394 | 1 / 2 / 7 | 83% | 2 |',
    '| dedicated (860, 100, 12) | next wood at +7 | 853 | 1 / 1 / 10 | 85% | 6 |',
  ]) assert.ok(spec.includes(line), `the spec no longer says: ${line}`);
  // exact expectation of the first steps, against the sim: mean WB to +4 = sum of price / chance with patience ignored
  // is an upper bound, and the sim (with patience) sits just under it
  const bound = STEPS.slice(0, 4).reduce((s, st) => s + st.wb / (st.ok / 10000), 0);
  assert.ok(road['+4'].wb.mean <= bound && road['+4'].wb.mean > bound * 0.95, `${road['+4'].wb.mean} vs ${bound}`);
});
