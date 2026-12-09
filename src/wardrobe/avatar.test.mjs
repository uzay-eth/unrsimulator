// The realistic avatar's wardrobe lines (src/real/people/avatar.js, marked WARDROBE): worn accessories follow the look
// of another player, a reused avatar loses them, the local player's own worn pieces are laid over its look, and the
// drawing functions come from src/wardrobe only when its chunk registers them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as THREE from 'three';
import { DEFAULT_LOOK } from '../avatar/index.js';
import { createRealAvatar, setAccessoryDresser } from '../real/people/avatar.js';
import { mountAccessories, setAccessoryLod } from './mount.js';

const LOOK = () => ({ ...DEFAULT_LOOK, body: 'm10' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The people assets from public/ (as src/real/people/people.test.mjs reads them), and a loader. */
async function world() {
  const pub = new URL('../../public/', import.meta.url).pathname;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url?.url || url).replace(/^http:\/\/sim\//, '').replace(/^real\/[0-9a-f]{64}\//, 'real/');
    try { return new Response(await fs.readFile(path.join(pub, u)), { status: 200 }); } catch { return new Response('', { status: 404 }); }
  };
  globalThis.ProgressEvent ??= class { constructor(t, o = {}) { Object.assign(this, o); this.type = t; } };
  globalThis.document ??= {};
  globalThis.document.createElementNS ??= () => { const l = {}; return { style: {}, addEventListener: (k, f) => { l[k] = f; }, removeEventListener() {}, set src(v) { setTimeout(() => l.load?.({}), 1); }, get src() { return ''; } }; };
  globalThis.document.createElement ??= () => ({ width: 0, height: 0, getContext: () => ({ createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' }) });
  const { createLoader } = await import('../real/core/loader.js');
  const A = await import('../real/people/assets.js');
  A.setAssetRoot('http://sim/');
  const ctx = { quality: 'high', getPlayer: () => ({ x: 0, z: 0 }) };
  ctx.real = { loader: createLoader(ctx, () => {}) };
  await A.loadIndex(ctx);
  ctx.real.loader.start();
  return { ctx, restore: () => { globalThis.fetch = realFetch; } };
}
/** A dresser that records what it is asked. */
function recorder() {
  const log = [];
  return {
    log,
    dress: (person, acc) => log.push(['dress', person, [...acc]]),
    undress: (person) => log.push(['undress', person]),
    lod: (person, level) => log.push(['lod', person, level]),
    last: (kind) => log.filter((e) => e[0] === kind).at(-1),
    count: (kind) => log.filter((e) => e[0] === kind).length,
  };
}
async function body(av) {
  for (let i = 0; i < 800 && !av.object.userData.realPeople.person(); i++) await sleep(10);
  const p = av.object.userData.realPeople.person();
  assert.ok(p, 'the body arrived');
  return p;
}
const settle = () => sleep(30); // setLook re-mounts after an awaited (already loaded) index

test('another player: the look\'s acc is drawn when the body arrives, follows a look change, and a reused avatar loses it', async () => {
  const w = await world();
  const rec = recorder();
  try {
    setAccessoryDresser(rec);
    const actx = { ...w.ctx, scene: new THREE.Scene(), camera: null, __realPlayerAvatar: true }; // not the local player
    const av = createRealAvatar(actx, { ...LOOK(), acc: ['santa-hat'] });
    const p = await body(av);
    assert.deepEqual(rec.last('dress').slice(1), [p, ['santa-hat']]);

    av.setLook({ ...LOOK(), acc: ['gloves-red', 'snow-beanie'] });
    await settle();
    assert.deepEqual(rec.last('dress')[2], ['gloves-red', 'snow-beanie']);

    // the pool hands this avatar to a player whose look has no list: nothing of the last player stays
    av.setLook({ ...LOOK(), top: 0x334455 });
    await settle();
    assert.deepEqual(rec.last('dress')[2], []);

    // a look that asks for another body: the old body is undressed before it goes, the new one dressed
    const undressed = rec.count('undress');
    av.setLook({ ...LOOK(), body: 'f08', acc: ['antlers'] });
    for (let i = 0; i < 800 && av.object.userData.realPeople.person() === p; i++) await sleep(10);
    const p2 = av.object.userData.realPeople.person();
    assert.notEqual(p2, p);
    assert.ok(rec.log.some((e) => e[0] === 'undress' && e[1] === p), 'the old body was undressed');
    assert.ok(rec.count('undress') > undressed);
    assert.deepEqual(rec.last('dress').slice(1), [p2, ['antlers']]);

    const before = rec.log.length;
    av.dispose();
    assert.deepEqual(rec.log.slice(before).map((e) => e[0]), ['undress'], 'dispose takes the pieces off');
    // a disposed avatar is not dressed again when the functions are registered anew
    const rec2 = recorder();
    setAccessoryDresser(rec2);
    assert.equal(rec2.log.length, 0);
  } finally {
    setAccessoryDresser(null);
    w.restore();
  }
});

test('the drawing functions may come late: an avatar made before them is dressed when they register; without them nothing is drawn', async () => {
  const w = await world();
  try {
    setAccessoryDresser(null);
    const actx = { ...w.ctx, scene: new THREE.Scene(), camera: null, __realPlayerAvatar: true };
    const av = createRealAvatar(actx, { ...LOOK(), acc: ['elf-shoes', 'santa-hat', 'no-such-piece'] });
    const p = await body(av);
    assert.equal(p.wardrobeMeshes, undefined, 'a build without the wardrobe draws nothing and does not fail');
    av.update(1 / 60, { speed: 0, grounded: true });

    // the real functions (src/wardrobe/mount.js), as src/wardrobe/install.js registers them
    setAccessoryDresser({
      dress: (person, acc) => mountAccessories(person, acc),
      undress: (person) => mountAccessories(person, []),
      lod: (person, level) => setAccessoryLod(person, level),
    });
    assert.equal(p.wardrobeMeshes.length, 3, 'one hat and two toes; the unknown id is ignored');
    assert.equal(p.material.userData.recolor.uWdShoeOn.value, 1);

    av.setLook({ ...LOOK() });
    await settle();
    assert.equal(p.wardrobeMeshes.length, 0, 'a look without the list: nothing left on the body');
    assert.equal(p.material.userData.recolor.uWdShoeOn.value, 0);
    av.dispose();
  } finally {
    setAccessoryDresser(null);
    w.restore();
  }
});

test('the local player: setWear lays its own worn pieces over its look (colours and accessories), and null takes them off', async () => {
  const w = await world();
  const rec = recorder();
  try {
    setAccessoryDresser(rec);
    const actx = { ...w.ctx, scene: new THREE.Scene(), camera: null }; // the first avatar of a context is the local one
    const av = createRealAvatar(actx, { ...LOOK(), top: 0x1e5288 });
    const p = await body(av);
    assert.equal(av.object.userData.realPeople.isLocal, true);
    assert.deepEqual(rec.last('dress')[2], []);
    const looks = [];
    const setLook = p.setLook.bind(p);
    p.setLook = (c) => { looks.push(c); return setLook(c); };

    av.setWear({ top: 0xb5121b, acc: ['santa-hat', 'sweater-ugly'] });
    assert.deepEqual(rec.last('dress').slice(1), [p, ['santa-hat', 'sweater-ugly']]);
    assert.equal(looks.at(-1).top, 0xb5121b, 'the worn top\'s colour');
    assert.equal(looks.at(-1).bottom, DEFAULT_LOOK.bottom, 'a slot with nothing worn keeps the look\'s colour');

    // a creator edit while wearing: the look changes underneath, the worn pieces stay on top
    av.setLook({ ...LOOK(), top: 0x00ff00, bottom: 0x123456 });
    await settle();
    assert.equal(looks.at(-1).top, 0xb5121b);
    assert.equal(looks.at(-1).bottom, 0x123456);
    assert.deepEqual(rec.last('dress')[2], ['santa-hat', 'sweater-ugly'], 'a look without acc does not undress the local player');

    av.setWear({ acc: [] });
    assert.equal(looks.at(-1).top, 0x00ff00, 'taken off: the look\'s own colour again');
    assert.deepEqual(rec.last('dress')[2], []);
    av.setWear({ acc: ['gloves-red'] });
    av.setWear(null);
    assert.deepEqual(rec.last('dress')[2], []);
    assert.equal(looks.at(-1).top, 0x00ff00);
    av.dispose();
    av.setWear({ acc: ['santa-hat'] }); // after dispose: nothing happens, nothing throws
    assert.equal(rec.last('dress')[2].length, 0);
  } finally {
    setAccessoryDresser(null);
    w.restore();
  }
});

test('near and far: the level is passed on when it changes, not every frame', async () => {
  const w = await world();
  const rec = recorder();
  try {
    setAccessoryDresser(rec);
    const camera = new THREE.PerspectiveCamera();
    const actx = { ...w.ctx, scene: new THREE.Scene(), camera, __realPlayerAvatar: true };
    const av = createRealAvatar(actx, { ...LOOK(), acc: ['elf-shoes'] });
    const p = await body(av);
    camera.position.set(0, 1.6, 5);
    for (let i = 0; i < 5; i++) av.update(1 / 60, { speed: 0, grounded: true });
    assert.deepEqual(rec.log.filter((e) => e[0] === 'lod').map((e) => e[2]), [0]);
    camera.position.set(0, 1.6, 40);
    for (let i = 0; i < 5; i++) av.update(1 / 60, { speed: 0, grounded: true });
    assert.deepEqual(rec.log.filter((e) => e[0] === 'lod').map((e) => e[2]), [0, 1]);
    // a re-dress (a look change) asks for the level again on the next frame
    av.setLook({ ...LOOK(), acc: ['elf-shoes', 'santa-hat'] });
    await settle();
    av.update(1 / 60, { speed: 0, grounded: true });
    assert.deepEqual(rec.log.filter((e) => e[0] === 'lod').map((e) => e[2]), [0, 1, 1]);
    assert.equal(rec.last('lod')[1], p);
    av.dispose();
    // a low-quality tier: another player's near-only pieces are off at any distance, the player's own stay on
    const low = { ...w.ctx, scene: new THREE.Scene(), camera, quality: 'low' };
    camera.position.set(0, 1.6, 5);
    const other = createRealAvatar({ ...low, __realPlayerAvatar: true }, { ...LOOK(), acc: ['elf-shoes'] });
    await body(other);
    rec.log.length = 0;
    other.update(1 / 60, { speed: 0, grounded: true });
    assert.deepEqual(rec.log.filter((e) => e[0] === 'lod').map((e) => e[2]), [1]);
    other.dispose();
    const own = createRealAvatar({ ...low, __realPlayerAvatar: false }, LOOK());
    await body(own);
    own.setWear({ acc: ['elf-shoes'] });
    rec.log.length = 0;
    own.update(1 / 60, { speed: 0, grounded: true });
    camera.position.set(0, 1.6, 40);
    own.update(1 / 60, { speed: 0, grounded: true });
    assert.deepEqual(rec.log.filter((e) => e[0] === 'lod').map((e) => e[2]), [0], 'own pieces: near on a low tier, and far');
    own.dispose();
  } finally {
    setAccessoryDresser(null);
    w.restore();
  }
});
