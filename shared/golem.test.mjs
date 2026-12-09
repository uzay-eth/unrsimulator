// The Giant Snow Golem's shared numbers and pure functions (shared/golem.js), as docs/designs/snow-golem.md states them:
// the wire names, the schedule in Reno time (DST included), HP scaling, the exact closest pass, hit validation, the
// reward roll under the daily caps, and the two event-only wear pieces in the item catalogue.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as G from './golem.js';
import {
  GOLEM_ACC_IDS, GOLEM_MSG, GOLEM_SPOT_FALLBACK, GOLEM_WEAR, computeGolemMaxHp, formatGolemCountdown, golemClosestApproach,
  golemDayKey, isGolemWear, nextScheduledSlot, parseGolemRewardNote, renoParts, resolveGolemSpot, rollGolemRewards,
  scheduledEventId, validGolemEventId, validGolemHit,
} from './golem.js';
import { ITEMS, itemById, rollBookChest, rollClothingBox, storeRack, wearItems, bandFor, isTradeable, validPrice } from './econ.js';
import { ACC_IDS, accOf } from './econ-season.js';
import { validAcc } from './protocol.js';
import { evalSnowArc, minDistToSnowArc, solveBallisticThrow } from '../server/snow/protocol.js';

test('the exact contract: constants and wire names', () => {
  assert.equal(G.GOLEM_PROTOCOL_V, 1);
  assert.equal(G.GOLEM_MAX_FRAME, 512);
  assert.deepEqual({ ...GOLEM_MSG }, {
    cfg: 'golem_cfg', hello: 'golem_hello', state: 'golem_state', hit: 'golem_hit', hitAck: 'golem_hit_ack',
    wave: 'golem_wave', defeat: 'golem_defeat', reward: 'golem_reward',
  });
  assert.ok(Object.isFrozen(GOLEM_MSG));
  assert.deepEqual([...G.GOLEM_SCHEDULE_HOURS], [12, 18, 21]);
  assert.equal(G.GOLEM_WARN_MS, 600_000);
  assert.equal(G.GOLEM_DURATION_MS, 480_000);
  assert.equal(G.GOLEM_DEFEAT_HOLD_MS, 8_000);
  assert.equal(G.GOLEM_ESCAPE_HOLD_MS, 6_000);
  assert.deepEqual({ ...G.GOLEM_SPOT_LOCAL }, { lx: 0, lz: -12, faceDeg: 0 });
  assert.deepEqual({ ...GOLEM_SPOT_FALLBACK }, { x: 137.43, y: 18.55, z: 495.51, rotY: 0.2055 });
  const nums = {
    GOLEM_BASE_HP: 300, GOLEM_HP_PER_PLAYER: 220, GOLEM_MAX_SCALED_PLAYERS: 50, GOLEM_HIT_DAMAGE: 10, GOLEM_CRIT_DAMAGE: 15,
    GOLEM_CRIT_DY: 4.9, GOLEM_MIN_DAMAGE: 30, GOLEM_HEIGHT: 6.8, GOLEM_TARGET_DY: 3.45,
    GOLEM_HIT_RADIUS: 3.75, GOLEM_CLIENT_HIT_RADIUS: 3.35, GOLEM_HIT_MIN_DY: -0.35,
    GOLEM_HIT_MAX_DY: 7.2, GOLEM_BODY_RADIUS: 2.45, GOLEM_LABEL_HIDE_RADIUS: 25.0, GOLEM_MAX_RANGE: 38.0, GOLEM_PILE_STOCK_RADIUS: 45.0,
    GOLEM_WAVE_RADIUS: 9.2, GOLEM_WAVE_TELEGRAPH_MS: 2200, GOLEM_WAVE_SLOW_MS: 3500, GOLEM_WAVE_SLOW_FACTOR: 0.55,
    GOLEM_WAVE_PUSH_SPEED: 11.5, GOLEM_WAVE_HOP_VY: 3.6, GOLEM_WAVE_SLIDE_S: 0.42,
    GOLEM_REWARD_XP: 40, GOLEM_REWARD_WB: 10, GOLEM_DAILY_EVENTS_CAP: 3, GOLEM_DAILY_XP_CAP: 120, GOLEM_DAILY_WB_CAP: 20,
    GOLEM_DAILY_CHEST_CAP: 1, GOLEM_DAILY_COSMETIC_CAP: 1, GOLEM_CHEST_CHANCE_PER_10000: 3500,
    GOLEM_SCARF_CHANCE_PER_10000: 400, GOLEM_CROWN_CHANCE_PER_10000: 400,
  };
  for (const [k, v] of Object.entries(nums)) assert.equal(G[k], v, k);
  assert.equal(G.GOLEM_RARITY, 'rare');
  assert.deepEqual({ ...G.GOLEM_BAND }, { min: 200, max: 20000 });
  assert.ok(G.GOLEM_CLIENT_HIT_RADIUS < G.GOLEM_HIT_RADIUS, 'the client aims inside what the server accepts');
  // the hazard ring stays clear of the Quad North Drift (9.7 m) and the arrival point (12 m)
  assert.ok(G.GOLEM_WAVE_RADIUS < 9.7 && G.GOLEM_WAVE_RADIUS < 12);
});

