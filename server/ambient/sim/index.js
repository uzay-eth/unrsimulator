// Ambient players: server-simulated people on the shared campus (docs/LAUNCH.md "Ambient players").
// They are hub entries like players (server/core/hub.js addAmbient): same id space and name pool, in snapshots,
// join/leave, count and em/ph exactly as a player's. This module decides who is online (the Reno campus day) and
// what each one does: walks on the real footpath graph between named places, runs,
// stands in twos and threes, sits on lawns, emotes, idles, levels up now and then, and leaves.
//
// export function createAmbientSim(hub, env[, opts]) -> sim   (interface: docs/LAUNCH.md, used by server/ambient/talk)
import { randomBytes } from 'node:crypto';
import { MODE, FLAG_GROUNDED, FLAG_EMOTING, EMOTES, PHRASES, MAX_LEVEL } from '../../../shared/protocol.js';
import { loadCampus, QUAD_SPAWN, SIM_BOUNDS } from './world.js';
import { renoClock, dayTarget, moodOf } from './day.js';
import { makeLook, makeLevel } from './looks.js';

// controller speeds (src/player/controller.js): walk 3.6, run 7.2. Ground bots are on foot (no bike, no horse);
// when server/fly is active (BROOM_ENABLED=1 and AMBIENT_BROOM=1), bots also fly brooms using src/fly/physics.js limits.
export const SPEEDS = { walk: 3.6, run: 7.2 };
export const FLY_LIMITS = Object.freeze({
  cruiseSpeed: 11.2,      // matches src/fly/physics.js FLY.CRUISE_SPEED
  dashSpeed: 16.0,        // strictly < FLY.DASH_SPEED (16.5) < MAX_SPEED (18)
  climbSpeed: 8.5,        // strictly <= FLY.CLIMB_SPEED (9.5) < MAX_VSPEED (30)
  diveSpeed: 11.5,        // strictly <= FLY.DIVE_SPEED (13.5) < MAX_VSPEED (30)
  ceilingAgl: 150,        // matches FLY.CEILING_AGL
  ceilingAbs: 298,        // matches FLY.CEILING_ABS (WORLD.maxY - 2)
  takeoffLift: 2.0,       // buoyant takeoff lift height (matches FLY.TAKEOFF_LIFT 1.75)
  buildingClear: 3.5,     // vertical clearance margin above building roofs & landmark solids (m)
  minTripDist: 55,        // short hops stay on foot
  maxAirShare: 0.28,      // hard ceiling on fraction of simulated students airborne simultaneously
});
const FX0 = SIM_BOUNDS.minX + 10, FX1 = SIM_BOUNDS.maxX - 10;
const FZ0 = SIM_BOUNDS.minZ + 10, FZ1 = SIM_BOUNDS.maxZ - 10;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const damp = (cur, target, rate, dt) => target + (cur - target) * Math.exp(-rate * dt);
export const NEAR_REACT_RADIUS = 12;      // metres: a real player's em/ph this close to a bot raises nearEmote/nearPhrase
// turning toward a real player who emotes nearby (launch review, Neon L1): only sometimes, after a short pause, over
// 0.3-0.8 s, not exactly at them, and not again for a while
export const FACE_P = 0.45, FACE_DELAY_MS = [200, 1200], FACE_TURN_MS = [300, 800], FACE_JITTER = 0.15, FACE_COOLDOWN_MS = [10_000, 20_000];
const ACCEL = { walk: 9, run: 9 };
const DECEL = 12;
const G = 24;                              // controller gravity (m/s^2)
const HERE_RADIUS = 28;                    // metres from a place's point (or its stand node) that count as "at" it
const BYE_PHRASE = PHRASES.indexOf('Bye!');
const HI_PHRASE = PHRASES.indexOf('Hi!');

let campusCache = null;
export function campus() { return campusCache || (campusCache = loadCampus()); }

function int(v, dflt, min, max) {
  const n = Number(v);
  if (v === undefined || v === null || v === '' || !Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, Math.round(n)));
}
function on(v, dflt) {
  if (v === undefined || v === null || v === '') return dflt;
  return ['1', 'true', 'yes', 'on'].includes(String(v).trim().toLowerCase());
}
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const TAU = Math.PI * 2;
const wrapPi = (a) => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };
// heading convention (docs/WORLD-FORMAT.md): 0 = east (+x), PI/2 = north (-z)
const headingTo = (dx, dz) => Math.atan2(-dz, dx);

