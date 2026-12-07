// Metric witnesses from the fitted Great Basin view. Run against either checkout.
import path from 'node:path';
import { loadMap } from './scene.mjs';
import { SurfaceIndex } from './surfaces.mjs';
const root = process.argv[2] || '.';
const { world, heightAt, group, scene, trees } = await loadMap(path.resolve(root));
const surfaces = new SurfaceIndex(group.children.filter((m) => m.name === 'real-sidewalks'));
const mesh = scene.getObjectByName('bridge-superstructures');
const bridge = mesh ? new SurfaceIndex([mesh]) : surfaces;
const under = [-111.32, 407.56],
  walk = [-99.3, 412.2];
const gap = (xs, p) =>
  [...new Set(xs.heights(...p).map((y) => +(y - heightAt(...p)).toFixed(3)))].sort((a, b) => a - b);
const stems = [];
const view = new DataView(trees);
for (let o = 0; o < view.byteLength; o += world.meta.trees.stride) {
  const x = view.getInt16(o, true) / 10,
    z = view.getInt16(o + 2, true) / 10;
  if (Math.hypot(x + 105.5, z - 408.5) < 0.01 || Math.hypot(x + 102.5, z - 408.5) < 0.01) stems.push([x, z]);
}
console.log(
  JSON.stringify({
    crossing: under,
    heightsAboveRoadDatum: gap(bridge, under),
    walk,
    walkHeightsAboveGround: gap(surfaces, walk),
    picturedRoadTrunks: stems,
  }),
);
