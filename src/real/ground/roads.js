import { createTreeWells } from '../../world/tree-wells.js';
import { appendCurbAprons } from '../../world/curb-aprons.js';
import { roadMask } from '../../world/road-mask.js';
import { drapeSurface } from '../../world/drape.js';
import { joinedWalks, ribbonNormal } from '../../world/walks.js';
import { createBridgeStructures, isDeck } from '../../world/bridges.js';
// Realistic campus & town roads, 3D concrete curbs with height, weathered road markings,
// crosswalks, parking bays, sidewalks with brick accent bands, stepped stairs, brick plazas
// with stone dividing bands, and athletic fields. All UVs are 1.0 unit = 1.0 meter.
import * as THREE from 'three';
import { inside } from '../../world/roads.js';
import { getGroundMaterial } from './materials.js';

const ORDER = {
  track: 0, path: 1, footway: 2, steps: 2, cycleway: 2, pedestrian: 3,
  service: 4, residential: 5, tertiary: 6, secondary: 7, primary: 8, motorway: 9, rail: 10,
};

function makeGeomBuilder() {
  return { pos: [], nrm: [], uv: [], idx: [] };
}

function addQuad(b, p0, p1, p2, p3, u0, v0, u1, v1, n = [0, 1, 0]) {
  const base = b.pos.length / 3;
  b.pos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2], p3[0], p3[1], p3[2]);
  b.nrm.push(n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2]);
  b.uv.push(u0, v0, u1, v0, u0, v1, u1, v1);
  b.idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
}

function drape(b, firstVertex, firstIndex, heightAt, lift, tolerance) {
  drapeSurface(b.pos, b.idx, firstVertex, firstIndex, heightAt, lift, [[b.uv, 2], [b.nrm, 3], [b.edge, 1]], tolerance);
}

function buildGeometry(b, computeNormals = false) {
  if (!b.pos.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
  if (b.idx.length) geo.setIndex(b.idx);
  if (computeNormals || !b.nrm.length) {
    geo.computeVertexNormals();
  } else {
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.nrm, 3));
  }
  geo.computeBoundingSphere();
  return geo;
}

function buildCampusCheck(world) {
  const ring = world.meta.campus;
  if (!ring || ring.length < 3) return () => true;
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const [x, z] of ring) {
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  return (x, z) => x >= x0 && x <= x1 && z >= z0 && z <= z1 && inside(ring, x, z);
}

function ensureOutwardRing(ring) {
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i], [x1, z1] = ring[(i + 1) % ring.length];
    area += x0 * z1 - x1 * z0;
  }
  // For sideSign = 1, nx = -dz, nz = dx points right of edge -> outward when signed area < 0 (CW in XZ)
  const r = area > 0 ? [...ring].reverse() : ring;
  return [...r, r[0]];
}

function ringFrame(ring) {
  let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
  let bestLen = 0, ax = 1, az = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x, z] = ring[i];
    if (x < minx) minx = x; if (x > maxx) maxx = x;
    if (z < minz) minz = z; if (z > maxz) maxz = z;
    const [nx, nz] = ring[(i + 1) % ring.length];
    const len = Math.hypot(nx - x, nz - z);
    if (len > bestLen) { bestLen = len; ax = (nx - x) / (len || 1); az = (nz - z) / (len || 1); }
  }
  const cx = (minx + maxx) * 0.5, cz = (minz + maxz) * 0.5;
  const px = -az, pz = ax;
  let uMin = 1e9, uMax = -1e9, vMin = 1e9, vMax = -1e9;
  for (const [x, z] of ring) {
    const u = (x - cx) * ax + (z - cz) * az;
    const v = (x - cx) * px + (z - cz) * pz;
    if (u < uMin) uMin = u; if (u > uMax) uMax = u;
    if (v < vMin) vMin = v; if (v > vMax) vMax = v;
  }
  return { cx, cz, ax, az, px, pz, minx, maxx, minz, maxz, uMin, uMax, vMin, vMax };
}

function resamplePolyline(pts, maxSeg = 2.5) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
    const L = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(1, Math.ceil(L / maxSeg));
    for (let k = 0; k < n; k++) out.push([x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n]);
  }
  if (pts.length) out.push(pts[pts.length - 1]);
  return out;
}

// Segment-segment intersection in XZ (returns null or { x, z, t, u })
function segIntersect(ax, az, bx, bz, cx, cz, dx, dz) {
  const rX = bx - ax, rZ = bz - az;
  const sX = dx - cx, sZ = dz - cz;
  const denom = rX * sZ - rZ * sX;
  if (Math.abs(denom) < 1e-6) return null;
  const qpX = cx - ax, qpZ = cz - az;
  const t = (qpX * sZ - qpZ * sX) / denom;
  const u = (qpX * rZ - qpZ * rX) / denom;
  if (t > 0.02 && t < 0.98 && u > 0.02 && u < 0.98) {
    return { x: ax + t * rX, z: az + t * rZ, t, u };
  }
  return null;
}

// Minimum planar distance from (px, pz) to any edge of a closed polygon ring
function distToRing(px, pz, ring) {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length];
    const vx = bx - ax, vz = bz - az;
    const l2 = vx * vx + vz * vz || 1;
    const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / l2));
    const d = Math.hypot(px - (ax + t * vx), pz - (az + t * vz));
    if (d < best) best = d;
  }
  return best;
}