// env: AMBIENT (default 1), AMBIENT_SEED, AMBIENT_MIN (12), AMBIENT_MAX (70), AMBIENT_WARM (default 1: at start-up,
// before the server listens, the campus is filled to 80-95 % of the hour's number with players already mid-session,
// as after a restart when everybody reconnects; nobody is connected yet to see them arrive together).
// opts (tests): { now, campus, prefill: n bots at once, rand, warm: false }
export function createAmbientSim(hub, env = {}, opts = {}) {
  if (hub.sim && !hub.sim.closed) return hub.sim;
  const enabled = on(env.AMBIENT, true);
  const broomAllowed = on(env.AMBIENT_BROOM, true) && on(env.BROOM_ENABLED, true);
  const MIN = int(env.AMBIENT_MIN, 12, 0, 500);
  const MAX = Math.max(MIN, int(env.AMBIENT_MAX, 70, 0, 500));
  const seed = env.AMBIENT_SEED !== undefined && env.AMBIENT_SEED !== '' ? int(env.AMBIENT_SEED, 1, 0, 2 ** 31) : randomBytes(4).readUInt32LE(0);
  const rand = opts.rand || mulberry32(seed);
  const now = opts.now || Date.now;
  const C = opts.campus || campus();
  const R = (a, b) => a + (b - a) * rand();
  const chance = (p) => rand() < p;
  const pick = (a) => a[Math.floor(rand() * a.length)];

  const listeners = new Map();
  const byPid = new Map();
  const groups = new Map(); // id -> {id, place, cx, cz, members: Set(bot)}
  let groupSeq = 0;
  let flyingCount = 0;
  let lastT = now();
  let lastSlowAt = 0;
  let clock = renoClock(now()), clockAt = 0; // the injected clock (tests); Date.now in production (HF7: the real hour made a test fail every Reno evening)
  let closed = false;
  const unhook = [];
  const phase0 = rand() * 1000;
  const canFlyNow = () => broomAllowed && !!hub.fly;
  const flyCeilingAt = (x, z) => Math.min(C.heightAt(x, z) + FLY_LIMITS.ceilingAgl, FLY_LIMITS.ceilingAbs);

  function emit(ev, data) {
    const a = listeners.get(ev);
    if (!a) return;
    for (const cb of [...a]) {
      try { cb(data); } catch (e) { hub.log('ambient_error', { where: `listener_${ev}`, err: e.stack }); }
    }
  }

  // ---------- population over the day ----------
  function renoNow(t) {
    if (t - clockAt >= 1000 || t < clockAt) { clock = renoClock(now()); clockAt = t; }
    return clock;
  }
  function target(t) {
    const base = dayTarget(renoNow(t), MIN, MAX);
    // slow drift so the count is never a flat line (±~12 %)
    const m = t / 60000 + phase0;
    const wob = 1 + 0.08 * Math.sin(m / 7.3) + 0.05 * Math.sin(m / 23.1 + 1.7);
    return Math.max(MIN, base * wob);
  }
  function sessionMs() {
    // lognormal minutes, median ~14, clipped to 2..65
    const u = Math.max(1e-9, rand()), v = rand();
    const n = Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v);
    return Math.max(2, Math.min(65, Math.exp(Math.log(14) + 0.75 * n))) * 60000;
  }

  // ---------- bots ----------
  function arrive(t, where = null) {
    let x, z, heading, spawnKind;
    const r = rand();
    if (where) { x = where.x; z = where.z; heading = R(-Math.PI, Math.PI); spawnKind = 'placed'; }
    else if (r < 0.72) { x = QUAD_SPAWN.x; z = QUAD_SPAWN.z; heading = QUAD_SPAWN.heading; spawnKind = 'spawn'; }
    else {
      // a reconnect (the client keeps its position): somewhere on the paths
      const p = pick(C.places);
      const n = C.nodes[p.node];
      x = n.x; z = n.z; heading = R(-Math.PI, Math.PI); spawnKind = 'reconnect';
    }
    const y0 = C.heightAt(x, z);
    const bot = hub.addAmbient({ look: makeLook(rand), level: makeLevel(rand), x, y: y0, z, heading, state: MODE.walk | FLAG_GROUNDED });
    if (!bot) return null;
    let pid;
    do pid = randomBytes(9).toString('base64url'); while (byPid.has(pid));
    Object.assign(bot, {
      pid, mode: 'walk', activity: 'idle', here: null, dest: null, group: null, onlineSince: t, lastDiscovery: null,
    });
    bot._s = {
      x, y: y0, z, heading, wantHeading: heading, speed: 0, vy: 0, hy: 0, task: null, endAt: t + sessionMs(),
      analog: chance(0.22) ? R(0.55, 0.95) : 1, emote: null, emoteUntil: 0, visited: new Set(), lastHereAt: 0,
      lookChangeAt: chance(0.04) ? t + R(15000, 90000) : Infinity, spawnKind, leaving: false, sitSpot: null,
      leaveLead: R(5000, 60000), // 'leaving' is announced this long before the session ends
      lastEmoteAt: 0, tpCount: 0,
    };
    bot.onRemoved = () => cleanup(bot);
    byPid.set(pid, bot);
    // the first seconds after spawning: looking around, maybe customising, maybe searching for a place
    setTask(bot, { type: 'idle', until: t + R(2500, 25000) });
    bot.activity = 'idle';
    updateHere(bot);
    emit('arrive', { bot });
    return bot;
  }

  function cleanup(bot) {
    if (!bot._s || bot._s.gone) return;
    dismountBroom(bot, 'walk', { removing: true });
    bot._s.gone = true;
    leaveGroup(bot);
    byPid.delete(bot.pid);
    emit('leave', { bot });
  }

  function depart(bot, reason = 'session') {
    hub.removeAmbient(bot, reason); // calls cleanup through onRemoved
  }

  function setTask(bot, task) { bot._s.task = task; }

  function nearestRealPlayer(bot, r) {
    let best = null, bd = r * r;
    for (const c of hub.conns.values()) {
      if (!c.ready) continue;
      const dx = c.pos.x - bot.pos.x, dz = c.pos.z - bot.pos.z, d2 = dx * dx + dz * dz;
      if (d2 <= bd) { bd = d2; best = c; }
    }
    return best;
  }

  // ---------- expressions ----------
  function doEmote(bot, e, t) {
    if (bot.mode === 'broom' || bot.meta?.broom) return false;
    if (!hub.ambientEmote(bot, e)) return false;
    const s = bot._s;
    s.emote = e; s.lastEmoteAt = t;
    // the client holds sit and dance until the player moves, other poses for 3 s (src/engine/engine.js)
    s.emoteUntil = e === 'sit' || e === 'dance' ? Infinity : t + 3000;
    return true;
  }
  function doPhrase(bot, i) { return hub.ambientPhrase(bot, i); }

  // ---------- groups ----------
  function leaveGroup(bot) {
    const g = bot.group && groups.get(bot.group);
    bot.group = null;
    if (!g) return;
    g.members.delete(bot);
    if (g.members.size < 2) {
      for (const m of g.members) m.group = null;
      groups.delete(g.id);
    }
  }
  function groupView(g) { return { id: g.id, place: g.place, bots: [...g.members] }; }

  // ---------- planning ----------
  function placeWeight(p, bot, mood) {
    const n = C.nodes[p.node];
    const d = Math.hypot(n.x - bot._s.x, n.z - bot._s.z);
    let w = p.landmark ? 3 : 1;
    if (p.kind === 'lawn' || p.kind === 'garden') w *= { lunch: 3, afternoon: 2, morning: 1.2, evening: 1.2, classchange: 0.6, late: 0.4 }[mood] || 1;
    if (p.kind === 'water') w *= mood === 'evening' || mood === 'late' ? 4 : 2;
    if (p.kind === 'building' && mood === 'classchange') w *= 1.8;
    if (p.name === 'The Quad') w *= 3;
    if (p.name === 'Joe Crowley Student Union') w *= mood === 'lunch' ? 4 : 2;
    if (p.name === 'Mathewson-IGT Knowledge Center') w *= mood === 'late' || mood === 'evening' ? 3 : 2;
    if (p.name === 'Fleischmann Planetarium') w *= mood === 'evening' || mood === 'late' ? 3 : 1;
    if (d < 25) w *= 0.05; // somewhere else
    return w * Math.exp(-d / 500);
  }
  function choosePlace(bot, mood) {
    // social pull: where others stand, sit or talk
    if (chance(0.3)) {
      const spots = [];
      for (const o of hub.bots.values()) {
        if (o === bot || !o.here || !o._s || (o.activity !== 'stand' && o.activity !== 'sit' && o.activity !== 'idle')) continue;
        if (Math.hypot(o.pos.x - bot.pos.x, o.pos.z - bot.pos.z) < 30) continue;
        spots.push(o.here);
      }
      if (spots.length) { const p = C.placeByName.get(pick(spots)); if (p) return p; }
    }
    let sum = 0;
    const ws = C.places.map((p) => { const w = placeWeight(p, bot, mood); sum += w; return w; });
    let r = rand() * sum;
    for (let i = 0; i < ws.length; i++) { r -= ws[i]; if (r <= 0) return C.places[i]; }
    return C.places[C.places.length - 1];
  }

  // polyline from the bot's position through the graph to (x, z) via node goal; null when unreachable
  function buildPath(bot, goalNode, endX, endZ) {
    const s = bot._s;
    const start = C.nearestNode(s.x, s.z, 60);
    if (start < 0) return null;
    const ids = C.route(start, goalNode);
    if (!ids) return null;
    const pts = [];
    const n0 = C.nodes[start];
    if (Math.hypot(n0.x - s.x, n0.z - s.z) > 0.3) {
      if (!C.segmentClear(s.x, s.z, n0.x, n0.z, 0.4)) return null;
      pts.push({ x: n0.x, z: n0.z });
    }
    // keep to one side of the path a little, as people do (never more than 0.45 m; nodes keep 0.8 m from walls)
    const side = R(-0.45, 0.45);
    for (let k = 1; k < ids.length; k++) {
      const a = C.nodes[ids[k - 1]], b = C.nodes[ids[k]];
      const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const ox = (-(b.z - a.z) / len) * side, oz = ((b.x - a.x) / len) * side;
      const px = b.x + (k < ids.length - 1 ? ox : 0), pz = b.z + (k < ids.length - 1 ? oz : 0);
      const prev = pts.length ? pts[pts.length - 1] : { x: s.x, z: s.z };
      // the offset point only when the straight piece to it is clear; else the path's centre line (checked at build)
      if ((px !== b.x || pz !== b.z) && C.segmentClear(prev.x, prev.z, px, pz, 0.4)) pts.push({ x: px, z: pz });
      else if (prev.x !== a.x || prev.z !== a.z) { pts.push({ x: a.x, z: a.z }, { x: b.x, z: b.z }); }
      else pts.push({ x: b.x, z: b.z });
    }
    if (endX !== undefined) {
      const g = C.nodes[goalNode];
      if (Math.hypot(endX - g.x, endZ - g.z) > 0.2 && C.segmentClear(g.x, g.z, endX, endZ, 0.4)) pts.push({ x: endX, z: endZ });
    }
    return pts;
  }

  // ---------- broom flight (matches src/fly/physics.js + server/fly/index.js) ----------
  function mountBroom(bot) {
    const s = bot._s;
    if (!canFlyNow() || !s || s.gone) return false;
    if (bot.mode === 'broom') return true;
    const flyRef = hub.fly;
    if (!flyRef?.setAmbient?.(bot, true)) return false;
    flyingCount++;
    bot.mode = 'broom';
    bot.activity = 'fly';
    s.flyRef = flyRef;
    s.emote = null;
    s.faceTurn = null;
    s.hy = 0;
    s.vy = 0;
    s.y = C.heightAt(s.x, s.z);
    s.forceNext = true;
    emit('mount', { bot, mode: 'broom' });
    return true;
  }

  function dismountBroom(bot, nextMode = 'walk', { removing = false } = {}) {
    if (!bot) return;
    const flyRef = bot._s?.flyRef || hub.fly;
    const wasBroom = bot.mode === 'broom' || Boolean(bot.meta?.broom) || Boolean(bot._s?.flyRef);
    if (!wasBroom) return;
    if (bot.mode === 'broom') flyingCount = Math.max(0, flyingCount - 1);
    if (removing) {
      flyRef?.onLeave?.(bot);
      if (hub.fly && hub.fly !== flyRef) hub.fly.onLeave?.(bot);
    } else {
      flyRef?.setAmbient?.(bot, false);
      if (hub.fly && hub.fly !== flyRef) hub.fly.setAmbient?.(bot, false);
    }
    if (bot.meta) bot.meta.broom = false;
    bot.mode = nextMode;
    if (bot._s) {
      bot._s.flyRef = null;
      bot._s.hy = 0;
      bot._s.vy = 0;
      bot._s.speed = 0;
      bot._s.y = C.heightAt(bot._s.x, bot._s.z);
      bot._s.forceNext = true;
    }
    if (!removing) emit('mount', { bot, mode: nextMode });
  }

  function startFlight(bot, t, place, opts = {}) {
    const s = bot?._s;
    if (!canFlyNow() || !s || s.gone || s.leaving || bot.group || s.sitSpot) return false;
    if (!C.canTakeoffAt?.(s.x, s.z)) return false;
    let landNode = place?.flyNode >= 0 ? place.flyNode : -1;
    if (landNode < 0 && place?.node >= 0) {
      const pn = C.nodes[place.node];
      if (pn && C.canTakeoffAt(pn.x, pn.z)) landNode = place.node;
    }
    if (landNode < 0) return false;
    const ln = C.nodes[landNode];
    if (!ln || !C.canTakeoffAt(ln.x, ln.z)) return false;
    const dist = Math.hypot(ln.x - s.x, ln.z - s.z);
    if (!opts.force && dist < FLY_LIMITS.minTripDist) return false;
    if (dist < 10) return false;

    const mx0 = (s.x + ln.x) * 0.5, mz0 = (s.z + ln.z) * 0.5;
    const px = -(ln.z - s.z) / dist, pz = (ln.x - s.x) / dist;
    const bow = clamp(R(-0.15, 0.15) * dist, -26, 26);
    const mx = clamp(mx0 + px * bow, FX0, FX1);
    const mz = clamp(mz0 + pz * bow, FZ0, FZ1);
    const waypoints = dist > 95 ? [{ x: mx, z: mz }, { x: ln.x, z: ln.z }] : [{ x: ln.x, z: ln.z }];

    const cruiseSpeed = clamp(Number.isFinite(opts.cruiseSpeed) ? opts.cruiseSpeed : R(9.8, 12.2), 6.5, FLY_LIMITS.cruiseSpeed + 1.4);
    const dashSpeed = opts.dashSpeed !== undefined
      ? clamp(Number(opts.dashSpeed) || 0, 0, FLY_LIMITS.dashSpeed)
      : (chance(0.28) && dist > 135 ? R(13.8, 15.6) : 0);
    const cruiseAgl = clamp(Number.isFinite(opts.cruiseAgl) ? opts.cruiseAgl : R(7.5, 19.5), 4.5, 32);

    if (!mountBroom(bot)) return false;
    bot.dest = place?.name || null;
    bot.here = null;
    setTask(bot, {
      type: 'fly',
      phase: 'takeoff',
      phaseT: 0,
      waypoints,
      wi: 0,
      landX: ln.x,
      landZ: ln.z,
      landY: C.heightAt(ln.x, ln.z),
      place,
      then: opts.then || 'arrive',
      cruiseSpeed,
      dashSpeed,
      cruiseAgl,
      tripDist: dist,
      airTime: 0,
      approachT: 0,
      maxAirTime: Math.max(45, dist / 4.5 + 35),
      relocated: false,
      relocCount: 0,
      abortLanding: false,
    });
    return true;
  }

  function redirectEarlyLanding(bot, { forceAlt = false } = {}) {
    const s = bot._s;
    const task = s?.task;
    if (!task || task.type !== 'fly' || task.phase === 'landed') return false;
    const curDist = Math.hypot(task.landX - s.x, task.landZ - s.z);
    if (!forceAlt && curDist <= 35) return false;
    const accept = forceAlt
      ? (_, n) => Math.hypot(n.x - task.landX, n.z - task.landZ) > 4
      : null;
    const node = C.nearestFlyNode?.(s.x, s.z, forceAlt ? 160 : 90, accept);
    if (node === undefined || node < 0) return false;
    const ln = C.nodes[node];
    if (!forceAlt && Math.hypot(ln.x - s.x, ln.z - s.z) >= curDist - 12) return false;
    task.waypoints = [{ x: ln.x, z: ln.z }];
    task.wi = 0;
    task.landX = ln.x;
    task.landZ = ln.z;
    task.landY = C.heightAt(ln.x, ln.z);
    task.place = null;
    task.then = 'wander';
    task.phase = 'approach';
    task.approachT = 0;
    task.relocated = true;
    task.relocCount = (task.relocCount || 0) + 1;
    return true;
  }

  function applyFlyStep(bot, dt, task, isLanding) {
    const s = bot._s;
    const prevX = s.x, prevY = s.y, prevZ = s.z;
    const maxStepH = Math.min(s.speed, FLY_LIMITS.dashSpeed) * dt;
    let stepH = maxStepH;
    if (isLanding) {
      const rem = Math.hypot(task.landX - prevX, task.landZ - prevZ);
      if (rem < stepH) stepH = rem;
    }
    let nx = clamp(prevX + Math.cos(s.heading) * stepH, FX0, FX1);
    let nz = clamp(prevZ - Math.sin(s.heading) * stepH, FZ0, FZ1);

    const maxUp = FLY_LIMITS.climbSpeed * dt;
    const maxDown = FLY_LIMITS.diveSpeed * dt;
    let ny = prevY + clamp(s.vy * dt, -maxDown, maxUp);

    const mx = (prevX + nx) * 0.5, mz = (prevZ + nz) * 0.5;
    const distLandAfter = Math.hypot(task.landX - nx, task.landZ - nz);
    const nearOpenPad = isLanding && distLandAfter < 2.2 && !C.blocked(nx, nz) && C.obstacleTopAt(nx, nz, 1.8) === -Infinity;
    // 2.8 m hard roof clearance clears generated 2.6 m rooftop penthouses even when cruise climb lags
    const endFloor = nearOpenPad ? C.heightAt(nx, nz) : C.flightFloorAt(nx, nz, 2.8);
    const midFloor = nearOpenPad && !C.blocked(mx, mz) && C.obstacleTopAt(mx, mz, 1.8) === -Infinity ? C.heightAt(mx, mz) : C.flightFloorAt(mx, mz, 2.8);
    const reqFloor = Math.max(endFloor, midFloor);

    if (ny < reqFloor) {
      if (reqFloor <= prevY + maxUp) {
        ny = reqFloor;
      } else {
        // Obstacle directly ahead is taller than one tick's climb: pause horizontal advance & climb smoothly in place
        nx = prevX;
        nz = prevZ;
        s.speed = Math.min(s.speed, 2.0);
        ny = prevY + maxUp;
        s.vy = Math.max(s.vy, FLY_LIMITS.climbSpeed * 0.85);
      }
    }

    const gFinal = C.heightAt(nx, nz);
    const ceilFinal = Math.max(gFinal, flyCeilingAt(nx, nz));
    ny = clamp(ny, gFinal, ceilFinal);
    // Strict vertical-rate safety clamp (never exceed climb/dive speed in any single tick)
    ny = clamp(ny, Math.max(gFinal, prevY - maxDown), Math.min(ceilFinal, prevY + maxUp));
    if (ny < gFinal) ny = gFinal;

    s.x = nx;
    s.y = ny;
    s.z = nz;
  }

  function stepFly(bot, dt, t, task) {
    const s = bot._s;
    if (dt <= 0) return;
    const relayLost = !canFlyNow() || Boolean(s.flyRef && s.flyRef !== hub.fly);
    if (relayLost) {
      // Relay was detached, replaced, or disabled mid-flight: retire the original relay immediately, then descend at
      // bounded legal speed to an open walkable landing pad instead of snapping straight down into a building footprint.
      if (s.flyRef && s.flyRef !== hub.fly) {
        s.flyRef.setAmbient?.(bot, false);
        s.flyRef = null;
      }
      if (!task.abortLanding) {
        task.abortLanding = true;
        task.place = null;
        task.then = 'wander';
        if (!C.blocked(s.x, s.z) && C.obstacleTopAt(s.x, s.z, 1.8) === -Infinity && s.y <= C.heightAt(s.x, s.z) + 0.25) {
          dismountBroom(bot, 'walk');
          arrived(bot, t, task);
          return;
        }
        redirectEarlyLanding(bot, { forceAlt: !C.canTakeoffAt(task.landX, task.landZ) });
        if (task.phase !== 'landed') task.phase = 'approach';
      }
    }

    bot.mode = 'broom';
    bot.activity = 'fly';
    task.airTime += dt;

    if (task.phase === 'landed') {
      s.speed = 0;
      s.vy = 0;
      s.y = C.heightAt(s.x, s.z);
      if (t >= task.until || task.abortLanding) {
        dismountBroom(bot, 'walk');
        arrived(bot, t, task);
      }
      return;
    }

    // Guard against ever circling or hovering indefinitely: always re-route to an alternate verified open-sky pad
    if (task.airTime > task.maxAirTime && task.relocCount < 2) {
      redirectEarlyLanding(bot, { forceAlt: true });
      task.maxAirTime = task.airTime + 35;
    }

    if (task.phase === 'takeoff') {
      task.phaseT += dt;
      const wp = task.waypoints[0];
      const dx = wp.x - s.x, dz = wp.z - s.z;
      const wantH = Math.hypot(dx, dz) > 0.5 ? headingTo(dx, dz) : s.heading;
      const diff = wrapPi(wantH - s.heading);
      const turnMax = 1.45 + 2.0 / (1 + s.speed * 0.22);
      s.heading = wrapPi(s.heading + clamp(diff, -turnMax * dt, turnMax * dt));
      s.wantHeading = s.heading;

      const wantSpeed = 6.2 * Math.max(0.25, Math.cos(diff));
      s.speed = damp(s.speed, wantSpeed, 2.8, dt);
      s.vy = damp(s.vy, 4.6, 6.5, dt);
      applyFlyStep(bot, dt, task, false);

      if (s.y >= C.heightAt(s.x, s.z) + FLY_LIMITS.takeoffLift || task.phaseT >= 0.75) {
        task.phase = 'cruise';
      }
      return;
    }

    if (task.phase === 'cruise') {
      let wp = task.waypoints[task.wi];
      if (task.wi < task.waypoints.length - 1 && Math.hypot(wp.x - s.x, wp.z - s.z) < 15) {
        task.wi++;
        wp = task.waypoints[task.wi];
      }
      const distLand = Math.hypot(task.landX - s.x, task.landZ - s.z);
      const approachR = Math.max(24, Math.max(0, s.y - task.landY) * 2.1 + 12);
      if (task.wi === task.waypoints.length - 1 && distLand <= approachR) {
        task.phase = 'approach';
      } else {
        const dx = wp.x - s.x, dz = wp.z - s.z;
        const wantH = Math.hypot(dx, dz) > 0.2 ? headingTo(dx, dz) : s.heading;
        const diff = wrapPi(wantH - s.heading);
        const turnMax = 1.45 + 2.0 / (1 + s.speed * 0.22);
        s.heading = wrapPi(s.heading + clamp(diff, -turnMax * dt, turnMax * dt));
        s.wantHeading = s.heading;

        const dashing = task.dashSpeed > 0 && distLand > 45 && distLand < task.tripDist * 0.72;
        const topSp = dashing ? task.dashSpeed : task.cruiseSpeed;
        const wantSpeed = topSp * clamp(Math.cos(diff), 0.35, 1);
        s.speed = damp(s.speed, wantSpeed, wantSpeed > s.speed ? 3.2 : 3.0, dt);

        // Multi-distance lookahead along flight direction so climbs over tall buildings start smoothly in advance
        const hx = Math.cos(s.heading), hz = -Math.sin(s.heading);
        let reqFloor = C.flightFloorAt(s.x, s.z, FLY_LIMITS.buildingClear);
        let f = C.flightFloorAt(s.x + hx * 8, s.z + hz * 8, FLY_LIMITS.buildingClear); if (f > reqFloor) reqFloor = f;
        f = C.flightFloorAt(s.x + hx * 18, s.z + hz * 18, FLY_LIMITS.buildingClear); if (f > reqFloor) reqFloor = f;
        f = C.flightFloorAt(s.x + hx * 30, s.z + hz * 30, FLY_LIMITS.buildingClear); if (f > reqFloor) reqFloor = f;
        f = C.flightFloorAt(s.x + hx * 42, s.z + hz * 42, FLY_LIMITS.buildingClear); if (f > reqFloor) reqFloor = f;

        const gNow = C.heightAt(s.x, s.z);
        const ceilNow = flyCeilingAt(s.x, s.z);
        const desiredY = clamp(Math.max(gNow + task.cruiseAgl, reqFloor), gNow + 2.5, ceilNow);
        const vyTarget = clamp((desiredY - s.y) * 1.65, -FLY_LIMITS.diveSpeed * 0.52, FLY_LIMITS.climbSpeed);
        s.vy = damp(s.vy, vyTarget, 5.2, dt);

        applyFlyStep(bot, dt, task, false);
        return;
      }
    }

    // phase === 'approach': smooth glideslope + soft landing flare onto open walkable ground
    task.approachT = (task.approachT || 0) + dt;
    if (task.approachT > 25 && task.relocCount < 3) {
      if (!redirectEarlyLanding(bot, { forceAlt: true })) {
        task.approachT = 0;
        task.relocCount = (task.relocCount || 0) + 1;
      }
    }
    const dx = task.landX - s.x, dz = task.landZ - s.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.25) {
      const wantH = headingTo(dx, dz);
      const diff = wrapPi(wantH - s.heading);
      const turnMax = 1.65 + 2.4 / (1 + s.speed * 0.22);
      s.heading = wrapPi(s.heading + clamp(diff, -turnMax * dt, turnMax * dt));
      s.wantHeading = s.heading;
      const align = Math.max(0.25, Math.cos(diff));
      const wantSpeed = dist > 1.2
        ? clamp(dist * 0.55, 1.4, task.cruiseSpeed) * align
        : clamp(dist * 2.4, 0.4, 2.2) * align;
      s.speed = damp(s.speed, wantSpeed, 4.2, dt);
    } else {
      s.speed = damp(s.speed, 0, 6.0, dt);
    }

    const curOpen = dist < 2.2 && !C.blocked(s.x, s.z) && C.obstacleTopAt(s.x, s.z, 1.8) === -Infinity;
    const curFloor = curOpen ? C.heightAt(s.x, s.z) : C.flightFloorAt(s.x, s.z, 2.8);
    const aheadD = Math.min(dist, 8);
    const aheadX = aheadD > 0.8 ? s.x + (dx / dist) * aheadD : task.landX;
    const aheadZ = aheadD > 0.8 ? s.z + (dz / dist) * aheadD : task.landZ;
    const aheadOpen = dist < 2.2 && !C.blocked(aheadX, aheadZ) && C.obstacleTopAt(aheadX, aheadZ, 1.8) === -Infinity;
    const aheadFloor = aheadOpen ? C.heightAt(aheadX, aheadZ) : C.flightFloorAt(aheadX, aheadZ, 2.8);
    const safeFloor = Math.max(curFloor, aheadFloor);
    const glideY = task.landY + Math.min(task.cruiseAgl, dist * 0.36);
    const desiredY = Math.max(safeFloor, dist < 3.5 ? task.landY : glideY);
    const distToGround = Math.max(0, s.y - task.landY);
    // Soft landing flare in the last 3.5 m (matches src/fly/physics.js flare feel)
    const maxDive = distToGround < 3.5 ? 1.5 + 3.8 * (distToGround / 3.5) : 6.8;
    const vyTarget = clamp((desiredY - s.y) * 2.1, -maxDive, FLY_LIMITS.climbSpeed);
    s.vy = damp(s.vy, vyTarget, 6.0, dt);

    applyFlyStep(bot, dt, task, true);

    const distAfter = Math.hypot(task.landX - s.x, task.landZ - s.z);
    const gAfter = C.heightAt(s.x, s.z);
    if (distAfter <= 1.2 && s.y <= gAfter + 0.14 && !C.blocked(s.x, s.z) && C.obstacleTopAt(s.x, s.z, 1.8) === -Infinity) {
      s.y = gAfter;
      s.vy = 0;
      s.speed = 0;
      s.forceNext = true;
      task.phase = 'landed';
      task.until = t + R(250, 550);
    }
  }

  function startTrip(bot, t, place, { end = null, then = 'arrive' } = {}) {
    const s = bot._s;
    const mood = sim.mood();
    const goal = end?.node ?? place.node;
    const gn = C.nodes[goal];
    const dist = Math.hypot(gn.x - s.x, gn.z - s.z);
    // medium and long campus trips: some simulated students fly brooms like real players do
    if (!end && then === 'arrive' && canFlyNow() && !s.leaving && !bot.group && dist >= FLY_LIMITS.minTripDist) {
      const maxAir = Math.max(1, Math.floor(hub.bots.size * FLY_LIMITS.maxAirShare));
      if (flyingCount < maxAir) {
        const flyP = dist > 280 ? 0.68 : dist > 140 ? 0.54 : 0.34;
        if (chance(flyP) && startFlight(bot, t, place)) return true;
      }
    }
    // a long walk: some players use the search box and teleport
    if (dist > 380 && chance(0.22) && !end) {
      setTask(bot, { type: 'search', until: t + R(1500, 5000), place });
      bot.activity = 'idle'; bot.dest = place.name;
      return true;
    }
    const path = buildPath(bot, goal, end?.x, end?.z);
    if (!path || !path.length) return false;
    bot.dest = place?.name || null;
    const running = mood === 'classchange' ? chance(0.32) : chance(dist > 150 ? 0.12 : 0.05);
    setTask(bot, { type: 'move', path, i: 0, then, place, end, running });
    return true;
  }

  function wanderNear(bot, t) {
    const s = bot._s;
    const n0 = C.nearestNode(s.x, s.z, 60);
    if (n0 < 0) return false;
    // a random walk of a few edges
    let u = n0;
    const hops = 3 + Math.floor(rand() * 10);
    for (let k = 0; k < hops; k++) { const a = C.nodes[u].adj; if (!a.length) break; u = pick(a).to; }
    if (u === n0) return false;
    const path = buildPath(bot, u);
    if (!path) return false;
    bot.dest = null;
    setTask(bot, { type: 'move', path, i: 0, then: 'wander', running: false });
    return true;
  }

  // what next (called when a task ends)
  function decide(bot, t) {
    const s = bot._s;
    const mood = sim.mood();
    s.task = null;
    const r = rand();
    if (r < 0.62) {
      const place = choosePlace(bot, mood);
      if (place && startTrip(bot, t, place)) return;
    } else if (r < 0.8) {
      if (wanderNear(bot, t)) return;
    }
    // idle: reading chat, away from the keyboard, looking around
    standStill(bot, t, chance(0.5) ? 'idle' : 'stand', chance(0.3) ? R(40000, 240000) : R(6000, 45000));
  }

  function standStill(bot, t, activity, ms, face = null) {
    setTask(bot, { type: 'stand', until: t + ms, face });
    bot.activity = activity;
    bot.dest = null;
  }

  function arrived(bot, t, task) {
    const s = bot._s;
    if (bot.mode === 'run') bot.mode = 'walk';
    const place = task.place;
    if (place) {
      bot.here = place.name;
      s.lastHereAt = t;
      if (!s.visited.has(place.name)) {
        s.visited.add(place.name);
        if (place.kind !== 'parking' && chance(place.landmark ? 0.85 : 0.5)) { bot.lastDiscovery = place.name; emit('discover', { bot, place: place.name }); }
      }
    }
    if (task.then === 'collect') return collected(bot, t, task);
    if (task.then === 'resume') { bot.here = task.resume?.here ?? null; if (task.resume) { setTask(bot, task.resume); return; } return decide(bot, t); }
    bot.dest = null;
    if (task.then === 'sit') return sitDown(bot, t, task);
    if (task.then === 'join') return joinGroupAt(bot, t, task.group, task.end);
    if (task.then === 'wander') return standStill(bot, t, chance(0.5) ? 'stand' : 'idle', R(3000, 30000));
    if (!place) return decide(bot, t);
    // someone standing here: talk to them
    const other = findCompany(bot, place);
    if (other && chance(0.75)) {
      if (goJoin(bot, t, other, place)) return;
    }
    // a lawn: sit down
    if (place.spots?.length && chance(sim.mood() === 'late' ? 0.25 : 0.55)) {
      const spot = freeSpot(place);
      if (spot) { s.sitSpot = spot; spot.taken = bot; if (startTrip(bot, t, place, { end: spot, then: 'sit' })) return; spot.taken = null; s.sitSpot = null; }
    }
    standStill(bot, t, chance(0.65) ? 'stand' : 'idle', chance(0.25) ? R(60000, 300000) : R(8000, 70000));
    if (chance(0.15)) setTimeoutEmote(bot, t + R(500, 4000), pick(['point', 'shrug', 'wave', 'cheer']));
  }

  // the hunt (server/hunt): a walking bot steps off its way to a find nearby, picks it up, and walks back to where it
  // left its route, then goes on. Straight pieces only, checked clear of walls and water.
  function collect(bot, x, z, done) {
    const s = bot._s;
    const task = s?.task;
    if (!s || s.gone || s.leaving || bot.group || bot.mode !== 'walk' || task?.type !== 'move' || task.then === 'collect' || task.then === 'resume') return false;
    if (Math.hypot(x - s.x, z - s.z) > 30 || C.blocked(x, z) || !C.segmentClear(s.x, s.z, x, z, 0.4)) return false;
    const back = { x: s.x, z: s.z };
    setTask(bot, { type: 'move', path: [{ x, z }], i: 0, then: 'collect', running: false, fast: false, back, resume: task, done, place: null, here: bot.here });
    return true;
  }
  function collected(bot, t, task) {
    try { task.done?.(bot); } catch (e) { hub.log('ambient_error', { where: 'collect', err: e.stack }); }
    if (chance(0.25)) setTimeoutEmote(bot, t + R(150, 600), pick(['cheer', 'point', 'clap']));
    const next = { type: 'move', path: [task.back], i: 0, then: 'resume', running: false, fast: false, resume: task.resume, place: null };
    setTask(bot, { type: 'stand', until: t + R(700, 2200), next });
    bot.activity = 'stand';
  }

  // snow (server/snow): a snowball duel. The bot leaves what it was doing and, until ctl.until or ctl.over, walks
  // where ctl.spot(bot, t) says ({x, z, run} at most 30 m away over clear ground, or null to stand and face
  // ctl.face()); ctl.arrived(bot, t) is called at each spot. Afterwards it goes on with its day.
  // Can this bot be taken for a duel now? Not while it is logging off, riding, or on an errand that must finish:
  // the hunt (server/hunt) has reserved a find for a bot that is walking to it or back from it, and that arrival
  // must happen.
  function canEngage(bot) {
    const s = bot._s;
    if (!s || s.gone || s.leaving || (bot.mode !== 'walk' && bot.mode !== 'run')) return false;
    const task = s.task;
    if (task && (task.then === 'collect' || task.then === 'resume' || task.type === 'duel' || task.type === 'search' || task.type === 'mount')) return false;
    if (task && task.type === 'stand' && task.next) return false; // the pause after a pick-up, before walking back
    return true;
  }
  function engage(bot, ctl) {
    const s = bot._s;
    if (!ctl || !canEngage(bot)) return false;
    if (s.sitSpot) { s.sitSpot.taken = null; s.sitSpot = null; }
    leaveGroup(bot);
    s.emote = null;
    s.faceTurn = null;
    bot.dest = null;
    setTask(bot, { type: 'duel', ctl, path: null, i: 0, running: false, thinkAt: 0 });
    bot.activity = 'stand';
    // a duelist does not log off in the middle of its duel
    if (!s.leaving && Number.isFinite(ctl.until)) s.endAt = Math.max(s.endAt, ctl.until + s.leaveLead + 15000);
    return true;
  }
  function disengage(bot) {
    const s = bot._s;
    if (!s || s.gone || s.task?.type !== 'duel') return false;
    if (bot.mode === 'run') bot.mode = 'walk';
    setTask(bot, { type: 'stand', until: now() + R(1500, 5000) });
    bot.activity = 'stand';
    return true;
  }
  function duelThink(bot, t, task) {
    const s = bot._s, ctl = task.ctl;
    task.thinkAt = t + R(600, 1500);
    let q = null;
    try { q = ctl.spot?.(bot, t) || null; } catch (e) { hub.log('ambient_error', { where: 'duel_spot', err: e.stack }); }
    if (!q || !Number.isFinite(q.x) || !Number.isFinite(q.z)) return;
    let dx = q.x - s.x, dz = q.z - s.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.6) { try { ctl.arrived?.(bot, t); } catch (e) { hub.log('ambient_error', { where: 'duel_arrived', err: e.stack }); } return; }
    // one straight piece at a time, at most 30 m, over clear ground (a far drift is reached in pieces)
    const k = d > 30 ? 30 / d : 1;
    const x = s.x + dx * k, z = s.z + dz * k;
    if (C.blocked(x, z) || !C.segmentClear(s.x, s.z, x, z, 0.4)) return;
    task.path = [{ x, z }]; task.i = 0; task.running = !!q.run; task.whole = k === 1;
  }

  function freeSpot(place) {
    const free = place.spots.filter((p) => !p.taken || p.taken._s?.gone || p.taken._s?.sitSpot !== p);
    return free.length ? pick(free) : null;
  }

  function findCompany(bot, place) {
    let best = null;
    for (const o of hub.bots.values()) {
      if (o === bot || !o._s || o._s.leaving || o.here !== place.name) continue;
      if (o.activity !== 'stand' && o.activity !== 'idle' && o.activity !== 'sit') continue;
      const g = o.group && groups.get(o.group);
      if (g && g.members.size >= 3) continue;
      if (o.activity === 'sit' && g) continue; // sitting in pairs only
      best = o; if (!g) break;
    }
    return best;
  }

  // walk to a slot next to `other` (standing: facing each other; sitting: side by side on the grass)
  function goJoin(bot, t, other, place) {
    let g = other.group && groups.get(other.group);
    const sitting = other.activity === 'sit';
    let cx, cz;
    if (g) { cx = g.cx; cz = g.cz; } else {
      const a = headingTo(bot._s.x - other.pos.x, bot._s.z - other.pos.z);
      const d = sitting ? 0.6 : 0.75;
      cx = other.pos.x + Math.cos(a) * d; cz = other.pos.z - Math.sin(a) * d;
    }
    const slots = [];
    const ao = headingTo(other.pos.x - cx, other.pos.z - cz);
    if (sitting) slots.push(ao + Math.PI);
    else if (!g) slots.push(ao + Math.PI);
    else slots.push(ao + Math.PI / 2, ao - Math.PI / 2, ao + Math.PI);
    const n = C.nearestNode(cx, cz, 50);
    if (n < 0) return false;
    for (const a of slots) {
      const rr = g ? 1.0 : (sitting ? 0.6 : 0.75);
      const x = cx + Math.cos(a) * rr, z = cz - Math.sin(a) * rr;
      if (C.blocked(x, z) || !C.segmentClear(C.nodes[n].x, C.nodes[n].z, x, z, 0.4)) continue;
      if (!g) {
        g = { id: `g${++groupSeq}`, place: place.name, cx, cz, members: new Set([other]), sitting };
        groups.set(g.id, g);
        other.group = g.id;
      }
      const ok = startTrip(bot, t, place, { end: { node: n, x, z }, then: 'join', group: g });
      if (ok && bot._s.task) { (bot._s.task.next || bot._s.task).group = g; return true; }
      if (g.members.size < 2) { groups.delete(g.id); other.group = null; }
      return false;
    }
    return false;
  }

  function joinGroupAt(bot, t, g, end) {
    if (g) for (const m of [...g.members]) if (m._s?.gone || m.group !== g.id) g.members.delete(m);
    if (!g || g.members.size === 0) {
      if (g) groups.delete(g.id);
      return standStill(bot, t, 'stand', R(5000, 30000));
    }
    if (!groups.has(g.id)) groups.set(g.id, g);
    g.members.add(bot);
    bot.group = g.id;
    const face = { x: g.cx, z: g.cz };
    const stay = R(45000, 360000);
    if (g.sitting) {
      // sit beside them
      doEmote(bot, 'sit', t);
      setTask(bot, { type: 'sit', until: t + stay });
      bot.activity = 'sit';
      bot._s.wantHeading = [...g.members][0]._s.heading;
    } else {
      standStill(bot, t, 'stand', stay, face);
      for (const m of g.members) {
        if (m === bot || !m._s) continue;
        if (m._s.task?.type === 'stand') { m._s.task.face = face; m._s.task.until = Math.max(m._s.task.until, t + R(30000, 240000)); m.activity = 'stand'; }
      }
      if (chance(0.5)) setTimeoutEmote(bot, t + R(300, 2500), 'wave');
    }
    emit('groupForm', { group: groupView(g), bots: [...g.members] });
  }

  function sitDown(bot, t, task) {
    const s = bot._s;
    if (bot.mode !== 'walk' && bot.mode !== 'run') setMode(bot, 'walk', t);
    bot.mode = 'walk';
    s.wantHeading = R(-Math.PI, Math.PI);
    doEmote(bot, 'sit', t);
    setTask(bot, { type: 'sit', until: t + (chance(0.2) ? R(300000, 900000) : R(50000, 360000)) });
    bot.activity = 'sit';
  }

  function setMode(bot, mode, t) {
    if (bot.mode === mode) return;
    bot.mode = mode;
    emit('mount', { bot, mode });
  }

  const pendingEmotes = []; // [t, bot, emote name | phrase index]
  function setTimeoutEmote(bot, at, e) { pendingEmotes.push([at, bot, e]); }

  // ---------- per-tick motion ----------
  function step(bot, dt, t) {
    const s = bot._s;
    const task = s.task;
    if (task?.type === 'fly') {
      if (dt > 0.12) {
        const n = Math.min(5, Math.ceil(dt / 0.1));
        const sdt = dt / n;
        for (let k = 0; k < n && s.task === task && !s.gone; k++) stepFly(bot, sdt, t, task);
      } else {
        stepFly(bot, dt, t, task);
      }
      return;
    }
    if (bot.mode === 'broom') dismountBroom(bot, 'walk');
    let want = 0;
    const moving = !!task && (task.type === 'move' || (task.type === 'duel' && !!task.path));
    if (!task) decide(bot, t);
    else if (task.type === 'duel' && (task.ctl.over || t >= task.ctl.until)) disengage(bot);
    else if (task.type === 'duel' && !task.path) {
      bot.activity = 'stand';
      let f = null;
      try { f = task.ctl.face?.(bot) || null; } catch { /* the duel's owner is gone */ }
      if (f) s.wantHeading = headingTo(f.x - s.x, f.z - s.z);
      if (t >= task.thinkAt) duelThink(bot, t, task);
    } else if (moving) {
      if (bot.mode === 'walk' || bot.mode === 'run') bot.mode = task.running ? 'run' : 'walk'; // Shift held or not
      const m = bot.mode;
      want = m === 'run' ? SPEEDS.run : SPEEDS.walk * s.analog;
      bot.activity = task.running ? 'run' : 'walk';
      const p = task.path;
      // slow for sharp corners and the last metres
      const tgt = p[task.i];
      if (tgt) {
        const dl = Math.hypot(tgt.x - s.x, tgt.z - s.z);
        const nx = p[task.i + 1];
        if (task.i === p.length - 1) want = Math.min(want, Math.max(1.2, dl * (m === 'walk' ? 3 : 1.4)));
      }
    } else if (task.type === 'stand' && task.face) {
      s.wantHeading = headingTo(task.face.x - s.x, task.face.z - s.z);
    }

    // speed ramp (the controller accelerates at ~9 m/s^2 on foot)
    const acc = want > s.speed ? ACCEL[bot.mode] || 9 : DECEL;
    s.speed = want > s.speed ? Math.min(want, s.speed + acc * dt) : Math.max(want, s.speed - acc * dt);

    if (moving && s.task === task) {
      let left = s.speed * dt;
      const p = task.path;
      while (left > 1e-6 && task.i < p.length) {
        const q = p[task.i];
        const dx = q.x - s.x, dz = q.z - s.z, d = Math.hypot(dx, dz);
        if (d > 1e-6) s.wantHeading = headingTo(dx, dz);
        if (d <= left) { s.x = q.x; s.z = q.z; left -= d; task.i++; } else { s.x += (dx / d) * left; s.z += (dz / d) * left; left = 0; }
      }
      if (task.i >= p.length && task.type === 'duel') {
        s.speed = Math.min(s.speed, 0.8);
        bot.here = null;
        if (bot.mode === 'run') bot.mode = 'walk';
        const whole = task.whole;
        task.path = null; task.thinkAt = whole ? t + R(500, 1400) : t;
        if (whole) { try { task.ctl.arrived?.(bot, t); } catch (e) { hub.log('ambient_error', { where: 'duel_arrived', err: e.stack }); } }
      } else if (task.i >= p.length) {
        s.speed = Math.min(s.speed, 0.8);
        if (bot.here && bot.here !== task.place?.name) bot.here = null;
        arrived(bot, t, task);
      }
    } else if (s.task && s.task.until !== undefined && t >= s.task.until) {
      finishTask(bot, t);
    }

    // a timed turn toward someone who emoted nearby (onExpression); dropped when the bot moves, sits or joins a group
    const ft = s.faceTurn;
    if (ft && (s.task?.type === 'move' || s.task?.type === 'duel' || s.task?.face || bot.group || (bot.activity !== 'stand' && bot.activity !== 'idle'))) s.faceTurn = null;
    else if (ft && t >= ft.at) {
      if (ft.from === undefined) { ft.from = s.heading; ft.start = t; }
      const f = Math.min(1, (t - ft.start) / ft.dur), e = f * f * (3 - 2 * f); // eased
      s.heading = s.wantHeading = wrapPi(ft.from + wrapPi(ft.to - ft.from) * e);
      if (f >= 1) s.faceTurn = null;
    }
    if (!s.faceTurn || t < s.faceTurn.at) {
      // heading: on foot the controller turns at exp(-12 dt)
      const k = 1 - Math.exp(-12 * dt);
      s.heading = wrapPi(s.heading + wrapPi(s.wantHeading - s.heading) * k);
    }

    // the occasional hop while moving (players press space)
    if (s.hy > 0 || s.vy > 0) {
      s.vy -= G * dt; s.hy += s.vy * dt;
      if (s.hy <= 0) { s.hy = 0; s.vy = 0; }
    } else if (s.speed > 2 && chance(dt * 0.012)) {
      s.vy = 7.4;
    }

    // emote pose: sit/dance until moving, others for 3 s
    if (s.emote && (t >= s.emoteUntil || ((s.emote === 'sit' || s.emote === 'dance') && s.speed > 0.5))) s.emote = null;
  }

  function finishTask(bot, t) {
    const s = bot._s;
    const task = s.task;
    if (task.type === 'search') {
      // the search teleport: the position jumps to the place
      const n = C.nodes[task.place.node];
      s.x = n.x; s.z = n.z; s.speed = 0; s.tpCount++; s.forceNext = true;
      const pp = task.place;
      s.heading = s.wantHeading = headingTo(pp.x - n.x, pp.z - n.z);
      return arrived(bot, t, { place: pp, then: 'arrive' });
    }
    if (task.type === 'sit') {
      if (s.sitSpot) { s.sitSpot.taken = null; s.sitSpot = null; }
      leaveGroup(bot);
      s.emote = null;
      return decide(bot, t);
    }
    // stand / idle (a stand with `next`: the pause after picking something up, then back on the way)
    if (task.next) { setTask(bot, task.next); return; }
    leaveGroup(bot);
    decide(bot, t);
  }

  function write(bot) {
    const s = bot._s, e = bot.entry;
    const g = C.heightAt(s.x, s.z);
    const onBroom = bot.mode === 'broom';
    const y = onBroom ? Math.max(g, s.y) : g + s.hy;
    if (!onBroom) s.y = g;
    const airborne = onBroom ? y > g + 0.08 : s.hy > 0;
    bot.pos.x = s.x; bot.pos.y = y; bot.pos.z = s.z;
    // a real client's state arrives at 10 Hz with jitter: now and then the server tick sees no new state
    // (never right after a teleport or broom takeoff/touchdown: src/net/link.js forceNext)
    if (!s.skipped && !s.forceNext && rand() < 0.04) { s.skipped = true; return; }
    s.forceNext = false;
    s.skipped = false;
    const modeBits = onBroom ? MODE.walk : (bot.mode === 'run' && s.speed > 4 ? MODE.run : MODE.walk);
    const speedCap = onBroom ? FLY_LIMITS.dashSpeed : 20;
    e.x = Math.round(s.x * 100) / 100; e.y = Math.round(y * 100) / 100; e.z = Math.round(s.z * 100) / 100;
    e.heading = Math.round((((s.heading % TAU) + TAU) % TAU) * 100) / 100;
    e.speed = Math.round(Math.min(Math.max(s.speed, 0), speedCap) * 100) / 100;
    e.state = modeBits | (airborne ? 0 : FLAG_GROUNDED) | (!onBroom && s.emote ? FLAG_EMOTING : 0);
  }

  function updateHere(bot) {
    if (bot.mode === 'broom' || bot.activity === 'fly') { bot.here = null; return; }
    const s = bot._s;
    let best = null, bd = HERE_RADIUS;
    for (const p of C.places) {
      const d = Math.min(Math.hypot(p.x - s.x, p.z - s.z), Math.hypot(C.nodes[p.node].x - s.x, C.nodes[p.node].z - s.z));
      if (d < bd) { bd = d; best = p; }
    }
    if (best) bot.here = best.name;
    else if (bot.activity === 'walk' || bot.activity === 'run') bot.here = null;
  }

  // ---------- the hub tick ----------
  function tick(t) {
    if (closed) return;
    const dt = Math.min(0.5, Math.max(0, (t - lastT) / 1000));
    lastT = t;
    if (!enabled) return;
    // population, once a second
    if (t - lastSlowAt >= 1000) {
      lastSlowAt = t;
      slow(t);
    }
    // arrivals: at most one per tick, never in lockstep
    const n = hub.bots.size;
    const want = target(t);
    if (n < want) {
      const deficit = want - n;
      const p = n < MIN ? 0.25 : Math.min(0.4, deficit * 0.0028);
      if (chance(p)) arrive(t);
    }
    for (let i = pendingEmotes.length - 1; i >= 0; i--) {
      const [at, bot, e] = pendingEmotes[i];
      if (t < at) continue;
      pendingEmotes.splice(i, 1);
      if (bot._s?.gone || hub.bots.get(bot.id) !== bot) continue;
      if (typeof e === 'number') doPhrase(bot, e); else doEmote(bot, e, t);
    }
    for (const bot of [...hub.bots.values()]) {
      if (!bot._s || bot._s.gone) continue;
      // an announced departure happens at its time, whatever the bot is doing (never cancelled)
      if (bot._s.leaving && t >= bot._s.leaveAt) { depart(bot); continue; }
      step(bot, dt, t);
      write(bot);
    }
  }

  function slow(t) {
    const want = target(t);
    const n = hub.bots.size;
    // too many for the hour: some sessions end sooner (never below MIN)
    if (n > want * 1.12 && n > MIN && chance(Math.min(0.5, (n - want) * 0.01))) {
      const cands = [...hub.bots.values()].filter((b) => b._s && !b._s.leaving && t - b.onlineSince > 180000);
      if (cands.length) { const b = pick(cands); b._s.endAt = Math.min(b._s.endAt, t + R(5000, 90000)); }
    }
    let staying = 0;
    for (const b of hub.bots.values()) if (b._s && !b._s.leaving) staying++;
    const floor = Math.max(1, Math.floor(MIN / 2));
    for (const bot of [...hub.bots.values()]) {
      const s = bot._s;
      if (!s || s.gone) continue;
      updateHere(bot);
      // session end, announced 5-60 s ahead ('leaving' {bot, at}); from then on it is never cancelled
      if (!s.leaving && t >= s.endAt - s.leaveLead) {
        // the campus is never empty: at half of AMBIENT_MIN a session runs on a little longer (not yet announced)
        if (staying <= floor) s.endAt = t + sessionMs() / 4;
        else {
          s.leaving = true;
          staying--;
          s.leaveAt = Math.max(s.endAt, t + 5000);
          if (s.task?.type === 'fly' && s.task.phase === 'cruise') redirectEarlyLanding(bot);
          emit('leaving', { bot, at: s.leaveAt });
          // some say bye to someone next to them just before the tab closes
          if (bot.mode !== 'broom' && nearestRealPlayer(bot, 20) && chance(0.2)) setTimeoutEmote(bot, s.leaveAt - R(800, 3000), chance(0.5) ? 'wave' : BYE_PHRASE);
        }
      }
      // a level-up now and then (the 30 s rule is enforced by the hub as for players)
      if (bot.level < 40 && chance(1 / (200 + bot.level * 25))) hub.ambientLevel(bot, bot.level + 1);
      if (bot.mode !== 'broom' && t >= s.lookChangeAt) { s.lookChangeAt = Infinity; hub.ambientLook(bot, makeLook(rand, bot.look.body)); }
      // standing in a group: someone laughs, claps, waves now and then
      if (bot.group && bot.activity === 'stand' && t - s.lastEmoteAt > 8000 && chance(0.03)) {
        doEmote(bot, pick(['laugh', 'laugh', 'clap', 'shrug', 'wave', 'point', 'cheer', 'dance']), t);
      } else if (!bot.group && (bot.activity === 'stand' || bot.activity === 'idle') && chance(0.004)) {
        doEmote(bot, pick(['wave', 'shrug', 'point', 'dance', 'cheer']), t);
      }
      // standing alone: look around now and then
      if ((bot.activity === 'stand' || bot.activity === 'idle') && !s.task?.face && !s.faceTurn && chance(0.05)) s.wantHeading = wrapPi(s.heading + R(-1.6, 1.6));
    }
  }

  // a real player's emote or phrase near bots: they may turn toward them; A2 decides whether they answer
  function onExpression(conn, msg) {
    if (closed || !enabled || !conn.ready) return;
    const r2 = NEAR_REACT_RADIUS * NEAR_REACT_RADIUS;
    for (const bot of hub.bots.values()) {
      if (!bot._s || bot._s.gone || bot.mode === 'broom' || bot.meta?.broom) continue;
      if (Math.abs((bot.pos.y || 0) - (conn.pos.y || 0)) > 4) continue;
      const dx = bot.pos.x - conn.pos.x, dz = bot.pos.z - conn.pos.z;
      if (dx * dx + dz * dz > r2) continue;
      const s = bot._s, t = now();
      if ((bot.activity === 'stand' || bot.activity === 'idle') && !bot.group && !s.task?.face && !s.faceTurn
        && t >= (s.faceAgainAt || 0)) {
        // the cooldown starts with the roll, hit or miss, so a burst of expressions is one 45 % chance (re-review, Neon N4)
        s.faceAgainAt = t + R(...FACE_COOLDOWN_MS);
        if (chance(FACE_P)) s.faceTurn = { at: t + R(...FACE_DELAY_MS), to: wrapPi(headingTo(-dx, -dz) + R(-FACE_JITTER, FACE_JITTER)), dur: R(...FACE_TURN_MS) };
      }
      if (msg.t === 'em') emit('nearEmote', { bot, conn, e: msg.e });
      else emit('nearPhrase', { bot, conn, i: msg.i });
    }
  }

  const sim = {
    get closed() { return closed; },
    enabled, seed, min: MIN, max: MAX,
    *bots() { for (const b of hub.bots.values()) if (b._s && !b._s.gone) yield b; },
    get(id) { const b = hub.bots.get(id); return b && b._s ? b : null; },
    byPid(pid) { return byPid.get(pid) || null; },
    isAmbient(id) { return hub.bots.has(typeof id === 'object' && id ? id.id : id); },
    on(event, cb) {
      let a = listeners.get(event);
      if (!a) { a = []; listeners.set(event, a); }
      a.push(cb);
      return () => { const i = a.indexOf(cb); if (i >= 0) a.splice(i, 1); };
    },
    emote(bot, name) { return EMOTES.includes(name) && !!bot?._s && !bot._s.gone ? doEmote(bot, name, now()) : false; },
    /** hunt: a walking bot picks up a find at (x, z): done(bot) on arrival; false when it cannot now */
    collect(bot, x, z, done) { return !!bot?._s && !bot._s.gone && hub.bots.get(bot.id) === bot ? collect(bot, x, z, done) : false; },
    /** snow: can this bot be taken for a duel now (not leaving, not riding, not on a hunt errand, not in a duel) */
    canEngage(bot) { return !!bot?._s && hub.bots.get(bot.id) === bot ? canEngage(bot) : false; },
    /** snow: a bot fights a snowball duel under `ctl` ({until, over, spot, face, arrived}); false when it cannot now */
    engage(bot, ctl) { return !!bot?._s && !bot._s.gone && hub.bots.get(bot.id) === bot ? engage(bot, ctl) : false; },
    disengage(bot) { return !!bot?._s && hub.bots.get(bot.id) === bot ? disengage(bot) : false; },
    phrase(bot, index) { return !!bot?._s && !bot._s.gone ? doPhrase(bot, index) : false; },
    mood() { return moodOf(renoNow(now())); },
    target() { return target(now()); },
    places() { return C.places.map((p) => ({ name: p.name, kind: p.kind, x: p.x, z: p.z, landmark: p.landmark })); },
    groups() { return [...groups.values()].map(groupView); },
    close() {
      if (closed) return;
      closed = true;
      for (const f of unhook) f();
      for (const b of [...hub.bots.values()]) if (b._s) depart(b, 'shutdown');
      listeners.clear();
      if (hub.sim === sim) hub.sim = null;
    },
    // tests and the load test
    _arrive: (where) => arrive(now(), where),
    _startFlight: (bot, place, opts = {}) => startFlight(bot, now(), place, { force: true, ...opts }),
    _campus: C,
  };

  if (enabled) {
    unhook.push(hub.onTick(tick));
    unhook.push(hub.onExpression(onExpression));
    // a signed-in account's stored name may match a bot currently online: the account is suffixed while online so
    // two people never share a name at once, and the bot retires gracefully within a minute so the base name frees up
    const retireCollidingBot = (conn, requestedName = null) => {
      const want = requestedName || conn.baseName || conn.account?.displayName || null;
      for (const b of hub.bots.values()) {
        if ((b.name === conn.name || (want && b.name === want)) && b._s && !b._s.leaving) {
          b._s.endAt = Math.min(b._s.endAt, now() + b._s.leaveLead);
        }
      }
    };
    unhook.push(hub.onJoin((conn) => retireCollidingBot(conn)));
    if (hub.onRename) unhook.push(hub.onRename((conn, requested) => retireCollidingBot(conn, requested)));
    if (opts.warm !== false && on(env.AMBIENT_WARM, true)) {
      const t = now();
      const n = Math.round(target(t) * R(0.8, 0.95));
      const mood = sim.mood();
      for (let i = 0; i < n; i++) {
        const px = QUAD_SPAWN.x + R(-300, 300), pz = QUAD_SPAWN.z + R(-400, 400);
        const probe = { _s: { x: px, z: pz }, pos: { x: px, z: pz } };
        const p = chance(0.25) ? C.placeByName.get('The Quad') : choosePlace(probe, mood);
        const node = C.nodes[p.node];
        const b = arrive(t, { x: node.x, z: node.z });
        if (!b) break;
        b._s.endAt = t + sessionMs() * R(0.05, 1);         // part of the session is already over
        b.onlineSince = t - Math.round(R(0, 20) * 60000);
        b._s.task.until = t + R(0, 8000);
      }
    }
    for (let i = 0; i < (opts.prefill || 0); i++) {
      const p = pick(C.places), n = C.nodes[p.node];
      arrive(now(), { x: n.x, z: n.z });
    }
    hub.log('ambient_sim', { seed, min: MIN, max: MAX, nodes: C.live.length, places: C.places.length, loadMs: C.loadMs });
  }
  hub.sim = sim;
  return sim;
}

export { MAX_LEVEL };
