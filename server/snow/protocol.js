// Snowball fight wire contract, fixed pile catalog, season rule, limits, physics math, and strict validators.
// Shared pure ES module (no Three.js, no DOM, no Node-only APIs).
import { WORLD } from '../../shared/protocol.js';

export const SNOW_CLIENT_TYPES = Object.freeze([
  'snow_opt',
  'snow_gather',
  'snow_throw',
  'snow_hit',
  'snow_duel',
]);
export const SNOW_SERVER_TYPES = Object.freeze([
  'snow_cfg',
  'snow_opt',
  'snow_carry',
  'snow_pile',
  'snow_gather',
  'snow_throw',
  'snow_hit',
  'snow_duel',
]);
export const SNOW_TYPE_SET = new Set(SNOW_CLIENT_TYPES);

const OPT_KEYS = new Set(['t', 'on', 'seq']);
const GATHER_KEYS = new Set(['t', 'op', 'pid']);
const THROW_KEYS = new Set(['t', 's', 'o', 'v']);
const HIT_KEYS = new Set(['t', 'tid', 's', 'p', 'f']); // f: how long the ball had flown, optional (see validSnowHit)
const DUEL_KEYS = new Set(['t', 'opp', 'op', 'id']); // id: which duel an `end` means (the start frame's id), optional
const GATHER_OPS = new Set(['start', 'done', 'cancel']);
const DUEL_OPS = new Set(['start', 'end', 'solo']);

// Shared throw-origin shoulder offset (used by BOTH client fallback and server bots
// so real players and simulated players launch from identical heading-relative offsets).
export const THROW_ORIGIN_OFFSET = Object.freeze({
  forward: 0.35,
  right: 0.24,
  height: 1.38,
});

export function computeThrowOrigin(pos, heading = 0) {
  const h = Number.isFinite(heading) ? heading : 0;
  const fx = Math.cos(h);
  const fz = -Math.sin(h);
  const rx = -fz;
  const rz = fx;
  return [
    pos.x + fx * THROW_ORIGIN_OFFSET.forward + rx * THROW_ORIGIN_OFFSET.right,
    pos.y + THROW_ORIGIN_OFFSET.height,
    pos.z + fz * THROW_ORIGIN_OFFSET.forward + rz * THROW_ORIGIN_OFFSET.right,
  ];
}

