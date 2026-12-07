// Snow poses in a duel: a throw started right after the aim pose, with no body animation between (issue #154,
// point 1). The first throw frame must be the throw on top of the body's own pose, not on top of the aim pose
// (before the fix the chest twist doubled: Spine2 69.7 -> 138.1 degrees on m10).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createSnowPoseController } from '../snow/pose.js';

const DURATION = 0.72;
const RELEASE_AT = 0.26;
const SPINE = ['Bip01_Spine', 'Bip01_Spine1', 'Bip01_Spine2', 'Bip01_Pelvis'];

// A Rocketbox-like body with legs (thighs hang off Bip01_Spine, as in the real rig), as in src/snow/snow.test.mjs.
// mix() is the body's own animation: it writes the same held frame every time it runs.
function makeRig() {
  const root = new THREE.Group();
  const bones = [];
  const mk = (name, x, y, z, parent) => {
    const b = new THREE.Bone(); b.name = name; b.position.set(x, y, z);
    (parent || root).add(b); bones.push(b); return b;
  };
  const pelvis = mk('Bip01_Pelvis', 0, 0.95, 0);
  const spine = mk('Bip01_Spine', 0, 0.10, 0, pelvis);
  const spine1 = mk('Bip01_Spine1', 0, 0.12, 0, spine);
  const spine2 = mk('Bip01_Spine2', 0, 0.14, 0, spine1);
  const neck = mk('Bip01_Neck', 0, 0.16, 0, spine2);
  mk('Bip01_Head', 0, 0.10, 0, neck);
  const lUp = mk('Bip01_L_UpperArm', -0.19, 0.12, 0, spine2);
  const lFo = mk('Bip01_L_Forearm', 0, -0.28, 0, lUp);
  mk('Bip01_L_Hand', 0, -0.25, 0, lFo);
  const rUp = mk('Bip01_R_UpperArm', 0.19, 0.12, 0, spine2);
  const rFo = mk('Bip01_R_Forearm', 0, -0.28, 0, rUp);
  mk('Bip01_R_Hand', 0, -0.25, 0, rFo);
  for (const [s, x] of [['L', -0.1], ['R', 0.1]]) {
    const th = mk(`Bip01_${s}_Thigh`, x, -0.08, 0, spine);
    const ca = mk(`Bip01_${s}_Calf`, 0, -0.44, -0.02, th);
    mk(`Bip01_${s}_Foot`, 0, -0.42, 0, ca);
  }
  const scene = new THREE.Scene();
  scene.add(root);
  const rest = bones.map((b) => [b.position.clone(), b.quaternion.clone()]);
  const mix = () => {
    bones.forEach((b, i) => { b.position.copy(rest[i][0]); b.quaternion.copy(rest[i][1]); });
    root.updateMatrixWorld(true);
  };
  mix();
  const get = (n) => root.getObjectByName(n);
  return { root, mix, get };
}

// twist of a bone away from the body's own pose, in degrees
function degFromRest(R, name) {
  const q = R.get(name).quaternion;
  return THREE.MathUtils.radToDeg(2 * Math.acos(Math.min(1, Math.abs(q.w))));
}

function startThrow(pose, R) {
  return pose.startThrow(R.root, { charge: 0.5, duration: DURATION, releaseAt: RELEASE_AT, onRelease: () => {} });
}

// the first throw frame on a body that never aimed: the reference
function referenceFirstThrowFrame() {
  const R = makeRig();
  const pose = createSnowPoseController({ THREE });
  R.mix();
  pose.update(1 / 60);
  startThrow(pose, R);
  const out = { R, hand: R.get('Bip01_R_Hand').getWorldPosition(new THREE.Vector3()) };
  pose.dispose();
  return out;
}

function aimFor(pose, R, frames) {
  for (let i = 0; i < frames; i++) {
    R.mix();
    pose.update(1 / 60);
    pose.applyAimPose(R.root, 0.5, 1);
  }
}

function assertSameAsReference(R, ref, label) {
  for (const name of SPINE) {
    const got = degFromRest(R, name), want = degFromRest(ref.R, name);
    assert.ok(Math.abs(got - want) < 1e-6, `${label}: ${name} twisted ${got.toFixed(1)} deg, the throw alone gives ${want.toFixed(1)} deg`);
    const q = R.get(name).quaternion, qr = ref.R.get(name).quaternion;
    assert.ok(Math.abs(q.dot(qr)) > 1 - 1e-12, `${label}: ${name} has the throw's own rotation`);
  }
  const hand = R.get('Bip01_R_Hand').getWorldPosition(new THREE.Vector3());
  assert.ok(hand.distanceTo(ref.hand) < 1e-9, `${label}: right hand ${(hand.distanceTo(ref.hand) * 100).toFixed(2)} cm from the throw-alone hand`);
}

