// Pure campus footpath graph & A* route planner for the full-map quest and map-pin guide.
// Built directly from world.json (roads + Quad perimeter walks), zero Three.js/DOM, works across the full map bounds
// (including Rancho San Rafael Regional Park and the Trail to the N).
// Under `avoidObstacles: true` / `strictWalkable: true` (VITE_GUIDE=1), every drawn segment stays strictly outside
// building footprints and water polygons (Manzanita Lake, ponds, ditches), allowing only explicit `bridge: true` roads
// over water, and returning `{ mode: 'none', pts: [] }` rather than drawing a straight line through obstacles.

const ROAD_WEIGHT = {
  footway: 1.0,
  path: 1.0,
  pedestrian: 1.0,
  steps: 1.05,
  cycleway: 1.05,
  service: 1.25,
  track: 1.25,
  residential: 1.3,
  tertiary: 1.65,
  secondary: 1.75,
};

const SNAP_M = 3.2;
const BRIDGE_M = 7.0;
const OBS_CELL = 40;
const BAND_H = 40;
const EPS = 1e-9;

function cellKey(ix, iz) { return ix * 100003 + iz; }

function ringBBox(ring) {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const x = ring[i][0], z = ring[i][1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return [minX, minZ, maxX, maxZ];
}

function buildRingIndex(ring) {
  const bb = ringBBox(ring);
  const n = ring.length;
  // Build Z-band edge buckets for large polygons (e.g. Truckee River >10k vertices) so ray-casts & edge checks stay O(1)
  let bands = null;
  if (n > 48) {
    bands = new Map();
    for (let i = 0; i < n; i++) {
      const a = ring[i], b = ring[(i + 1) % n];
      const z0 = Math.min(a[1], b[1]), z1 = Math.max(a[1], b[1]);
      const b0 = Math.floor(z0 / BAND_H), b1 = Math.floor(z1 / BAND_H);
      for (let bi = b0; bi <= b1; bi++) {
        let arr = bands.get(bi);
        if (!arr) { arr = []; bands.set(bi, arr); }
        arr.push(i);
      }
    }
  }
  return { ring, bb, bands };
}

/** Standard half-open ray-casting point-in-ring test (works with raw rings or indexed rings). */
export function pointInRing(x, z, ringOrIdx) {
  const isIdx = !Array.isArray(ringOrIdx);
  const ring = isIdx ? ringOrIdx.ring : ringOrIdx;
  if (!ring || ring.length < 3) return false;
  if (isIdx) {
    const bb = ringOrIdx.bb;
    if (x < bb[0] || x > bb[2] || z < bb[1] || z > bb[3]) return false;
  }
  const n = ring.length;
  let inside = false;
  if (isIdx && ringOrIdx.bands) {
    const idxs = ringOrIdx.bands.get(Math.floor(z / BAND_H));
    if (!idxs) return false;
    for (let k = 0; k < idxs.length; k++) {
      const i = idxs[k];
      const a = ring[i], b = ring[(i + 1) % n];
      const az = a[1], bz = b[1];
      if ((az > z) !== (bz > z)) {
        const ix = a[0] + ((z - az) * (b[0] - a[0])) / (bz - az);
        if (x < ix) inside = !inside;
      }
    }
    return inside;
  }
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i][0], zi = ring[i][1];
    const xj = ring[j][0], zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function pointInPoly(x, z, poly) {
  if (!pointInRing(x, z, poly.outer)) return false;
  for (let i = 0; i < poly.holes.length; i++) {
    if (pointInRing(x, z, poly.holes[i])) return false;
  }
  return true;
}

function cross2(ax, az, bx, bz, cx, cz) {
  return (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
}

/** True iff open segment (a, b) strictly crosses segment (c, d) in its interior. */
function segmentsStrictlyCross(ax, az, bx, bz, cx, cz, dx, dz) {
  if (Math.max(ax, bx) < Math.min(cx, dx) - EPS || Math.min(ax, bx) > Math.max(cx, dx) + EPS) return false;
  if (Math.max(az, bz) < Math.min(cz, dz) - EPS || Math.min(az, bz) > Math.max(cz, dz) + EPS) return false;
  const d1 = cross2(ax, az, bx, bz, cx, cz);
  const d2 = cross2(ax, az, bx, bz, dx, dz);
  const d3 = cross2(cx, cz, dx, dz, ax, az);
  const d4 = cross2(cx, cz, dx, dz, bx, bz);
  return ((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS))
    && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS));
}

