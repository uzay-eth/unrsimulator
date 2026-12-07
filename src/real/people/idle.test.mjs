// Standing at rest (AVATAR lane, wave 2): the arms hang by the body and the hands are hands at rest, fingers a little
// bent and the thumb in, not flat boards. Run on the shipped models and clips, in node.
import test from 'node:test';
import assert from 'node:assert/strict';
import { THREE, loadAsset, makePerson, readIndex } from './tools/node-rig.mjs';
import { ARM_HANG, HAND_REST } from './person.js';

const at = (p, k) => p.bones[k].getWorldPosition(new THREE.Vector3());
const stand = (p, frames = 300, state = { speed: 0, grounded: true }) => { for (let i = 0; i < frames; i++) p.update(1 / 60, state); p.object.updateMatrixWorld(true); };
/** per hand: how far each finger's last joint is out of the palm and along the hand (m), and the thumb tip's distance to the index knuckle */
function hands(p) {
  const out = {};
  for (const side of ['L', 'R']) {
    const wrist = at(p, side === 'L' ? 'lHand' : 'rHand');
    const palm = at(p, 'f' + side + '1').sub(wrist).cross(at(p, 'f' + side + '4').sub(wrist)).normalize();
    if (side === 'L') palm.negate();
    const along = at(p, 'f' + side + '2').sub(wrist).normalize();
    out[side] = {
      fingers: [1, 2, 3, 4].map((f) => { const tip = at(p, 'f' + side + f + '2').sub(wrist); return { out: tip.dot(palm), along: tip.dot(along) }; }),
      thumb: at(p, 'f' + side + '02').distanceTo(at(p, 'f' + side + '1')),
    };
  }
  return out;
}

test('a hand at rest: every finger bends toward the palm, on both hands, and stays a hand (not a fist)', async () => {
  for (const id of ['m04', 'f08']) {
    const asset = await loadAsset(id);
    const flat = makePerson(asset); flat.restHandsPose = () => {};
    const rest = makePerson(asset);
    stand(flat); stand(rest);
    const a = hands(flat), b = hands(rest);
    for (const side of ['L', 'R']) {
      b[side].fingers.forEach((f, i) => {
        const d = f.out - a[side].fingers[i].out;
        assert.ok(d > 0.008 && d < 0.04, `${id} ${side} finger ${i + 1}: its last joint is ${(d * 100).toFixed(1)} cm further out of the palm`);
        assert.ok(f.along > 0.085, `${id} ${side} finger ${i + 1} still reaches ${(f.along * 100).toFixed(1)} cm along the hand`);
      });
      assert.ok(b[side].thumb < a[side].thumb - 0.005, `${id} ${side}: the thumb comes in (${(a[side].thumb * 100).toFixed(1)} to ${(b[side].thumb * 100).toFixed(1)} cm from the index knuckle)`);
    }
    flat.dispose(); rest.dispose();
  }
});

test('the rest bend is one fixed turn per finger bone, laid on the take\'s pose every frame, walking too', async () => {
  const p = makePerson(await loadAsset('m04'));
  stand(p, 120);
  const q0 = p.restHands.map(([, q]) => q.clone());
  const bone = p.bones.fR21;
  const seen = [];
  for (let i = 0; i < 240; i++) {
    p.object.position.z -= 1.3 / 60;
    p.update(1 / 60, { speed: 1.3, grounded: true });
    // the finger is what the clips left it at, with its one fixed turn on it (a walk leaves the hand open)
    seen.push(p.poseSaved[p.poseBones.indexOf(bone)].clone().multiply(p.restHands.find(([b]) => b === bone)[1]).normalize().angleTo(bone.quaternion.clone().normalize()));
  }
  assert.ok(Math.max(...seen) < 1e-3, `the finger is the take's pose with the rest bend on it (${Math.max(...seen).toFixed(4)})`);
  p.restHands.forEach(([, q], i) => assert.ok(q.equals(q0[i]), 'the turns are fixed'));
  assert.equal(p.restHands.length, 2 * (4 * 3 + 1), 'three joints of four fingers and the thumb, per hand');
  p.dispose();
});

/** per finger (0 to 7): the bend toward the palm over its three joints (rad), read as the rest pose reads it */
function curls(p) {
  const out = new Array(8).fill(0), d = new THREE.Quaternion();
  for (const [bone, , finger, axis, unbind] of p.restHands) {
    if (!axis) continue;
    d.copy(unbind).multiply(bone.quaternion);
    let a = 2 * Math.atan2(d.x * axis.x + d.y * axis.y + d.z * axis.z, d.w);
    a -= Math.PI * 2 * Math.round(a / (Math.PI * 2));
    out[finger] += a;
  }
  return out;
}

