// Broom Master catalogue and rules (docs/designs/broom-master.md). Pure data and pure functions, shared by the server
// (prices, odds, the roll), the client (what the panel shows before a press) and the sim (tools/broom-sim.mjs).
// Every number a player is shown comes from this file; the server rolls and charges from the same tables.
import { KINDS } from './hunt.js';

/** The hunt's rare find kinds: a press from +6, +7 or +8 takes rare finds of any ONE of these, the player's choice. */
export const RARE_KINDS = Object.freeze(KINDS.filter((k) => k.tier === 'rare').map((k) => k.id));
export const COMMON_KINDS = Object.freeze(KINDS.filter((k) => k.tier === 'common').map((k) => k.id));

/**
 * The six woods. `common` is the find kind its presses from +0..+5 take (shared/hunt.js kind ids); `buyKind` x `buyQty`
 * is what the Master takes with `price` Wolf Bucks to make one. Looks only: a wood changes no flight number.
 */
export const WOODS = Object.freeze([
  { id: 'pine', name: 'Ponderosa Pine', price: 0, buyKind: null, buyQty: 0, common: 'cone', starter: true },
  { id: 'aspen', name: 'Quaking Aspen', price: 150, buyKind: 'leaf', buyQty: 12, common: 'leaf' },
  { id: 'juniper', name: 'Utah Juniper', price: 200, buyKind: 'pebble', buyQty: 12, common: 'pebble' },
  { id: 'sage', name: 'Big Sagebrush', price: 250, buyKind: 'crane', buyQty: 12, common: 'crane' },
  { id: 'mahogany', name: 'Curl-leaf Mountain Mahogany', price: 500, buyKind: 'compass', buyQty: 3, common: 'cone' },
  { id: 'bristlecone', name: 'Great Basin Bristlecone Pine', price: 900, buyKind: 'lens', buyQty: 6, common: 'pebble' },
].map((w) => Object.freeze(w)));
export const WOOD_IDS = Object.freeze(WOODS.map((w) => w.id));
export const STARTER_WOOD = 'pine';
export const woodById = (id) => (typeof id === 'string' ? WOODS.find((w) => w.id === id) || null : null);
/** Stable small integer of a wood on the wire ({t:'broom', w}); -1 for an unknown id. */
export const woodIndex = (id) => WOOD_IDS.indexOf(id);
export const woodAt = (i) => (Number.isInteger(i) && i >= 0 && i < WOODS.length ? WOODS[i] : null);

export const MAX_LEVEL = 9;

/**
 * One row per attempt, by the level the broom has now (0..8). Chances are basis points (10000 = 100%).
 *   wb      Wolf Bucks burned by the attempt, success or not
 *   finds   how many finds the attempt takes (the wood's `common` kind for tier 'common', its `rare` kind for 'rare')
 *   ok      base chance that the broom gains a level
 *   drop    chance that a FAILED attempt loses one level (0 below +7; a broom is never destroyed and never loses more)
 */
export const STEPS = Object.freeze([
  { from: 0, wb: 15, finds: 2, tier: 'common', ok: 9500, drop: 0 },
  { from: 1, wb: 20, finds: 2, tier: 'common', ok: 9000, drop: 0 },
  { from: 2, wb: 30, finds: 3, tier: 'common', ok: 8000, drop: 0 },
  { from: 3, wb: 45, finds: 3, tier: 'common', ok: 7000, drop: 0 },
  { from: 4, wb: 60, finds: 4, tier: 'common', ok: 6000, drop: 0 },
  { from: 5, wb: 80, finds: 5, tier: 'common', ok: 5000, drop: 0 },
  { from: 6, wb: 110, finds: 1, tier: 'rare', ok: 4000, drop: 0 },
  { from: 7, wb: 150, finds: 1, tier: 'rare', ok: 3000, drop: 3333 },
  { from: 8, wb: 220, finds: 2, tier: 'rare', ok: 2500, drop: 5000 },
].map((s) => Object.freeze(s)));

/** The Master's patience: each failed attempt in a row at the same level adds this much to `ok`, up to the cap. */
export const PATIENCE_STEP = 200;  // +2 percentage points per failure
export const PATIENCE_MAX = 1000;  // at most +10 percentage points
export const MAX_FAILS = PATIENCE_MAX / PATIENCE_STEP; // the stored counter stops here (5)

export const isLevel = (n) => Number.isInteger(n) && n >= 0 && n <= MAX_LEVEL;
export const isFails = (n) => Number.isInteger(n) && n >= 0 && n <= MAX_FAILS;
export const stepAt = (level) => (Number.isInteger(level) && level >= 0 && level < MAX_LEVEL ? STEPS[level] : null);

/** The chance to go up at (level, fails), in basis points: the step's base plus patience, never above 10000. */
export function okChance(level, fails = 0) {
  const step = stepAt(level);
  if (!step || !isFails(fails)) return null;
  return Math.min(10000, step.ok + Math.min(PATIENCE_MAX, fails * PATIENCE_STEP));
}

