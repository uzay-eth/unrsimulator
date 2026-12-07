// Lane P logic checks (node, no browser): node --test src/realm/p2/people.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installRealmPeople, patchRealmPeopleMaterial } from './people.js';

function fakeShader() {
  const lib = THREE.ShaderLib.physical;
  return { uniforms: THREE.UniformsUtils.clone(lib.uniforms), vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader };
}

test('character patch finds every anchor in the three.js standard shader, once', () => {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true });
  assert.equal(patchRealmPeopleMaterial(m), true);
  assert.equal(patchRealmPeopleMaterial(m), false, 'idempotent');
  const sh = fakeShader();
  m.onBeforeCompile(sh, null);
  for (const [src, needle] of [[sh.vertexShader, 'vPplWP = (modelMatrix'], [sh.fragmentShader, 'float _ao = mix'], [sh.fragmentShader, 'chroma 15 %'], [sh.fragmentShader, 'uniform sampler2D uPplLampMap']]) {
    assert.equal(src.split(needle).length - 1, 1, needle);
  }
  // the original chunks are still there exactly once, after our code
  assert.equal(sh.fragmentShader.split('#include <lights_physical_fragment>').length - 1, 1);
  assert.equal(sh.fragmentShader.split('#include <lights_fragment_end>').length - 1, 1);
  assert.ok(sh.uniforms.uPplNight && sh.uniforms.uPplLampMap && sh.uniforms.uPplWet);
  assert.match(m.customProgramCacheKey(), /realmPeopleV1$/);
});

test('patch chains an earlier onBeforeCompile and its cache key (night patch, crowd shader)', () => {
  const m = new THREE.MeshStandardMaterial();
  let called = 0;
  m.onBeforeCompile = (s) => { called++; s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n// earlier'); };
  m.customProgramCacheKey = () => 'earlier';
  patchRealmPeopleMaterial(m, { crowdFill: true });
  const sh = fakeShader();
  m.onBeforeCompile(sh, null);
  assert.equal(called, 1);
  assert.ok(sh.fragmentShader.includes('// earlier'));
  assert.ok(sh.fragmentShader.startsWith('#define PPL_CROWD_FILL 1'));
  assert.equal(m.customProgramCacheKey(), 'earlier|__realmPeopleV1c');
});

test('non-standard materials are left alone', () => {
  assert.equal(patchRealmPeopleMaterial(new THREE.MeshBasicMaterial()), false);
  assert.equal(patchRealmPeopleMaterial(null), false);
});

function makeCtx(groundY = 10, topY = -Infinity) {
  const scene = new THREE.Scene();
  return {
    scene, quality: 'low',
    heightAt: () => groundY,
    collision: { topUnder: () => topY },
    nightFactor: () => 0,
  };
}
// same shape as createAvatar: root 'PlayerAvatar' > implementation group > body mesh and mounts
function avatarAt(scene, x, y, z, withHorse = false, name = 'PlayerAvatar') {
  const g = new THREE.Group(); g.name = name;
  const impl = new THREE.Group(); impl.name = 'StudentAvatar'; g.add(impl);
  const body = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()); impl.add(body);
  if (withHorse) { const h = new THREE.Group(); h.name = 'CampusHorse'; impl.add(h); }
  g.position.set(x, y, z); scene.add(g); return g;
}
function frame(ctx, cam) { ctx.scene.updateMatrixWorld(true); cam.updateMatrixWorld(true); ctx.scene.onBeforeRender(null, ctx.scene, cam, null); }

