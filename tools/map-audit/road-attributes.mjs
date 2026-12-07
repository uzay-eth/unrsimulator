// Every road, walk, plaza, apron, well and bridge mesh of every look: do all vertex attributes cover every vertex with
// finite numbers, and does the index stay inside them (issue #139)? The sidewalk apron and the tree wells append to
// each look's own buffers; one attribute left a vertex short gives garbage on the GPU and no error in the page.
// Run: node tools/map-audit/road-attributes.mjs [--json]
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { PALETTE } from '../../src/atmosphere/palette.js';
import { loadWorld, makeHeightAt } from '../../src/world/data.js';
import { createRoads } from '../../src/world/roads.js';
import { createRealmRoadsP2 } from '../../src/realm/p2/environment.js';
import { createRealRoads } from '../../src/real/ground/roads.js';

export const BUILDS = [
  ['classic', createRoads, 'high'],
  ['realm', createRealmRoadsP2, 'high'],
  ['real-low', createRealRoads, 'low'],
  ['real-medium', createRealRoads, 'medium'],
  ['real-high', createRealRoads, 'high'],
];

// What is wrong with one geometry's buffers, in words; an empty list when nothing is.
export function geometryProblems({ attributes, index }) {
  const problems = [];
  const vertices = attributes.position.count;
  for (const [name, attribute] of Object.entries(attributes)) {
    if (attribute.count !== vertices) problems.push(`${name}: ${attribute.count} entries for ${vertices} vertices`);
    if (!Number.isInteger(attribute.count)) problems.push(`${name}: ${attribute.array.length} values do not fill whole entries of ${attribute.itemSize}`);
    let bad = 0;
    for (const value of attribute.array) if (!Number.isFinite(value)) bad++;
    if (bad) problems.push(`${name}: ${bad} values are not finite`);
  }
  if (index) {
    let out = 0;
    for (const i of index.array) if (!(i >= 0 && i < vertices)) out++;
    if (out) problems.push(`index: ${out} entries outside the vertices`);
    if (index.count % 3) problems.push('index: not a whole number of triangles');
  }
  return problems;
}

export async function inspectRoadAttributes(files = new URL('../../public/data/', import.meta.url)) {
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = async url => new Response(fs.readFileSync(new URL(path.basename(url), files)));
  let loaded;
  try { loaded = await loadWorld(() => {}); } finally { globalThis.fetch = fetchOriginal; }
  const { world, terrain, far } = loaded;
  const heightAt = makeHeightAt(terrain, far);
  const material = new THREE.MeshStandardMaterial();
  material.userData.realMaterial = true;
  const rows = [];
  for (const [look, builder, quality] of BUILDS) {
    const scene = new THREE.Scene();
    const made = builder({
      world, heightAt, scene, quality, palette: PALETTE, real: { materials: { get: () => material } }, addCollider() {},
    }, { path: null });
    const seen = new Set();
    const visit = object => object?.traverse?.(mesh => {
      if (!mesh.geometry || seen.has(mesh)) return;
      seen.add(mesh);
      const { attributes, index } = mesh.geometry;
      const vertices = attributes.position.count;
      const row = {
        look, mesh: mesh.name || '(unnamed)', vertices, triangles: (index ? index.count : vertices) / 3,
        attributes: Object.fromEntries(Object.entries(attributes).map(([name, a]) => [name, a.itemSize])),
        problems: geometryProblems(mesh.geometry),
      };
      rows.push(row);
    });
    // the builders return a mesh or { group }, and add the wells and bridges to the scene themselves
    visit(made?.group ?? made);
    visit(scene);
  }
  return rows;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const rows = await inspectRoadAttributes();
  if (process.argv.includes('--json')) console.log(JSON.stringify(rows));
  else console.table(rows.map(r => ({ look: r.look, mesh: r.mesh, vertices: r.vertices, triangles: r.triangles,
    attributes: Object.entries(r.attributes).map(([k, v]) => k + ':' + v).join(' '), problems: r.problems.join('; ') || 'none' })));
  if (rows.some(r => r.problems.length)) process.exitCode = 1;
}