/**
 * What a press on (wood, level, fails) costs and can do; null when there is no such press (unknown wood, +9).
 * -> { wb, tier, kind, finds, ok, dropBp, stayBp, dropOnFail }
 *    kind: the one find kind a 'common' press takes (the wood's), or null for a 'rare' press (any ONE of RARE_KINDS).
 *    ok + stayBp + dropBp = 10000, the three chances the panel shows: goes up, stays, drops one level.
 */
export function attemptOf(woodId, level, fails = 0) {
  const wood = woodById(woodId);
  const step = stepAt(level);
  const ok = okChance(level, fails);
  if (!wood || !step || ok == null) return null;
  const miss = 10000 - ok;
  const dropBp = Math.round((miss * step.drop) / 10000);
  return {
    wb: step.wb, tier: step.tier, kind: step.tier === 'rare' ? null : wood.common, finds: step.finds,
    ok, dropBp, stayBp: miss - dropBp, dropOnFail: step.drop,
  };
}

/** May a press on (wood, level) be paid with finds of `kind`? The wood's own common kind, or any rare kind from +6. */
export function payKindOk(woodId, level, kind) {
  const a = attemptOf(woodId, level, 0);
  if (!a || typeof kind !== 'string') return false;
  return a.tier === 'rare' ? RARE_KINDS.includes(kind) : kind === a.kind;
}

/**
 * The roll. r1 and r2 are independent uniform integers in 0..9999 drawn by the server (node:crypto randomInt).
 * -> { outcome: 'up' | 'stay' | 'drop', level, fails } for the broom after the attempt. Pure, so a replayed request
 * can be checked against its stored numbers and the sim uses the server's own rule.
 */
export function resolveAttempt(level, fails, r1, r2) {
  const step = stepAt(level);
  if (!step || !isFails(fails)) return null;
  const inRange = (r) => Number.isInteger(r) && r >= 0 && r < 10000;
  if (!inRange(r1) || !inRange(r2)) return null;
  const ok = okChance(level, fails);
  if (r1 < ok) return { outcome: 'up', level: level + 1, fails: 0 };
  if (step.drop > 0 && r2 < step.drop) return { outcome: 'drop', level: level - 1, fails: 0 };
  return { outcome: 'stay', level, fails: Math.min(MAX_FAILS, fails + 1) };
}

/** What buying a wood costs: { wb, kind, finds } (the starter is free and owned by everyone); null for an unknown wood. */
export function priceOf(woodId) {
  const w = woodById(woodId);
  return w && !w.starter ? { wb: w.price, kind: w.buyKind, finds: w.buyQty } : null;
}

// ---- what a level does ----------------------------------------------------------------------------------------------
/** Glow tier of a level: 0 none, 1 faint glow (+4), 2 glow and a trail (+7), 3 bright glow and a sparkle trail (+9). */
export const glowTier = (level) => (level >= 9 ? 3 : level >= 7 ? 2 : level >= 4 ? 1 : 0);
/** Top-speed bonus by level, in percent of cruise and dash speed. The whole table is at most SPEED_BONUS_MAX_PCT. */
export const SPEED_BONUS_PCT = Object.freeze([0, 0, 0, 0, 1, 1, 2, 3, 4, 5]);
export const SPEED_BONUS_MAX_PCT = 5;
/** Comfort: how much faster the broom reaches its top speed, in percent, by level (+2 per level). */
export const ACCEL_BONUS_PCT = Object.freeze([0, 2, 4, 6, 8, 10, 12, 14, 16, 18]);
export const speedMul = (level) => 1 + (isLevel(level) ? SPEED_BONUS_PCT[level] : 0) / 100;
export const accelMul = (level) => 1 + (isLevel(level) ? ACCEL_BONUS_PCT[level] : 0) / 100;

// ---- protocol (docs/PROTOCOL.md, "Broom Master additions") ----------------------------------------------------------
export const BROOM_MSG = Object.freeze({
  cfg: 'broom_cfg', hello: 'broom_hello', state: 'broom_state', buy: 'broom_buy', up: 'broom_up',
  equip: 'broom_equip', result: 'broom_result',
});
export const BROOM_MAX_FRAME = 256;
/** The ECON ledger kind of every Wolf Buck the Broom Master burns. */
export const BROOM_LEDGER_KIND = 'broom';
/**
 * A client request id: 8..29 of [A-Za-z0-9_-]. The server stores it in the economy's request table as
 * BROOM_REQ_PREFIX + id (that table takes at most 32 characters, shared/econ.js REQ_RE).
 */
export const BROOM_REQ_RE = /^[A-Za-z0-9_-]{8,29}$/;
export const BROOM_REQ_PREFIX = 'bm_';
/** The roll as the panel shows it: "needed N or less, rolled R" on a 0.01..100.00 scale (r < need <=> r + 1 <= need). */
export const shownRoll = (r) => (r + 1) / 100;
export const shownNeed = (bp) => bp / 100;

/** A skin on the wire and in the renderer: { wood: <id>, level: 0..9 }. Anything else is the plain starter broom. */
export function cleanSkin(s) {
  const wood = woodById(s?.wood) ? s.wood : woodAt(s?.w)?.id || STARTER_WOOD;
  const lv = isLevel(s?.level) ? s.level : isLevel(s?.lv) ? s.lv : 0;
  return { wood, level: lv };
}
