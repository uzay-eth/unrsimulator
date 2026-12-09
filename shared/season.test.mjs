// shared/season.js: the dates, the loop, the drop points against the real map, the gift table and the frame checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DROP_MAX_FROM_PATH_M, DROP_POINTS, GIFT_CATCH_R, GIFT_FALL_MS, GIFT_LIST_TEXT, GIFT_MAX_WB, GIFT_OUTCOMES, SANTA_EPOCH_MS,
  SANTA_GREETINGS, SANTA_PATH, SANTA_PERIOD_MS, SANTA_WAYPOINTS, SEASON_END_MS, SEASON_MAX_FRAME, SEASON_OPEN_END_MS,
  SEASON_PURGE_MS, dropPointFor, giftAt, hash32, outcomeById, rollGift, santaAt, santaPhase, santaPoint, seasonDayKey,
  seasonPhase, validSeasonFrame,
} from './season.js';
import { hash32 as econHash32 } from './econ.js';
import { WORLD } from './protocol.js';

const world = JSON.parse(readFileSync(new URL('../public/data/world.json', import.meta.url), 'utf8'));
const inPoly = (x, z, p) => {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, zi] = p[i], [xj, zj] = p[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
};
const segDist = (x, z, a, b) => {
  const vx = b[0] - a[0], vz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * vx + (z - a[1]) * vz) / (vx * vx + vz * vz || 1)));
  return Math.hypot(x - a[0] - vx * t, z - a[1] - vz * t);
};

test('the dates are Reno midnights (Pacific Standard Time) and in order', () => {
  assert.equal(new Date(SEASON_END_MS).toISOString(), '2027-01-07T08:00:00.000Z');
  assert.equal(new Date(SEASON_OPEN_END_MS).toISOString(), '2027-01-14T08:00:00.000Z');
  assert.equal(new Date(SEASON_PURGE_MS).toISOString(), '2027-02-07T08:00:00.000Z');
  assert.equal(seasonDayKey(SEASON_END_MS - 1), '2027-01-06');
  assert.equal(seasonDayKey(SEASON_END_MS), '2027-01-07');
  assert.equal(seasonPhase(SEASON_END_MS - 1), 'fly');
  assert.equal(seasonPhase(SEASON_END_MS), 'open');
  assert.equal(seasonPhase(SEASON_OPEN_END_MS - 1), 'open');
  assert.equal(seasonPhase(SEASON_OPEN_END_MS), 'over');
  for (const bad of [NaN, undefined, null, 'x', Infinity]) assert.equal(seasonPhase(bad), 'over', `an unreadable clock (${bad}) is the safe phase`);
});

test('the loop: closed, 2,963 m, flown at one speed, the same place for the same time', () => {
  assert.equal(Math.round(SANTA_PATH.length), 2963);
  assert.equal(SANTA_PERIOD_MS, 300_000);
  const speed = SANTA_PATH.length / (SANTA_PERIOD_MS / 1000);
  assert.ok(speed > 9.8 && speed < 10, `${speed} m/s`);
  // equal steps in time are equal steps in distance (within 1 %; short steps, because a straight step cuts a curve a little),
  // all the way round and across the seam
  const step = 100, want = speed * (step / 1000);
  let a = santaAt(SANTA_EPOCH_MS, {});
  for (let t = step; t <= SANTA_PERIOD_MS; t += step) {
    const b = santaAt(SANTA_EPOCH_MS + t, {});
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    assert.ok(Math.abs(d - want) < want * 0.01, `step at ${t} ms is ${d} m`);
    a = b;
  }
  const p0 = santaAt(SANTA_EPOCH_MS, {}), p1 = santaAt(SANTA_EPOCH_MS + SANTA_PERIOD_MS, {}), pn = santaAt(SANTA_EPOCH_MS - 7 * SANTA_PERIOD_MS, {});
  assert.deepEqual([p1.x, p1.z], [p0.x, p0.z]);
  assert.deepEqual([pn.x, pn.z], [p0.x, p0.z], 'times before the path epoch work too');
  assert.equal(santaPhase(SANTA_EPOCH_MS - 1), (SANTA_PERIOD_MS - 1) / SANTA_PERIOD_MS);
  assert.equal(santaPhase(NaN), 0);
  // through every waypoint, inside the world, heading and turn are finite everywhere
  for (const [wx, wz] of SANTA_WAYPOINTS) {
    let best = Infinity;
    for (let i = 0; i < SANTA_PATH.samples; i++) best = Math.min(best, Math.hypot(SANTA_PATH.xs[i] - wx, SANTA_PATH.zs[i] - wz));
    assert.ok(best < 3, `passes ${wx},${wz} (${best} m)`);
  }
  for (let t = 0; t < SANTA_PERIOD_MS; t += 250) {
    const p = santaAt(SANTA_EPOCH_MS + t, {});
    assert.ok(p.x > WORLD.minX && p.x < WORLD.maxX && p.z > WORLD.minZ && p.z < WORLD.maxZ);
    assert.ok(Number.isFinite(p.heading) && Number.isFinite(p.turn) && Math.abs(p.turn) <= Math.PI);
    assert.ok(p.u >= 0 && p.u < 1);
  }
  const q = santaPoint(-0.25), r = santaPoint(0.75);
  assert.deepEqual([q.x, q.z], [r.x, r.z]);
});

