// Unit tests for src/quadhub/cards.js (angleIndex, atlas layout, bake/render lifecycle),
// src/quadhub/markers.js (instanced markers), and the backpack option on real avatars.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as THREE from 'three';
import { angleIndex, cellSizeForQuality, atlasLayout, createCards, CARD_ANGLES, MAX_ATLAS_SIDE } from './cards.js';
import { createMarkers, MARKER_KINDS } from './markers.js';
import { createAvatar, DEFAULT_LOOK } from '../avatar/index.js';

// ---- angleIndex ----

test('angleIndex: front, right, behind and left at several headings', () => {
  const headings = [0, Math.PI / 2, Math.PI, -Math.PI / 2, Math.PI / 4, -2.1, 3.7];
  for (const h of headings) {
    const px = 140;
    const pz = 520;
    const fx = Math.cos(h);
    const fz = -Math.sin(h);
    const rx = Math.sin(h);
    const rz = Math.cos(h);
    const dist = 10;

    // Directly in front -> 0
    assert.equal(angleIndex(h, px, pz, px + fx * dist, pz + fz * dist, 16), 0, `front at h=${h}`);
    // Person's right side -> 4
    assert.equal(angleIndex(h, px, pz, px + rx * dist, pz + rz * dist, 16), 4, `right at h=${h}`);
    // Directly behind -> 8
    assert.equal(angleIndex(h, px, pz, px - fx * dist, pz - fz * dist, 16), 8, `behind at h=${h}`);
    // Person's left side -> 12
    assert.equal(angleIndex(h, px, pz, px - rx * dist, pz - rz * dist, 16), 12, `left at h=${h}`);
  }
});

test('angleIndex: walks all 16 slices cleanly and handles wrap-around and degenerate positions', () => {
  const heading = 0.73;
  const px = -12.5;
  const pz = 44.2;
  const fx = Math.cos(heading);
  const fz = -Math.sin(heading);
  const rx = Math.sin(heading);
  const rz = Math.cos(heading);

  for (let slice = 0; slice < 16; slice++) {
    const theta = (slice * Math.PI * 2) / 16;
    const camX = px + (fx * Math.cos(theta) + rx * Math.sin(theta)) * 8;
    const camZ = pz + (fz * Math.cos(theta) + rz * Math.sin(theta)) * 8;
    assert.equal(angleIndex(heading, px, pz, camX, camZ, 16), slice, `slice ${slice}`);
  }

  // Wrap-around right across 0 / 15 boundary (slightly left of front vs slightly right of front)
  const eps = 0.01;
  const halfStep = Math.PI / 16;
  const justLeft = -halfStep - eps;
  const justInsideLeft = -halfStep + eps;
  const justInsideRight = halfStep - eps;
  const justRight = halfStep + eps;
  const atAngle = (a) => angleIndex(heading, px, pz, px + (fx * Math.cos(a) + rx * Math.sin(a)) * 5, pz + (fz * Math.cos(a) + rz * Math.sin(a)) * 5, 16);

  assert.equal(atAngle(justLeft), 15);
  assert.equal(atAngle(justInsideLeft), 0);
  assert.equal(atAngle(justInsideRight), 0);
  assert.equal(atAngle(justRight), 1);

  // Wrap-around across -PI / +PI boundary (behind = 8)
  assert.equal(atAngle(Math.PI - 0.01), 8);
  assert.equal(atAngle(-Math.PI + 0.01), 8);
  assert.equal(atAngle(Math.PI - halfStep - 0.01), 7);
  assert.equal(atAngle(-Math.PI + halfStep + 0.01), 9);

  // Camera directly on person returns 0; non-negative integer for all angles.
  assert.equal(angleIndex(heading, px, pz, px, pz, 16), 0);
  assert.equal(Object.is(angleIndex(0, 0, 0, 1, -1e-9, 16), -0), false);

  // Custom slice count works as expected.
  assert.equal(angleIndex(0, 0, 0, 0, 10, 8), 2);
  assert.equal(angleIndex(0, 0, 0, -10, 0, 8), 4);
  assert.equal(angleIndex(0, 0, 0, 0, -10, 8), 6);
});

// ---- Atlas layout maths ----

