// Single clean production entry point for the Direction C ("Sierra Timber & Stone")
// world skin. Dynamically imported by Engine ONLY when ?skin=realm (or VITE_WORLD_SKIN=realm),
// keeping the default classic skin byte-for-byte untouched and zero-overhead.

import { createRealmP2Textures } from './p2/textures.js';
import { createRealmArchMaterial } from './p2/materials.js';
import { createRealmAtmosphereP2 } from './p2/atmosphere.js';
import { createRealmTerrainP2, createRealmRoadsP2, createRealmWaterP2, createRealmTreesP2, createRealmLampsP2, addRealmPropsToBuilder } from './p2/environment.js';
import { createRealmBuildingsP2 } from './p2/buildings.js';
import { createHeroRealmLandmarks } from './p2/landmarks-hero.js';
import { createHallRealmLandmarks } from './p2/landmarks-halls.js';
import { installRealmPeople } from './p2/people.js';

export function createRealmBuilders(ctx) {
  const t0 = performance.now();
  const textures = createRealmP2Textures(ctx.renderer, ctx.quality);
  const archMat = createRealmArchMaterial(textures.archArray);
  const adoptedLamps = [];

  const landmarks = [
    ...createHeroRealmLandmarks(archMat, adoptedLamps),
    ...createHallRealmLandmarks(archMat),
  ];

  const stats = {
    skin: 'realm',
    quality: ctx.quality,
    textures: textures.stats,
    ground: null,
    buildings: null,
    lampsMs: 0,
    propsTris: 0,
    initMs: Math.round(performance.now() - t0),
  };

  if (typeof window !== 'undefined') window.__realmStats = stats;
  stats.people = installRealmPeople(ctx).stats;

  return {
    landmarks,
    createAtmosphere() {
      return createRealmAtmosphereP2(ctx);
    },
    createTerrain() {
      const terrain = createRealmTerrainP2(ctx);
      stats.ground = terrain.groundStats;
      return terrain;
    },
    createRoadsAndWater() {
      createRealmRoadsP2(ctx, textures);
      return createRealmWaterP2(ctx, textures);
    },
    createLamps() {
      const lamps = createRealmLampsP2(ctx, adoptedLamps);
      stats.lampsMs = lamps.buildMs;
      return lamps;
    },
    createBuildings(hidden) {
      const blds = createRealmBuildingsP2(ctx, archMat, hidden, addRealmPropsToBuilder);
      stats.buildings = blds.stats;
      stats.propsTris = blds.stats.propsTris || 0;
      return blds;
    },
    createTrees(treesBuf) {
      return createRealmTreesP2(ctx, textures, treesBuf);
    },
    stats,
  };
}
