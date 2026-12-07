// The people's textures through the game's shared texture loading (src/real/materials/load-texture.js): decoded off
// the main thread, not turned (a model's UV layout), and put on the GPU one a frame before a body is first drawn.
//   node --test tools/perf/people-textures.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { loadTex, loadPerson, texturesToGpu } from '../../src/real/people/assets.js';
import { createMaterialRegistry } from '../../src/real/core/materials.js';
import { createLoader } from '../../src/real/core/loader.js';
import { createMaterialsController } from '../../src/real/materials/index.js';

const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

test('loadTex with the shared loading: asks for a texture that is not turned, and sets colour space and anisotropy as before', async () => {
  const asked = [];
  const ctx = { real: { textureLoading: { load: async (url, o) => { asked.push([url, o]); const t = new THREE.Texture(); t.flipY = false; return t; } } } };
  const colour = await loadTex('/real/people/m01.c2.webp', {}, ctx);
  const normal = await loadTex('/real/people/m01.n1.webp', { srgb: false }, ctx);
  assert.deepEqual(asked, [['/real/people/m01.c2.webp', { flip: false }], ['/real/people/m01.n1.webp', { flip: false }]]);
  assert.equal(colour.colorSpace, THREE.SRGBColorSpace);
  assert.equal(normal.colorSpace, THREE.NoColorSpace);
  assert.equal(colour.anisotropy, 4);
  assert.equal(colour.flipY, false);
  // a caller that wants the image turned gets it turned
  await loadTex('/x.webp', { flipY: true }, ctx);
  assert.deepEqual(asked[2], ['/x.webp', { flip: true }]);
  // a failing load rejects, as it did
  const bad = { real: { textureLoading: { load: async () => { throw new Error('HTTP 404'); } } } };
  await assert.rejects(loadTex('/gone.webp', {}, bad), /404/);
});

test('texturesToGpu: nothing to wait for without the shared loading (sandboxes, tests)', async () => {
  await texturesToGpu(null, [new THREE.Texture()]);
  await texturesToGpu({ real: {} }, [new THREE.Texture()]);
});

test('the materials controller offers its loading to other loaders: one upload a frame, in turn with the materials; gone after dispose, and the restore listener stays while such textures live', async () => {
  const canvas = new EventTarget();
  const uploaded = [];
  let frames = [], live = 0, restores = 0;
  const nextFrame = () => new Promise((res) => frames.push(res));
  const frame = async () => { const f = frames; frames = []; f.forEach((res) => res()); await settle(); };
  const ctx = { THREE, quality: 'low', events: new EventTarget(), renderer: { domElement: canvas, capabilities: { getMaxAnisotropy: () => 16 }, initTexture: (t) => uploaded.push(t) }, getPlayer: () => ({ x: 0, z: 0 }) };
  ctx.real = { materials: createMaterialRegistry(THREE), loader: createLoader(ctx, () => {}) };
  const textureLoading = { load: async (url, o) => Object.assign(new THREE.Texture(), { asked: [url, o] }), restore: () => { restores++; return 0; }, live: () => live };
  const api = createMaterialsController(ctx, { nextFrame, textureLoading });
  assert.equal(typeof ctx.real.textureLoading.load, 'function');
  const t = await ctx.real.textureLoading.load('/p.webp', { flip: false });
  assert.deepEqual(t.asked, ['/p.webp', { flip: false }]);
  // three textures of one body (one of them missing): one a frame
  const a = new THREE.Texture(), b = new THREE.Texture();
  let done = false;
  ctx.real.textureLoading.toGpu([a, null, b]).then(() => { done = true; });
  await settle();
  assert.deepEqual(uploaded, []);
  await frame(); assert.deepEqual(uploaded, [a]);
  await frame(); assert.deepEqual(uploaded, [a, b]);
  assert.equal(done, true);
  // a failing upload does not reject: the texture is uploaded at first use instead
  ctx.renderer.initTexture = () => { throw new Error('context lost'); };
  const p = ctx.real.textureLoading.toGpu([new THREE.Texture()]);
  await settle();
  await frame();
  await p;
  // dispose: no more offers; with textures of other loaders still alive the restore listener stays
  live = 2;
  api.dispose();
  assert.equal(ctx.real.textureLoading, undefined);
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(restores, 1, 'their pictures still come back');
  // once those external textures are gone too, the listener removes itself on the next event
  live = 0;
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(restores, 1);
  live = 1;
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(restores, 1, 'listener was removed');
});

test('the shared toGpu skips uploading ahead while the graphics context is lost', async () => {
  const uploaded = [];
  let lost = true;
  const ctx = { THREE, quality: 'low', events: new EventTarget(), renderer: { capabilities: { getMaxAnisotropy: () => 16 }, getContext: () => ({ isContextLost: () => lost }), initTexture: (t) => uploaded.push(t) }, getPlayer: () => ({ x: 0, z: 0 }) };
  ctx.real = { materials: createMaterialRegistry(THREE), loader: createLoader(ctx, () => {}) };
  const api = createMaterialsController(ctx, { nextFrame: async () => {}, textureLoading: { load: async () => new THREE.Texture(), restore: () => 0, live: () => 0 } });
  const a = new THREE.Texture(), b = new THREE.Texture();
  await ctx.real.textureLoading.toGpu([a, b]);
  assert.deepEqual(uploaded, [], 'no initTexture on a lost context');
  lost = false;
  await ctx.real.textureLoading.toGpu([a]);
  assert.deepEqual(uploaded, [a]);
  api.dispose();
});

test('loadPerson partial failure: textures that arrived before another file failed are disposed', async () => {
  const origFetch = globalThis.fetch;
  const created = [], disposed = [];
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('people.json')) {
      return { ok: true, status: 200, json: async () => ({ people: [{ id: 'm01_fail', g: 'm' }], anims: { m: {} } }) };
    }
    return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
  };
  const ctx = {
    quality: 'high',
    real: {
      textureLoading: {
        load: async (url) => {
          if (url.includes('.n1.webp')) throw new Error('HTTP 404 normal');
          const t = new THREE.Texture();
          t.addEventListener('dispose', () => disposed.push(url));
          created.push(url);
          return t;
        },
        toGpu: async () => {},
      },
    },
  };
  try {
    await assert.rejects(loadPerson(ctx, 'm01_fail', undefined, true));
    assert.equal(created.length, 2, 'colour and mask textures arrived before normal failed');
    assert.deepEqual(disposed.sort(), created.sort(), 'both arrived textures were disposed');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('with none of them left, dispose takes the restore listener away', async () => {
  const canvas = new EventTarget();
  let restores = 0;
  const ctx = { THREE, quality: 'low', events: new EventTarget(), renderer: { domElement: canvas, capabilities: { getMaxAnisotropy: () => 16 } }, getPlayer: () => ({ x: 0, z: 0 }) };
  ctx.real = { materials: createMaterialRegistry(THREE), loader: createLoader(ctx, () => {}) };
  const api = createMaterialsController(ctx, { textureLoading: { load: async () => new THREE.Texture(), restore: () => { restores++; return 0; }, live: () => 0 } });
  api.dispose();
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(restores, 0);
});
