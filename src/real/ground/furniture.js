import { placementSurface } from '../../world/placement.js';
// Campus street furniture giving authentic 3-15 m human scale (zero wordmarks/logos):
// - Heritage UNR fluted dark-iron acorn-globe campus lamp posts & curved-arm streetlamps
//   (preserving exact LAMPLIGHT ground night-pool texture & adopted landmark lamp dedup)
// - Weathered cedar-slat & cast-iron park benches along walkways & plazas
// - Galvanized steel loop bike racks near campus entrances & plazas
// - Paired dark-charcoal trash + muted-blue recycling bins at walkway junctions
// - Pedestrian bollards & clean wordmark-free street/crosswalk signs
// Every placement is strictly cleared of buildings, water, roadways, and hunt spots.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { inside } from '../../world/roads.js';
import { NIGHT, LAMPLIGHT, lampOn } from '../../world/night.js';
import { getGroundMaterial } from './materials.js';

const FOOT = new Set(['footway', 'path', 'pedestrian', 'cycleway']);
const MAIN = new Set(['primary', 'secondary', 'tertiary']);

function hash2(a, b) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function cellKey(i, j) { return (i + 4096) * 8192 + (j + 4096); }

function simplify(ring, tol) {
  if (ring.length < 80) return ring;
  const keep = new Uint8Array(ring.length);
  keep[0] = keep[ring.length - 1] = 1;
  const stack = [[0, ring.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, az] = ring[a], [bx, bz] = ring[b];
    const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz) || 1e-9;
    let m = -1, md = tol;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((ring[i][0] - ax) * dz - (ring[i][1] - az) * dx) / L;
      if (d > md) { md = d; m = i; }
    }
    if (m >= 0) { keep[m] = 1; stack.push([a, m], [m, b]); }
  }
  return ring.filter((_, i) => keep[i]);
}

function normalizeGeo(g) {
  const out = g.index ? g.toNonIndexed() : g;
  if (!out.attributes.uv) {
    const n = out.attributes.position.count;
    out.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n * 2), 2));
  }
  return out;
}

// Build deterministic spatial clearance index (buildings, water, vehicular carriageways, optional exclude points)
// Plus exact server WALL_MARGIN=0.80 m building-apron & off-campus clearance predicates so every campus prop
// and lamp post stays mathematically clear of hunt spots across ANY season seed without referencing private hunt data!
const LANDMARK_BLD_RE = /morrill|mackay|frandsen|lincoln hall|manzanita hall|thompson|palmer engineering|clark administration|jones center|virginia street gym|knowledge center|crowley|planetarium|lawlor|wiegand|pennington|church fine arts|davidson|stadium/i;

function distToRing(ring, x, z) {
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[j], [bx, bz] = ring[i];
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
    const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
    if (d < best) best = d;
  }
  return best;
}

