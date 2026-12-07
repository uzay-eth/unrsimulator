// Snowball character animation & right-hand socket adapter (Lane S).
// Poses the crouch-dig-pack, the aim and the overarm throw on Rocketbox (`Bip01_*`) and Classic/Adventurer
// skeletons after the body's own animation and before render, and returns the right palm's world position
// (the PEOPLE-API palm socket `ctx.real.people.handWorldPosition` when the body is a realistic one).
// Every pose layer is idempotent per bone (see poseClip): posing again in the same frame changes nothing.
import * as THREE from 'three';

// Rocketbox bone names (matching src/real/people/person.js)
const RB_NAMES = {
  pelvis: 'Bip01_Pelvis',
  spine: 'Bip01_Spine',
  spine1: 'Bip01_Spine1',
  spine2: 'Bip01_Spine2',
  neck: 'Bip01_Neck',
  head: 'Bip01_Head',
  lUpper: 'Bip01_L_UpperArm',
  lFore: 'Bip01_L_Forearm',
  lHand: 'Bip01_L_Hand',
  rUpper: 'Bip01_R_UpperArm',
  rFore: 'Bip01_R_Forearm',
  rHand: 'Bip01_R_Hand',
  lThigh: 'Bip01_L_Thigh',
  lCalf: 'Bip01_L_Calf',
  lFoot: 'Bip01_L_Foot',
  rThigh: 'Bip01_R_Thigh',
  rCalf: 'Bip01_R_Calf',
  rFoot: 'Bip01_R_Foot',
};

// Classic/Adventurer limb lengths (matching src/avatar/index.js & src/fly/rider.js)
const CL_THIGH = 0.40;
const CL_SHIN = 0.39;
const CL_UARM = 0.26;
const CL_FARM = 0.27;

// Reusable scratch math (zero per-frame allocations)
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _k = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _t1 = new THREE.Vector3();
const _t2 = new THREE.Vector3();
const _p1 = new THREE.Vector3();
const _p2 = new THREE.Vector3();
const _rx = new THREE.Vector3();
const _up = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _pelQ = new THREE.Quaternion();
const _pelInvQ = new THREE.Quaternion();
const _spQ = new THREE.Quaternion();
const _spInvQ = new THREE.Quaternion();
const _spOrig = new THREE.Vector3();
const _axX = new THREE.Vector3();
const _axY = new THREE.Vector3();
const _axZ = new THREE.Vector3();
const _ikMat = new THREE.Matrix4();
const _ikEuler = new THREE.Euler(0, 0, 0, 'XYZ');

