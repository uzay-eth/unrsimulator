// The Reno campus day: local time in America/Los_Angeles, how many ambient players are on, and the mood.
const FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour12: false, weekday: 'short', hour: 'numeric', minute: 'numeric', second: 'numeric' });

// {h (fractional hour 0..24), minute, weekend} for a time in ms
export function renoClock(ms) {
  const parts = {};
  for (const p of FMT.formatToParts(new Date(ms))) parts[p.type] = p.value;
  const hour = Number(parts.hour) % 24, minute = Number(parts.minute), second = Number(parts.second);
  return { h: hour + minute / 60 + second / 3600, hour, minute, weekend: parts.weekday === 'Sat' || parts.weekday === 'Sun' };
}

// share of the MIN..MAX range by local hour (linear between points); 0 at the dead of night, 1 at lunch
const CURVE = [
  [0, 0.12], [2, 0.05], [4.5, 0], [6, 0.04], [7, 0.18], [8, 0.42], [9, 0.55], [10, 0.6], [11, 0.68], [11.5, 0.86],
  [12.25, 1], [13, 0.95], [13.5, 0.74], [14, 0.66], [16, 0.62], [17, 0.55], [18, 0.5], [19, 0.47], [20, 0.44],
  [21, 0.36], [22, 0.27], [23, 0.18], [24, 0.12],
];
export function dayShare({ h, minute, weekend }) {
  let v = 0;
  for (let i = 1; i < CURVE.length; i++) {
    const [h1, v1] = CURVE[i], [h0, v0] = CURVE[i - 1];
    if (h <= h1) { v = v0 + ((v1 - v0) * (h - h0)) / (h1 - h0); break; }
  }
  if (weekend) return v * 0.72;
  // class changes: people log on between classes (xx:50-xx:59 and the first minutes of the hour), 8:00-18:00
  if (h >= 7.8 && h < 18.1) {
    if (minute >= 50) v += 0.06 + 0.012 * (minute - 50);
    else if (minute < 5) v += 0.12 - 0.02 * minute;
  }
  return Math.max(0, Math.min(1.15, v));
}

// target population; never below min (the campus is never empty)
export function dayTarget(clock, min, max) {
  return Math.max(min, min + (max - min) * dayShare(clock));
}

export function moodOf({ h, minute, weekend }) {
  if (h < 6 || h >= 22) return 'late';
  if (!weekend && h >= 7.8 && h < 18.1 && (minute >= 50 || minute < 5)) return 'classchange';
  if (h >= 11.5 && h < 13.5) return 'lunch';
  if (h < 11.5) return 'morning';
  if (h < 17) return 'afternoon';
  return 'evening';
}
