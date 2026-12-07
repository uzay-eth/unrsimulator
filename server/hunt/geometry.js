// The solid world as the client collides with it, for the path checks (server/hunt/vertical.js, docs/SAFETY.md §11.2):
// the terrain, every landmark collider (server/hunt/landmark-solids.json, generated from src/landmarks: the stadium's
// stands, Lawlor's staircases and terrace, the Knowledge Center's arcade steps, statues, walls...) and every generic
// building collider (src/engine/engine.js: the OSM footprint from base - 2 m to the eave, or half way up a pitched
// roof; none for a building a landmark replaces without keeping its collider). The server has no three.js and the
// release ships no src/, so the building rule is repeated here and geometry.test.js checks it against the client.
//
// A solid is a vertical prism: a footprint (polygon or circle) from y0 to y1. The questions:
//  - floorAt(x, z, y): what a player at height y stands on there: the highest solid top at or below y + FLOOR_TOL, or
//    the terrain (what src/player/controller.js ground() snaps to). A top far above the feet is not a floor (a roof
//    over a walkway), so this is the surface for every landmark step and terrace with no per-landmark list.
//  - groundFloor(x, z): where a spawn or a teleport stands: exactly Controller.place (src/player/controller.js), one
//    query, max(terrain, the highest top at or below terrain + 0.6) (HF5, review Codex 6: a repeated query differed
//    from the client by up to 0.44 m on overlapping low steps). Never the top of a tall solid.
//  - insideAt(x, z, y): a body with its feet at y overlaps a solid there: the feet are more than INSIDE_M below its top,
//    the body (to BODY_TOP_M) reaches its bottom, and the point is deeper in it than the solid's skin. The skin is
//    SKIN_M, or a quarter of the solid's thickness when that is less (HF5, review N4-7: with a fixed 0.3 m skin a solid
//    thinner than 0.6 m had no inside at all, 94 landmark solids were invisible), so every solid has a core at least
//    half its thickness (>= 0.16 m on the shipped data). Solids that touch count as one (the union): a point inside
//    one footprint whose eight neighbours SKIN_M away all lie in some solid of the same height band is inside too, so
//    the 0.6 m seams between two stand rows are not corridors (review N4-7: 30 of them ran through the stands). The
//    controller keeps the body's centre 0.34 m outside every footprint it collides with (src/engine/collision.js
//    resolve), so a thinner skin never touches an honest path.
//  - blocksAt(x, z, yLo, yHi): between two accepted states with feet at yLo..yHi, the body could not have passed this
//    point: not over it (its top is more than PASS_OVER_M above yHi: a jump's apex plus a step) and not under it. The
//    same skin and union rules.
//  - solidsIn(x0, z0, x1, z1, rel): the solids near a box (HF6: the detour search in vertical.js walks round their
//    corners).
//  - sampleStep(x0, z0, x1, z1): the spacing at which a segment is sampled: 0.25 m, finer near a thin solid (0.9 x the
//    thinnest core in the cells it crosses), so no solid's core fits between two samples.
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const SKIN_M = 0.3;          // allowed overlap with a footprint's edge (the controller's radius is 0.34); less for a thin solid
export const FLOOR_TOL = 0.3;       // a top this far above the feet still counts as what they stand on
export const INSIDE_M = 0.5;        // feet this far below a solid's top, inside it: inside the solid
export const BODY_TOP_M = 1.6;      // the body's height for overlaps (the controller's is 1.75)
export const STEP_M = 0.55;         // src/player/controller.js STEP
export const JUMP_V = 7.4;          // src/player/controller.js: walking jump speed (bike 5.2, horse 6.2)
export const G = 24;                // src/player/controller.js G
export const JUMP_H = (JUMP_V * JUMP_V) / (2 * G); // 1.14 m: the highest jump
export const REACH_SLACK = 0.3;
// the highest the feet get above the last surface they stood on without a surface under them: a jump's apex, plus a
// step onto a ledge at that apex (the controller snaps onto a top within STEP), plus slack
export const REACH_M = +(JUMP_H + STEP_M + REACH_SLACK).toFixed(2); // 1.99
export const PASS_OVER_M = REACH_M;
const PLACE_STEP = 0.6;             // Controller.place: topUnder(x, z, terrain + 0.6)
const CELL = 16;
export const SAMPLE_M = 0.25;       // segment sampling (0.5 m on segments longer than 50 m), finer near thin solids
const PROBES = Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4) * SKIN_M, Math.sin((i * Math.PI) / 4) * SKIN_M]);
/** a footprint's thickness: 2 x area / perimeter (a thin box's width; half a square's side: never more than it is) */
function thickness(s) {
  if (s.cyl) return 2 * s.cyl[2];
  let a = 0, per = 0;
  const p = s.pts;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) { a += p[j][0] * p[i][1] - p[i][0] * p[j][1]; per += Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1]); }
  return per > 0 ? Math.abs(a) / per : 0;
}

