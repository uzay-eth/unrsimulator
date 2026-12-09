// Pure broom flight model (no THREE, no DOM; directly testable in Node against real campus data).
// Coordinate frame matches src/player/controller.js: heading 0 = east (+x), PI/2 = north (-z).
import { WORLD, MAX_SPEED } from '../../shared/protocol.js';
import { broomPitchClimb } from '../player/turn.js';
import { MAX_LEVEL, accelMul as accelMulOf, speedMul as speedMulOf } from '../../shared/broom.js';

export const FLY = Object.freeze({
  CRUISE_SPEED: 11.2,      // ~25.05 mph cruising airspeed (m/s)
  DASH_SPEED: 16.5,        // ~36.9 mph faster dash (m/s, strictly < MAX_SPEED = 18)
  MAX_H_SPEED: 17.4,       // absolute horizontal speed cap incl. steep dive bonus (< MAX_SPEED)
  CLIMB_SPEED: 9.5,        // sustained climb rate (m/s)
  DIVE_SPEED: 13.5,        // sustained dive rate (m/s)
  CEILING_AGL: 150,        // ceiling above local ground (m)
  CEILING_ABS: WORLD.maxY - 2, // 298 m, strictly inside WORLD.maxY (300 m)
  CEILING_SOFT: 10,        // smooth climb taper band below ceiling (m)
  TAKEOFF_LIFT: 1.75,      // buoyant kickoff hover height on mount (m)
  TAKEOFF_DUR: 0.52,       // seconds of kickoff lift envelope
  RADIUS: 0.42,            // horizontal collision clearance radius (m)
  BODY_H: 1.65,            // vertical body height for ceiling/wall checks (m)
  STEP_UP: 0.08,           // tiny foot tolerance; never steps up walls while flying
  ROOF_SNAP: 0.45,         // vertical roof landing catch window (m)
  WATER_CLEAR: 0.55,       // skim cushion above water surface while flying (m)
  SUBSTEP_MAX: 0.30,       // max displacement per collision substep (m)
  MAX_BANK: 0.72,          // max visual bank roll in turns (rad, ~41 deg)
  MAX_PITCH_UP: 0.48,      // max visual nose-up climb pitch (rad)
  MAX_PITCH_DOWN: -0.54,   // max visual nose-down dive pitch (rad)
  MPS_TO_MPH: 2.23693629,
});

// Sanity guard: broom horizontal speed must stay safely below protocol MAX_SPEED
if (FLY.MAX_H_SPEED >= MAX_SPEED) {
  throw new Error(`FLY.MAX_H_SPEED (${FLY.MAX_H_SPEED}) must be < protocol MAX_SPEED (${MAX_SPEED})`);
}

// Broom Master: the most an upgraded broom adds (shared/broom.js, +9). Dash at that level must still fit under the cap.
export const MAX_SPEED_MUL = speedMulOf(MAX_LEVEL);
export const MAX_ACCEL_MUL = accelMulOf(MAX_LEVEL);
if (FLY.DASH_SPEED * MAX_SPEED_MUL > FLY.MAX_H_SPEED) {
  throw new Error(`FLY.DASH_SPEED x ${MAX_SPEED_MUL} must be <= FLY.MAX_H_SPEED (${FLY.MAX_H_SPEED})`);
}

export function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** While a right-drag is turning the camera, the broom faces that same yaw. A click with no drag leaves heading alone. */
export function faceCameraYaw(heading, yaw, dragLook) {
  if (!dragLook || !Number.isFinite(yaw)) return heading;
  return wrapAngle(yaw);
}

