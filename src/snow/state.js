// Pure client-side snowball logic: carry count, snow piles & regrowth, season/First-Year rule,
// duels, session tally, ballistics, soft aim-assist, and arc sampling.
// Zero Three.js or DOM dependencies so every formula can be unit-tested directly in Node.
import {
  SNOW_LIMITS,
  SNOW_PILES,
  THROW_ORIGIN_OFFSET,
  evaluateSnowSeason,
  isSnowWeatherCode,
  parseMonthValue,
  getRenoMonth,
} from '../../server/snow/protocol.js';

export {
  SNOW_LIMITS,
  SNOW_PILES,
  evaluateSnowSeason,
  isSnowWeatherCode,
  parseMonthValue,
  getRenoMonth,
};

export const SNOW_CLIENT_CONSTS = Object.freeze({
  gravity: SNOW_LIMITS.gravity,
  minSpeed: 8.5,           // short gentle lob on quick release (~7-8 m)
  quickSpeed: 8.5,         // alias for backwards compatibility
  maxSpeed: 24.5,          // full-power overarm heave (~32-35 m)
  chargeSeconds: 1.15,     // hold F duration from min -> max throw power
  maxRange: SNOW_LIMITS.maxRange,
  cooldownMs: SNOW_LIMITS.cooldownMs,
  shoulderHeight: THROW_ORIGIN_OFFSET.height,
  maxCarry: SNOW_LIMITS.maxCarry,
  gatherDurationS: SNOW_LIMITS.gatherDurationMs / 1000, // ~1.5 s per snowball
  gatherRadius: SNOW_LIMITS.gatherRadius,
  gatherCancelSpeed: 1.5,  // matches PEOPLE-API: moving > 1.5 m/s cancels scoop
  pileMaxStock: SNOW_LIMITS.pileMaxStock,
  pileRegrowS: SNOW_LIMITS.pileRegrowMs / 1000,
  splatDuration: 4.8,
  groundMarkDuration: 5.5,
  flinchDuration: 0.38,
  aimAssistMinDist: 2.2,
  aimAssistMaxDist: 35.0,
  aimAssistConeCos: Math.cos((13 * Math.PI) / 180),
  throwClipDurationS: 0.72,
  throwReleaseAtS: 0.26,
  duelDefaultFirstTo: 3,
  duelDefaultSeconds: SNOW_LIMITS.duelSeconds,
  duelCountdownS: SNOW_LIMITS.duelCountdownMs / 1000,
  duelDefaultSnowballs: SNOW_LIMITS.duelStartSnowballs,
});

// Lighthearted Reno/Sierra winter session titles (purely local, no prizes, no UNR marks).
export const SESSION_TITLES = Object.freeze([
  { minHits: 0, title: 'Warming Up' },
  { minHits: 1, title: 'First Flake' },
  { minHits: 3, title: 'Quad Pelter' },
  { minHits: 6, title: 'Frost Slinger' },
  { minHits: 10, title: 'Sierra Blizzard' },
  { minHits: 15, title: 'Reno Snowstorm' },
  { minHits: 22, title: 'Abominable Thrower' },
]);

export function titleForHits(hits) {
  let out = SESSION_TITLES[0].title;
  for (let i = 0; i < SESSION_TITLES.length; i++) {
    if (hits >= SESSION_TITLES[i].minHits) out = SESSION_TITLES[i].title;
  }
  return out;
}

export function createSessionTally() {
  const s = {
    thrown: 0,
    gathered: 0,
    hits: 0,
    campusHits: 0,   // hits on campus people (players + ambient students)
    targetHits: 0,   // Quad snowman target hits
    streak: 0,
    bestStreak: 0,
    timesHit: 0,
    title: SESSION_TITLES[0].title,
  };

  function recordGather() {
    s.gathered++;
  }

  function recordThrow() {
    s.thrown++;
  }

  function recordHit(kind) {
    const prevTitle = s.title;
    s.hits++;
    if (kind === 'target') s.targetHits++;
    else s.campusHits++;
    s.streak++;
    if (s.streak > s.bestStreak) s.bestStreak = s.streak;
    s.title = titleForHits(s.hits);
    const newTitle = s.title !== prevTitle ? s.title : null;
    const streakMilestone = (s.streak === 3 || s.streak === 5 || s.streak === 8 || s.streak === 12) ? s.streak : null;
    return { newTitle, streakMilestone };
  }

  function recordMiss() {
    s.streak = 0;
  }

  function recordGotHit() {
    s.timesHit++;
  }

  function snapshot() {
    return { ...s };
  }

  return { recordGather, recordThrow, recordHit, recordMiss, recordGotHit, snapshot };
}

