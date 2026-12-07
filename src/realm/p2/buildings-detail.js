// Lane M (night/c-buildings): what turns an extruded lidar box into a building at play distance (5-40 m).
// - fittedWalls(): window bays fitted to every wall run (whole windows, no cut window at a corner) and storeys
//   fitted to the lidar wall height, with the storey grid starting at the ground floor.
// - emitContextDetail(): close-range detail for ordinary buildings (base course, door on the street side with a
//   hood or shop front, parapet coping or cornice, eave overhang and barge boards on pitched roofs, rooftop plant
//   on flat roofs, parking-deck spandrels on garages), deterministic per building id.
// - emitParkingDeck(): campus parking structures as open decks (spandrels, dark recessed floors, ramp, stair cores).
// - createClosePool(): the close detail is generated lazily per 48 m cell near the player and copied into a fixed
//   vertex pool at the end of the one building mesh (0 extra draw calls; memory fixed by quality).
//
// Hunt clearance rule (weak point 6): no Realm-only building geometry below LOW_ZONE metres above the ground
// extends past the real footprint (the building's collider). Walls are inset instead of plinths pushed outward,
// so a find is never closer to Realm-only geometry than to the classic wall. Above LOW_ZONE only cantilevered
// pieces (hoods, eaves, cornices, sills) may project. This needs no hunt data on the client.

import * as THREE from 'three';
import { inside } from '../../world/roads.js';
import { RealmP2Builder, ensureCCW, offsetRing, hashStr } from './mesh.js';
import { LAYER } from './textures.js';
import { MODE } from './materials.js';

export const LOW_ZONE = 2.4;      // metres above local ground: nothing below this may leave the footprint
export const CTX_INSET = 0.10;    // town walls sit this far inside the footprint; the base course sits on it
export const CELL = 48;           // close-detail cell size (m)
export const HOOD_REACH = 0.8;    // on campus, nothing at any height reaches further past the footprint than the
                                  // hunt generator's wall margin (server/ambient/sim/world.js WALL_MARGIN)

// close-detail radius (in / out, metres from the view focus to a cell) and pool size (triangles) per quality;
// worst case over a 40 m grid of the whole map (critic replay): 18.4k (low), 25.1k (medium), 31.9k (high) triangles
export const CLOSE = {
  high: { rIn: 150, rOut: 175, poolTris: 38000 },
  medium: { rIn: 120, rOut: 145, poolTris: 32000 },
  low: { rIn: 85, rOut: 105, poolTris: 22000 },
};

// a tiny deterministic stream per building id
export function rngOf(str) {
  let t = Math.floor(hashStr(str) * 4294967295) >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** Ring moved inward by d metres, or the ring itself when that would fold (narrow sheds, slivers). */
export function insetRing(ring, d) {
  if (d <= 0) return ring;
  const r = offsetRing(ring, d);
  if (r.length !== ring.length) return ring;
  for (const [x, z] of r) if (!inside(ring, x, z)) return ring;
  return r;
}

// ---------------------------------------------------------------------------------------------------------------
// Fitted facades. The window layers (BRICK_WIN, TIMBER_WIN, GARAGE) hold two bays per texture tile and one storey
// per tile height, windows at u 0.10-0.40 / 0.60-0.90 and v 0.30-0.83. Each wall run gets a whole number of bays,
// starting on a pier at each corner; runs too short for a window show the pier between two windows.
// ---------------------------------------------------------------------------------------------------------------
export function fittedWalls(B, layer, ring, y0, y1, {
  mode = MODE.MATTE, bayW = 3.0, storeyH = 3.4, originY = y0, hex = 0xffffff, aoBot = 0.78, aoTop = 0.88,
  topFn = null, lines = null, model = null, holes = null, seedU = 0,
} = {}) {
  if (!ring || ring.length < 3) return;
  const n = ring.length;
  const emitRun = (p, q, idx) => {
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (len < 0.02) return;
    const nb = Math.round(len / bayW);
    let u0, u1;
    if (nb < 1 || len < bayW * 0.55) {
      const span = Math.min(0.12, len / (2 * bayW));
      u0 = 0.5 - span * 0.5; u1 = 0.5 + span * 0.5;
    } else {
      u0 = 0; u1 = nb * 0.5;
    }
    const shift = ((idx * 7 + seedU) % 23); // integer shift: same picture, different lit-window pattern per run
    u0 += shift; u1 += shift;
    // split the run where a roof crease crosses it so gable walls follow the roof line
    const ts = [0];
    if (topFn && lines && lines.length && model?.toUV) {
      const P = model.toUV(p[0], p[1]), Q = model.toUV(q[0], q[1]);
      const cut = [];
      for (const [a, b, c] of lines) {
        const dp = a * P[0] + b * P[1] - c, dq = a * Q[0] + b * Q[1] - c;
        if ((dp > 0 && dq < 0) || (dp < 0 && dq > 0)) cut.push(dp / (dp - dq));
      }
      cut.sort((x, y) => x - y);
      ts.push(...cut);
    }
    ts.push(1);
    for (let k = 0; k < ts.length - 1; k++) {
      const ta = ts[k], tb = ts[k + 1];
      if (tb - ta < 1e-4) continue;
      const a = [p[0] + (q[0] - p[0]) * ta, p[1] + (q[1] - p[1]) * ta];
      const b = [p[0] + (q[0] - p[0]) * tb, p[1] + (q[1] - p[1]) * tb];
      const ya = topFn ? topFn(a[0], a[1]) : y1;
      const yb = topFn ? topFn(b[0], b[1]) : y1;
      const ua = u0 + (u1 - u0) * ta, ub = u0 + (u1 - u0) * tb;
      B.quad(layer, mode,
        [a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], yb, b[1]], [a[0], ya, a[1]],
        [ua, (y0 - originY) / storeyH], [ub, (y0 - originY) / storeyH], [ub, (yb - originY) / storeyH], [ua, (ya - originY) / storeyH],
        hex, aoBot, aoBot, aoTop, aoTop);
    }
  };
  for (let i = 0; i < n; i++) emitRun(ring[i], ring[(i + 1) % n], i);
  if (holes) {
    for (const h of holes) {
      if (!h || h.length < 3) continue;
      // courtyard walls face into the courtyard: walk the hole clockwise
      const cw = ensureCCW(h).slice().reverse();
      for (let i = 0; i < cw.length; i++) emitRun(cw[i], cw[(i + 1) % cw.length], i + 3);
    }
  }
}

