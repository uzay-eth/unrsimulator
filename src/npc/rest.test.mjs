// A hidden, standing body is not walked by the scene's matrix update; waking brings it up to date at once.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { restBody, bodyRests } from './rest.js';

function body() {
  const root = new THREE.Group();
  const bone = new THREE.Object3D(); bone.position.set(0, 1, 0);
  const hand = new THREE.Object3D(); hand.position.set(0.5, 0, 0);
  root.add(bone); bone.add(hand);
  return { root, bone, hand };
}
const worldX = (o) => new THREE.Vector3().setFromMatrixPosition(o.matrixWorld).x;

test('a body at rest is brought up to date once, then the scene update leaves its bones alone', () => {
  const scene = new THREE.Scene();
  const { root, bone, hand } = body();
  root.position.set(10, 0, 0);
  scene.add(root);
  restBody(root, true);
  assert.equal(bodyRests(root), true);
  assert.equal(worldX(hand), 10.5, 'up to date before it rests, without a scene update');
  let walked = 0;
  const own = bone.updateMatrixWorld.bind(bone);
  bone.updateMatrixWorld = (f) => { walked++; own(f); };
  scene.updateMatrixWorld(true);
  scene.updateMatrixWorld();
  assert.equal(walked, 0, 'no bone is visited while it rests');
  restBody(root, true);
  assert.equal(walked, 0, 'resting again does nothing');

  // moved while at rest (the caller wakes a body it moves): nothing changes until it wakes, then everything does
  root.position.set(20, 0, 0);
  scene.updateMatrixWorld();
  assert.equal(worldX(hand), 10.5);
  restBody(root, false);
  assert.equal(bodyRests(root), false);
  assert.equal(worldX(hand), 20.5);
  assert.equal(walked, 1);
  assert.equal(Object.hasOwn(root, 'updateMatrixWorld'), false, 'the object has its own class method back');
  scene.updateMatrixWorld(true);
  assert.equal(walked, 2, 'awake: walked again every update');
});

test('waking a body that does not rest, and odd arguments, change nothing', () => {
  const { root } = body();
  restBody(root, false);
  assert.equal(bodyRests(root), false);
  assert.equal(Object.hasOwn(root, 'updateMatrixWorld'), false);
  restBody(null, true); restBody({}, true);
  assert.equal(bodyRests(null), false);
});

test('a body woken inside another parent takes that parent\'s place (a picture is drawn of it there)', () => {
  const scene = new THREE.Scene();
  const { root, hand } = body();
  root.position.set(10, 0, 0);
  scene.add(root);
  restBody(root, true);
  const holder = new THREE.Group(); holder.position.set(-100, 0, 0); holder.updateMatrixWorld(true);
  restBody(root, false);
  holder.add(root);
  root.position.set(0, 0, 0);
  holder.updateMatrixWorld(true);
  assert.equal(worldX(hand), -99.5);
});
