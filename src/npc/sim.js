// Deterministic campus crowd & wildlife simulation for UNR Simulator.
// Every agent's route, phase, and appearance derives from (NPC_SEED, index, 10-min slot, ctx.renoNow()).
// Real-time local avoidance adds smooth player sidestep and NPC-NPC separation while preserving
// building/water safety.

import {
  NPC_SEED,
  hash32,
  hash01,
  getRenoSeconds,
  getRenoHours,
  pedestrianActivity,
  isClearDaylight,
  angleDiff,
} from './rng.js';
import { samplePolyline, walkableY, isBlocked } from './graph.js';

export const QUALITY_BUDGETS = {
  // cyclists: 0 on every tier. The bike is gone from the game (Can, 2026-12-04): nobody on campus is seen on one.
  // launch: ambient players (server-simulated people, docs/LAUNCH.md) now fill the campus, so the anonymous crowd is
  // smaller (was 190 / 150 / 70; 250 before the M2 review). Wildlife and the tour group are unchanged.
  high:   { total: 140, sitters: 16, tourVisitors: 8, joggers: 8,  cyclists: 0,  scooters: 12, swimDucks: 13, shoreDucks: 5, geese: 12, squirrels: 14 },
  medium: { total: 110, sitters: 10, tourVisitors: 6, joggers: 5,  cyclists: 0,  scooters: 8,  swimDucks: 8,  shoreDucks: 4, geese: 8,  squirrels: 9  },
  low:    { total: 50,  sitters: 4,  tourVisitors: 6, joggers: 2,  cyclists: 0,  scooters: 3,  swimDucks: 4,  shoreDucks: 2, geese: 4,  squirrels: 5  },
};

const VIS_RADIUS = 300;
const VIS_RADIUS_SQ = VIS_RADIUS * VIS_RADIUS;
const SLOT_SECONDS = 600; // 10-minute deterministic route slots

// Realistic Reno campus wardrobe palette (UNR navy/silver + autumn/casual collegiate wear; no logos)
const TOP_PALETTE = [
  0x003366, // UNR Navy
  0xa8aeb5, // Nevada Silver
  0x1d4f82, // Sierra Blue
  0x9a372c, // Campus Brick Red
  0x2c6148, // Tahoe Pine
  0xcf8e2e, // High-Desert Ochre
  0x57436e, // Dusk Plum
  0x2a3038, // Charcoal Hoodie
  0xdcd7cc, // Cream Fleece
  0x4b6b84, // Slate Denim Jacket
  0x8a5236, // Rust Corduroy
  0x3f5e3a, // Olive Parka
  0xb84e3d, // Terracotta Sweater
  0x243b55, // Deep Midnight Pullover
];

const BOT_PALETTE = [
  0x2a384a, // Dark Indigo Jeans
  0x435770, // Mid-Wash Denim
  0x786750, // Warm Khaki
  0x272a30, // Black Joggers/Jeans
  0x444f3e, // Olive Chinos
  0x8d7c65, // Sand Chino
  0x363b45, // Slate Sweatpants
];

const JOGGER_TOPS = [0x1c5994, 0xc74434, 0x2e7a5a, 0xd99b2e, 0xd8dce0, 0x2b313a];
const JOGGER_BOTS = [0x1f2329, 0x2a3340, 0x353b44];

function pickColor(palette, seedA, seedB) {
  return palette[hash32(NPC_SEED, seedA, seedB) % palette.length];
}

function makeStyle(kindSalt, idx, isJogger = false) {
  return {
    top: pickColor(isJogger ? JOGGER_TOPS : TOP_PALETTE, kindSalt + 1, idx),
    bot: pickColor(isJogger ? JOGGER_BOTS : BOT_PALETTE, kindSalt + 2, idx),
    skinIdx: hash32(NPC_SEED, kindSalt + 3, idx) % 6,
    hairIdx: hash32(NPC_SEED, kindSalt + 4, idx) % 7,
    scale: 0.94 + hash01(NPC_SEED, kindSalt + 5, idx) * 0.13,
    phaseOff: hash01(NPC_SEED, kindSalt + 6, idx) * Math.PI * 2,
  };
}

// Reusable scratch objects (zero per-frame allocations)
const _sample = { x: 0, z: 0, dx: 0, dz: -1 };

