// Unit tests for Santa's sleigh, reindeer team, night trail, far silhouette, and daily gift box visuals.
// Run: node --test src/season/model.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { santaAt, SANTA_EPOCH_MS } from '../../shared/season.js';
import { createSantaVisual, createGiftVisual } from './model.js';

/** Walk only currently visible objects (skipping hidden subtrees) to measure rendered draw calls and triangles. */
function measureVisible(root) {
  let drawCalls = 0;
  let triangles = 0;
  const visibleNames = [];

  function walk(obj) {
    if (!obj.visible) return;
    if (obj.isMesh || obj.isInstancedMesh || obj.isSprite || obj.isLine || obj.isPoints) {
      drawCalls++;
      visibleNames.push(obj.name);
      const geo = obj.geometry;
      if (geo) {
        const per = geo.index ? geo.index.count / 3 : (geo.getAttribute('position')?.count || 0) / 3;
        triangles += Math.round(per * (obj.isInstancedMesh ? obj.count : 1));
      }
    }
    for (const child of obj.children) walk(child);
  }
  walk(root);
  return { drawCalls, triangles, visibleNames };
}

function assertAllFinite(root) {
  root.traverse((obj) => {
    if (obj.isInstancedMesh && obj.instanceMatrix) {
      const arr = obj.instanceMatrix.array;
      for (let i = 0; i < arr.length; i++) {
        assert.ok(Number.isFinite(arr[i]), `${obj.name} instanceMatrix[${i}] must be finite (got ${arr[i]})`);
      }
    }
    const pos = obj.geometry?.getAttribute?.('position');
    if (pos) {
      const arr = pos.array;
      for (let i = 0; i < arr.length; i++) {
        assert.ok(Number.isFinite(arr[i]), `${obj.name} position[${i}] must be finite (got ${arr[i]})`);
      }
    }
  });
}

