// The seat probe (src/real/people/avatar.js probeSeat) finds a bench behind a person who sits down. Only visible,
// solid, still world geometry can be a seat: effects, particles, sprites, lines, other people and moving instanced
// things near the bench must neither hide it nor give a wrong height (issue #186).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { probeSeat } from './avatar.js';

const SEAT = 0.45; // top of the bench below

// a person at the origin facing -x, so the probe looks at +x (0.3 and 0.4 m behind)
function sitter(scene) {
  const me = new THREE.Group(); me.name = 'RealAvatar'; me.rotation.y = Math.PI / 2;
  me.userData.realPeople = { person: () => null, ready: Promise.resolve(true), isLocal: true };
  scene.add(me);
  return me;
}
const solid = () => new THREE.MeshStandardMaterial();
const glow = () => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });

// a bench as a landmark builds it: an opaque mesh in a landmark group, its top 0.45 m up, right behind the person
function landmarkBench(scene) {
  const group = new THREE.Group(); group.name = 'landmark:the-quad';
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, 1.8), solid());
  seat.position.set(0.35, 0.42, 0);
  group.add(seat); scene.add(group);
  return { group, seat };
}
// a bench as the street furniture builds it: a static InstancedMesh (src/real/ground/furniture.js)
function furnitureBench(scene) {
  const group = new THREE.Group(); group.name = 'real-street-furniture';
  const geo = new THREE.BoxGeometry(0.42, 0.06, 1.74); geo.translate(0, 0.42, 0);
  const mesh = new THREE.InstancedMesh(geo, solid(), 2); mesh.name = 'furniture-bench-wood';
  mesh.setMatrixAt(0, new THREE.Matrix4().makeTranslation(30, 0, 30));
  mesh.setMatrixAt(1, new THREE.Matrix4().makeTranslation(0.35, 0, 0));
  group.add(mesh); scene.add(group);
  return mesh;
}
function probe(scene, me) {
  scene.updateMatrixWorld(true);
  scene.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.update(); }); // what a render does: bodies are posed
  return probeSeat({ scene }, me);
}
function near(h, want = SEAT) { return h != null && Math.abs(h - want) < 1e-6; }

