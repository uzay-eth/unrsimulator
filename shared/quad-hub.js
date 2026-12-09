// The Quad market: the plan of the square around the holiday tree, as data, and the only functions that turn it into
// world coordinates. Pure (no three.js, no DOM). The game server and the client both read this file and the same map
// file (public/data/world.json), so neither holds a second copy of any coordinate.
//
// The Quad's own frame, in metres:
//   lx  across the lawn, east positive (about -20 .. +20)
//   lz  along the lawn, south positive; the arrival point is (0, 0), the holiday tree is at (0, 38)
//   faceDeg  which way something faces: 0 south, 90 west, 180 north, 270 east
// Angles on the ring are measured at the tree: 0 is south of it (toward Morrill Hall), 90 east, 180 north.
import { frameOf } from './frame.js';
import { isHubLocalId } from './quad-hub-id.js';

export { isHubLocalId };

export const QUAD_AREA_ID = 'w354410223';
const QUAD_FRONT = [0.21, 0.98]; // roughly south: the direction +lz takes
const DEG = Math.PI / 180;
const r2 = (v) => Math.round(v * 100) / 100;

export const HUB_TREE = Object.freeze({ lx: 0, lz: 38 });
export const HUB_RING_R = 12.6;   // stall centres
export const HUB_GIVER_R = 6.0;   // the circle of campus characters around the tree
// The snowball arena keeps lz 8..24 to itself: nothing of the square stands north of this line.
export const HUB_NORTH_EDGE = 24.5;
// The open middle of the square around the tree: nothing new stands within this many metres of HUB_TREE (kept free
// for the snow golem and the crowd around the tree).
export const HUB_CENTRE_RESERVED_R = 10.5;

const onRing = (deg, r = HUB_RING_R) => ({ lx: r2(HUB_TREE.lx + r * Math.sin(deg * DEG)), lz: r2(HUB_TREE.lz + r * Math.cos(deg * DEG)) });
// a stall on the ring faces the tree
const stall = (id, kind, deg, w, d, sign, people, extra = {}) => Object.freeze({ id, kind, deg, ...onRing(deg), faceDeg: (540 - deg) % 360, w, d, sign, people: Object.freeze(people), ...extra });

/**
 * The eight stalls. `w` is the width of the counter side, `d` the depth; the footprint is that box turned to
 * `faceDeg`. `people` are the ids standing behind the counter, left to right as seen from the tree.
 * `backSign`: the sign is lettered on the back wall as well (the two stalls a player sees first, from behind).
 */
export const HUB_STALLS = Object.freeze([
  stall('market', 'market', 213, 5.0, 2.4, 'MARKET', ['hub-market'], { backSign: true }),
  stall('cocoa', 'cocoa', 147, 3.0, 2.0, 'HOT COCOA', ['jcsu-barista'], { backSign: true }),
  stall('faculty-west', 'faculty', 249, 5.2, 2.0, 'FACULTY', ['hub-prof-eng', 'hub-prof-sci']),
  stall('faculty-south', 'faculty', 291, 6.4, 2.0, 'FACULTY', ['hub-prof-biz', 'hub-prof-arts', 'hub-prof-life']),
  stall('advising', 'advising', 111, 3.4, 2.0, 'ADVISING', ['psac-academic-advisor']),
  stall('outfits', 'outfits', 69, 3.0, 2.0, 'OUTFITS', ['hub-outfits']),
  stall('fortunes', 'tent', 327, 3.6, 3.6, 'FORTUNES', ['hub-reader']),
  stall('brooms', 'brooms', 33, 3.2, 2.0, 'BROOMS', ['hub-brooms']),
]);

/**
 * Ring spots vacated when PROF_ERRANDS moves the five professors out to their campus department buildings.
 * Kept empty and walkable on the Quad square so future Quad attractions can claim them by name/coordinates.
 */