// Fixed campus snow piles (verified clear of buildings >= 4.8 m, water >= 15 m, roads >= 17 m, hunt finds >= 10 m).
// Shared single source of truth between client snow pile visuals/gathering and server proximity/depletion validation.
export const SNOW_PILES = Object.freeze([
  // First Year start (Great Basin Hall, Argenta/Nye, Juniper/Manzanita) & walk toward John Mackay statue
  Object.freeze({ id: 'great-basin-court',   label: 'Great Basin Courtyard Drift', x: -65.0,  z: 358.0, radius: 1.45, maxStock: 8 }),
  Object.freeze({ id: 'great-basin-east',    label: 'Great Basin East Lawn',       x: -8.0,   z: 412.5, radius: 1.50, maxStock: 8 }),
  Object.freeze({ id: 'roberta-barnes-lawn', label: 'Roberta Barnes Lawn Drift',   x: 68.0,   z: 414.5, radius: 1.50, maxStock: 8 }),
  Object.freeze({ id: 'mackay-statue-lawn',  label: 'Mackay Statue Lawn Edge',     x: 112.0,  z: 444.0, radius: 1.45, maxStock: 8 }),
  Object.freeze({ id: 'argenta-nye-lawn',    label: 'Argenta & Nye Lawn Drift',    x: -156.0, z: 401.5, radius: 1.45, maxStock: 8 }),
  Object.freeze({ id: 'juniper-hall-lawn',   label: 'Juniper & Manzanita Drift',   x: -50.0,  z: 557.5, radius: 1.45, maxStock: 8 }),
  // The three halls whose door was 100 to 150 m from any snow. Found with tools/fix/pile-spots.mjs under the rules of
  // the drift test in snow.test.js (buildings >= 6.1 m, footpaths >= 2 m, roads >= 17 m, hunt spots >= 13 m, tree soil
  // circles and planting wells >= 1.4 m clear): every First Year start now has a drift within 60 m.
  Object.freeze({ id: 'peavine-hall-lawn',   label: 'Peavine Hall Lawn Drift',     x: -181.0, z: 565.0, radius: 1.45, maxStock: 8 }),
  Object.freeze({ id: 'sierra-hall-lawn',    label: 'Sierra Hall Lawn Drift',      x: -108.5, z: 607.5, radius: 1.45, maxStock: 8 }),
  Object.freeze({ id: 'nevada-llc-lawn',     label: 'Nevada LLC Lawn Drift',       x: -161.5, z: 307.5, radius: 1.45, maxStock: 8 }),

  Object.freeze({ id: 'quad-spawn-edge',  label: 'Quad Lawn Drift',          x: 136.0, z: 511.2, radius: 1.35, maxStock: 8 }),
  Object.freeze({ id: 'quad-fort-west',   label: 'West Fort Snowbank',       x: 132.2, z: 516.8, radius: 1.45, maxStock: 8 }),
  Object.freeze({ id: 'quad-fort-south',  label: 'South Fort Snowbank',      x: 147.6, z: 520.2, radius: 1.45, maxStock: 8 }),
  Object.freeze({ id: 'quad-east-edge',   label: 'Quad East Lawn Edge',      x: 155.5, z: 513.5, radius: 1.50, maxStock: 8 }),
  // behind the Advising stall of the Quad market, 17 m from the holiday tree: it lay inside the ring of stalls (7.7 m
  // from the tree) before the market was built there
  Object.freeze({ id: 'quad-east-south',  label: 'Quad South-East Drift',    x: 163.0, z: 537.0, radius: 1.50, maxStock: 8 }),
  Object.freeze({ id: 'quad-west-edge',   label: 'Quad West Lawn Edge',      x: 127.0, z: 506.0, radius: 1.45, maxStock: 8 }),
  Object.freeze({ id: 'quad-west-south',  label: 'Honor Court Lawn Edge',    x: 126.5, z: 542.5, radius: 1.45, maxStock: 8 }),
  Object.freeze({ id: 'quad-north-lawn',  label: 'Quad North Drift',         x: 135.5, z: 486.0, radius: 1.50, maxStock: 8 }),
  // Shaded sides of campus buildings & open winter lawns
  Object.freeze({ id: 'morrill-shade',    label: 'Morrill Hall North Shade', x: 157.5, z: 576.0, radius: 1.55, maxStock: 8 }),
  Object.freeze({ id: 'mackay-shade',     label: 'Mackay Mines Lawn Edge',   x: 133.0, z: 444.0, radius: 1.50, maxStock: 8 }),
  Object.freeze({ id: 'ross-shade',       label: 'Ross Hall East Shade',     x: 103.0, z: 479.5, radius: 1.50, maxStock: 8 }),
  Object.freeze({ id: 'mackay-sci-shade', label: 'Mackay Science Shade',     x: 170.5, z: 525.0, radius: 1.50, maxStock: 8 }),
  Object.freeze({ id: 'manzanita-bowl',   label: 'Manzanita Bowl Drift',     x: 20.0,  z: 682.0, radius: 1.55, maxStock: 8 }),
  Object.freeze({ id: 'hilliard-quad',    label: 'Hilliard Quad Lawn Edge',  x: 81.0,  z: 245.0, radius: 1.50, maxStock: 8 }),
  Object.freeze({ id: 'kc-plaza-shade',   label: 'Knowledge Center Shade',   x: 25.0,  z: -8.5,  radius: 1.50, maxStock: 8 }),
  Object.freeze({ id: 'jcsu-plaza-edge',  label: 'Student Union Plaza Edge', x: 7.0,   z: -129.0, radius: 1.50, maxStock: 8 }),
]);

export const SNOW_PILE_MAP = new Map(SNOW_PILES.map((p) => [p.id, p]));

// Calendar & weather rule (while snowball feature switch is ON):
//   - Piles, Scoop, and Throw exist in EVERY month, both in First Year and in free walking (`active: true`).
//   - Month & weather control loose drift density:
//       * Winter snow months in Reno (Nov-Mar) or live snow weather (WMO 71-77, 85, 86): `driftDensity: 'full'`.
//       * Warm months (Apr-Oct, e.g. First Year August/September/October): `driftDensity: 'thin'`.
export const SNOW_MONTHS = Object.freeze(new Set([11, 12, 1, 2, 3]));

