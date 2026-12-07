// Footpath graph, obstacle/water safety helpers, deterministic route library,
// and campus zone geometry (The Quad, Manzanita Lake, Tour Loop, Jogger Loop).
import { NPC_SEED, mulberry32, pointInRing } from './rng.js';

const WALK_KINDS = new Set(['footway', 'path', 'pedestrian', 'steps', 'cycleway', 'service']);
const CORE_BOUNDS = { minX: -480, maxX: 500, minZ: -760, maxZ: 860 };

/**
 * Fast exact water tester built from world.areas (Z-bucketed for large polygons like the
 * 10k-vertex Truckee River relation r5882288), matching ctx.waterAt(x, z) identically
 * while running ~200x faster during graph construction and per-frame NPC avoidance.
 */
function buildFastRingTester(ring) {
  let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
  for (const [x, z] of ring) {
    if (x < minx) minx = x; if (x > maxx) maxx = x;
    if (z < minz) minz = z; if (z > maxz) maxz = z;
  }
  if (ring.length <= 64) {
    return {
      bb: [minx, minz, maxx, maxz],
      test(x, z) {
        if (x < minx || x > maxx || z < minz || z > maxz) return false;
        return pointInRing(ring, x, z);
      },
    };
  }
  // Z-bucketed exact ray-cast for huge polygons
  const BUCKET = 24;
  const bMin = Math.floor(minz / BUCKET);
  const bMax = Math.floor(maxz / BUCKET);
  const nB = bMax - bMin + 1;
  const buckets = new Array(nB);
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1];
    const xj = ring[j][0], zj = ring[j][1];
    if (zi === zj) continue;
    const zLo = Math.min(zi, zj), zHi = Math.max(zi, zj);
    const k0 = Math.max(0, Math.floor(zLo / BUCKET) - bMin);
    const k1 = Math.min(nB - 1, Math.floor(zHi / BUCKET) - bMin);
    for (let k = k0; k <= k1; k++) {
      let arr = buckets[k];
      if (!arr) { arr = []; buckets[k] = arr; }
      arr.push(xi, zi, xj, zj);
    }
  }
  return {
    bb: [minx, minz, maxx, maxz],
    test(x, z) {
      if (x < minx || x > maxx || z < minz || z > maxz) return false;
      const k = Math.floor(z / BUCKET) - bMin;
      if (k < 0 || k >= nB) return false;
      const arr = buckets[k];
      if (!arr) return false;
      let inside = false;
      for (let i = 0; i < arr.length; i += 4) {
        const xi = arr[i], zi = arr[i + 1], xj = arr[i + 2], zj = arr[i + 3];
        if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) {
          inside = !inside;
        }
      }
      return inside;
    },
  };
}

export function makeWaterTester(ctx) {
  const areas = ctx?.world?.areas;
  if (!Array.isArray(areas) || !areas.length) {
    return typeof ctx?.waterAt === 'function' ? (x, z) => ctx.waterAt(x, z) : () => false;
  }
  const waters = areas
    .filter((a) => a.kind === 'water' && a.ring?.length >= 3)
    .map((a) => ({
      outer: buildFastRingTester(a.ring),
      holes: (a.holes || []).filter((h) => h.length >= 3).map((h) => buildFastRingTester(h)),
    }));
  return (x, z) => {
    for (let i = 0; i < waters.length; i++) {
      const w = waters[i];
      if (!w.outer.test(x, z)) continue;
      let inHole = false;
      for (let h = 0; h < w.holes.length; h++) {
        if (w.holes[h].test(x, z)) { inHole = true; break; }
      }
      if (!inHole) return true;
    }
    return false;
  };
}

/** Ground or walkable deck/stair top elevation at (x, z). */
export function walkableY(ctx, x, z) {
  const g = typeof ctx?.heightAt === 'function' ? ctx.heightAt(x, z) : 0;
  const top = ctx?.collision?.topUnder ? ctx.collision.topUnder(x, z, g + 1.5) : -Infinity;
  return Number.isFinite(top) && top > g ? top : g;
}

/** True if (x, z) is inside a solid building/obstacle or (unless allowWater) water. */
export function isBlocked(ctx, waterAt, x, z, allowWater = false) {
  if (!allowWater && waterAt(x, z)) return true;
  if (!ctx?.collision?.solidAt) return false;
  const wy = walkableY(ctx, x, z);
  if (ctx.collision.solidAt(x, wy + 0.95, z)) return true;
  if (ctx.collision.solidAt(x, wy + 1.55, z)) return true;
  return false;
}