test('a hand the take closes is left as the take made it: running, cheering, dancing, laughing, scooping', async () => {
  // (62cd7594 laid the whole rest bend on every take: a running fist had its fingertips 2 cm inside the palm)
  for (const id of ['m04', 'f08']) {
    const asset = await loadAsset(id);
    const cases = [['the walk key', { speed: 3.6 }], ['the run key', { speed: 7.2 }], ['cheer', { emote: 'cheer' }], ['dance', { emote: 'dance' }], ['laugh', { emote: 'laugh' }], ['scoop', {}]];
    for (const [name, st] of cases) {
      const p = makePerson(asset), plain = makePerson(asset);
      plain.restHandsPose = () => {};
      stand(p, 60); stand(plain, 60);
      if (name === 'scoop') { p.playOneShot('scoop'); plain.playOneShot('scoop'); }
      let over = 0, added = 0, closed = 0;
      for (let i = 0; i < 240; i++) {
        for (const q of [p, plain]) { q.object.position.z -= (st.speed || 0) / 60; q.update(1 / 60, { speed: 0, grounded: true, ...st }); }
        if (i < 30) continue;
        const a = curls(p), b = curls(plain);
        for (let f = 0; f < 8; f++) {
          // never past the take's own bend or the rest bend with its slack, whichever is more (to 3 degrees: the joints do not turn about one axis)
          over = Math.max(over, a[f] - Math.max(b[f], HAND_REST.slack + p.restBend[f]));
          // a finger the take bends past that is the take's
          if (b[f] > HAND_REST.slack + p.restBend[f]) { closed++; added = Math.max(added, Math.abs(a[f] - b[f])); }
        }
      }
      assert.ok(over < 0.05, `${id} ${name}: no finger is bent past its rest bend or the take's (${over.toFixed(3)} rad over)`);
      assert.ok(added < 0.02, `${id} ${name}: a closed finger is the take's (${added.toFixed(3)} rad added)`);
      if (name !== 'scoop') assert.ok(closed > 0, `${id} ${name}: the take does close a finger`);
      p.dispose(); plain.dispose();
    }
  }
});

test('the far crowd has no rest bend; the other standing takes keep their own hands while the person stands', async () => {
  const asset = await loadAsset('m04', { full: true });
  const off = (a, b) => Math.max(...a.restHands.map(([bone], i) => bone.quaternion.clone().normalize().angleTo(b.restHands[i][0].quaternion.clone().normalize())));
  {
    const far = makePerson(asset), plain = makePerson(asset);
    plain.restHandsPose = () => {};
    for (const q of [far, plain]) { q.footLockAlways = false; q.setLOD(1); }
    stand(far, 90); stand(plain, 90);
    assert.ok(off(far, plain) < 1e-6, 'far: the fingers are the take\'s');
    far.setLOD(0); plain.setLOD(0); stand(far, 2); stand(plain, 2);
    assert.ok(off(far, plain) > 0.3, 'near again: the hand is at rest');
    far.dispose(); plain.dispose();
  }
  for (const idleClip of ['talk', 'phone', 'look']) {
    const p = makePerson(asset, { idleClip }), plain = makePerson(asset, { idleClip });
    plain.restHandsPose = () => {};
    stand(p, 120); stand(plain, 120);
    assert.ok(off(p, plain) < 0.02, `${idleClip}: standing, the hands are the take's (${off(p, plain).toFixed(3)})`);
    const walk = { speed: 1.3, grounded: true };
    for (let i = 0; i < 120; i++) for (const q of [p, plain]) { q.object.position.z -= 1.3 / 60; q.update(1 / 60, walk); }
    assert.ok(off(p, plain) > 0.3, `${idleClip}: walking, the hands are at rest`);
    p.dispose(); plain.dispose();
  }
});

