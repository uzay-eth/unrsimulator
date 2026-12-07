import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { LANDMARKS_A, register } from './index.js';
import { resolveMaterial, analyzeFootprint } from './arch.js';
import { createMaterialRegistry } from '../../core/materials.js';
import { buildSpots, DEFAULT_SEED } from '../../../../server/hunt/spots.js';

const world = JSON.parse(fs.readFileSync('public/data/world.json', 'utf8'));
const terrainBuf = fs.readFileSync('public/data/terrain.bin');
const terrainU16 = new Uint16Array(terrainBuf.buffer, terrainBuf.byteOffset, terrainBuf.byteLength / 2);
const tMeta = world.meta.terrain;

function heightAt(x, z) {
  const fx = (x - tMeta.x0) / tMeta.cell;
  const fz = (z - tMeta.z0) / tMeta.cell;
  const ix = Math.max(0, Math.min(tMeta.nx - 2, Math.floor(fx)));
  const iz = Math.max(0, Math.min(tMeta.nz - 2, Math.floor(fz)));
  const tx = Math.max(0, Math.min(1, fx - ix));
  const tz = Math.max(0, Math.min(1, fz - iz));
  const s = (i, j) => {
    const v = terrainU16[j * tMeta.nx + i];
    return v === 65535 ? 0 : tMeta.base + v * tMeta.scale;
  };
  return (s(ix, iz) * (1 - tx) + s(ix + 1, iz) * tx) * (1 - tz)
       + (s(ix, iz + 1) * (1 - tx) + s(ix + 1, iz + 1) * tx) * tz;
}

const buildingById = new Map(world.buildings.map(b => [b.id, b]));

function makeCtx(colliders, quality = 'high') {
  return {
    THREE,
    world,
    heightAt,
    building: id => buildingById.get(id) || null,
    addCollider: c => colliders.push(c),
    real: { materials: createMaterialRegistry(THREE) },
    quality,
  };
}

function pointInColliderBox(px, py, pz, c) {
  if (c.type !== 'box') return false;
  if (py < c.y0 - 0.1 || py > c.y1 + 0.1) return false;
  const dx = px - c.x, dz = pz - c.z;
  const cos = Math.cos(-(c.rot || 0)), sin = Math.sin(-(c.rot || 0));
  const lx = dx * cos + dz * sin;
  const lz = -dx * sin + dz * cos;
  return Math.abs(lx) < c.w * 0.5 + 0.35 && Math.abs(lz) < c.d * 0.5 + 0.35;
}

test('T3a register(ctx) exposes all 13 pre-1960 historic core landmarks', () => {
  const hooks = register({});
  assert.equal(hooks.landmarks.length, 13);
  const ids = new Set(hooks.landmarks.map(l => l.id));
  for (const expected of [
    'morrill-hall', 'mackay-mines', 'the-quad', 'manzanita-lake',
    'lincoln-hall', 'manzanita-hall', 'frandsen-humanities', 'thompson-building',
    'mackay-science', 'palmer-engineering', 'clark-administration', 'jones-center', 'virginia-street-gym',
  ]) {
    assert.ok(ids.has(expected), `missing landmark ${expected}`);
  }
});