function clamp01(v) {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function smooth(v) {
  const t = clamp01(v);
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerp3(out, ax, ay, az, bx, by, bz, t) {
  return out.set(ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t);
}

function rotateBoneWorld(bone, qWorld) {
  if (!bone || !bone.parent) return;
  bone.getWorldQuaternion(_q1);
  _q1.premultiply(qWorld);
  bone.parent.getWorldQuaternion(_q2).invert();
  bone.quaternion.copy(_q2.multiply(_q1)).normalize();
  bone.updateMatrixWorld(true);
}

function solveTwoBoneWorld(upper, lower, end, target, pole, weight = 1) {
  if (!upper || !lower || !end || weight <= 1e-4) return;
  upper.getWorldPosition(_a);
  lower.getWorldPosition(_b);
  end.getWorldPosition(_c);
  const l1 = _a.distanceTo(_b);
  const l2 = _b.distanceTo(_c);
  if (l1 < 1e-4 || l2 < 1e-4) return;
  _v1.copy(target).sub(_a);
  let d = _v1.length();
  if (d < 1e-5) return;
  d = Math.min(Math.max(d, Math.abs(l1 - l2) + 1e-3), l1 + l2 - 1e-3);
  const u = _v1.normalize();
  _v2.copy(pole).sub(_a);
  _v2.addScaledVector(u, -_v2.dot(u));
  if (_v2.lengthSq() < 1e-8) _v2.set(0, 0, 1).addScaledVector(u, -u.z);
  _v2.normalize();
  const ax = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(l1 * l1 - ax * ax, 0));
  _k.copy(_a).addScaledVector(u, ax).addScaledVector(_v2, h);

  _v3.copy(_b).sub(_a).normalize();
  _v4.copy(_k).sub(_a).normalize();
  _q3.setFromUnitVectors(_v3, _v4);
  if (weight < 1) _q3.slerp(_q2.identity(), 1 - weight);
  rotateBoneWorld(upper, _q3);

  lower.getWorldPosition(_b);
  end.getWorldPosition(_c);
  _v3.copy(_c).sub(_b).normalize();
  _v4.copy(target).sub(_b).normalize();
  _q3.setFromUnitVectors(_v3, _v4);
  if (weight < 1) _q3.slerp(_q2.identity(), 1 - weight);
  rotateBoneWorld(lower, _q3);
}

function solveClassicArmIK(upperBone, lowerBone, dx, dy, dz, poleX, poleY, poleZ, weight = 1) {
  _v1.set(dx, dy, dz);
  const rawDist = _v1.length();
  if (rawDist < 1e-5) return;
  _v2.copy(_v1).multiplyScalar(1 / rawDist);
  const d = Math.max(Math.abs(CL_UARM - CL_FARM) + 0.012, Math.min(CL_UARM + CL_FARM - 0.004, rawDist));
  const cosA = Math.max(-1, Math.min(1, (CL_UARM * CL_UARM + d * d - CL_FARM * CL_FARM) / (2 * CL_UARM * d)));
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  const cosB = Math.max(-1, Math.min(1, (CL_UARM * CL_UARM + CL_FARM * CL_FARM - d * d) / (2 * CL_UARM * CL_FARM)));
  const bend = Math.PI - Math.acos(cosB);

  _p1.set(poleX, poleY, poleZ);
  _v3.copy(_p1).addScaledVector(_v2, -_p1.dot(_v2));
  const bLen = _v3.length();
  if (bLen < 1e-4) {
    _v3.set(0, 0, 1).addScaledVector(_v2, -_v2.z).normalize();
  } else {
    _v3.multiplyScalar(1 / bLen);
  }
  _v4.copy(_v2).multiplyScalar(cosA).addScaledVector(_v3, sinA);

  _axY.copy(_v4).negate();
  _axZ.copy(_v3).multiplyScalar(cosA).addScaledVector(_v2, -sinA).normalize();
  _axX.crossVectors(_axY, _axZ).normalize();
  _axZ.crossVectors(_axX, _axY).normalize();
  _ikMat.makeBasis(_axX, _axY, _axZ);
  _ikEuler.setFromRotationMatrix(_ikMat, 'XYZ');

  if (weight >= 0.999) {
    upperBone.rotation.set(_ikEuler.x, _ikEuler.y, _ikEuler.z);
    lowerBone.rotation.set(bend, 0, 0);
  } else {
    upperBone.rotation.x = lerp(upperBone.rotation.x, _ikEuler.x, weight);
    upperBone.rotation.y = lerp(upperBone.rotation.y, _ikEuler.y, weight);
    upperBone.rotation.z = lerp(upperBone.rotation.z, _ikEuler.z, weight);
    lowerBone.rotation.x = lerp(lowerBone.rotation.x, bend, weight);
    lowerBone.rotation.y = lerp(lowerBone.rotation.y, 0, weight);
    lowerBone.rotation.z = lerp(lowerBone.rotation.z, 0, weight);
  }
}

function solveClassicLegIK(dx, dy, dz) {
  const dist = Math.hypot(dx, dy, dz);
  const clamped = Math.max(Math.abs(CL_THIGH - CL_SHIN) + 0.015, Math.min(CL_THIGH + CL_SHIN - 0.008, dist));
  const cosAlpha = Math.max(-1, Math.min(1, (CL_THIGH * CL_THIGH + clamped * clamped - CL_SHIN * CL_SHIN) / (2 * CL_THIGH * clamped)));
  const alpha = Math.acos(cosAlpha);
  const cosBeta = Math.max(-1, Math.min(1, (CL_THIGH * CL_THIGH + CL_SHIN * CL_SHIN - clamped * clamped) / (2 * CL_THIGH * CL_SHIN)));
  const bend = Math.PI - Math.acos(cosBeta);
  const baseAngle = Math.atan2(-dz, -dy);
  const rollZ = Math.atan2(dx, Math.max(0.18, Math.hypot(dy, dz))) * 0.88;
  return { upperX: baseAngle + alpha, lowerX: -bend, upperZ: rollZ };
}

// Inspect an avatar root Group to locate either a Rocketbox rig or Classic/Adventurer skeleton.
export function inspectAvatarRig(avatarObj) {
  if (!avatarObj) return null;

  // 1. Check for Rocketbox realistic person (`Bip01_R_Hand` & `Bip01_Pelvis`)
  const rHand = avatarObj.getObjectByName(RB_NAMES.rHand);
  const pelvis = avatarObj.getObjectByName(RB_NAMES.pelvis);
  if (rHand && pelvis) {
    const bones = {};
    for (const [k, name] of Object.entries(RB_NAMES)) {
      bones[k] = avatarObj.getObjectByName(name) || null;
    }
    return { kind: 'rocketbox', root: avatarObj, bones };
  }

  // 2. Check for Classic Student (14-bone) or Adventurer (18-bone) skeleton
  let classicBones = null;
  avatarObj.traverse((node) => {
    if (classicBones || !node.isSkinnedMesh || !node.skeleton) return;
    if (node.name === 'BroomWoodTwigs' || node.name === 'BroomBrass' || node.name === 'BroomScarfMesh') return;
    const b = node.skeleton.bones;
    if (b && b.length >= 14 && (node.name === 'AvatarCharacter' || node.name === 'AdventurerMatte')) {
      classicBones = b;
    }
  });
  if (classicBones) {
    return { kind: 'classic', root: avatarObj, bones: classicBones };
  }

  return null;
}

// Helper: get character-space axes in world space (avatarObj faces -Z, right is +X, up is +Y)
function avatarAxis(obj, x, y, z, out) {
  obj.getWorldQuaternion(_q2);
  return out.set(x, y, z).applyQuaternion(_q2).normalize();
}

function bendWorld(bone, axis, angle) {
  if (!bone || Math.abs(angle) < 1e-4) return;
  _q3.setFromAxisAngle(axis, angle);
  rotateBoneWorld(bone, _q3);
}

function placePelvisWorld(pelvis, worldPos) {
  if (!pelvis || !pelvis.parent) return;
  _v1.copy(worldPos);
  pelvis.parent.worldToLocal(_v1);
  pelvis.position.copy(_v1);
  pelvis.updateMatrixWorld(true);
}

// Compute right or left palm world position on any avatar (uses PEOPLE-API if present, else rig bones).
export function getHandWorldPosition(ctx, avatarObj, side = 'right', out = new THREE.Vector3()) {
  if (!avatarObj) return null;

  // Prefer Lane P's PEOPLE-API when present and real body is ready
  const P = ctx?.real?.people;
  if (P && typeof P.handWorldPosition === 'function' && P.isRealBody?.(avatarObj)) {
    const pos = P.handWorldPosition(avatarObj, side, out);
    if (pos) return pos;
  }

  avatarObj.updateMatrixWorld(true);
  const rig = inspectAvatarRig(avatarObj);
  if (!rig) return null;

  if (rig.kind === 'rocketbox') {
    const hand = side === 'left' ? rig.bones.lHand : rig.bones.rHand;
    const fore = side === 'left' ? rig.bones.lFore : rig.bones.rFore;
    if (!hand) return null;
    hand.getWorldPosition(out);
    if (fore) {
      fore.getWorldPosition(_v1);
      _v2.copy(out).sub(_v1);
      const len = _v2.length();
      if (len > 1e-4) {
        // Offset ~7.5 cm past wrist joint right into the center of the palm
        out.addScaledVector(_v2, 0.075 / len);
      }
    }
    return out;
  }

  if (rig.kind === 'classic') {
    const fore = side === 'left' ? rig.bones[5] : rig.bones[7]; // bArmLL or bArmRL
    if (!fore) return null;
    // Classic hand palm sits at (0, -0.255, -0.015) in lower-arm bone local space
    out.set(0, -0.255, -0.015);
    fore.localToWorld(out);
    return out;
  }

  return null;
}

// Compute midpoint between both palms (used for visible packing snowball during scoop!)
export function getBetweenHandsWorldPosition(ctx, avatarObj, out = new THREE.Vector3()) {
  const r = getHandWorldPosition(ctx, avatarObj, 'right', _t1);
  const l = getHandWorldPosition(ctx, avatarObj, 'left', _t2);
  if (r && l) {
    return out.copy(r).add(l).multiplyScalar(0.5);
  }
  if (r) return out.copy(r);
  return null;
}

// ---- Rocketbox Procedural Poses (all looks: the snow actions are drawn here, not by the people rig's one-shots) ----

// Visible snowball radius (m) at scale 1: the held ball, the packed ball and the flying ball share it (vfx.js).
export const SNOWBALL_VIS_RADIUS = 0.07;

// One ball's gather time, as fractions u in [0, 1]:
//   0.00 .. SCOOP_DIG_END   crouch, both hands dig into the drift and scoop inward
//   SCOOP_DIG_END .. PACK_START   hands lift the clump up in front of the chest
//   PACK_START .. PACK_END   PACK: both palms press and turn the ball, which grows from a clump to full size
//   PACK_END .. 1           the right hand takes the finished ball down to the hip (into the carry)
export const SCOOP_DIG_END = 0.30;
export const PACK_START = 0.40;
export const PACK_END = 0.86;
export const PACK_MIN_SCALE = 0.3;
const BALL_HIDE_AT = 0.97;

/** Scale of the ball in the hands at gather fraction u (0 = no ball yet). Never shrinks while packing. */
export function packBallScale(u) {
  if (!(u >= SCOOP_DIG_END)) return 0;
  if (u < PACK_START) return PACK_MIN_SCALE;
  if (u >= PACK_END) return 1;
  return PACK_MIN_SCALE + (1 - PACK_MIN_SCALE) * smooth((u - PACK_START) / (PACK_END - PACK_START));
}

// Throw clip: internal phase k in [0, 1]; the ball leaves the hand at k = THROW_RELEASE_K.
//   0.00 .. 0.20  wind-up: arm swings further back and down behind the shoulder, hips and chest coil away,
//                 weight onto the back (right) foot, left arm reaches toward the target
//   0.20 .. 0.40  whip: elbow leads up over the shoulder, hips then chest turn through, weight forward,
//                 left arm pulls in to the left side (counter-swing) -> RELEASE high in front of the head
//   0.40 .. 0.64  follow-through: throwing hand sweeps down across the body to the left hip, chest folds over
//   0.64 .. 1.00  recover to the walk/idle pose
export const THROW_RELEASE_K = 0.40;
export const THROW_WINDUP_END_K = 0.20;
const CLASSIC_RELEASE_K = 0.36;

/** Map clip age to the internal phase so the release phase falls exactly on the caller's releaseAt. */
export function throwPhase(age, duration, releaseAt, releaseK = THROW_RELEASE_K) {
  const d = Math.max(0.05, duration);
  const r = Math.min(Math.max(releaseAt, 1e-3), d - 1e-3);
  if (age <= r) return releaseK * clamp01(age / r);
  return releaseK + (1 - releaseK) * clamp01((age - r) / (d - r));
}

// piecewise-smooth keys: [[k, ...values], ...]
function keyAt(keys, k, out) {
  let i = 1;
  while (i < keys.length - 1 && k > keys[i][0]) i++;
  const a = keys[i - 1], b = keys[i];
  const f = smooth((k - a[0]) / Math.max(1e-6, b[0] - a[0]));
  for (let j = 1; j < a.length; j++) out[j - 1] = a[j] + (b[j] - a[j]) * f;
  return out;
}

function set3(o, key, x, y, z) {
  const a = o[key] || (o[key] = [0, 0, 0]);
  a[0] = x; a[1] = y; a[2] = z;
  return a;
}

// Aim pose numbers at charge c (avatar space: x right, y up, -z toward the target). The throw starts from here.
function aimNumbers(c, o) {
  o.hips = -0.42;                       // hips turned side-on (right side back)
  o.chest = -(0.55 + 0.25 * c);         // chest coils further with charge
  o.pitch = 0.05 + 0.08 * c;            // slight lean back
  o.sz = 0.05 + 0.02 * c; o.sy = -0.03; // weight onto the back foot, knees soft
  // throwing arm cocked: elbow out at shoulder height, hand above it and behind the head, ball in the palm
  set3(o, 'rh', 0.24 + 0.04 * c, 1.78 + 0.04 * c, 0.26 + 0.14 * c);
  set3(o, 'rp', 0.80, 1.15, 0.35);
  set3(o, 'lh', -0.12, 1.26, -0.50);    // other arm reaches toward the target, elbow soft
  set3(o, 'lp', -0.60, 0.95, 0.10);
  return o;
}

const _aimN = { rh: [0, 0, 0], rp: [0, 0, 0], lh: [0, 0, 0], lp: [0, 0, 0] };
const _kv = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

// Throw keys after the aim pose (k > 0): one row per key, values are
// hips, chest, pitch, sz, sy, rh(3), rp(3), lh(3), lp(3)
const THROW_KEYS_AFTER_AIM = [
  // wind-up (backswing): hand drops back behind the shoulder, chest coils most, weight back
  [THROW_WINDUP_END_K, -0.52, -0.98, 0.12, 0.09, -0.05, 0.34, 1.58, 0.58, 0.80, 1.05, 0.45, -0.14, 1.34, -0.56, -0.60, 0.95, 0.05],
  // whip: elbow leads, hand comes up over the shoulder, hips already open, weight moving forward
  [0.31, -0.10, -0.40, 0.02, 0.00, -0.05, 0.30, 1.90, 0.12, 0.85, 1.55, 0.05, -0.30, 1.20, -0.20, -0.70, 0.95, 0.10],
  // RELEASE: hand high in front of the head, chest square to the target, weight on the front foot
  [THROW_RELEASE_K, 0.14, 0.22, -0.18, -0.08, -0.05, 0.22, 1.68, -0.50, 0.65, 1.55, -0.15, -0.32, 1.06, 0.10, -0.70, 0.95, 0.20],
  // follow-through: hand sweeps across and down to the left hip, chest folds over
  [0.64, 0.30, 0.45, -0.40, -0.12, -0.08, -0.20, 1.00, -0.36, 0.45, 1.05, -0.40, -0.30, 1.00, 0.16, -0.70, 0.95, 0.25],
  // recovery (blended out by weight)
  [1.00, 0.20, 0.30, -0.20, -0.06, -0.04, 0.10, 1.00, -0.10, 0.45, 1.05, 0.10, -0.26, 1.00, 0.06, -0.70, 0.95, 0.20],
];

function throwNumbers(k, c, o) {
  aimNumbers(c, _aimN);
  const first = _throwKeys[0];
  first[0] = 0; first[1] = _aimN.hips; first[2] = _aimN.chest; first[3] = _aimN.pitch; first[4] = _aimN.sz; first[5] = _aimN.sy;
  for (let i = 0; i < 3; i++) {
    first[6 + i] = _aimN.rh[i]; first[9 + i] = _aimN.rp[i]; first[12 + i] = _aimN.lh[i]; first[15 + i] = _aimN.lp[i];
  }
  keyAt(_throwKeys, k, _kv);
  o.hips = _kv[0]; o.chest = _kv[1]; o.pitch = _kv[2]; o.sz = _kv[3]; o.sy = _kv[4];
  set3(o, 'rh', _kv[5], _kv[6], _kv[7]); set3(o, 'rp', _kv[8], _kv[9], _kv[10]);
  set3(o, 'lh', _kv[11], _kv[12], _kv[13]); set3(o, 'lp', _kv[14], _kv[15], _kv[16]);
  return o;
}
const _throwKeys = [new Array(18).fill(0), ...THROW_KEYS_AFTER_AIM];

/** Pure: throwing-hand and pose targets (avatar space) at throw phase k, for tests and tools. */
export function throwPoseTargets(k, charge = 0.5) {
  return throwNumbers(clamp01(k), clamp01(charge), {});
}
/** Pure: aim pose targets (avatar space) at charge c. */
export function aimPoseTargets(charge = 0.5) {
  const o = aimNumbers(clamp01(charge), { rh: null });
  return { ...o, rh: [...o.rh], rp: [...o.rp], lh: [...o.lh], lp: [...o.lp] };
}

// Feet stay where the walk/idle clip put them while the hips turn and the weight shifts (no foot slip):
// record each foot (and knee) before the upper-body layer, re-solve the legs onto them afterwards.
const _plant = {
  lPos: new THREE.Vector3(), rPos: new THREE.Vector3(),
  lQ: new THREE.Quaternion(), rQ: new THREE.Quaternion(),
  lKnee: new THREE.Vector3(), rKnee: new THREE.Vector3(),
  pole: new THREE.Vector3(), fwd: new THREE.Vector3(), ok: false,
};
function recordFeet(B) {
  _plant.ok = !!(B.lThigh && B.lCalf && B.lFoot && B.rThigh && B.rCalf && B.rFoot);
  if (!_plant.ok) return;
  B.lFoot.getWorldPosition(_plant.lPos); B.lFoot.getWorldQuaternion(_plant.lQ);
  B.rFoot.getWorldPosition(_plant.rPos); B.rFoot.getWorldQuaternion(_plant.rQ);
  B.lCalf.getWorldPosition(_plant.lKnee); B.rCalf.getWorldPosition(_plant.rKnee);
}
function setWorldQuat(bone, q) {
  bone.parent.getWorldQuaternion(_q2).invert();
  bone.quaternion.copy(_q2.multiply(q));
  bone.updateMatrixWorld(true);
}
function replantFeet(obj, B) {
  if (!_plant.ok) return;
  avatarAxis(obj, 0, 0, -1, _plant.fwd);
  _plant.pole.copy(_plant.lKnee).addScaledVector(_plant.fwd, 0.5);
  solveTwoBoneWorld(B.lThigh, B.lCalf, B.lFoot, _plant.lPos, _plant.pole, 1);
  setWorldQuat(B.lFoot, _plant.lQ);
  _plant.pole.copy(_plant.rKnee).addScaledVector(_plant.fwd, 0.5);
  solveTwoBoneWorld(B.rThigh, B.rCalf, B.rFoot, _plant.rPos, _plant.pole, 1);
  setWorldQuat(B.rFoot, _plant.rQ);
}

const _shift = new THREE.Vector3();
// Upper-body layer shared by aim and throw: hips turn + weight shift (feet re-planted), chest twist + pitch,
// head kept on the target, both arms to their targets.
function applyRocketboxUpper(rig, n, w) {
  const obj = rig.root;
  const B = rig.bones;
  if (w <= 1e-4) return;
  obj.updateWorldMatrix(true, true);
  const right = avatarAxis(obj, 1, 0, 0, _rx);
  const up = avatarAxis(obj, 0, 1, 0, _up);
  recordFeet(B);

  // weight shift: the whole body over the back or the front foot
  if (B.pelvis) {
    B.pelvis.getWorldPosition(_shift);
    obj.worldToLocal(_shift);
    _shift.y += n.sy * w; _shift.z += n.sz * w;
    obj.localToWorld(_shift);
    placePelvisWorld(B.pelvis, _shift);
  }
  // hips, then the chest above the leg joints (Spine1/Spine2: the thighs hang off Bip01_Spine)
  bendWorld(B.pelvis, up, n.hips * w);
  bendWorld(B.spine1, up, n.chest * 0.55 * w);
  bendWorld(B.spine2, up, n.chest * 0.45 * w);
  bendWorld(B.spine1, right, n.pitch * 0.6 * w);
  bendWorld(B.spine2, right, n.pitch * 0.4 * w);
  // eyes stay on the target
  const turn = (n.hips + n.chest) * w;
  bendWorld(B.neck, up, -turn * 0.5);
  bendWorld(B.head, up, -turn * 0.45);
  bendWorld(B.head, right, -n.pitch * 0.5 * w);

  obj.localToWorld(_t2.set(n.rh[0], n.rh[1], n.rh[2]));
  obj.localToWorld(_p2.set(n.rp[0], n.rp[1], n.rp[2]));
  solveTwoBoneWorld(B.rUpper, B.rFore, B.rHand, _t2, _p2, w);
  obj.localToWorld(_t1.set(n.lh[0], n.lh[1], n.lh[2]));
  obj.localToWorld(_p1.set(n.lp[0], n.lp[1], n.lp[2]));
  solveTwoBoneWorld(B.lUpper, B.lFore, B.lHand, _t1, _p1, w * 0.95);

  replantFeet(obj, B);
  obj.updateMatrixWorld(true);
}

const _numA = {};
function applyRocketboxAim(rig, charge, blend = 1) {
  applyRocketboxUpper(rig, aimNumbers(clamp01(charge), _numA), clamp01(blend));
}

const _numT = {};
function applyRocketboxThrow(rig, k, charge = 0.5) {
  const n = throwNumbers(clamp01(k), clamp01(charge), _numT);
  const w = k <= 0.64 ? 1 : 1 - smooth((k - 0.64) / 0.36);
  applyRocketboxUpper(rig, n, w);
}

// Scoop: crouch and dig, then pack the ball in front of the chest (still crouched), then stow it.
function scoopHands(u, waitingNext, o) {
  const R = SNOWBALL_VIS_RADIUS;
  if (waitingNext) {
    set3(o, 'l', -0.19, 0.22, -0.52); set3(o, 'r', 0.19, 0.22, -0.52); o.lean = 1; o.look = 1;
    return o;
  }
  if (u < SCOOP_DIG_END) {
    // reach into the drift and scoop both hands inward along the ground
    const f = smooth(u / SCOOP_DIG_END);
    const dip = Math.sin(f * Math.PI);
    const y = lerp(0.22, 0.14, f) - dip * 0.07;
    const z = lerp(-0.50, -0.58, f) - dip * 0.05;
    set3(o, 'l', lerp(-0.22, -0.10, f), y, z);
    set3(o, 'r', lerp(0.22, 0.10, f), y, z);
    o.lean = 1; o.look = 1;
    return o;
  }
  // ball centre: lifted from the snow up in front of the chest to chin height and a little to the right, so the
  // default camera behind the player sees it over the right shoulder
  const lift = smooth((u - SCOOP_DIG_END) / (PACK_START - SCOOP_DIG_END));
  const cx = lerp(0.0, 0.14, lift), cy = lerp(0.16, 1.10, lift), cz = lerp(-0.56, -0.42, lift);
  const sc = packBallScale(u);
  // wrists sit outside the ball by its radius plus the palm (~8 cm)
  const gap = R * sc + 0.085;
  if (u < PACK_END) {
    // the palms press and turn the ball: one on top, one below, then swap
    const f = clamp01((u - PACK_START) / (PACK_END - PACK_START));
    const turn = u < PACK_START ? 0 : 0.75 * Math.sin(f * Math.PI * 2 * 2.5);
    const press = u < PACK_START ? 0 : 0.012 * Math.abs(Math.sin(f * Math.PI * 2 * 5));
    const g = gap - press;
    const cs = Math.cos(turn), sn = Math.sin(turn);
    set3(o, 'l', cx - g * cs, cy + g * sn, cz + 0.03);
    set3(o, 'r', cx + g * cs, cy - g * sn, cz + 0.03);
    o.lean = lerp(1, 0.38, lift); o.look = lerp(1, 0.2, lift);
    return o;
  }
  // stow: right hand carries the ball to the hip, left hand goes back down toward the drift
  const f = smooth((u - PACK_END) / (1 - PACK_END));
  set3(o, 'l', lerp(cx - gap, -0.20, f), lerp(cy, 0.24, f), lerp(cz + 0.03, -0.50, f));
  set3(o, 'r', lerp(cx + gap, 0.26, f), lerp(cy, 0.62, f), lerp(cz + 0.03, -0.12, f));
  o.lean = lerp(0.38, 1, f); o.look = lerp(0.2, 1, f);
  return o;
}

const _sh = { l: null, r: null, lean: 1, look: 1 };
function applyRocketboxScoop(rig, u, crouchW = 1, waitingNext = false) {
  const obj = rig.root;
  const B = rig.bones;
  obj.updateWorldMatrix(true, true);

  const cw = smooth(crouchW);
  if (cw <= 1e-4) return;
  const H = scoopHands(u, waitingNext, _sh);

  const right = avatarAxis(obj, 1, 0, 0, _rx);

  // Drop pelvis proportionally to each body's standing pelvis height (works cleanly on both female & male bodies!)
  B.pelvis.getWorldPosition(_v1);
  obj.worldToLocal(_v3.copy(_v1));
  const crouchPelvisY = Math.max(0.44, Math.min(0.56, _v3.y * 0.56));
  obj.localToWorld(_v2.set(0, crouchPelvisY, 0.05));
  _v1.lerp(_v2, cw);
  placePelvisWorld(B.pelvis, _v1);

  // Bend Spine1 + Spine2 ONLY (the thighs hang off Bip01_Spine; leaving Spine unbent keeps feet grounded).
  // Digging: folded over the drift, head up enough to watch the hands. Packing: chest up, eyes on the ball.
  const lean = cw * 0.88 * H.lean;
  bendWorld(B.spine1, right, -lean * 0.56);
  bendWorld(B.spine2, right, -lean * 0.44);
  bendWorld(B.neck, right, cw * (0.10 + 0.24 * H.look));
  bendWorld(B.head, right, cw * (0.30 * (1 - H.look) + 0.22 * H.look));

  // Plant both feet firmly on the ground with knees bent cleanly forward
  if (cw > 0.02) {
    obj.localToWorld(_t1.set(-0.18, 0.08, -0.05));
    obj.localToWorld(_p1.set(-0.24, 0.50, -0.78));
    solveTwoBoneWorld(B.lThigh, B.lCalf, B.lFoot, _t1, _p1, cw);

    obj.localToWorld(_t2.set(0.18, 0.08, 0.09));
    obj.localToWorld(_p2.set(0.24, 0.50, -0.66));
    solveTwoBoneWorld(B.rThigh, B.rCalf, B.rFoot, _t2, _p2, cw);
  }

  // elbows out and down, so the palms face each other around the ball
  obj.localToWorld(_t1.set(H.l[0], H.l[1], H.l[2]));
  obj.localToWorld(_p1.set(-0.55, H.l[1] - 0.10, 0.05));
  solveTwoBoneWorld(B.lUpper, B.lFore, B.lHand, _t1, _p1, cw);

  obj.localToWorld(_t2.set(H.r[0], H.r[1], H.r[2]));
  obj.localToWorld(_p2.set(0.55, H.r[1] - 0.10, 0.05));
  solveTwoBoneWorld(B.rUpper, B.rFore, B.rHand, _t2, _p2, cw);

  obj.updateMatrixWorld(true);
}

// ---- Classic / Realm Block Figure Procedural Poses (14-bone Student & 18-bone Adventurer) ----

function poseClassicArms(bPelvis, bSpine, bArmLU, bArmLL, bArmRU, bArmRL, lTarget, rTarget, lPole, rPole, weight = 1) {
  _pelQ.setFromEuler(bPelvis.rotation);
  _spQ.copy(_pelQ).multiply(_q1.setFromEuler(bSpine.rotation));
  _spInvQ.copy(_spQ).invert();
  _spOrig.set(0, 0.08, 0).applyQuaternion(_pelQ).add(bPelvis.position);

  if (lTarget) {
    _v1.set(lTarget[0] - _spOrig.x, lTarget[1] - _spOrig.y, lTarget[2] - _spOrig.z).applyQuaternion(_spInvQ);
    solveClassicArmIK(bArmLU, bArmLL, _v1.x + 0.225, _v1.y - 0.37, _v1.z, lPole[0], lPole[1], lPole[2], weight);
  }
  if (rTarget) {
    _v1.set(rTarget[0] - _spOrig.x, rTarget[1] - _spOrig.y, rTarget[2] - _spOrig.z).applyQuaternion(_spInvQ);
    solveClassicArmIK(bArmRU, bArmRL, _v1.x - 0.225, _v1.y - 0.37, _v1.z, rPole[0], rPole[1], rPole[2], weight);
  }
}

function applyClassicScoop(rig, u, crouchW = 1, waitingNext = false) {
  const [
    , bPelvis, bSpine, bHead,
    bArmLU, bArmLL, bArmRU, bArmRL,
    bLegLU, bLegLL, bFootL, bLegRU, bLegRL, bFootR,
  ] = rig.bones;

  const cw = smooth(crouchW);
  if (cw <= 1e-4) return;

  const pelvisY = lerp(0.89, 0.56, cw);
  const pelvisZ = lerp(0, 0.08, cw);
  const pelvisPitch = -0.14 * cw;
  bPelvis.position.set(0, pelvisY, pelvisZ);
  bPelvis.rotation.set(pelvisPitch, 0, 0);

  const spineLean = -0.54 * cw;
  bSpine.rotation.set(spineLean, 0, 0);
  bHead.rotation.set(0.20 * cw, 0, 0);

  // 2-bone leg IK keeping both sneakers squarely on y = 0.085
  if (cw > 0.02) {
    _pelQ.setFromEuler(bPelvis.rotation);
    _pelInvQ.copy(_pelQ).invert();
    for (const side of [-1, 1]) {
      const ax = side * 0.15;
      const az = side < 0 ? -0.06 : 0.07;
      _v1.set(ax, 0.095 - pelvisY, az - pelvisZ).applyQuaternion(_pelInvQ);
      const ik = solveClassicLegIK(_v1.x - side * 0.105, _v1.y + 0.02, _v1.z);
      const bU = side < 0 ? bLegLU : bLegRU;
      const bL = side < 0 ? bLegLL : bLegRL;
      const bF = side < 0 ? bFootL : bFootR;
      bU.rotation.x = lerp(bU.rotation.x, ik.upperX, cw);
      bU.rotation.z = lerp(bU.rotation.z, ik.upperZ, cw);
      bL.rotation.x = lerp(bL.rotation.x, ik.lowerX, cw);
      bF.rotation.x = lerp(bF.rotation.x, -(pelvisPitch + ik.upperX + ik.lowerX), cw);
    }
  }

  let lT, rT;
  if (waitingNext) {
    lT = [-0.19, 0.28, -0.44];
    rT = [0.19, 0.28, -0.44];
  } else if (u < 0.26) {
    const f = smooth(u / 0.26);
    const dip = Math.sin(f * Math.PI);
    const y = lerp(0.28, 0.22, f) - dip * 0.04;
    const z = lerp(-0.44, -0.49, f) - dip * 0.03;
    lT = [lerp(-0.20, -0.09, f), y, z];
    rT = [lerp(0.20, 0.09, f), y, z];
  } else if (u < PACK_END) {
    // lift and pack (the pats end at u = 0.84, then the hands hold the ball still); the right hand leaves for the
    // hip at PACK_END, the frame computeHeldBall moves the ball into it
    const f = Math.min(1, (u - 0.26) / 0.58);
    const lift = smooth(Math.min(1, f * 2.1));
    const pat = Math.sin(f * Math.PI * 5.0);
    const gap = 0.08 + 0.02 * Math.abs(pat);
    const py = lerp(0.24, 0.62, lift);
    const pz = lerp(-0.48, -0.44, lift);
    lT = [-gap, py + pat * 0.026, pz];
    rT = [gap, py - pat * 0.026, pz];
  } else {
    const f = smooth((u - PACK_END) / (1 - PACK_END));
    lT = [lerp(-0.08, -0.19, f), lerp(0.62, 0.28, f), lerp(-0.44, -0.44, f)];
    rT = [lerp(0.08, 0.22, f), lerp(0.62, 0.44, f), lerp(-0.44, -0.20, f)];
  }

  poseClassicArms(
    bPelvis, bSpine, bArmLU, bArmLL, bArmRU, bArmRL,
    lT, rT, [-0.55, -0.25, 0.65], [0.55, -0.25, 0.65], cw,
  );
  rig.root.updateMatrixWorld(true);
}

function applyClassicAim(rig, charge, blend = 1) {
  const [, bPelvis, bSpine, bHead, bArmLU, bArmLL, bArmRU, bArmRL] = rig.bones;
  const c = clamp01(charge);
  const w = clamp01(blend);
  const twist = -(0.24 + c * 0.26) * w;
  bSpine.rotation.y = lerp(bSpine.rotation.y, twist, w);
  bSpine.rotation.x = lerp(bSpine.rotation.x, (0.05 + c * 0.08) * w, w);
  bHead.rotation.y = lerp(bHead.rotation.y, -twist * 0.95, w);

  // Right arm cocked high & back holding snowball visibly; left arm extended forward for aim
  const rT = [0.34 + c * 0.06, 1.56 + c * 0.10, 0.16 + c * 0.14];
  const lT = [-0.24, 1.28 + c * 0.04, -0.40 - c * 0.06];
  poseClassicArms(
    bPelvis, bSpine, bArmLU, bArmLL, bArmRU, bArmRL,
    lT, rT, [-0.55, -0.45, 0.25], [0.68, 0.35, 0.55], w,
  );
  rig.root.updateMatrixWorld(true);
}

function applyClassicThrow(rig, u, charge = 0.5) {
  const [, bPelvis, bSpine, bHead, bArmLU, bArmLL, bArmRU, bArmRL] = rig.bones;
  const c = clamp01(charge);
  let w = 1;
  let twist = 0;
  let pitch = 0;
  let rT, lT, rPole;

  if (u < 0.16) {
    const f = smooth(u / 0.16);
    twist = lerp(-(0.30 + c * 0.20), -(0.48 + c * 0.12), f);
    pitch = lerp(0.06, 0.12, f);
    rT = [lerp(0.35, 0.38, f), lerp(1.58, 1.65, f), lerp(0.18, 0.30, f)];
    lT = [-0.24, 1.30, -0.44];
    rPole = [0.70, 0.40, 0.55];
  } else if (u < 0.36) {
    const f = (u - 0.16) / 0.20;
    const ease = f * f * (2.2 - 1.2 * f);
    const apex = Math.sin(f * Math.PI);
    twist = lerp(-(0.48 + c * 0.12), 0.24, ease);
    pitch = lerp(0.12, -0.16, ease);
    rT = [lerp(0.38, 0.18, ease), lerp(1.65, 1.60, ease) + apex * 0.22, lerp(0.30, -0.48, ease)];
    lT = [lerp(-0.24, -0.28, ease), lerp(1.30, 1.06, ease), lerp(-0.44, 0.10, ease)];
    rPole = [0.42, 0.78, -0.10];
  } else if (u < 0.64) {
    const f = smooth((u - 0.36) / 0.28);
    twist = lerp(0.24, 0.36, f);
    pitch = lerp(-0.16, -0.22, f);
    rT = [lerp(0.18, -0.16, f), lerp(1.60, 0.98, f), lerp(-0.48, -0.34, f)];
    lT = [-0.28, 1.04, 0.12];
    rPole = [0.35, -0.15, -0.25];
  } else {
    const f = smooth((u - 0.64) / 0.36);
    w = 1 - f;
    twist = lerp(0.36, 0, f);
    pitch = lerp(-0.22, 0, f);
    rT = [lerp(-0.16, 0.22, f), lerp(0.98, 0.90, f), lerp(-0.34, -0.05, f)];
    lT = [-0.24, 0.96, 0.0];
    rPole = [0.45, -0.45, 0.45];
  }

  bSpine.rotation.y = lerp(bSpine.rotation.y, twist, w);
  bSpine.rotation.x = lerp(bSpine.rotation.x, pitch, w);
  bHead.rotation.y = lerp(bHead.rotation.y, -twist * 0.92, w);

  poseClassicArms(
    bPelvis, bSpine, bArmLU, bArmLL, bArmRU, bArmRL,
    lT, rT, [-0.55, -0.45, 0.45], rPole, w,
  );
  rig.root.updateMatrixWorld(true);
}

// ---- Public Unified Snow Animation Controller (Rocketbox + Classic; PEOPLE-API only for the palm sockets) ----

export function createSnowPoseController(ctx) {
  // Active one-shot / pose state per avatar Object3D:
  //   { kind: 'scoop' | 'throw', age, duration, triggerAt, triggered, charge, onEvent, onDone, viaPeopleApi }
  const clips = new Map();
  // Aim blend per avatar: { w, frame, rs } (the arm rises into the aim over ~0.16 s instead of snapping; rs: the
  // per-bone found/left values under the aim pose, as a clip keeps them)
  const aims = new Map();
  let frame = 0;
  let lastDt = 1 / 60;

  function hasPeopleApi(avatarObj) {
    const P = ctx?.real?.people;
    return !!(P && typeof P.playOneShot === 'function' && P.isRealBody?.(avatarObj));
  }

  // Drives our grounded Rocketbox/Classic continuous crouch-and-pack pose so the body blends in once,
  // stays crouched continuously across consecutive balls with hands reaching the snow and a growing ball
  // visibly packed between both palms (using PEOPLE-API palm sockets when present), and rises smoothly once
  // when X is released or carry reaches 5. (Lane P's one-shot `scoop` clip stands upright between balls and
  // drops f08's head into her knees with hands stopping at knee height, so the scoop is posed here.)
  function startScoop(avatarObj, { duration = 1.5, continuous = false, onGather = null, onDone = null } = {}) {
    if (!avatarObj) return false;
    const existing = clips.get(avatarObj);
    const keepWeight = (existing && existing.kind === 'scoop' && !existing.viaPeopleApi)
      ? clamp01(existing.crouchWeight)
      : 0;
    clips.set(avatarObj, {
      kind: 'scoop',
      age: 0,
      duration,
      triggerAt: duration * 0.24,
      triggered: false,
      charge: 0,
      onEvent: onGather,
      onDone,
      viaPeopleApi: false,
      continuous: !!continuous,
      crouchWeight: keepWeight,
      exiting: false,
      waitingNext: false,
      waitingAge: 0,
      rs: null,
    });
    return true;
  }

  // Smoothly blend out of a held crouch once (when X is released, carry reaches 5, or pile empties).
  function endScoopHold(avatarObj) {
    const cur = clips.get(avatarObj);
    if (!cur || cur.kind !== 'scoop') return;
    if (cur.viaPeopleApi) {
      clips.delete(avatarObj);
      return;
    }
    cur.continuous = false;
    cur.exiting = true;
    cur.waitingNext = false;
    cur.onEvent = null;
    cur.onDone = null;
  }

  // Overarm throw, posed here on every rig (the people rig's own 'throw' one-shot has no backswing and swings
  // the free arm the wrong way, issue #146). The clip's release phase lands exactly on `releaseAt` seconds, so
  // the hand that onRelease reads is the hand the held ball was drawn in: for the local player (0.26 s of
  // wind-up and whip), and for remote players whose packet arrives at the release (releaseAt ~0).
  function startThrow(avatarObj, { charge = 0.5, duration = 0.72, releaseAt = 0.26, onRelease = null, onDone = null } = {}) {
    if (!avatarObj) {
      onRelease?.();
      onDone?.();
      return false;
    }
    const rel = Math.min(Math.max(0, releaseAt), Math.max(0.05, duration));
    // a remote throw arrives when the ball already left the sender's hand (no onRelease, release at ~0):
    // the clip starts AT the release pose, on its first frame at any frame rate
    const atRelease = !onRelease && rel <= 0.05;
    const clip = {
      kind: 'throw',
      age: atRelease ? rel : 0,
      duration,
      releaseAt: rel,
      triggerAt: rel,
      triggered: atRelease,
      charge,
      onEvent: onRelease,
      onDone,
      viaPeopleApi: false,
      rs: null,
    };
    clips.set(avatarObj, clip);
    // the throw takes over the aim's per-bone state: bones still holding the aim pose go back to the body's own
    // pose under it, so the throw is not posed on top of the aim (the chest twist doubled, issue #154)
    clip.rs = aims.get(avatarObj)?.rs || null;
    aims.delete(avatarObj);
    // pose it now, so a body that is drawn before the next update() (a simulated player going from aim to
    // throw) shows the throw and not one frame of its idle arm
    const rig = inspectAvatarRig(avatarObj);
    if (rig) poseClip(clip, rig);
    return true;
  }

  function cancelClip(avatarObj, kind = null) {
    const cur = clips.get(avatarObj);
    if (!cur) return;
    if (kind && cur.kind !== kind) return;
    clips.delete(avatarObj);
  }

  function getActiveClip(avatarObj) {
    return clips.get(avatarObj) || null;
  }

  // Idempotent pose layers. The pose functions bend bones relative to what they find, so posing twice would stack.
  // For each bone the clip remembers the value it found before posing (base) and the value it left (post).
  // Before posing again: a bone that still holds exactly `post` was not animated since, so it goes back to `base`;
  // a bone the body's animation rewrote keeps the new value as its base. So the pose is applied once on top of the
  // latest animation, however often and in whatever order update() and computeHeldBall() run (local player:
  // animation, update, draw; simulated players: update, animation, draw).
  function rigBones(rig) {
    if (rig.kind === 'rocketbox') return Object.values(rig.bones).filter(Boolean);
    return rig.bones.filter(Boolean);
  }
  // true when rs was built for exactly these bones, in rigBones() order (compared in place: no arrays per frame)
  function sameRigBones(rs, rig) {
    if (rs.root !== rig.root) return false;
    let n = 0;
    if (rig.kind === 'rocketbox') {
      for (const k in rig.bones) {
        const b = rig.bones[k];
        if (b && rs.bones[n++] !== b) return false;
      }
    } else {
      for (let i = 0; i < rig.bones.length; i++) {
        const b = rig.bones[i];
        if (b && rs.bones[n++] !== b) return false;
      }
    }
    return n === rs.bones.length;
  }
  function ensureRigState(clip, rig) {
    let rs = clip.rs;
    if (!rs || !sameRigBones(rs, rig)) {
      const bones = rigBones(rig);
      rs = clip.rs = { root: rig.root, bones, base: new Float64Array(bones.length * 7), post: new Float64Array(bones.length * 7), posed: false };
    }
    return rs;
  }
  function boneIsPost(b, a, o) {
    const q = b.quaternion, p = b.position;
    return q.x === a[o] && q.y === a[o + 1] && q.z === a[o + 2] && q.w === a[o + 3] &&
      p.x === a[o + 4] && p.y === a[o + 5] && p.z === a[o + 6];
  }
  function writeBone(b, a, o) {
    a[o] = b.quaternion.x; a[o + 1] = b.quaternion.y; a[o + 2] = b.quaternion.z; a[o + 3] = b.quaternion.w;
    a[o + 4] = b.position.x; a[o + 5] = b.position.y; a[o + 6] = b.position.z;
  }
  function readBone(b, a, o) {
    b.quaternion.set(a[o], a[o + 1], a[o + 2], a[o + 3]);
    b.position.set(a[o + 4], a[o + 5], a[o + 6]);
  }
  // true when any bone is not what this clip's last pose left (the body was animated since, or never posed)
  function needsPose(clip, rig) {
    const rs = clip.rs;
    if (!rs || !rs.posed || rs.root !== rig.root) return true;
    for (let i = 0; i < rs.bones.length; i++) if (!boneIsPost(rs.bones[i], rs.post, i * 7)) return true;
    return false;
  }

  // Per bone: one still at what the last pose left is the last pose's base again (restore: put it back on the bone);
  // one the body's animation rewrote is the new base.
  function takeBase(rs, restore) {
    for (let i = 0; i < rs.bones.length; i++) {
      const b = rs.bones[i];
      if (rs.posed && boneIsPost(b, rs.post, i * 7)) {
        if (restore) readBone(b, rs.base, i * 7);
      } else writeBone(b, rs.base, i * 7);
    }
  }
  function keepPost(rs) {
    for (let i = 0; i < rs.bones.length; i++) writeBone(rs.bones[i], rs.post, i * 7);
    rs.posed = true;
  }

  // Pose one clip at its current age (no time advance, no callbacks), exactly once over the latest animation.
  function poseClip(clip, rig) {
    if (!rig) return;
    const rs = ensureRigState(clip, rig);
    takeBase(rs, true);
    rig.root.updateMatrixWorld(true);
    if (clip.kind === 'scoop') {
      const u = clamp01(clip.age / Math.max(0.05, clip.duration));
      const waiting = clip.exiting || clip.waitingNext;
      const uu = clip.waitingNext && !clip.exiting ? 0.04 : u;
      if (rig.kind === 'rocketbox') applyRocketboxScoop(rig, uu, clip.crouchWeight, waiting);
      else if (rig.kind === 'classic') applyClassicScoop(rig, uu, clip.crouchWeight, waiting);
    } else if (clip.kind === 'throw') {
      const rel = clip.releaseAt ?? clip.triggerAt;
      if (rig.kind === 'rocketbox') applyRocketboxThrow(rig, throwPhase(clip.age, clip.duration, rel, THROW_RELEASE_K), clip.charge);
      else if (rig.kind === 'classic') applyClassicThrow(rig, throwPhase(clip.age, clip.duration, rel, CLASSIC_RELEASE_K), clip.charge);
    }
    rig.root.updateMatrixWorld(true);
    keepPost(rs);
  }

  // Apply aim pose (while holding F / THROW, before release)
  function applyAimPose(avatarObj, charge, blend = 1) {
    if (!avatarObj) return;
    const cur = clips.get(avatarObj);
    if (cur && cur.kind === 'throw') return;
    const rig = inspectAvatarRig(avatarObj);
    if (!rig) return;
    let st = aims.get(avatarObj);
    if (!st || st.frame < frame - 1) {
      st = { w: 0, frame: -1, rs: null };
      aims.set(avatarObj, st);
    }
    if (st.frame !== frame) {
      st.w = Math.min(1, st.w + lastDt / 0.16);
      st.frame = frame;
    }
    const w = clamp01(blend) * smooth(st.w);
    // remember the body's own pose under the aim (the same per-bone base/post as a clip), so a throw started
    // before the body animates again poses over the body and not over the aim (issue #154). A bone that still holds
    // the last aim pose goes back to the body's pose first: the aim applied again before the body animates (twice in
    // a frame, or frame after frame on a body out of view whose animation is skipped) is the same aim, not one more
    // on top.
    const rs = ensureRigState(st, rig);
    takeBase(rs, true);
    rig.root.updateMatrixWorld(true);
    if (rig.kind === 'rocketbox') applyRocketboxAim(rig, charge, w);
    else if (rig.kind === 'classic') applyClassicAim(rig, charge, w);
    keepPost(rs);
  }

  // Advance and apply all active one-shot scoop/throw poses (call right after engine.step, before render!)
  function update(dt) {
    frame++;
    lastDt = Math.min(0.05, Math.max(0.001, dt || 0));
    for (const [obj, st] of aims) {
      if (st.frame < frame - 2 || !obj.parent) aims.delete(obj);
    }
    for (const [avatarObj, clip] of [...clips.entries()]) {
      if (!avatarObj || !avatarObj.parent) {
        clips.delete(avatarObj);
        continue;
      }

      const rig = inspectAvatarRig(avatarObj);

      if (clip.kind === 'scoop') {
        if (clip.exiting) {
          // Smooth stand-up blend over ~0.30 s (no snap!)
          clip.crouchWeight = Math.max(0, clip.crouchWeight - dt / 0.30);
          if (clip.crouchWeight <= 0.001) {
            clips.delete(avatarObj);
            continue;
          }
          poseClip(clip, rig);
          continue;
        }

        if (clip.waitingNext) {
          // Stay smoothly crouched during brief server RTT between consecutive balls
          clip.crouchWeight = Math.min(1, clip.crouchWeight + dt / 0.24);
          clip.waitingAge = (clip.waitingAge || 0) + dt;
          if (clip.waitingAge > 1.2) {
            clip.exiting = true;
            clip.waitingNext = false;
          }
          poseClip(clip, rig);
          continue;
        }

        clip.age += dt;
        if (clip.continuous) {
          // Continuous hold-X scoop: smooth blend IN over 0.26s, stay at 1.0 across consecutive balls!
          clip.crouchWeight = Math.min(1, clip.crouchWeight + dt / 0.26);
        } else {
          // Single-ball remote/bot scoop: blend IN over 0.24s, hold low, blend OUT smoothly over final 0.26s
          const remain = Math.max(0, clip.duration - clip.age);
          if (remain < 0.26) clip.crouchWeight = Math.max(0, remain / 0.26);
          else clip.crouchWeight = Math.min(1, clip.crouchWeight + dt / 0.24);
        }

        poseClip(clip, rig);

        if (!clip.triggered && clip.age >= clip.triggerAt) {
          clip.triggered = true;
          try { clip.onEvent?.(); } catch (e) { console.error('[snow:pose] event', e); }
        }

        if (clip.age >= clip.duration) {
          const doneCb = clip.onDone;
          clip.onDone = null;
          if (clip.continuous) {
            // Hold crouch continuously until onDone starts the next ball or calls endScoopHold()
            clip.waitingNext = true;
            clip.waitingAge = 0;
            try { doneCb?.(); } catch (e) { console.error('[snow:pose] done', e); }
          } else {
            clips.delete(avatarObj);
            try { doneCb?.(); } catch (e) { console.error('[snow:pose] done', e); }
          }
        }
        continue;
      }

      // Throw clip
      clip.age += dt;
      poseClip(clip, rig);

      // Fire the release AFTER the pose matrices are updated, so handWorldPosition is the drawn hand
      if (!clip.triggered && clip.age >= clip.triggerAt) {
        clip.triggered = true;
        try { clip.onEvent?.(); } catch (e) { console.error('[snow:pose] event', e); }
      }

      if (clip.age >= clip.duration) {
        clips.delete(avatarObj);
        try { clip.onDone?.(); } catch (e) { console.error('[snow:pose] done', e); }
      }
    }
  }

  // Helper: should a held snowball be rendered in this avatar's hand(s) right now?
  // Returns { pos: Vector3, scale: number } or null. Scale 1 = SNOWBALL_VIS_RADIUS, the flying ball's size.
  function computeHeldBall(avatarObj, { aiming = false, carry = 0, out = new THREE.Vector3() } = {}) {
    if (!avatarObj) return null;
    const clip = clips.get(avatarObj);
    if (clip) {
      // re-pose if the body was animated again since update() (simulated players), so ball and hand agree
      const rig = inspectAvatarRig(avatarObj);
      if (rig && needsPose(clip, rig)) poseClip(clip, rig);
      if (clip.kind === 'throw') {
        // Gripped in the right hand up to the release frame; from that frame on it is the flying ball
        if (clip.triggered) return null;
        const pos = getHandWorldPosition(ctx, avatarObj, 'right', out);
        return pos ? { pos, scale: 1 } : null;
      }
      if (clip.kind === 'scoop') {
        if (clip.exiting || clip.waitingNext) return null;
        const u = clamp01(clip.age / Math.max(0.05, clip.duration));
        const scale = packBallScale(u);
        if (scale <= 0 || u >= BALL_HIDE_AT) return null;
        // Between both palms while it is lifted and packed, then in the right hand on the way to the hip
        const pos = u < PACK_END
          ? getBetweenHandsWorldPosition(ctx, avatarObj, out)
          : getHandWorldPosition(ctx, avatarObj, 'right', out);
        return pos ? { pos, scale } : null;
      }
    }
    if (aiming && carry > 0) {
      const pos = getHandWorldPosition(ctx, avatarObj, 'right', out);
      return pos ? { pos, scale: 1 } : null;
    }
    return null;
  }

  return {
    startScoop,
    endScoopHold,
    startThrow,
    cancelClip,
    getActiveClip,
    applyAimPose,
    update,
    computeHeldBall,
    getHandWorldPosition: (obj, side, out) => getHandWorldPosition(ctx, obj, side, out),
    hasPeopleApi,
    dispose() {
      clips.clear();
      aims.clear();
    },
  };
}