export function buildClearanceIndex(world, excludePts = []) {
  const surface = placementSurface(world);
  const CELL = 40;
  const grid = new Map();
  const bldGrid = new Map();
  const put = (ring0, kind, holes = []) => {
    const ring = simplify(ring0, 2.5);
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const [x, z] of ring) {
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    const rec = { ring, holes, x0, x1, z0, z1, kind };
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) {
      for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
        const k = cellKey(i, j);
        let a = grid.get(k); if (!a) grid.set(k, a = []);
        a.push(rec);
      }
    }
    if (kind === 'b') {
      // Unsimplified building polygon grid for exact WALL_MARGIN check
      let bx0 = 1e9, bx1 = -1e9, bz0 = 1e9, bz1 = -1e9;
      for (const [x, z] of ring0) {
        if (x < bx0) bx0 = x; if (x > bx1) bx1 = x;
        if (z < bz0) bz0 = z; if (z > bz1) bz1 = z;
      }
      const brec = { fp: ring0, holes, x0: bx0, x1: bx1, z0: bz0, z1: bz1 };
      for (let i = Math.floor((bx0 - 2) / CELL); i <= Math.floor((bx1 + 2) / CELL); i++) {
        for (let j = Math.floor((bz0 - 2) / CELL); j <= Math.floor((bz1 + 2) / CELL); j++) {
          const k = cellKey(i, j);
          let a = bldGrid.get(k); if (!a) bldGrid.set(k, a = []);
          a.push(brec);
        }
      }
    }
  };
  for (const bl of world.buildings) put(bl.fp, 'b', bl.holes || []);
  for (const a of world.areas) if (a.kind === 'water') put(a.ring, 'w', a.holes || []);

  const inAnyBuilding = (x, z) => {
    const a = bldGrid.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!a) return false;
    for (const b of a) {
      if (x < b.x0 || x > b.x1 || z < b.z0 || z > b.z1) continue;
      if (inside(b.fp, x, z) && !b.holes.some((h) => inside(h, x, z))) return true;
    }
    return false;
  };
  // Exact match to server/ambient/sim/world.js WALL_MARGIN = 0.80 m building exclusion zone
  const inServerWallMargin = (x, z) =>
    inAnyBuilding(x, z) ||
    inAnyBuilding(x + 0.78, z) ||
    inAnyBuilding(x - 0.78, z) ||
    inAnyBuilding(x, z + 0.78) ||
    inAnyBuilding(x, z - 0.78);

  // Also index vehicular road segments so benches/bins/racks never land in a road
  const rGrid = new Map();
  const VEH = new Set(['motorway', 'primary', 'secondary', 'tertiary', 'residential', 'service']);
  for (const r of world.roads) {
    if (r.tunnel || !VEH.has(r.kind)) continue;
    const hw = (r.w || 6) * 0.5 + 0.6;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [ax, az] = r.pts[i], [bx, bz] = r.pts[i + 1];
      const seg = { ax, az, bx, bz, hw };
      const i0 = Math.floor((Math.min(ax, bx) - hw) / CELL), i1 = Math.floor((Math.max(ax, bx) + hw) / CELL);
      const j0 = Math.floor((Math.min(az, bz) - hw) / CELL), j1 = Math.floor((Math.max(az, bz) + hw) / CELL);
      for (let ii = i0; ii <= i1; ii++) for (let jj = j0; jj <= j1; jj++) {
        const k = cellKey(ii, jj);
        let a = rGrid.get(k); if (!a) rGrid.set(k, a = []);
        a.push(seg);
      }
    }
  }

  const campus = world.meta.campus;
  let cx0 = 1e9, cx1 = -1e9, cz0 = 1e9, cz1 = -1e9;
  if (campus) for (const [x, z] of campus) { cx0 = Math.min(cx0, x); cx1 = Math.max(cx1, x); cz0 = Math.min(cz0, z); cz1 = Math.max(cz1, z); }
  const inCampus = (x, z) => (campus ? x > cx0 && x < cx1 && z > cz0 && z < cz1 && inside(campus, x, z) : Math.abs(x) < 520 && z > -1080 && z < 970);
  // Strictly outside campus by >= minMargin m (zero hunt spots ever spawn outside world.meta.campus!)
  const safeOffCampus = (x, z, minMargin = 1.8) => {
    if (inCampus(x, z)) return false;
    if (!campus) return true;
    if (x < cx0 - minMargin || x > cx1 + minMargin || z < cz0 - minMargin || z > cz1 + minMargin) return true;
    return distToRing(campus, x, z) >= minMargin;
  };

  const blocked = (x, z, margin = 1.1, avoidRoads = false, waterMargin = 3.2) => {
    if (surface(x, z)) return true;
    const a = grid.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (a) {
      for (const r of a) {
        const m = r.kind === 'w' ? waterMargin : margin;
        if (x < r.x0 - m || x > r.x1 + m || z < r.z0 - m || z > r.z1 + m) continue;
        if (inside(r.ring, x, z)) return true;
        if (inside(r.ring, x + m, z) || inside(r.ring, x - m, z) || inside(r.ring, x, z + m) || inside(r.ring, x, z - m)) return true;
      }
    }
    if (avoidRoads) {
      const rs = rGrid.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
      if (rs) {
        for (const s of rs) {
          const dx = s.bx - s.ax, dz = s.bz - s.az, l2 = dx * dx + dz * dz || 1;
          const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / l2));
          if (Math.hypot(s.ax + dx * t - x, s.az + dz * t - z) < s.hw) return true;
        }
      }
    }
    for (const [ex, ez, er] of excludePts) {
      if (Math.hypot(x - ex, z - ez) < er) return true;
    }
    return false;
  };

  // Verify a wall-apron prop sits cleanly OUTSIDE every building while its ENTIRE shipped 3D footprint
  // + 0.36 m outer cushion stays strictly inside server WALL_MARGIN (0.80 m) -> mathematically 0 hunt overlaps on ANY season seed!
  const isWallApronSafe = (px, pz, nx, nz, halfD = 0.18, halfW = 0.25) => {
    const tx = -nz, tz = nx;
    // Prop center, inner corners, and outer corners must stay strictly outside building interiors
    const bodyPts = [
      [px, pz],
      [px - nx * halfD, pz - nz * halfD],
      [px - nx * halfD + tx * halfW, pz - nz * halfD + tz * halfW],
      [px - nx * halfD - tx * halfW, pz - nz * halfD - tz * halfW],
      [px + nx * halfD, pz + nz * halfD],
      [px + tx * halfW, pz + tz * halfW],
      [px - tx * halfW, pz - tz * halfW],
      [px + nx * halfD + tx * halfW, pz + nz * halfD + tz * halfW],
      [px + nx * halfD - tx * halfW, pz + nz * halfD - tz * halfW],
    ];
    for (const [qx, qz] of bodyPts) if (inAnyBuilding(qx, qz)) return false;
    // Every corner & edge of prop footprint + 0.36 m body radius (exceeding server SOLID_R = 0.35 m!)
    // must lie inside server WALL_MARGIN (0.80 m) -> mathematically surfDist >= 0.36 m on ANY season seed!
    const outerD = halfD + 0.36;
    const guardW = halfW + 0.36;
    const guardPts = [
      [px, pz],
      [px + 0.36, pz], [px - 0.36, pz], [px, pz + 0.36], [px, pz - 0.36],
      [px + nx * outerD, pz + nz * outerD],
      [px + nx * outerD + tx * halfW, pz + nz * outerD + tz * halfW],
      [px + nx * outerD - tx * halfW, pz + nz * outerD - tz * halfW],
      [px + nx * outerD + tx * guardW, pz + nz * outerD + tz * guardW],
      [px + nx * outerD - tx * guardW, pz + nz * outerD - tz * guardW],
      [px + nx * halfD + tx * guardW, pz + nz * halfD + tz * guardW],
      [px + nx * halfD - tx * guardW, pz + nz * halfD - tz * guardW],
    ];
    for (const [qx, qz] of guardPts) if (!inServerWallMargin(qx, qz)) return false;
    if (blocked(px, pz, 0.0, true, 3.6)) return false;
    return true;
  };

  return { blocked, inCampus, safeOffCampus, inAnyBuilding, inServerWallMargin, isWallApronSafe };
}

function buildTreeClearanceGrid(treesBuf) {
  const tGrid = new Map();
  if (!treesBuf) return tGrid;
  const dv = treesBuf instanceof DataView ? treesBuf : new DataView(treesBuf.buffer ?? treesBuf, treesBuf.byteOffset || 0, treesBuf.byteLength);
  const n = Math.floor(dv.byteLength / 8);
  for (let i = 0; i < n; i++) {
    const o = i * 8;
    const tx = dv.getInt16(o, true) / 10, tz = dv.getInt16(o + 2, true) / 10;
    const tr = dv.getUint8(o + 5) * 0.1, tt = dv.getUint8(o + 6);
    const clearR = tt === 1 ? Math.max(2.2, tr * 0.75) : 1.85;
    const k = cellKey(Math.floor(tx / 12), Math.floor(tz / 12));
    let arr = tGrid.get(k); if (!arr) tGrid.set(k, arr = []);
    arr.push([tx, tz, clearR]);
  }
  return tGrid;
}

function nearTreeGrid(tGrid, x, z) {
  if (!tGrid || !tGrid.size) return false;
  const ci = Math.floor(x / 12), cj = Math.floor(z / 12);
  for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
    const arr = tGrid.get(cellKey(i, j));
    if (arr) for (const [tx, tz, r] of arr) if (Math.hypot(x - tx, z - tz) < r) return true;
  }
  return false;
}

