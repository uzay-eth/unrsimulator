// Words for a picture: the place name on the caption strip, the file name, the camera limits. No DOM, no three.js.
export const SITE = 'unrsimulator.com';
export const FALLBACK_PLACE = 'Reno, Nevada';
export const RADIUS = 12;      // metres the camera may leave the player, measured on the ground
export const RISE = 10;        // metres above the player's feet
export const FOV_MIN = 22, FOV_MAX = 84;
export const LONG_EDGE = 1920; // pixels on the long side of a saved picture

/**
 * Name of the nearest campus place within `maxDist` metres, or the fallback.
 * places: [{ name, kind, x, z, ref? }]; isCampus(place) says whether a building belongs to the campus; outlineOf(place)
 * gives the outline of a lawn, lake or field ([[x, z], ...]) when there is one. Shops and other
 * points of interest are never used: a picture should not carry a business name. Cemeteries are left out as well,
 * and so is the campus-wide area (its name is the university's; the strip stays a plain place name).
 */
const SKIP = new Set(['poi', 'cemetery', 'area']);
export function placeName(places, x, z, isCampus = () => true, maxDist = 170, outlineOf = () => null) {
  let best = null, bd = maxDist;
  for (const p of places || []) {
    if (!p || !p.name || SKIP.has(p.kind)) continue;
    if (p.kind === 'building' && !isCampus(p)) continue;
    let d = Math.hypot(p.x - x, p.z - z);
    if (p.kind === 'parking') d = d * 2 + 20; // a car park names the picture only when nothing else is near
    // standing on a lawn, a court or a stadium field: that is where you are, however far its middle is
    else if (p.kind !== 'building' && d < 600 && insideRing(outlineOf(p), x, z)) d = Math.min(d, 12) * 0.1;
    if (d < bd) { bd = d; best = p; }
  }
  return best ? best.name : FALLBACK_PLACE;
}

/** Point in polygon. ring: [[x, z], ...] or null. */
export function insideRing(ring, x, z) {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x1, z1] = ring[i], [x2, z2] = ring[j];
    if ((z1 > z) !== (z2 > z) && x < x1 + ((z - z1) / (z2 - z1)) * (x2 - x1)) inside = !inside;
  }
  return inside;
}

/** "Morrill Hall", 2026-12-02T03:04 -> "unr-simulator-morrill-hall-20261202-0304.jpg" */
export function fileName(place, date = new Date()) {
  const slug = String(place || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}`;
  return `unr-simulator-${slug ? slug + '-' : ''}${stamp}.jpg`;
}

/** Picture size for a viewport: same shape as the screen, long side LONG_EDGE (never smaller than the screen itself). */
export function pictureSize(w, h, long = LONG_EDGE) {
  const k = Math.max(1, long / Math.max(w, h));
  return { width: Math.round(w * k), height: Math.round(h * k), scale: k };
}

/** Keep a camera position inside the allowed cylinder around the player. Returns [x, y, z]. */
export function clampCamera(x, y, z, player, ground, radius = RADIUS, rise = RISE) {
  let dx = x - player.x, dz = z - player.z;
  const d = Math.hypot(dx, dz);
  if (d > radius) { dx *= radius / d; dz *= radius / d; }
  const nx = player.x + dx, nz = player.z + dz;
  const lo = ground(nx, nz) + 0.4, hi = Math.max(lo, player.y + rise);
  return [nx, Math.max(lo, Math.min(hi, y)), nz];
}

/** 14.5 -> "2:30 PM" */
export function clock(hours) {
  const total = Math.round((((hours % 24) + 24) % 24) * 60) % 1440;
  const hh = Math.floor(total / 60), mm = total % 60;
  return (hh % 12 === 0 ? 12 : hh % 12) + ':' + String(mm).padStart(2, '0') + ' ' + (hh >= 12 ? 'PM' : 'AM');
}