export class CrowdSimulation {
  constructor(ctx, graph, talkableAnchors = []) {
    this.ctx = ctx;
    this.graph = graph;
    this.waterAt = graph.waterAt;
    this.talkableAnchors = talkableAnchors; // [{ x, z }] stationary anchors walkers avoid
    this.quality = QUALITY_BUDGETS[ctx.quality] ? ctx.quality : 'high';
    this.visibleCount = 0;

    // Pre-allocate pools for each deterministic agent category
    const MAX_WALKERS = 380;
    const MAX_CYCLISTS = 36;
    const MAX_SCOOTERS = 30;
    const MAX_JOGGERS = 10;
    const MAX_TOUR = 9; // 1 guide + 8 visitors

    this.walkers = Array.from({ length: MAX_WALKERS }, (_, i) => ({
      id: i,
      type: 'walker',
      variant: hash32(NPC_SEED, 200, i) % 3, // 0=A, 1=B, 2=C
      style: makeStyle(210, i),
      speed: 1.24 + hash01(NPC_SEED, 220, i) * 0.40,
      slotOffset: hash01(NPC_SEED, 221, i) * SLOT_SECONDS,
      laneOffset: 0.28 + (hash01(NPC_SEED, 222, i) - 0.5) * 0.72,
      rank: i / MAX_WALKERS,
      // Smooth persistent local state
      ox: 0, oz: 0,
      x: 0, y: 0, z: 0,
      heading: 0,
      rotY: 0,
      animPhase: 0,
      animAmp: 0,
      radius: 0.42,
      active: false,
    }));

    this.cyclists = Array.from({ length: MAX_CYCLISTS }, (_, i) => ({
      id: i,
      type: 'cyclist',
      style: makeStyle(310, i),
      speed: 4.1 + hash01(NPC_SEED, 320, i) * 1.4,
      slotOffset: hash01(NPC_SEED, 321, i) * SLOT_SECONDS,
      laneOffset: 0.45 + (hash01(NPC_SEED, 322, i) - 0.5) * 0.5,
      rank: i / MAX_CYCLISTS,
      ox: 0, oz: 0,
      x: 0, y: 0, z: 0,
      heading: 0,
      rotY: 0,
      animPhase: 0,
      animAmp: 1,
      radius: 0.62,
      active: false,
    }));

    this.scooters = Array.from({ length: MAX_SCOOTERS }, (_, i) => ({
      id: i,
      type: 'scooter',
      style: makeStyle(410, i),
      speed: 3.5 + hash01(NPC_SEED, 420, i) * 1.3,
      slotOffset: hash01(NPC_SEED, 421, i) * SLOT_SECONDS,
      laneOffset: 0.38 + (hash01(NPC_SEED, 422, i) - 0.5) * 0.5,
      rank: i / MAX_SCOOTERS,
      ox: 0, oz: 0,
      x: 0, y: 0, z: 0,
      heading: 0,
      rotY: 0,
      animPhase: 0,
      animAmp: 1,
      radius: 0.55,
      active: false,
    }));

    this.joggers = Array.from({ length: MAX_JOGGERS }, (_, i) => ({
      id: i,
      type: 'jogger',
      variant: 2, // athletic build C
      style: makeStyle(510, i, true),
      speed: 2.85 + hash01(NPC_SEED, 520, i) * 0.55,
      loopOffset: i / MAX_JOGGERS,
      laneOffset: 0.35 + (hash01(NPC_SEED, 521, i) - 0.5) * 0.4,
      ox: 0, oz: 0,
      x: 0, y: 0, z: 0,
      heading: 0,
      rotY: 0,
      animPhase: 0,
      animAmp: 1.35,
      radius: 0.45,
      active: false,
    }));

    // Campus tour group: 1 guide (idx 0, navy/gold uniform) + 8 prospective students/guests
    const tourFormOffsets = [
      [0, 0],          // 0: Tour Guide (leading!)
      [-0.85, 2.0],    // 1: Front-left guest
      [0.85, 2.2],     // 2: Front-right guest
      [-1.15, 3.4],    // 3: Mid-left
      [0.10, 3.2],     // 4: Mid-center
      [1.15, 3.6],     // 5: Mid-right
      [-0.80, 4.9],    // 6: Back-left
      [0.75, 5.1],     // 7: Back-right
      [0.0, 6.2],      // 8: Trailing guest
    ];
    this.tour = Array.from({ length: MAX_TOUR }, (_, i) => {
      const style = makeStyle(610, i);
      if (i === 0) {
        // Distinct campus guide look: crisp UNR Navy jacket + silver/cream bottoms
        style.top = 0x003366;
        style.bot = 0x786750;
        style.scale = 1.03;
      }
      return {
        id: i,
        type: 'tour',
        isGuide: i === 0,
        variant: i === 0 ? 0 : (i % 3),
        style,
        latOff: tourFormOffsets[i][0],
        trailOff: tourFormOffsets[i][1],
        ox: 0, oz: 0,
        x: 0, y: 0, z: 0,
        heading: 0,
        rotY: 0,
        animPhase: 0,
        animAmp: 0.85,
        radius: 0.42,
        active: false,
      };
    });

    // Quad lawn sitters (pre-validated positions strictly inside w354410223)
    this.sitters = graph.sitterSpots.map((spot, i) => ({
      id: i,
      type: 'sitter',
      style: makeStyle(710, i),
      x: spot.x,
      y: walkableY(ctx, spot.x, spot.z),
      z: spot.z,
      heading: spot.heading,
      rotY: spot.heading - Math.PI * 0.5,
      animPhase: spot.phase,
      animAmp: 0,
      radius: 0.55,
      active: false,
    }));

    // Wildlife: Swimming ducks, Shore ducks, Canada geese, Quad squirrels
    this.swimDucks = graph.swimDuckLoops.map((poly, i) => ({
      id: i,
      type: 'swimDuck',
      poly,
      speed: 0.48 + hash01(NPC_SEED, 801, i) * 0.34,
      offset: hash01(NPC_SEED, 802, i) * poly.length,
      mallard: (hash32(NPC_SEED, 803, i) % 4) !== 0, // 75% green-head mallard, 25% mottled hen
      scale: 1.08 + hash01(NPC_SEED, 804, i) * 0.24,
      x: 0, y: graph.lake ? graph.lake.waterY - 0.02 : 0, z: 0,
      rotY: 0,
      animPhase: 0,
      animAmp: 0.7,
      active: false,
    }));

    this.shoreDucks = graph.shoreDuckLoops.map((poly, i) => ({
      id: i,
      type: 'shoreDuck',
      poly,
      speed: 0.32 + hash01(NPC_SEED, 821, i) * 0.22,
      offset: hash01(NPC_SEED, 822, i) * poly.length,
      mallard: (hash32(NPC_SEED, 823, i) % 3) !== 0,
      scale: 1.04 + hash01(NPC_SEED, 824, i) * 0.20,
      ox: 0, oz: 0,
      x: 0, y: 0, z: 0,
      rotY: 0,
      animPhase: 0,
      animAmp: 0.6,
      active: false,
    }));

    this.geese = graph.gooseLoops.map((poly, i) => ({
      id: i,
      type: 'goose',
      poly,
      speed: 0.42 + hash01(NPC_SEED, 841, i) * 0.28,
      offset: hash01(NPC_SEED, 842, i) * poly.length,
      scale: 1.08 + hash01(NPC_SEED, 843, i) * 0.22,
      ox: 0, oz: 0,
      x: 0, y: 0, z: 0,
      rotY: 0,
      animPhase: 0,
      animAmp: 0.7,
      active: false,
    }));

    this.squirrels = graph.squirrelLoops.map((poly, i) => ({
      id: i,
      type: 'squirrel',
      poly,
      speed: 2.1 + hash01(NPC_SEED, 861, i) * 0.75,
      offset: hash01(NPC_SEED, 862, i) * poly.length,
      cycleOff: hash01(NPC_SEED, 863, i) * 4.0,
      scale: 1.00 + hash01(NPC_SEED, 864, i) * 0.24,
      foxTone: (hash32(NPC_SEED, 865, i) & 1) === 1,
      ox: 0, oz: 0,
      x: 0, y: 0, z: 0,
      rotY: 0,
      animPhase: 0,
      animAmp: 1.0,
      active: false,
    }));

    // Output buckets filled each frame (zero allocation) for InstancedMeshes
    this.buckets = {
      walkersA: [],
      walkersB: [],
      walkersC: [],
      sitters: [],
      cyclists: [],
      scooters: [],
      ducks: [],
      geese: [],
      squirrels: [],
    };

    // Reusable spatial hash structures for O(N) NPC-NPC separation
    this._sepAgents = [];
    this._sepGrid = new Map();
    this._sepPool = [];
    this._sepPoolIdx = 0;
  }