// Compute deterministic street furniture positions (pure function — also verified across multi-seed hunt tests!).
// Campus props anchor cleanly to non-landmark building wall aprons inside server WALL_MARGIN (0.80 m);
// perimeter street props sit >= 1.8 m outside world.meta.campus -> provably 0 hunt overlaps for ANY season seed!
export function computeFurniturePlacements(world, treesBuf = null, excludePts = []) {
  const { blocked, inCampus, safeOffCampus, isWallApronSafe } = buildClearanceIndex(world, excludePts);
  const b = world.meta.bounds;
  const tGrid = buildTreeClearanceGrid(treesBuf);

  const ded = new Map();
  const nearAny = (x, z, d) => {
    const ci = Math.floor(x / 12), cj = Math.floor(z / 12);
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
      const arr = ded.get(cellKey(i, j));
      if (arr) for (const [px, pz, pr] of arr) if (Math.hypot(px - x, pz - z) < Math.max(d, pr)) return true;
    }
    return false;
  };
  const reserve = (x, z, r = 3.2) => {
    const k = cellKey(Math.floor(x / 12), Math.floor(z / 12));
    let arr = ded.get(k); if (!arr) ded.set(k, arr = []);
    arr.push([x, z, r]);
  };

  const benches = [];
  const bins = [];
  const bikeRacks = [];
  const signs = [];
  const bollards = [];

  const inBounds = (x, z) => x > b.minX + 12 && x < b.maxX - 12 && z > b.minZ + 12 && z < b.maxZ - 12;

  // 1. Reserve every pre-filter & post-filter lamp post footprint (>= 2.2 m) so NO street furniture can ever intersect a lamp!
  const env = getPropEnvelopes();
  const maxPropHalfW = Math.max(env.bench.halfW, env.bin.halfW, env.bikeRack.halfW, env.sign.halfW, env.bollard.halfW);
  const lampClearR = Math.max(2.2, maxPropHalfW + env.lamp.halfW + 0.65);
  const lampDed = new Map();
  const addLampClear = (x, z) => {
    const k = cellKey(Math.floor(x / 12), Math.floor(z / 12));
    let arr = lampDed.get(k); if (!arr) lampDed.set(k, arr = []);
    arr.push([x, z]);
  };
  const nearLamp = (x, z, r = lampClearR) => {
    const ci = Math.floor(x / 12), cj = Math.floor(z / 12);
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
      const arr = lampDed.get(cellKey(i, j));
      if (arr) for (const [lx, lz] of arr) if (Math.hypot(lx - x, lz - z) < r) return true;
    }
    return false;
  };
  for (const l of computeLampPlacements(world, null)) addLampClear(l.x, l.z);
  if (treesBuf) for (const l of computeLampPlacements(world, treesBuf)) addLampClear(l.x, l.z);

  // 2. On-campus architectural wall-apron furniture (benches, paired trash/recycle bins, bike racks, signs, bollards)
  //    tucked cleanly against non-landmark campus building facades using exact geometry-derived envelopes!
  const tryWallProp = (x0, z0, dx, dz, nx, nz, rotY, d, kind, list, maxN, resR) => {
    if (list.length >= maxN) return false;
    const e = env[kind];
    const off = e.halfD + 0.015;
    const px = x0 + dx * d + nx * off;
    const pz = z0 + dz * d + nz * off;
    if (!inBounds(px, pz) || nearTreeGrid(tGrid, px, pz) || nearLamp(px, pz) || nearAny(px, pz, 9.5)) return false;
    if (!isWallApronSafe(px, pz, nx, nz, e.halfD, e.halfW)) return false;
    list.push({ x: px, z: pz, rotY, halfD: e.halfD, halfW: e.halfW });
    reserve(px, pz, resR);
    return true;
  };
  for (const bl of world.buildings) {
    if (!bl.fp || bl.fp.length < 3) continue;
    if (bl.name && LANDMARK_BLD_RE.test(bl.name)) continue;
    if (!inCampus(bl.fp[0][0], bl.fp[0][1])) continue;
    let area = 0;
    for (let i = 0; i < bl.fp.length; i++) {
      const [x0, z0] = bl.fp[i], [x1, z1] = bl.fp[(i + 1) % bl.fp.length];
      area += x0 * z1 - x1 * z0;
    }
    const sign = area > 0 ? -1 : 1;
    for (let i = 0; i < bl.fp.length; i++) {
      const [x0, z0] = bl.fp[i], [x1, z1] = bl.fp[(i + 1) % bl.fp.length];
      const L = Math.hypot(x1 - x0, z1 - z0);
      if (L < 6.0) continue;
      const dx = (x1 - x0) / L, dz = (z1 - z0) / L;
      let nx = -dz * sign, nz = dx * sign;
      const mx = (x0 + x1) * 0.5, mz = (z0 + z1) * 0.5;
      if (inside(bl.fp, mx + nx * 0.15, mz + nz * 0.15)) { nx = -nx; nz = -nz; }
      const rotY = Math.atan2(nx, nz); // face directly outward away from wall!

      // Offset from lamp start (2.4 m) so wall-apron benches/bins naturally sit between lamp posts!
      for (let d = 5.4; d <= L - 2.6; d += 12.0) {
        const h = hash2(Math.round((x0 + dx * d) * 3), Math.round((z0 + dz * d) * 3));
        if (h < 0.42) {
          tryWallProp(x0, z0, dx, dz, nx, nz, rotY, d, 'bench', benches, 180, 9.0);
        } else if (h < 0.68) {
          tryWallProp(x0, z0, dx, dz, nx, nz, rotY, d, 'bin', bins, 110, 10.0);
        } else if (h < 0.84) {
          tryWallProp(x0, z0, dx, dz, nx, nz, rotY, d, 'bikeRack', bikeRacks, 60, 12.0);
        } else if (h < 0.93) {
          tryWallProp(x0, z0, dx, dz, nx, nz, rotY, d, 'bollard', bollards, 70, 8.0);
        } else {
          tryWallProp(x0, z0, dx, dz, nx, nz, rotY, d, 'sign', signs, 48, 14.0);
        }
      }
    }
  }

  // 2. Perimeter off-campus street furniture (>= 1.8 m strictly outside world.meta.campus)
  const footways = world.roads.filter((r) => !r.tunnel && !r.bridge && FOOT.has(r.kind) && r.pts.length > 1);
  let seed = 0;
  for (const r of footways) {
    const rw = r.w || 2.4;
    if (rw < 2.0) continue;
    let carry = 22 + hash2(seed, 23) * 14;
    let idx = 0;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [x0, z0] = r.pts[i], [x1, z1] = r.pts[i + 1];
      const L = Math.hypot(x1 - x0, z1 - z0);
      if (L < 0.5) continue;
      const dx = (x1 - x0) / L, dz = (z1 - z0) / L;
      while (carry <= L) {
        const px = x0 + dx * carry, pz = z0 + dz * carry;
        if (Math.abs(px) < 620 && pz > -1080 && pz < 920 && inBounds(px, pz)) {
          const side = (idx++ & 1) ? 1 : -1;
          const nx = -dz * side, nz = dx * side;
          const off = rw * 0.5 + 1.05;
          const fx = px + nx * off, fz = pz + nz * off;
          if (safeOffCampus(fx, fz, 2.0) && !nearTreeGrid(tGrid, fx, fz) && !nearLamp(fx, fz) && !blocked(fx, fz, 1.4, true, 3.6) && !nearAny(fx, fz, 14.0)) {
            const rotY = Math.atan2(-dx * side, dz * side);
            const h = hash2(Math.round(px * 3), Math.round(pz * 3));
            if (h < 0.50 && benches.length < 220) {
              benches.push({ x: fx, z: fz, rotY, halfD: env.bench.halfD, halfW: env.bench.halfW });
              reserve(fx, fz, 12.0);
            } else if (h < 0.80 && bins.length < 140) {
              bins.push({ x: fx, z: fz, rotY, halfD: env.bin.halfD, halfW: env.bin.halfW });
              reserve(fx, fz, 14.0);
            } else if (signs.length < 64) {
              signs.push({ x: fx, z: fz, rotY: Math.atan2(dz, dx), halfD: env.sign.halfD, halfW: env.sign.halfW });
              reserve(fx, fz, 18.0);
            }
          }
        }
        carry += 36;
      }
      carry -= L;
    }
    seed++;
  }

  return { benches, bins, bikeRacks, signs, bollards };
}

