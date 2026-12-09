// Stylized low-poly player avatar + campus bicycle for UNR Simulator (owner: Neon A).
// Contract: docs/ENGINE-API.md & docs/PROTOCOL.md (incl. Part E additions)
//   - Exports LOOK_OPTIONS, DEFAULT_LOOK, createAvatar(ctx, look)
//   - Origin at feet (y = 0), facing -z (north), height ~1.75 m
//   - Draw calls: 1 SkinnedMesh walking (<= 2 budget), 3 SkinnedMeshes biking (<= 4 budget)
//   - Shares CPU shape templates, ref-counted BufferGeometries (exact looks & bicycle),
//     and ref-counted MeshStandardMaterials across instances so 24+ remote avatars stay cheap.
//   - Procedural idle/walk/run/jump/fall, readable commuter bike pose with exact 3D arm/leg IK,
//     full emote library (wave, cheer, sit, dance, point, shrug, clap, laugh),
//     Part E style === 'adventurer' delegation to src/costume/index.js,
//     and lazy student 'horse' mount riding pose at horse.seat.

import * as THREE from 'three';
import { SkinnedBuilder, geometryFromTemplate, applyVertexColors, shadeHex, mixHex } from './geo.js';
import { createBicycle, BIKE_METRICS } from './bike.js';
import { PALETTE } from '../atmosphere/palette.js';
import { STYLES, CLASS_IDS, ALL_COLORWAYS, BANNERS, NO_BANNER, SADDLES } from '../../shared/protocol.js';
import {
  patchCharacterNightMaterial,
  patchAvatarObjectMaterials,
  syncCharNightFallback,
} from './nightMat.js';

// Optional costume module (src/costume/index.js) loaded lazily only if an adventurer look or horse mode is requested,
// keeping it completely out of the initial bundle for the default student/real-campus experience.
let _costumeMod = null;
let _costumeLoading = null;
function loadCostumeMod(onLoaded) {
  if (_costumeMod) { onLoaded?.(); return; }
  if (!_costumeLoading) {
    _costumeLoading = import('../costume/index.js')
      .then((m) => { _costumeMod = m || null; return _costumeMod; })
      .catch(() => null);
  }
  if (onLoaded) _costumeLoading.then((m) => { if (m) onLoaded(); });
}

export const LOOK_OPTIONS = {
  skin: [0xf7d7bd, 0xebc29e, 0xd49c6e, 0xb67b4d, 0x8a5430, 0x5c3720],
  hair: [0x1e1815, 0x452d1e, 0x7b5233, 0xb8864b, 0xd9b878, 0x993d24, 0xc8cdd4],
  hairStyle: ['short', 'long', 'bun', 'curly', 'ponytail', 'none'],
  top: [
    PALETTE.unrBlue,    // UNR Navy Blue
    PALETTE.unrSilver,  // Nevada Silver
    0x1e5288,           // Sierra Slate Blue
    0xa63a2b,           // Campus Brick Red
    0x2f684e,           // Tahoe Pine
    0xd99b38,           // High-Desert Gold
    0x5d4777,           // Dusk Violet
    0x262b33,           // Charcoal
  ],
  bottom: [0x2b394a, 0x465a73, 0x7a6850, 0x2c2e33, 0x4a5543, 0x8f7d65],
  shoes: [0xebe8e0, 0x242830, PALETTE.unrBlue, 0x9e382b, 0x7a5c40, 0x4d7360],
  hat: ['none', 'cap', 'beanie'],
};

export const DEFAULT_LOOK = {
  skin: 0xd49c6e,
  hair: 0x1e1815,
  hairStyle: 'short',
  top: PALETTE.unrBlue,
  bottom: 0x2b394a,
  shoes: 0xebe8e0,
  hat: 'none',
  style: 'student',
  cls: CLASS_IDS[0],
  colorway: 0,
  banner: NO_BANNER,
  saddle: -1,
  trim: 0,
};

// Character bone indices
const B_ROOT = 0;
const B_PELVIS = 1;
const B_SPINE = 2;
const B_HEAD = 3;
const B_ARM_LU = 4;
const B_ARM_LL = 5;
const B_ARM_RU = 6;
const B_ARM_RL = 7;
const B_LEG_LU = 8;
const B_LEG_LL = 9;
const B_FOOT_L = 10;
const B_LEG_RU = 11;
const B_LEG_RL = 12;
const B_FOOT_R = 13;

// Limb segment lengths (match skeleton bind positions below)
const THIGH_LEN = 0.40;
const SHIN_LEN = 0.39;
const UPPER_ARM_LEN = 0.26;
const FOREARM_LEN = 0.27; // elbow to palm center

// One-shot emote durations (seconds); sit holds, dance loops
const EMOTE_DURATION = {
  wave: 2.2,
  cheer: 2.1,
  point: 2.2,
  shrug: 2.0,
  clap: 2.3,
  laugh: 2.2,
};

// Shared CPU geometry templates by (hairStyle|hat), ref-counted GPU geometries by full look,
// and a single ref-counted character material across all live student avatar instances.
const shapeTemplateCache = new Map(); // `${hairStyle}|${hat}` -> CPU template
const charGeoCache = new Map();       // studentColorKey -> { geo, refs }
let sharedCharMat = null;
let charMatRefs = 0;

function acquireCharMaterial() {
  if (!sharedCharMat) {
    sharedCharMat = patchCharacterNightMaterial(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.74,
        metalness: 0.04,
      }),
    );
  }
  charMatRefs++;
  return sharedCharMat;
}

function releaseCharMaterial() {
  charMatRefs = Math.max(0, charMatRefs - 1);
  if (charMatRefs === 0 && sharedCharMat) {
    sharedCharMat.dispose();
    sharedCharMat = null;
  }
}

function studentLookKey(look) {
  return `${look.hairStyle}|${look.hat}|${look.skin}|${look.hair}|${look.top}|${look.bottom}|${look.shoes}|${look.outfit || ''}`;
}

function shapeKey(look) {
  return `${look.hairStyle}|${look.hat}`;
}

function sanitizeLook(input, fallback = DEFAULT_LOOK) {
  const src = input && typeof input === 'object' ? input : {};
  const pickHex = (val, fb) => (typeof val === 'number' && Number.isFinite(val) ? val : fb);
  const pickEnum = (val, list, fb) => (list.includes(val) ? val : fb);
  const ban = Number.isInteger(src.banner) && src.banner >= NO_BANNER && src.banner < BANNERS.length
    ? src.banner
    : (Number.isInteger(fallback.banner) ? fallback.banner : NO_BANNER);
  const trim = src.trim === 1 || src.trim === 0
    ? src.trim
    : (fallback.trim === 1 ? 1 : 0);
  const outfit = src.outfit === 'unr' ? 'unr' : undefined;
  const out = {
    skin: pickHex(src.skin, fallback.skin),
    hair: pickHex(src.hair, fallback.hair),
    hairStyle: pickEnum(src.hairStyle, LOOK_OPTIONS.hairStyle, fallback.hairStyle),
    top: outfit === 'unr' ? PALETTE.unrBlue : pickHex(src.top, fallback.top),
    bottom: outfit === 'unr' ? 0x192536 : pickHex(src.bottom, fallback.bottom),
    shoes: outfit === 'unr' ? 0xe8edf2 : pickHex(src.shoes, fallback.shoes),
    hat: 'none',
    style: 'student',
    cls: CLASS_IDS[0],
    colorway: 0,
    banner: ban,
    saddle: -1,
    trim,
  };
  if (outfit) out.outfit = outfit;
  return out;
}