// what must not count, each placed right over or on the probe's rays (x 0.3 to 0.4, z 0) above or at seat height
const DISTRACTORS = {
  'a point cloud (fountain drops, rain, snow) within the 1 m threshold'(scene) {
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0.35, 0.95, 0.2, 0.6, 0.5, -0.3], 3));
    scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 0.05 })));
  },
  'a sprite (its raycast needs a camera)'(scene) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true }));
    s.position.set(0.35, 0.9, 0); scene.add(s);
  },
  'a line'(scene) {
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0.35, 0.9, -1, 0.35, 0.9, 1], 3));
    scene.add(new THREE.Line(g, new THREE.LineBasicMaterial()));
  },
  'the level-up column and core near the person'(scene) {
    // it follows the local player's position, so its tapered core can cross a ray of a person sitting close by at seat height
    const group = new THREE.Group(); group.name = 'mmo-levelup'; group.position.x = -0.086; // the core's wall at 0.56 m
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.95, 3.2, 32, 1, true), glow()); column.position.y = 1.6;
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.4, 3.2, 24, 1, true), glow()); core.position.y = 1.6;
    column.material.side = THREE.DoubleSide; core.material.side = THREE.DoubleSide;
    group.add(column, core); scene.add(group);
  },
  'a transparent effect lying at seat height (an aim mark, a marker)'(scene) {
    const mark = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.02, 0.6), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.8 }));
    mark.position.set(0.35, 0.55, 0); scene.add(mark);
  },
  'another person: a skinned body standing over the bench'(scene) {
    const g = new THREE.BoxGeometry(0.4, 0.2, 0.4); g.translate(0.35, 0.55, 0);
    const n = g.attributes.position.count;
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(n * 4).fill(0), 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Array(n).fill([1, 0, 0, 0]).flat(), 4));
    const bone = new THREE.Bone();
    const body = new THREE.SkinnedMesh(g, solid());
    body.add(bone); body.bind(new THREE.Skeleton([bone]));
    const person = new THREE.Group(); person.name = 'RealPerson:m10'; person.add(body); scene.add(person);
  },
  'another player: hair, hat, broom and contact shadow under an avatar'(scene) {
    const other = new THREE.Group(); other.name = 'RealAvatar';
    other.userData.realPeople = { person: () => null, ready: Promise.resolve(true), isLocal: false };
    const hat = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.1, 0.4), solid()); hat.position.set(0.35, 0.9, 0);
    const broom = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.04, 0.4), solid()); broom.position.set(0.35, 0.55, 0);
    other.add(hat, broom); scene.add(other);
  },
  'a crowd person\'s hat hung on a bone'(scene) {
    const person = new THREE.Group(); person.name = 'RealPerson:f03';
    const head = new THREE.Bone(); head.position.set(0.35, 0.9, 0);
    head.add(new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.1, 0.3), solid()));
    person.add(head); scene.add(person);
  },
  'a crowd cyclist with a bike (opaque meshes added to the person, not to a bone)'(scene) {
    const crowd = new THREE.Group(); crowd.name = 'real:crowd';
    const person = new THREE.Group(); person.name = 'RealPerson:m04';
    const bike = new THREE.Group(); bike.name = 'RealBike';
    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.06, 0.3), solid()); saddle.position.set(0.35, 0.9, 0);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.06, 0.3), solid()); frame.position.set(0.35, 0.55, 0);
    bike.add(saddle, frame); person.add(bike); crowd.add(person); scene.add(crowd);
  },
  'a person and a bike that stand in the scene on their own'(scene) {
    const person = new THREE.Group(); person.name = 'RealPerson:f08';
    const bag = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.06, 0.3), solid()); bag.position.set(0.35, 0.9, 0);
    person.add(bag); scene.add(person);
    const bike = new THREE.Group(); bike.name = 'RealBike';
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.06, 0.3), solid()); frame.position.set(0.35, 0.55, 0);
    bike.add(frame); scene.add(bike);
  },
  'the September balloons (opaque instanced meshes moved every frame, static usage)'(scene) {
    const group = new THREE.Group(); group.name = 'september:balloons';
    const gondolas = new THREE.InstancedMesh(new THREE.BoxGeometry(0.4, 0.3, 0.4), new THREE.ShaderMaterial(), 1); gondolas.name = 'balloons:gondolas';
    gondolas.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0.35, 0.4, 0));
    group.add(gondolas); scene.add(group);
  },
  'the crowd\'s contact shadows (a still, see-through instanced layer)'(scene) {
    const blobs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.01, 0.5), glow(), 1);
    blobs.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0.35, 0.55, 0));
    scene.add(blobs);
  },
  'a moving instanced prop (snowballs, hunt finds, trees, the classic crowd)'(scene) {
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), solid(), 3);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0.35, 0.9, 0));
    m.setMatrixAt(1, new THREE.Matrix4().makeTranslation(0.35, 0.55, 0));
    m.setMatrixAt(2, new THREE.Matrix4().makeTranslation(9, 0, 9));
    scene.add(m);
  },
  'a billboard drawn from an instanced buffer (the crowd\'s impostors)'(scene) {
    const quad = new THREE.BoxGeometry(0.4, 0.05, 0.4); quad.translate(0.35, 0.9, 0);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index; g.setAttribute('position', quad.getAttribute('position'));
    scene.add(new THREE.Mesh(g, new THREE.ShaderMaterial()));
  },
};

for (const [name, add] of Object.entries(DISTRACTORS)) {
  test(`seat probe: the bench is found through ${name}`, () => {
    for (const kind of ['landmark', 'furniture']) {
      const scene = new THREE.Scene();
      const me = sitter(scene);
      if (kind === 'landmark') landmarkBench(scene); else furnitureBench(scene);
      add(scene);
      const h = probe(scene, me);
      assert.ok(near(h), `${kind} bench: ${h}`);
    }
  });
}

test('seat probe: all of them at once, and none of them alone is a seat', () => {
  const scene = new THREE.Scene();
  const me = sitter(scene);
  for (const add of Object.values(DISTRACTORS)) add(scene);
  assert.equal(probe(scene, me), null, 'no bench: nothing else is a seat');
  landmarkBench(scene);
  assert.ok(near(probe(scene, me)));
});

