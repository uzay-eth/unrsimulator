// Count all triangles submitted by the Real road builder, including the separately batched bridges.
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
const root = path.resolve(process.argv[2] ?? '.');
const quality = process.argv[3] ?? 'low';
const read = (file) => fs.readFileSync(path.join(root, 'public/data', file));
const world = JSON.parse(read('world.json'));
const { Grid, makeHeightAt } = await import(path.join(root, 'src/world/data.js'));
const grid = (name) => new Grid(world.meta[name], Uint8Array.from(read(name + '.bin')).buffer);
if (world.treeSites) {
  const { renderableTrees } = await import(path.join(root, 'src/world/placement.js'));
  renderableTrees(world, Uint8Array.from(read(world.meta.trees.file)).buffer);
}
const heightAt = makeHeightAt(grid('terrain'), grid('far'));
const { createRealRoads } = await import(path.join(root, 'src/real/ground/roads.js'));
const scene = new THREE.Scene();
const material = new THREE.MeshStandardMaterial();
material.userData.realMaterial = true;
const start = performance.now();
createRealRoads({ world, heightAt, quality, scene, real: { materials: { get: () => material } } });
const milliseconds = Math.round(performance.now() - start);
const meshes = {};
scene.traverse(({ name, geometry }) => {
  if (geometry) meshes[name] = (geometry.index?.count ?? geometry.attributes.position.count) / 3;
});
console.log(
  JSON.stringify({
    quality,
    milliseconds,
    drawCalls: Object.keys(meshes).length,
    triangles: Object.values(meshes).reduce((a, b) => a + b, 0),
    meshes,
  }),
);
