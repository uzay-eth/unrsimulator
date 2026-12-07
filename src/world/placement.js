// LiDAR peaks locate crowns. A crown may overhang a path even when its trunk cannot grow there.
// Keep all raw records for the server's seeded hunt; select the renderable stems for every skin.
const CELL = 24;
const WALKS = new Set(['footway', 'path', 'pedestrian', 'steps', 'cycleway']);
const cache = new WeakMap();

function inside(ring, x, z) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[i],
      [c, d] = ring[j];
    if (b > z !== d > z && x < ((c - a) * (z - b)) / (d - b) + a) hit = !hit;
  }
  return hit;
}

export function placementSurface(world) {
  if (cache.has(world)) return cache.get(world);
  const cells = new Map();
  const key = (i, j) => i + ',' + j;
  function index(points, pad, feature) {
    let xmin = Infinity,
      xmax = -Infinity,
      zmin = Infinity,
      zmax = -Infinity;
    for (const [x, z] of points) {
      xmin = Math.min(xmin, x);
      xmax = Math.max(xmax, x);
      zmin = Math.min(zmin, z);
      zmax = Math.max(zmax, z);
    }
    for (let i = Math.floor((xmin - pad) / CELL); i <= Math.floor((xmax + pad) / CELL); i++) {
      for (let j = Math.floor((zmin - pad) / CELL); j <= Math.floor((zmax + pad) / CELL); j++) {
        const k = key(i, j);
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k).push(feature);
      }
    }
  }
  for (const road of world.roads) {
    if (road.tunnel) continue;
    // Reserve the widest of the three skins plus 25 cm at the trunk centre.
    const radius = Math.max(WALKS.has(road.kind) ? 2.7 : 0, road.w) / 2 + 0.25;
    for (let i = 1; i < road.pts.length; i++) {
      const [a, b] = road.pts[i - 1],
        [c, d] = road.pts[i];
      const dx = c - a,
        dz = d - b;
      index([road.pts[i - 1], road.pts[i]], radius, {
        a,
        b,
        dx,
        dz,
        len2: dx * dx + dz * dz,
        radius,
        id: road.id,
        kind: road.kind,
      });
    }
  }
  for (const apron of world.sidewalkAprons ?? []) index(apron.ring, 0, apron);
  for (const b of world.buildings) index(b.fp, 0, { ring: b.fp, holes: b.holes, id: b.id, kind: 'building' });
  for (const a of world.areas) {
    if (a.kind === 'paved' || a.kind === 'parking') index(a.ring, 0, a);
  }
  const surface = (x, z) => {
    for (const f of cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) || []) {
      if (f.ring) {
        if (inside(f.ring, x, z) && !f.holes?.some((h) => inside(h, x, z))) return f;
      } else {
        const t = Math.max(0, Math.min(1, ((x - f.a) * f.dx + (z - f.b) * f.dz) / (f.len2 || 1)));
        if ((x - f.a - t * f.dx) ** 2 + (z - f.b - t * f.dz) ** 2 < f.radius ** 2) return f;
      }
    }
    return null;
  };
  cache.set(world, surface);
  return surface;
}

// Radius of the lower trunk across the three skins. Real uses a fluted base on
// a 10 m canonical tree, scaled from both the measured height and crown width.
export function trunkRadius(heightByte, crownByte, type, includeLean = false) {
  const sy = Math.max(1.5, heightByte * 0.25) / 10;
  const crown = Math.max(0.8, crownByte * 0.1);
  const pine = type === 1;
  const sx = pine
    ? Math.max(sy * 0.54, Math.min(sy * 0.94, crown / 2.25))
    : Math.max(sy * 0.72, Math.min(sy * 1.18, crown / (type === 2 ? 4.4 : 4.2)));
  // The placement envelope includes the broadleaf bole up to its first fork
  // (0.34 m diagonal lean + 0.25 m wood) and all four woody shrub stems
  // (1.9 m spread + 0.08 m tip). Collision at grade uses the root flare.
  const wood = includeLean ? (type === 2 ? 1.99 : 0.61) : 0.53;
  return Math.max(0.15, Math.max(0.15, Math.min(0.5, sy * 0.3)) * 1.18, sx * (pine ? 0.25 : wood));
}

export function soilRadius(trunk) {
  return Math.max(0.65, trunk + 0.25, trunk / 0.82);
}

export function renderableTrees(world, buffer) {
  const stride = world.meta.trees.stride;
  const raw = new Uint8Array(buffer),
    view = new DataView(buffer);
  const sites = world.treeSites;
  world.treeWells = [];
  // A cached pre-plan map uses the published filter until its site table arrives.
  if (!sites) {
    const surface = placementSurface(world);
    const visible = new Uint8Array(raw.length);
    let end = 0;
    for (let o = 0; o < raw.length; o += stride) {
      if (surface(view.getInt16(o, true) / 10, view.getInt16(o + 2, true) / 10)) continue;
      visible.set(raw.subarray(o, o + stride), end);
      end += stride;
    }
    return visible.buffer.slice(0, end);
  }
  const drops = new Set(sites.drops),
    wells = new Set(sites.wells);
  const moves = new Map(sites.moves.map(([i, dx, dz]) => [i, [dx, dz]]));
  const surface = placementSurface(world);
  const out = new Uint8Array(buffer.byteLength - drops.size * stride);
  const placed = new DataView(out.buffer);
  // Retain the earlier render order (species, colours and LOD use the record
  // index). Restored records follow the existing planting in survey order.
  const kept = [],
    restored = [];
  for (let i = 0; i * stride < raw.length; i++) {
    const o = i * stride;
    const covered = surface(view.getInt16(o, true) / 10, view.getInt16(o + 2, true) / 10);
    if (!covered) kept.push(drops.has(i) ? -1 : i);
    else if (!drops.has(i)) restored.push(i);
  }
  let fill = 0;
  for (let j = 0; j < kept.length; j++) if (kept[j] < 0 && fill < restored.length) kept[j] = restored[fill++];
  let end = 0;
  for (const i of kept.concat(restored.slice(fill))) {
    if (i < 0) continue;
    const o = i * stride,
      move = moves.get(i);
    out.set(raw.subarray(o, o + stride), end);
    if (move) {
      placed.setInt16(end, view.getInt16(o, true) + move[0], true);
      placed.setInt16(end + 2, view.getInt16(o + 2, true) + move[1], true);
    }
    if (wells.has(i)) {
      const trunk = trunkRadius(raw[o + 4], raw[o + 5], raw[o + 6]);
      world.treeWells.push({
        x: placed.getInt16(end, true) / 10,
        z: placed.getInt16(end + 2, true) / 10,
        radius: soilRadius(trunk),
        trunkRadius: trunk,
      });
    }
    end += stride;
  }
  return out.buffer;
}

// Keep a procedural planting row intact when the mapped pavement drifts into it.
// Test nearby positions on the same cross-section; keep its longitudinal spacing.
export function clearPlantingPoint(world, atOffset) {
  const blocked = placementSurface(world);
  for (const shift of [0, -0.5, 0.5, -1, 1, -1.5, 1.5, -2, 2]) {
    const point = atOffset(shift);
    if (!blocked(...point)) return point;
  }
  return null;
}
