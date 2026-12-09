// Node tests for the six Nevada broom woods, glow tiers, lazy ref-counted caches, and flight trail/sparkle VFX.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { WOODS, WOOD_IDS, glowTier, cleanSkin } from '../../shared/broom.js';
import {
  WOOD_LOOKS,
  GLOW_TIERS,
  PINE_LEGACY_COLORS,
  PINE_LEGACY_MATERIALS,
  MAX_TRAILS,
  woodLookFor,
  glowSpecFor,
  selectNearestTrailFlyers,
} from './woods-look.js';
import { BROOM_METRICS, createBroomVisual, getBroomCacheStats } from '../fly/broom.js';
import { createFlightVFX } from '../fly/vfx.js';

const EXPECTED_LEGACY_PINE_COLORS = {
  wood: 0x9e5e26,
  woodWarm: 0xbc7533,
  woodLight: 0xdc994a,
  woodDark: 0x693a18,
  leather: 0x4f2e1b,
  leatherLight: 0x70462a,
  leatherDark: 0x321c10,
  twigDark: 0x6f4a24,
  twigMid: 0x9e703a,
  twigWarm: 0xc4914d,
  twigLight: 0xdcad62,
  twigTip: 0xf0d28b,
  brass: 0xe6ba4c,
  brassBright: 0xffe686,
  bronze: 0xb4863c,
};