test('the drop points: open ground on the real map, near the loop, one per player and day', () => {
  assert.equal(DROP_POINTS.length, 8);
  const water = world.areas.filter((a) => a.kind === 'water');
  DROP_POINTS.forEach((p, i) => {
    assert.equal(p.id, i);
    assert.ok(p.place.length > 3 && p.place.length <= 24, p.place);
    assert.ok(p.fromPath <= DROP_MAX_FROM_PATH_M, `${p.place}: ${p.fromPath} m from the loop`);
    const at = santaPoint(p.u);
    assert.ok(Math.abs(Math.hypot(at.x - p.x, at.z - p.z) - p.fromPath) < 0.01, 'u is the nearest place on the loop');
    for (const b of world.buildings) {
      assert.equal(inPoly(p.x, p.z, b.fp), false, `${p.place} is inside ${b.name || b.id}`);
      for (let k = 0; k < b.fp.length; k++) assert.ok(segDist(p.x, p.z, b.fp[k], b.fp[(k + 1) % b.fp.length]) >= 5, `${p.place} is within 5 m of ${b.name || b.id}`);
    }
    for (const w of water) assert.equal(inPoly(p.x, p.z, w.ring), false, `${p.place} is in the water`);
  });
  assert.equal(new Set(DROP_POINTS.map((p) => p.place)).size, 8);
  // fixed by who and day; spread over the points
  assert.equal(dropPointFor('acct-1', '2026-12-20'), dropPointFor('acct-1', '2026-12-20'));
  const seen = new Set();
  for (let i = 0; i < 400; i++) seen.add(dropPointFor(`acct-${i}`, '2026-12-20').id);
  assert.equal(seen.size, 8);
  const days = new Set();
  for (let d = 1; d <= 28; d++) days.add(dropPointFor('acct-1', `2026-12-${String(d).padStart(2, '0')}`).id);
  assert.ok(days.size >= 5, 'one player meets different points over the season');
  assert.equal(hash32('abc|2026-12-20|santa'), econHash32('abc|2026-12-20|santa'), 'the same hash as ECON uses');
});

test('a falling gift: from the sleigh to the point in 12 s, then on the point', () => {
  const p = DROP_POINTS[3];
  const t0 = SANTA_EPOCH_MS + 123_456;
  const from = santaAt(t0, {});
  const a = giftAt(p, t0, t0, {});
  assert.deepEqual([a.x, a.z, a.f], [from.x, from.z, 0]);
  const m = giftAt(p, t0, t0 + GIFT_FALL_MS / 2, {});
  assert.ok(Math.abs(m.x - (from.x + p.x) / 2) < 1e-9 && Math.abs(m.z - (from.z + p.z) / 2) < 1e-9 && m.f === 0.5);
  for (const dt of [GIFT_FALL_MS, GIFT_FALL_MS + 1, 86_400_000]) assert.deepEqual(giftAt(p, t0, t0 + dt, {}), { x: p.x, z: p.z, f: 1 });
  assert.equal(giftAt(p, t0, t0 - 5000, {}).f, 0, 'a clock a little behind shows the box at the sleigh, never beyond');
  assert.ok(GIFT_CATCH_R === 8);
});

