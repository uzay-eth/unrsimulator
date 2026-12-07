// docs/wave2/speed: src/real/materials/load-texture.js. The photographed materials' images are decoded off the main
// thread (createImageBitmap) where the browser can do it right, the decoded copy is let go once the texture is on the
// GPU, and a texture gets its picture back after a lost graphics context was restored. Against a made-up browser:
// fetch, Blob, an <img>, createImageBitmap and a WebGL context that keeps what is uploaded to it.
//   node --test tools/perf/load-texture.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { bitmapsAllowed, sameOnGpu, sameAsImage, createTextureLoading, BITMAP_OPTIONS, BITMAP_OPTIONS_UPRIGHT, TEST_PICTURES } from '../../src/real/materials/load-texture.js';
import { createMaterialRegistry } from '../../src/real/core/materials.js';
import { createLoader } from '../../src/real/core/loader.js';
import { createMaterialsController, PBR_IDS } from '../../src/real/materials/index.js';

const UA = {
  chromeMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36',
  chromeAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0',
  safari16: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Safari/605.1.15',
  safari17: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
  iphone15: 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_8 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Mobile/15E148 Safari/604.1',
  iphone18: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  chromeIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  firefox97: 'Mozilla/5.0 (X11; Linux x86_64; rv:97.0) Gecko/20100101 Firefox/97.0',
  firefox133: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
};

test('which browsers get bitmaps: as three.js\'s GLTFLoader decides (not Safari before 17, not Firefox before 98), and never without createImageBitmap', () => {
  const yes = ['chromeMac', 'chromeAndroid', 'edge', 'safari17', 'iphone18', 'firefox133'];
  for (const [name, ua] of Object.entries(UA)) assert.equal(bitmapsAllowed(ua, true), yes.includes(name), name);
  // Chrome on an iPhone is WebKit and its user agent has no Version/: the image path, as before
  assert.equal(bitmapsAllowed(UA.chromeIos, true), false);
  for (const ua of Object.values(UA)) assert.equal(bitmapsAllowed(ua, false), false);
  assert.equal(bitmapsAllowed(undefined, true), false);
});