function buildColorMap(look) {
  const topColor = new THREE.Color(look.top);
  const topLum = topColor.r * 0.299 + topColor.g * 0.587 + topColor.b * 0.114;
  // Clean collegiate stripe & accent (silver on dark tops, UNR navy on light tops; no logos)
  const stripe = topLum < 0.25 ? PALETTE.unrSilver : PALETTE.unrBlue;
  const hatPrimary = look.hat === 'beanie'
    ? (look.top === PALETTE.unrSilver ? PALETTE.unrBlue : mixHex(look.top, 0x1b2b44, 0.28))
    : PALETTE.unrBlue;

  return {
    skin: look.skin,
    skinShade: shadeHex(look.skin, 0.86),
    hair: look.hair,
    hairShade: shadeHex(look.hair, 0.78),
    top: look.top,
    topDark: shadeHex(look.top, 0.76),
    topStripe: stripe,
    bottom: look.bottom,
    bottomDark: shadeHex(look.bottom, 0.78),
    shoes: look.shoes,
    shoeSole: 0xf2eee4,
    eye: 0x181c24,
    eyeShine: 0xffffff,
    mouth: shadeHex(look.skin, 0.62),
    pack: 0x3b4452,
    packTrim: PALETTE.unrSilver,
    hatMain: hatPrimary,
    hatTrim: PALETTE.unrSilver,
  };
}