/** Storey height that fits a whole number of storeys into a wall of height h. */
export function fitStorey(h, target) {
  const n = Math.max(1, Math.round(h / target));
  return Math.min(4.8, Math.max(2.6, h / n));
}

// ---------------------------------------------------------------------------------------------------------------
// Street index (roads and footpaths), for the side a door faces
// ---------------------------------------------------------------------------------------------------------------
const STREET_KINDS = new Set(['residential', 'service', 'tertiary', 'secondary', 'primary', 'unclassified', 'living_street', 'footway', 'pedestrian', 'path', 'cycleway', 'tertiary_link', 'secondary_link']);
export function buildStreetIndex(world) {
  const C = 32, g = new Map();
  for (const r of world.roads) {
    if (!STREET_KINDS.has(r.kind) || r.tunnel || r.pts.length < 2) continue;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [x0, z0] = r.pts[i], [x1, z1] = r.pts[i + 1];
      const seg = [x0, z0, x1, z1];
      for (let ci = Math.floor(Math.min(x0, x1) / C); ci <= Math.floor(Math.max(x0, x1) / C); ci++) {
        for (let cj = Math.floor(Math.min(z0, z1) / C); cj <= Math.floor(Math.max(z0, z1) / C); cj++) {
          const k = ci + ',' + cj;
          let a = g.get(k); if (!a) g.set(k, a = []);
          a.push(seg);
        }
      }
    }
  }
  return (x, z, maxD) => {
    let best = maxD;
    const ci = Math.floor(x / C), cj = Math.floor(z / C);
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
      const a = g.get(i + ',' + j);
      if (!a) continue;
      for (const [x0, z0, x1, z1] of a) {
        const dx = x1 - x0, dz = z1 - z0, L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / L2));
        const d = Math.hypot(x - (x0 + dx * t), z - (z0 + dz * t));
        if (d < best) best = d;
      }
    }
    return best;
  };
}

// edges of a CCW ring with outward normals
function ringEdges(ring) {
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    out.push({ i, a, b, len, tx: dx / len, tz: dz / len, nx: -dz / len, nz: dx / len, mx: (a[0] + b[0]) / 2, mz: (a[1] + b[1]) / 2, rotY: Math.atan2(-dz, dx) });
  }
  return out;
}
// Outward normal of a ring from ensureCCW is (-dz, dx)/len (src/landmarks/lib.js analyzeFootprint).
// Check once with a point test so a flipped convention can never put a door inside the building.
function outwardOk(ring, e) {
  return !inside(ring, e.mx + e.nx * 0.6, e.mz + e.nz * 0.6);
}

/** Vertical band on the outside of a ring: front faces from y0 to y1, plus optional top and bottom ledges. */
export function band(B, layer, outer, innerRing, y0, y1, hex, { front = true, top = false, bottom = false, mode = MODE.MATTE, tileW = 3.5, tileH = 2.0, aoBot = 0.8, aoTop = 1.0 } = {}) {
  const n = outer.length;
  let u = 0;
  for (let i = 0; i < n; i++) {
    const p = outer[i], q = outer[(i + 1) % n];
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (len < 0.03) continue;
    const un = u + len / tileW;
    if (front) B.quad(layer, mode, [p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]], [u, y0 / tileH], [un, y0 / tileH], [un, y1 / tileH], [u, y1 / tileH], hex, aoBot, aoBot, aoTop, aoTop);
    if (innerRing) {
      const pi = innerRing[i], qi = innerRing[(i + 1) % n];
      if (top) B.quad(layer, mode, [p[0], y1, p[1]], [q[0], y1, q[1]], [qi[0], y1, qi[1]], [pi[0], y1, pi[1]], [u, 0], [un, 0], [un, 0.1], [u, 0.1], hex, 1, 1, 1, 1);
      if (bottom) B.quad(layer, mode, [pi[0], y0, pi[1]], [qi[0], y0, qi[1]], [q[0], y0, q[1]], [p[0], y0, p[1]], [u, 0], [un, 0], [un, 0.1], [u, 0.1], hex, 0.6, 0.6, 0.6, 0.6);
    }
    u = un;
  }
}

/** Box without its bottom face (rooftop plant, hoods seen from below keep their bottom via addBox). */
function roofBox(B, layer, x, y0, z, sx, sy, sz, hex, rotY, mode) {
  B.addBox(layer, x, y0, z, sx, sy, sz, hex, rotY, { mode, tileW: 3.0, tileH: 2.4 });
}

