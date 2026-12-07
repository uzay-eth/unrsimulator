// The level-up effect stays in the scene after it has played. The seat probe (src/real/people/avatar.js) casts through
// the whole scene with a raycaster that has no camera, which three's Sprite.raycast cannot take (issue #183).
import test from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry, Mesh, MeshBasicMaterial, Object3D, Raycaster, Scene, Vector3 } from 'three';
import { createLevelUpFx } from './fx.js';
import { probeSeat } from '../real/people/avatar.js';

// only what fx.js needs to paint its textures
const gradient = { addColorStop() {} };
globalThis.document = {
  createElement: () => ({ getContext: () => ({ createLinearGradient: () => gradient, createRadialGradient: () => gradient, fillRect() {} }) }),
};

test('a person can sit down after the level-up effect has been built', () => {
  const scene = new Scene();
  const player = { x: 5, y: 0, z: 7 };
  const fx = createLevelUpFx({ scene, player, ctx: { heightAt: () => 0 } });
  const person = new Object3D();
  person.position.set(player.x, player.y, player.z);
  // a bench behind the person, its top 0.45 m up
  const bench = new Mesh(new BoxGeometry(1, 0.1, 0.4), new MeshBasicMaterial());
  bench.position.set(player.x, 0.4, player.z + 0.35);
  scene.add(person, bench);

  const check = () => {
    scene.updateMatrixWorld(true);
    assert.ok(Math.abs(probeSeat({ scene }, person) - 0.45) < 1e-6);
    const ray = new Raycaster(new Vector3(player.x, 3.5, player.z + 0.35), new Vector3(0, -1, 0));
    assert.deepEqual(ray.intersectObjects(scene.children, true).filter((hit) => hit.object.isSprite), []);
  };

  fx.play();
  fx.update(0.5);
  const group = scene.getObjectByName('mmo-levelup');
  assert.equal(group.children.filter((c) => c.isSprite).length, 28);
  check(); // while it plays

  fx.update(10);
  assert.equal(fx.active, false);
  assert.equal(group.visible, false);
  assert.equal(group.parent, scene);
  check(); // finished and hidden, still in the scene
});
