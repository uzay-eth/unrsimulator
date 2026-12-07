import { ShapeUtils, Vector2 } from 'three';
import { drapeSurface } from './drape.js';

// Fill only the ground left between the three mapped corridors. The same mask
// used for roads cuts the apron flush to their actual edges in each look.
export function appendCurbAprons(world, heightAt, trim, pos, idx, lift, vertex) {
  for (const { ring, holes = [] } of world.sidewalkAprons ?? []) {
    const project = (points) => points.map(([x, z]) => new Vector2(x, -z));
    const xyz = [],
      triangles = ShapeUtils.triangulateShape(project(ring), holes.map(project)).flat();
    for (const [x, z] of [ring, ...holes].flat()) xyz.push(x, heightAt(x, z) + lift, z);
    trim(xyz, triangles, 0, [], null);
    drapeSurface(xyz, triangles, 0, 0, heightAt, lift, []);
    const offset = pos.length / 3;
    for (let i = 0; i < xyz.length; i += 3) {
      pos.push(xyz[i], xyz[i + 1], xyz[i + 2]);
      vertex(xyz[i], xyz[i + 2]);
    }
    for (const i of triangles) idx.push(offset + i);
  }
}
