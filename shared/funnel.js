// Anonymous first-session funnel: the contract shared by the server (server/stats/funnel.js) and the client
// (src/funnel/index.js). Pure module: no DOM, no Node APIs. docs/designs/first-session-funnel.md §3.
//
// Wire frames (only while the server advertises the funnel: GET /health `funnel: true`, or `{t:'funnel_cfg', on:true}`
// after welcome on /ws):
//   pre-hello (a short-lived load probe socket on /ws, never a player):
//     funnel_open    {sid, device, isNew, resuming?, firstDay?}
//     funnel_fail    {sid, device, reason, isNew?}
//   live (after welcome):
//     funnel_handoff {sid, device, isNew, resuming?, loadMs?, firstDay?}   once per connection
//     funnel_ev      {m, loadMs?}                                         one client milestone
//     funnel_fail    {reason}                                             a load failure seen by the client
//   server -> client:
//     funnel_cfg     {on: true}     funnel_ack {}
// Nothing personal ever travels in these frames: `sid` is a random tab-scoped hex string, `firstDay` a Reno calendar day.

export const FUNNEL_PROTOCOL_V = 1;

/** Device classes. */
export const FUNNEL_DEVICES = Object.freeze(['phone', 'desktop']);

/** Ordered milestones of a first session (the report prints them in this order). */
export const FUNNEL_MILESTONES = Object.freeze([
  'page_open',
  'world_ready',
  'onb_welcome',
  'onb_visitor',
  'onb_step1',
  'onb_step2',
  'onb_created',
  'first_move',
  'tut:walk',
  'tut:camera',
  'tut:run',
  'tut:jump',
  'tut:broom-mount',
  'tut:broom-fly',
  'tut:broom-land',
  'tut:done',
  'tut:skipped',
  'first_quest',
  'first_reward',
  'first_class',
  'first_course',
  'first_chat',
  'guide_talk',
  'guide_chat',
  'save_prompt',
  'signup_prompt',
  'signup_code_sent',
  'signup_done',
  'unr_verified',
  'play_2m',
  'play_5m',
  'play_10m',
  'play_20m',
  'returned_next_day',
]);

/** Plain-words labels for the report. */
export const FUNNEL_LABELS = Object.freeze({
  page_open: 'Page opened by a new visitor',
  world_ready: '3D campus loaded',
  onb_welcome: 'Welcome screen shown',
  onb_visitor: 'Explore as a visitor',
  onb_step1: 'Creator step 1 shown',
  onb_step2: 'Creator step 2 shown',
  onb_created: 'Character created',
  first_move: 'First move (server)',
  'tut:walk': 'Tutorial: walk',
  'tut:camera': 'Tutorial: camera',
  'tut:run': 'Tutorial: run',
  'tut:jump': 'Tutorial: jump',
  'tut:broom-mount': 'Tutorial: broom mount',
  'tut:broom-fly': 'Tutorial: broom fly',
  'tut:broom-land': 'Tutorial: broom land',
  'tut:done': 'Tutorial completed',
  'tut:skipped': 'Tutorial skipped',
  first_quest: 'First quest accepted',
  first_reward: 'First quest reward (server)',
  first_class: 'First class started (server)',
  first_course: 'First course passed (server)',
  first_chat: 'First chat sent (server)',
  guide_talk: 'Talked to the Campus Guide',
  guide_chat: 'Campus Guide chat reply sent (server)',
  save_prompt: 'Save-progress card shown',
  signup_prompt: 'Sign-up prompt opened',
  signup_code_sent: 'Sign-up code sent',
  signup_done: 'Account created (server)',
  unr_verified: 'UNR e-mail verified (server)',
  play_2m: 'Played 2 min (server)',
  play_5m: 'Played 5 min (server)',
  play_10m: 'Played 10 min (server)',
  play_20m: 'Played 20 min (server)',
  returned_next_day: 'Came back the next day',
});

/** Milestones only the server may credit: a client frame naming one is ignored. */
export const FUNNEL_SERVER_ONLY = Object.freeze([
  'first_move', 'first_reward', 'first_class', 'first_course', 'first_chat', 'signup_done', 'unr_verified', 'play_2m', 'play_5m', 'play_10m', 'play_20m',
  'guide_chat',
]);