// ============================================================================
// 1. Budgets, zero lights, zero shadows, dimensions, and fog rules
// ============================================================================
test('santa budgets: near <= 4 draws & <= 7000 tris, far <= 2 draws & <= 500 tris, 0 lights, 0 shadows', () => {
  for (const quality of ['high', 'low']) {
    const santa = createSantaVisual({ quality });
    const pose = { x: 0, y: 75, z: 0, heading: 0, turn: 0 };

    // Near state by night (worst-case active draw count: sleigh, reindeer, glow, trail).
    santa.update(pose, 1.0, 1.0, { x: 0, y: 75, z: 40 });
    const nearNight = measureVisible(santa.root);
    assert.ok(nearNight.drawCalls <= 4, `${quality} near night draws=${nearNight.drawCalls}`);
    assert.ok(nearNight.triangles <= 7000, `${quality} near night tris=${nearNight.triangles}`);
    assert.equal(santa.stats.drawCallsNear, nearNight.drawCalls);
    assert.equal(santa.stats.trianglesNear, nearNight.triangles);

    // Near state by day (trail hidden -> 3 draws).
    santa.update(pose, 1.1, 0.0, { x: 0, y: 75, z: 40 });
    const nearDay = measureVisible(santa.root);
    assert.ok(nearDay.drawCalls <= 3, `${quality} near day draws=${nearDay.drawCalls}`);
    assert.ok(nearDay.triangles <= 7000, `${quality} near day tris=${nearDay.triangles}`);

    // Far state at night (must hide trail: at most 2 draws, <= 500 tris).
    santa.update(pose, 1.2, 1.0, { x: 0, y: 75, z: 500 });
    const farNight = measureVisible(santa.root);
    assert.ok(farNight.drawCalls <= 2, `${quality} far draws=${farNight.drawCalls}`);
    assert.ok(farNight.triangles <= 500, `${quality} far tris=${farNight.triangles}`);
    assert.equal(santa.stats.drawCallsFar, farNight.drawCalls);
    assert.equal(santa.stats.trianglesFar, farNight.triangles);

    // Zero lights and zero shadow casters or receivers anywhere in the subtree.
    let lights = 0;
    let castShadows = 0;
    let receiveShadows = 0;
    santa.root.traverse((o) => {
      if (o.isLight) lights++;
      if (o.castShadow) castShadows++;
      if (o.receiveShadow) receiveShadows++;
    });
    assert.equal(lights, 0, `${quality} must contain zero lights`);
    assert.equal(castShadows, 0, `${quality} must have castShadow false everywhere`);
    assert.equal(receiveShadows, 0, `${quality} must have receiveShadow false everywhere`);
    assert.equal(santa.stats.lights, 0);
    assert.equal(santa.stats.shadowCasters, 0);

    // Far silhouette and glow sprite must disable fog so Santa stays legible from across campus.
    const farMesh = santa.root.getObjectByName('santa_far');
    const glowSprite = santa.root.getObjectByName('santa_glow');
    assert.equal(farMesh.material.fog, false);
    assert.equal(glowSprite.material.fog, false);
    assert.ok(farMesh.material.isMeshBasicMaterial, 'far silhouette should use an unlit material');

    // Leader red nose: marked on instance 0 in near InstancedMesh and bright red unlit vertices in far silhouette.
    const reinObj = santa.root.getObjectByName('santa_reindeer');
    const instData = reinObj.geometry.getAttribute('aInstData');
    const noseAttr = reinObj.geometry.getAttribute('aNose');
    assert.ok(instData && noseAttr, 'reindeer geometry carries leader instance and nose attributes');
    assert.equal(instData.getY(0), 1, 'instance 0 is the front leader');
    for (let i = 1; i < 9; i++) assert.equal(instData.getY(i), 0, `instance ${i} is not the leader`);
    let noseVerts = 0;
    for (let i = 0; i < noseAttr.count; i++) if (noseAttr.getX(i) > 0.5) noseVerts++;
    assert.ok(noseVerts > 0, 'reindeer geometry includes nose vertices');

    const fPos = farMesh.geometry.getAttribute('position');
    const fCol = farMesh.geometry.getAttribute('color');
    let farRedNoseVerts = 0;
    for (let i = 0; i < fPos.count; i++) {
      if (fPos.getZ(i) > 18.4 && fCol.getX(i) > 0.9 && fCol.getY(i) < 0.25 && fCol.getZ(i) < 0.25) farRedNoseVerts++;
    }
    assert.ok(farRedNoseVerts > 0, 'far silhouette includes bright red unlit nose vertices at the leader front');

    // Glow opacity. Near, a soft halo: 0.08 by day, 0.28 at night. Far, the dot that makes him findable: 0.12 to 0.70.
    santa.update(pose, 1.3, 0.0, { x: 0, y: 75, z: 40 });
    assert.ok(Math.abs(glowSprite.material.opacity - 0.08) < 0.02, `day glow opacity=${glowSprite.material.opacity}`);
    santa.update(pose, 1.4, 1.0, { x: 0, y: 75, z: 40 });
    assert.ok(Math.abs(glowSprite.material.opacity - 0.28) < 0.02, `night glow opacity=${glowSprite.material.opacity}`);
    santa.update(pose, 1.5, 1.0, { x: 0, y: 75, z: 500 });
    assert.ok(Math.abs(glowSprite.material.opacity - 0.70) < 0.02, `far night glow opacity=${glowSprite.material.opacity}`);
    santa.update(pose, 1.6, 0.0, { x: 0, y: 75, z: 500 });
    assert.ok(Math.abs(glowSprite.material.opacity - 0.12) < 0.02, `far day glow opacity=${glowSprite.material.opacity}`);
    // The far silhouette is drawn larger with distance: life size at the switch, 2.5 times from 750 m on.
    const farShape = santa.root.getObjectByName('santa_far');
    for (const [d, k] of [[320, 320 / 300], [600, 2], [750, 2.5], [2000, 2.5]]) {
      santa.update(pose, 1.65, 0.0, { x: 0, y: 75, z: d });
      assert.equal(farShape.visible, true);
      assert.ok(Math.abs(farShape.scale.x - k) < 1e-6 && farShape.scale.x === farShape.scale.y && farShape.scale.y === farShape.scale.z, `far scale at ${d} m = ${farShape.scale.x}`);
    }
    santa.update(pose, 1.7, 1.0, { x: 0, y: 75, z: 40 });

    // Whole train length (sleigh + 9 reindeer) is roughly 22 m in both near and far LODs.
    const sleigh = santa.root.getObjectByName('santa_sleigh');
    const rein = santa.root.getObjectByName('santa_reindeer');
    assert.equal(rein.count, 9);
    sleigh.geometry.computeBoundingBox();
    rein.geometry.computeBoundingBox();
    const nearBox = sleigh.geometry.boundingBox.clone();
    const m = new THREE.Matrix4();
    const tmpBox = new THREE.Box3();
    for (let i = 0; i < rein.count; i++) {
      rein.getMatrixAt(i, m);
      tmpBox.copy(rein.geometry.boundingBox).applyMatrix4(m);
      nearBox.union(tmpBox);
    }
    const nearLen = nearBox.max.z - nearBox.min.z;
    assert.ok(nearLen >= 20 && nearLen <= 24, `near train length=${nearLen.toFixed(2)} m`);
    farMesh.geometry.computeBoundingBox();
    const farLen = farMesh.geometry.boundingBox.max.z - farMesh.geometry.boundingBox.min.z;
    assert.ok(farLen >= 20 && farLen <= 24, `far train length=${farLen.toFixed(2)} m`);

    // Root stays at world origin while internal rig moves to pose.
    assert.deepEqual(santa.root.position.toArray(), [0, 0, 0]);

    santa.dispose();
  }
});