// ---- Reusable Low-Poly Architectural Street Furniture Geometries ----
function makeBenchGeos() {
  // Compact weathered cedar wall-apron bench (1.74 m wide along X, <= 0.35 m total depth in Z)
  const slats = [];
  const addSlat = (x, y, z, w, h, d, rx = 0) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (rx) g.rotateX(rx);
    g.translate(x, y, z);
    slats.push(normalizeGeo(g));
  };
  // 4 seat slats spanning z in [-0.155, +0.165]
  for (let i = 0; i < 4; i++) addSlat(0, 0.45, -0.115 + i * 0.082, 1.72, 0.038, 0.072);
  // 3 compact backrest slats staying strictly within z >= -0.168
  for (let i = 0; i < 3; i++) addSlat(0, 0.63 + i * 0.105, -0.135 - i * 0.008, 1.72, 0.076, 0.030, -0.10);
  const woodGeo = mergeGeometries(slats);

  // Dark cast-iron legs, armrests & rear supports
  const irons = [];
  const addIron = (x, y, z, w, h, d, rx = 0) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (rx) g.rotateX(rx);
    g.translate(x, y, z);
    irons.push(normalizeGeo(g));
  };
  for (const sx of [-0.74, 0.0, 0.74]) {
    addIron(sx, 0.22, 0.13, 0.045, 0.44, 0.045);   // front leg
    addIron(sx, 0.22, -0.13, 0.045, 0.44, 0.045);  // rear leg
    addIron(sx, 0.42, 0.0, 0.045, 0.045, 0.32);    // seat brace
    addIron(sx, 0.67, -0.145, 0.045, 0.48, 0.040); // vertical backrest stanchion
    if (sx !== 0) {
      addIron(sx, 0.61, 0.0, 0.048, 0.036, 0.32);  // armrest bar
      addIron(sx, 0.51, 0.13, 0.042, 0.18, 0.042); // armrest post
    }
  }
  const ironGeo = mergeGeometries(irons);
  return { woodGeo, ironGeo };
}

function makeBikeRackGeo() {
  // 5 galvanized steel inverted-U loops bolted to a compact wall-apron rail bar (1.88 m wide, 0.33 m deep)
  const parts = [];
  const rail1 = new THREE.BoxGeometry(1.88, 0.04, 0.04); rail1.translate(0, 0.02, -0.145); parts.push(normalizeGeo(rail1));
  const rail2 = new THREE.BoxGeometry(1.88, 0.04, 0.04); rail2.translate(0, 0.02, 0.145); parts.push(normalizeGeo(rail2));
  for (let i = 0; i < 5; i++) {
    const x = -0.82 + i * 0.41;
    for (const sz of [-0.14, 0.14]) {
      const leg = new THREE.CylinderGeometry(0.022, 0.022, 0.72, 6);
      leg.translate(x, 0.36, sz);
      parts.push(normalizeGeo(leg));
    }
    const top = new THREE.CylinderGeometry(0.022, 0.022, 0.28, 6);
    top.rotateX(Math.PI * 0.5);
    top.translate(x, 0.72, 0);
    parts.push(normalizeGeo(top));
  }
  return mergeGeometries(parts);
}

function makeTrashPairGeos() {
  // Left bin: dark charcoal trash cylinder with domed rain hood (0.33 m deep)
  const tParts = [];
  const body = new THREE.CylinderGeometry(0.155, 0.15, 0.84, 10); body.translate(-0.24, 0.42, 0); tParts.push(normalizeGeo(body));
  const rim = new THREE.CylinderGeometry(0.165, 0.165, 0.06, 10); rim.translate(-0.24, 0.86, 0); tParts.push(normalizeGeo(rim));
  const lid = new THREE.CylinderGeometry(0.13, 0.16, 0.14, 10); lid.translate(-0.24, 0.96, 0); tParts.push(normalizeGeo(lid));
  const trashGeo = mergeGeometries(tParts);

  // Right bin: muted blue recycling bin (NO logos or wordmarks — clean architectural form!)
  const rParts = [];
  const rBody = new THREE.BoxGeometry(0.36, 0.86, 0.31); rBody.translate(0.24, 0.43, 0); rParts.push(normalizeGeo(rBody));
  const rLid = new THREE.BoxGeometry(0.38, 0.14, 0.33); rLid.translate(0.24, 0.92, 0); rParts.push(normalizeGeo(rLid));
  const recycleGeo = mergeGeometries(rParts);
  return { trashGeo, recycleGeo };
}