/** Milestones a client may report in `funnel_ev` (page_open and returned_next_day come from the handoff itself). */
export const FUNNEL_CLIENT_ALLOWED = Object.freeze(FUNNEL_MILESTONES.filter(
  (m) => !FUNNEL_SERVER_ONLY.includes(m) && m !== 'page_open' && m !== 'returned_next_day',
));

/** Milestones that move "last milestone before leaving" (every progression step; not the next-day return). */
export const FUNNEL_EXIT_MILESTONES = Object.freeze(FUNNEL_MILESTONES.filter((m) => m !== 'returned_next_day'));

/** Active play thresholds (server clock): [milestone, ms]. */
export const FUNNEL_PLAY_STEPS = Object.freeze([
  Object.freeze(['play_2m', 2 * 60_000]),
  Object.freeze(['play_5m', 5 * 60_000]),
  Object.freeze(['play_10m', 10 * 60_000]),
  Object.freeze(['play_20m', 20 * 60_000]),
]);

/** 3D world load-time buckets, in order. */
export const FUNNEL_LOAD_BUCKETS = Object.freeze(['lt_3s', '3s_6s', '6s_10s', '10s_20s', 'gte_20s']);
export const FUNNEL_LOAD_LABELS = Object.freeze({ lt_3s: '<3s', '3s_6s': '3-6s', '6s_10s': '6-10s', '10s_20s': '10-20s', gte_20s: '20s+' });
export const FUNNEL_LOAD_MAX_MS = 600_000;

/** Load failures. */
export const FUNNEL_FAIL_REASONS = Object.freeze(['webgl_unsupported', 'asset_error', 'ws_disconnect_before_ready']);

export const FUNNEL_SID_RE = /^[0-9a-f]{16,32}$/;
export const FUNNEL_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const FUNNEL_MAX_FRAME = 512;

// Storage keys (client). Nothing in them identifies a person.
export const FUNNEL_SID_KEY = 'unr.funnel.sid';  // sessionStorage: {sid, cohortDay} while a first session is open
export const FUNNEL_LOCAL_KEY = 'unr.funnel.v1'; // localStorage: {firstDay, done, retSent}

const MILESTONE_SET = new Set(FUNNEL_MILESTONES);
const CLIENT_SET = new Set(FUNNEL_CLIENT_ALLOWED);
const SERVER_ONLY_SET = new Set(FUNNEL_SERVER_ONLY);
const DEVICE_SET = new Set(FUNNEL_DEVICES);
const FAIL_SET = new Set(FUNNEL_FAIL_REASONS);
const BUCKET_SET = new Set(FUNNEL_LOAD_BUCKETS);

export const isFunnelMilestone = (m) => typeof m === 'string' && MILESTONE_SET.has(m);
export const isClientMilestone = (m) => typeof m === 'string' && CLIENT_SET.has(m);
export const isServerOnlyMilestone = (m) => typeof m === 'string' && SERVER_ONLY_SET.has(m);
export const validDevice = (d) => typeof d === 'string' && DEVICE_SET.has(d);
export const validFailReason = (r) => typeof r === 'string' && FAIL_SET.has(r);
export const validLoadBucket = (b) => typeof b === 'string' && BUCKET_SET.has(b);
export const validSid = (s) => typeof s === 'string' && FUNNEL_SID_RE.test(s);