// ============================================================================
// 2. 600-frame flight simulation: no throws, no NaN, out-of-phase reindeer gallop
// ============================================================================
test('santa update: 600 moving frames with zero throws, zero NaN, and animated out-of-phase reindeer', () => {
  for (const quality of ['high', 'low']) {
    const santa = createSantaVisual({ quality });
    const rein = santa.root.getObjectByName('santa_reindeer');
    const mA = new THREE.Matrix4();
    const mB = new THREE.Matrix4();
    const pose = { x: 0, y: 75, z: 0, heading: 0, turn: 0 };
    const sample = {};

    let leaderMinY = Infinity;
    let leaderMaxY = -Infinity;
    const cam = { x: 100, y: 20, z: 450 };

    for (let frame = 0; frame < 600; frame++) {
      const t = frame / 60;
      santaAt(SANTA_EPOCH_MS + Math.round(t * 1000), sample);
      pose.x = sample.x;
      pose.y = 75 + Math.sin(t * 0.4) * 2.0;
      pose.z = sample.z;
      pose.heading = sample.heading;
      pose.turn = sample.turn;

      // Keep camera within 40 m so both near meshes and night trail update every frame.
      cam.x = pose.x + 30;
      cam.y = pose.y + 8;
      cam.z = pose.z + 25;

      santa.update(pose, t, 0.85, cam);

      rein.getMatrixAt(0, mA);
      const ly = mA.elements[13];
      if (ly < leaderMinY) leaderMinY = ly;
      if (ly > leaderMaxY) leaderMaxY = ly;
    }

    assertAllFinite(santa.root);
    assert.ok(leaderMaxY - leaderMinY > 0.20, `${quality} leader should bob during gallop (span=${(leaderMaxY - leaderMinY).toFixed(3)})`);

    // Verify pairs are out of phase: leader (0) and pair 2 left (3) have distinct vertical offsets over time.
    santa.update(pose, 10.5, 0.85, cam);
    rein.getMatrixAt(0, mA);
    rein.getMatrixAt(3, mB);
    const deltaA = mA.elements[13] - 0.58;
    const deltaB = mB.elements[13] - 0.25;
    assert.ok(Math.abs(deltaA - deltaB) > 0.03, `${quality} reindeer pairs should gallop out of phase`);

    // Verify trail vertices actually follow the world-space flight path near the sleigh, not stuck at origin.
    const trail = santa.root.getObjectByName('santa_trail');
    const tPos = trail.geometry.getAttribute('position');
    const distToHead = Math.hypot(tPos.getX(0) - pose.x, tPos.getZ(0) - pose.z);
    const tailIdx = tPos.count / 2 - 2; // end of horizontal ribbon
    const distHeadToTail = Math.hypot(tPos.getX(0) - tPos.getX(tailIdx), tPos.getZ(0) - tPos.getZ(tailIdx));
    assert.ok(distToHead < 6, `${quality} trail head should sit behind sleigh (dist=${distToHead.toFixed(2)})`);
    assert.ok(distHeadToTail > 10, `${quality} trail should stretch behind sleigh path (len=${distHeadToTail.toFixed(2)})`);

    santa.dispose();
  }
});

