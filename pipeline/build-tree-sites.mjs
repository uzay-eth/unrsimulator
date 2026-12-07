// Place the survey's crown peaks on the 0.1 m stem grid. Only the sparse
// exceptions ship. The raw survey used by the server is never rewritten.
import fs from 'node:fs';
import * as THREE from 'three';
import { PALETTE } from '../src/atmosphere/palette.js';
import { createRealmRoadsP2 } from '../src/realm/p2/environment.js';
import { createRealRoads } from '../src/real/ground/roads.js';
import { buildSpots } from '../server/hunt/spots.js';
import { loadCampus } from '../server/ambient/sim/world.js';
import { seasonSeeds } from '../tools/map-audit/season-seeds.mjs';
import { Grid, makeHeightAt } from '../src/world/data.js';
import path from 'node:path';
import { joinedWalks, quadPromenades, ribbonNormal } from '../src/world/walks.js';
import { analyzeFootprint } from '../src/landmarks/lib.js';
import { createRoads, inside } from '../src/world/roads.js';
import { placementSurface, trunkRadius, soilRadius } from '../src/world/placement.js';

const dir = path.resolve(process.argv[2] ?? 'public/data');
const file = path.join(dir, 'world.json');
const source = fs.readFileSync(file, 'utf8');
const world = JSON.parse(source);
const raw = fs.readFileSync(path.join(dir, world.meta.trees.file));
const prior = placementSurface(world);
const walks = new Set(['footway', 'path', 'pedestrian', 'steps', 'cycleway']);
const drives = new Set(['service', 'residential', 'tertiary', 'secondary', 'primary', 'motorway']);
const CAP = 4,
  MARGIN = 0.2,
  CELL = 16;