// Carried snowballs tracker (0..maxCarry, default starts at 0)
export function createCarryTracker(maxCarry = SNOW_CLIENT_CONSTS.maxCarry) {
  let count = 0;
  const max = Math.max(1, Math.round(maxCarry));

  function clamp(n) {
    const v = Math.round(Number(n) || 0);
    return Math.max(0, Math.min(max, v));
  }

  return {
    get count() { return count; },
    get max() { return max; },
    canGather() { return count < max; },
    canThrow() { return count > 0; },
    add(delta = 1) {
      const prev = count;
      count = clamp(count + delta);
      return { prev, count, changed: count !== prev };
    },
    spend() {
      if (count <= 0) return false;
      count--;
      return true;
    },
    set(next) {
      const prev = count;
      count = clamp(next);
      return { prev, count, changed: count !== prev };
    },
  };
}

// Pure snow pile state store: tracks stock depletion, visual smoothing, and regrowth over time.
export function createPileStore(specs = SNOW_PILES, regrowSeconds = SNOW_CLIENT_CONSTS.pileRegrowS) {
  const list = specs.map((spec) => ({
    id: spec.id,
    label: spec.label,
    x: spec.x,
    z: spec.z,
    radius: spec.radius || 1.45,
    maxStock: spec.maxStock || SNOW_CLIENT_CONSTS.pileMaxStock,
    stock: spec.maxStock || SNOW_CLIENT_CONSTS.pileMaxStock,
    visualFill: 1.0,
    regrowClock: 0,
  }));
  const byId = new Map(list.map((p) => [p.id, p]));

  function get(id) {
    return byId.get(id) || null;
  }

  function deplete(id, amount = 1) {
    const p = byId.get(id);
    if (!p || p.stock < amount) return false;
    p.stock = Math.max(0, p.stock - amount);
    return true;
  }

  function setStock(id, stock) {
    const p = byId.get(id);
    if (!p) return false;
    const clamped = Math.max(0, Math.min(p.maxStock, Math.round(Number(stock) || 0)));
    if (clamped >= p.maxStock) p.regrowClock = 0;
    p.stock = clamped;
    return true;
  }

  function update(dt, { regrowLocally = true } = {}) {
    const safeDt = Math.max(0, Number(dt) || 0);
    const k = 1 - Math.exp(-safeDt * 7.5);
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (regrowLocally && p.stock < p.maxStock) {
        p.regrowClock += safeDt;
        while (p.regrowClock >= regrowSeconds && p.stock < p.maxStock) {
          p.regrowClock -= regrowSeconds;
          p.stock++;
        }
        if (p.stock >= p.maxStock) p.regrowClock = 0;
      }
      const targetFill = p.maxStock > 0 ? p.stock / p.maxStock : 0;
      p.visualFill += (targetFill - p.visualFill) * k;
      if (Math.abs(targetFill - p.visualFill) < 1e-4) p.visualFill = targetFill;
    }
  }

  function nearest(x, z, maxDist = SNOW_CLIENT_CONSTS.gatherRadius) {
    let best = null;
    let bestD = maxDist;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const d = Math.hypot(p.x - x, p.z - z);
      if (d <= bestD) {
        bestD = d;
        best = p;
      }
    }
    return best ? { pile: best, dist: bestD } : null;
  }

  function nearestAvailable(x, z, maxDist = Infinity) {
    let best = null;
    let bestD = maxDist;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (p.stock < 1) continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d <= bestD) {
        bestD = d;
        best = p;
      }
    }
    return best ? { pile: best, dist: bestD } : null;
  }

  return { list, get, deplete, setStock, update, nearest, nearestAvailable };
}