function getShapeTemplate(hairStyle, hat) {
  const key = `${hairStyle}|${hat}`;
  let tpl = shapeTemplateCache.get(key);
  if (tpl) return tpl;

  const b = new SkinnedBuilder();
  const hasHat = hat !== 'none';

  // --- PELVIS / HIPS ---
  b.addCapsule(0.145, 0.12, B_PELVIS, 'bottom', [0, 0.89, 0], [0, 0, Math.PI * 0.5], [0.88, 1.0, 0.78], 8);
  b.addCylinder(0.170, 0.168, 0.045, B_PELVIS, 'bottomDark', [0, 0.945, 0], null, [1.0, 1.0, 0.70], 10);

  // --- TORSO (Clean campus hoodie / collegiate pullover) ---
  b.addCylinder(0.200, 0.170, 0.41, B_SPINE, 'top', [0, 1.17, 0], null, [1.0, 1.0, 0.67], 10);
  b.addCapsule(0.118, 0.22, B_SPINE, 'top', [0, 1.345, 0], [0, 0, Math.PI * 0.5], [0.84, 1.0, 0.92], 8);
  b.addCylinder(0.193, 0.187, 0.052, B_SPINE, 'topStripe', [0, 1.245, 0], null, [1.016, 1.0, 0.69], 10);
  b.addCylinder(0.173, 0.170, 0.048, B_SPINE, 'topDark', [0, 0.975, 0], null, [1.02, 1.0, 0.70], 10);
  b.addBox(0.185, 0.105, 0.036, B_SPINE, 'topDark', [0, 1.06, -0.108]);
  b.addCylinder(0.090, 0.108, 0.055, B_SPINE, 'topDark', [0, 1.39, 0.005], null, [1.0, 1.0, 0.92], 8);
  b.addCapsule(0.054, 0.09, B_SPINE, 'topDark', [0, 1.37, 0.105], [0, 0, Math.PI * 0.5], [0.95, 1.0, 0.85], 7);
  b.addCylinder(0.006, 0.006, 0.085, B_SPINE, 'shoeSole', [-0.032, 1.335, -0.132], [0.05, 0, 0.04], null, 5);
  b.addCylinder(0.006, 0.006, 0.085, B_SPINE, 'shoeSole', [0.032, 1.335, -0.132], [0.05, 0, -0.04], null, 5);

  // --- CAMPUS BACKPACK ---
  b.addCapsule(0.11, 0.17, B_SPINE, 'pack', [0, 1.18, 0.178], null, [1.15, 1.0, 0.68], 8);
  b.addBox(0.20, 0.11, 0.055, B_SPINE, 'bottomDark', [0, 1.11, 0.238]);
  b.addBox(0.21, 0.024, 0.038, B_SPINE, 'packTrim', [0, 1.17, 0.248]);
  b.addBox(0.026, 0.27, 0.018, B_SPINE, 'pack', [-0.145, 1.22, -0.112], [-0.06, 0.18, 0.06]);
  b.addBox(0.026, 0.27, 0.018, B_SPINE, 'pack', [0.145, 1.22, -0.112], [-0.06, -0.18, -0.06]);

  // --- NECK & HEAD ---
  b.addCylinder(0.056, 0.064, 0.10, B_HEAD, 'skinShade', [0, 1.445, 0], null, null, 8);
  b.addSphere(0.136, B_HEAD, 'skin', [0, 1.59, -0.005], [0.96, 1.05, 0.99], 12, 10);
  b.addSphere(0.028, B_HEAD, 'skinShade', [-0.132, 1.585, 0.005], [0.55, 1.0, 0.85], 6, 5);
  b.addSphere(0.028, B_HEAD, 'skinShade', [0.132, 1.585, 0.005], [0.55, 1.0, 0.85], 6, 5);
  b.addSphere(0.018, B_HEAD, 'skinShade', [0, 1.575, -0.138], [0.85, 0.95, 1.0], 6, 5);
  b.addSphere(0.016, B_HEAD, 'eye', [-0.048, 1.602, -0.122], [0.85, 1.12, 0.6], 7, 6);
  b.addSphere(0.016, B_HEAD, 'eye', [0.048, 1.602, -0.122], [0.85, 1.12, 0.6], 7, 6);
  b.addSphere(0.0055, B_HEAD, 'eyeShine', [-0.043, 1.608, -0.131], null, 5, 4);
  b.addSphere(0.0055, B_HEAD, 'eyeShine', [0.053, 1.608, -0.131], null, 5, 4);
  b.addBox(0.036, 0.010, 0.012, B_HEAD, 'hair', [-0.048, 1.630, -0.124], [0, 0.14, 0.06]);
  b.addBox(0.036, 0.010, 0.012, B_HEAD, 'hair', [0.048, 1.630, -0.124], [0, -0.14, -0.06]);
  b.addBox(0.042, 0.008, 0.008, B_HEAD, 'mouth', [0, 1.535, -0.125]);

  // --- HAIR STYLES ---
  if (hairStyle !== 'none') {
    if (!hasHat) {
      b.addSphere(0.144, B_HEAD, 'hair', [0, 1.615, 0.014], [1.0, 1.0, 1.02], 11, 8);
    } else {
      b.addSphere(0.139, B_HEAD, 'hair', [0, 1.585, 0.025], [1.0, 0.72, 0.96], 10, 6);
    }

    if (hairStyle === 'short') {
      if (!hasHat) {
        b.addCapsule(0.038, 0.10, B_HEAD, 'hair', [-0.015, 1.685, -0.095], [0.22, 0.18, Math.PI * 0.45], [0.9, 1.0, 0.72], 7);
        b.addSphere(0.055, B_HEAD, 'hair', [0.045, 1.70, -0.055], [1.1, 0.85, 1.0], 7, 6);
      }
      b.addBox(0.024, 0.065, 0.042, B_HEAD, 'hairShade', [-0.126, 1.59, -0.025]);
      b.addBox(0.024, 0.065, 0.042, B_HEAD, 'hairShade', [0.126, 1.59, -0.025]);
    } else if (hairStyle === 'long') {
      b.addCapsule(0.048, 0.18, B_HEAD, 'hair', [-0.118, 1.50, 0.025], [0.06, 0, -0.08], [0.85, 1.0, 1.15], 7);
      b.addCapsule(0.048, 0.18, B_HEAD, 'hair', [0.118, 1.50, 0.025], [0.06, 0, 0.08], [0.85, 1.0, 1.15], 7);
      b.addCapsule(0.095, 0.16, B_HEAD, 'hairShade', [0, 1.50, 0.092], [0.14, 0, 0], [1.18, 1.0, 0.58], 8);
      if (!hasHat) {
        b.addCapsule(0.034, 0.09, B_HEAD, 'hair', [-0.04, 1.675, -0.095], [0.2, 0.3, 1.1], null, 6);
      }
    } else if (hairStyle === 'bun') {
      if (!hasHat) {
        b.addSphere(0.072, B_HEAD, 'hair', [0, 1.755, 0.065], [1.0, 0.92, 1.0], 8, 7);
        b.addCylinder(0.044, 0.044, 0.018, B_HEAD, 'topStripe', [0, 1.715, 0.048], [0.35, 0, 0], null, 8);
      } else {
        b.addSphere(0.056, B_HEAD, 'hair', [0, 1.545, 0.145], [1.0, 0.95, 1.0], 7, 6);
      }
    } else if (hairStyle === 'curly') {
      const puffs = hasHat
        ? [
            [-0.125, 1.57, 0.01, 0.048],
            [0.125, 1.57, 0.01, 0.048],
            [-0.095, 1.54, 0.10, 0.052],
            [0.095, 1.54, 0.10, 0.052],
            [0, 1.535, 0.125, 0.055],
          ]
        : [
            [0, 1.73, -0.02, 0.075],
            [-0.08, 1.71, -0.04, 0.068],
            [0.08, 1.71, -0.04, 0.068],
            [-0.12, 1.64, 0.02, 0.066],
            [0.12, 1.64, 0.02, 0.066],
            [-0.07, 1.68, 0.09, 0.072],
            [0.07, 1.68, 0.09, 0.072],
            [0, 1.61, 0.12, 0.074],
            [0, 1.70, -0.09, 0.055],
          ];
      for (const [px, py, pz, pr] of puffs) {
        b.addSphere(pr, B_HEAD, 'hair', [px, py, pz], null, 7, 6);
      }
    } else if (hairStyle === 'ponytail') {
      b.addSphere(0.034, B_HEAD, 'topStripe', [0, 1.60, 0.135], [1.0, 0.85, 0.85], 7, 6);
      b.addTube([0, 1.59, 0.14], [0, 1.44, 0.205], 0.028, 0.046, B_HEAD, 'hair', 8);
      b.addSphere(0.028, B_HEAD, 'hair', [0, 1.43, 0.208], null, 7, 6);
    }
  }

  // --- HATS ---
  if (hat === 'cap') {
    b.addSphere(0.148, B_HEAD, 'hatMain', [0, 1.664, 0.004], [1.02, 0.86, 1.04], 12, 8);
    b.addCylinder(0.151, 0.153, 0.018, B_HEAD, 'hatTrim', [0, 1.646, 0.004], null, [1.02, 1.0, 1.04], 12);
    b.addCylinder(0.132, 0.140, 0.014, B_HEAD, 'hatMain', [0, 1.646, -0.110], [0.06, 0, 0], [1.0, 1.0, 1.06], 10);
    b.addSphere(0.016, B_HEAD, 'hatTrim', [0, 1.791, 0.004], null, 6, 5);
  } else if (hat === 'beanie') {
    b.addSphere(0.148, B_HEAD, 'hatMain', [0, 1.672, 0.008], [1.0, 1.02, 1.02], 12, 8);
    b.addCylinder(0.156, 0.159, 0.056, B_HEAD, 'hatTrim', [0, 1.648, 0.004], [0.05, 0, 0], [1.01, 1.0, 1.04], 12);
    b.addSphere(0.036, B_HEAD, 'hatTrim', [0, 1.828, 0.025], null, 7, 6);
  }

  // --- ARMS ---
  for (const side of [-1, 1]) {
    const sx = side * 0.225;
    const bU = side < 0 ? B_ARM_LU : B_ARM_RU;
    const bL = side < 0 ? B_ARM_LL : B_ARM_RL;

    b.addSphere(0.058, bU, 'top', [sx, 1.335, 0], null, 8, 7);
    b.addCylinder(0.057, 0.051, 0.26, bU, 'top', [sx, 1.21, 0], null, null, 8);
    b.addSphere(0.051, bL, 'top', [sx, 1.08, 0], null, 8, 7);
    b.addCylinder(0.051, 0.045, 0.21, bL, 'top', [sx, 0.975, 0], null, null, 8);
    b.addCylinder(0.047, 0.043, 0.036, bL, 'topDark', [sx, 0.872, 0], null, null, 8);
    b.addCapsule(0.039, 0.044, bL, 'skin', [sx, 0.815, -0.006], null, [0.88, 1.0, 1.05], 7);
  }

  // --- LEGS & SNEAKERS ---
  for (const side of [-1, 1]) {
    const lx = side * 0.105;
    const bU = side < 0 ? B_LEG_LU : B_LEG_RU;
    const bL = side < 0 ? B_LEG_LL : B_LEG_RL;
    const bF = side < 0 ? B_FOOT_L : B_FOOT_R;

    b.addSphere(0.075, bU, 'bottom', [lx, 0.86, 0], null, 8, 7);
    b.addCylinder(0.075, 0.064, 0.40, bU, 'bottom', [lx, 0.67, 0], null, null, 9);
    b.addSphere(0.064, bL, 'bottom', [lx, 0.47, 0], null, 8, 7);
    b.addCylinder(0.064, 0.057, 0.34, bL, 'bottom', [lx, 0.30, 0], null, null, 9);
    b.addCylinder(0.061, 0.059, 0.036, bL, 'bottomDark', [lx, 0.132, 0], null, null, 9);
    b.addCylinder(0.044, 0.044, 0.044, bF, 'shoeSole', [lx, 0.095, 0], null, null, 8);
    b.addBox(0.108, 0.056, 0.215, bF, 'shoes', [lx, 0.056, -0.038]);
    b.addSphere(0.054, bF, 'shoes', [lx, 0.052, -0.135], [1.0, 0.56, 0.95], 7, 5);
    b.addBox(0.114, 0.028, 0.232, bF, 'shoeSole', [lx, 0.014, -0.044]);
    b.addSphere(0.057, bF, 'shoeSole', [lx, 0.014, -0.144], [1.0, 0.26, 0.82], 7, 4);
  }

  tpl = b.buildTemplate();
  shapeTemplateCache.set(key, tpl);
  return tpl;
}