test('atlasLayout: cell sizes per tier and 19 people x 16 angles fit within 4096', () => {
  assert.deepEqual(cellSizeForQuality('low'), { width: 64, height: 128 });
  assert.deepEqual(cellSizeForQuality('medium'), { width: 96, height: 192 });
  assert.deepEqual(cellSizeForQuality('high'), { width: 96, height: 192 });

  const low = atlasLayout(19, 'low', CARD_ANGLES, MAX_ATLAS_SIDE);
  assert.ok(low);
  assert.equal(low.cellW, 64);
  assert.equal(low.cellH, 128);
  assert.equal(low.width, 1024);
  assert.equal(low.height, 2432);
  assert.ok(low.width <= 4096 && low.height <= 4096);

  for (const tier of ['medium', 'high']) {
    const lay = atlasLayout(19, tier, CARD_ANGLES, MAX_ATLAS_SIDE);
    assert.ok(lay, `${tier} layout exists`);
    assert.equal(lay.cellW, 96);
    assert.equal(lay.cellH, 192);
    assert.equal(lay.width, 1536);
    assert.equal(lay.height, 3648);
    assert.ok(lay.width <= 4096 && lay.height <= 4096);
  }

  // More than 21 people on high wraps into 2 horizontal strips and still fits 4096.
  const wrapped = atlasLayout(25, 'high', 16, 4096);
  assert.ok(wrapped);
  assert.equal(wrapped.strips, 2);
  assert.equal(wrapped.rows, 13);
  assert.equal(wrapped.width, 3072);
  assert.equal(wrapped.height, 2496);

  // Even a 2048 GPU limit fits 19 people on low by using 2 strips.
  const smallGpu = atlasLayout(19, 'low', 16, 2048);
  assert.ok(smallGpu);
  assert.equal(smallGpu.strips, 2);
  assert.equal(smallGpu.width, 2048);
  assert.equal(smallGpu.height, 1280);

  // Invalid or overflowing counts return null.
  assert.equal(atlasLayout(0, 'low'), null);
  assert.equal(atlasLayout(-3, 'high'), null);
  assert.equal(atlasLayout(50, 'high', 16, 4096), null);
});

// ---- createCards lifecycle (mock renderer, no WebGL) ----

function makeFakeRenderer({ throwOnRender = false } = {}) {
  const listeners = new Map();
  let target = { id: 'screen-prev' };
  let viewport = new THREE.Vector4(10, 20, 800, 600);
  let scissor = new THREE.Vector4(1, 2, 300, 400);
  let scissorTest = true;
  let clearColor = new THREE.Color(0x123456);
  let clearAlpha = 0.75;
  let renderCalls = 0;

  return {
    domElement: {
      addEventListener(type, fn) { listeners.set(type, fn); },
      removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
    },
    capabilities: { maxTextureSize: 4096 },
    toneMapping: THREE.NeutralToneMapping,
    autoClear: true,
    shadowMap: { enabled: true },
    xr: { enabled: true },
    getRenderTarget: () => target,
    setRenderTarget(t) { target = t; },
    getViewport: (out) => out.copy(viewport),
    setViewport(v) { viewport.copy(v); },
    getScissor: (out) => out.copy(scissor),
    setScissor(s) { scissor.copy(s); },
    getScissorTest: () => scissorTest,
    setScissorTest(v) { scissorTest = !!v; },
    getClearColor: (out) => out.copy(clearColor),
    getClearAlpha: () => clearAlpha,
    setClearColor(c, a) { clearColor.set(c); clearAlpha = a; },
    clear() {},
    render(scene, cam) {
      renderCalls++;
      if (throwOnRender) throw new Error('bake failure');
      assert.ok(scene && cam);
    },
    get renderCalls() { return renderCalls; },
    emit(type) { listeners.get(type)?.(); },
    snapshot() {
      return {
        target,
        viewport: viewport.toArray(),
        scissor: scissor.toArray(),
        scissorTest,
        clearHex: clearColor.getHex(),
        clearAlpha,
        toneMapping: this.toneMapping,
        autoClear: this.autoClear,
        shadow: this.shadowMap.enabled,
        xr: this.xr.enabled,
      };
    },
  };
}

function makeFakeStandPerson(id, readyPromise) {
  const parent = new THREE.Group();
  const bodyObj = new THREE.Group();
  bodyObj.position.set(1, 2, 3);
  bodyObj.rotation.y = 0.5;
  parent.add(bodyObj);
  const shadow = new THREE.Mesh();
  const backpack = new THREE.Mesh();
  const mat = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0, alphaTest: 0.001 });
  const fakePerson = {
    object: bodyObj,
    shadow,
    backpack,
    material: mat,
    fade: { t: 0, dur: 0.35, alphaTest: [0.45], a2c: [false], held: [], casting: [] },
    lod: 1,
    setLOD(l) { this.lod = l; },
    fadeMaterials() { return [this.material]; },
  };
  parent.userData.realPeople = { person: () => fakePerson, ready: readyPromise };
  return { id, x: 10, y: 0, z: 20, heading: 0.4, avatar: { object: parent }, fakePerson, parent };
}