// --- a made-up browser ----------------------------------------------------------------------------------------------
// A decoded picture is its rows, top row first (a number per row). createImageBitmap gives the test picture (16 rows)
// or a made-up "picture" blob ({ picture: name }). flip: 'honour' flips when asked, 'ignore' never flips, 'reject'
// rejects a call with options; decoder 'other' decodes a bitmap to slightly other values than an <img>; picture
// 'symmetric' is a test picture that looks the same upside down.
// The WebGL context: UNPACK_FLIP_Y turns an <img> upside down at upload and is ignored for a bitmap, as in a browser.
function fakeGl({ lost = false, throws = false } = {}) {
  const K = ['TEXTURE_2D', 'FRAMEBUFFER', 'DRAW_FRAMEBUFFER', 'READ_FRAMEBUFFER', 'COLOR_ATTACHMENT0', 'RGBA8', 'RGBA', 'UNSIGNED_BYTE', 'NONE',
    'TEXTURE_BINDING_2D', 'DRAW_FRAMEBUFFER_BINDING', 'READ_FRAMEBUFFER_BINDING', 'UNPACK_FLIP_Y_WEBGL', 'UNPACK_PREMULTIPLY_ALPHA_WEBGL', 'UNPACK_COLORSPACE_CONVERSION_WEBGL', 'UNPACK_ALIGNMENT'];
  const state = { TEXTURE_BINDING_2D: { name: 'the game\'s texture' }, DRAW_FRAMEBUFFER_BINDING: { name: 'a render target' }, READ_FRAMEBUFFER_BINDING: null,
    UNPACK_FLIP_Y_WEBGL: false, UNPACK_PREMULTIPLY_ALPHA_WEBGL: true, UNPACK_COLORSPACE_CONVERSION_WEBGL: 'BROWSER_DEFAULT', UNPACK_ALIGNMENT: 1 };
  const live = { textures: 0, framebuffers: 0 }, uploads = [];
  const gl = {
    ...Object.fromEntries(K.map((k) => [k, k])), state, live, uploads,
    isContextLost: () => lost,
    getParameter: (k) => state[k],
    createTexture() { live.textures++; return { rows: null }; },
    deleteTexture() { live.textures--; },
    createFramebuffer() { live.framebuffers++; return { texture: null }; },
    deleteFramebuffer() { live.framebuffers--; },
    bindTexture(_target, t) { state.TEXTURE_BINDING_2D = t; },
    bindFramebuffer(target, f) { if (target !== 'READ_FRAMEBUFFER') state.DRAW_FRAMEBUFFER_BINDING = f; if (target !== 'DRAW_FRAMEBUFFER') state.READ_FRAMEBUFFER_BINDING = f; },
    pixelStorei(k, v) { state[k] = v; },
    texStorage2D(_t, levels, format, w, h) { Object.assign(state.TEXTURE_BINDING_2D, { levels, format, w, h }); },
    texSubImage2D(_t, _level, _x, _y, _f, _type, source) {
      if (throws) throw new Error('InvalidStateError');
      const rows = source.rows.slice();
      if (state.UNPACK_FLIP_Y_WEBGL && !source.isBitmap) rows.reverse();
      state.TEXTURE_BINDING_2D.rows = rows;
      uploads.push({ bitmap: !!source.isBitmap, flipY: state.UNPACK_FLIP_Y_WEBGL, premultiply: state.UNPACK_PREMULTIPLY_ALPHA_WEBGL, convert: state.UNPACK_COLORSPACE_CONVERSION_WEBGL });
    },
    framebufferTexture2D(_t, _a, _tt, t) { state.READ_FRAMEBUFFER_BINDING.texture = t; },
    readPixels(_x, _y, w, h, _f, _type, out) { const rows = state.READ_FRAMEBUFFER_BINDING.texture.rows; for (let y = 0; y < h; y++) for (let i = 0; i < w * 4; i++) out[y * w * 4 + i] = lost ? 0 : rows[y]; },
  };
  return gl;
}
function fakeBrowser({ flip = 'honour', decoder = 'same', picture = 'two halves', userAgent = UA.chromeMac, status = () => 200, gl = fakeGl() } = {}) {
  const log = { fetched: [], decoded: [], closed: [], images: 0 };
  let serial = 0;
  const isTest = async (blob) => new TextDecoder('latin1').decode(new Uint8Array(await blob.arrayBuffer()).slice(0, 4)) === 'RIFF';
  const testRows = () => Array.from({ length: 16 }, (_, y) => (picture === 'symmetric' ? 7 : 10 + y));
  const env = {
    userAgent, Blob, atob, gl,
    async fetch(url) { log.fetched.push(url); const s = status(url); return { ok: s === 200, status: s, blob: async () => new Blob([JSON.stringify({ picture: url })], { type: 'image/webp' }) }; },
    async image(blob) { assert.ok(await isTest(blob)); assert.equal(blob.type, 'image/webp'); log.images++; return { width: 16, height: 16, rows: testRows() }; },
    async createImageBitmap(blob, options) {
      if (options && flip === 'reject') throw new TypeError('options not supported');
      const flipped = flip === 'always' || (flip === 'honour' && options?.imageOrientation === 'flipY');
      let bitmap;
      if (await isTest(blob)) {
        const rows = testRows().map((v) => (decoder === 'other' ? v + 1 : v));
        if (flipped) rows.reverse();
        bitmap = { width: 16, height: 16, rows, isBitmap: true };
      } else {
        bitmap = { width: 1024, height: 1024, isBitmap: true, picture: JSON.parse(await blob.text()).picture, flipped, options };
      }
      bitmap.id = ++serial;
      bitmap.close = () => { bitmap.width = bitmap.height = 0; log.closed.push(bitmap.id); };
      log.decoded.push(bitmap.id);
      return bitmap;
    },
  };
  return { env, log, gl };
}
// three.js with a TextureLoader that works without a document
const T = (imageLoads = []) => ({ Texture: THREE.Texture, TextureLoader: class { load(url, ok, _progress, fail) { imageLoads.push(url); queueMicrotask(() => (/missing/.test(url) ? fail(new Error('404')) : ok(Object.assign(new THREE.Texture({ complete: true, src: url }), { viaImage: true })))); } } });
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

