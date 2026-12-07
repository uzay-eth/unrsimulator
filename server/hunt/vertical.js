// Path validity on accepted positions (docs/SAFETY.md §11.2), per connection, against the solid world the client
// collides with (server/hunt/geometry.js: terrain, every landmark collider, every building collider). The movement
// authority (server/core/movement.js) only budgets speed; this says whether the path since the connection's last jump
// anchor is one a body under src/player/controller.js can have taken. A state that is not is a foul: the caller makes
// it a jump (finds withdrawn, the travel rule again) and the report counts it by kind. Reviews N2/N3 (Neon 2) and R1/R4
// (docs/hunt/review-hunt-neon-3.md): single thresholds kept being bypassed, so every rule here is the controller's own
// physics against the real geometry, with slack.
//
// (a) INSIDE-SOLID: an accepted state inside a solid (geometry.insideAt: deeper into its footprint than its skin, 0.3 m
//     or a quarter of a thin solid's thickness, or inside touching solids; feet more than 0.5 m below its top), or a segment between two accepted states through a solid the body could pass neither
//     over (top more than a jump plus a step above the higher end) nor under. The state after an anchor (a spawn or a
//     landing) checks the anchor point too.
// (b) UNDERGROUND: feet more than UNDER_M below the terrain (below a landmark or building top, inside its footprint,
//     is (a)).
// (c) UNSUPPORTED-RISE: the feet higher above the last state that stood on a surface ("the support") than a jump arc
//     allows: REACH_M (a 1.14 m jump, plus a 0.55 m step onto a ledge at its apex, plus slack) while the jump can last,
//     then less and less as the body must come down (gravity from the apex, after ARC_SLACK_S of network slack). Climbing
//     is explained only by the floor under the player rising along the way, at most CLIMB_SLOPE x the distance plus a
//     step, and only over a floor profile with no rise higher than a jump onto a ledge (stairs and the stand rows, not
//     the back wall of the stand). A flight over a floor deeper than REACH_M is bounded by its distance too (HF5,
//     below). Supports are only states on a floor (within ON_M above it), never inside a solid or underground.
//     FAST-FALL: lower than gravity can bring a body from the support in the time since (plus slack), wherever it is.
// The air rule: time more than AIR_M above the floor, summed since the last anchor, more than AIR_MS is a foul (the
// caller withdraws finds and makes the landing a jump); it goes back to zero only after GROUND_RESET_MS continuously
// supported (on a floor, review R4).
//
// HF5 (docs/hunt/review-hunt-neon-4.md N4-1, N4-5, N4-6; docs/hunt/review-hunt-codex-6.md):
//  - Support is earned, never granted. An anchor (spawn, teleport landing, foul, lease handoff, sign-in) has its support
//    at the spawn floor under the anchor point (geometry.groundFloor, Controller.place), never at the anchor's height,
//    and the reachable floor (`reachF`) starts there too. The floor that explains a climb is followed sample by sample
//    from the last supported floor: each sample may stand on the highest top at most REACH_M above the previous
//    sample's reachable floor (a jump onto a ledge), never on a top found at the target's own height. So a player put
//    on the stand's top rows, a roof or a ledge has no support up there and every state fails until the player is
//    back on a floor it can reach from the ground (before: one 16 m step along the top row promoted the support).
//  - The support is the floor's height, not the feet's (a state 0.69 m above a floor did not lift the support by
//    0.69 m any more), and a state on a floor counts at the floor's height (FLOOR_TOL no longer stacks): no sheer
//    ledge over REACH_M is climbable. A state is on a floor within ON_M above it (the controller snaps the feet onto
//    the floor; a sample on the way up or down a jump is not standing).
//  - The jump arc runs from the latest plausible takeoff: when the state before stood on a floor, the body may have
//    stood there until just before this state, so the takeoff is this state's time less the time a jump takes to
//    reach this height (review N4-5 and Codex 6: after a pause, the arc was dated to the last floor sample and an
//    honest jump at its apex failed). In the air the feet may be at most AIR_REACH_M (a jump's apex plus slack)
//    above the support; only a state on a floor may be REACH_M above it (the step onto a ledge at the apex).
//    Once the arc is spent the body must not be above the support's level (below it, over a floor it can reach, it may
//    have landed on lower rows or steps on the way: hopping down the stand is not a slow fall).
//  - Flying is also bounded by distance: over a floor deeper than REACH_M (a gap), the horizontal distance flown since
//    the last support, at no more than MAX_SPEED, is time the body spent falling; the arc at that time bounds the
//    height whatever the clock says (network delays cannot stretch it). A level flight therefore ends after ~12 m,
//    a landing after it must be lower than the takeoff, and a landing after the time arc is spent may not be higher
//    than LAND_M above the support (review N4-6: five 10.3 m steps flew 51 m and landed 1.73 m higher).
//  - Hover: more than HOVER_M above the support for more than HOVER_MS in all, counted until the body is back within
//    ON_M of it, is a foul (review N4-6: 32 s at +0.69 m / +2.49 m). An interval with one end up there counts at most
//    HOVER_EDGE_MS (an honest jump spends 0.38 s above 0.7 m).
//  - A segment the straight line takes through a solid, after a reporting gap, is not a foul when a path around the
//    solid fits in the time (MAX_SPEED x the gap): the body may have turned around it while no state was sent
//    (review Codex 6: a run around a pillar, sampled at its ends only).
//
// HF6 (docs/hunt/review-hunt-neon-5.md N5-1, N5-6; docs/hunt/review-hunt-codex-7.md B2):
//  - No altitude is carried that the body has not held (N5-1, the "downhill glide": the arc was clamped at the
//    support's level, so a body 0.6..1.95 m above the ground, never standing, kept a support 13 m higher for as long
//    as it liked and popped up a sheer wall below that level). A state above ON_M over the floor under it is in the
//    air, wherever the support was, and its height is bounded by gravity from the last floor it stood on: the jump arc
//    runs on below the support's level (arcAt, no clamp) - (A). The one other way a body can be there is a landing
//    the states did not see (hopping down rows between two states) - (B): then its feet are within a jump (AIR_REACH_M
//    in the air, REACH_M on a ledge) of the highest floor under its path at or below the previous state's feet, as
//    well as within the earlier rule (the support's level, LAND_M on a floor). A floor at the target's height never
//    explains it, so popping up a wall from a glide fails. Unseen landings are air time: in the air on (B) for more
//    than UNSEEN_MS in all until a state stands on a floor is a foul. The support itself moves only on a state on a
//    floor (within ON_M).
//  - The way round a solid after a reporting gap is searched over the corners of the solids near the segment (a
//    visibility graph, A* with each edge sampled when it is first used), so a run round two corners of a building
//    sampled at its ends fits (Codex B2). Waypoints and edges only pass over a floor the body can stand on (no
//    detour out over empty space, N5-6). The search is bounded (DETOUR_PROBES samples per state, DETOUR_RATE per
//    second per connection, DETOUR_MAX_M of path): when the budget ends first, the result is UNSURE, not a foul and
//    not a pass: the caller records it (the report's UNVERIFIED-DETOUR) and the straight line is not explained.
//  - A segment longer than a state can be (LONG_STEP_M: only a reconnect's first step from the holder's place) is a
//    hop, not a path claim: its straight line is not sampled for solids (its rise, fall and end points still are).
//
// HF8 (docs/hunt/review-hunt-neon-7.md N7-1..N7-3, docs/hunt/review-hunt-codex-9.md): every review round found a new
// way round a threshold or a timer, so vertical motion now obeys energy conservation from the last real support (a
// state seen standing within ON_M of a floor):
//  - the body is at most a jump (JUMP_H, plus slack) above that support, and it can be going up at most what a jump
//    from it leaves at its height (vCap: sqrt(JUMP_V^2 - 2 G dh), nothing past the apex); below the support's level it
//    can only be coming down, at least as fast as a fall from there. A drop never resets the jump's clock and never
//    adds upward speed: a body that dropped off a hilltop rises again only off a landing under its path (N7-1: the
//    drop set the takeoff to "now", and rule (D) added up to 1.44 m a state from the previous one, up a 12.6 m wall);
//  - a landing no state saw (one that (B), (D) or the implied landing needs) lowers the support to its floor, the
//    highest that explains the state, never raises it, and resets no air or hover time: only a state seen within ON_M
//    of a floor does (N7-2: bobs at +1.34..1.42 m reset the hover time for 32.5 s). The hover time counts, for each
//    interval, the least time a body can have spent more than HOVER_M up (all of it when it cannot have landed);
//  - falling stays bounded by gravity from the support (FAST-FALL); climbing is still only the floor rising along the
//    way from the support (CLIMB_SLOPE, the reachable floor).
// The detour search (N7-3, Codex 9): what its caps leave untried (corners past the 80 m cap or the node cap, edges past
// the cap) is settled at the end: a clear edge from the part of the graph the search reached to one of them leaves it
// unsure, none is a foul; tight waypoints at the controller's radius (0.34 m); every sample and grid entry is charged
// before it is looked at, so the budget is a ceiling on the work.
import { REACH_M, G, JUMP_V, JUMP_H, FLOOR_TOL, SAMPLE_M, STEP_M, REACH_SLACK } from './geometry.js';
import { MAX_SPEED } from '../../shared/protocol.js';