function acquireCharGeometry(look) {
  const key = studentLookKey(look);
  let entry = charGeoCache.get(key);
  if (!entry) {
    const tpl = getShapeTemplate(look.hairStyle, look.hat);
    const geo = geometryFromTemplate(tpl, buildColorMap(look));
    entry = { geo, refs: 0 };
    charGeoCache.set(key, entry);
  }
  entry.refs++;
  return { key, geo: entry.geo };
}

function releaseCharGeometry(key) {
  if (!key) return;
  const entry = charGeoCache.get(key);
  if (!entry) return;
  entry.refs = Math.max(0, entry.refs - 1);
  if (entry.refs === 0) {
    entry.geo.dispose();
    charGeoCache.delete(key);
  }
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
const _ikEuler = new THREE.Euler(0, 0, 0, 'XYZ');
const _spineQ = new THREE.Quaternion();
const _spineInvQ = new THREE.Quaternion();
const _targetL = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _seatMat = new THREE.Matrix4();
const _seatPos = new THREE.Vector3();
const _seatQuat = new THREE.Quaternion();
const _seatScale = new THREE.Vector3();
const _seatEuler = new THREE.Euler(0, 0, 0, 'XYZ');
const _chain = [];

/**
 * Exact 3D analytical 2-bone IK for a limb whose bind-pose axis points along local -Y,
 * with elbow flexing around local +X toward local -Z (for positive bendAngle)
 * and the elbow pointing toward `pole` in parent-local space.
 * Blends toward the solved pose by `weight` in [0..1].
 */
function solveArmIK3D(upperBone, lowerBone, dx, dy, dz, L1, L2, poleX, poleY, poleZ, weight = 1) {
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

  if (weight >= 0.999) {
    upperBone.rotation.set(_ikEuler.x, _ikEuler.y, _ikEuler.z);
    lowerBone.rotation.set(bend, 0, 0);
  } else {
    blendRot(upperBone, _ikEuler.x, _ikEuler.y, _ikEuler.z, weight);
    blendRot(lowerBone, bend, 0, 0, weight);
  }
}

/**
 * Analytical 2-bone leg IK in the sagittal (Y-Z) plane with lateral X alignment.
 */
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

/**
 * Compute `seat`'s transform relative to `container` (local space of avatar) without touching world matrices.
 */
function computeRelativeSeatTransform(seat, container) {
  _chain.length = 0;
  let cur = seat;
  while (cur && cur !== container) {
    _chain.push(cur);
    cur = cur.parent;
  }
  _seatMat.identity();
  for (let i = _chain.length - 1; i >= 0; i--) {
    _chain[i].updateMatrix();
    _seatMat.multiply(_chain[i].matrix);
  }
  _seatMat.decompose(_seatPos, _seatQuat, _seatScale);
}

// ============================================================================
// Everyday Student Avatar implementation (1 draw call walk, 3 draw calls bike)
// ============================================================================
function createStudentAvatar(ctx, initialLook) {
  let look = initialLook;

  const group = new THREE.Group();
  group.name = 'StudentAvatar';

  // Character bone hierarchy (bind pose: standing straight, feet at y = 0, facing -z)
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

  const bones = [
    bRoot, bPelvis, bSpine, bHead,
    bArmLU, bArmLL, bArmRU, bArmRL,
    bLegLU, bLegLL, bFootL, bLegRU, bLegRL, bFootR,
  ];
  const skeleton = new THREE.Skeleton(bones);

  const charMat = acquireCharMaterial();
  let geoRef = acquireCharGeometry(look);

  const charMesh = new THREE.SkinnedMesh(geoRef.geo, charMat);
  charMesh.name = 'AvatarCharacter';
  charMesh.castShadow = true;
  charMesh.receiveShadow = true;
  charMesh.frustumCulled = false;

  group.add(bRoot);
  group.add(charMesh);

  group.updateMatrixWorld(true);
  charMesh.bind(skeleton);

  // Lazy mounts:
  // - Bicycle is created lazily on first bike use (shared GPU geo/mats).
  // - Horse (Part E, from src/costume/index.js) is created lazily in mode === 'horse'
  //   and disposed immediately when leaving horse mode.
  let bike = null;
  let horse = null;
  let horseBanner = NO_BANNER;
  let horseSaddle = -1;
  let horseTrim = 0;

  function ensureBike() {
    if (!bike) {
      bike = createBicycle(0x1b6ec2);
      bike.group.visible = false;
      group.add(bike.group);
    }
    return bike;
  }

  function releaseHorse() {
    if (!horse) return;
    if (horse.object) group.remove(horse.object);
    horse.dispose?.();
    horse = null;
    horseBanner = NO_BANNER;
    horseSaddle = -1;
    horseTrim = 0;
  }

  function ensureHorse() {
    const createHorseFn = _costumeMod && typeof _costumeMod.createHorse === 'function'
      ? _costumeMod.createHorse
      : null;
    if (!createHorseFn) return null;

    if (horse && (horseBanner !== look.banner || horseSaddle !== look.saddle || horseTrim !== look.trim)) {
      if (typeof horse.setLook === 'function') {
        horse.setLook({ banner: look.banner, saddle: look.saddle, trim: look.trim });
        horseBanner = look.banner;
        horseSaddle = look.saddle;
        horseTrim = look.trim;
      } else if (typeof horse.setBanner === 'function') {
        horse.setBanner(look.banner);
        horse.setSaddle?.(look.saddle);
        horse.setTrim?.(look.trim);
        horseBanner = look.banner;
        horseSaddle = look.saddle;
        horseTrim = look.trim;
      } else {
        releaseHorse();
      }
    }
    if (!horse) {
      horse = createHorseFn(ctx, { banner: look.banner, saddle: look.saddle, trim: look.trim });
      horseBanner = look.banner;
      horseSaddle = look.saddle;
      horseTrim = look.trim;
      if (horse && horse.object) {
        patchAvatarObjectMaterials(horse.object);
        group.add(horse.object);
      }
    }
    return horse;
  }

  // Animation state
  let stridePhase = 0;
  let wheelAngle = 0;
  let crankAngle = -0.35;
  let animTime = 0;
  let moveBlend = 0;
  let runBlend = 0;
  let airBlend = 0;
  let landSquash = 0;
  let prevGrounded = true;

  // Emote tracking for smooth live cancel-out & optional emoteT fallback
  let lastEmoteName = null;
  let lastEmoteT = 0;
  let lastEmoteWeight = 0;
  let disposed = false;

  function setLook(nextLook) {
    if (disposed) return;
    const nextKey = studentLookKey(nextLook);
    const horseLookChanged =
      nextLook.banner !== look.banner ||
      nextLook.saddle !== look.saddle ||
      nextLook.trim !== look.trim;

    if (nextKey !== geoRef.key) {
      const sameShape = shapeKey(nextLook) === shapeKey(look);
      const curEntry = charGeoCache.get(geoRef.key);

      if (sameShape && curEntry && curEntry.refs === 1 && !charGeoCache.has(nextKey)) {
        charGeoCache.delete(geoRef.key);
        applyVertexColors(curEntry.geo, buildColorMap(nextLook));
        charGeoCache.set(nextKey, curEntry);
        geoRef = { key: nextKey, geo: curEntry.geo };
      } else {
        const prevKey = geoRef.key;
        geoRef = acquireCharGeometry(nextLook);
        charMesh.geometry = geoRef.geo;
        releaseCharGeometry(prevKey);
      }
    }
    look = nextLook;
    // If currently riding a horse and banner/saddle/trim changed, update the horse cleanly
    if (horseLookChanged && horse) {
      ensureHorse();
    }
  }

  /**
   * Overlay one of EMOTES onto the current standing/idle bone pose with blend weight w in [0..1].
   */
  function applyEmotePose(name, t, w) {
    if (w <= 1e-4) return;

    if (name === 'wave') {
      // Cheerful overhead wave with clear bent forearm angle even in a still frame
      const waveOsc = Math.sin(t * 11.5);
      const waveHead = Math.sin(t * 5.75) * 0.06;
      bPelvis.position.x = lerp(bPelvis.position.x, -0.025, w);
      blendRot(bPelvis, 0, -0.05, 0.03, w);
      blendRot(bSpine, 0.04, -0.09, 0.09, w);
      blendRot(bHead, 0.05, 0.07, -0.13 + waveHead, w);
      // Upper arm raised out-up, forearm bent inward/outward in a classic unmistakable wave
      blendRot(bArmRU, 0.28, 0, 2.12 + waveOsc * 0.12, w);
      blendRot(bArmRL, 0.24, 0, -0.46 + waveOsc * 0.56, w);
      blendRot(bArmLU, -0.04, 0, -0.16, w);
      blendRot(bArmLL, 0.24, 0, 0, w);
      return;
    }

    if (name === 'cheer') {
      // Enthusiastic double fist-pump & celebratory spring bounce
      const pump = Math.sin(t * 9.5);
      const bounce = Math.max(0, Math.sin(t * 6.2));
      const jumpY = bounce * bounce * 0.12;
      const crouch = (1 - bounce) * 0.05;
      bPelvis.position.y = lerp(bPelvis.position.y, 0.89 + jumpY - crouch, w);
      blendRot(bSpine, 0.14 + pump * 0.05, 0, 0, w);
      blendRot(bHead, 0.18 + pump * 0.05, 0, 0, w);
      blendRot(bArmLU, 0.26 + pump * 0.12, 0, -2.55 - pump * 0.18, w);
      blendRot(bArmLL, 0.26 + (1 - pump) * 0.30, 0, 0.24, w);
      blendRot(bArmRU, 0.26 + pump * 0.12, 0, 2.55 + pump * 0.18, w);
      blendRot(bArmRL, 0.26 + (1 - pump) * 0.30, 0, -0.24, w);
      const kneeFlex = bounce > 0.35 ? -0.36 * bounce : -0.24 * (1 - bounce);
      const hipFlex = -kneeFlex * 0.55;
      blendRot(bLegLU, hipFlex, 0, -0.08, w);
      blendRot(bLegLL, kneeFlex, 0, 0, w);
      blendRot(bFootL, -(hipFlex + kneeFlex) * 0.65, 0, 0, w);
      blendRot(bLegRU, hipFlex, 0, 0.08, w);
      blendRot(bLegRL, kneeFlex, 0, 0, w);
      blendRot(bFootR, -(hipFlex + kneeFlex) * 0.65, 0, 0, w);
      return;
    }

    if (name === 'sit') {
      // Seated squarely on the ground (pelvis bottom at y = 0), legs extended forward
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
      // Hands angled slightly back & down resting neatly on/near the ground beside hips
      blendRot(bArmLU, -0.32, 0, -0.22, w);
      blendRot(bArmLL, 0.10, 0, 0, w);
      blendRot(bArmRU, -0.32, 0, 0.22, w);
      blendRot(bArmRL, 0.10, 0, 0, w);
      return;
    }

    if (name === 'dance') {
      // Energetic continuous 120 BPM groove loop with bold readable disco/funk silhouette
      const beat = t * Math.PI * 2.0;
      const half = beat * 0.5;
      const bounce = Math.abs(Math.sin(beat));
      const sway = Math.sin(half);
      const twist = Math.cos(half);
      const armSwitch = Math.sin(half);

      const hipY = 0.89 - (1 - bounce) * 0.10;
      bPelvis.position.set(
        lerp(bPelvis.position.x, sway * 0.115, w),
        lerp(bPelvis.position.y, hipY, w),
        lerp(bPelvis.position.z, 0, w),
      );
      blendRot(bPelvis, 0, twist * 0.24, sway * 0.12, w);
      blendRot(bSpine, -0.06 + bounce * 0.10, -twist * 0.28, -sway * 0.18, w);
      blendRot(bHead, 0.05 + bounce * 0.09, twist * 0.14, sway * 0.13, w);

      const pump = Math.sin(beat);
      const rUp = Math.max(0, armSwitch);
      const lUp = Math.max(0, -armSwitch);

      const armRX = 0.42 + rUp * (0.28 + pump * 0.20) + (1 - rUp) * 0.30;
      const armRZ = rUp * (2.48 + pump * 0.18) + (1 - rUp) * (0.48 + Math.abs(pump) * 0.20);
      const elbowRX = rUp * (0.22 + (1 - bounce) * 0.40) + (1 - rUp) * 1.25;
      const elbowRZ = (1 - rUp) * -0.78;

      const armLX = 0.42 + lUp * (0.28 - pump * 0.20) + (1 - lUp) * 0.30;
      const armLZ = -(lUp * (2.48 - pump * 0.18) + (1 - lUp) * (0.48 + Math.abs(pump) * 0.20));
      const elbowLX = lUp * (0.22 + (1 - bounce) * 0.40) + (1 - lUp) * 1.25;
      const elbowLZ = (1 - lUp) * 0.78;

      blendRot(bArmLU, armLX, 0, armLZ, w);
      blendRot(bArmLL, elbowLX, 0, elbowLZ, w);
      blendRot(bArmRU, armRX, 0, armRZ, w);
      blendRot(bArmRL, elbowRX, 0, elbowRZ, w);

      const kneeBase = -(1 - bounce) * 0.50 - 0.10;
      const lTap = Math.max(0, sway) * 0.26;
      const rTap = Math.max(0, -sway) * 0.26;
      blendRot(bLegLU, -kneeBase * 0.55 + lTap, 0, -0.11 - sway * 0.08, w);
      blendRot(bLegLL, kneeBase - lTap * 1.1, 0, 0, w);
      blendRot(bFootL, -(kneeBase * 0.45), 0, 0, w);
      blendRot(bLegRU, -kneeBase * 0.55 + rTap, 0, 0.11 - sway * 0.08, w);
      blendRot(bLegRL, kneeBase - rTap * 1.1, 0, 0, w);
      blendRot(bFootR, -(kneeBase * 0.45), 0, 0, w);
      return;
    }

    if (name === 'point') {
      // Crisp directional point ahead (-z) with angled torso silhouette & left hand on hip
      const pulse = Math.sin(t * 7.0) * 0.045;
      bPelvis.position.y = lerp(bPelvis.position.y, 0.885, w);
      blendRot(bPelvis, 0, 0.20, 0, w);
      blendRot(bSpine, -0.07, 0.34, -0.04, w);
      blendRot(bHead, 0.05, -0.46, 0.03, w);
      // Right arm extended cleanly forward & slightly up
      blendRot(bArmRU, 1.72 + pulse, 0, 0.12, w);
      blendRot(bArmRL, 0.05, 0, 0, w);
      // Left arm poised on hip
      blendRot(bArmLU, -0.10, 0, -0.56, w);
      blendRot(bArmLL, 0.52, 0, 0.78, w);
      // Forward right-foot stance
      blendRot(bLegRU, 0.18, 0, 0.06, w);
      blendRot(bLegRL, -0.18, 0, 0, w);
      blendRot(bLegLU, -0.14, 0, -0.05, w);
      blendRot(bLegLL, -0.06, 0, 0, w);
      return;
    }

    if (name === 'shrug') {
      // Iconic "who knows?" palms-out open shrug with quizzical head tilt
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
      // Enthusiastic applause using exact 3D IK so both palms cleanly meet in front of chest!
      const hit = Math.pow(Math.max(0, Math.sin(t * 11.0)), 1.4);
      const open = 1 - hit;
      const nod = Math.sin(t * 11.0) * 0.05;
      bPelvis.position.y = lerp(bPelvis.position.y, 0.89 - hit * 0.012, w);
      blendRot(bSpine, -0.04 + hit * 0.03, 0, 0, w);
      blendRot(bHead, 0.03 + nod, 0, 0.04, w);

      // Targets in bSpine local space (shoulder is at (+-0.225, 0.37, 0)):
      // Meet squarely at (+-0.036, 0.26, -0.34) on clap, open out to (+-0.185, 0.27, -0.31)
      const handX = 0.036 + open * 0.150;
      const handY = 0.26 + open * 0.015;
      const handZ = -0.34 + open * 0.03;
      solveArmIK3D(bArmLU, bArmLL, -handX - -0.225, handY - 0.37, handZ, UPPER_ARM_LEN, FOREARM_LEN, -0.85, -0.75, 0.55, w);
      solveArmIK3D(bArmRU, bArmRL, handX - 0.225, handY - 0.37, handZ, UPPER_ARM_LEN, FOREARM_LEN, 0.85, -0.75, 0.55, w);
      return;
    }

    if (name === 'laugh') {
      // Thrown-back hearty belly laugh: torso & head tipped way back shaking, left hand clutching
      // belly (IK), right arm thrown out-up joyfully, knees bent! Clearly distinct from clap.
      const ha = Math.sin(t * 16.5);
      const sway = Math.sin(t * 4.2);
      bPelvis.position.y = lerp(bPelvis.position.y, 0.835 + ha * 0.016, w);
      blendRot(bPelvis, -0.06, 0, sway * 0.05, w);
      blendRot(bSpine, 0.26 + ha * 0.065, sway * 0.08, sway * 0.06, w);
      blendRot(bHead, 0.36 + ha * 0.09, -sway * 0.06, sway * 0.10, w);
      // Left hand clutches belly cleanly via IK (spine-local belly is around (-0.03, 0.08, -0.17))
      solveArmIK3D(bArmLU, bArmLL, -0.03 - -0.225, 0.08 - 0.37, -0.18, UPPER_ARM_LEN, FOREARM_LEN, -0.95, -0.35, 0.55, w);
      // Right arm flung cheerfully out & bent upward laughing
      blendRot(bArmRU, 0.44 - ha * 0.08, 0, 1.02 + ha * 0.10, w);
      blendRot(bArmRL, 1.14 + ha * 0.12, 0, 0.16, w);
      // Bent laughing knees
      blendRot(bLegLU, 0.24, 0, -0.07, w);
      blendRot(bLegLL, -0.48, 0, 0, w);
      blendRot(bFootL, 0.24, 0, 0, w);
      blendRot(bLegRU, 0.24, 0, 0.07, w);
      blendRot(bLegRL, -0.48, 0, 0, w);
      blendRot(bFootR, 0.24, 0, 0, w);
    }
  }

  function updateWalkPose(dt, speed, vy, grounded, running, emote, emoteT) {
    if (bike) bike.group.visible = false;
    releaseHorse();

    if (grounded && !prevGrounded) {
      landSquash = 1.0;
    }
    prevGrounded = grounded;
    landSquash = Math.max(0, landSquash - dt * 6.5);

    const kMove = 1 - Math.exp(-dt * 12);
    const kAir = 1 - Math.exp(-dt * 14);
    const targetMove = grounded ? Math.min(1, speed / 1.4) : 0;
    const targetRun = grounded && (running || speed > 4.6) ? Math.min(1, Math.max(0, (speed - 2.2) / 3.0)) : 0;

    moveBlend += (targetMove - moveBlend) * kMove;
    runBlend += (targetRun - runBlend) * kMove;
    airBlend += ((grounded ? 0 : 1) - airBlend) * kAir;

    if (speed > 0.08 && grounded) {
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
    const armRX = s * armAmp - idleSway * 0.03 * (1 - moveBlend);
    const elbowBase = (0.14 + runBlend * 0.95) * moveBlend + 0.08 * (1 - moveBlend);
    const elbowL = elbowBase + Math.max(0, -s) * (0.35 + runBlend * 0.35) * moveBlend;
    const elbowR = elbowBase + Math.max(0, s) * (0.35 + runBlend * 0.35) * moveBlend;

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

    bArmLU.rotation.set(armLX * (1 - ab) + jumpArm * ab, 0, -0.07 * (1 - ab) - jumpArmOut * ab);
    bArmLL.rotation.set(elbowL * (1 - ab) + 0.65 * ab, 0, 0);

    bArmRU.rotation.set(armRX * (1 - ab) + jumpArm * 0.85 * ab, 0, 0.07 * (1 - ab) + jumpArmOut * ab);
    bArmRL.rotation.set(elbowR * (1 - ab) + 0.65 * ab, 0, 0);

    // --- EMOTES (movement cancels cleanly when speed > 0.5 or airborne) ---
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

      if (env > 1e-4) {
        applyEmotePose(emote, et, env);
      }
    } else if (lastEmoteName && lastEmoteWeight > 1e-3) {
      lastEmoteWeight *= Math.exp(-dt * 14);
      lastEmoteT += dt;
      if (lastEmoteWeight <= 1e-3) {
        lastEmoteName = null;
        lastEmoteWeight = 0;
      } else {
        applyEmotePose(lastEmoteName, lastEmoteT, lastEmoteWeight);
      }
    }
  }

  function updateBikePose(dt, speed, vy, grounded) {
    releaseHorse();
    const bk = ensureBike();
    bk.group.visible = true;
    prevGrounded = grounded;
    lastEmoteName = null;
    lastEmoteWeight = 0;

    const M = BIKE_METRICS;
    const moving = Math.min(1, speed / 1.2);

    wheelAngle -= (speed / M.wheelRadius) * dt;

    if (speed > 0.25) {
      crankAngle -= (speed / 0.54) * dt;
    } else {
      const targetCrank = -0.32;
      const diff = Math.atan2(Math.sin(targetCrank - crankAngle), Math.cos(targetCrank - crankAngle));
      crankAngle += diff * (1 - Math.exp(-dt * 4));
    }

    const steerAngle = Math.sin(animTime * 1.4) * 0.045 * moving;
    bk.setPose(wheelAngle, crankAngle, steerAngle);
    bk.group.rotation.x = grounded ? 0 : Math.max(-0.22, Math.min(0.26, vy * 0.045));

    const pedalSway = Math.sin(crankAngle) * 0.028 * moving;
    const pelvisY = M.saddleY + 0.038;
    const pelvisZ = M.saddleZ + 0.015;
    bPelvis.position.set(0, pelvisY, pelvisZ);
    bPelvis.rotation.set(0, 0, pedalSway * 0.55);

    const torsoLean = -0.44 - Math.min(0.08, speed * 0.006);
    const spineRoll = -pedalSway * 0.75;
    bSpine.rotation.set(torsoLean, 0, spineRoll);
    bHead.rotation.set(-torsoLean * 0.84, Math.sin(animTime * 0.7) * 0.05 * (1 - moving), 0);

    // --- 2-BONE LEG IK ONTO ORBITING PEDALS ---
    const hipY = pelvisY - 0.02;
    const hipZ = pelvisZ;

    const cosC = Math.cos(crankAngle);
    const sinC = Math.sin(crankAngle);
    const pLY = M.crankY + (-M.crankRadius) * cosC;
    const pLZ = M.crankZ + (-M.crankRadius) * sinC;
    const pRY = M.crankY + M.crankRadius * cosC;
    const pRZ = M.crankZ + M.crankRadius * sinC;

    const footDownBlend = grounded ? Math.max(0, 1 - speed / 0.9) : 0;
    const ankleLX = -M.pedalHalfX * (1 - footDownBlend) + -0.27 * footDownBlend;
    const ankleLY = (pLY + 0.082) * (1 - footDownBlend) + 0.085 * footDownBlend;
    const ankleLZ = (pLZ + 0.032) * (1 - footDownBlend) + 0.14 * footDownBlend;

    const ankleRX = M.pedalHalfX;
    const ankleRY = pRY + 0.082;
    const ankleRZ = pRZ + 0.032;

    const ikL = solveLegIK(ankleLX - -0.105, ankleLY - hipY, ankleLZ - hipZ, THIGH_LEN, SHIN_LEN);
    const ikR = solveLegIK(ankleRX - 0.105, ankleRY - hipY, ankleRZ - hipZ, THIGH_LEN, SHIN_LEN);

    bLegLU.rotation.set(ikL.upperX, 0, ikL.upperZ);
    bLegLL.rotation.set(ikL.lowerX, 0, 0);
    bFootL.rotation.set(-(ikL.upperX + ikL.lowerX) + 0.06, 0, -ikL.upperZ);

    bLegRU.rotation.set(ikR.upperX, 0, ikR.upperZ);
    bLegRL.rotation.set(ikR.lowerX, 0, 0);
    bFootR.rotation.set(-(ikR.upperX + ikR.lowerX) + 0.06, 0, -ikR.upperZ);

    // --- EXACT 3D 2-BONE ARM IK LOCKING BOTH HANDS SQUARELY ONTO HANDLEBAR GRIPS ---
    _spineQ.setFromEuler(bPelvis.rotation);
    _spineInvQ.setFromEuler(bSpine.rotation);
    _spineQ.multiply(_spineInvQ);
    _spineInvQ.copy(_spineQ).invert();

    const spineOriginY = pelvisY + 0.08;
    const spineOriginZ = pelvisZ;

    const cosSt = Math.cos(steerAngle);
    const sinSt = Math.sin(steerAngle);

    for (const side of [-1, 1]) {
      const relX = side * M.gripX;
      const relZ = M.gripZ - M.steerPivotZ;
      const gx = relX * cosSt + relZ * sinSt;
      const gy = M.gripY + 0.012;
      const gz = M.steerPivotZ - relX * sinSt + relZ * cosSt;

      _targetL.set(gx, gy - spineOriginY, gz - spineOriginZ).applyQuaternion(_spineInvQ);

      const sx = side * 0.225;
      const sy = 0.37;
      const dx = _targetL.x - sx;
      const dy = _targetL.y - sy;
      const dz = _targetL.z;

      // Elbows tucked naturally slightly down & back so outer bars & hands stay unobstructed from behind!
      const uBone = side < 0 ? bArmLU : bArmRU;
      const lBone = side < 0 ? bArmLL : bArmRL;
      solveArmIK3D(uBone, lBone, dx, dy, dz, UPPER_ARM_LEN, FOREARM_LEN, side * 0.34, -0.78, 0.85, 1);
    }
  }

  function updateHorsePose(dt, state) {
    if (bike) bike.group.visible = false;
    prevGrounded = state.grounded !== false;
    lastEmoteName = null;
    lastEmoteWeight = 0;

    const h = ensureHorse();
    if (!h) {
      // Fallback until src/costume/index.js lands
      updateWalkPose(dt, Math.max(0, Number(state.speed) || 0), Number(state.vy) || 0, state.grounded !== false, Boolean(state.running), null, 0);
      return;
    }

    h.update(dt, state);

    const speed = Math.max(0, Number(state.speed) || 0);
    const turnRate = Number.isFinite(state.turnRate) ? state.turnRate : 0;
    const braking = Boolean(state.braking);
    const HM = (_costumeMod && _costumeMod.HORSE_METRICS) || {
      seatLocalY: 0.28,
      seatLocalZ: 0.04,
      stirrupLocalX: 0.275,
      stirrupLocalY: -0.43,
      stirrupLocalZ: -0.06,
      reinLocalX: 0.145,
      reinLocalY: 0.42,
      reinLocalZ: -0.30,
    };

    const u = (h.seat && h.seat.userData) || {};
    const canterP = u.canterPhase || animTime * 7.5;
    const turnLean = Number.isFinite(u.turnLean) ? u.turnLean : Math.max(-0.22, Math.min(0.22, -turnRate * 0.10));
    const rearAmt = Number.isFinite(u.rearAmount) ? u.rearAmount : (braking ? 0.65 : 0);
    const speedNorm = Math.min(1, speed / 12);

    // Track exact animated horse.seat position & orientation in avatar-local space
    if (h.seat) {
      computeRelativeSeatTransform(h.seat, group);
      bPelvis.position.copy(_seatPos);
      _seatEuler.setFromQuaternion(_seatQuat, 'XYZ');
      bPelvis.rotation.set(_seatEuler.x, _seatEuler.y, _seatEuler.z);
    } else {
      bPelvis.position.set(0, 1.52, 0.08);
      bPelvis.rotation.set(0, 0, 0);
    }

    // Athletic equestrian posture: upright at walk, forward crouch at gallop & stop rear
    const postBounce = Math.sin(canterP - 0.2) * (0.04 + speedNorm * 0.07) * Math.min(1, speed / 3);
    const riderLean = -(0.06 + speedNorm * 0.28 + rearAmt * 0.34) + postBounce;
    bSpine.rotation.set(riderLean, 0, -turnLean * 0.14);
    bHead.rotation.set(
      -riderLean * 0.78 - (u.bodyPitch || 0) * 0.35,
      turnLean * 1.15 + Math.sin(animTime * 0.7) * 0.04 * (1 - speedNorm),
      -turnLean * 0.18,
    );

    // 2-bone leg IK straddling astride the saddle squarely into the horse's stirrups
    const stirrupAnkleY = (HM.stirrupLocalY - HM.seatLocalY) + 0.055;
    const stirrupAnkleZ = (HM.stirrupLocalZ - HM.seatLocalZ) + 0.015;
    for (const side of [-1, 1]) {
      const ax = side * HM.stirrupLocalX;
      const ik = solveLegIK(ax - side * 0.105, stirrupAnkleY - (-0.02), stirrupAnkleZ, THIGH_LEN, SHIN_LEN);
      const bU = side < 0 ? bLegLU : bLegRU;
      const bL = side < 0 ? bLegLL : bLegRL;
      const bF = side < 0 ? bFootL : bFootR;
      bU.rotation.set(ik.upperX, 0, ik.upperZ);
      bL.rotation.set(ik.lowerX, 0, 0);
      bF.rotation.set(-(ik.upperX + ik.lowerX) + 0.18, 0, -ik.upperZ * 0.8);
    }

    // 3D 2-bone arm IK holding the reins right above the saddle pommel
    const reinGive = Math.sin(canterP + 0.2) * 0.025 * speedNorm;
    const reinY = (HM.reinLocalY - HM.seatLocalY) + 0.03 + rearAmt * 0.06;
    const reinZ = (HM.reinLocalZ - HM.seatLocalZ) - 0.02 + reinGive;

    _spineInvQ.setFromEuler(bSpine.rotation).invert();
    for (const side of [-1, 1]) {
      const rx = side * HM.reinLocalX;
      _targetL.set(rx, reinY - 0.08, reinZ).applyQuaternion(_spineInvQ);
      const uBone = side < 0 ? bArmLU : bArmRU;
      const lBone = side < 0 ? bArmLL : bArmRL;
      solveArmIK3D(uBone, lBone, _targetL.x - side * 0.225, _targetL.y - 0.37, _targetL.z, UPPER_ARM_LEN, FOREARM_LEN, side * 0.48, -0.55, 0.90, 1);
    }
  }

  function update(dt, state = {}) {
    if (disposed) return;
    const safeDt = Math.min(Math.max(Number(dt) || 0, 0), 0.1);
    animTime = Number.isFinite(state.t) ? state.t : animTime + safeDt;

    const speed = Math.max(0, Number(state.speed) || 0);
    const vy = Number(state.vy) || 0;
    const grounded = state.grounded !== false;
    const mode = state.mode === 'bike' ? 'bike' : state.mode === 'horse' ? 'horse' : 'walk';
    const running = Boolean(state.running) || state.mode === 'run';
    const emote = state.emote || null;
    const emoteT = state.emoteT;

    if (mode === 'bike') {
      updateBikePose(safeDt, speed, vy, grounded);
    } else if (mode === 'horse') {
      updateHorsePose(safeDt, state);
    } else {
      updateWalkPose(safeDt, speed, vy, grounded, running, emote, emoteT);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    releaseHorse();
    skeleton.dispose();
    releaseCharGeometry(geoRef.key);
    geoRef = { key: null, geo: null };
    releaseCharMaterial();
    if (bike) {
      bike.dispose();
      bike = null;
    }
  }

  return {
    object: group,
    height: 1.75,
    setLook,
    update,
    dispose,
  };
}

// ============================================================================
// Public createAvatar factory: stable outer Group supporting seamless switching
// between 'student' (Neon A) and 'adventurer' (delegated to Neon C src/costume/)
// ============================================================================
export function createAvatar(ctx, initialLook = DEFAULT_LOOK, opts) {
  return ctx.real?.createAvatar ? ctx.real.createAvatar(ctx, initialLook, createClassicAvatar, opts) : createClassicAvatar(ctx, initialLook);
}

function createClassicAvatar(ctx, initialLook) {
  const object = new THREE.Group();
  object.name = 'PlayerAvatar';

  let look = sanitizeLook(initialLook, DEFAULT_LOOK);
  let activeStyle = 'student';
  let impl = null;
  let lastState = { speed: 0, vy: 0, grounded: true, mode: 'walk', running: false, t: 0 };
  let lastPatchedMode = null;
  let disposed = false;

  function canUseAdventurer() {
    return Boolean(_costumeMod && typeof _costumeMod.createAdventurer === 'function');
  }
  function maybeLoadAdventurer(nextLook) {
    if (nextLook?.style === 'adventurer' && !canUseAdventurer()) {
      loadCostumeMod(() => {
        if (!disposed && look.style === 'adventurer' && activeStyle !== 'adventurer' && canUseAdventurer()) {
          mountImplementation(look);
        }
      });
    }
  }

  function mountImplementation(nextLook) {
    if (impl) {
      if (impl.object) object.remove(impl.object);
      impl.dispose?.();
      impl = null;
    }

    if (nextLook.style === 'adventurer' && canUseAdventurer()) {
      activeStyle = 'adventurer';
      impl = _costumeMod.createAdventurer(ctx, nextLook);
    } else {
      activeStyle = 'student';
      impl = createStudentAvatar(ctx, nextLook);
    }

    if (impl && impl.object) {
      object.add(impl.object);
    }
    impl?.update(0, lastState);
    if (impl && impl.object) {
      patchAvatarObjectMaterials(impl.object);
    }
    lastPatchedMode = lastState.mode === 'horse' ? 'horse' : lastState.mode === 'bike' ? 'bike' : 'walk';
  }

  mountImplementation(look);
  maybeLoadAdventurer(look);

  return {
    object,
    get height() {
      return impl && Number.isFinite(impl.height) ? impl.height : 1.75;
    },
    setLook(nextLook) {
      if (disposed) return;
      const merged = sanitizeLook(nextLook, look);
      maybeLoadAdventurer(merged);
      const wantStyle = merged.style === 'adventurer' && canUseAdventurer() ? 'adventurer' : 'student';
      look = merged;
      if (wantStyle !== activeStyle) {
        mountImplementation(look);
      } else {
        impl?.setLook(look);
        if (impl && impl.object) patchAvatarObjectMaterials(impl.object);
      }
    },
    update(dt, state = {}) {
      if (disposed) return;
      syncCharNightFallback(ctx);
      lastState = state;
      impl?.update(dt, state);
      const mode = state.mode === 'horse' ? 'horse' : state.mode === 'bike' ? 'bike' : 'walk';
      if (mode !== lastPatchedMode) {
        if (impl && impl.object) patchAvatarObjectMaterials(impl.object);
        lastPatchedMode = mode;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (impl) {
        if (impl.object) object.remove(impl.object);
        impl.dispose?.();
        impl = null;
      }
    },
  };
}