test('woods-look.js has no THREE import and defines all six Nevada woods with distinct palettes and silhouettes', () => {
  const src = fs.readFileSync(new URL('./woods-look.js', import.meta.url), 'utf8');
  assert.ok(!/from\s+['"]three['"]/.test(src), 'woods-look.js must stay free of THREE imports');

  assert.equal(Object.keys(WOOD_LOOKS).length, WOODS.length);
  const woodColors = new Set();
  const twigColors = new Set();
  const metalColors = new Set();
  const glowColors = new Set();
  const bristleLengths = new Set();

  for (const id of WOOD_IDS) {
    const look = WOOD_LOOKS[id];
    assert.ok(look, `missing WOOD_LOOKS entry for ${id}`);
    assert.equal(look.id, id);
    assert.ok(typeof look.signature === 'string' && look.signature.length > 20, `${id} has plain-English signature`);
    woodColors.add(look.colors.wood);
    twigColors.add(look.colors.twigMid);
    metalColors.add(look.colors.brass);
    glowColors.add(look.glow.color);
    bristleLengths.add(look.shape.bristleEndZ);
    assert.equal(woodLookFor(id), look);
    assert.equal(woodLookFor({ wood: id, level: 5 }), look);
  }

  assert.equal(woodColors.size, 6, 'all six woods have distinct primary shaft colours');
  assert.equal(twigColors.size, 6, 'all six woods have distinct bristle colours');
  assert.equal(metalColors.size, 6, 'all six woods have distinct metal band colours');
  assert.equal(glowColors.size, 6, 'all six woods have distinct glow colours');
  assert.equal(bristleLengths.size, 6, 'all six woods have distinct bristle lengths');
  // Invalid wood falls back safely to starter pine
  assert.equal(woodLookFor('unknown-wood'), WOOD_LOOKS.pine);
  assert.equal(woodLookFor(null), WOOD_LOOKS.pine);
});

test('no skin and pine +0..+3 match the legacy broom palette, materials, and geometry identically', () => {
  assert.deepEqual(WOOD_LOOKS.pine.colors, EXPECTED_LEGACY_PINE_COLORS);
  assert.deepEqual(PINE_LEGACY_COLORS, EXPECTED_LEGACY_PINE_COLORS);
  assert.deepEqual(PINE_LEGACY_MATERIALS, {
    matte: { roughness: 0.66, metalness: 0.04, emissive: 0x321c08, emissiveIntensity: 0.22 },
    metal: { roughness: 0.28, metalness: 0.44, emissive: 0x543c10, emissiveIntensity: 0.38 },
  });

  const legacy = createBroomVisual(null);
  const pine0 = createBroomVisual(null, { wood: 'pine', level: 0 });
  const pine3 = createBroomVisual(null, { wood: 'pine', level: 3 });
  try {
    const getMeshes = (v) => {
      const matte = v.group.getObjectByName('BroomWoodTwigs');
      const metal = v.group.getObjectByName('BroomBrass');
      return { matte, metal };
    };
    const mLeg = getMeshes(legacy);
    const m0 = getMeshes(pine0);
    const m3 = getMeshes(pine3);

    // Identical shared BufferGeometry and Material references across no-skin, pine +0, pine +3
    assert.equal(mLeg.matte.geometry, m0.matte.geometry);
    assert.equal(mLeg.metal.geometry, m0.metal.geometry);
    assert.equal(mLeg.matte.geometry, m3.matte.geometry);
    assert.equal(mLeg.metal.geometry, m3.metal.geometry);
    assert.equal(mLeg.matte.material, m0.matte.material);
    assert.equal(mLeg.metal.material, m0.metal.material);
    assert.equal(mLeg.matte.material, m3.matte.material);
    assert.equal(mLeg.metal.material, m3.metal.material);

    // Exact legacy material properties + night readability patch, with NO glow tier patch at tier 0
    assert.equal(mLeg.matte.material.roughness, 0.66);
    assert.equal(mLeg.matte.material.metalness, 0.04);
    assert.equal(mLeg.matte.material.emissive.getHex(), 0x321c08);
    assert.equal(mLeg.matte.material.emissiveIntensity, 0.22);
    assert.equal(mLeg.matte.material.userData.__unrCharNightPatched, true);
    assert.equal(mLeg.matte.material.userData.broomGlowTier, undefined);

    assert.equal(mLeg.metal.material.roughness, 0.28);
    assert.equal(mLeg.metal.material.metalness, 0.44);
    assert.equal(mLeg.metal.material.emissive.getHex(), 0x543c10);
    assert.equal(mLeg.metal.material.emissiveIntensity, 0.38);
    assert.equal(mLeg.metal.material.userData.__unrCharNightPatched, true);
    assert.equal(mLeg.metal.material.userData.broomGlowTier, undefined);

    // Only the standard attributes from SkinnedBuilder (no extra vertex attributes added to pine)
    assert.deepEqual(
      Object.keys(mLeg.matte.geometry.attributes).sort(),
      ['color', 'normal', 'position', 'skinIndex', 'skinWeight'],
    );
  } finally {
    legacy.dispose();
    pine0.dispose();
    pine3.dispose();
  }
  assert.deepEqual(getBroomCacheStats(), { geometries: 0, materials: 0, woodIds: [], materialKeys: [] });
});

test('glow tiers are strictly ordered from +0..+3 < +4..+6 < +7..+8 < +9 and add 0 draw calls on the broom', () => {
  assert.equal(GLOW_TIERS.length, 4);
  for (let lv = 0; lv <= 9; lv++) {
    const spec = glowSpecFor('bristlecone', lv);
    assert.equal(spec.tier, glowTier(lv));
    assert.equal(spec.tierSpec, GLOW_TIERS[spec.tier]);
  }

  // Strict ordering of emission strength across tiers 0 < 1 < 2 < 3
  for (let t = 0; t < 3; t++) {
    assert.ok(GLOW_TIERS[t].bristleTip < GLOW_TIERS[t + 1].bristleTip, `bristleTip increases tier ${t}->${t + 1}`);
    assert.ok(GLOW_TIERS[t].bristleMid < GLOW_TIERS[t + 1].bristleMid, `bristleMid increases tier ${t}->${t + 1}`);
    assert.ok(GLOW_TIERS[t].metalBase < GLOW_TIERS[t + 1].metalBase, `metalBase increases tier ${t}->${t + 1}`);
  }
  assert.equal(GLOW_TIERS[0].hasGlow, false);
  assert.equal(GLOW_TIERS[1].hasGlow, true);
  assert.equal(GLOW_TIERS[1].hasTrail, false);
  assert.equal(GLOW_TIERS[2].hasTrail, true);
  assert.equal(GLOW_TIERS[2].hasSparkles, false);
  assert.equal(GLOW_TIERS[3].hasTrail, true);
  assert.equal(GLOW_TIERS[3].hasSparkles, true);

  // Every tier (0, 1, 2, 3) renders with exactly 2 visible meshes (matte + metal) and keeps night material patch
  for (const level of [0, 4, 7, 9]) {
    const v = createBroomVisual(null, { wood: 'bristlecone', level });
    try {
      const visibleMeshes = [];
      v.group.traverse((obj) => {
        if (!obj.isMesh) return;
        let p = obj;
        let vis = true;
        while (p) { if (!p.visible) { vis = false; break; } p = p.parent; }
        if (vis) visibleMeshes.push(obj);
      });
      assert.equal(visibleMeshes.length, 2, `bristlecone +${level} stays at 2 visible meshes`);
      for (const m of visibleMeshes) {
        assert.equal(m.material.userData.__unrCharNightPatched, true, `night patch retained at +${level}`);
        if (level >= 4) {
          assert.equal(m.material.userData.broomGlowTier, glowTier(level));
          assert.equal(m.material.userData.broomGlowColor, WOOD_LOOKS.bristlecone.glow.color);
        }
      }
      // 2-bone skeleton and exact BROOM_METRICS tail pivot preserved
      const matte = v.group.getObjectByName('BroomWoodTwigs');
      assert.equal(matte.skeleton.bones.length, 2);
      assert.equal(matte.skeleton.bones[1].position.y, BROOM_METRICS.tailPivotY);
      assert.equal(matte.skeleton.bones[1].position.z, BROOM_METRICS.tailPivotZ);
    } finally {
      v.dispose();
    }
  }
  assert.equal(getBroomCacheStats().geometries, 0);
  assert.equal(getBroomCacheStats().materials, 0);
});

test('all six woods build lazily, share GPU resources, swap cleanly via setSkin, and dispose without leaks', () => {
  assert.equal(getBroomCacheStats().geometries, 0);

  const visuals = [];
  const maxZs = new Map();
  try {
    // Lazy creation: creating 1 wood creates only 1 geometry pair
    const first = createBroomVisual(null, { wood: 'aspen', level: 0 });
    visuals.push(first);
    assert.deepEqual(getBroomCacheStats().woodIds, ['aspen']);

    // Second instance of aspen shares exact geometry & material
    const second = createBroomVisual(null, { wood: 'aspen', level: 2 });
    visuals.push(second);
    assert.equal(first.group.getObjectByName('BroomWoodTwigs').geometry, second.group.getObjectByName('BroomWoodTwigs').geometry);
    assert.equal(first.group.getObjectByName('BroomWoodTwigs').material, second.group.getObjectByName('BroomWoodTwigs').material);

    // Create all 6 woods and measure actual tail Z extent to confirm distinct silhouettes
    for (const id of WOOD_IDS) {
      const v = createBroomVisual(null, { wood: id, level: 0 });
      visuals.push(v);
      const pos = v.group.getObjectByName('BroomWoodTwigs').geometry.getAttribute('position');
      let maxZ = -Infinity;
      for (let i = 0; i < pos.count; i++) {
        const z = pos.getZ(i);
        if (z > maxZ) maxZ = z;
      }
      maxZs.set(id, +maxZ.toFixed(2));
    }
    assert.equal(getBroomCacheStats().geometries, 6);
    // Mahogany is shortest cropped brush; bristlecone is compact bottle-brush; sage is longest airy plume
    assert.ok(maxZs.get('mahogany') < maxZs.get('bristlecone'), `mahogany (${maxZs.get('mahogany')}) shorter than bristlecone (${maxZs.get('bristlecone')})`);
    assert.ok(maxZs.get('bristlecone') < maxZs.get('pine'), `bristlecone (${maxZs.get('bristlecone')}) shorter than pine (${maxZs.get('pine')})`);
    assert.ok(maxZs.get('sage') > maxZs.get('pine'), `sage (${maxZs.get('sage')}) longer than pine (${maxZs.get('pine')})`);

    // Dynamic setSkin swaps geometry and glow material cleanly and updates without errors
    first.setSkin({ wood: 'mahogany', level: 9 });
    assert.equal(first.group.getObjectByName('BroomWoodTwigs').material.userData.broomGlowTier, 3);
    first.update(0.016, { speed: 11.2, vy: 0.4, bank: 0.15, grounded: false, glowTime: 1.5 });
    first.setSkin(null); // reverts to starter pine +0
    assert.equal(first.group.getObjectByName('BroomWoodTwigs').material.userData.broomGlowTier, undefined);
  } finally {
    for (const v of visuals) v.dispose();
  }
  assert.deepEqual(getBroomCacheStats(), { geometries: 0, materials: 0, woodIds: [], materialKeys: [] });
});

test('vfx.js preserves 4-arg legacy behaviour and gates trails (tier 2+) and sparkles (tier 3) strictly while flying', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1.6, 0.3, 1000);
  camera.position.set(0, 4, 10);
  camera.lookAt(0, 1, 0);
  camera.updateMatrixWorld(true);

  const vfx = createFlightVFX({ scene, camera, nightFactor: () => 0 });
  try {
    const vfxGroup = scene.getObjectByName('fly-vfx');
    assert.ok(vfxGroup);
    // Exactly 2 original meshes + 2 new instanced meshes (trails & sparkles)
    assert.equal(vfxGroup.children.length, 4);
    const trailMesh = vfxGroup.getObjectByName('fly-glow-trails');
    const sparkleMesh = vfxGroup.getObjectByName('fly-glow-sparkles');
    assert.ok(trailMesh.isInstancedMesh && sparkleMesh.isInstancedMesh);
    assert.ok(trailMesh.material.side === THREE.FrontSide || trailMesh.material.forceSinglePass === true, 'trailMesh must render in a single draw call');
    assert.ok(sparkleMesh.material.side === THREE.FrontSide || sparkleMesh.material.forceSinglePass === true, 'sparkleMesh must render in a single draw call');
    assert.ok(trailMesh.material.map.image.width <= 64 && trailMesh.material.map.image.height <= 64, 'trail texture <= 64x64');
    assert.ok(sparkleMesh.material.map.image.width <= 64 && sparkleMesh.material.map.image.height <= 64, 'sparkle texture <= 64x64');

    const flight = { x: 0, y: 5, z: 0, vx: 0, vy: 0, vz: -11.2, heading: Math.PI / 2, pitch: 0, speed: 11.2, grounded: false, dashing: false };

    // 1. Legacy 4-arg call: 0 trails, 0 sparkles, both new meshes invisible
    for (let i = 0; i < 30; i++) vfx.update(1 / 60, flight, true, []);
    assert.ok(vfx.counts.streaks > 0 || vfx.counts.wisps > 0, 'legacy wind streaks / wisps active');
    assert.equal(vfx.counts.trails, 0);
    assert.equal(vfx.counts.sparkles, 0);
    assert.equal(vfx.counts.activeTrails, 0);
    assert.equal(trailMesh.visible, false);
    assert.equal(sparkleMesh.visible, false);

    // 2. Tier 1 (+4..+6): still 0 trails, 0 sparkles
    for (let i = 0; i < 30; i++) vfx.update(1 / 60, flight, true, [], { wood: 'aspen', level: 6 });
    assert.equal(vfx.counts.trails, 0);
    assert.equal(vfx.counts.sparkles, 0);
    assert.equal(trailMesh.visible, false);
    assert.equal(sparkleMesh.visible, false);

    // 3. Tier 2 (+7, +8): trails active, sparkles still 0
    for (let i = 0; i < 30; i++) vfx.update(1 / 60, flight, true, [], { wood: 'juniper', level: 7 });
    assert.ok(vfx.counts.trails > 0, 'tier 2 emits glow trail');
    assert.equal(trailMesh.visible, true);
    assert.equal(vfx.counts.sparkles, 0, 'tier 2 emits no sparkles');
    assert.equal(sparkleMesh.visible, false);

    // 4. Tier 3 (+9): both trails and sparkles active
    vfx.clear();
    for (let i = 0; i < 30; i++) vfx.update(1 / 60, flight, true, [], { wood: 'bristlecone', level: 9 });
    assert.ok(vfx.counts.trails > 0, 'tier 3 emits glow trail');
    assert.ok(vfx.counts.sparkles > 0, 'tier 3 emits sparkles');
    assert.equal(trailMesh.visible, true);
    assert.equal(sparkleMesh.visible, true);

    // 5. Grounded tier 3 broom emits no trails or sparkles
    vfx.clear();
    const groundedFlight = { ...flight, grounded: true, speed: 0 };
    for (let i = 0; i < 20; i++) vfx.update(1 / 60, groundedFlight, true, [], { wood: 'bristlecone', level: 9 });
    assert.equal(vfx.counts.trails, 0);
    assert.equal(vfx.counts.sparkles, 0);
    assert.equal(trailMesh.visible, false);
    assert.equal(sparkleMesh.visible, false);
  } finally {
    vfx.dispose();
  }
});