test('createCards: a card drawn from a stand-in body is drawn again once the own model stands, and only then', async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const renderer = makeFakeRenderer();
  const cards = createCards({ renderer, scene: new THREE.Scene(), quality: 'low' });

  let arrive; const own = new Promise((r) => { arrive = r; });
  let standIn = true;
  const late = makeFakeStandPerson('late', Promise.resolve(true));
  Object.assign(late.parent.userData.realPeople, { own, standIn: () => standIn });
  const settled = makeFakeStandPerson('settled', Promise.resolve(true));
  Object.assign(settled.parent.userData.realPeople, { own: Promise.resolve(true), standIn: () => false });

  assert.equal(await cards.bake([late, settled], { timeoutMs: 25, settleMs: 10 }), true);
  assert.equal(renderer.renderCalls, 32, 'both are drawn at once: nobody is left empty while a model is on its way');
  await sleep(40);
  assert.equal(renderer.renderCalls, 32, 'no further pass while no own model has arrived');

  standIn = false; arrive(true);
  await sleep(60);
  assert.equal(renderer.renderCalls, 64, 'one more pass after the own model stands');
  assert.equal(cards.baked, true);
  await sleep(40);
  assert.equal(renderer.renderCalls, 64, 'and none after that');
  cards.dispose();

  // an own model that arrives after the cards are gone draws nothing
  const renderer2 = makeFakeRenderer();
  const cards2 = createCards({ renderer: renderer2, scene: new THREE.Scene(), quality: 'low' });
  let arrive2; const own2 = new Promise((r) => { arrive2 = r; });
  const late2 = makeFakeStandPerson('late2', Promise.resolve(true));
  Object.assign(late2.parent.userData.realPeople, { own: own2, standIn: () => true });
  assert.equal(await cards2.bake([late2], { timeoutMs: 25, settleMs: 10 }), true);
  cards2.dispose();
  arrive2(true);
  await sleep(40);
  assert.equal(renderer2.renderCalls, 16);
});

test('createCards: bakes ready people, skips timed-out bodies, restores state, handles night and context restore', async () => {
  const scene = new THREE.Scene();
  const renderer = makeFakeRenderer();
  const before = renderer.snapshot();

  const cards = createCards({ renderer, scene, quality: 'low' });
  assert.equal(cards.baked, false);
  assert.equal(cards.failed, false);
  assert.equal(cards.object.frustumCulled, false);
  assert.equal(scene.children.includes(cards.object), true);

  let lightCount = 0;
  cards.object.traverse((o) => { if (o.isLight) lightCount++; });
  assert.equal(lightCount, 0, 'cards object contains zero lights');

  const readyOne = makeFakeStandPerson('alpha', Promise.resolve(true));
  const neverLoads = makeFakeStandPerson('stalled', new Promise(() => {}));

  const ok = await cards.bake([readyOne, neverLoads], { timeoutMs: 25 });
  assert.equal(ok, true);
  assert.equal(cards.baked, true);
  assert.equal(cards.failed, false);
  assert.equal(renderer.renderCalls, 16, 'renders 16 angles for the 1 loaded person');
  assert.deepEqual(renderer.snapshot(), before, 'renderer state fully restored after bake');

  // Person transform, parent, material fade and visibility restored.
  assert.equal(readyOne.fakePerson.object.parent, readyOne.parent);
  assert.deepEqual(readyOne.fakePerson.object.position.toArray(), [1, 2, 3]);
  assert.equal(readyOne.fakePerson.object.rotation.y, 0.5);
  assert.equal(readyOne.fakePerson.material.opacity, 0);
  assert.equal(readyOne.fakePerson.shadow.visible, true);
  assert.equal(readyOne.fakePerson.backpack.visible, true);

  // Per-frame push and day/night lighting uniform.
  cards.begin();
  assert.equal(cards.push({ id: 'alpha', x: 1, y: 0, z: 2, heading: 0.5 }), true);
  assert.equal(cards.push({ id: 'stalled', x: 3, y: 0, z: 4, heading: 0 }), false);
  assert.equal(cards.count, 1);
  cards.end({ position: new THREE.Vector3(0, 2, 10) }, 0);
  assert.equal(cards.object.visible, true);
  assert.equal(cards.object.geometry.instanceCount, 1);
  assert.equal(cards.object.material.uniforms.uLight.value.x, 1);

  cards.end({ position: new THREE.Vector3(0, 2, 10) }, 1);
  assert.ok(cards.object.material.uniforms.uLight.value.x < 0.4, 'cards dim at night');

  // Context lost hides cards; context restored rebakes automatically.
  renderer.emit('webglcontextlost');
  assert.equal(cards.baked, false);
  assert.equal(cards.object.visible, false);
  renderer.emit('webglcontextrestored');
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(cards.baked, true);
  assert.equal(renderer.renderCalls, 32);

  cards.dispose();
  assert.equal(scene.children.includes(cards.object), false);
});