// ============================================================================
// 3. Level-of-detail hysteresis (310 m to far, 290 m back to near)
// ============================================================================
test('santa LOD: switches to far at 310 m and back to near at 290 m with 20 m hysteresis', () => {
  const santa = createSantaVisual();
  const pose = { x: 10, y: 75, z: -20, heading: 0.4, turn: 0 };
  const sleigh = santa.root.getObjectByName('santa_sleigh');
  const rein = santa.root.getObjectByName('santa_reindeer');
  const far = santa.root.getObjectByName('santa_far');
  const trail = santa.root.getObjectByName('santa_trail');
  const glow = santa.root.getObjectByName('santa_glow');

  const atDist = (d, t) => santa.update(pose, t, 1.0, { x: pose.x + d, y: pose.y, z: pose.z });

  // Starts near at 200 m, stays near through 300 m and 309 m.
  atDist(200, 0.1);
  assert.equal(sleigh.visible, true);
  assert.equal(rein.visible, true);
  assert.equal(far.visible, false);
  assert.equal(glow.visible, true);
  assert.equal(trail.visible, true);

  atDist(300, 0.2);
  assert.equal(far.visible, false, '300 m stays near while approaching from near');
  atDist(309, 0.3);
  assert.equal(far.visible, false, '309 m stays near below 310 m threshold');

  // Crosses 310 m -> switches to far (trail hidden).
  atDist(310, 0.4);
  assert.equal(far.visible, true, '310 m switches to far');
  assert.equal(sleigh.visible, false);
  assert.equal(rein.visible, false);
  assert.equal(trail.visible, false);
  assert.equal(glow.visible, true);

  // Coming back: stays far at 300 m and 291 m (hysteresis prevents flicker).
  atDist(300, 0.5);
  assert.equal(far.visible, true, '300 m stays far when returning from far');
  atDist(291, 0.6);
  assert.equal(far.visible, true, '291 m stays far above 290 m threshold');

  // Crosses 290 m -> switches back to near.
  atDist(290, 0.7);
  assert.equal(far.visible, false, '290 m switches back to near');
  assert.equal(sleigh.visible, true);
  assert.equal(rein.visible, true);
  assert.equal(trail.visible, true);

  // Moving back out to 300 m stays near again.
  atDist(300, 0.8);
  assert.equal(far.visible, false);

  santa.dispose();
});