test('a waving hand is the take\'s own: the rest bend fades out with the wave and comes back after it', async () => {
  const asset = await loadAsset('m04');
  const p = makePerson(asset), plain = makePerson(asset);
  plain.restHandsPose = () => {};
  const wave = { speed: 0, grounded: true, emote: 'wave' };
  stand(p, 60); stand(plain, 60);
  stand(p, 90, wave); stand(plain, 90, wave);
  const during = p.bones.fR11.quaternion.clone().normalize().angleTo(plain.bones.fR11.quaternion.clone().normalize());
  assert.ok(during < 0.03, `waving: the finger is the take's (${during.toFixed(3)} rad off)`);
  stand(p, 180); stand(plain, 180);
  const after = p.bones.fR11.quaternion.clone().normalize().angleTo(plain.bones.fR11.quaternion.clone().normalize());
  assert.ok(after > 0.3, `after the wave the hand is at rest again (${after.toFixed(2)} rad)`);
  p.dispose(); plain.dispose();
});

/** convex hull of [x, z] points, counter-clockwise */
function hull(pts) {
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const p of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  lo.pop(); up.pop();
  return lo.concat(up);
}
/** how far inside a hull a point is (m; negative outside) */
function inside(h, x, z) {
  let d = Infinity;
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length], ex = b[0] - a[0], ez = b[1] - a[1];
    d = Math.min(d, (ex * (z - a[1]) - ez * (x - a[0])) / (Math.hypot(ex, ez) || 1));
  }
  return d;
}
/**
 * A standing person over `secs` seconds, once a second, on the skinned full-detail mesh: per hand and per forearm the
 * most vertices found inside the trunk and thighs and how deep (inside: within the convex outline, at the vertex's
 * height to the centimetre, of the trunk's vertices 1.5 cm above and below it and of the points where the trunk's
 * triangle edges cross that height, so a long upright triangle of the hip or the thigh counts along its whole length),
 * and each wrist's mean distance from the middle of the body.
 */
function clearance(p, secs = 24) {
  const mesh = p.lod0, geo = mesh.geometry, pos = geo.attributes.position, si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight;
  const names = mesh.skeleton.bones.map((b) => b.name), part = new Int8Array(pos.count); // 1 trunk, then L hand, R hand, L forearm, R forearm
  for (let i = 0; i < pos.count; i++) {
    let best = 0, bw = -1;
    for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (w > bw) { bw = w; best = si.getComponent(i, k); } }
    const n = names[best];
    part[i] = /Pelvis|Spine|Thigh/.test(n) ? 1 : /L_(Hand|Finger)/.test(n) ? 2 : /R_(Hand|Finger)/.test(n) ? 3 : /L_Forearm/.test(n) ? 4 : /R_Forearm/.test(n) ? 5 : 0;
  }
  assert.ok([1, 2, 3, 4, 5].every((c) => part.includes(c)), 'the mesh has a trunk, hands and forearms');
  // the trunk's triangle edges, each once
  const ix = geo.index, seen = new Set(), edges = [];
  assert.ok(ix, 'the mesh is indexed');
  for (let t = 0; t < ix.count; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = ix.getX(t + e), b = ix.getX(t + (e + 1) % 3);
      if (part[a] !== 1 || part[b] !== 1) continue;
      const key = Math.min(a, b) * pos.count + Math.max(a, b);
      if (!seen.has(key)) { seen.add(key); edges.push(a, b); }
    }
  }
  const v = new THREE.Vector3(), inv = new THREE.Matrix4(), P = new Float32Array(pos.count * 3);
  const res = { hand: [{ n: 0, d: 0 }, { n: 0, d: 0 }], forearm: [{ n: 0, d: 0 }, { n: 0, d: 0 }], wrist: [0, 0] };
  for (let s = 0; s < secs; s++) {
    for (let i = 0; i < 60; i++) p.update(1 / 60, { speed: 0, grounded: true });
    p.object.updateMatrixWorld(true); mesh.skeleton.update();
    inv.copy(p.object.matrixWorld).invert();
    const mid = at(p, 'pelvis').x;
    res.wrist[0] += Math.abs(at(p, 'lHand').x - mid) / secs; res.wrist[1] += Math.abs(at(p, 'rHand').x - mid) / secs;
    const slices = new Map();
    for (let i = 0; i < pos.count; i++) {
      if (!part[i]) continue;
      v.fromBufferAttribute(pos, i); mesh.applyBoneTransform(i, v); v.applyMatrix4(mesh.matrixWorld).applyMatrix4(inv);
      P[i * 3] = v.x; P[i * 3 + 1] = v.y; P[i * 3 + 2] = v.z;
      if (part[i] !== 1) continue;
      const k = Math.round(v.y / 0.01);
      for (let o = -1; o <= 1; o++) { let b = slices.get(k + o); if (!b) slices.set(k + o, b = []); b.push([v.x, v.z]); }
    }
    // where each trunk edge crosses a slice's own height (y = k cm)
    for (let e = 0; e < edges.length; e += 2) {
      let a = edges[e] * 3, b = edges[e + 1] * 3;
      if (P[a + 1] > P[b + 1]) [a, b] = [b, a];
      const ya = P[a + 1], yb = P[b + 1];
      for (let k = Math.ceil(ya / 0.01); k * 0.01 <= yb; k++) {
        const t = yb > ya ? (k * 0.01 - ya) / (yb - ya) : 0;
        let s = slices.get(k); if (!s) slices.set(k, s = []);
        s.push([P[a] + (P[b] - P[a]) * t, P[a + 2] + (P[b + 2] - P[a + 2]) * t]);
      }
    }
    const hulls = new Map(), now = [[0, 0], [0, 0], [0, 0], [0, 0]];
    for (let i = 0; i < pos.count; i++) {
      if (part[i] < 2) continue;
      const k = Math.round(P[i * 3 + 1] / 0.01);
      let h = hulls.get(k);
      if (h === undefined) { const b = slices.get(k); hulls.set(k, h = b && b.length >= 8 ? hull(b) : null); }
      if (!h) continue;
      const d = inside(h, P[i * 3], P[i * 3 + 2]);
      if (d > 0.001) { now[part[i] - 2][0]++; now[part[i] - 2][1] = Math.max(now[part[i] - 2][1], d); }
    }
    for (let k = 0; k < 4; k++) { const r = (k < 2 ? res.hand : res.forearm)[k % 2]; r.n = Math.max(r.n, now[k][0]); r.d = Math.max(r.d, now[k][1]); }
  }
  return res;
}