function makeSignGeos() {
  // Clean galvanized signpost + two wall-parallel neutral wayfinding blades (ZERO wordmarks/seals, <= 0.11 m Z depth!)
  const pParts = [];
  const post = new THREE.CylinderGeometry(0.032, 0.040, 2.65, 7); post.translate(0, 1.32, 0); pParts.push(normalizeGeo(post));
  const base = new THREE.CylinderGeometry(0.085, 0.11, 0.12, 8); base.translate(0, 0.06, 0); pParts.push(normalizeGeo(base));
  const poleGeo = mergeGeometries(pParts);

  const bParts = [];
  const b1 = new THREE.BoxGeometry(0.58, 0.15, 0.026); b1.translate(0, 2.48, 0); bParts.push(normalizeGeo(b1));
  const b2 = new THREE.BoxGeometry(0.46, 0.13, 0.026); b2.translate(0, 2.28, 0); bParts.push(normalizeGeo(b2));
  const bladeGeo = mergeGeometries(bParts);
  return { poleGeo, bladeGeo };
}

function makeBollardGeo() {
  const p1 = new THREE.CylinderGeometry(0.085, 0.095, 0.88, 8); p1.translate(0, 0.44, 0);
  const p2 = new THREE.SphereGeometry(0.085, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.5); p2.translate(0, 0.88, 0);
  return mergeGeometries([normalizeGeo(p1), normalizeGeo(p2)]);
}

function makeLampGeos() {
  // Heritage UNR Campus Acorn Lamp Post (fluted base plinth + tapered dark-iron shaft + decorative collar + white acorn globe!)
  const pParts = [];
  const plinth = new THREE.CylinderGeometry(0.105, 0.14, 0.62, 8); plinth.translate(0, 0.31, 0); pParts.push(normalizeGeo(plinth));
  const collar1 = new THREE.CylinderGeometry(0.125, 0.125, 0.08, 8); collar1.translate(0, 0.64, 0); pParts.push(normalizeGeo(collar1));
  const shaft = new THREE.CylinderGeometry(0.050, 0.088, 3.15, 8); shaft.translate(0, 2.24, 0); pParts.push(normalizeGeo(shaft));
  const capital = new THREE.CylinderGeometry(0.145, 0.070, 0.22, 8); capital.translate(0, 3.88, 0); pParts.push(normalizeGeo(capital));
  const finial = new THREE.ConeGeometry(0.044, 0.12, 6); finial.translate(0, 4.54, 0); pParts.push(normalizeGeo(finial));
  const postGeo = mergeGeometries(pParts);

  const globeGeo = new THREE.SphereGeometry(0.185, 10, 8);
  globeGeo.scale(0.90, 1.32, 0.90);
  globeGeo.translate(0, 4.24, 0);
  return { postGeo, globeGeo };
}

function measureGeosXZ(geos) {
  const box = new THREE.Box3();
  for (const g of geos) {
    g.computeBoundingBox();
    box.union(g.boundingBox);
    g.dispose();
  }
  return {
    minX: box.min.x,
    maxX: box.max.x,
    minZ: box.min.z,
    maxZ: box.max.z,
    halfW: Math.max(Math.abs(box.min.x), Math.abs(box.max.x)),
    halfD: Math.max(Math.abs(box.min.z), Math.abs(box.max.z)),
  };
}

let cachedEnvelopes = null;
// Exact XZ placement envelopes derived directly from the shipped 3D geometries (single source of truth!)
export function getPropEnvelopes() {
  if (cachedEnvelopes) return cachedEnvelopes;
  const bench = makeBenchGeos();
  const bin = makeTrashPairGeos();
  const sign = makeSignGeos();
  const lamp = makeLampGeos();
  cachedEnvelopes = {
    bench: measureGeosXZ([bench.woodGeo, bench.ironGeo]),
    bin: measureGeosXZ([bin.trashGeo, bin.recycleGeo]),
    bikeRack: measureGeosXZ([makeBikeRackGeo()]),
    sign: measureGeosXZ([sign.poleGeo, sign.bladeGeo]),
    bollard: measureGeosXZ([makeBollardGeo()]),
    lamp: measureGeosXZ([lamp.postGeo, lamp.globeGeo]),
  };
  return cachedEnvelopes;
}

// Create instanced benches, bike racks, trash/recycling bins, bollards, and wordmark-free signs
export function createRealStreetFurniture(ctx, treesBuf = null, excludePts = []) {
  const { world, heightAt, quality } = ctx;
  const group = new THREE.Group();
  group.name = 'real-street-furniture';

  const placed = computeFurniturePlacements(world, treesBuf, excludePts);
  const woodMat = getGroundMaterial(ctx, 'wood');
  const ironMat = getGroundMaterial(ctx, 'metal_dark');
  const steelMat = getGroundMaterial(ctx, 'metal_panel');
  const recycleMat = new THREE.MeshStandardMaterial({ color: 0x26548a, roughness: 0.48, metalness: 0.22 });
  const signBladeMat = new THREE.MeshStandardMaterial({ color: 0x2a5442, roughness: 0.46, metalness: 0.15 });

  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s1 = new THREE.Vector3(1, 1, 1), pv = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const cast = quality !== 'low';

  const spawn = (geo, mat, list, name, castSh = cast) => {
    if (!list.length) return null;
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    mesh.name = name;
    mesh.castShadow = castSh;
    mesh.receiveShadow = true;
    list.forEach((it, i) => {
      q.setFromAxisAngle(up, it.rotY || 0);
      pv.set(it.x, heightAt(it.x, it.z) - 0.02, it.z);
      m4.compose(pv, q, s1);
      mesh.setMatrixAt(i, m4);
    });
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
    return mesh;
  };

  const { woodGeo, ironGeo } = makeBenchGeos();
  spawn(woodGeo, woodMat, placed.benches, 'furniture-bench-wood');
  spawn(ironGeo, ironMat, placed.benches, 'furniture-bench-iron');

  const rackGeo = makeBikeRackGeo();
  spawn(rackGeo, steelMat, placed.bikeRacks, 'furniture-bike-racks');

  const { trashGeo, recycleGeo } = makeTrashPairGeos();
  spawn(trashGeo, ironMat, placed.bins, 'furniture-trash-bins');
  spawn(recycleGeo, recycleMat, placed.bins, 'furniture-recycle-bins');

  const { poleGeo, bladeGeo } = makeSignGeos();
  spawn(poleGeo, steelMat, placed.signs, 'furniture-sign-poles', false);
  spawn(bladeGeo, signBladeMat, placed.signs, 'furniture-sign-blades', false);

  const bollardGeo = makeBollardGeo();
  spawn(bollardGeo, ironMat, placed.bollards, 'furniture-bollards', false);

  ctx.scene.add(group);
  return { group, counts: { benches: placed.benches.length, bins: placed.bins.length, bikeRacks: placed.bikeRacks.length, signs: placed.signs.length, bollards: placed.bollards.length } };
}