test('createCards: sets failed when bake throws and still restores renderer state', async () => {
  const renderer = makeFakeRenderer({ throwOnRender: true });
  const before = renderer.snapshot();
  const cards = createCards({ renderer, scene: new THREE.Scene(), quality: 'high' });
  const p = makeFakeStandPerson('alpha', Promise.resolve(true));

  const ok = await cards.bake([p], { timeoutMs: 25 });
  assert.equal(ok, false);
  assert.equal(cards.baked, false);
  assert.equal(cards.failed, true);
  assert.deepEqual(renderer.snapshot(), before);
  assert.equal(p.fakePerson.object.parent, p.parent);
  cards.dispose();
});

// ---- createMarkers ----

test('createMarkers: one instanced draw call for all five kinds, 70 m distance cutoff', () => {
  const scene = new THREE.Scene();
  const list = MARKER_KINDS.map((kind, i) => ({ id: `m-${kind}`, kind, x: i * 10, y: 2.1, z: 0 }));
  const markers = createMarkers({ scene }, list);

  assert.equal(markers.count, 5);
  assert.equal(markers.object.isMesh, true);
  assert.equal(markers.object.geometry.isInstancedBufferGeometry, true);
  assert.equal(markers.object.frustumCulled, false);
  assert.equal(scene.children.includes(markers.object), true);

  // Camera near origin: all 5 within 70 m (max x = 40 m).
  markers.update(1.5, { position: new THREE.Vector3(0, 2, 0) });
  assert.equal(markers.count, 5);
  assert.equal(markers.object.visible, true);

  // Camera at x = 90 m: x = 0, 10 are > 70 m away (90, 80); x = 20, 30, 40 are <= 70 m away (70, 60, 50).
  markers.update(2.0, { position: new THREE.Vector3(90, 2, 0) });
  assert.equal(markers.count, 3);
  assert.equal(markers.object.geometry.instanceCount, 3);
  assert.equal(markers.object.visible, true);

  // Camera far away: 0 visible, mesh hidden.
  markers.update(2.5, { position: new THREE.Vector3(200, 2, 0) });
  assert.equal(markers.count, 0);
  assert.equal(markers.object.visible, false);

  markers.dispose();
  assert.equal(scene.children.includes(markers.object), false);
});

// ---- Backpack & low-tier contact shadow option ----

test('createAvatar forwards opts to ctx.real.createAvatar', () => {
  let received = null;
  const ctx = {
    real: {
      createAvatar(_c, _look, _classic, opts) {
        received = opts;
        return { object: new THREE.Group(), height: 1.75, setLook() {}, update() {}, dispose() {} };
      },
    },
  };
  createAvatar(ctx, DEFAULT_LOOK, { backpack: false });
  assert.deepEqual(received, { backpack: false });
});