/**
 * main's standing pose (poseRelax at 507cb254, word for word but for its scratch vectors), put on a Person in place of
 * this branch's: what main does with the arms, the elbows and the clavicles, in the same frame pipeline.
 */
const _mr = new THREE.Vector3(), _mf = new THREE.Vector3(), _mu = new THREE.Vector3(), _mp = new THREE.Vector3();
function mainRelax(w) {
  const B = this.bones;
  this._relaxT = (this._relaxT || (this.seed % 17)) + (this._dt || 1 / 60);
  const swap = Math.sin(this._relaxT * 0.28 + this.seed);
  const side = Math.max(-1, Math.min(1, swap * 2.2));
  const right = this.axis(1, 0, 0, _mr), fwd = this.axis(0, 0, -1, _mf);
  const soft = (b, s) => (side * s > 0 ? Math.abs(side) : 0);
  this.bend(B.pelvis, fwd, 0.1 * side * w);
  this.bend(B.spine, fwd, -0.07 * side * w);
  this.bend(B.spine2, fwd, -0.03 * side * w);
  B.pelvis.getWorldPosition(_mp); _mp.addScaledVector(right, 0.05 * side * w); this.placePelvis(_mp);
  for (const [th, ca, s] of [[B.lThigh, B.lCalf, 1], [B.rThigh, B.rCalf, -1]]) {
    const k = soft(th, s) * w;
    this.bend(th, right, 0.16 * k);
    this.bend(ca, right, -0.42 * k);
  }
  this.bend(B.lFore, right, (0.3 + 0.08 * side) * w);
  this.bend(B.rFore, right, (0.3 - 0.08 * side) * w);
  this.bend(B.lUpper, right, 0.08 * w);
  this.bend(B.rUpper, right, 0.08 * w);
  this.bend(B.head, fwd, 0.05 * side * w);
  const t = this._relaxT, up = _mu.set(0, 1, 0);
  const breath = Math.sin(t * 1.7) * 0.022 * w;
  this.bend(B.spine1, right, -breath);
  this.bend(B.lClav, fwd, breath * 0.6); this.bend(B.rClav, fwd, -breath * 0.6);
  const look = (Math.sin(t * 0.23 + this.seed) * 0.26 + Math.sin(t * 0.61 + this.seed * 0.3) * 0.09) * w;
  this.bend(B.neck, up, look * 0.4); this.bend(B.head, up, look * 0.6);
  this.bend(B.head, right, Math.sin(t * 0.37 + this.seed) * 0.05 * w);
  const sway = Math.sin(t * 0.9 + this.seed) * 0.03 * w;
  this.bend(B.lUpper, right, sway); this.bend(B.rUpper, right, -sway * 0.8);
}