const grid = new Map();
const key = (i, j) => i * 65536 + j;
function add(feature, ring, pad = 0) {
  const xs = ring.map((p) => p[0]),
    zs = ring.map((p) => p[1]);
  const bounds = [Math.min(...xs) - pad, Math.min(...zs) - pad, Math.max(...xs) + pad, Math.max(...zs) + pad];
  feature.bounds = bounds;
  // One neighbouring metre is insufficient for the largest flared trunks.
  const reach = 4;
  for (let i = Math.floor((bounds[0] - reach) / CELL); i <= Math.floor((bounds[2] + reach) / CELL); i++) {
    for (let j = Math.floor((bounds[1] - reach) / CELL); j <= Math.floor((bounds[3] + reach) / CELL); j++) {
      const k = key(i, j);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(feature);
    }
  }
}
for (const b of world.buildings) add({ kind: 'building', id: b.id, ring: b.fp, holes: b.holes }, b.fp);
for (const a of world.sidewalkAprons ?? []) {
  add({ ...a }, a.ring);
  for (const ring of a.holes ?? []) add({ kind: 'tree-well', id: a.id, ring }, ring);
}
const quad = world.areas.find((a) => a.id === 'w354410223');
const promenades = quadPromenades(quad && analyzeFootprint(quad.ring, [0.21, 0.98]));
for (const road of [...joinedWalks(world.roads), ...promenades]) {
  if (road.tunnel) continue;
  // Reserve the outside of the kerb in every look. Real's widest road and
  // plaza kerbs extend 24 cm beyond the surveyed edge. Include a 1 cm allowance.
  const kerb = drives.has(road.kind) ? 0.25 : walks.has(road.kind) ? 0.17 : 0;
  const half = Math.max(walks.has(road.kind) ? 2.7 : 0, road.w) / 2 + kerb;
  let prev;
  for (const [i, [x, z]] of road.pts.entries()) {
    const [nx, nz] = ribbonNormal(road.pts, i);
    const edge = [
      [x + half * nx, z + half * nz],
      [x - half * nx, z - half * nz],
    ];
    if (prev) {
      const ring = [prev[0], prev[1], edge[1], edge[0]];
      add({ kind: road.kind, id: road.id, ring }, ring);
      // Reserve round caps as well as the outside miter at sharp turns.
      const seg = [road.pts[i - 1], road.pts[i]];
      add({ kind: road.kind, id: road.id, seg, half }, seg, half);
    }
    prev = edge;
  }
}
for (const a of world.areas) if (['paved', 'parking', 'water'].includes(a.kind)) add({ ...a }, a.ring, 0.25);
// Lot paving is the well's intended support. Keep the actual road ribbons,
// bridge surfaces and kerbs from the three builders, including kerbs that
// end at an entrance. This index exists only during offline generation.
function plantingBarriers() {
  const elevation = (spec) => new Grid(spec, Uint8Array.from(fs.readFileSync(path.join(dir, spec.file))).buffer);
  const heightAt = makeHeightAt(elevation(world.meta.terrain), elevation(world.meta.far));
  const material = new THREE.MeshStandardMaterial();
  material.userData.realMaterial = true;
  const context = (data, quality) => ({
    world: data, heightAt, quality, scene: new THREE.Scene(), palette: PALETTE,
    real: { materials: { get: () => material } }, addCollider() {},
  });
  const layers = [];
  function index(mesh) {
    if (!mesh) return;
    const points = mesh.geometry.attributes.position;
    const indices = mesh.geometry.index?.array;
    const cells = new Map();
    for (let i = 0; i < (indices?.length ?? points.count); i += 3) {
      const a = indices ? indices[i] : i, b = indices ? indices[i + 1] : i + 1, c = indices ? indices[i + 2] : i + 2;
      const x0 = Math.floor(Math.min(points.getX(a), points.getX(b), points.getX(c)) / CELL);
      const x1 = Math.floor(Math.max(points.getX(a), points.getX(b), points.getX(c)) / CELL);
      const z0 = Math.floor(Math.min(points.getZ(a), points.getZ(b), points.getZ(c)) / CELL);
      const z1 = Math.floor(Math.max(points.getZ(a), points.getZ(b), points.getZ(c)) / CELL);
      for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
        const k = key(x, z);
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k).push(i);
      }
    }
    layers.push({ name: mesh.name, points, indices, cells });
  }
  for (const build of [createRoads, createRealmRoadsP2]) {
    const ctx = context(world, 'low');
    index(build(ctx, { path: null }));
    index(ctx.scene.getObjectByName('bridge-superstructures'));
  }
  const ribbons = { ...world, areas: world.areas.filter(a => a.kind !== 'paved' && a.kind !== 'parking') };
  const names = new Set(['real-roads-asphalt', 'real-sidewalks', 'real-brick-plazas', 'real-dirt-tracks']);
  for (const quality of ['low', 'medium', 'high']) {
    const { group } = createRealRoads(context(ribbons, quality));
    for (const mesh of group.children) if (names.has(mesh.name)) index(mesh);
    const ctx = context(world, quality);
    createRealRoads(ctx);
    index(ctx.scene.getObjectByName('real-curbs'));
    index(ctx.scene.getObjectByName('bridge-superstructures'));
  }
  return layers;
}
const barriers = plantingBarriers();
function barrierAt(x, z, radius) {
  const x0 = Math.floor((x - radius) / CELL), x1 = Math.floor((x + radius) / CELL);
  const z0 = Math.floor((z - radius) / CELL), z1 = Math.floor((z + radius) / CELL);
  for (const { name, points, indices, cells } of barriers) {
    for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
      for (const i of cells.get(key(cx, cz)) ?? []) {
        const ring = [];
        for (let j = i; j < i + 3; j++) {
          const v = indices ? indices[j] : j;
          ring.push([points.getX(v), points.getZ(v)]);
        }
        if (inside(ring, x, z) || near(ring, x, z, radius)) return name;
      }
    }
  }
  return null;
}