test('vfx.js caps active glow trails to 8 nearest to the camera', () => {
  // Pure helper test first
  const raw = [];
  for (let i = 0; i < 12; i++) raw.push({ id: i, x: 0, y: 0, z: -(i + 1) * 10 });
  // Shuffle order
  const shuffled = [raw[11], raw[2], raw[8], raw[0], raw[9], raw[4], raw[10], raw[1], raw[6], raw[3], raw[7], raw[5]];
  const top = selectNearestTrailFlyers(shuffled, shuffled.length, 0, 0, 0, MAX_TRAILS, []);
  assert.equal(top.length, 8);
  assert.deepEqual(top.map((c) => c.id), [0, 1, 2, 3, 4, 5, 6, 7]);

  // End-to-end VFX test with 12 tier-3 remote flyers at distances 10..120 m from camera
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1.6, 0.3, 1000);
  camera.position.set(0, 5, 0);
  camera.lookAt(0, 5, -100);
  camera.updateMatrixWorld(true);

  const vfx = createFlightVFX({ scene, camera, nightFactor: () => 1 });
  try {
    const remotes = [];
    for (let i = 0; i < 12; i++) {
      remotes.push({
        id: 100 + i,
        x: 0,
        y: 5,
        z: -(i + 1) * 10, // 10, 20, ..., 120 m away
        heading: Math.PI / 2,
        speed: 11.2,
        vy: 0,
        grounded: false,
        skin: { wood: WOOD_IDS[i % WOOD_IDS.length], level: 9 },
      });
    }
    for (let f = 0; f < 30; f++) {
      vfx.update(1 / 60, null, false, remotes, null);
    }
    assert.equal(vfx.counts.activeTrails, 8, 'at most 8 trails active simultaneously');
    assert.ok(vfx.counts.trails > 0);
    assert.ok(vfx.counts.sparkles > 0);

    // Every rendered trail instance must lie near the 8 closest flyers (z >= -86), never at z <= -90
    const trailMesh = scene.getObjectByName('fly-vfx').getObjectByName('fly-glow-trails');
    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    for (let i = 0; i < trailMesh.count; i++) {
      trailMesh.getMatrixAt(i, m);
      pos.setFromMatrixPosition(m);
      assert.ok(pos.z > -88, `trail instance ${i} at z=${pos.z.toFixed(1)} must belong to one of the 8 nearest flyers`);
    }
  } finally {
    vfx.dispose();
  }
});

test('BROOM_METRICS rider anchor coordinates are frozen and intact', () => {
  assert.equal(BROOM_METRICS.seatY, 0.78);
  assert.equal(BROOM_METRICS.seatZ, 0.08);
  assert.equal(BROOM_METRICS.stirrupX, 0.21);
  assert.equal(BROOM_METRICS.stirrupY, 0.41);
  assert.equal(BROOM_METRICS.stirrupZ, -0.02);
  assert.equal(BROOM_METRICS.tailPivotY, 0.715);
  assert.equal(BROOM_METRICS.tailPivotZ, 0.64);
  assert.deepEqual(cleanSkin({ wood: 'sage', level: 8 }), { wood: 'sage', level: 8 });
});
