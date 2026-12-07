// What ambient lines may say about the world: Reno clock, campus mood, landmarks, the server's own weather reading.
export const MOODS = ['morning', 'classchange', 'lunch', 'afternoon', 'evening', 'late'];
export const ACTIVITIES = ['walk', 'run', 'ride', 'stand', 'sit', 'idle'];
export const MODES = ['walk', 'run', 'bike', 'horse'];
export const WEATHER_KINDS = ['clear', 'cloudy', 'fog', 'rain', 'snow', 'storm', 'hot', 'cold', 'windy'];

// the 11 landmarks of src/landmarks (spoken short forms)
export const LANDMARKS = [
  'Morrill Hall', 'the Quad', 'Mackay Mines', 'Manzanita Lake', 'the Knowledge Center', 'the Student Union',
  'Mackay Stadium', 'Lawlor', 'the Planetarium', 'the Achievement Center', 'the fitness center',
];

const hourFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hourCycle: 'h23' });
const minFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', minute: 'numeric' });
/** Reno (America/Los_Angeles) hour 0..23 at ms. */
export function renoHour(ms) { return Number(hourFmt.format(new Date(ms))) % 24; }
export function renoMinute(ms) { return Number(minFmt.format(new Date(ms))); }
export function hourText(h) { const x = h % 12 === 0 ? 12 : h % 12; return `${x}${h < 12 ? 'am' : 'pm'}`; }
export function daypart(h) {
  if (h >= 5 && h < 12) return 'this morning';
  if (h >= 12 && h < 17) return 'this afternoon';
  if (h >= 17 && h < 21) return 'this evening';
  return 'tonight';
}
/** Fallback when the sim has no mood(): same names, from the Reno clock. */
export function moodAt(ms) {
  const h = renoHour(ms), m = renoMinute(ms);
  if (h >= 22 || h < 6) return 'late';
  if (h >= 11 && h < 13) return 'lunch';
  if (h >= 8 && h < 17 && m >= 50) return 'classchange';
  if (h < 11) return 'morning';
  if (h < 17) return 'afternoon';
  return 'evening';
}
/** [from, to] inclusive, wrapping past midnight ([21, 3] = 21..23, 0..3). */
export function hourIn(h, range) {
  const [a, b] = range;
  return a <= b ? h >= a && h <= b : h >= a || h <= b;
}

// ---- weather (Open-Meteo, the server's own reading; no reading -> no weather lines) ----
export const WEATHER_URL = 'https://api.open-meteo.com/v1/forecast?latitude=39.54&longitude=-119.82&current=temperature_2m,weather_code,cloud_cover,wind_speed_10m,wind_gusts_10m&timezone=UTC';
export const WEATHER_EVERY_MS = 15 * 60_000;
export const WEATHER_STALE_MS = 50 * 60_000;
export const WEATHER_TIMEOUT_MS = 8_000;

/** WMO weather code + temperature/wind -> kinds for `when.weather`. */
export function weatherKinds(r) {
  if (!r) return [];
  const c = r.code, k = new Set();
  if (c === 0 || c === 1) k.add('clear');
  else if (c === 2 || c === 3) k.add('cloudy');
  else if (c === 45 || c === 48) k.add('fog');
  else if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82)) k.add('rain');
  else if ((c >= 71 && c <= 77) || c === 85 || c === 86) k.add('snow');
  else if (c >= 95 && c <= 99) k.add('storm');
  const f = cToF(r.tempC);
  if (f >= 88) k.add('hot');
  if (f <= 35) k.add('cold');
  if ((r.gustKmh ?? r.windKmh) >= 40) k.add('windy'); // 25 mph
  return [...k];
}
const WORD = { clear: 'clear skies', cloudy: 'clouds', fog: 'fog', rain: 'rain', snow: 'snow', storm: 'a storm' };
export const WEATHER_WORDS = WORD;
export function weatherWord(r) { for (const k of weatherKinds(r)) if (WORD[k]) return WORD[k]; return null; }
export const cToF = (c) => (c * 9) / 5 + 32;
export function tempText(r) { return r && Number.isFinite(r.tempC) ? `${Math.round(cToF(r.tempC))}°F` : null; }