function insidePoly(pts, x, z) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i], [xj, zj] = pts[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}
function edgeDist(pts, x, z) {
  let best = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [ax, az] = pts[j], [bx, bz] = pts[i];
    const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L));
    const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
    if (d < best) best = d;
  }
  return best;
}

/** world.json buildings -> the colliders src/engine/engine.js adds: [{pts, y0, y1, id}] (noCollider: ids left out) */
export function buildingSolids(world, noCollider = []) {
  const skip = new Set(noCollider);
  const out = [];
  for (const b of world.buildings || []) {
    if (!b.fp || b.fp.length < 3 || skip.has(b.id)) continue;
    // src/world/buildings.js roofModel: a pitched roof when gabled/hipped/pyramid with a ridge
    const pitched = (b.roof === 'gabled' || b.roof === 'hipped' || b.roof === 'pyramid') && b.ridge != null;
    out.push({ pts: b.fp, y0: b.base - 2, y1: pitched ? (b.eave + b.top) / 2 : b.eave, id: b.id, kind: 'building' });
  }
  return out;
}

/**
 * opts: {heightAt(x, z), solids: [{pts|cyl, y0, y1}] (landmark-solids.json), buildings: [{pts, y0, y1}]}
 * -> {terrain, floorAt, groundFloor, insideAt, blocksAt, solidsAt, count}
 */
