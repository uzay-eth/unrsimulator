// Adventurer look entry point for UNR Simulator (owner: Neon C). The horse mount that used to live here is gone.
// Contract: docs/ENGINE-API.md ("Part E additions") & docs/BRIEF-M2-E.md
//   - Exports createAdventurer(ctx, look) -> { object, setLook(look), update(dt, state), height, dispose() }
//   - Exports CLASS_PALETTES, colorwayColors
//   - Four original classes (warden, pathfinder, sage, mender) x 4 colourways + college banner pennant
//   - Everyday & fantasy props only (staff-lantern, banner pole, belt lantern, book, charms, satchel); no UNR marks.
//   - Draw calls: <= 3 walking (2 for Warden/Mender, 3 for Pathfinder/Sage).

import * as THREE from 'three';
import { CLASS_PALETTES, colorwayColors, sanitizeCostumeLook } from './palettes.js';
import {
  acquireCostumeMaterials,
  releaseCostumeMaterials,
  acquireCostumeGeometries,
  releaseCostumeGeometries,
  tryRecolorCostumeInPlace,
  costumeShapeKey,
  costumeLookKey,
} from './classes.js';

export { CLASS_PALETTES, colorwayColors };

// Limb segment lengths (match student avatar skeleton in src/avatar/index.js)
const THIGH_LEN = 0.40;
const SHIN_LEN = 0.39;
const UPPER_ARM_LEN = 0.26;
const FOREARM_LEN = 0.27;

// One-shot emote durations (seconds); sit holds, dance loops
const EMOTE_DURATION = {
  wave: 2.2,
  cheer: 2.1,
  point: 2.2,
  shrug: 2.0,
  clap: 2.3,
  laugh: 2.2,
};

// Shared empty BufferGeometry for hiding optional glow mesh without breaking skeleton bind
let sharedEmptyGeo = null;
function getEmptyGeo() {
  if (!sharedEmptyGeo) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(0), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(0), 3));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(0), 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(0), 4));
    sharedEmptyGeo = g;
  }
  return sharedEmptyGeo;
}

// Reusable scratch math objects (zero per-frame allocations)
const _vV = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _vBend = new THREE.Vector3();
const _vUDir = new THREE.Vector3();
const _axX = new THREE.Vector3();
const _axY = new THREE.Vector3();
const _axZ = new THREE.Vector3();
const _ikMat = new THREE.Matrix4();
const _spineQ = new THREE.Quaternion();
const _spineInvQ = new THREE.Quaternion();
const _targetL = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _armQ = new THREE.Quaternion();
const _elbowQ = new THREE.Quaternion();
const _palmV = new THREE.Vector3();
const _elbowV = new THREE.Vector3();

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
  upperBone.rotation.setFromRotationMatrix(_ikMat, 'XYZ');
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
  const rollZ = Math.atan2(dx, Math.max(0.18, Math.hypot(dy, dz))) * 0.90;

  return { upperX: baseAngle + alpha, lowerX: -bend, upperZ: rollZ };
}

function smooth01(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(edge1 - edge0, 1e-5)));
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function blendRot(bone, tx, ty, tz, w) {
  bone.rotation.set(
    lerp(bone.rotation.x, tx, w),
    lerp(bone.rotation.y, ty, w),
    lerp(bone.rotation.z, tz, w),
  );
}

