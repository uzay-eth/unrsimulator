// Count emitted guard geometry. The old builder placed two posts at each station
// and two rails across every interval, including every grade-seated span.
import fs from 'node:fs';
import * as THREE from 'three';
import { Grid, makeHeightAt } from '../../src/world/data.js';
import { createBridgeStructures } from '../../src/world/bridges.js';
const data = new URL('../../public/data/', import.meta.url);
const world = JSON.parse(fs.readFileSync(new URL('world.json', data)));
const grid = (key) =>
  new Grid(world.meta[key], Uint8Array.from(fs.readFileSync(new URL(world.meta[key].file, data))).buffer);
const rows = [];
createBridgeStructures(
  { world, scene: new THREE.Scene(), heightAt: makeHeightAt(grid('terrain'), grid('far')) },
  (row) => {
    if (row.seated)
      rows.push({
        way: row.id,
        oldPosts: 2 * row.stations,
        oldRails: 2 * (row.stations - 1),
        posts: row.posts,
        rails: row.rails,
      });
  },
);
console.table(rows);
if (rows.length !== 10 || !rows.some(r => r.way === 'w354410881') || rows.some(r => r.posts || r.rails)) {
  throw new Error('Expected all ten grade-seated spans, including Fitzgerald, with zero guard geometry');
}
