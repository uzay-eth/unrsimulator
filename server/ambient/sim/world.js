// The campus as the ambient simulation sees it: ground heights (public/data/terrain.bin), building footprints and
// water to stay out of, the footpath graph (world.json roads) with A* routes, named places and lawn sitting spots.
// No three.js; Grid is a port of src/world/data.js (same sampler as the client, so bots stand on the same ground).
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const DATA_DIR = path.join(ROOT, 'public/data');
export const DIST_DATA_DIR = path.join(ROOT, 'dist/data');
const LANDMARK_SOLIDS_FILE = path.join(ROOT, 'server/hunt/landmark-solids.json');

/**
 * Resolve a shipped binary data file (terrain.bin, trees.bin) from `dataDir`, falling back to `distDir` when `dataDir`
 * is the default `public/data` directory. Production tarballs omit duplicate binaries from `public/data` because
 * byte-identical copies live in `dist/data`.
 */
export function resolveDataFile(dataDir, file, { fallbackDir = DIST_DATA_DIR, defaultDir = DATA_DIR } = {}) {
  const direct = path.join(dataDir, file);
  if (existsSync(direct)) return direct;
  if (path.resolve(dataDir) === path.resolve(defaultDir)) {
    const packed = path.join(fallbackDir, file);
    if (existsSync(packed)) return packed;
  }
  return direct;
}

// the part of the world box bots use: the campus outline plus a margin (x east, z SOUTH, metres)
export const SIM_BOUNDS = { minX: -480, maxX: 460, minZ: -1020, maxZ: 800 };
export const QUAD_SPAWN = { x: 139.88, z: 507.26, heading: -Math.PI / 2 }; // the client's spawn: 'The Quad' place, facing south
const WALK_KINDS = new Set(['footway', 'path', 'pedestrian', 'steps', 'cycleway', 'service']);
const WALL_MARGIN = 0.8;   // metres kept from a building wall
const SNAP = 2.0;          // nodes closer than this merge
const SUBDIV = 6;          // long road segments are split so every piece is checked
// The 11 landmark places (src/landmarks modules with one named place each; the historic halls are buildings)
export const LANDMARKS = [
  'The Quad', 'Morrill Hall', 'Manzanita Lake', 'Mathewson-IGT Knowledge Center', 'Joe Crowley Student Union',
  'Fleischmann Planetarium', 'Church Fine Arts', 'Lawlor Events Center', 'E. L. Wiegand Fitness Center',
  'Mackay Stadium', 'William N Pennington Student Achievement Center',
];
// Which named places bots walk to (and A2's chat slots name): an allow-list.
// - buildings: university buildings and residence halls inside the campus outline (OSM building=university/dormitory,
//   campus: true), without service, parking, clinic and outside-agency buildings (SERVICE_RE)
// - the 11 landmarks always
// - lawns, gardens, plazas, the lake, the stadium and the ballpark inside the campus outline
// - points of interest inside the outline that are art, memorials, libraries or the museum (not businesses: FOOD_SHOP_RE)
// Never: Greek-letter houses (fraternities, sororities), restaurants, cafes, shops, bars, apartments, churches.
const OPEN_KINDS = new Set(['lawn', 'garden', 'water', 'stadium', 'sports_centre', 'pitch', 'paved']);
export const GREEK_RE = /[\u0370-\u03ff\u1f00-\u1fff]|fraternity|sorority|\b(alpha|beta|gamma|delta|epsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|omicron|pi|rho|sigma|tau|upsilon|phi|chi|psi|omega)\b.*\b(house|chapter)\b/i;
export const FOOD_SHOP_RE = /express|subs\b|eatery|create|juice|caf[eé]|coffee|grill|pizza|burger|hamburger|chicken|saloon|cantina|steak|sandwich|kitchen|restaurant|mart\b|shop\b|outfitters|market|deli\b|\bbar\b|\bpub\b|taco|sushi|bakery|cane's|7-eleven|motel|apartments?\b|manor|leasing|cpa\b|\binc\b|church|chapel|dog park|playground/i;
const SERVICE_RE = /warehouse|custodial|motor pool|^grounds$|operations and maintenance|purchasing|central services|central heat|facilities services|parking|post office|^unit [a-z]$|^yellow \d|locker room|knpb|state health laboratory|clinic|family medicine|pediatrics|children's|nshe|judicial college|historical society|^office$|usac/i;

