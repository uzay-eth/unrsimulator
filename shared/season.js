// Santa's sleigh over campus (docs/designs/santa-sleigh.md). Plain data and pure functions shared by server/season and
// src/season: the season's dates, the flight path as a function of server time, the gift drop points, the gift's
// contents and the frame validators. No Math.random, no Date.now: every time is passed in, every random choice takes an
// injected rng(n) -> integer in [0, n).
import { renoDayKey } from './academics.js';

// ---- the season (Reno time; December and early January are Pacific Standard Time, UTC-8, with no clock change) ----
/** Santa flies and drops gifts from the moment the switch is on until this instant: 2027-01-07 00:00 Reno. */
export const SEASON_END_MS = Date.UTC(2027, 0, 7, 8, 0, 0);
/** A caught gift can still be opened for 7 more days: until 2027-01-14 00:00 Reno. */
export const SEASON_OPEN_END_MS = Date.UTC(2027, 0, 14, 8, 0, 0);
/** Every stored row is deleted from this instant on: 2027-02-07 00:00 Reno (31 days after the last flight). */
export const SEASON_PURGE_MS = Date.UTC(2027, 1, 7, 8, 0, 0);

/** 'fly': Santa flies and drops. 'open': no Santa, caught gifts still open. 'over': nothing. */
export function seasonPhase(nowMs) {
  if (!Number.isFinite(nowMs)) return 'over'; // an unreadable clock is the safe phase
  if (nowMs < SEASON_END_MS) return 'fly';
  if (nowMs < SEASON_OPEN_END_MS) return 'open';
  return 'over';
}

export function seasonDayKey(nowMs) { return renoDayKey(nowMs); }

// ---- the flight path ----
// A closed loop over the campus core, through these points in order (world metres: x east, z south, the frame of
// public/data/world.json). South down the middle of campus, back north along the east side.
export const SANTA_WAYPOINTS = Object.freeze([
  [121, 607],   // Honor Court, north of Morrill Hall
  [0, 585],     // Manzanita Lake
  [45, 420],    // Roberta Barnes Plaza
  [-25, 120],   // Linske Garden
  [10, -50],    // Knowledge Center
  [-10, -185],  // Joe Crowley Student Union
  [-190, -245], // Lawlor Events Center
  [-285, -330], // Fleischmann Planetarium
  [-110, -455], // Mackay Stadium
  [150, -330],  // east of the stadium
  [235, -60],   // east edge
  [215, 200],   // east edge, north
  [199, 394],   // Wolf Flow Garden
  [305, 565],   // Fleischmann Agriculture Quad
  [215, 655],   // the north-east corner
].map((p) => Object.freeze(p)));

/** Path time zero (any fixed instant works; every client and the server use this one): 2026-12-01 00:00 Reno. */
export const SANTA_EPOCH_MS = Date.UTC(2026, 11, 1, 8, 0, 0);
/** One full loop. With the loop's length (SANTA_PATH.length, 2,963 m) this is 9.9 m/s: a cruising broom (11.2 m/s) keeps up. */
export const SANTA_PERIOD_MS = 300_000;
/** Height of the sleigh above the smoothed ground under it (client only: the server keeps no terrain). */
export const SANTA_ALT_M = 75;
const PATH_SAMPLES = 720;

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