// Triangulate a terrain-draped polygon using symmetric 1-to-4 midpoint subdivision (ZERO T-junction cracks!)
// Optional `triList` captures emitted 3D triangles so stone bands can drape onto the EXACT rendered plaza surface!
function addDrapedPolygon(b, area, heightAt, lift, frame, subdivide = true, maxEdge = 15.0, triList = null, uvFn = null, tolerance) {
  const ring = area.ring;
  if (!ring || ring.length < 3) return;
  const firstVertex = b.pos.length / 3, firstIndex = b.idx.length;
  const shape = new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x, -z)));
  for (const h of area.holes || []) {
    if (h.length >= 3) shape.holes.push(new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, -z))));
  }
  const g = new THREE.ShapeGeometry(shape);
  const pos = g.attributes.position;
  const idx = g.index;
  const { cx, cz, ax, az, px, pz } = frame;

  // Conforming edge-length-only 0/1/2/3-edge subdivision: every edge's split decision depends
  // strictly on symmetric |dx|^2 + |dz|^2 > maxEdge^2 (never triangle depth or neighbor edges),
  // guaranteeing mathematically ZERO T-junctions across all adjacent triangles!
  const maxEdgeSq = maxEdge * maxEdge;
  const edgeTooLong = (a, b) => {
    const dx = Math.abs(b[0] - a[0]);
    const dz = Math.abs(b[1] - a[1]);
    return dx * dx + dz * dz > maxEdgeSq;
  };
  const midPt = (a, b) => [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
  const distSq = (a, b) => {
    const dx = a[0] - b[0], dz = a[1] - b[1];
    return dx * dx + dz * dz;
  };
  const emitTri = (v0, v1, v2, depth = 0) => {
    if (subdivide && depth < 8) {
      const s01 = edgeTooLong(v0, v1);
      const s12 = edgeTooLong(v1, v2);
      const s20 = edgeTooLong(v2, v0);
      const count = (s01 ? 1 : 0) + (s12 ? 1 : 0) + (s20 ? 1 : 0);
      if (count === 3) {
        const m01 = midPt(v0, v1), m12 = midPt(v1, v2), m20 = midPt(v2, v0);
        emitTri(v0, m01, m20, depth + 1);
        emitTri(m01, v1, m12, depth + 1);
        emitTri(m20, m12, v2, depth + 1);
        emitTri(m01, m12, m20, depth + 1);
        return;
      }
      if (count === 2) {
        // Rotate so the two split edges meet at vertex a (a-b and a-c split; b-c unsplit)
        const [a, c1, c2] = !s12 ? [v0, v1, v2] : !s20 ? [v1, v2, v0] : [v2, v0, v1];
        const m1 = midPt(a, c1), m2 = midPt(a, c2);
        emitTri(a, m1, m2, depth + 1);
        // Split quad (m1, c1, c2, m2) along shorter interior diagonal
        if (distSq(m1, c2) <= distSq(m2, c1)) {
          emitTri(m1, c1, c2, depth + 1);
          emitTri(m1, c2, m2, depth + 1);
        } else {
          emitTri(m1, c1, m2, depth + 1);
          emitTri(c1, c2, m2, depth + 1);
        }
        return;
      }
      if (count === 1) {
        // Rotate so a-b is the sole split edge, c is opposite
        const [a, c1, c2] = s01 ? [v0, v1, v2] : s12 ? [v1, v2, v0] : [v2, v0, v1];
        const m = midPt(a, c1);
        emitTri(a, m, c2, depth + 1);
        emitTri(m, c1, c2, depth + 1);
        return;
      }
    }
    const vb = b.pos.length / 3;
    const ys = [];
    for (const [x, z] of [v0, v1, v2]) {
      const y = heightAt(x, z) + lift;
      ys.push(y);
      b.pos.push(x, y, z);
      b.nrm.push(0, 1, 0);
      if (uvFn) {
        const [u, v] = uvFn(x, z);
        b.uv.push(u, v);
      } else {
        b.uv.push((x - cx) * ax + (z - cz) * az, (x - cx) * px + (z - cz) * pz);
      }
    }
    if (triList) {
      triList.push([v0[0], ys[0], v0[1], v1[0], ys[1], v1[1], v2[0], ys[2], v2[1]]);
    }
    // Check XZ winding so upward-facing (+Y normal)
    const cross = (v1[0] - v0[0]) * (v2[1] - v0[1]) - (v1[1] - v0[1]) * (v2[0] - v0[0]);
    if (cross < 0) b.idx.push(vb, vb + 1, vb + 2);
    else b.idx.push(vb, vb + 2, vb + 1);
  };

  if (idx) {
    const arr = idx.array;
    for (let i = 0; i < arr.length; i += 3) {
      const a = arr[i], c = arr[i + 1], d = arr[i + 2];
      emitTri(
        [pos.getX(a), -pos.getY(a)],
        [pos.getX(c), -pos.getY(c)],
        [pos.getX(d), -pos.getY(d)],
        0
      );
    }
  }
  if (area.kind === 'parking' || (area.kind === 'paved' && !triList)) drape(b, firstVertex, firstIndex, heightAt, lift, tolerance);
  g.dispose();
}

// Fast exact barycentric height evaluator over a plaza's emitted brick triangles
// so stone bands drape strictly above the rendered brick plane (zero slicing or tapering!)
function makeTriSurfaceHeight(tris, fallbackHeight) {
  const CELL = 8;
  const grid = new Map();
  const ck = (i, j) => (i + 4096) * 8192 + (j + 4096);
  for (const t of tris) {
    const x0 = Math.min(t[0], t[3], t[6]), x1 = Math.max(t[0], t[3], t[6]);
    const z0 = Math.min(t[2], t[5], t[8]), z1 = Math.max(t[2], t[5], t[8]);
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) {
      for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
        const k = ck(i, j);
        let a = grid.get(k); if (!a) grid.set(k, a = []);
        a.push(t);
      }
    }
  }
  return (x, z) => {
    const arr = grid.get(ck(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (arr) {
      let bestY = -Infinity;
      for (const t of arr) {
        const ax = t[0], ay = t[1], az = t[2];
        const bx = t[3], by = t[4], bz = t[5];
        const cx = t[6], cy = t[7], cz = t[8];
        const v0x = bx - ax, v0z = bz - az;
        const v1x = cx - ax, v1z = cz - az;
        const v2x = x - ax, v2z = z - az;
        const den = v0x * v1z - v1x * v0z;
        if (Math.abs(den) < 1e-8) continue;
        const u = (v2x * v1z - v1x * v2z) / den;
        const v = (v0x * v2z - v2x * v0z) / den;
        if (u >= -0.02 && v >= -0.02 && u + v <= 1.02) {
          const y = ay + (by - ay) * u + (cy - ay) * v;
          if (y > bestY) bestY = y;
        }
      }
      if (bestY > -Infinity) return bestY;
    }
    return fallbackHeight(x, z);
  };
}

// Add a lean 3D raised curb strip (top face + visible road-facing vertical curb face = 4 tris/seg)
function add3DCurb(b, pts, sideSign, offsetDist, curbW, curbH, heightAt, liftBase, skipFn = null, stepM = 5.5) {
  const P2 = resamplePolyline(pts, stepM);
  if (P2.length < 2) return;
  let along = 0;
  for (let i = 0; i < P2.length - 1; i++) {
    const [x0, z0] = P2[i], [x1, z1] = P2[i + 1];
    const seg = Math.hypot(x1 - x0, z1 - z0);
    if (seg < 0.12) continue;
    const mx = (x0 + x1) * 0.5, mz = (z0 + z1) * 0.5;
    if (skipFn && skipFn(mx, mz)) { along += seg; continue; }
    const dx = (x1 - x0) / seg, dz = (z1 - z0) / seg;
    const nx = -dz * sideSign, nz = dx * sideSign;
    const ix0 = x0 + nx * offsetDist, iz0 = z0 + nz * offsetDist;
    const ix1 = x1 + nx * offsetDist, iz1 = z1 + nz * offsetDist;
    const ox0 = x0 + nx * (offsetDist + curbW), oz0 = z0 + nz * (offsetDist + curbW);
    const ox1 = x1 + nx * (offsetDist + curbW), oz1 = z1 + nz * (offsetDist + curbW);

    const y0 = heightAt(ix0, iz0) + liftBase;
    const y1 = heightAt(ix1, iz1) + liftBase;
    const yo0 = heightAt(ox0, oz0) + liftBase;
    const yo1 = heightAt(ox1, oz1) + liftBase;
    const topY0 = Math.max(y0, yo0) + curbH;
    const topY1 = Math.max(y1, yo1) + curbH;
    const botY0 = Math.min(y0, yo0) - 0.12;
    const botY1 = Math.min(y1, yo1) - 0.12;

    const u0 = along, u1 = along + seg;
    // Top face of curb
    addQuad(b, [ix0, topY0, iz0], [ox0, topY0, oz0], [ix1, topY1, iz1], [ox1, topY1, oz1], 0, u0, curbW, u1, [0, 1, 0]);
    // Inner face (facing road/plaza)
    addQuad(b, [ix0, botY0, iz0], [ix0, topY0, iz0], [ix1, botY1, iz1], [ix1, topY1, iz1], 0, u0, curbH, u1, [-nx, 0.15, -nz]);
    along += seg;
  }
}

// Add a line stripe ribbon on the ground (stepM controls terrain hug precision)
function addStripe(b, x0, z0, x1, z1, w, heightAt, lift, uOff = 0, stepM = 6.0) {
  const dx = x1 - x0, dz = z1 - z0;
  const L = Math.hypot(dx, dz);
  if (L < 0.05) return;
  const n = Math.max(1, Math.ceil(L / stepM));
  const nx = (-dz / L) * (w * 0.5), nz = (dx / L) * (w * 0.5);
  for (let k = 0; k < n; k++) {
    const t0 = k / n, t1 = (k + 1) / n;
    const ax = x0 + dx * t0, az = z0 + dz * t0;
    const bx = x0 + dx * t1, bz = z0 + dz * t1;
    const yac = heightAt(ax, az), ybc = heightAt(bx, bz);
    const yal = Math.max(heightAt(ax + nx, az + nz), yac) + lift;
    const yar = Math.max(heightAt(ax - nx, az - nz), yac) + lift;
    const ybl = Math.max(heightAt(bx + nx, bz + nz), ybc) + lift;
    const ybr = Math.max(heightAt(bx - nx, bz - nz), ybc) + lift;
    addQuad(
      b,
      [ax + nx, yal, az + nz],
      [ax - nx, yar, az - nz],
      [bx + nx, ybl, bz + nz],
      [bx - nx, ybr, bz - nz],
      0, uOff + L * t0, w, uOff + L * t1,
      [0, 1, 0]
    );
  }
}

// Check whether a point is strictly inside ring AND at least `margin` from ring edges & holes
function pointSafeInside(ring, holes, x, z, margin = 0.3) {
  if (!inside(ring, x, z)) return false;
  for (const h of holes || []) if (inside(h, x, z)) return false;
  if (margin <= 0) return true;
  const checkRing = (r) => {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [ax, az] = r[j], [bx, bz] = r[i];
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
      if (Math.hypot(ax + dx * t - x, az + dz * t - z) < margin) return false;
    }
    return true;
  };
  if (!checkRing(ring)) return false;
  for (const h of holes || []) if (!checkRing(h)) return false;
  return true;
}

