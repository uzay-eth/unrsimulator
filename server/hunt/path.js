import { MAX_SPEED, STATE_HZ } from '../../shared/protocol.js';
import { AIR_M, UNDER_M } from './vertical.js';
// The path a connection walked between two pickups, from server-accepted positions only (docs/HUNT.md "Pickup log").
// Speeds are measured over windows of at least 1 s, so packets bunched by the network do not look like a sprint.
//
// Memory and storage are bounded whatever the client does: the start point and the pickup endpoint are kept apart from
// the intermediate points, the intermediate buffer (flagged jumps included) never holds more than RAW_MAX points, and
// every count (jumps, states, flagged events) is kept as a number, so dropping points never loses a figure.
export const PATH_POINTS_MAX = 200;   // stored polyline, start and end included
export const RAW_MAX = 2000;          // intermediate points held in memory between two pickups (~100 KB per connection)
// fastest accepted speed per reported mode (src/player/controller.js: walk 3.6, run 7.2, bike sprint 13.5 and
// downhill coast up to 17, horse gallop 12), before MODE_SLACK
export const MODE_TOP = [3.6, 7.2, 17, 12];
export const MODE_SLACK = 1.25;
// The step slack LEAP_H_M: the client sends a state at most every 1000/STATE_HZ - 6 ms, at the first frame after that
// (src/net/link.js), and a frame moves the controller at most 50 ms (src/engine/engine.js clamps dt): <= 0.144 s of
// movement per state, at <= MAX_SPEED (18 m/s, the movement budget) 2.6 m. LEAP_H_M = MAX_SPEED / STATE_HZ x 1.5 = 2.7 m.
// A horizontal step longer than LEAP_H_M is judged against the time it took (review Codex 5: a congested client skips
// sends, src/net/link.js, so a bike at 10 m/s shows 4 m after a 400 ms gap):
//  - LEAP: longer than the step's speed cap x its elapsed time + LEAP_H_M, AND longer than the same cap's credit (a
//    bucket refilled at the cap, holding at most LEAP_CREDIT_S of it plus LEAP_H_M), so packets bunched by the network
//    after a send gap are not a LEAP either, while a 20 m step out of a steady ride still is. The cap is the claimed mode's top speed x MODE_SLACK (the faster of this state's and
//    the previous one's mode), never above MAX_SPEED. 7.9 m hops every 650 ms walking stay a LEAP (review N5).
//  - SAMPLING-GAP: otherwise; a note in the report (the step and its elapsed time), not a flag.
// The longest steps of either kind are kept raw (metres, elapsed ms, mode) for the finalist review. A vertical leap:
// more than LEAP_UP_M up in one state, or a rise or a fall server/hunt/vertical.js calls a jump.
export const LEAP_H_M = +((MAX_SPEED / STATE_HZ) * 1.5).toFixed(2);
export const LEAP_CREDIT_S = 0.5;
export const STEPS_KEPT = 12;         // the longest LEAP / SAMPLING-GAP steps kept per pickup path
export const LEAP_UP_M = 3;
export const AIR_ABOVE_M = AIR_M;
// a (re)connect that starts more than this from where the holder last was (server/hunt/index.js) is a hop
export const RECONNECT_HOP_M = 25;
const r1 = (v) => Math.round(v * 10) / 10;
const JUMP_FLAG = { teleport: 1, spawn: 2, handoff: 4, air: 5, foul: 6 }; // 3 = the pickup itself, 7 = a flagged check
export const CHECK_POINT = 7;
export const CHECKS_KEPT = 12; // flagged path checks kept with their place per pickup (the count is always exact)

export class PathLog {
  /** opts.inBuilding(x, z) -> bool: strictly inside a building footprint (the sim's campus model) */
  constructor(t, opts = {}) { this.inBuilding = opts.inBuilding || null; this.reset(t, null); }

