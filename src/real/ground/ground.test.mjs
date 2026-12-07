// Automated tests for Lane T5 (ground and nature):
// 1. Proves ALL shipped T5 street furniture AND lamps (using actual Three.js mesh Box3 geometry bounds!)
//    stay strictly clear of hunt spots across 20 season seeds AND maintain full-envelope wall-apron safety
//    with real campus counts > 0 across all 6 prop types.
// 2. Proves late T1 material registration updates T5 direct materials, cloned overlays (including normalScale
//    and map/normalMap removals to null), and terrain splats (restoring neutral normal fallback on null).
// 3. Proves zero T-junction shared-edge mismatches on shipped brick plazas and stadium running track.
// 4. Proves createRealLamps().filterTrees() keeps ctx.real.lampPositionsList synchronized with active posts.
// 5. Proves late texture loads arriving after trees.dispose() dispose incoming textures safely.
// 6. Verifies register(ctx) contract shape and zero third-party runtime URLs / forbidden wordmarks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { buildSpots, DEFAULT_SEED } from '../../../server/hunt/spots.js';
import { createMaterialRegistry } from '../core/materials.js';
import { getGroundMaterial } from './materials.js';
import {
  computeFurniturePlacements,
  computeLampPlacements,
  createRealLamps,
  createRealStreetFurniture,
  getPropEnvelopes,
} from './furniture.js';
import { createRealRoads } from './roads.js';
import { createRealTerrain } from './terrain.js';
import { createRealTrees } from './trees.js';
import { register } from './index.js';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const world = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/world.json'), 'utf8'));
const treesBuf = fs.readFileSync(path.join(ROOT, 'public/data/trees.bin'));

function insidePoly(poly, x, z) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / ((zj - zi) || 1e-12) + xi)) c = !c;
  }
  return c;
}

// Match server/hunt/spots.js WALL_MARGIN = 0.80 m cardinal footprint check
function inServerWallMargin(buildings, x, z) {
  const WALL = 0.80;
  for (const bl of buildings) {
    const fp = bl.fp;
    if (!fp || fp.length < 3) continue;
    if (
      insidePoly(fp, x, z) ||
      insidePoly(fp, x + WALL, z) || insidePoly(fp, x - WALL, z) ||
      insidePoly(fp, x, z + WALL) || insidePoly(fp, x, z - WALL)
    ) return true;
  }
  return false;
}

// Distance from point (px, pz) to an oriented bounding box centered at (cx, cz) with heading rotY
function distToPropOBB(px, pz, cx, cz, rotY, box) {
  const dx = px - cx, dz = pz - cz;
  const c = Math.cos(rotY || 0), s = Math.sin(rotY || 0);
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  const ox = lx < box.minX ? box.minX - lx : lx > box.maxX ? lx - box.maxX : 0;
  const oz = lz < box.minZ ? box.minZ - lz : lz > box.maxZ ? lz - box.maxZ : 0;
  return Math.hypot(ox, oz);
}

// Measure actual shipped Three.js InstancedMesh local XZ Box3 bounds directly from built scene objects
function measureSceneBounds(group, names) {
  const box = new THREE.Box3();
  for (const name of names) {
    const obj = group.getObjectByName(name);
    if (!obj?.geometry) continue;
    obj.geometry.computeBoundingBox();
    box.union(obj.geometry.boundingBox);
  }
  return {
    minX: box.min.x, maxX: box.max.x,
    minZ: box.min.z, maxZ: box.max.z,
    halfW: Math.max(Math.abs(box.min.x), Math.abs(box.max.x)),
    halfD: Math.max(Math.abs(box.min.z), Math.abs(box.max.z)),
  };
}