// ============================================================================
// 4. Bank angle: follows turn sign into the turn, smoothed, and clamped to +-0.35 rad
// ============================================================================
test('santa bank: leans into the turn, follows sign of turn, smooths transitions, and clamps to 0.35 rad', () => {
  const santa = createSantaVisual();
  const rig = santa.root.getObjectByName('season:santa-rig');
  const cam = { x: 0, y: 75, z: 30 };

  // Start straight (heading = 0, turn = 0 -> zero bank).
  santa.update({ x: 0, y: 75, z: 0, heading: 0, turn: 0 }, 0.0, 0, cam);
  assert.equal(rig.rotation.y, 0);
  assert.equal(rig.rotation.z, 0);

  // Sudden positive turn (left turn, steering toward +X): must smooth (not snap in 1 frame) and lean +Y toward +X.
  santa.update({ x: 0, y: 75, z: 0, heading: 0, turn: 0.6 }, 1 / 60, 0, cam);
  const firstStepZ = rig.rotation.z;
  assert.ok(Math.abs(firstStepZ) > 0 && Math.abs(firstStepZ) < 0.05, `bank must smooth, not snap (got ${firstStepZ})`);

  // Converge over 2 seconds at turn = +0.6 -> target bank magnitude 0.6 * 0.35 = 0.21 rad.
  for (let i = 2; i <= 120; i++) {
    santa.update({ x: 0, y: 75, z: 0, heading: 0, turn: 0.6 }, i / 60, 0, cam);
  }
  const posTurnZ = rig.rotation.z;
  assert.ok(Math.abs(Math.abs(posTurnZ) - 0.21) < 0.005, `expected ~0.21 rad bank, got ${posTurnZ}`);
  const upPos = new THREE.Vector3(0, 1, 0).applyEuler(rig.rotation);
  assert.ok(upPos.x > 0.15, `positive turn (left toward +X) must bank up-vector toward +X (up.x=${upPos.x.toFixed(3)})`);

  // Opposite negative turn (right turn, steering toward -X): opposite sign, leans +Y toward -X.
  for (let i = 121; i <= 260; i++) {
    santa.update({ x: 0, y: 75, z: 0, heading: 0, turn: -0.6 }, i / 60, 0, cam);
  }
  const negTurnZ = rig.rotation.z;
  assert.equal(Math.sign(negTurnZ), -Math.sign(posTurnZ), 'opposite turn signs must produce opposite bank signs');
  const upNeg = new THREE.Vector3(0, 1, 0).applyEuler(rig.rotation);
  assert.ok(upNeg.x < -0.15, `negative turn (right toward -X) must bank up-vector toward -X (up.x=${upNeg.x.toFixed(3)})`);

  // Extreme turns must clamp strictly within [-0.35, 0.35].
  for (let i = 261; i <= 420; i++) {
    santa.update({ x: 0, y: 75, z: 0, heading: 0.5, turn: 10.0 }, i / 60, 0, cam);
  }
  assert.ok(Math.abs(rig.rotation.z) <= 0.35 + 1e-6, `positive clamp exceeded: ${rig.rotation.z}`);
  assert.ok(Math.abs(Math.abs(rig.rotation.z) - 0.35) < 0.005, `should converge to 0.35 clamp (got ${rig.rotation.z})`);

  for (let i = 421; i <= 600; i++) {
    santa.update({ x: 0, y: 75, z: 0, heading: 0.5, turn: -10.0 }, i / 60, 0, cam);
  }
  assert.ok(Math.abs(rig.rotation.z) <= 0.35 + 1e-6, `negative clamp exceeded: ${rig.rotation.z}`);
  assert.ok(Math.abs(Math.abs(rig.rotation.z) - 0.35) < 0.005, `should converge to -0.35 clamp (got ${rig.rotation.z})`);

  santa.dispose();
});

// ============================================================================
// 5. Night trail day/night visibility threshold (night > 0.15)
// ============================================================================
test('santa trail: hidden by day (night <= 0.15) and shown at night (night > 0.15)', () => {
  const santa = createSantaVisual();
  const trail = santa.root.getObjectByName('santa_trail');
  const cam = { x: 0, y: 75, z: 30 };

  for (const night of [0.0, 0.08, 0.15]) {
    santa.update({ x: 0, y: 75, z: 0, heading: 0, turn: 0 }, 1.0, night, cam);
    assert.equal(trail.visible, false, `trail must be hidden at night=${night}`);
  }
  for (const night of [0.16, 0.5, 1.0]) {
    santa.update({ x: 0, y: 75, z: 10, heading: 0, turn: 0 }, 2.0, night, cam);
    assert.equal(trail.visible, true, `trail must be visible at night=${night}`);
    assert.ok(trail.material.opacity > 0, `trail opacity must be > 0 at night=${night}`);
  }

  santa.dispose();
});

