// Giant Snow Golem world event (docs/designs/snow-golem.md): the numbers, the two event-only wear pieces, the wire
// names and the pure functions the server and the client both use. Plain data and pure functions: no three.js, no DOM,
// no network. This file imports nothing from shared/econ.js (econ.js and econ-season.js import the pieces from here).
import { WORLD } from './protocol.js';
import { quadFrame, quadOutline } from './quad-hub.js';

export const GOLEM_PROTOCOL_V = 1;
/** The largest golem_* frame a client may send (bytes). */
export const GOLEM_MAX_FRAME = 512;

export const GOLEM_MSG = Object.freeze({
  cfg: 'golem_cfg',
  hello: 'golem_hello',
  state: 'golem_state',
  hit: 'golem_hit',
  hitAck: 'golem_hit_ack',
  wave: 'golem_wave',
  defeat: 'golem_defeat',
  reward: 'golem_reward',
});

// ---- schedule (Reno wall clock, America/Los_Angeles, DST-aware) ----
export const GOLEM_TIME_ZONE = 'America/Los_Angeles';
/** Reno hours a scheduled Golem lands at, every day. */
export const GOLEM_SCHEDULE_HOURS = Object.freeze([12, 18, 21]);
export const GOLEM_WARN_MS = 600_000;
export const GOLEM_DURATION_MS = 480_000;
export const GOLEM_DEFEAT_HOLD_MS = 8_000;
export const GOLEM_ESCAPE_HOLD_MS = 6_000;
/** A server that starts after a slot's landing time may still run it this long after (never later). */
export const GOLEM_LATE_START_MS = 120_000;

// ---- where it stands ----
/** The Quad arena spot in shared/quad-hub.js's Quad frame (read-only there): the open lawn north of the arrival point. */
export const GOLEM_SPOT_LOCAL = Object.freeze({ lx: 0, lz: -12, faceDeg: 0 });
/** The same spot in world metres from the released map, for a map without the Quad's outline. */
export const GOLEM_SPOT_FALLBACK = Object.freeze({ x: 137.43, y: 18.55, z: 495.51, rotY: 0.2055 });

const r2 = (v) => Math.round(v * 100) / 100;
const r4 = (v) => Math.round(v * 10000) / 10000;

/**
 * The Golem's world spot: { x, y, z, rotY }. x/z from the Quad frame of `world` (public/data/world.json) when its outline
 * is there, else the fallback; y from heightAt(x, z) when given and finite, else the fallback's.
 */
export function resolveGolemSpot(world, heightAt) {
  let x = GOLEM_SPOT_FALLBACK.x;
  let z = GOLEM_SPOT_FALLBACK.z;
  let rotY = GOLEM_SPOT_FALLBACK.rotY;
  try {
    const f = quadFrame(quadOutline(world));
    if (f) {
      const [wx, wz] = f.toWorld(GOLEM_SPOT_LOCAL.lx, GOLEM_SPOT_LOCAL.lz);
      if (Number.isFinite(wx) && Number.isFinite(wz) && Number.isFinite(f.rotY)) { x = r2(wx); z = r2(wz); rotY = r4(f.rotY); }
    }
  } catch { /* the fallback */ }
  let y = GOLEM_SPOT_FALLBACK.y;
  if (typeof heightAt === 'function') {
    try {
      const h = Number(heightAt(x, z));
      if (Number.isFinite(h)) y = r2(h);
    } catch { /* the fallback */ }
  }
  return { x, y, z, rotY };
}

// ---- combat ----
export const GOLEM_BASE_HP = 300;
export const GOLEM_HP_PER_PLAYER = 220;
export const GOLEM_MAX_SCALED_PLAYERS = 50;
/** maxHp stops growing once hp / maxHp is at or below this share. */
export const GOLEM_SCALE_MIN_HP_SHARE = 0.2;
export const GOLEM_HIT_DAMAGE = 10;
export const GOLEM_CRIT_DAMAGE = 15;
/** A hit whose server-computed arc height is at least spot.y + this is a crown/head hit. */
export const GOLEM_CRIT_DY = 4.9;
/** Damage a holder needs in one event to be rewarded. */
export const GOLEM_MIN_DAMAGE = 30;
/** Rendered height of the Giant Snow Golem (~3.9x a 1.75 m student). */
export const GOLEM_HEIGHT = 6.8;
/** Default chest-center target height above spot.y for client aim assist and throws. */
export const GOLEM_TARGET_DY = 3.45;
export const GOLEM_HIT_RADIUS = 3.75;
/** What the client aims and collides with: smaller than the server's, so a client hit is never refused for a few cm. */
export const GOLEM_CLIENT_HIT_RADIUS = 3.35;
export const GOLEM_HIT_MIN_DY = -0.35;
export const GOLEM_HIT_MAX_DY = 7.2;
export const GOLEM_BODY_RADIUS = 2.45;
/** World labels within this horizontal radius of an active Golem are suppressed. */
export const GOLEM_LABEL_HIDE_RADIUS = 25.0;
export const GOLEM_MAX_RANGE = 38.0;
/** The thrower's accepted position may be this far from the Golem (the throw origin: GOLEM_MAX_RANGE). */
export const GOLEM_MAX_PLAYER_RANGE = 42.0;
export const GOLEM_PILE_STOCK_RADIUS = 45.0;