export const AIR_M = 2.5;            // above the floor: in the air (a running jump down the stand peaks at ~2.7 m for ~0.1 s)
export const AIR_MS = 2000;
export const GROUND_RESET_MS = 1000;
export const ON_M = 0.5;             // this close above the floor: standing on it (the controller snaps the feet onto it)
export const SUPPORT_M = ON_M;
export const UNDER_M = 0.5;          // this far below the terrain: underground (the controller never ends a frame below it)
export const CLIMB_SLOPE = 0.7;      // stairs and stand rows rise 0.55 per metre
export const CLIMB_STEP_M = 0.6;
export const FALL_SLACK_S = 0.5;
export const FALL_SLACK_M = 1.0;
export const ARC_SLACK_S = 0.6;      // network slack on the jump arc's time (a state delayed this much is not a foul)
export const T_APEX = JUMP_V / G;    // 0.31 s
export const AIR_REACH_M = +(JUMP_H + 0.3).toFixed(2); // 1.44: the feet in the air above the support (a jump's apex + slack)
export const LAND_M = 0.3;           // a landing after the arc is spent: at most this above the support
export const HOVER_M = 0.7;
export const HOVER_MS = 1200;
export const HOVER_EDGE_MS = 300;
export const DETOUR_GAP_MS = 150;    // a segment longer in time than this may have gone around a solid
export const DETOUR_SLACK_M = 1.0;
export const DETOUR_OFF_M = 0.5;     // waypoints: this far out from a solid's corner, and ...
export const DETOUR_TIGHT_M = 0.34;  // ... this far: the controller's radius, R in src/player/controller.js (a narrow deck:
                                     // HF7 used 0.36, 2 cm more than the body needs, and a 2.718 m deck failed, Codex 9)
export const DETOUR_MAX_M = 80;      // the longest way round searched (a longer allowance is searched up to this)
export const DETOUR_NODES = 96;      // corners kept per search (the shortest ways round first; more: unsure, HF7)
export const DETOUR_SOLIDS = 300;    // solids near the segment looked at, at most (more: unsure)
export const DETOUR_PROBES = 1500;   // geometry samples per search (one state); a search starts only with all of them
export const DETOUR_RATE = 3000;     // ... refilled per second per connection (and per holder), up to DETOUR_BURST
export const DETOUR_BURST = 6000;
// the server's pools (server/hunt/index.js, HF7 N6-2b): signed-in accounts draw on one, guests on another, and the
// guests of one address on a share of that; a holder (account or guest bag) on its own bucket across its connections
export const DETOUR_ACCOUNT_RATE = 24000;
export const DETOUR_GUEST_RATE = 6000;
export const DETOUR_ADDR_RATE = 3000;
export const DETOUR_POOL_RATE = DETOUR_ACCOUNT_RATE + DETOUR_GUEST_RATE; // every pool together, per second
// the bookkeeping a search does before its samples, in samples: grid entries looked at, corners made, the sort
export const DETOUR_ENTRY_COST = 1 / 16, DETOUR_CORNER_COST = 1 / 4;
/** a bucket of detour samples: `rate` per second, up to `burst` */
export const detourBucket = (rate, burst = rate) => ({ rate, burst, budget: burst, at: null });
/** one pool of detour samples for a whole server (any number of guards; tests, and HF6's single pool) */
export const detourPool = (rate = DETOUR_POOL_RATE) => detourBucket(rate);
const refillBucket = (b, t) => {
  const rate = b.rate ?? DETOUR_POOL_RATE, burst = b.burst ?? rate;
  if (b.at !== null && b.at !== undefined) b.budget = Math.min(burst, b.budget + (rate * Math.max(0, t - b.at)) / 1000);
  b.at = Math.max(b.at ?? t, t);
};
export const UNSEEN_MS = 1200;       // in the air on unseen landings (B) for longer than this in all: a foul
export const LAND_SLACK_S = 0.15;    // network slack on the time an implied landing takes (down to the floor and up)
export const LONG_STEP_M = 30;       // longer than any one state (the mover's burst is 20.5 m): a reconnect's hop
export const GAP_M = 12;             // the level flight the distance arc allows is ~12 m (see gapLimit below)
export { REACH_M };
export const FOUL = { inside: 'INSIDE-SOLID', under: 'UNDERGROUND', rise: 'UNSUPPORTED-RISE', fall: 'FAST-FALL' };

