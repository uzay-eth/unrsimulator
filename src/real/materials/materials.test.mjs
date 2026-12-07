import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as THREE from 'three';
import { createMaterialRegistry } from '../core/materials.js';
import { createLoader } from '../core/loader.js';
import {
  register,
  createMaterialsController,
  PBR_IDS,
  GLASS_IDS,
  MATERIAL_IDS,
  MATERIAL_ALIASES,
  getMaterialSpec,
} from './index.js';
import {
  transformStochUv,
  unrotateStochNormalXY,
  STOCHASTIC_NORMAL_GLSL,
} from './shaders.js';

const ROOT = path.resolve(import.meta.dirname, '../../..');

function makeMockContext(quality = 'high') {
  const events = new EventTarget();
  const ctx = {
    THREE,
    quality,
    events,
    renderer: { capabilities: { getMaxAnisotropy: () => 16 } },
    getPlayer: () => ({ x: 0, z: 0 }),
  };
  ctx.real = {
    materials: createMaterialRegistry(THREE),
    loader: createLoader(ctx, () => {}),
  };
  return ctx;
}

test('all 39 canonical materials and 18 aliases register synchronously with zero pre-Play fetches', () => {
  const ctx = makeMockContext('high');
  const requested = [];
  createMaterialsController(ctx, {
    loadTexture: async (_THREE, url) => {
      requested.push(url);
      return new THREE.Texture();
    },
  });

  // Zero fetches before Play (loader.start())
  assert.equal(requested.length, 0);

  // Glass variants retain MeshPhysicalMaterial subclass
  for (const id of GLASS_IDS) {
    const mat = ctx.real.materials.get(id);
    assert.ok(mat.isMeshPhysicalMaterial, `${id} should be MeshPhysicalMaterial`);
    assert.equal(mat.userData.realMaterial.loaded, true);
  }

  // All 36 PBR sets are registered as MeshStandardMaterial with calibrated fallback color
  assert.equal(PBR_IDS.length, 36);
  assert.equal(MATERIAL_IDS.length, 39);
  for (const id of PBR_IDS) {
    const mat = ctx.real.materials.get(id);
    assert.ok(mat.isMeshStandardMaterial, `${id} should be MeshStandardMaterial`);
    assert.equal(mat.map, null);
    assert.equal(mat.userData.realMaterial.id, id);
    assert.equal(mat.userData.realMaterial.loaded, false);
  }

  // Aliases point to the exact same shared Material instance
  for (const [alias, canonical] of Object.entries(MATERIAL_ALIASES)) {
    assert.equal(
      ctx.real.materials.get(alias),
      ctx.real.materials.get(canonical),
      `alias ${alias} must share instance with ${canonical}`
    );
  }
});

test('Play triggers tier-correct WebP loading, sRGB/linear spaces, anisotropy, repeat, and white albedo reset', async () => {
  const ctx = makeMockContext('high');
  const requested = [];
  createMaterialsController(ctx, {
    loadTexture: async (_THREE, url) => {
      requested.push(url);
      return new THREE.Texture();
    },
  });

  ctx.real.loader.start();
  await ctx.real.loader.idle();

  assert.equal(requested.length, PBR_IDS.length * 3);
  assert.ok(requested.every((u) => u.startsWith('./real/pbr/high/') && u.endsWith('.webp')));

  const brick = ctx.real.materials.get('brick_red');
  assert.equal(brick.color.getHex(), 0xffffff);
  assert.ok(brick.map && brick.normalMap && brick.roughnessMap && brick.aoMap);
  assert.equal(brick.map.colorSpace, THREE.SRGBColorSpace);
  assert.equal(brick.normalMap.colorSpace, THREE.NoColorSpace);
  assert.equal(brick.roughnessMap.colorSpace, THREE.NoColorSpace);
  assert.equal(brick.aoMap.channel, 0);
  assert.equal(brick.map.wrapS, THREE.RepeatWrapping);
  assert.equal(brick.map.minFilter, THREE.LinearMipmapLinearFilter);
  assert.equal(brick.map.anisotropy, 16);
  assert.equal(brick.map.repeat.x, 0.5); // tileMeters = 2.0
  assert.equal(brick.userData.realMaterial.loaded, true);

  // Alias sees the exact same loaded textures immediately
  assert.equal(ctx.real.materials.get('red_brick').map, brick.map);

  // Metal materials also bind metalnessMap from ORM B channel
  const metal = ctx.real.materials.get('metal_panel');
  assert.equal(metal.metalnessMap, metal.roughnessMap);
});

