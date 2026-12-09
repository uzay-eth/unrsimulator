// Unit tests for 3D pet geometries (triangle & attribute budgets) and follow physics (docs/designs/pets.md §6).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPetGeo, geoTriCount, PET_MAX_TRIS } from './geo.js';
import {
  createPetFollower, stepPetFollower, heelAnchor, triggerLevelUpFx,
  TELEPORT_SNAP_DIST, LEVELUP_FX_SEC, GAIT_CONFIG,
} from './follow.js';

const SPECIES = ['wolf-pup', 'jackrabbit', 'sage-grouse', 'tahoe-trout', 'raven', 'bighorn-lamb'];

test('all 6 pet species geometries stay within 450-triangle budget and carry rig/color attributes', () => {
  for (const sp of SPECIES) {
    const built = buildPetGeo(sp);
    assert.ok(built.body, `${sp} body geo exists`);
    const bodyTris = geoTriCount(built.body);
    const bowlTris = geoTriCount(built.bowl);
    const total = bodyTris + bowlTris;
    assert.ok(bodyTris >= 30, `${sp} body has enough detail (${bodyTris})`);
    assert.ok(total <= PET_MAX_TRIS, `${sp} total tris ${total} <= ${PET_MAX_TRIS}`);
    assert.ok(built.body.attributes.position, `${sp} position`);
    assert.ok(built.body.attributes.normal, `${sp} normal`);
    assert.ok(built.body.attributes.color, `${sp} vertex color`);
    assert.ok(built.body.attributes.aRig, `${sp} aRig`);
    assert.ok(built.body.attributes.aPivot, `${sp} aPivot`);
    if (sp === 'tahoe-trout') {
      assert.ok(built.bowl, 'tahoe-trout includes translucent bowl geometry');
      assert.ok(built.hoverY > 0.5, 'tahoe-trout hovers above ground');
    } else if (sp === 'raven') {
      assert.equal(built.bowl, null);
      assert.ok(built.hoverY > 0.9, 'raven hovers at shoulder height');
    } else {
      assert.equal(built.bowl, null);
      assert.equal(built.hoverY, 0, `${sp} is grounded`);
    }
    built.body.dispose();
    built.bowl?.dispose();
  }
});

test('follow controller: chases moving owner, settles at heel, respects terrain height', () => {
  const owner = { x: 0, y: 10, z: 0, heading: 0, speed: 0, grounded: true };
  const f = createPetFollower('wolf-pup', owner);
  const env = { heightAt: (x) => 10 + x * 0.1, solid: () => false, waterAt: () => false };

  stepPetFollower(f, 0.05, owner, env);
  assert.equal(f.inited, true);
  // Owner walks 8 m forward along +x
  owner.x = 8;
  owner.y = env.heightAt(8, 0);
  owner.speed = 4.0;
  for (let i = 0; i < 80; i++) stepPetFollower(f, 0.05, owner, env);
  const anchor = heelAnchor(owner.x, owner.z, owner.heading);
  const d = Math.hypot(f.x - anchor.x, f.z - anchor.z);
  assert.ok(d < 0.6, `wolf-pup settled near heel anchor (dist=${d.toFixed(2)})`);
  assert.ok(Math.abs(f.y - env.heightAt(f.x, f.z)) < 0.15, 'wolf-pup tracks sloped terrain height');
});

test('follow controller: snaps beside owner on teleport beyond TELEPORT_SNAP_DIST', () => {
  const owner = { x: 0, y: 0, z: 0, heading: 0, speed: 0, grounded: true };
  const f = createPetFollower('bighorn-lamb', owner);
  stepPetFollower(f, 0.05, owner);
  owner.x = TELEPORT_SNAP_DIST + 25;
  owner.z = -30;
  stepPetFollower(f, 0.05, owner);
  const d = Math.hypot(f.x - owner.x, f.z - owner.z);
  assert.ok(d < 2.0, `teleported pet snapped near owner (dist=${d.toFixed(2)})`);
});

test('follow controller: avoids water and solids for ground pets, hovers over them for aerial pets', () => {
  const owner = { x: 0, y: 0, z: 0, heading: 0, speed: 0, grounded: true };
  // Put water right at the default behind-right heel anchor
  const badAnchor = heelAnchor(0, 0, 0);
  const env = {
    heightAt: () => 0,
    solid: () => false,
    waterAt: (x, z) => Math.hypot(x - badAnchor.x, z - badAnchor.z) < 0.5,
  };
  const pup = createPetFollower('wolf-pup', owner);
  stepPetFollower(pup, 0.05, owner, env);
  assert.equal(env.waterAt(pup.x, pup.z), false, 'ground pet avoids water at default anchor');

  const raven = createPetFollower('raven', owner);
  stepPetFollower(raven, 0.05, owner, env);
  assert.ok(raven.y > 1.0, 'raven hovers above water');
});

test('follow controller: broom flight lifts ground pets gently and returns them on landing', () => {
  const owner = { x: 5, y: 14, z: 5, heading: 0, speed: 9, grounded: false, flying: true };
  const env = { heightAt: () => 0, solid: () => false, waterAt: () => false };
  const f = createPetFollower('jackrabbit', owner);
  for (let i = 0; i < 20; i++) stepPetFollower(f, 0.05, owner, env);
  assert.equal(f.flying, true);
  assert.ok(f.y > 12, `jackrabbit glides near flying rider (y=${f.y.toFixed(2)})`);
  owner.y = 0; owner.grounded = true; owner.flying = false; owner.speed = 0;
  for (let i = 0; i < 40; i++) stepPetFollower(f, 0.05, owner, env);
  assert.equal(f.flying, false);
  assert.ok(f.y < 0.5, `jackrabbit returns to ground (y=${f.y.toFixed(2)})`);
});

test('follow controller: all 6 gaits animate cleanly and level-up FX timer decays', () => {
  for (const sp of SPECIES) {
    assert.ok(GAIT_CONFIG[sp], `gait config for ${sp}`);
    const f = createPetFollower(sp, { x: 0, y: 0, z: 0, heading: 0, speed: 3, grounded: true });
    triggerLevelUpFx(f);
    assert.equal(f.fxT, LEVELUP_FX_SEC);
    for (let i = 0; i < 10; i++) stepPetFollower(f, 0.05, { x: 2 + i * 0.2, y: 0, z: 0, heading: 0, speed: 3, grounded: true });
    assert.ok(f.phase > 0, `${sp} gait phase advanced`);
    assert.ok(f.fxT < LEVELUP_FX_SEC && f.fxT > 0, `${sp} level-up FX ticking`);
  }
});