  setQuality(q) {
    if (QUALITY_BUDGETS[q]) this.quality = q;
  }

  _evalRouteAgent(agent, routes, renoSec, saltBase, fx, fz) {
    if (!routes.length) return false;
    const tShifted = renoSec + agent.slotOffset;
    const slot = Math.floor(tShifted / SLOT_SECONDS);
    const uSec = tShifted - slot * SLOT_SECONDS;

    const routeIdx = hash32(NPC_SEED, saltBase, agent.id, slot) % routes.length;
    const dir = (hash32(NPC_SEED, saltBase + 1, agent.id, slot) & 1) ? 1 : -1;
    const phaseStart = hash01(NPC_SEED, saltBase + 2, agent.id, slot);
    const poly = routes[routeIdx];
    const len = poly.length;
    if (len < 1) return false;

    // Continuous back-and-forth walk along polyline so agents never pop mid-path
    const span = len * 2;
    const travel = ((uSec * agent.speed + phaseStart * span) % span + span) % span;
    const goingFwd = travel <= len;
    const rawD = goingFwd ? travel : span - travel;
    const d = dir > 0 ? rawD : len - rawD;
    const sign = (dir > 0) === goingFwd ? 1 : -1;

    samplePolyline(poly, d, _sample);
    // Cheap distance reject BEFORE collision/water queries
    const dcx = _sample.x - fx, dcz = _sample.z - fz;
    if (dcx * dcx + dcz * dcz > VIS_RADIUS_SQ) return false;

    const vx = _sample.dx * sign;
    const vz = _sample.dz * sign;
    // Right-hand side of travel direction: right = (-vz, vx)
    const rx = -vz, rz = vx;
    const bx = _sample.x + rx * agent.laneOffset;
    const bz = _sample.z + rz * agent.laneOffset;

    // Safety fallback to centerline if lateral lane touches a wall or water
    if (isBlocked(this.ctx, this.waterAt, bx, bz, false)) {
      agent.bx = _sample.x;
      agent.bz = _sample.z;
    } else {
      agent.bx = bx;
      agent.bz = bz;
    }
    agent.vx = vx;
    agent.vz = vz;
    agent.heading = Math.atan2(-vz, vx);
    agent.animPhase = (renoSec * agent.speed * 2.55 + agent.style.phaseOff) % (Math.PI * 200);
    return true;
  }