/** Find nearest non-blocked walkable point around (x, z), searching outward in rings. */
export function findSafePoint(ctx, waterAt, x, z, maxR = 14, allowWater = false) {
  if (!isBlocked(ctx, waterAt, x, z, allowWater)) return [x, z];
  for (let r = 1.2; r <= maxR; r += 1.4) {
    const steps = Math.max(8, Math.round((Math.PI * 2 * r) / 1.8));
    for (let k = 0; k < steps; k++) {
      const a = (k / steps) * Math.PI * 2;
      const px = x + Math.cos(a) * r;
      const pz = z + Math.sin(a) * r;
      if (!isBlocked(ctx, waterAt, px, pz, allowWater)) return [px, pz];
    }
  }
  return [x, z];
}

function segmentClear(ctx, waterAt, ax, az, bx, bz) {
  const len = Math.hypot(bx - ax, bz - az);
  const samples = Math.max(2, Math.min(8, Math.ceil(len / 4)));
  for (let i = 1; i < samples; i++) {
    const t = i / samples;
    const x = ax + (bx - ax) * t;
    const z = az + (bz - az) * t;
    if (isBlocked(ctx, waterAt, x, z, false)) return false;
  }
  return true;
}

/** Extract ordered polyline + cumulative distances for fast O(log N) distance sampling. */
export function makePolyline(pts, closed = false) {
  const clean = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (!clean.length || Math.hypot(p[0] - clean[clean.length - 1][0], p[1] - clean[clean.length - 1][1]) > 0.25) {
      clean.push([p[0], p[1]]);
    }
  }
  if (closed && clean.length >= 2) {
    const first = clean[0], last = clean[clean.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) > 0.25) {
      clean.push([first[0], first[1]]);
    }
  }
  const cum = new Float32Array(clean.length);
  let total = 0;
  for (let i = 1; i < clean.length; i++) {
    total += Math.hypot(clean[i][0] - clean[i - 1][0], clean[i][1] - clean[i - 1][1]);
    cum[i] = total;
  }
  return { pts: clean, cum, length: total, closed };
}

/** Sample (x, z, dx, dz) along a polyline at distance d (0..length). Writes into `out`. */
export function samplePolyline(poly, d, out) {
  const { pts, cum, length } = poly;
  if (pts.length < 2 || length <= 1e-4) {
    out.x = pts[0]?.[0] || 0;
    out.z = pts[0]?.[1] || 0;
    out.dx = 0;
    out.dz = -1;
    return out;
  }
  const dist = d <= 0 ? 0 : d >= length ? length : d;
  // Binary search segment
  let lo = 0, hi = pts.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= dist) lo = mid;
    else hi = mid - 1;
  }
  const segLen = Math.max(1e-5, cum[lo + 1] - cum[lo]);
  const t = (dist - cum[lo]) / segLen;
  const ax = pts[lo][0], az = pts[lo][1];
  const bx = pts[lo + 1][0], bz = pts[lo + 1][1];
  out.x = ax + (bx - ax) * t;
  out.z = az + (bz - az) * t;
  out.dx = (bx - ax) / segLen;
  out.dz = (bz - az) / segLen;
  return out;
}

/** Compute oriented frame of The Quad lawn (w354410223) aligned with its NNW-SSE axis. */
export function analyzeQuad(world) {
  const area = (world?.areas || []).find((a) => a.id === 'w354410223')
    || (world?.areas || []).find((a) => a.kind === 'lawn' && a.name && a.name.toLowerCase() === 'the quad');
  const ring = area?.ring?.length >= 4 ? area.ring : [
    [104.8, 440.07],
    [134.56, 582.8],
    [174.95, 574.45],
    [145.2, 431.72],
  ];
  let cx = 0, cz = 0;
  for (const [x, z] of ring) { cx += x; cz += z; }
  cx /= ring.length; cz /= ring.length;
  // Forward axis (+zLocal) = SSE toward Morrill Hall (matches src/landmarks/the-quad.js)
  const fl = Math.hypot(0.21, 0.98);
  const fx = 0.21 / fl, fz = 0.98 / fl;
  const rx = fz, rz = -fx; // +xLocal = ENE
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const [x, z] of ring) {
    const u = (x - cx) * rx + (z - cz) * rz;
    const v = (x - cx) * fx + (z - cz) * fz;
    if (u < minU) minU = u; if (u > maxU) maxU = u;
    if (v < minV) minV = v; if (v > maxV) maxV = v;
  }
  return {
    ring,
    cx, cz, fx, fz, rx, rz,
    hw: (maxU - minU) * 0.5,
    hd: (maxV - minV) * 0.5,
    toWorld(u, v) { return [cx + u * rx + v * fx, cz + u * rz + v * fz]; },
  };
}

