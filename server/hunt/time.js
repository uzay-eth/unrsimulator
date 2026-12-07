// Reno (America/Los_Angeles) day and week boundaries for the hunt: common finds come back at Reno midnight, rare ones
// on Monday 00:00 Reno (docs/HUNT.md). DST-aware: the boundary is found from the wall clock, never a fixed offset.
const FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
  hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short',
});
const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function renoParts(ms) {
  const p = {};
  for (const x of FMT.formatToParts(new Date(ms))) p[x.type] = x.value;
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second, wd: WD[p.weekday] };
}

// offset (ms) of Reno wall time from UTC at instant ms: wall - utc
function offsetAt(ms) {
  const p = renoParts(ms);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}

// the UTC instant of Reno wall time y-mo-d 00:00 (two passes settle DST)
function renoMidnight(y, mo, d) {
  const wall = Date.UTC(y, mo - 1, d, 0, 0, 0);
  let t = wall - offsetAt(wall);
  t = wall - offsetAt(t);
  return t;
}

/** Start of the Reno day containing ms. */
export function renoDayStart(ms) {
  const p = renoParts(ms);
  return renoMidnight(p.y, p.mo, p.d);
}

/** Start of the Reno week (Monday 00:00) containing ms. */
export function renoWeekStart(ms) {
  const p = renoParts(ms);
  const back = (p.wd + 6) % 7; // Monday -> 0
  const dt = new Date(Date.UTC(p.y, p.mo - 1, p.d - back));
  return renoMidnight(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/** Reno hour 0..23 at ms. */
export function renoHour(ms) { return renoParts(ms).h; }

/** "2026-12-01 14:05" in Reno time (reports). */
export function renoStamp(ms) {
  const p = renoParts(ms);
  const z = (n) => String(n).padStart(2, '0');
  return `${p.y}-${z(p.mo)}-${z(p.d)} ${z(p.h)}:${z(p.mi)}:${z(p.s)}`;
}
