// node --test src/real/people/people.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { personForLook, HAIR_GROUPS, HAT_PEOPLE, BODY_CATALOG } from './avatar.js';
import { LOOK_OPTIONS, DEFAULT_LOOK } from '../../avatar/index.js';
const LOOK_OPTIONS_DEFAULT = () => ({ ...DEFAULT_LOOK });

const index = JSON.parse(fs.readFileSync(new URL('../../../public/real/people/people.json', import.meta.url)));

test('a shared failing index: the person cache is not left holding a rejection (both requests failed)', async () => {
  const A = await import('./assets.js');
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response('', { status: 503 }); };
  try {
    A.setAssetRoot('http://down/');
    const q = A.loadPerson({ quality: 'low' }, 'f13'), n = A.loadPerson({ quality: 'low' }, 'f13', undefined, true);
    await Promise.allSettled([q, n]);
    await new Promise((r) => setTimeout(r, 0));
    const again = A.loadPerson({ quality: 'low' }, 'f13');
    await Promise.allSettled([again]);
    assert.ok(calls >= 2, 'the index is fetched again (calls: ' + calls + ')');
  } finally { globalThis.fetch = realFetch; A.setAssetRoot('http://sim/'); }
});

test('every editor hair style and hat maps to a shipped person', () => {
  const ids = new Set(index.people.map((p) => p.id));
  for (const hs of LOOK_OPTIONS.hairStyle) {
    assert.ok(HAIR_GROUPS[hs], 'group for ' + hs);
    for (const id of HAIR_GROUPS[hs]) assert.ok(ids.has(id), id + ' shipped');
  }
  for (const h of Object.keys(HAT_PEOPLE)) for (const id of HAT_PEOPLE[h]) assert.ok(ids.has(id));
});

test('a pick never changes who you are: skin, hat and colours keep the body; hair style only within the gender', () => {
  const g = Object.fromEntries(index.people.map((p) => [p.id, p.g]));
  for (const cur of index.people.map((p) => p.id)) {
    for (const skin of LOOK_OPTIONS.skin) for (const hat of LOOK_OPTIONS.hat) {
      // the hair style the current person already has: nothing else may change them
      const own = Object.keys(HAIR_GROUPS).find((hs) => HAIR_GROUPS[hs].includes(cur));
      if (own) assert.equal(personForLook({ hairStyle: own, skin, hat, top: 0x1e5288 }, index.people, cur), cur, `${cur} ${skin.toString(16)} ${hat}`);
    }
    for (const hs of LOOK_OPTIONS.hairStyle) {
      const next = personForLook({ hairStyle: hs, skin: LOOK_OPTIONS.skin[5], hat: 'cap' }, index.people, cur);
      assert.equal(g[next], g[cur], `${cur} -> ${hs} keeps the gender (${next})`);
    }
  }
  // Regression cases: a woman picking curly stays the same woman; the darkest skin does not change the person
  assert.equal(personForLook({ hairStyle: 'curly', skin: LOOK_OPTIONS.skin[2] }, index.people, 'f08'), 'f08');
  assert.equal(personForLook({ hairStyle: 'long', skin: LOOK_OPTIONS.skin[5] }, index.people, 'f08'), 'f08');
  // a first body depends on the hair style only (every client agrees, skin never picks someone else)
  for (const hs of LOOK_OPTIONS.hairStyle) {
    const a = personForLook({ hairStyle: hs, skin: LOOK_OPTIONS.skin[0] }, index.people);
    assert.equal(personForLook({ hairStyle: hs, skin: LOOK_OPTIONS.skin[5], hat: 'beanie' }, index.people), a);
    assert.ok(HAIR_GROUPS[hs].includes(a));
  }
});

test('the body a player resolved travels in the look: viewers and late joiners show it, unknown ids fall back', () => {
  // the m10 -> ponytail case from review: the player keeps m10's gender (m09); a late joiner without history used to
  // map ponytail to f12. With the body in the look every viewer shows m09.
  const live = personForLook({ hairStyle: 'ponytail', skin: LOOK_OPTIONS.skin[2] }, index.people, 'm10');
  assert.equal(live, 'm09');
  assert.equal(personForLook({ hairStyle: 'ponytail', skin: LOOK_OPTIONS.skin[2], body: live }, index.people), 'm09');
  // an old look (no body) or an unknown one maps as before
  assert.equal(personForLook({ hairStyle: 'ponytail' }, index.people), HAIR_GROUPS.ponytail[0]);
  assert.equal(personForLook({ hairStyle: 'ponytail', body: 'm99' }, index.people), HAIR_GROUPS.ponytail[0]);
});