const MONTH_LOOKUP = Object.freeze({
  january: 1, jan: 1,
  february: 2, feb: 2,
  march: 3, mar: 3,
  april: 4, apr: 4,
  may: 5,
  june: 6, jun: 6,
  july: 7, jul: 7,
  august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  october: 10, oct: 10,
  november: 11, nov: 11,
  december: 12, dec: 12,
});

export function parseMonthValue(val) {
  if (Number.isInteger(val) && val >= 1 && val <= 12) return val;
  if (typeof val === 'string') {
    const trimmed = val.trim().toLowerCase();
    if (!trimmed) return null;
    const asNum = Number(trimmed);
    if (Number.isInteger(asNum) && asNum >= 1 && asNum <= 12) return asNum;
    const token = trimmed.split(/[^a-z]+/)[0];
    if (token && MONTH_LOOKUP[token]) return MONTH_LOOKUP[token];
  }
  return null;
}

export function getRenoMonth(date = new Date()) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      month: 'numeric',
    }).formatToParts(d);
    const m = Number(parts.find((p) => p.type === 'month')?.value);
    if (Number.isInteger(m) && m >= 1 && m <= 12) return m;
  } catch { /* fallback to UTC month */ }
  return d.getUTCMonth() + 1;
}

export function isSnowWeatherCode(code) {
  const c = Number(code);
  if (!Number.isFinite(c)) return false;
  return (c >= 71 && c <= 77) || c === 85 || c === 86;
}

export function evaluateSnowSeason({
  date = new Date(),
  month = null,
  weatherCode = null,
  firstYearActive = false,
  firstYearMonth = null,
} = {}) {
  if (firstYearActive) {
    const ym = parseMonthValue(firstYearMonth) ?? 8; // Chapter 1 (August) fallback when active
    const snowWeather = isSnowWeatherCode(weatherCode);
    const winter = SNOW_MONTHS.has(ym) || snowWeather;
    return {
      active: true,
      winter,
      driftDensity: winter ? 'full' : 'thin',
      reason: SNOW_MONTHS.has(ym) ? 'year_winter' : (snowWeather ? 'weather_snow' : 'year_warm_thin'),
      month: ym,
    };
  }
  const m = parseMonthValue(month) ?? getRenoMonth(date);
  if (SNOW_MONTHS.has(m)) {
    return { active: true, winter: true, driftDensity: 'full', reason: 'calendar_winter', month: m };
  }
  if (isSnowWeatherCode(weatherCode)) {
    return { active: true, winter: true, driftDensity: 'full', reason: 'weather_snow', month: m };
  }
  return { active: true, winter: false, driftDensity: 'thin', reason: 'warm_thin', month: m };
}

