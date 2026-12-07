// docs/wave2/speed: the shader programs the photographed materials need AFTER their textures arrive (after Play) are
// linked before the start screen, through stand-in textures (materials controller: withFutureTextures; engine:
// precompile). The claim under test: the program key three.js computes for a material carrying the stand-ins is the
// key it computes once the real textures are applied, so the program linked early is the one used later.
// Keys come from three.js's own WebGLPrograms (getParameters, getProgramCacheKey) with stub WebGL capabilities.
//   node --test tools/perf/after-play.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { WebGLPrograms } from '../../node_modules/three/src/renderers/webgl/WebGLPrograms.js';
import { createMaterialRegistry } from '../../src/real/core/materials.js';
import { createLoader } from '../../src/real/core/loader.js';
import { createMaterialsController, textureSlots, getMaterialSpec, PBR_IDS, GLASS_IDS } from '../../src/real/materials/index.js';
import { Engine } from '../../src/engine/engine.js';

const programs = new WebGLPrograms(
  { getRenderTarget: () => null, outputColorSpace: THREE.SRGBColorSpace, toneMapping: THREE.NoToneMapping, shadowMap: { enabled: true, type: THREE.PCFSoftShadowMap }, state: { buffers: { depth: { getReversed: () => false } } }, capabilities: {} },
  { get: () => null }, { get: () => null }, { has: () => true },
  { logarithmicDepthBuffer: false, vertexTextures: true, precision: 'highp', maxVertexUniforms: 1024 }, {}, { numPlanes: 0, numIntersection: 0 },
);
const lights = { directional: [{}], point: [], spot: [], spotLightMap: [], hemi: [{}], rectArea: [], directionalShadowMap: [{}], pointShadowMap: [], spotShadowMap: [], numSpotLightShadowsWithMaps: 0, numLightProbes: 0 };
const scene = { fog: new THREE.Fog(0xffffff, 1, 100), environment: null };
const box = new THREE.BoxGeometry();
const plain = new THREE.Mesh(box), instanced = new THREE.InstancedMesh(box, undefined, 2);
const keyOf = (material, object = plain) => programs.getProgramCacheKey(programs.getParameters(material, lights, [{}], scene, object));
const SLOT_NAMES = ['map', 'alphaMap', 'aoMap', 'bumpMap', 'displacementMap', 'emissiveMap', 'envMap', 'lightMap', 'metalnessMap', 'normalMap', 'roughnessMap'];
const filled = (m) => SLOT_NAMES.filter((s) => m[s]).sort();

function setup(quality = 'high') {
  const ctx = { THREE, quality, events: new EventTarget(), renderer: { capabilities: { getMaxAnisotropy: () => 16 } }, getPlayer: () => ({ x: 0, z: 0 }) };
  ctx.real = { materials: createMaterialRegistry(THREE), loader: createLoader(ctx, () => {}) };
  const api = createMaterialsController(ctx, { loadTexture: async () => new THREE.Texture() });
  return { ctx, api };
}

for (const quality of ['high', 'low']) {
  test(`${quality}: every photographed material, with the stand-ins, has the program key it has once its real textures are applied`, async () => {
    const { ctx, api } = setup(quality);
    const before = {}, future = {}, futureInstanced = {};
    for (const id of PBR_IDS) before[id] = keyOf(api.get(id));
    const result = api.withFutureTextures(() => {
      for (const id of PBR_IDS) {
        const m = api.get(id);
        assert.deepEqual(filled(m), [...textureSlots(getMaterialSpec(id, quality))].sort(), id);
        future[id] = keyOf(m); futureInstanced[id] = keyOf(m, instanced);
      }
      return 'done';
    });
    assert.equal(result, 'done');
    // put back: no stand-in left, and the same key as before
    for (const id of PBR_IDS) { assert.deepEqual(filled(api.get(id)), [], id); assert.equal(keyOf(api.get(id)), before[id], id); }
    // Play: the real textures arrive
    ctx.real.loader.start();
    await ctx.real.loader.idle();
    for (const id of PBR_IDS) {
      const m = api.get(id);
      assert.ok(m.map && m.map.image === undefined || m.map, id);
      // the slots the real code fills are the ones the stand-ins were in (textureSlots cannot drift from the loader)
      assert.deepEqual(filled(m), [...textureSlots(getMaterialSpec(id, quality))].sort(), `${id}: slots filled by the loader`);
      assert.equal(keyOf(m), future[id], `${id}: key with real textures = key linked ahead`);
      assert.equal(keyOf(m, instanced), futureInstanced[id], `${id}: also on an instanced mesh`);
      assert.notEqual(future[id], before[id], `${id}: and it is not the key without textures`);
    }
    assert.equal(new Set(Object.values(future)).size, PBR_IDS.length, 'one program per material');
  });
}

