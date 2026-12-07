import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Group, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { BONES, Person } from '../../src/real/people/person.js';
import { applyBroomRiderPose } from '../../src/fly/rider.js';
import { BROOM_METRICS } from '../../src/fly/broom.js';

for (const file of ['m09.glb', 'f01.l1.glb']) {
  test(`flight seats the streamed skeleton from ${file}`, async () => {
    const bytes = await readFile(new URL('../../public/real/people/' + file, import.meta.url));
    const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
    const avatar = new Group();
    avatar.position.set(42, 8, 17);
    avatar.rotation.y = 0.7;
    scene.rotation.y = Math.PI;
    avatar.add(scene);
    const person = Object.assign(Object.create(Person.prototype), {
      object: avatar,
      bones: Object.fromEntries(Object.entries(BONES).map(([key, name]) => [key, scene.getObjectByName(name)])),
      shadow: { visible: true },
    });
    avatar.userData.poseBroom = metrics => person.poseBroom(avatar, metrics);
    applyBroomRiderPose(avatar, { bank: 0.2, pitch: 0.1, speed: 10 });
    const local = key => avatar.worldToLocal(person.bonePos(key, new Vector3()));
    const { seatY, seatZ, stirrupX, stirrupY, stirrupZ } = BROOM_METRICS;
    assert.ok(local('pelvis').distanceTo(new Vector3(0, seatY + 0.075, seatZ)) < 0.001);
    for (const [side, sign] of [['l', -1], ['r', 1]]) {
      const target = new Vector3(sign * stirrupX, stirrupY + 0.07, stirrupZ);
      assert.ok(local(side + 'Foot').distanceTo(target) < 0.1);
      const grip = sign < 0 ? BROOM_METRICS.handFront : BROOM_METRICS.handBack;
      const reachError = local(side + 'Hand').distanceTo(new Vector3(...grip));
      assert.ok(reachError < 0.15, `grip distance ${reachError} m`);
    }
    assert.equal(person.shadow.visible, false);
  });
}