// ---------------------------------------------------------------------------------------------------------------
// Close detail for one ordinary (town) building. spec comes from addContextBase in buildings.js.
// ---------------------------------------------------------------------------------------------------------------
export function emitContextDetail(B, s, streetDist, heightAt) {
  const { b, ring, inner, cls, r } = s;
  const rnd = rngOf(b.id + 'm');
  B.setBuilding(cls, r);
  const wallH = b.eave - b.base;
  const edges = ringEdges(ring);
  if (!edges.length) return;
  const flip = !outwardOk(ring, edges.reduce((m, e) => (e.len > m.len ? e : m), edges[0]));
  if (flip) for (const e of edges) { e.nx = -e.nx; e.nz = -e.nz; }
  const gMin = s.gMin;
  // highest ground along the walls: everything that projects past the footprint must clear it by LOW_ZONE
  let gTop = -Infinity;
  for (const e of edges) gTop = Math.max(gTop, heightAt(e.a[0], e.a[1]), heightAt(e.mx, e.mz));
  const clearY = gTop + LOW_ZONE;

  const trimHexEarly = [0xe8dcc6, 0xdcd0bb, 0xf0e6d4, 0xd4c7b0][Math.floor(hashStr(b.id + 'trim') * 4)];
  // 1. base course on the footprint line (walls stand CTX_INSET behind it)
  if (!s.isSmall || s.area > 40) {
    const bcH = s.isHouse ? 0.35 + rnd() * 0.3 : 0.55 + rnd() * 0.45;
    const stoneHex = [0xd8d0c2, 0xc9c0b0, 0xe2d8c6, 0xbdb4a6][Math.floor(rnd() * 4)];
    band(B, s.isHouse && rnd() < 0.5 ? LAYER.SANDSTONE : LAYER.STONE, ring, inner, gMin - 0.4, Math.max(b.base, gTop - 0.15) + bcH, stoneHex, { top: true, tileW: 3.2, tileH: 2.0, aoBot: 0.7, aoTop: 0.95 });
  }

  // on campus (where finds can lie) hoods and awnings stop within HOOD_REACH of the footprint
  const onCampus = s.campusRing ? inside(s.campusRing, (s.bbox[0] + s.bbox[2]) / 2, (s.bbox[1] + s.bbox[3]) / 2) : false;
  const trimHex = trimHexEarly;
  const woodHex = [0xe0ccb4, 0xd2b89c, 0xc9ad90, 0xe8d6c0][Math.floor(rnd() * 4)];

  // 1b. windows on sandstone walls (the sandstone layer has no windows): per fitted bay and storey, a quad mapped
  //     to the sash-window cell of BRICK_WIN (u 0.10-0.40, v 0.30-0.83, so the lit-window schedule works per
  //     window) and a stone sill, 3 cm proud of the inset wall (inside the footprint)
  if (s.wallLayer === LAYER.SANDSTONE && !s.isSmall) {
    const wr = inner;
    const sH = s.storeyH;
    const bayW = s.isHouse ? 2.7 : 3.0;
    let col = Math.floor(rnd() * 8) * 2;
    // at most ~120 windows per building, spread over every wall: rows per bay and a bay stride from the total
    let totalBays = 0;
    for (let i = 0; i < wr.length; i++) {
      const p = wr[i], q = wr[(i + 1) % wr.length];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (Math.round(len / bayW) >= 1 && len >= bayW * 0.7) totalBays += Math.round(len / bayW);
    }
    const maxRows = Math.max(1, Math.min(6, Math.floor(120 / Math.max(1, totalBays))));
    const stride = Math.max(1, Math.ceil(totalBays / 120));
    let bayIx = 0;
    const topAt = s.model ? (x, z) => s.model.h(x, z) : () => b.eave;
    for (let i = 0; i < wr.length; i++) {
      const p = wr[i], q = wr[(i + 1) % wr.length];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const nb = Math.round(len / bayW);
      if (nb < 1 || len < bayW * 0.7) continue;
      const tx = (q[0] - p[0]) / len, tz = (q[1] - p[1]) / len;
      let nx = -tz, nz = tx;
      if (inside(ring, (p[0] + q[0]) / 2 + nx * 0.5, (p[1] + q[1]) / 2 + nz * 0.5) && !inside(ring, (p[0] + q[0]) / 2 - nx * 0.5, (p[1] + q[1]) / 2 - nz * 0.5)) { nx = -nx; nz = -nz; }
      const bw = len / nb, ww = Math.min(1.6, bw * 0.5);
      for (let k = 0; k < nb; k++) {
        if ((bayIx++) % stride) continue;
        const um = (k + 0.5) * bw;
        const cx = p[0] + tx * um + nx * 0.03, cz = p[1] + tz * um + nz * 0.03;
        const wallTop = Math.min(topAt(p[0] + tx * (um - ww / 2), p[1] + tz * (um - ww / 2)), topAt(p[0] + tx * (um + ww / 2), p[1] + tz * (um + ww / 2)));
        col = (col + 2) % 32;
        for (let row = 0; row < 6; row++) {
          const y0 = s.originY + row * sH + sH * 0.30, y1 = s.originY + row * sH + sH * 0.83;
          if (y1 > wallTop - 0.25 || row >= maxRows) break;
          const A = [cx - tx * ww / 2, y0, cz - tz * ww / 2], Bq = [cx + tx * ww / 2, y0, cz + tz * ww / 2];
          const C = [cx + tx * ww / 2, y1, cz + tz * ww / 2], D = [cx - tx * ww / 2, y1, cz - tz * ww / 2];
          B.quad(LAYER.BRICK_WIN, MODE.MATTE, A, Bq, C, D, [col + 0.10, row + 0.30], [col + 0.40, row + 0.30], [col + 0.40, row + 0.83], [col + 0.10, row + 0.83], 0xffffff, 0.9, 0.9, 1, 1);
          // stone sill: front and top, 6 cm proud of the wall
          const sw = ww / 2 + 0.12, so = 0.03;
          const s0 = y0 - 0.12;
          const F = (u, o, y) => [cx + tx * u + nx * o, y, cz + tz * u + nz * o];
          B.quad(LAYER.SANDSTONE, MODE.MATTE, F(-sw, so, s0), F(sw, so, s0), F(sw, so, y0), F(-sw, so, y0), [0, 0], [1, 0], [1, 0.1], [0, 0.1], trimHexEarly, 0.85, 0.85, 1, 1);
          B.quad(LAYER.SANDSTONE, MODE.MATTE, F(-sw, so, y0), F(sw, so, y0), F(sw, -0.03, y0), F(-sw, -0.03, y0), [0, 0], [1, 0], [1, 0.1], [0, 0.1], trimHexEarly, 1, 1, 1, 1);
        }
      }
    }
  }

  // 2. first-floor string course on masonry buildings of three storeys or more
  if (!s.isHouse && !s.isSmall && !s.isGarage && s.storeys >= 3) {
    const y = s.originY + s.storeyH;
    band(B, LAYER.SANDSTONE, ring, inner, y - 0.12, y + 0.12, trimHex, { top: true, bottom: true, tileW: 4.0, tileH: 2.0 });
  }

  // 3. roof edge; first a soffit strip under the roof edge from the footprint line back to the inset wall
  if (inner !== ring && inner.length === ring.length) {
    const hAt = s.model ? (x, z) => s.model.h(x, z) : () => b.eave;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length], pi = inner[i], qi = inner[(i + 1) % ring.length];
      B.quad(LAYER.WOOD, MODE.MATTE, [pi[0], hAt(pi[0], pi[1]) - 0.01, pi[1]], [qi[0], hAt(qi[0], qi[1]) - 0.01, qi[1]], [q[0], hAt(q[0], q[1]) - 0.01, q[1]], [p[0], hAt(p[0], p[1]) - 0.01, p[1]], [0, 0], [1, 0], [1, 0.1], [0, 0.1], 0xb9a58e, 0.55, 0.55, 0.55, 0.55);
    }
  }
  if (s.flat) {
    if (s.hasParapet) {
      // parapet (near tier) stands on the footprint from eave to eave + 0.55: add its inner face and a coping
      const ph = 0.55;
      const cop = offsetRing(ring, -0.08);
      const inIn = insetRing(ring, 0.26);
      band(B, LAYER.SANDSTONE, inIn.slice().reverse(), null, b.eave, b.eave + ph, 0xcfc4b0, { tileW: 4.0 });
      if (b.eave + ph >= clearY) band(B, LAYER.STONE, cop, inIn, b.eave + ph, b.eave + ph + 0.14, 0xb8b0a2, { top: true, bottom: true, tileW: 4.0 });
    } else if (!s.isSmall) {
      // cornice band (stone) or timber fascia (houses, timber walls), above the low zone
      const out = offsetRing(ring, s.isHouse ? -0.32 : -0.18);
      const timber = s.isHouse || s.wallLayer === LAYER.TIMBER_WIN;
      const y1 = b.eave + (timber ? 0.12 : 0.18);
      const y0 = Math.max(b.eave - (timber ? 0.26 : 0.34), clearY);
      if (y1 > y0 + 0.1) band(B, timber ? LAYER.WOOD : LAYER.SANDSTONE, out, inner, y0, y1, timber ? woodHex : trimHex, { top: true, bottom: true, tileW: 4.0 });
    }
  } else if (s.model) {
    // pitched: eave lip continuing each roof plane past the wall, fascia board, and barge boards on gables
    const m = s.model;
    const ov = s.isHouse ? 0.42 : 0.34;
    for (const e of edges) {
      const ha = m.h(e.a[0], e.a[1]), hb = m.h(e.b[0], e.b[1]);
      const isEave = Math.abs(ha - b.eave) < 0.06 && Math.abs(hb - b.eave) < 0.06;
      if (isEave) {
        const probe = 1.2;
        const hin = m.h(e.mx - e.nx * probe, e.mz - e.nz * probe);
        const slope = Math.max(0, (hin - b.eave) / probe);
        const yo = b.eave - slope * ov;
        if (yo - 0.2 < clearY) continue;
        const A = [e.a[0], b.eave + 0.02, e.a[1]], Bq = [e.b[0], b.eave + 0.02, e.b[1]];
        const C = [e.b[0] + e.nx * ov, yo, e.b[1] + e.nz * ov], D = [e.a[0] + e.nx * ov, yo, e.a[1] + e.nz * ov];
        B.quad(s.roofLayer, s.roofMode, D, C, Bq, A, [0, 0], [e.len / 3.2, 0], [e.len / 3.2, ov / 2.8], [0, ov / 2.8], s.roofHex, 0.82, 0.82, 0.95, 0.95);
        B.quad(s.roofLayer, s.roofMode, A, Bq, C, D, [0, 0], [e.len / 3.2, 0], [e.len / 3.2, ov / 2.8], [0, ov / 2.8], 0x9a948a, 0.5, 0.5, 0.5, 0.5);
        const f0 = yo - 0.2;
        B.quad(LAYER.WOOD, MODE.MATTE, [D[0], f0, D[2]], [C[0], f0, C[2]], [C[0], yo + 0.02, C[2]], [D[0], yo + 0.02, D[2]], [0, 0], [e.len / 3.0, 0], [e.len / 3.0, 0.1], [0, 0.1], woodHex, 0.8, 0.8, 0.95, 0.95);
      } else if (e.len > 2) {
        // gable: barge board following the roof line, 0.12 proud of the footprint
        const steps = 6;
        for (let k = 0; k < steps; k++) {
          const t0 = k / steps, t1 = (k + 1) / steps;
          const x0 = e.a[0] + (e.b[0] - e.a[0]) * t0 + e.nx * 0.12, z0 = e.a[1] + (e.b[1] - e.a[1]) * t0 + e.nz * 0.12;
          const x1 = e.a[0] + (e.b[0] - e.a[0]) * t1 + e.nx * 0.12, z1 = e.a[1] + (e.b[1] - e.a[1]) * t1 + e.nz * 0.12;
          const y0 = m.h(e.a[0] + (e.b[0] - e.a[0]) * t0, e.a[1] + (e.b[1] - e.a[1]) * t0);
          const y1 = m.h(e.a[0] + (e.b[0] - e.a[0]) * t1, e.a[1] + (e.b[1] - e.a[1]) * t1);
          if (Math.max(y0, y1) - b.eave < 0.15 || Math.min(y0, y1) - 0.24 < clearY) continue;
          B.quad(LAYER.WOOD, MODE.MATTE, [x0, y0 - 0.24, z0], [x1, y1 - 0.24, z1], [x1, y1 + 0.06, z1], [x0, y0 + 0.06, z0], [0, 0], [1, 0], [1, 0.1], [0, 0.1], woodHex, 0.8, 0.8, 0.95, 0.95);
        }
      }
    }
  }

  // 4. entrance on the street side (doors and shop fronts sit on the wall, inside the footprint)
  if (!s.isSmall && !s.isGarage && wallH >= 2.8) {
    let best = null;
    const minLen = s.isHouse ? 3.2 : 5.0;
    for (const e of edges) {
      if (e.len < minLen) continue;
      for (const f of [0.35, 0.5, 0.65]) {
        const x = e.a[0] + (e.b[0] - e.a[0]) * f, z = e.a[1] + (e.b[1] - e.a[1]) * f;
        const ox = x + e.nx * 2.5, oz = z + e.nz * 2.5;
        if (inside(ring, ox, oz)) continue;
        const d = streetDist(ox, oz, 40);
        const score = d - Math.min(e.len, 30) * 0.08 + Math.abs(f - 0.5) * 2;
        if (!best || score < best.score) best = { score, e, f, x, z };
      }
    }
    if (best) {
      const { e } = best;
      const along = (best.f - 0.5) * e.len;
      const gy = Math.min(Math.max(heightAt(best.x + e.nx * 0.6, best.z + e.nz * 0.6), b.base - 0.4), b.base + 1.2);
      const w0x = best.x - e.nx * CTX_INSET, w0z = best.z - e.nz * CTX_INSET; // wall plane
      const dOut = 0.03;
      const P = (u, v, y) => [w0x + e.tx * u + e.nx * v, y, w0z + e.tz * u + e.nz * v];
      if (s.isShop && e.len >= 7) {
        // shop front: glazing across most of the ground floor, timber sign fascia above, cantilevered awning
        const half = Math.min(e.len * 0.5 - 0.8, 9);
        const gh = Math.min(3.0, s.storeyH - 0.4);
        const ug = (dir) => dir * half - along; // relative to the chosen point
        B.quad(LAYER.CIVIC_GLASS, MODE.GLASS, P(ug(-1), dOut, gy + 0.45), P(ug(1), dOut, gy + 0.45), P(ug(1), dOut, gy + gh), P(ug(-1), dOut, gy + gh), [0, 0], [half * 2 / 3.0, 0], [half * 2 / 3.0, 1], [0, 1], 0xffffff);
        const sy = gy + gh + 0.05;
        B.addBox(LAYER.WOOD, w0x + e.tx * (-along), sy, w0z + e.tz * (-along), half * 2 + 0.4, 0.7, 0.16, woodHex, e.rotY, { tileW: 3.0, tileH: 1.0 });
        if (sy - 0.12 >= clearY) {
          const aw = [0x8a4a3a, 0x3f5e57, 0x6a5a3a, 0x4a4f63][Math.floor(rnd() * 4)];
          const ad = onCampus ? HOOD_REACH : 1.5;
          const ax = w0x + e.tx * (-along) + e.nx * (ad / 2), az = w0z + e.tz * (-along) + e.nz * (ad / 2);
          B.addBox(LAYER.WOOD, ax, sy - 0.12, az, half * 2, 0.1, ad, aw, e.rotY, { mode: MODE.SOLID });
        }
      } else {
        const dw = s.isHouse ? 1.05 : 1.6 + rnd() * 0.6;
        const dh = s.isHouse ? 2.2 : 2.5;
        // dark glazed door (lit by the window schedule at night) with a stone surround
        B.quad(LAYER.CIVIC_GLASS, MODE.GLASS, P(-dw / 2, dOut, gy), P(dw / 2, dOut, gy), P(dw / 2, dOut, gy + dh), P(-dw / 2, dOut, gy + dh), [0.05, 0], [0.95, 0], [0.95, 0.9], [0.05, 0.9], 0xd8d0c4);
        const surround = s.isHouse ? woodHex : trimHex;
        const lay = s.isHouse ? LAYER.WOOD : LAYER.SANDSTONE;
        for (const sx of [-1, 1]) {
          const c = P(sx * (dw / 2 + 0.11), 0.0, 0);
          B.addBox(lay, c[0], gy, c[2], 0.22, dh + 0.1, 0.16, surround, e.rotY, { tileW: 1.5, tileH: 2.5 });
        }
        const lc = P(0, 0.0, 0);
        B.addBox(lay, lc[0], gy + dh + 0.05, lc[2], dw + 0.5, 0.32, 0.18, surround, e.rotY, { tileW: 2.0, tileH: 1.0 });
        // hood above the low zone: a small gabled porch hood on houses, a flat canopy elsewhere
        let gHood = gTop;
        for (const v of [0.4, 1.3]) for (const u of [-dw, 0, dw]) { const q = P(u, v, 0); gHood = Math.max(gHood, heightAt(q[0], q[2])); }
        const hy = Math.max(gy + dh + 0.4, gHood + LOW_ZONE + 0.3);
        if (hy + 0.5 < b.eave + 0.3) {
          const hd = onCampus ? (s.isHouse ? HOOD_REACH - 0.3 : HOOD_REACH) : (s.isHouse ? 0.95 : 1.2);
          const hc = P(0, hd / 2, 0);
          if (s.isHouse) {
            const fr = { toWorld: (lx, lz) => [hc[0] + e.tx * lx + e.nx * lz, hc[2] + e.tz * lx + e.nz * lz], rotY: e.rotY };
            B.addLocalGable(s.wallLayer === LAYER.TIMBER_WIN ? LAYER.TIMBER_WIN : LAYER.WOOD, s.roofLayer, fr, 0, hy, 0, dw + 0.9, 0.75, hd, 0xf2e7d2, s.roofHex, 0, s.roofMode);
          } else {
            const copper = rnd() < 0.35;
            B.addBox(copper ? LAYER.COPPER : LAYER.WOOD, hc[0], hy, hc[2], dw + 1.2, 0.2, hd, copper ? 0xd8eee5 : woodHex, e.rotY, { mode: copper ? MODE.METAL : MODE.MATTE, tileW: 2.0, tileH: 1.0 });
          }
        }
      }
    }
  }

  // 5. rooftop plant on flat non-house roofs
  if (s.flat && !s.isHouse && !s.isSmall && s.area >= 180 && wallH >= 4.0) {
    const top = b.eave;
    const bb = s.bbox;
    const nUnits = Math.min(4, 1 + Math.floor(s.area / 520));
    const placed = [];
    const ang = edges.reduce((m, e) => (e.len > m.len ? e : m), edges[0]).rotY;
    const bulk = wallH > 7.5 && s.area > 380;
    for (let k = 0; k < nUnits + (bulk ? 1 : 0); k++) {
      const isBulk = bulk && k === 0;
      const kind = isBulk ? 'bulk' : rnd() < 0.3 ? 'vent' : 'hvac';
      const sx = isBulk ? 2.6 + rnd() * 0.8 : kind === 'vent' ? 0.45 : 1.3 + rnd() * 1.1;
      const sz = isBulk ? 3.0 + rnd() : kind === 'vent' ? 0.45 : 0.9 + rnd() * 0.7;
      const sy = isBulk ? 2.7 : kind === 'vent' ? 1.1 + rnd() * 0.8 : 1.0 + rnd() * 0.5;
      const rad = Math.hypot(sx, sz) * 0.5 + 0.9;
      for (let t = 0; t < 24; t++) {
        const x = bb[0] + rnd() * (bb[2] - bb[0]), z = bb[1] + rnd() * (bb[3] - bb[1]);
        let ok = inside(ring, x, z);
        for (let a = 0; a < 8 && ok; a++) if (!inside(ring, x + Math.cos(a * 0.785) * rad, z + Math.sin(a * 0.785) * rad)) ok = false;
        if (ok && b.holes) for (const h of b.holes) if (inside(h, x, z)) ok = false;
        if (!ok || placed.some((q) => Math.hypot(q[0] - x, q[1] - z) < rad + q[2])) continue;
        placed.push([x, z, rad]);
        if (isBulk) {
          roofBox(B, s.wallLayer === LAYER.TIMBER_WIN ? LAYER.BRICK_PLAIN : (s.wallLayer === LAYER.SANDSTONE ? LAYER.SANDSTONE : LAYER.BRICK_PLAIN), x, top, z, sx, sy, sz, s.wallHex, ang, MODE.MATTE);
          roofBox(B, LAYER.STONE, x, top + sy, z, sx + 0.3, 0.16, sz + 0.3, 0xb8b0a2, ang, MODE.MATTE);
        } else {
          roofBox(B, LAYER.WOOD, x, top, z, sx, sy, sz, kind === 'vent' ? 0x6d6f72 : [0xa9adb0, 0x9aa0a4, 0xb4b2aa][Math.floor(rnd() * 3)], ang + (rnd() < 0.5 ? 0 : Math.PI / 2), MODE.SOLID);
        }
        break;
      }
    }
  }

  // 6. town parking garages: deck spandrels proud of the arcade walls, light poles and a stair core on top
  if (s.isGarage) {
    const levels = Math.max(2, Math.round(wallH / 3.1));
    const H = wallH / levels;
    for (let k = 1; k < levels; k++) {
      const y = s.originY + k * H;
      band(B, LAYER.SANDSTONE, ring, inner, y - 0.35, y + 0.95, 0xd9d0bf, { top: true, bottom: true, tileW: 4.5, tileH: 2.0 });
    }
    band(B, LAYER.SANDSTONE, ring, insetRing(ring, 0.25), b.eave, b.eave + 1.05, 0xd9d0bf, { top: true, tileW: 4.5 });
    garageRoof(B, ring, b.eave, s.bbox, rnd, edges);
  }
}