// ---- Snow Shockwave ----
export const GOLEM_WAVE_RADIUS = 9.2;
export const GOLEM_WAVE_TELEGRAPH_MS = 2200;
export const GOLEM_WAVE_SLOW_MS = 3500;
export const GOLEM_WAVE_SLOW_FACTOR = 0.55;
export const GOLEM_WAVE_PUSH_SPEED = 11.5;
export const GOLEM_WAVE_HOP_VY = 3.6;
export const GOLEM_WAVE_SLIDE_S = 0.42;
export const GOLEM_WAVE_FIRST_MS = 12_000;
export const GOLEM_WAVE_GAP_MS = Object.freeze([16_000, 22_000]);

// ---- rewards (per holder, per Reno day) ----
export const GOLEM_REWARD_XP = 40;
export const GOLEM_REWARD_WB = 10;
export const GOLEM_DAILY_EVENTS_CAP = 3;
export const GOLEM_DAILY_XP_CAP = 120;
export const GOLEM_DAILY_WB_CAP = 20;
export const GOLEM_DAILY_CHEST_CAP = 1;
export const GOLEM_DAILY_COSMETIC_CAP = 1;
export const GOLEM_CHEST_CHANCE_PER_10000 = 3500;
export const GOLEM_SCARF_CHANCE_PER_10000 = 400;
export const GOLEM_CROWN_CHANCE_PER_10000 = 400;
export const GOLEM_CHEST_KIND = 'chest.book';

// ---- the two event-only wear pieces ----
export const GOLEM_RARITY = 'rare';
export const GOLEM_BAND = Object.freeze({ min: 200, max: 20000 });

/**
 * Golem Scarf and Frost Crown: ordinary rare wear (tradeable, the rare market band) that only the Golem drops.
 * `eventOnly` keeps them out of every Clothing Box, Book Chest, weekly rack and stall pool (shared/econ.js).
 */
export const GOLEM_WEAR = Object.freeze([
  Object.freeze({
    id: 'wear.top.golem-scarf', name: 'Golem Scarf', category: 'wear', stack: 1, tradeable: true, wearSlot: 'top',
    color: 0x3b76a8, rarity: GOLEM_RARITY, band: GOLEM_BAND, acc: 'golem-scarf', eventOnly: true,
  }),
  Object.freeze({
    id: 'wear.hat.frost-crown', name: 'Frost Crown', category: 'wear', stack: 1, tradeable: true, wearSlot: 'hat',
    color: 0x7ec8e3, rarity: GOLEM_RARITY, band: GOLEM_BAND, acc: 'frost-crown', eventOnly: true,
  }),
]);
export const GOLEM_SCARF_ID = GOLEM_WEAR[0].id;
export const GOLEM_CROWN_ID = GOLEM_WEAR[1].id;
export const GOLEM_ACC_IDS = Object.freeze(['golem-scarf', 'frost-crown']);
const GOLEM_WEAR_IDS = new Set(GOLEM_WEAR.map((it) => it.id));
/** Every item kind a golem_reward ledger row may carry (null: a Wolf Bucks row). */
export const GOLEM_REWARD_ITEM_KINDS = Object.freeze([GOLEM_CHEST_KIND, ...GOLEM_WEAR.map((it) => it.id)]);

export function isGolemWear(kind) {
  return typeof kind === 'string' && GOLEM_WEAR_IDS.has(kind);
}

/** 300 + (clamp(attackers, 1, 50) - 1) * 220. */
export function computeGolemMaxHp(attackers) {
  const n = Math.floor(Number(attackers));
  const k = Number.isFinite(n) ? Math.max(1, Math.min(GOLEM_MAX_SCALED_PLAYERS, n)) : 1;
  return GOLEM_BASE_HP + (k - 1) * GOLEM_HP_PER_PLAYER;
}