function segmentCrossesRing(ax, az, bx, bz, idx) {
  const bb = idx.bb;
  const sMinX = Math.min(ax, bx), sMaxX = Math.max(ax, bx);
  const sMinZ = Math.min(az, bz), sMaxZ = Math.max(az, bz);
  if (sMaxX < bb[0] - EPS || sMinX > bb[2] + EPS || sMaxZ < bb[1] - EPS || sMinZ > bb[3] + EPS) return false;
  const ring = idx.ring;
  const n = ring.length;
  if (idx.bands) {
    const b0 = Math.floor(sMinZ / BAND_H), b1 = Math.floor(sMaxZ / BAND_H);
    for (let bi = b0; bi <= b1; bi++) {
      const idxs = idx.bands.get(bi);
      if (!idxs) continue;
      for (let k = 0; k < idxs.length; k++) {
        const i = idxs[k];
        const p = ring[i], q = ring[(i + 1) % n];
        if (segmentsStrictlyCross(ax, az, bx, bz, p[0], p[1], q[0], q[1])) return true;
      }
    }
    return false;
  }
  for (let i = 0; i < n; i++) {
    const p = ring[i], q = ring[(i + 1) % n];
    if (segmentsStrictlyCross(ax, az, bx, bz, p[0], p[1], q[0], q[1])) return true;
  }
  return false;
}

function segmentHitsPoly(ax, az, bx, bz, poly) {
  const bb = poly.outer.bb;
  const sMinX = Math.min(ax, bx), sMaxX = Math.max(ax, bx);
  const sMinZ = Math.min(az, bz), sMaxZ = Math.max(az, bz);
  if (sMaxX < bb[0] - EPS || sMinX > bb[2] + EPS || sMaxZ < bb[1] - EPS || sMinZ > bb[3] + EPS) return false;

  // Sample interior points along the segment (avoids false positives on endpoints merely touching a corner vertex,
  // while catching segments entirely inside or passing through thin polygons).
  const dx = bx - ax, dz = bz - az;
  if (pointInPoly(ax + dx * 0.5, az + dz * 0.5, poly)) return true;
  if (pointInPoly(ax + dx * 0.05, az + dz * 0.05, poly)) return true;
  if (pointInPoly(ax + dx * 0.95, az + dz * 0.95, poly)) return true;

  if (segmentCrossesRing(ax, az, bx, bz, poly.outer)) return true;
  for (let i = 0; i < poly.holes.length; i++) {
    if (segmentCrossesRing(ax, az, bx, bz, poly.holes[i])) return true;
  }
  return false;
}

/** Build a fast spatial obstacle index of all building footprints and water polygons from world.json. */
export function buildObstacleIndex(world) {
  const buildings = [];
  const bGrid = new Map();
  for (const b of world?.buildings || []) {
    if (!Array.isArray(b?.fp) || b.fp.length < 3) continue;
    const outer = buildRingIndex(b.fp);
    const holes = Array.isArray(b.holes) ? b.holes.filter((h) => Array.isArray(h) && h.length >= 3).map(buildRingIndex) : [];
    const idx = buildings.length;
    const poly = { kind: 'building', id: b.id || '', name: b.name || '', outer, holes };
    buildings.push(poly);
    const [x0, z0, x1, z1] = outer.bb;
    const c0x = Math.floor(x0 / OBS_CELL), c1x = Math.floor(x1 / OBS_CELL);
    const c0z = Math.floor(z0 / OBS_CELL), c1z = Math.floor(z1 / OBS_CELL);
    for (let cx = c0x; cx <= c1x; cx++) {
      for (let cz = c0z; cz <= c1z; cz++) {
        const k = cellKey(cx, cz);
        let arr = bGrid.get(k);
        if (!arr) { arr = []; bGrid.set(k, arr); }
        arr.push(idx);
      }
    }
  }

  const water = [];
  for (const a of world?.areas || []) {
    if (a?.kind !== 'water' || !Array.isArray(a.ring) || a.ring.length < 3) continue;
    const outer = buildRingIndex(a.ring);
    const holes = Array.isArray(a.holes) ? a.holes.filter((h) => Array.isArray(h) && h.length >= 3).map(buildRingIndex) : [];
    water.push({ kind: 'water', id: a.id || '', name: a.name || '', outer, holes });
  }

  return { buildings, bGrid, water, stamp: 0, seen: new Int32Array(buildings.length) };
}

