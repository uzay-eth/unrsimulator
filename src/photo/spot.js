// A link to a spot: ?s=<x>.<z>.<yaw>.<pitch>.<time>
//   x, z    where the visitor stands, in decimetres of the world frame (whole numbers, may be negative)
//   yaw     where they look, whole degrees (0 = east, 90 = north), any whole number, wrapped to 0..359
//   pitch   camera height angle in whole degrees, kept inside the follow camera's own limits (optional)
//   time    minutes after midnight in Reno, 0..1439 (optional; left out = the live clock)
// Only digits, minus signs and dots, so the address survives chat apps that trim or re-encode punctuation.
// Nothing from the parameter is ever written into the page: it is parsed to numbers here or dropped whole.
const RE = /^-?\d{1,6}(?:\.-?\d{1,6}){2,4}$/;
const DEG = Math.PI / 180;
export const PITCH_MIN_DEG = -14, PITCH_MAX_DEG = 80; // FollowCamera clamps pitch to -0.25..1.4 rad
const EDGE = 5; // Controller.place keeps 5 m from the world edge; a spot nearer than that is not a real standing place

/** "?s=" value -> { x, z, yaw, pitch|null, hours|null } (metres, radians, hours) or null when it is not a spot. */
export function parseSpot(text) {
  if (typeof text !== 'string' || text.length > 40 || !RE.test(text)) return null;
  const n = text.split('.').map(Number);
  if (!n.every(Number.isSafeInteger)) return null;
  const [xd, zd, yawDeg, pitchDeg, minutes] = n;
  const pitch = pitchDeg === undefined ? null : Math.max(PITCH_MIN_DEG, Math.min(PITCH_MAX_DEG, pitchDeg)) * DEG;
  const hours = minutes === undefined || minutes < 0 || minutes > 1439 ? null : minutes / 60;
  let yaw = (((yawDeg % 360) + 360) % 360) * DEG;
  if (yaw > Math.PI) yaw -= 2 * Math.PI;
  return { x: xd / 10, z: zd / 10, yaw, pitch, hours };
}

/** True when the spot lies inside the walkable world box ({minX,maxX,minZ,maxZ} from world.meta.bounds). */
export function spotInWorld(spot, bounds) {
  return !!spot && !!bounds && spot.x >= bounds.minX + EDGE && spot.x <= bounds.maxX - EDGE && spot.z >= bounds.minZ + EDGE && spot.z <= bounds.maxZ - EDGE;
}

/** { x, z, yaw, pitch?, hours? } -> "?s=" value. */
export function formatSpot({ x, z, yaw, pitch = null, hours = null }) {
  const yawDeg = ((Math.round(yaw / DEG) % 360) + 360) % 360;
  const out = [Math.round(x * 10), Math.round(z * 10), yawDeg];
  if (pitch != null || hours != null) out.push(Math.max(PITCH_MIN_DEG, Math.min(PITCH_MAX_DEG, Math.round((pitch ?? 0.32) / DEG))));
  if (hours != null) out.push(((Math.round(hours * 60) % 1440) + 1440) % 1440);
  return out.map((v) => (Object.is(v, -0) ? 0 : v)).join('.');
}

/** Full address for a spot. base: the page address without query (origin + path). */
export function spotUrl(base, spot) {
  return `${String(base).split(/[?#]/)[0]}?s=${formatSpot(spot)}`;
}
