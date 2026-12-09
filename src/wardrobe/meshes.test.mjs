// Unit tests for Christmas wardrobe geometry budgets, caching, mounting, LOD, fade, hair pressing, and shader uniforms.
// Run with: node --test src/wardrobe/meshes.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { SEASON_WEAR, ACC_IDS } from '../../shared/econ-season.js';
import { UNR_WEAR } from '../../shared/econ-unr.js';
import { CLAW_WEAR } from '../../shared/quadfun.js';
import { GOLEM_WEAR } from '../../shared/golem.js';
import { createPersonMaterial, applyLook } from '../real/people/material.js';
import { loadAsset, makePerson } from '../real/people/tools/node-rig.mjs';
import {
  accessoryColor,
  geometryDrawGroups,
  geometryTriangles,
  getAccessoryGeometry,
  getAccessoryMaterial,
} from './meshes.js';
import {
  ACCESSORY_BUDGET,
  KNOWN_ACC,
  applyWearShader,
  mountAccessories,
  setAccessoryLod,
} from './mount.js';

const HAT_IDS = ['santa-hat', 'snow-beanie', 'antlers', 'unr-cap', 'claw-crown', 'claw-propeller', 'claw-beret', 'frost-crown'];
const SCARF_IDS = ['golem-scarf'];
const SHADER_ONLY_IDS = ['gloves-red', 'sweater-nordic', 'sweater-ugly', 'unr-top', 'unr-bottom', 'unr-shoes'];

function makeFakeMaterial() {
  const dummyTex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  return createPersonMaterial(
    {
      meta: {
        g: 'm',
        height: 1.8,
        skin: [0.7, 0.55, 0.45],
        hair: [0.2, 0.15, 0.12],
        top: [0.3, 0.3, 0.35],
        bottom: [0.2, 0.25, 0.35],
        shoes: [0.2, 0.2, 0.2],
      },
      textures: { map: dummyTex, normalMap: null, maskMap: dummyTex },
    },
    null,
    'low',
  );
}

function makeFakePerson(opts = {}) {
  const root = new THREE.Group();
  const head = new THREE.Bone();
  const spine2 = new THREE.Bone();
  const lFoot = new THREE.Bone();
  const rFoot = new THREE.Bone();
  root.add(head, spine2, lFoot, rFoot);
  const material = makeFakeMaterial();
  return {
    object: root,
    bones: { head, spine2, lFoot, rFoot },
    material,
    lod: opts.lod ?? 0,
    fade: opts.fade ?? null,
    dispose() {
      material.dispose();
      root.removeFromParent();
    },
  };
}

function signedVolume(geo) {
  const pos = geo.getAttribute('position');
  const idx = geo.index;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), cross = new THREE.Vector3();
  let vol = 0;
  const count = idx ? idx.count : pos.count;
  for (let i = 0; i < count; i += 3) {
    const i0 = idx ? idx.getX(i) : i;
    const i1 = idx ? idx.getX(i + 1) : i + 1;
    const i2 = idx ? idx.getX(i + 2) : i + 2;
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    cross.crossVectors(b, c);
    vol += a.dot(cross) / 6;
  }
  return vol;
}

test('KNOWN_ACC matches shared/econ-season.js and main colours come from the catalogue', () => {
  assert.deepEqual([...KNOWN_ACC], [...ACC_IDS]);
  assert.equal(KNOWN_ACC.length, SEASON_WEAR.length + UNR_WEAR.length + CLAW_WEAR.length + GOLEM_WEAR.length);
  for (const item of [...SEASON_WEAR, ...UNR_WEAR, ...CLAW_WEAR, ...GOLEM_WEAR]) {
    assert.ok(KNOWN_ACC.includes(item.acc), `${item.acc} in KNOWN_ACC`);
    assert.equal(accessoryColor(item.acc), item.color, `${item.acc} colour matches catalogue`);
  }
});