function buildPath(points, samples) {
  const n = points.length;
  const raw = [];
  const perSeg = 48;
  for (let i = 0; i < n; i++) {
    const p0 = points[(i + n - 1) % n], p1 = points[i], p2 = points[(i + 1) % n], p3 = points[(i + 2) % n];
    for (let k = 0; k < perSeg; k++) {
      const t = k / perSeg;
      raw.push([catmull(p0[0], p1[0], p2[0], p3[0], t), catmull(p0[1], p1[1], p2[1], p3[1], t)]);
    }
  }
  // arc length along the raw polyline, then `samples` points at equal distances (constant speed)
  const cum = [0];
  for (let i = 0; i < raw.length; i++) {
    const a = raw[i], b = raw[(i + 1) % raw.length];
    cum.push(cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const length = cum[raw.length];
  const xs = new Float64Array(samples), zs = new Float64Array(samples);
  let j = 0;
  for (let s = 0; s < samples; s++) {
    const d = (s / samples) * length;
    while (cum[j + 1] < d) j++;
    const a = raw[j], b = raw[(j + 1) % raw.length];
    const f = (d - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]);
    xs[s] = a[0] + (b[0] - a[0]) * f;
    zs[s] = a[1] + (b[1] - a[1]) * f;
  }
  return { xs, zs, length, samples };
}

/** { xs, zs, length (m), samples }: the loop at equal distances. */
export const SANTA_PATH = buildPath(SANTA_WAYPOINTS, PATH_SAMPLES);

/** Loop fraction in [0, 1) at a server time. */
export function santaPhase(serverMs) {
  const ms = Number.isFinite(serverMs) ? serverMs : SANTA_EPOCH_MS;
  const r = (ms - SANTA_EPOCH_MS) % SANTA_PERIOD_MS;
  return (r < 0 ? r + SANTA_PERIOD_MS : r) / SANTA_PERIOD_MS;
}

/** Position on the loop at fraction u: { x, z }. */
export function santaPoint(u, out = {}) {
  const { xs, zs, samples } = SANTA_PATH;
  const f = (((u % 1) + 1) % 1) * samples;
  const i = Math.floor(f) % samples, k = (i + 1) % samples, t = f - Math.floor(f);
  out.x = xs[i] + (xs[k] - xs[i]) * t;
  out.z = zs[i] + (zs[k] - zs[i]) * t;
  return out;
}

const _a = {}, _b = {};
/**
 * Where the sleigh is at a server time: { x, z, heading, turn, u }. heading is the direction of travel as
 * atan2(dx, dz) (0 looks down +z); turn is the heading change over the next 2 % of the loop, in radians (for the bank).
 */
export function santaAt(serverMs, out = {}) {
  const u = santaPhase(serverMs);
  santaPoint(u, _a);
  santaPoint(u + 1 / PATH_SAMPLES, _b);
  const heading = Math.atan2(_b.x - _a.x, _b.z - _a.z);
  out.x = _a.x; out.z = _a.z; out.heading = heading; out.u = u;
  santaPoint(u + 0.02, _a);
  santaPoint(u + 0.02 + 1 / PATH_SAMPLES, _b);
  let d = Math.atan2(_b.x - _a.x, _b.z - _a.z) - heading;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  out.turn = d;
  return out;
}

// ---- gift drop points ----
// Open ground beside a named place, at most DROP_MAX_FROM_PATH_M from the loop. `u` (filled in below) is the loop
// fraction where the sleigh is nearest: the gift leaves the sleigh there. `place` is the text after "near".
const DROP_SPECS = [
  ['the Quad', 140, 507],
  ['the Honor Court', 121, 607],
  ['Roberta Barnes Plaza', 71, 422],
  ['the Hilliard Quad', 84, 239],
  ['Wolf Flow Garden', 199, 394],
  ['the Agriculture Quad', 312, 567],
  ['Linske Garden', -31, 115],
  ['Benson Garden', -301, -299],
];
export const DROP_MAX_FROM_PATH_M = 120;

function nearestU(x, z) {
  const { xs, zs, samples } = SANTA_PATH;
  let best = 0, bd = Infinity;
  for (let i = 0; i < samples; i++) {
    const d = (xs[i] - x) * (xs[i] - x) + (zs[i] - z) * (zs[i] - z);
    if (d < bd) { bd = d; best = i; }
  }
  return { u: best / samples, dist: Math.sqrt(bd) };
}

export const DROP_POINTS = Object.freeze(DROP_SPECS.map(([place, x, z], id) => {
  const n = nearestU(x, z);
  return Object.freeze({ id, place, x, z, u: n.u, fromPath: n.dist });
}));

/** FNV-1a, unsigned 32-bit (the same function as shared/econ.js hash32; copied so this file needs nothing of ECON). */
export function hash32(str) {
  let h = 0x811c9dc5;
  const s = String(str);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/** The drop point of one player on one Reno day: fixed by the two, so a reconnect cannot move it. */
export function dropPointFor(who, dayKey) {
  return DROP_POINTS[hash32(`${who}|${dayKey}|santa`) % DROP_POINTS.length];
}

/** The gift falls from the sleigh to the ground for this long, in a straight line on the map. */
export const GIFT_FALL_MS = 12_000;
/** A player this close on the map (metres) to the gift, where it is right now, can catch it. */
export const GIFT_CATCH_R = 8;
/** The server waits this long after a player's first position before a drop (the world has loaded by then). */
export const DROP_SETTLE_MS = 45_000;

/**
 * Where a dropped gift is on the map at a server time: on the line from the sleigh's position at the drop to the drop
 * point for GIFT_FALL_MS, then on the point. `f` is the fall fraction (1 = on the ground).
 */
export function giftAt(point, droppedAtMs, serverMs, out = {}) {
  const f = Math.min(1, Math.max(0, (serverMs - droppedAtMs) / GIFT_FALL_MS));
  santaPoint(santaPhase(droppedAtMs), _a);
  out.x = _a.x + (point.x - _a.x) * f;
  out.z = _a.z + (point.z - _a.z) * f;
  out.f = f;
  return out;
}

// ---- what a Christmas Gift holds ----
/** One of these comes out, chosen by the server. The list is what the player is shown; weights are not shown. */
export const GIFT_OUTCOMES = Object.freeze([
  Object.freeze({ id: 'bell', kind: 'bell', n: 1, weight: 50, text: 'a Sleigh Bell' }),
  Object.freeze({ id: 'wb10', kind: 'wb', n: 10, weight: 25, text: '10 Wolf Bucks' }),
  Object.freeze({ id: 'wb15', kind: 'wb', n: 15, weight: 15, text: '15 Wolf Bucks' }),
  Object.freeze({ id: 'wb25', kind: 'wb', n: 25, weight: 10, text: '25 Wolf Bucks' }),
]);
export const GIFT_MAX_WB = 25;
export const GIFT_LIST_TEXT = 'A Christmas Gift holds one of: a Sleigh Bell, 10 Wolf Bucks, 15 Wolf Bucks or 25 Wolf Bucks.';

export function outcomeById(id) {
  return GIFT_OUTCOMES.find((o) => o.id === id) || null;
}

/** One draw: rng(totalWeight). `wb: false` (ECON cannot pay right now) leaves the Wolf Bucks rows out. */
export function rollGift(rng, { wb = true } = {}) {
  const rows = GIFT_OUTCOMES.filter((o) => wb || o.kind !== 'wb');
  let total = 0;
  for (const o of rows) total += o.weight;
  let r = rng(total);
  if (!Number.isInteger(r) || r < 0 || r >= total) throw new Error('rollGift: rng out of range');
  for (const o of rows) { if (r < o.weight) return o; r -= o.weight; }
  return rows[rows.length - 1];
}

// ---- frames ----
export const SEASON_TYPES = Object.freeze(['season_hello', 'season_catch', 'season_open']);
export const SEASON_MAX_FRAME = 96;
export const SEASON_REQ_RE = /^[A-Za-z0-9_-]{8,32}$/;

/** A client frame: { t: one of SEASON_TYPES, req } with nothing else. -> { t, req } | null */
export function validSeasonFrame(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return null;
  if (!SEASON_TYPES.includes(msg.t)) return null;
  const keys = Object.keys(msg);
  if (msg.t === 'season_hello') return keys.length === 1 ? { t: msg.t, req: null } : null;
  if (keys.length !== 2 || typeof msg.req !== 'string' || !SEASON_REQ_RE.test(msg.req)) return null;
  return { t: msg.t, req: msg.req };
}

/** What Santa says when a player on a broom clicks him. Chosen by the client; nothing is sent. */
export const SANTA_GREETINGS = Object.freeze([
  'Ho ho ho! Merry Christmas, Wolf Pack!',
  'Ho ho ho! Keep that broom steady up here!',
  'Merry Christmas! Watch for a gift under my sleigh.',
  'Ho ho ho! Finals are over. Go and enjoy the snow!',
  'Merry Christmas! The reindeer say hello.',
]);
/** A player on a broom this close to the sleigh (metres, in 3D) can greet Santa. */
export const SANTA_GREET_R = 45;
/** A click or tap counts as "on Santa" when its ray passes this close to the sleigh (metres): a generous target. */
export const SANTA_GREET_HIT_R = 18;
/** Sleigh bells are heard inside this distance (metres, in 3D) and are loudest at the sleigh. */
export const SANTA_BELLS_R = 130;
