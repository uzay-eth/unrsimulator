// Rider broom-flight bone posing & cloak/cape airflow for Student, Adventurer, and future skins.
// Runs right after avatar.update() without modifying frozen src/avatar/** or src/costume/**.
import * as THREE from 'three';
import { BROOM_METRICS } from './broom.js';

const THIGH_LEN = 0.40;
const SHIN_LEN = 0.39;
const UPPER_ARM_LEN = 0.26;
const FOREARM_LEN = 0.27;

// Scratch math objects (zero per-frame GC)
const _vV = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _vBend = new THREE.Vector3();
const _vUDir = new THREE.Vector3();
const _axX = new THREE.Vector3();
const _axY = new THREE.Vector3();
const _axZ = new THREE.Vector3();
const _ikMat = new THREE.Matrix4();
const _ikEuler = new THREE.Euler(0, 0, 0, 'XYZ');
const _pole = new THREE.Vector3();
const _pelvisQ = new THREE.Quaternion();
const _pelvisInvQ = new THREE.Quaternion();
const _spineQ = new THREE.Quaternion();
const _spineInvQ = new THREE.Quaternion();
const _spineOrigin = new THREE.Vector3();
const _targetL = new THREE.Vector3();

function solveArmIK3D(upperBone, lowerBone, dx, dy, dz, L1, L2, poleX, poleY, poleZ) {
  _vV.set(dx, dy, dz);
  const rawDist = _vV.length();
  if (rawDist < 1e-5) return;
  _vDir.copy(_vV).multiplyScalar(1 / rawDist);

  const d = Math.max(Math.abs(L1 - L2) + 0.012, Math.min(L1 + L2 - 0.004, rawDist));
  const cosA = Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d)));
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  const cosB = Math.max(-1, Math.min(1, (L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2)));
  const bend = Math.PI - Math.acos(cosB);

  _pole.set(poleX, poleY, poleZ);
  _vBend.copy(_pole).addScaledVector(_vDir, -_pole.dot(_vDir));
  const bLen = _vBend.length();
  if (bLen < 1e-4) {
    _vBend.set(0, 0, 1).addScaledVector(_vDir, -_vDir.z);
    _vBend.normalize();
  } else {
    _vBend.multiplyScalar(1 / bLen);
  }

  _vUDir.copy(_vDir).multiplyScalar(cosA).addScaledVector(_vBend, sinA);
  _axY.copy(_vUDir).negate();
  _axZ.copy(_vBend).multiplyScalar(cosA).addScaledVector(_vDir, -sinA);
  _axZ.normalize();
  _axX.crossVectors(_axY, _axZ).normalize();
  _axZ.crossVectors(_axX, _axY).normalize();

  _ikMat.makeBasis(_axX, _axY, _axZ);
  _ikEuler.setFromRotationMatrix(_ikMat, 'XYZ');
  upperBone.rotation.set(_ikEuler.x, _ikEuler.y, _ikEuler.z);
  lowerBone.rotation.set(bend, 0, 0);
}

function solveLegIK(dx, dy, dz, L1, L2) {
  const dist = Math.hypot(dx, dy, dz);
  const clamped = Math.max(Math.abs(L1 - L2) + 0.015, Math.min(L1 + L2 - 0.008, dist));
  const cosAlpha = Math.max(-1, Math.min(1, (L1 * L1 + clamped * clamped - L2 * L2) / (2 * L1 * clamped)));
  const alpha = Math.acos(cosAlpha);
  const cosBeta = Math.max(-1, Math.min(1, (L1 * L1 + L2 * L2 - clamped * clamped) / (2 * L1 * L2)));
  const bend = Math.PI - Math.acos(cosBeta);
  const baseAngle = Math.atan2(-dz, -dy);
  const rollZ = Math.atan2(dx, Math.max(0.18, Math.hypot(dy, dz))) * 0.88;
  return { upperX: baseAngle + alpha, lowerX: -bend, upperZ: rollZ };
}

/**
 * Inspect an avatar Group to locate its primary humanoid skeleton (Student 14-bone or
 * Adventurer 18-bone). Returns null gracefully for non-standard rigs (e.g. future GLTF models).
 */
export function findStandardSkeleton(avatarObj) {
  if (!avatarObj) return null;
  let skel = null;
  avatarObj.traverse((node) => {
    if (skel || !node.isSkinnedMesh || !node.skeleton) return;
    if (node.name === 'BroomWoodTwigs' || node.name === 'BroomBrass' || node.name === 'BroomScarfMesh') return;
    const bones = node.skeleton.bones;
    if (bones && bones.length >= 14 && (node.name === 'AvatarCharacter' || node.name === 'AdventurerMatte')) {
      skel = bones;
    }
  });
  return skel;
}