function garageRoof(B, ring, y, bb, rnd, edges) {
  const longest = edges.reduce((m, e) => (e.len > m.len ? e : m), edges[0]);
  // stair core: flat-roofed stone tower with a glazed stair slot (no pitched roof)
  for (let t = 0; t < 30; t++) {
    const x = bb[0] + rnd() * (bb[2] - bb[0]), z = bb[1] + rnd() * (bb[3] - bb[1]);
    let ok = true;
    for (const [dx, dz] of [[0, 0], [3, 3], [-3, 3], [3, -3], [-3, -3]]) if (!inside(ring, x + dx, z + dz)) ok = false;
    if (!ok) continue;
    B.addBox(LAYER.STONE, x, y - 0.2, z, 4.4, 3.8, 4.4, 0xddd5c6, longest.rotY, { tileW: 3.4, tileH: 2.4 });
    B.addBox(LAYER.CIVIC_GLASS, x + longest.nx * 2.22, y + 0.4, z + longest.nz * 2.22, 1.2, 3.0, 0.08, 0xffffff, longest.rotY, { mode: MODE.GLASS, tileW: 1.2, tileH: 3.0 });
    B.addBox(LAYER.STONE, x, y + 3.6, z, 4.9, 0.22, 4.9, 0xb3ab9d, longest.rotY, { tileW: 3.0, tileH: 1.0 });
    break;
  }
  // light poles on the roof deck
  let poles = 0;
  for (let t = 0; t < 40 && poles < 4; t++) {
    const x = bb[0] + rnd() * (bb[2] - bb[0]), z = bb[1] + rnd() * (bb[3] - bb[1]);
    if (!inside(ring, x, z) || !inside(ring, x + 2, z + 2) || !inside(ring, x - 2, z - 2)) continue;
    B.addBox(LAYER.WOOD, x, y, z, 0.16, 5.2, 0.16, 0x5c5f62, 0, { mode: MODE.SOLID });
    B.addBox(LAYER.WOOD, x, y + 5.2, z, 0.7, 0.18, 0.32, 0xffd690, longest.rotY, { mode: MODE.GLOW });
    poles++;
  }
}