test('seat probe: no bench, a hidden bench, a hidden group and a bench switched off are not seats', () => {
  const scene = new THREE.Scene();
  const me = sitter(scene);
  assert.equal(probe(scene, me), null);
  const { group, seat } = landmarkBench(scene);
  assert.ok(near(probe(scene, me)));
  seat.visible = false;
  assert.equal(probe(scene, me), null, 'hidden mesh');
  seat.visible = true; group.visible = false;
  assert.equal(probe(scene, me), null, 'hidden group');
  group.visible = true; seat.material.visible = false;
  assert.equal(probe(scene, me), null, 'material switched off');
  seat.material.visible = true;
  const bench = furnitureBench(new THREE.Scene()); scene.add(bench); bench.visible = false;
  assert.ok(near(probe(scene, me)), 'a hidden furniture bench changes nothing');
});

test('seat probe: the sitter\'s own meshes never count', () => {
  const scene = new THREE.Scene();
  const me = sitter(scene);
  const own = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.05, 0.6), solid());
  own.position.set(0, 0.55, 0.35); // local: 0.35 m behind (+z), 0.55 m up
  me.add(own);
  assert.equal(probe(scene, me), null);
  landmarkBench(scene);
  assert.ok(near(probe(scene, me)));
  // a sitter without the avatar mark (a plain group) is still left out
  delete me.userData.realPeople;
  assert.ok(near(probe(scene, me)));
});

test('seat probe: a bench too high or too low is not a seat, the higher of two slats wins, glass over it is seen through', () => {
  const scene = new THREE.Scene();
  const me = sitter(scene);
  const { seat } = landmarkBench(scene);
  seat.position.y = 0.9; assert.equal(probe(scene, me), null, 'a table');
  seat.position.y = 0.1; assert.equal(probe(scene, me), null, 'a kerb');
  seat.position.y = 0.42;
  // one merged mesh, two materials: a glass pane (group 0) at 1.0 m above a wooden slat (group 1) whose top is at 0.6 m.
  // The glass face is seen through and the slat of the same mesh is the seat (the hit's materialIndex decides).
  const pane = new THREE.BoxGeometry(0.4, 0.04, 0.4); pane.translate(0, 1.0, 0);
  const slat = new THREE.BoxGeometry(0.4, 0.06, 0.4); slat.translate(0, 0.57, 0);
  const merged = mergeGeometries([pane, slat], true);
  assert.deepEqual(merged.groups.map((g) => g.materialIndex), [0, 1]);
  const glass = new THREE.Mesh(merged, [new THREE.MeshPhysicalMaterial({ transparent: true, opacity: 0.36, depthWrite: false }), solid()]);
  glass.position.set(0.35, 0, 0); scene.add(glass);
  assert.ok(near(probe(scene, me), 0.6), 'glass above, the slat of the same mesh under it');
  glass.material[1].visible = false;
  assert.ok(near(probe(scene, me)), 'with the slat\'s material switched off the bench below is the seat');
  scene.remove(glass);
  // a mesh whose one material is see-through is not even tested
  const sheet = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.04, 0.4), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5 }));
  sheet.position.set(0.35, 0.6, 0); scene.add(sheet);
  assert.ok(near(probe(scene, me)), 'a see-through sheet at seat height');
  // a second, higher slat only under the 0.4 m ray: the higher seat is kept
  const back = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 1.8), solid());
  back.position.set(0.4, 0.5, 0); scene.add(back);
  assert.ok(near(probe(scene, me), 0.53));
});

test('seat probe: the names it leaves out are the names the builders give', () => {
  const src = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
  assert.ok(src('./crowd.js').includes("this.root.name = 'real:crowd'"));
  assert.ok(src('./person.js').includes("this.object.name = 'RealPerson:' + asset.id"));
  assert.ok(src('./bike.js').includes("this.object.name = 'RealBike'"));
  assert.ok(src('../../year/september/balloons.js').includes("const GROUP_NAME = 'september:balloons'"));
});
