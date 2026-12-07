// The walk and the run of the real people (AVATAR lane, wave 2): each take at the speed its planted foot really
// travels, the takes in step, a run with both feet off the ground, feet held where they land, a turn on the spot
// and a stop taken by steps instead of a slide. Run on the shipped models and clips, in node.
import test from 'node:test';
import assert from 'node:assert/strict';
import { THREE, loadAsset, makePerson, readIndex } from './tools/node-rig.mjs';
import { measureGaits } from './tools/gait-meta.mjs';
import { measure } from './tools/slip-probe.mjs';

const index = await readIndex();

test('people.json carries each walk and run take\'s own speed and stride phase, as measured on the clip', async () => {
  for (const [g, id] of [['m', 'm17'], ['f', 'f08']]) {
    const got = measureGaits(await loadAsset(id));
    for (const k of ['walk', 'walk2', 'walkfast', 'run', 'runfast']) {
      const s = index.anims[g][k];
      assert.ok(Math.abs(s.stride - got[k].stride) < 0.02, `${g} ${k}: stored ${s.stride}, the clip's planted toe travels at ${got[k].stride} m/s`);
      assert.ok(Math.abs(s.phase - got[k].phase) < 0.01, `${g} ${k}: phase ${s.phase} against ${got[k].phase}`);
    }
    // the runs were stored 40 % low (1.76 and 3.3 m/s for the men): the game played them 1.7 to 2.2 times too fast
    assert.ok(index.anims[g].run.stride > 2.5 && index.anims[g].runfast.stride > 5, `${g}: a run is a run`);
  }
});

test('at the player\'s walk key (3.6 m/s) and run key (7.2 m/s) the legs keep a human cadence and the planted foot does not slide', async () => {
  for (const id of ['m04', 'f08']) {
    const asset = await loadAsset(id);
    const jog = measure(asset, 3.6), sprint = measure(asset, 7.2), stroll = measure(asset, 1.3);
    // main a9fc98c5: 320 and 412 steps a minute, the planted foot slipping at 57 % and 65 % of the body's speed
    assert.ok(jog.stepsPerMin > 140 && jog.stepsPerMin < 185, `${id} jog cadence ${jog.stepsPerMin}`);
    assert.ok(sprint.stepsPerMin > 200 && sprint.stepsPerMin < 260, `${id} sprint cadence ${sprint.stepsPerMin}`);
    assert.ok(stroll.stepsPerMin > 90 && stroll.stepsPerMin < 125, `${id} walk cadence ${stroll.stepsPerMin}`);
    for (const r of [jog, sprint]) assert.ok(r.slipPct <= 10, `${id} at ${r.v} m/s the planted foot slides at ${r.slipPct} % of the body's speed`);
    assert.ok(stroll.slipPct <= 15, `${id} walking: ${stroll.slipPct} %`);
    // a run leaves the ground, a walk never does
    assert.ok(jog.airPct > 15 && sprint.airPct > 15, `${id} flight phase ${jog.airPct} % / ${sprint.airPct} %`);
    assert.equal(stroll.airPct, 0);
    // without the hold the takes alone are already close (it is the hold that takes up the rest)
    assert.ok(measure(asset, 3.6, { lock: false }).slipPct < 30);
  }
});

test('two takes of one family are played in step: the blend keeps a full stride', async () => {
  const asset = await loadAsset('m04');
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  // how far the feet part fore and aft at a steady speed
  const spread = (v, opts) => {
    const p = makePerson(asset, opts); let m = 0;
    for (let i = 0; i < 240; i++) {
      p.update(1 / 60, { speed: v, grounded: true }); p.object.updateMatrixWorld(true);
      if (i > 120) m = Math.max(m, Math.abs(p.bones.lFoot.getWorldPosition(a).z - p.bones.rFoot.getWorldPosition(b).z));
    }
    const takes = [...p.gaitW].filter(([, w]) => w > 0.2).map(([n]) => n).sort();
    p.dispose();
    return { m, takes };
  };
  // 4.3 m/s is half run, half sprint: in step the stride lies between the two takes' own (0.64 and 0.82 m);
  // half a stride out of step the two cancel (0.22 m measured)
  const run = spread(2.99), half = spread(4.3), sprint = spread(5.68);
  assert.deepEqual(half.takes, ['run', 'runfast']);
  assert.ok(half.m > run.m && half.m < sprint.m + 0.02, `run ${run.m.toFixed(2)} < half and half ${half.m.toFixed(2)} < sprint ${sprint.m.toFixed(2)}`);
  // the men's second walk starts on the other foot (phase 0.28 against 0.75): a person who walks with it still blends
  const idx = asset.gait;
  assert.ok(Math.abs(idx.walk2.phase - idx.walkfast.phase) > 0.3, 'the two takes start on different feet');
  const w2 = spread(idx.walk2.stride, { walkClip: 'walk2' }), mix = spread((idx.walk2.stride + idx.walkfast.stride) / 2, { walkClip: 'walk2' });
  assert.deepEqual(mix.takes, ['walk2', 'walkfast']);
  assert.ok(mix.m > w2.m * 0.9, `walk2 alone ${w2.m.toFixed(2)} m, with walkfast ${mix.m.toFixed(2)} m`);
});

