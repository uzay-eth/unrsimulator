// Token buckets for per-connection, per-IP and per-message-type limits.
export class Bucket {
  constructor(ratePerS, burst, now = Date.now()) {
    this.rate = ratePerS; this.burst = burst; this.tokens = burst; this.t = now;
  }
  take(now = Date.now(), n = 1) {
    const dt = now - this.t;
    if (dt > 0) { this.tokens = Math.min(this.burst, this.tokens + (dt / 1000) * this.rate); this.t = now; }
    if (this.tokens >= n) { this.tokens -= n; return true; }
    return false;
  }
  full(now = Date.now()) { return this.tokens + ((now - this.t) / 1000) * this.rate >= this.burst; }
}

// [rate per second, burst] per client message type (docs/PROTOCOL.md "Client to server").
export const MESSAGE_LIMITS = {
  '*': [40, 80],      // every message, all types together
  s: [14, 30],        // 10 Hz state, with room for jitter and a resend burst
  tp: [0.5, 2],       // teleport intents (the 2 s cooldown is checked separately)
  look: [0.5, 1],     // 1 per 2 s
  name: [0.2, 3],     // custom display-name changes: 1 per 5 s, burst 3
  em: [1, 3],         // 1 per s, burst 3
  ph: [0.5, 3],       // 1 per 2 s, burst 3
  lv: [0.5, 3],       // level-ups (the 30 s rule is checked separately; excess is dropped silently)
  chat: [3, 10],      // all S2 message types together (S2 adds per-account limits)
  hunt: [4, 10],      // pick, bag, standing together (server/hunt adds at most 2 picks per second)
  broom: [2, 5],      // broom flight mount/dismount toggle (server/fly)
};

export function makeBuckets(now = Date.now()) {
  const b = {};
  for (const [k, [r, n]] of Object.entries(MESSAGE_LIMITS)) b[k] = new Bucket(r, n, now);
  return b;
}
