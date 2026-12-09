// The fortune reader's daily reading. Pure and deterministic (no DOM, no three.js).
// One reading per Reno calendar day for each player key: cosmetic flavour only, with no money, XP, item or credit.
import { QUEST_REWARDS, renoDayKey } from '../../shared/academics.js';

const TZ = 'America/Los_Angeles';
const longFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ,
  weekday: 'long',
  month: 'long',
  day: 'numeric',
});

/** Twelve daily cards. Plain, warm flavour; no card is worth more than another. */
export const FORTUNE_CARDS = Object.freeze([
  Object.freeze({ id: 'owl', name: 'The Snowy Owl', text: 'Someone quiet has been watching your work. Ask one more question than you planned to.' }),
  Object.freeze({ id: 'lantern', name: 'The Lantern', text: 'A small light is enough for the next step. Start the thing you keep putting off, for ten minutes.' }),
  Object.freeze({ id: 'pine', name: 'The Tall Pine', text: 'Stand where you are a little longer. What you planted in the fall is closer than it looks.' }),
  Object.freeze({ id: 'mitten', name: 'The Lost Mitten', text: 'Something you thought was gone turns up today. Check the pocket you never check.' }),
  Object.freeze({ id: 'comet', name: 'The Winter Comet', text: 'A fast chance crosses your path. Say yes before you have finished thinking of reasons not to.' }),
  Object.freeze({ id: 'cocoa', name: 'The Warm Cup', text: 'Share the first thing you find today. It comes back to you before the week is out.' }),
  Object.freeze({ id: 'bell', name: 'The Silver Bell', text: 'You will hear good news from an unexpected direction. Look up when the bells ring.' }),
  Object.freeze({ id: 'wolf', name: 'The Wolf Track', text: 'Follow the path others walked around. The long way has the better view today.' }),
  Object.freeze({ id: 'star', name: 'The North Star', text: 'You already know which way to go. Today is for walking, not for choosing.' }),
  Object.freeze({ id: 'snow', name: 'The First Snow', text: 'A clean page. Whatever went wrong yesterday is under an inch of white by now.' }),
  Object.freeze({ id: 'book', name: 'The Open Book', text: 'One page read today is worth ten read the night before. The library is warm.' }),
  Object.freeze({ id: 'lake', name: 'The Still Lake', text: 'Slow down near water. An answer you have been chasing will catch up with you.' }),
]);

/** Lucky places drawn from the shared campus place table (all exact names in public/data/world.json). */
export const LUCKY_PLACES = Object.freeze([
  ...new Set(
    Object.values(QUEST_REWARDS)
      .filter((q) => q && q.kind === 'place' && typeof q.place === 'string' && q.place)
      .map((q) => q.place),
  ),
]);

export const LUCKY_COLORS = Object.freeze([
  'Nevada blue',
  'frost white',
  'pine green',
  'cranberry',
  'warm amber',
  'deep plum',
]);

/** FNV-1a (32 bit) with avalanche mixing so nearby keys and days spread evenly. */
function hash32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return mix32(h);
}

function mix32(v) {
  let h = v >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function asMs(nowMs) {
  if (nowMs instanceof Date) {
    const t = nowMs.getTime();
    return Number.isFinite(t) ? t : Date.now();
  }
  if (nowMs != null && Number.isFinite(Number(nowMs))) return Number(nowMs);
  return Date.now();
}

function cleanKey(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed) return trimmed;
  }
  return '';
}

/**
 * Resolve the stable fortune key: signed-in account id, else saved display name, else "guest".
 * Also accepts a raw string or number directly.
 */
export function fortunePlayerKey(input) {
  if (input && typeof input === 'object') {
    return cleanKey(input.accountId) || cleanKey(input.displayName) || 'guest';
  }
  return cleanKey(input) || 'guest';
}

/** The Reno calendar day ("YYYY-MM-DD" in America/Los_Angeles) of a timestamp or Date. */
export function renoDay(nowMs = Date.now()) {
  return renoDayKey(asMs(nowMs));
}

/**
 * Pure daily fortune for a player key and moment (Reno time).
 * `places` optionally overrides the lucky-place pool (non-empty strings from the map data).
 * Stars are 2 to 5, purely flavour. Nothing here represents money, XP, an item or credits.
 */
export function dailyFortune(playerKey, nowMs = Date.now(), places = LUCKY_PLACES) {
  const ms = asMs(nowMs);
  const day = renoDay(ms);
  const key = fortunePlayerKey(playerKey);
  const customPlaces = Array.isArray(places)
    ? places.filter((p) => typeof p === 'string' && p.trim())
    : [];
  const pool = customPlaces.length ? customPlaces : LUCKY_PLACES;

  const h0 = hash32(`${day}|${key}`);
  const h1 = mix32(h0 ^ 0x9e3779b9);
  const h2 = mix32(h1 ^ 0x7f4a7c15);
  const h3 = mix32(h2 ^ 0x517cc1b7);

  const card = FORTUNE_CARDS[h0 % FORTUNE_CARDS.length];
  const place = pool[h1 % pool.length];
  const color = LUCKY_COLORS[h2 % LUCKY_COLORS.length];
  const stars = 2 + (h3 % 4);
  const dateLabel = longFmt.format(new Date(ms));

  return Object.freeze({ day, dateLabel, card, place, color, stars });
}