/** A real calendar day 'YYYY-MM-DD'. */
export function validDay(s) {
  if (typeof s !== 'string' || !FUNNEL_DAY_RE.test(s)) return false;
  const [y, mo, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** True when `obj` is a plain object whose own keys are all in `allowed`. */
export function hasOnlyKeys(obj, allowed) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const set = allowed instanceof Set ? allowed : new Set(allowed);
  for (const k of Object.keys(obj)) if (!set.has(k)) return false;
  return true;
}

/** A client-claimed load time: a finite number, clamped to [0, FUNNEL_LOAD_MAX_MS] and rounded; null otherwise. */
export function clampLoadMs(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
  return Math.max(0, Math.min(FUNNEL_LOAD_MAX_MS, Math.round(ms)));
}

/** Load-time bucket of a (clamped) load time in ms; null for anything that is not a finite number. */
export function bucketLoadMs(ms) {
  const v = clampLoadMs(ms);
  if (v === null) return null;
  if (v < 3000) return 'lt_3s';
  if (v < 6000) return '3s_6s';
  if (v < 10_000) return '6s_10s';
  if (v < 20_000) return '10s_20s';
  return 'gte_20s';
}

const OPEN_KEYS = new Set(['t', 'sid', 'device', 'isNew', 'resuming', 'firstDay']);
const FAIL_PRE_KEYS = new Set(['t', 'sid', 'device', 'reason', 'isNew']);
const HANDOFF_KEYS = new Set(['t', 'sid', 'device', 'isNew', 'resuming', 'loadMs', 'firstDay']);
const EV_KEYS = new Set(['t', 'm', 'loadMs']);
const FAIL_LIVE_KEYS = new Set(['t', 'reason']);

const optBool = (v) => v === undefined || typeof v === 'boolean';
const optDay = (v) => v === undefined || validDay(v);
const optLoad = (v) => v === undefined || (typeof v === 'number' && Number.isFinite(v));

/** Strict check of a pre-hello `funnel_open`; returns the normalized payload or null. */
export function parseFunnelOpen(msg) {
  if (!hasOnlyKeys(msg, OPEN_KEYS) || msg.t !== 'funnel_open') return null;
  if (!validSid(msg.sid) || !validDevice(msg.device) || typeof msg.isNew !== 'boolean') return null;
  if (!optBool(msg.resuming) || !optDay(msg.firstDay)) return null;
  return { sid: msg.sid, device: msg.device, isNew: msg.isNew, resuming: msg.resuming === true, firstDay: msg.firstDay || null };
}

/** Strict check of a pre-hello `funnel_fail`; returns the normalized payload or null. */
export function parseFunnelFailPre(msg) {
  if (!hasOnlyKeys(msg, FAIL_PRE_KEYS) || msg.t !== 'funnel_fail') return null;
  if (!validSid(msg.sid) || !validDevice(msg.device) || !validFailReason(msg.reason) || !optBool(msg.isNew)) return null;
  return { sid: msg.sid, device: msg.device, reason: msg.reason, isNew: msg.isNew === true };
}

/** Strict check of a live `funnel_handoff`; returns the normalized payload or null. */
export function parseFunnelHandoff(msg) {
  if (!hasOnlyKeys(msg, HANDOFF_KEYS) || msg.t !== 'funnel_handoff') return null;
  if (!validSid(msg.sid) || !validDevice(msg.device) || typeof msg.isNew !== 'boolean') return null;
  if (!optBool(msg.resuming) || !optDay(msg.firstDay) || !optLoad(msg.loadMs)) return null;
  return {
    sid: msg.sid, device: msg.device, isNew: msg.isNew, resuming: msg.resuming === true,
    loadMs: msg.loadMs === undefined ? null : clampLoadMs(msg.loadMs), firstDay: msg.firstDay || null,
  };
}

/** Strict check of a live `funnel_ev`: `{m}` must be a client milestone (server-only and unknown ids give null). */
export function parseFunnelEv(msg) {
  if (!hasOnlyKeys(msg, EV_KEYS) || msg.t !== 'funnel_ev') return null;
  if (!isClientMilestone(msg.m) || !optLoad(msg.loadMs)) return null;
  if (msg.loadMs !== undefined && msg.m !== 'world_ready') return null;
  return { m: msg.m, loadMs: msg.loadMs === undefined ? null : clampLoadMs(msg.loadMs) };
}

/** Strict check of a live `funnel_fail`. */
export function parseFunnelFailLive(msg) {
  if (!hasOnlyKeys(msg, FAIL_LIVE_KEYS) || msg.t !== 'funnel_fail') return null;
  if (!validFailReason(msg.reason)) return null;
  return { reason: msg.reason };
}

/** A fresh random session id (24 hex chars) from a getRandomValues-like source. */
export function newFunnelSid(cryptoLike = (typeof globalThis !== 'undefined' ? globalThis.crypto : null)) {
  const bytes = new Uint8Array(12);
  if (cryptoLike && typeof cryptoLike.getRandomValues === 'function') cryptoLike.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

/** Reno (America/Los_Angeles) calendar day of epoch ms, 'YYYY-MM-DD'. */
export function renoDayOf(ms) {
  try {
    const p = {};
    for (const part of new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms))) {
      if (part.type !== 'literal') p[part.type] = part.value;
    }
    return `${p.year}-${p.month}-${p.day}`;
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

/** Calendar day `n` days before `day`. */
export function funnelDayBefore(day, n = 1) {
  const [y, mo, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, d - n)).toISOString().slice(0, 10);
}