/** Compute Manzanita Lake (r3750573) geometry, water surface elevation, and fountain keep-outs. */
export function analyzeLake(ctx) {
  const areas = ctx?.world?.areas || [];
  const area = areas.find((a) => a.id === 'r3750573')
    || areas.find((a) => a.kind === 'water' && a.name && a.name.toLowerCase().includes('manzanita'));
  if (!area || !area.ring || area.ring.length < 3) return null;

  const ring = area.ring;
  const holes = (area.holes || []).filter((h) => h.length >= 3);
  let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
  let cx = 0, cz = 0;
  for (const [x, z] of ring) {
    if (x < minx) minx = x; if (x > maxx) maxx = x;
    if (z < minz) minz = z; if (z > maxz) maxz = z;
    cx += x; cz += z;
  }
  cx /= ring.length; cz /= ring.length;

  let waterY = area._level;
  if (!Number.isFinite(waterY)) {
    const hs = [];
    const step = Math.max(2, Math.min(maxx - minx, maxz - minz) / 12);
    for (let x = minx; x <= maxx; x += step) {
      for (let z = minz; z <= maxz; z += step) {
        if (pointInRing(ring, x, z)) hs.push(ctx.heightAt(x, z));
      }
    }
    if (!hs.length) for (const [x, z] of ring) hs.push(ctx.heightAt(x, z));
    hs.sort((a, b) => a - b);
    waterY = hs[Math.floor(hs.length * 0.3)] + 0.15;
  }

  // Approximate fountain centers from manzanita-lake.js to keep ducks clear of spray jets
  const hd = (maxz - minz) * 0.5;
  const fountains = [
    [cx + 4, cz + hd * 0.34],
    [cx - 3, cz - hd * 0.12],
  ];

  // Distance to shoreline ring & island hole edges
  function minDistToEdges(pts, x, z) {
    let best = Infinity;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const ax = pts[j][0], az = pts[j][1];
      const ex = pts[i][0] - ax, ez = pts[i][1] - az;
      const l2 = ex * ex + ez * ez || 1;
      let t = ((x - ax) * ex + (z - az) * ez) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(x - (ax + ex * t), z - (az + ez * t));
      if (d < best) best = d;
    }
    return best;
  }

  function isOpenWater(x, z, margin = 2.6) {
    if (x < minx || x > maxx || z < minz || z > maxz) return false;
    if (!pointInRing(ring, x, z)) return false;
    for (const h of holes) {
      if (pointInRing(h, x, z)) return false;
      if (minDistToEdges(h, x, z) < margin) return false;
    }
    if (minDistToEdges(ring, x, z) < margin) return false;
    for (const [fx, fz] of fountains) {
      if (Math.hypot(x - fx, z - fz) < 5.5) return false;
    }
    return true;
  }

  return { area, ring, holes, minx, maxx, minz, maxz, cx, cz, waterY, isOpenWater, minDistToEdges };
}

/**
 * Build the campus pedestrian & bike/scooter footpath graph from world.roads
 * plus Quad perimeter walkways, snapped & bridged into a connected network.
 */