/** Return the building or water obstacle containing (x, z), or null if clear. */
export function pointInObstacle(obs, x, z, { ignoreBuildings = false, ignoreWater = false } = {}) {
  if (!obs || !Number.isFinite(x) || !Number.isFinite(z)) return null;
  if (!ignoreBuildings) {
    const list = obs.bGrid.get(cellKey(Math.floor(x / OBS_CELL), Math.floor(z / OBS_CELL)));
    if (list) {
      for (let i = 0; i < list.length; i++) {
        const b = obs.buildings[list[i]];
        if (pointInPoly(x, z, b)) return b;
      }
    }
  }
  if (!ignoreWater) {
    for (let i = 0; i < obs.water.length; i++) {
      if (pointInPoly(x, z, obs.water[i])) return obs.water[i];
    }
  }
  return null;
}

/** Return true iff segment (a -> b) enters or crosses any building or water polygon. */
export function segmentHitsObstacle(obs, ax, az, bx, bz, { ignoreBuildings = false, ignoreWater = false } = {}) {
  if (!obs) return false;
  if (!ignoreWater) {
    for (let i = 0; i < obs.water.length; i++) {
      if (segmentHitsPoly(ax, az, bx, bz, obs.water[i])) return true;
    }
  }
  if (!ignoreBuildings && obs.buildings.length) {
    const s = ++obs.stamp;
    const x0 = Math.floor(Math.min(ax, bx) / OBS_CELL);
    const x1 = Math.floor(Math.max(ax, bx) / OBS_CELL);
    const z0 = Math.floor(Math.min(az, bz) / OBS_CELL);
    const z1 = Math.floor(Math.max(az, bz) / OBS_CELL);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const list = obs.bGrid.get(cellKey(cx, cz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const idx = list[i];
          if (obs.seen[idx] === s) continue;
          obs.seen[idx] = s;
          if (segmentHitsPoly(ax, az, bx, bz, obs.buildings[idx])) return true;
        }
      }
    }
  }
  return false;
}

function quadPerimeterPaths(world) {
  const area = (world?.areas || []).find((a) => a.id === 'w354410223')
    || (world?.areas || []).find((a) => a.kind === 'lawn' && a.name && a.name.toLowerCase() === 'the quad');
  const ring = area?.ring?.length >= 4 ? area.ring : null;
  if (!ring) return [];
  // Subdivide the long Quad perimeter edges every ~15 m so snapping from anywhere on the Quad hits the nearest walkway.
  const pts = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.round(len / 15));
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  pts.push(ring[0]);
  return [pts];
}