test('triangle and draw-group budgets stay within hard limits and ACCESSORY_BUDGET matches measured geometries', () => {
  for (const id of [...HAT_IDS, ...SCARF_IDS]) {
    const geo = getAccessoryGeometry(id);
    assert.ok(geo, `geometry exists for ${id}`);
    const tris = geometryTriangles(geo);
    const groups = geometryDrawGroups(geo);
    assert.equal(groups, 1, `${id}: exactly 1 draw group (got ${groups})`);
    assert.ok(tris > 50 && tris <= 600, `${id}: ${tris} triangles (limit 600)`);
    assert.deepEqual(ACCESSORY_BUDGET[id], { draws: groups, triangles: tris }, `${id}: ACCESSORY_BUDGET equals measured`);
  }

  // Elf shoes: 1 mesh per foot, <= 120 tris each, 2 draws total.
  const toeGeo = getAccessoryGeometry('elf-shoes');
  assert.ok(toeGeo, 'geometry exists for elf-shoes');
  const toeTris = geometryTriangles(toeGeo);
  const toeGroups = geometryDrawGroups(toeGeo);
  assert.equal(toeGroups, 1, `elf-shoes per foot: 1 draw group (got ${toeGroups})`);
  assert.ok(toeTris > 20 && toeTris <= 120, `elf-shoes per foot: ${toeTris} triangles (limit 120)`);
  assert.deepEqual(
    ACCESSORY_BUDGET['elf-shoes'],
    { draws: 2, triangles: toeTris * 2 },
    'elf-shoes budget covers both feet',
  );

  // Shader-only pieces: 0 meshes, 0 draws, 0 triangles.
  for (const id of SHADER_ONLY_IDS) {
    assert.equal(getAccessoryGeometry(id), null, `${id}: no geometry`);
    assert.deepEqual(ACCESSORY_BUDGET[id], { draws: 0, triangles: 0 }, `${id}: 0/0 budget`);
  }

  // Full worst-case near outfit ceiling: <= 3 draws and <= 840 triangles.
  const worstHatTris = Math.max(...HAT_IDS.map((id) => ACCESSORY_BUDGET[id].triangles));
  assert.ok(1 + ACCESSORY_BUDGET['elf-shoes'].draws <= 3, 'full outfit <= 3 draws');
  assert.ok(worstHatTris + ACCESSORY_BUDGET['elf-shoes'].triangles <= 840, 'full outfit <= 840 triangles');
});

test('geometries are valid, outward-wound, vertex-coloured, cached, and share one texture-free material', () => {
  const mat1 = getAccessoryMaterial();
  const mat2 = getAccessoryMaterial();
  assert.equal(mat1, mat2, 'one shared material instance');
  assert.equal(mat1.vertexColors, true, 'shared material uses vertex colours');
  assert.equal(mat1.map, null, 'shared material uses no diffuse texture');
  assert.equal(mat1.normalMap, null, 'shared material uses no normal texture');

  for (const id of [...HAT_IDS, ...SCARF_IDS, 'elf-shoes']) {
    const g1 = getAccessoryGeometry(id);
    const g2 = getAccessoryGeometry(id);
    assert.equal(g1, g2, `${id}: cached geometry returns same object twice`);

    const pos = g1.getAttribute('position');
    const nor = g1.getAttribute('normal');
    const col = g1.getAttribute('color');
    assert.ok(pos && nor && col, `${id}: has position, normal, color attributes`);
    assert.equal(nor.count, pos.count);
    assert.equal(col.count, pos.count);
    for (let i = 0; i < pos.array.length; i++) assert.ok(Number.isFinite(pos.array[i]), `${id}: finite position`);
    for (let i = 0; i < nor.array.length; i++) assert.ok(Number.isFinite(nor.array[i]), `${id}: finite normal`);
    for (let i = 0; i < col.array.length; i++) {
      assert.ok(Number.isFinite(col.array[i]) && col.array[i] >= 0 && col.array[i] <= 1, `${id}: valid colour`);
    }
    assert.ok(signedVolume(g1) > 0, `${id}: outward-facing closed winding (signedVolume=${signedVolume(g1).toFixed(4)})`);
  }
});