test('standing, no hand is inside the hip or the thigh, women\'s forearms cut no further into the body than on main, and men\'s sleeves stay within 1.4 cm of main, on all 16 bodies', async () => {
  // 62cd7594 brought the arms in by 0.09 and 0.04 rad: every woman's left hand stood 4 to 5 cm inside her hip
  const index = await readIndex();
  assert.equal(index.people.length, 16);
  for (const { id } of index.people) {
    const asset = await loadAsset(id, { full: true });
    const run = (relax) => { const p = makePerson(asset); if (relax) p.poseRelax = relax; stand(p, 120); const r = clearance(p); p.dispose(); return r; };
    const before = run(mainRelax), now = run(null);
    const woman = id[0] === 'f';
    for (const k of [0, 1]) {
      const side = k ? 'right' : 'left', h = now.hand[k], m = before.hand[k];
      // no hand vertex inside; where main already has some (f07's left wrist seam: 3 at 1.4 cm), fewer, shallower and
      // under half a centimetre
      const ok = h.n === 0 || (h.n <= m.n && h.d < m.d && h.d < 0.005);
      assert.ok(ok, `${id}: the ${side} hand has ${h.n} vertices inside the body (${(h.d * 100).toFixed(1)} cm; main ${m.n} at ${(m.d * 100).toFixed(1)} cm)`);
      // the sleeves of the men's jackets touch the jacket at the elbow: 1.4 cm more than on main at most (m04's left,
      // 1.3); the women's no more than on main, to 2 mm
      const room = woman ? 0.002 : 0.014;
      assert.ok(now.forearm[k].d <= before.forearm[k].d + room, `${id}: the ${side} forearm is ${(now.forearm[k].d * 100).toFixed(1)} cm inside the body (main ${(before.forearm[k].d * 100).toFixed(1)})`);
    }
    // what the pose is for: the men's arms hang nearer the body than on main, the women's left arm is off the hip
    if (woman) assert.ok(now.wrist[0] > before.wrist[0] + 0.005, `${id}: the left wrist is ${((now.wrist[0] - before.wrist[0]) * 100).toFixed(1)} cm further out than on main`);
    else for (const k of [0, 1]) assert.ok(now.wrist[k] < before.wrist[k] - 0.004, `${id}: wrist ${k} is ${((before.wrist[k] - now.wrist[k]) * 100).toFixed(1)} cm nearer the body than on main`);
  }
});

test('the other standing takes of the crowd have no inward turn, and keep their wrists within 6.5 mm of main', async () => {
  // (62cd7594 brought the arms in on a talk, a phone and a look around too: a phone hand 6 cm inside the chest; its
  // 0.06 elbow swing put the phone wrists 0.7 to 0.8 cm off main. What is left: main bends the arms forward before the
  // clavicles breathe, this branch after, in one turn with the sway, which moves a wrist by up to 0.6 cm.)
  for (const id of ['m04', 'f08']) {
    const asset = await loadAsset(id);
    for (const idleClip of ['talk', 'phone', 'look']) {
      const mine = { ...ARM_HANG };
      const plain = (() => { try { Object.assign(ARM_HANG, { in: { m: [0, 0], f: [0, 0] } }); return makePerson(asset, { idleClip }); } finally { Object.assign(ARM_HANG, mine); } })();
      const p = makePerson(asset, { idleClip }), main = makePerson(asset, { idleClip });
      main.poseRelax = mainRelax;
      let turn = 0, off = 0;
      for (let i = 0; i < 600; i++) {
        for (const q of [p, main]) q.update(1 / 60, { speed: 0, grounded: true });
        Object.assign(ARM_HANG, { in: { m: [0, 0], f: [0, 0] } });
        try { plain.update(1 / 60, { speed: 0, grounded: true }); } finally { Object.assign(ARM_HANG, mine); }
        if (i < 60) continue;
        for (const q of [p, main, plain]) q.object.updateMatrixWorld(true);
        for (const b of ['lHand', 'rHand']) {
          turn = Math.max(turn, at(p, b).distanceTo(at(plain, b)));
          off = Math.max(off, at(p, b).distanceTo(at(main, b)));
        }
      }
      assert.ok(turn < 1e-6, `${id} ${idleClip}: the wrists are where they are without the inward turn (${(turn * 1000).toFixed(4)} mm)`);
      assert.ok(off < 0.0065, `${id} ${idleClip}: the wrists stay within ${(off * 1000).toFixed(1)} mm of main`);
      p.dispose(); main.dispose(); plain.dispose();
    }
  }
});