test('aim pose then startThrow in the same frame (no animation between): the chest twist is not doubled', () => {
  const ref = referenceFirstThrowFrame();
  const R = makeRig();
  const pose = createSnowPoseController({ THREE });
  aimFor(pose, R, 30); // aim fully blended in
  const aimTwist = degFromRest(R, 'Bip01_Spine2');
  assert.ok(aimTwist > 10, `the aim pose turns the chest (${aimTwist.toFixed(1)} deg)`);
  // the local player releasing F: the aim pose was applied this frame, the throw starts before the next update()
  startThrow(pose, R);
  assertSameAsReference(R, ref, 'same frame');
  pose.dispose();
});

test('aim pose last frame, update(), then startThrow before the body animates (simulated player): not doubled', () => {
  const ref = referenceFirstThrowFrame();
  const R = makeRig();
  const pose = createSnowPoseController({ THREE });
  aimFor(pose, R, 30);
  pose.update(1 / 60); // the bot's state machine starts the throw after the pose update, before its animation
  startThrow(pose, R);
  assertSameAsReference(R, ref, 'next frame');
  pose.dispose();
});

test('aim pose applied twice in one frame, then startThrow: the throw still sits on the body pose', () => {
  const ref = referenceFirstThrowFrame();
  const R = makeRig();
  const pose = createSnowPoseController({ THREE });
  aimFor(pose, R, 30);
  pose.applyAimPose(R.root, 0.5, 1);
  startThrow(pose, R);
  assertSameAsReference(R, ref, 'aim twice');
  pose.dispose();
});

test('after the body animates again, the throw frame is unchanged (live order: animation, update, draw)', () => {
  const R = makeRig();
  const pose = createSnowPoseController({ THREE });
  aimFor(pose, R, 30);
  startThrow(pose, R);
  const ref = makeRig();
  const pr = createSnowPoseController({ THREE });
  aimFor(pr, ref, 30);
  ref.mix();
  startThrow(pr, ref);
  for (let f = 0; f < 20; f++) {
    R.mix(); ref.mix();
    pose.update(1 / 60); pr.update(1 / 60);
    pose.computeHeldBall(R.root, { out: new THREE.Vector3() });
    const a = R.get('Bip01_R_Hand').getWorldPosition(new THREE.Vector3());
    const b = ref.get('Bip01_R_Hand').getWorldPosition(new THREE.Vector3());
    assert.ok(a.distanceTo(b) < 1e-9, `frame ${f}: hand ${(a.distanceTo(b) * 100).toFixed(3)} cm apart`);
  }
  pose.dispose(); pr.dispose();
});

test('the aim pose applied again before the body animates is the same aim pose, not one more on top', () => {
  const once = makeRig(), po = createSnowPoseController({ THREE });
  aimFor(po, once, 30);
  const R = makeRig(), pose = createSnowPoseController({ THREE });
  aimFor(pose, R, 30);
  // twice more in the same frame, then frame after frame with the body's animation skipped (out of view)
  pose.applyAimPose(R.root, 0.5, 1);
  pose.applyAimPose(R.root, 0.5, 1);
  for (let f = 0; f < 5; f++) { pose.update(1 / 60); pose.applyAimPose(R.root, 0.5, 1); }
  for (const name of [...SPINE, 'Bip01_R_UpperArm', 'Bip01_R_Forearm', 'Bip01_L_UpperArm']) {
    const q = R.get(name).quaternion, qo = once.get(name).quaternion;
    assert.ok(Math.abs(q.dot(qo)) > 1 - 1e-12, `${name}: ${degFromRest(R, name).toFixed(2)} deg after the repeats, ${degFromRest(once, name).toFixed(2)} deg applied once`);
  }
  const a = R.get('Bip01_R_Hand').getWorldPosition(new THREE.Vector3()), b = once.get('Bip01_R_Hand').getWorldPosition(new THREE.Vector3());
  assert.ok(a.distanceTo(b) < 1e-9, `right hand ${(a.distanceTo(b) * 100).toFixed(3)} cm apart`);
  // and the throw after it still sits on the body's own pose
  startThrow(pose, R);
  assertSameAsReference(R, referenceFirstThrowFrame(), 'after the repeats');
  pose.dispose(); po.dispose();
});