// Which way something lies, in the words a player uses: (dx, dz) from the player to it, (fx, fz) the way the
// camera looks on the ground. -> 'ahead' | 'ahead to the left' | 'to your left' | 'behind you to the left' | ...
export function directionWords(dx, dz, fx, fz) {
  const l = Math.hypot(dx, dz), fl = Math.hypot(fx, fz);
  if (l < 1e-6 || fl < 1e-6) return 'right here';
  const ahead = (dx * fx + dz * fz) / (l * fl);          // cos of the angle to it
  const side = (dx * -fz + dz * fx) / (l * fl);          // > 0: on the right of the view (three.js: -z is forward at +x right)
  const lr = side > 0 ? 'right' : 'left';
  if (ahead > 0.92) return 'ahead';
  if (ahead > 0.38) return `ahead to the ${lr}`;
  if (ahead > -0.38) return `to your ${lr}`;
  if (ahead > -0.92) return `behind you to the ${lr}`;
  return 'behind you';
}

// What to tell a player who wants to throw with nothing carried: where the nearest snow is and what to do there.
// `near`: { pile, dist } of the nearest drift with snow (or null), `inReach`: standing on one already.
export function emptyHandsHint({ near = null, inReach = false, dx = 0, dz = 0, fx = 0, fz = -1, mobile = false } = {}) {
  const how = mobile ? 'hold Scoop' : 'hold Ctrl';
  if (inReach) return `No snowballs yet: ${how} here to pack one`;
  if (!near) return 'No snowballs, and no snow close by';
  const m = Math.max(1, Math.round(near.dist));
  return `No snowballs. Snow is ${m} m ${directionWords(dx, dz, fx, fz)}: walk onto it and ${how}`;
}

// Read active First Year chapter & month from api/DOM without modifying src/year/**.
export function readFirstYearState(api = null, doc = typeof document !== 'undefined' ? document : null) {
  const fromApi = typeof api?.deferYearBanner === 'function' ? !!api.deferYearBanner() : false;
  let monthText = null;
  let hudVisible = false;

  if (typeof api?.getYearMonth === 'function') {
    monthText = api.getYearMonth();
  }
  if (!monthText && doc && typeof doc.querySelector === 'function') {
    const hud = doc.querySelector('.yr-hud');
    if (hud && !hud.hidden) {
      hudVisible = true;
      const mEl = hud.querySelector('.yr-month');
      if (mEl && typeof mEl.textContent === 'string' && mEl.textContent.trim()) {
        monthText = mEl.textContent.trim();
      }
    }
  }

  const active = fromApi || hudVisible;
  if (!active) return { active: false, month: null, monthName: null };
  const month = parseMonthValue(monthText) ?? 8; // Chapter 1 (August) fallback when active
  return { active: true, month, monthName: monthText || 'August' };
}

// Normalize an opponent id to an MMO-API person key ('player:<id>', 'npc:<id>', 'snowbot:<id>', etc.)
export function normalizeOpponentKey(opponentId) {
  if (Number.isInteger(opponentId) && opponentId > 0) return `player:${opponentId}`;
  if (typeof opponentId === 'string') {
    const trimmed = opponentId.trim();
    if (!trimmed) return null;
    if (/^\d+$/.test(trimmed)) return `player:${trimmed}`;
    return trimmed;
  }
  return null;
}

export function parsePlayerNetId(personKey) {
  if (typeof personKey !== 'string') return null;
  const m = personKey.match(/^player:(\d+)$/);
  return m ? Number(m[1]) : null;
}