test('issue #195: all 16 shipped bodies (women and men) are catalogued and selectable; inherited keys never throw', () => {
  const shippedIds = index.people.map((p) => p.id).sort();
  assert.equal(BODY_CATALOG.length, 16);
  assert.deepEqual(BODY_CATALOG.map((b) => b.id).sort(), shippedIds);
  assert.equal(BODY_CATALOG.filter((b) => b.g === 'f').length, 8);
  assert.equal(BODY_CATALOG.filter((b) => b.g === 'm').length, 8);
  // Every shipped body can be selected directly, even starting from m10
  for (const id of shippedIds) {
    assert.equal(personForLook({ hairStyle: 'short', body: id }, index.people, 'm10'), id, `explicit body ${id}`);
  }
  // Inherited Object.prototype names as hairStyle never throw
  for (const bad of ['toString', 'constructor', 'valueOf', '__proto__', 'hasOwnProperty']) {
    assert.equal(personForLook({ hairStyle: bad }, index.people), HAIR_GROUPS.short[0], `safe fallback for ${bad}`);
    assert.equal(personForLook({ hairStyle: bad }, index.people, 'f08'), 'f03', `safe fallback for ${bad} from f08`);
  }
});

test('crowd variety: at least twelve people, both genders, a spread of skin tones', () => {
  assert.ok(index.people.length >= 12);
  assert.ok(index.people.some((p) => p.g === 'm') && index.people.some((p) => p.g === 'f'));
  const lum = index.people.map((p) => 0.2126 * p.skin[0] + 0.7152 * p.skin[1] + 0.0722 * p.skin[2]).sort();
  assert.ok(lum[lum.length - 1] - lum[0] > 0.3, 'skin tone spread');
});

test('locomotion clips carry a measured foot speed', () => {
  for (const g of ['m', 'f']) for (const k of ['walk', 'walk2', 'walkfast', 'run', 'runfast']) {
    assert.ok(index.anims[g][k].stride > 0.5 && index.anims[g][k].stride < 8, `${g} ${k}`); // a sprint take is about 6.5 m/s
  }
});

test('bench probe: a seat 0.45 m up right behind is found, open ground and a wall are not', async () => {
  const THREE = await import('three');
  const { probeSeat } = await import('./avatar.js');
  const scene = new THREE.Scene();
  const me = new THREE.Group(); me.rotation.y = Math.PI / 2; scene.add(me); // faces -x, back is +x
  const ctx = { scene };
  assert.equal(probeSeat(ctx, me), null);
  const bench = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, 1.4), new THREE.MeshBasicMaterial());
  bench.position.set(0.35, 0.42, 0); scene.add(bench); scene.updateMatrixWorld(true);
  const h = probeSeat(ctx, me);
  assert.ok(h > 0.4 && h < 0.5, 'seat ' + h);
  bench.position.y = 0.9; scene.updateMatrixWorld(true);
  assert.equal(probeSeat(ctx, me), null);
});

test('a layer whose every instance we replaced is skipped, so replacing figures adds no draw call', async () => {
  const THREE = await import('three');
  const { allCollapsed } = await import('./crowd.js');
  const m = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 4);
  m.count = 3;
  const id = new THREE.Matrix4();
  for (let i = 0; i < 3; i++) m.setMatrixAt(i, id);
  assert.equal(allCollapsed(m), false);
  const a = m.instanceMatrix.array;
  for (let i = 0; i < 2; i++) for (let q = 0; q < 11; q++) a[i * 16 + q] = 0;
  assert.equal(allCollapsed(m), false, 'one instance is still classic');
  for (let q = 0; q < 11; q++) a[2 * 16 + q] = 0;
  assert.equal(allCollapsed(m), true);
});

