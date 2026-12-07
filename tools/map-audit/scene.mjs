// Load the requested revision's production builders without WebGL or image downloads.
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

export async function loadMap(root) {
  const read = (file) => fs.readFileSync(path.join(root, 'public/data', file));
  const bytes = (file) => Uint8Array.from(read(file)).buffer;
  const world = JSON.parse(read('world.json'));
  const data = await import(path.join(root, 'src/world/data.js'));
  const terrain = new data.Grid(world.meta.terrain, bytes('terrain.bin'));
  const far = new data.Grid(world.meta.far, bytes('far.bin'));
  const heightAt = data.makeHeightAt(terrain, far);
  // Exercise the production loader, including its exact treatment of the tree records.
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = async (url) => new Response(read(path.basename(url)));
  let loaded;
  try {
    loaded = await data.loadWorld(() => {});
  } finally {
    globalThis.fetch = fetchOriginal;
  }
  const { createRealRoads } = await import(path.join(root, 'src/real/ground/roads.js'));
  const material = new THREE.MeshStandardMaterial();
  material.userData.realMaterial = true;
  const ctx = {
    world: loaded.world,
    heightAt,
    quality: 'high',
    scene: new THREE.Scene(),
    real: { materials: { get: () => material } },
  };
  const { group } = createRealRoads(ctx);
  const furniture = await import(path.join(root, 'src/real/ground/furniture.js'));
  return {
    world: loaded.world,
    terrain,
    heightAt,
    group,
    scene: ctx.scene,
    trees: loaded.treesBuf,
    furniture,
  };
}
