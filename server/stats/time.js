// Reno (America/Los_Angeles) calendar-day and hour utilities for daily owner statistics.
// DST-aware: day boundaries and hour labels come from the America/Los_Angeles wall clock
// (23-hour spring-forward day, 25-hour fall-back day), never a fixed UTC offset.

export const TZ = 'America/Los_Angeles';

const PARTS_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Full Reno wall-clock parts at epoch ms. */
export function renoParts(ms) {
  const p = {};
  for (const part of PARTS_FMT.formatToParts(new Date(ms))) {
    if (part.type !== 'literal') p[part.type] = part.value;
  }
  const y = Number(p.year);
  const mo = Number(p.month);
  const d = Number(p.day);
  const h = Number(p.hour) % 24;
  const mi = Number(p.minute);
  const s = Number(p.second);
  return {
    y, mo, d, h, mi, s,
    day: `${p.year}-${p.month}-${p.day}`,
  };
}

// Offset (ms) of Reno wall clock from UTC at instant ms: wall - utc.
function offsetAt(ms) {
  const p = renoParts(ms);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}

/** UTC epoch ms for Reno local midnight (00:00:00) on calendar date y-mo-d (DST-aware). */
export function renoMidnight(y, mo, d) {
  const wall = Date.UTC(y, mo - 1, d, 0, 0, 0);
  let t = wall - offsetAt(wall);
  t = wall - offsetAt(t);
  return t;
}

/** UTC epoch ms for Reno local midnight of the day containing `ms`. */
export function renoDayStart(ms) {
  const p = renoParts(ms);
  return renoMidnight(p.y, p.mo, p.d);
}

/** UTC epoch ms for Reno local midnight of a 'YYYY-MM-DD' day key. */
export function renoDayStartOf(dayStr) {
  const [y, mo, d] = dayStr.split('-').map(Number);
  return renoMidnight(y, mo, d);
}

/** Calendar day string `n` days before `dayStr` ('YYYY-MM-DD'). */
export function dayBefore(dayStr, n = 1) {
  const [y, mo, d] = dayStr.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, d - n)).toISOString().slice(0, 10);
}

/** Calendar day string `n` days after `dayStr` ('YYYY-MM-DD'). */
export function dayAfter(dayStr, n = 1) {
  return dayBefore(dayStr, -n);
}

/** UTC epoch ms for Reno midnight of the day immediately following `dayStr`. */
export function renoNextDayStart(dayStr) {
  return renoDayStartOf(dayAfter(dayStr, 1));
}

/** Validate a 'YYYY-MM-DD' calendar day string. */
export function isDayKey(s) {
  if (typeof s !== 'string' || !DAY_RE.test(s)) return false;
  const [y, mo, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/**
 * Cached Reno { day, hour } lookup.
 * America/Los_Angeles offsets and DST transitions fall on whole UTC hours, so caching per
 * UTC hour avoids repeated Intl calls on hot paths while staying exact across DST changes.
 */
export function createRenoClock() {
  let cachedBucket = null;
  let cached = null;
  return function renoDayAndHour(ms) {
    const bucket = Math.floor(ms / 3_600_000);
    if (bucket !== cachedBucket || !cached) {
      const p = renoParts(ms);
      cachedBucket = bucket;
      cached = { day: p.day, hour: p.h };
    }
    return cached;
  };
}