  reset(t, p) {
    this.t0 = t; this.start = p ? [0, r1(p.x), r1(p.y), r1(p.z), 0] : null;
    this.pts = []; this.dist = 0; this.tps = 0; this.spawns = 0; this.handoffs = 0; this.maxV = 0;
    this.states = 0; this.flagged = 0; this.dropped = 0; this.airJumps = 0; this.foulJumps = 0;
    this.lastJumpAt = null; this.lastJump = null;
    this.bldgM = 0;                  // accepted travel inside building footprints (sampled every metre)
    this.overModeMs = 0; this.overModeMax = 0; // time spent faster than the reported mode allows (sliding >= 1 s)
    this.leaps = 0; this.maxStepM = 0; this.maxStepMs = 0; this.maxUpM = 0; // single accepted steps (raw length, elapsed)
    this.gaps = 0; this.steps = [];                  // sampling gaps; the longest LEAP / gap steps [ms since t0, m, elapsed ms, mode, 'leap'|'gap']
    this.credit = LEAP_H_M; this.lastMode = 0;       // the LEAP rule's credit (see above)
    this.maxRiseM = 0; this.maxFallM = 0;            // rise in a 1 s window / fall the surface does not explain (vertical.js)
    this.airMs = 0; this.maxAboveM = 0;              // time more than AIR_ABOVE_M above the surface (running max of every state)
    this.underM = 0;                                 // accepted travel more than UNDER_M below the surface (inside a solid)
    this.hops = 0; this.hopMaxM = 0;                 // (re)connects that started away from where the holder was (3D)
    this.hopSumM = 0;                                // every reconnect's 3D distance from where the holder was, summed
    this.respawns = 0; this.respawnMaxM = 0;         // reloads that respawned at The Quad (server/hunt/index.js)
    this.farRespawns = 0;                            // ... of them, farther than legal travel (the holder's teleport)
    this.heldRespawns = 0;                           // reloads held back where the holder was (cooldown; HF7, N6-3)
    this.fouls = { inside: 0, under: 0, rise: 0, fall: 0 }; // path checks failed (server/hunt/vertical.js), each a jump
    this.checks = { inside: 0, under: 0, rise: 0, fall: 0, air: 0 }; // path checks failed and only flagged (flag policy, index.js)
    this.checkAt = [];                               // the first CHECKS_KEPT of them: [ms since t0, kind, x, y, z]
    this.unsure = 0;                                 // segments through a solid whose way round was not settled (HF6)
    this.starved = 0;                                // ... and with no search at all: the detour budget was spent (HF8)
    this.tabTps = 0;                                 // teleports another tab of the holder landed (HF6, N5-3)
    this.lastAbove = 0;
    this.last = p ? { x: p.x, z: p.z, t } : null;
    this.cum = 0; this.win = [[t, 0, 0]];             // sliding window: [t, cumulative distance, mode top]
  }

  push(t, p, flag) {
    const pt = [t - this.t0, r1(p.x), r1(p.y), r1(p.z), flag];
    if (!this.start) { this.start = pt; return; }
    this.pts.push(pt);
    if (this.pts.length > RAW_MAX) this.compact();
  }

  // halve the intermediate buffer: flagged points are preferred, but they too are halved when they alone fill it
  compact() {
    const flagged = this.pts.reduce((n, q) => n + (q[4] ? 1 : 0), 0);
    const before = this.pts.length;
    if (flagged <= RAW_MAX / 2) this.pts = this.pts.filter((q, i) => q[4] || i % 2 === 0);
    else this.pts = this.pts.filter((q, i) => i % 2 === 0);
    this.dropped += before - this.pts.length;
  }

  /** a spawn (first state of a connection, or a sign-in on a live tab), an accepted teleport, a scoring handoff
   * between tabs of one holder, a landing after a long time in the air ('air') or a failed path check ('foul', HF5:
   * not an AIRBORNE landing, review N4-8): no distance, the speed window restarts */
  jump(t, p, kind, info = null) {
    if (kind === 'spawn') this.spawns++; else if (kind === 'handoff') this.handoffs++; else if (kind === 'air') this.airJumps++;
    else if (kind === 'foul') this.foulJumps++; else this.tps++;
    // a join away from where the holder was (a reconnect, a sign-in, a handoff to another tab): a hop, measured in 3D;
    // farther than legal travel it is a teleport for the holder. A respawn at The Quad after a reload is a note,
    // never a hop (review R5, Codex 6): within legal travel its distance counts as path, beyond it it is the holder's
    // teleport and excuses the gap. Short hops add up (review R2c: four 23 m reconnects across the stadium)
    const joins = kind === 'spawn' || kind === 'handoff';
    if (joins && info?.heldRespawn) this.heldRespawns++;
    if (joins && info?.respawn) {
      this.respawns++; this.respawnMaxM = Math.max(this.respawnMaxM, info.hopM || 0);
      if (info.teleport) this.farRespawns++; else if (Number.isFinite(info.hopM)) this.dist += info.hopM;
    } else if (joins && Number.isFinite(info?.hopM)) {
      this.hopSumM += info.hopM;
      if (info.hopBig || info.hopM > RECONNECT_HOP_M) { this.hops++; this.hopMaxM = Math.max(this.hopMaxM, info.hopM); }
    }
    if (joins && info?.teleport && !info.respawn) this.tps++;
    if (kind === 'foul' && info?.foul && this.fouls[info.foul] !== undefined) this.fouls[info.foul]++;
    this.lastAbove = info?.above ?? 0;
    // a spawn or a landing may be the highest accepted position: it counts for the peak (review Codex 5, low)
    if (this.lastAbove > this.maxAboveM) this.maxAboveM = this.lastAbove;
    this.credit = LEAP_H_M;
    this.lastJumpAt = t; this.lastJump = kind === 'foul' ? 'air' : kind; this.flagged++;
    this.win = [[t, this.cum, 0]];
    this.last = { x: p.x, z: p.z, t };
    this.push(t, p, JUMP_FLAG[kind] || 1);
  }