// ============================================================================
// 6. Gift visual: budgets, parachute vs beam states, sway, night beam strength
// ============================================================================
test('gift visual: <= 2 draws, <= 400 tris in both states, parachute while falling, 6 m pulsing beam on ground', () => {
  for (const quality of ['high', 'low']) {
    const gift = createGiftVisual({ quality });
    const box = gift.root.getObjectByName('gift_box');
    const chute = gift.root.getObjectByName('gift_parachute');
    const beam = gift.root.getObjectByName('gift_beam');
    const sway = gift.root.getObjectByName('season:gift-sway');

    // Zero lights and zero shadow casters/receivers.
    let lights = 0, cast = 0, recv = 0;
    gift.root.traverse((o) => {
      if (o.isLight) lights++;
      if (o.castShadow) cast++;
      if (o.receiveShadow) recv++;
    });
    assert.equal(lights, 0);
    assert.equal(cast, 0);
    assert.equal(recv, 0);

    // Box dimensions (~1.2 m wide, bottom flush at y = 0) and beam height (~6 m).
    box.geometry.computeBoundingBox();
    const boxW = box.geometry.boundingBox.max.x - box.geometry.boundingBox.min.x;
    assert.ok(boxW >= 1.1 && boxW <= 1.35, `gift box width=${boxW.toFixed(2)} m`);
    assert.ok(Math.abs(box.geometry.boundingBox.min.y) < 0.02, 'gift box rests on y=0');
    beam.geometry.computeBoundingBox();
    const beamH = beam.geometry.boundingBox.max.y - beam.geometry.boundingBox.min.y;
    assert.ok(beamH >= 5.5 && beamH <= 6.5, `ground beam height=${beamH.toFixed(2)} m`);

    // Falling state (fall < 1): parachute visible, beam hidden, sways over time.
    gift.update({ x: 140, y: 40, z: 507 }, 0.35, 0.2, 0.0);
    assert.equal(chute.visible, true);
    assert.equal(beam.visible, false);
    const fallBudget = measureVisible(gift.root);
    assert.ok(fallBudget.drawCalls <= 2, `${quality} falling draws=${fallBudget.drawCalls}`);
    assert.ok(fallBudget.triangles <= 400, `${quality} falling tris=${fallBudget.triangles}`);
    const rotA = sway.rotation.z;
    gift.update({ x: 140, y: 30, z: 507 }, 0.55, 1.1, 0.0);
    assert.notEqual(sway.rotation.z, rotA, 'falling gift should gently sway with timeSec');

    // Still falling at fall = 0.99.
    gift.update({ x: 140, y: 18.5, z: 507 }, 0.99, 2.0, 0.5);
    assert.equal(chute.visible, true);
    assert.equal(beam.visible, false);

    // Landed state (fall = 1): parachute hidden, 6 m beam visible, level box, stronger at night and pulsing.
    gift.update({ x: 140, y: 18.2, z: 507 }, 1.0, 3.0, 0.0);
    assert.equal(chute.visible, false);
    assert.equal(beam.visible, true);
    assert.deepEqual(sway.rotation.toArray().slice(0, 3), [0, 0, 0]);
    const dayBeamOpacity = beam.material.opacity;
    const landBudget = measureVisible(gift.root);
    assert.ok(landBudget.drawCalls <= 2, `${quality} landed draws=${landBudget.drawCalls}`);
    assert.ok(landBudget.triangles <= 400, `${quality} landed tris=${landBudget.triangles}`);
    assert.equal(gift.stats.drawCalls, Math.max(fallBudget.drawCalls, landBudget.drawCalls));
    assert.equal(gift.stats.triangles, Math.max(fallBudget.triangles, landBudget.triangles));

    gift.update({ x: 140, y: 18.2, z: 507 }, 1.0, 3.0, 1.0);
    const nightBeamOpacity = beam.material.opacity;
    assert.ok(nightBeamOpacity > dayBeamOpacity * 1.8, 'ground beam must be stronger at night');

    gift.update({ x: 140, y: 18.2, z: 507 }, 1.0, 3.6, 1.0);
    assert.notEqual(beam.material.opacity, nightBeamOpacity, 'ground beam should pulse gently over time');

    // 600 frames across fall + ground without NaN.
    for (let f = 0; f < 600; f++) {
      const frac = Math.min(1, f / 300);
      gift.update({ x: 140 + frac * 5, y: 18.2 + (1 - frac) * 50, z: 507 }, frac, f / 60, (f % 120) / 120);
    }
    assertAllFinite(gift.root);

    gift.dispose();
  }
});