test('all 13 T3a landmarks build cleanly with finite meter UVs, normals, and zero NaN positions', () => {
  const colliders = [];
  const ctx = makeCtx(colliders);
  let totalCalls = 0, totalTris = 0;

  for (const lm of LANDMARKS_A) {
    const g = lm.build(ctx);
    assert.ok(g && g.isGroup, `${lm.id} did not return a THREE.Group`);
    assert.ok(g.children.length > 0, `${lm.id} built zero meshes`);

    let meshes = 0, tris = 0;
    g.traverse(o => {
      if (!o.isMesh) return;
      meshes++;
      const pos = o.geometry.attributes.position;
      const nrm = o.geometry.attributes.normal;
      const uv  = o.geometry.attributes.uv;
      assert.ok(pos && pos.count > 0, `${o.name} missing positions`);
      assert.ok(nrm && nrm.count === pos.count, `${o.name} missing normals`);
      assert.ok(uv && uv.count === pos.count, `${o.name} missing UVs`);
      for (let i = 0; i < pos.count; i++) {
        assert.ok(Number.isFinite(pos.getX(i)) && Number.isFinite(pos.getY(i)) && Number.isFinite(pos.getZ(i)), `${o.name} NaN pos`);
        assert.ok(Number.isFinite(uv.getX(i)) && Number.isFinite(uv.getY(i)), `${o.name} NaN uv`);
        const nLen = Math.hypot(nrm.getX(i), nrm.getY(i), nrm.getZ(i));
        assert.ok(Number.isFinite(nLen) && nLen > 1e-3, `${o.name} zero/nonfinite normal at vertex ${i}`);
      }
      tris += Math.round(pos.count / 3);
    });
    assert.ok(meshes <= 16, `${lm.id} draw calls too high: ${meshes}`);
    assert.ok(tris > 500, `${lm.id} unexpectedly sparse: ${tris} tris`);
    totalCalls += meshes;
    totalTris += tris;

    const ent = lm.entrance(ctx);
    assert.ok(ent && Number.isFinite(ent.x) && Number.isFinite(ent.z) && Number.isFinite(ent.heading), `${lm.id} invalid entrance`);
  }
  console.log(`T3a total across 13 landmarks: ${totalCalls} draw calls, ${totalTris} triangles, ${colliders.length} extra colliders`);
});

test('zero hunt spots fall inside any T3a landmark collider or solid prop geometry', () => {
  const colliders = [];
  const ctx = makeCtx(colliders);
  const built = LANDMARKS_A.map(lm => ({ id: lm.id, group: lm.build(ctx) }));

  const T = buildSpots({ seed: DEFAULT_SEED });
  const spots = Array.isArray(T.spots || T.list || T) ? (T.spots || T.list || T) : [...(T.spots || T.list || T).values()];
  assert.ok(spots.length > 100, 'expected hunt spots table');

  // 1. Check every hunt spot against every added box collider (porches, stairs, statue pedestal, overlook pier)
  const blockedColliders = [];
  for (const s of spots) {
    const sy = Number.isFinite(s.y) ? s.y : heightAt(s.x, s.z);
    for (const c of colliders) {
      if (pointInColliderBox(s.x, sy + 0.5, s.z, c)) {
        blockedColliders.push({ spot: s.id, kind: s.kind, x: s.x, y: sy, z: s.z, collider: c });
      }
    }
  }
  assert.deepEqual(blockedColliders, [], `Hunt spots obstructed by T3a colliders: ${JSON.stringify(blockedColliders)}`);

  // 2. Two-sided uncapped ray-parity solid enclosure check (deduplicating coincident seam hits)
  //    Verify positive control on a closed 30m front-sided box BEFORE testing all 213 hunt spots!
  const raycaster = new THREE.Raycaster();
  const dirs = [
    new THREE.Vector3(0.9987, 0.017, 0.048).normalize(),
    new THREE.Vector3(-0.9979, 0.023, -0.061).normalize(),
    new THREE.Vector3(0.053, 0.019, 0.9984).normalize(),
    new THREE.Vector3(-0.041, 0.029, -0.9987).normalize(),
  ];
  function checkPointEnclosed(pt, root) {
    const saved = [];
    root.traverse(o => {
      if (o.isMesh && o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          saved.push([m, m.side]);
          m.side = THREE.DoubleSide;
        }
      }
    });
    try {
      let closeSides = 0;
      let oddParityDirs = 0;
      for (const dir of dirs) {
        raycaster.set(pt, dir);
        raycaster.far = Infinity;
        const hits = raycaster.intersectObject(root, true);
        // Deduplicate coincident triangle-edge crossings within 1e-3 m
        let uniqueCount = 0;
        let lastDist = -1;
        let firstDist = Infinity;
        for (const h of hits) {
          if (h.distance < 1e-5) continue;
          if (Math.abs(h.distance - lastDist) > 1e-3) {
            uniqueCount++;
            lastDist = h.distance;
            if (h.distance < firstDist) firstDist = h.distance;
          }
        }
        if (firstDist <= 0.55) closeSides++;
        if (uniqueCount % 2 === 1) oddParityDirs++;
      }
      return { enclosed: closeSides >= 3 || oddParityDirs >= 3, closeSides, oddParityDirs };
    } finally {
      for (const [m, side] of saved) m.side = side;
    }
  }

  // Positive control: closed 30m front-sided box MUST flag center as enclosed and outside as clear!
  const ctrlBox = new THREE.Mesh(
    new THREE.BoxGeometry(30, 30, 30),
    new THREE.MeshStandardMaterial({ side: THREE.FrontSide })
  );
  ctrlBox.updateMatrixWorld(true);
  assert.equal(checkPointEnclosed(new THREE.Vector3(0, 0, 0), ctrlBox).enclosed, true, 'positive control: center of 30m closed front-sided box must be detected as enclosed');
  assert.equal(checkPointEnclosed(new THREE.Vector3(20, 0, 0), ctrlBox).enclosed, false, 'positive control: point outside 30m closed box must not be flagged');
  ctrlBox.geometry.dispose();
  ctrlBox.material.dispose();

  const propHits = [];
  for (const { id, group } of built) {
    const box = new THREE.Box3().setFromObject(group);
    box.expandByScalar(1.0);
    for (const s of spots) {
      const sy = Number.isFinite(s.y) ? s.y : heightAt(s.x, s.z);
      const pt = new THREE.Vector3(s.x, sy + 0.65, s.z);
      if (!box.containsPoint(pt)) continue;
      const res = checkPointEnclosed(pt, group);
      if (res.enclosed) {
        propHits.push({ landmark: id, spot: s.id, kind: s.kind, x: s.x, y: sy, z: s.z, closeSides: res.closeSides, oddParityDirs: res.oddParityDirs });
      }
    }
  }
  assert.deepEqual(propHits, [], `Hunt spots enclosed by T3a geometry: ${JSON.stringify(propHits)}`);
});