test('real avatars honor opts.backpack === false and setBackpack(false), keeping default packs unchanged', async () => {
  const pub = new URL('../../public/', import.meta.url).pathname;
  const realFetch = globalThis.fetch;
  const hadDoc = 'document' in globalThis;
  const prevDoc = globalThis.document;
  const hadProgress = 'ProgressEvent' in globalThis;
  const prevProgress = globalThis.ProgressEvent;

  globalThis.fetch = async (url) => {
    const rel = String(url?.url || url).replace(/^http:\/\/cards-test\//, '').replace(/^real\/[0-9a-f]{64}\//, 'real/');
    try {
      return new Response(await fs.readFile(path.join(pub, rel)), { status: 200 });
    } catch {
      return new Response('', { status: 404 });
    }
  };
  globalThis.ProgressEvent ??= class { constructor(type, opts = {}) { Object.assign(this, opts); this.type = type; } };
  globalThis.document = {
    createElement: () => ({ width: 0, height: 0, getContext: () => ({ createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' }) }),
    createElementNS: () => {
      const listeners = {};
      return {
        style: {},
        addEventListener(k, fn) { listeners[k] = fn; },
        removeEventListener() {},
        set src(_v) { setTimeout(() => listeners.load?.({}), 1); },
        get src() { return ''; },
      };
    },
  };

  try {
    const assets = await import('../real/people/assets.js');
    const { createRealAvatar } = await import('../real/people/avatar.js');
    assets.setAssetRoot('http://cards-test/');

    const ctx = { quality: 'low', scene: new THREE.Scene(), camera: null, __realPlayerAvatar: true };
    const lookA = { ...DEFAULT_LOOK, body: 'm10' };
    const lookB = { ...DEFAULT_LOOK, body: 'f08' };

    // 1. Default avatar keeps its backpack and contact shadow.
    const withPack = createRealAvatar(ctx, lookA, null);
    await withPack.object.userData.realPeople.ready;
    const pDefault = withPack.object.userData.realPeople.person();
    assert.ok(pDefault.backpack, 'default avatar builds a backpack');
    assert.ok(pDefault.shadow, 'default avatar builds a contact shadow');

    // 2. opts.backpack === false builds no pack (and no contact shadow on low tier), even after look change.
    const noPack = createRealAvatar(ctx, lookA, null, { backpack: false });
    await noPack.object.userData.realPeople.ready;
    const pNoPack = noPack.object.userData.realPeople.person();
    assert.equal(pNoPack.backpack, undefined, 'backpack: false attaches no pack');
    assert.equal(pNoPack.shadow, null, 'backpack: false leaves out contact shadow on low tier');
    noPack.update(0.016, { speed: 0, grounded: true });
    noPack.setLook(lookB);
    for (let i = 0; i < 200 && noPack.object.userData.realPeople.person()?.asset?.id !== 'f08'; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    const pNoPackRebuilt = noPack.object.userData.realPeople.person();
    assert.equal(pNoPackRebuilt.asset.id, 'f08');
    assert.equal(pNoPackRebuilt.backpack, undefined, 'rebuilt body after setLook still has no pack');
    assert.equal(pNoPackRebuilt.shadow, null, 'rebuilt body on low tier still has no contact shadow');

    // 3. setBackpack(false) removes pack from an already-built body and from later rebuilt bodies.
    withPack.setBackpack(false);
    assert.equal(pDefault.backpack, null, 'setBackpack(false) removes pack from current body');
    assert.equal(pDefault.shadow, null, 'setBackpack(false) removes contact shadow on low tier');
    let packsInTree = 0;
    withPack.object.traverse((o) => { if (o.name === 'backpack') packsInTree++; });
    assert.equal(packsInTree, 0);
    withPack.setLook(lookB);
    for (let i = 0; i < 200 && withPack.object.userData.realPeople.person()?.asset?.id !== 'f08'; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.equal(withPack.object.userData.realPeople.person().backpack, undefined, 'later rebuilt body keeps pack off');

    // 4. A look whose own model has not arrived stands as a stand-in first: `ready` settles with it, `own` only when
    //    the own model stands. The cards read both.
    assert.equal(withPack.object.userData.realPeople.standIn(), false);
    assert.equal(await withPack.object.userData.realPeople.own, true);
    const later = createRealAvatar(ctx, { ...DEFAULT_LOOK, body: 'f01' }, null, { backpack: false });
    const rpLater = later.object.userData.realPeople;
    assert.equal(await rpLater.ready, true);
    assert.notEqual(rpLater.person().asset.id, 'f01', 'someone else stands in');
    assert.equal(rpLater.standIn(), true);
    assert.equal(await rpLater.own, true);
    assert.equal(rpLater.standIn(), false);
    assert.equal(rpLater.person().asset.id, 'f01');
    const gone = createRealAvatar(ctx, { ...DEFAULT_LOOK, body: 'f03' }, null, { backpack: false });
    gone.dispose();
    assert.equal(await gone.object.userData.realPeople.own, false, 'disposed before its own model stood');
    later.dispose();

    withPack.dispose();
    noPack.dispose();
  } finally {
    globalThis.fetch = realFetch;
    if (hadDoc) globalThis.document = prevDoc; else delete globalThis.document;
    if (hadProgress) globalThis.ProgressEvent = prevProgress; else delete globalThis.ProgressEvent;
  }
});