/**
 * Pose a flying rider astride the broom: forward aerodynamic crouch, hands gripping the wooden
 * shaft in tandem, knees straddling onto the folding stirrups, head peering down the flight line,
 * and Adventurer cape/sash billowing dramatically in the slipstream.
 */
export function applyBroomRiderPose(avatarObj, state = {}) {
  if (!avatarObj) return;
  const speed = Math.max(0, Number(state.speed) || 0);
  const vy = Number(state.vy) || 0;
  const bank = Number(state.bank) || 0;
  const pitch = Number(state.pitch) || 0;
  const grounded = Boolean(state.grounded);
  const dashing = Boolean(state.dashing);
  const t = Number(state.t) || 0;

  // Apply whole-avatar aerodynamic pitch (nose up = +rotX) and pronounced turn bank (left turn = +rotZ)
  avatarObj.rotation.order = 'YXZ';
  avatarObj.rotation.x = grounded ? 0 : pitch;
  avatarObj.rotation.z = grounded ? 0 : bank;

  if (avatarObj.userData?.poseBroom?.(BROOM_METRICS)) return;
  const bones = findStandardSkeleton(avatarObj);
  if (!bones) return;

  const [
    , bPelvis, bSpine, bHead,
    bArmLU, bArmLL, bArmRU, bArmRL,
    bLegLU, bLegLL, bFootL, bLegRU, bLegRL, bFootR,
  ] = bones;

  const speedNorm = Math.min(1.45, speed / 11.2);
  const speedFrac = Math.min(1, speed / 16.5);
  const dashBoost = !grounded && (dashing || speed > 13.0) ? 1 : 0;
  const bob = grounded ? 0 : Math.sin(t * (3.8 + speedNorm * 10.5) * 0.45) * (0.022 * Math.max(0.25, 1 - speedNorm * 0.6));

  // Seated squarely down onto the sculpted leather bolster (zero hover gap!)
  const pelvisY = BROOM_METRICS.seatY + 0.025 + bob;
  const pelvisZ = BROOM_METRICS.seatZ;
  const pelvisPitch = grounded
    ? -0.14
    : -(0.16 + Math.min(0.10, speedNorm * 0.08) + dashBoost * 0.06);
  const pelvisRoll = grounded ? 0 : bank * 0.22;
  bPelvis.position.set(0, pelvisY, pelvisZ);
  bPelvis.rotation.set(pelvisPitch, 0, pelvisRoll);

  // Progressive athletic forward crouch: ~34° hover, ~49° cruise, ~63° deep dash tuck!
  const spineLean = grounded
    ? -0.36
    : -(0.44 + Math.min(0.22, speedNorm * 0.18) + dashBoost * 0.14);
  bSpine.rotation.set(spineLean, -bank * 0.16, bank * 0.18);

  // Head counter-pitches strongly up to keep eyes locked down the broom prow & glances into turns
  const totalForwardLean = -(pelvisPitch + spineLean);
  const headPitch = totalForwardLean * 0.88 - pitch * 0.32 + (grounded ? 0.03 : 0.06);
  bHead.rotation.set(
    Math.min(0.98, Math.max(-0.30, headPitch)),
    Math.max(-0.46, Math.min(0.46, bank * 0.56)),
    -bank * 0.22,
  );

  // ---- 2-bone leg IK in pelvis-local space: knees bent forward straddling the shaft onto brass stirrups ----
  _pelvisQ.setFromEuler(bPelvis.rotation);
  _pelvisInvQ.copy(_pelvisQ).invert();

  const tuck = grounded ? 0 : Math.min(1, speedFrac * 0.7 + dashBoost * 0.35);
  const ankleY = grounded ? 0.11 : BROOM_METRICS.stirrupY + 0.03 + bob + tuck * 0.035;
  const ankleZ = grounded ? -0.06 : BROOM_METRICS.stirrupZ + tuck * 0.08;

  for (const side of [-1, 1]) {
    const ax = side * (grounded ? 0.25 : BROOM_METRICS.stirrupX + 0.015);
    _targetL.set(ax, ankleY - pelvisY, ankleZ - pelvisZ).applyQuaternion(_pelvisInvQ);
    const ik = solveLegIK(_targetL.x - side * 0.105, _targetL.y + 0.02, _targetL.z, THIGH_LEN, SHIN_LEN);
    const bU = side < 0 ? bLegLU : bLegRU;
    const bL = side < 0 ? bLegLL : bLegRL;
    const bF = side < 0 ? bFootL : bFootR;
    bU.rotation.set(ik.upperX, 0, ik.upperZ);
    bL.rotation.set(ik.lowerX, 0, 0);
    bF.rotation.set(-(pelvisPitch + ik.upperX + ik.lowerX) - (grounded ? 0.0 : 0.34), 0, -ik.upperZ * 0.6);
  }

  // ---- 3D 2-bone arm IK: both hands gripping the arched forward shaft with tucked natural elbows ----
  _spineQ.copy(_pelvisQ);
  _spineInvQ.setFromEuler(bSpine.rotation);
  _spineQ.multiply(_spineInvQ);
  _spineInvQ.copy(_spineQ).invert();

  // Exact world position of bSpine pivot = bPelvis.position + rotate(pelvisQ, (0, 0.08, 0))
  _spineOrigin.set(0, 0.08, 0).applyQuaternion(_pelvisQ).add(bPelvis.position);

  // Hands slide forward along the stitched leather grip wrap as rider tucks deeper at cruise & dash
  const gripSlide = grounded ? -0.02 : speedFrac * 0.06 + dashBoost * 0.05;
  const zFront = Math.max(BROOM_METRICS.gripZMin + 0.04, BROOM_METRICS.handFront[2] - gripSlide);
  const zBack = Math.max(BROOM_METRICS.gripZMin + 0.18, BROOM_METRICS.handBack[2] - gripSlide);
  const yFront = BROOM_METRICS.gripYAtMax + (BROOM_METRICS.gripZMax - zFront) * BROOM_METRICS.gripSlopeYPerNegZ + bob;
  const yBack = BROOM_METRICS.gripYAtMax + (BROOM_METRICS.gripZMax - zBack) * BROOM_METRICS.gripSlopeYPerNegZ + bob;

  const grips = [
    { side: -1, gx: -0.024, gy: yFront, gz: zFront },
    { side: 1, gx: 0.024, gy: yBack, gz: zBack },
  ];
  for (const g of grips) {
    _targetL.set(g.gx - _spineOrigin.x, g.gy - _spineOrigin.y, g.gz - _spineOrigin.z).applyQuaternion(_spineInvQ);
    const uBone = g.side < 0 ? bArmLU : bArmRU;
    const lBone = g.side < 0 ? bArmLL : bArmRL;
    // Pole points firmly downward & back beside the ribs (zero chicken-wing elbow flare!)
    solveArmIK3D(
      uBone, lBone,
      _targetL.x - g.side * 0.225, _targetL.y - 0.37, _targetL.z,
      UPPER_ARM_LEN, FOREARM_LEN,
      g.side * 0.22, -0.88, 0.68,
    );
  }

  // ---- Adventurer secondary costume bones (cape, rear sash, pennant billowing BACKWARD in slipstream!) ----
  // Hanging (-y) cloth lifts BACKWARD (+z) with NEGATIVE rotation.x (matching src/costume/index.js).
  if (bones.length >= 18) {
    const bCape = bones[14];
    const bSash = bones[15];
    const bProp = bones[16];
    const bPennant = bones[17];
    const wFreq = 5.0 + speedNorm * 11.5;
    const flap = Math.sin(t * wFreq) * (0.06 + speedNorm * 0.13 + dashBoost * 0.04);
    const sway = Math.cos(t * wFreq * 0.72) * (0.04 + speedNorm * 0.08);

    // Stow staff/book/lantern neatly across the back (matching bike/horse stow coordinates)
    if (bProp) {
      bProp.position.set(0.04, 0.26, 0.21);
      bProp.rotation.set(0.12, 2.45, 0.42);
    }

    if (bCape) {
      // bCape is a child of bSpine (already tilted back by pelvisPitch+spineLean).
      // Negative local rx sweeps the cape cleanly BACKWARD & clear of legs/hips!
      const capeWorldTarget = grounded
        ? -0.78
        : -(0.96 + Math.min(0.42, speedNorm * 0.34) + dashBoost * 0.12) + Math.max(-0.18, Math.min(0.18, vy * 0.014));
      const capeLocal = Math.min(-0.14, capeWorldTarget - (pelvisPitch + spineLean));
      bCape.rotation.set(capeLocal + flap, -bank * 0.26 + sway, -bank * 0.30);
    }
    if (bSash) {
      // bSash is a child of bPelvis: negative local rx lifts rear tabard/sash clear behind the saddle
      const sashWorldTarget = grounded
        ? -0.72
        : -(0.92 + Math.min(0.44, speedNorm * 0.36) + dashBoost * 0.12);
      const sashLocal = Math.min(-0.42, sashWorldTarget - pelvisPitch);
      bSash.rotation.set(sashLocal - flap * 0.85, -bank * 0.22 - sway, -bank * 0.24);
    }
    if (bPennant) {
      bPennant.rotation.set(-(0.25 + speedNorm * 0.36 + dashBoost * 0.12) + flap * 0.9, -bank * 0.35 + sway * 1.4, -bank * 0.22);
    }
  }
}

/**
 * Cleanly restore avatar root rotation when dismounting from a broom.
 */
export function clearBroomRiderPose(avatarObj) {
  if (!avatarObj) return;
  avatarObj.rotation.order = 'XYZ';
  avatarObj.rotation.x = 0;
  avatarObj.rotation.z = 0;
}
