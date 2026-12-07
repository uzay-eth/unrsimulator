// Wave 3 redesigned snowball throw math, target magnet, WYSIWYG arc collision trace, and switch gate (VITE_THROW2=1).
// Pure ES module (no Three.js, no DOM) so every formula can be unit-tested directly in Node.
import { SNOW_LIMITS } from '../../server/snow/protocol.js';

export const THROW2_BUILD = import.meta.env?.VITE_THROW2 === '1' || import.meta.env?.VITE_THROW2 === 'true';

export function isThrow2Enabled(params = null) {
  if (params && typeof params.has === 'function' && params.has('throw2')) {
    return params.get('throw2') !== '0';
  }
  return THROW2_BUILD;
}

export const THROW2_CONSTS = Object.freeze({
  gravity: SNOW_LIMITS.gravity,            // 15.0 m/s^2 (exact server constant)
  minSpeed: 10.5,                          // strictly >= SNOW_LIMITS.minSpeed (8.0)
  maxSpeed: 24.5,                          // strictly <= SNOW_LIMITS.maxSpeed (26.0)
  minVy: -7.5,                             // strictly >= SNOW_LIMITS.minVy (-8.0)
  maxVy: 17.5,                             // strictly <= SNOW_LIMITS.maxVy (18.0)
  maxAimDist: 34.0,                        // safely inside SNOW_LIMITS.maxRange (38.0)
  minAimDist: 1.4,
  fastballDelayS: 0.14,                    // quick taps stay crisp & consistent; holding tightens into a fastball
  fastballFullS: 0.65,                     // full fastball charge in 0.65 s (no penalty for holding longer)
  releaseAtS: 0.07,                        // snappy 70 ms release (vs 260 ms in v1)
  clipDurationS: 0.42,
  cursorMagnetPx: 44,                      // desktop cursor target snap radius (CSS px)
  touchMagnetPx: 64,                       // phone thumb-steered reticle magnet radius (CSS px)
  duelPriorityBonusPx: 36,                 // active duel opponent strongly wins over nearby crowd walkers
  phoneReticleYFrac: 0.43,                 // phone reticle sits cleanly above avatar head
  arcSubstepS: 0.025,                      // matches real projectile substep
  arcMaxT: 2.6,
  arcDotCount: 18,
});

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep01(t) {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

// Hold duration -> fastball power [0..1]. Quick taps (<= fastballDelayS) give 0 (accurate snap lob);
// holding up to fastballFullS ramps smoothly to 1 (flatter, faster fastball hitting the same spot).
export function holdTimeToFastball(holdS) {
  const t = Number(holdS);
  if (!Number.isFinite(t) || t <= THROW2_CONSTS.fastballDelayS) return 0;
  const span = Math.max(0.05, THROW2_CONSTS.fastballFullS - THROW2_CONSTS.fastballDelayS);
  return smoothstep01((t - THROW2_CONSTS.fastballDelayS) / span);
}

// Desired launch speed for a given horizontal distance and fastball power [0..1].
// Even at fastball = 0, speed scales with distance so the ball ALWAYS reaches the aimed point cleanly.
export function desiredThrow2Speed(horizDist, dy = 0, fastballPct = 0, gravity = THROW2_CONSTS.gravity) {
  const R = Math.max(0, Number(horizDist) || 0);
  const h = Number(dy) || 0;
  const f = clamp(Number(fastballPct) || 0, 0, 1);
  const vSnap = clamp(12.5 + R * 0.34, 13.0, 21.0);
  const vFast = clamp(18.5 + R * 0.28, 19.0, THROW2_CONSTS.maxSpeed);
  let spd = vSnap + (vFast - vSnap) * f;
  // Minimum physical launch speed to reach (R, h) with 8% headroom for a non-45-deg snappy arc
  const vMinPhysSq = gravity * (Math.hypot(R, h) + h) * 1.08;
  if (vMinPhysSq > 0) {
    const vMinPhys = Math.sqrt(vMinPhysSq);
    if (spd < vMinPhys) spd = vMinPhys;
  }
  return clamp(spd, THROW2_CONSTS.minSpeed, THROW2_CONSTS.maxSpeed);
}

// Exact analytical low-arc ballistic solver: returns a server-legal velocity [vx, vy, vz] that lands on `target`.
export function solveThrow2Velocity(origin, target, fastballPct = 0, gravity = THROW2_CONSTS.gravity) {
  const dx = target[0] - origin[0];
  const dy = target[1] - origin[1];
  const dz = target[2] - origin[2];
  const R = Math.hypot(dx, dz);
  const dist = Math.hypot(dx, dy, dz);

  if (R < 0.08) {
    const spd = THROW2_CONSTS.minSpeed;
    const vy = clamp(dy >= 0 ? spd * 0.35 : -spd * 0.35, THROW2_CONSTS.minVy, THROW2_CONSTS.maxVy);
    const hz = Math.sqrt(Math.max(0.01, spd * spd - vy * vy));
    return {
      velocity: [0, vy, -hz],
      speed: spd,
      flightT: Math.max(0.08, dist / spd),
      exact: false,
      dist,
      horizDist: R,
    };
  }

  const v = desiredThrow2Speed(R, dy, fastballPct, gravity);
  const v2 = v * v;
  const v4 = v2 * v2;
  const disc = v4 - gravity * (gravity * R * R + 2 * dy * v2);
  let tanTheta;
  let exact = false;
  if (disc >= 0) {
    tanTheta = (v2 - Math.sqrt(disc)) / (gravity * R);
    exact = true;
  } else {
    // Target beyond max range at maxSpeed: use max-range optimal launch angle toward target
    tanTheta = v2 / (gravity * R);
  }

  const invCos = Math.sqrt(1 + tanTheta * tanTheta);
  const cosTheta = 1 / invCos;
  const sinTheta = tanTheta * cosTheta;

  let vx = (dx / R) * v * cosTheta;
  let vz = (dz / R) * v * cosTheta;
  let vy = v * sinTheta;

  // Enforce server vertical and speed bounds strictly (never fail validSnowThrow)
  if (vy < THROW2_CONSTS.minVy || vy > THROW2_CONSTS.maxVy) {
    vy = clamp(vy, THROW2_CONSTS.minVy, THROW2_CONSTS.maxVy);
    const remSq = Math.max(1, v2 - vy * vy);
    const hSpd = Math.sqrt(remSq);
    vx = (dx / R) * hSpd;
    vz = (dz / R) * hSpd;
    exact = false;
  }

  let mag = Math.hypot(vx, vy, vz);
  if (mag > THROW2_CONSTS.maxSpeed) {
    const k = THROW2_CONSTS.maxSpeed / mag;
    vx *= k; vy *= k; vz *= k;
    mag = THROW2_CONSTS.maxSpeed;
  } else if (mag < THROW2_CONSTS.minSpeed && mag > 1e-4) {
    const k = THROW2_CONSTS.minSpeed / mag;
    vx *= k; vy *= k; vz *= k;
    mag = THROW2_CONSTS.minSpeed;
  }
  vy = clamp(vy, THROW2_CONSTS.minVy, THROW2_CONSTS.maxVy);

  const hMag = Math.hypot(vx, vz) || 1;
  const flightT = clamp(R / hMag, 0.05, THROW2_CONSTS.arcMaxT);
  return {
    velocity: [vx, vy, vz],
    speed: Math.hypot(vx, vy, vz),
    flightT,
    exact,
    dist,
    horizDist: R,
  };
}

// Screen-space cursor/reticle target magnet.
// `projected` items: { id, key, kind, x, y, z, name, sx, sy, dist, radius?, height?, feetY? }
export function pickCursorTarget(
  screenX,
  screenY,
  projected,
  { radiusPx = THROW2_CONSTS.cursorMagnetPx, duelOpponentKey = null } = {},
) {
  if (!projected || !projected.length) return null;
  let best = null;
  let bestScore = Infinity;

  for (let i = 0; i < projected.length; i++) {
    const c = projected[i];
    if (!Number.isFinite(c.sx) || !Number.isFinite(c.sy)) continue;
    if (c.dist > THROW2_CONSTS.maxAimDist || c.dist < THROW2_CONSTS.minAimDist) continue;
    const isDuel = !!(duelOpponentKey && c.key === duelOpponentKey);
    const maxR = isDuel ? radiusPx + 14 : radiusPx;
    const px = Math.hypot(c.sx - screenX, c.sy - screenY);
    if (px > maxR) continue;
    let bonus = 0;
    if (isDuel) bonus -= THROW2_CONSTS.duelPriorityBonusPx;
    else if (c.kind === 'player' || c.kind === 'sim') bonus -= 6;
    else if (c.kind === 'target' || c.kind === 'talkable') bonus -= 4;
    const score = px + bonus + c.dist * 0.12;
    if (score < bestScore) {
      bestScore = score;
      best = isDuel ? { ...c, isDuelOpponent: true, pxDist: px } : { ...c, isDuelOpponent: false, pxDist: px };
    }
  }
  return best;
}

// Raymarch cursor ray against terrain (heightAt) and solid buildings (solidAt) to pick an aim world point
// when the cursor is not snapped to a target. Pure and deterministic (no mesh raycaster stalls).
export function raymarchAimPoint(
  rayOrigin,
  rayDir,
  playerPos,
  { heightAt, solidAt, maxDist = THROW2_CONSTS.maxAimDist } = {},
) {
  const ox = rayOrigin[0], oy = rayOrigin[1], oz = rayOrigin[2];
  const dl = Math.hypot(rayDir[0], rayDir[1], rayDir[2]) || 1;
  const dx = rayDir[0] / dl, dy = rayDir[1] / dl, dz = rayDir[2] / dl;
  const px = playerPos.x, py = playerPos.y, pz = playerPos.z;

  const maxRayT = maxDist + 24;
  const step = 0.75;
  let hitT = null;
  let hitKind = 'ground';
  let prevT = 0.5;

  for (let t = 1.0; t <= maxRayT; t += step) {
    const x = ox + dx * t;
    const y = oy + dy * t;
    const z = oz + dz * t;
    const hDist = Math.hypot(x - px, z - pz);
    if (hDist > maxDist + 2 && t > 6) break;

    const gy = heightAt ? heightAt(x, z) : 0;
    const inGround = y <= gy + 0.05;
    const inWall = !inGround && !!(solidAt && solidAt(x, y, z));
    if (inGround || inWall) {
      // Binary refine impact along ray
      let lo = prevT;
      let hi = t;
      for (let r = 0; r < 6; r++) {
        const mid = (lo + hi) * 0.5;
        const mx = ox + dx * mid;
        const my = oy + dy * mid;
        const mz = oz + dz * mid;
        const mgy = heightAt ? heightAt(mx, mz) : 0;
        const mHit = my <= mgy + 0.05 || !!(solidAt && solidAt(mx, my, mz));
        if (mHit) hi = mid;
        else lo = mid;
      }
      hitT = hi;
      hitKind = inWall ? 'wall' : 'ground';
      break;
    }
    prevT = t;
  }

  let ax, ay, az;
  if (hitT !== null) {
    ax = ox + dx * hitT;
    ay = oy + dy * hitT;
    az = oz + dz * hitT;
    if (hitKind === 'ground' && heightAt) {
      ay = heightAt(ax, az) + 0.05;
    }
  } else {
    // Looking toward sky/horizon: aim maxAimDist ahead along horizontal ray at chest height
    const hLen = Math.hypot(dx, dz) || 1;
    ax = px + (dx / hLen) * maxDist;
    az = pz + (dz / hLen) * maxDist;
    const gy = heightAt ? heightAt(ax, az) : py;
    ay = Math.max(gy + 0.4, py + 1.25);
    hitKind = 'air';
  }

  // Clamp horizontal distance from player to [minAimDist, maxDist]
  const rx = ax - px;
  const rz = az - pz;
  const r = Math.hypot(rx, rz);
  if (r > maxDist) {
    const k = maxDist / r;
    ax = px + rx * k;
    az = pz + rz * k;
    if (hitKind === 'ground' && heightAt) ay = heightAt(ax, az) + 0.05;
  } else if (r < THROW2_CONSTS.minAimDist) {
    const hLen = Math.hypot(dx, dz) || 1;
    ax = px + (dx / hLen) * THROW2_CONSTS.minAimDist;
    az = pz + (dz / hLen) * THROW2_CONSTS.minAimDist;
    if (hitKind === 'ground' && heightAt) ay = heightAt(ax, az) + 0.05;
  }

  return { point: [ax, ay, az], kind: hitKind };
}

// WYSIWYG ballistic arc collision trace: follows the exact same substepped parabola and hit order as real snowballs
// (targets -> forts -> walls -> terrain) so the preview arc stops on the exact first thing the snowball will hit!
export function traceThrow2Arc(
  origin,
  velocity,
  {
    heightAt = null,
    solidAt = null,
    targets = null,
    forts = null,
    gravity = THROW2_CONSTS.gravity,
    substepS = THROW2_CONSTS.arcSubstepS,
    maxT = THROW2_CONSTS.arcMaxT,
    dotCount = THROW2_CONSTS.arcDotCount,
  } = {},
) {
  const ox = origin[0], oy = origin[1], oz = origin[2];
  const vx = velocity[0], vy0 = velocity[1], vz = velocity[2];

  let hitKind = 'air';
  let hitTarget = null;
  let hitT = maxT;
  let hitPos = [
    ox + vx * maxT,
    oy + vy0 * maxT - 0.5 * gravity * maxT * maxT,
    oz + vz * maxT,
  ];

  const steps = Math.max(8, Math.ceil(maxT / substepS));
  for (let i = 1; i <= steps; i++) {
    const t = i * substepS;
    const x = ox + vx * t;
    const y = oy + vy0 * t - 0.5 * gravity * t * t;
    const z = oz + vz * t;

    // 1. Check characters / players / snowmen (matching real checkProjectileCollision radii & vertical bands)
    if (targets && targets.length) {
      let matched = null;
      for (let j = 0; j < targets.length; j++) {
        const tg = targets[j];
        const r = tg.hitRadius ?? (tg.kind === 'player' ? 0.72 : 0.64);
        const dx = x - tg.x;
        const dz = z - tg.z;
        if (dx * dx + dz * dz > r * r) continue;
        const feetY = tg.feetY ?? (tg.y - 1.15);
        const minY = tg.kind === 'player' ? feetY : feetY + 0.05;
        const maxY = feetY + (tg.hitHeight ?? (tg.kind === 'player' ? 1.95 : 1.85));
        if (y >= minY && y <= maxY) {
          matched = tg;
          break;
        }
      }
      if (matched) {
        hitKind = 'target';
        hitTarget = matched;
        hitT = t;
        hitPos = [x, y, z];
        break;
      }
    }

    // 2. Check Quad snow forts
    if (forts && forts.length) {
      let hitFort = false;
      for (let j = 0; j < forts.length; j++) {
        const f = forts[j];
        const dx = x - f.x;
        const dz = z - f.z;
        if (dx * dx + dz * dz < f.r * f.r && Math.abs(y - f.y) <= f.halfH) {
          hitFort = true;
          break;
        }
      }
      if (hitFort) {
        hitKind = 'fort';
        hitT = t;
        hitPos = [x, y, z];
        break;
      }
    }

    // 3. Check ground and solid walls
    const gy = heightAt ? heightAt(x, z) : 0;
    const hitGround = y <= gy + 0.07;
    const hitWall = !hitGround && !!(solidAt && solidAt(x, y, z));
    if (hitGround || hitWall) {
      let lo = (i - 1) * substepS;
      let hi = t;
      for (let r = 0; r < 6; r++) {
        const mid = (lo + hi) * 0.5;
        const mx = ox + vx * mid;
        const my = oy + vy0 * mid - 0.5 * gravity * mid * mid;
        const mz = oz + vz * mid;
        const mgy = heightAt ? heightAt(mx, mz) : 0;
        const mHit = hitGround ? my <= mgy + 0.07 : !!(solidAt && solidAt(mx, my, mz));
        if (mHit) hi = mid;
        else lo = mid;
      }
      const fx = ox + vx * hi;
      const fy = oy + vy0 * hi - 0.5 * gravity * hi * hi;
      const fz = oz + vz * hi;
      const fgy = heightAt ? heightAt(fx, fz) : 0;
      hitKind = hitGround ? 'ground' : 'wall';
      hitT = hi;
      hitPos = [fx, hitGround ? fgy + 0.04 : fy, fz];
      break;
    }
  }

  // Sample evenly spaced dots from launch hand to exact impact point
  const points = [];
  for (let i = 0; i < dotCount; i++) {
    const t = ((i + 0.45) / (dotCount + 0.45)) * hitT;
    const x = ox + vx * t;
    const y = oy + vy0 * t - 0.5 * gravity * t * t;
    const z = oz + vz * t;
    const gy = heightAt ? heightAt(x, z) : 0;
    points.push([x, Math.max(gy + 0.05, y), z]);
  }

  return {
    hitKind,
    hitTarget,
    landing: hitPos,
    flightT: hitT,
    points,
  };
}

// Filters Throw2 subtle aiming arc points so a locked target's open-center halo ring and silhouette
// stay 100% unobstructed from every camera angle (including dead inline behind the player).
export function filterSubtleArcPoints(
  points,
  {
    locked = false,
    maxFraction = 0.58,
    targetPos = null,
    minTargetDistM = 1.8,
    excludeScreen = null, // { x, y, radiusPx?, rx?, ry? }
    project = null,       // (x, y, z) => [sx, sy] | null
  } = {},
) {
  if (!points || !points.length) return [];
  if (!locked) return points.slice();
  const limit = Math.max(1, Math.min(points.length, Math.round(points.length * maxFraction)));
  const out = [];
  const hasTarget = !!(targetPos && Number.isFinite(targetPos.x) && Number.isFinite(targetPos.z));
  const hasScreen = !!(excludeScreen && typeof project === 'function'
    && Number.isFinite(excludeScreen.x) && Number.isFinite(excludeScreen.y));
  const rx = hasScreen ? Math.max(1, excludeScreen.rx ?? excludeScreen.radiusPx ?? 42) : 0;
  const ry = hasScreen ? Math.max(1, excludeScreen.ry ?? excludeScreen.radiusPx ?? 44) : 0;

  for (let i = 0; i < limit; i++) {
    const pt = points[i];
    if (hasTarget && Math.hypot(pt[0] - targetPos.x, pt[2] - targetPos.z) < minTargetDistM) {
      break;
    }
    if (hasScreen) {
      const pr = project(pt[0], pt[1], pt[2]);
      if (pr && Number.isFinite(pr[0]) && Number.isFinite(pr[1])) {
        const nx = (pr[0] - excludeScreen.x) / rx;
        const ny = (pr[1] - excludeScreen.y) / ry;
        if (nx * nx + ny * ny < 1) {
          // Never render a dot inside the target's open-center halo ring or silhouette.
          // Once the leading arc enters the exclusion zone, stop so no stray dots appear beyond the target.
          if (out.length > 0) break;
          continue;
        }
      }
    }
    out.push(pt);
  }
  return out;
}

// Pure policy: should a desktop left-button pointerdown on the 3D canvas start a Throw2 aim instead of walk/pick?
// Strict invariants:
//   - NEVER when Throw2 is disabled
//   - NEVER when free-walking unarmed (preserves "click on canvas NEVER throws" outside duels/armed stance)
//   - NEVER on non-left button, mobile, non-mouse pointer (touch/pen), modifier keys, non-canvas target, modal/window open, broom, or empty hands
export function shouldCaptureDesktopLeftThrow({
  throw2 = false,
  playing = false,
  optIn = false,
  seasonActive = false,
  onWalk = false,
  isMobile = false,
  carryCount = 0,
  duelRunning = false,
  desktopArmed = false,
  modalOrWindowOpen = false,
  isCanvasTarget = false,
  button = 0,
  pointerType = 'mouse',
  ctrlKey = false,
  metaKey = false,
  altKey = false,
  cooldownReady = true,
  throwing = false,
}) {
  if (!throw2 || !playing || !optIn || !seasonActive || !onWalk || isMobile) return false;
  if (carryCount < 1 || modalOrWindowOpen || throwing || !cooldownReady) return false;
  if (!isCanvasTarget || button !== 0 || pointerType !== 'mouse') return false;
  if (ctrlKey || metaKey || altKey) return false;
  return !!(duelRunning || desktopArmed);
}
