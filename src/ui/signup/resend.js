// The "Resend code" countdown, as pure helpers: everything is computed from deadlines on a clock, so a closed and
// reopened dialog shows the right time.

/** whole seconds from `now` until `deadline` (ms), rounded up; 0 once it has passed */
export function secondsLeft(deadline, now) {
  const d = Number(deadline) - Number(now);
  return Number.isFinite(d) && d > 0 ? Math.ceil(d / 1000) : 0;
}

/** 42 -> "0:42", 75 -> "1:15" */
export function fmtMSS(sec) {
  const n = Math.max(0, Math.floor(Number(sec) || 0));
  return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
}

/** the button's label for this many seconds left */
export function resendLabel(sec) {
  return sec > 0 ? 'Resend code in ' + fmtMSS(sec) : 'Resend code';
}

/** a server-sent number of seconds, or `fallback` when it is missing or not a positive finite number */
export function positiveS(v, fallback) {
  const n = typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