test('the two event-only pieces: catalogue records, colours of their own, tradeable in the rare band, never in a pool', () => {
  assert.equal(GOLEM_WEAR.length, 2);
  assert.ok(Object.isFrozen(GOLEM_WEAR));
  assert.deepEqual({ ...GOLEM_WEAR[0], band: { ...GOLEM_WEAR[0].band } }, {
    id: 'wear.top.golem-scarf', name: 'Golem Scarf', category: 'wear', stack: 1, tradeable: true, wearSlot: 'top',
    color: 0x3b76a8, rarity: 'rare', band: { min: 200, max: 20000 }, acc: 'golem-scarf', eventOnly: true,
  });
  assert.deepEqual({ ...GOLEM_WEAR[1], band: { ...GOLEM_WEAR[1].band } }, {
    id: 'wear.hat.frost-crown', name: 'Frost Crown', category: 'wear', stack: 1, tradeable: true, wearSlot: 'hat',
    color: 0x7ec8e3, rarity: 'rare', band: { min: 200, max: 20000 }, acc: 'frost-crown', eventOnly: true,
  });
  assert.deepEqual([...GOLEM_ACC_IDS], ['golem-scarf', 'frost-crown']);
  assert.equal(isGolemWear('wear.top.golem-scarf'), true);
  assert.equal(isGolemWear('wear.hat.frost-crown'), true);
  assert.equal(isGolemWear('wear.hat.santa-hat'), false);
  assert.equal(isGolemWear(null), false);

  const avatar = readFileSync(new URL('../src/avatar/index.js', import.meta.url), 'utf8');
  const creator = new Set([...avatar.matchAll(/0x[0-9a-fA-F]{6}/g)].map((m) => Number(m[0])));
  const otherColors = new Set(ITEMS.filter((it) => it.category === 'wear' && !it.eventOnly).map((it) => it.color));
  for (const it of GOLEM_WEAR) {
    assert.equal(itemById(it.id), it, 'the catalogue holds the same record');
    assert.equal(ITEMS.filter((x) => x.id === it.id).length, 1);
    assert.equal(otherColors.has(it.color), false, `${it.id}: a colour of its own`);
    assert.equal(creator.has(it.color), false, `${it.id}: not a creator colour`);
    assert.equal(isTradeable(it.id), true);
    assert.deepEqual(bandFor(it.id), { min: 200, max: 20000 });
    assert.equal(validPrice(it.id, 200), true);
    assert.equal(validPrice(it.id, 199), false);
    assert.equal(validPrice(it.id, 20001), false);
    assert.deepEqual(validAcc([it.acc]), [it.acc]);
    assert.ok(ACC_IDS.includes(it.acc), 'a look can draw it');
  }
  assert.deepEqual(accOf(['wear.hat.frost-crown', 'wear.top.golem-scarf']), ['frost-crown', 'golem-scarf']);
  // never drawn: the rare pool, Clothing Boxes, Book Chests, the weekly rack
  const golem = new Set(GOLEM_WEAR.map((it) => it.id));
  for (const r of ['common', 'uncommon', 'rare']) for (const it of wearItems(r)) assert.equal(golem.has(it.id), false, r);
  assert.ok(wearItems('rare').length > 0);
  let seed = 11;
  const rng = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed % n; };
  for (let i = 0; i < 20000; i++) {
    for (const d of rollClothingBox({ rng })) assert.equal(golem.has(d.id), false);
    for (const d of rollBookChest({ rng, need: {}, pity: null })) assert.equal(golem.has(d.id), false);
  }
  for (const week of ['2026-12-07', '2026-12-14', '2027-01-04', '2027-06-07']) for (const it of storeRack(week)) assert.equal(golem.has(it.id), false);
});

