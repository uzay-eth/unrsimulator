// Quest spots are on foot, at the entrance. A broom or horse never completes one.
// Flying into the area offers a landing beside the marker; the step itself waits until the player walks onto it.

/** Outer radius of the quest ring (src/mmo/guide/marker.js RingGeometry 2.2–3). On foot, inside this, the step counts. */
export const QUEST_RING_M = 3;
export const QUEST_SPOT_M = QUEST_RING_M;
export const LAND_ZONE_M = 48;
export const LAND_BESIDE_M = 7;

export function mountedMode(mode) {
  return mode === 'broom' || mode === 'horse' || mode === 'bike';
}

/** On foot and within `radius` metres of the entrance (or other exact spot). */
export function atQuestSpot(pos, spot, radius = QUEST_SPOT_M) {
  if (!pos || !spot || mountedMode(pos.mode)) return false;
  if (pos.mode && pos.mode !== 'walk') return false;
  if (!Number.isFinite(pos.x) || !Number.isFinite(pos.z) || !Number.isFinite(spot.x) || !Number.isFinite(spot.z)) return false;
  const r = Number.isFinite(radius) ? radius : QUEST_SPOT_M;
  return Math.hypot(pos.x - spot.x, pos.z - spot.z) <= r;
}

/** Every quest target, including NevadaFIT's statue: inside the ring on the ground. No target point means the caller has nothing to tighten. */
export function atQuestEntrance(target, x, z, metres = QUEST_RING_M) {
  if (!target || !Number.isFinite(target.x) || !Number.isFinite(target.z)) return true;
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  return Math.hypot(x - target.x, z - target.z) <= metres;
}

/** Mounted and close enough to the spot that a landing is the next step. */
export function inLandZone(pos, spot, radius = LAND_ZONE_M) {
  if (!pos || !spot || !mountedMode(pos.mode)) return false;
  if (!Number.isFinite(pos.x) || !Number.isFinite(pos.z) || !Number.isFinite(spot.x) || !Number.isFinite(spot.z)) return false;
  const r = Number.isFinite(radius) ? radius : LAND_ZONE_M;
  return Math.hypot(pos.x - spot.x, pos.z - spot.z) <= r;
}

/**
 * A walkable point a few metres short of the marker, on the side the player approached from.
 * `blocked(x, z)` (a building or water) falls back to the marker itself.
 */
export function landBeside(spot, from, blocked) {
  if (!spot || !Number.isFinite(spot.x) || !Number.isFinite(spot.z)) return null;
  const dx = (from?.x ?? spot.x) - spot.x;
  const dz = (from?.z ?? spot.z) - spot.z;
  const len = Math.hypot(dx, dz) || 1;
  const x = spot.x + (dx / len) * LAND_BESIDE_M;
  const z = spot.z + (dz / len) * LAND_BESIDE_M;
  if (typeof blocked === 'function' && blocked(x, z)) return { x: spot.x, z: spot.z };
  return { x, z };
}