test('mountAccessories on minimal fake person adds, replaces, removes, is idempotent, ignores unknowns, and never mounts two hats', () => {
  const p = makeFakePerson();

  // Unknown ids are ignored.
  mountAccessories(p, ['unknown-cape', 'future-glasses']);
  assert.equal(p.bones.head.children.length, 0);
  assert.equal(p.bones.lFoot.children.length, 0);
  assert.equal(p.bones.rFoot.children.length, 0);

  // Mount Santa hat + elf shoes.
  mountAccessories(p, ['santa-hat', 'elf-shoes', 'unknown-id']);
  assert.equal(p.bones.head.children.length, 1);
  assert.equal(p.bones.lFoot.children.length, 1);
  assert.equal(p.bones.rFoot.children.length, 1);

  const hatMesh = p.bones.head.children[0];
  const lToeMesh = p.bones.lFoot.children[0];
  const rToeMesh = p.bones.rFoot.children[0];
  assert.equal(hatMesh.name, 'wd-santa-hat');
  assert.equal(lToeMesh.name, 'wd-elf-shoes');
  assert.equal(rToeMesh.name, 'wd-elf-shoes');
  assert.equal(hatMesh.castShadow, false);
  assert.equal(lToeMesh.castShadow, false);
  assert.equal(rToeMesh.castShadow, false);
  assert.equal(hatMesh.material, getAccessoryMaterial());
  assert.equal(lToeMesh.material, getAccessoryMaterial());
  assert.equal(rToeMesh.material, getAccessoryMaterial());
  assert.equal(lToeMesh.geometry, rToeMesh.geometry, 'left and right elf toes share geometry');

  // Idempotent: calling twice with the same ids changes nothing (exact same Mesh objects).
  mountAccessories(p, ['santa-hat', 'elf-shoes']);
  assert.equal(p.bones.head.children[0], hatMesh, 'hat mesh unchanged on repeat call');
  assert.equal(p.bones.lFoot.children[0], lToeMesh, 'left toe mesh unchanged on repeat call');
  assert.equal(p.bones.rFoot.children[0], rToeMesh, 'right toe mesh unchanged on repeat call');

  // Replacing a hat removes the old one and never mounts two hats even when two hat ids are passed.
  mountAccessories(p, ['snow-beanie', 'antlers', 'elf-shoes']);
  assert.equal(p.bones.head.children.length, 1, 'never mounts two hats');
  assert.equal(p.bones.head.children[0].name, 'wd-snow-beanie');
  assert.equal(hatMesh.parent, null, 'old Santa hat detached');
  assert.equal(p.bones.lFoot.children[0], lToeMesh, 'elf shoes kept untouched when only hat changed');

  // Empty list removes everything.
  mountAccessories(p, []);
  assert.equal(p.bones.head.children.length, 0);
  assert.equal(p.bones.lFoot.children.length, 0);
  assert.equal(p.bones.rFoot.children.length, 0);

  // Safe after dispose().
  p.dispose();
  assert.doesNotThrow(() => mountAccessories(p, ['antlers', 'elf-shoes']));
  assert.doesNotThrow(() => mountAccessories(p, []));
  assert.doesNotThrow(() => setAccessoryLod(p, 1));
  assert.doesNotThrow(() => mountAccessories(null, ['santa-hat']));
});