export function createGeometry({ heightAt, solids = [], buildings = [] }) {
  const grid = new Map();
  const list = [];
  const minCore = new Map(); // cell -> the thinnest core of the solids in it (for sampleStep)
  const addSolid = (s, kind) => {
    let bb;
    if (s.cyl) { const [x, z, r] = s.cyl; bb = [x - r, z - r, x + r, z + r]; } else {
      bb = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [x, z] of s.pts) { bb[0] = Math.min(bb[0], x); bb[1] = Math.min(bb[1], z); bb[2] = Math.max(bb[2], x); bb[3] = Math.max(bb[3], z); }
    }
    const th = thickness(s), skin = Math.min(SKIN_M, th / 4);
    const e = { pts: s.pts || null, cyl: s.cyl || null, y0: s.y0, y1: s.y1, bb, kind: s.kind || kind, id: s.id, skin, core: Math.max(0.01, th - 2 * skin) };
    list.push(e);
    for (let i = Math.floor(bb[0] / CELL); i <= Math.floor(bb[2] / CELL); i++)
      for (let j = Math.floor(bb[1] / CELL); j <= Math.floor(bb[3] / CELL); j++) {
        const k = i * 100003 + j;
        (grid.get(k) || grid.set(k, []).get(k)).push(e);
        if (e.core < (minCore.get(k) ?? Infinity)) minCore.set(k, e.core);
      }
  };
  for (const s of solids) addSolid(s, 'landmark');
  for (const s of buildings) addSolid(s, 'building');
  const cellOf = (x, z) => grid.get(Math.floor(x / CELL) * 100003 + Math.floor(z / CELL)) || [];
  const contains = (s, x, z) => {
    if (x < s.bb[0] || x > s.bb[2] || z < s.bb[1] || z > s.bb[3]) return false;
    return s.cyl ? Math.hypot(x - s.cyl[0], z - s.cyl[1]) <= s.cyl[2] : insidePoly(s.pts, x, z);
  };
  // more than skin inside the footprint
  const deepIn = (s, x, z, skin) => {
    if (x < s.bb[0] + skin || x > s.bb[2] - skin || z < s.bb[1] + skin || z > s.bb[3] - skin) return false;
    if (s.cyl) return Math.hypot(x - s.cyl[0], z - s.cyl[1]) < s.cyl[2] - skin;
    return insidePoly(s.pts, x, z) && edgeDist(s.pts, x, z) > skin;
  };
  const terrain = (x, z) => { const h = heightAt(x, z); return Number.isFinite(h) ? h : 0; };

  /** floorAt for two heights at once (one pass over the cell) -> [floorAt(x, z, ya), floorAt(x, z, yb)] */
  function floors2(x, z, ya, yb) {
    const g = terrain(x, z);
    let a = g, b = g;
    const la = ya + FLOOR_TOL, lb = yb + FLOOR_TOL;
    for (const s of cellOf(x, z)) {
      if ((s.y1 > a && s.y1 <= la) || (s.y1 > b && s.y1 <= lb)) {
        if (!contains(s, x, z)) continue;
        if (s.y1 > a && s.y1 <= la) a = s.y1;
        if (s.y1 > b && s.y1 <= lb) b = s.y1;
      }
    }
    return [a, b];
  }
  function floorAt(x, z, y) {
    let best = terrain(x, z);
    const lim = y + FLOOR_TOL;
    for (const s of cellOf(x, z)) if (s.y1 > best && s.y1 <= lim && contains(s, x, z)) best = s.y1;
    return best;
  }
  // Controller.place: max(terrain, topUnder(x, z, terrain + 0.6)), one query (review Codex 6, low)
  function groundFloor(x, z) {
    const g = terrain(x, z), lim = g + PLACE_STEP;
    let f = g;
    for (const s of cellOf(x, z)) if (s.y1 > f && s.y1 <= lim && contains(s, x, z)) f = s.y1;
    return f;
  }
  // the union rule: (x, z) is inside some solid that `rel` admits, and so are its eight neighbours SKIN_M away
  function unionIn(x, z, rel, first) {
    for (const [dx, dz] of PROBES) {
      const px = x + dx, pz = z + dz;
      let hit = first && contains(first, px, pz);
      if (!hit) for (const s of cellOf(px, pz)) if (rel(s) && contains(s, px, pz)) { hit = true; break; }
      if (!hit) return false;
    }
    return true;
  }
  function deepAt(x, z, rel) {
    let edge = null;
    for (const s of cellOf(x, z)) {
      if (!rel(s)) continue;
      if (deepIn(s, x, z, s.skin)) return s;
      if (!edge && contains(s, x, z)) edge = s;
    }
    return edge && unionIn(x, z, rel, edge) ? edge : null;
  }
  /** the solid a body with its feet at y is inside, or null */
  function insideAt(x, z, y) {
    return deepAt(x, z, (s) => y < s.y1 - INSIDE_M && y + BODY_TOP_M > s.y0);
  }
  /** the solids a body with its feet between yLo and yHi (and a jump above yHi) cannot pass over or under */
  const blocks = (yLo, yHi) => (s) => s.y1 > yHi + PASS_OVER_M && yLo + BODY_TOP_M > s.y0;
  /** a solid at (x, z) a body with its feet between yLo and yHi (and a jump above yHi) cannot pass, or null */
  function blocksAt(x, z, yLo, yHi) {
    return deepAt(x, z, blocks(yLo, yHi));
  }
  /** the solids `rel` admits whose cells meet the box x0..x1, z0..z1 (each once; at most `max`, then null). meter
   * ({n, max?}), optional: counts the grid entries looked at (HF7: the detour search charges them to its budget);
   * past meter.max of them it stops with null (HF8, Codex 9: the budget is a ceiling on the work done) */
  function solidsIn(x0, z0, x1, z1, rel, max = 400, meter = null) {
    const out = new Set();
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++)
      for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++)
        for (const s of grid.get(i * 100003 + j) || []) {
          if (meter && ++meter.n > (meter.max ?? Infinity)) return null;
          if (out.has(s) || !rel(s) || s.bb[2] < x0 || s.bb[0] > x1 || s.bb[3] < z0 || s.bb[1] > z1) continue;
          out.add(s);
          if (out.size > max) return null;
        }
    return [...out];
  }
  /** the sampling step for a segment: SAMPLE_M (0.5 m beyond 50 m), at most 0.9 x the thinnest core it may cross (a
   * straight line through a core is at least the core's width long inside it) */
  function sampleStep(x0, z0, x1, z1) {
    let st = Math.hypot(x1 - x0, z1 - z0) > 50 ? 0.5 : SAMPLE_M;
    for (let i = Math.floor(Math.min(x0, x1) / CELL); i <= Math.floor(Math.max(x0, x1) / CELL); i++)
      for (let j = Math.floor(Math.min(z0, z1) / CELL); j <= Math.floor(Math.max(z0, z1) / CELL); j++) {
        const c = minCore.get(i * 100003 + j);
        if (c !== undefined && c * 0.9 < st) st = c * 0.9;
      }
    return Math.max(0.02, st);
  }
  const solidsAt = (x, z) => cellOf(x, z).filter((s) => contains(s, x, z));
  return { terrain, floorAt, floors2, groundFloor, insideAt, blocksAt, blocks, solidsIn, sampleStep, solidsAt, count: list.length, list };
}

/** the hunt's geometry from the shipped data: public/data/world.json, the terrain, landmark-solids.json */
export function loadGeometry({ campus, solidsDoc, world = null, dataDir = null }) {
  const w = world || JSON.parse(readFileSync(path.join(dataDir, 'world.json'), 'utf8'));
  return createGeometry({
    heightAt: campus.heightAt,
    solids: solidsDoc?.solids || [],
    buildings: buildingSolids(w, solidsDoc?.noCollider || []),
  });
}

let cached = null;
/** the shipped geometry (campus terrain, world.json buildings, landmark-solids.json), built once per process */
export async function defaultGeometry() {
  if (cached) return cached;
  const { campus } = await import('../ambient/sim/index.js');
  const { DATA_DIR } = await import('../ambient/sim/world.js');
  const { loadSolids } = await import('./solids.js');
  cached = loadGeometry({ campus: campus(), solidsDoc: loadSolids(), dataDir: DATA_DIR });
  return cached;
}