// ---- Heritage UNR Fluted Dark-Iron Acorn-Globe Campus Lamps + Streetlamps ----
// Compatible drop-in for engine's createLamps() (preserves LAMPLIGHT night ground pools!).
const FRACTION = { high: 1, medium: 0.65, low: 0.4 };
const DRAW_R = { high: 420, medium: 330, low: 250 };
const POOL_RADIUS = 10.5;
const RES = 1.5;
const REBUCKET_M = 20;
const LAMP_HEAD_Y = 4.24;     // the globe's centre above the post's foot, before the post's own scale
const LAMP_MIN_PX = 1.1;      // a globe is drawn at least this many pixels in radius
const LAMP_FADE_M = 40;       // a globe's glow fades over the last metres before the posts stop being drawn
export const LAMP_HEAD_GLOW = 1.4; // emissive strength of a lit globe at full night (it was 1.8)

// Pure deterministic lamp placement using the shared hunt-proof geometry rules:
// - On campus: wall-apron heritage UNR acorn posts strictly inside non-landmark building WALL_MARGIN (0.80 m)
// - Off campus: curb streetlamps strictly >= 1.8 m outside world.meta.campus
export function computeLampPlacements(world, treesBuf = null, adopted = []) {
  const b = world.meta.bounds;
  const { blocked, inCampus, safeOffCampus, isWallApronSafe } = buildClearanceIndex(world);
  const tGrid = buildTreeClearanceGrid(treesBuf);

  const lamps = [];
  const ded = new Map();
  const MIND = 14;
  const near = (x, z, d) => {
    const ci = Math.floor(x / d), cj = Math.floor(z / d);
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
      const a = ded.get(cellKey(i, j));
      if (a) for (const q of a) if (Math.hypot(q[0] - x, q[1] - z) < d) return true;
    }
    return false;
  };
  const reserveLamp = (x, z) => {
    const k = cellKey(Math.floor(x / MIND), Math.floor(z / MIND));
    let a = ded.get(k); if (!a) ded.set(k, a = []);
    a.push([x, z]);
  };
  const addOffCampus = (x, z, ax, az, tier) => {
    if (x < b.minX + 10 || x > b.maxX - 10 || z < b.minZ + 10 || z > b.maxZ - 10) return;
    if (!safeOffCampus(x, z, 1.8)) return;
    if (blocked(x, z, 0.9, false)) return;
    if (nearTreeGrid(tGrid, x, z)) return;
    if (near(x, z, MIND)) return;
    for (const a of adopted) if (Math.hypot(a.x - x, a.z - z) < 8) return;
    reserveLamp(x, z);
    lamps.push({ x, z, ax, az, tier });
  };

  // 1. On-campus heritage acorn lamp posts cleanly anchored in non-landmark building wall aprons
  //    using exact geometry-derived lamp envelope (zero possible overlap with any hunt spot!)
  const lampEnv = getPropEnvelopes().lamp;
  const lampOff = lampEnv.halfD + 0.015;
  for (const bl of world.buildings) {
    if (!bl.fp || bl.fp.length < 3) continue;
    if (bl.name && LANDMARK_BLD_RE.test(bl.name)) continue;
    if (!inCampus(bl.fp[0][0], bl.fp[0][1])) continue;
    let area = 0;
    for (let i = 0; i < bl.fp.length; i++) {
      const [x0, z0] = bl.fp[i], [x1, z1] = bl.fp[(i + 1) % bl.fp.length];
      area += x0 * z1 - x1 * z0;
    }
    const sign = area > 0 ? -1 : 1;
    for (let i = 0; i < bl.fp.length; i++) {
      const [x0, z0] = bl.fp[i], [x1, z1] = bl.fp[(i + 1) % bl.fp.length];
      const L = Math.hypot(x1 - x0, z1 - z0);
      if (L < 5.0) continue;
      const dx = (x1 - x0) / L, dz = (z1 - z0) / L;
      let nx = -dz * sign, nz = dx * sign;
      const mx = (x0 + x1) * 0.5, mz = (z0 + z1) * 0.5;
      if (inside(bl.fp, mx + nx * 0.15, mz + nz * 0.15)) { nx = -nx; nz = -nz; }
      for (let d = 2.4; d <= L - 2.4; d += 18.0) {
        const lx = x0 + dx * d + nx * lampOff;
        const lz = z0 + dz * d + nz * lampOff;
        if (lx < b.minX + 10 || lx > b.maxX - 10 || lz < b.minZ + 10 || lz > b.maxZ - 10) continue;
        if (!isWallApronSafe(lx, lz, nx, nz, lampEnv.halfD, lampEnv.halfW)) continue;
        if (nearTreeGrid(tGrid, lx, lz) || near(lx, lz, MIND)) continue;
        if (adopted.some((a) => Math.hypot(a.x - lx, a.z - lz) < 8)) continue;
        reserveLamp(lx, lz);
        lamps.push({ x: lx, z: lz, ax: nx, az: nz, tier: 0 });
      }
    }
  }

  // 2. Off-campus Reno streetlamps (>= 1.8 m outside world.meta.campus)
  const walk = (pts, spacing, off, tier, seed) => {
    let carry = spacing * (0.25 + 0.5 * hash2(seed, 7));
    let n = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
      const L = Math.hypot(x1 - x0, z1 - z0);
      if (L < 1e-3) continue;
      const dx = (x1 - x0) / L, dz = (z1 - z0) / L;
      while (carry <= L) {
        const px = x0 + dx * carry, pz = z0 + dz * carry;
        const side = (n++ & 1) ? 1 : -1;
        const nx = -dz * side, nz = dx * side;
        addOffCampus(px + nx * off, pz + nz * off, -nx, -nz, tier);
        carry += spacing;
      }
      carry -= L;
    }
  };

  const roads = world.roads.filter((r) => !r.tunnel && !r.bridge && r.pts.length > 1);
  let seedN = 0;
  for (const r of roads) if (MAIN.has(r.kind)) walk(r.pts, 35, (r.w ?? 7) / 2 + 1.15, 1, seedN++);
  for (const r of roads) if (r.kind === 'residential') walk(r.pts, 42, (r.w ?? 5) / 2 + 1.05, 2, seedN++);
  lamps.sort((p, q) => p.tier - q.tier);
  return lamps;
}