test('withFutureTextures: versions are raised on the way back, glass is left alone, a throw still puts everything back', () => {
  const { api } = setup('high');
  const v = Object.fromEntries(PBR_IDS.map((id) => [id, api.get(id).version]));
  const glass = Object.fromEntries(GLASS_IDS.map((id) => [id, [api.get(id).version, filled(api.get(id)).join()]]));
  assert.throws(() => api.withFutureTextures(() => { throw new Error('compile failed'); }), /compile failed/);
  for (const id of PBR_IDS) { assert.deepEqual(filled(api.get(id)), [], id); assert.ok(api.get(id).version > v[id], `${id}: version raised`); }
  for (const id of GLASS_IDS) assert.deepEqual([api.get(id).version, filled(api.get(id)).join()], glass[id], id);
});

test('withFutureTextures after the real textures have arrived (or after dispose) changes nothing', async () => {
  const { ctx, api } = setup('medium');
  ctx.real.loader.start();
  await ctx.real.loader.idle();
  const snap = () => PBR_IDS.map((id) => { const m = api.get(id); return [m.version, m.map, m.normalMap, m.roughnessMap, m.aoMap, m.metalnessMap]; });
  const a = snap();
  let ran = 0;
  api.withFutureTextures(() => { ran++; assert.deepEqual(snap(), a); });
  assert.deepEqual(snap(), a);
  api.dispose();
  api.withFutureTextures(() => { ran++; });
  assert.equal(ran, 2);
});

