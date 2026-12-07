// Usage: node tools/map-audit/audit.mjs <checkout> <output.json>
import fs from 'node:fs';
import path from 'node:path';
import { loadMap } from './scene.mjs';
import { inspectWalkJoins, SurfaceIndex } from './surfaces.mjs';
import { inspectWells } from './wells.mjs';
import { inspectDecks, inspectRoofs } from './structures.mjs';
import { placementSurface } from '../../src/world/placement.js';
import { inside } from '../../src/world/roads.js';

const [root, output] = process.argv.slice(2);
if (!root || !output) throw new Error('Expected checkout and output JSON paths');
const { world, terrain, heightAt, group, scene, trees, furniture } = await loadMap(path.resolve(root));
const bins = Object.fromEntries(
  ['unsupported', 'obstructions', 'walks', 'terrain', 'buildings', 'overlap'].map((k) => [k, new Map()]),
);
const limits = world.meta.bounds;
const round = (v) => Math.round(v * 100) / 100;
function record(kind, key, x, z, value, detail) {
  if (x < limits.minX || x > limits.maxX || z < limits.minZ || z > limits.maxZ) return;
  const prev = bins[kind].get(key);
  if (!prev || prev.value < value)
    bins[kind].set(key, { id: key, x: round(x), z: round(z), value: round(value), detail });
}
const tile = (x, z) => Math.floor(x / 16) + ',' + Math.floor(z / 16);
const mappedSurface = placementSurface(world);
const paving = group.children.filter((mesh) =>
  ['real-roads-asphalt', 'real-sidewalks', 'real-brick-plazas', 'real-dirt-tracks'].includes(mesh.name),
);
const renderedPaving = new SurfaceIndex(paving);
function cover(x, z) {
  const mapped = mappedSurface(x, z);
  if (mapped) return mapped.kind + ' ' + mapped.id;
  const ground = heightAt(x, z);
  if (renderedPaving.heights(x, z).some((y) => Math.abs(y - ground) < 0.65)) return 'rendered paving';
  return null;
}
const planted = inspectWells(world, scene.getObjectByName('tree-wells'), renderedPaving);
const view = new DataView(trees);
for (let i = 0; i < view.byteLength; i += world.meta.trees.stride) {
  const x = view.getInt16(i, true) / 10,
    z = view.getInt16(i + 2, true) / 10;
  const f = cover(x, z);
  if (planted.has(x + ',' + z) && ['paved', 'parking'].includes(mappedSurface(x, z)?.kind)) continue;
  if (f)
    record(
      'obstructions',
      'tree ' + x + ',' + z,
      x,
      z,
      view.getUint8(i + 4) * 0.25,
      'tree on ' + f,
    );
}
// With an empty LiDAR buffer the realm builder emits only its authored planting
// row. Its CPU placement callback runs before any canvas or WebGL texture work.
const { createRealmTreesEnhanced } = await import(path.resolve(root, 'src/realm/p2/ground-trees.js'));
const measuredElms = Symbol('captured realm stems');
try {
  createRealmTreesEnhanced({ world, heightAt }, {}, new ArrayBuffer(0), ({ n, X, Z, Hh }) => {
    for (let i = 0; i < n; i++) {
      const f = cover(X[i], Z[i]);
      if (f) record('obstructions', 'realm elm ' + i, X[i], Z[i], Hh[i], 'realm planted elm on ' + f);
    }
    throw measuredElms;
  });
} catch (error) {
  if (error !== measuredElms) throw error;
}
const placed = furniture.computeFurniturePlacements(world, trees);
placed.lamps = furniture.computeLampPlacements(world, trees);
for (const [type, list] of Object.entries(placed)) {
  for (const { x, z } of list) {
    const f = cover(x, z);
    if (f)
      record(
        'obstructions',
        type + ' ' + round(x) + ',' + round(z),
        x,
        z,
        1,
        type + ' on ' + f,
      );
  }
}