function distance2(x, z, [a, b], [c, d]) {
  const dx = c - a,
    dz = d - b;
  const t = Math.max(0, Math.min(1, ((x - a) * dx + (z - b) * dz) / (dx * dx + dz * dz || 1)));
  return (x - a - t * dx) ** 2 + (z - b - t * dz) ** 2;
}
function footprint(f, x, z) {
  return inside(f.ring, x, z) && !f.holes?.some((h) => inside(h, x, z));
}
function near(ring, x, z, r) {
  return ring.some((p, i) => distance2(x, z, p, ring[(i + 1) % ring.length]) < r * r);
}
function classify(x, z, r, moving) {
  let well = null;
  for (const f of grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []) {
    const [x0, z0, x1, z1] = f.bounds;
    if (x < x0 - r || x > x1 + r || z < z0 - r || z > z1 + r) continue;
    if (f.seg) {
      if (distance2(x, z, ...f.seg) < (f.half + r) ** 2) return { blocked: f };
    } else if (f.kind === 'paved' || f.kind === 'parking' || f.kind === 'tree-well') {
      // A moved stem may use a well inside the plaza, clear of its perimeter kerb.
      if (moving && f.kind !== 'tree-well' && near(f.ring, x, z, r + 0.25)) return { blocked: f };
      if (footprint(f, x, z)) well ??= f;
    } else if (f.kind === 'water') {
      if (moving && footprint(f, x, z)) return { blocked: f };
    } else if (footprint(f, x, z) || near(f.ring, x, z, r) || f.holes?.some((h) => near(h, x, z, r))) {
      return { blocked: f };
    }
  }
  return { well };
}
// A well adds a solid cylinder. Reserve all published replay pickup centres
// before choosing its site. Private seeds are never read; no pickup coordinates
// are included in the placement plan or the client bundle.
const pickups = new Map();
const campus = loadCampus({ dataDir: dir });
for (const seed of seasonSeeds) {
  for (const { x, z } of buildSpots({ seed, campus, dataDir: dir }).spots) {
    const k = key(Math.floor(x / CELL), Math.floor(z / CELL));
    if (!pickups.has(k)) pickups.set(k, []);
    pickups.get(k).push([x, z]);
  }
}
function enclosesPickup(x, z, root) {
  for (let i = Math.floor((x - root) / CELL); i <= Math.floor((x + root) / CELL); i++) {
    for (let j = Math.floor((z - root) / CELL); j <= Math.floor((z + root) / CELL); j++) {
      if (pickups.get(key(i, j))?.some(([px, pz]) => (px - x) ** 2 + (pz - z) ** 2 <= root ** 2)) return true;
    }
  }
  return false;
}

// A stationary tree can sit safely in a mapped lot while its well straddles
// real concrete. Check the same visible soil disc at every candidate position.
// A stem without a well can stand just outside a lot's mapped ring and still
// meet its rendered kerb. Test its trunk, or a moved trunk with its margin, too.
function site(x, z, trunkClearance, root, moving) {
  const result = classify(x, z, trunkClearance, moving);
  if (result.blocked) return result;
  const trunk = moving ? trunkClearance : trunkClearance - MARGIN;
  if (!result.well) {
    const barrier = barrierAt(x, z, trunk + 0.001);
    return barrier ? { blocked: { kind: barrier, id: 'trunk' } } : result;
  }
  if (enclosesPickup(x, z, root)) return { blocked: { kind: 'pickup', id: result.well.id } };
  const barrier = barrierAt(x, z, Math.max(trunk, soilRadius(root)) + 0.001);
  return barrier ? { blocked: { kind: barrier, id: result.well.id } } : result;
}

// When a stem leaves a walk near a driving lane, do not move it closer
// to the nearest carriageway. Only the four-metre verge around it is relevant.
function streetDistance(x, z) {
  let best = CAP;
  for (const f of grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []) {
    if (f.seg && drives.has(f.kind)) best = Math.min(best, Math.sqrt(distance2(x, z, ...f.seg)) - f.half);
  }
  return best;
}
const offsets = [];
for (let dx = -10 * CAP; dx <= 10 * CAP; dx++)
  for (let dz = -10 * CAP; dz <= 10 * CAP; dz++) {
    const d = dx * dx + dz * dz;
    if (d && d <= 100 * CAP * CAP) offsets.push({ dx, dz, d });
  }