export function createRealLamps(ctx) {
  if (ctx.__lamps) return ctx.__lamps;
  const t0 = performance.now();
  const { world, heightAt } = ctx;
  const b = world.meta.bounds;
  const { inCampus } = buildClearanceIndex(world);

  // Adopt landmark lamps (Quad, etc.) so we give them night pools without duplicating posts!
  const adopted = [];
  const quadGlow = [];
  ctx.scene.traverse((o) => { if (o.isMesh && /the-quad.*glow/i.test(o.name || '')) quadGlow.push(o); });
  for (const m of quadGlow) {
    m.updateWorldMatrix(true, false);
    const p = m.geometry.attributes.position, v = new THREE.Vector3(), cl = new Map();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld);
      if (v.y < heightAt(v.x, v.z) + 2.5) continue;
      const k = Math.round(v.x / 1.5) + ',' + Math.round(v.z / 1.5);
      const c = cl.get(k); if (c) { c.x += v.x; c.z += v.z; c.n++; } else cl.set(k, { x: v.x, z: v.z, n: 1 });
    }
    for (const q of [...cl.values()].map((c) => ({ x: c.x / c.n, z: c.z / c.n }))) {
      if (!adopted.some((a) => Math.hypot(a.x - q.x, a.z - q.z) < 2.5)) adopted.push(q);
    }
  }

  const lamps = computeLampPlacements(world, null, adopted);
  // Warm ground-only ambient pools along campus footpaths so walkways remain warmly legible at night
  const walkPoolPts = [];
  for (const r of world.roads) {
    if (r.tunnel || r.bridge || !FOOT.has(r.kind) || (r.w ?? 2) < 2.2) continue;
    let carry = 12;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [x0, z0] = r.pts[i], [x1, z1] = r.pts[i + 1];
      const L = Math.hypot(x1 - x0, z1 - z0);
      if (L < 0.5) continue;
      const dx = (x1 - x0) / L, dz = (z1 - z0) / L;
      while (carry <= L) {
        const px = x0 + dx * carry, pz = z0 + dz * carry;
        if (inCampus(px, pz)) walkPoolPts.push({ x: px, z: pz });
        carry += 24;
      }
      carry -= L;
    }
  }

  const { postGeo, globeGeo } = makeLampGeos();

  const postMat = getGroundMaterial(ctx, 'metal_dark');
  const headMat = new THREE.MeshStandardMaterial({
    color: 0xf4f0e4,
    roughness: 0.28,
    metalness: 0.0,
    emissive: 0xffc67a,
    emissiveIntensity: 0.04,
  });
  // A far globe is smaller than a pixel: drawn as it is, it is hit by a pixel in one frame and missed in the next, so it
  // blinks at full brightness while the camera moves. It is drawn at least LAMP_MIN_PX wide instead, with its glow
  // divided by how much it was enlarged (the same light over more pixels), and the glow fades out over the last metres
  // before the posts stop being drawn, so a globe never appears or vanishes lit.
  const lampView = { value: new THREE.Vector3(450, 1e6, 2e6) }; // x: half the picture's height in pixels; y..z: the fade, metres
  const _buf = new THREE.Vector2();
  headMat.onBeforeCompile = (shader) => {
    shader.uniforms.uLampView = lampView;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uLampView;\nvarying float vLampK;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          vec3 lc = vec3(0.0, ${LAMP_HEAD_Y.toFixed(2)}, 0.0);
          vec4 lv = modelViewMatrix * instanceMatrix * vec4(lc, 1.0);
          float lpx = 0.2 * length(instanceMatrix[1].xyz) * uLampView.x * projectionMatrix[1][1] / max(0.1, -lv.z);
          float grow = max(1.0, ${LAMP_MIN_PX.toFixed(1)} / max(lpx, 1e-4));
          transformed = lc + (transformed - lc) * grow;
          vec4 lw = modelMatrix * instanceMatrix * vec4(lc, 1.0);
          vLampK = (1.0 - smoothstep(uLampView.y, uLampView.z, distance(lw.xz, cameraPosition.xz))) / (grow * grow);
        }`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vLampK;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vLampK;');
  };
  headMat.customProgramCacheKey = () => 'real-lamp-head-far';

  const N = lamps.length;
  const posts = new THREE.InstancedMesh(postGeo, postMat, Math.max(1, N));
  const heads = new THREE.InstancedMesh(globeGeo, headMat, Math.max(1, N));
  posts.name = 'lamp-posts'; heads.name = 'lamp-heads';
  heads.userData.headY = LAMP_HEAD_Y; // the night light reads the globe's place from here (the matrices hold the post's foot)
  posts.castShadow = ctx.quality !== 'low';
  posts.receiveShadow = true;

  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s1 = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0), pv = new THREE.Vector3();
  const mats = new Float32Array(Math.max(1, N) * 16);
  const LX = new Float32Array(Math.max(1, N)), LZ = new Float32Array(Math.max(1, N));
  let activeN = N;
  const syncPublishedList = () => {
    if (!ctx.real) return;
    ctx.real.lampPositionsList = lamps.map((l) => ({ x: l.x, y: heightAt(l.x, l.z) + (l.tier === 0 ? 4.2 : 5.4), z: l.z, tier: l.tier }));
  };
  const buildLampBuffers = () => {
    activeN = lamps.length;
    lamps.forEach((l, i) => {
      q.setFromAxisAngle(up, Math.atan2(-l.az, l.ax));
      pv.set(l.x, heightAt(l.x, l.z) - 0.04, l.z);
      const sc = l.tier === 0 ? 1.0 : 1.32;
      s1.set(sc, sc, sc);
      m.compose(pv, q, s1);
      m.toArray(mats, i * 16);
      LX[i] = l.x; LZ[i] = l.z;
    });
    syncPublishedList();
  };
  buildLampBuffers();

  for (const mesh of [posts, heads]) {
    mesh.frustumCulled = false;
    mesh.count = 0;
    ctx.scene.add(mesh);
  }

  let drawR = DRAW_R[ctx.quality] || DRAW_R.medium, lastCX = 1e9, lastCZ = 1e9, drawn = 0;
  function rebucket(cx, cz) {
    lastCX = cx; lastCZ = cz;
    const r2 = drawR * drawR, pa = posts.instanceMatrix.array, ha = heads.instanceMatrix.array;
    let k = 0;
    for (let i = 0; i < shown; i++) {
      const dx = LX[i] - cx, dz = LZ[i] - cz;
      if (dx * dx + dz * dz > r2) continue;
      const src = mats.subarray(i * 16, i * 16 + 16);
      pa.set(src, k * 16); ha.set(src, k * 16); k++;
    }
    drawn = k;
    posts.count = heads.count = k;
    posts.instanceMatrix.needsUpdate = heads.instanceMatrix.needsUpdate = true;
  }
  const camPos = () => ctx.camera?.position || ctx.getPlayer?.() || null;

  // LAMPLIGHT ground light-pool texture for warm night illumination
  const W = Math.ceil((b.maxX - b.minX) / RES), H = Math.ceil((b.maxZ - b.minZ) / RES);
  const data = new Uint8Array(W * H);
  const tex = new THREE.DataTexture(data, W, H, THREE.RedFormat, THREE.UnsignedByteType);
  tex.unpackAlignment = 1;
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.flipY = false;
  LAMPLIGHT.map.value = tex;
  LAMPLIGHT.rect.value.set(b.minX, b.minZ, b.minX + W * RES, b.minZ + H * RES);

  function splat(acc, x, z, k) {
    const px = (x - b.minX) / RES, pz = (z - b.minZ) / RES, r = POOL_RADIUS / RES;
    const i0 = Math.max(0, Math.floor(px - r)), i1 = Math.min(W - 1, Math.ceil(px + r));
    const j0 = Math.max(0, Math.floor(pz - r)), j1 = Math.min(H - 1, Math.ceil(pz + r));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const d = Math.hypot(i + 0.5 - px, j + 0.5 - pz) / r;
      if (d >= 1) continue;
      const f = 1 - d;
      acc[j * W + i] += k * f * f * (3 - 2 * f);
    }
  }
  let shown = activeN;
  function paint() {
    const acc = new Float32Array(W * H);
    for (let i = 0; i < shown; i++) { const l = lamps[i]; splat(acc, l.x, l.z, 0.95 + 0.1 * hash2(i, 3)); }
    for (const a of adopted) splat(acc, a.x, a.z, 1.0);
    for (const p of walkPoolPts) splat(acc, p.x, p.z, 0.55);
    for (let i = 0; i < data.length; i++) { const v = acc[i]; data[i] = v >= 1 ? 255 : (v * 255) | 0; }
    tex.needsUpdate = true;
  }
  function applyQuality(qual) {
    shown = Math.max(0, Math.round(activeN * (FRACTION[qual] ?? 1)));
    drawR = DRAW_R[qual] || DRAW_R.medium;
    // the posts within drawR of the camera are drawn, as of the last REBUCKET_M of travel: lit things end before that
    heads.userData.drawR = drawR;
    lampView.value.z = drawR - REBUCKET_M - 2; lampView.value.y = lampView.value.z - LAMP_FADE_M;
    paint();
    const c = camPos(); if (c) rebucket(c.x, c.z); else rebucket(0, 0);
  }
  applyQuality(ctx.quality);
  const onQuality = (e) => applyQuality(e.detail?.quality ?? ctx.quality);
  ctx.events?.addEventListener('quality', onQuality);

  // Drop any lamp post that overlaps a lidar tree trunk once trees.bin finishes loading,
  // and refresh T6's published lampPositionsList so active posts & published list always match!
  function filterTrees(X, Z, R) {
    if (!X || !X.length || !lamps.length) return;
    const tGrid = new Map();
    for (let i = 0; i < X.length; i++) {
      const tx = X[i], tz = Z[i];
      if (tx < b.minX || tx > b.maxX || tz < b.minZ || tz > b.maxZ) continue;
      const k = cellKey(Math.floor(tx / 12), Math.floor(tz / 12));
      let arr = tGrid.get(k); if (!arr) tGrid.set(k, arr = []);
      arr.push([tx, tz, Math.max(1.8, Math.min(2.6, (R ? R[i] : 2) * 0.45))]);
    }
    const kept = [];
    for (const l of lamps) {
      let hit = false;
      const ci = Math.floor(l.x / 12), cj = Math.floor(l.z / 12);
      for (let ii = ci - 1; ii <= ci + 1 && !hit; ii++) {
        for (let jj = cj - 1; jj <= cj + 1 && !hit; jj++) {
          const arr = tGrid.get(cellKey(ii, jj));
          if (!arr) continue;
          for (const [tx, tz, tr] of arr) {
            if (Math.hypot(l.x - tx, l.z - tz) < tr) { hit = true; break; }
          }
        }
      }
      if (!hit) kept.push(l);
    }
    if (kept.length !== lamps.length) {
      lamps.length = 0;
      lamps.push(...kept);
      buildLampBuffers();
      applyQuality(ctx.quality);
    }
  }

  let last = -1;
  const api = {
    get count() { return activeN + adopted.length; },
    buildMs: Math.round(performance.now() - t0),
    shown: () => shown,
    drawn: () => drawn,
    adopted: adopted.length,
    filterTrees,
    update() {
      const n = ctx.nightFactor ? ctx.nightFactor() : NIGHT.value;
      NIGHT.value = n;
      const on = lampOn(n);
      if (Math.abs(on - last) > 0.004) { last = on; headMat.emissiveIntensity = 0.04 + on * LAMP_HEAD_GLOW; }
      const c = camPos();
      if (c) { const dx = c.x - lastCX, dz = c.z - lastCZ; if (dx * dx + dz * dz > REBUCKET_M * REBUCKET_M) rebucket(c.x, c.z); }
    },
    dispose() {
      ctx.events?.removeEventListener('quality', onQuality);
      for (const mesh of [posts, heads]) { ctx.scene.remove(mesh); mesh.dispose(); }
      postGeo.dispose(); globeGeo.dispose(); headMat.dispose(); tex.dispose();
      if (ctx.__lamps === api) ctx.__lamps = null;
    },
  };
  // each draw: the buckets follow the camera, and the globes' far-away rule gets the picture's height in pixels
  heads.onBeforeRender = (renderer) => { lampView.value.x = renderer.getDrawingBufferSize(_buf).y / 2; api.update(); };
  ctx.__lamps = api;
  return api;
}