// Pure snowball duel state machine implementing SNOW-API.md (first to N hits, timer, start snowballs).
// Two kinds. A local duel (against a campus character, or with no server) counts its own hits and runs its own
// clock. A server duel (`external: true`: against a presence player, real or simulated) is run by the server: the
// score comes from its frames (`setScore`), its clock is only shown here, and only the server ends it (`end`).
// Both begin with a start count (`countdownSeconds`): nothing scores and the clock does not run until it is over.
// `update(dt)` takes seconds of real time (not the engine's clamped step), so the clock is the same on a slow device.
let duelCounter = 0;
export function createDuelSession({
  opponentId,
  opponentName = null,
  firstTo = SNOW_CLIENT_CONSTS.duelDefaultFirstTo,
  seconds = SNOW_CLIENT_CONSTS.duelDefaultSeconds,
  startSnowballs = SNOW_CLIENT_CONSTS.duelDefaultSnowballs,
  countdownSeconds = 0,
  external = false,
  onEnd = null,
  opponentSnowballs = null, // () -> how many snowballs the opponent holds now, or null when that is not known
} = {}) {
  const key = normalizeOpponentKey(opponentId);
  if (!key) return null;
  const goal = Math.max(1, Math.min(10, Math.round(Number(firstTo) || SNOW_CLIENT_CONSTS.duelDefaultFirstTo)));
  const duration = Math.max(external ? 5 : 15, Math.min(300, Number(seconds) || SNOW_CLIENT_CONSTS.duelDefaultSeconds));
  const initialBalls = Math.max(0, Math.min(SNOW_CLIENT_CONSTS.maxCarry, Math.round(Number(startSnowballs ?? SNOW_CLIENT_CONSTS.duelDefaultSnowballs))));
  const id = `duel-${++duelCounter}`;

  let active = true;
  let count = Math.max(0, Math.min(10, Number(countdownSeconds) || 0));
  let elapsed = 0;
  let selfHits = 0;
  let oppHits = 0;
  let result = null;
  const listeners = { go: new Set(), hit: new Set(), win: new Set(), lose: new Set(), abort: new Set() };

  function emit(ev, detail) {
    const set = listeners[ev];
    if (!set) return;
    for (const cb of [...set]) {
      try { cb(detail); } catch (e) { console.error('[snow:duel]', ev, e); }
    }
  }

  function finish(ev, reason) {
    if (!active) return false;
    active = false;
    const payload = {
      reason,
      score: { self: selfHits, opponent: oppHits },
      elapsedSeconds: Math.round(elapsed * 10) / 10,
    };
    result = { event: ev, ...payload };
    onEnd?.(ev, payload);
    emit(ev, payload);
    return true;
  }

  function emitHit(by, targetId) {
    const rem = Math.max(0, Math.round((duration - elapsed) * 10) / 10);
    emit('hit', {
      by,
      score: { self: selfHits, opponent: oppHits },
      remainingSeconds: rem,
      targetId: targetId || (by === 'self' ? key : 'self'),
    });
  }

  // a hit seen by this client: counts only in a local duel, after the start count
  function recordHit(by, targetId = null) {
    if (!active || external || count > 0) return false;
    if (by === 'self') selfHits++;
    else if (by === 'opponent') oppHits++;
    else return false;
    emitHit(by, targetId);
    if (selfHits >= goal) finish('win', 'score');
    else if (oppHits >= goal) finish('lose', 'score');
    return true;
  }

  // the server's score (and what is left on its clock, in seconds)
  function setScore(self, opponent, remainingSeconds = null) {
    if (!active) return false;
    const s = Math.max(0, Math.round(Number(self) || 0)), o = Math.max(0, Math.round(Number(opponent) || 0));
    const by = s > selfHits ? 'self' : o > oppHits ? 'opponent' : null;
    selfHits = s; oppHits = o;
    if (Number.isFinite(remainingSeconds)) { elapsed = Math.max(0, Math.min(duration, duration - remainingSeconds)); count = 0; }
    if (by) emitHit(by, null);
    return true;
  }

  // the server's end: result 'win' | 'lose' | 'tie' | 'left' | 'quit' | 'ended', reason 'score' | 'time' | ...
  function end(res, reason, self = null, opponent = null) {
    if (!active) return false;
    if (self !== null) selfHits = Math.max(0, Math.round(Number(self) || 0));
    if (opponent !== null) oppHits = Math.max(0, Math.round(Number(opponent) || 0));
    if (res === 'win') return finish('win', reason === 'time' ? 'time' : 'score');
    if (res === 'lose') return finish('lose', reason === 'time' ? 'time' : 'score');
    return finish('abort', res === 'tie' ? 'tie' : res === 'left' ? 'left' : res === 'quit' ? 'aborted' : 'ended');
  }

  function update(dt) {
    if (!active) return;
    let d = Math.max(0, Number(dt) || 0);
    if (count > 0) {
      const used = Math.min(count, d);
      count -= used; d -= used;
      if (count <= 0) { count = 0; emit('go', { firstTo: goal, seconds: duration }); }
      if (d <= 0) return;
    }
    elapsed = Math.min(duration, elapsed + d);
    if (external) return; // the server calls time
    if (elapsed >= duration) {
      if (selfHits > oppHits) finish('win', 'time');
      else if (oppHits > selfHits) finish('lose', 'time');
      else finish('abort', 'tie');
    }
  }

  const handle = {
    id,
    opponentId: key,
    opponentName: opponentName || key,
    firstTo: goal,
    seconds: duration,
    startSnowballs: initialBalls,
    maxSnowballs: SNOW_CLIENT_CONSTS.maxCarry,
    external,
    get active() { return active; },
    // how many snowballs the opponent holds now (0..maxSnowballs); null when it is not known or the duel is over
    get opponentSnowballs() {
      if (!active || typeof opponentSnowballs !== 'function') return null;
      let n = null;
      try { n = opponentSnowballs(); } catch { n = null; }
      return Number.isFinite(n) ? Math.max(0, Math.min(SNOW_CLIENT_CONSTS.maxCarry, Math.round(n))) : null;
    },
    get score() { return { self: selfHits, opponent: oppHits }; },
    get remainingSeconds() { return Math.max(0, duration - elapsed); },
    // seconds left of the start count (0 once the fight is on)
    get countdown() { return count; },
    // null while the duel runs; afterwards { event: 'win' | 'lose' | 'abort', reason, score, elapsedSeconds }
    get result() { return result; },
    on(event, cb) {
      if (!listeners[event] || typeof cb !== 'function') return () => {};
      listeners[event].add(cb);
      return () => listeners[event].delete(cb);
    },
    abort(reason = 'aborted') {
      finish('abort', reason);
    },
  };

  return { handle, recordHit, setScore, end, update };
}

