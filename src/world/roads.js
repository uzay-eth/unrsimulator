import { createTreeWells } from './tree-wells.js';
import { appendCurbAprons } from './curb-aprons.js';
import { roadMask } from './road-mask.js';
import { drapeSurface } from './drape.js';
import { joinedWalks, ribbonNormal } from './walks.js';
import { createBridgeStructures, isDeck } from './bridges.js';
// Roads and paths as terrain-draped ribbons, one merged mesh with vertex colours. Water as flat surfaces.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { patchWorldMaterial } from './shaderpatch.js';

const ORDER = { track: 0, path: 1, footway: 2, steps: 2, cycleway: 2, pedestrian: 3, service: 4, residential: 5, tertiary: 6, secondary: 7, primary: 8, motorway: 9, rail: 10 };

export function createRoads(ctx) {
  createBridgeStructures(ctx);
  createTreeWells(ctx);
  const { world, palette: P, heightAt } = ctx;
  const pos = [], colr = [], idx = [];
  const cAsph = new THREE.Color(P.asphalt), cPath = new THREE.Color(P.path), cTrack = new THREE.Color(P.dirt);
  const cRail = new THREE.Color(P.metal).multiplyScalar(0.6), cLine = new THREE.Color(P.asphaltLine);
  const cCycle = new THREE.Color(P.path).lerp(new THREE.Color(P.track), 0.25);
  const roads = joinedWalks(world.roads).filter((r) => !r.tunnel && !isDeck(r)).sort((a, b) => (ORDER[a.kind] ?? 0) - (ORDER[b.kind] ?? 0));
  const trim = roadMask(roads);
  appendCurbAprons(world, heightAt, trim, pos, idx, 0.084, () => colr.push(cPath.r, cPath.g, cPath.b));
  for (const r of roads) {
    const c = r.kind === 'rail' ? cRail : r.kind === 'track' ? cTrack : r.kind === 'cycleway' ? cCycle :
      ['footway', 'path', 'steps', 'pedestrian'].includes(r.kind) ? cPath : cAsph;
    const lift = 0.06 + 0.012 * (ORDER[r.kind] ?? 0);
    ribbon(r.pts, r.w, c, lift, r.bridge, 0, 0, r);
    if (['primary', 'secondary', 'tertiary'].includes(r.kind) && r.w >= 7) ribbon(r.pts, 0.25, cLine, lift + 0.01, r.bridge, 3, 3);
  }
  function ribbon(pts, w, c, lift, bridge, dash = 0, gap = 0, road = null) {
    // resample every <= 3 m so the ribbon follows the terrain
    const firstVertex = pos.length / 3, firstIndex = idx.length;
    const P2 = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
      const L = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.ceil(L / (dash ? 1 : 3)));
      for (let k = 0; k < n; k++) P2.push([x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n]);
    }
    P2.push(pts[pts.length - 1]);
    if (P2.length < 2) return;
    let yb0 = 0, yb1 = 0;
    if (bridge) { yb0 = heightAt(P2[0][0], P2[0][1]); yb1 = heightAt(P2[P2.length - 1][0], P2[P2.length - 1][1]); }
    let along = 0;
    const hw = w / 2;
    for (let i = 0; i < P2.length; i++) {
      const [x, z] = P2[i];
      const seg = i > 0 ? Math.hypot(x - P2[i - 1][0], z - P2[i - 1][1]) : 0;
      along += seg;
      const on = dash ? ((along - seg / 2) % (dash + gap)) < dash : true; // segment midpoint inside a dash
      const [nx, nz] = ribbonNormal(P2, i);
      const t = i / (P2.length - 1);
      const yl = bridge ? yb0 + (yb1 - yb0) * t : heightAt(x + nx * hw, z + nz * hw);
      const yr = bridge ? yb0 + (yb1 - yb0) * t : heightAt(x - nx * hw, z - nz * hw);
      const yc = bridge ? yl : heightAt(x, z);
      const base = pos.length / 3;
      pos.push(x + nx * hw, Math.max(yl, yc - 0.3) + lift, z + nz * hw, x - nx * hw, Math.max(yr, yc - 0.3) + lift, z - nz * hw);
      colr.push(c.r, c.g, c.b, c.r, c.g, c.b);
      if (i > 0 && on) idx.push(base - 2, base, base - 1, base - 1, base, base + 1);
    }
    if (!bridge) drapeSurface(pos, idx, firstVertex, firstIndex, heightAt, lift, [[colr, 3]]);
    if (road) trim(pos, idx, firstIndex, [[colr, 3]], road);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
  geo.setIndex(idx);
  const nrm = new Float32Array(pos.length);
  for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.computeBoundingSphere();
  const mat = patchWorldMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, side: THREE.DoubleSide }), { lamps: true, key: 'r' }); // lamp pools: see lamps.js
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'roads';
  ctx.scene.add(mesh);
  return mesh;
}

