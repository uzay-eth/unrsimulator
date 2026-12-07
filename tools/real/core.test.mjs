import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createMaterialRegistry } from '../../src/real/core/materials.js';
import { createLoader } from '../../src/real/core/loader.js';

test('meshes holding the fallback see the registered material', () => {
  const materials = createMaterialRegistry(THREE);
  const mesh = new THREE.Mesh(undefined, materials.get('sandstone'));
  const stone = new THREE.MeshStandardMaterial({color: 0xcba681});
  materials.register('sandstone', stone);
  assert.equal(mesh.material, materials.get('sandstone'));
  assert.equal(mesh.material.color.getHex(), 0xcba681);
});

test('Play unlocks the queue; jobs use current position and quality after every completion', async () => {
  const player = { x: 10, z: 0 };
  const ctx = { quality: 'high', getPlayer: () => player };
  const busy = [], order = [];
  const loader = createLoader(ctx, value => busy.push(value));
  for (const x of [-5, 20, 10]) {
    loader.enqueue({ x, z: 0, load(tier) {
      order.push([x, tier]);
      if (x === 10) { player.x = -4; ctx.quality = 'low'; }
    }});
  }
  const failure = loader.enqueue({ load() { throw Error('unavailable'); } });
  const rejected = assert.rejects(failure, /unavailable/);
  const idle = loader.idle();
  assert.deepEqual(order, []);
  loader.start();
  await Promise.all([idle, rejected]);
  assert.deepEqual(order, [[10, 'high'], [-5, 'low'], [20, 'low']]);
  assert.deepEqual(busy, [true, false]);
  ctx.quality = 'medium';
  assert.equal(await loader.enqueue({ load: tier => tier }), 'medium');
});

test('assets discovered in a single post-Play update also start nearest first', async () => {
  const ctx = {quality: 'medium', getPlayer: () => ({x: 0, z: 0})};
  const loader = createLoader(ctx, () => {});
  const order = [];
  loader.start();
  for (const x of [50, 10, 30]) loader.enqueue({x, z: 0, load: () => order.push(x)});
  await loader.idle();
  assert.deepEqual(order, [10, 30, 50]);
});