// Charge [0..1] -> launch speed [minSpeed..maxSpeed] (longer hold = clearly farther throw)
export function chargeToSpeed(charge) {
  const c = Math.max(0, Math.min(1, Number(charge) || 0));
  return SNOW_CLIENT_CONSTS.minSpeed + (SNOW_CLIENT_CONSTS.maxSpeed - SNOW_CLIENT_CONSTS.minSpeed) * c;
}

// Compute natural forward throw velocity given camera forward unit vector and charge [0..1]
export function computeFreeThrowVelocity(dirX, dirY, dirZ, charge) {
  const c = Math.max(0, Math.min(1, Number(charge) || 0));
  const spd = chargeToSpeed(c);
  // Upward lob grows smoothly with charge so holding F extends the arc clearly across the lawn
  const lift = 0.22 + c * 0.16;
  let vx = dirX;
  let vy = Math.max(-0.14, Math.min(0.68, dirY + lift));
  let vz = dirZ;
  const len = Math.hypot(vx, vy, vz) || 1;
  vx = (vx / len) * spd;
  vy = (vy / len) * spd;
  vz = (vz / len) * spd;
  vy = Math.max(-7.5, Math.min(17.5, vy));
  return [vx, vy, vz];
}

// Ballistic velocity from origin to target point at desired launch speed
export function solveThrowToPoint(origin, target, speed, gravity = SNOW_CLIENT_CONSTS.gravity) {
  const dx = target[0] - origin[0];
  const dy = target[1] - origin[1];
  const dz = target[2] - origin[2];
  const horiz = Math.hypot(dx, dz);
  const clamped = Math.max(SNOW_CLIENT_CONSTS.minSpeed, Math.min(SNOW_CLIENT_CONSTS.maxSpeed, speed));
  if (horiz < 0.05) return [0, clamped * 0.45, -clamped * 0.88];
  const t = Math.max(0.16, Math.min(2.3, horiz / (clamped * 0.88)));
  let vx = dx / t;
  let vz = dz / t;
  let vy = (dy + 0.5 * gravity * t * t) / t;
  vy = Math.max(-7.5, Math.min(17.5, vy));
  const mag = Math.hypot(vx, vy, vz);
  if (mag > SNOW_CLIENT_CONSTS.maxSpeed) {
    const k = SNOW_CLIENT_CONSTS.maxSpeed / mag;
    vx *= k; vy *= k; vz *= k;
  } else if (mag < SNOW_CLIENT_CONSTS.minSpeed && mag > 1e-4) {
    const k = SNOW_CLIENT_CONSTS.minSpeed / mag;
    vx *= k; vy *= k; vz *= k;
  }
  return [vx, vy, vz];
}

