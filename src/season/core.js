// What the browser knows about Santa's season and what it asks the server (docs/designs/santa-sleigh.md sections 4, 5
// and 11). No drawing, no DOM, no storage: src/season/index.js feeds it frames and time and draws from what it holds.
//
// Everything here is the server's word. The clock is the server's (season_cfg.now); the box, the gifts held and the
// Sleigh Bells come from season_state; a request's answer changes nothing by itself except the text shown. All of it is
// dropped whenever the connection or the sign-in changes, and asked for again (season_hello).
import {
  DROP_POINTS, GIFT_CATCH_R, GIFT_FALL_MS, SANTA_ALT_M, SANTA_PATH, outcomeById,
} from '../../shared/season.js';

/** The client asks 2 m inside the server's catch radius, so a little lag does not turn into "too far". */
export const CLIENT_CATCH_R = GIFT_CATCH_R - 2;
/** How far above or below the box the player may be (the server does not check height; the client does). */
export const CLIENT_CATCH_DY = 6;
/** One catch request at a time, and at least this long between two. */
export const CATCH_GAP_MS = 1000;
/** A request with no answer after this long is given up (the next state tells the truth anyway). */
export const REQUEST_WAIT_MS = 6000;
/** After the page was hidden this long, the clock and the state are asked for again. */
export const REHELLO_AFTER_HIDDEN_MS = 60_000;
/** A hello with no answer is sent again after this long. */
export const HELLO_RETRY_MS = 5000;

export const TEXT = Object.freeze({
  dropped: (place) => `Santa dropped a gift near ${place}!`,
  waiting: (place) => `Santa left you a gift near ${place}.`,
  caught: 'You caught a Christmas Gift! Stand still on the ground to open it.',
  visitor: "Santa's gifts are for signed-in players. Sign up to keep it!",
  tryLater: 'The gift could not be opened just now. Try again in a moment.',
  over: 'The Christmas season is over.',
  bell: (n) => `Christmas Gift: a Sleigh Bell! You have ${n} Sleigh Bell${n === 1 ? '' : 's'}.`,
  wb: (n) => `Christmas Gift: ${n} Wolf Bucks!`,
});

const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

/**
 * createSeasonCore({ send, now, toast }) -> the core.
 *   send(obj) -> boolean   puts a frame on the wire (false: not online)
 *   now()     -> ms        the browser's clock (only differences and the offset to the server's are used)
 *   toast(text)
 */