// the contact point of each foot (toe joint when the heel is up, else the ankle) in world space
function contacts(p, out) {
  const a = new THREE.Vector3();
  [[p.bones.lFoot, p.bones.lToe], [p.bones.rFoot, p.bones.rToe]].forEach(([ankle, toe], i) => {
    (p.feet[i].toe ? toe : ankle).getWorldPosition(a); out[i] = { x: a.x, z: a.z, toe: p.feet[i].toe };
  });
  return out;
}

test('standing: both feet stay where they are while the hips shift over them', async () => {
  for (const id of ['m04', 'f08']) {
    const p = makePerson(await loadAsset(id));
    let travel = 0, started = 0, was = [false, false], prev = null;
    for (let i = 0; i < 20 * 60; i++) {
      p.update(1 / 60, { speed: 0, grounded: true }); p.object.updateMatrixWorld(true);
      p.feet.forEach((f, k) => { if (f.step && !was[k]) started++; was[k] = !!f.step; });
      const stepping = p.feet.some((f) => f.step);
      const c = contacts(p, []);
      if (prev && i > 120 && !stepping) for (let k = 0; k < 2; k++) if (c[k].toe === prev[k].toe) travel += Math.hypot(c[k].x - prev[k].x, c[k].z - prev[k].z);
      prev = stepping ? null : c;
    }
    // the idle take shifts its own feet now and then: that is a step here (at most a couple in 20 s), never a slide
    assert.ok(started <= 3, `${id}: ${started} steps in 20 s of standing`);
    assert.ok(travel < 0.03, `${id}: contact points travel ${(travel * 100).toFixed(1)} cm in 18 s of standing (main: about 6 cm every second)`);
    p.dispose();
  }
});

test('a turn on the spot is taken by steps, one foot at a time, and ends with the feet under the body', async () => {
  const p = makePerson(await loadAsset('f08'));
  let heading = 0, started = 0, both = 0, was = [false, false];
  for (let i = 0; i < 6 * 60; i++) {
    const t = i / 60, tr = t > 1 && t < 2.05 ? 3 : 0; // 180 degrees in a second
    heading += tr / 60; p.object.rotation.y = heading;
    p.update(1 / 60, { speed: 0, grounded: true, turnRate: tr }); p.object.updateMatrixWorld(true);
    p.feet.forEach((f, k) => { if (f.step && !was[k]) started++; was[k] = !!f.step; });
    if (p.feet[0].step && p.feet[1].step) both++;
  }
  assert.ok(started >= 3 && started <= 8, `${started} steps for a half turn`);
  assert.equal(both, 0, 'never both feet in the air');
  for (const f of p.feet) {
    assert.ok(Math.hypot(f.dx, f.dz) < 0.12, 'each foot ends near where the pose has it');
    assert.ok(Math.abs(f.turn) < 0.46, 'and turned with the body');
  }
  p.dispose();
});

test('a stop from the walk key: at most a settling step per foot, then the feet are still and only the idle plays', async () => {
  for (const fps of [60, 20]) {
    const p = makePerson(await loadAsset('m04'));
    const dt = 1 / fps; let x = 0, started = 0, was = [false, false], late = 0, prev = null;
    for (let i = 0; i < 6 * fps; i++) {
      const t = i * dt, v = t < 2 ? 3.6 : 3.6 * Math.exp(-12 * (t - 2)); // the controller's decay after key-up
      x += v * dt; p.object.position.set(0, 0, -x);
      p.update(dt, { speed: v, grounded: true }); p.object.updateMatrixWorld(true);
      if (t >= 2) p.feet.forEach((f, k) => { if (f.step && !was[k]) started++; was[k] = !!f.step; });
      const c = contacts(p, []);
      if (prev && t > 3.2) for (let k = 0; k < 2; k++) if (c[k].toe === prev[k].toe) late += Math.hypot(c[k].x - prev[k].x, c[k].z - prev[k].z);
      prev = c;
    }
    assert.ok(started <= 3, `${fps} fps: ${started} steps after the stop`);
    assert.ok(late < 0.02, `${fps} fps: feet travel ${(late * 100).toFixed(1)} cm from 1.2 s after key-up on`);
    const busy = [...p.actions.entries()].filter(([n, a]) => n !== p.idleName && a.getEffectiveWeight() > 0.05).map(([n]) => n);
    assert.deepEqual(busy, []);
    p.dispose();
  }
});