// Rooftop plant on campus lab-block flat roofs (close tier), kept clear of the central clerestory monitor.
export function emitCampusRoofPlant(B, { b, ring, frame, roofY, mon, cls, r }) {
  B.setBuilding(cls, r);
  const rnd = rngOf(b.id + 'plant');
  const area = Math.abs(frame.area || 0);
  const n = Math.min(5, 1 + Math.floor(area / 600));
  const placed = [];
  for (let k = 0; k < n; k++) {
    const vent = rnd() < 0.3;
    const sx = vent ? 0.5 : 1.4 + rnd() * 1.2, sz = vent ? 0.5 : 1.0 + rnd() * 0.8, sy = vent ? 1.2 + rnd() * 0.8 : 1.0 + rnd() * 0.6;
    const rad = Math.hypot(sx, sz) * 0.5 + 1.2;
    for (let t = 0; t < 24; t++) {
      const lx = (rnd() - 0.5) * frame.w, lz = (rnd() - 0.5) * frame.d;
      if (mon && Math.abs(lx) < mon.w / 2 + rad && Math.abs(lz) < mon.d / 2 + rad) continue;
      const [x, z] = frame.toWorld(lx, lz);
      let ok = inside(ring, x, z);
      for (let a = 0; a < 8 && ok; a++) if (!inside(ring, x + Math.cos(a * 0.785) * rad, z + Math.sin(a * 0.785) * rad)) ok = false;
      if (!ok || placed.some((q) => Math.hypot(q[0] - x, q[1] - z) < rad + q[2])) continue;
      placed.push([x, z, rad]);
      roofBox(B, LAYER.WOOD, x, roofY, z, sx, sy, sz, vent ? 0x6d6f72 : [0xa9adb0, 0x9aa0a4, 0xb4b2aa][Math.floor(rnd() * 3)], frame.rotY + (rnd() < 0.5 ? 0 : Math.PI / 2), MODE.SOLID);
      break;
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Campus parking structures as open decks (near tier). Everything at ground level stays inside the footprint.
// ---------------------------------------------------------------------------------------------------------------
export function emitParkingDeck(B, b, frame, r, eaveY) {
  const ring = frame.ring;
  const base = b.base;
  const levels = Math.max(2, Math.round((eaveY - base) / 3.3));
  const H = (eaveY - base) / levels;
  const face = insetRing(ring, 0.14);  // spandrel faces, piers stand proud on the footprint line
  const back = insetRing(ring, 2.6);   // dark back of each open floor
  const upH = 1.05, slab = 0.38;
  const edges = ringEdges(ring);
  const darkHex = 0x2b2926, ceilHex = 0x57534d;
  for (let k = 0; k < levels; k++) {
    const fy = base + k * H;
    const y0 = k === 0 ? base - 2.2 : fy - slab;
    // solid upstand + slab edge (the spandrel), with its top and underside
    band(B, LAYER.STONE, face, back, y0, fy + upH, 0xe2dbd0, { top: true, bottom: k > 0, tileW: 4.0, tileH: 2.2, aoBot: 0.75 });
    // the open floor behind: dark back wall, deck soffit above, a strip of ceiling light
    const oy0 = fy + upH, oy1 = base + (k + 1) * H - slab;
    if (oy1 - oy0 > 0.6 && back !== ring) {
      const bn = back.length;
      for (let i = 0; i < bn; i++) {
        const p = back[i], q = back[(i + 1) % bn];
        const fp = face[i], fq = face[(i + 1) % bn];
        if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.05) continue;
        B.quad(LAYER.WOOD, MODE.SOLID, [p[0], oy0 - 0.4, p[1]], [q[0], oy0 - 0.4, q[1]], [q[0], oy1, q[1]], [p[0], oy1, p[1]], [0, 0], [1, 0], [1, 1], [0, 1], darkHex, 0.7, 0.7, 0.9, 0.9);
        B.quad(LAYER.WOOD, MODE.SOLID, [fq[0], oy1, fq[1]], [fp[0], oy1, fp[1]], [p[0], oy1, p[1]], [q[0], oy1, q[1]], [0, 0], [1, 0], [1, 1], [0, 1], ceilHex, 0.62, 0.62, 0.62, 0.62);
        // ceiling light strip just under the soffit at the back
        B.quad(LAYER.WOOD, MODE.GLOW, [p[0] + (fp[0] - p[0]) * 0.04, oy1 - 0.14, p[1] + (fp[1] - p[1]) * 0.04], [q[0] + (fq[0] - q[0]) * 0.04, oy1 - 0.14, q[1] + (fq[1] - q[1]) * 0.04], [q[0] + (fq[0] - q[0]) * 0.04, oy1 - 0.02, q[1] + (fq[1] - q[1]) * 0.04], [p[0] + (fp[0] - p[0]) * 0.04, oy1 - 0.02, p[1] + (fp[1] - p[1]) * 0.04], [0, 0], [1, 0], [1, 1], [0, 1], 0xf2d49a);
        // deck floor seen through the opening
        B.quad(LAYER.WOOD, MODE.SOLID, [fp[0], oy0 - 0.4, fp[1]], [fq[0], oy0 - 0.4, fq[1]], [q[0], oy0 - 0.4, q[1]], [p[0], oy0 - 0.4, p[1]], [0, 0], [1, 0], [1, 1], [0, 1], 0x6b665e, 0.8, 0.8, 0.8, 0.8);
      }
    }
  }
  // parapet on the roof deck (on the face ring), coping on top
  band(B, LAYER.SANDSTONE, face, insetRing(ring, 0.4), eaveY - slab, eaveY + 1.1, 0xe2d8c5, { top: true, bottom: false, tileW: 4.5, tileH: 2.0 });
  // piers on the footprint line at bay spacing (inside the footprint, proud of the spandrels)
  for (const e of edges) {
    if (e.len < 6) continue;
    const bays = Math.max(1, Math.round(e.len / 8.5));
    for (let i = 0; i <= bays; i++) {
      const u = Math.max(-e.len * 0.5 + 0.42, Math.min(e.len * 0.5 - 0.42, -e.len * 0.5 + (e.len * i) / bays));
      const inset = 0.34;
      const px = e.mx + e.tx * u - e.nx * inset, pz = e.mz + e.tz * u - e.nz * inset;
      B.addBox(LAYER.STONE, px, base - 0.3, pz, 0.8, eaveY + 1.1 - base + 0.3, 0.66, 0xddd6c8, e.rotY, { tileW: 3.0, tileH: 3.0 });
    }
  }
  // a ramp seen through the openings of the longest face: a sloping deck from floor 1 up to floor 2
  const L = edges.reduce((m, e) => (e.len > m.len ? e : m), edges[0]);
  if (L.len > 24 && levels >= 2) {
    const fy0 = base + H, fy1 = base + 2 * H;
    const d = 1.3, span = Math.min(22, L.len * 0.5);
    const A = (u, y) => [L.mx + L.tx * u - L.nx * d, y, L.mz + L.tz * u - L.nz * d];
    const Bk = (u, y) => [L.mx + L.tx * u - L.nx * (d + 1.0), y, L.mz + L.tz * u - L.nz * (d + 1.0)];
    B.quad(LAYER.STONE, MODE.MATTE, A(-span / 2, fy0 + 0.1), A(span / 2, fy1 - 0.1), A(span / 2, fy1 + 0.9), A(-span / 2, fy0 + 1.1), [0, 0], [span / 4, 0], [span / 4, 0.4], [0, 0.4], 0xcfc7b8, 0.8, 0.8, 0.95, 0.95);
    B.quad(LAYER.STONE, MODE.MATTE, A(-span / 2, fy0 + 1.1), A(span / 2, fy1 + 0.9), Bk(span / 2, fy1 + 0.9), Bk(-span / 2, fy0 + 1.1), [0, 0], [span / 4, 0], [span / 4, 0.3], [0, 0.3], 0xb9b1a3, 1, 1, 1, 1);
  }
  const bb = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, z] of ring) { bb[0] = Math.min(bb[0], x); bb[1] = Math.min(bb[1], z); bb[2] = Math.max(bb[2], x); bb[3] = Math.max(bb[3], z); }
  garageRoof(B, ring, eaveY, bb, rngOf(b.id + 'deck'), edges);
  garageRoof(B, ring, eaveY, bb, rngOf(b.id + 'deck2'), edges);
}

