// Usage: node tools/map-audit/trunk-clearance.mjs [checkout-root | data-directory | world.json]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { PALETTE } from '../../src/atmosphere/palette.js';
import { createRealRoads } from '../../src/real/ground/roads.js';
import { createRealmRoadsP2 } from '../../src/realm/p2/environment.js';
import { Grid, makeHeightAt } from '../../src/world/data.js';
import { fitFoundations } from '../../src/world/foundations.js';
import { renderableTrees, trunkRadius } from '../../src/world/placement.js';
import { createRoads, inside } from '../../src/world/roads.js';

const MARGIN = 0.20;
const CELL = 12;
const NAMED_STEM = 15642;
const streets = new Set(['service', 'residential', 'tertiary', 'secondary', 'primary', 'motorway']);
const isPlantingArea = ({ kind }) => kind === 'paved' || kind === 'parking';

function segmentDistance2(x, z, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const length2 = dx * dx + dz * dz;
  if (!length2) return (x - ax) ** 2 + (z - az) ** 2;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / length2));
  return (x - ax - t * dx) ** 2 + (z - az - t * dz) ** 2;
}

function triangleDistance2(x, z, { ax, az, bx, bz, cx, cz, det }) {
  if (det) {
    const ab = (bx - ax) * (z - az) - (bz - az) * (x - ax);
    const bc = (cx - bx) * (z - bz) - (cz - bz) * (x - bx);
    const ca = (ax - cx) * (z - cz) - (az - cz) * (x - cx);
    if (det > 0 ? ab >= 0 && bc >= 0 && ca >= 0 : ab <= 0 && bc <= 0 && ca <= 0) return 0;
  }
  // Vertical faces can project to a line or point. Their edges still count.
  return Math.min(
    segmentDistance2(x, z, ax, az, bx, bz),
    segmentDistance2(x, z, bx, bz, cx, cz),
    segmentDistance2(x, z, cx, cz, ax, az),
  );
}

class TriangleGrid {
  cells = new Map();
  triangles = 0;

  add(mesh) {
    mesh.updateWorldMatrix(true, false);
    const { index, attributes: { position } } = mesh.geometry;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    const vertex = (v, i) => v.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(mesh.matrixWorld);
    for (let i = 0; i < (index?.count ?? position.count); i += 3) {
      vertex(a, i);
      vertex(b, i + 1);
      vertex(c, i + 2);
      const triangle = {
        ax: a.x, az: a.z, bx: b.x, bz: b.z, cx: c.x, cz: c.z,
        det: (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x),
        mesh: mesh.name,
      };
      const x0 = Math.floor(Math.min(a.x, b.x, c.x) / CELL);
      const x1 = Math.floor(Math.max(a.x, b.x, c.x) / CELL);
      const z0 = Math.floor(Math.min(a.z, b.z, c.z) / CELL);
      const z1 = Math.floor(Math.max(a.z, b.z, c.z) / CELL);
      for (let ix = x0; ix <= x1; ix++) {
        for (let iz = z0; iz <= z1; iz++) {
          const key = ix + ',' + iz;
          if (!this.cells.has(key)) this.cells.set(key, []);
          this.cells.get(key).push(triangle);
        }
      }
      this.triangles++;
    }
  }

  nearest(x, z) {
    assert(this.triangles > 0, 'No road surface triangles');
    let distance2 = Infinity;
    let mesh;
    const seen = new Set();
    // Once the nearest hit fits within the search square, every unvisited
    // triangle lies outside that distance. Expansion also finds distant roads.
    for (let radius = 1; ; radius *= 2) {
      const x0 = Math.floor((x - radius) / CELL);
      const x1 = Math.floor((x + radius) / CELL);
      const z0 = Math.floor((z - radius) / CELL);
      const z1 = Math.floor((z + radius) / CELL);
      for (let ix = x0; ix <= x1; ix++) {
        for (let iz = z0; iz <= z1; iz++) {
          for (const triangle of this.cells.get(ix + ',' + iz) ?? []) {
            if (seen.has(triangle)) continue;
            seen.add(triangle);
            const d2 = triangleDistance2(x, z, triangle);
            if (d2 < distance2) {
              distance2 = d2;
              mesh = triangle.mesh;
            }
          }
        }
      }
      if (distance2 <= radius ** 2) break;
    }
    return { distance: Math.sqrt(distance2), mesh };
  }
}