test('the hold lets go when it should: in the air, sitting, in a scoop, on a far-detail crowd person', async () => {
  const asset = await loadAsset('m04');
  const p = makePerson(asset);
  const run = (n, st) => { for (let i = 0; i < n; i++) p.update(1 / 60, st); };
  run(60, { speed: 0, grounded: true });
  assert.ok(p.feet[0].on && p.feet[1].on, 'held standing');
  run(30, { speed: 0, grounded: false, vy: 3 });
  assert.ok(!p.feet[0].on && !p.feet[1].on && p.feet[0].w < 0.05, 'a jump lets go');
  run(60, { speed: 0, grounded: true });
  run(90, { speed: 0, grounded: true, emote: 'sit' });
  assert.ok(!p.feet[0].on && !p.feet[1].on, 'sitting lets go');
  run(120, { speed: 0, grounded: true });
  p.playOneShot('scoop', {}); run(30, { speed: 0, grounded: true });
  assert.ok(!p.feet[0].on && !p.feet[1].on, 'the crouch of a scoop is the take\'s own');
  p.dispose();
  // a crowd person drawn with the far mesh is not held (its animation runs every 2nd or 3rd frame out there)
  const far = makePerson(asset); far.footLockAlways = false; far.setLOD(1);
  for (let i = 0; i < 60; i++) far.update(1 / 60, { speed: 0, grounded: true });
  assert.ok(!far.feet[0].on && !far.feet[1].on);
  far.dispose();
});

// --- found by the review of the walk and run change ---

const _kq = new THREE.Quaternion();
const feetOf = (p) => { p.object.updateMatrixWorld(true); return ['lFoot', 'rFoot'].map((k) => p.bones[k].getWorldPosition(new THREE.Vector3())); };
const drive = (p, frames, state, moveZ = 0) => { for (let i = 0; i < frames; i++) { p.object.position.z -= moveZ / 60; p.update(1 / 60, state); } };

test('a frame of no time changes nothing: the pose layers are not laid on top of themselves', async () => {
  const p = makePerson(await loadAsset('m04'));
  const state = { speed: 3.6, grounded: true, turnRate: 2.5 };
  drive(p, 90, state, 3.6);
  const feet = feetOf(p), chest = p.bones.spine1.quaternion.clone();
  for (let i = 0; i < 10; i++) p.update(0, state);
  feetOf(p).forEach((f, i) => assert.ok(f.distanceTo(feet[i]) < 1e-3, `foot ${i} moved ${(f.distanceTo(feet[i]) * 100).toFixed(1)} cm in ten frames of no time`));
  assert.ok(p.bones.spine1.quaternion.clone().normalize().angleTo(chest.normalize()) < 1e-3, 'the chest keeps its lean');
  p.dispose();
});

test('five minutes standing: no knee kicks out where a take holds one value for a few frames', async () => {
  for (const id of ['m04', 'f08']) {
    const p = makePerson(await loadAsset(id));
    drive(p, 120, { speed: 0, grounded: true });
    let prev = feetOf(p), worst = 0, worstKnee = 0;
    const knees = ['lCalf', 'rCalf'].map((k) => p.bones[k]), kq = knees.map((b) => b.quaternion.clone().normalize());
    for (let i = 0; i < 60 * 300; i++) {
      p.update(1 / 60, { speed: 0, grounded: true });
      const now = feetOf(p);
      now.forEach((f, j) => { worst = Math.max(worst, f.distanceTo(prev[j])); });
      knees.forEach((b, j) => { const q = _kq.copy(b.quaternion).normalize(); worstKnee = Math.max(worstKnee, q.angleTo(kq[j])); kq[j].copy(q); });
      prev = now;
    }
    // main a9fc98c5: a foot jumps 44 cm and a knee 72 degrees in one frame, once per idle loop. Here the most is the
    // middle of one of the three settling steps (under 2 cm and 17 degrees a frame); without a step 0.1 cm and 0.5
    assert.ok(worst < 0.03, `${id}: a foot moved ${(worst * 100).toFixed(1)} cm in one frame`);
    assert.ok(worstKnee < 0.4, `${id}: a knee turned ${(worstKnee * 57.3).toFixed(0)} degrees in one frame`);
    p.dispose();
  }
});

test('the lean into a start and the bank on a curve stay in the chest: the legs do not swing with them', async () => {
  const asset = await loadAsset('m04');
  const run = (lean) => {
    const p = makePerson(asset, { footLock: false });
    if (!lean) p.poseLean = () => {};
    // from standing to the run key and round a curve, feet not held: what the lean alone does to the feet
    drive(p, 20, { speed: 0, grounded: true });
    const out = [];
    for (let i = 0; i < 40; i++) { p.update(1 / 60, { speed: Math.min(7.2, i * 0.4), grounded: true, turnRate: 6 }); out.push(feetOf(p)); }
    p.dispose();
    return out;
  };
  const a = run(true), b = run(false);
  let worst = 0;
  a.forEach((f, i) => f.forEach((v, j) => { worst = Math.max(worst, v.distanceTo(b[i][j])); }));
  assert.ok(worst < 0.005, `the lean moved a foot by ${(worst * 100).toFixed(1)} cm`);
});

