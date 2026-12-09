// Pure-JS companion pet follow physics & gait state (docs/designs/pets.md §6.2).
// Zero Three.js / DOM dependencies so Node tests can exercise every path deterministically.

export const FOLLOW_OFFSET_BACK = -0.85;  // slightly ahead-right of owner so phone 390x844 keeps full pet above snowball counter & touch HUD
export const FOLLOW_OFFSET_RIGHT = 0.75;  // metres to owner's right (~1.13 m diagonal lead)
export const TELEPORT_SNAP_DIST = 18.0;   // metres: snap beside owner on teleports/respawns
export const IDLE_STOP_DIST = 0.42;       // metres from target anchor
export const MAX_FOLLOW_SPEED = 12.0;     // m/s chase cap
export const LEVELUP_FX_SEC = 2.2;        // seconds of level-up ring/spark burst

const TAU = Math.PI * 2;

export function wrapAngle(a) {
  let r = (a + Math.PI) % TAU;
  if (r < 0) r += TAU;
  return r - Math.PI;
}

export function headingOf(dx, dz) {
  return Math.atan2(-dz, dx);
}

/**
 * Compute desired heel anchor behind-right of owner `(ox, oz, heading)`.
 * Convention matches src/engine: forward = (+cos(heading), -sin(heading)), right = (+sin(heading), +cos(heading)).
 */
export function heelAnchor(ox, oz, heading, back = FOLLOW_OFFSET_BACK, right = FOLLOW_OFFSET_RIGHT) {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  return {
    x: ox - c * back + s * right,
    z: oz + s * back + c * right,
  };
}

/** Species gait & hover metadata (matches shared/pets.js gait field without coupling). */
export const GAIT_CONFIG = Object.freeze({
  'wolf-pup':     Object.freeze({ gait: 'trot',   hoverY: 0,    airborne: false }),
  'jackrabbit':   Object.freeze({ gait: 'hop',    hoverY: 0,    airborne: false }),
  'sage-grouse':  Object.freeze({ gait: 'waddle', hoverY: 0,    airborne: false }),
  'tahoe-trout':  Object.freeze({ gait: 'float',  hoverY: 0.88, airborne: true }),
  'raven':        Object.freeze({ gait: 'fly',    hoverY: 1.22, airborne: true }),
  'bighorn-lamb': Object.freeze({ gait: 'prance', hoverY: 0,    airborne: false }),
});

export function gaitConfigOf(species) {
  return GAIT_CONFIG[species] || GAIT_CONFIG['wolf-pup'];
}

/** Create a mutable follow state for one active pet instance. */
export function createPetFollower(species, owner) {
  const cfg = gaitConfigOf(species);
  const ox = Number(owner?.x) || 0;
  const oz = Number(owner?.z) || 0;
  const oy = Number(owner?.y) || 0;
  const oh = Number(owner?.heading) || 0;
  const a = heelAnchor(ox, oz, oh);
  return {
    species,
    gait: cfg.gait,
    airborne: cfg.airborne,
    hoverY: cfg.hoverY,
    x: a.x,
    y: oy + cfg.hoverY,
    z: a.z,
    heading: oh,
    speed: 0,
    phase: 0,
    amp: 0,
    hop: 0,
    bob: 0,
    idleT: 0,
    fxT: 0,      // > 0 while level-up burst plays
    flying: false,
    inited: false,
  };
}

/**
 * Pick a passable target near the heel anchor when the default spot hits a solid or water.
 * Airborne pets ignore water and low solids.
 */
function pickSafeAnchor(ox, oz, heading, airborne, solid, waterAt) {
  const ok = (x, z) => {
    if (airborne) return true;
    if (typeof waterAt === 'function' && waterAt(x, z)) return false;
    if (typeof solid === 'function' && solid(x, z)) return false;
    return true;
  };
  const candidates = [
    [FOLLOW_OFFSET_BACK, FOLLOW_OFFSET_RIGHT],
    [FOLLOW_OFFSET_BACK, -FOLLOW_OFFSET_RIGHT],
    [0.85, FOLLOW_OFFSET_RIGHT * 0.8],
    [0.85, -FOLLOW_OFFSET_RIGHT * 0.8],
    [1.0, 0],
  ];
  for (const [b, r] of candidates) {
    const p = heelAnchor(ox, oz, heading, b, r);
    if (ok(p.x, p.z)) return p;
  }
  return { x: ox, z: oz };
}

/**
 * Advance one pet follower by `dt` seconds toward `owner` (`{ x, y, z, heading, speed?, grounded?, flying? }`).
 * `env` provides optional `{ heightAt(x, z), solid(x, z), waterAt(x, z) }`.
 */