// A parking lot stops at the foot of a bank instead of climbing it (issue #141, Legacy Hall). Draped faces
// steeper than BANK_SLOPE form patches; a patch that touches the lot's outline and rises at least BANK_RISE
// (a bank or wall, not a kerb or a DEM ripple) is dropped, and the terrain shows the bank. Steep faces that do
// not reach the outline stay, so no hole opens inside a lot. The outline is the lot's mapped ring and holes:
// the road trim also leaves edges used by one face only, inside the lot, and those do not count.
// Returns a test for points by the dropped faces.
const BANK_SLOPE = 30, BANK_RISE = 1.0, BANK_OUTLINE = 0.02;
// The lots the rule is applied to: the ones whose GPU stills were looked at and were not worse than the drape.
// At four other campus lots the rule left jagged bare notches in the lot edge or a stray asphalt shard, so a
// lot that is not listed keeps the plain drape. docs/wave2/look/legacy-road/README.md has the stills.
const BANK_DROP = new Set([
  'w354409989', // Legacy Hall (issue #141)
  'w354409929', // Facilities Services, by Scrugham Engineering
]);
export function dropBankFringe(b, firstIndex, rings) {
  const p = b.pos, idx = b.idx, count = (idx.length - firstIndex) / 3;
  const minNy = Math.cos((BANK_SLOPE * Math.PI) / 180);
  const vkey = (v) => Math.round(p[3 * v] * 1000) + ',' + Math.round(p[3 * v + 2] * 1000);
  const edges = new Map(), keys = [], steep = new Uint8Array(count);
  for (let t = 0; t < count; t++) {
    const i = firstIndex + 3 * t, a = 3 * idx[i], c = 3 * idx[i + 1], d = 3 * idx[i + 2];
    const ux = p[c] - p[a], uy = p[c + 1] - p[a + 1], uz = p[c + 2] - p[a + 2];
    const vx = p[d] - p[a], vy = p[d + 1] - p[a + 1], vz = p[d + 2] - p[a + 2];
    const ny = uz * vx - ux * vz, len = Math.hypot(uy * vz - uz * vy, ny, ux * vy - uy * vx);
    steep[t] = len > 0 && Math.abs(ny) < minNy * len ? 1 : 0;
    const own = [idx[i], idx[i + 1], idx[i + 2]].map(vkey);
    for (let e = 0; e < 3; e++) {
      const u = own[e], v = own[(e + 1) % 3], k = u < v ? u + '|' + v : v + '|' + u;
      keys.push(k);
      const list = edges.get(k);
      if (list) list.push(t);
      else edges.set(k, [t]);
    }
  }
  const onOutline = (x, z) =>
    rings.some((ring) =>
      ring.some(([ax, az], i) => {
        const [bx, bz] = ring[(i + 1) % ring.length];
        const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
        const s = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
        return Math.hypot(ax + dx * s - x, az + dz * s - z) <= BANK_OUTLINE;
      }),
    );
  // A patch is seeded from an edge that one face only uses and that lies on the outline (both ends and the middle).
  const drop = new Uint8Array(count), seen = new Uint8Array(count);
  for (const [key, list] of edges) {
    const seed = list[0];
    if (list.length !== 1 || !steep[seed] || seen[seed]) continue;
    const [ux, uz, vx, vz] = key.split(/[|,]/).map((n) => n / 1000);
    if (!onOutline(ux, uz) || !onOutline(vx, vz) || !onOutline((ux + vx) / 2, (uz + vz) / 2)) continue;
    const patch = [seed];
    let low = Infinity, high = -Infinity;
    seen[seed] = 1;
    for (let q = 0; q < patch.length; q++) {
      const t = patch[q];
      for (let e = 0; e < 3; e++) {
        const y = p[3 * idx[firstIndex + 3 * t + e] + 1];
        low = Math.min(low, y);
        high = Math.max(high, y);
        for (const n of edges.get(keys[3 * t + e]))
          if (steep[n] && !seen[n]) {
            seen[n] = 1;
            patch.push(n);
          }
      }
    }
    if (high - low >= BANK_RISE) for (const t of patch) drop[t] = 1;
  }
  const dropped = [], kept = [];
  for (let t = 0; t < count; t++) {
    const i = firstIndex + 3 * t;
    if (!drop[t]) kept.push(idx[i], idx[i + 1], idx[i + 2]);
    else dropped.push([idx[i], idx[i + 1], idx[i + 2]].flatMap((v) => [p[3 * v], p[3 * v + 2]]));
  }
  idx.length = firstIndex;
  for (const v of kept) idx.push(v);
  // Within `margin` of a dropped face in plan (inside it, or near one of its edges).
  return (x, z, margin = 0.5) =>
    dropped.some((f) => {
      let positive = 0, negative = 0;
      for (let e = 0; e < 3; e++) {
        const ax = f[2 * e], az = f[2 * e + 1], bx = f[(2 * e + 2) % 6], bz = f[(2 * e + 3) % 6];
        const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
        const s = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
        if (Math.hypot(ax + dx * s - x, az + dz * s - z) <= margin) return true;
        const side = dx * (z - az) - dz * (x - ax);
        if (side > 0) positive++;
        else if (side < 0) negative++;
      }
      // strictly inside; a face that is a line in plan has no inside
      return positive === 3 || negative === 3;
    });
}