export const SNOW_LIMITS = Object.freeze({
  gravity: 15.0,          // m/s^2: clear, playful parabolic arc
  minSpeed: 8.0,          // m/s minimum throw speed
  maxSpeed: 26.0,         // m/s maximum throw speed
  minVy: -8.0,            // m/s minimum vertical launch velocity
  maxVy: 18.0,            // m/s maximum vertical launch velocity
  maxRange: 38.0,         // m horizontal max distance from throw origin to hit
  relayRadius: 55.0,      // m horizontal relay radius to nearby players
  relayMax: 40,           // max recipients per relayed message
  cooldownMs: 600,        // minimum ms between throws from one player
  throwRate: 1.5,         // sustained throws/sec token bucket
  throwBurst: 2,          // burst throws allowed
  hitRate: 2.0,           // sustained hit claims/sec
  hitBurst: 3,            // burst hit claims allowed
  optRate: 0.5,           // sustained opt-in toggles/sec (outbound relay & opt-in enable)
  optBurst: 2,            // burst toggles allowed
  maxCarry: 5,            // maximum snowballs any person may carry at once
  pileMaxStock: 8,        // snowballs per full snow pile
  pileRegrowMs: 12000,    // ms per snowball regrown on a depleted pile
  gatherDurationMs: 1500, // client scoop & pack duration per snowball (~1.5 s)
  minGatherMs: 1200,      // server minimum ms between gather start and done
  gatherTimeoutMs: 6500,  // server max ms a single gather attempt stays open
  gatherRadius: 3.4,      // m client reach radius from pile center
  gatherSlackH: 2.2,      // m server horizontal slack vs server accepted player pos
  gatherMaxDriftM: 3.0,   // m max movement allowed between gather start and done
  gatherRate: 0.95,       // sustained gather ops/sec token bucket
  gatherBurst: 3,         // burst gather ops allowed (start + done)
  duelStartSnowballs: 3,  // both duelists start with 3 snowballs
  duelFirstTo: 3,         // hits that win a duel
  duelSeconds: 60,        // length of a duel after its start count
  duelCountdownMs: 3000,  // the start count: hits between the two do not score before it ends
  soloDuelCooldownMs: 20000, // min ms between the start grants of duels with a campus character (a client-side person)
  soloDuelMs: 75000,      // ms a player counts as busy in such a duel (simulated players leave them alone)
  engageWindowMs: 180000, // ms after a player's own throw during which simulated players may open on them
  duelCooldownMs: 90000,  // min ms between server duel refills for one player
  duelPendingTtlMs: 8000, // ms window for mutual player-vs-player duel confirmation
  duelMaxDist: 40.0,      // m max separation to confirm a snowball duel
  originSlackH: 2.5,      // m horizontal slack vs server accepted player pos
  originSlackV: 2.0,      // m vertical slack vs server accepted shoulder height
  shoulderHeight: THROW_ORIGIN_OFFSET.height, // m above feet where snowballs launch
  hitRadiusH: 1.6,        // m horizontal hit radius vs server target pos
  hitMinDy: -0.35,        // m vertical bottom slack vs target feet
  hitMaxDy: 2.35,         // m vertical top slack vs target feet
  trajTol: 1.85,          // m max 3D distance from claimed hit to true parabola
  minFlightS: 0.04,       // s minimum plausible flight time before a hit
  maxFlightS: 3.2,        // s maximum flight time
  lagCompEarlyS: 0.35,    // s early window for client/server clock + RTT jitter
  lagCompLateS: 0.25,     // s late window for client/server clock + RTT jitter
  posHistoryMs: 400,      // ms of target position history for lag compensation
  maxHitLateS: 1.5,       // s a hit claim may say it arrives after its ball did (a client that draws few frames)
  teleportJumpM: 8.0,     // m jump that invalidates target pos history immediately
  maxActivePerConn: 4,    // max simultaneous in-flight throws tracked per player
  throwTtlMs: 3500,       // ms before an unconsumed in-flight throw expires
  targetStaleMs: 12000,   // ms without any message before real target is stale
  maxSeq: 0x7fffffff,
});

function hasOnlyKeys(obj, allowed) {
  for (const k of Object.keys(obj)) {
    if (!allowed.has(k)) return false;
  }
  return true;
}

function finiteVec3(a) {
  return Array.isArray(a) && a.length === 3
    && typeof a[0] === 'number' && Number.isFinite(a[0])
    && typeof a[1] === 'number' && Number.isFinite(a[1])
    && typeof a[2] === 'number' && Number.isFinite(a[2]);
}

function inWorld(x, y, z) {
  return x >= WORLD.minX && x <= WORLD.maxX
    && z >= WORLD.minZ && z <= WORLD.maxZ
    && y >= WORLD.minY && y <= WORLD.maxY;
}

export function round1(v) {
  return Math.round(v * 10) / 10;
}

// Client -> Server: { t: 'snow_opt', on: boolean, seq?: int }
export function validSnowOpt(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return null;
  if (!hasOnlyKeys(msg, OPT_KEYS)) return null;
  if (typeof msg.on !== 'boolean') return null;
  let seq = 0;
  if (msg.seq !== undefined) {
    if (!Number.isInteger(msg.seq) || msg.seq < 0 || msg.seq > SNOW_LIMITS.maxSeq) return null;
    seq = msg.seq;
  }
  return { on: msg.on, seq };
}