test('one blob per avatar on the ground, fading with jump height, wider for a horse', () => {
  const ctx = makeCtx(10);
  const cam = new THREE.PerspectiveCamera(); cam.position.set(0, 12, 8);
  const ppl = installRealmPeople(ctx);
  const a = avatarAt(ctx.scene, 0, 10, 0);
  avatarAt(ctx.scene, 3, 10, 0, true);
  frame(ctx, cam);
  const blobs = ctx.scene.getObjectByName('realm:people-contact-shadows');
  assert.equal(ppl.stats.blobs, 2);
  assert.equal(blobs.count, 2);
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  blobs.getMatrixAt(0, m); m.decompose(p, q, s);
  assert.ok(Math.abs(p.y - 10.035) < 1e-6, 'sits on the ground');
  const s0 = blobs.geometry.getAttribute('aBlob').array[0];
  blobs.getMatrixAt(1, m); m.decompose(p, q, s);
  assert.ok(s.z > 1.2 && s.x < s.z, 'horse blob is long');
  a.position.y = 11.2; // mid-jump
  ctx.scene.updateMatrixWorld(true);
  ppl.dispose(); // re-install to drop the scan cache
  const ppl2 = installRealmPeople(ctx);
  frame(ctx, cam);
  const blobs2 = ctx.scene.getObjectByName('realm:people-contact-shadows');
  const s1 = blobs2.geometry.getAttribute('aBlob').array[0];
  assert.ok(s1 < s0 * 0.5 && s1 > 0, `fades with height (${s0} -> ${s1})`);
  blobs2.getMatrixAt(0, m); m.decompose(p, q, s);
  assert.ok(Math.abs(p.y - 10.035) < 1e-6, 'stays on the ground while the avatar is in the air');
  ppl2.dispose();
});

test('talkable landmark NPCs (renamed npc:talkable:<id>) get a blob and the material patch', () => {
  const ctx = makeCtx(0);
  const cam = new THREE.PerspectiveCamera(); cam.position.set(0, 2, 6);
  const ppl = installRealmPeople(ctx);
  const t = avatarAt(ctx.scene, 0, 0, 0, false, 'npc:talkable:test');
  frame(ctx, cam);
  assert.equal(ppl.stats.blobs, 1);
  assert.equal(t.children[0].children[0].material.userData.__realmPeopleV1, true);
  ppl.dispose();
});

test('an avatar added after the last scan gets its blob in the same frame', () => {
  const ctx = makeCtx(0);
  const cam = new THREE.PerspectiveCamera(); cam.position.set(0, 2, 6);
  const ppl = installRealmPeople(ctx);
  frame(ctx, cam);
  assert.equal(ppl.stats.blobs, 0);
  avatarAt(ctx.scene, 1, 0, 0);
  frame(ctx, cam);
  assert.equal(ppl.stats.blobs, 1);
  ppl.dispose();
});

test('a walkable collider top under the figure wins over the terrain', () => {
  const ctx = makeCtx(10, 14);
  const cam = new THREE.PerspectiveCamera(); cam.position.set(0, 16, 8);
  const ppl = installRealmPeople(ctx);
  avatarAt(ctx.scene, 0, 14, 0);
  frame(ctx, cam);
  const blobs = ctx.scene.getObjectByName('realm:people-contact-shadows');
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  blobs.getMatrixAt(0, m); m.decompose(p, q, s);
  assert.ok(Math.abs(p.y - 14.035) < 1e-6);
  ppl.dispose();
});

test('hidden avatars and far figures get no blob; dispose restores the scene hook', () => {
  const ctx = makeCtx(0);
  const prev = ctx.scene.onBeforeRender;
  const cam = new THREE.PerspectiveCamera(); cam.position.set(0, 2, 0);
  const ppl = installRealmPeople(ctx);
  avatarAt(ctx.scene, 0, 0, 5).visible = false;
  avatarAt(ctx.scene, 500, 0, 0);
  frame(ctx, cam);
  assert.equal(ppl.stats.blobs, 0);
  ppl.dispose();
  assert.equal(ctx.scene.onBeforeRender, prev);
  assert.equal(ctx.scene.getObjectByName('realm:people-contact-shadows'), undefined);
});