function auditedStems(world, buffer) {
  const raw = new DataView(buffer);
  const { stride, count } = world.meta.trees;
  assert.equal(raw.byteLength, stride * count, 'Survey buffer does not match world metadata');
  assert(world.treeSites, 'World data has no survey tree placement plan');
  const drops = new Set(world.treeSites.drops);
  const wells = new Set(world.treeSites.wells);
  const moves = new Map();
  const validId = (id) => Number.isInteger(id) && id >= 0 && id < count && !drops.has(id);
  for (const [id, dx, dz] of world.treeSites.moves) {
    assert(validId(id) && !moves.has(id), 'Invalid moved survey ID ' + id);
    moves.set(id, [dx, dz]);
  }
  assert.equal(wells.size, world.treeSites.wells.length, 'Duplicate survey well IDs');
  for (const id of wells) assert(validId(id), 'Invalid well survey ID ' + id);

  const lotAreas = world.areas.filter(isPlantingArea);
  const apronHoles = (world.sidewalkAprons ?? []).flatMap(({ holes }) => holes ?? []);
  const renderedWells = new Map();
  const wellKey = (x, z, rootRadius) => [x, z, rootRadius].join(',');
  for (const { x, z, radius, trunkRadius: rootRadius } of world.treeWells) {
    assert(Number.isFinite(radius) && radius > 0, 'Invalid rendered soil radius at ' + [x, z]);
    const key = wellKey(x, z, rootRadius);
    if (!renderedWells.has(key)) renderedWells.set(key, []);
    renderedWells.get(key).push(radius);
  }

  // Every rendered survey stem is audited. The planting gate (wells and
  // relocated stems) keeps its own figures; unaltered stems without a well
  // form the stationary cohort, which must also clear the rendered kerbs.
  const ids = [];
  for (let id = 0; id < count; id++) if (!drops.has(id)) ids.push(id);
  const stems = ids.map((id) => {
    const [dx, dz] = moves.get(id) ?? [0, 0];
    const o = id * stride;
    const ix = raw.getInt16(o, true) + dx;
    const iz = raw.getInt16(o + 2, true) + dz;
    assert([ix, iz].every((v) => Number.isInteger(v) && v >= -32768 && v <= 32767), 'Invalid coordinates for survey ID ' + id);
    const x = ix / 10, z = iz / 10;
    const height = raw.getUint8(o + 4), crown = raw.getUint8(o + 5), type = raw.getUint8(o + 6);
    const rootRadius = trunkRadius(height, crown, type);
    const trunkEnvelopeRadius = trunkRadius(height, crown, type, true);
    let well = null;
    let soilRadius = null;
    if (wells.has(id)) {
      const key = wellKey(x, z, rootRadius);
      const radii = renderedWells.get(key);
      assert(radii?.length, 'Missing rendered well for survey ID ' + id);
      soilRadius = radii.pop();
      if (!radii.length) renderedWells.delete(key);
      const lot = lotAreas.find((a) => inside(a.ring, x, z) && !a.holes?.some((h) => inside(h, x, z)));
      well = lot?.kind ?? (apronHoles.some((ring) => inside(ring, x, z)) ? 'apron-hole' : 'outside-area');
    }
    const planted = moves.has(id) || wells.has(id);
    return { id, x, z, moved: moves.has(id), well, planted, rootRadius, trunkEnvelopeRadius, soilRadius };
  });
  assert.equal(renderedWells.size, 0, 'Rendered wells without a matching survey ID');
  return stems;
}

