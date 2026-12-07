// Seasonal switch for Wave 3C Christmas campus easter eggs (src/xmas).
// Strictly gated by VITE_XMAS=1 at build time (off by default, 0 bytes in dist when off).
// When VITE_XMAS=1: active automatically Dec 1 through Jan 6 in Reno time (America/Los_Angeles).
// ?xmas=1|on|true forces ON on any date; ?xmas=0|off|false forces OFF for A/B comparison.

export const XMAS_TZ = 'America/Los_Angeles';

const renoFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: XMAS_TZ,
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
});

/** Calendar { year, month (1..12), day (1..31) } in Reno local time (America/Los_Angeles). */
export function renoMonthDay(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const parts = renoFmt.formatToParts(d);
  let year = 0;
  let month = 0;
  let day = 0;
  for (const p of parts) {
    if (p.type === 'year') year = Number(p.value);
    else if (p.type === 'month') month = Number(p.value);
    else if (p.type === 'day') day = Number(p.value);
  }
  return { year, month, day };
}

/** True from Dec 1 00:00:00 through Jan 6 23:59:59 in Reno time (America/Los_Angeles). */
export function isXmasWindow(date = new Date()) {
  const { month, day } = renoMonthDay(date);
  return (month === 12 && day >= 1 && day <= 31) || (month === 1 && day >= 1 && day <= 6);
}

function readParam(params) {
  if (!params) return null;
  if (typeof params === 'string') {
    const sp = new URLSearchParams(params.startsWith('?') ? params.slice(1) : params);
    return sp.get('xmas');
  }
  if (typeof params.get === 'function') return params.get('xmas');
  if (typeof params === 'object' && 'xmas' in params) return params.xmas;
  return null;
}

/**
 * Decide whether the Christmas easter eggs are active for this visit.
 * - buildOn=false always returns false (even if ?xmas=1 is set).
 * - buildOn=true honors ?xmas=0|off|false -> false, ?xmas=1|on|true -> true,
 *   otherwise checks the Reno Dec 1 – Jan 6 seasonal window.
 */
export function xmasOn({ buildOn = import.meta.env?.VITE_XMAS === '1', params = null, now = new Date() } = {}) {
  if (!buildOn) return false;
  const raw = readParam(params);
  if (raw != null && String(raw).trim() !== '') {
    const v = String(raw).trim().toLowerCase();
    if (v === '0' || v === 'off' || v === 'false') return false;
    if (v === '1' || v === 'on' || v === 'true') return true;
  }
  return isXmasWindow(now);
}