// the highest the feet can be above the support tauS after the apex window began (peak: AIR_REACH_M in the air,
// REACH_M for a state on a floor); below zero once the body must have come down past the support's level (HF6)
const arcAt = (tauS, peak) => (tauS <= T_APEX ? peak : peak - 0.5 * G * (tauS - T_APEX) ** 2);
// the same bound from the horizontal distance flown over a gap: the body needs at least dist / MAX_SPEED for it
const arcDist = (dist, peak) => arcAt(dist / MAX_SPEED, peak);
// the time a jump takes to bring the feet h above the floor (the apex for anything higher)
const tUp = (h) => (h <= 0 ? 0 : h >= JUMP_H ? T_APEX : (JUMP_V - Math.sqrt(JUMP_V * JUMP_V - 2 * G * h)) / G);
// the time a body falling at v (m/s, down) takes to come down h
const tDown = (h, v) => (h <= 0 ? 0 : (-v + Math.sqrt(v * v + 2 * G * h)) / G);
/** the longest level flight over a gap a state on a floor may end (m): arcDist(d, REACH_M) = 0 */
export const gapLimit = () => MAX_SPEED * (T_APEX + Math.sqrt((2 * REACH_M) / G));

export class VerticalGuard {
  /** geo: server/hunt/geometry.js createGeometry() */
  /** geo: server/hunt/geometry.js createGeometry(); pool: detourPool() shared by the server's guards (optional) */
  /** pool: one detourPool() bucket, or a function -> the buckets this connection's searches draw on now, or null when
   * it may not search (server/hunt/index.js: a tab without the scoring lease, a guest beyond its address's cap) */
  constructor(geo, pool = null) { this.geo = geo; this.pool = pool; this.budget = DETOUR_BURST; this.budgetAt = null; this.unsure = 0; this.starved = 0; }

  /**
   * a jump (spawn, teleport, handoff, sign-in, foul): the rules start again from p, the support at the spawn floor
   * under p. resume: a snapshot() of the guard whose path this continues (a reconnect within reach): its support, air
   * and hover time, reachable floor and last state are kept, and the next step() is judged from that last state.
   */
  anchor(t, p, resume = null, opts = null) {
    if (resume?.sup && resume.prev) {
      this.sup = { ...resume.sup }; this.prev = { lift: 0, ...resume.prev, anchor: true };
      this.airMs = resume.airMs || 0; this.groundSince = resume.groundSince ?? null;
      this.dSup = resume.dSup || 0;
      this.reachF = Number.isFinite(resume.reachF) ? resume.reachF : this.sup.floor;
      this.takeoff = Number.isFinite(resume.takeoff) ? resume.takeoff : this.sup.t;
      this.gapRun = resume.gapRun || 0; this.liftMs = resume.liftMs || 0; this.unseenMs = resume.unseenMs || 0;
      this.land = resume.land ? { ...resume.land } : null;
      return;
    }
    const roofF = opts?.allowRoof ? this.geo.floorAt(p.x, p.z, p.y) : null;
    const f = (roofF !== null && p.y - roofF <= ON_M && p.y - roofF >= -UNDER_M && !this.geo.insideAt(p.x, p.z, p.y))
      ? roofF
      : this.geo.groundFloor(p.x, p.z);
    // standing on the anchor surface: a support (a player who spawned or dismounted on a flat roof and stands still is not in the air)
    const onIt = p.y - f <= ON_M && p.y - f >= -UNDER_M && !this.geo.insideAt(p.x, p.z, p.y);
    this.sup = { t, y: f, floor: f };
    this.reachF = f; this.dSup = 0; this.takeoff = t; this.gapRun = 0; this.liftMs = 0; this.unseenMs = 0; this.land = null;
    const above = p.y - this.geo.floorAt(p.x, p.z, p.y);
    this.prev = { t, x: p.x, y: p.y, z: p.z, above, supported: onIt, anchor: true, lift: onIt ? 0 : p.y - f };
    this.airMs = 0;
    this.groundSince = null;
  }

  /** HF8 (review N7-1): the fastest a body with its feet at y can be going up, by energy from the support (m/s; below
   * zero: it must be coming down at least that fast). A jump from the support's floor leaves sqrt(JUMP_V^2 - 2 G dh)
   * at dh above it and nothing past the apex; within ON_M below it the body may have stepped down and jumped; lower,
   * it fell from there. */
  vCap(y) {
    const dh = y - this.sup.y;
    return dh >= -ON_M ? Math.sqrt(Math.max(0, JUMP_V * JUMP_V - 2 * G * Math.max(0, dh))) : -Math.sqrt(2 * G * (-dh - ON_M));
  }

  /** what a reconnect of the same holder resumes (server/hunt/index.js trail) */
  snapshot() {
    if (!this.prev) return null;
    return {
      sup: { ...this.sup }, prev: { ...this.prev, anchor: false }, airMs: this.airMs, groundSince: this.groundSince,
      dSup: this.dSup, reachF: this.reachF, takeoff: this.takeoff, gapRun: this.gapRun, liftMs: this.liftMs,
      unseenMs: this.unseenMs, land: this.land ? { ...this.land } : null,
    };
  }