// ============================================================================
// 7. Dispose cleanup and no texture created when document is undefined
// ============================================================================
test('no texture created without document; dispose clears root and disposes every resource it made', () => {
  assert.equal(typeof globalThis.document, 'undefined', 'tests run in Node without a DOM document');

  const scene = new THREE.Scene();
  const santa = createSantaVisual();
  const gift = createGiftVisual();
  scene.add(santa.root, gift.root);

  // Confirm zero Texture instances exist anywhere on materials when document is undefined.
  for (const r of [santa.root, gift.root]) {
    r.traverse((o) => {
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          assert.equal(m.map || null, null, `${o.name} must not create a texture when document is undefined`);
        }
      }
    });
  }

  // Spy on dispose() of every owned geometry and material (Sprite shares a Three.js singleton geometry).
  const tracked = [];
  const spy = (label, res) => {
    let calls = 0;
    const orig = res.dispose.bind(res);
    res.dispose = () => { calls++; orig(); };
    tracked.push({ label, getCalls: () => calls });
  };

  for (const [prefix, r] of [['santa', santa.root], ['gift', gift.root]]) {
    r.traverse((o) => {
      if (o.geometry && !o.isSprite) spy(`${prefix}:${o.name}:geo`, o.geometry);
      if (o.material) spy(`${prefix}:${o.name}:mat`, o.material);
    });
  }
  assert.ok(tracked.length >= 15, `expected all geometries & materials tracked (got ${tracked.length})`);

  santa.dispose();
  gift.dispose();

  assert.equal(santa.root.children.length, 0, 'santa root must be empty after dispose');
  assert.equal(gift.root.children.length, 0, 'gift root must be empty after dispose');
  assert.equal(santa.root.parent, null, 'santa root detached from parent');
  assert.equal(gift.root.parent, null, 'gift root detached from parent');

  for (const item of tracked) {
    assert.equal(item.getCalls(), 1, `${item.label}.dispose() must be called once`);
  }

  // Idempotent double-dispose and post-dispose update must not throw.
  santa.dispose();
  gift.dispose();
  santa.update({ x: 0, y: 75, z: 0, heading: 0, turn: 0 }, 1.0, 1.0, { x: 0, y: 75, z: 20 });
  gift.update({ x: 0, y: 0, z: 0 }, 1.0, 1.0, 1.0);
});

test('glow texture is 64x64 CanvasTexture when document exists and is disposed on cleanup', () => {
  let texDisposed = 0;
  let canvasW = 0;
  let canvasH = 0;
  const fakeDoc = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      const el = {
        width: 0,
        height: 0,
        getContext(kind) {
          assert.equal(kind, '2d');
          canvasW = el.width;
          canvasH = el.height;
          return {
            createRadialGradient: () => ({ addColorStop() {} }),
            fillStyle: '',
            fillRect() {},
          };
        },
      };
      return el;
    },
  };

  globalThis.document = fakeDoc;
  let santa;
  try {
    santa = createSantaVisual();
    const glow = santa.root.getObjectByName('santa_glow');
    assert.ok(glow.material.map instanceof THREE.CanvasTexture, 'glow sprite gets CanvasTexture when document exists');
    assert.equal(canvasW, 64);
    assert.equal(canvasH, 64);
    const origDispose = glow.material.map.dispose.bind(glow.material.map);
    glow.material.map.dispose = () => { texDisposed++; origDispose(); };
    santa.dispose();
    assert.equal(texDisposed, 1, 'glow CanvasTexture must be disposed');
  } finally {
    delete globalThis.document;
  }
});