test('Engine.precompile: the first frame\'s programs are issued first and are the ones waited for; then the programs for the textures to come, for the photographed materials only', async () => {
  const canvas = new EventTarget();
  const gl = { isContextLost: () => false };
  const props = new Map();
  let target = null, pass = 0;
  const calls = [], polled = [];
  const r = {
    domElement: canvas, getContext: () => gl, getRenderTarget: () => target, setRenderTarget: (t) => { target = t; },
    properties: { get: (m) => { if (!props.has(m)) props.set(m, {}); return props.get(m); } },
    compile(view) {
      const n = ++pass, seen = [];
      const set = new Set();
      view.traverse((o) => { for (const m of [o.material].flat()) { if (!m) continue; set.add(m); seen.push(`${m.name}:${m.map ? 'maps' : 'plain'}`);
        r.properties.get(m).currentProgram = { isReady() { polled.push(`${m.name}:pass${n}`); return true; } }; } });
      calls.push(seen);
      return set;
    },
  };
  const scn = new THREE.Scene();
  const photo = new THREE.MeshStandardMaterial({ name: 'photo' }), other = new THREE.MeshStandardMaterial({ name: 'other' });
  scn.add(new THREE.Mesh(box, photo), new THREE.Mesh(box, other), new THREE.Mesh(box, [other, photo]));
  const standIn = new THREE.Texture();
  const catalog = { withFutureTextures(fn) { photo.map = standIn; try { return fn(new Set([photo])); } finally { photo.map = null; } } };
  const e = { renderer: r, scene: scn, camera: new THREE.PerspectiveCamera(), player: { x: 0, y: 0, z: 0 }, titleCamera() {}, atmosphere: { update() {} }, ctx: { real: { materialCatalog: catalog } } };
  await Engine.prototype.precompile.call(e, 1000);
  // pass 1: everything, as it is now. pass 2: only the objects using a photographed material, with the stand-ins in
  assert.deepEqual(calls, [['photo:plain', 'other:plain', 'other:plain', 'photo:plain'], ['photo:maps', 'other:plain', 'photo:maps']]); // the multi-material mesh is in both
  assert.deepEqual([...new Set(polled)].sort(), ['other:pass1', 'photo:pass1'], 'waited for the first frame\'s programs, not the later ones');
  assert.equal(photo.map, null);

  // a skin without the catalog (classic, realm): one compile, as before
  calls.length = 0; polled.length = 0; pass = 0; props.clear();
  await Engine.prototype.precompile.call({ ...e, ctx: { real: null } }, 1000);
  assert.equal(calls.length, 1);
  assert.deepEqual([...new Set(polled)].sort(), ['other:pass1', 'photo:pass1']);

  // a catalog that throws: the first frame's programs are still issued and waited for
  calls.length = 0; polled.length = 0; pass = 0; props.clear();
  const warn = console.warn; let warned = 0; console.warn = () => { warned++; };
  try { await Engine.prototype.precompile.call({ ...e, ctx: { real: { materialCatalog: { withFutureTextures() { throw new Error('x'); } } } } }, 1000); } finally { console.warn = warn; }
  assert.equal(calls.length, 1);
  assert.equal(warned, 1);
  assert.deepEqual([...new Set(polled)].sort(), ['other:pass1', 'photo:pass1']);

  // no photographed material among what is shown: no second compile
  calls.length = 0; pass = 0; props.clear();
  await Engine.prototype.precompile.call({ ...e, ctx: { real: { materialCatalog: { withFutureTextures: (fn) => fn(new Set([new THREE.MeshStandardMaterial()])) } } } }, 1000);
  assert.equal(calls.length, 1);
});

// --- one upload per frame -------------------------------------------------------------------------------------------
// frames are stepped by hand: nextFrame() resolves when the test calls step()
function stepped(quality = 'high') {
  const waiting = [];
  const log = [];
  let frame = 0;
  const ctx = { THREE, quality, events: new EventTarget(), getPlayer: () => ({ x: 0, z: 0 }),
    renderer: { capabilities: { getMaxAnisotropy: () => 16 }, initTexture(tex) { log.push({ frame, tex, kind: tex.userData.kind, id: tex.userData.id, configured: tex.wrapS === THREE.RepeatWrapping && tex.version > 0 }); } } };
  ctx.real = { materials: createMaterialRegistry(THREE), loader: createLoader(ctx, () => {}) };
  const made = [];
  const api = createMaterialsController(ctx, {
    nextFrame: () => new Promise((resolve) => waiting.push(resolve)),
    loadTexture: async (_T, url) => { const t = new THREE.Texture(); const m = url.match(/([^/]+)\/(color|normal|orm)\.[a-z0-9]+$/); t.userData = { id: m?.[1], kind: m?.[2] }; made.push(t); return t; },
  });
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  const step = async () => { frame++; const w = waiting.shift(); if (w) w(); await settle(); return !!w || waiting.length > 0; };
  const withMaps = () => PBR_IDS.filter((id) => api.get(id).map);
  return { ctx, api, log, made, step, settle, withMaps, frameNo: () => frame, waiting };
}