  _applyPlayerSidestep(agent, px, pz, dt, pushRadius = 1.85, desiredClear = 1.45) {
    const decay = Math.exp(-dt * 3.8);
    agent.ox *= decay;
    agent.oz *= decay;

    const curX = agent.bx + agent.ox;
    const curZ = agent.bz + agent.oz;
    const dx = curX - px;
    const dz = curZ - pz;
    const dist = Math.hypot(dx, dz);

    if (dist < pushRadius && dist > 1e-4) {
      // Steer laterally perpendicular to travel direction (away from player) + gentle radial push
      const vx = agent.vx || Math.cos(agent.heading);
      const vz = agent.vz || -Math.sin(agent.heading);
      const rx = -vz, rz = vx; // right normal
      const side = (dx * rx + dz * rz) >= 0 ? 1 : -1;
      const strength = Math.min(1, (pushRadius - dist) / pushRadius);
      const targetShift = desiredClear * strength;
      const pushX = rx * side * targetShift * 0.78 + (dx / dist) * (desiredClear - dist) * 0.55;
      const pushZ = rz * side * targetShift * 0.78 + (dz / dist) * (desiredClear - dist) * 0.55;
      const blend = 1 - Math.exp(-dt * 12);
      agent.ox += (pushX - agent.ox) * blend;
      agent.oz += (pushZ - agent.oz) * blend;

      // Clamp maximum sidestep offset so nobody leaves the sidewalk into a building
      const mag = Math.hypot(agent.ox, agent.oz);
      if (mag > 2.1) {
        agent.ox = (agent.ox / mag) * 2.1;
        agent.oz = (agent.oz / mag) * 2.1;
      }
    }

    let fx = agent.bx + agent.ox;
    let fz = agent.bz + agent.oz;
    if ((agent.ox * agent.ox + agent.oz * agent.oz) > 0.0004 && isBlocked(this.ctx, this.waterAt, fx, fz, false)) {
      fx = agent.bx;
      fz = agent.bz;
      agent.ox *= 0.25;
      agent.oz *= 0.25;
    }
    agent.x = fx;
    agent.z = fz;
  }