// Independently check the choice of verge against the original carriageway
// axes. Distances beyond the four-metre search are equally clear.
function verifyVergeDirection(world, buffer, stems) {
  const segments = [];
  for (const road of world.roads.filter((r) => streets.has(r.kind) && !r.tunnel)) {
    for (let i = 1; i < road.pts.length; i++) {
      const [ax, az] = road.pts[i - 1], [bx, bz] = road.pts[i];
      const half = road.w / 2 + 0.25;
      segments.push({ ax, az, bx, bz, half,
        xmin: Math.min(ax, bx) - half - 4, xmax: Math.max(ax, bx) + half + 4,
        zmin: Math.min(az, bz) - half - 4, zmax: Math.max(az, bz) + half + 4 });
    }
  }
  function nearest(x, z) {
    let best = 4;
    for (const s of segments) {
      if (x < s.xmin || x > s.xmax || z < s.zmin || z > s.zmax) continue;
      best = Math.min(best, Math.sqrt(segmentDistance2(x, z, s.ax, s.az, s.bx, s.bz)) - s.half);
    }
    return best;
  }
  const raw = new DataView(buffer);
  for (const {id, x, z} of stems) {
    const o = id * world.meta.trees.stride;
    const before = nearest(raw.getInt16(o, true) / 10, raw.getInt16(o + 2, true) / 10);
    assert(nearest(x, z) + 1e-8 >= before, 'Moved closer to a carriageway at stem ' + id);
  }
}

function report(look, stems, meshes, renderedStems, namedStatus) {
  const grid = new TriangleGrid();
  for (const mesh of meshes) grid.add(mesh);
  const results = stems.map((stem) => {
    const { distance, mesh } = grid.nearest(stem.x, stem.z);
    return {
      ...stem,
      mesh,
      rootClearance: distance - stem.rootRadius,
      trunkClearance: distance - stem.trunkEnvelopeRadius,
      soilClearance: stem.soilRadius === null ? null : distance - stem.soilRadius,
    };
  });
  const planted = results.filter((stem) => stem.planted);
  const stationary = results.filter((stem) => !stem.planted);
  const moved = results.filter((stem) => stem.moved);
  const wells = results.filter(({ well }) => well !== null);
  const invalidWells = results.filter(({ well }) => well === 'outside-area');
  const round = (value) => value === null ? null : Number(value.toFixed(6));
  const display = (stem) => ({
    ...stem,
    rootClearance: round(stem.rootClearance),
    trunkClearance: round(stem.trunkClearance),
    soilClearance: round(stem.soilClearance),
  });
  const summarize = (sites, measure, violates) => {
    const sorted = sites.slice().sort((a, b) => a[measure] - b[measure] || a.id - b.id);
    const offending = sorted.filter((stem) => violates(stem[measure]));
    return {
      checked: sites.length,
      worst: sorted.length ? display(sorted[0]) : null,
      overlaps: sorted.filter((stem) => stem[measure] <= 0).length,
      offenderCount: offending.length,
      offending: offending.map(({ id }) => id),
    };
  };
  const movedMargin = summarize(moved, 'trunkClearance', (gap) => gap < MARGIN);
  const root = summarize(planted, 'rootClearance', (gap) => gap <= 0);
  const rootAndLean = summarize(planted, 'trunkClearance', (gap) => gap <= 0);
  const soil = summarize(wells, 'soilClearance', (gap) => gap <= 0);
  const stationaryRoot = summarize(stationary, 'rootClearance', (gap) => gap <= 0);
  const stationaryLean = summarize(stationary, 'trunkClearance', (gap) => gap <= 0);
  const named = results.find(({ id }) => id === NAMED_STEM);
  const offenderIds = new Set([
    ...movedMargin.offending, ...rootAndLean.offending, ...soil.offending, ...stationaryLean.offending,
  ]);
  console.log(JSON.stringify({
    look,
    triangles: grid.triangles,
    renderedStems,
    auditedStems: planted.length,
    unalteredStemsWithoutWells: stationary.length,
    movedStems: moved.length,
    plantingWells: wells.length,
    stationaryWells: wells.length - wells.filter(({ moved }) => moved).length,
    apronHoleWells: wells.filter(({ well }) => well === 'apron-hole').length,
    movedMargin: { minimum: MARGIN, ...movedMargin },
    root,
    rootAndLean,
    soil,
    stationary: { root: stationaryRoot, rootAndLean: stationaryLean },
    named15642: named ? display(named) : { id: NAMED_STEM, status: namedStatus },
    offending: results.filter(({ id }) => offenderIds.has(id)).sort((a, b) => a.id - b.id).map(display),
    invalidWells: invalidWells.map(({ id }) => id),
  }));
  if (offenderIds.size || invalidWells.length) process.exitCode = 1;
}

