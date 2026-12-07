// Issue #103: two quality switches in a row (medium, then low, before the loader has run the first one's batches) must
// not tell the glass listeners about the overtaken tier again. Before the guard in src/real/materials/index.js the
// queued medium batch set the tier back and announced it: high -> medium -> low -> medium -> low.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createMaterialRegistry } from '../../src/real/core/materials.js';
import { createLoader } from '../../src/real/core/loader.js';
import { createMaterialsController, PBR_IDS } from '../../src/real/materials/index.js';

function setup(quality = 'high') {
  const ctx = { THREE, quality, events: new EventTarget(), renderer: { capabilities: { getMaxAnisotropy: () => 16 } }, getPlayer: () => ({ x: 0, z: 0 }) };
  ctx.real = { materials: createMaterialRegistry(THREE), loader: createLoader(ctx, () => {}) };
  const requested = [];
  const api = createMaterialsController(ctx, { loadTexture: async (_T, url) => { requested.push(url); return new THREE.Texture(); } });
  const glass = [], brick = [];
  ctx.real.materials.get('glass').userData.realMaterial.onUpdate((m) => glass.push(m.tier));
  ctx.real.materials.get('brick_red').userData.realMaterial.onUpdate((m) => brick.push(m.tier));
  const setQuality = (q) => { ctx.quality = q; ctx.events.dispatchEvent(new CustomEvent('quality', { detail: { quality: q } })); };
  return { ctx, api, requested, glass, brick, setQuality };
}

test('medium then low without waiting: glass listeners hear high, medium, low and nothing of the overtaken tier again', async () => {
  const s = setup('high');
  s.ctx.real.loader.start();
  await s.ctx.real.loader.idle();
  assert.deepEqual(s.glass, ['high']);
  s.requested.length = 0;
  s.setQuality('medium');
  s.setQuality('low');
  await s.ctx.real.loader.idle();
  assert.deepEqual(s.glass, ['high', 'medium', 'low']);
  assert.equal(s.api.getTier(), 'low');
  assert.equal(s.ctx.real.materials.get('glass').userData.realMaterial.tier, 'low');
  // the overtaken medium batches fetch nothing; every material ends on the low textures
  assert.equal(s.requested.length, PBR_IDS.length * 3);
  assert.ok(s.requested.every((u) => u.includes('/pbr/low/')), 'only low textures are requested');
  assert.deepEqual(s.brick, ['high', 'low']);
  assert.equal(s.ctx.real.materials.get('brick_red').userData.realMaterial.tier, 'low');
});

test('three switches in a row, and a switch before Play: the last one wins, no tier is announced twice in a row or out of order', async () => {
  const s = setup('high');
  // before Play nothing has loaded: the first batches are still queued when the quality changes
  s.setQuality('low');
  s.setQuality('medium');
  s.setQuality('high');
  s.setQuality('low');
  s.ctx.real.loader.start();
  await s.ctx.real.loader.idle();
  assert.deepEqual(s.glass, ['high', 'low', 'medium', 'high', 'low']);
  assert.equal(s.api.getTier(), 'low');
  assert.ok(s.requested.length === PBR_IDS.length * 3 && s.requested.every((u) => u.includes('/pbr/low/')));
  assert.deepEqual(s.brick, ['low']);
});

test('a disposed controller runs none of its queued batches, also when its generation is still the current one', async () => {
  // the first batches (queued before Play, generation 0) are still current when the controller is disposed. They take
  // the tier from the loader, so a quality that changed meanwhile would be announced by a batch of a dead controller
  // if only the generation were checked
  const s = setup('high');
  s.api.dispose();
  s.ctx.quality = 'low';
  s.ctx.real.loader.start();
  await s.ctx.real.loader.idle();
  assert.equal(s.requested.length, 0);
  assert.deepEqual(s.glass, ['high']);
  assert.equal(s.api.getTier(), 'high');
  assert.equal(s.ctx.real.materials.get('glass').userData.realMaterial.tier, 'high');
});

test('two switches, then dispose: nothing more is announced', async () => {
  const s = setup('high');
  s.setQuality('medium');
  s.setQuality('low');
  s.api.dispose();
  s.ctx.real.loader.start();
  await s.ctx.real.loader.idle();
  assert.equal(s.requested.length, 0);
  assert.deepEqual(s.glass, ['high', 'medium', 'low']);
});
