// Deterministic PRNG, hashing, and campus time-of-day activity helpers for UNR NPCs.
// Pure functions — zero network calls, zero randomness outside the fixed seed + Reno clock.

export const NPC_SEED = 20261201;

/** 32-bit avalanche hash of up to 4 integers -> unsigned 32-bit int. */
export function hash32(a, b = 0, c = 0, d = 0) {
  let h = (a ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (b >>> 0), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (c >>> 0), 0xc2b2ae35) >>> 0;
  h = Math.imul(h ^ (d >>> 0), 0x27d4eb2d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h ^= h >>> 12;
  return h >>> 0;
}

/** Deterministic float in [0, 1) from integer keys. */
export function hash01(a, b = 0, c = 0, d = 0) {
  return hash32(a, b, c, d) / 4294967296;
}

/** Fast seeded PRNG (Mulberry32) returning floats in [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic Reno clock in seconds (wraps cleanly per day / continuous Unix seconds).
 * Uses ctx.renoNow() so two players standing together at the same wall-clock time
 * compute identical NPC routes and phases without server synchronization.
 */
export function getRenoSeconds(ctx) {
  const d = typeof ctx?.renoNow === 'function' ? ctx.renoNow() : new Date();
  return d.getTime() * 0.001;
}

export function getRenoHours(ctx) {
  if (typeof ctx?.renoHours === 'function') {
    const h = ctx.renoHours();
    if (Number.isFinite(h)) return ((h % 24) + 24) % 24;
  }
  const d = typeof ctx?.renoNow === 'function' ? ctx.renoNow() : new Date();
  return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
}

/**
 * Campus pedestrian activity curve in [0.08, 1.0]:
 * - Sharp visible class-change rush in the 10 minutes before each hour (xx:50..xx:59:59, 07:50..17:59).
 * - Steady moderate daytime campus bustle (08:00..18:00).
 * - Gentle evening taper (18:00..22:00).
 * - Thin quiet traffic at night (22:00..06:00).
 */
export function pedestrianActivity(hours) {
  const h = ((hours % 24) + 24) % 24;
  const wholeH = Math.floor(h);
  const minute = (h - wholeH) * 60;

  let base;
  if (h >= 8 && h < 17.5) {
    base = 0.62;
  } else if (h >= 6 && h < 8) {
    const t = (h - 6) / 2;
    base = 0.14 + t * (0.62 - 0.14);
  } else if (h >= 17.5 && h < 21.5) {
    const t = (h - 17.5) / 4;
    base = 0.62 * (1 - t) + 0.16 * t;
  } else if (h >= 21.5 && h < 23.5) {
    const t = (h - 21.5) / 2;
    base = 0.16 * (1 - t) + 0.08 * t;
  } else {
    // Late night 23:30..06:00
    base = 0.08;
  }

  // Class-change rush: 10 minutes before every daytime class hour (07:50..17:59)
  let rush = 0;
  if (wholeH >= 7 && wholeH <= 17 && minute >= 49) {
    // Smooth bell peaking at xx:54..xx:58 (includes ?time=9.9 = 09:54!)
    const u = Math.min(1, Math.max(0, (minute - 49) / 11));
    rush = Math.sin(u * Math.PI);
    // Slightly stronger boost during prime morning/midday class changes (08:50..14:59)
    const prime = wholeH >= 8 && wholeH <= 14 ? 1.0 : 0.78;
    rush *= prime;
  } else if (wholeH >= 8 && wholeH <= 18 && minute < 3) {
    // Lingering tail of students hurrying into class right after the hour
    rush = (1 - minute / 3) * 0.32;
  }

  return Math.min(1.0, base + rush * (1.0 - base));
}

/** True in daytime when weather is clear enough for Quad lawn sitters. */
export function isClearDaylight(ctx, hours) {
  if (hours < 8.0 || hours > 18.5) return false;
  const night = typeof ctx?.nightFactor === 'function' ? ctx.nightFactor() : 0;
  if (night > 0.3) return false;
  const atm = typeof ctx?.getAtmosphere === 'function' ? ctx.getAtmosphere() : null;
  const code = atm?.weather?.code;
  // WMO codes: 0 clear, 1 mainly clear, 2 partly cloudy; >= 3 overcast/fog/rain/snow
  return code == null || code <= 2;
}

/** Smoothly wrap an angle difference into [-PI, PI]. */
export function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function pointInRing(ring, x, z) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1];
    const xj = ring[j][0], zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi) {
      inside = !inside;
    }
  }
  return inside;
}
