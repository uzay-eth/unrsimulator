// Quest spots are on foot, inside the visible ground ring at the arrival spot. A broom or horse never completes one.
// Flying into the area offers a landing beside the marker ("Land to check in"); on foot under 25 m outside the ring
// guides the player in ("Almost there, step into the ring").

/** Default outer radius for open-spot quests (NevadaFIT uses its own r = 14 m, never above the server's 24 m). */
export const QUEST_RING_M = 14;
export const QUEST_SPOT_M = QUEST_RING_M;
/** Server `campus.isAtPlace` checks distToFootprint <= 14 m; door spots sit ~1.5 m outside the wall, so 11 m around
 *  every building door spot guarantees every point inside the visible ground ring is accepted immediately by the server. */
export const BUILDING_DOOR_RING_M = 11;
/** Maximum radius for open-spot quests (strictly <= server NevadaFIT radius 24 m). */
export const MAX_OPEN_SPOT_RING_M = 14;
export const SERVER_NEVADAFIT_MAX_M = 24;
/** First Year chapter arrival radii matching august.json, september/chapter.js, and october/chapter.js. */
export const YEAR_STATUE_RING_M = 12;
export const YEAR_BOX_DOOR_RING_M = 8;
export const YEAR_TRAILHEAD_RING_M = 10;
/** On-foot proximity radius below which "Almost there, step into the ring" guides the player in. */
export const NEAR_RING_HINT_M = 25;
export const LAND_ZONE_M = 48;
export const LAND_BESIDE_M = 7;

export function mountedMode(mode) {
  return mode === 'broom' || mode === 'horse' || mode === 'bike';
}

/**
 * Client arrival radius (metres around the ground spot) for an MMO errand quest.
 * - NevadaFIT uses its own r (14 m), never above the server's 24 m.
 * - Building-door errands cap at BUILDING_DOOR_RING_M (11 m) so every point inside the visible ring stays inside
 *   server `campus.isAtPlace`'s 14 m footprint pad.
 * - Open non-building errands cap at min(quest.r, serverRadius, MAX_OPEN_SPOT_RING_M).
 */
export function questArrivalRadius(quest, { building = null, spot = null, place = null, serverRadius = null } = {}) {
  const rawR = Number.isFinite(quest?.r) && quest.r > 0 ? quest.r : QUEST_SPOT_M;
  const maxSrv = Number.isFinite(serverRadius) && serverRadius > 0
    ? serverRadius
    : (quest?.id === 'nevadafit' ? SERVER_NEVADAFIT_MAX_M : rawR);
  const hasBuildingDoor = !!building
    || (!!spot && !!place && Number.isFinite(spot.x) && Number.isFinite(place.x)
      && Math.hypot(spot.x - place.x, spot.z - place.z) > 2);
  if (hasBuildingDoor) {
    return Math.max(3, Math.min(rawR, maxSrv, BUILDING_DOOR_RING_M));
  }
  return Math.max(3, Math.min(rawR, maxSrv, MAX_OPEN_SPOT_RING_M));
}

/** Arrival radius for a resolved quest or First Year chapter target. */
export function arrivalRadiusForTarget(target) {
  if (Number.isFinite(target?.arrivalRadius) && target.arrivalRadius > 0) return target.arrivalRadius;
  if (target?.id === 'statue') return YEAR_STATUE_RING_M;
  if (target?.id === 'trailhead' || target?.id === 'n') return YEAR_TRAILHEAD_RING_M;
  if (target?.building) return YEAR_BOX_DOOR_RING_M;
  return QUEST_RING_M;
}

/** On foot and within `radius` metres of the entrance (or other exact spot). */
export function atQuestSpot(pos, spot, radius = QUEST_SPOT_M) {
  if (!pos || !spot || mountedMode(pos.mode)) return false;
  if (pos.mode && pos.mode !== 'walk') return false;
  if (!Number.isFinite(pos.x) || !Number.isFinite(pos.z) || !Number.isFinite(spot.x) || !Number.isFinite(spot.z)) return false;
  const r = Number.isFinite(radius) ? radius : QUEST_SPOT_M;
  return Math.hypot(pos.x - spot.x, pos.z - spot.z) <= r;
}

/** Every quest target, including NevadaFIT's statue and First Year stops: inside the ground ring at its arrival radius. */
export function atQuestEntrance(target, x, z, metres = null) {
  if (!target || !Number.isFinite(target.x) || !Number.isFinite(target.z)) return true;
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  const r = Number.isFinite(metres) && metres > 0 ? metres : arrivalRadiusForTarget(target);
  return Math.hypot(x - target.x, z - target.z) <= r;
}

/** Mounted and close enough to the spot that a landing is the next step. */
export function inLandZone(pos, spot, radius = LAND_ZONE_M) {
  if (!pos || !spot || !mountedMode(pos.mode)) return false;
  if (!Number.isFinite(pos.x) || !Number.isFinite(pos.z) || !Number.isFinite(spot.x) || !Number.isFinite(spot.z)) return false;
  const r = Number.isFinite(radius) ? radius : LAND_ZONE_M;
  return Math.hypot(pos.x - spot.x, pos.z - spot.z) <= r;
}

/**
 * Contextual arrival cue near a quest ring:
 * - Mounted in the land zone: 'Land to check in'
 * - On foot outside the ring and under 25 m: 'Almost there, step into the ring'
 * - Otherwise: null
 */
export function arrivalHintFor(pos, spot, arrivalRadius = QUEST_RING_M) {
  if (!pos || !spot || !Number.isFinite(pos.x) || !Number.isFinite(pos.z) || !Number.isFinite(spot.x) || !Number.isFinite(spot.z)) {
    return null;
  }
  const r = Number.isFinite(arrivalRadius) && arrivalRadius > 0 ? arrivalRadius : QUEST_RING_M;
  if (mountedMode(pos.mode)) {
    return inLandZone(pos, spot) ? 'Land to check in' : null;
  }
  const d = Math.hypot(pos.x - spot.x, pos.z - spot.z);
  if (d > r && d < NEAR_RING_HINT_M) return 'Almost there, step into the ring';
  return null;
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