export function createAdventurer(ctx, initialLook) {
  let look = sanitizeCostumeLook(initialLook);

  const object = new THREE.Group();
  object.name = 'AdventurerAvatar';

  // --- 18-BONE SKELETON (14 core humanoid bones matching src/avatar/index.js + 4 costume motion bones) ---
  const bRoot = new THREE.Bone();
  bRoot.position.set(0, 0, 0);

  const bPelvis = new THREE.Bone();
  bPelvis.position.set(0, 0.89, 0);
  bRoot.add(bPelvis);

  const bSpine = new THREE.Bone();
  bSpine.position.set(0, 0.08, 0);
  bPelvis.add(bSpine);

  const bHead = new THREE.Bone();
  bHead.position.set(0, 0.48, 0);
  bSpine.add(bHead);

  const bArmLU = new THREE.Bone();
  bArmLU.position.set(-0.225, 0.37, 0);
  bSpine.add(bArmLU);

  const bArmLL = new THREE.Bone();
  bArmLL.position.set(0, -UPPER_ARM_LEN, 0);
  bArmLU.add(bArmLL);

  const bArmRU = new THREE.Bone();
  bArmRU.position.set(0.225, 0.37, 0);
  bSpine.add(bArmRU);

  const bArmRL = new THREE.Bone();
  bArmRL.position.set(0, -UPPER_ARM_LEN, 0);
  bArmRU.add(bArmRL);

  const bLegLU = new THREE.Bone();
  bLegLU.position.set(-0.105, -0.02, 0);
  bPelvis.add(bLegLU);

  const bLegLL = new THREE.Bone();
  bLegLL.position.set(0, -THIGH_LEN, 0);
  bLegLU.add(bLegLL);

  const bFootL = new THREE.Bone();
  bFootL.position.set(0, -SHIN_LEN, 0);
  bLegLL.add(bFootL);

  const bLegRU = new THREE.Bone();
  bLegRU.position.set(0.105, -0.02, 0);
  bPelvis.add(bLegRU);

  const bLegRL = new THREE.Bone();
  bLegRL.position.set(0, -THIGH_LEN, 0);
  bLegRU.add(bLegRL);

  const bFootR = new THREE.Bone();
  bFootR.position.set(0, -SHIN_LEN, 0);
  bLegRL.add(bFootR);

  // Secondary costume motion bones (exact bind positions matching classes.js)
  const bCape = new THREE.Bone();
  bCape.position.set(0, 0.37, 0.13);        // world (0, 1.34, 0.13)
  bSpine.add(bCape);

  const bSash = new THREE.Bone();
  bSash.position.set(0, 0.05, 0.13);        // world (0, 0.94, 0.13)
  bPelvis.add(bSash);

  const bProp = new THREE.Bone();
  bProp.position.set(0.225, -0.15, -0.02);  // world (0.225, 0.82, -0.02) — right hand grip!
  bSpine.add(bProp);

  const bPennant = new THREE.Bone();
  bPennant.position.set(0.26, 1.06, 0.22);  // world (0.26, 2.03, 0.22) — Warden crossbar!
  bSpine.add(bPennant);

  const bones = [
    bRoot, bPelvis, bSpine, bHead,
    bArmLU, bArmLL, bArmRU, bArmRL,
    bLegLU, bLegLL, bFootL, bLegRU, bLegRL, bFootR,
    bCape, bSash, bProp, bPennant,
  ];
  const skeleton = new THREE.Skeleton(bones);

  const { matteMat, metalMat, glowMat } = acquireCostumeMaterials();
  let geoRef = acquireCostumeGeometries(look);

  const matteMesh = new THREE.SkinnedMesh(geoRef.matteGeo, matteMat);
  matteMesh.name = 'AdventurerMatte';
  matteMesh.castShadow = true;
  matteMesh.receiveShadow = true;
  matteMesh.frustumCulled = false;

  const metalMesh = new THREE.SkinnedMesh(geoRef.metalGeo || getEmptyGeo(), metalMat);
  metalMesh.name = 'AdventurerMetal';
  metalMesh.visible = Boolean(geoRef.metalGeo);
  metalMesh.castShadow = true;
  metalMesh.receiveShadow = true;
  metalMesh.frustumCulled = false;

  const glowMesh = new THREE.SkinnedMesh(geoRef.glowGeo || getEmptyGeo(), glowMat);
  glowMesh.name = 'AdventurerGlow';
  glowMesh.visible = Boolean(geoRef.glowGeo);
  glowMesh.castShadow = false;
  glowMesh.receiveShadow = false;
  glowMesh.frustumCulled = false;

  object.add(bRoot);
  object.add(matteMesh);
  object.add(metalMesh);
  object.add(glowMesh);

  // Bind all 3 meshes ONCE in exact bind pose so swapping classes later never corrupts boneInverses
  object.updateMatrixWorld(true);
  matteMesh.bind(skeleton);
  metalMesh.bind(skeleton);
  glowMesh.bind(skeleton);

  // Animation state
  let stridePhase = 0;
  let animTime = 0;
  let moveBlend = 0;
  let runBlend = 0;
  let airBlend = 0;
  let landSquash = 0;
  let prevGrounded = true;
  let staffStow = 0;
  let initialized = false;

  let lastEmoteName = null;
  let lastEmoteT = 0;
  let lastEmoteWeight = 0;
  let disposed = false;

  function applyGeoRef(nextRef) {
    geoRef = nextRef;
    matteMesh.geometry = geoRef.matteGeo;
    if (geoRef.metalGeo) {
      metalMesh.geometry = geoRef.metalGeo;
      metalMesh.visible = true;
    } else {
      metalMesh.geometry = getEmptyGeo();
      metalMesh.visible = false;
    }
    if (geoRef.glowGeo) {
      glowMesh.geometry = geoRef.glowGeo;
      glowMesh.visible = true;
    } else {
      glowMesh.geometry = getEmptyGeo();
      glowMesh.visible = false;
    }
  }

  function setLook(nextLook) {
    if (disposed) return;
    const merged = sanitizeCostumeLook(nextLook, look);
    const nextKey = costumeLookKey(merged);

    if (nextKey === geoRef.key) {
      look = merged;
      return;
    }

    const sameShape = costumeShapeKey(merged) === costumeShapeKey(look);
    if (sameShape) {
      const recolored = tryRecolorCostumeInPlace(geoRef.key, merged);
      if (recolored) {
        geoRef = recolored;
        look = merged;
        return;
      }
    }

    const prevKey = geoRef.key;
    const nextRef = acquireCostumeGeometries(merged);
    applyGeoRef(nextRef);
    releaseCostumeGeometries(prevKey);
    look = merged;
  }

  /**
   * Overlay one of EMOTES onto the current standing/idle pose with blend weight w in [0..1].
   * Matches the full student avatar emote library (zero combat poses!).
   */
  function applyEmotePose(name, t, w) {
    if (w <= 1e-4) return;

    if (name === 'wave') {
      const waveOsc = Math.sin(t * 11.5);
      const waveHead = Math.sin(t * 5.75) * 0.06;
      bPelvis.position.x = lerp(bPelvis.position.x, -0.025, w);
      blendRot(bPelvis, 0, -0.05, 0.03, w);
      blendRot(bSpine, 0.04, -0.08, 0.09, w);
      blendRot(bHead, 0.05, 0.06, -0.12 + waveHead, w);
      blendRot(bArmRU, 0.24, 0, 2.38 + waveOsc * 0.10, w);
      blendRot(bArmRL, 0.18, 0, -0.28 + waveOsc * 0.46, w);
      blendRot(bArmLU, -0.04, 0, -0.16, w);
      blendRot(bArmLL, 0.24, 0, 0, w);
      return;
    }

    if (name === 'cheer') {
      const pump = Math.sin(t * 9.5);
      const bounce = Math.max(0, Math.sin(t * 6.2));
      const jumpY = bounce * bounce * 0.11;
      const crouch = (1 - bounce) * 0.045;
      bPelvis.position.y = lerp(bPelvis.position.y, 0.89 + jumpY - crouch, w);
      blendRot(bSpine, 0.13 + pump * 0.04, 0, 0, w);
      blendRot(bHead, 0.16 + pump * 0.05, 0, 0, w);
      blendRot(bArmLU, 0.24 + pump * 0.12, 0, -2.58 - pump * 0.18, w);
      blendRot(bArmLL, 0.22 + (1 - pump) * 0.28, 0, 0.18, w);
      blendRot(bArmRU, 0.24 + pump * 0.12, 0, 2.58 + pump * 0.18, w);
      blendRot(bArmRL, 0.22 + (1 - pump) * 0.28, 0, -0.18, w);
      const kneeFlex = bounce > 0.35 ? -0.32 * bounce : -0.22 * (1 - bounce);
      const hipFlex = -kneeFlex * 0.55;
      blendRot(bLegLU, hipFlex, 0, -0.07, w);
      blendRot(bLegLL, kneeFlex, 0, 0, w);
      blendRot(bFootL, -(hipFlex + kneeFlex) * 0.65, 0, 0, w);
      blendRot(bLegRU, hipFlex, 0, 0.07, w);
      blendRot(bLegRL, kneeFlex, 0, 0, w);
      blendRot(bFootR, -(hipFlex + kneeFlex) * 0.65, 0, 0, w);
      return;
    }

    if (name === 'sit') {
      const breathe = Math.sin(t * 2.1);
      const glance = Math.sin(t * 0.65) * 0.14;
      const toeTap = Math.sin(t * 1.9) * 0.04;
      bPelvis.position.set(
        lerp(bPelvis.position.x, 0, w),
        lerp(bPelvis.position.y, 0.145, w),
        lerp(bPelvis.position.z, 0.04, w),
      );
      blendRot(bPelvis, 0.05, 0, 0, w);
      blendRot(bSpine, 0.11 + breathe * 0.015, 0, Math.sin(t * 0.8) * 0.015, w);
      blendRot(bHead, -0.06 + breathe * 0.015, glance, 0, w);
      blendRot(bLegLU, 1.58, 0, -0.14, w);
      blendRot(bLegLL, -0.24, 0, 0, w);
      blendRot(bFootL, -0.18 + toeTap, 0, 0, w);
      blendRot(bLegRU, 1.58, 0, 0.14, w);
      blendRot(bLegRL, -0.24, 0, 0, w);
      blendRot(bFootR, -0.18 - toeTap, 0, 0, w);
      blendRot(bArmLU, -0.34, 0, -0.30, w);
      blendRot(bArmLL, 0.12, 0, 0, w);
      blendRot(bArmRU, -0.34, 0, 0.30, w);
      blendRot(bArmRL, 0.12, 0, 0, w);
      // Drape rear sash/cape cleanly behind seated hips so it never clips underground
      bSash.rotation.x = lerp(bSash.rotation.x, -1.25, w);
      bCape.rotation.x = lerp(bCape.rotation.x, -0.45, w);
      return;
    }

    if (name === 'dance') {
      const beat = t * Math.PI * 2.0;
      const half = beat * 0.5;
      const bounce = Math.abs(Math.sin(beat));
      const sway = Math.sin(half);
      const twist = Math.cos(half);
      const armSwitch = Math.sin(half);

      const hipY = 0.89 - (1 - bounce) * 0.085;
      bPelvis.position.set(
        lerp(bPelvis.position.x, sway * 0.095, w),
        lerp(bPelvis.position.y, hipY, w),
        lerp(bPelvis.position.z, 0, w),
      );
      blendRot(bPelvis, 0, twist * 0.20, sway * 0.10, w);
      blendRot(bSpine, -0.06 + bounce * 0.08, -twist * 0.24, -sway * 0.14, w);
      blendRot(bHead, 0.04 + bounce * 0.08, twist * 0.12, sway * 0.10, w);

      const pump = Math.sin(beat);
      const rUp = Math.max(0, armSwitch);
      const lUp = Math.max(0, -armSwitch);

      const armRX = 0.55 + rUp * (0.25 + pump * 0.20) + (1 - rUp) * 0.15;
      const armRZ = rUp * (2.25 + pump * 0.22) + (1 - rUp) * (0.45 + Math.abs(pump) * 0.25);
      const elbowRX = rUp * (0.35 + (1 - bounce) * 0.45) + (1 - rUp) * 1.15;
      const elbowRZ = (1 - rUp) * -0.55;

      const armLX = 0.55 + lUp * (0.25 - pump * 0.20) + (1 - lUp) * 0.15;
      const armLZ = -(lUp * (2.25 - pump * 0.22) + (1 - lUp) * (0.45 + Math.abs(pump) * 0.25));
      const elbowLX = lUp * (0.35 + (1 - bounce) * 0.45) + (1 - lUp) * 1.15;
      const elbowLZ = (1 - lUp) * 0.55;

      blendRot(bArmLU, armLX, 0, armLZ, w);
      blendRot(bArmLL, elbowLX, 0, elbowLZ, w);
      blendRot(bArmRU, armRX, 0, armRZ, w);
      blendRot(bArmRL, elbowRX, 0, elbowRZ, w);

      const kneeBase = -(1 - bounce) * 0.44 - 0.08;
      const lTap = Math.max(0, sway) * 0.22;
      const rTap = Math.max(0, -sway) * 0.22;
      blendRot(bLegLU, -kneeBase * 0.55 + lTap, 0, -0.10 - sway * 0.08, w);
      blendRot(bLegLL, kneeBase - lTap * 1.1, 0, 0, w);
      blendRot(bFootL, -(kneeBase * 0.45), 0, 0, w);
      blendRot(bLegRU, -kneeBase * 0.55 + rTap, 0, 0.10 - sway * 0.08, w);
      blendRot(bLegRL, kneeBase - rTap * 1.1, 0, 0, w);
      blendRot(bFootR, -(kneeBase * 0.45), 0, 0, w);
      return;
    }

    if (name === 'point') {
      const pulse = Math.sin(t * 7.0) * 0.045;
      bPelvis.position.y = lerp(bPelvis.position.y, 0.885, w);
      blendRot(bPelvis, 0, 0.14, 0, w);
      blendRot(bSpine, -0.07, 0.24, -0.04, w);
      blendRot(bHead, 0.04, -0.34, 0.03, w);
      blendRot(bArmRU, 1.62 + pulse, 0, 0.08, w);
      blendRot(bArmRL, 0.06, 0, 0, w);
      blendRot(bArmLU, -0.10, 0, -0.52, w);
      blendRot(bArmLL, 0.55, 0, 0.72, w);
      blendRot(bLegRU, 0.16, 0, 0.05, w);
      blendRot(bLegRL, -0.16, 0, 0, w);
      blendRot(bLegLU, -0.12, 0, -0.05, w);
      blendRot(bLegLL, -0.06, 0, 0, w);
      return;
    }

    if (name === 'shrug') {
      const lift = Math.sin(Math.min(1, t / 1.6) * Math.PI);
      bPelvis.position.y = lerp(bPelvis.position.y, 0.89 + lift * 0.015, w);
      blendRot(bSpine, -0.04 + lift * 0.05, 0, 0.03, w);
      blendRot(bHead, -0.06, 0.12, 0.26 + lift * 0.05, w);
      blendRot(bArmLU, 0.28 + lift * 0.12, 0, -0.62 - lift * 0.16, w);
      blendRot(bArmLL, 1.08 + lift * 0.15, 0, -0.52, w);
      blendRot(bArmRU, 0.28 + lift * 0.12, 0, 0.62 + lift * 0.16, w);
      blendRot(bArmRL, 1.08 + lift * 0.15, 0, 0.52, w);
      return;
    }

    if (name === 'clap') {
      const hit = Math.pow(Math.max(0, Math.sin(t * 11.0)), 1.4);
      const open = 1 - hit;
      const nod = Math.sin(t * 11.0) * 0.055;
      bPelvis.position.y = lerp(bPelvis.position.y, 0.89 - hit * 0.012, w);
      blendRot(bSpine, -0.05 + hit * 0.03, 0, 0, w);
      blendRot(bHead, 0.04 + nod, 0, 0.04, w);
      blendRot(bArmLU, 0.78 + hit * 0.06, 0, -0.14 - open * 0.24, w);
      blendRot(bArmLL, 0.96, 0, 0.82 - open * 0.36, w);
      blendRot(bArmRU, 0.78 + hit * 0.06, 0, 0.14 + open * 0.24, w);
      blendRot(bArmRL, 0.96, 0, -0.82 + open * 0.36, w);
      return;
    }

    if (name === 'laugh') {
      const ha = Math.sin(t * 16.5);
      const sway = Math.sin(t * 4.2);
      bPelvis.position.y = lerp(bPelvis.position.y, 0.865 + ha * 0.015, w);
      blendRot(bPelvis, -0.05, 0, sway * 0.04, w);
      blendRot(bSpine, 0.18 + ha * 0.065, sway * 0.08, sway * 0.05, w);
      blendRot(bHead, 0.26 + ha * 0.09, -sway * 0.06, sway * 0.09, w);
      blendRot(bArmLU, 0.56 + ha * 0.06, 0, -0.10, w);
      blendRot(bArmLL, 0.98 + ha * 0.08, 0, 0.84, w);
      blendRot(bArmRU, 0.64 - ha * 0.08, 0, 0.24 + ha * 0.08, w);
      blendRot(bArmRL, 1.12 + ha * 0.10, 0, -0.68, w);
      blendRot(bLegLU, 0.16, 0, -0.06, w);
      blendRot(bLegLL, -0.32, 0, 0, w);
      blendRot(bFootL, 0.16, 0, 0, w);
      blendRot(bLegRU, 0.16, 0, 0.06, w);
      blendRot(bLegRL, -0.32, 0, 0, w);
      blendRot(bFootR, 0.16, 0, 0, w);
    }
  }

  /**
   * Animate secondary cloth (cape, rear sash/tabard, Warden banner pennant) & Sage staff-lantern.
   * Hanging (-y) cloth lifts BACKWARD (+z) with NEGATIVE rotation.x.
   */
  function updateSecondaryBones(speed, turnLean, stowStaff, extraClothBack = 0, snap = false, dt = 0.016) {
    const sf = Math.min(1, speed / 9.5);
    const windFreq = 3.2 + sf * 7.5;
    const flutter = Math.sin(animTime * windFreq) * (0.04 + sf * 0.11);
    const flutter2 = Math.sin(animTime * (windFreq * 1.18) + 1.2) * (0.04 + sf * 0.13);

    // Upper cape / mantle (B_CAPE): compensate for forward spine lean so cape drapes naturally when running!
    const spineComp = Math.max(0, -bSpine.rotation.x) * 0.72;
    const capeBack = -(0.04 + sf * 0.42 + extraClothBack * 0.40) + spineComp + flutter * 0.6;
    bCape.rotation.set(Math.min(-0.04, capeBack), 0, -turnLean * 0.55 + Math.sin(animTime * 2.4) * 0.03);

    // Lower rear sash / tabard / split robe tail (B_SASH)
    const sashBack = -(0.05 + sf * 0.48 + extraClothBack) + flutter2 * 0.7;
    bSash.rotation.set(sashBack, 0, -turnLean * 0.65 + Math.sin(animTime * 2.8 + 0.6) * 0.04);

    // Warden ceremonial banner pennant on pole crossbar (B_PENNANT)
    const penBack = -(0.06 + sf * 0.62) + flutter * 0.9;
    bPennant.rotation.set(penBack, Math.sin(animTime * (3.6 + sf * 5.0)) * (0.08 + sf * 0.18), -turnLean * 0.45);

    // Sage glowing staff-lantern (B_PROP): held naturally in right hand when walking, stowed cleanly on back otherwise
    const kStow = snap ? 1 : 1 - Math.exp(-dt * 12);
    staffStow += (stowStaff - staffStow) * kStow;

    // Compute exact right palm position in bSpine local space from bArmRU & bArmRL
    _armQ.setFromEuler(bArmRU.rotation);
    _elbowQ.setFromEuler(bArmRL.rotation);
    _elbowV.set(0, -UPPER_ARM_LEN, 0).applyQuaternion(_armQ);
    _palmV.set(0, -FOREARM_LEN, 0).applyQuaternion(_elbowQ).applyQuaternion(_armQ).add(_elbowV);
    _palmV.x += 0.225;
    _palmV.y += 0.37;

    // Hand-held staff target: positioned cleanly in right palm, upright with subtle stride tilt
    const handX = _palmV.x + 0.015;
    const handY = _palmV.y + 0.01;
    const handZ = _palmV.z - 0.015;
    const handRotX = -bSpine.rotation.x * 0.72 + Math.sin(stridePhase) * 0.06 * moveBlend;
    const handRotY = 0;
    const handRotZ = 0.04;

    // Back-slung staff target: diagonal across back with glowing lantern high above right shoulder
    // Note: rotate Y by ~2.5 rad so shepherd's crook arcs slightly backward/outward clear of head!
    const backX = 0.04;
    const backY = 0.26;
    const backZ = 0.21;
    const backRotX = 0.12;
    const backRotY = 2.45;
    const backRotZ = 0.42; // with rotY ~2.45 (facing back), +rotZ leans top toward +x (right shoulder)!

    bProp.position.set(
      lerp(handX, backX, staffStow),
      lerp(handY, backY, staffStow),
      lerp(handZ, backZ, staffStow),
    );
    bProp.rotation.set(
      lerp(handRotX, backRotX, staffStow),
      lerp(handRotY, backRotY, staffStow),
      lerp(handRotZ, backRotZ, staffStow),
    );
  }

  function updateWalkPose(dt, speed, vy, grounded, running, emote, emoteT, snap) {
    if (grounded && !prevGrounded) {
      landSquash = 1.0;
    }
    prevGrounded = grounded;
    landSquash = Math.max(0, landSquash - dt * 6.5);

    const kMove = snap ? 1 : 1 - Math.exp(-dt * 12);
    const kAir = snap ? 1 : 1 - Math.exp(-dt * 14);
    const targetMove = grounded ? Math.min(1, speed / 1.4) : 0;
    const targetRun = grounded && (running || speed > 4.6) ? Math.min(1, Math.max(0, (speed - 2.2) / 3.0)) : 0;

    moveBlend += (targetMove - moveBlend) * kMove;
    runBlend += (targetRun - runBlend) * kMove;
    airBlend += ((grounded ? 0 : 1) - airBlend) * kAir;

    if (snap && speed > 0.08 && grounded) {
      const strideLen = 1.22 + runBlend * 0.65;
      stridePhase = (animTime * speed / strideLen) * Math.PI;
    } else if (speed > 0.08 && grounded) {
      const strideLen = 1.22 + runBlend * 0.65;
      stridePhase += (speed / strideLen) * Math.PI * dt;
    } else if (!grounded) {
      stridePhase += dt * 1.5;
    }

    const s = Math.sin(stridePhase);
    const c = Math.cos(stridePhase);
    const breath = Math.sin(animTime * 2.3);
    const idleSway = Math.sin(animTime * 0.95);

    const walkBob = (Math.abs(s) - 0.5) * (0.045 + runBlend * 0.055) * moveBlend;
    const squashOffset = -Math.sin(landSquash * Math.PI) * 0.075;
    bPelvis.position.set(0, 0.89 + walkBob + squashOffset + breath * 0.005 * (1 - moveBlend), 0);
    bPelvis.rotation.set(0, s * (0.06 + runBlend * 0.06) * moveBlend, -s * 0.03 * moveBlend);

    const forwardLean = -(0.05 + runBlend * 0.17) * moveBlend;
    bSpine.rotation.set(
      forwardLean + breath * 0.015 * (1 - moveBlend) - squashOffset * 0.8,
      -s * (0.09 + runBlend * 0.11) * moveBlend,
      idleSway * 0.015 * (1 - moveBlend),
    );

    bHead.rotation.set(
      -forwardLean * 0.72 + Math.sin(animTime * 1.1) * 0.025 * (1 - moveBlend),
      Math.sin(animTime * 0.55) * 0.09 * (1 - moveBlend) + s * 0.04 * moveBlend,
      0,
    );

    const legAmp = (0.48 + runBlend * 0.42) * moveBlend;
    const legLX = s * legAmp;
    const legRX = -s * legAmp;
    const kneeFlexBase = 0.08 + runBlend * 0.20;
    const kneeL = -(Math.max(0, c) * (0.55 + runBlend * 0.65) + Math.max(0, -s) * kneeFlexBase) * moveBlend;
    const kneeR = -(Math.max(0, -c) * (0.55 + runBlend * 0.65) + Math.max(0, s) * kneeFlexBase) * moveBlend;

    const armAmp = (0.44 + runBlend * 0.52) * moveBlend;
    const armLX = -s * armAmp + idleSway * 0.03 * (1 - moveBlend);
    let armRX = s * armAmp - idleSway * 0.03 * (1 - moveBlend);
    const elbowBase = (0.14 + runBlend * 0.95) * moveBlend + 0.08 * (1 - moveBlend);
    const elbowL = elbowBase + Math.max(0, -s) * (0.35 + runBlend * 0.35) * moveBlend;
    let elbowR = elbowBase + Math.max(0, s) * (0.35 + runBlend * 0.35) * moveBlend;

    // Sage gracefully carries the walking staff-lantern slightly forward in the right hand!
    const holdingStaff = look.cls === 'sage';
    if (holdingStaff) {
      armRX = lerp(0.14 + s * 0.16 * moveBlend, armRX, 0.25);
      elbowR = lerp(0.46 + Math.max(0, s) * 0.12 * moveBlend, elbowR, 0.20);
    }

    const rising = Math.max(-1, Math.min(1, vy / 5.5));
    const jumpLegL = 0.48 + rising * 0.25;
    const jumpKneeL = -0.92 - Math.max(0, rising) * 0.35;
    const jumpLegR = -0.22 + rising * 0.12;
    const jumpKneeR = -0.35 - Math.max(0, rising) * 0.25;
    const jumpArm = 0.55 + rising * 0.45;
    const jumpArmOut = 0.28 + Math.max(0, -rising) * 0.22;

    const ab = airBlend;
    bLegLU.rotation.set(legLX * (1 - ab) + jumpLegL * ab, 0, 0);
    bLegLL.rotation.set(kneeL * (1 - ab) + jumpKneeL * ab, 0, 0);
    bFootL.rotation.set((-legLX * 0.35 - kneeL * 0.35) * (1 - ab) - 0.25 * ab, 0, 0);

    bLegRU.rotation.set(legRX * (1 - ab) + jumpLegR * ab, 0, 0);
    bLegRL.rotation.set(kneeR * (1 - ab) + jumpKneeR * ab, 0, 0);
    bFootR.rotation.set((-legRX * 0.35 - kneeR * 0.35) * (1 - ab) - 0.15 * ab, 0, 0);

    bArmLU.rotation.set(armLX * (1 - ab) + jumpArm * ab, 0, -0.08 * (1 - ab) - jumpArmOut * ab);
    bArmLL.rotation.set(elbowL * (1 - ab) + 0.65 * ab, 0, 0);

    bArmRU.rotation.set(armRX * (1 - ab) + jumpArm * 0.85 * ab, 0, 0.08 * (1 - ab) + jumpArmOut * ab);
    bArmRL.rotation.set(elbowR * (1 - ab) + 0.65 * ab, 0, 0);

    // Secondary cloth & staff defaults before emote overlay
    let emoteWeightNow = 0;

    // --- EMOTES ---
    const canEmote = grounded && speed <= 0.5 && typeof emote === 'string' && emote.length > 0;
    if (canEmote) {
      const hasExplicitT = Number.isFinite(emoteT);
      const et = hasExplicitT
        ? Math.max(0, emoteT)
        : (lastEmoteName === emote ? lastEmoteT + dt : 0);

      let env = 0;
      if (emote === 'sit') {
        env = smooth01(0, 0.35, et);
      } else if (emote === 'dance') {
        env = smooth01(0, 0.25, et);
      } else {
        const dur = EMOTE_DURATION[emote] || 2.2;
        env = smooth01(0, 0.20, et) * (1 - smooth01(dur - 0.32, dur, et));
      }

      lastEmoteName = emote;
      lastEmoteT = et;
      lastEmoteWeight = env;
      emoteWeightNow = env;
    } else if (lastEmoteName && lastEmoteWeight > 1e-3) {
      lastEmoteWeight *= Math.exp(-dt * 14);
      lastEmoteT += dt;
      if (lastEmoteWeight <= 1e-3) {
        lastEmoteName = null;
        lastEmoteWeight = 0;
      }
      emoteWeightNow = lastEmoteWeight;
    }

    // Update cloth & staff before applying sit cloth override
    updateSecondaryBones(speed, 0, emoteWeightNow > 0.05 ? 1 : 0, 0, snap, dt);

    if (lastEmoteName && emoteWeightNow > 1e-4) {
      applyEmotePose(lastEmoteName, lastEmoteT, emoteWeightNow);
    }
  }

  function update(dt, state = {}) {
    if (disposed) return;
    const safeDt = Math.min(Math.max(Number(dt) || 0, 0), 0.1);
    const snap = !initialized || safeDt === 0;
    initialized = true;
    animTime = Number.isFinite(state.t) ? state.t : animTime + safeDt;

    const speed = Math.max(0, Number(state.speed) || 0);
    const vy = Number(state.vy) || 0;
    const grounded = state.grounded !== false;
    const running = Boolean(state.running) || state.mode === 'run';
    const emote = state.emote || null;
    const emoteT = state.emoteT;

    // the bike and the horse are gone: whatever mode arrives, the adventurer stands, walks or runs
    updateWalkPose(safeDt, speed, vy, grounded, running, emote, emoteT, snap);
  }

  // Initialize crisp standing idle pose immediately
  update(0, { speed: 0, vy: 0, grounded: true, mode: 'walk', running: false, t: 0 });

  return {
    object,
    height: 1.75,
    setLook,
    update,
    dispose() {
      if (disposed) return;
      disposed = true;
      skeleton.dispose();
      releaseCostumeGeometries(geoRef.key);
      geoRef = { key: null, matteGeo: null, metalGeo: null, glowGeo: null };
      releaseCostumeMaterials();
    },
  };
}