// ---------------------------------------------------------------------------------------------------------------
// Close pool: lazily generated per-cell detail copied into a fixed range at the end of the building geometry.
// ---------------------------------------------------------------------------------------------------------------
const FLOATS = { position: 3, normal: 3, uv: 2, color: 3, aMat: 4 };

export function buildPooledGeometry(master, poolVerts) {
  const V0 = master.vertexCount;
  const total = V0 + poolVerts;
  const src = { position: master.pos, normal: master.nrm, uv: master.uv, color: master.col, aMat: master.mat };
  const geo = new THREE.BufferGeometry();
  for (const [name, k] of Object.entries(FLOATS)) {
    const arr = new Float32Array(total * k);
    arr.set(src[name]);
    const attr = new THREE.BufferAttribute(arr, k);
    attr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(name, attr);
  }
  geo.setDrawRange(0, 0);
  // bounding sphere over the real vertices only (the pool starts empty at the origin)
  const p = geo.attributes.position;
  const saved = p.count;
  p.count = V0;
  geo.computeBoundingSphere();
  p.count = saved;
  geo.boundingSphere.radius += 40;
  return { geo, V0, poolVerts };
}

/**
 * specs: [{ cx, cz, emit(builder) }]. onPoolChanged(usedVerts) is called after the pool content changed.
 */