export function createRealRoads(ctx) {
  createBridgeStructures(ctx);
  const { world, heightAt, quality } = ctx;
  const inCampus = buildCampusCheck(world);
  const low = quality === 'low';
  const drapeTolerance = low ? 0.09 : undefined;
  const group = new THREE.Group();
  group.name = 'real-roads-and-plazas';

  const bAsphalt = makeGeomBuilder();
  const bSidewalk = makeGeomBuilder();
  const bBrick = makeGeomBuilder();
  const bStoneBand = makeGeomBuilder();
  const bCurb = makeGeomBuilder();
  const bDirtPath = makeGeomBuilder();
  const bRail = makeGeomBuilder();
  const bWhitePaint = makeGeomBuilder();
  const bYellowPaint = makeGeomBuilder();
  const bTurf = makeGeomBuilder();
  const bTrack = makeGeomBuilder();

  // ---- 1. Index road junctions so 3D street curbs cleanly break at intersections ----
  const VEH = new Set(['motorway', 'primary', 'secondary', 'tertiary', 'residential', 'service']);
  const FOOT = new Set(['footway', 'pedestrian', 'path', 'cycleway']);
  const roads = joinedWalks(world.roads).filter((r) => !r.tunnel && !isDeck(r) && r.pts.length >= 2).sort((a, b) => (ORDER[a.kind] ?? 0) - (ORDER[b.kind] ?? 0));

  const trim = roadMask(roads);
  appendCurbAprons(world, heightAt, trim, bSidewalk.pos, bSidewalk.idx, 0.066, (x, z) => {
    bSidewalk.nrm.push(0, 1, 0);
    bSidewalk.uv.push(x, z);
    bSidewalk.edge?.push(0);
  });
  const jGrid = new Map();
  const JCELL = 24;
  const jKey = (i, j) => (i + 4096) * 8192 + (j + 4096);
  const addJunction = (x, z, r) => {
    const ci = Math.floor(x / JCELL), cj = Math.floor(z / JCELL);
    const k = jKey(ci, cj);
    let arr = jGrid.get(k);
    if (!arr) jGrid.set(k, arr = []);
    arr.push([x, z, r]);
  };
  const nearJunction = (x, z) => {
    const ci = Math.floor(x / JCELL), cj = Math.floor(z / JCELL);
    for (let i = ci - 1; i <= ci + 1; i++) {
      for (let j = cj - 1; j <= cj + 1; j++) {
        const arr = jGrid.get(jKey(i, j));
        if (!arr) continue;
        for (const [jx, jz, jr] of arr) {
          if (Math.hypot(x - jx, z - jz) < jr) return true;
        }
      }
    }
    return false;
  };

  // Spatial bucket of vehicular road segments for intersection & crosswalk detection
  const vehRoads = roads.filter((r) => VEH.has(r.kind) && !r.bridge);
  const vSegGrid = new Map();
  const VCELL = 40;
  for (const r of vehRoads) {
    const rw = r.w || 6;
    const p0 = r.pts[0], p1 = r.pts[r.pts.length - 1];
    addJunction(p0[0], p0[1], rw * 0.85 + 2.2);
    addJunction(p1[0], p1[1], rw * 0.85 + 2.2);
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [ax, az] = r.pts[i], [bx, bz] = r.pts[i + 1];
      const seg = { r, ax, az, bx, bz, w: rw };
      const i0 = Math.floor(Math.min(ax, bx) / VCELL), i1 = Math.floor(Math.max(ax, bx) / VCELL);
      const j0 = Math.floor(Math.min(az, bz) / VCELL), j1 = Math.floor(Math.max(az, bz) / VCELL);
      for (let ii = i0; ii <= i1; ii++) for (let jj = j0; jj <= j1; jj++) {
        const k = jKey(ii, jj);
        let a = vSegGrid.get(k); if (!a) vSegGrid.set(k, a = []);
        a.push(seg);
      }
    }
  }

  // ---- 2. Index campus brick plazas so footways stop cleanly at plaza edges (no grey concrete poking through brick!) ----
  const campusBrickPlazas = [];
  for (const a of world.areas) {
    if (a.kind !== 'paved' || !a.ring || a.ring.length < 3) continue;
    const f = ringFrame(a.ring);
    if (!inCampus(f.cx, f.cz)) continue;
    const span = Math.max(f.uMax - f.uMin, f.vMax - f.vMin);
    if (span >= 7.0) {
      campusBrickPlazas.push({ ring: a.ring, holes: a.holes, minx: f.minx, maxx: f.maxx, minz: f.minz, maxz: f.maxz });
    }
  }
  const inBrickPlaza = (x, z) => {
    for (const p of campusBrickPlazas) {
      if (x < p.minx || x > p.maxx || z < p.minz || z > p.maxz) continue;
      if (pointSafeInside(p.ring, p.holes, x, z, 0.0)) return true;
    }
    return false;
  };

  // ---- 2b. Draped ribbon helper with real meter UVs & optional per-segment skip ----
  function addRibbon(b, pts, w, lift, bridge, stepM = 4.0, skipSegFn = null, road = null) {
    const P2 = resamplePolyline(pts, stepM);
    if (P2.length < 2) return;
    let yb0 = 0, yb1 = 0;
    if (bridge) {
      yb0 = heightAt(P2[0][0], P2[0][1]);
      yb1 = heightAt(P2[P2.length - 1][0], P2[P2.length - 1][1]);
    }
    const hw = w * 0.5;
    let along = 0;
    const baseStart = b.pos.length / 3, firstIndex = b.idx.length;
    for (let i = 0; i < P2.length; i++) {
      const [x, z] = P2[i];
      if (i > 0) along += Math.hypot(x - P2[i - 1][0], z - P2[i - 1][1]);
      const [nx, nz] = ribbonNormal(P2, i);
      const t = i / (P2.length - 1);
      const yl = bridge ? yb0 + (yb1 - yb0) * t : heightAt(x + nx * hw, z + nz * hw);
      const yr = bridge ? yb0 + (yb1 - yb0) * t : heightAt(x - nx * hw, z - nz * hw);
      const yc = bridge ? yl : heightAt(x, z);
      const yL = Math.max(yl, yc - 0.04) + lift;
      const yR = Math.max(yr, yc - 0.04) + lift;

      b.pos.push(
        x + nx * hw, yL, z + nz * hw,
        x - nx * hw, yR, z - nz * hw
      );
      b.nrm.push(0, 1, 0, 0, 1, 0);
      b.uv.push(0, along, w, along);
      if (i > 0) {
        if (!skipSegFn || ![i - 1, i].every(row => [0, 1].every(side => {
          const k = (baseStart + row * 2 + side) * 3;
          return skipSegFn(b.pos[k], b.pos[k + 2]);
        }))) {
          const cur = baseStart + i * 2;
          const prev = cur - 2;
          b.idx.push(prev, cur, prev + 1, prev + 1, cur, cur + 1);
        }
      }
    }
    if (!bridge) {
      drape(b, baseStart, firstIndex, heightAt, lift, drapeTolerance);
      if (road) trim(b.pos, b.idx, firstIndex, [[b.uv,2],[b.nrm,3],[b.edge,1]], road);
    }
  }

  // ---- 3. Build Roads, Markings, Curbs, Sidewalks, Brick Bands & Steps ----
  const crosswalksPlaced = [];
  const curbHalfX = quality === 'low' ? 420 : 580;
  const curbMinZ = quality === 'low' ? -720 : -1060;
  const curbMaxZ = quality === 'low' ? 780 : 920;

  for (const r of roads) {
    const w = r.w || (VEH.has(r.kind) ? 6.5 : 2.4);
    const ord = ORDER[r.kind] ?? 0;
    const midPt = r.pts[Math.floor(r.pts.length / 2)];
    const onCamp = inCampus(midPt[0], midPt[1]);
    const inCurbBox = onCamp || (Math.abs(midPt[0]) < curbHalfX && midPt[1] > curbMinZ && midPt[1] < curbMaxZ);
    const rStep = low ? 12 : inCurbBox ? 4.0 : 9.0;

    if (r.kind === 'rail') {
      addRibbon(bRail, r.pts, Math.max(2.2, w * 0.6), 0.09, r.bridge, 10.0);
      continue;
    }
    if (r.kind === 'track') {
      addRibbon(bDirtPath, r.pts, w, 0.045, r.bridge, rStep);
      continue;
    }
    if (r.kind === 'steps') {
      // Actual stepped stair treads, risers & concrete side cheeks!
      const pStart = r.pts[0], pEnd = r.pts[r.pts.length - 1];
      const totalL = r.pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - r.pts[i - 1][0], p[1] - r.pts[i - 1][1]) : 0), 0);
      if (totalL < 0.6) continue;
      const yStart = heightAt(pStart[0], pStart[1]), yEnd = heightAt(pEnd[0], pEnd[1]);
      const dH = Math.abs(yEnd - yStart);
      const nSteps = Math.max(3, Math.min(36, Math.round(Math.max(dH / 0.17, totalL / 0.42))));
      const P2 = resamplePolyline(r.pts, totalL / nSteps);
      const hw = Math.max(1.0, w * 0.5);
      for (let i = 0; i < P2.length - 1; i++) {
        const [x0, z0] = P2[i], [x1, z1] = P2[i + 1];
        const seg = Math.hypot(x1 - x0, z1 - z0);
        if (seg < 0.05) continue;
        const dx = (x1 - x0) / seg, dz = (z1 - z0) / seg;
        const nx = -dz, nz = dx;
        const y0 = heightAt(x0, z0) + 0.08, y1 = heightAt(x1, z1) + 0.08;
        const yHi = Math.max(y0, y1), yLo = Math.min(y0, y1);
        const treadY = yHi;
        // Flat tread
        addQuad(
          bSidewalk,
          [x0 + nx * hw, treadY, z0 + nz * hw],
          [x0 - nx * hw, treadY, z0 - nz * hw],
          [x1 + nx * hw, treadY, z1 + nz * hw],
          [x1 - nx * hw, treadY, z1 - nz * hw],
          0, i * seg, w, (i + 1) * seg,
          [0, 1, 0]
        );
        // Vertical riser at lower end
        const rx = y0 < y1 ? x0 : x1, rz = y0 < y1 ? z0 : z1;
        const rn = y0 < y1 ? [-dx, 0, -dz] : [dx, 0, dz];
        addQuad(
          bCurb,
          [rx + nx * hw, yLo - 0.06, rz + nz * hw],
          [rx - nx * hw, yLo - 0.06, rz - nz * hw],
          [rx + nx * hw, treadY, rz + nz * hw],
          [rx - nx * hw, treadY, rz - nz * hw],
          0, 0, w, Math.max(0.15, treadY - yLo),
          rn
        );
      }
      // Cheek curbs flanking stairs
      add3DCurb(bCurb, r.pts, 1, hw, 0.16, 0.14, heightAt, 0.06);
      add3DCurb(bCurb, r.pts, -1, hw, 0.16, 0.14, heightAt, 0.06);
      continue;
    }

    if (FOOT.has(r.kind)) {
      const lift = 0.058 + ord * 0.004;
      addRibbon(bSidewalk, r.pts, w, lift, r.bridge, onCamp && !low ? 2.8 : rStep, onCamp && !r.bridge ? inBrickPlaza : null, r);

      // Transverse red-brick accent bands along major campus walkways (honoring UNR Quad Unr_campus.JPG!)
      if (onCamp && w >= 2.3 && !r.bridge) {
        const P2 = resamplePolyline(r.pts, 3.0);
        let distAcc = 3.2;
        for (let i = 0; i < P2.length - 1; i++) {
          const [x0, z0] = P2[i], [x1, z1] = P2[i + 1];
          const seg = Math.hypot(x1 - x0, z1 - z0);
          if (seg < 0.05) continue;
          const dx = (x1 - x0) / seg, dz = (z1 - z0) / seg;
          const nx = -dz, nz = dx;
          while (distAcc <= seg) {
            const bx = x0 + dx * distAcc, bz = z0 + dz * distAcc;
            const hw = w * 0.49;
            if (!inBrickPlaza(bx, bz)) {
              addStripe(bBrick, bx - nx * hw, bz - nz * hw, bx + nx * hw, bz + nz * hw, 0.72, heightAt, lift + 0.012);
            }
            distAcc += 7.5;
          }
          distAcc -= seg;
        }
      }

      // Low dressed edging curb along major campus walks (skipping segments inside brick plazas!)
      if (onCamp && w >= 2.6 && !r.bridge && quality === 'high') {
        const skipWalkCurb = (x, z) => nearJunction(x, z) || inBrickPlaza(x, z);
        add3DCurb(bCurb, r.pts, 1, w * 0.5, 0.14, 0.065, heightAt, lift - 0.02, skipWalkCurb, 6.0);
        add3DCurb(bCurb, r.pts, -1, w * 0.5, 0.14, 0.065, heightAt, lift - 0.02, skipWalkCurb, 6.0);
      }

      // Detect footway x vehicular-road intersections inside campus -> paint crisp zebra crosswalks!
      if (onCamp && !r.bridge) {
        for (let i = 0; i < r.pts.length - 1; i++) {
          const [ax, az] = r.pts[i], [bx, bz] = r.pts[i + 1];
          const ci = Math.floor(((ax + bx) * 0.5) / VCELL), cj = Math.floor(((az + bz) * 0.5) / VCELL);
          const arr = vSegGrid.get(jKey(ci, cj));
          if (!arr) continue;
          for (const vs of arr) {
            if (vs.w < 4.8) continue;
            const hit = segIntersect(ax, az, bx, bz, vs.ax, vs.az, vs.bx, vs.bz);
            if (!hit) continue;
            if (crosswalksPlaced.some(([cx, cz]) => Math.hypot(cx - hit.x, cz - hit.z) < 9.5)) continue;
            crosswalksPlaced.push([hit.x, hit.z]);
            // Road tangent & normal at crossing
            const rdx = vs.bx - vs.ax, rdz = vs.bz - vs.az;
            const rL = Math.hypot(rdx, rdz) || 1;
            const tx = rdx / rL, tz = rdz / rL;
            const rnx = -tz, rnz = tx;
            const cwW = Math.min(vs.w - 0.8, Math.max(3.8, vs.w * 0.86));
            const bars = Math.max(4, Math.floor(cwW / 0.92));
            const cwLift = 0.095 + (ORDER[vs.r.kind] ?? 4) * 0.006;
            for (let bIdx = 0; bIdx < bars; bIdx++) {
              const off = ((bIdx + 0.5) / bars - 0.5) * cwW;
              const cx = hit.x + rnx * off, cz = hit.z + rnz * off;
              addStripe(bWhitePaint, cx - tx * 1.45, cz - tz * 1.45, cx + tx * 1.45, cz + tz * 1.45, 0.44, heightAt, cwLift);
            }
            // Stop bars on either side of crosswalk
            for (const s of [-1, 1]) {
              const sx = hit.x + tx * (s * 2.55), sz = hit.z + tz * (s * 2.55);
              addStripe(bWhitePaint, sx - rnx * (cwW * 0.48), sz - rnz * (cwW * 0.48), sx + rnx * (cwW * 0.48), sz + rnz * (cwW * 0.48), 0.32, heightAt, cwLift);
            }
          }
        }
      }
      continue;
    }

    // ---- Vehicular asphalt roads ----
    const lift = 0.095 + ord * 0.006;
    addRibbon(bAsphalt, r.pts, w, lift, r.bridge, low ? rStep : inCurbBox ? 3.5 : 9.0, null, r);

    // 3D Concrete Curbs with height along streets inside campus & inner perimeter!
    if (inCurbBox && !r.bridge && r.kind !== 'motorway' && (w >= 5.2 || (onCamp && w >= 3.8))) {
      const cStep = quality === 'low' ? 12 : 5.5;
      add3DCurb(bCurb, r.pts, 1, w * 0.5, 0.24, 0.15, heightAt, lift - 0.015, nearJunction, cStep);
      add3DCurb(bCurb, r.pts, -1, w * 0.5, 0.24, 0.15, heightAt, lift - 0.015, nearJunction, cStep);
    }

    // Road markings: double-yellow centerlines, dashed centerlines, white edge lines
    const paintLift = lift + 0.018;
    if (!r.bridge && w >= 6.2 && (inCurbBox || r.kind === 'primary' || r.kind === 'secondary')) {
      const P2 = resamplePolyline(r.pts, inCurbBox ? 5.0 : 10.0);
      const isMajor = r.kind === 'primary' || r.kind === 'secondary' || r.kind === 'motorway';
      if (isMajor && w >= 8.5) {
        for (const s of [-0.14, 0.14]) {
          for (let i = 0; i < P2.length - 1; i++) {
            const [x0, z0] = P2[i], [x1, z1] = P2[i + 1];
            const seg = Math.hypot(x1 - x0, z1 - z0); if (seg < 0.2) continue;
            const nx = -(z1 - z0) / seg, nz = (x1 - x0) / seg;
            addStripe(bYellowPaint, x0 + nx * s, z0 + nz * s, x1 + nx * s, z1 + nz * s, 0.12, heightAt, paintLift);
          }
        }
        if (inCurbBox) {
          const edgeOff = w * 0.5 - 0.35;
          for (const s of [-edgeOff, edgeOff]) {
            for (let i = 0; i < P2.length - 1; i++) {
              const [x0, z0] = P2[i], [x1, z1] = P2[i + 1];
              const seg = Math.hypot(x1 - x0, z1 - z0); if (seg < 0.2) continue;
              const nx = -(z1 - z0) / seg, nz = (x1 - x0) / seg;
              addStripe(bWhitePaint, x0 + nx * s, z0 + nz * s, x1 + nx * s, z1 + nz * s, 0.13, heightAt, paintLift);
            }
          }
        }
      } else if (inCurbBox && (r.kind === 'tertiary' || r.kind === 'residential' || isMajor)) {
        let along = 0;
        for (let i = 0; i < P2.length - 1; i++) {
          const [x0, z0] = P2[i], [x1, z1] = P2[i + 1];
          const seg = Math.hypot(x1 - x0, z1 - z0); if (seg < 0.2) continue;
          if (((along + seg * 0.5) % 8.0) < 3.5) {
            addStripe(bYellowPaint, x0, z0, x1, z1, 0.14, heightAt, paintLift);
          }
          along += seg;
        }
      }
    }
  }

  // ---- 4. Brick Plazas with Stone Bands, Parking Lots with Stall Bays, Pitches & Track ----
  for (const a of world.areas) {
    if (!a.ring || a.ring.length < 3) continue;
    const f = ringFrame(a.ring);
    const onCamp = inCampus(f.cx, f.cz);

    if (a.kind === 'paved') {
      const span = Math.max(f.uMax - f.uMin, f.vMax - f.vMin);
      const useBrick = onCamp && span >= 7.0;
      // Place campus brick plazas cleanly above footway ribbons with fine 4.5 m T-junction-free triangles!
      const lift = useBrick ? 0.105 : 0.052;
      const plazaTris = useBrick ? [] : null;
      const edgeLimit = useBrick ? (low ? 7 : 4.8) : (low ? 30 : 15);
      addDrapedPolygon(useBrick ? bBrick : bSidewalk, a, heightAt, lift, f, true, edgeLimit, plazaTris, null, drapeTolerance);

      // Architectural light-stone bands draped strictly against the rendered brick triangle surface
      // (zero slicing, zero pointed tapering, running flush all the way to the plaza border!)
      if (useBrick) {
        const plazaSurfY = makeTriSurfaceHeight(plazaTris, (x, z) => heightAt(x, z) + lift);
        const bandStep = span > 35 ? 7.5 : span < 22 ? 3.8 : 5.5;
        const edgeInset = span < 22 ? 1.1 : 1.8;
        const bandOffset = 0.015;
        const sampleStep = 0.35;
        for (let v = Math.ceil((f.vMin + edgeInset) / bandStep) * bandStep; v <= f.vMax - edgeInset; v += bandStep) {
          let runStart = null;
          for (let u = f.uMin; u <= f.uMax + sampleStep; u += sampleStep) {
            const wx = f.cx + f.ax * u + f.px * v;
            const wz = f.cz + f.az * u + f.pz * v;
            const ok = u <= f.uMax && pointSafeInside(a.ring, a.holes, wx, wz, 0.08);
            if (ok && runStart === null) runStart = u;
            else if (!ok && runStart !== null) {
              const uEnd = u - sampleStep;
              if (uEnd - runStart >= 1.8) {
                addStripe(
                  bStoneBand,
                  f.cx + f.ax * runStart + f.px * v, f.cz + f.az * runStart + f.pz * v,
                  f.cx + f.ax * uEnd + f.px * v, f.cz + f.az * uEnd + f.pz * v,
                  0.54, plazaSurfY, bandOffset, 0, 1.4
                );
              }
              runStart = null;
            }
          }
        }
        for (let u = Math.ceil((f.uMin + edgeInset) / bandStep) * bandStep; u <= f.uMax - edgeInset; u += bandStep) {
          let runStart = null;
          for (let v = f.vMin; v <= f.vMax + sampleStep; v += sampleStep) {
            const wx = f.cx + f.ax * u + f.px * v;
            const wz = f.cz + f.az * u + f.pz * v;
            const ok = v <= f.vMax && pointSafeInside(a.ring, a.holes, wx, wz, 0.08);
            if (ok && runStart === null) runStart = v;
            else if (!ok && runStart !== null) {
              const vEnd = v - sampleStep;
              if (vEnd - runStart >= 1.8) {
                addStripe(
                  bStoneBand,
                  f.cx + f.ax * u + f.px * runStart, f.cz + f.az * u + f.pz * runStart,
                  f.cx + f.ax * u + f.px * vEnd, f.cz + f.az * u + f.pz * vEnd,
                  0.54, plazaSurfY, bandOffset, 0, 1.4
                );
              }
              runStart = null;
            }
          }
        }
        // Raised stone perimeter curb around campus brick plazas
        add3DCurb(bCurb, ensureOutwardRing(a.ring), 1, 0.0, 0.24, 0.11, heightAt, lift - 0.015, nearJunction, 4.5);
      }
    } else if (a.kind === 'parking') {
      const lift = 0.042;
      const firstIndex = bAsphalt.idx.length;
      addDrapedPolygon(bAsphalt, a, heightAt, lift, f, onCamp, 15, null, null, drapeTolerance);
      trim(bAsphalt.pos,bAsphalt.idx,firstIndex,[[bAsphalt.uv,2],[bAsphalt.nrm,3],[bAsphalt.edge,1]],null);
      const onBank = onCamp && BANK_DROP.has(a.id) ? dropBankFringe(bAsphalt, firstIndex, [a.ring, ...(a.holes || [])]) : () => false;
      // Raised perimeter curb on campus parking lots
      if (onCamp) {
        add3DCurb(bCurb, ensureOutwardRing(a.ring), 1, 0.0, 0.20, 0.13, heightAt, lift - 0.015, (x, z) => nearJunction(x, z) || onBank(x, z), 6.5);
      }
      // Realistic painted white parking bays on campus parking lots
      const uSpan = f.uMax - f.uMin, vSpan = f.vMax - f.vMin;
      if (uSpan >= 10 && vSpan >= 10 && onCamp) {
        const rowPitch = 16.5; // two 5.0m bays back-to-back + 6.5m drive aisle
        const bayW = 2.75;
        const pLift = lift + 0.015;
        for (let v = f.vMin + 5.8; v <= f.vMax - 5.8; v += rowPitch) {
          // Center spine line between back-to-back stalls
          let spineStart = null;
          for (let u = f.uMin + 2.4; u <= f.uMax - 1.0; u += bayW) {
            const wx = f.cx + f.ax * u + f.px * v;
            const wz = f.cz + f.az * u + f.pz * v;
            const okC = pointSafeInside(a.ring, a.holes, wx, wz, 2.2);
            const wxN = f.cx + f.ax * u + f.px * (v + 4.8);
            const wzN = f.cz + f.az * u + f.pz * (v + 4.8);
            const wxS = f.cx + f.ax * u + f.px * (v - 4.8);
            const wzS = f.cz + f.az * u + f.pz * (v - 4.8);
            if (okC && pointSafeInside(a.ring, a.holes, wxN, wzN, 1.4)) {
              addStripe(bWhitePaint, wx, wz, wxN, wzN, 0.11, heightAt, pLift);
            }
            if (okC && pointSafeInside(a.ring, a.holes, wxS, wzS, 1.4)) {
              addStripe(bWhitePaint, wx, wz, wxS, wzS, 0.11, heightAt, pLift);
            }
            if (okC && spineStart === null) spineStart = u;
            else if (!okC && spineStart !== null) {
              const uEnd = u - bayW;
              if (uEnd > spineStart + 1.5) {
                addStripe(
                  bWhitePaint,
                  f.cx + f.ax * spineStart + f.px * v, f.cz + f.az * spineStart + f.pz * v,
                  f.cx + f.ax * uEnd + f.px * v, f.cz + f.az * uEnd + f.pz * v,
                  0.12, heightAt, pLift
                );
              }
              spineStart = null;
            }
          }
          if (spineStart !== null && f.uMax - 2.4 > spineStart + 1.5) {
            const uEnd = f.uMax - 2.4;
            addStripe(
              bWhitePaint,
              f.cx + f.ax * spineStart + f.px * v, f.cz + f.az * spineStart + f.pz * v,
              f.cx + f.ax * uEnd + f.px * v, f.cz + f.az * uEnd + f.pz * v,
              0.12, heightAt, pLift
            );
          }
        }
      }
    } else if (a.kind === 'pitch' && onCamp) {
      addDrapedPolygon(bTurf, a, heightAt, 0.036, f, true);
      // Crisp white athletic sidelines
      for (let i = 0; i < a.ring.length; i++) {
        const [x0, z0] = a.ring[i], [x1, z1] = a.ring[(i + 1) % a.ring.length];
        addStripe(bWhitePaint, x0, z0, x1, z1, 0.18, heightAt, 0.052);
      }
    } else if (a.kind === 'track') {
      const innerHole = a.holes?.[0];
      const trackUv = innerHole
        ? (x, z) => [(x - f.cx) * f.ax + (z - f.cz) * f.az, distToRing(x, z, innerHole)]
        : null;
      addDrapedPolygon(bTrack, a, heightAt, 0.044, f, true, 4.5, null, trackUv);
    }
  }

  // ---- 5. Assemble meshes using T1 PBR materials ----
  const addMesh = (builder, mat, name, castShadow = false, computeNrm = false) => {
    const geo = buildGeometry(builder, computeNrm);
    if (!geo) return null;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.receiveShadow = true;
    mesh.castShadow = castShadow;
    if (mat?.userData?.__syncFromT1) mesh.onBeforeRender = () => mat.userData.__syncFromT1();
    group.add(mesh);
    return mesh;
  };

  const asphaltMat = getGroundMaterial(ctx, 'asphalt', { extraClone: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -3 });
  // World-space lived-in asphalt weathering: sun-bleached aggregate patches, subtle cold-patch repairs,
  // longitudinal wheel-wear & dusty Nevada curb-gutter grit + irregular hairline tar-seal cracks!
  {
    const prevAsph = asphaltMat.onBeforeCompile;
    const prevKey = asphaltMat.customProgramCacheKey?.bind(asphaltMat);
    asphaltMat.onBeforeCompile = (shader, r) => {
      if (prevAsph) prevAsph(shader, r);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vRoadWorld;\nvarying vec2 vRoadUv;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvRoadWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvRoadUv = uv;');
      const rHead = `#include <common>
varying vec3 vRoadWorld;
varying vec2 vRoadUv;
float rHash(vec2 p){ p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
float rNoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(rHash(i), rHash(i + vec2(1.0, 0.0)), f.x),
             mix(rHash(i + vec2(0.0, 1.0)), rHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float rFbm(vec2 p){ return rNoise(p)*0.55 + rNoise(p*2.17 + 5.3)*0.30 + rNoise(p*4.63 - 2.7)*0.15; }
`;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', rHead)
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
{
  vec2 wp = vRoadWorld.xz;
  float mac = rFbm(wp * 0.045);
  float med = rFbm(wp * 0.18 + vec2(9.2, -4.7));
  float grit = rNoise(wp * 3.4);
  // Sparse rectangular/organic darker cold-patch asphalt repairs along roadways
  vec2 patchCell = floor(wp * 0.16);
  vec2 patchF = fract(wp * 0.16);
  float hasPatch = step(0.84, rHash(patchCell + 13.7));
  float inPatch = hasPatch * smoothstep(0.06, 0.14, patchF.x) * (1.0 - smoothstep(0.86, 0.94, patchF.x))
                           * smoothstep(0.08, 0.18, patchF.y) * (1.0 - smoothstep(0.82, 0.92, patchF.y));
  // Longitudinal tire-track lightening & subtle dark oil drip ribbon between wheels
  float lanePhase = sin(vRoadUv.x * 1.95) * 0.5 + 0.5;
  float wheelWear = (lanePhase - 0.5) * 0.14;
  // Dusty sandy-tan Nevada curb-gutter grit along outer road shoulders (vRoadUv.x near 0)
  float gutterDust = (1.0 - smoothstep(0.08, 0.95, abs(vRoadUv.x))) * (0.45 + 0.55 * med);
  // Irregular non-repeating tar-sealed hairline stress cracks
  float tarMask = smoothstep(0.50, 0.74, rNoise(wp * 0.10 + vec2(-3.4, 6.1)));
  float crackLine = abs(rFbm(wp * 0.44 + vec2(med * 1.5, -mac * 1.3)) - 0.5);
  float tarCrack = tarMask * (1.0 - smoothstep(0.004, 0.017, crackLine));
  float weather = 0.88 + mac * 0.28 + (med - 0.5) * 0.14 + (grit - 0.5) * 0.09 + wheelWear;
  vec3 c = diffuseColor.rgb * weather;
  c = mix(c, c * 0.72, inPatch * 0.75);
  c = mix(c, vec3(0.46, 0.43, 0.37), gutterDust * 0.28);
  diffuseColor.rgb = c * (1.0 - tarCrack * 0.48);
}`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
{
  float rVar = rFbm(vRoadWorld.xz * 0.14);
  float wheelSmooth = (sin(vRoadUv.x * 1.95) * 0.5 + 0.5) * 0.08;
  roughnessFactor = clamp(roughnessFactor + (rVar - 0.5) * 0.16 - wheelSmooth, 0.48, 0.98);
}`
        );
    };
    asphaltMat.customProgramCacheKey = () => (prevKey ? prevKey() : 'asph') + '+t5weather2';
  }
  const sidewalkMat = getGroundMaterial(ctx, 'sidewalk_concrete', { extraClone: true, polygonOffset: true, polygonOffsetFactor: -1.6, polygonOffsetUnits: -2.5 });
  const brickMat = getGroundMaterial(ctx, 'brick_pavers', { extraClone: true, polygonOffset: true, polygonOffsetFactor: -1.4, polygonOffsetUnits: -2.2 });
  // Keep campus brick plazas warm, sunlit terracotta-legible in shade + subtle foot-traffic dust breakup!
  {
    const prevBr = brickMat.onBeforeCompile;
    const prevKey = brickMat.customProgramCacheKey?.bind(brickMat);
    brickMat.onBeforeCompile = (shader, r) => {
      if (prevBr) prevBr(shader, r);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vBrWorld;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvBrWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      const brHead = `#include <common>
varying vec3 vBrWorld;
float bHash(vec2 p){ p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
float bNoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(bHash(i), bHash(i + vec2(1.0, 0.0)), f.x),
             mix(bHash(i + vec2(0.0, 1.0)), bHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', brHead)
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
{
  float wear = bNoise(vBrWorld.xz * 0.16) * 0.65 + bNoise(vBrWorld.xz * 0.62) * 0.35;
  vec3 lifted = diffuseColor.rgb * (1.22 + (wear - 0.5) * 0.18);
  diffuseColor.rgb = mix(lifted, vec3(0.46, 0.37, 0.31), smoothstep(0.55, 0.92, wear) * 0.16);
}`
        );
    };
    brickMat.customProgramCacheKey = () => (prevKey ? prevKey() : 'brick') + '+t5plaza';
  }
  const stoneBandMat = getGroundMaterial(ctx, 'sandstone', { extraClone: true, polygonOffset: true, polygonOffsetFactor: -2.6, polygonOffsetUnits: -4.0 });
  const curbMat = getGroundMaterial(ctx, 'concrete');
  const dirtMat = getGroundMaterial(ctx, 'dirt', { extraClone: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  const turfMat = getGroundMaterial(ctx, 'turf_field', { extraClone: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1.5 });
  const railMat = getGroundMaterial(ctx, 'metal_dark');

  // Textured rubber-crumb athletic running track with painted white lane lines & realistic weathering!
  const trackMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.86,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -1.2,
    polygonOffsetUnits: -2,
  });
  trackMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTrkWorld;\nvarying vec2 vTrkUv;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvTrkWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvTrkUv = uv;');
    const tHead = `#include <common>
varying vec3 vTrkWorld;
varying vec2 vTrkUv;
float tHash(vec2 p){ p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
float tNoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(tHash(i), tHash(i + vec2(1.0, 0.0)), f.x),
             mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', tHead)
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
{
  vec2 wp = vTrkWorld.xz;
  float crumb = tNoise(wp * 14.0) * 0.55 + tNoise(wp * 34.0) * 0.45;
  float trkPatch = tNoise(wp * 0.14) * 0.65 + tNoise(wp * 0.55) * 0.35;
  // Granular terracotta-rust EPDM running track surface with worn chalky foot lanes
  vec3 baseTrk = vec3(0.46, 0.17, 0.11) * (0.82 + trkPatch * 0.30 + (crumb - 0.5) * 0.22);
  // Crisp concentric painted white 1.22 m running-track lane lines following oval radial distance
  float lanePos = fract(vTrkUv.y / 1.22);
  float laneLine = 1.0 - smoothstep(0.018, 0.052, min(lanePos, 1.0 - lanePos));
  float innerBorder = 1.0 - smoothstep(0.03, 0.11, vTrkUv.y);
  // Subtle rubber scuffing in middle of each lane
  float scuff = smoothstep(0.22, 0.50, lanePos) * (1.0 - smoothstep(0.50, 0.78, lanePos)) * (0.4 + 0.6 * trkPatch);
  baseTrk = mix(baseTrk, baseTrk * 0.86, scuff * 0.28);
  diffuseColor.rgb = mix(baseTrk, vec3(0.84, 0.83, 0.79), max(laneLine * 0.78, innerBorder * 0.85));
}`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
{
  float gr = tNoise(vTrkWorld.xz * 12.0);
  roughnessFactor = clamp(0.82 + (gr - 0.5) * 0.18, 0.65, 0.96);
}`
      );
  };
  trackMat.customProgramCacheKey = () => 'real-ground-track-epdm';
  // Weathered painted road markings (slightly off-white / muted road yellow, matte asphalt paint)
  const whitePaintMat = new THREE.MeshStandardMaterial({
    color: 0xdcd9cf,
    roughness: 0.84,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -3.2,
    polygonOffsetUnits: -5,
  });
  const yellowPaintMat = new THREE.MeshStandardMaterial({
    color: 0xd4a438,
    roughness: 0.84,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -3.2,
    polygonOffsetUnits: -5,
  });

  addMesh(bAsphalt, asphaltMat, 'real-roads-asphalt', false, false);
  addMesh(bSidewalk, sidewalkMat, 'real-sidewalks', false, false);
  addMesh(bBrick, brickMat, 'real-brick-plazas', false, false);
  addMesh(bStoneBand, stoneBandMat, 'real-plaza-stone-bands', false, false);
  addMesh(bCurb, curbMat, 'real-curbs', quality !== 'low', true);
  addMesh(bDirtPath, dirtMat, 'real-dirt-tracks', false, false);
  addMesh(bRail, railMat, 'real-rail', false, false);
  addMesh(bTurf, turfMat, 'real-turf-pitches', false, false);
  addMesh(bTrack, trackMat, 'real-running-track', false, false);
  addMesh(bWhitePaint, whitePaintMat, 'real-road-markings-white', false, false);
  addMesh(bYellowPaint, yellowPaintMat, 'real-road-markings-yellow', false, false);

  ctx.scene.add(group);
  createTreeWells(ctx, group.children.filter((m) => ['real-roads-asphalt', 'real-sidewalks', 'real-brick-plazas', 'real-plaza-stone-bands', 'real-road-markings-white'].includes(m.name)));
  return { group, crosswalks: crosswalksPlaced.length };
}