  _resolvePairSeparation(player) {
    const agents = this._sepAgents;
    const n = agents.length;
    if (n < 2 && this.talkableAnchors.length === 0) return;

    const CELL = 2.2;
    const grid = this._sepGrid;
    const pool = this._sepPool;
    const key = (ix, iz) => ix * 100003 + iz;

    for (let iter = 0; iter < 2; iter++) {
      grid.clear();
      this._sepPoolIdx = 0;

      for (let i = 0; i < n; i++) {
        const a = agents[i];
        const k = key(Math.floor(a.x / CELL), Math.floor(a.z / CELL));
        let cell = grid.get(k);
        if (!cell) {
          cell = pool[this._sepPoolIdx] || (pool[this._sepPoolIdx] = []);
          this._sepPoolIdx++;
          cell.length = 0;
          grid.set(k, cell);
        }
        cell.push(a);
      }

      for (let i = 0; i < n; i++) {
        const a = agents[i];
        const aStatic = a.type === 'sitter';
        const ix = Math.floor(a.x / CELL);
        const iz = Math.floor(a.z / CELL);

        // Separate against other active human NPCs
        for (let dxC = -1; dxC <= 1; dxC++) {
          for (let dzC = -1; dzC <= 1; dzC++) {
            const cell = grid.get(key(ix + dxC, iz + dzC));
            if (!cell) continue;
            for (let m = 0; m < cell.length; m++) {
              const b = cell[m];
              if (b === a) continue;
              const minD = a.radius + b.radius + 0.08;
              const dx = a.x - b.x;
              const dz = a.z - b.z;
              const d2 = dx * dx + dz * dz;
              if (d2 >= minD * minD) continue;
              const d = Math.sqrt(d2);
              const nx = d > 1e-4 ? dx / d : Math.cos(a.id * 1.7 + iter);
              const nz = d > 1e-4 ? dz / d : Math.sin(a.id * 1.7 + iter);
              const overlap = (minD - d) * 0.55;
              const bStatic = b.type === 'sitter';

              if (!aStatic) {
                const share = bStatic ? 1.0 : 0.5;
                const tx = a.x + nx * overlap * share;
                const tz = a.z + nz * overlap * share;
                if (!isBlocked(this.ctx, this.waterAt, tx, tz, false)) {
                  a.x = tx; a.z = tz;
                  a.ox = tx - a.bx; a.oz = tz - a.bz;
                }
              }
              if (!bStatic) {
                const share = aStatic ? 1.0 : 0.5;
                const tx = b.x - nx * overlap * share;
                const tz = b.z - nz * overlap * share;
                if (!isBlocked(this.ctx, this.waterAt, tx, tz, false)) {
                  b.x = tx; b.z = tz;
                  b.ox = tx - b.bx; b.oz = tz - b.bz;
                }
              }
            }
          }
        }

        // Keep moving NPCs clear of stationary talkable landmark characters
        if (!aStatic) {
          for (let t = 0; t < this.talkableAnchors.length; t++) {
            const ta = this.talkableAnchors[t];
            const minD = a.radius + 0.65;
            const dx = a.x - ta.x;
            const dz = a.z - ta.z;
            const d2 = dx * dx + dz * dz;
            if (d2 < minD * minD) {
              const d = Math.sqrt(d2) || 1e-4;
              const tx = ta.x + (dx / d) * minD;
              const tz = ta.z + (dz / d) * minD;
              if (!isBlocked(this.ctx, this.waterAt, tx, tz, false)) {
                a.x = tx; a.z = tz;
                a.ox = tx - a.bx; a.oz = tz - a.bz;
              }
            }
          }

          // Final hard clearance against player (never clip through player)
          if (player) {
            const minP = a.radius + 0.72;
            const dx = a.x - player.x;
            const dz = a.z - player.z;
            const d2 = dx * dx + dz * dz;
            if (d2 < minP * minP) {
              const d = Math.sqrt(d2) || 1e-4;
              const tx = player.x + (dx / d) * minP;
              const tz = player.z + (dz / d) * minP;
              if (!isBlocked(this.ctx, this.waterAt, tx, tz, false)) {
                a.x = tx; a.z = tz;
                a.ox = tx - a.bx; a.oz = tz - a.bz;
              }
            }
          }
        }
      }
    }
  }