export function createClosePool({ geo, V0, poolVerts, specs, quality, onPoolChanged }) {
  const cells = new Map();
  for (const s of specs) {
    const key = Math.floor(s.cx / CELL) + ',' + Math.floor(s.cz / CELL);
    let c = cells.get(key);
    if (!c) {
      const i = Math.floor(s.cx / CELL), j = Math.floor(s.cz / CELL);
      c = { key, minX: i * CELL, maxX: (i + 1) * CELL, minZ: j * CELL, maxZ: (j + 1) * CELL, specs: [], on: false, data: null, dist: 0 };
      cells.set(key, c);
    }
    c.specs.push(s);
  }
  const cache = new Map(); // key -> data, insertion order = recency
  const CACHE_MAX = 96;
  let q = quality;
  let used = 0;
  let genMs = 0, generated = 0, dropped = 0;

  function gen(c) {
    let d = cache.get(c.key);
    if (d) { cache.delete(c.key); cache.set(c.key, d); return d; }
    const t0 = performance.now();
    const B = new RealmP2Builder('close');
    for (const s of c.specs) {
      try { s.emit(B); } catch (e) { /* one bad footprint must never take the city down */ }
    }
    d = {
      count: B.vertexCount,
      position: Float32Array.from(B.pos), normal: Float32Array.from(B.nrm), uv: Float32Array.from(B.uv),
      color: Float32Array.from(B.col), aMat: Float32Array.from(B.mat),
    };
    genMs += performance.now() - t0;
    generated++;
    cache.set(c.key, d);
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return d;
  }

  function compose() {
    const act = [...cells.values()].filter((c) => c.on).sort((a, b) => a.dist - b.dist);
    let off = 0;
    dropped = 0;
    for (const c of act) {
      const d = gen(c);
      if (off + d.count > poolVerts) { dropped++; continue; }
      for (const [name, k] of Object.entries(FLOATS)) geo.attributes[name].array.set(d[name], (V0 + off) * k);
      off += d.count;
    }
    used = off;
    for (const [name, k] of Object.entries(FLOATS)) {
      const a = geo.attributes[name];
      a.clearUpdateRanges();
      if (used > 0) a.addUpdateRange(V0 * k, used * k);
      else a.addUpdateRange(V0 * k, k);
      a.needsUpdate = true;
    }
    onPoolChanged(used);
  }

  function update(px, pz) {
    const th = CLOSE[q] || CLOSE.medium;
    let changed = false;
    for (const c of cells.values()) {
      const dx = px < c.minX ? c.minX - px : px > c.maxX ? px - c.maxX : 0;
      const dz = pz < c.minZ ? c.minZ - pz : pz > c.maxZ ? pz - c.maxZ : 0;
      c.dist = Math.hypot(dx, dz);
      if (!c.on && c.dist <= th.rIn) { c.on = true; changed = true; }
      else if (c.on && c.dist >= th.rOut) { c.on = false; changed = true; }
    }
    if (changed) compose();
    return changed;
  }

  return {
    update,
    // the pool was sized for the starting quality: never widen the radius beyond what it can hold
    setQuality(nq) { q = (CLOSE[nq] && CLOSE[nq].poolTris * 3 <= poolVerts) ? nq : q; },
    summary() {
      let on = 0;
      for (const c of cells.values()) if (c.on) on++;
      return { closeCells: on, closeCellsTotal: cells.size, closeTris: (used / 3) | 0, closeCapTris: (poolVerts / 3) | 0, closeDropped: dropped, closeGenMs: Math.round(genMs), closeGenerated: generated };
    },
  };
}