test('the gift table: every draw maps to its row; never more than 25 Wolf Bucks; the list text names every row', () => {
  assert.equal(GIFT_OUTCOMES.reduce((s, o) => s + o.weight, 0), 100);
  const count = {};
  for (let r = 0; r < 100; r++) { const o = rollGift(() => r); count[o.id] = (count[o.id] || 0) + 1; }
  assert.deepEqual(count, { bell: 50, wb10: 25, wb15: 15, wb25: 10 });
  let asked = null;
  rollGift((n) => { asked = n; return 0; });
  assert.equal(asked, 100, 'one draw over the whole weight');
  for (let r = 0; r < 50; r++) assert.equal(rollGift(() => r, { wb: false }).id, 'bell');
  rollGift((n) => { asked = n; return 0; }, { wb: false });
  assert.equal(asked, 50);
  for (const bad of [-1, 100, 1.5, NaN, undefined]) assert.throws(() => rollGift(() => bad), /rng out of range/);
  const wb = GIFT_OUTCOMES.filter((o) => o.kind === 'wb');
  assert.equal(Math.max(...wb.map((o) => o.n)), GIFT_MAX_WB);
  assert.equal(GIFT_MAX_WB, 25);
  for (const o of wb) assert.equal(o.id, `wb${o.n}`, 'the id names the amount (the server maps a paid amount back to a row)');
  const mean = GIFT_OUTCOMES.reduce((s, o) => s + (o.kind === 'wb' ? o.n * o.weight : 0), 0) / 100;
  assert.equal(mean, 7.25);
  for (const o of GIFT_OUTCOMES) { assert.ok(GIFT_LIST_TEXT.includes(o.text), o.text); assert.equal(outcomeById(o.id), o); }
  assert.ok(!/%|chance|rare|odds|lucky/i.test(GIFT_LIST_TEXT), 'a plain list: no chances');
  assert.equal(outcomeById('wb0'), null);
  assert.equal(outcomeById(undefined), null);
});

test('frames: exactly the keys, a well-formed req, nothing else', () => {
  assert.deepEqual(validSeasonFrame({ t: 'season_hello' }), { t: 'season_hello', req: null });
  assert.deepEqual(validSeasonFrame({ t: 'season_catch', req: 'abcd-1234' }), { t: 'season_catch', req: 'abcd-1234' });
  assert.deepEqual(validSeasonFrame({ t: 'season_open', req: 'A_b-0123456789' }), { t: 'season_open', req: 'A_b-0123456789' });
  const bad = [
    null, undefined, 'season_hello', [], [{ t: 'season_hello' }], {}, { t: 'season_hello', req: 'abcd-1234' }, { t: 'season_hello', x: 1 },
    { t: 'season_catch' }, { t: 'season_catch', req: 'short' }, { t: 'season_catch', req: 'x'.repeat(33) }, { t: 'season_catch', req: 'has space 1' },
    { t: 'season_catch', req: 12345678 }, { t: 'season_open', req: 'abcd-1234', day: '2026-12-20' }, { t: 'season_state', req: 'abcd-1234' },
    { t: 'econ_hello' }, { t: ['season_hello'] },
  ];
  for (const m of bad) assert.equal(validSeasonFrame(m), null, JSON.stringify(m));
  assert.ok(JSON.stringify({ t: 'season_catch', req: 'x'.repeat(32) }).length <= SEASON_MAX_FRAME, 'the longest valid frame fits the limit');
});

test('the greetings are short lines with nothing to earn in them', () => {
  assert.ok(SANTA_GREETINGS.length >= 3);
  for (const g of SANTA_GREETINGS) assert.ok(g.length > 10 && g.length <= 60 && !/wolf bucks|\bwb\b/i.test(g), g);
});