  // the straight segment a -> b (feet yLo..yHi) passes no solid the body cannot pass, over a floor it can stand on
  // (every ~1 m), within the probe budget `bud` ({left}): true | false | null (budget spent)
  // HF8 (Codex 9, low): each sample is charged as it is taken, so a blocked edge costs what it looked at and the
  // budget bounds the work done, not only what is booked
  clear(ax, az, bx, bz, yLo, yHi, bud) {
    const geo = this.geo;
    const d = Math.hypot(bx - ax, bz - az), st = geo.sampleStep(ax, az, bx, bz), n = Math.ceil(d / st);
    const every = Math.max(1, Math.round(1 / st));
    for (let i = 1; i < n; i++) {
      if (--bud.left < 0) { bud.left = 0; return null; }
      const x = ax + ((bx - ax) * i) / n, z = az + ((bz - az) * i) / n;
      if (geo.blocksAt(x, z, yLo, yHi)) return false;
      if (i % every === 0) { bud.left--; if (geo.floorAt(x, z, yHi) < yLo - REACH_M) return false; }
    }
    return true;
  }
  /**
   * a way round the solids on a -> b (feet yLo..yHi) no longer than len, over the corners of the solids near the
   * segment: true (found), false (there is none: a foul), null (unsure: a candidate way round was left untried).
   * HF7 (review N6-2c, Codex 8): the budget is looked at before any work, and the bookkeeping (grid entries, corners,
   * the sort) is charged to it as it goes; a search the length cap (DETOUR_MAX_M), the node cap or the budget stopped
   * is unsure only when it left a real candidate untried (a corner or an edge within len it did not try), so a wall
   * with no way round over a floor (a sealed box, a full-width wall on a bridge) is a foul whatever the time.
   */
  detour(a, b, yLo, yHi, len, bud) {
    if (!bud || bud.left <= 0) return false;
    const geo = this.geo;
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    if (d === 0 || len <= d) return false;
    if (d >= DETOUR_MAX_M) return null;
    const lenS = Math.min(len, DETOUR_MAX_M);
    // HF8 (review N7-3): what the caps leave untried is kept and settled at the end, not a flag: corners within len
    // past the length cap (lenS) or past the node cap, and edges from a reached corner past the length cap. A way
    // round through them leaves the part of the graph the search reached along one of them, so only those are tried
    // (from every reached corner); a sealed box or a full-width wall on a bridge with some unrelated solid 35 m off
    // is a foul, not unsure.
    const far = [], farEdges = [];
    // the ellipse of points w with |aw| + |wb| <= lenS, and its box
    const e = Math.sqrt(Math.max(0, lenS * lenS - d * d)) / 2;
    const rel = geo.blocks(yLo, yHi);
    // the grid entries looked at stop at the budget (HF8, Codex 9: a ceiling on the work, not an account after it)
    const meter = { n: 0, max: bud.left / DETOUR_ENTRY_COST };
    const sol = geo.solidsIn(Math.min(a.x, b.x) - e, Math.min(a.z, b.z) - e, Math.max(a.x, b.x) + e, Math.max(a.z, b.z) + e, rel, DETOUR_SOLIDS, meter);
    bud.left -= Math.ceil(meter.n * DETOUR_ENTRY_COST);
    if (!sol) return null; // more solids than are looked at, or the budget ended: the way round is not settled
    bud.left -= sol.length;
    if (bud.left <= 0) return null;
    // candidate waypoints: each corner pushed DETOUR_OFF_M and DETOUR_TIGHT_M out along its bisector (a circle:
    // points round it)
    const cand = [];
    // (wx, wz): the waypoint; (tx, tz): the tight one tried only when it is not usable (HF7, Codex 8 B1)
    const via = (wx, wz, tx = null, tz = null) => {
      const L = Math.hypot(wx - a.x, wz - a.z) + Math.hypot(b.x - wx, b.z - wz);
      if (L <= lenS) cand.push([L, wx, wz, tx, tz]); else if (L <= len) far.push([L, wx, wz, tx, tz]);
    };
    for (const s of sol) {
      if (bud.left <= 0) return null;
      if (s.cyl) {
        const [cx, cz, r] = s.cyl;
        const R = r + DETOUR_OFF_M, k = Math.max(8, Math.ceil(Math.PI / Math.acos(Math.min(0.999, r / (R + 0.05)))));
        const Rt = (r + DETOUR_TIGHT_M) / Math.cos(Math.PI / k), Ro = R / Math.cos(Math.PI / k);
        bud.left -= k * DETOUR_CORNER_COST;
        for (let i = 0; i < k; i++) {
          const c = Math.cos((2 * Math.PI * i) / k), sn = Math.sin((2 * Math.PI * i) / k);
          via(cx + Ro * c, cz + Ro * sn, cx + Rt * c, cz + Rt * sn);
        }
        continue;
      }
      const P = s.pts, m = P.length;
      bud.left -= m * DETOUR_CORNER_COST;
      let area = 0;
      for (let i = 0, j = m - 1; i < m; j = i++) area += P[j][0] * P[i][1] - P[i][0] * P[j][1];
      const sg = area > 0 ? 1 : -1; // outward normal of edge (u -> v): sg x (dz, -dx)
      for (let i = 0; i < m; i++) {
        const u = P[(i + m - 1) % m], v = P[i], w = P[(i + 1) % m];
        let n1x = sg * (v[1] - u[1]), n1z = -sg * (v[0] - u[0]), n2x = sg * (w[1] - v[1]), n2z = -sg * (w[0] - v[0]);
        const l1 = Math.hypot(n1x, n1z) || 1, l2 = Math.hypot(n2x, n2z) || 1;
        n1x /= l1; n1z /= l1; n2x /= l2; n2z /= l2;
        let bx = n1x + n2x, bz = n1z + n2z;
        const bl = Math.hypot(bx, bz);
        if (bl < 1e-6) continue;
        bx /= bl; bz /= bl;
        const cosH = Math.max(0.35, bx * n1x + bz * n1z); // keep the corner's edges this far away
        via(v[0] + (bx * DETOUR_OFF_M) / cosH, v[1] + (bz * DETOUR_OFF_M) / cosH, v[0] + (bx * DETOUR_TIGHT_M) / cosH, v[1] + (bz * DETOUR_TIGHT_M) / cosH);
      }
    }
    bud.left -= Math.ceil(((cand.length + far.length) * Math.log2(cand.length + far.length + 1)) / 16);
    if (bud.left <= 0) return cand.length || far.length ? null : false;
    cand.sort((p, q) => p[0] - q[0]);
    const nodes = [{ x: a.x, z: a.z }, { x: b.x, z: b.z }];
    let ci = 0;
    const usable = (wx, wz) => !geo.blocksAt(wx, wz, yLo, yHi) && geo.floorAt(wx, wz, yHi) >= yLo - REACH_M;
    for (; ci < cand.length && nodes.length < DETOUR_NODES + 2; ci++) {
      const [, wx, wz, tx, tz] = cand[ci];
      if ((bud.left -= 2) < 0) return null;
      if (usable(wx, wz)) { nodes.push({ x: wx, z: wz }); continue; }
      if (tx === null || (bud.left -= 2) < 0) continue;
      if (usable(tx, tz)) nodes.push({ x: tx, z: tz });
    }
    for (; ci < cand.length; ci++) far.push(cand[ci]); // corners past the node cap: not looked at
    // A* from a (0) to b (1): an edge is sampled when it is first taken, shortest estimated way first
    const N = nodes.length, done = new Uint8Array(N);
    const dist = (i, j) => Math.hypot(nodes[i].x - nodes[j].x, nodes[i].z - nodes[j].z);
    const heap = [];
    const push = (f, u, v, gv) => { heap.push([f, u, v, gv]); let i = heap.length - 1; while (i > 0) { const pi = (i - 1) >> 1; if (heap[pi][0] <= heap[i][0]) break; [heap[pi], heap[i]] = [heap[i], heap[pi]]; i = pi; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let k = i; if (l < heap.length && heap[l][0] < heap[k][0]) k = l; if (r < heap.length && heap[r][0] < heap[k][0]) k = r; if (k === i) break; [heap[k], heap[i]] = [heap[i], heap[k]]; i = k; } } return top; };
    done[0] = 1;
    bud.left -= N * DETOUR_ENTRY_COST;
    for (let v = 2; v < N; v++) { const f = dist(0, v) + dist(v, 1); if (f <= lenS) push(f, 0, v, dist(0, v)); else if (f <= len) farEdges.push([0, v]); }
    while (heap.length) {
      const [, u, v, gv] = pop();
      if (done[v]) continue;
      if (u === 0 && v === 1) continue; // the straight line is the blocked one
      const c = this.clear(nodes[u].x, nodes[u].z, nodes[v].x, nodes[v].z, yLo, yHi, bud);
      if (c === null) return null; // the budget ended with this edge (and maybe others) untried
      if (!c) continue;
      if (v === 1) return true;
      done[v] = 1;
      bud.left -= N * DETOUR_ENTRY_COST;
      for (let w = 1; w < N; w++) {
        if (done[w]) continue;
        const gw = gv + dist(v, w), f = gw + dist(w, 1);
        if (f <= lenS) push(f, v, w, gw); else if (f <= len) farEdges.push([v, w]);
      }
    }
    // the caps left something: a clear edge out of the reached part to it leaves the way round unsure; none, a foul
    for (const [u, w] of farEdges) {
      if (!done[u] || done[w]) continue;
      const c = this.clear(nodes[u].x, nodes[u].z, nodes[w].x, nodes[w].z, yLo, yHi, bud);
      if (c !== false) return null;
    }
    if (!far.length) return false;
    const reached = [];
    for (let i = 0; i < N; i++) if (done[i]) reached.push(i);
    far.sort((p, q) => p[0] - q[0]);
    for (const [, wx, wz, tx, tz] of far) {
      if ((bud.left -= 2) < 0) return null;
      let q = usable(wx, wz) ? [wx, wz] : null;
      if (!q && tx !== null) { if ((bud.left -= 2) < 0) return null; if (usable(tx, tz)) q = [tx, tz]; }
      if (!q) continue; // no floor there, or inside a solid: no way round through it
      for (const u of reached) {
        const c = this.clear(nodes[u].x, nodes[u].z, q[0], q[1], yLo, yHi, bud);
        if (c !== false) return null;
      }
    }
    return false;
  }
  // the probe budget for one search, or null (no search: the straight line stands): DETOUR_PROBES, when this
  // connection (DETOUR_RATE per second, at most DETOUR_BURST) and every bucket it draws on (this.pool) have that
  // many left; a search never starts on less (HF7, review N6-2: a budget run low on purpose made a sealed wall unsure)
  takeBudget(t) {
    if (this.budgetAt !== null) this.budget = Math.min(DETOUR_BURST, this.budget + (DETOUR_RATE * Math.max(0, t - this.budgetAt)) / 1000);
    this.budgetAt = t;
    const P = typeof this.pool === 'function' ? this.pool() : this.pool ? [this.pool] : [];
    if (P === null) return null;
    let n = Math.min(DETOUR_PROBES, this.budget);
    for (const b of P) { refillBucket(b, t); n = Math.min(n, b.budget); }
    if (n < DETOUR_PROBES) return null;
    return { left: n, start: n, pools: P };
  }
  // the floors under the segment a -> b at or below y (a landing the states did not see could be on one), every
  // SAMPLE_M: {d, n, f: [floor at sample i = 0..n]}; the distance from sample i to b is d x (1 - i / n)
  floorProfile(a, b, y) {
    const d = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(1, Math.ceil(d / (d > 50 ? 0.5 : SAMPLE_M)));
    const f = new Float64Array(n + 1);
    for (let i = 0; i <= n; i++) f[i] = this.geo.floorAt(a.x + ((b.x - a.x) * i) / n, a.z + ((b.z - a.z) * i) / n, y);
    return { d, n, f };
  }
  /**
   * HF7 (review N6-1): the floors of a profile (floorProfile) a body at the previous state (feet y0, going up at most
   * v m/s) can come down on: under the parabola it can fly from there (at least dist / MAX_SPEED for the distance,
   * plus a step onto a ledge and slack), or within a new jump from a floor it can come down on before (its reach
   * falling with the distance flown since). -> Uint8Array, 1 for a floor it can stand on
   */
  reachable(pr, y0, v) {
    const n = pr.n, st = pr.d / n, ok = new Uint8Array(n + 1);
    for (let i = 0; i <= n; i++) {
      const tau = Math.max((st * i) / MAX_SPEED, v / G);
      let top = y0 + v * tau - 0.5 * G * tau * tau + STEP_M + REACH_SLACK;
      for (let k = i - 1; k >= 0 && top < pr.f[i]; k--) if (ok[k]) top = Math.max(top, pr.f[k] + arcDist(st * (i - k), REACH_M));
      ok[i] = pr.f[i] <= top ? 1 : 0;
    }
    return ok;
  }
  /** the highest floor under the segment a -> b at or below y */
  landFloor(a, b, y) { let best = -Infinity; for (const f of this.floorProfile(a, b, y).f) if (f > best) best = f; return best; }

  /**
   * an accepted state. -> {above, floor, rise, arc, fall, foul: null | 'inside' | 'under' | 'rise' | 'fall', solid,
   * gapM, airDt, airMs, airFoul, supported, riseFoul, fallFoul, hoverFoul, liftMs}
   */
  step(t, p) {
    const geo = this.geo;
    if (!this.prev) this.anchor(t, p);
    const prev = this.prev;
    const dt = Math.max(0, t - prev.t);
    const d = Math.hypot(p.x - prev.x, p.z - prev.z);
    const floor = geo.floorAt(p.x, p.z, p.y);
    const above = p.y - floor;
    // (a) the state, the anchor point it starts from, and the segment between them
    let solid = geo.insideAt(p.x, p.z, p.y);
    if (!solid && prev.anchor) solid = geo.insideAt(prev.x, prev.z, prev.y);
    const inPoint = !!solid; // the state (or its anchor point) itself is inside a solid: no sampling or gap explains it
    const yLo = Math.min(prev.y, p.y), yHi = Math.max(prev.y, p.y);
    // the reachable floor, sample by sample from the previous state's (a top more than REACH_M above it is a wall),
    // and the part of the segment over a deep floor, every SAMPLE_M (0.5 m beyond 50 m)
    const n = d > 0 ? Math.ceil(d / (d > 50 ? 0.5 : SAMPLE_M)) : 0;
    let reach = this.reachF, deep = 0;
    for (let i = 1; i <= n; i++) {
      const f = i / n, x = prev.x + (p.x - prev.x) * f, z = prev.z + (p.z - prev.z) * f;
      const [fr, fh] = geo.floors2(x, z, reach + REACH_M - FLOOR_TOL, yHi);
      reach = fr;
      if (fh < yLo - REACH_M) deep += d / n;
    }
    // the solids on the way, finer near a thin one (geometry.sampleStep: no core fits between two samples); a
    // reconnect's hop (longer than any state) is no path claim (HF6)
    const nb = d > 0 && d <= LONG_STEP_M ? Math.ceil(d / geo.sampleStep(prev.x, prev.z, p.x, p.z)) : 0;
    let segSolid = null;
    for (let i = 1; i < nb && !segSolid; i++) segSolid = geo.blocksAt(prev.x + ((p.x - prev.x) * i) / nb, prev.z + ((p.z - prev.z) * i) / nb, yLo, yHi);
    // a solid on the straight line after a reporting gap: no foul if the body can have gone round it in the time;
    // unsure (the search budget ran out): no foul, recorded (HF6)
    // no search (no budget, or a connection that may not search): the straight line stands (HF7, N6-2)
    let unsure = false, probes = 0, starved = false;
    if (segSolid && dt > DETOUR_GAP_MS) {
      const bud = this.takeBudget(t);
      if (!bud) { starved = true; this.starved++; } else {
        const r = this.detour(prev, p, yLo, yHi, (MAX_SPEED * dt) / 1000 + DETOUR_SLACK_M, bud);
        probes = Math.min(bud.start, Math.ceil(bud.start - bud.left));
        this.budget = Math.max(0, this.budget - probes);
        for (const b of bud.pools) b.budget = Math.max(0, b.budget - probes);
        if (r === true) segSolid = null;
        else if (r === null) { segSolid = null; unsure = true; this.unsure++; }
      }
    }
    solid ||= segSolid;
    // (b)
    const under = p.y < geo.terrain(p.x, p.z) - UNDER_M;
    // (c) the rise above the support the reachable floor does not explain, against the jump arc
    this.dSup += d;
    const climb = Math.max(0, Math.min(reach - this.sup.floor, CLIMB_SLOPE * this.dSup + CLIMB_STEP_M));
    const onFloor = above <= ON_M && above >= -FLOOR_TOL - UNDER_M;
    // a state on a floor counts at the floor's height (FLOOR_TOL never adds to a climb)
    const h = onFloor ? Math.max(p.y, floor) : p.y;
    const rise = h - this.sup.y - climb;
    // the latest plausible takeoff: a body that stood on the floor at the previous state may have stood there until
    // just before this one
    // (HF8, N7-1: a step down off the support is no takeoff now: a fall that deep began a jump's apex and the fall
    // before this state)
    if (prev.supported && !onFloor) this.takeoff = Math.max(prev.t, t - (rise >= 0 ? tUp(rise) : T_APEX + tDown(-rise, 0)) * 1000);
    const tau = Math.max(0, (t - this.takeoff) / 1000 - ARC_SLACK_S);
    const gapM = this.gapRun + deep;
    // (A) gravity from the support: the arc runs on below its level (HF6, N5-1)
    const peak = onFloor ? REACH_M : AIR_REACH_M;
    let arc = Math.min(arcAt(tau, peak), arcDist(gapM, peak));
    // (B) a landing the states did not see: within the earlier rule (not above the support's level once the arc is
    // spent, LAND_M on a floor) AND within a jump of a floor under the path at or below the previous state's feet (the
    // body came down onto it from there; never a floor found at the target's height); in the air, it is unseen air
    // time. HF7 (review N6-1): the jump from that floor is bounded by the distance flown after it too (a floor at the
    // start of a 20 m step over a chasm explains nothing at its end), and so is (B2) below by the distance since its
    // landing. HF7 (review N6-4): on a floor no higher than the support's level (plus the climb), the unseen landing
    // starts a new jump: the feet may be up to its peak above the support (a bunny hop whose floor contact fell in a
    // dropped packet), still within a jump of that floor.
    // (B2) the same from a landing the states imply earlier (below): gravity from there
    // the fastest the body can be going up at the previous state: in the air, JUMP_V less gravity since its takeoff
    // (network slack off); the floors under the path it can come down on, at or below the highest it can get (HF7).
    // HF8 (review N7-1): and never more than energy from the support leaves (vCap): a body that left the support's
    // floor with at most JUMP_V is going up at most sqrt(JUMP_V^2 - 2 G (y - sup.y)) at y, not at all past the apex,
    // and below the support's level (less ON_M) it can only be coming down, at least as fast as a fall from there. Only
    // a landing under the path gives it a new jump (below: it lowers the support, never raises it).
    const vUp = prev.supported ? JUMP_V : Math.min(JUMP_V, JUMP_V - G * Math.max(0, (prev.t - this.takeoff) / 1000 - ARC_SLACK_S), this.vCap(prev.y));
    let unseen = false, prof = null, landedB = false;
    const profile = () => {
      if (prof) return prof;
      prof = this.floorProfile(prev, p, prev.y + (!prev.supported && vUp > 0 ? (vUp * vUp) / (2 * G) : 0));
      prof.ok = this.reachable(prof, prev.y, vUp);
      return prof;
    };
    // a floor under the path the body can come down on, from which a jump explains the feet here over the rest of
    // the way (and, when lowF is given, no higher than it): the highest such, {f, rest: the distance from it}, or null
    const takeoffUnder = (pr, lowF = Infinity) => {
      let best = null;
      for (let i = pr.n; i >= 0; i--) {
        const r = pr.d * (1 - i / pr.n);
        if (pr.ok[i] && pr.f[i] <= lowF && (!best || pr.f[i] > best.f) && h - pr.f[i] <= Math.min(peak, arcDist(r, peak))) best = { f: pr.f[i], rest: r };
      }
      return best;
    };
    // HF8: the same on the way to the previous state, on a floor at or below its feet (it came down there and was on
    // its way up again at the previous state: a walk down a slope after the last state on it, then a jump)
    const takeoffBehind = (lowF = Infinity) => {
      if (!Number.isFinite(prev.px)) return null;
      const q = this.floorProfile({ x: prev.px, z: prev.pz }, prev, prev.y);
      let best = null;
      for (let i = 0; i <= q.n; i++) {
        const r = q.d * (1 - i / q.n) + d;
        if (q.f[i] <= lowF && (!best || q.f[i] > best.f) && h - q.f[i] <= Math.min(peak, arcDist(r, peak))) best = { f: q.f[i], rest: r };
      }
      return best;
    };
    // the higher of two landings (the support is lowered to the highest floor that explains the state)
    const higher = (u, v) => (!u ? v : !v ? u : v.f > u.f ? v : u);
    let touch = null; // HF8: the landing the states imply for this one, {f, rest}: it lowers the support
    if (rise > arc) {
      const arcB = Math.min(Math.max(arcAt(tau, peak), onFloor ? LAND_M : 0), arcDist(gapM, peak));
      const arcN = Math.min(peak, arcDist(gapM, peak));
      const lowF = this.sup.floor + climb + ON_M; // a floor at most this high restarts a jump (N6-4)
      if (rise <= Math.max(arcB, arcN)) {
        touch = takeoffUnder(profile(), rise <= arcB ? Infinity : lowF);
        let ok = !!touch;
        if (ok) touch = higher(touch, takeoffBehind(rise <= arcB ? Infinity : lowF));
        if (!ok && this.land && (rise <= arcB || this.land.y <= lowF)) {
          ok = h - this.land.y <= Math.min(arcAt(Math.max(0, (t - this.land.t) / 1000 - ARC_SLACK_S), peak), arcDist((this.land.gap || 0) + deep, peak));
        }
        if (ok) { arc = rise <= arcB ? arcB : arcN; unseen = !onFloor; landedB = true; }
      }
    }
    // (D) the body's own fall (HF7, N6-1: a support carried far above, by a glide down a steep slope, let a body at the
    // slope's foot fly level 16 m over a gap; the arc from the support says nothing about a body far below it). A body
    // in the air at the previous state that has stood on nothing since its takeoff is going up at most JUMP_V less
    // gravity since then (network slack off) and needs at least d / MAX_SPEED for the step: its feet are at most that
    // parabola's top (plus a step onto a ledge on a floor, plus slack). Higher, only a landing under the path explains
    // them: a floor at or below the highest the body got, within a jump of the feet over the rest of the way.
    // HF8 (N7-1): vUp is bounded by energy from the support, so a body below it rises only off a landing, and the
    // landing lowers the support (touch): the next state's energy is counted from that floor, not from the hilltop
    // (before: a drop from a hilltop left 7.4 m/s of rise for 0.9 s, and a step-by-step climb up a 12.6 m wall)
    let fallFoulD = false;
    if (!prev.supported && rise <= arc && !landedB) {
      const tau = Math.max(d / MAX_SPEED, vUp / G);
      const top = prev.y + vUp * tau - 0.5 * G * tau * tau + (onFloor ? STEP_M : 0) + REACH_SLACK;
      if (h > top) {
        touch = higher(takeoffUnder(profile()), takeoffBehind());
        if (touch) unseen = !onFloor; else fallFoulD = true;
      }
    }
    // a landing the states imply: the feet came down to the previous state and go up now (a body in the air only
    // comes down), so in between it stood on a floor under the path at or below the previous feet, at the latest
    // when it had to take off to be here now, within a jump of it over the distance flown since (HF7, N6-1)
    let landNow = false, gapNext = gapM;
    if (!prev.supported && prev.dy < 0 && p.y > prev.y) {
      // on either side of the low point (the state before it, the previous one, this one): the highest floor whose
      // jump explains this state; its distance to this state is the gap flown since
      let f = -Infinity, rest = 0;
      const pr = profile();
      for (let i = 0; i <= pr.n; i++) {
        const r = pr.d * (1 - i / pr.n);
        if (pr.ok[i] && pr.f[i] <= prev.y + FLOOR_TOL && pr.f[i] > f && p.y - pr.f[i] <= Math.min(peak, arcDist(r, peak))) { f = pr.f[i]; rest = r; }
      }
      if (Number.isFinite(prev.px)) {
        const q = this.floorProfile({ x: prev.px, z: prev.pz }, prev, prev.y);
        for (let i = 0; i <= q.n; i++) {
          const r = q.d * (1 - i / q.n) + d;
          if (q.f[i] > f && p.y - q.f[i] <= Math.min(peak, arcDist(r, peak))) { f = q.f[i]; rest = r; }
        }
      }
      if (Number.isFinite(f)) {
        this.land = { t: Math.max(prev.t, t - tUp(p.y - f) * 1000), y: f, gap: rest };
        landNow = true;
        // the body stood on that floor when its low point was within ON_M of it, or when it can have come down to it
        // from the previous state (gravity, from the speed it was falling at) and up to this one in the time (HF7,
        // N6-4: a bunny hop whose floor contact fell in a dropped packet): then the unseen air time and the hover
        // time end there, the jump arc starts again there, and no support higher than that floor survives (HF7,
        // N6-1: a bounce down a slope kept a support from the hilltop while the unseen time went back to zero). A
        // bob in the air (down and up again in less time than a fall and a jump take) is no landing.
        // HF8 (review N7-2): the speed it was falling at is at most what energy from the support allows (a 1 cm
        // drift over 600 ms is no 7.2 m/s fall), and a landing no state saw (more than ON_M above the floor at the
        // low point) lowers the support and restarts the arc but resets no air or hover time: a body that bobs in the
        // air down and up again is still in the air, and only a state that stands within ON_M of a floor ends it.
        const vDown = Math.min(Math.sqrt(2 * G * Math.max(0, this.sup.y + JUMP_H - prev.y)), Math.max(0, -((prev.vy ?? 0) - (G * (prev.dtS ?? 0)) / 2)));
        const seen = prev.y - f <= ON_M;
        const landed = seen || tDown(prev.y - f, vDown) + tUp(p.y - f) <= dt / 1000 + LAND_SLACK_S;
        if (landed) {
          if (seen) { this.unseenMs = 0; this.liftMs = 0; }
          this.takeoff = this.land.t;
          if (f < this.sup.y) { this.sup = { t: prev.t, y: f, floor: f }; this.dSup = 0; gapNext = Math.min(gapM, rest); }
        }
      }
    }
    // HF8: the landing (B) or (D) implies lowers the support to its floor (never raises it), and the arc runs from it
    if (touch && !fallFoulD && touch.f < this.sup.y) {
      const tl = Math.max(prev.t, t - tUp(h - touch.f) * 1000);
      this.sup = { t: prev.t, y: touch.f, floor: touch.f }; this.dSup = 0; this.takeoff = tl;
      this.land = { t: tl, y: touch.f, gap: touch.rest }; landNow = true;
      gapNext = Math.min(gapNext, touch.rest);
    }
    if (unseen) this.unseenMs += dt;
    const unseenFoul = this.unseenMs > UNSEEN_MS;
    // hover: more than HOVER_M above the support, summed until the body is back near it (HF8: above the support as it
    // is after this state's landing, if any)
    const lift = onFloor ? 0 : h - this.sup.y - Math.max(0, Math.min(reach - this.sup.floor, CLIMB_SLOPE * this.dSup + CLIMB_STEP_M));
    // HF8 (N7-2): only a state within ON_M of the support's level ends it (a landing no state saw resets nothing),
    // and an interval counts the least time a body can have spent up there between its two states (before: all of dt,
    // at most HOVER_EDGE_MS with one end below, and any implied landing reset it). Between two states up there a body
    // that did not land stayed up there all the time (an arc is above its chord's lower end); one that landed spent
    // at least the way down to HOVER_M (at the fastest energy from the support allows) and the way up from it with a
    // jump; it can land only if the fall to the floor and the jump up fit in the time (no network slack here: a body
    // held at +0.75 m every 120 ms counted nothing with it). A bob in the air adds up (0.42 s of every 0.52 s at +1.4 m); an honest bunny hop whose floor contact fell in a dropped
    // packet adds what it can have spent up there (0.38 s a hop at most).
    if (lift <= ON_M) this.liftMs = 0;
    else if (lift > HOVER_M || prev.lift > HOVER_M) {
      const v0 = Math.sqrt(2 * G * Math.max(0, JUMP_H - prev.lift));
      const dn = prev.lift > HOVER_M ? tDown(prev.lift - HOVER_M, v0) : 0;
      const up = lift > HOVER_M ? Math.max(0, tUp(lift) - tUp(HOVER_M)) : 0;
      const both = lift > HOVER_M && prev.lift > HOVER_M;
      const canLand = !both || tDown(Math.max(0, prev.lift), v0) + tUp(lift) <= dt / 1000;
      this.liftMs += canLand ? Math.min(dt, both ? Infinity : HOVER_EDGE_MS, (dn + up) * 1000) : dt;
    }
    const hoverFoul = this.liftMs > HOVER_MS;
    const riseFoul = rise > arc || hoverFoul || unseenFoul || fallFoulD;
    const s = (t - this.sup.t) / 1000 + FALL_SLACK_S;
    const fall = this.sup.y - p.y;
    const fallFoul = fall > 0.5 * G * s * s + FALL_SLACK_M;
    const foul = solid ? 'inside' : under ? 'under' : riseFoul ? 'rise' : fallFoul ? 'fall' : null;
    const supported = !foul && onFloor;
    // air time
    const airDt = prev.above > AIR_M || above > AIR_M ? dt : 0;
    this.airMs += airDt;
    if (supported) {
      this.groundSince ??= t;
      if (t - this.groundSince >= GROUND_RESET_MS) this.airMs = 0;
      this.sup = { t, y: floor, floor };
      this.reachF = floor; this.dSup = 0; this.takeoff = t; this.gapRun = 0; this.liftMs = 0; this.unseenMs = 0; this.land = null;
    } else {
      this.groundSince = null;
      this.reachF = reach; this.gapRun = gapNext;
      if (this.land && !landNow) this.land.gap = (this.land.gap || 0) + deep; // flown since that landing (N6-1)
    }
    this.prev = { t, x: p.x, y: p.y, z: p.z, above, supported, anchor: false, lift, dy: p.y - prev.y, px: prev.x, pz: prev.z, vy: dt > 0 ? (p.y - prev.y) / (dt / 1000) : 0, dtS: dt / 1000 };
    return {
      above, floor, rise, arc, fall, foul, solid: solid ? (solid.kind || 'landmark') : null, gapM, supported,
      riseFoul, fallFoul, hoverFoul, liftMs: this.liftMs, reach, airDt, airMs: this.airMs, airFoul: this.airMs > AIR_MS,
      unseen, unseenMs: this.unseenMs, unseenFoul, unsure, starved, probes, fallFoulD, touch: touch ? touch.f : null, inPoint, under,
    };
  }
}