const target = path.resolve(process.argv[2] ?? fileURLToPath(new URL('../..', import.meta.url)));
const data = fs.existsSync(path.join(target, 'public/data/world.json')) ? path.join(target, 'public/data') : target;
const worldFile = path.basename(data) === 'world.json' ? data : path.join(data, 'world.json');
const world = JSON.parse(fs.readFileSync(worldFile, 'utf8'));
const read = ({ file }) => Uint8Array.from(fs.readFileSync(path.join(path.dirname(worldFile), file))).buffer;
const heightAt = makeHeightAt(new Grid(world.meta.terrain, read(world.meta.terrain)), new Grid(world.meta.far, read(world.meta.far)));
fitFoundations(world, heightAt);
const trees = read(world.meta.trees);
const renderedStems = renderableTrees(world, trees).byteLength / world.meta.trees.stride;
const stems = auditedStems(world, trees);
assert.equal(stems.length, renderedStems, 'Audited stems differ from the rendered survey count');
verifyVergeDirection(world, trees, stems.filter(({ moved }) => moved));
const namedStatus = 'dropped';
const material = new THREE.MeshStandardMaterial();
material.userData.realMaterial = true;
const context = (world, quality = 'low') => ({
  world, heightAt, quality, scene: new THREE.Scene(), palette: PALETTE,
  real: { materials: { get: () => material } },
  addCollider() {},
});

for (const [look, build] of [['classic', createRoads], ['realm', createRealmRoadsP2]]) {
  const ctx = context(world);
  const roads = build(ctx, { path: null });
  const bridges = ctx.scene.getObjectByName('bridge-superstructures');
  report(look, stems, [roads, bridges].filter(Boolean), renderedStems, namedStatus);
}

// A well may be seated on a parking or plaza fill. Keep road and walk
// ribbons, including apron triangles with their mapped holes, in the audit.
const isolated = { ...world, areas: world.areas.filter((a) => !isPlantingArea(a)), treeWells: [] };
const roadNames = new Set(['real-roads-asphalt', 'real-sidewalks', 'real-brick-plazas', 'real-dirt-tracks']);
for (const quality of ['low', 'medium', 'high']) {
  const normal = context(world, quality);
  const roadsOnly = context(isolated, quality);
  // Removing the area fills isolates the ribbons even where both use the
  // same batch. This also restores some walks hidden by normal plaza trim.
  const { group } = createRealRoads(roadsOnly);
  const meshes = group.children.filter((mesh) => roadNames.has(mesh.name));
  // The intact scene keeps parking/plaza perimeter curbs and the original
  // mouth and plaza trimming on street and walk curbs.
  createRealRoads(normal);
  const curbs = normal.scene.getObjectByName('real-curbs');
  assert(curbs, 'Missing Real curbs');
  meshes.push(curbs);
  const bridges = normal.scene.getObjectByName('bridge-superstructures');
  if (bridges) meshes.push(bridges);
  report('real-' + quality, stems, meshes, renderedStems, namedStatus);
}