test('computeGolemMaxHp: 300 + (clamp(n, 1, 50) - 1) * 220', () => {
  assert.equal(computeGolemMaxHp(1), 300);
  assert.equal(computeGolemMaxHp(3), 740);
  assert.equal(computeGolemMaxHp(10), 2280);
  assert.equal(computeGolemMaxHp(30), 6680);
  assert.equal(computeGolemMaxHp(50), 11080);
  assert.equal(computeGolemMaxHp(500), 11080);
  assert.equal(computeGolemMaxHp(0), 300);
  assert.equal(computeGolemMaxHp(-4), 300);
  assert.equal(computeGolemMaxHp(NaN), 300);
  assert.equal(computeGolemMaxHp('7'), 300 + 6 * 220);
});

test('formatGolemCountdown', () => {
  assert.equal(formatGolemCountdown(582_000), '09:42');
  assert.equal(formatGolemCountdown(600_000), '10:00');
  assert.equal(formatGolemCountdown(581_001), '09:42', 'whole seconds rounded up');
  assert.equal(formatGolemCountdown(0), '00:00');
  assert.equal(formatGolemCountdown(-5), '00:00');
  assert.equal(formatGolemCountdown(NaN), '00:00');
  assert.equal(formatGolemCountdown(3_723_000), '1:02:03');
});

test('validGolemHit: the key allow-list, finite coordinates in the world, the optional flight time', () => {
  assert.deepEqual(validGolemHit({ t: 'golem_hit', s: 4, p: [137, 20, 495] }), { s: 4, p: [137, 20, 495] });
  assert.deepEqual(validGolemHit({ t: 'golem_hit', s: 4, p: [137, 20, 495], f: 0.8 }), { s: 4, p: [137, 20, 495], f: 0.8 });
  const bad = [null, [], 'x', {}, { t: 'golem_hit', s: 0, p: [1, 1, 1] }, { t: 'golem_hit', s: 1.5, p: [1, 1, 1] },
    { t: 'golem_hit', s: 1, p: [1, 1] }, { t: 'golem_hit', s: 1, p: [1, NaN, 1] }, { t: 'golem_hit', s: 1, p: [1, 1, Infinity] },
    { t: 'golem_hit', s: 1, p: [99999, 1, 1] }, { t: 'golem_hit', s: 1, p: [1, 1, 1], f: -1 }, { t: 'golem_hit', s: 1, p: [1, 1, 1], f: 9 },
    { t: 'golem_hit', s: 1, p: [1, 1, 1], crit: true }, { t: 'golem_hit', s: 1, p: [1, 1, 1], dmg: 99 }, { t: 'golem_hello', s: 1, p: [1, 1, 1] },
    { t: 'golem_hit', s: 0x80000000, p: [1, 1, 1] }, { t: 'golem_hit', s: '1', p: [1, 1, 1] }];
  for (const m of bad) assert.equal(validGolemHit(m), null, JSON.stringify(m));
});