test('the same-texture check: true only when the bitmap gives byte for byte what the <img> gives on the GPU', async () => {
  const ask = (opts) => { const b = fakeBrowser(opts); return sameAsImage(b.env, b.gl); };
  assert.equal(await ask({}), true);
  assert.equal(await ask({ flip: 'ignore' }), false, 'a browser that does not turn the bitmap upside down');
  assert.equal(await ask({ flip: 'reject' }), false, 'a browser that refuses the options');
  assert.equal(await ask({ decoder: 'other' }), false, 'a bitmap decoded to other values than the <img>');
  assert.equal(await ask({ picture: 'symmetric' }), false, 'a picture that cannot show a flip proves nothing');
  assert.equal(await ask({ gl: fakeGl({ lost: true }) }), false, 'a lost context reads back nothing');
  assert.equal(await ask({ gl: fakeGl({ throws: true }) }), false, 'an upload that throws');
  assert.equal(await ask({ gl: null }), false);
  assert.equal(await ask({ gl: { isContextLost: () => false } }), false, 'not a WebGL 2 context');
  const odd = fakeBrowser(); const real = odd.env.createImageBitmap; odd.env.createImageBitmap = async (...a) => Object.assign(await real(...a), { width: 8 });
  assert.equal(await sameAsImage(odd.env, odd.gl), false, 'another size');
  // the real test pictures: a lossy WebP without alpha ('VP8 ' right after the header), a lossy one with alpha
  // (extended header with the alpha flag, no colour profile flag) and a lossless one with alpha ('VP8L')
  const seen = [];
  const b = fakeBrowser(); const image = b.env.image; b.env.image = async (blob) => { seen.push(new Uint8Array(await blob.arrayBuffer())); return image(blob); };
  await sameAsImage(b.env, b.gl);
  assert.deepEqual(seen.map((x) => x.length), [174, 260, 908]);
  assert.equal(TEST_PICTURES.length, 3);
  assert.deepEqual(seen.map((x) => new TextDecoder('latin1').decode(x.slice(8, 16))), ['WEBPVP8 ', 'WEBPVP8X', 'WEBPVP8L']);
  assert.equal(seen[1][20], 0x10, 'alpha, and nothing else: no colour profile');
  assert.equal(b.log.decoded.length, 6, 'each picture as a bitmap turned and not turned');
  assert.deepEqual(b.log.closed, b.log.decoded, 'the check\'s bitmaps are closed again');
  // a browser that turns every bitmap, asked or not, fails the not-turned half
  const always = fakeBrowser({ flip: 'always' });
  assert.equal(await sameAsImage(always.env, always.gl), false);
});

test('the check uploads as three.js does and leaves the game\'s context as it found it', async () => {
  const b = fakeBrowser(), before = { ...b.gl.state };
  assert.equal(await sameAsImage(b.env, b.gl), true);
  const turned = [
    { bitmap: false, flipY: true, premultiply: false, convert: 'NONE' },   // the <img>, as a texture with flipY
    { bitmap: true, flipY: false, premultiply: false, convert: 'NONE' },   // the bitmap, as the loader's texture
    { bitmap: false, flipY: false, premultiply: false, convert: 'NONE' },  // the <img> the other way: must differ
  ];
  const upright = [
    { bitmap: false, flipY: false, premultiply: false, convert: 'NONE' },  // the <img>, as a model's texture
    { bitmap: true, flipY: false, premultiply: false, convert: 'NONE' },
    { bitmap: false, flipY: true, premultiply: false, convert: 'NONE' },
  ];
  assert.deepEqual(b.gl.uploads, [...turned, ...upright, ...turned, ...upright, ...turned, ...upright], 'three pictures, each both ways');
  assert.deepEqual(b.gl.state, before, 'bindings and pixel-store settings are back');
  assert.deepEqual(b.gl.live, { textures: 0, framebuffers: 0 }, 'nothing left on the GPU');
  // also when the upload throws half way
  const t = fakeBrowser({ gl: fakeGl({ throws: true }) }), was = { ...t.gl.state };
  assert.equal(sameOnGpu(t.gl, { width: 16, height: 16, rows: [] }, { width: 16, height: 16, rows: [], isBitmap: true }), false);
  assert.deepEqual(t.gl.state, was);
  assert.deepEqual(t.gl.live, { textures: 0, framebuffers: 0 });
});