// Round-2 review finding (dusk and 45 m figures went chalky): the far lift and rim must wait for full night, stay
// out of lamp pools, and the lamp light on characters must stay under the walls' 0.85. No GL here, so the compiled
// fragment source is checked for those terms; each assertion fails on the code the reviewer saw (8a0e3cf).
test('night lift waits for full night, is damped inside lamp pools, and lamp light on figures is below the walls', () => {
  const m = new THREE.MeshStandardMaterial();
  patchRealmPeopleMaterial(m);
  const sh = fakeShader();
  m.onBeforeCompile(sh, null);
  const f = sh.fragmentShader;
  assert.match(f, /float _nl = smoothstep\(0\.45, 1\.0, uPplNight\);/, 'late ramp for the lift');
  assert.match(f, /float _far = smoothstep\(9\.0, 45\.0, _dist\) \* \(1\.0 - _pool \* _on\);/, 'damped in lamp pools');
  const lift = f.split('\n').filter((l) => l.includes('totalEmissiveRadiance') && l.includes('_moon'));
  assert.equal(lift.length, 2, 'value lift and edge');
  for (const l of lift) assert.ok(l.trimEnd().endsWith('* _nl);'), `uses the late ramp: ${l.trim()}`);
  const lamp = f.match(/vec3\(1\.0, 0\.64, 0\.28\) \* \(_pool \* _on \* ([0-9.]+)\)/);
  assert.ok(lamp && Number(lamp[1]) < 0.85, 'lamp light on figures below the walls');
  const far = f.match(/\(\(([0-9.]+) \+ ([0-9.]+) \* _far\) \* _nl\)/);
  assert.ok(far && Number(far[1]) + Number(far[2]) <= 0.25, 'far value lift at most 0.25 of the figure colour');
});

// issue #66: the per-frame material walk must not visit the skeleton
function riggedAvatarAt(scene, x, bones = 14) {
  const g = avatarAt(scene, x, 0, 0);
  const impl = g.children[0];
  let parent = impl;
  const list = [];
  for (let i = 0; i < bones; i++) { const b = new THREE.Bone(); parent.add(b); parent = b; list.push(b); }
  return { g, impl, bones: list };
}
function bikeUnder(impl) {
  const bike = new THREE.Group(); bike.name = 'CampusBicycle';
  let parent = bike;
  for (let i = 0; i < 7; i++) { const b = new THREE.Bone(); parent.add(b); parent = b; }
  const metal = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  const matte = new THREE.Mesh(new THREE.BoxGeometry(), [new THREE.MeshStandardMaterial(), new THREE.MeshStandardMaterial()]);
  bike.add(metal, matte); impl.add(bike);
  return { bike, metal, matte };
}

test('the per-frame material walk skips every bone and still patches a bike made this frame', () => {
  const ctx = makeCtx(0);
  const cam = new THREE.PerspectiveCamera(); cam.position.set(0, 2, 6);
  const ppl = installRealmPeople(ctx);
  const a = riggedAvatarAt(ctx.scene, 0, 14);
  frame(ctx, cam);
  let nodes = 0; a.g.traverse(() => nodes++);
  assert.equal(nodes, 17, 'root, implementation group, body mesh and 14 bones');
  assert.equal(ppl.stats.visited, 2, 'implementation group and body mesh; no bone');
  assert.equal(a.impl.children[0].material.userData.__realmPeopleV1, true);
  const scans = ppl.stats.scans;
  const { metal, matte } = bikeUnder(a.impl); // joins below the scene's top level: no rescan is triggered
  frame(ctx, cam);
  assert.equal(ppl.stats.scans, scans, 'the bike was patched by the frame walk, not by a rescan');
  assert.equal(metal.material.userData.__realmPeopleV1, true);
  assert.ok(matte.material.every(m => m.userData.__realmPeopleV1 === true), 'material arrays too');
  assert.equal(ppl.stats.visited, 5, 'implementation group, body, bike group and its two meshes; none of the 21 bones');
  assert.equal(ppl.stats.blobs, 1);
  ppl.dispose();
});

test('a mesh hung under a bone is still patched, by the next scan', () => {
  const ctx = makeCtx(0);
  const cam = new THREE.PerspectiveCamera(); cam.position.set(0, 2, 6);
  const ppl = installRealmPeople(ctx);
  const a = riggedAvatarAt(ctx.scene, 0, 14);
  frame(ctx, cam);
  const held = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  a.bones[13].add(held);
  ctx.scene.add(new THREE.Group()); // anything joining the scene forces a scan; so does the 250 ms clock
  frame(ctx, cam);
  assert.equal(held.material.userData.__realmPeopleV1, true);
  ppl.dispose();
});