  /** a failed path check under the flag policy (server/hunt/index.js verdictAction): counted and kept with its place,
   * nothing else (no jump: the travel, the speed window and the distance go on) */
  flag(t, p, kind, v = null) {
    if (this.checks[kind] !== undefined) this.checks[kind]++;
    if (this.checkAt.length < CHECKS_KEPT) this.checkAt.push([t - this.t0, kind, r1(p.x), r1(p.y), r1(p.z)]);
    this.flagged++;
    this.push(t, p, CHECK_POINT);
  }

  /** another tab of the holder landed a teleport: the holder's teleport, counted here (HF6, review N5-3) */
  tabTeleport() { this.tps++; this.tabTps++; this.flagged++; }

  /** nobody plays the holder now: keep at most n intermediate points (the counts stay) */
  park(n) {
    if (this.pts.length <= n) return;
    const before = this.pts.length;
    this.pts = downsample(this.pts, n);
    this.dropped += before - this.pts.length;
  }

  /** an accepted state d metres (horizontal) from the previous one. o: {mode (state bits 0..3), above (m over the
   * surface), dy (m up since the previous state), v (server/hunt/vertical.js step result)} */
  step(t, p, d, o = {}) {
    const mode = (o.mode ?? 0) & 3, above = o.above ?? 0, dy = o.dy ?? 0, v = o.v || null;
    const dt = this.last ? t - this.last.t : 0;
    this.states++;
    this.dist += d;
    this.cum += d;
    if (d > this.maxStepM) { this.maxStepM = d; this.maxStepMs = dt; }
    if (dy > this.maxUpM) this.maxUpM = dy;
    this.verdicts(v);
    const cap = Math.min(MAX_SPEED, Math.max(MODE_TOP[mode] ?? MODE_TOP[0], MODE_TOP[this.lastMode] ?? MODE_TOP[0]) * MODE_SLACK);
    this.credit = Math.min(cap * LEAP_CREDIT_S + LEAP_H_M, this.credit + (cap * Math.max(0, dt)) / 1000);
    let hLeap = false;
    if (d > LEAP_H_M) {
      hLeap = d > (cap * Math.max(0, dt)) / 1000 + LEAP_H_M && d > this.credit;
      if (hLeap) this.leaps++; else this.gaps++;
      this.keepStep([t - this.t0, +d.toFixed(1), dt, mode, hLeap ? 'leap' : 'gap']);
    }
    this.credit = Math.max(0, this.credit - d);
    this.lastMode = mode;
    if (!hLeap && (dy > LEAP_UP_M || v?.riseFoul || v?.fallFoul)) this.leaps++;
    if (above > this.maxAboveM) this.maxAboveM = above;
    // the time from an airborne state to the next state is spent in the air too (a silent hover, then one landing packet)
    if (above > AIR_ABOVE_M || this.lastAbove > AIR_ABOVE_M) this.airMs += Math.max(0, dt);
    this.lastAbove = above;
    if (above < -UNDER_M) this.underM += d;
    if (this.last) this.building(this.last, p, d);
    this.last = { x: p.x, z: p.z, t };
    // speed over the sliding window that ends here and spans at least 1 s (bunched packets do not look like a sprint,
    // a burst is never skipped): from the latest state at least 1 s old
    this.win.push([t, this.cum, MODE_TOP[mode] ?? MODE_TOP[0]]);
    while (this.win.length > 2 && this.win[1][0] <= t - 1000) this.win.shift();
    const w0 = this.win[0], span = t - w0[0];
    if (span >= 1000) {
      const v = (this.cum - w0[1]) / (span / 1000);
      if (v > this.maxV) this.maxV = v;
      let lim = 0;
      for (const e of this.win) if (e[2] > lim) lim = e[2];
      if (lim > 0 && v > lim * MODE_SLACK) { this.overModeMs += Math.max(0, dt); this.overModeMax = Math.max(this.overModeMax, v / lim); }
    }
    this.push(t, p, 0);
  }