test('golemClosestApproach: the exact pass by the axis matches a dense sampling of the parabola', () => {
  const spot = { x: 137.43, y: 18.55, z: 495.51 };
  let worst = 0;
  let seed = 3;
  const r = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  for (let k = 0; k < 400; k++) {
    const a = r() * Math.PI * 2, d = 4 + r() * 30;
    const o = [spot.x + Math.cos(a) * d, spot.y + 1.5, spot.z + Math.sin(a) * d];
    const v = solveBallisticThrow(o, [spot.x + (r() - 0.5) * 6, spot.y + 1 + r() * 4, spot.z + (r() - 0.5) * 6], 12 + r() * 12);
    const tLo = r() * 0.5, tHi = tLo + r() * 2.5;
    const ca = golemClosestApproach(o, v, spot, tLo, tHi, 15);
    assert.ok(ca.tau >= tLo - 1e-9 && ca.tau <= tHi + 1e-9);
    let best = Infinity;
    for (let i = 0; i <= 4000; i++) {
      const t = tLo + ((tHi - tLo) * i) / 4000;
      const p = evalSnowArc(o, v, t, 15);
      best = Math.min(best, Math.hypot(p[0] - spot.x, p[2] - spot.z));
    }
    assert.ok(ca.dist <= best + 1e-9, 'never worse than any sample');
    worst = Math.max(worst, best - ca.dist);
    const p = evalSnowArc(o, v, ca.tau, 15);
    assert.ok(Math.abs(p[1] - ca.y) < 1e-9 && Math.abs(p[0] - ca.x) < 1e-9 && Math.abs(p[2] - ca.z) < 1e-9);
  }
  assert.ok(worst < 0.05, `sampling resolution only: ${worst}`);
  // a ball thrown straight up at the axis: zero horizontal speed
  const up = golemClosestApproach([spot.x + 1, 20, spot.z], [0, 5, 0], spot, 0.1, 0.5, 15);
  assert.equal(up.tau, 0.1);
  assert.ok(Math.abs(up.dist - 1) < 1e-9);
  void minDistToSnowArc;
});

test('Reno time: day keys, wall clock to instant, PST and PDT, both DST changes', () => {
  // 2026-12-09 12:00 PST = 20:00 UTC
  const noonDec = Date.UTC(2026, 11, 9, 20, 0, 0);
  assert.deepEqual(renoParts(noonDec), { y: 2026, mo: 12, d: 9, h: 12, mi: 0, s: 0 });
  assert.equal(G.renoWallToMs(2026, 12, 9, 12), noonDec);
  assert.equal(golemDayKey(noonDec), '2026-12-09');
  assert.equal(golemDayKey(Date.UTC(2026, 11, 10, 7, 59, 59)), '2026-12-09', '23:59:59 Reno is still the 9th');
  assert.equal(golemDayKey(Date.UTC(2026, 11, 10, 8, 0, 0)), '2026-12-10');
  // July (PDT, UTC-7): 18:00 Reno = 01:00 UTC next day
  assert.equal(G.renoWallToMs(2026, 7, 4, 18), Date.UTC(2026, 6, 5, 1, 0, 0));
  // spring forward 2027-03-14: noon is PDT (19:00 UTC), the day before is PST (20:00 UTC)
  assert.equal(G.renoWallToMs(2027, 3, 13, 12), Date.UTC(2027, 2, 13, 20, 0, 0));
  assert.equal(G.renoWallToMs(2027, 3, 14, 12), Date.UTC(2027, 2, 14, 19, 0, 0));
  // fall back 2026-11-01: noon is PST (20:00 UTC), the day before PDT (19:00 UTC)
  assert.equal(G.renoWallToMs(2026, 10, 31, 12), Date.UTC(2026, 9, 31, 19, 0, 0));
  assert.equal(G.renoWallToMs(2026, 11, 1, 12), Date.UTC(2026, 10, 1, 20, 0, 0));
});