// ---------- Grid (port of src/world/data.js) ----------
export class Grid {
  constructor(spec, buf) {
    this.nx = spec.nx; this.nz = spec.nz; this.x0 = spec.x0; this.z0 = spec.z0; this.cell = spec.cell;
    const u = new Uint16Array(buf);
    const h = new Float32Array(u.length);
    let last = spec.base;
    for (let i = 0; i < u.length; i++) {
      const v = u[i];
      if (v === 65535) h[i] = last; else { last = spec.base + v * spec.scale; h[i] = last; }
    }
    this.h = h;
    this.x1 = this.x0 + (this.nx - 1) * this.cell;
    this.z1 = this.z0 + (this.nz - 1) * this.cell;
  }
  contains(x, z) { return x >= this.x0 && x <= this.x1 && z >= this.z0 && z <= this.z1; }
  sample(x, z) {
    let fx = (x - this.x0) / this.cell;
    let fz = (z - this.z0) / this.cell;
    const mx = this.nx - 1.0001, mz = this.nz - 1.0001;
    fx = fx < 0 ? 0 : fx > mx ? mx : fx;
    fz = fz < 0 ? 0 : fz > mz ? mz : fz;
    const i = fx | 0, j = fz | 0;
    const tx = fx - i, tz = fz - j;
    const nx = this.nx, h = this.h, k = j * nx + i;
    const a = h[k], b = h[k + 1], c = h[k + nx], d = h[k + nx + 1];
    if (tx + tz <= 1) return a + (b - a) * tx + (c - a) * tz;
    return d + (c - d) * (1 - tx) + (b - d) * (1 - tz);
  }
}

export function pointInRing(ring, x, z) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// ring tester: plain ray cast for small rings, z-bucketed edges for large ones (the Truckee River has ~10k vertices)
function flatInRing(f, x, z) {
  let inside = false;
  const n = f.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const xi = f[i], zi = f[i + 1], xj = f[j], zj = f[j + 1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
function segDistSq(ax, az, bx, bz, x, z) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
  if (t < 0) t = 0; else if (t > 1) t = 1;
  const px = ax + dx * t - x, pz = az + dz * t - z;
  return px * px + pz * pz;
}
function flatEdgeNear(f, x, z, r2) {
  const n = f.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    if (segDistSq(f[j], f[j + 1], f[i], f[i + 1], x, z) <= r2) return true;
  }
  return false;
}
function ringEdgeNear(ring) {
  if (ring.length <= 64) {
    const f = Float64Array.from(ring.flat());
    return (x, z, r, r2) => flatEdgeNear(f, x, z, r2);
  }
  const B = 8;
  let minZ = Infinity, maxZ = -Infinity;
  for (const [, z] of ring) { if (z < minZ) minZ = z; if (z > maxZ) maxZ = z; }
  const b0 = Math.floor(minZ / B), nB = Math.floor(maxZ / B) - b0 + 1;
  let buckets = Array.from({ length: nB }, () => []);
  const bMinX = new Float64Array(nB).fill(Infinity);
  const bMaxX = new Float64Array(nB).fill(-Infinity);
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    const ex0 = xi < xj ? xi : xj, ex1 = xi > xj ? xi : xj;
    const k0 = Math.floor(Math.min(zi, zj) / B) - b0, k1 = Math.floor(Math.max(zi, zj) / B) - b0;
    for (let k = k0; k <= k1; k++) {
      buckets[k].push(xi, zi, xj, zj);
      if (ex0 < bMinX[k]) bMinX[k] = ex0;
      if (ex1 > bMaxX[k]) bMaxX[k] = ex1;
    }
  }
  buckets = buckets.map((b) => Float64Array.from(b));
  return (x, z, r, r2) => {
    const k0 = Math.max(0, Math.floor((z - r) / B) - b0);
    const k1 = Math.min(nB - 1, Math.floor((z + r) / B) - b0);
    const xr0 = x - r, xr1 = x + r;
    for (let k = k0; k <= k1; k++) {
      if (xr1 < bMinX[k] || xr0 > bMaxX[k]) continue;
      const e = buckets[k];
      for (let i = 0; i < e.length; i += 4) {
        const ax = e[i], bx = e[i + 2];
        if ((ax < xr0 && bx < xr0) || (ax > xr1 && bx > xr1)) continue;
        if (segDistSq(ax, e[i + 1], bx, e[i + 3], x, z) <= r2) return true;
      }
    }
    return false;
  };
}
function ringTester(ring) {
  if (ring.length <= 64) { const f = Float64Array.from(ring.flat()); return (x, z) => flatInRing(f, x, z); }
  const B = 8;
  let minZ = Infinity, maxZ = -Infinity;
  for (const [, z] of ring) { if (z < minZ) minZ = z; if (z > maxZ) maxZ = z; }
  const b0 = Math.floor(minZ / B), nB = Math.floor(maxZ / B) - b0 + 1;
  let buckets = Array.from({ length: nB }, () => []);
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const zi = ring[i][1], zj = ring[j][1];
    if (zi === zj) continue;
    const k0 = Math.floor(Math.min(zi, zj) / B) - b0, k1 = Math.floor(Math.max(zi, zj) / B) - b0;
    for (let k = k0; k <= k1; k++) buckets[k].push(ring[i][0], zi, ring[j][0], zj);
  }
  buckets = buckets.map((b) => Float64Array.from(b));
  return (x, z) => {
    const k = Math.floor(z / B) - b0;
    if (k < 0 || k >= nB) return false;
    const e = buckets[k];
    let inside = false;
    for (let i = 0; i < e.length; i += 4) {
      const xi = e[i], zi = e[i + 1], xj = e[i + 2], zj = e[i + 3];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
    return inside;
  };
}
// Exact Euclidean distance <= r to a polygon with optional holes (handles arbitrarily thin shapes, sharp corners, and courtyards)
function polyNear(p, x, z, r) {
  const b = p.bb;
  if (x < b.minX - r || x > b.maxX + r || z < b.minZ - r || z > b.maxZ + r) return false;
  const r2 = r * r;
  if (p.test(x, z)) {
    for (let k = 0; k < p.holes.length; k++) {
      if (p.holes[k](x, z)) {
        // Inside courtyard hole: within r of solid iff within r of hole boundary or outer boundary
        return (p.holeEdgeNear[k]?.(x, z, r, r2) || p.edgeNear(x, z, r, r2));
      }
    }
    return true;
  }
  return p.edgeNear(x, z, r, r2);
}