export function buildCampusGraph(ctx, waterAt) {
  const world = ctx.world;
  const quad = analyzeQuad(world);
  const lake = analyzeLake(ctx);

  const SNAP = 2.4;
  const cellMap = new Map();
  const nodes = [];
  const cellKey = (ix, iz) => ix * 100003 + iz;

  function getOrAddNode(x, z) {
    const ix = Math.floor(x / SNAP);
    const iz = Math.floor(z / SNAP);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = cellMap.get(cellKey(ix + dx, iz + dz));
        if (!list) continue;
        for (const id of list) {
          const n = nodes[id];
          if (Math.hypot(n.x - x, n.z - z) <= SNAP) return id;
        }
      }
    }
    const id = nodes.length;
    nodes.push({ id, x, z, adj: [] });
    const k = cellKey(ix, iz);
    let list = cellMap.get(k);
    if (!list) { list = []; cellMap.set(k, list); }
    list.push(id);
    return id;
  }

  function addEdge(a, b, kind, width, bikeSafe) {
    if (a === b) return;
    const na = nodes[a], nb = nodes[b];
    const len = Math.hypot(nb.x - na.x, nb.z - na.z);
    if (len < 0.25 || len > 180) return;
    if (na.adj.some((e) => e.to === b)) return;
    if (!segmentClear(ctx, waterAt, na.x, na.z, nb.x, nb.z)) return;
    const isService = kind === 'service';
    na.adj.push({ to: b, len, kind, w: width, bikeSafe, isService });
    nb.adj.push({ to: a, len, kind, w: width, bikeSafe, isService });
  }

  // 1. Add real OSM footpath/cycleway/pedestrian/steps/service roads inside campus bounds
  const roads = (world?.roads || []).filter((r) => {
    if (!WALK_KINDS.has(r.kind) || r.tunnel || !r.pts || r.pts.length < 2) return false;
    return r.pts.some(([x, z]) =>
      x >= CORE_BOUNDS.minX && x <= CORE_BOUNDS.maxX && z >= CORE_BOUNDS.minZ && z <= CORE_BOUNDS.maxZ
    );
  });

  for (const r of roads) {
    const bikeSafe = r.kind !== 'steps';
    const width = Number.isFinite(r.w) ? r.w : 2.5;
    // Subdivide long segments slightly so T-junctions & curving slopes drape well
    let prev = null;
    for (let i = 0; i < r.pts.length; i++) {
      const [px, pz] = r.pts[i];
      if (px < CORE_BOUNDS.minX - 60 || px > CORE_BOUNDS.maxX + 60 || pz < CORE_BOUNDS.minZ - 60 || pz > CORE_BOUNDS.maxZ + 60) {
        prev = null;
        continue;
      }
      if (isBlocked(ctx, waterAt, px, pz, false)) {
        prev = null;
        continue;
      }
      const cur = getOrAddNode(px, pz);
      if (prev != null && prev !== cur) {
        addEdge(prev, cur, r.kind, width, bikeSafe);
      }
      prev = cur;
    }
  }

  // 2. Inject The Quad's Jeffersonian perimeter walkways (matching src/landmarks/the-quad.js)
  const walkX = Math.max(12, quad.hw - 1.4);
  const quadLoops = [
    // West walkway (north -> south)
    Array.from({ length: 10 }, (_, k) => quad.toWorld(-walkX, -quad.hd + 2.2 + ((quad.hd * 2 - 4.4) * k) / 9)),
    // East walkway (north -> south)
    Array.from({ length: 10 }, (_, k) => quad.toWorld(walkX, -quad.hd + 2.2 + ((quad.hd * 2 - 4.4) * k) / 9)),
    // North cross-walk (west -> east)
    Array.from({ length: 5 }, (_, k) => quad.toWorld(-walkX + (walkX * 2 * k) / 4, -quad.hd + 2.2)),
    // South cross-walk (west -> east)
    Array.from({ length: 5 }, (_, k) => quad.toWorld(-walkX + (walkX * 2 * k) / 4, quad.hd - 2.2)),
  ];
  for (const pts of quadLoops) {
    let prev = null;
    for (const [x, z] of pts) {
      if (isBlocked(ctx, waterAt, x, z, false)) { prev = null; continue; }
      const cur = getOrAddNode(x, z);
      if (prev != null && prev !== cur) addEdge(prev, cur, 'pedestrian', 3.2, true);
      prev = cur;
    }
  }

  // 3. Bridge small sidewalk/crosswalk gaps (<= 5.4 m) where path endpoints nearly touch
  const BCELL = 6;
  const bmap = new Map();
  for (let i = 0; i < nodes.length; i++) {
    const k = cellKey(Math.floor(nodes[i].x / BCELL), Math.floor(nodes[i].z / BCELL));
    let arr = bmap.get(k);
    if (!arr) { arr = []; bmap.set(k, arr); }
    arr.push(i);
  }
  for (let i = 0; i < nodes.length; i++) {
    const ni = nodes[i];
    const ix = Math.floor(ni.x / BCELL);
    const iz = Math.floor(ni.z / BCELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = bmap.get(cellKey(ix + dx, iz + dz));
        if (!list) continue;
        for (const j of list) {
          if (j <= i) continue;
          const d = Math.hypot(ni.x - nodes[j].x, ni.z - nodes[j].z);
          if (d <= 5.4 && !ni.adj.some((e) => e.to === j)) {
            addEdge(i, j, 'footway', 2.5, true);
          }
        }
      }
    }
  }

  // 4. Identify connected components so A* only routes between mutually reachable nodes
  const comp = new Int32Array(nodes.length).fill(-1);
  const compSizes = [];
  for (let i = 0; i < nodes.length; i++) {
    if (comp[i] !== -1 || nodes[i].adj.length === 0) continue;
    const cid = compSizes.length;
    const q = [i];
    comp[i] = cid;
    let head = 0;
    while (head < q.length) {
      const u = q[head++];
      for (const e of nodes[u].adj) {
        if (comp[e.to] === -1) { comp[e.to] = cid; q.push(e.to); }
      }
    }
    compSizes.push({ cid, size: q.length });
  }
  compSizes.sort((a, b) => b.size - a.size);
  const mainComp = compSizes.length ? compSizes[0].cid : -1;

  // Also compute bike-safe connected component (no steps)
  const bikeComp = new Int32Array(nodes.length).fill(-1);
  const bikeSizes = [];
  for (let i = 0; i < nodes.length; i++) {
    if (bikeComp[i] !== -1) continue;
    if (!nodes[i].adj.some((e) => e.bikeSafe)) continue;
    const cid = bikeSizes.length;
    const q = [i];
    bikeComp[i] = cid;
    let head = 0;
    while (head < q.length) {
      const u = q[head++];
      for (const e of nodes[u].adj) {
        if (e.bikeSafe && bikeComp[e.to] === -1) { bikeComp[e.to] = cid; q.push(e.to); }
      }
    }
    bikeSizes.push({ cid, size: q.length });
  }
  bikeSizes.sort((a, b) => b.size - a.size);
  const mainBikeComp = bikeSizes.length ? bikeSizes[0].cid : -1;

  function nearestNode(x, z, bikeOnly = false, maxDist = 120) {
    const wantComp = bikeOnly ? mainBikeComp : mainComp;
    const compArr = bikeOnly ? bikeComp : comp;
    let best = -1, bestD = maxDist;
    for (let i = 0; i < nodes.length; i++) {
      if (compArr[i] !== wantComp) continue;
      const d = Math.hypot(nodes[i].x - x, nodes[i].z - z);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  // Binary min-heap A* route finder
  const gScore = new Float32Array(nodes.length);
  const cameFrom = new Int32Array(nodes.length);
  const visitedStamp = new Int32Array(nodes.length);
  let curStamp = 0;

  function findPathNodes(startId, goalId, bikeOnly = false, maxPops = 1800) {
    if (startId < 0 || goalId < 0 || startId === goalId) return null;
    const compArr = bikeOnly ? bikeComp : comp;
    if (compArr[startId] !== compArr[goalId]) return null;
    curStamp++;
    const stamp = curStamp;
    const gx = nodes[goalId].x, gz = nodes[goalId].z;

    // Tiny inline binary heap [f, nodeId]
    const heapF = [];
    const heapN = [];
    const push = (f, n) => {
      let i = heapN.length;
      heapF.push(f); heapN.push(n);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapF[p] <= heapF[i]) break;
        const tf = heapF[p]; heapF[p] = heapF[i]; heapF[i] = tf;
        const tn = heapN[p]; heapN[p] = heapN[i]; heapN[i] = tn;
        i = p;
      }
    };
    const pop = () => {
      const top = heapN[0];
      const lf = heapF.pop(), ln = heapN.pop();
      if (heapN.length > 0) {
        heapF[0] = lf; heapN[0] = ln;
        let i = 0, n = heapN.length;
        for (;;) {
          let s = i, l = i * 2 + 1, r = l + 1;
          if (l < n && heapF[l] < heapF[s]) s = l;
          if (r < n && heapF[r] < heapF[s]) s = r;
          if (s === i) break;
          const tf = heapF[i]; heapF[i] = heapF[s]; heapF[s] = tf;
          const tn = heapN[i]; heapN[i] = heapN[s]; heapN[s] = tn;
          i = s;
        }
      }
      return top;
    };

    visitedStamp[startId] = stamp;
    gScore[startId] = 0;
    cameFrom[startId] = -1;
    push(Math.hypot(nodes[startId].x - gx, nodes[startId].z - gz), startId);

    let pops = 0;
    while (heapN.length > 0 && pops++ < maxPops) {
      const u = pop();
      if (u === goalId) {
        const path = [];
        let cur = u;
        while (cur !== -1) { path.push(cur); cur = cameFrom[cur]; }
        path.reverse();
        return path;
      }
      const gu = gScore[u];
      const adj = nodes[u].adj;
      for (let i = 0; i < adj.length; i++) {
        const e = adj[i];
        if (bikeOnly && !e.bikeSafe) continue;
        // Prefer pedestrian paths slightly over service roads for walkers
        const weight = (!bikeOnly && e.isService) ? e.len * 1.25 : e.len;
        const ng = gu + weight;
        if (visitedStamp[e.to] !== stamp || ng < gScore[e.to]) {
          visitedStamp[e.to] = stamp;
          gScore[e.to] = ng;
          cameFrom[e.to] = u;
          const h = Math.hypot(nodes[e.to].x - gx, nodes[e.to].z - gz);
          push(ng + h, e.to);
        }
      }
    }
    return null;
  }

  // 5. Collect building/landmark hub anchor nodes
  const coreTargets = [
    [152, 577],   // Morrill Hall / South Quad
    [124, 434],   // Mackay Mines / John Mackay Statue
    [140, 507],   // Center Quad
    [118, 520],   // West Quad walkway
    [162, 510],   // East Quad walkway
    [45, 580],    // Manzanita Lake East Shore
    [-35, 610],   // Manzanita Lake West Shore
    [52, 355],    // Pennington SAC East Plaza
    [10, -40],    // Knowledge Center Plaza
    [2, -130],    // Joe Crowley Student Union Plaza
    [-88, -90],   // Wiegand Fitness Center Plaza
    [-140, -200], // Lawlor Events Center
    [-289, -304], // Fleischmann Planetarium
    [-150, -350], // Mackay Stadium South-West gate
    [210, 540],   // Mackay Science / East Quad
    [210, 410],   // Engineering / Palmer area
    [310, 420],   // Pennington Engineering
    [240, 200],   // Mid-campus academic halls
    [90, 235],    // Hilliard Fall Foliage Quad
    [130, 120],   // Central campus promenade
    [40, 150],    // Ansari / Schulich area
    [-60, 170],   // West campus residence halls
    [-90, 380],   // Manzanita / Juniper / Lincoln Hall
    [15, 660],    // Manzanita Bowl South
    [230, 610],   // Sarah Fleischmann / South campus
  ];

  // Also add campus building centroids from world.buildings
  const campusBlds = (world?.buildings || []).filter((b) => b.campus && b.name && b.fp?.length >= 3);
  const walkAnchors = [];
  const bikeAnchors = [];
  const seenWalk = new Set();
  const seenBike = new Set();

  const registerAnchor = (x, z, weight = 1) => {
    const wn = nearestNode(x, z, false, 80);
    if (wn >= 0 && !seenWalk.has(wn)) {
      seenWalk.add(wn);
      walkAnchors.push({ node: wn, weight, x: nodes[wn].x, z: nodes[wn].z });
    }
    const bn = nearestNode(x, z, true, 80);
    if (bn >= 0 && !seenBike.has(bn)) {
      seenBike.add(bn);
      bikeAnchors.push({ node: bn, weight, x: nodes[bn].x, z: nodes[bn].z });
    }
  };

  for (const [x, z] of coreTargets) registerAnchor(x, z, 3);
  for (const b of campusBlds) {
    let bx = 0, bz = 0;
    for (const [x, z] of b.fp) { bx += x; bz += z; }
    bx /= b.fp.length; bz /= b.fp.length;
    if (bx > CORE_BOUNDS.minX && bx < CORE_BOUNDS.maxX && bz > CORE_BOUNDS.minZ && bz < CORE_BOUNDS.maxZ) {
      // Higher weight near historic core (Quad, Lake, PSAC, KC, JCSU)
      const nearCore = Math.hypot(bx - 90, bz - 300) < 380;
      registerAnchor(bx, bz, nearCore ? 2 : 1);
    }
  }

  // 6. Pre-build deterministic route libraries (O(1) lookup at runtime!)
  const rng = mulberry32(NPC_SEED ^ 0x51a7c3);
  const pickWeighted = (list) => {
    let total = 0;
    for (const item of list) total += item.weight;
    let r = rng() * total;
    for (const item of list) {
      r -= item.weight;
      if (r <= 0) return item;
    }
    return list[list.length - 1];
  };

  function buildRouteLibrary(anchors, count, bikeOnly, minLen, maxLen) {
    const routes = [];
    if (anchors.length < 2) return routes;
    let tries = 0;
    while (routes.length < count && tries < count * 8) {
      tries++;
      const a = pickWeighted(anchors);
      const b = pickWeighted(anchors);
      if (a.node === b.node) continue;
      const straight = Math.hypot(a.x - b.x, a.z - b.z);
      if (straight < minLen * 0.55 || straight > maxLen * 0.95) continue;
      const nodeIds = findPathNodes(a.node, b.node, bikeOnly);
      if (!nodeIds || nodeIds.length < 3) continue;
      const pts = nodeIds.map((id) => [nodes[id].x, nodes[id].z]);
      const poly = makePolyline(pts, false);
      if (poly.length < minLen || poly.length > maxLen) continue;
      routes.push(poly);
    }
    return routes;
  }

  const walkRoutes = buildRouteLibrary(walkAnchors, 180, false, 65, 620);
  const bikeRoutes = buildRouteLibrary(bikeAnchors, 64, true, 120, 820);

  // 7. Build fixed scenic Tour Group Loop around Morrill Hall, The Quad, Mackay Mines, and Manzanita Lake Overlook
  function routeLoopFromWaypoints(waypoints, bikeOnly = false) {
    const allPts = [];
    for (let i = 0; i < waypoints.length; i++) {
      const a = waypoints[i];
      const b = waypoints[(i + 1) % waypoints.length];
      const na = nearestNode(a[0], a[1], bikeOnly, 60);
      const nb = nearestNode(b[0], b[1], bikeOnly, 60);
      let seg = null;
      if (na >= 0 && nb >= 0 && na !== nb) {
        const ids = findPathNodes(na, nb, bikeOnly);
        if (ids && ids.length >= 2) seg = ids.map((id) => [nodes[id].x, nodes[id].z]);
      }
      if (!seg) {
        seg = [findSafePoint(ctx, waterAt, a[0], a[1], 10), findSafePoint(ctx, waterAt, b[0], b[1], 10)];
      }
      for (const p of seg) allPts.push(p);
    }
    return makePolyline(allPts, true);
  }

  // Tour loop: Quad South (Morrill Hall) -> Quad West Walk -> Mackay Mines / Statue -> Quad East Walk -> Morrill Hall -> Lake Overlook -> West Quad
  const tourWaypoints = [
    quad.toWorld(-walkX, quad.hd - 2.2),      // SW Quad corner near Morrill Hall
    quad.toWorld(-walkX, 0),                  // Mid-West Quad elm walk
    quad.toWorld(-walkX, -quad.hd + 2.2),     // NW Quad corner near Mackay Mines
    quad.toWorld(0, -quad.hd + 2.2),          // John Mackay statue north cross-walk
    quad.toWorld(walkX, -quad.hd + 2.2),      // NE Quad corner
    quad.toWorld(walkX, 0),                   // Mid-East Quad elm walk
    quad.toWorld(walkX, quad.hd - 2.2),       // SE Quad corner by Morrill Hall
    quad.toWorld(0, quad.hd - 2.2),           // South Quad cross-walk facing Morrill Hall
  ];
  const tourLoop = routeLoopFromWaypoints(tourWaypoints, false);

  // Jogger loop: Manzanita Lake -> Quad West -> PSAC -> Central Campus -> Hilliard Quad -> Quad East -> Morrill -> Manzanita Lake
  const joggerWaypoints = [
    [48, 575],                                // Manzanita Lake East path
    [100, 520],                               // West of Quad
    quad.toWorld(-walkX, -quad.hd + 2.2),     // NW Quad
    [52, 355],                                // Pennington SAC East
    [85, 240],                                // Hilliard Fall Foliage Quad
    [145, 290],                               // Central academic path
    quad.toWorld(walkX, -quad.hd + 2.2),      // NE Quad
    quad.toWorld(walkX, quad.hd - 2.2),       // SE Quad
    [95, 625],                                // South path toward Manzanita Bowl
    [58, 648],                                // Manzanita Bowl / Lake SE
  ];
  const joggerLoop = routeLoopFromWaypoints(joggerWaypoints, false);

  // 8. Sample Quad lawn sitter clusters and squirrel waypoints strictly inside w354410223
  const sitterSpots = [];
  const sRng = mulberry32(NPC_SEED ^ 0x9931ab);
  const innerW = Math.max(8, quad.hw - 6.5);
  const innerD = Math.max(20, quad.hd - 9.0);
  // Build natural small hangout clusters (pairs, trios, solo readers)
  const clusterCount = 12;
  for (let c = 0; c < clusterCount; c++) {
    const u0 = (sRng() * 2 - 1) * (innerW - 2.2);
    const v0 = (sRng() * 2 - 1) * (innerD - 3.0);
    const [cx, cz] = quad.toWorld(u0, v0);
    if (!pointInRing(quad.ring, cx, cz) || isBlocked(ctx, waterAt, cx, cz, false)) continue;
    const size = c < 4 ? 3 : c < 9 ? 2 : 1;
    const baseAngle = sRng() * Math.PI * 2;
    for (let m = 0; m < size; m++) {
      const a = baseAngle + (m / size) * Math.PI * 2 + (sRng() - 0.5) * 0.4;
      const dist = size === 1 ? 0 : 0.95 + sRng() * 0.45;
      const sx = cx + Math.cos(a) * dist;
      const sz = cz + Math.sin(a) * dist;
      if (!pointInRing(quad.ring, sx, sz) || isBlocked(ctx, waterAt, sx, sz, false)) continue;
      // Avoid overlapping any already-placed sitter
      if (sitterSpots.some((p) => Math.hypot(p.x - sx, p.z - sz) < 1.15)) continue;
      // Face toward cluster center (or sunny south-west if solo)
      const heading = size === 1
        ? (-Math.PI * 0.5 + (sRng() - 0.5) * 1.4)
        : Math.atan2(-(cz - sz), cx - sx);
      sitterSpots.push({ x: sx, z: sz, heading, phase: sRng() * Math.PI * 2 });
    }
  }

  // Squirrel waypoints on the Quad lawn & shaded elm borders
  const squirrelLoops = [];
  const qRng = mulberry32(NPC_SEED ^ 0x44f12b);
  for (let i = 0; i < 16; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const baseU = side * (innerW * (0.45 + qRng() * 0.65));
    const baseV = (qRng() * 2 - 1) * (innerD * 0.95);
    const pts = [];
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 + qRng() * 0.5;
      const rad = 3.5 + qRng() * 6.5;
      const [wx, wz] = quad.toWorld(
        Math.max(-quad.hw + 3.2, Math.min(quad.hw - 3.2, baseU + Math.cos(a) * rad)),
        Math.max(-quad.hd + 5.0, Math.min(quad.hd - 5.0, baseV + Math.sin(a) * rad))
      );
      if (!isBlocked(ctx, waterAt, wx, wz, false)) pts.push([wx, wz]);
    }
    if (pts.length >= 3) squirrelLoops.push(makePolyline(pts, true));
  }

  // 9. Manzanita Lake swimming duck loops (in open water) + shore duck / Canada goose land loops
  const swimDuckLoops = [];
  const shoreDuckLoops = [];
  const gooseLoops = [];

  if (lake) {
    const lRng = mulberry32(NPC_SEED ^ 0x77b21d);
    // Open-water swimming loops strictly inside Manzanita Lake and clear of island/fountains
    const openCandidates = [];
    for (let x = lake.minx + 4; x <= lake.maxx - 4; x += 4.5) {
      for (let z = lake.minz + 4; z <= lake.maxz - 4; z += 4.5) {
        if (lake.isOpenWater(x, z, 3.0)) openCandidates.push([x, z]);
      }
    }
    for (let i = 0; i < 14 && openCandidates.length > 0; i++) {
      const center = openCandidates[Math.floor(lRng() * openCandidates.length)];
      const pts = [];
      const rx = 4.0 + lRng() * 5.5;
      const rz = 4.0 + lRng() * 6.0;
      const nPts = 8;
      let ok = true;
      for (let k = 0; k < nPts; k++) {
        const a = (k / nPts) * Math.PI * 2;
        const px = center[0] + Math.cos(a) * rx;
        const pz = center[1] + Math.sin(a) * rz;
        if (!lake.isOpenWater(px, pz, 2.2)) { ok = false; break; }
        pts.push([px, pz]);
      }
      if (!ok) {
        // Fallback tight safe loop right around verified open water point
        pts.length = 0;
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2;
          const px = center[0] + Math.cos(a) * 2.2;
          const pz = center[1] + Math.sin(a) * 2.2;
          if (lake.isOpenWater(px, pz, 1.5)) pts.push([px, pz]);
        }
      }
      if (pts.length >= 3) swimDuckLoops.push(makePolyline(pts, true));
    }

    // Shoreline land points strictly OUTSIDE water & obstacles (4..11m outward from lake ring)
    const shoreAnchors = [];
    for (let i = 0; i < lake.ring.length; i++) {
      const a = lake.ring[i];
      const b = lake.ring[(i + 1) % lake.ring.length];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 1.5) continue;
      // Outward normal for ring: test both sides and pick the one NOT in water
      const mx = (a[0] + b[0]) * 0.5, mz = (a[1] + b[1]) * 0.5;
      let nx = -dz / len, nz = dx / len;
      if (waterAt(mx + nx * 3.5, mz + nz * 3.5)) { nx = -nx; nz = -nz; }
      for (const dist of [4.8, 7.5]) {
        const sx = mx + nx * dist;
        const sz = mz + nz * dist;
        if (!isBlocked(ctx, waterAt, sx, sz, false) && !waterAt(sx, sz)) {
          shoreAnchors.push([sx, sz, nx, nz]);
        }
      }
    }

    function buildLandWildlifeLoops(targetCount, maxRad) {
      const loops = [];
      if (!shoreAnchors.length) return loops;
      for (let i = 0; i < targetCount; i++) {
        // Distribute evenly around the full shoreline perimeter so every bank has wildlife
        const baseIdx = Math.floor(((i + 0.35 + lRng() * 0.3) / targetCount) * shoreAnchors.length) % shoreAnchors.length;
        const base = shoreAnchors[baseIdx];
        const pts = [];
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * Math.PI * 2 + lRng() * 0.4;
          const rad = 1.6 + lRng() * maxRad;
          const px = base[0] + Math.cos(a) * rad;
          const pz = base[1] + Math.sin(a) * rad;
          if (!waterAt(px, pz) && !isBlocked(ctx, waterAt, px, pz, false)) {
            if (!pts.length || !waterAt((px + pts[pts.length - 1][0]) * 0.5, (pz + pts[pts.length - 1][1]) * 0.5)) {
              pts.push([px, pz]);
            }
          }
        }
        if (pts.length >= 2) {
          const first = pts[0], last = pts[pts.length - 1];
          if (!waterAt((first[0] + last[0]) * 0.5, (first[1] + last[1]) * 0.5)) {
            loops.push(makePolyline(pts, true));
          } else {
            loops.push(makePolyline(pts, false));
          }
        }
      }
      return loops;
    }

    shoreDuckLoops.push(...buildLandWildlifeLoops(8, 3.2));
    gooseLoops.push(...buildLandWildlifeLoops(14, 5.2));
  }

  return {
    nodes,
    quad,
    lake,
    walkRoutes,
    bikeRoutes,
    tourLoop,
    joggerLoop,
    sitterSpots,
    squirrelLoops,
    swimDuckLoops,
    shoreDuckLoops,
    gooseLoops,
    waterAt,
  };
}