test('nextScheduledSlot: 12:00, 18:00, 21:00 Reno daily, ids, warn times, the grace for a late start, DST days', () => {
  const at = (y, mo, d, h, mi = 0) => G.renoWallToMs(y, mo, d, h) + mi * 60_000;
  let s = nextScheduledSlot(at(2026, 12, 9, 9));
  assert.deepEqual(s, { eventId: 'reno-2026-12-09-12', dayKey: '2026-12-09', hour: 12, landsAt: at(2026, 12, 9, 12), warnAt: at(2026, 12, 9, 12) - 600_000 });
  s = nextScheduledSlot(at(2026, 12, 9, 12));
  assert.equal(s.eventId, 'reno-2026-12-09-18', 'a landing time itself is not ahead any more');
  s = nextScheduledSlot(at(2026, 12, 9, 12, 1), { graceMs: 120_000 });
  assert.equal(s.eventId, 'reno-2026-12-09-12', 'inside the 2-minute grace');
  s = nextScheduledSlot(at(2026, 12, 9, 12, 2), { graceMs: 120_000 });
  assert.equal(s.eventId, 'reno-2026-12-09-18', 'past the grace');
  s = nextScheduledSlot(at(2026, 12, 9, 21, 30));
  assert.equal(s.eventId, 'reno-2026-12-10-12');
  assert.equal(s.landsAt, Date.UTC(2026, 11, 10, 20, 0, 0));
  // across New Year
  assert.equal(nextScheduledSlot(at(2026, 12, 31, 22)).eventId, 'reno-2027-01-01-12');
  // spring forward day: 12:00 PDT
  s = nextScheduledSlot(at(2027, 3, 14, 3));
  assert.equal(s.eventId, 'reno-2027-03-14-12');
  assert.equal(s.landsAt, Date.UTC(2027, 2, 14, 19, 0, 0));
  assert.equal(new Date(s.landsAt).getTime() - new Date(nextScheduledSlot(at(2027, 3, 13, 3)).landsAt).getTime(), 23 * 3600_000, 'a 23-hour day');
  // fall back day: 12:00 PST, a 25-hour day
  s = nextScheduledSlot(at(2026, 11, 1, 3));
  assert.equal(s.landsAt, Date.UTC(2026, 10, 1, 20, 0, 0));
  assert.equal(s.landsAt - nextScheduledSlot(at(2026, 10, 31, 3)).landsAt, 25 * 3600_000);
  // every slot across a year is at exactly hh:00:00 Reno and 3 a day
  let t = at(2026, 12, 1, 0);
  const seen = new Map();
  for (let i = 0; i < 3 * 400; i++) {
    const n = nextScheduledSlot(t);
    const p = renoParts(n.landsAt);
    assert.ok(G.GOLEM_SCHEDULE_HOURS.includes(p.h) && p.mi === 0 && p.s === 0, n.eventId);
    assert.equal(n.eventId, scheduledEventId(n.dayKey, p.h));
    seen.set(n.dayKey, (seen.get(n.dayKey) || 0) + 1);
    t = n.landsAt;
  }
  for (const [day, c] of seen) if (day !== [...seen.keys()].at(-1)) assert.equal(c, 3, day);
});

test('event ids and reward notes', () => {
  assert.equal(validGolemEventId('reno-2026-12-09-12'), true);
  assert.equal(validGolemEventId('reno-2026-12-09-13'), false);
  assert.equal(validGolemEventId('admin-1765300000000-3'), true);
  assert.equal(validGolemEventId('admin-x-3'), false);
  assert.equal(validGolemEventId(''), false);
  assert.deepEqual(parseGolemRewardNote('2026-12-09#reno-2026-12-09-21'), { dayKey: '2026-12-09', eventId: 'reno-2026-12-09-21' });
  assert.equal(parseGolemRewardNote('2026-12-09#nope'), null);
  assert.equal(parseGolemRewardNote(null), null);
  assert.equal(G.golemRewardNote('2026-12-09', 'admin-1-1'), '2026-12-09#admin-1-1');
});