test('low quality tier builds all 13 landmarks cleanly with reduced triangle count', () => {
  const highCols = [], lowCols = [];
  const highCtx = makeCtx(highCols, 'high');
  const lowCtx  = makeCtx(lowCols, 'low');
  let highTris = 0, lowTris = 0;
  for (const lm of LANDMARKS_A) {
    const gh = lm.build(highCtx);
    const gl = lm.build(lowCtx);
    assert.ok(gl && gl.isGroup && gl.children.length > 0, `${lm.id} failed on low tier`);
    highTris += gh.userData.stats.triangles;
    lowTris  += gl.userData.stats.triangles;
  }
  assert.ok(lowTris < highTris, `Expected low tier tris (${lowTris}) < high tier tris (${highTris})`);
  console.log(`Quality tiers: high=${highTris} tris, low=${lowTris} tris (${Math.round((1 - lowTris / highTris) * 100)}% reduction)`);
});

test('registered descriptors build independently, survive single-landmark failure/retry, and compact cleanly on first render', () => {
  // 1. Single registered landmark (Morrill alone) MUST return its own real visible meshes immediately!
  const colsSingle = [];
  const ctxSingle = makeCtx(colsSingle, 'high');
  const { landmarks: singleList } = register(ctxSingle);
  const regMorrill = singleList.find(l => l.id === 'morrill-hall');
  const gMorrill = regMorrill.build(ctxSingle);
  let morrillMeshes = 0;
  gMorrill.traverse(o => { if (o.isMesh) morrillMeshes++; });
  assert.ok(morrillMeshes >= 10, `single registered morrill-hall expected >=10 visible meshes, got ${morrillMeshes}`);

  // 2. Failure injected in Virginia Street Gym: the other 12 descriptors MUST still have all their visible meshes!
  const colsFail = [];
  const sceneFail = new THREE.Scene();
  const ctxFail = Object.assign(makeCtx(colsFail, 'high'), {
    scene: sceneFail,
    building: (id) => (id === 'w34047396' ? (() => { throw new Error('injected VSG failure'); })() : (buildingById.get(id) || null)),
  });
  const { landmarks: failList } = register(ctxFail);
  let okCount = 0;
  for (const lm of failList) {
    try {
      const g = lm.build(ctxFail);
      if (g) { sceneFail.add(g); okCount++; }
    } catch {}
  }
  assert.equal(okCount, 12, 'expected 12 other landmarks to succeed when VSG fails');
  let preCompactTris = 0;
  sceneFail.traverse(o => { if (o.isMesh) preCompactTris += Math.round((o.geometry.attributes.position.count || 0) / 3); });
  assert.ok(preCompactTris > 200000, `expected >200k visible triangles across 12 surviving landmarks, got ${preCompactTris}`);
  // First-frame compaction hook compacts the 12 surviving landmarks cleanly!
  sceneFail.onBeforeRender();
  let postFailCalls = 0, postFailTris = 0;
  sceneFail.traverse(o => {
    if (!o.isMesh) return;
    postFailCalls++;
    postFailTris += Math.round((o.geometry.attributes.position.count || 0) / 3);
  });
  assert.equal(postFailTris, preCompactTris, 'partial-failure compaction must preserve all surviving triangles');
  assert.ok(postFailCalls <= 32, `partial-failure compaction expected <=32 calls, got ${postFailCalls}`);

  // 3. Full 13-landmark sequence + retry on SAME ctx: never doubles triangles & compacts 167 -> <=32 calls!
  const colsA = [], colsB = [];
  const ctxA = makeCtx(colsA, 'high');
  let rawTris = 0, rawCalls = 0;
  for (const lm of LANDMARKS_A) {
    const g = lm.build(ctxA);
    rawTris += g.userData.stats.triangles;
    rawCalls += g.userData.stats.drawCalls;
  }

  const sceneB = new THREE.Scene();
  const ctxB = Object.assign(makeCtx(colsB, 'high'), { scene: sceneB });
  const { landmarks } = register(ctxB);
  const builtGroups = [];
  for (const lm of landmarks) {
    const g = lm.build(ctxB);
    assert.ok(g && g.isGroup && g.children.length > 0, `${lm.id} must emit visible meshes immediately`);
    sceneB.add(g);
    builtGroups.push(g);
  }
  // Trigger one-shot first-frame compaction via scene.onBeforeRender
  sceneB.onBeforeRender();
  let batchTris = 0, batchCalls = 0, batchShadow = 0;
  for (const g of builtGroups) {
    g.traverse((o) => {
      if (!o.isMesh) return;
      batchCalls++;
      if (o.castShadow) batchShadow++;
      batchTris += Math.round((o.geometry.attributes.position.count || 0) / 3);
    });
  }
  assert.equal(batchTris, rawTris, 'compacted triangle count must match standalone exactly');
  assert.equal(colsB.length, colsA.length, 'collider count must match standalone exactly');
  assert.ok(batchCalls <= 32, `Expected <= 32 total compacted draw calls across all 13 landmarks, got ${batchCalls}`);

  // Retry building all 13 descriptors again on the SAME ctxB: each returned group must have exact fresh tris (never 2x!)
  let retryTris = 0;
  for (const lm of landmarks) {
    const g = lm.build(ctxB);
    g.traverse(o => { if (o.isMesh) retryTris += Math.round((o.geometry.attributes.position.count || 0) / 3); });
  }
  assert.equal(retryTris, rawTris, `retry on same ctx doubled/corrupted triangles: ${retryTris} vs ${rawTris}`);
  console.log(`Historic-core compaction: ${rawCalls} -> ${batchCalls} draw calls (${batchShadow} shadow casters), ${batchTris} tris preserved`);
});