/** Build a connected pedestrian graph from world.json roads + Quad walks. Pure & fast (< 35 ms). */
export function buildWalkGraph(world, { avoidObstacles = false } = {}) {
  const obstacles = avoidObstacles ? buildObstacleIndex(world) : null;
  const nodes = [];
  const cellMap = new Map();

  function getOrAdd(x, z) {
    const ix = Math.floor(x / SNAP_M);
    const iz = Math.floor(z / SNAP_M);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = cellMap.get(cellKey(ix + dx, iz + dz));
        if (!list) continue;
        for (const id of list) {
          const n = nodes[id];
          if (Math.hypot(n.x - x, n.z - z) <= SNAP_M) return id;
        }
      }
    }
    const id = nodes.length;
    nodes.push({ id, x, z, adj: [] });
    const k = cellKey(ix, iz);
    let arr = cellMap.get(k);
    if (!arr) { arr = []; cellMap.set(k, arr); }
    arr.push(id);
    return id;
  }

  function addEdge(a, b, mult, { bridge = false } = {}) {
    if (a === b) return;
    const na = nodes[a], nb = nodes[b];
    const len = Math.hypot(nb.x - na.x, nb.z - na.z);
    if (len < 0.25 || len > 260) return;
    if (obstacles) {
      // Explicit bridge roads may cross water, never buildings; all non-bridge edges stay clear of both.
      if (segmentHitsObstacle(obstacles, na.x, na.z, nb.x, nb.z, { ignoreWater: bridge })) return;
    }
    const cost = len * mult;
    const ex = na.adj.find((e) => e.to === b);
    if (ex) {
      if (cost < ex.cost) {
        ex.cost = cost;
        ex.bridge = ex.bridge || bridge;
        const rev = nb.adj.find((e) => e.to === a);
        if (rev) { rev.cost = cost; rev.bridge = rev.bridge || bridge; }
      }
      return;
    }
    na.adj.push({ to: b, len, cost, bridge });
    nb.adj.push({ to: a, len, cost, bridge });
  }

  const roads = Array.isArray(world?.roads) ? world.roads : [];
  for (const r of roads) {
    const mult = ROAD_WEIGHT[r.kind];
    if (!mult || r.tunnel || !Array.isArray(r.pts) || r.pts.length < 2) continue;
    const bridge = !!r.bridge;
    let prev = -1;
    for (let i = 0; i < r.pts.length; i++) {
      const pt = r.pts[i];
      if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) { prev = -1; continue; }
      if (obstacles && pointInObstacle(obstacles, pt[0], pt[1], { ignoreWater: bridge })) {
        prev = -1;
        continue;
      }
      const cur = getOrAdd(pt[0], pt[1]);
      if (prev >= 0 && prev !== cur) addEdge(prev, cur, mult, { bridge });
      prev = cur;
    }
  }

  // Ensure Quad perimeter walks connect cleanly.
  for (const pts of quadPerimeterPaths(world)) {
    let prev = -1;
    for (const [x, z] of pts) {
      if (obstacles && pointInObstacle(obstacles, x, z)) { prev = -1; continue; }
      const cur = getOrAdd(x, z);
      if (prev >= 0 && prev !== cur) addEdge(prev, cur, 1.0);
      prev = cur;
    }
  }

  // Bridge narrow sidewalk / crosswalk gaps (<= BRIDGE_M) so campus paths form one network.
  const bmap = new Map();
  for (let i = 0; i < nodes.length; i++) {
    const k = cellKey(Math.floor(nodes[i].x / BRIDGE_M), Math.floor(nodes[i].z / BRIDGE_M));
    let arr = bmap.get(k);
    if (!arr) { arr = []; bmap.set(k, arr); }
    arr.push(i);
  }
  for (let i = 0; i < nodes.length; i++) {
    const ni = nodes[i];
    const ix = Math.floor(ni.x / BRIDGE_M);
    const iz = Math.floor(ni.z / BRIDGE_M);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = bmap.get(cellKey(ix + dx, iz + dz));
        if (!list) continue;
        for (const j of list) {
          if (j <= i) continue;
          const d = Math.hypot(ni.x - nodes[j].x, ni.z - nodes[j].z);
          if (d <= BRIDGE_M) addEdge(i, j, 1.15);
        }
      }
    }
  }

  // Connected components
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

  // Coarse spatial index for fast nearest-node lookups
  const NCELL = 40;
  const nmap = new Map();
  for (let i = 0; i < nodes.length; i++) {
    if (comp[i] < 0) continue;
    const k = cellKey(Math.floor(nodes[i].x / NCELL), Math.floor(nodes[i].z / NCELL));
    let arr = nmap.get(k);
    if (!arr) { arr = []; nmap.set(k, arr); }
    arr.push(i);
  }

  const gScore = new Float32Array(nodes.length);
  const cameFrom = new Int32Array(nodes.length);
  const visited = new Int32Array(nodes.length);
  let stamp = 0;

  function nearestNode(x, z, wantComp = mainComp, maxDist = 140, { requireClear = false } = {}) {
    const rings = Math.ceil(maxDist / NCELL);
    const ix = Math.floor(x / NCELL);
    const iz = Math.floor(z / NCELL);
    let best = -1, bestD = maxDist;
    for (let dx = -rings; dx <= rings; dx++) {
      for (let dz = -rings; dz <= rings; dz++) {
        const list = nmap.get(cellKey(ix + dx, iz + dz));
        if (!list) continue;
        for (const id of list) {
          if (wantComp >= 0 && comp[id] !== wantComp) continue;
          const n = nodes[id];
          const d = Math.hypot(n.x - x, n.z - z);
          if (d >= bestD) continue;
          if (requireClear && obstacles && segmentHitsObstacle(obstacles, x, z, n.x, n.z)) continue;
          bestD = d;
          best = id;
        }
      }
    }
    return best;
  }

  function astar(startId, goalId, maxPops = 6000) {
    if (startId < 0 || goalId < 0) return null;
    if (startId === goalId) return [startId];
    if (comp[startId] !== comp[goalId]) return null;
    const s = ++stamp;
    const gx = nodes[goalId].x, gz = nodes[goalId].z;
    const heapF = [], heapN = [];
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
          let m = i, l = i * 2 + 1, r = l + 1;
          if (l < n && heapF[l] < heapF[m]) m = l;
          if (r < n && heapF[r] < heapF[m]) m = r;
          if (m === i) break;
          const tf = heapF[i]; heapF[i] = heapF[m]; heapF[m] = tf;
          const tn = heapN[i]; heapN[i] = heapN[m]; heapN[m] = tn;
          i = m;
        }
      }
      return top;
    };

    visited[startId] = s;
    gScore[startId] = 0;
    cameFrom[startId] = -1;
    push(Math.hypot(nodes[startId].x - gx, nodes[startId].z - gz), startId);

    let pops = 0;
    while (heapN.length > 0 && pops++ < maxPops) {
      const u = pop();
      if (u === goalId) {
        const out = [];
        let cur = u;
        while (cur !== -1) { out.push(cur); cur = cameFrom[cur]; }
        out.reverse();
        return out;
      }
      const gu = gScore[u];
      const adj = nodes[u].adj;
      for (let i = 0; i < adj.length; i++) {
        const e = adj[i];
        const ng = gu + e.cost;
        if (visited[e.to] !== s || ng < gScore[e.to]) {
          visited[e.to] = s;
          gScore[e.to] = ng;
          cameFrom[e.to] = u;
          push(ng + Math.hypot(nodes[e.to].x - gx, nodes[e.to].z - gz), e.to);
        }
      }
    }
    return null;
  }

  return { nodes, comp, mainComp, nearestNode, astar, obstacles, avoidObstacles };
}