test('setAccessoryLod hides only elf-shoe toes at LOD 1, keeps hats visible, and cooperates with fade.held', () => {
  const p = makeFakePerson({ fade: { t: 0, dur: 0.35, held: [] } });

  // Mounted during fade-in: hidden and registered in fade.held.
  mountAccessories(p, ['antlers', 'elf-shoes']);
  const hat = p.bones.head.children[0];
  const toes = [p.bones.lFoot.children[0], p.bones.rFoot.children[0]];
  assert.equal(hat.visible, false, 'hat waits while body fades in');
  assert.equal(toes[0].visible, false, 'left toe waits while body fades in');
  assert.equal(toes[1].visible, false, 'right toe waits while body fades in');
  assert.ok(p.fade.held.includes(hat));
  assert.ok(p.fade.held.includes(toes[0]) && p.fade.held.includes(toes[1]));

  // Switching to LOD 1 during fade-in removes toes from fade.held so fade release will not show them.
  setAccessoryLod(p, 1);
  assert.ok(p.fade.held.includes(hat), 'hat remains held for fade release');
  assert.ok(!p.fade.held.includes(toes[0]) && !p.fade.held.includes(toes[1]), 'LOD 1 toes unheld');

  // Simulate fade reaching 60% and finishing.
  for (const o of p.fade.held) o.visible = true;
  p.fade = null;
  assert.equal(hat.visible, true, 'hat visible at LOD 1 after fade');
  assert.equal(toes[0].visible, false, 'left toe stays hidden at LOD 1');
  assert.equal(toes[1].visible, false, 'right toe stays hidden at LOD 1');

  // Switching back to LOD 0 shows toes; LOD 1 hides only toes.
  setAccessoryLod(p, 0);
  assert.equal(hat.visible, true);
  assert.equal(toes[0].visible, true);
  assert.equal(toes[1].visible, true);

  setAccessoryLod(p, 1);
  assert.equal(hat.visible, true, 'hat stays visible at LOD 1');
  assert.equal(toes[0].visible, false);
  assert.equal(toes[1].visible, false);

  p.dispose();
});

test('applyWearShader defaults to off, sets glove/elf-shoe/sweater uniforms, ignores unknowns, and clears cleanly', () => {
  const mat = makeFakeMaterial();
  const u = mat.userData.recolor;
  assert.equal(mat.customProgramCacheKey(), 'real-person-v14');

  // Defaults are off so the ambient crowd and plain looks are unaffected.
  assert.equal(u.uWdSweater.value, 0);
  assert.equal(u.uWdGloveOn.value, 0);
  assert.equal(u.uWdShoeOn.value, 0);

  // Set Nordic sweater + red gloves + elf shoes + unknown.
  applyLook(mat, { top: 0x112233, shoes: 0x445566 });
  applyWearShader(mat, ['sweater-nordic', 'gloves-red', 'elf-shoes', 'not-a-piece']);
  assert.equal(u.uWdSweater.value, 1);
  assert.equal(u.uWdGloveOn.value, 1);
  assert.equal(u.uWdShoeOn.value, 1);

  const expectedNordic = new THREE.Color(accessoryColor('sweater-nordic'));
  assert.ok(Math.hypot(u.uWdSweaterCol.value.x - expectedNordic.r, u.uWdSweaterCol.value.y - expectedNordic.g, u.uWdSweaterCol.value.z - expectedNordic.b) < 1e-6);

  // Switch to Ugly sweater only: gloves and elf shoes turn off, look uniforms untouched.
  applyWearShader(mat, ['sweater-ugly']);
  assert.equal(u.uWdSweater.value, 2);
  assert.equal(u.uWdGloveOn.value, 0);
  assert.equal(u.uWdShoeOn.value, 0);
  const expectedUgly = new THREE.Color(accessoryColor('sweater-ugly'));
  assert.ok(Math.hypot(u.uWdSweaterCol.value.x - expectedUgly.r, u.uWdSweaterCol.value.y - expectedUgly.g, u.uWdSweaterCol.value.z - expectedUgly.b) < 1e-6);

  // Clear restores all wardrobe uniforms to off while keeping base look uniforms intact.
  applyWearShader(mat, []);
  assert.equal(u.uWdSweater.value, 0);
  assert.equal(u.uWdGloveOn.value, 0);
  assert.equal(u.uWdShoeOn.value, 0);
  assert.equal(u.uTopOn.value, 1);
  assert.equal(u.uShoeOn.value, 1);

  // Safe on null or foreign material.
  assert.doesNotThrow(() => applyWearShader(null, ['gloves-red']));
  assert.doesNotThrow(() => applyWearShader(new THREE.MeshBasicMaterial(), ['sweater-ugly']));
  mat.dispose();
});