test('after Play, a frame carries one material\'s colour map, or its two smaller maps, never more; a material takes its maps only after all three were uploaded', async () => {
  const h = stepped('high');
  h.ctx.real.loader.start();
  await h.settle();
  assert.equal(h.log.length, 0, 'nothing is uploaded in the frame the images arrive in');
  let before = 0, guard = 0;
  const firstWithMaps = {};
  while (h.withMaps().length < PBR_IDS.length && guard++ < 1000) {
    await h.step();
    for (const id of h.withMaps()) firstWithMaps[id] ??= h.frameNo();
    before = h.log.length;
  }
  assert.equal(h.withMaps().length, PBR_IDS.length, 'every material got its textures');
  assert.equal(h.log.length, PBR_IDS.length * 3);
  assert.ok(h.log.every((u) => u.configured), 'wrap, filters and colour space are set before the upload (they decide what is uploaded)');
  const byFrame = new Map();
  for (const u of h.log) byFrame.set(u.frame, [...(byFrame.get(u.frame) || []), u]);
  for (const [frame, ups] of byFrame) {
    const kinds = ups.map((u) => u.kind).sort().join('+');
    assert.ok(kinds === 'color' || kinds === 'normal+orm', `frame ${frame}: ${kinds}`);
    assert.equal(new Set(ups.map((u) => u.id)).size, 1, `frame ${frame}: one material`);
  }
  for (const id of PBR_IDS) {
    const m = api_get(h, id);
    const lastUpload = Math.max(...h.log.filter((u) => [m.map, m.normalMap, m.roughnessMap].some((t) => t.userData.id === u.id && t.userData.kind === u.kind)).map((u) => u.frame));
    assert.ok(firstWithMaps[id] >= lastUpload, `${id}: maps at frame ${firstWithMaps[id]}, last upload at ${lastUpload}`);
  }
  assert.ok(byFrame.size === PBR_IDS.length * 2);
});
function api_get(h, id) { return h.api.get(id); }

test('a quality switch while uploads are spread: the overtaken images are let go, never put on a material, and nothing more of them is uploaded', async () => {
  const h = stepped('high');
  h.ctx.real.loader.start();
  await h.settle();
  await h.step(); // the first material's colour map is uploaded
  assert.equal(h.log.length, 1);
  const old = [...h.made];
  let disposedOld = 0;
  for (const t of old) t.addEventListener('dispose', () => { disposedOld++; });
  h.ctx.quality = 'low';
  h.ctx.events.dispatchEvent(new CustomEvent('quality', { detail: { quality: 'low' } }));
  let guard = 0;
  while ((h.withMaps().length < PBR_IDS.length || h.waiting.length) && guard++ < 2000) await h.step();
  assert.equal(h.api.getTier(), 'low');
  for (const id of PBR_IDS) { const m = h.api.get(id); assert.ok(!old.includes(m.map) && !old.includes(m.normalMap) && !old.includes(m.roughnessMap), id); }
  assert.equal(disposedOld, old.length, 'every overtaken image was disposed');
  assert.equal(h.log.filter((u) => old.includes(u.tex)).length, 1, 'only the upload made before the switch');
  assert.equal(h.log.filter((u) => !old.includes(u.tex)).length, PBR_IDS.length * 3);
});

test('dispose while uploads are spread: nothing is put on a material afterwards', async () => {
  const h = stepped('medium');
  h.ctx.real.loader.start();
  await h.settle();
  await h.step();
  h.api.dispose();
  for (let i = 0; i < 400; i++) await h.step();
  assert.equal(h.withMaps().length, 0);
  assert.equal(h.log.length, 1);
});

test('a renderer that cannot upload ahead (no initTexture, or one that throws) still gets every material its textures', async () => {
  for (const initTexture of [undefined, () => { throw new Error('lost'); }]) {
    const ctx = { THREE, quality: 'high', events: new EventTarget(), renderer: { capabilities: { getMaxAnisotropy: () => 16 }, initTexture }, getPlayer: () => ({ x: 0, z: 0 }) };
    ctx.real = { materials: createMaterialRegistry(THREE), loader: createLoader(ctx, () => {}) };
    const api = createMaterialsController(ctx, { loadTexture: async () => new THREE.Texture() });
    ctx.real.loader.start();
    await ctx.real.loader.idle();
    assert.equal(PBR_IDS.filter((id) => api.get(id).map).length, PBR_IDS.length);
  }
});