test('T5 street furniture AND lamps: shipped 3D mesh Box3 envelopes pass wall-apron invariant, campus presence, and 20-seed hunt clearance', () => {
  const reg = createMaterialRegistry(THREE);
  const scene = new THREE.Scene();
  const ctx = { world, heightAt: () => 0, scene, quality: 'high', real: { materials: reg }, camera: { position: new THREE.Vector3() } };
  const furnApi = createRealStreetFurniture(ctx, treesBuf);
  const lampApi = createRealLamps(ctx);

  // Independently measure ACTUAL Three.js geometry Box3 bounds of every shipped mesh (not placement metadata!)
  const realBounds = {
    bench: measureSceneBounds(furnApi.group, ['furniture-bench-wood', 'furniture-bench-iron']),
    bin: measureSceneBounds(furnApi.group, ['furniture-trash-bins', 'furniture-recycle-bins']),
    bikeRack: measureSceneBounds(furnApi.group, ['furniture-bike-racks']),
    sign: measureSceneBounds(furnApi.group, ['furniture-sign-poles', 'furniture-sign-blades']),
    bollard: measureSceneBounds(furnApi.group, ['furniture-bollards']),
    lamp: measureSceneBounds(scene, ['lamp-posts', 'lamp-heads']),
  };
  const declared = getPropEnvelopes();
  for (const kind of Object.keys(realBounds)) {
    assert.ok(realBounds[kind].halfW <= declared[kind].halfW + 1e-4, `${kind} mesh halfW exceeds envelope`);
    assert.ok(realBounds[kind].halfD <= declared[kind].halfD + 1e-4, `${kind} mesh halfD exceeds envelope`);
  }

  const placed = computeFurniturePlacements(world, treesBuf);
  const lamps = computeLampPlacements(world, treesBuf);
  const campus = world.meta.campus;
  const onCampus = (p) => insidePoly(campus, p.x, p.z);

  // Verify real on-campus presence for EVERY prop type (including benches, bins, bike racks, signs, bollards, lamps!)
  const campusCounts = {
    bench: placed.benches.filter(onCampus).length,
    bin: placed.bins.filter(onCampus).length,
    bikeRack: placed.bikeRacks.filter(onCampus).length,
    sign: placed.signs.filter(onCampus).length,
    bollard: placed.bollards.filter(onCampus).length,
    lamp: lamps.filter(onCampus).length,
  };
  for (const [kind, cnt] of Object.entries(campusCounts)) {
    assert.ok(cnt > 0, `Expected on-campus ${kind} placements > 0, got ${cnt}`);
  }

  const allProps = [
    ...placed.benches.map((p) => ({ kind: 'bench', box: realBounds.bench, ...p })),
    ...placed.bins.map((p) => ({ kind: 'bin', box: realBounds.bin, ...p })),
    ...placed.bikeRacks.map((p) => ({ kind: 'bikeRack', box: realBounds.bikeRack, ...p })),
    ...placed.signs.map((p) => ({ kind: 'sign', box: realBounds.sign, ...p })),
    ...placed.bollards.map((p) => ({ kind: 'bollard', box: realBounds.bollard, ...p })),
    ...lamps.map((l) => ({ kind: 'lamp', x: l.x, z: l.z, rotY: Math.atan2(l.ax, l.az), box: realBounds.lamp })),
  ];

  // Verify FULL shipped 3D mesh footprint + 0.36 m outer cushion stays inside server WALL_MARGIN for ALL campus props!
  const bldInCampus = world.buildings.filter((bl) => bl.fp?.length >= 3);
  const envViolations = [];
  for (const prop of allProps) {
    if (!onCampus(prop)) continue;
    const s = Math.sin(prop.rotY || 0), c = Math.cos(prop.rotY || 0);
    // Transform local (lx, lz) into world: worldX = x + lx*c + lz*s, worldZ = z - lx*s + lz*c
    const corners = [
      [prop.box.minX - 0.36, prop.box.maxZ + 0.36],
      [prop.box.maxX + 0.36, prop.box.maxZ + 0.36],
      [0, prop.box.maxZ + 0.36],
      [prop.box.minX - 0.36, prop.box.maxZ],
      [prop.box.maxX + 0.36, prop.box.maxZ],
    ];
    for (const [lx, lz] of corners) {
      const wx = prop.x + lx * c + lz * s;
      const wz = prop.z - lx * s + lz * c;
      if (!inServerWallMargin(bldInCampus, wx, wz)) {
        envViolations.push({ kind: prop.kind, x: +prop.x.toFixed(2), z: +prop.z.toFixed(2), lx, lz });
        break;
      }
    }
  }
  assert.equal(envViolations.length, 0, `Campus prop actual 3D Box3 + 0.36 m cushion left WALL_MARGIN: ${JSON.stringify(envViolations.slice(0, 6))}`);

  // Also sample 20 independent season seeds against actual shipped Box3 extents
  const seeds = [DEFAULT_SEED, 'review-2', ...Array.from({ length: 18 }, (_, i) => `season-2026-${i + 1}`)];
  const MIN_SURFACE_GAP = 0.35;
  const collisions = [];
  for (const seed of seeds) {
    const table = buildSpots({ seed });
    const spots = Array.isArray(table.spots) ? table.spots : [...table.byId.values()];
    for (const spot of spots) {
      for (const prop of allProps) {
        if (Math.abs(spot.x - prop.x) > 3.0 || Math.abs(spot.z - prop.z) > 3.0) continue;
        const surfDist = distToPropOBB(spot.x, spot.z, prop.x, prop.z, prop.rotY, prop.box);
        if (surfDist < MIN_SURFACE_GAP) {
          collisions.push({ seed, spot: spot.id, propKind: prop.kind, surfDist: +surfDist.toFixed(3) });
        }
      }
    }
  }
  assert.equal(collisions.length, 0, `Props encroached hunt spots: ${JSON.stringify(collisions.slice(0, 10))}`);

  // Also verify ZERO runtime intersections between active tree-filtered lamps and ALL shipped furniture meshes!
  const dvT = new DataView(treesBuf.buffer, treesBuf.byteOffset, treesBuf.byteLength);
  const nT = Math.floor(dvT.byteLength / 8);
  const TX = new Float32Array(nT), TZ = new Float32Array(nT), TR = new Float32Array(nT);
  for (let i = 0; i < nT; i++) {
    const o = i * 8;
    TX[i] = dvT.getInt16(o, true) / 10;
    TZ[i] = dvT.getInt16(o + 2, true) / 10;
    TR[i] = dvT.getUint8(o + 5) * 0.1;
  }
  lampApi.filterTrees(TX, TZ, TR);
  const activeLamps = ctx.real.lampPositionsList;
  const furnitureProps = allProps.filter((p) => p.kind !== 'lamp');
  const lampHits = [];
  for (const lamp of activeLamps) {
    for (const prop of furnitureProps) {
      if (Math.abs(lamp.x - prop.x) > 3.0 || Math.abs(lamp.z - prop.z) > 3.0) continue;
      const gap = distToPropOBB(lamp.x, lamp.z, prop.x, prop.z, prop.rotY, prop.box);
      if (gap < realBounds.lamp.halfW + 0.25) {
        lampHits.push({ kind: prop.kind, lamp: [+lamp.x.toFixed(2), +lamp.z.toFixed(2)], prop: [+prop.x.toFixed(2), +prop.z.toFixed(2)], gap: +gap.toFixed(3) });
      }
    }
  }
  assert.equal(lampHits.length, 0, `Active lamp posts intersected street furniture: ${JSON.stringify(lampHits.slice(0, 8))}`);
  lampApi.dispose();
});