export function stepPetFollower(st, dt, owner, env = null) {
  if (!st || !owner) return st;
  const hdt = Math.max(0, Math.min(0.1, Number(dt) || 0));
  const ox = Number(owner.x) || 0;
  const oy = Number(owner.y) || 0;
  const oz = Number(owner.z) || 0;
  const oh = Number.isFinite(owner.heading) ? owner.heading : st.heading;
  const ownerSpeed = Math.max(0, Number(owner.speed) || 0);
  const ownerFlying = Boolean(owner.flying || (owner.grounded === false && oy > (env?.heightAt?.(ox, oz) ?? oy) + 1.4));
  const heightAt = typeof env?.heightAt === 'function' ? env.heightAt : () => oy;
  const solid = typeof env?.solid === 'function' ? env.solid : null;
  const waterAt = typeof env?.waterAt === 'function' ? env.waterAt : null;

  const isAir = st.airborne || ownerFlying;
  st.flying = ownerFlying;

  const anchor = pickSafeAnchor(ox, oz, oh, isAir, solid, waterAt);
  const distToOwner = Math.hypot(ox - st.x, oz - st.z);

  if (!st.inited || distToOwner > TELEPORT_SNAP_DIST) {
    st.inited = true;
    st.x = anchor.x;
    st.z = anchor.z;
    st.heading = oh;
    st.speed = 0;
    st.y = ownerFlying ? oy + (st.airborne ? st.hoverY * 0.45 : 0.2) : heightAt(st.x, st.z) + st.hoverY;
  } else {
    const dx = anchor.x - st.x;
    const dz = anchor.z - st.z;
    const dist = Math.hypot(dx, dz);

    if (dist > IDLE_STOP_DIST) {
      const targetHeading = headingOf(dx, dz);
      const diff = wrapAngle(targetHeading - st.heading);
      st.heading = wrapAngle(st.heading + Math.max(-10 * hdt, Math.min(10 * hdt, diff)));

      const desiredSpeed = Math.min(MAX_FOLLOW_SPEED, Math.max(ownerSpeed * 1.08, dist * 3.1 + 0.6));
      st.speed += (desiredSpeed - st.speed) * Math.min(1, hdt * 10);
      const step = Math.min(dist, st.speed * hdt);
      const nx = st.x + (dx / dist) * step;
      const nz = st.z + (dz / dist) * step;
      const blocked = !isAir && ((solid && solid(nx, nz)) || (waterAt && waterAt(nx, nz)));
      if (!blocked) {
        st.x = nx;
        st.z = nz;
      } else {
        // Slide gently toward owner's own valid position when an obstacle lies between pet and anchor
        const odx = ox - st.x;
        const odz = oz - st.z;
        const od = Math.hypot(odx, odz) || 1;
        st.x += (odx / od) * Math.min(od, step * 0.85);
        st.z += (odz / od) * Math.min(od, step * 0.85);
      }
      st.idleT = 0;
    } else {
      st.speed += (0 - st.speed) * Math.min(1, hdt * 12);
      st.idleT += hdt;
      // Gently turn toward owner when resting beside them
      const toOwner = distToOwner > 0.2 ? headingOf(ox - st.x, oz - st.z) : oh;
      const diff = wrapAngle(toOwner - st.heading);
      st.heading = wrapAngle(st.heading + Math.max(-4 * hdt, Math.min(4 * hdt, diff)));
    }

    const wantY = ownerFlying
      ? oy + (st.airborne ? st.hoverY * 0.45 : 0.25)
      : heightAt(st.x, st.z) + st.hoverY;
    st.y += (wantY - st.y) * Math.min(1, hdt * (ownerFlying ? 8 : 14));
  }

  // Gait phase, bounce, and hover bob
  const freq = st.gait === 'fly' ? 8.5 : st.gait === 'hop' ? 7.2 : st.gait === 'float' ? 2.8 : 6.0;
  const moveDrive = st.airborne ? Math.max(0.75, st.speed * 0.65) : Math.max(0.25, st.speed * 1.15);
  st.phase = (st.phase + hdt * freq * moveDrive) % (TAU * 100);
  const wantAmp = st.airborne ? 1 : Math.min(1.25, st.speed / 2.6);
  st.amp += (wantAmp - st.amp) * Math.min(1, hdt * 10);

  if (st.gait === 'hop') {
    st.hop = Math.abs(Math.sin(st.phase * 0.75)) * 0.24 * Math.min(1, st.amp);
  } else if (st.gait === 'prance') {
    st.hop = Math.abs(Math.sin(st.phase)) * 0.10 * Math.min(1, st.amp);
  } else if (st.gait === 'trot') {
    st.hop = Math.abs(Math.sin(st.phase)) * 0.045 * Math.min(1, st.amp);
  } else {
    st.hop = 0;
  }

  if (st.gait === 'float') {
    st.bob = Math.sin(st.phase * 0.8) * 0.075;
  } else if (st.gait === 'fly') {
    st.bob = Math.sin(st.phase * 0.55) * 0.095;
  } else if (ownerFlying) {
    st.bob = Math.sin(st.phase * 0.7) * 0.08;
  } else {
    st.bob = 0;
  }

  if (st.fxT > 0) st.fxT = Math.max(0, st.fxT - hdt);
  return st;
}

/** Trigger the level-up celebration VFX timer on a follower. */
export function triggerLevelUpFx(st) {
  if (st) st.fxT = LEVELUP_FX_SEC;
}