test('quality event switches texture tier, syncs glass tier metadata, fires onUpdate, and disposes previous GPU textures', async () => {
  const ctx = makeMockContext('high');
  let disposedCount = 0;
  const requested = [];
  createMaterialsController(ctx, {
    loadTexture: async (_THREE, url) => {
      requested.push(url);
      const t = new THREE.Texture();
      t.dispose = () => { disposedCount += 1; };
      return t;
    },
  });

  const brickUpdates = [];
  const glassUpdates = [];
  ctx.real.materials.get('brick_red').userData.realMaterial.onUpdate((m) => brickUpdates.push([m.tier, m.revision]));
  ctx.real.materials.get('glass').userData.realMaterial.onUpdate((m) => glassUpdates.push([m.tier, m.revision]));

  ctx.real.loader.start();
  await ctx.real.loader.idle();
  assert.equal(disposedCount, 0);
  assert.deepEqual(brickUpdates, [['high', 1]]);
  assert.deepEqual(glassUpdates, [['high', 1]]);

  requested.length = 0;
  ctx.quality = 'low';
  ctx.events.dispatchEvent(new CustomEvent('quality', { detail: { quality: 'low' } }));
  await ctx.real.loader.idle();

  assert.equal(requested.length, PBR_IDS.length * 3);
  assert.ok(requested.every((u) => u.startsWith('./real/pbr/low/')));
  assert.equal(disposedCount, PBR_IDS.length * 3);
  assert.equal(ctx.real.materials.get('brick_red').map.anisotropy, 4);
  assert.equal(ctx.real.materials.get('brick_red').userData.realMaterial.tier, 'low');
  assert.equal(ctx.real.materials.get('glass').userData.realMaterial.tier, 'low');
  assert.equal(ctx.real.materials.get('glass_curtain').userData.realMaterial.tier, 'low');
  assert.deepEqual(brickUpdates, [['high', 1], ['low', 2]]);
  assert.deepEqual(glassUpdates, [['high', 1], ['low', 2]]);
});

test('failed texture fetches keep fallback material without throwing', async () => {
  const ctx = makeMockContext('medium');
  const origWarn = console.warn;
  console.warn = () => {};
  try {
    createMaterialsController(ctx, {
      loadTexture: async (_THREE, url) => {
        if (url.includes('/granite/')) throw new Error('network error');
        return new THREE.Texture();
      },
    });
    const granite = ctx.real.materials.get('granite');
    const fallbackHex = granite.color.getHex();
    ctx.real.loader.start();
    await ctx.real.loader.idle();
    assert.equal(granite.map, null);
    assert.equal(granite.color.getHex(), fallbackHex);
    assert.equal(granite.userData.realMaterial.loaded, false);
    assert.ok(ctx.real.materials.get('sandstone').map);
  } finally {
    console.warn = origWarn;
  }
});