export function createSeasonCore({ send, now = Date.now, toast = () => {} } = {}) {
  let offset = null;       // server clock minus browser clock, from the latest season_cfg; null: not known
  let phase = null;        // 'fly' | 'open' | 'over' | null (not told yet)
  let who = null;          // 'account' | 'visitor' | null
  let box = null;          // { point, at } | null
  let held = 0;
  let bells = 0;
  let announced = null;    // the `at` of the box already announced, so a repeated state says nothing twice
  let pendingCatch = null; // { req, at }
  let pendingOpen = null;
  let openRefusedAt = null; // when the latest open was refused; null after one that worked
  let lastCatchAt = -Infinity;
  let seq = 0;
  const tag = Math.floor((now() % 1e9)).toString(36);
  const newReq = () => `s${tag}-${String(++seq).padStart(6, '0')}`.slice(0, 32).padEnd(8, '0');

  function forget() {
    who = null; box = null; held = 0; bells = 0; announced = null;
    pendingCatch = null; pendingOpen = null; openRefusedAt = null;
  }

  /** The connection went away or the sign-in changed: nothing known holds any more. */
  function reset() {
    forget();
    phase = null;
    offset = null;
  }

  let helloAt = -Infinity;
  function hello() { helloAt = now(); return !!send({ t: 'season_hello' }); }
  /** No answer to a hello after HELLO_RETRY_MS (it was dropped, or the server was busy): ask once more. */
  function helloIfSilent() {
    if (phase != null || now() - helloAt < HELLO_RETRY_MS) return false;
    return hello();
  }

  function onCfg(m) {
    if (!Number.isFinite(m.now) || !['fly', 'open', 'over'].includes(m.phase)) return;
    offset = m.now - now();
    phase = m.phase;
    if (phase === 'over') forget();
    if (phase !== 'fly') { box = null; pendingCatch = null; }
  }

  function onState(m) {
    if (phase == null || phase === 'over') return; // a state is only read under a known phase
    if (m.who !== 'account' && m.who !== 'visitor') return;
    if (m.who !== who) { pendingCatch = null; pendingOpen = null; announced = null; }
    who = m.who;
    const b = m.box;
    const okBox = b && typeof b === 'object' && isInt(b.point, 0, DROP_POINTS.length - 1) && Number.isFinite(b.at) && phase === 'fly';
    box = okBox ? { point: b.point, at: b.at } : null;
    held = who === 'account' && isInt(m.held, 0, 1000) ? m.held : 0;
    bells = who === 'account' && isInt(m.bells, 0, 1000) ? m.bells : 0;
    if (!box) { pendingCatch = null; return; }
    if (announced !== box.at) {
      announced = box.at;
      const place = DROP_POINTS[box.point].place;
      toast(serverNow() - box.at < GIFT_FALL_MS + 3000 ? TEXT.dropped(place) : TEXT.waiting(place));
    }
  }

  function onResult(m) {
    if (typeof m.req !== 'string') return;
    if (pendingCatch && m.req === pendingCatch.req) {
      pendingCatch = null;
      if (m.ok === true) toast(TEXT.caught);
      else if (m.code === 'visitor') toast(TEXT.visitor);
      return;
    }
    if (pendingOpen && m.req === pendingOpen.req) {
      pendingOpen = null;
      openRefusedAt = m.ok === true ? null : now();
      if (m.ok === true) {
        const o = outcomeById(m.got);
        if (o?.kind === 'bell') toast(TEXT.bell(isInt(m.bells, 1, 1000) ? m.bells : 1));
        else if (o?.kind === 'wb') toast(TEXT.wb(o.n));
      } else if (m.code === 'try_later') toast(TEXT.tryLater);
      else if (m.code === 'over') toast(TEXT.over);
    }
  }

  /** A frame from the server. -> true when it was a season frame */
  function onMessage(m) {
    if (!m || typeof m !== 'object' || typeof m.t !== 'string' || !m.t.startsWith('season_')) return false;
    if (m.t === 'season_cfg') onCfg(m);
    else if (m.t === 'season_state') onState(m);
    else if (m.t === 'season_result') onResult(m);
    return true;
  }

  function serverNow() { return offset == null ? NaN : now() + offset; }

  function expire() {
    const t = now();
    if (pendingCatch && t - pendingCatch.at > REQUEST_WAIT_MS) pendingCatch = null;
    if (pendingOpen && t - pendingOpen.at > REQUEST_WAIT_MS) pendingOpen = null;
  }

  /**
   * The player is `flat` metres from the box on the map and `dy` metres above or below it. Sends one catch request when
   * close enough, none is waiting, and the last one was at least a second ago. -> true when a request went out
   */
  function tryCatch(flat, dy) {
    expire();
    if (!box || phase !== 'fly' || pendingCatch) return false;
    if (!(flat <= CLIENT_CATCH_R) || !(Math.abs(dy) <= CLIENT_CATCH_DY)) return false;
    const t = now();
    if (t - lastCatchAt < CATCH_GAP_MS) return false;
    const req = newReq();
    if (!send({ t: 'season_catch', req })) return false;
    lastCatchAt = t;
    pendingCatch = { req, at: t };
    return true;
  }

  /** The player pressed "Open gift". -> true when a request went out */
  function open() {
    expire();
    if (held < 1 || pendingOpen || phase == null || phase === 'over') return false;
    const req = newReq();
    if (!send({ t: 'season_open', req })) return false;
    pendingOpen = { req, at: now() };
    return true;
  }

  return {
    hello, helloIfSilent, reset, onMessage, serverNow, tryCatch, open, expire,
    /** Santa is drawn only while the server says he flies and its clock is known. */
    get flying() { return phase === 'fly' && offset != null; },
    get phase() { return phase; },
    get who() { return who; },
    get box() { return box; },
    get held() { return held; },
    get bells() { return bells; },
    get opening() { return !!pendingOpen; },
    get openRefusedAt() { return openRefusedAt; },
    get catching() { return !!pendingCatch; },
  };
}

// ---- geometry the install file uses (here so it can be tested without a browser) ----
const SMOOTH_HALF = 20; // the height under the loop is averaged over 41 points (about 170 m of flight)

/**
 * The sleigh's height at every point of the loop table: the ground under it, smoothed around the loop, plus
 * SANTA_ALT_M. The terrain file is the same for everybody, so this is too.
 */
export function buildHeights(heightAt) {
  const n = SANTA_PATH.samples;
  const raw = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const h = Number(heightAt(SANTA_PATH.xs[i], SANTA_PATH.zs[i]));
    raw[i] = Number.isFinite(h) ? h : 0;
  }
  const out = new Float32Array(n);
  let sum = 0;
  for (let k = -SMOOTH_HALF; k <= SMOOTH_HALF; k++) sum += raw[(k + n) % n];
  for (let i = 0; i < n; i++) {
    out[i] = sum / (2 * SMOOTH_HALF + 1) + SANTA_ALT_M;
    sum += raw[(i + SMOOTH_HALF + 1) % n] - raw[(i - SMOOTH_HALF + n) % n];
  }
  return out;
}

/** The height at loop fraction u, between two table points. */
export function heightAtU(heights, u) {
  const n = heights.length;
  const f = (((u % 1) + 1) % 1) * n;
  const i = Math.floor(f) % n, k = (i + 1) % n, t = f - Math.floor(f);
  return heights[i] + (heights[k] - heights[i]) * t;
}

/** How far the point c is from the ray that starts at o and runs along the unit vector d (metres). */
export function rayMiss(o, d, c) {
  const vx = c.x - o.x, vy = c.y - o.y, vz = c.z - o.z;
  const along = vx * d.x + vy * d.y + vz * d.z;
  if (along <= 0) return Math.hypot(vx, vy, vz);
  return Math.hypot(vx - d.x * along, vy - d.y * along, vz - d.z * along);
}