  /**
   * Advance simulation one step and populate `this.buckets` with visible NPCs within 300 m of focus.
   * Returns total visible NPC count.
   */
  update(dt, camera, player) {
    const safeDt = Math.min(0.05, Math.max(0.001, dt || 0.016));
    const renoSec = getRenoSeconds(this.ctx);
    const hours = getRenoHours(this.ctx);
    const activity = pedestrianActivity(hours);
    const clearDay = isClearDaylight(this.ctx, hours);
    const budget = QUALITY_BUDGETS[this.quality] || QUALITY_BUDGETS.high;

    // Focus for 300m visibility bubble: camera XZ (so fixed-camera screenshots anywhere on campus show local crowd)
    const fx = camera?.position ? camera.position.x : (player?.x ?? 140);
    const fz = camera?.position ? camera.position.z : (player?.z ?? 507);
    const px = player?.x ?? 1e9;
    const pz = player?.z ?? 1e9;

    const B = this.buckets;
    B.walkersA.length = 0;
    B.walkersB.length = 0;
    B.walkersC.length = 0;
    B.sitters.length = 0;
    B.cyclists.length = 0;
    B.scooters.length = 0;
    B.ducks.length = 0;
    B.geese.length = 0;
    B.squirrels.length = 0;
    this._sepAgents.length = 0;

    let totalVis = 0;
    const withinVis = (x, z) => {
      const dx = x - fx, dz = z - fz;
      return dx * dx + dz * dz <= VIS_RADIUS_SQ;
    };

    // -------------------------------------------------------------------------
    // 1. CAMPUS TOUR GROUP (Guide + 6–8 visitors on fixed Quad loop, 08:30–17:30)
    // -------------------------------------------------------------------------
    const tourActive = hours >= 8.5 && hours <= 17.5 && this.graph.tourLoop.length > 10;
    if (tourActive) {
      const poly = this.graph.tourLoop;
      // Cycle: walk 34 s, pause 7 s to narrate landmarks -> 41 s cycle
      // Phase aligned so at 09:54 (?time=9.9) the tour group is strolling visibly along The Quad!
      const tourSpeed = 1.08;
      const cycle = 41.0;
      const cycleIdx = Math.floor(renoSec / cycle);
      const inCycle = renoSec - cycleIdx * cycle;
      const walkTime = Math.min(inCycle, 34.0);
      const isPaused = inCycle > 34.0;
      const baseDist = ((cycleIdx * 34.0 + walkTime) * tourSpeed + 72.0) % poly.length;

      const memberCount = 1 + budget.tourVisitors;
      samplePolyline(poly, baseDist, _sample);
      const guideX = _sample.x, guideZ = _sample.z;
      const guideDx = _sample.dx, guideDz = _sample.dz;

      for (let i = 0; i < memberCount && totalVis < budget.total; i++) {
        const m = this.tour[i];
        const distBack = ((baseDist - m.trailOff) % poly.length + poly.length) % poly.length;
        samplePolyline(poly, distBack, _sample);
        const rx = -_sample.dz, rz = _sample.dx;
        let bx = _sample.x + rx * m.latOff;
        let bz = _sample.z + rz * m.latOff;
        if (isBlocked(this.ctx, this.waterAt, bx, bz, false)) {
          bx = _sample.x; bz = _sample.z;
        }
        if (!withinVis(bx, bz)) continue;
        m.bx = bx; m.bz = bz;
        m.vx = _sample.dx; m.vz = _sample.dz;
        if (isPaused) {
          // Guide turns to face the group; visitors face the guide!
          m.heading = m.isGuide
            ? Math.atan2(guideDz, -guideDx)
            : Math.atan2(-(guideZ - bz), guideX - bx);
          m.animAmp = 0.08; // gentle idle/gesture
          m.animPhase = (renoSec * 1.9 + m.style.phaseOff) % (Math.PI * 200);
        } else {
          m.heading = Math.atan2(-_sample.dz, _sample.dx);
          m.animAmp = 0.85;
          m.animPhase = (renoSec * tourSpeed * 2.6 + m.style.phaseOff) % (Math.PI * 200);
        }
        this._applyPlayerSidestep(m, px, pz, safeDt, 1.85, 1.4);
        this._sepAgents.push(m);
        if (m.variant === 0) B.walkersA.push(m);
        else if (m.variant === 1) B.walkersB.push(m);
        else B.walkersC.push(m);
        totalVis++;
      }
    }

    // -------------------------------------------------------------------------
    // 2. QUAD LAWN SITTERS (daylight + clear weather only!)
    // -------------------------------------------------------------------------
    if (clearDay) {
      const maxSit = Math.min(budget.sitters, this.sitters.length);
      for (let i = 0; i < maxSit && totalVis < budget.total; i++) {
        const s = this.sitters[i];
        if (!withinVis(s.x, s.z)) continue;
        s.animPhase = (renoSec * 1.1 + s.id * 1.37) % (Math.PI * 200);
        this._sepAgents.push(s);
        B.sitters.push(s);
        totalVis++;
      }
    }

    // -------------------------------------------------------------------------
    // 3. JOGGER LOOP (06:00–20:30, lively running cadence)
    // -------------------------------------------------------------------------
    if (hours >= 6.0 && hours <= 20.5 && this.graph.joggerLoop.length > 20) {
      const poly = this.graph.joggerLoop;
      const joggerFactor = (hours >= 6.5 && hours <= 10.5) || (hours >= 16.0 && hours <= 19.0) ? 1.0 : 0.6;
      const count = Math.min(this.joggers.length, Math.max(1, Math.round(budget.joggers * joggerFactor)));
      for (let i = 0; i < count && totalVis < budget.total; i++) {
        const j = this.joggers[i];
        const d = ((renoSec * j.speed + j.loopOffset * poly.length) % poly.length + poly.length) % poly.length;
        samplePolyline(poly, d, _sample);
        const rx = -_sample.dz, rz = _sample.dx;
        let bx = _sample.x + rx * j.laneOffset;
        let bz = _sample.z + rz * j.laneOffset;
        if (isBlocked(this.ctx, this.waterAt, bx, bz, false)) { bx = _sample.x; bz = _sample.z; }
        if (!withinVis(bx, bz)) continue;
        j.bx = bx; j.bz = bz;
        j.vx = _sample.dx; j.vz = _sample.dz;
        j.heading = Math.atan2(-_sample.dz, _sample.dx);
        j.animPhase = (renoSec * j.speed * 2.75 + j.style.phaseOff) % (Math.PI * 200);
        j.animAmp = 1.42;
        this._applyPlayerSidestep(j, px, pz, safeDt, 2.0, 1.5);
        this._sepAgents.push(j);
        B.walkersC.push(j);
        totalVis++;
      }
    }

    // -------------------------------------------------------------------------
    // 4. WILDLIFE: DUCKS (water + shore), CANADA GEESE (shore), SQUIRRELS (Quad)
    // -------------------------------------------------------------------------
    // Swimming ducks on Manzanita Lake (allowed in water; quiet slow drift at night)
    const isNight = hours < 6.0 || hours >= 21.0;
    const maxSwimDucks = Math.min(budget.swimDucks, this.swimDucks.length);
    for (let i = 0; i < maxSwimDucks && totalVis < budget.total; i++) {
      const dck = this.swimDucks[i];
      const spd = isNight ? dck.speed * 0.18 : dck.speed;
      const d = ((renoSec * spd + dck.offset) % dck.poly.length + dck.poly.length) % dck.poly.length;
      samplePolyline(dck.poly, d, _sample);
      if (!withinVis(_sample.x, _sample.z)) continue;
      dck.x = _sample.x;
      dck.z = _sample.z;
      dck.y = this.graph.lake ? this.graph.lake.waterY - 0.02 : walkableY(this.ctx, dck.x, dck.z);
      dck.rotY = Math.atan2(-_sample.dx, -_sample.dz);
      dck.animPhase = (renoSec * (isNight ? 0.9 : 3.2) + dck.id * 1.1) % (Math.PI * 200);
      dck.animAmp = isNight ? 0.2 : 0.75;
      B.ducks.push(dck);
      totalVis++;
    }

    // Shore ducks & Canada geese around Manzanita Lake (daylight, strictly on land!)
    if (!isNight) {
      const maxShoreDucks = Math.min(budget.shoreDucks, this.shoreDucks.length);
      for (let i = 0; i < maxShoreDucks && totalVis < budget.total; i++) {
        const dck = this.shoreDucks[i];
        const d = ((renoSec * dck.speed + dck.offset) % dck.poly.length + dck.poly.length) % dck.poly.length;
        samplePolyline(dck.poly, d, _sample);
        if (!withinVis(_sample.x, _sample.z)) continue;
        dck.bx = _sample.x; dck.bz = _sample.z;
        dck.vx = _sample.dx; dck.vz = _sample.dz;
        dck.heading = Math.atan2(-_sample.dz, _sample.dx);
        this._applyPlayerSidestep(dck, px, pz, safeDt, 2.2, 1.5);
        dck.y = walkableY(this.ctx, dck.x, dck.z);
        dck.rotY = Math.atan2(-_sample.dx, -_sample.dz);
        dck.animPhase = (renoSec * 4.5 + dck.id * 1.4) % (Math.PI * 200);
        dck.animAmp = 0.85;
        B.ducks.push(dck);
        totalVis++;
      }

      const maxGeese = Math.min(budget.geese, this.geese.length);
      for (let i = 0; i < maxGeese && totalVis < budget.total; i++) {
        const g = this.geese[i];
        const d = ((renoSec * g.speed + g.offset) % g.poly.length + g.poly.length) % g.poly.length;
        samplePolyline(g.poly, d, _sample);
        if (!withinVis(_sample.x, _sample.z)) continue;
        g.bx = _sample.x; g.bz = _sample.z;
        g.vx = _sample.dx; g.vz = _sample.dz;
        g.heading = Math.atan2(-_sample.dz, _sample.dx);
        this._applyPlayerSidestep(g, px, pz, safeDt, 2.5, 1.7);
        g.y = walkableY(this.ctx, g.x, g.z);
        g.rotY = Math.atan2(-_sample.dx, -_sample.dz);
        g.animPhase = (renoSec * 3.8 + g.id * 1.7) % (Math.PI * 200);
        g.animAmp = 0.85;
        B.geese.push(g);
        totalVis++;
      }
    }

    // Squirrels on The Quad (06:30–19:30, stop-and-go scurries)
    if (hours >= 6.5 && hours <= 19.5) {
      const maxSq = Math.min(budget.squirrels, this.squirrels.length);
      for (let i = 0; i < maxSq && totalVis < budget.total; i++) {
        const sq = this.squirrels[i];
        // Stop-and-go cycle: 1.7s scurry + 1.9s pause/forage = 3.6s cycle
        const cyc = 3.6;
        const t = renoSec + sq.cycleOff;
        const cIdx = Math.floor(t / cyc);
        const rem = t - cIdx * cyc;
        const moving = rem < 1.7;
        const activeSec = cIdx * 1.7 + Math.min(rem, 1.7);
        const d = ((activeSec * sq.speed + sq.offset) % sq.poly.length + sq.poly.length) % sq.poly.length;
        samplePolyline(sq.poly, d, _sample);
        if (!withinVis(_sample.x, _sample.z)) continue;
        sq.bx = _sample.x; sq.bz = _sample.z;
        sq.vx = _sample.dx; sq.vz = _sample.dz;
        sq.heading = Math.atan2(-_sample.dz, _sample.dx);
        this._applyPlayerSidestep(sq, px, pz, safeDt, 2.8, 1.8);
        sq.y = walkableY(this.ctx, sq.x, sq.z);
        sq.rotY = Math.atan2(-_sample.dx, -_sample.dz);
        sq.animPhase = (renoSec * (moving ? 14.0 : 3.0) + sq.id * 2.1) % (Math.PI * 200);
        sq.animAmp = moving ? 1.0 : 0.15;
        B.squirrels.push(sq);
        totalVis++;
      }
    }

    // -------------------------------------------------------------------------
    // 5. CYCLISTS & SCOOTER RIDERS (scaled by activity, very sparse at night)
    // -------------------------------------------------------------------------
    const wheelActivity = isNight ? activity * 0.35 : activity;
    const maxCyc = Math.round(budget.cyclists * wheelActivity);
    let cycAdded = 0;
    for (let i = 0; i < this.cyclists.length && cycAdded < maxCyc && totalVis < budget.total; i++) {
      const c = this.cyclists[i];
      if (c.rank > wheelActivity + 0.02) continue;
      if (!this._evalRouteAgent(c, this.graph.bikeRoutes, renoSec, 300, fx, fz)) continue;
      this._applyPlayerSidestep(c, px, pz, safeDt, 2.3, 1.65);
      c.animPhase = (renoSec * c.speed * 1.9 + c.style.phaseOff) % (Math.PI * 200);
      c.animAmp = 1.0;
      this._sepAgents.push(c);
      B.cyclists.push(c);
      cycAdded++;
      totalVis++;
    }

    const maxScoot = Math.round(budget.scooters * wheelActivity);
    let scootAdded = 0;
    for (let i = 0; i < this.scooters.length && scootAdded < maxScoot && totalVis < budget.total; i++) {
      const s = this.scooters[i];
      if (s.rank > wheelActivity + 0.02) continue;
      if (!this._evalRouteAgent(s, this.graph.bikeRoutes, renoSec, 400, fx, fz)) continue;
      this._applyPlayerSidestep(s, px, pz, safeDt, 2.2, 1.55);
      s.animPhase = (renoSec * s.speed * 2.2 + s.style.phaseOff) % (Math.PI * 200);
      s.animAmp = 1.0;
      this._sepAgents.push(s);
      B.scooters.push(s);
      scootAdded++;
      totalVis++;
    }

    // -------------------------------------------------------------------------
    // 6. FOOTPATH WALKERS (deterministic from seed + walker index + 10-min slot)
    // -------------------------------------------------------------------------
    // Scale walker cap cleanly by activity so pre-hour rush (xx:50..xx:59) is unmistakably
    // denser than mid-hour periods and night traffic is thin.
    const walkerSlotCap = Math.max(0, budget.total - totalVis);
    const maxWalkersNow = Math.round(walkerSlotCap * activity);
    let walkersAdded = 0;
    for (let i = 0; i < this.walkers.length && walkersAdded < maxWalkersNow && totalVis < budget.total; i++) {
      const w = this.walkers[i];
      if (w.rank >= activity) break; // sorted by rank 0..1 -> deterministic active prefix!
      if (!this._evalRouteAgent(w, this.graph.walkRoutes, renoSec, 100, fx, fz)) continue;
      this._applyPlayerSidestep(w, px, pz, safeDt, 1.85, 1.42);
      w.animAmp = 0.95 + (w.speed - 1.24) * 0.65;
      this._sepAgents.push(w);
      if (w.variant === 0) B.walkersA.push(w);
      else if (w.variant === 1) B.walkersB.push(w);
      else B.walkersC.push(w);
      walkersAdded++;
      totalVis++;
    }

    // -------------------------------------------------------------------------
    // 7. NPC-NPC SEPARATION + GROUND Y + SMOOTH ORIENTATION
    // -------------------------------------------------------------------------
    this._resolvePairSeparation(player);

    for (let i = 0; i < this._sepAgents.length; i++) {
      const a = this._sepAgents[i];
      if (a.type !== 'sitter') {
        a.y = walkableY(this.ctx, a.x, a.z);
        // Smoothly steer visual yaw toward effective velocity / heading
        const targetRotY = a.heading - Math.PI * 0.5;
        if (!a._rotInit) {
          a.rotY = targetRotY;
          a._rotInit = true;
        } else {
          a.rotY += angleDiff(targetRotY, a.rotY) * (1 - Math.exp(-safeDt * 12));
        }
      }
    }

    this.visibleCount = totalVis;
    return totalVis;
  }
}
