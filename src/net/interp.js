// Snapshot buffer and sampling for one remote player. Pure functions, no THREE, testable in Node.
// Times are server milliseconds (unwrapped). A sample: { t, x, y, z, h, sp, st }.

export const INTERP_DELAY_MS = 120;     // render this far behind the estimated server time
export const SNAP_DISTANCE = 30;        // a jump longer than this between two samples is a teleport: no sliding
export const BUF_MAX = 10;
const FAR_GAP_MS = 400;                 // a gap above this between samples means the player is sent at the far rate
const NEAR_HORIZON_MS = 300;            // extrapolate at most this long past the newest near sample
const FAR_HORIZON_MS = 1500;            // far players (1 Hz): keep going gently for up to this long
const MAX_V = 18;                       // m/s, matches MAX_SPEED in shared/protocol.js

const TAU = Math.PI * 2;
export function wrapPi(a) { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; }

export function pushSample(buf, s) {
  const last = buf[buf.length - 1];
  if (last && s.t <= last.t) {
    if (s.t === last.t) buf[buf.length - 1] = s; // duplicate time: keep the newer data
    return;                                       // older than what we have: drop
  }
  buf.push(s);
  if (buf.length > BUF_MAX) buf.shift();
}

// out: { x, y, z, h, sp, st, far, extrapolating, vy } (reused object)
export function sampleAt(buf, rt, out = {}) {
  const n = buf.length;
  if (!n) return null;
  let a = buf[0];
  out.far = false; out.extrapolating = false; out.vy = 0;
  if (rt <= a.t || n === 1) { copy(out, a); return out; }
  const last = buf[n - 1];
  if (rt >= last.t) {
    const prev = buf[n - 2];
    const gap = last.t - prev.t;
    out.far = gap > FAR_GAP_MS;
    copy(out, last);
    const jump = Math.hypot(last.x - prev.x, last.z - prev.z);
    if (jump > SNAP_DISTANCE || gap <= 0) return out;
    const horizon = out.far ? FAR_HORIZON_MS : NEAR_HORIZON_MS;
    const over = rt - last.t;
    const dt = Math.min(over, horizon);
    let vx = (last.x - prev.x) / gap * 1000, vz = (last.z - prev.z) / gap * 1000;
    const v = Math.hypot(vx, vz);
    if (v > MAX_V) { vx *= MAX_V / v; vz *= MAX_V / v; }
    // fade the velocity out over the horizon so a stopped player does not drift far
    const f = 1 - 0.5 * (dt / horizon);
    out.x = last.x + (vx * dt * f) / 1000; out.z = last.z + (vz * dt * f) / 1000;
    out.extrapolating = true;
    if (over > horizon) out.sp = 0;
    return out;
  }
  // inside the buffer: find the pair around rt
  let i = n - 2;
  while (i > 0 && buf[i].t > rt) i--;
  a = buf[i]; const b = buf[i + 1];
  const span = b.t - a.t;
  out.far = span > FAR_GAP_MS;
  if (Math.hypot(b.x - a.x, b.z - a.z) > SNAP_DISTANCE) { copy(out, a); return out; } // teleport: hold, then step
  const k = span > 0 ? (rt - a.t) / span : 1;
  out.x = a.x + (b.x - a.x) * k; out.y = a.y + (b.y - a.y) * k; out.z = a.z + (b.z - a.z) * k;
  out.h = a.h + wrapPi(b.h - a.h) * k;
  out.sp = a.sp + (b.sp - a.sp) * k;
  out.st = k < 0.5 ? a.st : b.st;
  out.vy = span > 0 ? Math.max(-15, Math.min(15, ((b.y - a.y) / span) * 1000)) : 0;
  return out;
}

function copy(o, s) { o.x = s.x; o.y = s.y; o.z = s.z; o.h = s.h; o.sp = s.sp; o.st = s.st; return o; }

// Server time estimate from snapshot headers (u32 ms, wraps every ~49.7 days).
export class Clock {
  constructor() { this.offset = 0; this.ready = false; }
  // server time at the moment of the welcome message
  init(serverTime, localNow) { this.offset = serverTime - localNow; this.ready = true; }
  now(localNow) { return this.offset + localNow; }
  // returns the unwrapped server time for a snapshot header and nudges the offset estimate
  observe(time32, localNow) {
    if (!this.ready) { this.offset = time32 - localNow; this.ready = true; }
    const est = this.offset + localNow;
    const diff = (time32 - (est >>> 0)) | 0;       // signed distance in the u32 ring
    const s = est + diff;
    const o = s - localNow;
    // largest offset = lowest latency seen: follow it up quickly, down slowly
    this.offset += (o - this.offset) * (o > this.offset ? 0.5 : 0.02);
    return s;
  }
}
