// WMO weather code (as the atmosphere reports it) -> what the animals care about. Snow counts as rain here.
export function weatherOf(code) {
  const c = Number(code) || 0;
  const storm = c >= 95 && c <= 99;
  const rain = storm || (c >= 51 && c <= 67) || (c >= 80 && c <= 82) || (c >= 71 && c <= 77) || c === 85 || c === 86;
  return { rain, storm };
}

// ?lifeclock=<seconds>: pin the wildlife's clock (screenshots and review). Only a real number counts: an empty,
// blank or non-numeric value is ignored (Number(' ') is 0, which would pin the clock to 1970).
export function pinnedClock(params) {
  const raw = params?.get?.('lifeclock');
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const v = Number(raw);
  return Number.isFinite(v) ? v : null;
}