test('standing, a foot that needs a step is not kept waiting by one that needs none', async () => {
  const p = makePerson(await loadAsset('m04'));
  drive(p, 120, { speed: 0, grounded: true });
  // foot 0 stands 17 cm from where it belongs; foot 1 is within its limits (10 cm, 0.42 rad) but further by the score
  const F = p.feet;
  F[0].px += 0.17; F[1].px -= 0.10; F[1].yaw += 0.42;
  let stepped = false;
  for (let i = 0; i < 60; i++) { p.update(1 / 60, { speed: 0, grounded: true }); stepped = stepped || !!F[0].step; }
  assert.ok(stepped, 'foot 0 took its step');
  assert.ok(Math.hypot(F[0].dx, F[0].dz) < 0.06, `foot 0 is back under the body (${(Math.hypot(F[0].dx, F[0].dz) * 100).toFixed(1)} cm)`);
  p.dispose();
});

test('carried somewhere else in the middle of a step, the feet are there at once', async () => {
  const p = makePerson(await loadAsset('m04'));
  drive(p, 60, { speed: 0, grounded: true });
  let i = 0;
  for (; i < 240 && !p.feet.some((f) => f.step); i++) { p.object.rotation.y += 3 / 60; p.update(1 / 60, { speed: 0, grounded: true, turnRate: 3 }); }
  assert.ok(p.feet.some((f) => f.step), 'a step is under way');
  p.object.position.set(50, 0, 0);
  p.update(1 / 60, { speed: 0, grounded: true });
  for (const f of feetOf(p)) assert.ok(Math.abs(f.x - 50) < 0.5, `a foot is ${Math.abs(f.x - 50).toFixed(1)} m from the body`);
  for (const f of p.feet) assert.ok(Math.hypot(f.dx, f.dz) < 0.3);
  p.dispose();
});

test('a body without walk and run takes, without a whole leg, or drawn at no size is animated without an error', async () => {
  const asset = await loadAsset('m04');
  const still = makePerson({ ...asset, clips: { idle: asset.clips.idle } });
  assert.equal(still.pickLoco(1.5), null);
  drive(still, 5, { speed: 1.5, grounded: true });
  still.dispose();
  const oneLeg = makePerson(asset);
  assert.ok(oneLeg.legs);
  oneLeg.legs = null; // as built for a rig that lacks a thigh or a calf
  drive(oneLeg, 30, { speed: 0, grounded: true, turnRate: 3 });
  oneLeg.dispose();
  const none = makePerson(asset);
  none.object.scale.setScalar(0);
  drive(none, 5, { speed: 1.3, grounded: true });
  assert.ok(Number.isFinite(none.bones.pelvis.position.y) && Number.isFinite(none.phase));
  none.dispose();
});

test('on a curve a held foot does not jump when its contact goes from the heel to the toe', async () => {
  for (const [id, v, turn] of [['m04', 1.3, 1.5], ['f08', 1.3, 1.5], ['m04', 3.6, 3.5]]) {
    const p = makePerson(await loadAsset(id));
    drive(p, 60, { speed: 0, grounded: true });
    let heading = 0, worst = 0, switches = 0;
    const prev = [null, null], was = [false, false];
    for (let i = 0; i < 60 * 8; i++) {
      heading += turn / 60;
      p.object.rotation.y = heading;
      p.object.position.x -= Math.sin(heading) * v / 60; p.object.position.z -= Math.cos(heading) * v / 60;
      p.update(1 / 60, { speed: v, grounded: true, turnRate: turn });
      p.object.updateMatrixWorld(true);
      p.feet.forEach((f, j) => {
        const toe = p.bones[j ? 'rToe' : 'lToe'].getWorldPosition(new THREE.Vector3());
        const held = f.on && f.w > 0.95;
        if (held && prev[j]) { worst = Math.max(worst, Math.hypot(toe.x - prev[j].x, toe.z - prev[j].z)); if (f.toe !== was[j]) switches++; }
        prev[j] = held ? toe : null; was[j] = f.toe;
      });
    }
    assert.ok(switches > 5, `${id} at ${v} m/s: the contact changed ${switches} times`);
    // (it jumped 6 to 9 cm in one frame when the change of contact forgot how far the held foot had turned)
    assert.ok(worst < 0.03, `${id} at ${v} m/s round a curve: a held foot's toe moved ${(worst * 100).toFixed(1)} cm in one frame`);
    p.dispose();
  }
});