test('network markers become impostors up to the tier budget, the rest are not drawn (never capsules)', async () => {
  const THREE = await import('three');
  const { absorbMarkers, allCollapsed } = await import('./crowd.js');
  const mk = (n) => {
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 512);
    m.count = n; m.visible = false; // the crowd hides the markers itself each frame
    const id = new THREE.Matrix4();
    for (let i = 0; i < n; i++) m.setMatrixAt(i, id);
    return m;
  };
  const imp = () => ({ n: 0, max: 160, push() { this.n++; } });
  const t1 = new Set(), a = mk(161), i1 = imp();
  assert.equal(absorbMarkers(i1, a, 16, t1), 160, '161 markers: 160 impostors (they used to all vanish)');
  const i2 = imp();
  assert.equal(absorbMarkers(i2, mk(61), 16, new Set(), 60), 60, 'the low tier budget (60) holds');
  assert.equal(allCollapsed(a), false, 'the network buffer is left intact (the batch is hidden instead)');
  // over budget, the nearest are taken: 60 markers 100 m away listed before one 10 m away
  const far = mk(61), m4 = new THREE.Matrix4();
  for (let i = 0; i < 60; i++) far.setMatrixAt(i, m4.makeTranslation(100, 0, 0));
  far.setMatrixAt(60, m4.makeTranslation(10, 0, 0));
  const xs = [], i3 = { n: 0, max: 160, push(x) { xs.push(x); this.n++; } };
  absorbMarkers(i3, far, 16, new Set(), 60, 0, 0);
  assert.equal(xs.length, 60); assert.ok(xs.includes(10), 'the 10 m marker is drawn');
});