/** Parse an Open-Meteo `current` answer; null when anything is missing or implausible. */
export function parseOpenMeteo(j) {
  const c = j && j.current;
  if (!c) return null;
  const code = Number(c.weather_code), tempC = Number(c.temperature_2m), wind = Number(c.wind_speed_10m);
  const cloud = Number(c.cloud_cover), gust = Number(c.wind_gusts_10m);
  if (!Number.isInteger(code) || code < 0 || code > 99 || !Number.isFinite(tempC) || tempC < -50 || tempC > 60) return null;
  return {
    code,
    tempC: Math.round(tempC * 10) / 10,
    windKmh: Number.isFinite(wind) && wind >= 0 ? Math.round(wind * 10) / 10 : 0,
    cloud: Number.isFinite(cloud) ? Math.max(0, Math.min(1, Math.round(cloud) / 100)) : 0,
    gustKmh: Number.isFinite(gust) && gust >= 0 ? Math.round(gust * 10) / 10 : null,
  };
}

/**
 * The server's weather reading, refreshed every 15 min. opts: {fetch, now, everyMs, timeoutMs, url, log, onChange}.
 * reading() -> {code, tempC, windKmh, cloud, gustKmh, at} | null (null before the first reading or when stale).
 */
export function createWeather(opts = {}) {
  const doFetch = opts.fetch || globalThis.fetch;
  const now = opts.now || Date.now;
  const log = opts.log || (() => {});
  const everyMs = opts.everyMs ?? WEATHER_EVERY_MS;
  const timeoutMs = opts.timeoutMs ?? WEATHER_TIMEOUT_MS;
  let cur = null, timer = null, closed = false, busy = false;

  async function refresh() {
    if (busy || closed) return cur;
    busy = true;
    try {
      // no redirects (a redirect could point the server at an address inside the host) and at most 64 KiB read
      // (launch review, Grok); the real answer is about 1 KiB
      const res = await doFetch(opts.url || WEATHER_URL, { signal: AbortSignal.timeout(timeoutMs), redirect: 'error', headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(`status ${res.status}`);
      const r = parseOpenMeteo(await readJsonCapped(res, WEATHER_MAX_BYTES));
      if (!r) throw new Error('unreadable answer');
      const prev = cur;
      cur = { ...r, at: now() };
      if (!prev || prev.code !== r.code || prev.tempC !== r.tempC || prev.windKmh !== r.windKmh || prev.cloud !== r.cloud) {
        log('weather', { code: r.code, tempC: r.tempC, windKmh: r.windKmh, cloud: r.cloud });
        try { opts.onChange?.(publicReading()); } catch (e) { log('weather_error', { error: String(e?.message).slice(0, 120) }); }
      }
    } catch (e) {
      log('weather_error', { error: String(e?.message || e).slice(0, 120) });
    } finally { busy = false; }
    return cur;
  }
  function reading() {
    if (!cur || now() - cur.at > WEATHER_STALE_MS) return null;
    return cur;
  }
  function publicReading() {
    const r = reading();
    return r ? { code: r.code, tempC: r.tempC, windKmh: r.windKmh, cloud: r.cloud } : null;
  }
  return {
    reading, publicReading, refresh,
    start() { if (timer || closed) return; refresh(); timer = setInterval(refresh, everyMs); timer.unref?.(); },
    /** tests and the simulated hour: set a reading directly */
    set(r) { cur = r ? { gustKmh: null, cloud: 0, windKmh: 0, ...r, at: now() } : null; },
    close() { closed = true; clearInterval(timer); timer = null; },
  };
}

export const WEATHER_MAX_BYTES = 64 * 1024;
// JSON from a fetch Response, refusing a declared or actual body above `max` bytes
export async function readJsonCapped(res, max) {
  const len = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(len) && len > max) throw new Error('answer too large');
  const body = res.body;
  if (!body || typeof body.getReader !== 'function') return res.json(); // test doubles without a stream
  const reader = body.getReader(); const chunks = []; let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) { try { await reader.cancel(); } catch { /* ignore */ } throw new Error('answer too large'); }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8'));
}
