// Issue #146, "crowd contact blobs don't fade in with the bodies": node --test src/real/people/crowd-blobs.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

globalThis.document ??= {};
globalThis.document.createElement ??= () => ({ width: 0, height: 0, getContext: () => ({ createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' }) });
const { blobFade, fadeBlobMaterial, shadowHeld, SHADOW_FROM } = await import('./crowd.js');
const { Person } = await import('./person.js');

test('a blob takes the share of its body: 0 at the start of the fade, 1 when there is none', () => {
  assert.equal(blobFade({ fade: null }), 1);
  assert.equal(blobFade({}), 1);
  assert.equal(blobFade(null), 1);
  assert.equal(blobFade({ fade: { t: 0, dur: 0.4 } }), 0);
  assert.equal(blobFade({ fade: { t: 0.1, dur: 0.4 } }), 0.25);
  assert.equal(blobFade({ fade: { t: 0.9, dur: 0.4 } }), 1);
  assert.equal(blobFade({ fade: { t: 0.1, dur: 0 } }), 1, 'a zero-length fade is no fade');
});

test('the share is the body opacity that Person.stepFade sets, step by step', () => {
  // the two fade methods on a bare object with one material: no model file is needed
  const body = new THREE.MeshStandardMaterial();
  const p = { material: body, extras: [], meshes: [], backpack: null, hat: null, shadow: null, fade: null };
  for (const k of ['fadeIn', 'stepFade', 'fadeMaterials']) p[k] = Person.prototype[k];
  p.fadeIn(0.5); // eight steps of 1/16 s, exact in binary
  assert.equal(body.opacity, 0);
  assert.equal(blobFade(p), 0);
  for (let i = 1; i <= 8; i++) {
    p.stepFade(0.0625);
    assert.ok(Math.abs(blobFade(p) - body.opacity) < 1e-9, `step ${i}: blob ${blobFade(p)} and body ${body.opacity}`);
  }
  assert.equal(p.fade, null, 'the fade is over');
  assert.equal(blobFade(p), 1);
  assert.equal(body.transparent, false);
});

test('the blob shader patch finds its four anchors in the three.js basic shader, once each', () => {
  const mat = fadeBlobMaterial(new THREE.MeshBasicMaterial({ transparent: true }));
  const lib = THREE.ShaderLib.basic;
  const shader = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader };
  mat.onBeforeCompile(shader);
  assert.equal(shader.vertexShader.split('attribute float aFade;').length - 1, 1);
  assert.equal(shader.vertexShader.split('vFade = aFade;').length - 1, 1);
  assert.equal(shader.fragmentShader.split('varying float vFade;').length - 1, 1);
  assert.equal(shader.fragmentShader.split('diffuseColor.a *= vFade;').length - 1, 1);
  assert.ok(shader.fragmentShader.indexOf('#include <map_fragment>') < shader.fragmentShader.indexOf('diffuseColor.a *= vFade;'));
  assert.equal(mat.customProgramCacheKey(), 'real-crowd-blob-fade-v1');
});

test('the crowd holds a fading body\'s sun shadow back exactly as long as Person.stepFade holds its own things back', () => {
  // The crowd writes castShadow on its people every frame. Before, that undid the fade's hold: a body 30 % in cast
  // its whole shadow (docs/wave2/look/crowd-blobs, the "before" still at quality high).
  const body = new THREE.MeshStandardMaterial();
  const mesh = { castShadow: true }, pack = { visible: true };
  const p = { material: body, extras: [], meshes: [mesh], backpack: pack, hat: null, shadow: null, fade: null };
  for (const k of ['fadeIn', 'stepFade', 'fadeMaterials']) p[k] = Person.prototype[k];
  assert.equal(shadowHeld(p), false, 'no fade: nothing is held');
  p.fadeIn(0.5);
  assert.equal(shadowHeld(p), true);
  assert.deepEqual([mesh.castShadow, pack.visible], [false, false]);
  for (let i = 1; i <= 8; i++) {
    p.stepFade(0.0625);
    // Person gives the backpack and the cast shadow back in the step that reaches 60 %; the crowd agrees step by step
    assert.equal(shadowHeld(p), !pack.visible, `step ${i} (${body.opacity})`);
    assert.equal(shadowHeld(p), !mesh.castShadow, `step ${i} (${body.opacity})`);
  }
  assert.equal(shadowHeld(p), false);
  // and tightly round the threshold itself: just under 60 % both hold, at 60 % both let go
  for (const [t, held] of [[0.59, true], [0.6, false]]) {
    mesh.castShadow = true; pack.visible = true;
    p.fadeIn(1);
    p.stepFade(t);
    assert.deepEqual([shadowHeld(p), !mesh.castShadow, !pack.visible], [held, held, held], `${t * 100} %`);
    assert.equal(blobFade(p) < SHADOW_FROM, held);
    p.stepFade(1);
  }
});

test('RealCrowd.frame: blobs and sun shadows follow the fade, frame by frame, and never more than ten bodies cast', async () => {
  // the real crowd on the real models (read from public/), quality high, with the clock in the test's hand
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const pub = new URL('../../../public/', import.meta.url).pathname;
  const realFetch = globalThis.fetch, realNow = performance.now;
  globalThis.fetch = async (url) => {
    const u = String(url?.url || url).replace(/^http:\/\/sim\//, '').replace(/^real\/[0-9a-f]{64}\//, 'real/');
    try { return new Response(await fs.readFile(path.join(pub, u)), { status: 200 }); } catch { return new Response('', { status: 404 }); }
  };
  globalThis.ProgressEvent ??= class { constructor(t, o = {}) { Object.assign(this, o); this.type = t; } };
  globalThis.document.createElementNS ??= () => { const l = {}; return { style: {}, addEventListener: (k, f) => { l[k] = f; }, removeEventListener() {}, set src(v) { setTimeout(() => l.load?.({}), 1); }, get src() { return ''; } }; };
  const warn = console.warn; console.warn = () => {}; // no WebGL here: the impostor bake fails and says so
  let clock = 1000;
  try {
    const { createLoader } = await import('../core/loader.js');
    const A = await import('./assets.js');
    const { installRealCrowd, CROWD_TIERS } = await import('./crowd.js');
    A.setAssetRoot('http://sim/');
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 2, 0);
    const ctx = { quality: 'high', getPlayer: () => ({ x: 0, z: 0 }), scene, camera, renderer: null };
    ctx.real = { loader: createLoader(ctx, () => {}) };
    // the classic crowd as the adapter reads it: twelve sitters in a row 8 to 20 m away, 3 m apart (the adapter takes a
    // seat within 2.5 m for the same person), and one more 40 m away, beyond the 35 m within which a body may cast
    const layers = {};
    for (const k of ['walkersA', 'walkersB', 'walkersC', 'sitters', 'cyclists']) {
      const m = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 16);
      m.name = 'npc:' + k; m.count = 0; scene.add(m); layers[k] = m;
    }
    const seats = Array.from({ length: 12 }, (_, i) => [(i - 5.5) * 3, 8 + 0.3 * i]).concat([[0, 40]]);
    const place = (list) => {
      list.forEach(([x, z], i) => layers.sitters.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, 0, z)));
      layers.sitters.count = list.length;
    };
    const crowd = installRealCrowd(ctx);
    ctx.real.loader.start();
    for (let i = 0; i < 1500 && !(crowd.people.length && crowd.people.every((id) => crowd.assets.get(id))); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(crowd.people.length && crowd.people.every((id) => crowd.assets.get(id)), 'the crowd models never arrived');
    performance.now = () => clock;
    const T = CROWD_TIERS.high;
    const casting = (e) => e.person.meshes.some((m) => m.castShadow);
    const dist = (e) => Math.hypot(e.x - camera.position.x, e.z - camera.position.z);
    let framesWithAFade = 0, uploads = 0;
    const frame = (ms, what) => {
      clock += ms;
      const version = crowd.blobFade.version;
      crowd.frame(camera);
      const fading = crowd.live.filter((e) => e.person.fade);
      if (fading.length) framesWithAFade++;
      if (crowd.blobFade.version !== version) uploads++;
      const casters = crowd.live.filter(casting);
      assert.ok(casters.length <= T.shadowCast, `${what}: ${casters.length} bodies cast, ${T.shadowCast} are allowed`);
      for (const e of crowd.live) {
        if (shadowHeld(e.person)) assert.equal(casting(e), false, `${what}: a body ${Math.round(blobFade(e.person) * 100)} % in casts a sun shadow`);
        if (dist(e) >= 35) assert.equal(casting(e), false, `${what}: a body ${dist(e)} m away casts a sun shadow`);
      }
      // every drawn blob carries the share of the body it lies under, read after that body's fade step
      assert.equal(crowd.blobs.count, crowd.live.length, what);
      const shares = Array.from(crowd.blobFade.array.slice(0, crowd.blobs.count)).sort();
      assert.deepEqual(shares, crowd.live.map((e) => Math.fround(blobFade(e.person))).sort(), what);
      return { casters: casters.length, fading: fading.length };
    };

    // 1. thirteen new bodies fade in together, 50 ms a frame (one eighth of the 0.4 s fade)
    place(seats);
    let r = frame(50, 'first frame');
    assert.equal(crowd.live.length, 13);
    assert.deepEqual(r, { casters: 0, fading: 13 }, 'nobody casts on the first frame');
    assert.ok(crowd.blobFade.array[0] < 0.2, 'the blob starts faint: ' + crowd.blobFade.array[0]);
    const seen = [];
    for (let i = 2; i <= 10; i++) { r = frame(50, 'fade-in frame ' + i); seen.push(r.casters); }
    assert.equal(r.fading, 0, 'the fades are over');
    assert.equal(r.casters, T.shadowCast, 'the ten nearest of the twelve within 35 m cast: ' + seen);
    assert.ok(seen.includes(0), 'and not before 60 %: ' + seen);
    assert.deepEqual(Array.from(crowd.blobFade.array.slice(0, 13)), Array(13).fill(1));

    // 2. settled frames upload no fade shares
    const before = uploads;
    for (let i = 0; i < 4; i++) frame(50, 'settled frame');
    assert.equal(uploads, before, 'a settled crowd does not upload the fade attribute');

    // 3. the nearest caster leaves and comes back: it returns from the pool with castShadow still set, and
    // Person.stepFade gives it its shadow back at 60 %. The crowd must still end every frame with ten casters at most.
    const nearest = crowd.live.reduce((a, b) => (dist(a) < dist(b) ? a : b)).person;
    assert.ok(nearest.meshes.some((m) => m.castShadow));
    const at = seats.findIndex(([x, z]) => crowd.live.some((e) => e.person === nearest && Math.hypot(e.x - x, e.z - z) < 0.01));
    assert.ok(at >= 0 && at < 12);
    place(seats.filter((_, i) => i !== at)); frame(50, 'the nearest left');
    assert.equal(crowd.live.length, 12);
    place(seats); r = frame(15, 'the nearest is back');
    assert.equal(crowd.live.length, 13);
    assert.ok(crowd.live.some((e) => e.person === nearest), 'it is the pooled body');
    assert.ok(nearest.fade && nearest.fade.casting.length, 'which remembers that it was casting');
    for (let i = 0; i < 20; i++) r = frame(22, 'reused body, frame ' + i); // 58.75 % then 64.25 %: 60 % is crossed between two frames
    assert.equal(nearest.fade, null);
    assert.equal(r.casters, T.shadowCast);
    assert.ok(nearest.meshes.every((m) => m.castShadow), 'the reused nearest body casts again once it is in');

    // 4. the same for the body 40 m away: it was never allowed a shadow, reused or not
    const farOne = crowd.live.find((e) => dist(e) >= 35).person;
    for (const m of farOne.meshes) m.castShadow = true; // as a body that cast while it stood nearer goes to the pool
    place(seats.slice(0, 12)); frame(50, 'the far one left');
    place(seats); frame(15, 'the far one is back');
    assert.ok(crowd.live.some((e) => e.person === farOne) && farOne.fade.casting.length);
    for (let i = 0; i < 20; i++) frame(22, 'reused far body, frame ' + i);
    assert.equal(farOne.fade, null);

    assert.ok(framesWithAFade > 20 && uploads > 20, `${framesWithAFade} frames had a fade, ${uploads} uploads`);
    crowd.uninstall();
  } finally { globalThis.fetch = realFetch; performance.now = realNow; console.warn = warn; }
});