test('all 11 buildings honor lidar height envelopes, Mackay portico fits OSM stub, lake gravel faces upward, and shared materials are immutable', () => {
  const cols = [];
  const ctx = makeCtx(cols, 'high');

  // 1. Shared material immutability + T1 async onUpdate sync for brick_historic!
  const unmarked = new THREE.MeshStandardMaterial({ color: 0xb9b2a5, roughness: 0.85 });
  ctx.real.materials.register('brick_historic', unmarked);
  resolveMaterial(ctx, 'brick_historic');
  assert.equal(unmarked.color.getHex(), 0xb9b2a5, 'resolveMaterial must never mutate a shared registry material');
  assert.equal(unmarked.roughness, 0.85, 'resolveMaterial must never mutate roughness on a shared material');

  // Verify T1-style realMaterial receives streamed textures on our non-mutating brick clone without mutating baseMat
  let updateCb = null;
  const t1Brick = new THREE.MeshStandardMaterial({ color: 0x5c2d23, roughness: 0.88 });
  t1Brick.userData.realMaterial = { id: 'brick_historic', onUpdate(cb) { updateCb = cb; } };
  const t1Ctx = { ...ctx, real: { materials: { get: (id) => (id === 'brick_historic' ? t1Brick : ctx.real.materials.get(id)) } } };
  const resolvedBrick = resolveMaterial(t1Ctx, 'brick_historic');
  assert.notEqual(resolvedBrick, t1Brick, 'brick_historic wrapper must be a non-mutating local clone');
  assert.equal(typeof updateCb, 'function', 'brick_historic wrapper must subscribe to T1 realMaterial.onUpdate');
  const dummyTex = new THREE.Texture();
  t1Brick.map = dummyTex;
  t1Brick.color.setHex(0xffffff);
  updateCb();
  assert.equal(resolvedBrick.map, dummyTex, 'brick_historic clone must sync streamed T1 map via onUpdate');
  assert.equal(resolvedBrick.color.getHex(), 0xffffff, 'brick_historic clone must sync T1 albedo tint via onUpdate');
  const resolvedGlass = resolveMaterial(t1Ctx, 'glass');
  assert.ok(resolvedGlass.isMeshPhysicalMaterial, 'historic glass must be a MeshPhysicalMaterial');

  // 2. Lidar height envelopes across all 11 building landmarks + upward gravel apron normals on Manzanita Lake
  for (const lm of LANDMARKS_A) {
    const g = lm.build(ctx);
    const box = new THREE.Box3().setFromObject(g);
    const b = lm.replaces?.[0] ? buildingById.get(lm.replaces[0]) : null;
    if (b && Number.isFinite(b.top)) {
      assert.ok(
        box.max.y <= b.top + 0.05,
        `${lm.id} maxY ${box.max.y.toFixed(2)} exceeds lidar top ${b.top.toFixed(2)}`
      );
    }
    if (lm.id === 'mackay-mines' && b) {
      // Full 2D point-in-polygon check: identify the built podium by its vertical granite side-wall
      // triangles (spanning foundationY < base-1.5 up to podiumY > base+1.04 — zero lz cutoff!),
      // verify all 4 transformed plan corners AND all portico column/plinth/abacus/architrave vertices
      // sit strictly inside the actual OSM polygon b.fp, and verify a 0.03 rad rotated podium fails!
      const frame = analyzeFootprint(b.fp, [0.20, 0.98]);
      const polyLocal = frame.ring.map(([fx, fz]) => frame.toLocal(fx, fz));
      function pointInPoly(px, pz, poly) {
        let inside = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
          const [xi, zi] = poly[i], [xj, zj] = poly[j];
          const intersect = ((zi > pz) !== (zj > pz)) && (px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi);
          if (intersect) inside = !inside;
        }
        return inside;
      }
      const podiumCornerMap = new Map();
      let podiumSideTris = 0;
      const colOutside = [];
      let checkedCols = 0;
      const yColLo = b.base + 1.12, yColHi = b.eave - 2.65;
      g.traverse(o => {
        if (!o.isMesh || !o.geometry.attributes.position) return;
        const pos = o.geometry.attributes.position;
        if (o.name.includes('granite')) {
          for (let i = 0; i + 2 < pos.count; i += 3) {
            const minY = Math.min(pos.getY(i), pos.getY(i + 1), pos.getY(i + 2));
            const maxY = Math.max(pos.getY(i), pos.getY(i + 1), pos.getY(i + 2));
            if (minY < b.base - 1.5 && maxY > b.base + 1.04) {
              podiumSideTris++;
              for (let k = 0; k < 3; k++) {
                const [lx, lz] = frame.toLocal(pos.getX(i + k), pos.getZ(i + k));
                podiumCornerMap.set(`${lx.toFixed(2)},${lz.toFixed(2)}`, [lx, lz]);
              }
            }
          }
        }
        // Check all portico column (shafts, plinths, abaci), pilaster, and architrave vertices
        // (excludes only the freestanding statue pedestal far south at lz > 23.2)
        for (let i = 0; i < pos.count; i++) {
          const y = pos.getY(i);
          if (y < yColLo || y > yColHi) continue;
          const [lx, lz] = frame.toLocal(pos.getX(i), pos.getZ(i));
          if (lz > 17.50 && lz < 23.2) {
            checkedCols++;
            if (!pointInPoly(lx, lz, polyLocal)) {
              colOutside.push({ part: 'column', lx: +lx.toFixed(3), lz: +lz.toFixed(3), y: +y.toFixed(2) });
            }
          }
        }
      });
      const podiumCorners = [...podiumCornerMap.values()];
      assert.equal(podiumSideTris, 8, `expected exactly 8 built podium side-wall triangles, got ${podiumSideTris}`);
      assert.equal(podiumCorners.length, 4, `expected 4 unique podium plan corners, got ${podiumCorners.length}`);
      assert.ok(checkedCols > 0, 'mackay-mines portico test must check column vertices');

      const findOutside = (pts) => pts.filter(([lx, lz]) => !pointInPoly(lx, lz, polyLocal));
      const podiumOutside = findOutside(podiumCorners);
      assert.deepEqual(podiumOutside, [], `mackay-mines podium corners outside OSM polygon b.fp: ${JSON.stringify(podiumOutside)}`);
      assert.deepEqual(colOutside.slice(0, 8), [], `mackay-mines column/architrave vertices outside OSM polygon b.fp: ${JSON.stringify(colOutside.slice(0, 8))}`);

      // Negative control: rotating the built podium plan by 0.03 rad around its center MUST be caught!
      const cx = podiumCorners.reduce((s, p) => s + p[0], 0) / 4;
      const cz = podiumCorners.reduce((s, p) => s + p[1], 0) / 4;
      const cosR = Math.cos(0.03), sinR = Math.sin(0.03);
      const rotatedCorners = podiumCorners.map(([x, z]) => [
        cx + (x - cx) * cosR - (z - cz) * sinR,
        cz + (x - cx) * sinR + (z - cz) * cosR,
      ]);
      assert.ok(
        findOutside(rotatedCorners).length > 0,
        'negative control: rotating Mackay podium by 0.03 rad must be flagged outside OSM polygon b.fp'
      );
    }
    if (lm.id === 'manzanita-lake') {
      let gravelUp = 0, gravelDown = 0;
      g.traverse(o => {
        if (o.isMesh && o.name === 'manzanita-lake_gravel') {
          const n = o.geometry.attributes.normal;
          for (let i = 0; i < n.count; i += 3) {
            if (n.getY(i) > 0.05) gravelUp++;
            else if (n.getY(i) < -0.05) gravelDown++;
          }
        }
      });
      assert.ok(gravelUp >= 50 && gravelDown === 0, `manzanita-lake_gravel must face upward (up=${gravelUp}, down=${gravelDown})`);
    }
  }
});