export const HUB_FREE_SPOTS = Object.freeze(
  HUB_STALLS.filter((s) => s.kind === 'faculty').map((s) => Object.freeze({
    id: s.id,
    deg: s.deg,
    lx: s.lx,
    lz: s.lz,
    faceDeg: s.faceDeg,
    w: s.w,
    d: s.d,
  })),
);

const FACULTY_DEGS = new Set(HUB_FREE_SPOTS.map((s) => s.deg));
const FACULTY_PERSON_IDS = new Set(
  HUB_STALLS.filter((s) => s.kind === 'faculty').flatMap((s) => s.people),
);

const HUB_STALLS_NO_FACULTY = Object.freeze(HUB_STALLS.filter((s) => s.kind !== 'faculty'));

/** Stalls on the Quad square: default returns HUB_STALLS unchanged; profErrands:true omits both FACULTY stalls. */
export function quadStalls({ profErrands = false } = {}) {
  return profErrands ? HUB_STALLS_NO_FACULTY : HUB_STALLS;
}

/** The four corners of a stall's footprint, [lx, lz] each, grown by `pad` metres on every side. */
export function stallCorners(s, pad = 0) {
  const a = s.faceDeg * DEG, ax = Math.cos(a), az = Math.sin(a), fx = -Math.sin(a), fz = Math.cos(a); // across, front
  const hw = s.w / 2 + pad, hd = s.d / 2 + pad;
  return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([u, v]) => [s.lx + u * ax + v * fx, s.lz + u * az + v * fz]);
}

/** How far a point is from a stall's footprint, in metres (0 inside it). */
export function distToStall(s, lx, lz) {
  const a = s.faceDeg * DEG, dx = lx - s.lx, dz = lz - s.lz;
  const u = dx * Math.cos(a) + dz * Math.sin(a), v = -dx * Math.sin(a) + dz * Math.cos(a);
  return Math.hypot(Math.max(0, Math.abs(u) - s.w / 2), Math.max(0, Math.abs(v) - s.d / 2));
}

// where the k-th of n people stands at a stall: behind the counter, or in the tent's doorway
function atStall(s, k, n) {
  const u = s.kind === 'tent' || n <= 1 ? 0 : -s.w / 2 + (s.w / n) * (k + 0.5);
  const v = s.kind === 'tent' ? 1.5 : s.d / 2 - 1.0;
  const a = s.faceDeg * DEG;
  return { lx: r2(s.lx + u * Math.cos(a) - v * Math.sin(a)), lz: r2(s.lz + u * Math.sin(a) + v * Math.cos(a)), faceDeg: s.faceDeg, stall: s.id };
}

// The seven campus characters of the circle face outward, away from the tree.
const CIRCLE = [['lake-groundskeeper', 25], ['psac-peer-tutor', 75], ['kc-librarian', 125], ['wiegand-fitness-instructor', 235],
  ['lawlor-ticket-taker', 285], ['planetarium-volunteer', 335], ['stadium-coach', 180]];

/**
 * Everyone who stands on the square: { [id]: { lx, lz, faceDeg, stall? } }. Nine of the ten campus characters (the
 * tour guide stays at Morrill Hall), the academic advisor, and the nine characters that exist only here ("hub-" ids).
 */
export const HUB_PEOPLE = Object.freeze((() => {
  const out = {};
  for (const s of HUB_STALLS) s.people.forEach((id, k) => { out[id] = Object.freeze(atStall(s, k, s.people.length)); });
  for (const [id, deg] of CIRCLE) out[id] = Object.freeze({ ...onRing(deg, HUB_GIVER_R), faceDeg: (360 - deg) % 360 });
  out['mackay-geology-student'] = Object.freeze({ lx: -3.1, lz: 26.2, faceDeg: 180 }); // by the Market board, greeting arrivals
  return out;
})());

/** The campus characters that have a second place on the square (the server accepts a talk at either place). */
export const HUB_MOVED_IDS = Object.freeze(Object.keys(HUB_PEOPLE).filter((id) => !isHubLocalId(id)));