function bbox(ring) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of ring) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z; }
  return { minX, maxX, minZ, maxZ };
}

// polygons (with holes) bucketed in a coarse grid for fast point and exact-distance tests
class PolyIndex {
  constructor(cell = 24) { this.cell = cell; this.cells = new Map(); this.polys = []; }
  add(ring, holes, data) {
    if (!ring || ring.length < 3) return;
    const bb = bbox(ring);
    const validHoles = (holes || []).filter((h) => h.length >= 3);
    const p = {
      test: ringTester(ring),
      edgeNear: ringEdgeNear(ring),
      holes: validHoles.map(ringTester),
      holeEdgeNear: validHoles.map(ringEdgeNear),
      bb,
      data,
    };
    this.polys.push(p);
    // cells only over the area bots use (the Truckee River polygon alone spans 14 km)
    const c = this.cell, m = 200;
    const x0 = Math.max(bb.minX, SIM_BOUNDS.minX - m), x1 = Math.min(bb.maxX, SIM_BOUNDS.maxX + m);
    const z0 = Math.max(bb.minZ, SIM_BOUNDS.minZ - m), z1 = Math.min(bb.maxZ, SIM_BOUNDS.maxZ + m);
    if (x0 > x1 || z0 > z1) return;
    for (let ix = Math.floor(x0 / c); ix <= Math.floor(x1 / c); ix++) {
      for (let iz = Math.floor(z0 / c); iz <= Math.floor(z1 / c); iz++) {
        const k = ix * 100003 + iz;
        let a = this.cells.get(k);
        if (!a) { a = []; this.cells.set(k, a); }
        a.push(p);
      }
    }
  }
  // only meaningful within SIM_BOUNDS + 200 m (outside it nothing is indexed)
  at(x, z) {
    const a = this.cells.get(Math.floor(x / this.cell) * 100003 + Math.floor(z / this.cell));
    if (!a) return null;
    for (const p of a) {
      const b = p.bb;
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
      if (!p.test(x, z)) continue;
      if (p.holes.some((h) => h(x, z))) continue;
      return p;
    }
    return null;
  }
  maxData(x, z) {
    const a = this.cells.get(Math.floor(x / this.cell) * 100003 + Math.floor(z / this.cell));
    if (!a) return -Infinity;
    let best = -Infinity;
    for (const p of a) {
      if (typeof p.data !== 'number' || p.data <= best) continue;
      const b = p.bb;
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
      if (!p.test(x, z)) continue;
      if (p.holes.some((h) => h(x, z))) continue;
      best = p.data;
    }
    return best;
  }
  maxDataWithin(x, z, r) {
    if (r <= 0) return this.maxData(x, z);
    const c = this.cell;
    const ix0 = Math.floor((x - r) / c), ix1 = Math.floor((x + r) / c);
    const iz0 = Math.floor((z - r) / c), iz1 = Math.floor((z + r) / c);
    let best = -Infinity;
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const a = this.cells.get(ix * 100003 + iz);
        if (!a) continue;
        for (const p of a) {
          if (typeof p.data !== 'number' || p.data <= best) continue;
          if (polyNear(p, x, z, r)) best = p.data;
        }
      }
    }
    return best;
  }
}