test('T5 late T1 material registration propagates maps, normalScale, tileMeters, and null removals to direct, cloned overlays, and terrain splat', () => {
  const reg = createMaterialRegistry(THREE);
  const scene = new THREE.Scene();
  // Minimal 2D canvas stub for headless Node terrain creation
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement() {
      let W = 64, H = 64;
      return {
        get width() { return W; }, set width(v) { W = v; },
        get height() { return H; }, set height(v) { H = v; },
        getContext() {
          return {
            fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', globalAlpha: 1,
            fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {},
            createRadialGradient() { return { addColorStop() {} }; },
            createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
            putImageData() {},
            getImageData: () => ({ data: new Uint8ClampedArray(W * H * 4) }),
          };
        },
      };
    },
  };
  try {
    const ctx = {
      world,
      heightAt: () => 0,
      scene,
      quality: 'low',
      farGrid: { nx: 5, cell: 1000, x0: -2000, z0: -2000 },
      real: { materials: reg, loader: { enqueue: () => Promise.resolve() } },
    };

    // Acquire direct material, cloned overlay, AND terrain BEFORE T1 registers anything
    const heldLawn = getGroundMaterial(ctx, 'lawn');
    const heldAsphalt = getGroundMaterial(ctx, 'asphalt', { extraClone: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -3 });
    const terrainApi = createRealTerrain(ctx);
    const midMesh = terrainApi.meshes().find((m) => m?.name === 'terrain-mid');
    const uniforms = {};
    midMesh.material.onBeforeCompile({ vertexShader: '#include <common>\n#include <worldpos_vertex>', fragmentShader: '#include <common>\n#include <map_fragment>\n#include <normal_fragment_maps>\n#include <roughnessmap_fragment>\n#include <lights_fragment_end>', uniforms });
    assert.equal(heldLawn, reg.get('lawn'));

    // 1. Late positive registration with textures, custom normalScale, and custom tileMeters
    const lawnMap1 = new THREE.DataTexture(new Uint8Array([80, 140, 60, 255]), 1, 1);
    const lawnNorm1 = new THREE.DataTexture(new Uint8Array([120, 130, 255, 255]), 1, 1);
    const incomingLawn1 = new THREE.MeshStandardMaterial({ map: lawnMap1, normalMap: lawnNorm1, normalScale: new THREE.Vector2(0.37, 0.37), roughness: 0.91 });
    incomingLawn1.userData.realMaterial = { id: 'lawn', tileMeters: 7.0 };
    reg.register('lawn', incomingLawn1);

    const dirtMap1 = new THREE.DataTexture(new Uint8Array([120, 100, 80, 255]), 1, 1);
    const dirtNorm1 = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
    const incomingDirt1 = new THREE.MeshStandardMaterial({ map: dirtMap1, normalMap: dirtNorm1, normalScale: new THREE.Vector2(0.37, 0.37), roughness: 0.93 });
    incomingDirt1.userData.realMaterial = { id: 'dirt', tileMeters: 3.5 };
    reg.register('dirt', incomingDirt1);

    const asphMap1 = new THREE.DataTexture(new Uint8Array([70, 70, 72, 255]), 1, 1);
    const asphNorm1 = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
    const incomingAsph1 = new THREE.MeshStandardMaterial({ map: asphMap1, normalMap: asphNorm1, normalScale: new THREE.Vector2(0.37, 0.37), roughness: 0.87 });
    incomingAsph1.userData.realMaterial = { id: 'asphalt', tileMeters: 4.0 };
    reg.register('asphalt', incomingAsph1);

    heldAsphalt.userData.__syncFromT1();
    midMesh.onBeforeRender();

    assert.equal(heldLawn.map, lawnMap1);
    assert.equal(heldLawn.normalMap, lawnNorm1);
    assert.equal(heldAsphalt.map, asphMap1);
    assert.equal(heldAsphalt.normalMap, asphNorm1);
    assert.ok(Math.abs(heldAsphalt.normalScale.x - 0.37) < 1e-6, `Expected overlay normalScale 0.37, got ${heldAsphalt.normalScale.x}`);
    assert.equal(uniforms.uLawnMap.value, lawnMap1);
    assert.equal(uniforms.uLawnNorm.value, lawnNorm1);
    assert.ok(Math.abs(uniforms.uLawnNrmScale.value.x - 0.37) < 1e-6);
    assert.ok(Math.abs(uniforms.uDirtNrmScale.value.x - 0.37) < 1e-6);
    assert.ok(Math.abs(uniforms.uTileInv.value.x - 1 / 7) < 1e-6);

    // 1b. Scale-only update (0.37 -> 0) on lawn & dirt must propagate into terrain splat uniforms!
    const incomingLawnScale0 = new THREE.MeshStandardMaterial({ map: lawnMap1, normalMap: lawnNorm1, normalScale: new THREE.Vector2(0, 0), roughness: 0.91 });
    incomingLawnScale0.userData.realMaterial = { id: 'lawn', tileMeters: 7.0 };
    reg.register('lawn', incomingLawnScale0);

    const incomingDirtScale0 = new THREE.MeshStandardMaterial({ map: dirtMap1, normalMap: dirtNorm1, normalScale: new THREE.Vector2(0, 0), roughness: 0.93 });
    incomingDirtScale0.userData.realMaterial = { id: 'dirt', tileMeters: 3.5 };
    reg.register('dirt', incomingDirtScale0);

    midMesh.onBeforeRender();
    assert.equal(uniforms.uLawnNrmScale.value.x, 0, 'Terrain uLawnNrmScale must update on scale-only change');
    assert.equal(uniforms.uLawnNrmScale.value.y, 0);
    assert.equal(uniforms.uDirtNrmScale.value.x, 0, 'Terrain uDirtNrmScale must update on scale-only change');
    assert.equal(uniforms.uDirtNrmScale.value.y, 0);

    // 2. Subsequent registration clearing normalMap to null must clear overlay AND restore neutral terrain normal!
    const incomingLawn2 = new THREE.MeshStandardMaterial({ map: lawnMap1, normalMap: null, roughness: 0.91 });
    incomingLawn2.userData.realMaterial = { id: 'lawn', tileMeters: 3.5 };
    reg.register('lawn', incomingLawn2);

    const incomingAsph2 = new THREE.MeshStandardMaterial({ map: asphMap1, normalMap: null, normalScale: new THREE.Vector2(0.5, 0.5), roughness: 0.87 });
    incomingAsph2.userData.realMaterial = { id: 'asphalt', tileMeters: 4.0 };
    reg.register('asphalt', incomingAsph2);

    heldAsphalt.userData.__syncFromT1();
    midMesh.onBeforeRender();

    assert.equal(heldAsphalt.normalMap, null, 'Overlay must clear stale normalMap when source sets normalMap: null');
    assert.ok(Math.abs(heldAsphalt.normalScale.x - 0.5) < 1e-6);
    assert.notEqual(uniforms.uLawnNorm.value, lawnNorm1, 'Terrain splat must restore neutral normal when source clears normalMap');
    assert.ok(uniforms.uLawnNorm.value instanceof THREE.DataTexture);
    assert.ok(Math.abs(uniforms.uTileInv.value.x - 1 / 3.5) < 1e-6);
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test('Shipped brick plazas and stadium running track have zero T-junction edge mismatches', () => {
  const reg = createMaterialRegistry(THREE);
  const scene = new THREE.Scene();
  const ctx = { world, heightAt: (x, z) => Math.sin(x * 0.03) * 1.5 + Math.cos(z * 0.03) * 1.2, scene, quality: 'high', real: { materials: reg } };
  const roadsApi = createRealRoads(ctx);

  const countTJunctions = (mesh) => {
    const pos = mesh.geometry.attributes.position;
    const idx = mesh.geometry.index.array;
    const q = (v) => Math.round(v * 1000);
    const vKey = (i) => `${q(pos.getX(i))},${q(pos.getZ(i))}`;
    const eKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
    const edges = new Map();
    const edgeSet = new Set();
    for (let i = 0; i < idx.length; i += 3) {
      const tri = [idx[i], idx[i + 1], idx[i + 2]];
      for (let e = 0; e < 3; e++) {
        const ia = tri[e], ib = tri[(e + 1) % 3];
        const ka = vKey(ia), kb = vKey(ib);
        if (ka === kb) continue;
        const ek = eKey(ka, kb);
        edgeSet.add(ek);
        if (!edges.has(ek)) {
          edges.set(ek, [
            pos.getX(ia), pos.getZ(ia),
            pos.getX(ib), pos.getZ(ib),
            ka, kb,
          ]);
        }
      }
    }
    let mismatches = 0;
    for (const [ax, az, bx, bz, ka, kb] of edges.values()) {
      const mk = `${q((ax + bx) * 0.5)},${q((az + bz) * 0.5)}`;
      if (edgeSet.has(eKey(ka, mk)) && edgeSet.has(eKey(mk, kb))) {
        mismatches++;
      }
    }
    return mismatches;
  };

  const brickMesh = roadsApi.group.getObjectByName('real-brick-plazas');
  const trackMesh = roadsApi.group.getObjectByName('real-running-track');
  assert.ok(brickMesh, 'Expected real-brick-plazas mesh');
  assert.ok(trackMesh, 'Expected real-running-track mesh');
  assert.equal(countTJunctions(brickMesh), 0, 'Brick plazas must have 0 T-junction edges');
  assert.equal(countTJunctions(trackMesh), 0, 'Running track must have 0 T-junction edges');
});

test('createRealLamps filterTrees keeps published lampPositionsList synchronized with active posts', () => {
  const reg = createMaterialRegistry(THREE);
  const scene = new THREE.Scene();
  const ctx = { world, heightAt: () => 0, scene, quality: 'high', real: { materials: reg }, camera: { position: new THREE.Vector3(0, 0, 0) } };
  const api = createRealLamps(ctx);
  const before = api.count;
  assert.equal(ctx.real.lampPositionsList.length, before);

  const dv = new DataView(treesBuf.buffer, treesBuf.byteOffset, treesBuf.byteLength);
  const n = Math.floor(dv.byteLength / 8);
  const X = new Float32Array(n), Z = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 8;
    X[i] = dv.getInt16(o, true) / 10;
    Z[i] = dv.getInt16(o + 2, true) / 10;
    R[i] = dv.getUint8(o + 5) * 0.1;
  }
  api.filterTrees(X, Z, R);
  assert.equal(ctx.real.lampPositionsList.length, api.count - api.adopted, 'Published lampPositionsList must match active non-adopted posts after filterTrees');
  api.dispose();
});

test('createRealTrees dispose guards late async texture loads and preserves shared T1 bark materials', async () => {
  const reg = createMaterialRegistry(THREE);
  const barkShared = reg.get('bark');
  let barkDisposed = false;
  const origBarkDispose = barkShared.dispose.bind(barkShared);
  barkShared.dispose = () => { barkDisposed = true; origBarkDispose(); };

  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement() {
      let W = 32, H = 32;
      return {
        get width() { return W; }, set width(v) { W = v; },
        get height() { return H; }, set height(v) { H = v; },
        getContext() {
          return {
            fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1,
            fillRect() {}, clearRect() {}, beginPath() {}, arc() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {},
            createRadialGradient() { return { addColorStop() {} }; },
            createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
            putImageData() {},
            getImageData: () => ({ data: new Uint8ClampedArray(W * H * 4) }),
          };
        },
      };
    },
  };
  const origLoadAsync = THREE.TextureLoader.prototype.loadAsync;
  let resolveLateTex = null;
  let lateTexDisposed = false;
  const lateTex = new THREE.DataTexture(new Uint8Array([40, 120, 40, 255]), 1, 1);
  const origLateDispose = lateTex.dispose.bind(lateTex);
  lateTex.dispose = () => { lateTexDisposed = true; origLateDispose(); };
  THREE.TextureLoader.prototype.loadAsync = () => new Promise((res) => { resolveLateTex = () => res(lateTex); });

  try {
    const pendingJobs = [];
    const scene = new THREE.Scene();
    const ctx = {
      world,
      heightAt: () => 0,
      scene,
      quality: 'low',
      events: new EventTarget(),
      real: {
        materials: reg,
        loader: { enqueue(job) { pendingJobs.push(job); return Promise.resolve(); } },
      },
    };
    const treesAb = treesBuf.buffer.slice(treesBuf.byteOffset, treesBuf.byteOffset + treesBuf.byteLength);
    const api = createRealTrees(ctx, treesAb);
    assert.ok(pendingJobs.length >= 4, 'Expected foliage WebP loader jobs');
    const leafMesh = api.meshes.find((m) => m.name === 'trees-lod0-elm-leaf');
    const prevMap = leafMesh.material.map;

    // Start first load before dispose, then dispose trees BEFORE texture resolves!
    const loadPromise = pendingJobs[0].load('low');
    api.dispose();
    assert.equal(barkDisposed, false, 'Shared T1 bark material must not be disposed by trees.dispose()');
    assert.equal(typeof resolveLateTex, 'function');
    resolveLateTex();
    await loadPromise;
    assert.equal(lateTexDisposed, true, 'Texture resolving after dispose() must be disposed immediately');
    assert.equal(leafMesh.material.map, prevMap, 'Disposed foliage material must not be mutated by late texture load');
  } finally {
    THREE.TextureLoader.prototype.loadAsync = origLoadAsync;
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test('T5 register(ctx) is synchronous and exposes contract hooks', () => {
  const fakeCtx = { real: {} };
  const hooks = register(fakeCtx);
  assert.equal(typeof hooks.createTerrain, 'function');
  assert.equal(typeof hooks.createRoadsAndWater, 'function');
  assert.equal(typeof hooks.createTrees, 'function');
  assert.equal(typeof hooks.createLamps, 'function');
});

test('T5 runtime code makes zero third-party network requests and contains zero forbidden wordmarks', () => {
  const files = ['index.js', 'materials.js', 'terrain.js', 'roads.js', 'water.js', 'trees.js', 'furniture.js'];
  for (const f of files) {
    const src = fs.readFileSync(path.join(import.meta.dirname, f), 'utf8');
    assert.ok(!/https?:\/\/(?!localhost|127\.0\.0\.1)/.test(src), `External URL found in runtime file ${f}`);
    assert.ok(!/wolf\s*pack/i.test(src), `Forbidden wordmark found in ${f}`);
  }
});