export function createWater(ctx) {
  const { world, palette: P, heightAt } = ctx;
  const geos = [];
  for (const a of world.areas) {
    if (a.kind !== 'water') continue;
    const ring = a.ring;
    let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
    for (const [x, z] of ring) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); minz = Math.min(minz, z); maxz = Math.max(maxz, z); }
    // water level: low percentile of terrain inside the polygon (lidar DEM is flat over water)
    const hs = [];
    const step = Math.max(2, Math.min(maxx - minx, maxz - minz) / 12);
    for (let x = minx; x <= maxx; x += step) for (let z = minz; z <= maxz; z += step) if (inside(ring, x, z)) hs.push(heightAt(x, z));
    if (!hs.length) for (const [x, z] of ring) hs.push(heightAt(x, z));
    hs.sort((p, q) => p - q);
    const level = hs[Math.floor(hs.length * 0.3)] + 0.15;
    const shape = new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x, -z)));
    for (const h of a.holes || []) shape.holes.push(new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, -z))));
    const g = new THREE.ShapeGeometry(shape);
    g.rotateX(-Math.PI / 2);
    g.translate(0, level, 0);
    geos.push(g);
    a._level = level;
  }
  if (!geos.length) return null;
  const merged = mergeGeometries(geos) || mergeSimple(geos);
  const mat = new THREE.MeshStandardMaterial({ color: P.water, roughness: 0.08, metalness: 0.2, transparent: true, opacity: 0.92 });
  const mesh = new THREE.Mesh(merged, mat);
  mesh.receiveShadow = true;
  mesh.name = 'water';
  ctx.scene.add(mesh);
  return mesh;
}

function mergeSimple(geos) {
  const pos = [], idx = [];
  for (const g of geos) {
    const base = pos.length / 3;
    const p = g.attributes.position.array;
    for (let i = 0; i < p.length; i++) pos.push(p[i]);
    const ix = g.index ? g.index.array : [...Array(p.length / 3).keys()];
    for (const i of ix) idx.push(base + i);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setIndex(idx);
  out.computeVertexNormals();
  return out;
}

// docs/fix/C: a ring with many vertices (the river outline has 12,161) gets a one-time index of its edges by 4 m bands
// of z, and a test looks only at the edges of its own band. Only an edge that spans z can flip the answer and every
// such edge is in that band, tested with the same expression, so the answer is the same as the plain loop below.
// World rings are never changed after loading (the index is keyed by the ring array).
const BIG_RING = 256, BAND = 4;
const ringBands = new WeakMap();
function bandsOf(ring) {
  let ix = ringBands.get(ring);
  if (ix) return ix;
  let z0 = Infinity, z1 = -Infinity;
  for (const p of ring) { if (p[1] < z0) z0 = p[1]; if (p[1] > z1) z1 = p[1]; }
  const lists = Array.from({ length: Math.max(1, Math.ceil((z1 - z0) / BAND) + 1) }, () => []);
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i][1], b = ring[j][1];
    const hi = Math.floor((Math.max(a, b) - z0) / BAND);
    for (let k = Math.floor((Math.min(a, b) - z0) / BAND); k <= hi; k++) lists[k].push(i);
  }
  ringBands.set(ring, (ix = { z0, z1, lists, n: ring.length }));
  return ix;
}

export function inside(ring, x, z) {
  if (ring.length >= BIG_RING) {
    const ix = bandsOf(ring);
    if (ix.n === ring.length) {
      if (!(z >= ix.z0 && z <= ix.z1)) return false;
      let c = false;
      for (const i of ix.lists[Math.floor((z - ix.z0) / BAND)]) {
        const j = i === 0 ? ring.length - 1 : i - 1;
        const [xi, zi] = ring[i], [xj, zj] = ring[j];
        if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
      }
      return c;
    }
  }
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}