// Client -> Server: { t: 'snow_gather', op: 'start'|'done'|'cancel', pid: string }
export function validSnowGather(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return null;
  if (!hasOnlyKeys(msg, GATHER_KEYS)) return null;
  if (typeof msg.op !== 'string' || !GATHER_OPS.has(msg.op)) return null;
  if (typeof msg.pid !== 'string' || !SNOW_PILE_MAP.has(msg.pid)) return null;
  return { op: msg.op, pid: msg.pid };
}

// Client -> Server: { t: 'snow_duel', opp: int, op?: 'start'|'end' }, or { t: 'snow_duel', op: 'solo' } (a duel with a
// campus character that exists only in the client: the server grants the start snowballs and nothing else) and
// { t: 'snow_duel', op: 'end' } when that duel is over
export function validSnowDuel(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return null;
  if (!hasOnlyKeys(msg, DUEL_KEYS)) return null;
  // `id` names one duel of the server (its start frame carried it). Only an `end` may carry it: a leave that was
  // delayed on the way then ends that duel and never a later one with the same opponent. Without it (an older
  // client) an `end` means whatever duel is on with that opponent, as before.
  let id = null;
  if (msg.id !== undefined) {
    if (msg.op !== 'end' || !Number.isInteger(msg.id) || msg.id < 1 || msg.id > 0x7fffffff) return null;
    id = msg.id;
  }
  if (msg.op === 'solo') return msg.opp === undefined ? { opp: null, op: 'solo' } : null;
  if (msg.op === 'end' && msg.opp === undefined) return id === null ? { opp: null, op: 'end' } : null; // the end of a solo duel
  if (!Number.isInteger(msg.opp) || msg.opp < 1 || msg.opp > 65535) return null;
  let op = 'start';
  if (msg.op !== undefined) {
    if (typeof msg.op !== 'string' || !DUEL_OPS.has(msg.op)) return null;
    op = msg.op;
  }
  return id === null ? { opp: msg.opp, op } : { opp: msg.opp, op, id };
}

// Client -> Server: { t: 'snow_throw', s: int, o: [x,y,z], v: [vx,vy,vz] }
export function validSnowThrow(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return null;
  if (!hasOnlyKeys(msg, THROW_KEYS)) return null;
  const s = msg.s;
  if (!Number.isInteger(s) || s < 1 || s > SNOW_LIMITS.maxSeq) return null;
  if (!finiteVec3(msg.o) || !finiteVec3(msg.v)) return null;
  const [ox, oy, oz] = msg.o;
  const [vx, vy, vz] = msg.v;
  if (!inWorld(ox, oy, oz)) return null;
  if (vy < SNOW_LIMITS.minVy || vy > SNOW_LIMITS.maxVy) return null;
  const spd = Math.hypot(vx, vy, vz);
  if (spd < SNOW_LIMITS.minSpeed || spd > SNOW_LIMITS.maxSpeed) return null;
  return { s, o: [ox, oy, oz], v: [vx, vy, vz] };
}

// Client -> Server: { t: 'snow_hit', tid: int, s: int, p: [x,y,z], f?: seconds }
// f (optional): how long the ball had flown when it met the target, by the client's own count. A client sends it
// only to a server whose snow_cfg said `lateS` (an older server refuses a frame with a key it does not know).
export function validSnowHit(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return null;
  if (!hasOnlyKeys(msg, HIT_KEYS)) return null;
  const { tid, s, p, f } = msg;
  if (!Number.isInteger(tid) || tid < 1 || tid > 65535) return null;
  if (!Number.isInteger(s) || s < 1 || s > SNOW_LIMITS.maxSeq) return null;
  if (!finiteVec3(p)) return null;
  if (!inWorld(p[0], p[1], p[2])) return null;
  if (f !== undefined && !(typeof f === 'number' && Number.isFinite(f) && f >= 0 && f <= SNOW_LIMITS.maxFlightS)) return null;
  const out = { tid, s, p: [p[0], p[1], p[2]] };
  if (f !== undefined) out.f = f;
  return out;
}