// 3D landmark solids (server/hunt/landmark-solids.json) indexed in an integer-keyed 24 m grid for O(1) flight clearance
class SolidTopIndex {
  constructor(cell = 24) { this.cell = cell; this.cells = new Map(); this.solids = []; }
  add(s) {
    if (!s || !Number.isFinite(s.y0) || !Number.isFinite(s.y1)) return;
    let entry;
    if (Array.isArray(s.cyl) && s.cyl.length === 3) {
      const [cx, cz, r] = s.cyl;
      entry = { cyl: s.cyl, r2: r * r, bb: { minX: cx - r, maxX: cx + r, minZ: cz - r, maxZ: cz + r }, y0: s.y0, y1: s.y1 };
    } else if (Array.isArray(s.pts) && s.pts.length >= 3) {
      entry = { flat: Float64Array.from(s.pts.flat()), bb: bbox(s.pts), y0: s.y0, y1: s.y1 };
    } else {
      return;
    }
    this.solids.push(entry);
    const bb = entry.bb;
    const c = this.cell, m = 200;
    const x0 = Math.max(bb.minX, SIM_BOUNDS.minX - m), x1 = Math.min(bb.maxX, SIM_BOUNDS.maxX + m);
    const z0 = Math.max(bb.minZ, SIM_BOUNDS.minZ - m), z1 = Math.min(bb.maxZ, SIM_BOUNDS.maxZ + m);
    if (x0 > x1 || z0 > z1) return;
    for (let ix = Math.floor(x0 / c); ix <= Math.floor(x1 / c); ix++) {
      for (let iz = Math.floor(z0 / c); iz <= Math.floor(z1 / c); iz++) {
        const k = ix * 100003 + iz;
        let a = this.cells.get(k);
        if (!a) { a = []; this.cells.set(k, a); }
        a.push(entry);
      }
    }
  }
  topAt(x, z) {
    const a = this.cells.get(Math.floor(x / this.cell) * 100003 + Math.floor(z / this.cell));
    if (!a) return -Infinity;
    let best = -Infinity;
    for (const s of a) {
      if (s.y1 <= best) continue;
      const b = s.bb;
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
      if (s.cyl) {
        const dx = x - s.cyl[0], dz = z - s.cyl[1];
        if (dx * dx + dz * dz <= s.r2) best = s.y1;
      } else if (flatInRing(s.flat, x, z)) {
        best = s.y1;
      }
    }
    return best;
  }
  topWithin(x, z, r) {
    if (r <= 0) return this.topAt(x, z);
    const c = this.cell, r2 = r * r;
    const ix0 = Math.floor((x - r) / c), ix1 = Math.floor((x + r) / c);
    const iz0 = Math.floor((z - r) / c), iz1 = Math.floor((z + r) / c);
    let best = -Infinity;
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const a = this.cells.get(ix * 100003 + iz);
        if (!a) continue;
        for (const s of a) {
          if (s.y1 <= best) continue;
          const b = s.bb;
          if (x < b.minX - r || x > b.maxX + r || z < b.minZ - r || z > b.maxZ + r) continue;
          if (s.cyl) {
            const rp = s.cyl[2] + r;
            const dx = x - s.cyl[0], dz = z - s.cyl[1];
            if (dx * dx + dz * dz <= rp * rp) best = s.y1;
          } else if (flatInRing(s.flat, x, z) || flatEdgeNear(s.flat, x, z, r2)) {
            best = s.y1;
          }
        }
      }
    }
    return best;
  }
  overlaps(x, yLo, yHi, z) {
    const a = this.cells.get(Math.floor(x / this.cell) * 100003 + Math.floor(z / this.cell));
    if (!a) return false;
    for (const s of a) {
      if (yHi < s.y0 || yLo > s.y1) continue;
      const b = s.bb;
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
      if (s.cyl) {
        const dx = x - s.cyl[0], dz = z - s.cyl[1];
        if (dx * dx + dz * dz <= s.r2) return true;
      } else if (flatInRing(s.flat, x, z)) {
        return true;
      }
    }
    return false;
  }
}