// Gentle one-thumb aim assist: pick best candidate inside the forward aim cone within the current throw reach.
export function findSoftAimTarget(
  origin,
  aimDir,
  candidates,
  maxDist = SNOW_CLIENT_CONSTS.aimAssistMaxDist,
  minDist = SNOW_CLIENT_CONSTS.aimAssistMinDist,
) {
  if (!candidates || !candidates.length) return null;
  const alen = Math.hypot(aimDir[0], aimDir[1], aimDir[2]) || 1;
  const ax = aimDir[0] / alen, ay = aimDir[1] / alen, az = aimDir[2] / alen;
  const minD = Math.max(SNOW_CLIENT_CONSTS.aimAssistMinDist, minDist);
  const cosCut = SNOW_CLIENT_CONSTS.aimAssistConeCos;

  let best = null;
  let bestScore = Infinity;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const dx = c.x - origin[0];
    const dy = c.y - origin[1];
    const dz = c.z - origin[2];
    const dist = Math.hypot(dx, dy, dz);
    if (dist < minD || dist > maxDist) continue;
    const dot = (dx * ax + dy * ay + dz * az) / dist;
    if (dot < cosCut) continue;
    const anglePenalty = (1 - dot) * 40;
    const distPenalty = dist * 0.04;
    const kindBonus = c.kind === 'player' ? -0.15 : 0;
    const score = anglePenalty + distPenalty + kindBonus;
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

// Sample N points along a ballistic arc until it reaches groundY(x, z) or maxT.
export function sampleArcPoints(origin, velocity, heightAt, count = 16, maxT = 2.4, gravity = SNOW_CLIENT_CONSTS.gravity) {
  const pts = [];
  let hitT = maxT;
  const probeSteps = 40;
  for (let i = 1; i <= probeSteps; i++) {
    const t = (i / probeSteps) * maxT;
    const x = origin[0] + velocity[0] * t;
    const y = origin[1] + velocity[1] * t - 0.5 * gravity * t * t;
    const z = origin[2] + velocity[2] * t;
    const gy = heightAt ? heightAt(x, z) : 0;
    if (y <= gy + 0.04) {
      // Binary refine impact time for a rock-steady landing mark on slopes
      let lo = ((i - 1) / probeSteps) * maxT;
      let hi = t;
      for (let r = 0; r < 6; r++) {
        const mid = (lo + hi) * 0.5;
        const mx = origin[0] + velocity[0] * mid;
        const my = origin[1] + velocity[1] * mid - 0.5 * gravity * mid * mid;
        const mz = origin[2] + velocity[2] * mid;
        const mgy = heightAt ? heightAt(mx, mz) : 0;
        if (my <= mgy + 0.04) hi = mid;
        else lo = mid;
      }
      hitT = hi;
      break;
    }
  }
  for (let i = 0; i < count; i++) {
    const t = ((i + 0.35) / (count + 0.35)) * hitT;
    const x = origin[0] + velocity[0] * t;
    const y = origin[1] + velocity[1] * t - 0.5 * gravity * t * t;
    const z = origin[2] + velocity[2] * t;
    const gy = heightAt ? heightAt(x, z) : 0;
    pts.push([x, Math.max(gy + 0.05, y), z]);
  }
  const lx = origin[0] + velocity[0] * hitT;
  const lz = origin[2] + velocity[2] * hitT;
  const lgy = heightAt ? heightAt(lx, lz) : 0;
  const land = [lx, lgy + 0.04, lz];
  return { points: pts, landing: land, flightT: hitT };
}