test('a texture from a bitmap: decoded with flipY and no conversions, flipY off on the texture, and the bitmap is closed when three.js has uploaded it', async () => {
  const { env, log } = fakeBrowser();
  const imageLoads = [];
  const loading = createTextureLoading(T(imageLoads), () => env.gl, env);
  assert.equal(await loading.usesBitmaps(), true);
  const tex = await loading.load('/real/pbr/high/brick/color.webp');
  assert.equal(tex.flipY, false);
  assert.equal(tex.image.picture, '/real/pbr/high/brick/color.webp');
  assert.deepEqual(tex.image.options, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  assert.equal(tex.image.options, BITMAP_OPTIONS);
  assert.equal(log.images, 3, 'the check ran once (three pictures)');
  assert.deepEqual(imageLoads, []);
  assert.equal(loading.live(), 1);
  const bitmap = tex.image;
  assert.ok(bitmap.width > 0, 'open until uploaded');
  tex.needsUpdate = true;   // as configureTexture does
  tex.onUpdate(tex);        // three.js calls this at the end of the upload
  assert.equal(bitmap.width, 0, 'closed after the upload');
  assert.equal(tex.onUpdate, null);
  assert.equal(tex.image, bitmap, 'the texture keeps the (closed) bitmap: nothing is uploaded again');
});

test('a texture for a model (flip: false): decoded without a turn, flipY off whichever path it took, and decoded the same way again after a restored context', async () => {
  const { env, log } = fakeBrowser();
  const loading = createTextureLoading(T(), () => env.gl, env);
  const tex = await loading.load('/people/m01.c2.webp', { flip: false });
  assert.equal(tex.image.options, BITMAP_OPTIONS_UPRIGHT);
  assert.deepEqual(BITMAP_OPTIONS_UPRIGHT, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  assert.equal(tex.image.flipped, false);
  assert.equal(tex.flipY, false);
  tex.needsUpdate = true; tex.onUpdate(tex);
  assert.equal(loading.restore(), 1);
  await settle();
  assert.equal(tex.image.options, BITMAP_OPTIONS_UPRIGHT, 'the same way again');
  assert.equal(tex.image.picture, '/people/m01.c2.webp');
  // through <img> (a browser that fails the check): three.js's own flipY, set as asked
  const old = fakeBrowser({ userAgent: UA.safari16 });
  const viaImage = createTextureLoading(T(), () => old.env.gl, old.env);
  assert.equal((await viaImage.load('/a.webp', { flip: false })).flipY, false);
  assert.equal((await viaImage.load('/a.webp')).flipY, true);
  assert.equal(log.fetched.filter((u) => u === '/people/m01.c2.webp').length, 2);
});

test('disposed before it was ever uploaded: the bitmap is closed then, and the texture is forgotten', async () => {
  const { env, log } = fakeBrowser();
  const loading = createTextureLoading(T(), () => env.gl, env);
  const tex = await loading.load('/a.webp');
  const bitmap = tex.image;
  tex.dispose();
  assert.equal(bitmap.width, 0);
  assert.equal(loading.live(), 0);
  assert.equal(loading.restore(), 0);
  // disposed after the upload: closed once, not twice
  const t2 = await loading.load('/b.webp'); t2.onUpdate(t2); const n = log.closed.length; t2.dispose();
  assert.equal(log.closed.length, n);
});

test('where bitmaps cannot be used (user agent, a browser that fails the same-texture check, no context, a failing request or decode) the texture comes through TextureLoader as before', async () => {
  for (const opts of [{ userAgent: UA.safari16 }, { userAgent: UA.firefox97 }, { flip: 'ignore' }, { flip: 'reject' }, { decoder: 'other' }, { gl: null }, { gl: fakeGl({ lost: true }) }]) {
    const { env, log } = fakeBrowser(opts);
    const imageLoads = [];
    const loading = createTextureLoading(T(imageLoads), () => env.gl, env);
    const tex = await loading.load('/a.webp');
    assert.equal(tex.viaImage, true, JSON.stringify(Object.keys(opts)));
    assert.equal(tex.flipY, true);
    assert.deepEqual(imageLoads, ['/a.webp']);
    assert.deepEqual(log.fetched, [], 'no second request by fetch');
    assert.equal(loading.live(), 0);
    assert.equal(loading.restore(), 0);
  }
  // no browser pieces at all (node, an old browser)
  const none = createTextureLoading(T(), () => fakeGl(), null);
  assert.equal(await none.usesBitmaps(), false);
  assert.equal((await none.load('/a.webp')).viaImage, true);
  // one file fails by fetch (HTTP 500): that one texture falls back to the image path; the others stay bitmaps
  const { env } = fakeBrowser({ status: (u) => (/flaky/.test(u) ? 500 : 200) });
  const imageLoads = [];
  const loading = createTextureLoading(T(imageLoads), () => env.gl, env);
  assert.equal((await loading.load('/flaky.webp')).viaImage, true);
  assert.equal((await loading.load('/fine.webp')).viaImage, undefined);
  // a file that fails both ways rejects, as it did
  const gone = fakeBrowser({ status: () => 404 });
  await assert.rejects(createTextureLoading(T(), () => gone.env.gl, gone.env).load('/missing.webp'), /404/);
});

test('after a restored graphics context: uploaded textures are "not loaded yet" at once (no image, version 0) and get their picture again when it is decoded; nothing is uploaded from a closed bitmap', async () => {
  const { env, log } = fakeBrowser();
  const loading = createTextureLoading(T(), () => env.gl, env);
  const up = await loading.load('/up.webp'), waiting = await loading.load('/waiting.webp'), gone = await loading.load('/gone.webp');
  for (const t of [up, gone]) { t.needsUpdate = true; t.onUpdate(t); }   // uploaded: bitmaps closed
  const waitingBitmap = waiting.image, waitingVersion = waiting.version;
  let disposeEvents = 0;
  up.addEventListener('dispose', () => { disposeEvents++; });
  const fetchedBefore = log.fetched.length;
  assert.equal(loading.restore(), 2);
  // at once, in the same turn: three.js uploads a texture only when its version is above 0
  assert.equal(up.image, null);
  assert.equal(up.version, 0);
  assert.equal(up.onUpdate, null);
  assert.equal(waiting.image, waitingBitmap, 'not uploaded yet: left alone');
  assert.equal(waiting.version, waitingVersion);
  assert.ok(waitingBitmap.width > 0);
  gone.dispose(); // let go while its picture is on the way
  await settle();
  assert.deepEqual(log.fetched.slice(fetchedBefore).sort(), ['/gone.webp', '/up.webp']);
  assert.equal(disposeEvents, 0, 'the texture object is the same one, never disposed');
  assert.equal(loading.live(), 2);
  assert.equal(up.image.picture, '/up.webp');
  assert.ok(up.image.width > 0);
  assert.equal(up.flipY, false);
  assert.equal(up.version, 1, 'marked for upload');
  const again = up.image;
  up.onUpdate(up);
  assert.equal(again.width, 0, 'and closed again once uploaded');
  // the disposed one: its new bitmap was closed, the texture not touched
  assert.equal(gone.image, null);
  assert.equal(gone.version, 0);
  assert.equal(log.decoded.length - log.closed.length, 1, 'only the not-yet-uploaded bitmap is open');
});

test('restore tells its caller when each picture is back, and whether the texture is still wanted then', async () => {
  const { env } = fakeBrowser();
  const loading = createTextureLoading(T(), () => env.gl, env);
  const kept = await loading.load('/kept.webp'), dropped = await loading.load('/dropped.webp');
  for (const t of [kept, dropped]) { t.needsUpdate = true; t.onUpdate(t); }
  const back = [];
  assert.equal(loading.restore((tex, stillWanted) => back.push([tex, stillWanted])), 2);
  assert.equal(back.length, 0, 'not before the decode');
  await settle();
  assert.deepEqual(back.map(([t]) => t), [kept, dropped]);
  assert.equal(back[0][0].image.picture, '/kept.webp', 'the picture is on the texture when the caller hears of it');
  assert.equal(back[0][1](), true);
  dropped.dispose();
  assert.equal(back[1][1](), false, 'disposed since: not to be uploaded');
  // restored once more before the caller acted: the first answer no longer counts
  kept.onUpdate(kept);
  loading.restore();
  assert.equal(back[0][1](), false);
});

test('two restores in a row: only the last decode is used, the earlier one is closed', async () => {
  const { env, log } = fakeBrowser();
  const loading = createTextureLoading(T(), () => env.gl, env);
  const tex = await loading.load('/a.webp');
  tex.needsUpdate = true; tex.onUpdate(tex);
  loading.restore();
  // lost and restored again before the first decode is back
  assert.equal(loading.restore(), 1);
  await settle();
  assert.equal(tex.image.picture, '/a.webp');
  assert.equal(tex.version, 1);
  const open = log.decoded.filter((id) => !log.closed.includes(id));
  assert.deepEqual(open, [tex.image.id]);
});

test('a decode that fails after a restore leaves the texture without a picture, and throws nothing', async () => {
  let fail = false;
  const { env } = fakeBrowser({ status: () => (fail ? 503 : 200) });
  const loading = createTextureLoading(T(), () => env.gl, env);
  const tex = await loading.load('/a.webp');
  tex.needsUpdate = true; tex.onUpdate(tex);
  fail = true;
  assert.equal(loading.restore(), 1);
  await settle();
  assert.equal(tex.image, null);
  assert.equal(tex.version, 0);
});

test('the materials controller: a restored context on the renderer\'s canvas reaches the loading once, and each picture that comes back is put on the GPU a frame apart if still wanted; not after dispose; a test\'s own loadTexture has none', async () => {
  const canvas = new EventTarget();
  let restores = 0, loads = 0, onPicture = null;
  const uploaded = [];
  let frames = [];
  const nextFrame = () => new Promise((res) => frames.push(res));
  const frame = async () => { const f = frames; frames = []; f.forEach((res) => res()); await settle(); };
  const mk = (opts) => {
    const ctx = { THREE, quality: 'high', events: new EventTarget(), renderer: { domElement: canvas, capabilities: { getMaxAnisotropy: () => 16 }, initTexture: (t) => uploaded.push(t) }, getPlayer: () => ({ x: 0, z: 0 }) };
    ctx.real = { materials: createMaterialRegistry(THREE), loader: createLoader(ctx, () => {}) };
    return { ctx, api: createMaterialsController(ctx, opts) };
  };
  const a = mk({ nextFrame, textureLoading: { load: async () => { loads++; return new THREE.Texture(); }, restore: (cb) => { restores++; onPicture = cb; return 0; } } });
  a.ctx.real.loader.start();
  for (let i = 0; i < PBR_IDS.length * 2 + 4; i++) await frame();
  await a.ctx.real.loader.idle();
  assert.equal(loads, PBR_IDS.length * 3);
  assert.equal(uploaded.length, PBR_IDS.length * 3);
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(restores, 1);
  // three pictures come back in the same moment: one upload a frame, and none for a texture no longer wanted
  uploaded.length = 0;
  const t1 = new THREE.Texture(), t2 = new THREE.Texture(), t3 = new THREE.Texture();
  onPicture(t1, () => true); onPicture(t2, () => false); onPicture(t3, () => true);
  await settle();
  assert.deepEqual(uploaded, []);
  await frame(); assert.deepEqual(uploaded, [t1]);
  await frame(); assert.deepEqual(uploaded, [t1]);
  await frame(); assert.deepEqual(uploaded, [t1, t3]);
  // a picture that comes back after the controller is gone is not uploaded
  onPicture(t2, () => true);
  a.api.dispose();
  await frame();
  assert.deepEqual(uploaded, [t1, t3]);
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(restores, 1);
  const b = mk({ loadTexture: async () => new THREE.Texture() });
  canvas.dispatchEvent(new Event('webglcontextrestored')); // nothing to call, nothing thrown
  b.api.dispose();
});

// --- review round 1 -------------------------------------------------------------------------------------------------
const controllerOn = (renderer, opts) => {
  const ctx = { THREE, quality: 'high', events: new EventTarget(), renderer: { capabilities: { getMaxAnisotropy: () => 16 }, ...renderer }, getPlayer: () => ({ x: 0, z: 0 }) };
  ctx.real = { materials: createMaterialRegistry(THREE), loader: createLoader(ctx, () => {}) };
  return { ctx, api: createMaterialsController(ctx, opts) };
};

test('the same-texture check closes its test bitmaps also when the <img> of a test picture fails', async () => {
  const { env, log } = fakeBrowser();
  const orig = env.image;
  let calls = 0;
  env.image = async (blob) => { if (++calls === 2) throw new Error('no decode'); return orig(blob); };
  assert.equal(await sameAsImage(env, env.gl), false);
  assert.equal(log.decoded.length, 2, 'first picture decoded both ways before the second <img> failed');
  assert.deepEqual(log.closed, log.decoded);
});

test('one of a material\'s three images fails: the two that arrived are let go (bitmap closed, forgotten by the loading) and the material keeps its stand-in', async () => {
  const bad = /\/granite\/normal\./;
  const { env, log, gl } = fakeBrowser({ status: (url) => (bad.test(url) ? 404 : 200) });
  // the <img> path fails for the same file
  const three = { Texture: THREE.Texture, TextureLoader: class { load(url, ok, _p, fail) { queueMicrotask(() => (bad.test(url) ? fail(new Error('404')) : ok(new THREE.Texture({ complete: true })))); } } };
  const loading = createTextureLoading(three, () => gl, env);
  const warn = console.warn; const warned = []; console.warn = (...a) => warned.push(a.join(' '));
  let h;
  try {
    h = controllerOn({ getContext: () => gl }, { textureLoading: loading, nextFrame: async () => {} });
    h.ctx.real.loader.start();
    await h.ctx.real.loader.idle();
  } finally { console.warn = warn; }
  assert.equal(warned.length, 1);
  assert.match(warned[0], /failed to load granite/);
  assert.equal(h.api.get('granite').map, null);
  assert.equal(PBR_IDS.filter((id) => h.api.get(id).map).length, PBR_IDS.length - 1);
  // every picture decoded is either on a material or closed; granite's two are closed and no longer counted
  assert.equal(loading.live(), (PBR_IDS.length - 1) * 3);
  assert.equal(log.fetched.filter((u) => /\/granite\//.test(u)).length, 3);
  const held = new Set(PBR_IDS.flatMap((id) => ['map', 'normalMap', 'roughnessMap'].map((k) => h.api.get(id)[k]?.image?.id)).filter(Boolean));
  // decoded: the three test pictures both ways (6, all closed by the check), granite's two (closed), and three per other material (open: no upload ran here)
  assert.equal(log.decoded.length, 6 + 2 + (PBR_IDS.length - 1) * 3);
  assert.equal(log.closed.length, 8);
  for (const id of log.closed) assert.ok(!held.has(id));
  h.api.dispose();
});

test('a lost graphics context: nothing is uploaded ahead on it, and an upload reported on it does not let the picture go; it goes with the first real upload', async () => {
  const { env, log, gl } = fakeBrowser();
  let lost = false;
  gl.isContextLost = () => lost;
  const loading = createTextureLoading(T(), () => gl, env);

  // the loading alone: three.js "uploads" on a lost context (every GL call does nothing) and calls onUpdate
  const tex = await loading.load('/a.webp');
  const bitmap = tex.image;
  lost = true;
  tex.onUpdate(tex);
  assert.ok(bitmap.width > 0, 'kept');
  assert.equal(typeof tex.onUpdate, 'function');
  assert.equal(loading.restore(), 0, 'its picture is still there: nothing to decode again');
  lost = false;
  tex.onUpdate(tex);
  assert.equal(bitmap.width, 0, 'closed by the upload on the restored context');
  tex.dispose();

  // the controller: images arrive while the context is lost
  const canvas = new EventTarget();
  const uploaded = [];
  lost = true;
  const h = controllerOn({ domElement: canvas, getContext: () => gl, initTexture: (t) => { uploaded.push(t); t.onUpdate?.(t); } }, { textureLoading: loading, nextFrame: async () => {} });
  h.ctx.real.loader.start();
  await h.ctx.real.loader.idle();
  const maps = () => PBR_IDS.flatMap((id) => ['map', 'normalMap', 'roughnessMap'].map((k) => h.api.get(id)[k]));
  assert.equal(uploaded.length, 0, 'no upload on a lost context');
  assert.equal(maps().filter(Boolean).length, PBR_IDS.length * 3, 'the materials still take their maps');
  assert.ok(maps().every((t) => t.image.width > 0), 'every picture is still open');

  // the context is back: three.js uploads each on use; nothing has to be fetched again
  lost = false;
  const fetched = log.fetched.length;
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  await settle();
  assert.equal(log.fetched.length, fetched);
  for (const t of maps()) t.onUpdate(t);
  assert.ok(maps().every((t) => t.image.width === 0), 'closed after the real upload');

  // lost again between the restore and the frame a picture comes back in: decoded, kept, not uploaded
  uploaded.length = 0;
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  lost = true;
  await settle();
  assert.equal(log.fetched.length, fetched + PBR_IDS.length * 3);
  assert.equal(uploaded.length, 0);
  assert.ok(maps().every((t) => t.image && t.image.width > 0));
  h.api.dispose();
});