function polylineLength(pts) {
  let sum = 0;
  for (let i = 1; i < pts.length; i++) {
    sum += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  }
  return sum;
}

/** Drop redundant almost-colinear points while guaranteeing no shortcut chord cuts across a building or lake. */
function simplify(pts, eps = 1.6, obstacles = null, lockedIndices = null) {
  if (pts.length <= 2) return pts;
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    if (lockedIndices && lockedIndices.has(i)) { out.push(pts[i]); continue; }
    const a = out[out.length - 1], b = pts[i], c = pts[i + 1];
    const dx = c[0] - a[0], dz = c[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.5) continue;
    const dist = Math.abs((b[0] - a[0]) * dz - (b[1] - a[1]) * dx) / len;
    if (dist >= eps || (obstacles && segmentHitsObstacle(obstacles, a[0], a[1], c[0], c[1]))) {
      out.push(b);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/**
 * Find a suggested walking route from `start` ({x, z}) to `goal` ({x, z}).
 * - Default (`strictWalkable: false`): uses the footpath graph and falls back to a straight line.
 * - Strict (`strictWalkable: true`, VITE_GUIDE=1): every returned segment follows obstacle-free walkable paths
 *   (only explicit `bridge: true` roads may cross water; never enters buildings or Manzanita Lake).
 *   When no obstacle-free route exists, returns `{ mode: 'none', pts: [], length: straight }` (direction + distance only).
 */
export function findWalkRoute(graph, start, goal, { maxSnap = 140, maxPops = 6000, strictWalkable = false } = {}) {
  if (!start || !goal || !Number.isFinite(start.x) || !Number.isFinite(start.z) || !Number.isFinite(goal.x) || !Number.isFinite(goal.z)) {
    return { mode: strictWalkable ? 'none' : 'straight', pts: [], length: 0 };
  }
  const straight = Math.hypot(goal.x - start.x, goal.z - start.z);
  const obs = strictWalkable ? (graph?.obstacles || null) : null;

  if (!strictWalkable) {
    const fallback = () => ({ mode: 'straight', pts: [[start.x, start.z], [goal.x, goal.z]], length: straight });
    if (straight < 12 || !graph || !graph.nodes?.length) return fallback();

    const a = graph.nearestNode(start.x, start.z, graph.mainComp, maxSnap);
    const b = graph.nearestNode(goal.x, goal.z, graph.mainComp, maxSnap);
    if (a < 0 || b < 0) return fallback();

    const ids = graph.astar(a, b, maxPops);
    if (!ids || !ids.length) return fallback();

    const raw = [[start.x, start.z]];
    for (const id of ids) {
      const n = graph.nodes[id];
      const prev = raw[raw.length - 1];
      if (Math.hypot(n.x - prev[0], n.z - prev[1]) > 2) raw.push([n.x, n.z]);
    }
    const last = raw[raw.length - 1];
    if (Math.hypot(goal.x - last[0], goal.z - last[1]) > 2) raw.push([goal.x, goal.z]);

    const pts = simplify(raw, 1.5);
    const length = polylineLength(pts);
    if (length > straight * 4 + 400) return fallback();
    return { mode: 'walk', pts, length };
  }

  // ---- Strict obstacle-free walkable mode (VITE_GUIDE=1) ----
  const noRoute = () => ({ mode: 'none', pts: [], length: straight });
  if (!graph || !graph.nodes?.length) return noRoute();

  // Very short unobstructed direct hop on open ground
  if (straight < 14 && (!obs || !segmentHitsObstacle(obs, start.x, start.z, goal.x, goal.z))) {
    return { mode: 'walk', pts: [[start.x, start.z], [goal.x, goal.z]], length: straight };
  }

  // Snap start to nearest clear-LOS footpath node (if start itself is clear); else nearest outside footpath node
  const startInObs = obs ? pointInObstacle(obs, start.x, start.z) : null;
  let a = !startInObs ? graph.nearestNode(start.x, start.z, graph.mainComp, maxSnap, { requireClear: true }) : -1;
  const includeStart = a >= 0;
  if (a < 0) a = graph.nearestNode(start.x, start.z, graph.mainComp, maxSnap);
  if (a < 0) return noRoute();

  // Snap goal: if goal is inside a building or water, stop cleanly at the nearest outside footpath node;
  // if goal is in open ground, prefer a clear-LOS footpath node and connect cleanly to goal.
  const goalInObs = obs ? pointInObstacle(obs, goal.x, goal.z) : null;
  let b = !goalInObs ? graph.nearestNode(goal.x, goal.z, graph.mainComp, maxSnap, { requireClear: true }) : -1;
  const includeGoal = !goalInObs && b >= 0;
  if (b < 0) b = graph.nearestNode(goal.x, goal.z, graph.mainComp, maxSnap);
  if (b < 0) return noRoute();

  const ids = graph.astar(a, b, maxPops);
  if (!ids || !ids.length) return noRoute();

  const raw = [];
  const locked = new Set(); // preserve endpoints of explicit bridge edges so simplify never cuts off a bridge into water
  const bridgeSegs = new Set();
  if (includeStart) raw.push([start.x, start.z]);
  for (let i = 0; i < ids.length; i++) {
    const n = graph.nodes[ids[i]];
    const isBridge = (i > 0 && graph.nodes[ids[i - 1]].adj.some((e) => e.to === ids[i] && e.bridge));
    const prev = raw.length ? raw[raw.length - 1] : null;
    if (isBridge && prev) {
      locked.add(raw.length - 1);
      raw.push([n.x, n.z]);
      locked.add(raw.length - 1);
      bridgeSegs.add(raw.length - 2);
    } else if (!prev || Math.hypot(n.x - prev[0], n.z - prev[1]) > 1.5) {
      raw.push([n.x, n.z]);
    }
  }
  if (includeGoal) {
    const last = raw[raw.length - 1];
    if (!last || Math.hypot(goal.x - last[0], goal.z - last[1]) > 1.5) {
      if (!obs || !last || !segmentHitsObstacle(obs, last[0], last[1], goal.x, goal.z)) {
        raw.push([goal.x, goal.z]);
      }
    }
  }
  if (raw.length < 2) return noRoute();

  const pts = simplify(raw, 1.5, obs, locked);
  if (pts.length < 2) return noRoute();

  // Final strict verification: no segment may intersect any building (or any water unless on a verified bridge edge).
  if (obs) {
    const bridgeKeys = new Set();
    for (const bi of bridgeSegs) {
      const p0 = raw[bi], p1 = raw[bi + 1];
      if (p0 && p1) bridgeKeys.add(`${p0[0].toFixed(2)},${p0[1].toFixed(2)}>${p1[0].toFixed(2)},${p1[1].toFixed(2)}`);
    }
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1], p1 = pts[i];
      const key = `${p0[0].toFixed(2)},${p0[1].toFixed(2)}>${p1[0].toFixed(2)},${p1[1].toFixed(2)}`;
      const onBridge = bridgeKeys.has(key);
      if (segmentHitsObstacle(obs, p0[0], p0[1], p1[0], p1[1], { ignoreWater: onBridge })) {
        return noRoute();
      }
    }
  }

  const length = polylineLength(pts);
  if (length > straight * 4.5 + 450) return noRoute();
  return { mode: 'walk', pts, length };
}