// Rasterize the actual merged ground mesh. Interior samples exclude coincident shared edges.
// Use one witness (greatest error) per 16 m tile per class to avoid counting triangulation density.
const width = Math.ceil(limits.maxX - limits.minX);
const levels = new Float32Array(width * Math.ceil(limits.maxZ - limits.minZ)).fill(NaN);
const owners = new Uint8Array(levels.length);
for (const [materialIndex, mesh] of group.children.entries()) {
  if (
    ![
      'real-roads-asphalt',
      'real-sidewalks',
      'real-brick-plazas',
      'real-turf-pitches',
      'real-running-track',
      'real-dirt-tracks',
      'real-rail',
    ].includes(mesh.name)
  )
    continue;
  const p = mesh.geometry.attributes.position.array,
    ix = mesh.geometry.index.array;
  for (let i = 0; i < ix.length; i += 3) {
    const a = 3 * ix[i],
      b = 3 * ix[i + 1],
      c = 3 * ix[i + 2];
    const ax = p[a],
      az = p[a + 2],
      dx = p[b] - ax,
      dz = p[b + 2] - az,
      ex = p[c] - ax,
      ez = p[c + 2] - az;
    const det = dx * ez - dz * ex;
    if (Math.abs(det) < 0.0001) continue;
    const xmin = Math.max(limits.minX, Math.floor(Math.min(ax, p[b], p[c]))),
      xmax = Math.min(limits.maxX, Math.ceil(Math.max(ax, p[b], p[c])));
    const zmin = Math.max(limits.minZ, Math.floor(Math.min(az, p[b + 2], p[c + 2]))),
      zmax = Math.min(limits.maxZ, Math.ceil(Math.max(az, p[b + 2], p[c + 2])));
    for (let row = zmin; row < zmax; row++)
      for (let col = xmin; col < xmax; col++) {
        const x = col + 0.37,
          z = row + 0.53,
          u = ((x - ax) * ez - (z - az) * ex) / det,
          v = (dx * (z - az) - dz * (x - ax)) / det;
        if (u <= 0.00001 || v <= 0.00001 || u + v >= 0.99999) continue;
        const y = p[a + 1] + u * (p[b + 1] - p[a + 1]) + v * (p[c + 1] - p[a + 1]),
          gap = y - heightAt(x, z);
        const k = (row - limits.minZ) * width + col - limits.minX;
        if (gap > 0.65) record('unsupported', tile(x, z), x, z, gap, mesh.name + ' above bare earth');
        if (mesh.name === 'real-sidewalks' && gap < -0.025)
          record('walks', tile(x, z), x, z, -gap, 'walk surface buried');
        if (gap >= 0 && Math.abs(y - levels[k]) < 0.012)
          record('overlap', tile(x, z), x, z, 1, group.children[owners[k]].name + ' / ' + mesh.name);
        levels[k] = y;
        owners[k] = materialIndex;
      }
  }
}
inspectWalkJoins(world, group, heightAt, record);
inspectDecks(world, scene, group, heightAt, record);
await inspectRoofs(path.resolve(root), world, heightAt, record);
for (let j = 1; j < terrain.nz - 1; j++)
  for (let i = 1; i < terrain.nx - 1; i++) {
    const k = j * terrain.nx + i,
      h = terrain.h,
      n = terrain.nx;
    const smooth =
      (h[k - n - 1] +
        2 * h[k - n] +
        h[k - n + 1] +
        2 * h[k - 1] +
        2 * h[k + 1] +
        h[k + n - 1] +
        2 * h[k + n] +
        h[k + n + 1]) /
      12;
    const error = h[k] - smooth;
    if (Math.abs(error) > 0.65) {
      const x = terrain.x0 + i * terrain.cell,
        z = terrain.z0 + j * terrain.cell;
      record('terrain', tile(x, z), x, z, Math.abs(error), error > 0 ? 'local peak' : 'local hollow');
    }
  }
for (const b of world.buildings) {
  for (const ring of [b.fp, ...(b.holes || [])])
    for (let i = 0; i < ring.length; i++) {
      const [x, z] = ring[i],
        [a, c] = ring[(i + 1) % ring.length],
        n = Math.max(1, Math.ceil(Math.hypot(a - x, c - z)));
      for (let j = 0; j < n; j++) {
        const px = x + ((a - x) * j) / n,
          pz = z + ((c - z) * j) / n,
          h = heightAt(px, pz);
        const air = (b.foundationBottom ?? b.base - 1) - h;
        if (air > 0.25) record('buildings', b.id, px, pz, air, 'wall bottom above terrain');
        if (h > b.eave - 1.5)
          record('buildings', b.id, px, pz, h - b.eave + 1.5, 'less than 1.5 m exposed to eave');
      }
    }
}
const findings = {};
for (const [kind, m] of Object.entries(bins)) {
  findings[kind] = [...m.values()].sort((a, b) => b.value - a.value || a.id.localeCompare(b.id));
  for (const f of findings[kind]) {
    let best = Infinity;
    for (const p of world.places) {
      const d = (p.x - f.x) ** 2 + (p.z - f.z) ** 2;
      if (d < best) {
        best = d;
        f.nearest = p.name;
      }
    }
    f.campus = inside(world.meta.campus, f.x, f.z);
  }
}
const counts = Object.fromEntries(Object.entries(findings).map(([k, v]) => [k, v.length]));
// One finding per line makes map changes reviewable in a normal Git diff.
const groups = Object.entries(findings).map(
  ([key, rows]) =>
    '    ' +
    JSON.stringify(key) +
    ': [' +
    (rows.length ? '\n      ' + rows.map((row) => JSON.stringify(row)).join(',\n      ') + '\n    ' : '') +
    ']',
);
fs.writeFileSync(
  output,
  '{\n  "counts": ' + JSON.stringify(counts) + ',\n  "findings": {\n' + groups.join(',\n') + '\n  }\n}\n',
);
console.log(JSON.stringify(counts));