const HUB_PEOPLE_NO_FACULTY = Object.freeze(
  Object.fromEntries(Object.entries(HUB_PEOPLE).filter(([id]) => !FACULTY_PERSON_IDS.has(id))),
);

/** People standing on the Quad square: default returns HUB_PEOPLE unchanged; profErrands:true omits the 5 professors. */
export function quadPeople({ profErrands = false } = {}) {
  return profErrands ? HUB_PEOPLE_NO_FACULTY : HUB_PEOPLE;
}

/**
 * Scenery that is not a stall. `winter`: drawn only while the holiday set is on. `solid`: [w, d] of a collider box
 * (a post for lanterns and small pines). Arches: `posts` is the half distance between the two posts, across `faceDeg`.
 */
const prop = (kind, lx, lz, extra = {}) => Object.freeze({ kind, lx, lz, ...extra });
// a pair of lanterns at the east and the west way in, just outside the ring, clear of the stalls' ends
const ringLamps = [90, 269].flatMap((deg) => [onRing(deg - 5, HUB_RING_R + 2.4), onRing(deg + 5, HUB_RING_R + 2.4)]);
export const HUB_PROPS = Object.freeze([
  prop('arch', 0, 24.8, { faceDeg: 180, posts: 2.4, sign: 'THE QUAD MARKET' }), // the way in from the arrival point
  prop('arch', 0, 51.2, { faceDeg: 0, posts: 2.4 }),                            // the way out to Morrill Hall
  prop('board', -3.3, 28.7, { faceDeg: 205, solid: [2.2, 0.3] }),
  prop('snowman', 3.7, 25.7, { faceDeg: 170, scale: 1.0, winter: true }),
  prop('snowman', 4.9, 25.0, { faceDeg: 200, scale: 0.8, winter: true }),
  ...ringLamps.map((p) => prop('lantern', p.lx, p.lz)),
  ...[56.5, 62, 67.5].flatMap((lz) => [prop('lantern', -3.4, lz), prop('lantern', 3.4, lz)]),
  prop('pine', -14.6, 49.6, { scale: 1.1, winter: true }), prop('pine', 14.6, 49.2, { scale: 1.0, winter: true }),
  prop('pine', -6.4, 67.6, { scale: 0.9, winter: true }), prop('pine', 6.4, 67.4, { scale: 1.0, winter: true }),
  prop('snowpile', -15.0, 30.4, { scale: 1.3, winter: true }), prop('snowpile', 15.2, 43.0, { scale: 1.1, winter: true }),
  prop('snowpile', -9.4, 51.4, { scale: 1.0, winter: true }), prop('snowpile', 14.4, 28.0, { scale: 0.9, winter: true }),
  prop('crate', -11.0, 26.2, { faceDeg: 30, solid: [0.9, 0.9] }), prop('barrel', -10.1, 25.4, { solid: [0.7, 0.7] }),
  prop('bench', -5.6, 59.2, { faceDeg: 250, solid: [1.8, 0.6] }), prop('bench', 5.6, 59.2, { faceDeg: 110, solid: [1.8, 0.6] }),
]);

/**
 * Strings of bulbs (winter): from the tree top to every roof, and roof to roof around the ring except across the two
 * ways in. Points are [lx, lz, height above the ground].
 */
const ridge = (deg) => { const p = onRing(deg, HUB_RING_R - 1.1); return [p.lx, p.lz, 3.15]; };
const RING_ARCS = [[213, 249], [249, 291], [291, 327], [147, 111], [111, 69], [69, 33]];
export const HUB_STRINGS = Object.freeze([
  ...HUB_STALLS.map((s) => Object.freeze({ from: [HUB_TREE.lx, HUB_TREE.lz, 5.6], to: ridge(s.deg), sag: 0.55, bulbs: 12, palette: 'warm' })),
  ...RING_ARCS.map(([a, b]) => Object.freeze({ from: ridge(a), to: ridge(b), sag: 0.45, bulbs: 9, palette: 'multi' })),
]);