test('resolveGolemSpot: from the Quad frame of the released map, the fallback without one', () => {
  const world = JSON.parse(readFileSync(new URL('../public/data/world.json', import.meta.url), 'utf8'));
  const s = resolveGolemSpot(world);
  assert.equal(s.x, 137.43);
  assert.equal(s.z, 495.51);
  assert.equal(s.y, 18.55);
  assert.ok(Math.abs(s.rotY - 0.2055) < 1e-4);
  assert.deepEqual(resolveGolemSpot(null), { ...GOLEM_SPOT_FALLBACK });
  assert.deepEqual(resolveGolemSpot({ areas: [] }, () => 20), { ...GOLEM_SPOT_FALLBACK, y: 20 });
  assert.equal(resolveGolemSpot(world, () => NaN).y, 18.55);
  assert.equal(resolveGolemSpot(world, () => { throw new Error('x'); }).y, 18.55);
  // clear of every building by more than 34 m
  let nearest = Infinity;
  for (const b of world.buildings) for (const p of b.fp) nearest = Math.min(nearest, Math.hypot(p[0] - s.x, p[1] - s.z));
  assert.ok(nearest > 34, `nearest building corner ${nearest}`);
});

test('rollGolemRewards: daily caps, guaranteed XP, WB clamp, chest 35 %, scarf/crown 4 % each, guests bound', () => {
  const fixed = (...vals) => { const f = (n) => { f.calls++; assert.equal(n, 10000); return vals.length ? vals.shift() : 9999; }; f.calls = 0; return f; };
  const zero = { eventsPaid: 0, xpPaid: 0, silverPaid: 0, chestsPaid: 0, cosmetics: 0 };
  let r = rollGolemRewards(fixed(3499, 399), zero);
  assert.deepEqual(r, { rewarded: true, xp: 40, silver: 10, chest: 1, cosmetic: 'wear.top.golem-scarf', bound: 0, cappedWb: 0 });
  r = rollGolemRewards(fixed(3500, 400), zero, { isGuest: true });
  assert.deepEqual(r, { rewarded: true, xp: 40, silver: 10, chest: 0, cosmetic: 'wear.hat.frost-crown', bound: 1, cappedWb: 0 });
  r = rollGolemRewards(fixed(0, 799), zero);
  assert.equal(r.cosmetic, 'wear.hat.frost-crown');
  r = rollGolemRewards(fixed(0, 800), zero);
  assert.equal(r.cosmetic, '');
  // the second event of the day: WB capped to the 10 left; the third: 0 WB, still XP; the fourth: nothing, no roll
  r = rollGolemRewards(fixed(), { ...zero, eventsPaid: 2, xpPaid: 80, silverPaid: 20 });
  assert.deepEqual([r.xp, r.silver, r.cappedWb], [40, 0, 10]);
  r = rollGolemRewards(fixed(), { ...zero, eventsPaid: 1, silverPaid: 15 });
  assert.deepEqual([r.silver, r.cappedWb], [5, 5]);
  const f = fixed();
  r = rollGolemRewards(f, { ...zero, eventsPaid: 3, xpPaid: 120, silverPaid: 20 });
  assert.equal(r.rewarded, false);
  assert.deepEqual([r.xp, r.silver, r.chest, r.cosmetic], [0, 0, 0, '']);
  assert.equal(f.calls, 0, 'the day is over: no draw');
  // a chest and a cosmetic already today: no further roll for them
  const g = fixed(0, 0);
  r = rollGolemRewards(g, { ...zero, eventsPaid: 1, chestsPaid: 1, cosmetics: 1 });
  assert.deepEqual([r.chest, r.cosmetic, g.calls], [0, '', 0]);
  // statistics over a seeded stream
  let seed = 99;
  const rng = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
  let chests = 0, scarves = 0, crowns = 0;
  const N = 100_000;
  for (let i = 0; i < N; i++) {
    const x = rollGolemRewards(rng, zero);
    chests += x.chest; if (x.cosmetic === 'wear.top.golem-scarf') scarves++; if (x.cosmetic === 'wear.hat.frost-crown') crowns++;
  }
  assert.ok(Math.abs(chests / N - 0.35) < 0.01, `chest ${chests / N}`);
  assert.ok(Math.abs(scarves / N - 0.04) < 0.005, `scarf ${scarves / N}`);
  assert.ok(Math.abs(crowns / N - 0.04) < 0.005, `crown ${crowns / N}`);
});