test('riding grip does not compound across frames and releases after dismounting', async () => {
  // the contact-shadow texture draws on a canvas: a minimal stand-in is enough here
  globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ({ createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' }) }) };
  const THREE = await import('three');
  const { Person } = await import('./person.js');
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const fsP = await import('node:fs/promises');
  const parse = async (f) => {
    const b = await fsP.readFile(new URL('../../../public/real/people/' + f, import.meta.url));
    return new Promise((res, rej) => new GLTFLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '', res, rej));
  };
  const [doc, anim] = await Promise.all([parse('m09.l1.glb'), parse('anim-m.glb')]);
  const clips = {};
  for (const c of anim.animations) clips[c.name] = c;
  let lod1 = null;
  doc.scene.traverse((o) => { if (o.isSkinnedMesh) lod1 = o; });
  const tex = new THREE.Texture();
  const meta = { g: 'm', height: 1.82, skin: [0.7, 0.5, 0.4], hair: [0.1, 0.1, 0.1], top: [0.2, 0.2, 0.2], bottom: [0.2, 0.2, 0.3], shoes: [0.5, 0.5, 0.5] };
  const asset = { id: 'm09', meta, scene: doc.scene, lod0: null, lod1, textures: { map: tex, normalMap: null, maskMap: tex }, clips };
  // two identical people over the same frames; only p rides for three of them
  const p = new Person(asset, { quality: 'low', castShadow: false, seed: 1 });
  const q = new Person(asset, { quality: 'low', castShadow: false, seed: 1 });
  p.setLOD(0); q.setLOD(0);
  const step = (n) => { for (let i = 0; i < n; i++) { p.update(1 / 30, { speed: 0 }); q.update(1 / 30, { speed: 0 }); } };
  step(2);
  p.ride = { apply() {} };
  const angles = [];
  for (let i = 0; i < 3; i++) { step(1); angles.push(p.bones.fL11.quaternion.angleTo(q.bones.fL11.quaternion)); }
  assert.ok(angles[0] > 0.2 && Math.abs(angles[2] - angles[0]) < 0.05, 'grip held, not compounding: ' + angles.map((x) => x.toFixed(3)));
  p.ride = null;
  step(10);
  const after = p.bones.fL11.quaternion.angleTo(q.bones.fL11.quaternion);
  assert.ok(after < 0.02, 'released ' + after.toFixed(3));
  // the idle person's finger is the clip's authored pose (not the bind pose) with the hand's rest bend on it, the
  // same every frame (a hand at rest: AVATAR lane, wave 2)
  const tr = clips.idle.tracks.find((t) => t.name === 'Bip01_L_Finger11.quaternion');
  assert.ok(tr, 'idle has a finger track');
  {
    const v = tr.values, authored = new THREE.Quaternion(v[0], v[1], v[2], v[3]).normalize();
    const rest = q.restHands.find(([bone]) => bone === q.bones.fL11);
    assert.ok(rest, 'the finger has a rest bend');
    const bend = 2 * Math.acos(Math.min(1, Math.abs(rest[1].w)));
    assert.ok(bend > 0.3 && bend < 0.8, 'a bent finger, not a fist: ' + bend.toFixed(2));
    const d = q.bones.fL11.quaternion.clone().normalize().angleTo(authored.multiply(rest[1]));
    assert.ok(d < 0.02, 'idle keeps the authored finger pose under the rest bend: ' + d.toFixed(3));
  }
});

test('standing still after a stop: no walking on the spot (Can, 2026-12-03)', async () => {
  globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ({ createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' }) }) };
  const THREE = await import('three');
  const { Person } = await import('./person.js');
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const fsP = await import('node:fs/promises');
  const parse = async (f) => {
    const b = await fsP.readFile(new URL('../../../public/real/people/' + f, import.meta.url));
    return new Promise((res, rej) => new GLTFLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '', res, rej));
  };
  const ix = JSON.parse(await fsP.readFile(new URL('../../../public/real/people/people.json', import.meta.url)));
  // Can's look: Student, curly hair, cap -> m17
  const [doc, anim] = await Promise.all([parse('m17.l1.glb'), parse('anim-m.glb')]);
  const clips = {}; for (const c of anim.animations) clips[c.name] = c;
  const strides = {}; for (const [k, v] of Object.entries(ix.anims.m)) if (v.stride) strides[k] = v.stride;
  let lod1 = null; doc.scene.traverse((o) => { if (o.isSkinnedMesh) lod1 = o; });
  const tex = new THREE.Texture();
  const meta = ix.people.find((q) => q.id === 'm17');
  const asset = { id: 'm17', meta, scene: doc.scene, lod0: null, lod1, textures: { map: tex, normalMap: null, maskMap: tex }, clips };
  for (const fps of [60, 20]) {
    const p = new Person(asset, { quality: 'low', castShadow: false, strides, seed: 1 });
    const dt = 1 / fps; let t = 0, travel = 0, prev = null;
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    for (let i = 0; i < 6 * fps; i++, t += dt) {
      // the player controller's decay after key-up from the walk speed (damp 12/s), stopping at t = 2 s
      const v = t < 2 ? 3.6 : 3.6 * Math.exp(-12 * (t - 2));
      p.update(dt, { speed: v, grounded: true });
      p.object.updateMatrixWorld(true);
      p.bones.lFoot.getWorldPosition(a); p.bones.rFoot.getWorldPosition(b);
      if (t >= 3 && prev) travel += a.distanceTo(prev[0]) + b.distanceTo(prev[1]);
      prev = [a.clone(), b.clone()];
    }
    const cmPerS = (travel / 3) * 100;
    assert.ok(cmPerS < 25, `${fps} fps: feet still travel ${cmPerS.toFixed(0)} cm/s 1-4 s after stopping`);
    const busy = [...p.actions.entries()].filter(([n, x]) => n !== p.idleName && x.getEffectiveWeight() > 0.05).map(([n]) => n);
    assert.deepEqual(busy, [], 'only the idle carries the body after a stop');
    p.dispose();
  }
});

test('PEOPLE-API: right-hand socket, throw releases, scoop gathers and hands the body back', async () => {
  globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ({ createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' }) }) };
  const THREE = await import('three');
  const { Person } = await import('./person.js');
  const { createPeopleApi } = await import('./index.js');
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const fsP = await import('node:fs/promises');
  const parse = async (f) => {
    const b = await fsP.readFile(new URL('../../../public/real/people/' + f, import.meta.url));
    return new Promise((res, rej) => new GLTFLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '', res, rej));
  };
  const ix = JSON.parse(await fsP.readFile(new URL('../../../public/real/people/people.json', import.meta.url)));
  const [doc, anim] = await Promise.all([parse('f08.l1.glb'), parse('anim-f.glb')]);
  const clips = {}; for (const c of anim.animations) clips[c.name] = c;
  let lod1 = null; doc.scene.traverse((o) => { if (o.isSkinnedMesh) lod1 = o; });
  const tex = new THREE.Texture();
  const asset = { id: 'f08', meta: ix.people.find((q) => q.id === 'f08'), scene: doc.scene, lod0: null, lod1, textures: { map: tex, normalMap: null, maskMap: tex }, clips };
  const p = new Person(asset, { quality: 'low', castShadow: false, seed: 1 });
  const holder = new THREE.Group(); holder.add(p.object);
  holder.userData.realPeople = { person: () => p, ready: Promise.resolve(true) };
  const api = createPeopleApi(null);
  assert.equal(api.isRealBody(holder), true);
  assert.equal(api.isRealBody(new THREE.Group()), false);
  assert.ok(api.handSocket(holder, 'right')?.isObject3D);
  const hand = api.handWorldPosition(holder, 'right', new THREE.Vector3());
  assert.ok(hand.y > 0.5 && hand.y < 1.3, 'right hand at hip height in the idle: ' + hand.y.toFixed(2));
  let released = 0, done = 0, gathered = 0;
  assert.equal(api.playOneShot(holder, 'throw', { onRelease: () => released++, onDone: () => done++ }), 0.9);
  const before = api.handWorldPosition(holder, 'right', new THREE.Vector3()).y;
  let maxY = before;
  for (let i = 0; i < 60; i++) { p.update(1 / 60, { speed: 0, grounded: true }); maxY = Math.max(maxY, api.handWorldPosition(holder, 'right', new THREE.Vector3()).y); }
  assert.equal(released, 1); assert.equal(done, 1);
  assert.ok(maxY > 1.5, 'overarm: the hand goes above the head (' + maxY.toFixed(2) + ' m)');
  assert.equal(api.playOneShot(holder, 'scoop', { onGather: () => gathered++, onDone: () => done++ }), 1.6);
  for (let i = 0; i < 120; i++) p.update(1 / 60, { speed: 0, grounded: true });
  assert.equal(gathered, 1); assert.equal(done, 2);
  assert.equal(p.actions.get('scoop').getEffectiveWeight(), 0);
  // a throw during a scoop: the scoop take stops (it was left clamped at its last pose at full weight)
  api.playOneShot(holder, 'scoop', {});
  for (let i = 0; i < 30; i++) p.update(1 / 60, { speed: 0, grounded: true });
  api.playOneShot(holder, 'throw', {});
  for (let i = 0; i < 240; i++) p.update(1 / 60, { speed: 0, grounded: true });
  assert.equal(p.actions.get('scoop').getEffectiveWeight(), 0, 'scoop does not linger after a throw replaced it');
  // (a turn on the spot is no longer a take: the feet re-step, see gait.test.mjs)
  assert.equal(api.playOneShot(holder, 'nope'), 0);
  // hats: fitted once standing, a same-kind pick only recolours, a hat set during a fade stays hidden until 60 %
  const { setHat, fitHats } = await import('./hats.js');
  p.update(0, { speed: 0, grounded: true }); fitHats(p);
  const cap = setHat(p, 'cap', 0x112233);
  assert.equal(setHat(p, 'cap', 0x445566), cap, 'same kind: the same mesh, recoloured');
  assert.equal(cap.material[0].color.getHex(), 0x445566);
  p.fadeIn(0.35);
  const beanie = setHat(p, 'beanie', 0x445566);
  assert.equal(beanie.visible, false, 'a hat set while the body fades in waits');
  for (let i = 0; i < 30; i++) p.update(1 / 60, { speed: 0, grounded: true });
  assert.equal(beanie.visible, true);
  setHat(p, 'none'); assert.equal(p.hat, null);
  // scoop on ground 2 m lower: the hands go to that ground, not to world y = 0
  holder.position.y = -2; holder.updateMatrixWorld(true);
  api.playOneShot(holder, 'scoop', {});
  for (let i = 0; i < 49; i++) p.update(1 / 60, { speed: 0, grounded: true });
  for (const hand of [p.bones.lHand, p.bones.rHand]) {
    const above = hand.getWorldPosition(new THREE.Vector3()).y + 2;
    assert.ok(above > 0 && above < 0.35, 'each wrist just above the local ground at the gather: ' + above.toFixed(2) + ' m');
  }
});

test("T0's one-job-at-a-time loader delivers the player and all 16 crowd people (no nested-queue deadlock)", async () => {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const pub = new URL('../../../public/', import.meta.url).pathname;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url?.url || url).replace(/^http:\/\/sim\//, '').replace(/^real\/[0-9a-f]{64}\//, 'real/');
    try { return new Response(await fs.readFile(path.join(pub, u)), { status: 200 }); } catch { return new Response('', { status: 404 }); }
  };
  globalThis.ProgressEvent ??= class { constructor(t, o = {}) { Object.assign(this, o); this.type = t; } };
  globalThis.document ??= {};
  globalThis.document.createElementNS ??= () => { const l = {}; return { style: {}, addEventListener: (k, f) => { l[k] = f; }, removeEventListener() {}, set src(v) { setTimeout(() => l.load?.({}), 1); }, get src() { return ''; } }; };
  try {
    const { createLoader } = await import('../core/loader.js');
    const A = await import('./assets.js');
    A.setAssetRoot('http://sim/');
    const ctx = { quality: 'low', getPlayer: () => ({ x: 0, z: 0 }) };
    ctx.real = { loader: createLoader(ctx, () => {}) };
    const ix = await A.loadIndex(ctx);
    // a crowd person queued first and then wanted at once (the player picked that look) is fetched once, shared
    let f08Fetches = 0;
    const countingFetch = globalThis.fetch;
    globalThis.fetch = (url) => { if (/\/f08\.(l1\.)?glb$/.test(String(url?.url || url))) f08Fetches++; return countingFetch(url); };
    const f08q = A.loadPerson(ctx, 'f08');
    const f08n = A.loadPerson(ctx, 'f08', undefined, true);
    const mine = A.loadPerson(ctx, 'm17', undefined, true);
    const all = ix.index.people.map((p) => A.loadPerson(ctx, p.id));
    ctx.real.loader.start();
    const timeout = new Promise((r) => setTimeout(() => r('timeout'), 15000).unref?.());
    assert.equal(await Promise.race([mine.then(() => 'ok'), timeout]), 'ok');
    assert.equal(await Promise.race([Promise.all(all).then(() => 'ok'), timeout]), 'ok', 'crowd bodies never arrived');
    assert.equal(await f08q, await f08n, 'queued and immediate requests share one asset');
    assert.equal(f08Fetches, 1, 'f08 model fetched once');
    let m04Fetches = 0;
    globalThis.fetch = (url) => { if (/\/m04\.(l1\.)?glb$/.test(String(url?.url || url))) m04Fetches++; return countingFetch(url); };
    const m04done = await A.loadPerson(ctx, 'm04');
    assert.equal(await A.loadPerson(ctx, 'm04', undefined, true), m04done, 'a finished crowd load is shared with the player');
    assert.equal(m04Fetches, 0, 'm04 not fetched again');
    globalThis.fetch = countingFetch;

    // the crowd adapter draws realistic bodies for the classic crowd although it hides the classic layers itself
    // (on b4f1751 it hid them before gathering and drew nobody)
    const THREE = await import('three');
    globalThis.document.createElement ??= () => ({ width: 0, height: 0, getContext: () => ({ createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' }) });
    const { installRealCrowd } = await import('./crowd.js');
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 2, 0);
    const layers = {};
    // the classic crowd code rewrites its instance buffers and sets visible = count > 0 on every update
    const classicUpdate = () => Object.values(layers).forEach((m, j) => {
      for (let i = 0; i < m.count; i++) m.setMatrixAt(i, new THREE.Matrix4().makeTranslation(i * 2 - 2, 0, 4 + j * 2));
      m.visible = m.count > 0;
    });
    for (const k of ['walkersA', 'walkersB', 'walkersC', 'sitters', 'cyclists']) {
      const m = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 8);
      m.name = 'npc:' + k; m.count = k === 'cyclists' ? 0 : 3;
      scene.add(m); layers[k] = m;
    }
    // the local avatar's network look carries its body: a look sent before the index (Play at the 2.5 s cap) is
    // corrected when the body resolves, and every later look carries it; a remote look without a body drops the old one
    {
      const { createRealAvatar } = await import('./avatar.js');
      const sent = [];
      const actx = { ...ctx, scene: new THREE.Scene(), camera: null };
      const av = createRealAvatar(actx, { ...LOOK_OPTIONS_DEFAULT(), hairStyle: 'ponytail' });
      actx.net = { setLook(l) { sent.push(l); } }; // the engine builds the network after the avatar
      actx.net.setLook({ ...LOOK_OPTIONS_DEFAULT(), hairStyle: 'ponytail' }); // sent before the body was known
      for (let i = 0; i < 100 && !(sent.length > 1); i++) await new Promise((r) => setTimeout(r, 10));
      assert.ok(sent.length > 1 && sent.at(-1).body, 'the body is published once it resolves: ' + JSON.stringify(sent.map((s) => s.body)));
      const first = sent.at(-1).body;
      av.setLook({ ...LOOK_OPTIONS_DEFAULT(), hairStyle: 'ponytail', top: 0x112233 });
      actx.net.setLook({ ...LOOK_OPTIONS_DEFAULT(), hairStyle: 'ponytail', top: 0x112233 });
      assert.equal(sent.at(-1).body, first, 'every later look carries the same body');
      // ?play sends the engine's default look (short hair) without telling the avatar: the body stays the shown one
      actx.net.setLook({ ...LOOK_OPTIONS_DEFAULT(), hairStyle: 'short' });
      assert.equal(sent.at(-1).body, first, 'an outgoing look that differs from the avatar does not change the body');
      assert.equal(globalThis.localStorage?.getItem?.('unr-real-body-v1') ?? first, first);
      const remote = createRealAvatar(actx, { ...LOOK_OPTIONS_DEFAULT(), hairStyle: 'long', body: 'f08' });
      remote.setLook({ ...LOOK_OPTIONS_DEFAULT(), hairStyle: 'short' }); // an old client's look: no body
      av.dispose(); remote.dispose();
      actx.net.setLook({ ...LOOK_OPTIONS_DEFAULT() });
      assert.equal(sent.at(-1).body, undefined, 'a disposed local avatar no longer touches the network look');
      // the network built after the body resolved (index before net): the next frame installs the wrapper and publishes
      const sent2 = [];
      const bctx = { ...ctx, scene: new THREE.Scene(), camera: null };
      const av2 = createRealAvatar(bctx, { ...LOOK_OPTIONS_DEFAULT(), hairStyle: 'long' });
      for (let i = 0; i < 100 && !av2.object.userData.realPeople.person(); i++) await new Promise((r) => setTimeout(r, 10));
      bctx.net = { setLook(l) { sent2.push(l); } };
      av2.update(1 / 60, { speed: 0, grounded: true });
      assert.ok(sent2.length >= 1 && sent2.at(-1).body, 'published once the network exists: ' + JSON.stringify(sent2.map((x) => x.body)));
      // explicit body switch on local avatar reaches any of the 16 bodies, including female and previously unused bodies
      for (const id of ['f08', 'f13', 'm17', 'm12', 'f01']) {
        av2.setLook({ ...LOOK_OPTIONS_DEFAULT(), body: id });
        bctx.net.setLook({ ...LOOK_OPTIONS_DEFAULT(), body: id });
        assert.equal(sent2.at(-1).body, id, `local avatar switches to explicit body ${id}`);
      }
      av2.dispose();
    }
    const cctx = { ...ctx, scene, camera, renderer: null, quality: 'low' };
    const warn = console.warn; console.warn = () => {}; // no WebGL here: the impostor bake fails and says so
    try {
      const crowd = installRealCrowd(cctx);
      for (let i = 0; i < 50 && !(crowd.people.length && crowd.people.every((id) => crowd.assets.get(id))); i++) await new Promise((r) => setTimeout(r, 10));
      for (let f = 0; f < 3; f++) { classicUpdate(); crowd.frame(camera); }
      for (const m of Object.values(layers)) assert.equal(m.visible, false, m.name + ' (classic) is not drawn');
      assert.equal(crowd.stats.real, 7, 'the 7 nearest of 12 classic people are realistic bodies on the low tier');
      crowd.frame(camera); // a second render before the next classic update (renderOnce): the same people
      assert.equal(crowd.stats.real, 7, 'a second render without a simulation update keeps them');
      assert.equal(crowd.stats.classic, 5, 'the other 5 are counted (impostors once the atlas is baked; no WebGL here)');
      assert.ok(crowd.nearPerson(0, 4, 3), 'crowdNear finds one');
      crowd.uninstall();
    } finally { console.warn = warn; }
  } finally { globalThis.fetch = realFetch; }
});
