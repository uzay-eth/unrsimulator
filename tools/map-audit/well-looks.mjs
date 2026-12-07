// Exercise each look's normal road entry point and the well colliders it creates.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { PALETTE } from '../../src/atmosphere/palette.js';
import { loadWorld, makeHeightAt } from '../../src/world/data.js';
import { placementSurface, trunkRadius } from '../../src/world/placement.js';
import { createRoads } from '../../src/world/roads.js';
import { createRealmRoadsP2 } from '../../src/realm/p2/environment.js';
import { createRealRoads } from '../../src/real/ground/roads.js';
import { SurfaceIndex } from './surfaces.mjs';
import { inspectWells } from './wells.mjs';

const files = new URL('../../public/data/', import.meta.url);
globalThis.fetch = async (url) => new Response(fs.readFileSync(new URL(path.basename(url), files)));
const { world, terrain, far, treesBuf } = await loadWorld(() => {});
const heightAt = makeHeightAt(terrain, far);
const surface = placementSurface(world);
const directions = Array.from({ length: 16 }, (_, i) => [
  Math.cos((i * Math.PI) / 8),
  Math.sin((i * Math.PI) / 8),
]);
const material = new THREE.MeshStandardMaterial();
material.userData.realMaterial = true;

for (const [look, builder] of [
  ['classic', createRoads],
  ['realm', createRealmRoadsP2],
  ['real', createRealRoads],
]) {
  const scene = new THREE.Scene(),
    colliders = [];
  const ctx = {
    world,
    heightAt,
    scene,
    quality: 'low',
    palette: PALETTE,
    real: { materials: { get: () => material } },
    addCollider: (c) => colliders.push(c),
  };
  const roads = builder(ctx, { path: null });
  const mesh = scene.getObjectByName('tree-wells');
  const paving = new SurfaceIndex(
    roads.group
      ? roads.group.children.filter((m) =>
          ['real-sidewalks', 'real-brick-plazas', 'real-roads-asphalt', 'real-dirt-tracks'].includes(m.name),
        )
      : [roads],
  );
  const soil = inspectWells(world, mesh, paving);
  assert.equal(soil.size, world.treeWells.length, look + ' missing rendered soil centres');
  const cylinders = colliders.filter((c) => c.type === 'cyl');
  assert.deepEqual(
    cylinders.map((c) => [c.x, c.z, c.r]),
    world.treeWells.map((w) => [w.x, w.z, w.trunkRadius]),
  );
  const stems = new DataView(treesBuf);
  const obstructing = [];
  for (let o = 0; o < stems.byteLength; o += world.meta.trees.stride) {
    const x = stems.getInt16(o, true) / 10,
      z = stems.getInt16(o + 2, true) / 10;
    // Classic and Realm paint plaza paving onto their terrain. Their road
    // meshes consist solely of ribbons/aprons; there should be no stem hits.
    const planted =
      look === 'real' && soil.has(x + ',' + z) && ['paved', 'parking'].includes(surface(x, z)?.kind);
    const onRoad = (px, pz) => paving.heights(px, pz).some((y) => Math.abs(y - heightAt(px, pz)) < 0.65);
    if (!planted && onRoad(x, z)) obstructing.push([x, z]);
    if (look !== 'real') {
      const r = trunkRadius(stems.getUint8(o + 4), stems.getUint8(o + 5), stems.getUint8(o + 6)) + 0.199;
      if (directions.some(([dx, dz]) => onRoad(x + r * dx, z + r * dz)))
        obstructing.push([x, z, 'trunk margin']);
    }
  }
  console.log(
    JSON.stringify({
      look,
      wellTriangles: mesh.geometry.index.count / 3,
      colliders: cylinders.length,
      renderedSoilCentres: soil.size,
      roadObstructions: obstructing.length,
    }),
  );
  assert.deepEqual(obstructing, []);
}