const HUB_STRINGS_NO_FACULTY = Object.freeze([
  ...HUB_STALLS_NO_FACULTY.map((s) => Object.freeze({ from: [HUB_TREE.lx, HUB_TREE.lz, 5.6], to: ridge(s.deg), sag: 0.55, bulbs: 12, palette: 'warm' })),
  ...RING_ARCS.filter(([a, b]) => !FACULTY_DEGS.has(a) && !FACULTY_DEGS.has(b))
    .map(([a, b]) => Object.freeze({ from: ridge(a), to: ridge(b), sag: 0.45, bulbs: 9, palette: 'multi' })),
]);

/** Strings of bulbs on the Quad square: default returns HUB_STRINGS unchanged; profErrands:true omits strings anchored to the removed FACULTY stalls. */
export function quadStrings({ profErrands = false } = {}) {
  return profErrands ? HUB_STRINGS_NO_FACULTY : HUB_STRINGS;
}

/** The Market's place: one entry. Centred between the stall and its board. */
export const HUB_MARKET = Object.freeze({ lx: -5.1, lz: 28.1, radius: 14 });

const usable = (ring) => Array.isArray(ring) && ring.length >= 3 && ring.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));

/**
 * The lawn's frame from its outline in the map data (the area QUAD_AREA_ID), or null when the outline is missing or
 * has no area. -> { w, d, hw, hd, toWorld(lx, lz) -> [x, z], toLocal(x, z) -> [lx, lz], rotY, headingOf(faceDeg) }.
 * `rotY` is the frame's turn about the vertical axis as three.js counts it; `headingOf` gives the heading the game
 * uses for a person (atan2(-dz, dx) of the way they face).
 */
export function quadFrame(ring) {
  if (!usable(ring)) return null;
  let f;
  try { f = frameOf(ring, QUAD_FRONT); } catch { return null; }
  if (!f || !(f.w > 1) || !(f.d > 1)) return null;
  const [ox, oz] = f.toWorld(0, 0), [sx, sz] = f.toWorld(0, 1), [ex, ez] = f.toWorld(1, 0);
  const fx = sx - ox, fz = sz - oz, rx = ex - ox, rz = ez - oz; // south and east, as world unit vectors
  if (![fx, fz, rx, rz].every(Number.isFinite)) return null;
  const headingOf = (faceDeg) => { const a = (Number(faceDeg) || 0) * DEG, dx = -Math.sin(a) * rx + Math.cos(a) * fx, dz = -Math.sin(a) * rz + Math.cos(a) * fz; return Math.atan2(-dz, dx); };
  return { ...f, rotY: Math.atan2(fx, fz), headingOf };
}

/** The Quad's outline in a loaded map (the object of public/data/world.json), or null. */
export function quadOutline(world) {
  const area = (world?.areas || []).find((a) => a && a.id === QUAD_AREA_ID);
  return usable(area?.ring) ? area.ring : null;
}

/**
 * Where everyone of the square stands in the world: Map id -> { x, z, heading }. Empty when the map has no usable
 * outline for the lawn: then there is no square, and every caller keeps the campus places.
 */
export function hubSpots(ring, { profErrands = false } = {}) {
  const out = new Map(), f = quadFrame(ring);
  if (!f) return out;
  for (const [id, p] of Object.entries(quadPeople({ profErrands }))) {
    const [x, z] = f.toWorld(p.lx, p.lz);
    out.set(id, { x, z, heading: f.headingOf(p.faceDeg) });
  }
  return out;
}

/** The Market's place in the world: { x, z, radius }, or null without an outline. */
export function hubMarketPlace(ring) {
  const f = quadFrame(ring);
  if (!f) return null;
  const [x, z] = f.toWorld(HUB_MARKET.lx, HUB_MARKET.lz);
  return { x, z, radius: HUB_MARKET.radius };
}