// How many seconds before its arrival a hit claim says its ball met the target, or null when the claim is to be
// checked at its arrival only: it names no flight time, or one that is not shorter than the server's own count
// since the throw (`sinceThrowS`), or one that would put the hit more than maxHitLateS back or before the minimum
// flight. Pure.
export function hitClaimLateS(f, sinceThrowS) {
  if (typeof f !== 'number' || !Number.isFinite(f) || !Number.isFinite(sinceThrowS)) return null;
  const late = sinceThrowS - f;
  if (!(late > 0) || late > SNOW_LIMITS.maxHitLateS || f < SNOW_LIMITS.minFlightS) return null;
  return late;
}

// Evaluate ballistic position at flight time t >= 0
export function evalSnowArc(o, v, t, gravity = SNOW_LIMITS.gravity) {
  return [
    o[0] + v[0] * t,
    o[1] + v[1] * t - 0.5 * gravity * t * t,
    o[2] + v[2] * t,
  ];
}

// Minimum 3D Euclidean distance from point p to parabola P(tau) for tau in [tMin, tMax].
export function minDistToSnowArc(o, v, p, tMin, tMax, gravity = SNOW_LIMITS.gravity) {
  const a0 = Math.max(0, tMin);
  const b0 = Math.max(a0, tMax);
  const distSq = (t) => {
    const dx = o[0] + v[0] * t - p[0];
    const dy = o[1] + v[1] * t - 0.5 * gravity * t * t - p[1];
    const dz = o[2] + v[2] * t - p[2];
    return dx * dx + dy * dy + dz * dz;
  };
  if (b0 <= a0 + 1e-6) return Math.sqrt(distSq(a0));

  const N = 16;
  const step = (b0 - a0) / N;
  let bestI = 0;
  let bestD2 = distSq(a0);
  for (let i = 1; i <= N; i++) {
    const d2 = distSq(a0 + i * step);
    if (d2 < bestD2) { bestD2 = d2; bestI = i; }
  }
  let lo = Math.max(a0, a0 + (bestI - 1) * step);
  let hi = Math.min(b0, a0 + (bestI + 1) * step);
  const phi = 0.6180339887498949;
  let c = hi - phi * (hi - lo);
  let d = lo + phi * (hi - lo);
  let fc = distSq(c);
  let fd = distSq(d);
  for (let k = 0; k < 14; k++) {
    if (fc < fd) {
      hi = d; d = c; fd = fc;
      c = hi - phi * (hi - lo);
      fc = distSq(c);
    } else {
      lo = c; c = d; fc = fd;
      d = lo + phi * (hi - lo);
      fd = distSq(d);
    }
  }
  const finalD2 = Math.min(bestD2, fc, fd, distSq((lo + hi) * 0.5));
  return Math.sqrt(finalD2);
}

// Compute launch velocity vector from origin to target point for a pleasing ballistic arc.
export function solveBallisticThrow(o, target, speed, gravity = SNOW_LIMITS.gravity) {
  const dx = target[0] - o[0];
  const dy = target[1] - o[1];
  const dz = target[2] - o[2];
  const horiz = Math.hypot(dx, dz);
  const clampedSpd = Math.max(SNOW_LIMITS.minSpeed, Math.min(SNOW_LIMITS.maxSpeed, speed));
  if (horiz < 0.05) return [0, Math.min(SNOW_LIMITS.maxVy, clampedSpd * 0.5), -clampedSpd * 0.86];
  const t = Math.max(0.18, Math.min(2.4, horiz / (clampedSpd * 0.88)));
  let vx = dx / t;
  let vz = dz / t;
  let vy = (dy + 0.5 * gravity * t * t) / t;
  vy = Math.max(SNOW_LIMITS.minVy, Math.min(SNOW_LIMITS.maxVy, vy));
  const spd = Math.hypot(vx, vy, vz);
  if (spd > SNOW_LIMITS.maxSpeed) {
    const scale = SNOW_LIMITS.maxSpeed / spd;
    vx *= scale; vy *= scale; vz *= scale;
  } else if (spd < SNOW_LIMITS.minSpeed && spd > 1e-4) {
    const scale = SNOW_LIMITS.minSpeed / spd;
    vx *= scale; vy *= scale; vz *= scale;
  }
  return [vx, vy, vz];
}
