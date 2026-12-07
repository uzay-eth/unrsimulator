// Usage: node tools/map-audit/well-rims.mjs [checkout-root] [--rotated] [--dense]
// Replays each look's road builder and compares the rendered soil-well height at
// 16 points on 0.86 of every well radius (the edging band) with its support: the
// higher of the local terrain and the paving directly under the point (issue #145).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

export const RIM_FRACTION = 0.86;
export const LIMIT = 0.15;
// Radii of the dense stress probe, across the edging band.
const DENSE_RADII = [0.86, 0.9, 0.94, 0.97];
// Paving more than this above the terrain is a deck or a stair flight overhead, not support.
const OVERHEAD = 1.5;
const REAL_PAVING = ['real-roads-asphalt', 'real-sidewalks', 'real-brick-plazas', 'real-plaza-stone-bands', 'real-road-markings-white'];

// Split the shared well mesh back into its wells: each is either one planar
// triangle (three new vertices) or a fan of triangles round a centre vertex,
// emitted in world.treeWells order. Returns per-well triangle lists.
function wellTriangles(mesh, count) {
  const p = mesh.geometry.attributes.position.array;
  const ix = mesh.geometry.index.array;
  const out = [];
  let last = -1;
  for (let t = 0; t < ix.length; t += 3) {
    const v = [ix[t], ix[t + 1], ix[t + 2]];
    // Wells never share vertices: a triangle above every index seen so far opens the next well.
    if (Math.min(...v) > last) out.push([]);
    last = Math.max(last, ...v);
    out[out.length - 1].push(v.map((k) => [p[3 * k], p[3 * k + 1], p[3 * k + 2]]));
  }
  assert.equal(out.length, count, 'Well mesh does not split into one group per well');
  return out;
}

function heightOn(triangles, x, z) {
  let best = null;
  for (const [a, b, c] of triangles) {
    const ux = b[0] - a[0], uz = b[2] - a[2], vx = c[0] - a[0], vz = c[2] - a[2];
    const det = ux * vz - uz * vx;
    if (Math.abs(det) < 1e-12) continue;
    const u = ((x - a[0]) * vz - (z - a[2]) * vx) / det;
    const v = (ux * (z - a[2]) - uz * (x - a[0])) / det;
    if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
    const y = a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1]);
    if (best === null || y > best) best = y;
  }
  return best;
}

// The issue's method is { name: 'spec' }. 'rotated' turns the 16 samples half a
// step (between the fallback's vertices); 'dense' takes 128 samples over the band.
export const PROBES = {
  spec: { phase: 0, dense: 1 },
  rotated: { phase: Math.PI / 16, dense: 1 },
  dense: { phase: 0, dense: 8 },
};

export async function wellRims(root, probes = ['spec']) {
  const read = (file) => fs.readFileSync(path.join(root, 'public/data', file));
  const world = JSON.parse(read('world.json'));
  const { Grid, makeHeightAt } = await import(path.join(root, 'src/world/data.js'));
  const grid = (name) => new Grid(world.meta[name], Uint8Array.from(read(world.meta[name].file ?? name + '.bin')).buffer);
  const heightAt = makeHeightAt(grid('terrain'), grid('far'));
  const { renderableTrees } = await import(path.join(root, 'src/world/placement.js'));
  renderableTrees(world, Uint8Array.from(read(world.meta.trees.file)).buffer);
  const { PALETTE } = await import(path.join(root, 'src/atmosphere/palette.js'));
  const { createRoads } = await import(path.join(root, 'src/world/roads.js'));
  const { createRealmRoadsP2 } = await import(path.join(root, 'src/realm/p2/environment.js'));
  const { createRealRoads } = await import(path.join(root, 'src/real/ground/roads.js'));
  const { SurfaceIndex } = await import(path.join(root, 'tools/map-audit/surfaces.mjs'));
  const material = new THREE.MeshStandardMaterial();
  material.userData.realMaterial = true;
  const builds = [
    ['classic', 'low', (ctx) => [createRoads(ctx, { path: null })]],
    ['realm', 'low', (ctx) => [createRealmRoadsP2(ctx, { path: null })]],
    ...['low', 'medium', 'high'].map((q) => ['real-' + q, q,
      (ctx) => createRealRoads(ctx).group.children.filter((m) => REAL_PAVING.includes(m.name))]),
  ];
  const round = (v) => Number(v.toFixed(3));
  const results = [];
  for (const [look, quality, build] of builds) {
    const ctx = {
      world, heightAt, quality, scene: new THREE.Scene(), palette: PALETTE,
      real: { materials: { get: () => material } }, addCollider() {},
    };
    const paving = new SurfaceIndex(build(ctx));
    const mesh = ctx.scene.getObjectByName('tree-wells');
    assert(mesh, look + ': no tree-wells mesh');
    const groups = wellTriangles(mesh, world.treeWells.length);
    for (const probe of probes) {
      const { phase, dense } = PROBES[probe];
      const wells = world.treeWells.map((w, i) => {
        let above = -Infinity, below = Infinity;
        for (let k = 0; k < 16 * dense; k++) {
          const fraction = dense > 1 ? DENSE_RADII[k % DENSE_RADII.length] : RIM_FRACTION;
          const angle = (Math.PI * k) / (8 * dense) + phase;
          const x = w.x + fraction * w.radius * Math.cos(angle);
          const z = w.z + fraction * w.radius * Math.sin(angle);
          const ground = heightAt(x, z);
          const support = Math.max(ground, ...paving.heights(x, z).filter((y) => y < ground + OVERHEAD));
          const soil = heightOn(groups[i], x, z);
          assert(soil !== null, look + ': no soil under rim sample at ' + [w.x, w.z]);
          above = Math.max(above, soil - support);
          below = Math.min(below, soil - support);
        }
        return { x: w.x, z: w.z, radius: w.radius, triangles: groups[i].length, above, below };
      });
      const show = (w, key) => ({ x: w.x, z: w.z, radius: round(w.radius), gap: round(w[key]), triangles: w.triangles });
      const byAbove = wells.slice().sort((a, b) => b.above - a.above);
      const byBelow = wells.slice().sort((a, b) => a.below - b.below);
      results.push({
        look,
        probe,
        wells: wells.length,
        wellTriangles: mesh.geometry.index.count / 3,
        draped: wells.filter((w) => w.triangles > 1).length,
        above: wells.filter((w) => w.above > LIMIT).length,
        below: wells.filter((w) => w.below < -LIMIT).length,
        maxAbove: round(byAbove[0].above),
        maxBelow: round(byBelow[0].below),
        worstAbove: byAbove.slice(0, 5).map((w) => show(w, 'above')),
        worstBelow: byBelow.slice(0, 5).map((w) => show(w, 'below')),
      });
    }
  }
  return results;
}

// node tools/map-audit/well-rims.mjs [checkout-root] [--rotated] [--dense]
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const root = path.resolve(args.find((a) => !a.startsWith('--')) ?? fileURLToPath(new URL('../..', import.meta.url)));
  const probes = ['spec', ...['rotated', 'dense'].filter((p) => args.includes('--' + p))];
  const results = await wellRims(root, probes);
  for (const r of results) console.log(JSON.stringify(r));
  // Only the issue's own method gates; the stress probes are reported.
  if (results.some((r) => r.probe === 'spec' && (r.above || r.below))) process.exitCode = 1;
}