offsets.sort((a, b) => a.d - b.d || a.dx - b.dx || a.dz - b.dz);
const plan = { moves: [], drops: [], wells: [] },
  records = [];
// Fixed survey stems have priority. A shifted stem must also clear their
// trunks and those already placed. Survey order breaks ties between movers.
const occupied = new Map();
function reserve(x, z, r) {
  const k = key(Math.floor(x / 4), Math.floor(z / 4));
  if (!occupied.has(k)) occupied.set(k, []);
  occupied.get(k).push({ x, z, r });
}
function touchesStem(x, z, r) {
  for (let i = Math.floor((x - r - 4) / 4); i <= Math.floor((x + r + 4) / 4); i++)
    for (let j = Math.floor((z - r - 4) / 4); j <= Math.floor((z + r + 4) / 4); j++)
      for (const t of occupied.get(key(i, j)) ?? [])
        if ((x - t.x) ** 2 + (z - t.z) ** 2 < (r + t.r) ** 2) return true;
  return false;
}
const stems = [];
for (let i = 0, o = 0; o < raw.length; o += world.meta.trees.stride, i++) {
  const ix = raw.readInt16LE(o),
    iz = raw.readInt16LE(o + 2);
  const x = ix / 10,
    z = iz / 10,
    trunk = trunkRadius(raw[o + 4], raw[o + 5], raw[o + 6], true),
    r = trunk + MARGIN,
    root = trunkRadius(raw[o + 4], raw[o + 5], raw[o + 6]);
  const old = prior(x, z),
    hard = site(x, z, r, root, false);
  stems.push({ i, x, z, ix, iz, r, root, trunk, old, hard });
  if (!hard.blocked) reserve(x, z, trunk);
}
for (const { i, x, z, ix, iz, r, root, trunk, old, hard } of stems) {
  let result = hard,
    dx = 0,
    dz = 0,
    reason;
  if (hard.blocked) {
    const building = (grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []).find(
      (f) => f.kind === 'building' && footprint(f, x, z),
    );
    if (building) reason = 'centre inside ' + building.id;
    else {
      const priorStreetDistance = streetDistance(x, z);
      for (const step of offsets) {
        const next = site((ix + step.dx) / 10, (iz + step.dz) / 10, r, root, true);
        if (
          !next.blocked &&
          streetDistance((ix + step.dx) / 10, (iz + step.dz) / 10) + 1e-8 >= priorStreetDistance &&
          !touchesStem((ix + step.dx) / 10, (iz + step.dz) / 10, r)
        ) {
          result = next;
          dx = step.dx;
          dz = step.dz;
          break;
        }
      }
      if (result.blocked)
        reason = 'no clear stem site within 4 m of ' + hard.blocked.kind + ' ' + hard.blocked.id;
    }
  }
  if (reason) plan.drops.push(i);
  else {
    if (dx || dz) {
      plan.moves.push([i, dx, dz]);
      reserve((ix + dx) / 10, (iz + dz) / 10, trunk);
    }
    if (result.well) plan.wells.push(i);
  }
  records.push({
    i,
    x,
    z,
    source: old?.kind ?? 'clear',
    surface: old?.id,
    dx,
    dz,
    well: result.well?.id,
    reason,
  });
}
const field = (value) => ',"treeSites":' + JSON.stringify(value);
const previous = world.treeSites;
if (JSON.stringify(previous) !== JSON.stringify(plan)) {
  if (previous && !source.includes(field(previous))) throw Error('Unexpected treeSites format');
  fs.writeFileSync(
    file,
    previous ? source.replace(field(previous), field(plan)) : source.replace(/}(\s*)$/, field(plan) + '}$1'),
  );
}
if (process.argv[3]) fs.writeFileSync(process.argv[3], JSON.stringify(records));
console.log(
  JSON.stringify({
    raw: records.length,
    moved: plan.moves.length,
    wells: plan.wells.length,
    dropped: plan.drops.length,
  }),
);