test('every shipped WebP texture in manifest exists on disk with documented photographic captureMethod, bytes, and sha256', () => {
  const fullManifest = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'manifest.json'), 'utf8'));
  const byId = new Map(fullManifest.materials.map((m) => [m.id, m]));
  const allowedCapture = new Set(['PolyHavenPhotoscan', 'PBRPhotogrammetry', 'PBRMultiAngle', 'PBRApproximated']);
  for (const id of PBR_IDS) {
    const entry = byId.get(id);
    assert.ok(entry, `missing manifest entry for ${id}`);
    assert.ok(
      allowedCapture.has(entry.captureMethod),
      `${id} (${entry.source}:${entry.assetId}) has non-photographed captureMethod=${entry.captureMethod}`
    );
    for (const tier of ['high', 'medium', 'low']) {
      assert.ok(getMaterialSpec(id, tier), `missing runtime spec for ${id}/${tier}`);
      const files = entry.tiers[tier];
      for (const key of ['color', 'normal', 'orm']) {
        const f = files[key];
        const abs = path.join(ROOT, f.path);
        assert.ok(fs.existsSync(abs), `missing file ${f.path}`);
        const buf = fs.readFileSync(abs);
        assert.equal(buf.length, f.bytes, `byte mismatch on ${f.path}`);
        const sha = crypto.createHash('sha256').update(buf).digest('hex');
        assert.equal(sha, f.sha256, `sha256 mismatch on ${f.path}`);
      }
    }
  }
});

test('stochastic normal reconstruction uses transpose pullback (directional-normal regression)', () => {
  // Verify exact GLSL transpose formula on all 3 taps inside shaders.js
  for (const k of [1, 2, 3]) {
    const expected = `n${k}.xy = vec2(t.rot${k}.x * n${k}.x - t.rot${k}.y * n${k}.y, t.rot${k}.y * n${k}.x + t.rot${k}.x * n${k}.y);`;
    assert.ok(STOCHASTIC_NORMAL_GLSL.includes(expected), `missing transpose un-rotation for tap ${k}`);
  }

  // Numerical finite-difference heightfield test:
  // Height field H(u', v') = gx * u' + gy * v' has texture-space tangent normal (-gx, -gy) before normalization.
  // When sampled at uv' = m * uv, the apparent mesh-space height is H(m * uv) and its true mesh-space
  // tangent normal must match -(dH/du, dH/dv) = m^T * (-gx, -gy) for every rotation angle.
  const eps = 1e-5;
  for (const deg of [0, 37, 90, 143, 180, 270, -63]) {
    const rad = (deg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    for (const [gx, gy] of [[1, 0], [0, 1], [0.6, -0.8], [-0.3, 0.7]]) {
      const H = (u, v) => {
        const [up, vp] = transformStochUv(c, s, u, v);
        return gx * up + gy * vp;
      };
      const trueNx = -(H(eps, 0) - H(-eps, 0)) / (2 * eps);
      const trueNy = -(H(0, eps) - H(0, -eps)) / (2 * eps);
      const [reconNx, reconNy] = unrotateStochNormalXY(c, s, -gx, -gy);
      assert.ok(Math.abs(reconNx - trueNx) < 1e-6, `deg=${deg} nx mismatch: ${reconNx} vs ${trueNx}`);
      assert.ok(Math.abs(reconNy - trueNy) < 1e-6, `deg=${deg} ny mismatch: ${reconNy} vs ${trueNy}`);
    }
  }
});

test('exported register(ctx) installs catalog on ctx.real', () => {
  const ctx = makeMockContext('high');
  register(ctx);
  assert.ok(ctx.real.materialCatalog);
  assert.equal(ctx.real.materialCatalog.listIds().length, 39);
});

test('material probes recognize both stamped and dev request paths', async () => {
  const { pbrRequestTier } = await import('./tools/pbr-request.mjs');
  const base = 'https://example.org/campus/real/';
  assert.equal(pbrRequestTier(base + 'pbr/high/tile/color.webp'), 'high');
  assert.equal(pbrRequestTier(base + 'a'.repeat(64) + '/pbr/medium/tile/orm.webp'), 'medium');
  assert.equal(pbrRequestTier(base + 'people/person.glb'), undefined);
});