  // the path checks' verdicts on one state (server/hunt/vertical.js step result)
  verdicts(v) {
    if (!v) return;
    this.maxRiseM = Math.max(this.maxRiseM, v.rise);
    if (v.fallFoul) this.maxFallM = Math.max(this.maxFallM, v.fall);
    if (v.unsure) this.unsure++;
    if (v.starved) this.starved++;
  }
  // the metres of a -> p (d long) inside building footprints
  building(a, p, d) {
    if (!this.inBuilding || !(d > 0)) return;
    const n = Math.max(1, Math.ceil(d));
    let inside = 0;
    for (let i = 1; i <= n; i++) if (this.inBuilding(a.x + ((p.x - a.x) * i) / n, a.z + ((p.z - a.z) * i) / n)) inside++;
    this.bldgM += (d * inside) / n;
  }
  /** a state whose distance is counted elsewhere: a reconnect's first state judged from the holder's place a (its hop
   * is in jump()). Its path checks' verdicts count as an ordinary state's (HF7, review N6-2a, Codex 8: an unsure
   * detour there was lost); o.segment: the straight line a -> p is a path claim (not a hop beyond any one state), so
   * its building metres count too */
  audit(a, p, v, o = {}) {
    this.verdicts(v);
    if (o.segment) this.building(a, p, Math.hypot(p.x - a.x, p.z - a.z));
  }

  // the STEPS_KEPT longest LEAP / gap steps (LEAPs first), in time order
  keepStep(e) {
    this.steps.push(e);
    if (this.steps.length > STEPS_KEPT) {
      const rank = (q) => (q[4] === 'leap' ? 1e6 : 0) + q[1];
      let lo = 0;
      for (let i = 1; i < this.steps.length; i++) if (rank(this.steps[i]) < rank(this.steps[lo])) lo = i;
      this.steps.splice(lo, 1);
    }
  }

  /** the path up to this pickup (stored with it); the log starts again from p */
  cut(t, p) {
    const out = this.snap(t, p);
    this.reset(t, p);
    return out;
  }

  /** the path up to this pickup, the log unchanged (HF6: it starts again only once the pickup is stored) */
  snap(t, p) {
    const end = [t - this.t0, r1(p.x), r1(p.y), r1(p.z), 3];
    const start = this.start || end;
    const ms = t - this.t0;
    const out = {
      startedAt: this.t0, ms, distM: +this.dist.toFixed(1), teleports: this.tps, spawns: this.spawns, handoffs: this.handoffs,
      jumps: this.tps + this.spawns + this.handoffs + this.airJumps + this.foulJumps, states: this.states, flagged: this.flagged, dropped: this.dropped,
      maxSpeed: +this.maxV.toFixed(2), meanSpeed: ms > 0 ? +(this.dist / (ms / 1000)).toFixed(2) : 0,
      bldgM: +this.bldgM.toFixed(1), overModeMs: this.overModeMs, overModeMax: +this.overModeMax.toFixed(2),
      leaps: this.leaps, gaps: this.gaps, maxStepM: +this.maxStepM.toFixed(1), maxStepMs: this.maxStepMs, steps: this.steps,
      maxUpM: +this.maxUpM.toFixed(1),
      airMs: this.airMs, maxAboveM: +this.maxAboveM.toFixed(1), airJumps: this.airJumps, foulJumps: this.foulJumps,
      maxRiseM: +this.maxRiseM.toFixed(1), maxFallM: +this.maxFallM.toFixed(1), underM: +this.underM.toFixed(1),
      hops: this.hops, hopMaxM: +this.hopMaxM.toFixed(1), hopSumM: +this.hopSumM.toFixed(1),
      respawns: this.respawns, farRespawns: this.farRespawns, heldRespawns: this.heldRespawns, respawnMaxM: +this.respawnMaxM.toFixed(1), fouls: { ...this.fouls }, checks: { ...this.checks }, checkAt: this.checkAt.map((c) => [...c]),
      unsure: this.unsure, starved: this.starved, tabTps: this.tabTps,
      sinceJumpMs: this.lastJumpAt == null ? null : t - this.lastJumpAt, lastJump: this.lastJump || null,
      poly: [start, ...downsample(this.pts, PATH_POINTS_MAX - 2), end],
    };
    return out;
  }
}

/**
 * At most n intermediate points, in time order: up to half of n from the flagged points (evenly spread when there are
 * more), the rest evenly spaced over all of them. The caller adds the start and the end.
 */
export function downsample(pts, n) {
  if (n <= 0) return [];
  if (pts.length <= n) return pts;
  const keep = new Set();
  const flagged = [];
  pts.forEach((q, i) => { if (q[4]) flagged.push(i); });
  const fRoom = Math.min(flagged.length, Math.floor(n / 2));
  for (let k = 0; k < fRoom; k++) keep.add(flagged[Math.floor((k * flagged.length) / fRoom)]);
  const room = n - keep.size;
  for (let k = 0; k < room * 2 && keep.size < n; k++) keep.add(Math.min(pts.length - 1, Math.floor((k * pts.length) / (room * 2))));
  return [...keep].sort((a, b) => a - b).slice(0, n).map((i) => pts[i]);
}