/** "09:42" (whole seconds rounded up), "1:02:03" past an hour, "00:00" at or after zero. */
export function formatGolemCountdown(ms) {
  const n = Number(ms);
  const s = Number.isFinite(n) && n > 0 ? Math.ceil(n / 1000) : 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const p2 = (v) => String(v).padStart(2, '0');
  return h > 0 ? `${h}:${p2(m)}:${p2(sec)}` : `${p2(m)}:${p2(sec)}`;
}

// ---- wire validation ----
const HIT_KEYS = new Set(['t', 's', 'p', 'f']);
const MAX_SEQ = 0x7fffffff;
const MAX_FLIGHT_S = 3.2;
const finite = (v) => typeof v === 'number' && Number.isFinite(v);

/** Client -> server { t: 'golem_hit', s, p: [x, y, z], f? } -> { s, p, f? } | null. */
export function validGolemHit(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return null;
  for (const k of Object.keys(msg)) if (!HIT_KEYS.has(k)) return null;
  if (msg.t !== undefined && msg.t !== GOLEM_MSG.hit) return null;
  const { s, p, f } = msg;
  if (!Number.isInteger(s) || s < 1 || s > MAX_SEQ) return null;
  if (!Array.isArray(p) || p.length !== 3 || !p.every(finite)) return null;
  if (p[0] < WORLD.minX || p[0] > WORLD.maxX || p[2] < WORLD.minZ || p[2] > WORLD.maxZ || p[1] < WORLD.minY || p[1] > WORLD.maxY) return null;
  if (f !== undefined && !(finite(f) && f >= 0 && f <= MAX_FLIGHT_S)) return null;
  const out = { s, p: [p[0], p[1], p[2]] };
  if (f !== undefined) out.f = f;
  return out;
}

/**
 * Where a thrown ball passes closest to the Golem's vertical axis, exactly: the ball's horizontal motion is a straight
 * line, so the closest time is a projection, clamped to [tLo, tHi]. o, v: the throw's origin and velocity; spot: { x, z }.
 * -> { tau, dist, x, y, z } (dist: horizontal metres from the axis; y: the ball's height then)
 */
export function golemClosestApproach(o, v, spot, tLo, tHi, gravity = 15.0) {
  const lo = Math.max(0, Number(tLo) || 0);
  const hi = Math.max(lo, Number(tHi) || 0);
  const dx = spot.x - o[0];
  const dz = spot.z - o[2];
  const vv = v[0] * v[0] + v[2] * v[2];
  let tau = vv > 1e-9 ? (dx * v[0] + dz * v[2]) / vv : lo;
  if (!Number.isFinite(tau)) tau = lo;
  tau = Math.min(hi, Math.max(lo, tau));
  const x = o[0] + v[0] * tau;
  const z = o[2] + v[2] * tau;
  const y = o[1] + v[1] * tau - 0.5 * gravity * tau * tau;
  return { tau, dist: Math.hypot(x - spot.x, z - spot.z), x, y, z };
}

// ---- Reno wall clock ----
let partsFmt = null;
try {
  partsFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: GOLEM_TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
} catch { partsFmt = null; }

/** The Reno wall clock at `ms`: { y, mo, d, h, mi, s } (a fixed UTC-8 without Intl time zones). */
export function renoParts(ms) {
  if (partsFmt) {
    try {
      const o = {};
      for (const p of partsFmt.formatToParts(new Date(ms))) if (p.type !== 'literal') o[p.type] = Number(p.value);
      if ([o.year, o.month, o.day, o.hour, o.minute, o.second].every(Number.isFinite)) {
        return { y: o.year, mo: o.month, d: o.day, h: o.hour % 24, mi: o.minute, s: o.second };
      }
    } catch { /* the fixed offset below */ }
  }
  const t = new Date(ms - 8 * 3600_000);
  return { y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate(), h: t.getUTCHours(), mi: t.getUTCMinutes(), s: t.getUTCSeconds() };
}

/** The instant (ms) the Reno wall clock reads y-mo-d h:00:00 (hours 3..23 never fall in a DST gap or fold). */
export function renoWallToMs(y, mo, d, h) {
  const wall = Date.UTC(y, mo - 1, d, h, 0, 0, 0);
  let guess = wall + 8 * 3600_000;
  for (let i = 0; i < 3; i++) {
    const p = renoParts(guess);
    const seen = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s, 0);
    const next = guess + (wall - seen);
    if (next === guess) break;
    guess = next;
  }
  return guess;
}

const p2 = (v) => String(v).padStart(2, '0');
/** 'YYYY-MM-DD' of the Reno day at `ms`. */
export function golemDayKey(ms) {
  const p = renoParts(ms);
  return `${p.y}-${p2(p.mo)}-${p2(p.d)}`;
}

