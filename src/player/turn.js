// Metin2-style facing and camera pitch. See docs/wave3b/play/CAMERA.md.
// Heading 0 is east. A positive camera pitch looks down (the camera sits above the chest).

export const WALK_TURN = 3.6; // rad/s, about 206 deg/s. A half turn takes about 0.9 s. Fixed, never a one-frame snap.
const OLD_TURN = 12; // the previous exponential rate, kept for ?cam=old

export const PITCH_MIN = 0.08;
export const PITCH_MAX = 1.02;
export const PITCH_MIN_OLD = -0.25;
export const PITCH_MAX_OLD = 1.4;

// Level flight is a band around the camera's own rest. The normal camera rests at 0.32.
// The classic (adventurer) camera rests at 0.72. Holding W there must not dive.
export const PITCH_REST = 0.32;
export const PITCH_REST_CLASSIC = 0.72;
export const PITCH_DEAD = 0.08;

export function wrapAngle(a) {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

/** Step heading toward want by at most rate*dt. The previous step used an exponential that closes most of a turn in one long frame. */
export function turnToward(heading, want, dt, rate = WALK_TURN) {
  if (!Number.isFinite(heading)) return Number.isFinite(want) ? want : 0;
  if (!Number.isFinite(want) || !(dt > 0)) return heading;
  const diff = wrapAngle(want - heading);
  const max = Math.abs(rate) * dt;
  const step = diff < -max ? -max : diff > max ? max : diff;
  return wrapAngle(heading + step);
}

/** ?cam=old: the exponential turn from before this change. */
export function turnTowardOld(heading, want, dt) {
  if (!Number.isFinite(want) || !(dt > 0)) return heading;
  return wrapAngle(heading + wrapAngle(want - heading) * (1 - Math.exp(-OLD_TURN * dt)));
}

export function pitchLimits(legacy) {
  return legacy ? { min: PITCH_MIN_OLD, max: PITCH_MAX_OLD } : { min: PITCH_MIN, max: PITCH_MAX };
}

export function pitchClamp(pitch, legacy) {
  const { min, max } = pitchLimits(legacy);
  const p = Number.isFinite(pitch) ? pitch : PITCH_REST;
  return Math.max(min, Math.min(max, p));
}

/** True only for the one-release switch. A numeric ?cam=x,y,z still means a fixed camera. */
export function legacyCam(params) {
  return params?.get?.('cam') === 'old';
}

/**
 * Vertical speed (m/s, up positive) the broom should seek from the camera pitch while W is held in the air.
 * `rest` is where that camera sits when the player has not dragged it (0.32, or 0.72 for the classic camera).
 * Looking up from there climbs. Looking down dives. The rest itself stays level.
 */
export function broomPitchClimb(camPitch, climb = 9.5, dive = 13.5, rest = PITCH_REST) {
  if (!Number.isFinite(camPitch)) return 0;
  const home = Number.isFinite(rest) ? rest : PITCH_REST;
  const upEdge = home - PITCH_DEAD;
  const downEdge = home + PITCH_DEAD;
  if (camPitch < upEdge) {
    const t = Math.max(0, Math.min(1, (upEdge - camPitch) / Math.max(0.05, upEdge - PITCH_MIN)));
    return t * climb;
  }
  if (camPitch > downEdge) {
    const t = Math.max(0, Math.min(1, (camPitch - downEdge) / Math.max(0.05, PITCH_MAX - downEdge)));
    return -t * dive;
  }
  return 0;
}