/** During that drag the flight camera looks along the orbit. Otherwise it looks along the broom's nose. */
export function flightLookYaw(followYaw, heading, dragLook) {
  return dragLook && Number.isFinite(followYaw) ? followYaw : heading;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function damp(cur, target, rate, dt) {
  return target + (cur - target) * Math.exp(-rate * dt);
}

/**
 * Create a fresh mutable broom flight state.
 */
export function createFlightState() {
  return {
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    heading: Math.PI / 2,
    speed: 0,
    airSpeed: 0,
    turnRate: 0,
    bank: 0,
    pitch: 0,
    grounded: true,
    dashing: false,
    takeoffT: 0,
    takeoffTargetY: 0,
    flightTime: 0,
    agl: 0,
    ceilingY: FLY.CEILING_AGL,
  };
}

/**
 * Check if any solid collider contains (x, z) inside the vertical band [y0, y1].
 */
export function solidInBand(col, x, z, y0, y1) {
  if (!col) return false;
  if (col.solidAt(x, y0, z)) return true;
  if (col.solidAt(x, (y0 + y1) * 0.5, z)) return true;
  if (col.solidAt(x, y1, z)) return true;
  return false;
}

/**
 * Find the highest collider top strictly under (x, z) at or below maxY,
 * combined with terrain height (and optional water skim cushion while airborne).
 */
export function supportFloorAt(x, z, maxY, ctx, col, { flyingOverWater = true } = {}) {
  const terrainY = ctx.heightAt(x, z);
  const waterY = flyingOverWater && ctx.waterAt?.(x, z) ? terrainY + FLY.WATER_CLEAR : terrainY;
  const roofY = col ? col.topUnder(x, z, maxY) : -Infinity;
  return Math.max(terrainY, waterY, roofY);
}

/**
 * Compute the allowed flight ceiling at (x, z): 150 m above local terrain,
 * strictly within protocol WORLD.maxY.
 */
export function ceilingAt(x, z, ctx) {
  return Math.min(ctx.heightAt(x, z) + FLY.CEILING_AGL, FLY.CEILING_ABS);
}

/**
 * Find the lowest overhead collider underside blocking upward travel from yHeadPrev to yHeadNext.
 */
function overheadCap(col, x, z, yHeadPrev, yHeadNext) {
  if (!col || yHeadNext <= yHeadPrev) return Infinity;
  let cap = Infinity;
  for (const c of col.near(x, z, FLY.RADIUS)) {
    if (c.y0 < yHeadPrev - 0.12 || c.y0 > yHeadNext + 0.05) continue;
    if (x + FLY.RADIUS < c.bb[0] || x - FLY.RADIUS > c.bb[2] || z + FLY.RADIUS < c.bb[1] || z - FLY.RADIUS > c.bb[3]) continue;
    // Check center point and radius clearance
    const inside = col.solidAt(x, (c.y0 + c.y1) * 0.5, z);
    if (inside && c.y0 < cap) cap = c.y0;
  }
  return cap;
}

/**
 * Initialize broom flight from a player controller's current pose, applying a buoyant takeoff lift.
 */
export function startFlight(state, player, ctx, col) {
  state.x = player.x;
  state.z = player.z;
  const terrainY = ctx.heightAt(state.x, state.z);
  const floorY = supportFloorAt(state.x, state.z, player.y + FLY.ROOF_SNAP, ctx, col, { flyingOverWater: true });
  state.y = Math.max(player.y, floorY);
  state.heading = Number.isFinite(player.heading) ? player.heading : Math.PI / 2;

  const carrySpeed = Math.min(FLY.CRUISE_SPEED, Math.max(0, Number(player.speed) || 0));
  state.airSpeed = carrySpeed;
  state.vx = Math.cos(state.heading) * carrySpeed;
  state.vz = -Math.sin(state.heading) * carrySpeed;
  state.speed = carrySpeed;

  const ceilY = ceilingAt(state.x, state.z, ctx);
  let targetY = Math.min(state.y + FLY.TAKEOFF_LIFT, ceilY);
  const headCap = overheadCap(col, state.x, state.z, state.y + FLY.BODY_H, targetY + FLY.BODY_H);
  if (headCap < Infinity) {
    targetY = Math.max(state.y, Math.min(targetY, headCap - FLY.BODY_H - 0.08));
  }

  state.takeoffTargetY = targetY;
  const hasLiftRoom = targetY - state.y > 0.15;
  state.takeoffT = hasLiftRoom ? FLY.TAKEOFF_DUR : 0;
  state.vy = hasLiftRoom ? Math.max(3.6, (targetY - state.y) * 3.4) : 0;
  state.grounded = !hasLiftRoom;
  state.dashing = false;
  state.turnRate = 0;
  state.bank = 0;
  state.pitch = hasLiftRoom ? 0.14 : 0;
  state.flightTime = 0;
  state.agl = Math.max(0, state.y - terrainY);
  state.ceilingY = ceilY;
  return state;
}

/**
 * Step broom flight physics forward by dt seconds.
 * controls: { moveX, moveY, analog, climb, dive, dash }
 */
export function stepFlight(state, rawDt, controls, camYaw, ctx, col) {
  const dt = clamp(Number(rawDt) || 0, 0, 0.05);
  if (dt <= 0) return state;

  state.flightTime += dt;
  const h0 = state.heading;

  const moveX = Number(controls?.moveX) || 0;
  const moveY = Number(controls?.moveY) || 0;
  const rawAnalog = controls?.analog !== undefined ? Number(controls.analog) : Math.hypot(moveX, moveY);
  const analog = clamp(rawAnalog, 0, 1);
  const climb = Boolean(controls?.climb);
  const dive = Boolean(controls?.dive);
  const dash = Boolean(controls?.dash);

  // World-space movement intent from camera yaw (matches src/player/controller.js)
  const fx = Math.cos(camYaw);
  const fz = -Math.sin(camYaw);
  const rx = Math.sin(camYaw);
  const rz = Math.cos(camYaw);
  let ix = fx * moveY + rx * moveX;
  let iz = fz * moveY + rz * moveX;
  const il = Math.hypot(ix, iz);
  if (il > 1e-3) {
    ix /= il;
    iz /= il;
  }

  // ---- Horizontal speed & steering (eased acceleration, carving turns) ----
  // Broom Master (shared/broom.js): an upgraded broom's small top-speed and acceleration gains. Both are 1 for a plain
  // broom and when the caller passes none, and then every number below is exactly what it was. The gain is clamped
  // here to the most the rules give (+9) and to the same hard cap as everything else (FLY.MAX_H_SPEED, below the
  // server's budget), whatever is passed.
  const speedMul = clamp(Number(controls?.speedMul) || 1, 1, MAX_SPEED_MUL);
  const accelMul = clamp(Number(controls?.accelMul) || 1, 1, MAX_ACCEL_MUL);
  const topSpeed = Math.min(FLY.MAX_H_SPEED, (dash ? FLY.DASH_SPEED : FLY.CRUISE_SPEED) * speedMul);
  if (il > 1e-3 && analog > 0.04) {
    const want = Math.atan2(-iz, ix);
    const diff = wrapAngle(want - state.heading);
    const turnRateMax = 1.45 + 2.0 / (1 + state.airSpeed * 0.22);
    const stepH = clamp(diff, -turnRateMax * dt, turnRateMax * dt);
    state.heading = wrapAngle(state.heading + stepH);

    const facing = Math.cos(diff);
    let targetSpeed = topSpeed * analog * Math.max(0, facing);
    // Subtle dive airspeed boost when sweeping downward, strictly below MAX_SPEED
    if (state.vy < -2.5 && facing > 0.45 && !state.grounded) {
      const diveFrac = clamp((-state.vy - 2.5) / (FLY.DIVE_SPEED - 2.5), 0, 1);
      targetSpeed = Math.min(FLY.MAX_H_SPEED, targetSpeed + diveFrac * 0.9 * analog);
    }

    if (facing < -0.3) {
      // Pulling back brakes smoothly to hover so lining up roof landings feels effortless
      state.airSpeed = damp(state.airSpeed, 0, 6.2, dt);
    } else if (targetSpeed > state.airSpeed) {
      const accelRate = (dash ? 4.2 : 3.2) * accelMul;
      state.airSpeed = damp(state.airSpeed, targetSpeed, accelRate, dt);
    } else {
      state.airSpeed = damp(state.airSpeed, targetSpeed, 3.0, dt);
    }
  } else {
    // Graceful coast to hover (faster settle when grounded on a roof/lawn)
    const dragRate = state.grounded ? 5.8 : 2.3;
    state.airSpeed = damp(state.airSpeed, 0, dragRate, dt);
    if (state.airSpeed < 0.04) state.airSpeed = 0;
  }

  state.airSpeed = clamp(state.airSpeed, 0, FLY.MAX_H_SPEED);
  state.vx = Math.cos(state.heading) * state.airSpeed;
  state.vz = -Math.sin(state.heading) * state.airSpeed;

  // ---- Vertical motion (takeoff lift, climb, dive, soft ceiling & touchdown cushion) ----
  const ceilNow = ceilingAt(state.x, state.z, ctx);
  const floorNear = supportFloorAt(state.x, state.z, state.y + FLY.ROOF_SNAP, ctx, col, { flyingOverWater: true });
  const distToFloor = Math.max(0, state.y - floorNear);

  if (climb && !dive) {
    state.takeoffT = 0;
    const headroom = Math.max(0, ceilNow - state.y);
    const climbTarget = headroom < FLY.CEILING_SOFT
      ? FLY.CLIMB_SPEED * (headroom / FLY.CEILING_SOFT)
      : FLY.CLIMB_SPEED;
    state.vy = damp(state.vy, climbTarget, 6.4, dt);
    state.grounded = false;
  } else if (dive && !climb) {
    state.takeoffT = 0;
    // Soft landing flare in the last 2.4 m above ground/roof so landings never feel harsh
    const flare = distToFloor < 2.4 ? 0.35 + 0.65 * (distToFloor / 2.4) : 1;
    state.vy = damp(state.vy, -FLY.DIVE_SPEED * flare, 6.8, dt);
  } else if (state.takeoffT > 0) {
    state.takeoffT = Math.max(0, state.takeoffT - dt);
    const rem = state.takeoffTargetY - state.y;
    const liftV = rem > 0.03 ? clamp(rem * 5.2, 0, 6.0) : 0;
    state.vy = damp(state.vy, liftV, 8.5, dt);
  } else if (controls?.mouseAlt && moveY > 0.15 && !state.grounded && Number.isFinite(controls.camPitch)) {
    let seek = broomPitchClimb(controls.camPitch, FLY.CLIMB_SPEED, FLY.DIVE_SPEED, controls.pitchRest);
    if (seek > 0) {
      const headroom = Math.max(0, ceilNow - state.y);
      if (headroom < FLY.CEILING_SOFT) seek *= headroom / FLY.CEILING_SOFT;
      state.grounded = false;
    } else if (seek < 0 && distToFloor < 2.4) {
      seek *= 0.35 + 0.65 * (distToFloor / 2.4);
    }
    state.vy = damp(state.vy, seek, 5.5, dt);
  } else {
    state.vy = damp(state.vy, 0, 6.2, dt);
    if (Math.abs(state.vy) < 0.02) state.vy = 0;
  }

  // ---- Substepped 3D integration & collision ----
  const bounds = ctx.world?.meta?.bounds || WORLD;
  const minX = bounds.minX + 3;
  const maxX = bounds.maxX - 3;
  const minZ = bounds.minZ + 3;
  const maxZ = bounds.maxZ - 3;

  const totalH = Math.hypot(state.vx * dt, state.vz * dt);
  const totalV = Math.abs(state.vy * dt);
  const steps = Math.min(10, Math.max(1, Math.ceil(Math.max(totalH, totalV) / FLY.SUBSTEP_MAX)));
  const sdt = dt / steps;

  let hitWall = false;
  let landed = false;

  for (let s = 0; s < steps; s++) {
    const ox = state.x;
    const oy = state.y;
    const oz = state.z;

    // 1. Horizontal step + wall collision at current altitude band
    let nx = clamp(ox + state.vx * sdt, minX, maxX);
    let nz = clamp(oz + state.vz * sdt, minZ, maxZ);

    if (col) {
      const res = col.resolve(nx, nz, FLY.RADIUS, oy + FLY.STEP_UP, oy + FLY.BODY_H);
      nx = clamp(res.x, minX, maxX);
      nz = clamp(res.z, minZ, maxZ);
      if (res.hit) {
        hitWall = true;
        const px = nx - (ox + state.vx * sdt);
        const pz = nz - (oz + state.vz * sdt);
        const pl = Math.hypot(px, pz);
        if (pl > 1e-5) {
          const ux = px / pl;
          const uz = pz / pl;
          const vn = state.vx * ux + state.vz * uz;
          if (vn < 0) {
            state.vx -= vn * ux;
            state.vz -= vn * uz;
          }
          state.airSpeed = Math.hypot(state.vx, state.vz) * 0.86;
          state.vx = Math.cos(state.heading) * state.airSpeed * 0.35 + state.vx * 0.65;
          state.vz = -Math.sin(state.heading) * state.airSpeed * 0.35 + state.vz * 0.65;
        }
      }
      // Defense-in-depth: never accept a horizontal position inside a solid at current height
      if (solidInBand(col, nx, nz, oy + FLY.STEP_UP, oy + FLY.BODY_H)) {
        nx = ox;
        nz = oz;
        state.vx = 0;
        state.vz = 0;
        state.airSpeed = 0;
        hitWall = true;
      }
    }

    // 2. Vertical step + roof landing + terrain floor + overhead & ceiling clamps
    let ny = oy + state.vy * sdt;

    // Overhead solid check when climbing
    if (col && ny > oy) {
      const oCap = overheadCap(col, nx, nz, oy + FLY.BODY_H, ny + FLY.BODY_H);
      if (oCap < Infinity) {
        ny = Math.min(ny, oCap - FLY.BODY_H - 0.06);
        if (state.vy > 0) state.vy = 0;
        state.takeoffT = 0;
      }
    }

    // Floor & flat-roof landing check (terrain, water cushion, or any collider top <= oy + ROOF_SNAP)
    const floorY = supportFloorAt(nx, nz, oy + FLY.ROOF_SNAP, ctx, col, { flyingOverWater: true });
    if (ny <= floorY) {
      ny = floorY;
      if (state.vy < 0) state.vy = 0;
      if (!climb) landed = true;
    }

    // Ceiling clamp (150 m AGL, <= WORLD.maxY - 2)
    const ceilY = Math.max(floorY, ceilingAt(nx, nz, ctx));
    if (ny > ceilY) {
      ny = ceilY;
      if (state.vy > 0) state.vy = 0;
    }

    // 3. Final combined 3D safety check: never end a substep inside a solid footprint below its top
    if (col && solidInBand(col, nx, nz, ny + 0.04, ny + FLY.BODY_H)) {
      // First try resolving horizontally at ny
      const res2 = col.resolve(nx, nz, FLY.RADIUS, ny + 0.04, ny + FLY.BODY_H);
      const rx2 = clamp(res2.x, minX, maxX);
      const rz2 = clamp(res2.z, minZ, maxZ);
      if (!solidInBand(col, rx2, rz2, ny + 0.04, ny + FLY.BODY_H)) {
        nx = rx2;
        nz = rz2;
      } else {
        // Check if we clipped the edge of a roof we were descending onto
        const roofNear = col.topUnder(nx, nz, Math.max(oy, ny) + 1.1);
        if (roofNear > -Infinity && roofNear <= Math.max(oy, ny) + 1.1 && !solidInBand(col, nx, nz, roofNear + 0.04, roofNear + FLY.BODY_H)) {
          ny = Math.min(ceilY, Math.max(roofNear, ctx.heightAt(nx, nz)));
          if (state.vy < 0) state.vy = 0;
          if (!climb) landed = true;
        } else {
          // Revert to previous safe substep position
          nx = ox;
          nz = oz;
          const prevFloor = supportFloorAt(ox, oz, oy + FLY.ROOF_SNAP, ctx, col, { flyingOverWater: true });
          ny = Math.max(prevFloor, Math.min(oy, ceilingAt(ox, oz, ctx)));
          state.vx = 0;
          state.vz = 0;
          state.vy = Math.max(0, state.vy);
          state.airSpeed = 0;
        }
      }
      // Guarantee terrain floor after any recovery
      const safeFloor = ctx.heightAt(nx, nz);
      if (ny < safeFloor) ny = safeFloor;
    }

    state.x = nx;
    state.y = ny;
    state.z = nz;
  }

  // Grounded state: resting on terrain or a walkable roof (not water hover)
  const terrainFinal = ctx.heightAt(state.x, state.z);
  const roofFinal = col ? col.topUnder(state.x, state.z, state.y + 0.25) : -Infinity;
  const solidSurfaceY = Math.max(terrainFinal, roofFinal);
  const overWaterOnly = Boolean(ctx.waterAt?.(state.x, state.z)) && roofFinal < terrainFinal;
  state.grounded = !climb && !overWaterOnly && (landed || (state.y - solidSurfaceY <= 0.06 && state.vy <= 0.05));
  if (state.grounded && state.y < solidSurfaceY) state.y = solidSurfaceY;

  // Derived flight feel values
  state.speed = Math.hypot(state.vx, state.vz);
  if (hitWall) state.airSpeed = Math.min(state.airSpeed, state.speed);

  const dh = wrapAngle(state.heading - h0);
  state.turnRate = damp(state.turnRate, dh / dt, 9, dt);

  const speedFrac = clamp(state.speed / FLY.CRUISE_SPEED, 0, 1.4);
  const bankTarget = state.grounded
    ? 0
    : clamp(state.turnRate * (0.20 + 0.24 * Math.min(1, speedFrac)), -FLY.MAX_BANK, FLY.MAX_BANK);
  state.bank = damp(state.bank, bankTarget, 8.5, dt);

  const pitchTarget = state.grounded
    ? 0
    : clamp(
      Math.atan2(state.vy, Math.max(state.speed, 6.0)) * 0.65 - Math.min(1, state.speed / FLY.DASH_SPEED) * 0.08,
      FLY.MAX_PITCH_DOWN,
      FLY.MAX_PITCH_UP,
    );
  state.pitch = damp(state.pitch, pitchTarget, 8.0, dt);

  state.agl = Math.max(0, state.y - terrainFinal);
  state.ceilingY = ceilingAt(state.x, state.z, ctx);
  state.dashing = dash && state.speed > FLY.CRUISE_SPEED + 0.8;

  return state;
}

/**
 * Sync flight state back onto a Controller instance so the rest of the engine
 * (camera, net, progress, minimap, labels, hunt) sees exact coordinates and speed.
 */
export function syncControllerFromFlight(player, state) {
  player.x = state.x;
  player.y = state.y;
  player.z = state.z;
  player.vx = state.vx;
  player.vy = state.vy;
  player.vz = state.vz;
  player.heading = state.heading;
  player.speed = state.speed;
  player.grounded = state.grounded;
  player.running = state.dashing;
  player.turnRate = state.turnRate;
  player.brakeT = 0;
  player.airTime = state.grounded ? 0 : (player.airTime || 0);
}