/** The event id of a scheduled slot: 'reno-YYYY-MM-DD-HH'. */
export function scheduledEventId(dayKey, hour) {
  return `reno-${dayKey}-${p2(hour)}`;
}

const SCHED_RE = /^reno-(\d{4})-(\d{2})-(\d{2})-(\d{2})$/;
const ADMIN_RE = /^admin-\d{1,16}-\d{1,9}$/;
/** True for a scheduled or an admin event id. */
export function validGolemEventId(id) {
  if (typeof id !== 'string') return false;
  const m = SCHED_RE.exec(id);
  if (m) return GOLEM_SCHEDULE_HOURS.includes(Number(m[4]));
  return ADMIN_RE.test(id);
}

/**
 * The first scheduled slot whose landing time + graceMs is after nowMs (graceMs 0: the next landing still ahead).
 * -> { eventId, dayKey, hour, landsAt, warnAt }
 */
export function nextScheduledSlot(nowMs, { graceMs = 0 } = {}) {
  const t = Number(nowMs);
  const g = Math.max(0, Number(graceMs) || 0);
  const p = renoParts(t);
  for (let k = -1; k <= 3; k++) {
    const day = new Date(Date.UTC(p.y, p.mo - 1, p.d + k));
    const y = day.getUTCFullYear(), mo = day.getUTCMonth() + 1, d = day.getUTCDate();
    for (const hour of GOLEM_SCHEDULE_HOURS) {
      const landsAt = renoWallToMs(y, mo, d, hour);
      if (landsAt + g > t) {
        const dayKey = `${y}-${p2(mo)}-${p2(d)}`;
        return { eventId: scheduledEventId(dayKey, hour), dayKey, hour, landsAt, warnAt: landsAt - GOLEM_WARN_MS };
      }
    }
  }
  return null; // unreachable: a later day always has a slot
}

/**
 * One defeat's reward for one holder, under the Reno day's caps so far. rng(n) -> integer in [0, n) (the dedicated
 * golem stream). daily: { eventsPaid, xpPaid, silverPaid, chestsPaid, cosmetics }.
 * -> { rewarded, xp, silver, chest: 0|1, cosmetic: '' | kind, bound: 0|1, cappedWb }
 * Not rewarded (the day's event cap reached): all zero, and rng is not called.
 */
export function rollGolemRewards(rng, daily = {}, { isGuest = false } = {}) {
  const n = (v) => Math.max(0, Math.floor(Number(v) || 0));
  const d = {
    eventsPaid: n(daily.eventsPaid), xpPaid: n(daily.xpPaid), silverPaid: n(daily.silverPaid),
    chestsPaid: n(daily.chestsPaid), cosmetics: n(daily.cosmetics),
  };
  const bound = isGuest ? 1 : 0;
  if (d.eventsPaid >= GOLEM_DAILY_EVENTS_CAP) {
    return { rewarded: false, xp: 0, silver: 0, chest: 0, cosmetic: '', bound, cappedWb: GOLEM_REWARD_WB };
  }
  const xp = Math.max(0, Math.min(GOLEM_REWARD_XP, GOLEM_DAILY_XP_CAP - d.xpPaid));
  const silver = Math.max(0, Math.min(GOLEM_REWARD_WB, GOLEM_DAILY_WB_CAP - d.silverPaid));
  let chest = 0;
  let cosmetic = '';
  if (d.chestsPaid < GOLEM_DAILY_CHEST_CAP) {
    if (rng(10000) < GOLEM_CHEST_CHANCE_PER_10000) chest = 1;
  }
  if (d.cosmetics < GOLEM_DAILY_COSMETIC_CAP) {
    const r = rng(10000);
    if (r < GOLEM_SCARF_CHANCE_PER_10000) cosmetic = GOLEM_SCARF_ID;
    else if (r < GOLEM_SCARF_CHANCE_PER_10000 + GOLEM_CROWN_CHANCE_PER_10000) cosmetic = GOLEM_CROWN_ID;
  }
  return { rewarded: true, xp, silver, chest, cosmetic, bound, cappedWb: GOLEM_REWARD_WB - silver };
}

/** The ledger note of a golem_reward row: '<dayKey>#<eventId>'. */
export function golemRewardNote(dayKey, eventId) {
  return `${dayKey}#${eventId}`;
}
const NOTE_RE = /^(\d{4}-\d{2}-\d{2})#(.+)$/;
/** The parts of a golem_reward note, or null. */
export function parseGolemRewardNote(note) {
  const m = typeof note === 'string' ? NOTE_RE.exec(note) : null;
  return m && validGolemEventId(m[2]) ? { dayKey: m[1], eventId: m[2] } : null;
}
