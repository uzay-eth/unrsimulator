// Lane T5 (ground and nature) entry point matching docs/real/CONTRACT.md.
// Synchronous named export `register(ctx)` returning ground, roads/water/furniture,
// and 3-LOD tree builders (plus heritage lamp posts if T6 does not override createLamps).
import { createRealTerrain } from './terrain.js';
import { createRealRoads } from './roads.js';
import { createRealWater } from './water.js';
import { createRealTrees } from './trees.js';
import { createRealStreetFurniture, createRealLamps } from './furniture.js';

export function register(ctx) {
  if (ctx.real) ctx.real.createGroundLamps = createRealLamps;
  return {
    createTerrain() {
      return createRealTerrain(ctx);
    },
    createRoadsAndWater() {
      createRealRoads(ctx);
      return createRealWater(ctx);
    },
    createTrees(treesBuf) {
      createRealStreetFurniture(ctx, treesBuf);
      return createRealTrees(ctx, treesBuf);
    },
    createLamps() {
      return createRealLamps(ctx);
    },
  };
}
