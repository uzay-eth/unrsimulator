// Deterministic campus placements for all 5 Wave 3C Christmas easter eggs.
// Pure coordinate resolution against world.json so unit tests and runtime agree to the millimeter.
import * as THREE from 'three';
import { analyzeFootprint, buildingHeights, ensureCCW, polygonCentroid } from '../landmarks/lib.js';

const QUAD_AREA_ID = 'w354410223';
const MORRILL_ID = 'w354410145';
const LAKE_AREA_ID = 'r3750573';

// Verified clear lakeside knoll overlooking the quiet SE cove of Manzanita Lake
// (6.2 m outside shoreline boulders/water, 23.8 m from Clark Admin, 10.9 m from footway, 9.8 m from trees, 53 m from Hector).
const SNOWMAN_WORLD = [54.4, 635.9];

function findArea(world, id, nameLower) {
  const areas = Array.isArray(world?.areas) ? world.areas : [];
  return areas.find((a) => a.id === id)
    || areas.find((a) => a.name && a.name.toLowerCase() === nameLower)
    || null;
}

function findBuilding(world, id, nameLower) {
  const buildings = Array.isArray(world?.buildings) ? world.buildings : [];
  return buildings.find((b) => b.id === id)
    || buildings.find((b) => b.name && b.name.toLowerCase() === nameLower)
    || null;
}

/**
 * Compute Morrill Hall's exact upper flat mansard roof deck elevation.
 * Matches src/real/landmarks/a/morrill-hall.js & addBatteredMansard() in arch.js:
 *   mansardTop = lidar ? h.eave - 1.55 : h.eave + mansardH
 *   upper cornice deck cap top = mansardTop + 0.22  (34.42 m on lidar Morrill Hall w354410145).
 */
export function morrillRoofDeckY(morrill) {
  if (!morrill) return 34.42;
  const h = buildingHeights(morrill, { wallH: 13.4, roofH: 11.0 });
  const lidar = morrill.h === 'lidar';
  const mansardH = lidar ? 4.25 : Math.min(4.4, Math.max(3.6, (h.top - h.eave) * 0.45));
  const mansardTop = lidar ? h.eave - 1.55 : h.eave + mansardH;
  return +(mansardTop + 0.22).toFixed(3);
}

/** Optional downward raycast against Morrill Hall landmark meshes so classic/real skins sit flush. */
function raycastRoofY(landmarkObjects, x, z, minY, maxY) {
  if (!Array.isArray(landmarkObjects) || !landmarkObjects.length) return null;
  const morrillObj = landmarkObjects.find((o) => o && (o.name === 'landmark:morrill-hall' || o.name === 'morrill-hall' || o.name === 't3a_historic_core'));
  const targets = morrillObj ? [morrillObj] : landmarkObjects;
  const ray = new THREE.Raycaster(new THREE.Vector3(x, maxY + 6, z), new THREE.Vector3(0, -1, 0), 0, (maxY + 6) - minY);
  const hits = ray.intersectObjects(targets, true);
  for (const h of hits) {
    if (Number.isFinite(h.point?.y) && h.point.y >= minY && h.point.y <= maxY) {
      return h.point.y;
    }
  }
  return null;
}

/**
 * Resolve exact world coordinates, rotations, and colliders for all physical xmas easter eggs.
 * @param {object} world       parsed world.json
 * @param {object} [opts]      { heightAt(x,z), landmarkObjects, skin }
 */
export function resolveXmasPlacements(world, opts = {}) {
  const heightAt = typeof opts.heightAt === 'function' ? opts.heightAt : () => 18.2;

  // 1. Holiday Tree & String Lights — open southern central lawn on The Quad (38 m south of spawn, 15+ m clear of snow forts/targets)
  const quadArea = findArea(world, QUAD_AREA_ID, 'the quad');
  const qFrame = quadArea?.ring?.length >= 3 ? analyzeFootprint(quadArea.ring, [0.21, 0.98]) : null;
  const [treeX, treeZ] = qFrame ? qFrame.toWorld(0, 38.0) : [147.63, 544.46];
  const treeY = heightAt(treeX, treeZ);
  const treeRotY = qFrame ? qFrame.rotY : 0.2055;

  // 2. Scarfed Snowman — quiet scenic knoll overlooking Manzanita Lake's SE cove
  const lakeArea = findArea(world, LAKE_AREA_ID, 'manzanita lake');
  const [snowX, snowZ] = SNOWMAN_WORLD;
  const snowY = heightAt(snowX, snowZ);
  let snowRotY = -1.22; // face WNW toward lake
  if (lakeArea?.ring?.length >= 3) {
    const [lcx, lcz] = polygonCentroid(ensureCCW(lakeArea.ring));
    snowRotY = Math.atan2(lcx - snowX, lcz - snowZ);
  }

  // 3. Hidden Holiday Gift Box — tucked beside the historic SW Quad Granite Memorial Bench Alcove
  //    (~68 m from spawn, ~13 m west of Clara, 9.5 m outside Morrill Hall veranda, clear of walkways & trees)
  const [giftX, giftZ] = qFrame ? qFrame.toWorld(-13.0, qFrame.hd - 6.0) : [140.81, 575.44];
  const giftY = heightAt(giftX, giftZ);
  const giftRotY = (qFrame ? qFrame.rotY : 0.2055) + 0.42;

  // 4. Rooftop Reindeer — Morrill Hall's upper flat mansard roof deck (west wing, tucked behind parapet)
  const morrill = findBuilding(world, MORRILL_ID, 'morrill hall');
  const mFrame = morrill?.fp?.length >= 3 ? analyzeFootprint(morrill.fp, [0.21, 0.98]) : null;
  const [reinX, reinZ] = mFrame ? mFrame.toWorld(-6.2, 2.0) : [152.63, 597.08];
  const formulaDeckY = morrillRoofDeckY(morrill);
  const minRoof = (morrill?.base ?? 18) + 6;
  const maxRoof = (morrill?.top ?? 43) + 0.5;
  const hitY = opts.landmarkObjects ? raycastRoofY(opts.landmarkObjects, reinX, reinZ, minRoof, maxRoof) : null;
  const reinY = hitY != null ? hitY : formulaDeckY;
  // Face NNE looking out over the Quad toward the Holiday Tree
  const reinRotY = (mFrame ? mFrame.rotY : 0.2127) + Math.PI + 0.48;

  const r3 = (v) => +Number(v).toFixed(3);
  return {
    tree: {
      x: r3(treeX),
      y: r3(treeY),
      z: r3(treeZ),
      rotY: r3(treeRotY),
      height: 6.2,
      collider: { type: 'cyl', x: r3(treeX), z: r3(treeZ), r: 0.65, y0: r3(treeY - 0.5), y1: r3(treeY + 3.2) },
    },
    snowman: {
      x: r3(snowX),
      y: r3(snowY),
      z: r3(snowZ),
      rotY: r3(snowRotY),
      collider: { type: 'cyl', x: r3(snowX), z: r3(snowZ), r: 0.55, y0: r3(snowY - 0.5), y1: r3(snowY + 1.8) },
    },
    gift: {
      x: r3(giftX),
      y: r3(giftY),
      z: r3(giftZ),
      rotY: r3(giftRotY),
      interactRadius: 2.6,
    },
    reindeer: {
      x: r3(reinX),
      y: r3(reinY),
      z: r3(reinZ),
      rotY: r3(reinRotY),
      buildingId: morrill?.id || MORRILL_ID,
      discoverRadius: 26.0,
    },
    npc: {
      name: 'Clara',
      landmark: 'Morrill Hall',
    },
  };
}