export function loadCampus({ dataDir = DATA_DIR } = {}) {
  const t0 = Date.now();
  const world = JSON.parse(readFileSync(path.join(dataDir, 'world.json'), 'utf8'));
  const spec = world.meta.terrain;
  const tb = readFileSync(resolveDataFile(dataDir, spec.file));
  const terrain = new Grid(spec, tb.buffer.slice(tb.byteOffset, tb.byteOffset + tb.byteLength));
  const heightAt = (x, z) => terrain.sample(x, z);

  const inBounds = (x, z, m = 0) => x >= SIM_BOUNDS.minX - m && x <= SIM_BOUNDS.maxX + m && z >= SIM_BOUNDS.minZ - m && z <= SIM_BOUNDS.maxZ + m;

  const buildings = new PolyIndex(24);
  for (const b of world.buildings) {
    if (!b.fp || b.fp.length < 3) continue;
    const bb = bbox(b.fp);
    if (!inBounds(bb.minX, bb.minZ, 300) && !inBounds(bb.maxX, bb.maxZ, 300)) continue;
    const roofTop = Math.max(
      Number.isFinite(b.top) ? b.top : -Infinity,
      Number.isFinite(b.eave) ? b.eave : -Infinity,
      Number.isFinite(b.base) ? b.base + 4 : -Infinity,
    );
    buildings.add(b.fp, b.holes, Number.isFinite(roofTop) ? roofTop : heightAt(bb.minX, bb.minZ) + 8);
  }
  const landmarkSolids = new SolidTopIndex(24);
  if (existsSync(LANDMARK_SOLIDS_FILE)) {
    try {
      const doc = JSON.parse(readFileSync(LANDMARK_SOLIDS_FILE, 'utf8'));
      if (Array.isArray(doc?.solids)) {
        for (const s of doc.solids) landmarkSolids.add(s);
      }
    } catch { /* fallback to building roofs + terrain only */ }
  }
  const water = new PolyIndex(48);
  const lawnsIdx = new PolyIndex(48);
  for (const a of world.areas) {
    if (a.kind === 'water') water.add(a.ring, a.holes, null);
    if (a.kind === 'lawn' || a.kind === 'garden') lawnsIdx.add(a.ring, a.holes, { id: a.id });
  }

  // inside a building (with a margin from the walls) or in water
  const M = WALL_MARGIN;
  function blocked(x, z) {
    if (water.at(x, z)) return true;
    return !!(buildings.at(x, z) || buildings.at(x + M, z) || buildings.at(x - M, z) || buildings.at(x, z + M) || buildings.at(x, z - M));
  }
  // 3D obstacle top elevation (building roofs + landmark solids) at (x, z), or -Infinity for open sky
  function solidTopAt(x, z) {
    const bt = buildings.maxData(x, z);
    const lt = landmarkSolids.topAt(x, z);
    return bt >= lt ? bt : lt;
  }
  // Exact Euclidean obstacle top elevation (building roofs + landmark solids) within horizontal radius `m` of (x, z)
  function obstacleTopAt(x, z, m = 1.5) {
    const bt = buildings.maxDataWithin(x, z, m);
    const lt = landmarkSolids.topWithin(x, z, m);
    return bt >= lt ? bt : lt;
  }
  // Precomputed 2 m flight-clearance heightmap + water mask over SIM_BOUNDS (built once at loadCampus):
  // makes per-tick flightFloorAt O(1) (two typed-array reads, zero polygon ray-casts or allocations) while
  // staying mathematically conservative via exact Euclidean polygon/circle distance:
  //   - obsGrid pads by RASTER_PAD = 3.0 m (> cell half-diagonal 1.414 m + 1.5 m flight margin)
  //   - waterGrid pads by WATER_PAD = 1.5 m (> cell half-diagonal 1.414 m)
  const FCELL = 2;
  const fnx = Math.ceil((SIM_BOUNDS.maxX - SIM_BOUNDS.minX) / FCELL);
  const fnz = Math.ceil((SIM_BOUNDS.maxZ - SIM_BOUNDS.minZ) / FCELL);
  const obsGrid = new Float32Array(fnx * fnz).fill(-Infinity);
  const waterGrid = new Uint8Array(fnx * fnz);
  const RASTER_PAD = 3.0;
  const RASTER_PAD2 = RASTER_PAD * RASTER_PAD;
  const WATER_PAD = 1.5;
  const cellRange = (bb, pad) => [
    Math.max(0, Math.floor((bb.minX - pad - SIM_BOUNDS.minX) / FCELL)),
    Math.min(fnx - 1, Math.floor((bb.maxX + pad - SIM_BOUNDS.minX) / FCELL)),
    Math.max(0, Math.floor((bb.minZ - pad - SIM_BOUNDS.minZ) / FCELL)),
    Math.min(fnz - 1, Math.floor((bb.maxZ + pad - SIM_BOUNDS.minZ) / FCELL)),
  ];
  for (const p of buildings.polys) {
    const topY = p.data;
    if (typeof topY !== 'number') continue;
    const [ix0, ix1, iz0, iz1] = cellRange(p.bb, RASTER_PAD);
    for (let iz = iz0; iz <= iz1; iz++) {
      const cz = SIM_BOUNDS.minZ + (iz + 0.5) * FCELL;
      const row = iz * fnx;
      for (let ix = ix0; ix <= ix1; ix++) {
        const idx = row + ix;
        if (obsGrid[idx] >= topY) continue;
        const cx = SIM_BOUNDS.minX + (ix + 0.5) * FCELL;
        if (polyNear(p, cx, cz, RASTER_PAD)) obsGrid[idx] = topY;
      }
    }
  }
  for (const s of landmarkSolids.solids) {
    const topY = s.y1;
    const [ix0, ix1, iz0, iz1] = cellRange(s.bb, RASTER_PAD);
    for (let iz = iz0; iz <= iz1; iz++) {
      const cz = SIM_BOUNDS.minZ + (iz + 0.5) * FCELL;
      const row = iz * fnx;
      for (let ix = ix0; ix <= ix1; ix++) {
        const idx = row + ix;
        if (obsGrid[idx] >= topY) continue;
        const cx = SIM_BOUNDS.minX + (ix + 0.5) * FCELL;
        if (s.cyl) {
          const rPad = s.cyl[2] + RASTER_PAD;
          const dx = cx - s.cyl[0], dz = cz - s.cyl[1];
          if (dx * dx + dz * dz <= rPad * rPad) obsGrid[idx] = topY;
        } else if (flatInRing(s.flat, cx, cz) || flatEdgeNear(s.flat, cx, cz, RASTER_PAD2)) {
          obsGrid[idx] = topY;
        }
      }
    }
  }
  for (const p of water.polys) {
    const [ix0, ix1, iz0, iz1] = cellRange(p.bb, WATER_PAD);
    for (let iz = iz0; iz <= iz1; iz++) {
      const cz = SIM_BOUNDS.minZ + (iz + 0.5) * FCELL;
      const row = iz * fnx;
      for (let ix = ix0; ix <= ix1; ix++) {
        const idx = row + ix;
        if (waterGrid[idx]) continue;
        const cx = SIM_BOUNDS.minX + (ix + 0.5) * FCELL;
        if (polyNear(p, cx, cz, WATER_PAD)) waterGrid[idx] = 1;
      }
    }
  }

  // Minimum safe broom-flight Y at (x, z): terrain, water skim cushion, or clearance above roofs & landmark solids
  function flightFloorAt(x, z, clearance = 3.0) {
    const g = heightAt(x, z);
    const ix = Math.floor((x - SIM_BOUNDS.minX) / FCELL);
    const iz = Math.floor((z - SIM_BOUNDS.minZ) / FCELL);
    let floor = g;
    if (ix >= 0 && ix < fnx && iz >= 0 && iz < fnz) {
      const idx = iz * fnx + ix;
      if (waterGrid[idx]) floor = g + 1.2;
      const top = obsGrid[idx];
      if (top > -Infinity) {
        const clearY = top + clearance;
        if (clearY > floor) floor = clearY;
      }
    } else {
      if (water.at(x, z)) floor = g + 1.2;
      const top = obstacleTopAt(x, z, 1.5);
      if (top > -Infinity) {
        const clearY = top + clearance;
        if (clearY > floor) floor = clearY;
      }
    }
    return floor;
  }
  // Open walkable ground with strict > 3.0 m Euclidean clearance from every building, roof, and landmark solid
  // (of any height), and never inside water. By the triangle inequality, every point within 1.2 m of an approved pad
  // also stays > 1.8 m clear of every building and landmark solid.
  function canTakeoffAt(x, z) {
    if (!inBounds(x, z, -10) || blocked(x, z)) return false;
    return obstacleTopAt(x, z, 3.0) === -Infinity;
  }
  function inSolid3D(x, y, z, bodyH = 1.65) {
    const bt = buildings.maxData(x, z);
    if (bt > -Infinity && y < bt - 0.1) return true;
    return landmarkSolids.overlaps(x, y + 0.08, y + bodyH, z);
  }
  function segmentClear(ax, az, bx, bz, step = 1.5) {
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.ceil(len / step));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      if (blocked(ax + (bx - ax) * t, az + (bz - az) * t)) return false;
    }
    return true;
  }

  // ---------- footpath graph ----------
  const nodes = []; // {x, z, adj: [{to, len, steps}]}
  const snap = new Map();
  const skey = (ix, iz) => ix * 100003 + iz;
  function nodeAt(x, z) {
    const ix = Math.floor(x / SNAP), iz = Math.floor(z / SNAP);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const a = snap.get(skey(ix + dx, iz + dz));
      if (a) for (const id of a) if (Math.hypot(nodes[id].x - x, nodes[id].z - z) <= SNAP) return id;
    }
    const id = nodes.length;
    nodes.push({ x, z, adj: [] });
    const k = skey(ix, iz);
    const a = snap.get(k);
    if (a) a.push(id); else snap.set(k, [id]);
    return id;
  }
  function link(a, b, steps) {
    if (a === b) return;
    const na = nodes[a], nb = nodes[b];
    if (na.adj.some((e) => e.to === b)) return;
    const len = Math.hypot(nb.x - na.x, nb.z - na.z);
    if (len < 0.2) return;
    if (!segmentClear(na.x, na.z, nb.x, nb.z, 0.5)) return;
    na.adj.push({ to: b, len, steps });
    nb.adj.push({ to: a, len, steps });
  }
  for (const r of world.roads) {
    if (!WALK_KINDS.has(r.kind) || r.bridge || r.tunnel || !r.pts || r.pts.length < 2) continue;
    const steps = r.kind === 'steps';
    let prev = null;
    for (let i = 0; i < r.pts.length; i++) {
      const [x, z] = r.pts[i];
      if (i > 0 && prev !== null) {
        const [px, pz] = r.pts[i - 1];
        const len = Math.hypot(x - px, z - pz);
        const n = Math.max(1, Math.ceil(len / SUBDIV));
        for (let k = 1; k <= n; k++) {
          const qx = px + ((x - px) * k) / n, qz = pz + ((z - pz) * k) / n;
          if (!inBounds(qx, qz) || blocked(qx, qz)) { prev = null; break; }
          const cur = nodeAt(qx, qz);
          if (prev !== null) link(prev, cur, steps);
          prev = cur;
        }
        if (prev === null) continue;
      } else {
        if (!inBounds(x, z) || blocked(x, z)) { prev = null; continue; }
        prev = nodeAt(x, z);
      }
    }
  }
  // close small gaps between path ends (sidewalk to crosswalk)
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.adj.length > 1) continue;
    const ix = Math.floor(n.x / SNAP), iz = Math.floor(n.z / SNAP);
    for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) {
      const a = snap.get(skey(ix + dx, iz + dz));
      if (!a) continue;
      for (const j of a) if (j !== i && Math.hypot(nodes[j].x - n.x, nodes[j].z - n.z) <= 6) link(i, j, false);
    }
  }
  // the largest connected component only (walking), and which of its nodes bikes reach without steps
  const comp = new Int32Array(nodes.length).fill(-1);
  let best = -1, bestSize = 0;
  for (let i = 0, cid = 0; i < nodes.length; i++) {
    if (comp[i] !== -1 || !nodes[i].adj.length) continue;
    const q = [i]; comp[i] = cid;
    for (let h = 0; h < q.length; h++) for (const e of nodes[q[h]].adj) if (comp[e.to] === -1) { comp[e.to] = cid; q.push(e.to); }
    if (q.length > bestSize) { bestSize = q.length; best = cid; }
    cid++;
  }
  const live = [];
  for (let i = 0; i < nodes.length; i++) if (comp[i] === best) live.push(i);
  const isLive = (i) => comp[i] === best;

  // node lookup grid
  const NCELL = 16;
  const ngrid = new Map();
  for (const i of live) {
    const k = skey(Math.floor(nodes[i].x / NCELL), Math.floor(nodes[i].z / NCELL));
    const a = ngrid.get(k); if (a) a.push(i); else ngrid.set(k, [i]);
  }
  function nearestNode(x, z, maxDist = 120) {
    let bi = -1, bd = maxDist;
    const r = Math.ceil(maxDist / NCELL), ix = Math.floor(x / NCELL), iz = Math.floor(z / NCELL);
    for (let ring = 0; ring <= r; ring++) {
      if (bi >= 0 && (ring - 1) * NCELL > bd) break;
      for (let dx = -ring; dx <= ring; dx++) for (let dz = -ring; dz <= ring; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
        const a = ngrid.get(skey(ix + dx, iz + dz));
        if (!a) continue;
        for (const i of a) { const d = Math.hypot(nodes[i].x - x, nodes[i].z - z); if (d < bd) { bd = d; bi = i; } }
      }
    }
    return bi;
  }

  // A* (binary heap); bikes and horses avoid steps when they can (a large penalty, never a dead end)
  const g = new Float64Array(nodes.length), from = new Int32Array(nodes.length), seen = new Uint32Array(nodes.length);
  let stamp = 0;
  function route(a, b, { mounted = false } = {}) {
    if (a < 0 || b < 0 || !isLive(a) || !isLive(b)) return null;
    if (a === b) return [a];
    stamp++;
    const heap = []; // [f, node]
    const push = (f, n) => {
      heap.push([f, n]);
      let i = heap.length - 1;
      while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ;) {
          let s = i; const l = 2 * i + 1, r = l + 1;
          if (l < heap.length && heap[l][0] < heap[s][0]) s = l;
          if (r < heap.length && heap[r][0] < heap[s][0]) s = r;
          if (s === i) break;
          [heap[s], heap[i]] = [heap[i], heap[s]]; i = s;
        }
      }
      return top;
    };
    const gx = nodes[b].x, gz = nodes[b].z;
    g[a] = 0; from[a] = -1; seen[a] = stamp;
    push(Math.hypot(nodes[a].x - gx, nodes[a].z - gz), a);
    let pops = 0;
    while (heap.length) {
      const [, u] = pop();
      if (u === b) break;
      if (++pops > 20000) return null;
      for (const e of nodes[u].adj) {
        const cost = g[u] + e.len * (mounted && e.steps ? 12 : 1);
        if (seen[e.to] === stamp && cost >= g[e.to]) continue;
        seen[e.to] = stamp; g[e.to] = cost; from[e.to] = u;
        push(cost + Math.hypot(nodes[e.to].x - gx, nodes[e.to].z - gz), e.to);
      }
    }
    if (seen[b] !== stamp) return null;
    const out = [];
    for (let u = b; u !== -1; u = from[u]) out.push(u);
    return out.reverse();
  }

  // ---------- places ----------
  const lmSet = new Set(LANDMARKS);
  const places = [];
  const seenNames = new Set();
  const bInfo = new Map(world.buildings.map((b) => [b.id, { kind: b.kind, campus: !!b.campus }]));
  const campusRing = world.meta.campus && world.meta.campus.length > 2 ? world.meta.campus : null;
  const onCampus = (x, z) => !campusRing || pointInRing(campusRing, x, z);
  function allowed(p) {
    if (GREEK_RE.test(p.name)) return false;
    if (lmSet.has(p.name)) return true; // 'Church Fine Arts' is named after a professor, not a church
    if (FOOD_SHOP_RE.test(p.name)) return false;
    if (p.kind === 'building') {
      const b = bInfo.get(p.ref);
      return !!b && b.campus && (b.kind === 'university' || b.kind === 'dormitory') && !SERVICE_RE.test(p.name);
    }
    if (OPEN_KINDS.has(p.kind)) return onCampus(p.x, p.z);
    if (p.kind === 'poi') return onCampus(p.x, p.z);
    return false; // 'area' (the whole university), playgrounds, parking, cemeteries
  }
  for (const p of world.places) {
    if (!p.name || seenNames.has(p.name) || !inBounds(p.x, p.z) || !allowed(p)) continue;
    // a point that only repeats a named area next to it (a plaza's name on its plaque)
    if (p.kind === 'poi' && world.places.some((q) => q !== p && q.kind !== 'poi' && Math.hypot(q.x - p.x, q.z - p.z) < 40 && q.name.slice(0, 8) === p.name.slice(0, 8))) continue;
    const node = nearestNode(p.x, p.z, p.kind === 'building' || p.kind === 'stadium' ? 110 : 70);
    if (node < 0) continue;
    seenNames.add(p.name);
    places.push({ name: p.name, kind: p.kind, x: p.x, z: p.z, ref: p.ref || null, node, landmark: lmSet.has(p.name), spots: [] });
  }
  const placeByName = new Map(places.map((p) => [p.name, p]));

  // sitting spots on named lawns: points on the grass, clear of walls and water, reachable in a straight line
  // from a path node (deterministic: a fixed lattice, not random)
  for (const p of places) {
    if (p.kind !== 'lawn' && p.kind !== 'garden') continue;
    const area = world.areas.find((a) => a.id === p.ref) || world.areas.find((a) => a.id === lawnsIdx.at(p.x, p.z)?.data?.id);
    if (!area?.ring) continue;
    const bb = bbox(area.ring);
    const step = Math.max(4, Math.sqrt(((bb.maxX - bb.minX) * (bb.maxZ - bb.minZ)) / 60));
    for (let x = bb.minX + step / 2; x < bb.maxX; x += step) {
      for (let z = bb.minZ + step / 2; z < bb.maxZ; z += step) {
        if (!pointInRing(area.ring, x, z) || (area.holes || []).some((h) => pointInRing(h, x, z)) || blocked(x, z)) continue;
        const n = nearestNode(x, z, 45);
        if (n < 0 || !segmentClear(nodes[n].x, nodes[n].z, x, z, 0.4)) continue;
        p.spots.push({ x, z, node: n });
      }
    }
  }

  // precompute which live footpath nodes have open walkable ground AND open sky above (valid broom takeoff/landing pads)
  const nodeCanFly = new Uint8Array(nodes.length);
  for (const i of live) {
    if (canTakeoffAt(nodes[i].x, nodes[i].z)) nodeCanFly[i] = 1;
  }
  function nearestFlyNode(x, z, maxDist = 90, accept = null) {
    let bi = -1, bd = maxDist;
    const r = Math.ceil(maxDist / NCELL), ix = Math.floor(x / NCELL), iz = Math.floor(z / NCELL);
    for (let ring = 0; ring <= r; ring++) {
      if (bi >= 0 && (ring - 1) * NCELL > bd) break;
      for (let dx = -ring; dx <= ring; dx++) for (let dz = -ring; dz <= ring; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
        const a = ngrid.get(skey(ix + dx, iz + dz));
        if (!a) continue;
        for (const i of a) {
          if (!nodeCanFly[i]) continue;
          if (accept && !accept(i, nodes[i])) continue;
          const d = Math.hypot(nodes[i].x - x, nodes[i].z - z);
          if (d < bd) { bd = d; bi = i; }
        }
      }
    }
    return bi;
  }
  for (const p of places) {
    if (nodeCanFly[p.node]) { p.flyNode = p.node; continue; }
    const pn = nodes[p.node];
    let found = -1, bestD = 35;
    const seen = new Set([p.node]);
    let frontier = [p.node];
    for (let depth = 0; depth < 6 && frontier.length && found < 0; depth++) {
      const next = [];
      for (const u of frontier) {
        for (const e of nodes[u].adj) {
          if (seen.has(e.to)) continue;
          seen.add(e.to);
          const v = nodes[e.to];
          const d = Math.hypot(v.x - pn.x, v.z - pn.z);
          if (d > 35) continue;
          if (nodeCanFly[e.to] && d < bestD) { bestD = d; found = e.to; }
          next.push(e.to);
        }
      }
      frontier = next;
    }
    p.flyNode = found;
  }

  return {
    heightAt, blocked, segmentClear, nodes, live, nearestNode, route, places, placeByName,
    solidTopAt, obstacleTopAt, flightFloorAt, canTakeoffAt, nearestFlyNode, inSolid3D,
    inLawn: (x, z) => !!lawnsIdx.at(x, z),
    inWater: (x, z) => !!water.at(x, z),
    inBuilding: (x, z) => !!buildings.at(x, z),
    onCampus, // inside the campus outline (server/hunt)
    // strictly inside a building footprint or water (no wall margin): what a bot must never be
    inside: (x, z) => !!(buildings.at(x, z) || water.at(x, z)),
    loadMs: Date.now() - t0,
  };
}