test('1,000 mount/unmount cycles reuse cached geometries and material without creating new GPU resources', () => {
  const p = makeFakePerson();
  const geos = new Set();
  const mats = new Set();
  const allSets = [
    ['santa-hat', 'elf-shoes', 'gloves-red', 'sweater-nordic'],
    ['snow-beanie', 'sweater-ugly'],
    ['antlers', 'elf-shoes'],
    [],
  ];
  for (let i = 0; i < 1000; i++) {
    mountAccessories(p, allSets[i % allSets.length]);
    for (const m of p.wardrobeMeshes) {
      geos.add(m.geometry);
      mats.add(m.material);
    }
  }
  mountAccessories(p, []);
  assert.equal(geos.size, 4, 'only the 4 cached accessory geometries ever exist');
  assert.equal(mats.size, 1, 'only 1 shared material ever exists');
  assert.equal(p.bones.head.children.length, 0);
  assert.equal(p.bones.lFoot.children.length, 0);
  assert.equal(p.bones.rFoot.children.length, 0);
  p.dispose();
});

test('real Rocketbox bodies: Santa hat and Snowflake beanie press hair, Antlers press no hair, and [] restores plain mesh', async () => {
  const asset = await loadAsset('m04', { full: true });
  const p = makePerson(asset);
  const plain0 = p.lod0.geometry;
  const plain1 = p.lod1.geometry;
  p.update(0, { speed: 0, grounded: true });

  // Santa hat presses curly hair and mounts one mesh on head.
  mountAccessories(p, ['santa-hat', 'elf-shoes', 'gloves-red', 'sweater-ugly']);
  assert.notEqual(p.lod0.geometry, plain0, 'santa-hat presses m04 hair on LOD0');
  assert.notEqual(p.lod1.geometry, plain1, 'santa-hat presses m04 hair on LOD1');
  assert.ok(p.bones.head.children.some((c) => c.name === 'wd-santa-hat'));
  assert.ok(p.bones.lToe.children.some((c) => c.name === 'wd-elf-shoes'));
  assert.ok(p.bones.rToe.children.some((c) => c.name === 'wd-elf-shoes'));

  // Snow beanie presses hair with its own fit.
  mountAccessories(p, ['snow-beanie']);
  assert.notEqual(p.lod0.geometry, plain0, 'snow-beanie presses m04 hair');
  assert.equal(p.bones.lToe.children.filter((c) => c.name === 'wd-elf-shoes').length, 0);

  // Antlers press NO hair (plain geometry restored).
  mountAccessories(p, ['antlers']);
  assert.equal(p.lod0.geometry, plain0, 'antlers press no hair on LOD0');
  assert.equal(p.lod1.geometry, plain1, 'antlers press no hair on LOD1');
  assert.ok(p.bones.head.children.some((c) => c.name === 'wd-antlers'));

  // Frost Crown presses NO hair and Golem Scarf mounts cleanly on spine2.
  mountAccessories(p, ['frost-crown', 'golem-scarf']);
  assert.equal(p.lod0.geometry, plain0, 'frost-crown presses no hair on LOD0');
  assert.ok(p.bones.head.children.some((c) => c.name === 'wd-frost-crown'));
  assert.ok(p.bones.spine2.children.some((c) => c.name === 'wd-golem-scarf'));

  // Removing all restores everything cleanly.
  mountAccessories(p, []);
  assert.equal(p.lod0.geometry, plain0);
  assert.equal(p.lod1.geometry, plain1);
  assert.equal(p.bones.head.children.filter((c) => c.name.startsWith('wd-')).length, 0);
  assert.equal(p.bones.spine2.children.filter((c) => c.name.startsWith('wd-')).length, 0);

  // Safe after dispose().
  p.dispose();
  assert.doesNotThrow(() => mountAccessories(p, ['santa-hat', 'elf-shoes']));
  assert.doesNotThrow(() => mountAccessories(p, []));
});
